/**
 * Runs "Tidy finished workspaces" for one repository: reads the evidence
 * `workspace-tidy.ts` asks for, then archives or deletes through the cleanup
 * runtime's ordinary action, which checks every row again with the workspace's
 * execution stopped. Evidence is read in the order of its cost: ancestry, then
 * pull requests, then content.
 *
 * A dry run stops before the first action, so it changes no ref, worktree,
 * registry or state. Automatic mode runs the same two conditions for the
 * repositories the user opted in; it has no inactivity rule.
 *
 * Used by: `workspace-cleanup-runtime.ts`.
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import type { WorkspaceAutomaticTidyArgs, WorkspaceAutomaticTidyResult, WorkspaceCleanupActArgs, WorkspaceCleanupResult, WorkspaceCleanupRow, WorkspaceTidyArgs, WorkspaceTidyReport } from "../../src/lib/workspace-cleanup-contract";
import { WorkspaceAutomaticTidyArgsSchema, WorkspaceTidyArgsSchema } from "../../src/lib/workspace-cleanup-contract";
import { runCommandArgs } from "../main/utils/command";
import { ensureGhAuth } from "./gh-auth";
import { defaultBranchCommits, type MergeEvidenceGit } from "./workspace-branch-merge";
import { classifyTidyRow, parseMergedPullRequests, reflogLatestWork, tidyLeftReason, tidyReasonCodes, type MergedPullRequestHead, type TidyDecision, type TidyEvidenceRead } from "./workspace-tidy";

const canonical = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };
/** From this many leftover branches on, merged pull requests are read in one list instead of one read per branch. */
export const TIDY_PULL_REQUEST_BATCH_MIN = 4;

/**
 * The repository's most recently merged pull requests in one read. Null when
 * `gh` is missing, signed out or fails: pull request evidence is then absent
 * and tidy works from Git evidence alone.
 */
export async function readMergedPullRequests(cwd: string, limit: number, run: typeof runCommandArgs = runCommandArgs): Promise<MergedPullRequestHead[] | null> {
  if (!(await ensureGhAuth({ cwd, runCommand: run })).ok) return null;
  const listed = await run({ command: "gh", commandArgs: ["pr", "list", "--state", "merged", "--json", "headRefName,headRefOid,baseRefName,number", "--limit", String(limit)], cwd });
  return listed.ok ? parseMergedPullRequests(listed.stdout) : null;
}

export interface WorkspaceTidyPorts {
  store: () => { loadRepositoryRegistry(): Array<{ repositoryPath: string; defaultBranch: string; linkedWorkspacePaths?: string[] }> };
  git: MergeEvidenceGit;
  /** One repository's cleanup rows from a plain list, leftover branches included. */
  rows: (repositoryPath: string) => Promise<WorkspaceCleanupRow[]>;
  /**
   * The ordinary cleanup action without a confirmation. `guard` runs once the workspace's
   * execution is stopped, with the row as the action just read it again.
   */
  act: (args: WorkspaceCleanupActArgs, automatic: boolean, guard: (current: WorkspaceCleanupRow) => Promise<string | null>) => Promise<WorkspaceCleanupResult>;
  held: (workspaceId: string, repositoryPath: string) => string | null;
  /**
   * The branch's merged pull request when the tip is its head or behind it: the branch it
   * merged into and its head commit. Read again each time, so one that merged since counts.
   */
  mergedPullRequest: (repositoryPath: string, branch: string, tip: string) => Promise<MergedPullRequest | null>;
  mergedByContent: (repositoryPath: string, tip: string, defaultBranch: string) => Promise<boolean>;
  mergedPullRequests: (repositoryPath: string, limit: number) => Promise<MergedPullRequestHead[] | null>;
  /** Keeps a batched answer for the action's own check of the same tip. */
  rememberMergedPullRequest: (repositoryPath: string, branch: string, tip: string, pullRequest: MergedPullRequest) => void;
  /**
   * A reason code when an archive nobody confirms would lose files: an edit Git hides from
   * status, or an ignored file the archive should keep a copy of and cannot. Null when it would not.
   */
  archiveFilesUnsafe: (workspacePath: string, workspaceId: string) => Promise<string | null>;
  /**
   * Whether the archive would keep a copy of any ignored file. The copies come back only when the
   * workspace is restored onto its branch, so such a workspace is archived without deleting it.
   */
  archiveKeepsCopies: (workspacePath: string) => Promise<boolean>;
  /** An automatic action on this row failed within the last day. */
  recentlyFailed: (repositoryPath: string, rowId: string) => boolean;
  /** Canonical paths of the repositories that tidy automatically, in the cleanup state. */
  automatic: { read: () => string[]; write: (paths: string[]) => void };
}

