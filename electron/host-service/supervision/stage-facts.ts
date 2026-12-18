/**
 * The I/O half of stage facts: git reads in the lead task's workspace and the
 * task's persisted messages. The extraction itself is pure
 * (`src/lib/agent-runs/facts.ts`).
 *
 * Also reads what an agent run leaves behind in its workspace (a pushed branch,
 * an open pull request) for the partial Agent run report.
 *
 * Used by: `electron/host-service/supervision/agent-run-runtime.ts`, wired in
 * `electron/host-service.ts`.
 */
import {
  extractStageFacts,
  parseDiffShortStat,
  type FactSourceMessage,
} from "../../../src/lib/agent-runs/facts";
import { AGENT_RUN_LIMITS, type StageFacts } from "../../../src/lib/agent-runs/domain";
import { isReviewOptionalDocument } from "../../../src/lib/agent-runs/review-finalization";
import type { AgentRunWorkspaceState } from "../../../src/lib/agent-runs/report";
import { parseGitRemoteRepository } from "../git-remote-repository";
import type { ScmCommandRunner } from "../scm-runtime";
import { readReviewRevision } from "./workspace-revision";

const GIT_TIMEOUT_MS = 15_000;
const SHA_PATTERN = /^[0-9a-f]{7,64}$/i;

async function git(run: ScmCommandRunner, cwd: string, commandArgs: string[]) {
  return run({ command: "git", commandArgs, cwd, timeoutMs: GIT_TIMEOUT_MS });
}

/** HEAD of the workspace, or null when it cannot be read. */
export async function readHeadSha(args: {
  cwd: string;
  run: ScmCommandRunner;
}): Promise<string | null> {
  const result = await git(args.run, args.cwd, ["rev-parse", "HEAD"]);
  const sha = result.stdout.trim();
  return result.ok && SHA_PATTERN.test(sha) ? sha : null;
}

/**
 * Tracked changes since the stage began, committed or not. Untracked files are
 * not counted: git reports them only once they are added.
 */
export async function readDiffSince(args: {
  cwd: string;
  sha: string;
  run: ScmCommandRunner;
}): Promise<StageFacts["diff"]> {
  if (!SHA_PATTERN.test(args.sha)) return null;
  const result = await git(args.run, args.cwd, ["diff", "--shortstat", args.sha]);
  return result.ok ? parseDiffShortStat(result.stdout) : null;
}

/**
 * The paths changed since the stage began, across HEAD, the index and the
 * worktree. Read each layer so a later layer cannot hide a code change in
 * another. Untracked files may predate the stage. Null when Git cannot answer.
 */
export async function readChangedPathsSince(args: {
  cwd: string;
  sha: string;
  run: ScmCommandRunner;
}): Promise<{ paths: string[]; truncated: boolean } | null> {
  if (!SHA_PATTERN.test(args.sha)) return null;
  // Keep both names of a rename, even when Git is configured to detect it.
  const diff = ["diff", "--name-only", "--no-renames", "--no-relative", "--ignore-submodules=none", "-z"];
  const results = await Promise.all([
    [...diff, args.sha, "HEAD", "--"],
    [...diff, "--cached", "HEAD", "--"],
    [...diff, "--"],
    ["ls-files", "--others", "--exclude-standard", "-z"],
  ].map((commandArgs) => git(args.run, args.cwd, commandArgs)));
  if (results.some((result) => !result.ok)) return null;
  const cut = results.some((result) => result.stdoutTruncated === true);
  const all = [...new Set(results.flatMap(completePaths))].sort();
  const limit = AGENT_RUN_LIMITS.facts.changedPaths;
  // Output cut by the runner's cap is an incomplete list, however short it is.
  return { paths: all.slice(0, limit), truncated: cut || all.length > limit };
}

/** NUL-terminated paths; after a cut, the text past the last NUL is a partial path and is dropped. */
function completePaths(result: { stdout: string; stdoutTruncated?: boolean }): string[] {
  const fields = result.stdout.split("\0");
  if (result.stdoutTruncated === true) fields.pop();
  return fields.filter(Boolean);
}

/** A squash or rebase may leave the original tip outside the default branch's history. */
async function mergedIntoDefault(run: ScmCommandRunner, cwd: string, commit: string): Promise<boolean> {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) return false;
  const base = await git(run, cwd, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  const ref = base.stdout.trim();
  const prefix = "refs/remotes/origin/";
  if (!base.ok || !ref.startsWith(prefix)) return false;
  if ((await git(run, cwd, ["merge-base", "--is-ancestor", commit, ref])).ok) return true;

  const branch = await git(run, cwd, ["branch", "--show-current"]);
  const head = branch.stdout.trim();
  if (!branch.ok || !head || head === ref.slice(prefix.length)) return false;
  const remote = await git(run, cwd, ["remote", "get-url", "origin"]);
  const repo = remote.ok && parseGitRemoteRepository(remote.stdout);
  if (!repo || repo.host !== "github.com") return false;
  const result = await run({
    command: "gh", cwd, timeoutMs: 5_000,
    commandArgs: ["pr", "list", "--repo", `github.com/${repo.owner}/${repo.name}`, "--head", head, "--state", "all",
      "--limit", "1", "--json", "state,headRefOid,headRefName,baseRefName,isCrossRepository"],
  });
  if (!result.ok || result.stdoutTruncated) return false;
  const [pr] = JSON.parse(result.stdout);
  return pr?.state === "MERGED" && pr.isCrossRepository === false && pr.headRefName === head &&
    pr.baseRefName === ref.slice(prefix.length) && pr.headRefOid === commit;
}

