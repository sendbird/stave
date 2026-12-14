import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, symlinkSync, existsSync, readFileSync, writeFileSync, rmSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStore } from "../../electron/persistence/sqlite-store";
import { createWorkspaceCleanupRuntime } from "../../electron/host-service/workspace-cleanup-runtime";
import { agentRunCleanupBlockers, attentionCleanupBlocker, responsibilityCleanupBlockers } from "../../electron/host-service/workspace-cleanup-work";
import { fetchGitHubPrStatus } from "../../electron/host-service/scm-runtime";
import { runCommandArgs } from "../../electron/main/utils/command";
import { DEFAULT_WORKSPACE_CLEANUP_POLICY, WorkspaceCleanupStateSchema } from "../../src/lib/workspace-cleanup-contract";
import { workspaceExecutionGate } from "../../electron/shared/workspace-execution-gate";

async function main() {
const root = mkdtempSync(join(tmpdir(), "workspace-cleanup-host-"));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
try {
  const repo = join(root, "repository");
  git(root, "init", "-b", "main", repo);
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "test: initial");
  const remote = join(root, "remote.git");
  git(root, "init", "--bare", remote);
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "-u", "origin", "main");
  const path = join(root, "feature's $(literal)");
  git(repo, "worktree", "add", "-b", "feature", path);
  let store = new SqliteStore({ dbPath: join(root, "state.sqlite"), runMaintenance: false });
  let now = Date.parse("2026-11-16T00:00:00Z");
  let workspaceId = "feature";
  const registry = () => ({ repositoryPath: repo, repositoryName: "Repository", lastOpenedAt: "2026-01-01", defaultBranch: "main", workspaces: [{ id: "base", name: "Default", updatedAt: "2026-01-01" }, { id: workspaceId, name: "Feature", updatedAt: "2026-01-01" }], activeWorkspaceId: "base", workspacePathById: { base: repo, [workspaceId]: path }, workspaceBranchById: { base: "main", [workspaceId]: "feature" }, workspaceDefaultById: { base: true, [workspaceId]: false }, workspaceLastActiveAtById: { [workspaceId]: "2026-01-01T00:00:00Z" }, linkedWorkspacePaths: [join(root, "external-linked")] });
  store.saveRepositoryRegistry({ repositories: [registry()] });
  store.upsertWorkspace({ id: "feature", name: "Feature", snapshot: { activeTaskId: "task", tasks: [{ id: "task", title: "Task", provider: "codex", updatedAt: "2026-01-01T00:00:00Z", unread: false }], messagesByTask: { task: [{ id: "message", role: "user", model: "user", providerId: "user", content: "Keep history", parts: [] }] } } });
  let terminals = false;
  // Only the PTY observation, PR service and clock are faked; Git, registry, history and policy persistence are real.
  const prTimes = new Map<string, string | null>();
  const prStates = new Map<string, "OPEN" | "MERGED">();
  const prHeads = new Map<string, string>();
  const changed: Array<{ workspaceId: string; repositoryPath: string; stage?: string; command?: string }> = [];
  const runtime = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => terminals, now: () => now, changed: event => changed.push(event),
    pr: args => fetchGitHubPrStatus({ ...args, runCommand: command => {
      if (command.command !== "gh") return runCommandArgs(command);
      const [group, operation, branch = ""] = command.commandArgs ?? [];
      if (group === "auth") return Promise.resolve({ ok: true, code: 0, stdout: "", stderr: "" });
      assert.deepEqual([group, operation], ["pr", "view"], "Cleanup only reads pull requests");
      if (!prTimes.has(branch) && !prHeads.has(branch)) return Promise.resolve({ ok: false, code: 1, stdout: "", stderr: "no pull requests found for branch" });
      const pr = { headRefOid: prHeads.get(branch) ?? null, number: 1, url: "https://example.test/pull/1", baseRefName: "main", state: prStates.get(branch) ?? "MERGED",
        mergedAt: prTimes.get(branch) ?? null, headRefName: branch };
      return Promise.resolve({ ok: true, code: 0, stdout: JSON.stringify(pr), stderr: "" });
    } }) });
  // Exercise the preview against a registered worktree, real Git and SQLite.
  const pendingFile = join(path, "preview-dirty.txt");
  writeFileSync(pendingFile, "preserve this");
  const beforeRefs = git(repo, "show-ref");
  const beforeWorktrees = git(repo, "worktree", "list", "--porcelain");
  const beforeStatus = git(path, "--no-optional-locks", "status", "--porcelain");
  const beforeRegistry = store.loadRepositoryRegistry();
  const beforePolicy = store.readWorkspaceCleanupState();
  const releasePreviewTurn = workspaceExecutionGate.acquire({ workspaceId: "feature", cwd: path });
  terminals = true;
  prTimes.set("feature", "2026-11-14T00:00:00Z");
  prHeads.set("feature", git(path, "rev-parse", "HEAD").trim());
  const preview = await runtime.preview({ repositoryPath: repo + "/" });
  const feature = preview.rows.find(row => row.id === "feature")!;
  assert.ok(feature.preview?.disk?.bytes && feature.preview.disk.status === "measured");
  assert.equal(feature.preview.branchMerge, "merged");
  assert.equal(feature.preview.pullRequest, "merged");
  assert.equal(feature.preview.dirty, true);
  for (const blocker of ["runningTurn", "terminalOpen", "changedFiles"]) assert.ok(feature.blockers.includes(blocker), blocker);
  assert.equal(git(repo, "show-ref"), beforeRefs);
  assert.equal(git(repo, "worktree", "list", "--porcelain"), beforeWorktrees);
  assert.equal(git(path, "--no-optional-locks", "status", "--porcelain"), beforeStatus);
  assert.equal(readFileSync(pendingFile, "utf8"), "preserve this");
  assert.deepEqual(store.loadRepositoryRegistry(), beforeRegistry);
  assert.deepEqual(store.readWorkspaceCleanupState(), beforePolicy);
  assert.deepEqual(store.listArchivedWorkspacesPersistence(), []);
  assert.deepEqual(changed, []);
  prTimes.delete("feature");
  prHeads.delete("feature");
  releasePreviewTurn();
  terminals = false;
  rmSync(pendingFile);
  const clean = (await runtime.preview({ repositoryPath: repo })).rows.find(row => row.id === "feature")!;
  assert.deepEqual(clean.blockers, []);
  assert.equal(clean.preview?.dirty, false);
  assert.equal(clean.preview?.pullRequest, "none");
  assert.deepEqual((await runtime.preview({ repositoryPath: join(root, "other") })).rows, []);

  const act = (action: "archive" | "restore" | "delete", extra = {}) => runtime.act({ action, workspaceId, repositoryPath: repo, ...extra });
  git(path, "checkout", "-b", "other-head");
  assert.equal((await act("archive")).ok, false);
  assert.equal(existsSync(path), true);
  git(path, "checkout", "feature");
  git(repo, "branch", "-d", "other-head");
  for (const difference of [{ path: path + "-other" }, { branch: "other-head" }, { linked: true }]) {
    const refused = await act("archive", { confirmedCheckout: { path, branch: "feature", linked: false, ...difference } });
    assert.equal(refused.reason, "ownershipChanged");
    assert.equal(existsSync(path), true);
  }
  // A run starts after the last Git inspection, before the synchronous archive write.
  const creationOptions = store.readWorkspaceCreationOptions.bind(store);
  const activeRuns = store.agentRuns.listActiveAgentRuns.bind(store.agentRuns);
  store.readWorkspaceCreationOptions = args => {
    const result = creationOptions(args);
    store.agentRuns.listActiveAgentRuns = () => [{ workspaceId, id: "late-run", state: "running" }] as ReturnType<typeof activeRuns>;
    return result;
  };
  const lateRun = await act("archive", { preserveLocalWork: true, force: true });
  store.readWorkspaceCreationOptions = creationOptions;
  store.agentRuns.listActiveAgentRuns = activeRuns;
  assert.equal(lateRun.reason, "runningRun");
  assert.equal(existsSync(path), true);
  assert.equal(store.listArchivedWorkspacesPersistence().length, 0);
  // Inject only the archive write failure; the real checkout and SQLite history must survive.
  const archiveWorkspace = store.archiveWorkspacePersistence.bind(store);
  store.archiveWorkspacePersistence = () => { throw new Error("fixtureArchiveWriteFailed"); };
  const refusedArchive = await act("archive");
  store.archiveWorkspacePersistence = archiveWorkspace;
  assert.equal(refusedArchive.ok, false);
  assert.equal(refusedArchive.reason, "fixtureArchiveWriteFailed");
  assert.equal(existsSync(path), true, "Archive persistence failure must leave the checkout intact");
  assert.equal(store.loadWorkspaceSnapshot({ workspaceId: "feature" })!.messagesByTask.task![0]!.content, "Keep history");
  assert.ok(store.loadRepositoryRegistry()[0]!.workspaces.some(workspace => workspace.id === "feature"));
  assert.equal(store.listArchivedWorkspacesPersistence().length, 0);
  const releaseAfterWriteFailure = workspaceExecutionGate.acquire({ workspaceId: "feature", cwd: path });
  releaseAfterWriteFailure();
  // A real Git refusal rolls the archive metadata back and releases admission.
  git(repo, "worktree", "lock", path);
  const refusedRemoval = await act("archive");
  assert.equal(refusedRemoval.ok, false);
  assert.equal(refusedRemoval.reason, "worktreeRemoveFailed");
  assert.equal(existsSync(path), true);
  assert.equal(store.listArchivedWorkspacesPersistence().length, 0);
  const releaseAfterRollback = workspaceExecutionGate.acquire({ workspaceId: "feature", cwd: path });
  releaseAfterRollback();
  // If the rollback write also fails, keep the durable archive and notify the UI.
  const restoreWorkspace = store.restoreWorkspacePersistence.bind(store);
  store.restoreWorkspacePersistence = () => { throw new Error("fixtureRestoreWriteFailed"); };
  const previousChanges = changed.length;
  const partialArchive = await act("archive");
  store.restoreWorkspacePersistence = restoreWorkspace;
  assert.equal(partialArchive.ok, false);
  assert.equal(existsSync(path), true);
  assert.equal(store.listArchivedWorkspacesPersistence().length, 1);
  assert.ok(changed.length > previousChanges);
  assert.throws(() => workspaceExecutionGate.acquire({ workspaceId: "feature", cwd: path }), /archived/);
  git(repo, "worktree", "unlock", path);
  store.close();
  store = new SqliteStore({ dbPath: join(root, "state.sqlite"), runMaintenance: false });
  // The same Git metadata at the same path cannot make a different directory the original checkout.
  const originalCheckout = join(root, "original-checkout");
  renameSync(path, originalCheckout);
  mkdirSync(path);
  writeFileSync(join(path, ".git"), readFileSync(join(originalCheckout, ".git")));
  assert.equal(git(path, "rev-parse", "HEAD"), git(repo, "rev-parse", "feature"));
  const occupiedRestore = await act("restore");
  assert.deepEqual([occupiedRestore.ok, occupiedRestore.reason], [false, "restorePathOccupied"]);
  assert.equal(store.listArchivedWorkspacesPersistence().length, 1);
  rmSync(path, { recursive: true });
  renameSync(originalCheckout, path);
  const restoreFromMcp = () => runtime.restoreFromMcp({ workspaceId, repositoryPath: repo });
  const userRestoreMarker = () => WorkspaceCleanupStateSchema.parse(store.readWorkspaceCleanupState())
    .userRestoredAt?.[JSON.stringify([repo, workspaceId])];
  assert.equal((await runtime.restoreFromMcp({ workspaceId, repositoryPath: remote })).reason, "ownershipChanged");
  const restored = await Promise.all([restoreFromMcp(), restoreFromMcp()]);
  assert.equal(restored[0]?.ok, true);
  assert.equal(restored[1]?.reason, "notArchived");
  assert.equal(userRestoreMarker(), undefined, "MCP must not record a direct user restore");
  assert.equal(store.listArchivedWorkspacesPersistence().length, 0);
  assert.equal(store.loadWorkspaceSnapshot({ workspaceId: "feature" })!.messagesByTask.task![0]!.content, "Keep history");
  const linkedShelfRoot = join(repo, ".stave", "workspaces");
  mkdirSync(linkedShelfRoot, { recursive: true });
  const linkedShelfPath = join(linkedShelfRoot, "external-feature");
  symlinkSync(path, linkedShelfPath);
  const unrelatedShelfPath = join(linkedShelfRoot, "unrelated");
  writeFileSync(unrelatedShelfPath, "keep");
  store.updateRepositoryRegistry(repositories => { repositories[0]!.linkedWorkspacePaths!.push(path); return { repositories, result: undefined }; });
  assert.equal((await act("archive")).ok, true, "Linked workspaces must be archivable");
  assert.equal(existsSync(path), true, "Linked archive keeps external checkout");
  assert.equal(existsSync(linkedShelfPath), false, "Linked archive removes only its internal link");
  assert.equal(existsSync(unrelatedShelfPath), true, "Linked archive keeps unrelated entries");
  writeFileSync(linkedShelfPath, "occupied");
  assert.equal((await act("restore")).ok, false, "Restore must not overwrite an occupied link path");
  assert.equal(existsSync(linkedShelfPath), true);
  rmSync(linkedShelfPath);
  assert.equal(git(repo, "show-ref", "--verify", "refs/heads/feature").includes("refs/heads/feature"), true);
  assert.equal((await act("restore")).ok, true, "Linked archives are restorable");
  assert.equal(userRestoreMarker(), now, "Direct restores must still receive the user restore marker");
  assert.equal(existsSync(linkedShelfPath), true, "Restore recreates the internal external-worktree link");
  rmSync(linkedShelfPath);
  rmSync(unrelatedShelfPath);
  store.updateRepositoryRegistry(repositories => { repositories[0]!.linkedWorkspacePaths = [join(root, "external-linked")]; return { repositories, result: undefined }; });
  const initMarker = join(root, "init-ran");
  const failureMarker = join(root, "init-fail");
  store.upsertWorkspace({ id: workspaceId, name: "Feature", snapshot: store.loadWorkspaceSnapshot({ workspaceId })!, creationOptions: { useRootNodeModulesSymlink: true, initCommand: `if test -f ${JSON.stringify(failureMarker)}; then printf generated > setup-output; exit 23; fi; rm -f setup-output; printf restored > ${JSON.stringify(initMarker)}` } });
  mkdirSync(join(repo, "node_modules"));
  symlinkSync(join(repo, "node_modules"), join(path, "node_modules"));
  assert.equal((await act("archive")).ok, true);
  assert.equal(existsSync(path), false);
  assert.equal(git(repo, "branch", "--list", "feature").trim(), "feature");
  assert.equal(store.loadWorkspaceSnapshot({ workspaceId: "feature" })!.messagesByTask.task![0]!.content, "Keep history");
  assert.equal((await restoreFromMcp()).reason, "preparationRequiresUser");
  assert.equal(existsSync(path), false, "MCP must refuse before recreating the checkout");
  assert.equal(existsSync(initMarker), false, "MCP must not run the setup command");
  assert.ok(store.listArchivedWorkspacesPersistence().some(record => record.workspaceId === workspaceId));
  mkdirSync(path);
  writeFileSync(join(path, "unrelated.txt"), "unrelated directory");
  assert.equal((await act("restore")).ok, false);
  assert.equal(existsSync(join(path, "unrelated.txt")), true);
  rmSync(path, { recursive: true });
  assert.equal((await act("restore")).ok, true);
  assert.equal(existsSync(path), true);
  assert.equal(existsSync(join(path, "node_modules")), true, "Restore must recreate dependency links");
  assert.equal(existsSync(initMarker), true, "Restore must rerun original initialization");
  assert.ok(changed.some(event => event.stage === "preparing" && event.command?.includes("printf restored")), "Initialization publishes progress");
  assert.equal(store.loadRepositoryRegistry()[0]!.archivedWorkspacePaths!.length, 0);
  assert.equal((await act("archive")).ok, true);
  writeFileSync(failureMarker, "fail preparation");
  const preparationFailure = await act("restore");
  assert.equal(preparationFailure.ok, false);
  assert.equal(preparationFailure.reason, "workspacePreparationFailed");
  assert.ok(changed.some(event => event.stage === "preparationFailed"));
  assert.ok(store.listArchivedWorkspacesPersistence().some(record => record.workspaceId === workspaceId), "Failed setup remains archived and retryable");
  rmSync(failureMarker);
  assert.equal((await act("restore")).ok, true, "Restore retries initialization after a clear failure");
  // Every automatic rule sees the same authoritative guards.
  const policy = { ...DEFAULT_WORKSPACE_CLEANUP_POLICY, inactive: { enabled: true, value: 1 } };
  for (const guard of ["dirty", "unpushed", "current", "default", "running", "terminal"] as const) {
    runtime.configure(policy);
    if (guard === "dirty") writeFileSync(join(path, "unsaved.txt"), "keep");
    if (guard === "unpushed") git(path, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "test: unpushed");
    if (guard === "current") store.updateRepositoryRegistry(repositories => { repositories[0]!.activeWorkspaceId = "feature"; return { repositories, result: undefined }; });
    if (guard === "default") store.updateRepositoryRegistry(repositories => { repositories[0]!.workspaceDefaultById.feature = true; return { repositories, result: undefined }; });
    const release = guard === "running" ? workspaceExecutionGate.acquire({ workspaceId: "feature", cwd: path }) : () => {};
    terminals = guard === "terminal";
    await runtime.runNow();
    assert.equal(existsSync(path), true, guard);
    assert.equal(store.listArchivedWorkspacesPersistence().length, 0, guard);
    release(); terminals = false;
    if (guard === "dirty") rmSync(join(path, "unsaved.txt"));
    if (guard === "unpushed") git(path, "reset", "--hard", "main");
    store.saveRepositoryRegistry({ repositories: [registry()] });
  }
  // A repository's remembered selection is not the application's current workspace.
  store.updateRepositoryRegistry(repositories => { repositories[0]!.activeWorkspaceId = "feature"; return { repositories, result: undefined }; });
  store.saveRepositoryRegistry({ repositories: store.loadRepositoryRegistry(), activeRepositoryPath: null });
  assert.equal((await runtime.list()).rows.find(row => row.id === "feature")!.blockers.includes("currentWorkspace"), false);
  store.saveRepositoryRegistry({ repositories: [registry()], activeRepositoryPath: repo });
  runtime.configure(DEFAULT_WORKSPACE_CLEANUP_POLICY);
  // A squash-merged PR whose remote branch was pruned still holds the pushed commits on GitHub.
  git(path, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "test: pushed through a pull request");
  const pushedTip = git(path, "rev-parse", "HEAD").trim();
  const featureBlockers = async () => (await runtime.list()).rows.find(row => row.id === "feature")!.blockers;
  assert.ok((await featureBlockers()).includes("unpushedCommits"), "Commits without a remote or PR head stay protected");
  prHeads.set("feature", "f".repeat(40));
  assert.ok((await featureBlockers()).includes("unpushedCommits"), "A PR head that does not contain the local tip stays protected");
  prHeads.set("feature", pushedTip);
  assert.equal((await featureBlockers()).includes("unpushedCommits"), false, "The PR head proves the commits were pushed");
  writeFileSync(join(path, "local-only.txt"), "keep this commit");
  git(path, "add", "--", "local-only.txt");
  git(path, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-m", "test: committed after the pull request");
  assert.ok((await featureBlockers()).includes("unpushedCommits"), "A commit after the PR head stays protected");
  const localTip = git(path, "rev-parse", "HEAD").trim();
  const manualArchive = await act("archive", { preserveLocalWork: true, saveChanges: true });
  assert.equal(manualArchive.ok, true, JSON.stringify(manualArchive));
  assert.equal(existsSync(path), false);
  assert.equal(store.listArchivedWorkspacesPersistence()[0]?.savedChangesRef, undefined, "A clean checkout needs no snapshot");
  assert.equal(git(repo, "rev-parse", "refs/heads/feature").trim(), localTip);
  assert.equal((await act("restore")).ok, true);
  assert.equal(readFileSync(join(path, "local-only.txt"), "utf8"), "keep this commit");
  git(path, "reset", "--hard", "main");
  prHeads.delete("feature");
  // Denied permanent branch deletion keeps both history and checkout.
  git(path, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "test: unmerged");
  assert.equal((await act("delete", { deleteBranch: true })).ok, false);
  assert.equal(existsSync(path), true);
  assert.ok(store.loadWorkspaceSnapshot({ workspaceId: "feature" }));
  assert.equal((await act("delete", { deleteBranch: true, forceDeleteBranch: true })).ok, true);
  assert.equal(existsSync(path), false);
  assert.equal(git(repo, "branch", "--list", "feature").trim(), "");
  assert.equal(store.loadWorkspaceSnapshot({ workspaceId: "feature" }), null);
  // Restore without a branch retains an isolated read-only history shelf.
  workspaceId = "restorable";
  git(repo, "worktree", "add", "-b", "feature", path);
  store.saveRepositoryRegistry({ repositories: [registry()] });
  store.upsertWorkspace({ id: workspaceId, name: "Feature", snapshot: { activeTaskId: null, tasks: [], messagesByTask: {} } });
  workspaceExecutionGate.resume("feature");
  const rearchive = await act("archive");
  assert.equal(rearchive.ok, true, JSON.stringify(rearchive));
  git(repo, "branch", "-d", "feature");
  const readonly = await act("restore");
  assert.equal(readonly.ok, true); assert.equal(readonly.readOnly, true);
  assert.equal(existsSync(path), false);
  assert.equal(store.listArchivedWorkspacesPersistence()[0]!.readOnly, true);
  // Each state of assigned work names what holds the workspace; only executing work reads as active.
  const held = (state: string, options?: Parameters<typeof responsibilityCleanupBlockers>[2], publication?: { state: string }) =>
    responsibilityCleanupBlockers([{ id: "work", executionWorkspaceId: "feature", state, publication }], "feature", options);
  for (const state of ["queued", "preparing", "running", "waiting"]) assert.deepEqual(held(state), ["responsibilityRunning"]);
  for (const [state, reason] of [["resultReady", "responsibilityWaiting"], ["blocked", "responsibilityWaiting"], ["paused", "responsibilityPaused"], ["takenOver", "responsibilityTakenOver"]] as const) {
    assert.deepEqual(held(state), [reason]);
    // A merge of the branch's commit leaves nothing to decide or resume.
    assert.deepEqual(held(state, { shipped: true }), []);
  }
  for (const state of ["queued", "running"]) assert.deepEqual(held(state, { shipped: true }), ["responsibilityRunning"]);
  for (const state of ["completed", "cancelled"]) assert.deepEqual(held(state), []);
  assert.deepEqual(held("completed", {}, { state: "committed" }), ["publicationPending"]);
  assert.deepEqual(held("completed", { shipped: true }, { state: "committed" }), ["publicationPending"], "A publish that is running is never interrupted");
  assert.deepEqual(held("completed", {}, { state: "failed" }), ["publicationPending"]);
  assert.deepEqual(held("completed", { shipped: true }, { state: "failed" }), []);
  assert.deepEqual(held("cancelled", {}, { state: "failed" }), [], "Cancelled work can no longer publish");
  assert.deepEqual(held("completed", { pendingPublish: new Set(["work"]) }), ["publicationPending"]);
  assert.deepEqual(agentRunCleanupBlockers([{ state: "running", stageStatus: "running" }]), ["runningRun"]);
  assert.deepEqual(agentRunCleanupBlockers([{ state: "running", stageStatus: "running" }], { shipped: true }), ["runningRun"]);
  assert.deepEqual(agentRunCleanupBlockers([{ state: "running", stageStatus: null }], { shipped: true }), ["runningRun"], "An unreadable stage never frees a workspace");
  for (const stageStatus of ["blocked", "stuck", "awaiting-sign-off"]) {
    assert.deepEqual(agentRunCleanupBlockers([{ state: "running", stageStatus }]), ["runWaiting"]);
    assert.deepEqual(agentRunCleanupBlockers([{ state: "running", stageStatus }], { shipped: true }), []);
  }
  assert.deepEqual(agentRunCleanupBlockers([{ state: "paused", stageStatus: "running" }]), ["runPaused"]);
  assert.deepEqual(agentRunCleanupBlockers([{ state: "paused", stageStatus: "running" }], { shipped: true }), []);
  const waits = (kind: "tars.result_ready" | "tars.decision_requested" | "task.user_input_requested", state: string | null, shipped = false) => attentionCleanupBlocker(
    [{ kind, workspaceId: "feature", resolvedAt: null, payload: { responsibilityId: "work" } }], state ? [{ id: "work", executionWorkspaceId: "feature", state }] : [], "feature", { shipped });
  assert.equal(waits("tars.result_ready", "resultReady"), true);
  assert.equal(waits("tars.result_ready", "completed"), false, "A row of ended work waits for nothing");
  assert.equal(waits("tars.result_ready", null), false, "A row of work that is gone waits for nothing");
  assert.equal(waits("tars.result_ready", "resultReady", true), false);
  assert.equal(waits("tars.decision_requested", "resultReady", true), true, "A decision stays until the work ends");
  assert.equal(waits("task.user_input_requested", null, true), true, "A question in a task always waits");
  const responsibility = store.tars.create({ requestId: "ended-work", title: "Verify cleanup", instruction: "Keep the workspace recoverable", acceptanceCriteria: ["History remains available"], workspaceId, repositoryPath: repo, providerId: "codex" }, new Date(now).toISOString());
  const completed = store.tars.patch(responsibility.id, responsibility.revision, { state: "completed", executionWorkspaceId: workspaceId, completionConfirmedAt: new Date(now).toISOString() }, new Date(now).toISOString());
  assert.equal(store.tars.snapshot().responsibilities[0]!.state, "completed");
  assert.deepEqual((await runtime.list()).rows.find(row => row.id === workspaceId)!.blockers, []);
  store.tarsConversations.recordPublish({ requestId: "pending-publish", source: "click", responsibilityId: completed.id, expectedRevision: completed.revision, commitMessage: "feat: retained work", title: "feat: retained work" }, null, new Date(now).toISOString());
  assert.equal(store.tars.snapshot().responsibilities[0]!.publication, undefined);
  assert.ok((await runtime.list()).rows.find(row => row.id === workspaceId)!.blockers.includes("publicationPending"));
  store.tarsConversations.settlePublish("pending-publish", { status: "rejected", reason: "publishFailed", error: "Fixture publication was cancelled" }, new Date(now).toISOString());
  assert.deepEqual((await runtime.list()).rows.find(row => row.id === workspaceId)!.blockers, []);
  const published = store.tars.patch(completed.id, completed.revision, { publication: { state: "opened", failedStep: null, commit: "0000000000000000000000000000000000000000", branch: "feature", base: "main", commitMessage: "feat: retained work", title: "feat: retained work", url: "https://example.test/pull/1", number: 1, error: null, reason: null, updatedAt: new Date(now).toISOString() } }, new Date(now).toISOString());
  prTimes.set("feature", null); prStates.set("feature", "OPEN");
  // An open pull request is published work, not a publish that waits.
  assert.deepEqual((await runtime.list()).rows.find(row => row.id === workspaceId)!.blockers, ["pullRequestOpen"]);
  store.tars.patch(published.id, published.revision, { publication: undefined }, new Date(now).toISOString());
  // Successful automatic archive and its audit survive a real store restart.
  const registerAutomatic = (id: string) => {
    const workspacePath = join(root, id);
    git(repo, "worktree", "add", "-b", id, workspacePath);
    store.upsertWorkspace({ id, name: id, snapshot: { activeTaskId: null, tasks: [], messagesByTask: {} } });
    store.updateRepositoryRegistry(repositories => {
      const repository = repositories[0]!;
      repository.workspaces.push({ id, name: id, updatedAt: "2026-01-01" });
      repository.workspacePathById[id] = workspacePath; repository.workspaceBranchById[id] = id; repository.workspaceDefaultById[id] = false;
      return { repositories, result: undefined };
    });
    return workspacePath;
  };
  // The reported failure: the publish failed at its pull request step, the same commit reached a pull
  // request another way and merged, and the saved rows kept saying "result ready, publish failed".
  {
    const id = "merged-elsewhere";
    const shippedPath = registerAutomatic(id);
    const empty = (message: string) => git(shippedPath, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", message);
    empty("feat: shipped");
    const shippedTip = git(shippedPath, "rev-parse", "HEAD").trim();
    git(shippedPath, "push", "origin", id);
    const at = new Date(now).toISOString();
    const waiting = store.tars.create({ requestId: id, title: "Merged elsewhere", instruction: "Ship it", acceptanceCriteria: ["Shipped"], completionGoal: "pullRequest", workspaceId: "base", repositoryPath: repo, providerId: "codex" }, at);
    const ran = store.tars.patch(waiting.id, waiting.revision, { state: "running", executionWorkspaceId: id, agentRunId: "run-1" }, at);
    const failed = store.tars.patch(ran.id, ran.revision, { state: "resultReady", resultVerifiedRunId: "run-1",
      publication: { agentRunId: "run-1", state: "failed", failedStep: "pr", commit: shippedTip, branch: id, base: "gone", commitMessage: "feat: shipped", title: "feat: shipped", url: null, number: null, error: "pull request create failed", reason: "publishFailed", updatedAt: at } }, at);
    store.createNotification({ notification: { id: "tars:result:merged-elsewhere", kind: "tars.result_ready", title: "Result", body: "", repositoryPath: repo, repositoryName: "Repository", workspaceId: id, workspaceName: id, taskId: null, taskTitle: null, turnId: null, providerId: null, action: null, payload: { source: "tars", responsibilityId: failed.id } } });
    const read = async () => (await runtime.list(false, false, { id, repositoryPath: repo })).rows.find(row => row.id === id)!;
    prHeads.set(id, shippedTip); prStates.set(id, "OPEN"); prTimes.set(id, null);
    assert.deepEqual((await read()).blockers.sort(), ["attention", "publicationPending", "responsibilityWaiting"], "Unmerged work that waits for the user stays protected");
    const refused = await runtime.act({ action: "archive", workspaceId: id, repositoryPath: repo });
    assert.equal(refused.ok, false);
    assert.deepEqual(refused.reason!.split(",").sort(), ["attention", "publicationPending", "responsibilityWaiting"]);
    assert.equal(store.tars.get(failed.id)!.publication!.state, "failed");
    // "Archive anyway" overrules waiting work only: never changes that would be lost, and never unattended.
    writeFileSync(join(shippedPath, "local.txt"), "keep");
    const forcedDirty = await runtime.act({ action: "archive", workspaceId: id, repositoryPath: repo, force: true });
    assert.deepEqual([forcedDirty.ok, forcedDirty.reason], [false, "changedFiles"]);
    rmSync(join(shippedPath, "local.txt"));
    assert.equal((await runtime.act({ action: "archive", workspaceId: id, repositoryPath: repo, force: true }, true)).ok, false, "An automatic archive cannot force");
    assert.equal(existsSync(shippedPath), true);
    prStates.set(id, "MERGED"); prTimes.set(id, new Date(now - 60_000).toISOString());
    const shipped = await read();
    assert.deepEqual(shipped.blockers, [], "A merge of the branch's commit leaves nothing waiting");
    assert.ok(shipped.reasons.includes("prMerged") && shipped.reasons.includes("responsibilityEnded"));
    const settled = store.tars.get(failed.id)!;
    assert.equal(settled.state, "completed");
    assert.deepEqual([settled.publication!.state, settled.publication!.number, settled.publication!.base, settled.publication!.watch?.stopped, settled.publication!.error], ["opened", 1, "main", "merged", null]);
    // A commit made after the merge is not what merged: what is still local holds the workspace.
    empty("test: after the merge");
    assert.ok((await read()).blockers.includes("unpushedCommits"));
    git(shippedPath, "reset", "--hard", shippedTip);
    // A question in a task still waits: the archive is refused, and the user may overrule exactly that.
    store.createNotification({ notification: { id: "question:merged-elsewhere", kind: "task.user_input_requested", title: "Question", body: "", repositoryPath: repo, repositoryName: "Repository", workspaceId: id, workspaceName: id, taskId: null, taskTitle: null, turnId: null, providerId: null, action: null, payload: {} } });
    const asked = await runtime.act({ action: "archive", workspaceId: id, repositoryPath: repo });
    assert.deepEqual([asked.ok, asked.reason], [false, "attention"]);
    const archived = await runtime.act({ action: "archive", workspaceId: id, repositoryPath: repo, force: true });
    assert.equal(archived.ok, true, JSON.stringify(archived));
    assert.equal(existsSync(shippedPath), false);
    // Forcing covers the reversible archive only; a permanent delete still waits for the answer.
    assert.equal((await runtime.act({ action: "delete", workspaceId: id, repositoryPath: repo, force: true })).reason, "attention");
    store.markNotificationRead({ id: "question:merged-elsewhere", resolvedAt: at });
    assert.equal((await runtime.act({ action: "delete", workspaceId: id, repositoryPath: repo })).ok, true);
    prHeads.delete(id); prStates.delete(id); prTimes.delete(id);
  }
  runtime.configure({ ...DEFAULT_WORKSPACE_CLEANUP_POLICY, merged: { enabled: true, value: 2 } });
  const reusedBranch = "merge-reused";
  const reusedPath = registerAutomatic(reusedBranch);
  const commit = (message: string) => {
    git(reusedPath, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", message);
    return git(reusedPath, "rev-parse", "HEAD").trim();
  };
  const mergedTip = commit("test: pull request head");
  git(repo, "merge", "--ff-only", reusedBranch);
  prTimes.set(reusedBranch, new Date(now - 3 * 86400_000).toISOString());
  prHeads.set(reusedBranch, mergedTip);
  const previewReused = async () => (await runtime.preview({ repositoryPath: repo })).rows.find(row => row.id === reusedBranch)!;
  assert.equal((await previewReused()).preview?.pullRequest, "merged");
  commit("test: advanced after the merge");
  git(reusedPath, "push", "-u", "origin", reusedBranch);
  const refsBeforePreview = git(repo, "show-ref");
  const stateBeforePreview = store.readWorkspaceCleanupState();
  const reused = await previewReused();
  assert.equal(reused.preview?.branchMerge, "unmerged");
  assert.equal(reused.preview?.pullRequest, "none", "An old merged PR does not describe the advanced branch");
  assert.ok(!reused.reasons.includes("prMerged"));
  assert.deepEqual(reused.blockers, [], "The advanced tip is pushed, so unpushed work cannot mask the regression");
  prHeads.delete(reusedBranch);
  const unavailable = await previewReused();
  assert.equal(unavailable.preview?.pullRequest, "unknown");
  assert.ok(!unavailable.reasons.includes("prMerged"));
  assert.equal(git(repo, "show-ref"), refsBeforePreview);
  assert.deepEqual(store.readWorkspaceCleanupState(), stateBeforePreview);
  prHeads.set(reusedBranch, mergedTip);
  assert.ok(!(await runtime.runNow()).results.some(result => result.workspaceId === reusedBranch));
  assert.ok(existsSync(reusedPath));

  for (const [id, mergedAt, eligible] of [
    ["merge-no-date", null, false], ["merge-invalid", "invalid", false],
    ["merge-recent", new Date(now - 12 * 3600_000).toISOString(), false],
    ["merge-due", new Date(now - 3 * 86400_000).toISOString(), true],
  ] as const) {
    const candidatePath = registerAutomatic(id);
    prTimes.set(id, mergedAt);
    prHeads.set(id, git(candidatePath, "rev-parse", "HEAD").trim());
    await runtime.runNow();
    assert.equal(existsSync(candidatePath), !eligible, id);
  }
  const tolerantPolicy = { ...DEFAULT_WORKSPACE_CLEANUP_POLICY, inactive: { enabled: true, value: 99 } };
  store.writeWorkspaceCleanupState({ policy: { ...tolerantPolicy, futureRule: {} }, recent: [], lastRun: now, futureField: "keep" });
  assert.equal((await runtime.list()).policy.inactive.value, 99, "Unknown persisted fields must be stripped without resetting rules");
  store.writeWorkspaceCleanupState({ policy: "invalid", recent: [], lastRun: now });
  assert.equal((await runtime.list()).policy.inactive.value, 99, "Invalid persisted state keeps the last good rules");
  await runtime.runNow();
  assert.equal((store.readWorkspaceCleanupState() as { policy: unknown }).policy, "invalid", "A parse failure must not overwrite user rules");
  store.writeWorkspaceCleanupState({ policy: DEFAULT_WORKSPACE_CLEANUP_POLICY, recent: [], lastRun: 0 });
  const retryPath = registerAutomatic("retry-failure");
  store.updateRepositoryRegistry(repositories => { repositories[0]!.workspaceLastActiveAtById = { ...repositories[0]!.workspaceLastActiveAtById, "retry-failure": "2026-01-01T00:00:00Z" }; return { repositories, result: undefined }; });
  git(repo, "worktree", "lock", retryPath);
  runtime.configure({ ...DEFAULT_WORKSPACE_CLEANUP_POLICY, inactive: { enabled: true, value: 1 } });
  const firstFailure = await runtime.runNow();
  assert.equal(firstFailure.results.filter(result => result.workspaceId === "retry-failure").length, 1);
  const auditEvictedState = store.readWorkspaceCleanupState() as { recent: unknown[] };
  auditEvictedState.recent = [];
  store.writeWorkspaceCleanupState(auditEvictedState);
  const sameDay = await runtime.runNow();
  assert.equal(sameDay.results.filter(result => result.workspaceId === "retry-failure").length, 0, "Automatic failures must not repeat on the same day");
  now += 3 * 86400_000;
  const nextDay = await runtime.runNow();
  assert.equal(nextDay.results.filter(result => result.workspaceId === "retry-failure").length, 1, "Automatic failures may retry after one day");
  git(repo, "worktree", "unlock", retryPath);
  const automaticPath = registerAutomatic("automatic-one");
  runtime.configure({ ...DEFAULT_WORKSPACE_CLEANUP_POLICY, inactive: { enabled: true, value: 1 } });
  const automatic = await runtime.runNow();
  assert.ok(automatic.results.some(result => result.workspaceId === "automatic-one" && result.ok), JSON.stringify(automatic));
  assert.equal(existsSync(automaticPath), false);
  assert.ok((await runtime.list()).recent.some(result => result.workspaceId === "automatic-one" && result.automatic && result.ok));
  store.close();
  store = new SqliteStore({ dbPath: join(root, "state.sqlite"), runMaintenance: false });
  // A fresh host has no in-memory suspension; durable archives still deny execution.
  workspaceExecutionGate.resume("automatic-one");
  workspaceExecutionGate.resume("restorable");
  workspaceExecutionGate.setArchiveReader(() => []);
  assert.equal(store.loadRepositoryRegistry()[0]!.workspaceLastActiveAtById?.restorable, "2026-01-01T00:00:00Z");
  assert.deepEqual(store.loadRepositoryRegistry()[0]!.linkedWorkspacePaths, [join(root, "external-linked")]);
  const restarted = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => false, now: () => now });
  assert.throws(() => workspaceExecutionGate.acquire({ workspaceId: "automatic-one", cwd: automaticPath }), /archived/);
  assert.throws(() => workspaceExecutionGate.acquire({ workspaceId: "restorable", cwd: path }), /archived/);
  assert.throws(() => workspaceExecutionGate.acquire({ cwd: path }), /archived/);
  assert.ok((await restarted.list()).recent.some(result => result.workspaceId === "automatic-one" && result.automatic && result.ok));
  const crossPath = registerAutomatic("cross-connection");
  const connection = new SqliteStore({ dbPath: join(root, "state.sqlite"), runMaintenance: false });
  const crossLease = workspaceExecutionGate.acquire({ workspaceId: "cross-connection" }); crossLease();
  connection.archiveWorkspacePersistence({ workspaceId: "cross-connection", repositoryPath: repo, path: crossPath, branch: "cross-connection", name: "Cross connection" });
  assert.throws(() => workspaceExecutionGate.acquire({ workspaceId: "cross-connection" }), /archived/, "Other connections invalidate the cached archived set");
  connection.restoreWorkspacePersistence({ workspaceId: "cross-connection" });
  const restoredLease = workspaceExecutionGate.acquire({ workspaceId: "cross-connection" }); restoredLease();
  connection.close();
  const secondPath = registerAutomatic("automatic-two");
  now += 30 * 60_000;
  assert.equal((await restarted.runScheduled()).results.length, 0);
  assert.equal(existsSync(secondPath), true, "scheduled cleanup ran before one hour");
  now += 31 * 60_000;
  const scheduledResult = await restarted.runScheduled();
  assert.ok(scheduledResult.results.some(result => result.workspaceId === "automatic-two" && result.ok), JSON.stringify(scheduledResult));
  assert.equal(existsSync(secondPath), false);
  const foreignPath = join(root, "foreign-repository");
  git(root, "init", "-b", "foreign-only", foreignPath);
  writeFileSync(join(foreignPath, "retained.txt"), "external content");
  git(foreignPath, "add", "retained.txt");
  git(foreignPath, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-m", "test: external history");
  const foreignLink = join(linkedShelfRoot, "foreign-link");
  symlinkSync(foreignPath, foreignLink);
  store.upsertWorkspace({ id: "foreign-linked", name: "Foreign", snapshot: { activeTaskId: null, tasks: [], messagesByTask: {} } });
  store.updateRepositoryRegistry(repositories => {
    const repository = repositories[0]!;
    repository.workspaces.push({ id: "foreign-linked", name: "Foreign", updatedAt: "2026-01-01" });
    repository.workspacePathById["foreign-linked"] = foreignPath;
    repository.workspaceBranchById["foreign-linked"] = "foreign-only";
    repository.workspaceDefaultById["foreign-linked"] = false;
    repository.linkedWorkspacePaths!.push(foreignPath);
    return { repositories, result: undefined };
  });
  const foreignAct = (action: "archive" | "restore" | "delete") => runtime.act({ action, workspaceId: "foreign-linked", repositoryPath: repo });
  assert.equal((await foreignAct("archive")).ok, true, "A linked foreign repository can archive without primary ownership");
  assert.equal(existsSync(foreignLink), false);
  assert.equal(existsSync(join(foreignPath, "retained.txt")), true);
  assert.equal(git(foreignPath, "symbolic-ref", "--short", "HEAD").trim(), "foreign-only");
  assert.equal((await foreignAct("restore")).ok, true, "Foreign archive restores its existing checkout without a primary branch");
  assert.equal(existsSync(foreignLink), true);
  assert.equal((await foreignAct("delete")).ok, false, "Foreign checkout stays protected from destructive cleanup");
  assert.equal((await foreignAct("archive")).ok, true);
  renameSync(foreignPath, join(root, "moved-foreign"));
  const unavailableForeign = await foreignAct("restore");
  assert.equal(unavailableForeign.ok, true);
  assert.equal(unavailableForeign.readOnly, true, "Unavailable external checkouts retain read-only history");
  assert.equal(existsSync(foreignPath), false, "A missing external checkout is never recreated from the primary repository");
  assert.equal(existsSync(foreignLink), false);
  store.close();
} finally {
  workspaceExecutionGate.setArchiveReader(() => []);
  workspaceExecutionGate.resume("feature");
  rmSync(root, { recursive: true, force: true });
}

}
main().catch(error => { console.error(error); process.exitCode = 1; });
