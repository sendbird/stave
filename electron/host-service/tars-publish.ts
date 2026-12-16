import {
  tarsCanUpdatePublication, tarsResultStanding, isTarsPublicationUnfinished, parseTarsPublishProposalRequestId, tarsPublicationResumeStep, tarsPublishHeadBranch, tarsPullRequestNumber,
  TarsPublishInputSchema, TarsPublishPreviewInputSchema, TarsPublishPreviewSchema,
  type TarsPublication, type TarsPublicationStep, type TarsPublishPreview, type TarsPublishReason, type TarsPublishRecord, type TarsPublishResult, type TarsRemoteWorkBranch,
} from "../../src/lib/tars/publication";
import { readWorkspaceRevision } from "./supervision/workspace-revision";
import { revisionsMatch, type WorkspaceRevision } from "../../src/lib/agent-runs/verification-contract";
import { buildTarsPublicationBody, TARS_UNVERIFIED_NOTE } from "../../src/lib/tars/publication-body";
import type { TarsReportModel } from "../../src/lib/tars/report-model";
import type { TarsResponsibility } from "../../src/lib/tars/types";
import { isTarsFollowedRun, isTarsObservingUserRun } from "../../src/lib/tars/ownership";
import { isTarsStorageBusy, TarsStorageBusyError, type TarsConversationStore, type TarsProposalRef } from "../persistence/tars-conversation-store";
import type { TarsStore } from "../persistence/tars-store";
import { parseGitRemoteRepository } from "./git-remote-repository";

/**
 * The host's one publish path. A word proposal's confirmation and a click on
 * a card opened from the tray or the report both arrive here, are recorded by
 * request id, and are admitted against the saved responsibility and the
 * workspace as it is now; nothing the renderer or the model says about
 * eligibility is trusted. Steps run in the execution workspace with argument
 * arrays, save their progress on the responsibility and resume after a
 * failure. It never merges, never force-pushes and never pushes the base branch.
 */

export interface TarsCommandResult { ok: boolean; code: number | null; stdout: string; stderr: string; stdoutTruncated?: boolean }
/** Runs publication commands with argument arrays, never through a shell. */
export type TarsPublishRunner = (command: "git" | "gh" | "ssh", args: readonly string[], cwd: string) => Promise<TarsCommandResult>;

/** Where the work is: the execution workspace's directory and the base (the source workspace's branch, else the repository default). */
export interface TarsPublishWorkspace { path: string; base: string | null; repositoryName: string }

export interface TarsPublishPorts {
  conversations: Pick<TarsConversationStore, "recordPublish" | "holdPublish" | "settlePublish" | "getPublish" | "getReceipt" | "isPublishProposalOpen" | "listPublishes" | "hasOpenDelivery">;
  responsibilities: Pick<TarsStore, "get" | "patch" | "snapshot">;
  /** Null when the execution workspace is no longer registered or its directory is gone. */
  resolveWorkspace: (row: TarsResponsibility) => Promise<TarsPublishWorkspace | null>;
  /** The frozen report the body is built from; null when the run cannot be read. */
  readReport: (row: TarsResponsibility) => Promise<Pick<TarsReportModel, "state" | "criteria" | "evidenceGroups" | "frozenAt" | "finalRevision" | "outcome" | "publicationRevision"> | null>;
  readRevision?: (cwd: string) => Promise<WorkspaceRevision>;
  run: TarsPublishRunner;
  now?: () => string;
  /** Waits before re-reading a pull request whose head has not caught up with the push yet. */
  wait?: (ms: number) => Promise<void>;
  onError?: (error: unknown) => void;
}

/** GitHub moves an open pull request's head to a pushed commit asynchronously. */
const PULL_REQUEST_HEAD_REFRESH_MS = 2_000;

export class TarsPublishRejection extends Error {
  constructor(readonly reason: TarsPublishReason, message: string) { super(message); this.name = "TarsPublishRejection"; }
}

const refuse = (reason: TarsPublishReason, message: string): never => { throw new TarsPublishRejection(reason, message); };

/**
 * What the saved responsibility alone decides, at proposal and at
 * confirmation: Tars owns it, it completed with Stave's verification, the
 * revision is the one the user saw, it has an execution workspace and its
 * pull request is not open yet.
 */
export function admitTarsPublish(row: TarsResponsibility | null, request: { expectedRevision: number }): TarsResponsibility {
  if (!row) return refuse("notOwned", "The responsibility is not owned by the personal representative.");
  if (row.executionPending) refuse("inProgress", "A continuation is still being reconciled. Wait for its result.");
  // No publication goal Tars was given covers a run the user started in the work's task.
  if (isTarsObservingUserRun(row)) refuse("notOwned", "This is your own run in the work's task; Tars does not publish it. Publish it yourself if you want it.");
  if (row.state !== "completed" && row.state !== "resultReady") refuse("notCompleted", "Only verified execution results can be published.");
  if (row.state === "resultReady" && tarsResultStanding(row) === null)
    refuse("notVerified", "This restored result needs verification before publishing.");
  if (row.detailCode === "acceptedWithoutVerification")
    refuse("notVerified", "Stave did not verify this work; it was accepted as done without a check. Publish it yourself if you want it.");
  if (row.revision !== request.expectedRevision) refuse("stale", "The responsibility changed. Refresh before publishing.");
  if (row.publication?.state === "opened" && !tarsCanUpdatePublication(row)) refuse("alreadyPublished", "Its pull request is already open.");
  if (!row.executionWorkspaceId) refuse("noWorkspace", "The work has no execution workspace.");
  return row;
}