/** Bind committed changes to the very HEAD used by the final fingerprint.
 * Never subtract committed paths, even when their worktree bytes look unchanged.
 */
async function reviewScopeSince(
  run: ScmCommandRunner, cwd: string, start: string, head: string,
  baseline: NonNullable<StageFacts["reviewBaseline"]>, current: NonNullable<StageFacts["reviewBaseline"]>,
): Promise<StageFacts["reviewScope"]> {
  if (baseline.other !== current.other) return "other";
  let documents = baseline.documents !== current.documents;
  if (head !== start) {
    if (!SHA_PATTERN.test(start) || !SHA_PATTERN.test(head)) return "unknown";
    const result = await git(run, cwd, ["diff", "--name-only", "--no-renames", "--no-relative", "--ignore-submodules=none", "-z", start, head, "--"]);
    if (!result.ok || result.stdoutTruncated || result.stdout.includes("\uFFFD")) return "unknown";
    const paths = completePaths(result);
    if (!paths.every(isReviewOptionalDocument)) return "other";
    documents ||= paths.length > 0;
  }
  return documents ? "documents" : "unchanged";
}

/** Facts for one stage attempt from the turns it ran. */
export async function collectStageFacts(args: {
  cwd: string | null;
  startHeadSha: string | null;
  reviewBaseline?: StageFacts["reviewBaseline"];
  checkMergedCommit?: string;
  turnIds: ReadonlySet<string>;
  currentTurnId?: string;
  messages: readonly FactSourceMessage[];
  run: ScmCommandRunner;
}): Promise<StageFacts> {
  const diff =
    args.cwd && args.startHeadSha
      ? await readDiffSince({ cwd: args.cwd, sha: args.startHeadSha, run: args.run })
      : null;
  const changed =
    args.cwd && args.startHeadSha
      ? await readChangedPathsSince({ cwd: args.cwd, sha: args.startHeadSha, run: args.run })
      : null;
  // Finish any remote lookup before fingerprinting, so edits during the read invalidate the report.
  const commit = args.checkMergedCommit;
  const merged = args.cwd && commit && commit !== args.startHeadSha && changed && !changed.truncated &&
    !changed.paths.every(isReviewOptionalDocument) &&
    await mergedIntoDefault(args.run, args.cwd, commit).catch(() => false);
  const { workspaceRevision, snapshot } = args.cwd ? await readReviewRevision(args.cwd)
    : { workspaceRevision: { status: "unknown" as const, reason: "unavailable" as const }, snapshot: undefined };
  const reviewScope = args.reviewBaseline && args.cwd && args.startHeadSha && snapshot && changed && workspaceRevision.status === "known"
    ? await reviewScopeSince(args.run, args.cwd, args.startHeadSha, snapshot.head, args.reviewBaseline, snapshot.baseline)
    : args.reviewBaseline !== undefined ? "unknown" : undefined;
  return {
    ...(reviewScope ? { reviewScope } : {}),
    ...extractStageFacts({ messages: args.messages, turnIds: args.turnIds, currentTurnId: args.currentTurnId, diff }),
    ...(changed ? { changedPaths: changed.paths, ...(changed.truncated ? { changedPathsTruncated: true } : {}) } : {}),
    ...(merged && workspaceRevision.status === "known" && workspaceRevision.cleanCommit === commit ? { mergedWorkCommit: commit } : {}),
    workspaceRevision,
  };
}

/**
 * What outlives an agent run that ended short of its goal. Every read degrades to
 * "nothing left behind" rather than failing the report.
 */
export async function readAgentRunWorkspaceState(args: {
  cwd: string | null;
  run: ScmCommandRunner;
  readOpenPullRequest: (cwd: string) => Promise<AgentRunWorkspaceState["openPullRequest"]>;
}): Promise<AgentRunWorkspaceState> {
  const empty: AgentRunWorkspaceState = {
    branch: null,
    branchPushed: false,
    openPullRequest: null,
  };
  if (!args.cwd) return empty;
  const branchResult = await git(args.run, args.cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchResult.ok ? branchResult.stdout.trim() : "";
  if (!branch || branch === "HEAD") return empty;
  const upstream = await git(args.run, args.cwd, [
    "rev-parse",
    "--abbrev-ref",
    "--symbolic-full-name",
    "@{upstream}",
  ]);
  // Pushed only when it tracks a remote branch of its own name: an older
  // workspace branch still tracks the `origin/main` it was started from.
  const upstreamName = upstream.ok ? upstream.stdout.trim() : "";
  if (!upstreamName.endsWith(`/${branch}`)) return { ...empty, branch };
  let openPullRequest: AgentRunWorkspaceState["openPullRequest"] = null;
  try {
    openPullRequest = await args.readOpenPullRequest(args.cwd);
  } catch {
    openPullRequest = null;
  }
  return { branch, branchPushed: true, openPullRequest };
}
