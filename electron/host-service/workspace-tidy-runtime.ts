/**
 * Runs "Tidy finished workspaces" for one repository: reads the evidence
 * `workspace-tidy.ts` asks for, then archives through the cleanup runtime's
 * ordinary action, which checks every row again with the workspace's
 * execution stopped. Evidence is read in the order of its cost: ancestry, then
 * the pull request, then content.
 *
 * Tidy archives and deletes no branch, so everything it does can be undone by
 * restoring the workspace.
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
import { defaultBranchCommits, type MergeEvidenceGit } from "./workspace-branch-merge";
import { classifyTidyRow, reflogOwnCommits, tidyLeftReason, tidyReasonCodes, type TidyDecision, type TidyEvidenceRead } from "./workspace-tidy";

const canonical = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };

/** The branch a pull request merged into and its head commit. */
export interface MergedPullRequest { base: string; head: string }

export interface WorkspaceTidyPorts {
  store: () => { loadRepositoryRegistry(): Array<{ repositoryPath: string; defaultBranch: string; linkedWorkspacePaths?: string[] }> };
  git: MergeEvidenceGit;
  /** One repository's cleanup rows from a plain list. */
  rows: (repositoryPath: string, selected?: ReadonlySet<string>) => Promise<WorkspaceCleanupRow[]>;
  /**
   * The ordinary archive without a confirmation. `guard` runs once the workspace's execution
   * is stopped, with the row as the action just read it again.
   */
  act: (args: WorkspaceCleanupActArgs, automatic: boolean, guard: (current: WorkspaceCleanupRow) => Promise<string | null>) => Promise<WorkspaceCleanupResult>;
  held: (workspaceId: string, repositoryPath: string) => string | null;
  /**
   * The branch's merged pull request when the tip is its head or behind it: the branch it
   * merged into and its head commit. Read again each time, so one that merged since counts.
   */
  mergedPullRequest: (repositoryPath: string, branch: string, tip: string) => Promise<MergedPullRequest | null>;
  mergedByContent: (repositoryPath: string, tip: string, defaultBranch: string) => Promise<boolean>;
  /**
   * A reason code when an archive nobody confirms would lose files: an edit Git hides from
   * status, or an ignored file the archive should keep a copy of and cannot. Null when it would not.
   */
  archiveFilesUnsafe: (workspacePath: string, workspaceId: string) => Promise<string | null>;
  /** An automatic action on this row failed within the last day. */
  recentlyFailed: (repositoryPath: string, rowId: string) => boolean;
  restoredByUser?: (repositoryPath: string, rowId: string) => boolean;
  /** Canonical paths of the repositories that tidy automatically, in the cleanup state. */
  automatic: {
    read: () => string[];
    write: (paths: string[], change?: WorkspaceAutomaticTidyArgs) => void;
    waiting?: (repositoryPath: string, candidates: { id: string; tip: string }[]) => ReadonlySet<string>;
  };
}

/**
 * `tip` is the branch commit the evidence was read for; empty when none was read.
 * `pullRequest` is the merged pull request the evidence rests on, kept so the action's
 * check reads Git again without asking GitHub again.
 */
type Planned = { row: WorkspaceCleanupRow; decision: Extract<TidyDecision, { kind: "tidy" | "left" }>; tip: string; pullRequest?: MergedPullRequest };
type Evidence = TidyEvidenceRead & { tip: string; pullRequest?: MergedPullRequest };