/** What the workspace and GitHub say right now; every field the card shows, and the first reason it cannot publish. */
interface TarsPublishFacts {
  cwd: string | null;
  base: string | null;
  sourceBase: string | null;
  /** The intended base that origin does not have, when `base` is the remote default that replaced it in this read. */
  missingBase: string | null;
  head: string;
  repository: string | null;
  repositoryUrl: string | null;
  repoFlag?: string;
  /** Uncommitted paths. */
  dirty: string[];
  changedFiles: number | null;
  /** Commits ahead of the base; null when the base could not be read. */
  ahead: number | null;
  reason: TarsPublishReason | null;
  error: string | null;
}

function diagnostic(result: TarsCommandResult, fallback: string) {
  return (`${result.stderr}\n${result.stdout}`.trim() || fallback).slice(0, 1_500);
}

function ghMissing(result: TarsCommandResult) {
  return /ENOENT|command not found|not recognized/i.test(`${result.stderr} ${result.stdout}`);
}

function ghSignedOut(result: TarsCommandResult) {
  return /not logged in|gh auth login|authentication/i.test(`${result.stderr} ${result.stdout}`);
}

const nulSeparated = (stdout: string) => stdout.split("\0").filter(Boolean);

/** `git status --porcelain -z` entries; a rename's second path (its source) is skipped. */
function statusPaths(stdout: string) {
  const entries = nulSeparated(stdout);
  const paths: string[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!;
    paths.push(entry.slice(3));
    if (/^[RC]/.test(entry)) index += 1;
  }
  return paths;
}

async function readOriginRefs(git: (args: readonly string[]) => Promise<TarsCommandResult>, branches: readonly string[]) {
  const requested = new Set(branches.map((branch) => `refs/heads/${branch}`));
  const result = await git(["ls-remote", "--symref", "--", "origin", "HEAD", ...requested]);
  if (!result.ok || result.stdoutTruncated) return null;
  const commits = new Map<string, string>();
  let defaultBranch: string | null = null;
  for (const line of result.stdout.trimEnd().split("\n").filter(Boolean)) {
    const [value, ref, extra] = line.split("\t");
    if (!value || !ref || extra !== undefined) return null;
    // Git matches ref patterns at slash boundaries, so HEAD can also match topic/HEAD.
    if (ref !== "HEAD" && !requested.has(ref)) continue;
    const defaultRef = ref === "HEAD" ? /^ref: refs\/heads\/([^\s]+)$/.exec(value) : null;
    if (defaultRef && defaultRef[1]!.length <= 255) defaultBranch = defaultRef[1]!;
    else if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) commits.set(ref, value);
    else return null;
  }
  return { commits, defaultBranch: commits.has("HEAD") ? defaultBranch : null };
}

/** Resolve an SSH alias without connecting. Only the effective hostname is used. */
async function resolveSshOrigin(ports: TarsPublishPorts, cwd: string, remote: string, host: string) {
  const target = /^(?:(?:ssh|git\+ssh|ssh\+git):\/\/([^/]+)\/|([^:/]+):[^/]+\/)/i.exec(remote.trim());
  const authority = (target?.[1] ?? target?.[2])?.match(/^(?:([\w.-]+)@)?([\w.-]+)(?::(\d+))?$/);
  if (!authority || authority[2]?.toLowerCase() !== host) return null;
  const result = await ports.run("ssh", ["-G", ...(authority[1] ? ["-l", authority[1]] : []),
    ...(authority[3] ? ["-p", authority[3]] : []), "--", host], cwd);
  const resolved = result.ok && !result.stdoutTruncated ? /^hostname ([\w.-]+)\s*$/m.exec(result.stdout)?.[1]?.toLowerCase() : null;
  return resolved && resolved !== host ? resolved : null;
}