/** The branch a pull request merged into and its head commit. */
export interface MergedPullRequest { base: string; head: string }

/**
 * `tip` is the branch commit the evidence was read for; empty when none was read.
 * `pullRequest` is the merged pull request the evidence rests on, kept so the action's check
 * reads the reflog and Git again without asking GitHub again. `keepBranch`: see `archiveKeepsCopies`.
 */
type Planned = { row: WorkspaceCleanupRow; decision: Extract<TidyDecision, { kind: "tidy" | "left" }>; tip: string; pullRequest?: MergedPullRequest; keepBranch?: boolean };

export function createWorkspaceTidy(ports: WorkspaceTidyPorts) {
  const registered = (repositoryPath: string) => ports.store().loadRepositoryRegistry().find(repo => canonical(repo.repositoryPath) === canonical(repositoryPath));
  const branchTip = async (repositoryPath: string, branch: string) => {
    const resolved = await ports.git(repositoryPath, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    return resolved.ok ? resolved.stdout.trim() : "";
  };
  /** What keeps a delegated child. A delegation that cannot be read keeps the row: unknown is never "not held". */
  const heldBy = (row: WorkspaceCleanupRow, repositoryPath: string) => {
    if (row.branchOnly || row.archived) return null;
    try { return ports.held(row.id, repositoryPath); } catch { return "checksUnavailable"; }
  };
  /**
   * The pull request in the batch that merged this branch at its tip, or at a head the tip is
   * behind. One that merged into `preferredBase` wins over an earlier entry for another branch.
   */
  async function mergedInBatch(repositoryPath: string, branch: string, tip: string, batch: readonly MergedPullRequestHead[], preferredBase: string): Promise<MergedPullRequest | null> {
    let other: MergedPullRequest | null = null;
    for (const pr of batch) {
      if (pr.headRefName !== branch) continue;
      if (pr.headRefOid.toLowerCase() !== tip.toLowerCase() && !(await ports.git(repositoryPath, ["merge-base", "--is-ancestor", tip, pr.headRefOid])).ok) continue;
      if (pr.baseRefName === preferredBase) return { base: pr.baseRefName, head: pr.headRefOid };
      other ??= { base: pr.baseRefName, head: pr.headRefOid };
    }
    return other;
  }
  /**
   * `batch`: undefined reads the branch's own pull request; null reads no pull request at all.
   * `bases`: the default branch's commits when the caller already read them for this run.
   * `known`: the merged pull request an earlier read of this same tip found; used instead of reading.
   */
  async function readEvidence(repositoryPath: string, defaultBranch: string, branch: string, batch?: readonly MergedPullRequestHead[] | null, bases?: readonly string[], known?: MergedPullRequest): Promise<TidyEvidenceRead & { tip: string; pullRequest?: MergedPullRequest }> {
    const tip = await branchTip(repositoryPath, branch);
    if (tip) bases ??= await defaultBranchCommits(ports.git, repositoryPath, defaultBranch);
    if (!tip || !bases?.length) return { evidence: null, reached: false, unreadable: true, tip };
    let reached = false;
    for (const base of bases) reached ||= (await ports.git(repositoryPath, ["merge-base", "--is-ancestor", tip, base])).ok;
    const contains = async (descendant: string, commit: string) => descendant.toLowerCase() === commit.toLowerCase() || (await ports.git(repositoryPath, ["merge-base", "--is-ancestor", commit, descendant])).ok;
    // A pull request merged into another branch has not put the work in the default branch.
    const mergedIntoDefault = async () => {
      const pullRequest = known ?? (batch === undefined ? await ports.mergedPullRequest(repositoryPath, branch, tip) : batch === null ? null : await mergedInBatch(repositoryPath, branch, tip, batch, defaultBranch));
      if (!pullRequest || pullRequest.base !== defaultBranch) return null;
      if (batch) ports.rememberMergedPullRequest(repositoryPath, branch, tip, pullRequest);
      return pullRequest;
    };
    // The branch's latest work, from its reflog: its last commit, or the result of a rebase after it.
    // When that commit is no longer on the branch, a reset dropped it. Unless the default branch or
    // the merged pull request holds that very commit, whatever proves the commits before it says
    // nothing about that work, and deleting the branch would delete the reflog that still holds it.
    const reflog = await ports.git(repositoryPath, ["reflog", "show", "--format=%H%x09%gs", `refs/heads/${branch}`]);
    const latest = reflog.ok ? reflogLatestWork(reflog.stdout) : null;
    const onBranch = !latest || await contains(tip, latest.commit);
    let latestInDefault = false;
    if (latest) for (const base of bases) latestInDefault ||= await contains(base, latest.commit);
    if (latest && !onBranch && !latestInDefault) {
      const pullRequest = await mergedIntoDefault();
      if (!pullRequest || !await contains(pullRequest.head, latest.commit)) return { evidence: null, reached, discarded: true, tip };
    }
    if (reached) {
      // The default branch also reaches a branch nobody committed to. Only a commit made on the
      // branch tells: the work shipped when the default branch contains its latest state.
      if (latest?.own && (onBranch || latestInDefault)) return { evidence: "ancestry", reached, tip };
      // Every commit of the default branch is behind some merged pull request's head, so "behind" proves
      // nothing here: a new branch that reuses an old name would qualify. The pull request must have
      // merged this very commit.
      const pullRequest = await mergedIntoDefault();
      return pullRequest && pullRequest.head.toLowerCase() === tip.toLowerCase() ? { evidence: "pullRequest", reached, tip, pullRequest } : { evidence: null, reached, tip };
    }
    const pullRequest = await mergedIntoDefault();
    if (pullRequest) return { evidence: "pullRequest", reached, tip, pullRequest };
    if (await ports.mergedByContent(repositoryPath, tip, defaultBranch)) return { evidence: "content", reached, tip };
    return { evidence: null, reached, tip };
  }

  async function plan(repository: NonNullable<ReturnType<typeof registered>>, automatic: boolean): Promise<Planned[]> {
    const { repositoryPath } = repository;
    const defaultBranch = repository.defaultBranch || "main";
    const linked = new Set((repository.linkedWorkspacePaths ?? []).map(canonical));
    const rows = await ports.rows(repositoryPath);
    // A leftover branch some worktree has checked out (a sub-agent's, or one made by hand) cannot be deleted.
    const worktrees = await ports.git(repositoryPath, ["for-each-ref", "--format=%(refname:short)%09%(worktreepath)", "refs/heads"]);
    const checkedOut = new Set(worktrees.ok ? worktrees.stdout.split("\n").flatMap(line => { const [name, path] = line.split("\t"); return name && path?.trim() ? [name] : []; }) : []);
    const facts = rows.map(row => ({ row, linked: !row.branchOnly && Boolean(row.path) && linked.has(canonical(row.path)), held: heldBy(row, repositoryPath), checkedOut: checkedOut.has(row.branch) }));
    const first = facts.map(item => classifyTidyRow(item));
    // Leftover branches are many and share one pull request list; a workspace keeps its own read.
    const unreadBranches = facts.filter((item, index) => first[index]!.kind === "needsEvidence" && item.row.branchOnly).length;
    const batch = unreadBranches >= TIDY_PULL_REQUEST_BATCH_MIN
      ? await ports.mergedPullRequests(repositoryPath, Math.min(500, Math.max(100, unreadBranches * 4))).catch(() => null) : undefined;
    const bases = await defaultBranchCommits(ports.git, repositoryPath, defaultBranch).catch(() => []);
    const planned = new Array<Planned | null>(rows.length).fill(null);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, rows.length) }, async () => {
      while (cursor < rows.length) {
        const index = cursor++;
        const { row } = facts[index]!;
        let decision = first[index]!;
        let tip = "";
        let pullRequest: MergedPullRequest | undefined;
        let keepBranch = false;
        if (decision.kind === "needsEvidence") {
          const evidence = await readEvidence(repositoryPath, defaultBranch, row.branch, row.branchOnly ? batch : undefined, bases)
            .catch((): TidyEvidenceRead & { tip: string; pullRequest?: MergedPullRequest } => ({ evidence: null, reached: false, unreadable: true, tip: "" }));
          tip = evidence.tip;
          pullRequest = evidence.pullRequest;
          decision = classifyTidyRow({ ...facts[index]!, evidence });
        }
        if (decision.kind === "tidy" && decision.action === "archive") {
          const unsafe = await ports.archiveFilesUnsafe(row.path, row.id);
          if (unsafe) decision = { kind: "left", reason: tidyLeftReason([unsafe]), detail: unsafe };
          // An unreadable checkout keeps the branch too: deleting it is the step that cannot be taken back.
          else keepBranch = await ports.archiveKeepsCopies(row.path).catch(() => true);
        }
        // A row whose automatic action failed is not retried for a day, as in the scheduled cleanup.
        if (decision.kind === "tidy" && automatic && ports.recentlyFailed(repositoryPath, row.id)) decision = { kind: "left", reason: "checkFailed", detail: "automaticRetryLater" };
        if (decision.kind === "tidy" || decision.kind === "left") planned[index] = { row, decision, tip, ...(pullRequest ? { pullRequest } : {}), ...(keepBranch ? { keepBranch } : {}) };
      }
    }));
    return planned.filter((item): item is Planned => item !== null);
  }

  /** Whether the repository still tidies automatically. An unreadable setting reads as off. */
  const automaticOn = (repositoryPath: string) => { try { return ports.automatic.read().includes(canonical(repositoryPath)); } catch { return false; } };

  async function run(input: WorkspaceTidyArgs, automatic: boolean): Promise<WorkspaceTidyReport> {
    const args = WorkspaceTidyArgsSchema.parse(input);
    const repository = registered(args.repositoryPath);
    if (!repository) throw new Error("repositoryNotRegistered");
    const { repositoryPath } = repository;
    const defaultBranch = repository.defaultBranch || "main";
    const report: WorkspaceTidyReport = { repositoryPath, archived: [], deletedBranches: [], left: [] };
    const leave = (row: WorkspaceCleanupRow, reason: WorkspaceTidyReport["left"][number]["reason"], detail: string | null) =>
      report.left.push({ id: row.id, name: row.name, branch: row.branch, branchOnly: row.branchOnly, reason, detail });
    for (const { row, decision, tip, pullRequest, keepBranch } of await plan(repository, automatic)) {
      if (decision.kind === "left") { leave(row, decision.reason, decision.detail); continue; }
      // Turning automatic tidying off stops a sweep that is already under way.
      if (automatic && !args.dryRun && !automaticOn(repositoryPath)) { leave(row, "checkFailed", "automaticTidyOff"); continue; }
      let done = true;
      let failure: string | null = null;
      let branchKept = false;
      if (!args.dryRun) {
        // The plan can be minutes old by the last row: the action proves both conditions again,
        // for the row as it is now.
        const check = async (current: WorkspaceCleanupRow) => {
          // The workspace was moved to another branch since the plan; the evidence is about the old one.
          if (current.branch !== row.branch || current.branchOnly !== row.branchOnly) return "ownershipChanged";
          const held = heldBy(row, repositoryPath);
          if (held) return held;
          if (decision.action === "archive") {
            const unsafe = await ports.archiveFilesUnsafe(current.path, row.id);
            if (unsafe) return unsafe;
          }
          const moved = await branchTip(repositoryPath, row.branch) !== tip;
          // The reflog and Git are read again every time: a commit made and reset away since the plan
          // leaves the tip where it was. A pull request that merged this tip stays merged, so it is
          // not asked for again; a branch that moved is read in full, its own pull request included.
          const fresh = await readEvidence(repositoryPath, defaultBranch, row.branch, moved ? undefined : null, undefined, moved ? undefined : pullRequest);
          return fresh.evidence ? null : fresh.unreadable ? "checksUnavailable" : fresh.discarded ? "discardedCommits" : fresh.reached ? "noWorkOfItsOwn" : "notMerged";
        };
        // The setting is read before the checks and once more after them: they wait on files and Git,
        // and turning automatic tidying off during that wait must still stop this row.
        const guard = async (current: WorkspaceCleanupRow) => {
          if (automatic && !automaticOn(repositoryPath)) return "automaticTidyOff";
          const refused = await check(current);
          return refused ?? (automatic && !automaticOn(repositoryPath) ? "automaticTidyOff" : null);
        };
        // One failing row is reported and the rest still run.
        const result = await ports.act(decision.action === "archive"
          ? { action: "archive", workspaceId: row.id, repositoryPath, ...(keepBranch ? {} : { deleteBranch: true }) }
          : { action: "deleteBranch", workspaceId: row.id, repositoryPath }, automatic, guard)
          .catch((error): WorkspaceCleanupResult => ({ ok: false, workspaceId: row.id, action: decision.action, reason: error instanceof Error ? error.message : "cleanupFailed" }));
        // An archive whose branch could not be deleted afterwards is still archived; the report says the branch stayed.
        branchKept = !result.ok && decision.action === "archive" && result.reason === "branchDeleteFailed";
        done = result.ok || branchKept;
        failure = done ? null : result.reason ?? "cleanupFailed";
      }
      if (!done) leave(row, tidyLeftReason(tidyReasonCodes(failure)), failure);
      else if (decision.action === "archive") report.archived.push({ workspaceId: row.id, name: row.name, branch: row.branch, evidence: decision.evidence, ...(branchKept ? { branchKept: true } : {}), ...(keepBranch ? { filesKept: true } : {}) });
      else report.deletedBranches.push({ branch: row.branch, evidence: decision.evidence });
    }
    return report;
  }

  // One tidy at a time: a second one planned meanwhile would act on rows the first is about to remove.
  let chain: Promise<unknown> = Promise.resolve();
  function tidy(args: WorkspaceTidyArgs, automatic = false): Promise<WorkspaceTidyReport> {
    const pending = chain.then(() => run(args, automatic));
    chain = pending.then(() => {}, () => {});
    return pending;
  }

  const automaticRepositories = () => {
    const enabled = new Set(ports.automatic.read());
    return ports.store().loadRepositoryRegistry().filter(repo => enabled.has(canonical(repo.repositoryPath)));
  };
  /** Reads the repositories that tidy automatically; with a change, turns one registered repository on or off first. */
  function automaticTidy(change?: WorkspaceAutomaticTidyArgs): WorkspaceAutomaticTidyResult {
    if (change) {
      const { repositoryPath, enabled } = WorkspaceAutomaticTidyArgsSchema.parse(change);
      const repository = registered(repositoryPath);
      if (!repository) throw new Error("repositoryNotRegistered");
      // Paths of repositories that are no longer registered are dropped on the way.
      const paths = new Set(automaticRepositories().map(repo => canonical(repo.repositoryPath)));
      if (enabled) paths.add(canonical(repository.repositoryPath));
      else paths.delete(canonical(repository.repositoryPath));
      ports.automatic.write([...paths]);
    }
    return { repositories: automaticRepositories().map(repo => repo.repositoryPath) };
  }
  /** Tidies every opted-in repository; a repository that fails does not stop the next. */
  async function runAutomatic(): Promise<WorkspaceTidyReport[]> {
    const reports: WorkspaceTidyReport[] = [];
    let repositories: ReturnType<typeof automaticRepositories> = [];
    try { repositories = automaticRepositories(); } catch { /* The state or registry is unreadable; nothing runs. */ }
    for (const repository of repositories) {
      // Read again: the user may have turned this repository off while an earlier one was tidied.
      if (!automaticOn(repository.repositoryPath)) continue;
      try { reports.push(await tidy({ repositoryPath: repository.repositoryPath }, true)); }
      catch (error) { console.warn("[workspace-cleanup] automatic tidy failed", String(error)); }
    }
    return reports;
  }

  return { tidy, automaticTidy, runAutomatic };
}
