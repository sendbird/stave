import { archiveSensitiveFilesPath, saveArchiveSensitiveFiles, countUnsavedArchiveFiles, restoreArchiveSensitiveFiles, putBackArchiveSensitiveFiles, deleteArchiveSensitiveFiles } from "./workspace-archive-sensitive-files";
import { hasWorkspaceArchiveLeftover } from "./workspace-archive-leftovers";
import { saveWorkspaceChanges, clearSavedWorkspaceChanges, applySavedWorkspaceChanges, assertWorkspaceArchiveFilesSafe, deleteSavedWorkspaceChanges, discardPartialSavedWorkspaceChanges, listWorkspaceArchiveIgnoredFiles, listWorkspaceArchiveIgnoredDirectories } from "./workspace-archive-snapshot";
import { selectArchiveKeepFiles } from "./workspace-archive-keep-files";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { workspaceRunningCleanupBlockers } from "./workspace-cleanup-running";
import { createWorkspaceDiskUsage, readWorkspaceDiskUsage, workspaceDiskFolders, type WorkspaceDiskUsage } from "./workspace-disk-usage";
import { createSubAgentWorktrees } from "./subagent-worktrees";
import { createDelegatedWorkspaceCleanup } from "./delegated-workspace-cleanup";
import { contentMergedInto, defaultBranchCommits } from "./workspace-branch-merge";
import { createTaskWorkspaceCleanup, isTaskArchive } from "./task-workspace-cleanup";
import { createWorkspaceTidy } from "./workspace-tidy-runtime";
import { lstat, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { TaskWorkspaceMember } from "../persistence/task-workspace-origins";
import type { SqliteStore } from "../persistence/sqlite-store";
import { runCommandArgs } from "../main/utils/command";
import { runWorkspaceLifecycleGit, removeWorkspaceLifecycleWorktree, fetchGitHubPrStatus } from "./scm-runtime";
import { listWorkspaceShelfLinks, removeWorkspaceShelfLinks, restoreWorkspaceShelfLinks } from "./workspace-linked-shelf";
import { runWorkspacePreparation } from "./workspace-preparation";
import { workspaceExecutionGate } from "../shared/workspace-execution-gate";
import { getScriptStatuses } from "../main/workspace-scripts";
import { currentStageRecord } from "../../src/lib/agent-runs/domain";
import { tarsPublicationSettledByMerge } from "../../src/lib/tars/publication";
import { workCleanupBlockers, responsibilityCleanupBlockers } from "./workspace-cleanup-work";
import { worktreeStatusHasMeaningfulChanges } from "../../src/lib/workspace-archive-status";
import { isDetachedHead } from "../../src/lib/detached-head";
import type { UnclaimedDelegationArchiveArgs } from "../../src/lib/workspace-cleanup-contract";
import { DEFAULT_WORKSPACE_CLEANUP_POLICY, WORKSPACE_ARCHIVE_FORCEABLE_REASONS, WorkspaceCleanupStateSchema, WorkspaceCleanupPolicySchema, WorkspaceCleanupActArgsSchema, SubAgentWorktreeRemoveArgsSchema, subAgentWorktreeDiskId, type SubAgentWorktreeRemoveArgs, type WorkspaceCleanupActArgs, type WorkspaceCleanupPolicy, type WorkspaceCleanupPreview, type WorkspaceCleanupResult, type WorkspaceCleanupRow, type WorkspaceCleanupTarget, type WorkspaceTidyArgs } from "../../src/lib/workspace-cleanup-contract";

const DAY = 86400_000;
type CleanupRuntimeArgs = WorkspaceCleanupActArgs & { restoreSource?: "mcp" };
/**
 * Keeps an archived detached-HEAD commit reachable after its checkout is removed,
 * so Git garbage collection cannot drop it before Restore checks it out again.
 * Workspace ids contain characters a ref name refuses, so the name is a hash.
 */
export const detachedArchivePinRef = (workspaceId: string) => `refs/stave/detached/${createHash("sha256").update(workspaceId).digest("hex").slice(0, 40)}`;
const canonical = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };
/**
 * The lines of Git output that holds names. Git prints a name as it is, and a branch name may begin or
 * end in a space character that `trim` would cut off (U+00A0), so only the line terminator is removed.
 */
const gitLines = (text: string) => text.split("\n").map(line => line.endsWith("\r") ? line.slice(0, -1) : line);

export { responsibilityCleanupBlockers } from "./workspace-cleanup-work";