export function createWorkspaceTidy(ports: WorkspaceTidyPorts) {
  const registered = (repositoryPath: string) => ports.store().loadRepositoryRegistry().find(repo => canonical(repo.repositoryPath) === canonical(repositoryPath));
  const branchTip = async (repositoryPath: string, branch: string) => {
    const resolved = await ports.git(repositoryPath, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    return resolved.ok ? resolved.stdout.trim() : "";
  };
  /** What keeps a delegated child. A delegation that cannot be read keeps the row: unknown is never "not held". */
  const heldBy = (row: WorkspaceCleanupRow, repositoryPath: string) => {
    try { return ports.held(row.id, repositoryPath); } catch { return "checksUnavailable"; }
  };
  /**
   * `bases`: the default branch's commits when the caller already read them for this run.
   * `known`: the merged pull request an earlier read of this same tip found, used instead of
   * reading; null reads no pull request at all.
   */
  async function readEvidence(repositoryPath: string, defaultBranch: string, branch: string, bases?: readonly string[], known?: MergedPullRequest | null): Promise<Evidence> {
    const tip = await branchTip(repositoryPath, branch);
    if (tip) bases ??= await defaultBranchCommits(ports.git, repositoryPath, defaultBranch);
    if (!tip || !bases?.length) return { evidence: null, reached: false, unreadable: true, tip };
    let reached = false;
    for (const base of bases) reached ||= (await ports.git(repositoryPath, ["merge-base", "--is-ancestor", tip, base])).ok;
    // A pull request merged into another branch has not put the work in the default branch.
    const mergedIntoDefault = async () => {
      const pullRequest = known === undefined ? await ports.mergedPullRequest(repositoryPath, branch, tip) : known;
      return pullRequest && pullRequest.base === defaultBranch ? pullRequest : null;
    };
    if (reached) {
      // The default branch also reaches a branch nobody committed to, and one whose commits a reset
      // discarded. Only the last commit made on the branch tells: when the default branch contains
      // it, the work shipped.
      const reflog = await ports.git(repositoryPath, ["reflog", "show", "--format=%H%x09%gs", `refs/heads/${branch}`]);
      const newest = reflog.ok ? reflogOwnCommits(reflog.stdout)[0] : undefined;
      if (newest) for (const base of bases) if ((await ports.git(repositoryPath, ["merge-base", "--is-ancestor", newest, base])).ok) return { evidence: "ancestry", reached, tip };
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

  async function plan(repository: NonNullable<ReturnType<typeof registered>>, automatic: boolean, selected?: ReadonlySet<string>): Promise<Planned[]> {
    const { repositoryPath } = repository;
    const defaultBranch = repository.defaultBranch || "main";
    const linked = new Set((repository.linkedWorkspacePaths ?? []).map(canonical));
    // Leftover branches and archived workspaces are not tidied, so nothing is read for them.
    const rows = (await ports.rows(repositoryPath, selected)).filter(row => !row.branchOnly && !row.archived && (!selected || selected.has(row.id)));
    const facts = rows.map(row => ({ row, linked: Boolean(row.path) && linked.has(canonical(row.path)), held: heldBy(row, repositoryPath) }));
    const first = facts.map(item => classifyTidyRow(item));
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
        if (decision.kind === "needsEvidence") {
          const evidence = await readEvidence(repositoryPath, defaultBranch, row.branch, bases)
            .catch((): Evidence => ({ evidence: null, reached: false, unreadable: true, tip: "" }));
          tip = evidence.tip;
          pullRequest = evidence.pullRequest;
          decision = classifyTidyRow({ ...facts[index]!, evidence });
        }
        if (decision.kind === "tidy") {
          const unsafe = await ports.archiveFilesUnsafe(row.path, row.id);
          if (unsafe) decision = { kind: "left", reason: tidyLeftReason([unsafe]), detail: unsafe };
        }
        // A row whose automatic action failed is not retried for a day, as in the scheduled cleanup.
        if (decision.kind === "tidy" && automatic && ports.restoredByUser?.(repositoryPath, row.id)) decision = { kind: "left", reason: "needsYou", detail: "recentlyRestored" };
        if (decision.kind === "tidy" && automatic && ports.recentlyFailed(repositoryPath, row.id)) decision = { kind: "left", reason: "checkFailed", detail: "automaticRetryLater" };
        if (decision.kind === "tidy" || decision.kind === "left") planned[index] = { row, decision, tip, ...(pullRequest ? { pullRequest } : {}) };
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
    const report: WorkspaceTidyReport = { repositoryPath, archived: [], left: [] };
    const leave = (row: WorkspaceCleanupRow, reason: WorkspaceTidyReport["left"][number]["reason"], detail: string | null) =>
      report.left.push({ id: row.id, name: row.name, branch: row.branch, reason, detail });
    const confirmed = args.confirmed && new Map(args.confirmed.map(target => [target.workspaceId, target]));
    const planned = await plan(repository, automatic, confirmed && new Set(confirmed.keys()));
    const waiting = automatic && !args.dryRun
      ? ports.automatic.waiting?.(repositoryPath, planned.flatMap(item => item.decision.kind === "tidy" ? [{ id: item.row.id, tip: item.tip }] : []))
      : undefined;
    for (const { row, decision, tip, pullRequest } of planned) {
      const target = confirmed?.get(row.id);
      if (confirmed && !target) continue;
      confirmed?.delete(row.id);
      const observedTip = row.checkoutTip ?? tip;
      if (target && (target.branch !== row.branch || target.path !== row.path || (observedTip && target.tip !== observedTip))) {
        leave(row, "checkFailed", "checkoutTipChanged");
        continue;
      }
      if (decision.kind === "left") { leave(row, decision.reason, decision.detail); continue; }
      if (waiting?.has(row.id)) { leave(row, "checkFailed", "automaticTidyDelay"); continue; }
      // Turning automatic tidying off stops a sweep that is already under way.
      if (automatic && !args.dryRun && !automaticOn(repositoryPath)) { leave(row, "checkFailed", "automaticTidyOff"); continue; }
      let failure: string | null = null;
      let detail: string | null = null;
      if (!args.dryRun) {
        // The plan can be minutes old by the last row: the action proves both conditions again,
        // for the row as it is now.
        const check = async (current: WorkspaceCleanupRow) => {
          // The workspace was moved to another branch since the plan; the evidence is about the old one.
          if (current.branch !== row.branch || current.path !== row.path || current.branchOnly) return "ownershipChanged";
          const held = heldBy(row, repositoryPath);
          if (held) return held;
          const unsafe = await ports.archiveFilesUnsafe(current.path, row.id);
          if (unsafe) return unsafe;
          const moved = await branchTip(repositoryPath, row.branch) !== tip;
          if ((target || automatic) && moved) return "checkoutTipChanged";
          // Git is read again every time. A pull request that merged this tip stays merged, so it is
          // not asked for again; a branch that moved is read in full, its own pull request included.
          const fresh = await readEvidence(repositoryPath, defaultBranch, row.branch, undefined, moved ? undefined : pullRequest ?? null);
          return fresh.evidence ? null : fresh.unreadable ? "checksUnavailable" : fresh.reached ? "noWorkOfItsOwn" : "notMerged";
        };
        // The setting is read before the checks and once more after them: they wait on files and Git,
        // and turning automatic tidying off during that wait must still stop this row.
        const guard = async (current: WorkspaceCleanupRow) => {
          if (automatic && !automaticOn(repositoryPath)) return "automaticTidyOff";
          const refused = await check(current);
          return refused ?? (automatic && !automaticOn(repositoryPath) ? "automaticTidyOff" : null);
        };
        // One failing row is reported and the rest still run.
        const result = await ports.act({
          action: "archive", workspaceId: row.id, repositoryPath,
          ...(target ? { confirmedCheckout: { path: target.path, branch: target.branch, tip: target.tip, linked: false }, deleteBranch: args.deleteBranch === true } : {}),
        }, automatic, guard)
          .catch((error): WorkspaceCleanupResult => ({ ok: false, workspaceId: row.id, action: "archive", reason: error instanceof Error ? error.message : "cleanupFailed" }));
        failure = result.ok ? null : result.reason ?? "cleanupFailed";
        detail = result.ok ? result.reason : null;
      }
      if (failure) leave(row, tidyLeftReason(tidyReasonCodes(failure)), failure);
      else report.archived.push({
        workspaceId: row.id, name: row.name, branch: row.branch, evidence: decision.evidence,
        ...(args.dryRun && args.includeSelection ? { selection: { workspaceId: row.id, path: row.path, branch: row.branch, tip }, bytes: row.bytes } : {}),
        ...(detail ? { detail } : {}),
      });
    }
    for (const target of confirmed?.values() ?? []) {
      report.left.push({ id: target.workspaceId, name: target.branch, branch: target.branch, reason: "checkFailed", detail: "ownershipChanged" });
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
      const { repositoryPath, enabled, delayHours } = WorkspaceAutomaticTidyArgsSchema.parse(change);
      const repository = registered(repositoryPath);
      if (!repository) throw new Error("repositoryNotRegistered");
      // Paths of repositories that are no longer registered are dropped on the way.
      const paths = new Set(automaticRepositories().map(repo => canonical(repo.repositoryPath)));
      if (enabled) paths.add(canonical(repository.repositoryPath));
      else paths.delete(canonical(repository.repositoryPath));
      ports.automatic.write([...paths], { repositoryPath: canonical(repository.repositoryPath), enabled, delayHours });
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