async function inspect(row: TarsResponsibility, ports: TarsPublishPorts): Promise<TarsPublishFacts> {
  const head = row.publication?.number ? row.publication.branch : tarsPublishHeadBranch(row);
  const facts: TarsPublishFacts = { cwd: null, base: null, sourceBase: null, missingBase: null, head, repository: null, repositoryUrl: null, dirty: [], changedFiles: null, ahead: null, reason: null, error: null };
  const stop = (reason: TarsPublishReason, error: string) => { facts.reason ??= reason; facts.error ??= error; return facts; };
  const workspace = row.executionWorkspaceId ? await ports.resolveWorkspace(row) : null;
  if (!workspace) return stop("noWorkspace", "The work's execution workspace is no longer available.");
  facts.cwd = workspace.path;
  // File consumers start at the verified remote branch, which can differ from the requester's branch.
  const sourceBase = row.mergedBase?.branch ?? workspace.base;
  facts.sourceBase = sourceBase;
  facts.base = row.publication?.base ?? sourceBase;
  facts.repository = workspace.repositoryName;
  const git = (args: readonly string[]) => ports.run("git", args, workspace.path);
  const current = await git(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!current.ok) return stop("noWorkspace", diagnostic(current, "The execution workspace is not a Git checkout."));
  // A rule-following name git refused falls back to `tars/<id>` (tars-host prepareWorkspace); both are this work's own.
  const fallback = `tars/${row.id}`;
  if (current.stdout.trim() === fallback && head !== fallback) facts.head = fallback;
  if (!sourceBase || sourceBase === facts.head || (row.mergedBase && facts.base !== sourceBase)) return stop("wrongBranch", "The source branch is unavailable or is the work's branch.");
  if (current.stdout.trim() !== facts.head) return stop("wrongBranch", `The workspace is on ${current.stdout.trim() || "a detached HEAD"}, not the work's branch ${facts.head}.`);
  if (row.publication && (sourceBase !== (row.publication.sourceBase ?? row.publication.base) || facts.head !== row.publication.branch))
    return stop("wrongBranch", "The publication target changed. Restore the confirmed head and base before retrying.");
  const remote = await git(["remote", "get-url", "origin"]);
  const origin = remote.ok ? parseGitRemoteRepository(remote.stdout) : null;
  if (!origin) return stop("noRemote", "The repository has no GitHub origin remote.");
  const refs = await readOriginRefs(git, [facts.base!]);
  if (!refs) return stop("baseUnavailable", "Could not read branches from origin.");
  if (!refs.commits.has(`refs/heads/${facts.base}`)) {
    // A base origin does not have is replaced by origin's default branch without asking; the publication records the change.
    if (row.mergedBase || row.publication?.url || row.publication?.number || !refs.defaultBranch || refs.defaultBranch === facts.head)
      return stop("baseUnavailable", "The pull request base is missing and cannot be switched to the remote default.");
    facts.missingBase = facts.base;
    facts.base = refs.defaultBranch;
  }
  if (facts.base === facts.head) return stop("wrongBranch", "The work's branch is the base branch; Tars never pushes to it.");
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (!status.ok) return stop("noWorkspace", diagnostic(status, "The workspace status could not be read."));
  facts.dirty = statusPaths(status.stdout);
  const changed = new Set(facts.dirty);
  const remoteCommit = refs.commits.get(`refs/heads/${facts.base}`) ?? refs.commits.get("HEAD");
  for (const candidate of [remoteCommit, `refs/remotes/origin/${facts.base}`, `refs/heads/${facts.base}`]) {
    if (!candidate) continue;
    const baseCommit = await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${candidate}^{commit}`]);
    if (!baseCommit.ok) continue;
    const sha = baseCommit.stdout.trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) continue;
    const count = await git(["rev-list", "--count", `${sha}..HEAD`]);
    if (!count.ok || !/^\d+$/.test(count.stdout.trim())) continue;
    facts.ahead = Number(count.stdout.trim());
    const diff = await git(["diff", "--name-only", "-z", `${sha}...HEAD`]);
    if (diff.ok) for (const file of nulSeparated(diff.stdout)) changed.add(file);
    break;
  }
  facts.changedFiles = changed.size;
  if (!row.publication?.commit) {
    if (facts.ahead === null) stop("baseUnavailable", "The base branch has no locally available commit history. Fetch the base branch before retrying.");
    else if (!changed.size && !facts.ahead) stop("noChanges", "Nothing is uncommitted and no commit is ahead of the base branch.");
  } else if (facts.missingBase && facts.ahead === 0) {
    // A commit saved against the missing base is not known to be ahead of the default that replaces it.
    stop("noChanges", `The remote default branch ${facts.base} already contains this work, so there is no pull request to open against it.`);
  }
  const readRepo = (name: string) => ports.run("gh", ["repo", "view", name, "--json", "nameWithOwner,url"], workspace.path);
  let repoName = `${origin.host}/${origin.owner}/${origin.name}`;
  let repo = await readRepo(repoName);
  if (!repo.ok && !ghMissing(repo)) {
    const resolved = await resolveSshOrigin(ports, workspace.path, remote.stdout, origin.host);
    if (resolved) {
      repoName = `${resolved}/${origin.owner}/${origin.name}`;
      repo = await readRepo(repoName);
    }
  }
  if (!repo.ok) {
    if (ghMissing(repo)) return stop("ghUnavailable", "GitHub CLI is not installed. Install `gh` first.");
    if (ghSignedOut(repo)) return stop("ghUnavailable", "GitHub CLI is not signed in. Run `gh auth login` first.");
    return stop("noRemote", diagnostic(repo, "The origin remote is not a GitHub repository."));
  }
  facts.repoFlag = `--repo=${repoName}`;
  try {
    const parsed = JSON.parse(repo.stdout) as { nameWithOwner?: unknown; url?: unknown };
    if (typeof parsed.nameWithOwner === "string" && parsed.nameWithOwner) facts.repository = parsed.nameWithOwner.slice(0, 300);
    if (typeof parsed.url === "string" && /^https?:\/\/\S+$/.test(parsed.url)) facts.repositoryUrl = parsed.url.slice(0, 2_048);
  } catch { /* The repository resolved; its name stays the folder's. */ }
  if (row.publication?.number && row.publication.url) {
    const current = await ports.run("gh", [...tarsPublishCommands.view(row.publication.number), facts.repoFlag], workspace.path);
    const live = current.ok ? parsePullRequest(current.stdout) : null;
    if (live?.state !== "OPEN" || live.isCrossRepository !== false || live.headRefName !== facts.head || live.baseRefName !== facts.base || live.url !== row.publication.url)
      stop("alreadyPublished", "The original pull request is no longer open between the work's branch and its base branch.");
  }
  return facts;
}

/** The commands run against the work's own head and base, without a force push. */
const PULL_REQUEST_FIELDS = "state,number,url,baseRefName,headRefName,headRefOid,isCrossRepository";

export const tarsPublishCommands = {
  // The commit the card published, by its SHA: a branch that moved after the commit step is not what gets pushed.
  push: (head: string, commit: string): string[] => ["push", "origin", `${commit}:refs/heads/${head}`],
  existing: (head: string, base: string): string[] => ["pr", "list", `--head=${head}`, `--base=${base}`, "--state=open", `--json=${PULL_REQUEST_FIELDS}`],
  view: (number: number): string[] => ["pr", "view", String(number), `--json=${PULL_REQUEST_FIELDS}`],
  /** A comment on a pull request that is already open: its body was written for an earlier result and is not rewritten. */
  note: (number: number, body: string): string[] => ["pr", "comment", String(number), `--body=${body}`],
  // `--flag=value`, so a title or body that starts with "-" can never read as another flag.
  create: (args: { base: string; head: string; title: string; body: string; draft: boolean }): string[] =>
    ["pr", "create", ...(args.draft ? ["--draft"] : []), `--base=${args.base}`, `--head=${args.head}`, `--title=${args.title}`, `--body=${args.body}`],
};

type LivePullRequest = { state?: string; number?: number; url?: string; baseRefName?: string; headRefName?: string; headRefOid?: string; isCrossRepository?: boolean };

function parsePullRequest(stdout: string): LivePullRequest | null {
  try { return JSON.parse(stdout); } catch { return null; }
}

function matchingPullRequest(pr: LivePullRequest | null, base: string, head: string, commit: string) {
  if (pr?.state !== "OPEN" || pr.isCrossRepository !== false || pr.baseRefName !== base || pr.headRefName !== head || pr.headRefOid !== commit ||
      typeof pr.url !== "string" || !/^https?:\/\/\S+$/.test(pr.url)) return null;
  const number = tarsPullRequestNumber(pr.url);
  return number !== null && pr.number === number ? { url: pr.url, number } : null;
}

function findExistingPullRequest(stdout: string, base: string, head: string, commit: string) {
  try {
    const rows = JSON.parse(stdout) as LivePullRequest[];
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const match = matchingPullRequest(row, base, head, commit);
        if (match) return match;
      }
    }
  } catch { /* Fall through to the create path. */ }
  return null;
}

function lastUrl(text: string) {
  return text.match(/https?:\/\/\S+/g)?.at(-1) ?? null;
}

class TarsPublishStepFailure extends Error {
  constructor(readonly step: TarsPublicationStep, readonly reason: TarsPublishReason, message: string) { super(message); this.name = "TarsPublishStepFailure"; }
}

export function createTarsPublisher(ports: TarsPublishPorts) {
  const now = ports.now ?? (() => new Date().toISOString());
  const wait = ports.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // One publish per responsibility at a time; a repeated request id joins the running one.
  const inflight = new Map<string, { requestId: string; promise: Promise<TarsPublishResult> }>();

  /** Saves the publication on the current row, which only this path writes once the work completed. */
  function save(id: string, publication: TarsPublication) {
    for (let attempt = 0; ; attempt += 1) {
      const row = ports.responsibilities.get(id);
      if (!row) throw new TarsPublishRejection("notOwned", "The responsibility is not owned by the personal representative.");
      if (row.executionPending || ports.conversations.hasOpenDelivery(id))
        refuse("inProgress", "Follow-up work is queued or starting. Wait for its result before publishing.");
      if (publication.agentRunId && publication.agentRunId !== row.agentRunId)
        throw new TarsPublishRejection("stale", "The execution changed during publication.");
      try { return ports.responsibilities.patch(id, row.revision, { publication, ...(publication.state === "opened" && row.completionGoal === "pullRequest"
          ? { state: "completed" as const } : {}) }, now()); }
      catch (error) {
        // Only a concurrent revision bump is retried; a lock wait or invalid state is not.
        if (attempt >= 2 || isTarsStorageBusy(error) || !/changed/i.test(error instanceof Error ? error.message : "")) throw error;
      }
    }
  }

  async function execute(row: TarsResponsibility, record: TarsPublishRecord, facts: TarsPublishFacts): Promise<TarsPublication> {
    const cwd = facts.cwd!;
    const base = facts.base!;
    const head = facts.head;
    const git = (args: readonly string[]) => ports.run("git", args, cwd);
    const gh = (args: readonly string[]) => ports.run("gh", [...args, facts.repoFlag!], cwd);
    const updating = tarsCanUpdatePublication(row);
    const previous = updating ? null : row.publication ?? null;
    const openPr = row.publication?.number && row.publication.url ? row.publication : null;
    let publication: TarsPublication = {
      ...(openPr?.watch ? { watch: updating ? { ...openPr.watch, startedAt: now(), nextAt: now(), polls: 0, stopped: null } : openPr.watch } : {}),
      ...(row.agentRunId ? { agentRunId: row.agentRunId } : {}),
      state: "committing", failedStep: null, commit: previous?.commit ?? null, branch: head, base,
      ...(facts.sourceBase && facts.sourceBase !== base ? { sourceBase: facts.sourceBase } : {}),
      // A step already done keeps the words it was done with.
      commitMessage: previous?.commit ? previous.commitMessage : record.commitMessage, title: record.title,
      url: openPr?.url ?? null, number: openPr?.number ?? null, error: null, reason: null, updatedAt: now(),
    };
    let step = tarsPublicationResumeStep(previous) ?? "commit";
    const advance = (patch: Partial<TarsPublication>) => {
      publication = { ...publication, ...patch, updatedAt: now() };
      save(row.id, publication);
    };
    const fail = (reason: TarsPublishReason, message: string): never => { throw new TarsPublishStepFailure(step, reason, message); };
    const onBranch = async () => {
      const current = await git(["rev-parse", "--abbrev-ref", "HEAD"]);
      if (!current.ok || current.stdout.trim() !== head) fail("wrongBranch", `The workspace is no longer on the work's branch ${head}.`);
    };
    const report = await ports.readReport(row);
    const verify = async () => {
      const beforeHead = await git(["rev-parse", "HEAD"]);
      const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
      const revision = await (ports.readRevision ?? readWorkspaceRevision)(cwd);
      if (report?.state !== "frozen" || report.outcome !== "completed" || !status.ok || status.stdout || !revisionsMatch(report.publicationRevision, revision))
        fail("notVerified", "The workspace changed or has uncommitted edits. Commit and verify the current work before publishing.");
      const sha = await git(["rev-parse", "HEAD"]);
      if (!beforeHead.ok || beforeHead.stdout !== sha.stdout || !sha.ok || !/^[0-9a-f]{40,64}$/.test(sha.stdout.trim()) || publication.commit && publication.commit !== sha.stdout.trim())
        fail("notVerified", "The verified HEAD changed. Verify the current work before publishing.");
      return sha.stdout.trim();
    };
    // A pull request that was already open keeps its body, so a result Stave could not verify is disclosed in a comment.
    const noteUnverified = async (number: number | null | undefined) => {
      if (tarsResultStanding(row) !== "unverified" || !number) return;
      const noted = await gh(tarsPublishCommands.note(number, TARS_UNVERIFIED_NOTE));
      if (!noted.ok) fail(ghMissing(noted) || ghSignedOut(noted) ? "ghUnavailable" : "publishFailed", diagnostic(noted, "gh pr comment failed."));
    };
    const pushVerified = async (commit: string) => {
      await onBranch();
      if (await verify() !== commit) fail("notVerified", "The verified commit changed before pushing.");
      step = "push";
      advance({ state: "committed" });
      const pushed = await git(tarsPublishCommands.push(head, commit));
      if (!pushed.ok) fail("publishFailed", diagnostic(pushed, "git push failed."));
      advance({ state: "pushed" });
      step = "pr";
    };
    try {
      const verifiedHead = await verify();
      const resumingPr = step === "pr";
      if (step === "commit") {
        advance({ state: "committing" });
        await onBranch();
        if (!facts.ahead) fail("noChanges", "No commit is ahead of the base branch.");
        publication = { ...publication, commit: verifiedHead };
        step = "push";
      } else if (resumingPr) advance({ state: "pushed" });
      if (!publication.commit || publication.commit !== verifiedHead)
        fail("notVerified", "The verified commit no longer matches the saved publication.");
      if (!(await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${verifiedHead}^{commit}`])).ok)
        fail("publishFailed", "The verified commit no longer exists. Commit and verify the current work before publishing.");
      if (step === "push") await pushVerified(verifiedHead);
      const verifyPullRequest = async (url: string) => {
        const number = tarsPullRequestNumber(url);
        if (number === null) return null;
        const read = async () => {
          const current = await gh(tarsPublishCommands.view(number));
          if (!current.ok && (ghMissing(current) || ghSignedOut(current)))
            fail("ghUnavailable", diagnostic(current, "GitHub CLI is unavailable."));
          return current.ok ? parsePullRequest(current.stdout) : null;
        };
        let pr = await read();
        // Right pull request, head not yet at the pushed commit: re-read once before calling it the wrong commit.
        if (pr && pr.headRefOid !== verifiedHead && matchingPullRequest({ ...pr, headRefOid: verifiedHead }, base, head, verifiedHead)) {
          await wait(PULL_REQUEST_HEAD_REFRESH_MS);
          pr = await read();
        }
        const live = matchingPullRequest(pr, base, head, verifiedHead);
        return live?.url === url ? live : null;
      };
      if (openPr) {
        if (!await verifyPullRequest(openPr.url!))
          fail("publishFailed", `The original pull request could not be verified against ${base} at the published commit.`);
        await noteUnverified(openPr.number);
        advance({ state: "opened", url: openPr.url, number: openPr.number, existing: true });
        return publication;
      }
      const readExisting = async () => {
        const listed = await gh(tarsPublishCommands.existing(head, base));
        if (!listed.ok && (ghMissing(listed) || ghSignedOut(listed))) fail("ghUnavailable", diagnostic(listed, "GitHub CLI is unavailable."));
        return listed.ok ? findExistingPullRequest(listed.stdout, base, head, verifiedHead) : null;
      };
      let opened = await readExisting();
      let existing = opened !== null;
      if (!opened) {
        await verify();
        let remote = await readOriginRefs(git, [head]);
        const headRef = `refs/heads/${head}`;
        if (resumingPr && remote && !remote.commits.has(headRef)) {
          await pushVerified(verifiedHead);
          remote = await readOriginRefs(git, [head]);
        }
        if (remote?.commits.get(headRef) !== verifiedHead)
          fail("publishFailed", "The remote work branch does not point to the verified commit. Check the branch before retrying.");
        const body = buildTarsPublicationBody({ title: row.title, report, source: record.source, unverified: tarsResultStanding(row) === "unverified",
          baseChange: publication.sourceBase ? { base, sourceBase: publication.sourceBase } : null });
        const draft = tarsResultStanding(row) !== "verified";
        const created = await gh(tarsPublishCommands.create({ base, head, title: record.title, body, draft }));
        if (!created.ok && (ghMissing(created) || ghSignedOut(created))) fail("ghUnavailable", diagnostic(created, "GitHub CLI is unavailable."));
        const url = created.ok || /already exists/i.test(created.stderr) ? lastUrl(`${created.stderr}\n${created.stdout}`) : null;
        existing = !created.ok;
        // A lost response or concurrent creation can leave the exact PR open. Reconcile by reading GitHub before reporting a failure.
        opened = (url ? await verifyPullRequest(url) : null) ?? await readExisting();
        if (!opened) fail("publishFailed", created.ok
          ? `Could not verify an open pull request from ${head} into ${base} at the published commit.`
          : diagnostic(created, "gh pr create failed."));
      }
      // Found open, or created by someone else meanwhile: this publication did not write its body.
      if (existing) await noteUnverified(opened!.number);
      advance({ state: "opened", url: opened!.url, number: opened!.number, ...(existing ? { existing: true } : {}) });
      return publication;
    } catch (error) {
      if (isTarsStorageBusy(error)) throw error;
      const failure = error instanceof TarsPublishStepFailure ? error
        : new TarsPublishStepFailure(step, error instanceof TarsPublishRejection ? error.reason : "publishFailed",
          error instanceof Error ? error.message : "The publish step failed.");
      publication = { ...publication, state: "failed", failedStep: failure.step, reason: failure.reason,
        error: failure.message.slice(0, 2_000) || "The publish step failed.", updatedAt: now() };
      try { save(row.id, publication); } catch (saveError) { ports.onError?.(saveError); }
      throw failure;
    }
  }

  /**
   * An automatic publication refused before its first step leaves no card the
   * user saw, so the refusal is saved on the result as a failed publication:
   * the work then asks the user (`isTarsPublicationFailed`) with the reason and
   * the same Retry a failed step offers. Only for a result that still waits at
   * the revision it was admitted at, has no publication yet and whose branches
   * were read; a confirmation the user clicked already shows its refusal.
   */
  function noteAutomaticRefusal(record: TarsPublishRecord, facts: TarsPublishFacts, reason: TarsPublishReason, error: string) {
    const base = facts.sourceBase ?? facts.base;
    const row = ports.responsibilities.get(record.responsibilityId);
    if (record.source !== "automatic" || !base || !row || row.state !== "resultReady" || row.publication || row.revision !== record.expectedRevision) return;
    try {
      save(row.id, { ...(row.agentRunId ? { agentRunId: row.agentRunId } : {}), state: "failed", failedStep: "commit", commit: null,
        branch: facts.head, base, commitMessage: record.commitMessage, title: record.title, url: null, number: null,
        error: error.slice(0, 2_000) || "The work could not be published.", reason, updatedAt: now() });
    } catch (saveError) { if (!(saveError instanceof TarsPublishRejection)) ports.onError?.(saveError); }
  }

  async function settle(record: TarsPublishRecord, checkPolicy?: () => boolean): Promise<TarsPublishResult> {
    const reject = (reason: TarsPublishReason, error: string) => ({ record: ports.conversations.settlePublish(record.requestId, { status: "rejected", reason, error }, now()) });
    // A retry of this same request after a lock wait finds the revision moved by its own saved steps;
    // it was admitted at its revision before it started, so it continues instead of reading as stale.
    const admit = () => {
      const row = ports.responsibilities.get(record.responsibilityId);
      if (ports.conversations.hasOpenDelivery(record.responsibilityId))
        refuse("inProgress", "Follow-up work is queued. Wait for its result before publishing.");
      const startedHere = row?.publication !== undefined && isTarsPublicationUnfinished(row.publication) && row.publication.updatedAt >= record.createdAt;
      return admitTarsPublish(row, startedHere ? { expectedRevision: row!.revision } : record);
    };
    const requiresConfirmation = () => record.source === "automatic" &&
      (isTarsFollowedRun(ports.responsibilities.get(record.responsibilityId)) || checkPolicy?.());
    const hold = () => record.proposal ? { record: ports.conversations.holdPublish(record.requestId, now()) }
      : reject("notOwned", "Publishing the result of your own run requires confirmation.");
    try {
      if (requiresConfirmation()) return hold();
      const row = admit();
      const facts = await inspect(row, ports);
      if (requiresConfirmation()) return hold();
      if (facts.reason) {
        noteAutomaticRefusal(record, facts, facts.reason, facts.error ?? "The work cannot be published.");
        return reject(facts.reason, facts.error ?? "The work cannot be published.");
      }
      const expectedBase = record.expectedBase ?? row.publication?.base ?? facts.sourceBase;
      // Expecting the base origin no longer has is not staleness: the remote default replaces it, for automatic and confirmed publishes alike.
      if (expectedBase !== facts.base && expectedBase !== facts.missingBase) {
        noteAutomaticRefusal(record, facts, "stale", "The remote base changed. Open the publication card again to confirm the current base.");
        return reject("stale", "The remote base changed. Open the publication card again to confirm the current base.");
      }
      // Re-read after the asynchronous inspection: the work must still be where the user saw it.
      const current = admit();
      const publication = await execute(current, record, facts);
      return { record: ports.conversations.settlePublish(record.requestId,
        { status: "applied", url: publication.url!, number: publication.number, existing: publication.existing,
          base: publication.base, sourceBase: publication.sourceBase }, now()) };
    } catch (error) {
      if (isTarsStorageBusy(error)) throw new TarsStorageBusyError();
      if (error instanceof TarsPublishRejection || error instanceof TarsPublishStepFailure) return reject(error.reason, error.message);
      return reject("unknown", (error instanceof Error ? error.message : "The work could not be published.").slice(0, 2_000) || "The work could not be published.");
    }
  }

  /**
   * A confirmation names its proposal by request id and must repeat it
   * exactly: it may only publish what the user was shown.
   */
  function confirmedProposal(input: { requestId: string; responsibilityId: string; expectedRevision: number; source: TarsPublishRecord["source"] }): TarsProposalRef | null {
    const ref = parseTarsPublishProposalRequestId(input.requestId);
    if (!ref) return null;
    const action = ports.conversations.getReceipt(ref.messageId, ref.actionIndex)?.action;
    const record = ports.conversations.getPublish(input.requestId);
    const expectedRevision = record?.status === "awaitingConfirmation" && input.source !== "automatic"
      ? ports.responsibilities.get(input.responsibilityId)?.revision
      : record?.expectedRevision ?? (action?.kind === "publish" ? action.expectedRevision : null);
    if (action?.kind !== "publish" || action.responsibilityId !== input.responsibilityId || expectedRevision !== input.expectedRevision)
      throw new Error("This confirmation does not match its proposal.");
    if (!ports.conversations.isPublishProposalOpen(ref, input.requestId)) throw new Error("This proposal is not awaiting confirmation.");
    return ref;
  }

  return {
    /** A live read even when no publication has been attempted. */
    async remoteBranch(rawInput: unknown): Promise<TarsRemoteWorkBranch> {
      const { responsibilityId } = TarsPublishPreviewInputSchema.parse(rawInput);
      const row = ports.responsibilities.get(responsibilityId);
      if (!row) throw new Error("The responsibility is not owned by the personal representative.");
      let branch = row.publication?.branch ?? tarsPublishHeadBranch(row);
      const workspace = row.executionWorkspaceId ? await ports.resolveWorkspace(row) : null;
      if (!workspace) return { branch, status: "unavailable", commit: null };
      const git = (args: readonly string[]) => ports.run("git", args, workspace.path);
      if (!row.publication) {
        const current = await git(["rev-parse", "--abbrev-ref", "HEAD"]);
        if (current.ok && current.stdout.trim() === `tars/${row.id}`) branch = `tars/${row.id}`;
      }
      const refs = await readOriginRefs(git, [branch]);
      const commit = refs?.commits.get(`refs/heads/${branch}`) ?? null;
      return { branch, status: !refs ? "unavailable" : commit ? "present" : "missing", commit };
    },
    /** Confirms one card. Recorded first, admitted and run once; a repeated request id returns the same outcome. */
    async publish(rawInput: unknown, checkPolicy?: () => boolean): Promise<TarsPublishResult> {
      const input = TarsPublishInputSchema.parse(rawInput);
      const running = inflight.get(input.responsibilityId);
      if (running?.requestId === input.requestId) return running.promise;
      try {
        const proposal = confirmedProposal(input);
        const record = ports.conversations.recordPublish(input, proposal, now());
        if (record.status !== "pending") return { record };
        if (running) return { record: ports.conversations.settlePublish(record.requestId,
          { status: "rejected", reason: "inProgress", error: "Another publish of this work is running." }, now()) };
        const promise = settle(record, checkPolicy).finally(() => inflight.delete(input.responsibilityId));
        inflight.set(input.responsibilityId, { requestId: input.requestId, promise });
        return await promise;
      } catch (error) {
        throw isTarsStorageBusy(error) ? new TarsStorageBusyError() : error;
      }
    },
    /** What the card shows: read only, so opening and closing a card never changes work. */
    async preview(rawInput: unknown): Promise<TarsPublishPreview> {
      const { responsibilityId } = TarsPublishPreviewInputSchema.parse(rawInput);
      const row = ports.responsibilities.get(responsibilityId);
      if (!row) throw new Error("The responsibility is not owned by the personal representative.");
      let reason: TarsPublishReason | null = null;
      try {
        if (ports.conversations.hasOpenDelivery(row.id)) refuse("inProgress", "Follow-up work is queued. Wait for its result before publishing.");
        admitTarsPublish(row, { expectedRevision: row.revision });
      } catch (error) { reason = error instanceof TarsPublishRejection ? error.reason : "unknown"; }
      const facts = reason === "notOwned" || reason === "noWorkspace" ? null : await inspect(row, ports);
      if (!reason && facts?.cwd) {
        const report = await ports.readReport(row);
        const revision = await (ports.readRevision ?? readWorkspaceRevision)(facts.cwd);
        if (facts.dirty.length || report?.state !== "frozen" || report.outcome !== "completed" || !revisionsMatch(report.publicationRevision, revision)) reason = "notVerified";
      }
      if (inflight.has(row.id)) reason ??= "inProgress";
      return TarsPublishPreviewSchema.parse({
        responsibilityId: row.id, revision: row.revision, reason: reason ?? facts?.reason ?? null,
        repository: facts?.repository ?? null, repositoryUrl: facts?.repositoryUrl ?? null, base: facts?.base ?? null,
        ...(facts?.base && facts.sourceBase && facts.sourceBase !== facts.base ? { sourceBase: facts.sourceBase } : {}),
        head: facts?.head ?? tarsPublishHeadBranch(row), changedFiles: facts?.changedFiles ?? null,
        body: buildTarsPublicationBody({ title: row.title, report: await ports.readReport(row), unverified: tarsResultStanding(row) === "unverified",
          baseChange: facts?.base && facts.sourceBase && facts.sourceBase !== facts.base ? { base: facts.base, sourceBase: facts.sourceBase } : null }), publication: row.publication ?? null,
      });
    },
    /**
     * After a restart nothing is running: an unfinished publication becomes
     * failed at the step it stopped in, and its pending confirmation is
     * settled, so the card offers Retry instead of waiting forever.
     */
    recover() {
      const at = now();
      for (const row of ports.responsibilities.snapshot().responsibilities) {
        if (!isTarsPublicationUnfinished(row.publication) || inflight.has(row.id)) continue;
        try {
          save(row.id, { ...row.publication!, state: "failed", failedStep: tarsPublicationResumeStep(row.publication) ?? "commit", reason: "publishFailed",
            error: "Publishing was interrupted before it finished. Retry to continue from the step that stopped.", updatedAt: at });
        } catch (error) { ports.onError?.(error); }
      }
      for (const record of ports.conversations.listPublishes(1_000)) {
        if (record.status !== "pending" || inflight.has(record.responsibilityId)) continue;
        try {
          if (record.source === "automatic" && record.proposal && isTarsFollowedRun(ports.responsibilities.get(record.responsibilityId))) {
            ports.conversations.holdPublish(record.requestId, at);
            continue;
          }
          ports.conversations.settlePublish(record.requestId, { status: "rejected", reason: "publishFailed",
            error: "Publishing was interrupted before it finished. Retry to continue from the step that stopped." }, at);
        } catch (error) { ports.onError?.(error); }
      }
    },
  };
}

/** For the proposal path: why a model's publish proposal cannot wait for confirmation, or null. */
export function tarsPublishProposalRefusal(row: TarsResponsibility | null, action: { expectedRevision: number }): { reason: TarsPublishReason; error: string } | null {
  try { admitTarsPublish(row, action); return null; }
  catch (error) {
    return error instanceof TarsPublishRejection ? { reason: error.reason, error: error.message } : { reason: "unknown", error: "The publish could not be admitted." };
  }
}