export function createWorkspaceCleanupRuntime(ports: {
  store: () => SqliteStore;
  hasTerminals: (workspaceId: string) => boolean;
  git?: typeof runWorkspaceLifecycleGit;
  pr?: typeof fetchGitHubPrStatus;
  now?: () => number;
  diskUsage?: WorkspaceDiskUsage;
  changed?: (event: { workspaceId: string; repositoryPath: string; stage?: "preparing" | "prepared" | "preparationFailed"; command?: string }) => void;
}) {
  workspaceExecutionGate.setArchiveReader(() => ports.store().listArchivedWorkspacesPersistence()
    .map(record => ({ workspaceId: record.workspaceId, workspacePath: record.path })));
  workspaceExecutionGate.setDeletionReader(() => ports.store().listDeletedWorkspaceIds());
  workspaceExecutionGate.setArchiveVersionReader(() => ports.store().workspaceArchiveDataVersion());
  const git = ports.git ?? runWorkspaceLifecycleGit;
  const pr = ports.pr ?? fetchGitHubPrStatus;
  const now = ports.now ?? Date.now;
  const disk = ports.diskUsage ?? createWorkspaceDiskUsage();
  const subAgents = createSubAgentWorktrees({ store: ports.store, git, now });
  const delegated = createDelegatedWorkspaceCleanup({
    store: ports.store, git,
    blockers: async (target) => (await list(false, false, target)).rows.find(row => row.id === target.id)?.blockers ?? null,
    archive: (target, verify) => act({ action: "archive", ...target }, true, verify),
    recentlyFailed: (repositoryPath, workspaceId) => saved().automaticFailureAt?.[failureKey(repositoryPath, workspaceId)] !== undefined,
    restoredByUser: (repositoryPath, workspaceId) => saved().userRestoredAt?.[failureKey(repositoryPath, workspaceId)] !== undefined,
  });
  const taskCleanup = createTaskWorkspaceCleanup({ store: ports.store, git, held: delegated.held, mergedByContent });
  const mergedAtByWorkspace = new Map<string, number>();
  /** Workspaces whose last inspection read their pull request as merged at the branch tip (`workspace-cleanup-work.ts`). */
  const shippedWorkspaces = new Set<string>();
  const prSavedTips = new Map<string, "merged" | "saved">();
  /** For a tip whose pull request merged: the branch it merged into and the pull request's head commit. */
  const prMergedInto = new Map<string, { base: string; head: string }>();
  const contentMergedTips = new Map<string, boolean>();
  let running = false;
  let actionChain = Promise.resolve();
  let lastGoodState = { policy: DEFAULT_WORKSPACE_CLEANUP_POLICY, recent: [], lastRun: 0 } as import("zod").infer<typeof WorkspaceCleanupStateSchema>;
  let stateReadable = true;
  const failureKey = (repositoryPath: string, workspaceId: string) => JSON.stringify([repositoryPath, workspaceId]);
  function deferSavedChangesDeletion(repositoryPath: string, ref: string) {
    console.warn("[workspace-cleanup] saved changes ref could not be deleted after restore; retrying once", { ref });
    const timer = setTimeout(() => {
      void deleteSavedWorkspaceChanges(repositoryPath, ref).catch(() => console.warn("[workspace-cleanup] saved changes ref was left in place", { ref }));
    }, 60_000);
    timer.unref();
  }
  /**
   * Drops an archive pin once nothing archived needs it. Call it only after
   * the archive record is gone; a failure is retried once later, never while a
   * newer archive of the same workspace owns the pin again.
   */
  async function dropArchivePin(repositoryPath: string, workspaceId: string) {
    const ref = detachedArchivePinRef(workspaceId);
    const drop = async () => {
      if (ports.store().listArchivedWorkspacesPersistence().some(record => record.workspaceId === workspaceId)) return true;
      return (await git(repositoryPath, ["update-ref", "-d", ref]).catch(() => null))?.ok === true;
    };
    if (await drop().catch(() => false)) return;
    console.warn("[workspace-cleanup] archive pin could not be deleted; retrying once", { ref });
    const timer = setTimeout(() => {
      const attempt = actionChain.then(drop).catch(() => false);
      actionChain = attempt.then(() => {});
      void attempt.then(dropped => { if (!dropped) console.warn("[workspace-cleanup] archive pin was left in place", { ref }); });
    }, 60_000);
    timer.unref();
  }
  function saved() {
    try {
      const raw = ports.store().readWorkspaceCleanupState();
      const parsed = WorkspaceCleanupStateSchema.safeParse(raw);
      stateReadable = raw === null || parsed.success;
      if (parsed.success) lastGoodState = parsed.data;
    } catch { stateReadable = false; }
    const state = structuredClone(lastGoodState);
    const failures = { ...state.automaticFailureAt };
    // Seed earlier persisted failures before their display rows can be evicted.
    for (const result of state.recent) {
      if (result.automatic && !result.ok) {
        const key = failureKey(result.repositoryPath, result.workspaceId);
        failures[key] = Math.max(failures[key] ?? 0, Date.parse(result.at));
      }
    }
    state.automaticFailureAt = Object.fromEntries(Object.entries(failures).filter(([, at]) => Number.isFinite(at) && now() - at < DAY));
    return state;
  }
  function remember(result: WorkspaceCleanupResult, repositoryPath: string, options: { automatic: boolean; restoredByUser: boolean }) {
    const { automatic, restoredByUser } = options;
    const state = saved();
    if (automatic && !result.ok) state.automaticFailureAt![failureKey(repositoryPath, result.workspaceId)] = now();
    // A restore the user asked for outlasts the delegated-child sweep until the workspace is archived again.
    if (result.ok && (result.action === "restore" || result.action === "archive")) {
      const restored = { ...state.userRestoredAt };
      if (result.action === "restore" && restoredByUser) restored[failureKey(repositoryPath, result.workspaceId)] = now();
      else delete restored[failureKey(repositoryPath, result.workspaceId)];
      state.userRestoredAt = restored;
    }
    state.recent = [{ ...result, repositoryPath, at: new Date(now()).toISOString(), automatic }, ...state.recent].slice(0, 200);
    if (stateReadable) ports.store().writeWorkspaceCleanupState(state);
  }
  function configure(policy: WorkspaceCleanupPolicy) {
    const state = saved();
    if (!stateReadable) throw new Error("cleanupStateUnavailable");
    state.policy = WorkspaceCleanupPolicySchema.parse(policy);
    if (stateReadable) ports.store().writeWorkspaceCleanupState(state);
    return state.policy;
  }
  /** The saved work rows of one workspace that `workCleanupBlockers` reads. */
  function workState(workspaceId: string) {
    const store = ports.store();
    return {
      workspaceId,
      responsibilities: store.tars.snapshot().responsibilities.filter(work => work.executionWorkspaceId === workspaceId),
      pendingPublish: new Set(store.listWorkspaceCleanupPendingPublications()),
      runs: store.agentRuns.listActiveAgentRuns().filter(run => run.workspaceId === workspaceId).map(run => {
        let stageStatus: string | null = null;
        try { const aggregate = store.agentRuns.getAggregate(run.id); stageStatus = aggregate ? currentStageRecord(aggregate).status : null; } catch { /* Unreadable reads as executing. */ }
        return { state: run.state, stageStatus };
      }),
      notifications: store.listNotifications().filter(notification => notification.workspaceId === workspaceId),
    };
  }
  /**
   * Records on a failed publication that GitHub merged its commit, so the work's
   * card, its notification and this list all stop waiting for a retry.
   */
  function settleMergedPublications(workspaceId: string, pullRequest: { state: string; number: number; url: string; headRefName: string; headRefOid: string | null; baseRefName?: string }) {
    const head = pullRequest.headRefOid;
    if (!head) return;
    const store = ports.store();
    for (const work of store.tars.snapshot().responsibilities) {
      if (work.executionWorkspaceId !== workspaceId) continue;
      const at = new Date(now()).toISOString();
      const patch = tarsPublicationSettledByMerge(work, { ...pullRequest, headRefOid: head }, at);
      if (!patch) continue;
      // The saved record is a convenience here; the archive decision already used the live reading.
      try { store.tars.patch(work.id, work.revision, patch, at); } catch (error) { console.warn("[workspace-cleanup] a merged publication could not be recorded", error); }
    }
  }
  /** `shipped` null leaves the work reasons out, for a caller that adds them after reading the pull request. */
  function hostBlockers(row: WorkspaceCleanupRow, action?: WorkspaceCleanupActArgs["action"], shipped: boolean | null = shippedWorkspaces.has(row.id)) {
    const store = ports.store();
    const repository = store.loadRepositoryRegistry().find(repo => canonical(repo.repositoryPath) === canonical(row.repositoryPath));
    const reasons: string[] = [];
    if (!repository) return ["ownershipChanged"];
    const selectedPath = store.loadActiveRepositoryPath();
    const selectedRepository = selectedPath === undefined || (typeof selectedPath === "string" && canonical(selectedPath) === canonical(repository.repositoryPath));
    if (row.path && canonical(row.path) === canonical(row.repositoryPath)) reasons.push("defaultWorkspace");
    if (selectedRepository && row.path && repository.activeWorkspaceId !== row.id && canonical(repository.workspacePathById[repository.activeWorkspaceId] ?? "") === canonical(row.path)) reasons.push("currentWorkspace");
    if (!row.archived && !row.branchOnly) {
      if (!repository.workspaces.some(workspace => workspace.id === row.id) || canonical(repository.workspacePathById[row.id] ?? "") !== canonical(row.path)) reasons.push("ownershipChanged");
      if (repository.workspaceDefaultById[row.id] || canonical(row.path) === canonical(row.repositoryPath)) reasons.push("defaultWorkspace");
      if (selectedRepository && repository.activeWorkspaceId === row.id) reasons.push("currentWorkspace");
    }
    if ((row.archived || action === "delete" || action === "removeWorktree" || action === "deleteBranch") && (store.listArchivedWorkspacesPersistence().find(record => record.workspaceId === row.id)?.creationOptions?.linkedWorktree || repository.linkedWorkspacePaths?.some(path => canonical(path) === canonical(row.path)))) reasons.push("externalWorktree");
    if (row.keptWorktree && existsSync(row.path) && (action === "delete" || action === "removeWorktree")) reasons.push("keptWorktree");
    if (!row.branchOnly && workspaceExecutionGate.isBusy({ workspaceId: row.id, workspacePath: row.path })) reasons.push("runningTurn");
    if (!row.branchOnly) reasons.push(...workspaceRunningCleanupBlockers(store, row.id));
    if (ports.hasTerminals(row.id)) reasons.push("terminalOpen");
    if (getScriptStatuses({ workspaceId: row.id }).some(script => script.running)) reasons.push("scriptRunning");
    if (shipped !== null) reasons.push(...workCleanupBlockers(workState(row.id), shipped));
    return reasons;
  }
  /**
   * A squash-merged PR whose head branch was deleted leaves no remote-tracking
   * ref after a pruning fetch, so `--not --remotes` counts every pushed commit.
   * GitHub keeps the PR head, which is enough when the local tip is that head
   * or one of its ancestors: `saved` then, and `merged` once the PR merged.
   * Confirmed tips are remembered; a moved tip re-checks, and `recheck` reads a
   * saved one again to see whether it merged since.
   */
  async function pullRequestEvidence(repositoryPath: string, branch: string, tip: string, recheck: boolean, signal?: AbortSignal): Promise<"merged" | "saved" | null> {
    if (!tip) return null;
    const key = JSON.stringify([canonical(repositoryPath), branch, tip]);
    const known = prSavedTips.get(key);
    if (known === "merged" || (known && !recheck)) return known;
    const status = await readPr({ cwd: repositoryPath, target: branch }, signal);
    const head = status.ok ? status.pr?.headRefOid?.trim() : undefined;
    if (!head || !/^[0-9a-f]{40,64}$/i.test(head)) return known ?? null;
    const saved = head.toLowerCase() === tip.toLowerCase()
      || (await git(repositoryPath, ["merge-base", "--is-ancestor", tip, head], signal)).ok;
    if (!saved) return null;
    const evidence = status.pr?.state === "MERGED" ? "merged" : "saved";
    prSavedTips.set(key, evidence);
    if (evidence === "merged") prMergedInto.set(key, { base: status.pr?.baseRefName ?? "", head });
    return evidence;
  }
  /**
   * A squash or rebase merge leaves the branch outside the default branch's
   * history although its changes are in it (`workspace-branch-merge.ts`). The
   * answer for one tip and one default-branch commit never changes.
   */
  async function mergedByContent(repositoryPath: string, tip: string, defaultBranch: string, signal?: AbortSignal) {
    if (!tip) return false;
    for (const base of await defaultBranchCommits(git, repositoryPath, defaultBranch, signal)) {
      const key = JSON.stringify([canonical(repositoryPath), tip, base]);
      let merged = contentMergedTips.get(key);
      if (merged === undefined) {
        merged = await contentMergedInto(git, repositoryPath, base, tip, signal);
        // A cancelled command reads as "not merged"; do not remember it.
        signal?.throwIfAborted();
        if (contentMergedTips.size >= 4000) contentMergedTips.clear();
        contentMergedTips.set(key, merged);
      }
      if (merged) return true;
    }
    return false;
  }
  /** Whether this exact commit of the branch was proven merged by its pull request or by its content. */
  async function squashMergeProven(repositoryPath: string, branch: string, tip: string, defaultBranch: string) {
    return prSavedTips.get(JSON.stringify([canonical(repositoryPath), branch, tip])) === "merged" || mergedByContent(repositoryPath, tip, defaultBranch);
  }
  /** The ignored files a Tidy archive keeps a copy of besides the secret-like ones. */
  const ignoredFilesToKeep = async (path: string, ignored: string[]) => selectArchiveKeepFiles(ignored, await listWorkspaceArchiveIgnoredDirectories(path));
  /**
   * Whether a worktree uses the branch, as `git branch -d` checks before it
   * deletes: checked out, or the branch a rebase or a bisect in progress will
   * return to. A detached HEAD in the middle of either does not name the
   * branch, so Git's own state files are read. Anything unreadable counts as
   * in use.
   */
  async function branchInUse(repositoryPath: string, branch: string) {
    const ref = `refs/heads/${branch}`;
    const worktrees = await git(repositoryPath, ["worktree", "list", "--porcelain"]);
    if (!worktrees.ok || gitLines(worktrees.stdout).includes(`branch ${ref}`)) return true;
    const common = await git(repositoryPath, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const commonDir = common.ok ? common.stdout.trim() : "";
    if (!commonDir) return true;
    const read = (path: string) => { try { return readFileSync(path, "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return ""; throw error; } };
    try {
      let linked: string[] = [];
      try { linked = readdirSync(join(commonDir, "worktrees")).map(name => join(commonDir, "worktrees", name)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      for (const gitDir of [commonDir, ...linked]) {
        if ([join(gitDir, "rebase-merge", "head-name"), join(gitDir, "rebase-apply", "head-name")].some(path => gitLines(read(path))[0] === ref)) return true;
        if (gitLines(read(join(gitDir, "BISECT_START")))[0] === branch) return true;
        // `git rebase --update-refs` moves these branches when it finishes.
        if (gitLines(read(join(gitDir, "rebase-merge", "update-refs"))).includes(ref)) return true;
      }
    } catch { return true; }
    return false;
  }
  /**
   * Deletes a branch only while it points at `tip`, the commit the checks proved.
   *
   * `git branch -d` checks that a branch is merged and then deletes whatever the
   * ref points at by then, so a branch another Git process moved in between
   * loses the commit it moved to. Here the commit is proven first (what
   * `git branch -d` accepts: merged into its upstream, or into HEAD when it has
   * none; or squash-merged by content or pull request) and the ref is deleted
   * with `update-ref -d <ref> <tip>`, which compares and deletes in one step.
   * A branch a worktree uses is left; one that a worktree begins to use during
   * the deletion is put back.
   */
  async function deleteBranchAt(repositoryPath: string, branch: string, tip: string, defaultBranch: string) {
    const ref = `refs/heads/${branch}`;
    const upstream = await git(repositoryPath, ["for-each-ref", "--format=%(upstream)", ref]);
    const upstreamRef = upstream.ok ? gitLines(upstream.stdout)[0] ?? "" : "";
    const reference = upstreamRef && (await git(repositoryPath, ["rev-parse", "--verify", "--quiet", `${upstreamRef}^{commit}`])).ok ? upstreamRef : "HEAD";
    const proven = (await git(repositoryPath, ["merge-base", "--is-ancestor", tip, reference])).ok || await squashMergeProven(repositoryPath, branch, tip, defaultBranch);
    if (!proven) return false;
    if (await branchInUse(repositoryPath, branch)) return false;
    // `--no-deref`: delete this ref itself, never one it might point at.
    if (!(await git(repositoryPath, ["update-ref", "--no-deref", "-d", ref, tip])).ok) return false;
    if (await branchInUse(repositoryPath, branch)) {
      // A worktree began to use the branch between the check and the deletion. Create the ref
      // again where it was, only if nothing recreated it meanwhile.
      await git(repositoryPath, ["update-ref", "--no-deref", ref, tip, ""]);
      return false;
    }
    // `git branch -d` also drops the branch's settings, which would otherwise attach to a later
    // branch of the same name. Skipped when such a branch already exists again.
    if (!(await git(repositoryPath, ["show-ref", "--verify", "--quiet", ref])).ok) await git(repositoryPath, ["config", "--remove-section", `branch.${branch}`]);
    return true;
  }
  function readPr(args: Parameters<typeof fetchGitHubPrStatus>[0], signal?: AbortSignal) {
    signal?.throwIfAborted();
    return pr(signal ? { ...args, runCommand: async (command) => {
      const result = await runCommandArgs({ ...command, signal });
      // Do not cache a cancelled auth check as a GitHub authentication failure.
      signal.throwIfAborted();
      return result;
    } } : args);
  }
  /** A linked worktree's own record under `<common>/worktrees/<id>`; the main checkout has no `gitdir`. */
  const worktreeRecordIntact = (adminDir: string) => existsSync(join(adminDir, "HEAD")) && existsSync(join(adminDir, "gitdir"));
  /**
   * Whether the checkout at `path` is still on the branch the workspace recorded.
   * A detached workspace records `HEAD`; its checkout must still be detached on a commit.
   */
  async function checkoutOnRecordedBranch(path: string, branch: string, run: typeof git = git) {
    const head = await run(path, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    if (!isDetachedHead(branch)) return head.ok && gitLines(head.stdout)[0] === branch;
    return !head.ok && (await run(path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])).ok;
  }
  async function branchMergePreview(repositoryPath: string, head: string, base: string): Promise<WorkspaceCleanupPreview["branchMerge"]> {
    const count = await git(repositoryPath, ["rev-list", "--count", head, "--not", `refs/heads/${base}`]);
    const value = count.stdout.trim();
    return !count.ok || !/^\d+$/.test(value) ? "unknown" : value === "0" ? "merged" : "unmerged";
  }
  const initialPreview = (): WorkspaceCleanupPreview => ({ disk: null, branchMerge: "unknown", pullRequest: "unknown", dirty: null });

  /**
   * `thorough` also reads squash-merge evidence for an archived workspace or a
   * leftover branch. That costs a merge per branch and a pull request read, so a
   * whole list asks it only for checkouts; one targeted row and an action do.
   */
  async function inspect(row: WorkspaceCleanupRow, scanDisk = false, checkPr = false, action?: WorkspaceCleanupActArgs["action"], preview?: WorkspaceCleanupPreview, signal?: AbortSignal, thorough = false): Promise<WorkspaceCleanupRow> {
    signal?.throwIfAborted();
    const checkGit: typeof git = (cwd, args) => git(cwd, args, signal);
    if (row.leftoverFiles && !preview) return { ...row, blockers: ["worktreeLeftoverFiles"] };
    // Read as not shipped first: the pull request below may withdraw the work reasons.
    const work = workState(row.id);
    const workHolds = workCleanupBlockers(work, false);
    const blockers = hostBlockers(row, action, null);
    const reasons: string[] = [...row.reasons];
    if (row.leftoverFiles) blockers.push("worktreeLeftoverFiles");
    let branchDeletable = false;
    let checkoutTip: string | undefined;
    const repository = ports.store().loadRepositoryRegistry().find(repo => repo.repositoryPath === row.repositoryPath);
    const linked = Boolean(repository?.linkedWorkspacePaths?.some(path => canonical(path) === canonical(row.path)) ||
      ports.store().listArchivedWorkspacesPersistence().find(record => record.workspaceId === row.id)?.creationOptions?.linkedWorktree);
    const detached = !row.branchOnly && isDetachedHead(row.branch);
    const branchRef = `refs/heads/${row.branch}`;
    const exists = !linked && !detached && row.branch && (await checkGit(row.repositoryPath, ["show-ref", "--verify", "--quiet", branchRef])).ok;
    if (exists) {
      const base = repository?.defaultBranch || "main";
      if (preview) preview.branchMerge = await branchMergePreview(row.repositoryPath, branchRef, base);
      let merged = preview ? preview.branchMerge === "merged" : (await checkGit(row.repositoryPath, ["merge-base", "--is-ancestor", branchRef, `refs/heads/${base}`])).ok;
      const deep = thorough || action !== undefined || (!row.archived && !row.branchOnly);
      const resolved = await checkGit(row.repositoryPath, ["rev-parse", "--verify", "--quiet", `${branchRef}^{commit}`]);
      const tip = resolved.ok ? resolved.stdout.trim() : "";
      if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(tip)) checkoutTip = tip;
      if (!merged && deep && await mergedByContent(row.repositoryPath, tip, base, signal)) {
        merged = true;
        if (preview) preview.branchMerge = "merged";
      }
      const unpushed = await checkGit(row.repositoryPath, ["rev-list", "--count", branchRef, "--not", "--remotes"]);
      const onRemote = unpushed.ok && unpushed.stdout.trim() === "0";
      // The PR head keeps the commits on GitHub; a merged one also makes the branch safe to delete.
      const pullRequest = !merged && !onRemote && unpushed.ok && (deep || !row.branchOnly)
        ? await pullRequestEvidence(row.repositoryPath, row.branch, tip, thorough || action !== undefined, signal) : null;
      branchDeletable = merged || onRemote || pullRequest === "merged";
      if (merged) reasons.push("branchMerged");
      // Commits already in the default branch are not lost with this branch.
      if (!merged && !onRemote && !pullRequest) blockers.push("unpushedCommits");
    }
    if (!row.branchOnly && existsSync(row.path)) {
      const top = preview ? await checkGit(row.path, ["rev-parse", "--show-toplevel"]) : null;
      const checkoutMatches = !top || (top.ok && canonical(top.stdout.trim()) === canonical(row.path));
      if (!checkoutMatches) blockers.push("ownershipChanged");
      if (!await checkoutOnRecordedBranch(row.path, row.branch, checkGit)) blockers.push("ownershipChanged");
      else if (detached && !linked) {
        const head = await checkGit(row.path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
        if (head.ok && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(head.stdout.trim())) checkoutTip = head.stdout.trim();
        // Removing the checkout drops commits that only this detached HEAD reaches.
        const loose = await checkGit(row.path, ["rev-list", "--count", "HEAD", "--not", "--branches", "--tags", "--remotes"]);
        if (!loose.ok || !/^\d+$/.test(loose.stdout.trim())) blockers.push("checksUnavailable");
        else if (loose.stdout.trim() !== "0") blockers.push("unreachableCommits");
      }
      if (!linked) {
        const [common, repositoryCommon] = await Promise.all([checkGit(row.path, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), checkGit(row.repositoryPath, ["rev-parse", "--path-format=absolute", "--git-common-dir"])]);
        if (!common.ok || !repositoryCommon.ok || canonical(common.stdout.trim()) !== canonical(repositoryCommon.stdout.trim())) blockers.push("ownershipChanged");
      }
      const status = checkoutMatches
        ? await checkGit(row.path, [...(preview || signal ? ["--no-optional-locks"] : []), "status", "--porcelain", "--untracked-files=all"])
        : null;
      if (status && !status.ok) blockers.push("checksUnavailable");
      else if (status) {
        const dirty = worktreeStatusHasMeaningfulChanges(status.stdout);
        if (preview) preview.dirty = dirty;
        if (dirty && !row.keptWorktree) blockers.push("changedFiles");
      }
    }
    const inactiveDays = row.lastActive ? Math.floor((now() - Date.parse(row.lastActive)) / DAY) : 0;
    if (inactiveDays > 0) reasons.push(`inactive:${inactiveDays}`);
    const responsibilities = work.responsibilities;
    // A pull request that is open, or whose state could not be read, still holds published work.
    const unsettled = (status: Awaited<ReturnType<typeof readPr>>, samePullRequest = true) =>
      !status.ok || !status.pr || !samePullRequest ? "prStatusUnavailable" : ["MERGED", "CLOSED"].includes(status.pr.state) ? null : "pullRequestOpen";
    let shipped = false;
    // Publishing work is protected until the host reads the current PR state.
    // A detached checkout has no branch of its own, so each opened publication reads
    // its own pull request. Only a merge is final; a closed pull request can reopen.
    if (detached) {
      for (const { publication } of responsibilities) {
        if (publication?.state !== "opened" || publication.watch?.stopped === "merged") continue;
        const status = await readPr({ cwd: row.repositoryPath, target: publication.url ?? publication.branch }, signal);
        signal?.throwIfAborted();
        const held = unsettled(status, publication.number === null || status.pr?.number === publication.number);
        if (held) { blockers.push(held); break; }
      }
      // A merge the pull request read cannot withdraw anything for this row; the saved reasons stand.
    } else if ((preview && row.branch && !blockers.includes("defaultWorkspace")) || checkPr || responsibilities.some(work => work.publication?.state === "opened")
      // Work that only a merge can settle: read whether it merged.
      || (row.branch && workHolds.join() !== workCleanupBlockers(work, true).join())) {
      const status = await readPr({ cwd: linked ? row.path : row.repositoryPath, target: row.branch, requireMatchingBranchTip: true }, signal);
      signal?.throwIfAborted();
      if (preview) {
        if (status.ok) {
          const state = status.pr?.state;
          preview.pullRequest = state === "MERGED" ? "merged" : state === "OPEN" ? "open" : state === "CLOSED" ? "closed" : state ? "unknown" : "none";
        }
      } else mergedAtByWorkspace.delete(row.id);
      if (status.ok && status.pr?.state === "MERGED") {
        reasons.push("prMerged");
        // `requireMatchingBranchTip`: the merged head is the commit this branch is on.
        shipped = true;
        const mergedAt = Date.parse(status.pr.mergedAt ?? "");
        if (!preview && Number.isFinite(mergedAt) && mergedAt <= now()) mergedAtByWorkspace.set(row.id, mergedAt);
        if (status.pr.headRefOid) settleMergedPublications(row.id, { ...status.pr, headRefOid: status.pr.headRefOid });
      }
      const held = responsibilities.some(work => work.publication?.state === "opened") ? unsettled(status) : null;
      if (held) blockers.push(held);
    }
    if (shipped) shippedWorkspaces.add(row.id); else shippedWorkspaces.delete(row.id);
    blockers.push(...workCleanupBlockers(shipped ? workState(row.id) : work, shipped));
    if (responsibilities.length && !responsibilityCleanupBlockers(shipped ? workState(row.id).responsibilities : responsibilities, row.id, { shipped }).length) reasons.push("responsibilityEnded");
    signal?.throwIfAborted();
    const hasWorktree = row.path && existsSync(row.path);
    let bytes = signal && hasWorktree ? disk.peek(row.id, row.path)?.bytes ?? null : null;
    // An explicit scan measures again; folders are measured one at a time with a time limit each.
    if (scanDisk && hasWorktree && (!preview || !blockers.includes("defaultWorkspace"))) {
      const measurement = await disk.read(row.id, row.path, 0, signal);
      bytes = measurement.bytes;
      if (preview) preview.disk = measurement;
    }
    return { ...row, checkoutTip, linkedWorktree: linked, canSaveChanges: !linked && !detached && !row.archived && !row.branchOnly && blockers.includes("changedFiles") && blockers.every(blocker => blocker === "changedFiles" || blocker === "unpushedCommits"), blockers: [...new Set(blockers)], reasons, bytes, branchDeletable, ...(preview ? { preview } : {}) };
  }
  /** A `target` without an id lists that one repository's active workspaces, for Tidy. */
  async function list(scanDisk = false, checkPr = false, target?: { id?: string; repositoryPath: string; selected?: ReadonlySet<string> }, preview?: { repositoryPath?: string | undefined; includeArchived?: boolean | undefined }, signal?: AbortSignal, dialog?: { repositoryPath?: string | undefined; registryOnly?: boolean | undefined; scope?: ReadonlyMap<string, TaskWorkspaceMember> }) {
    const store = ports.store();
    const rows: WorkspaceCleanupRow[] = [];
    const state = saved();
    const scope = dialog?.scope;
    for (const repository of store.loadRepositoryRegistry()) {
      signal?.throwIfAborted();
      if (target && repository.repositoryPath !== target.repositoryPath) continue;
      if (dialog?.repositoryPath && repository.repositoryPath !== dialog.repositoryPath) continue;
      if (preview?.repositoryPath && canonical(repository.repositoryPath) !== canonical(preview.repositoryPath)) continue;
      const owned = new Set(Object.values(repository.workspaceBranchById));
      const base = { repositoryPath: repository.repositoryPath, repositoryName: repository.repositoryName, blockers: [], reasons: [], bytes: null, branchDeletable: false };
      for (const workspace of repository.workspaces) rows.push({ ...base, id: workspace.id, name: workspace.name, path: repository.workspacePathById[workspace.id] ?? "", branch: repository.workspaceBranchById[workspace.id] ?? "", archived: false, readOnly: false, branchOnly: false, archivedAt: null, lastActive: repository.workspaceLastActiveAtById?.[workspace.id] ?? workspace.updatedAt });
      for (const archive of store.listArchivedWorkspacesPersistence({ repositoryPath: repository.repositoryPath })) {
        owned.add(archive.branch);
        rows.push({ ...base, id: archive.workspaceId, name: archive.name, path: archive.path, branch: archive.branch, archived: true, linkedWorktree: archive.creationOptions?.linkedWorktree, leftoverFiles: hasWorkspaceArchiveLeftover(archive, state.recent), savedChanges: Boolean(archive.savedChangesRef), keptWorktree: Boolean(archive.creationOptions?.keepWorktree && existsSync(archive.path)), readOnly: archive.readOnly, branchOnly: false, archivedAt: archive.archivedAt, lastActive: archive.archivedAt });
      }
      if (preview || scope || (target && !target.id?.startsWith("branch:")) || dialog?.registryOnly) continue;
      const [branches, mergedBranches] = await Promise.all([
        git(repository.repositoryPath, ["for-each-ref", "--format=%(refname:short)%09%(upstream:track)", "refs/heads"], signal),
        git(repository.repositoryPath, ["for-each-ref", `--merged=refs/heads/${repository.defaultBranch}`, "--format=%(refname:short)", "refs/heads"], signal),
      ]);
      const mergedNames = new Set(mergedBranches.ok ? gitLines(mergedBranches.stdout) : []);
      if (branches.ok) for (const line of gitLines(branches.stdout)) {
        const [branch, tracking] = line.split("\t");
        if (!branch || branch === repository.defaultBranch || owned.has(branch)) continue;
        if (!mergedNames.has(branch) && tracking !== "[gone]") continue;
        rows.push({ ...base, id: `branch:${branch}`, name: branch, path: "", branch, reasons: tracking === "[gone]" ? ["remoteBranchGone"] : [], archived: false, readOnly: false, branchOnly: true, archivedAt: null, lastActive: null });
      }
    }
    const recent = dialog?.repositoryPath ? state.recent.filter(result => result.repositoryPath === dialog.repositoryPath) : state.recent;
    if (dialog?.registryOnly) return { rows, policy: state.policy, recent };
    const candidates = scope ? rows.filter(row => scope.has(row.id))
      : target?.id !== undefined ? rows.filter(row => row.id === target.id)
      : target ? rows.filter(row => !row.archived && !row.branchOnly && (!target.selected || target.selected.has(row.id)))
      : preview && !preview.includeArchived ? rows.filter(row => !row.archived) : rows;
    const inspected = new Array<WorkspaceCleanupRow>(candidates.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
      while (!signal?.aborted && cursor < candidates.length) {
        const index = cursor++;
        const row = candidates[index]!;
        // Closed and excluded items are shown for accountability only.
        if (scope && (row.archived || scope.get(row.id)?.protected)) {
          inspected[index] = row.leftoverFiles ? { ...row, blockers: ["worktreeLeftoverFiles"] } : row;
          continue;
        }
        const activity = [row.lastActive, ...store.listWorkspaceTasks({ workspaceId: row.id }).map(task => task.updatedAt)]
          .filter((value): value is string => Boolean(value) && Number.isFinite(Date.parse(value!))).sort((a, b) => Date.parse(b) - Date.parse(a));
        const details = preview ? initialPreview() : undefined;
        try { inspected[index] = await inspect({ ...row, lastActive: row.archived ? row.lastActive : activity[0] ?? null }, scanDisk, checkPr, undefined, details, signal, target?.id !== undefined); }
        catch { inspected[index] = { ...row, blockers: ["checksUnavailable"], ...(details ? { preview: details } : {}) }; }
      }
    }));
    signal?.throwIfAborted();
    return { rows: inspected, policy: state.policy, recent };
  }
  /**
   * `verify`, for an automatic archive only, replaces the `unpushedCommits`
   * blocker with the caller's own rule and runs again once the workspace's
   * execution is stopped (`delegated-workspace-cleanup.ts`); a non-null result
   * refuses the archive with that reason. `guard` runs at the same point
   * without replacing any blocker, with the row as it was just read again; a
   * non-null result refuses the action.
   * `unattended` is an archive nobody confirms: every automatic one, and Tidy's.
   * `keepIgnored` (Tidy) also keeps a copy of ignored files that look like
   * someone's own (`workspace-archive-keep-files.ts`) and refuses the archive
   * when a file it should copy cannot be copied. The cleanup rules' automatic
   * archive keeps what fits and reports how many it skipped, as before.
   */
  async function perform({ restoreSource, ...input }: CleanupRuntimeArgs, automatic = false, verify?: () => Promise<string | null>, guard?: (current: WorkspaceCleanupRow) => Promise<string | null>, unattended = automatic, keepIgnored = false): Promise<WorkspaceCleanupResult> {
    const args = WorkspaceCleanupActArgsSchema.parse(input);
    const verified = automatic && args.action === "archive" && verify !== undefined;
    let result: WorkspaceCleanupResult = { ok: false, workspaceId: args.workspaceId, action: args.action, reason: null };
    let registryChanged = false;
    let leftoverFiles = false;
    let enteredGate = false;
    let wasSuspended = false;
    try {
      if ((args.taskId || args.confirmedTaskHead) && !isTaskArchive(args)) throw new Error("ownershipChanged");
      const row = (await list(false, false, { id: args.workspaceId, repositoryPath: args.repositoryPath })).rows.find(row => row.id === args.workspaceId && row.repositoryPath === args.repositoryPath);
      if (!row) throw new Error("ownershipChanged");
      if (args.archivedOnly && !row.archived) throw new Error("notArchived");
      result.workspaceName = row.name;
      if (row.leftoverFiles) throw new Error("worktreeLeftoverFiles");
      const sensitiveFilesPath = () => archiveSensitiveFilesPath(ports.store().appDataPath, row.id);
      if (args.action === "restore") {
        if (!row.archived) throw new Error("notArchived");
        const archive = ports.store().listArchivedWorkspacesPersistence().find(record => record.workspaceId === row.id);
        const options = archive?.creationOptions;
        const savedRef = archive?.savedChangesRef;
        const archiveHead = options?.archiveHead;
        const preparation = !row.keptWorktree && !savedRef && !options?.linkedWorktree ? options?.initCommand : undefined;
        if (savedRef && existsSync(row.path)) throw new Error("savedChangesRestoreFilesExist");
        const linked = Boolean(options?.linkedWorktree);
        const detached = isDetachedHead(row.branch);
        // A detached archive re-creates its checkout from the commit it recorded.
        const detachedCommit = detached && !linked && options?.detachedHead && /^[0-9a-f]{40,64}$/i.test(options.detachedHead) ? options.detachedHead : null;
        // An existing checkout of a removed detached archive must be on the recorded commit;
        // a kept checkout may have moved on with new commits.
        const onRecordedCommit = async () => row.keptWorktree || (detachedCommit !== null &&
          (await git(row.path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])).stdout.trim().toLowerCase() === detachedCommit.toLowerCase());
        let branchExists = linked || (detached && existsSync(row.path))
          ? existsSync(row.path) && await checkoutOnRecordedBranch(row.path, row.branch) && (linked || !detached || await onRecordedCommit())
          : detached
            ? detachedCommit !== null && (await git(row.repositoryPath, ["cat-file", "-e", `${detachedCommit}^{commit}`])).ok
            : row.branch && (await git(row.repositoryPath, ["show-ref", "--verify", "--quiet", `refs/heads/${row.branch}`])).ok;
        // A missing checkout source retains read-only history without running setup.
        if (branchExists && preparation && restoreSource === "mcp") throw new Error("preparationRequiresUser");
        if (existsSync(row.path)) {
          if (archiveHead && !row.keptWorktree) {
            const existing = await lstat(row.path);
            const restoreCheckout = options?.restoreCheckout;
            if (!restoreCheckout || restoreCheckout.dev !== existing.dev || restoreCheckout.ino !== existing.ino) throw new Error("restorePathOccupied");
          }
          const current = await inspect(row);
          const preparation = ports.store().listArchivedWorkspacesPersistence().find(record => record.workspaceId === row.id)?.creationOptions;
          // A failed preparation may leave generated files. The branch/common-dir
          // checks still prove ownership before an explicit retry runs its command.
          const blocking = current.blockers.filter(reason => reason !== "unpushedCommits" && reason !== "unreachableCommits" && reason !== "externalWorktree" &&
            !(reason === "changedFiles" && preparation?.initCommand && !preparation.linkedWorktree));
          if (blocking.length) throw new Error(blocking.join(","));
          if (!branchExists) throw new Error("restorePathOccupied");
        }
        // A saved snapshot has its own conflict reason even when the archive also records a tip.
        if (savedRef && branchExists) {
          const head = await git(row.repositoryPath, ["rev-parse", `refs/heads/${row.branch}`]);
          const original = await git(row.repositoryPath, ["rev-parse", `${savedRef}^1`]);
          if (!head.ok || !original.ok) throw new Error("savedChangesRestoreGitFailed");
          if (head.stdout.trim() !== original.stdout.trim()) throw new Error("savedChangesRestoreBranchMoved");
        }
        if (archiveHead && branchExists && !row.keptWorktree) {
          const head = await git(row.repositoryPath, ["rev-parse", "--verify", `refs/heads/${row.branch}^{commit}`]);
          if (!head.ok || head.stdout.trim() !== archiveHead) throw new Error("archiveBranchMoved");
        }
        // A saved restore removes only what it created, so the archive and its ref stay retryable.
        let createdBranch: string | null = null;
        let createdWorktree = false;
        let sensitiveRestore: Awaited<ReturnType<typeof restoreArchiveSensitiveFiles>> | undefined;
        const discardCreated = async () => {
          if (createdWorktree) {
            await discardPartialSavedWorkspaceChanges(row.path, savedRef!);
            const removed = ports.git ? await git(row.repositoryPath, ["worktree", "remove", "--", row.path]) : await removeWorkspaceLifecycleWorktree(row.repositoryPath, row.path);
            if (!removed.ok) throw new Error("savedChangesRestorePartial");
          }
          // Compare-and-delete keeps a branch that moved after this restore created it.
          if (createdBranch) await git(row.repositoryPath, ["update-ref", "-d", `refs/heads/${row.branch}`, createdBranch]);
        };
        const recreateFrom = savedRef ? `${savedRef}^1` : options?.recreateArchivedBranch ? archiveHead : undefined;
        if (recreateFrom && !branchExists) {
          const recreated = await git(row.repositoryPath, ["branch", "--", row.branch, recreateFrom]);
          if (!recreated.ok) throw new Error("savedChangesRestoreGitFailed");
          const head = await git(row.repositoryPath, ["rev-parse", "--verify", `refs/heads/${row.branch}`]);
          createdBranch = head.ok ? head.stdout.trim() : null;
          branchExists = true;
        }
        try {
          if (!linked && branchExists && !existsSync(row.path)) {
            const added = await git(row.repositoryPath, detachedCommit
              ? ["worktree", "add", "--detach", "--", row.path, detachedCommit]
              : ["worktree", "add", "--", row.path, row.branch]);
            if (!added.ok) throw new Error("worktreeRestoreFailed");
            createdWorktree = true;
            if (archiveHead && archive && !savedRef) {
              const checkout = await lstat(row.path);
              ports.store().workspaceArchives.recordRestoreCheckout(archive, checkout);
            }
          }
          if (branchExists) {
            if (savedRef) await applySavedWorkspaceChanges(row.path, savedRef);
            if (!linked && !options?.keepWorktree) {
              sensitiveRestore = await restoreArchiveSensitiveFiles(row.path, sensitiveFilesPath())
                .catch(() => ({ conflict: false, failed: true, restored: [], root: null }));
            }
            if (options?.linkedWorktree) await restoreWorkspaceShelfLinks(row.repositoryPath, row.path, options.linkedSymlinkNames ?? []);
            if (!row.keptWorktree && !options?.linkedWorktree && options?.useRootNodeModulesSymlink) {
              try { await lstat(join(row.path, "node_modules")); }
              catch { try { await symlink(join(row.repositoryPath, "node_modules"), join(row.path, "node_modules")); } catch { throw new Error("dependencyLinkFailed"); } }
            }
            if (preparation) {
              ports.changed?.({ workspaceId: row.id, repositoryPath: row.repositoryPath, stage: "preparing", command: preparation });
              try { await runWorkspacePreparation({ command: preparation, cwd: row.path }); }
              catch { ports.changed?.({ workspaceId: row.id, repositoryPath: row.repositoryPath, stage: "preparationFailed", command: preparation }); throw new Error("workspacePreparationFailed"); }
              ports.changed?.({ workspaceId: row.id, repositoryPath: row.repositoryPath, stage: "prepared", command: preparation });
              // The command ran with the copies in place and may have rewritten one (`cp .env.example .env`).
              // The copies are deleted below only when every file is back, so they are put back first.
              if (sensitiveRestore?.restored.length) {
                const putBack = await putBackArchiveSensitiveFiles(row.path, sensitiveFilesPath(), sensitiveRestore.restored, sensitiveRestore.root).catch(() => ({ conflict: false, failed: true }));
                sensitiveRestore = { ...sensitiveRestore, conflict: sensitiveRestore.conflict || putBack.conflict, failed: sensitiveRestore.failed || putBack.failed };
              }
            }
          }
        } catch (error) {
          // A partial checkout that cannot be proven snapshot-only is kept and reported instead.
          if (savedRef) await discardCreated();
          else if (archiveHead && createdBranch && !createdWorktree) await discardCreated();
          throw error;
        }
        ports.store().restoreWorkspacePersistence({ workspaceId: row.id, readOnly: !branchExists });
        // Only a restored checkout holds the commit again; a read-only restore keeps the pin.
        if ((detached || archiveHead) && branchExists) await dropArchivePin(row.repositoryPath, row.id);
        try {
          // The restore is durable now; a leftover ref only costs disk space.
          if (savedRef && branchExists) await deleteSavedWorkspaceChanges(row.repositoryPath, savedRef).catch(() => deferSavedChangesDeletion(row.repositoryPath, savedRef));
        } finally {
          if (branchExists) workspaceExecutionGate.resume(row.id);
          else await workspaceExecutionGate.stop({ workspaceId: row.id, workspacePath: row.path }, async () => {});
        }
        let reason = sensitiveRestore?.conflict ? "sensitiveFilesRestoreConflict" : null;
        if (sensitiveRestore?.failed) reason = reason ? reason + ",sensitiveFilesRestoreFailed" : "sensitiveFilesRestoreFailed";
        if (sensitiveRestore && !reason) {
          await deleteArchiveSensitiveFiles(sensitiveFilesPath()).catch(() => { reason = "sensitiveFilesCleanupFailed"; });
        }
        result = { ...result, ok: true, readOnly: !branchExists, reason };
      } else {
        if (args.action === "removeWorktree" && !row.archived) throw new Error("notArchived");
        if (args.action === "archive" && (row.archived || row.branchOnly)) throw new Error("notActiveWorkspace");
        const confirmed = args.confirmedCheckout;
        if (confirmed && (confirmed.path !== row.path || confirmed.branch !== row.branch || confirmed.linked !== Boolean(row.linkedWorktree))) throw new Error("ownershipChanged");
        if (confirmed?.tip && confirmed.tip !== row.checkoutTip) throw new Error("checkoutTipChanged");
        const preserveLocalWork = args.action === "archive" && (args.preserveLocalWork === true || Boolean(args.taskId)) && !automatic && !args.deleteBranch && !args.forceDeleteBranch;
        const keepWorktree = args.keepWorktree === true;
        if (keepWorktree && (!preserveLocalWork || args.saveChanges)) throw new Error("notActiveWorkspace");
        const willSave = (current: WorkspaceCleanupRow) => args.action === "archive" && args.saveChanges === true && current.canSaveChanges === true;
        // A detached checkout has no branch, so a branch deletion request has nothing to delete.
        const deleteBranch = !isDetachedHead(row.branch) && (args.action === "deleteBranch" || args.deleteBranch === true);
        if (args.saveChanges && !willSave(row) && !preserveLocalWork) throw new Error("savedChangesUnavailable");
        // Only a person overrules a refusal, and only for an archive: it is reversible.
        const force = args.action === "archive" && args.force === true && !automatic && !unattended;
        const remainingBlockers = (current: WorkspaceCleanupRow, blockers: string[]) => blockers.filter(blocker =>
          !(force && WORKSPACE_ARCHIVE_FORCEABLE_REASONS.has(blocker)) &&
          !(blocker === "unpushedCommits" && (preserveLocalWork || verified || (args.forceDeleteBranch && args.action === "delete"))) &&
          // Only a kept checkout still holds commits that no ref reaches.
          !(blocker === "unreachableCommits" && keepWorktree) &&
          !(blocker === "changedFiles" && (keepWorktree || willSave(current))));
        const blockers = remainingBlockers(row, [...new Set([...row.blockers, ...hostBlockers(row, args.action)])]);
        if (blockers.length) throw new Error(blockers.join(","));
        if (args.action === "deleteBranch" && !row.branchOnly) throw new Error("branchHasWorkspace");
        let branchKept = false;
        if (deleteBranch) {
          if (!row.branchDeletable && !args.forceDeleteBranch && !(args.action === "archive" && confirmed?.tip)) throw new Error("unmergedBranch");
          if (args.forceDeleteBranch && args.action !== "delete") throw new Error("forceRequiresPermanentDelete");
        }
        const apply = async () => {
          const branchRef = `refs/heads/${row.branch}`;
          // The tip the checks below prove; a branch that moves afterwards is not deleted on their word.
          const provenTip = deleteBranch ? (await git(row.repositoryPath, ["rev-parse", "--verify", "--quiet", `${branchRef}^{commit}`])).stdout.trim() : "";
          const fresh = await inspect(row, false, false, args.action);
          if (!preserveLocalWork && willSave(row) && !willSave(fresh)) throw new Error("savedChangesUnavailable");
          if (confirmed?.tip && confirmed.tip !== fresh.checkoutTip) throw new Error("checkoutTipChanged");
          const freshBlockers = remainingBlockers(fresh, fresh.blockers);
          if (freshBlockers.length) throw new Error(freshBlockers.join(","));
          const refused = verified ? await verify!() : guard ? await guard(fresh) : null;
          if (refused) throw new Error(refused);
          if (args.taskId) await taskCleanup.verify(args.taskId, fresh, args.confirmedTaskHead!);
          const repository = ports.store().loadRepositoryRegistry().find(repo => repo.repositoryPath === row.repositoryPath)!;
          const linked = repository.linkedWorkspacePaths?.some(path => canonical(path) === canonical(row.path)) || ports.store().listArchivedWorkspacesPersistence().find(record => record.workspaceId === row.id)?.creationOptions?.linkedWorktree;
          const linkedSymlinkNames = linked ? await listWorkspaceShelfLinks(row.repositoryPath, row.path) : [];
          const createArchive = (args.action === "archive" || args.action === "delete") && !row.archived;
          // An unattended archive has no one to confirm a loss, so it also refuses
          // changes Git hides from status and an unfinished merge or rebase.
          const checkArchiveFiles = (preserveLocalWork || Boolean(confirmed) || (unattended && args.action === "archive")) && !keepWorktree && !linked && existsSync(row.path);
          if (checkArchiveFiles) await assertWorkspaceArchiveFilesSafe(row.path);
          // Persist recoverable ownership before removing its checkout. A failed
          // write must never leave active history pointing at a missing path.
          const saved = willSave(fresh) ? await saveWorkspaceChanges(row.path) : undefined;
          const savedRef = saved?.ref;
          let archive = ports.store().listArchivedWorkspacesPersistence().find(record => record.workspaceId === row.id);
          let pinnedRef: string | null = null;
          const unpin = async () => { if (pinnedRef) await dropArchivePin(row.repositoryPath, row.id); };
          try {
            if (createArchive) {
              const original = ports.store().readWorkspaceCreationOptions({ workspaceId: row.id });
              let dependencyLink = false;
              try { dependencyLink = (await lstat(join(row.path, "node_modules"))).isSymbolicLink(); } catch { /* No dependency link. */ }
              const detached = isDetachedHead(row.branch);
              const checkout = !linked && !keepWorktree && existsSync(row.path) ? await lstat(row.path) : null;
              const head = checkout ? await git(row.path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]) : null;
              const archivedTip = head?.ok ? head.stdout.trim() : null;
              if ((head && (!archivedTip || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(archivedTip))) || (confirmed?.tip && archivedTip && archivedTip !== confirmed.tip)) {
                if (savedRef) await deleteSavedWorkspaceChanges(row.repositoryPath, savedRef);
                throw new Error(archivedTip ? "checkoutTipChanged" : "checksUnavailable");
              }
              if (archivedTip) {
                const pinned = await git(row.repositoryPath, ["update-ref", detachedArchivePinRef(row.id), archivedTip]);
                if (!pinned.ok) {
                  if (savedRef) await deleteSavedWorkspaceChanges(row.repositoryPath, savedRef);
                  throw new Error("detachedCommitPinFailed");
                }
                pinnedRef = detachedArchivePinRef(row.id);
              }
              try {
                // Git and backup work above may have taken seconds. Re-read live runs and
                // ownership in the same synchronous turn that commits the archive.
                const blockersNow = remainingBlockers(fresh, hostBlockers(row, args.action));
                if (blockersNow.length) throw new Error(blockersNow.join(","));
                const owner = ports.store().loadRepositoryRegistry().find(item => item.repositoryPath === row.repositoryPath);
                const linkedNow = owner?.linkedWorkspacePaths?.some(path => canonical(path) === canonical(row.path));
                if (!owner || (owner.workspaceBranchById[row.id] ?? "") !== row.branch || Boolean(linkedNow) !== Boolean(linked) ||
                    (confirmed && confirmed.linked !== Boolean(linked))) throw new Error("ownershipChanged");
                if (args.taskId) taskCleanup.assertMembership(args.taskId, fresh);
                // Restore can recognize the original checkout if removal and rollback both fail.
                const restoreCheckout = archivedTip && !detached && !savedRef && checkout?.isDirectory()
                  ? { dev: checkout.dev, ino: checkout.ino } : undefined;
                archive = ports.store().archiveWorkspacePersistence({ workspaceId: row.id, repositoryPath: row.repositoryPath, path: row.path, branch: row.branch, name: row.name, savedChangesRef: savedRef,
                creationOptions: { ...(original ?? { useRootNodeModulesSymlink: dependencyLink, initCommand: repository.newWorkspaceInitCommand }), linkedWorktree: Boolean(linked), ...(linked ? { linkedSymlinkNames } : {}), ...(keepWorktree ? { keepWorktree: true } : {}), ...(archivedTip ? detached ? { detachedHead: archivedTip } : { archiveHead: archivedTip, ...(args.action === "archive" && deleteBranch ? { recreateArchivedBranch: true } : {}) } : {}), ...(restoreCheckout ? { restoreCheckout } : {}) } }); }
              catch (error) {
                if (savedRef) await deleteSavedWorkspaceChanges(row.repositoryPath, savedRef);
                await unpin();
                throw error;
              }
              workspaceExecutionGate.invalidateArchives();
              registryChanged = true;
            }
            let savedStateCleared = false;
            // Set only once Git is about to remove this checkout and its own record was found.
            let removedRecord: string | null = null;
            try {
              const removeCheckout = !keepWorktree && !linked && !row.branchOnly && existsSync(row.path);
              if (removeCheckout && args.action !== "delete") {
                try {
                  const ignored = await listWorkspaceArchiveIgnoredFiles(row.path);
                  // Nobody confirms a Tidy archive: it also keeps the ignored files that look like someone's
                  // own, and it must keep a copy of every file it should or leave the checkout. The plan's
                  // check can be stale or miss copies an earlier attempt left; this is the one that counts.
                  const skipped = await saveArchiveSensitiveFiles(row.path, sensitiveFilesPath(), ignored, keepIgnored || args.taskId
                    ? { keep: await ignoredFilesToKeep(row.path, ignored), requireAll: true } : {});
                  if (skipped) result.sensitiveFilesSkipped = skipped;
                } catch (error) {
                  const reason = error instanceof Error ? error.message : "";
                  throw new Error(reason === "sensitiveFilesBackupConflict" || reason === "ignoredFilesNotSaved" ? reason : "sensitiveFilesBackupFailed");
                }
              }
              if (removeCheckout && confirmed?.tip) {
                const head = await git(row.path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
                if (!head.ok || head.stdout.trim() !== confirmed.tip) throw new Error("checkoutTipChanged");
              }
              if (saved) await clearSavedWorkspaceChanges(row.path, saved, () => { savedStateCleared = true; });
              if (linked && args.action === "archive") await removeWorkspaceShelfLinks(row.repositoryPath, row.path, linkedSymlinkNames);
              if (removeCheckout) {
                if (checkArchiveFiles) await assertWorkspaceArchiveFilesSafe(row.path);
                const adminDir = await git(row.path, ["rev-parse", "--absolute-git-dir"]);
                removedRecord = adminDir.ok && worktreeRecordIntact(adminDir.stdout.trim()) ? adminDir.stdout.trim() : null;
                if (args.taskId && (!await checkoutOnRecordedBranch(row.path, row.branch) || await taskCleanup.head(row) !== args.confirmedTaskHead)) {
                  throw new Error("ownershipChanged");
                }
                const removed = ports.git ? await git(row.repositoryPath, ["worktree", "remove", "--", row.path]) : await removeWorkspaceLifecycleWorktree(row.repositoryPath, row.path);
                if (!removed.ok) throw new Error("worktreeRemoveFailed");
              }
            } catch (error) {
              // A failed removal can still delete Git's record of this checkout and leave
              // only files Git could not delete (for example a read-only ignored cache).
              // That folder is no longer a checkout, so the removal stands and the
              // leftover is reported. Every other failure rolls back as before.
              const leftover = error instanceof Error && error.message === "worktreeRemoveFailed" &&
                removedRecord !== null && existsSync(row.path) && !worktreeRecordIntact(removedRecord);
              if (!leftover) {
                // Git kept the checkout; return the workspace to its active registry.
                // If rollback also fails, the durable archive still protects history.
                if (createArchive && existsSync(row.path)) {
                  try {
                    if (savedRef && savedStateCleared) await applySavedWorkspaceChanges(row.path, savedRef);
                    if (linked) await restoreWorkspaceShelfLinks(row.repositoryPath, row.path, linkedSymlinkNames);
                    ports.store().restoreWorkspacePersistence({ workspaceId: row.id });
                    if (savedRef) await deleteSavedWorkspaceChanges(row.repositoryPath, savedRef);
                    await unpin();
                  } catch { /* Keep the archive recoverable. */ }
                }
                throw error;
              }
              leftoverFiles = true;
              if (archive) {
                const stat = await lstat(row.path).catch(() => null);
                if (stat?.isDirectory()) ports.store().workspaceArchives.recordLeftover(archive, { dev: stat.dev, ino: stat.ino });
              }
            }
          } finally { await saved?.dispose(); }
          // A partial removal leaves an archive the user can restore or delete after moving the folder.
          if (leftoverFiles && args.action === "delete") return;
          if (deleteBranch && !leftoverFiles) {
            // Branch removal in a reversible archive requires a pinned commit.
            const canDelete = args.action !== "archive" || Boolean(archive?.creationOptions?.archiveHead && archive.creationOptions.archiveHead === provenTip);
            // A forced deletion is the user's explicit choice in the permanent-delete dialog.
            const deleted = canDelete && (args.forceDeleteBranch
              ? (await git(row.repositoryPath, ["branch", "-D", "--", row.branch])).ok
              : fresh.branchDeletable && provenTip !== "" && await deleteBranchAt(row.repositoryPath, row.branch, provenTip, repository.defaultBranch || "main"));
            if (!deleted && !(args.action === "archive" && confirmed?.tip)) throw new Error("branchDeleteFailed");
            branchKept = !deleted;
          }
          if (args.action === "delete") {
            const ref = ports.store().listArchivedWorkspacesPersistence().find(record => record.workspaceId === row.id)?.savedChangesRef;
            await deleteArchiveSensitiveFiles(sensitiveFilesPath()).catch(() => { throw new Error("sensitiveFilesCleanupFailed"); });
            if (ref) await deleteSavedWorkspaceChanges(row.repositoryPath, ref);
            ports.store().permanentDeleteWorkspace({ workspaceId: row.id });
            // The pin outlives a failed deletion so the archived commit stays protected.
            await dropArchivePin(row.repositoryPath, row.id);
            delete result.sensitiveFilesSkipped;
          }
        };
        if (row.branchOnly) await apply();
        else {
          wasSuspended = workspaceExecutionGate.snapshot().some(state => state.workspaceId === row.id);
          enteredGate = true;
          await workspaceExecutionGate.stop({ workspaceId: row.id, workspacePath: row.path }, apply);
        }
        // The archive remains valid even when some files are left behind.
        result = { ...result, ok: !(leftoverFiles && args.action === "delete"), reason: leftoverFiles ? "worktreeLeftoverFiles" : branchKept ? "branchDeleteFailed" : null };
      }
    } catch (error) {
      delete result.sensitiveFilesSkipped;
      result.reason = error instanceof Error ? error.message : "cleanupFailed";
    }
    let archiveRemains = false;
    try {
      workspaceExecutionGate.invalidateArchives();
      archiveRemains = ports.store().listArchivedWorkspacesPersistence().some(record => record.workspaceId === args.workspaceId);
      if (!result.ok && enteredGate && !wasSuspended && !archiveRemains) workspaceExecutionGate.resume(args.workspaceId);
    } catch { /* Unknown durable ownership keeps execution stopped. */ }
    try { remember(result, args.repositoryPath, { automatic, restoredByUser: !automatic && restoreSource !== "mcp" }); }
    finally {
      if (result.ok || registryChanged || archiveRemains) ports.changed?.({ workspaceId: args.workspaceId, repositoryPath: args.repositoryPath });
    }
    return result;
  }
  function act(args: CleanupRuntimeArgs, automatic = false, verify?: () => Promise<string | null>, guard?: (current: WorkspaceCleanupRow) => Promise<string | null>, unattended = automatic, keepIgnored = false) {
    const pending = actionChain.then(() => perform(args, automatic, verify, guard, unattended, keepIgnored));
    actionChain = pending.then(() => {}, () => {});
    return pending;
  }
  function archiveUnclaimedDelegation(args: UnclaimedDelegationArchiveArgs) {
    const guard = async () => ports.store().listWorkspaceTasks({ workspaceId: args.workspaceId }).length
      ? "ownershipChanged"
      : null;
    return act({ ...args, action: "archive" }, true, undefined, guard, true, true);
  }
  // Tidy uses the same archive and only deletes branches on an explicit manual request.
  const tidying = createWorkspaceTidy({
    store: ports.store, git,
    // A signal that never fires makes the list read `git status` without refreshing the index, as a preview does.
    rows: async (repositoryPath, selected) => (await list(false, false, { repositoryPath, ...(selected ? { selected } : {}) }, undefined, new AbortController().signal)).rows,
    act: (args, automatic, guard) => act(args, automatic, undefined, guard, true, true),
    held: (workspaceId, repositoryPath) => delegated.held(workspaceId, repositoryPath),
    mergedPullRequest: async (repositoryPath, branch, tip) => await pullRequestEvidence(repositoryPath, branch, tip, true) === "merged"
      ? prMergedInto.get(JSON.stringify([canonical(repositoryPath), branch, tip])) ?? null : null,
    mergedByContent,
    // Nobody confirms a Tidy archive, so it also leaves a workspace when a file the archive
    // should keep a copy of would not be copied. The archive itself decides again.
    archiveFilesUnsafe: async (path, workspaceId) => {
      if (!path || !existsSync(path)) return null;
      try {
        await assertWorkspaceArchiveFilesSafe(path);
        const ignored = await listWorkspaceArchiveIgnoredFiles(path);
        const unsaved = await countUnsavedArchiveFiles(path, archiveSensitiveFilesPath(ports.store().appDataPath, workspaceId), ignored, await ignoredFilesToKeep(path, ignored));
        return unsaved ? "ignoredFilesNotSaved" : null;
      } catch (error) { return error instanceof Error && error.message ? error.message : "checksUnavailable"; }
    },
    recentlyFailed: (repositoryPath, rowId) => saved().automaticFailureAt?.[failureKey(repositoryPath, rowId)] !== undefined,
    restoredByUser: (repositoryPath, rowId) => saved().userRestoredAt?.[failureKey(repositoryPath, rowId)] !== undefined,
    automatic: {
      // An unreadable state must not run on the last opt-in it happened to read.
      read: () => {
        const state = saved();
        if (!stateReadable) throw new Error("cleanupStateUnavailable");
        return state.automaticTidy ?? [];
      },
      write: (paths, change) => {
        const state = saved();
        if (!stateReadable) throw new Error("cleanupStateUnavailable");
        state.automaticTidy = paths;
        if (change) {
          const delays = { ...state.automaticTidyDelayHours };
          const observations = { ...state.automaticTidyObserved };
          delete observations[change.repositoryPath];
          if (!change.enabled) delete delays[change.repositoryPath];
          else if (change.delayHours !== undefined) delays[change.repositoryPath] = change.delayHours;
          state.automaticTidyDelayHours = delays;
          state.automaticTidyObserved = observations;
        }
        ports.store().writeWorkspaceCleanupState(state);
      },
      waiting: (repositoryPath, candidates) => {
        const state = saved();
        if (!stateReadable) throw new Error("cleanupStateUnavailable");
        const key = canonical(repositoryPath);
        const hours = state.automaticTidyDelayHours?.[key] ?? 0;
        if (!hours || !state.automaticTidy?.includes(key)) return new Set<string>();
        const previous = state.automaticTidyObserved?.[key];
        const current = now();
        const pending = new Set<string>();
        const observations = Object.fromEntries(candidates.map(({ id, tip }) => {
          const observed = previous?.[id];
          const since = observed?.tip === tip && observed.since <= current ? observed.since : current;
          if (current - since < hours * 3_600_000) pending.add(id);
          return [id, { tip, since }];
        }));
        state.automaticTidyObserved = { ...state.automaticTidyObserved, [key]: observations };
        ports.store().writeWorkspaceCleanupState(state);
        return pending;
      },
    },
  });
  async function runNow() {
    if (running) return { results: [] };
    running = true;
    const results: WorkspaceCleanupResult[] = [];
    try {
      const state = saved();
      state.lastRun = now();
      if (stateReadable) ports.store().writeWorkspaceCleanupState(state);
      const { rows } = await list(false, state.policy.merged.enabled);
      const activeByRepo = new Map<string, number>();
      for (const row of rows) if (!row.archived && !row.branchOnly && existsSync(row.path)) activeByRepo.set(row.repositoryPath, (activeByRepo.get(row.repositoryPath) ?? 0) + 1);
      rows.sort((a, b) => (Date.parse(a.lastActive ?? "") || now()) - (Date.parse(b.lastActive ?? "") || now()));
      for (const row of rows) {
        if (row.blockers.length || row.branchOnly) continue;
        if (state.automaticFailureAt?.[failureKey(row.repositoryPath, row.id)] !== undefined) continue;
        const age = row.lastActive ? (now() - Date.parse(row.lastActive)) / DAY : 0;
        const policy = state.policy;
        const mergedAt = mergedAtByWorkspace.get(row.id);
        const mergedDue = policy.merged.enabled && row.reasons.includes("prMerged") && mergedAt !== undefined
          && now() - mergedAt >= policy.merged.value * DAY && Date.parse(row.lastActive ?? "") <= mergedAt;
        const archive = !row.archived && (mergedDue
          || (policy.inactive.enabled && age >= policy.inactive.value)
          || (policy.maximum.enabled && (activeByRepo.get(row.repositoryPath) ?? 0) > policy.maximum.value && age >= 1));
        const remove = row.archived && !row.keptWorktree && policy.archived.enabled && age >= policy.archived.value && existsSync(row.path);
        if (!archive && !remove) continue;
        // A delegated child the delegation still holds is left to its own rules, checked again with execution stopped.
        const held = archive ? () => Promise.resolve(delegated.held(row.id, row.repositoryPath)) : undefined;
        if (held && await held()) continue;
        const result = await act({ action: archive ? "archive" : "removeWorktree", workspaceId: row.id, repositoryPath: row.repositoryPath }, true, undefined, held);
        results.push(result);
        if (result.ok && archive) activeByRepo.set(row.repositoryPath, (activeByRepo.get(row.repositoryPath) ?? 1) - 1);
      }
      return { results };
    } finally { running = false; }
  }
  async function runScheduled() {
    if (now() - saved().lastRun < 3600_000 || !Object.values(saved().policy).some(rule => rule.enabled)) return { results: [] };
    return runNow();
  }
  function start() {
    const timer = setInterval(() => { void runScheduled().catch(() => {}); void tidying.runAutomatic(); }, 3600_000);
    timer.unref();
    // Opted-in repositories are tidied on the same hourly schedule and once shortly after start.
    const firstTidy = setTimeout(() => { void tidying.runAutomatic(); }, 60_000);
    firstTidy.unref();
    // Delegated children are cleaned on their own rules, not the optional policy: a sweep
    // shortly after start, every ten minutes, and whenever `delegated.schedule` is asked.
    const first = setTimeout(() => delegated.schedule(), 30_000);
    first.unref();
    const children = setInterval(() => delegated.schedule(), 600_000);
    children.unref();
    return () => { clearInterval(timer); clearTimeout(firstTidy); clearTimeout(first); clearInterval(children); };
  }
  /** Worktrees Claude Code sub-agents left (`subagent-worktrees.ts`); `runningAgentWorktrees` comes from Activity in main. */
  const listSubAgentWorktrees = (runningAgentWorktrees: readonly string[] = [], scanDisk = false, signal?: AbortSignal, repositoryPath?: string) => subAgents.list(runningAgentWorktrees, async folder =>
    (scanDisk ? await disk.read(subAgentWorktreeDiskId(folder.path), folder.path, 0, signal) : disk.peek(subAgentWorktreeDiskId(folder.path), folder.path))?.bytes ?? null, repositoryPath, signal);
  async function listForDialog(scanDisk = false, runningAgentWorktrees: readonly string[] = [], signal?: AbortSignal, options?: { repositoryPath?: string | undefined; registryOnly?: boolean | undefined; taskId?: string | undefined }) {
    if (options?.taskId) {
      const members = ports.store().delegatedAnswers.taskWorkspaces(options.taskId);
      const scope = new Map(members.map(item => [item.workspaceId, item]));
      const listed = await list(scanDisk, false, undefined, undefined, signal, { scope });
      return { ...listed, rows: await taskCleanup.preview(members, listed.rows, signal), subAgentWorktrees: [] };
    }
    if (options?.registryOnly) return list(false, false, undefined, undefined, signal, options);
    const [listed, subAgentWorktrees] = await Promise.all([
      list(scanDisk, false, undefined, undefined, signal, options),
      listSubAgentWorktrees(runningAgentWorktrees, scanDisk, signal, options?.repositoryPath),
    ]);
    signal?.throwIfAborted();
    return { ...listed, rows: await delegated.annotate(listed.rows, signal), subAgentWorktrees };
  }
  async function preview(options: { repositoryPath?: string | undefined; includeArchived?: boolean | undefined }, runningAgentWorktrees: readonly string[] = []) {
    const defaults = new Map(ports.store().loadRepositoryRegistry().map(repo => [repo.repositoryPath, repo.defaultBranch || "main"]));
    const [listed, subAgentWorktrees] = await Promise.all([
      list(true, false, undefined, options),
      subAgents.list(runningAgentWorktrees, async (folder, blockers) => {
        const base = defaults.get(folder.repositoryPath);
        return {
          disk: await disk.read(subAgentWorktreeDiskId(folder.path), folder.path, 0),
          branchMerge: base && folder.head ? await branchMergePreview(folder.repositoryPath, folder.head, base) : "unknown",
          pullRequest: "unknown",
          dirty: blockers.includes("changedFiles") ? true : blockers.includes("checksUnavailable") ? null : false,
        };
      }, options.repositoryPath),
    ]);
    return { ...listed, subAgentWorktrees };
  }
  /** Only the cleanup dialog's confirmation calls this; it shares the action queue so removals never overlap. */
  function removeSubAgentWorktree(args: SubAgentWorktreeRemoveArgs, runningAgentWorktrees: readonly string[] = []) {
    const pending = actionChain.then(() => subAgents.remove(SubAgentWorktreeRemoveArgsSchema.parse(args), runningAgentWorktrees))
      .then(result => { if (result.ok) subAgentFolders = null; return result; });
    actionChain = pending.then(() => {}, () => {});
    return pending;
  }
  // The disk view re-reads every two seconds while measuring; Git lists worktrees at most every 30 seconds for it.
  let subAgentFolders: { at: number; folders: Awaited<ReturnType<typeof subAgents.discover>> } | null = null;
  /** Disk used by workspace folders and sub-agent worktrees; stale folders are measured in the background (`workspace-disk-usage.ts`). */
  const diskUsage = async (refresh = false) => {
    if (refresh || !subAgentFolders || Math.abs(now() - subAgentFolders.at) > 30_000) subAgentFolders = { at: now(), folders: await subAgents.discover().catch(() => []) };
    const leftByAgents = subAgentFolders.folders;
    return readWorkspaceDiskUsage([...workspaceDiskFolders(ports.store()), ...leftByAgents.map(folder => ({ workspaceId: subAgentWorktreeDiskId(folder.path),
      name: folder.name, repositoryPath: folder.repositoryPath, repositoryName: folder.repositoryName, archived: false, subAgentWorktree: true as const, path: folder.path }))], disk, refresh);
  };
  return { list, preview, act, archiveUnclaimedDelegation, configure, runNow, runScheduled, start, diskUsage, listSubAgentWorktrees, listForDialog, removeSubAgentWorktree,
    restoreFromMcp: (args: WorkspaceCleanupTarget) => act({ ...args, action: "restore", restoreSource: "mcp" }),
    /** Tidy finished workspaces for one repository; `runAutomaticTidy` does it for every opted-in one. */
    tidy: (args: WorkspaceTidyArgs) => tidying.tidy(args), automaticTidy: tidying.automaticTidy, runAutomaticTidy: tidying.runAutomatic,
    /** Marks delegated children in Clean up workspaces with their parent and what keeps them. */
    annotateDelegatedChildren: delegated.annotate,
    /** Sweeps delegated children shortly; triggers coalesce. */
    scheduleDelegatedSweep: delegated.schedule,
    sweepDelegatedChildren: delegated.sweep };
}
