import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStore } from "../../electron/persistence/sqlite-store";
import { createWorkspaceCleanupRuntime, detachedArchivePinRef } from "../../electron/host-service/workspace-cleanup-runtime";
import { createTarsBatchRuntime } from "../../electron/host-service/tars-batch";
import { workspaceExecutionGate } from "../../electron/shared/workspace-execution-gate";

// A workspace checked out on a commit (detached HEAD) is recorded with the branch `HEAD`.
async function main() {
  const root = mkdtempSync(join(tmpdir(), "workspace-cleanup-detached-"));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (cwd: string, message: string) => git(cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", message);
  const store = new SqliteStore({ dbPath: join(root, "state.sqlite"), runMaintenance: false });
  try {
    const repo = join(root, "repository");
    git(root, "init", "-b", "main", repo);
    commit(repo, "test: initial");
    const remote = join(root, "remote.git");
    git(root, "init", "--bare", remote);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-u", "origin", "main");
    const path = join(root, "detached");
    const tarsPath = join(root, "tars-detached");
    git(repo, "worktree", "add", "--detach", path, "main");
    git(repo, "worktree", "add", "--detach", tarsPath, "main");
    const workspaceId = "detached";
    const tarsWorkspaceId = "tars-detached";
    store.saveRepositoryRegistry({ repositories: [{ repositoryPath: repo, repositoryName: "Repository", lastOpenedAt: "2026-01-01", defaultBranch: "main",
      workspaces: [{ id: "base", name: "Default", updatedAt: "2026-01-01" }, { id: workspaceId, name: "Detached", updatedAt: "2026-01-01" }, { id: tarsWorkspaceId, name: "Tars detached", updatedAt: "2026-01-01" }], activeWorkspaceId: "base",
      workspacePathById: { base: repo, [workspaceId]: path, [tarsWorkspaceId]: tarsPath }, workspaceBranchById: { base: "main", [workspaceId]: "HEAD", [tarsWorkspaceId]: "HEAD" },
      workspaceDefaultById: { base: true, [workspaceId]: false, [tarsWorkspaceId]: false } }] });
    for (const id of [workspaceId, tarsWorkspaceId]) store.upsertWorkspace({ id, name: id, snapshot: { activeTaskId: null, tasks: [], messagesByTask: {} } });
    // Pull requests are read only by a real branch name, never by the detached sentinel.
    const prStates = new Map<string, "OPEN" | "MERGED" | "CLOSED">();
    const prReads: string[] = [];
    const pr = async ({ target }: { target?: string }) => {
      assert.notEqual(target, "HEAD", "A detached checkout has no pull request to read");
      prReads.push(target ?? "");
      const state = target ? prStates.get(target) : undefined;
      return { ok: true, pr: state ? { state, number: 1, headRefName: target, headRefOid: null, mergedAt: null } as never : null, stderr: "" } as never;
    };
    const runtime = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => false, pr });
    const act = (action: "archive" | "restore" | "delete", extra = {}) => runtime.act({ action, workspaceId, repositoryPath: repo, ...extra });
    const branches = () => git(repo, "for-each-ref", "--format=%(refname)", "refs/heads");
    const pin = detachedArchivePinRef(workspaceId);
    const pinned = () => { try { return git(repo, "rev-parse", "--verify", "--quiet", pin); } catch { return null; } };

    // The checkout moved onto a branch: the recorded detached state no longer matches.
    git(path, "checkout", "-b", "moved");
    const moved = await act("archive");
    assert.equal(moved.ok, false);
    assert.match(moved.reason ?? "", /ownershipChanged/);
    git(path, "checkout", "--detach", "main");
    git(repo, "branch", "-D", "moved");

    // A detached commit only a remote branch reaches archives; a branch deletion request has nothing to delete.
    commit(path, "test: topic");
    const topic = git(path, "rev-parse", "HEAD");
    git(path, "push", "origin", "HEAD:refs/heads/topic");
    const beforeBranches = branches();
    const archived = await act("archive", { deleteBranch: true });
    assert.deepEqual([archived.ok, archived.reason], [true, null], `archive refused: ${archived.reason}`);
    assert.equal(existsSync(path), false);
    assert.equal(branches(), beforeBranches);
    const record = store.listArchivedWorkspacesPersistence().find(entry => entry.workspaceId === workspaceId);
    assert.equal(record?.branch, "HEAD");
    assert.equal(record?.creationOptions?.detachedHead, topic);
    assert.equal(pinned(), topic, "Archive pins the detached commit");

    // The remote branch goes away and Git collects garbage: only the pin keeps the commit.
    git(repo, "push", "origin", "--delete", "topic");
    assert.equal(git(repo, "for-each-ref", "--contains", topic, "--format=%(refname)"), pin);
    git(repo, "reflog", "expire", "--expire=now", "--all");
    git(repo, "gc", "--prune=now", "--quiet");
    git(repo, "cat-file", "-e", `${topic}^{commit}`);

    // Restore re-creates the detached checkout on the recorded commit and drops the pin.
    const restored = await act("restore");
    assert.deepEqual([restored.ok, restored.readOnly, restored.reason], [true, false, null], `restore refused: ${restored.reason}`);
    assert.equal(git(path, "rev-parse", "HEAD"), topic);
    assert.throws(() => git(path, "symbolic-ref", "--quiet", "HEAD"), "Restored checkout stays detached");
    assert.equal(store.loadRepositoryRegistry()[0]!.workspaceBranchById[workspaceId], "HEAD");
    assert.equal(pinned(), null, "Restore drops the pin");

    // A detached checkout of another commit at the archived path is not this workspace.
    git(repo, "branch", "keep-topic", topic);
    assert.equal((await act("archive")).ok, true);
    git(repo, "worktree", "add", "--detach", path, "main");
    const occupied = await act("restore");
    assert.equal(occupied.ok, false);
    assert.match(occupied.reason ?? "", /restorePathOccupied/);
    assert.equal(git(path, "rev-parse", "HEAD"), git(repo, "rev-parse", "main"));
    assert.ok(store.listArchivedWorkspacesPersistence().some(entry => entry.workspaceId === workspaceId), "A refused restore keeps the archive");
    git(repo, "worktree", "remove", path);
    const reclaimed = await act("restore");
    assert.deepEqual([reclaimed.ok, reclaimed.readOnly], [true, false], `restore refused: ${reclaimed.reason}`);
    assert.equal(git(path, "rev-parse", "HEAD"), topic);

    // A commit only the detached HEAD reaches is never dropped with the checkout.
    commit(path, "test: local only");
    const local = git(path, "rev-parse", "HEAD");
    for (const extra of [{}, { preserveLocalWork: true, saveChanges: true }, { preserveLocalWork: true }]) {
      const refused = await act("archive", extra);
      assert.equal(refused.ok, false, JSON.stringify(extra));
      assert.match(refused.reason ?? "", /unreachableCommits/, JSON.stringify(extra));
      assert.equal(git(path, "rev-parse", "HEAD"), local);
    }
    // Keeping the checkout keeps the commit, so that archive is allowed and restores in place.
    const kept = await act("archive", { preserveLocalWork: true, keepWorktree: true });
    assert.deepEqual([kept.ok, kept.reason], [true, null], `kept archive refused: ${kept.reason}`);
    assert.equal(git(path, "rev-parse", "HEAD"), local);
    const keptRow = (await runtime.list()).rows.find(row => row.id === workspaceId);
    assert.ok(keptRow?.archived && keptRow.blockers.includes("unreachableCommits"), "Removing the kept checkout stays blocked");
    const keptRestore = await act("restore");
    assert.deepEqual([keptRestore.ok, keptRestore.readOnly], [true, false], `kept restore refused: ${keptRestore.reason}`);
    assert.equal(git(path, "rev-parse", "HEAD"), local);

    // Permanent deletion removes the pin with the archive.
    git(path, "checkout", "--detach", "keep-topic");
    assert.equal((await act("archive")).ok, true);
    assert.equal(pinned(), topic);
    const deleted = await act("delete", { archivedOnly: true });
    assert.deepEqual([deleted.ok, deleted.reason], [true, null], `delete refused: ${deleted.reason}`);
    assert.equal(pinned(), null, "Permanent deletion drops the pin");
    assert.equal(store.listArchivedWorkspacesPersistence().some(entry => entry.workspaceId === workspaceId), false);

    // An opened publication on a detached workspace is read by the branch it pushed.
    const now = "2026-11-16T00:00:00.000Z";
    const created = store.tars.create({ requestId: "detached-work", title: "Detached work", instruction: "Verify", acceptanceCriteria: ["Verified"], workspaceId: "base", repositoryPath: repo, providerId: "codex" }, now);
    const completed = store.tars.patch(created.id, created.revision, { state: "completed", executionWorkspaceId: tarsWorkspaceId, completionConfirmedAt: now }, now);
    const publication = { state: "opened" as const, failedStep: null, commit: "0000000000000000000000000000000000000000", branch: "tars-pub", base: "main", commitMessage: "feat: detached", title: "feat: detached", url: "https://example.test/pull/1", number: 1, error: null, reason: null, updatedAt: now };
    let current = store.tars.patch(completed.id, completed.revision, { publication }, now);
    const tarsBlockers = async () => (await runtime.list(false, false, { id: tarsWorkspaceId, repositoryPath: repo })).rows.find(row => row.id === tarsWorkspaceId)!.blockers;
    prStates.set("tars-pub", "OPEN");
    assert.ok((await tarsBlockers()).includes("publicationPending"), "An open pull request keeps the workspace");
    prStates.set("tars-pub", "MERGED");
    assert.deepEqual(await tarsBlockers(), [], "A merged pull request releases the workspace");
    prStates.set("tars-pub", "OPEN");
    const watch = { startedAt: now, nextAt: now, polls: 3, stopped: "merged" as const, fixRounds: 0 };
    current = store.tars.patch(current.id, current.revision, { publication: { ...publication, watch } }, now);
    prReads.length = 0;
    assert.deepEqual(await tarsBlockers(), [], "A watch that saw the merge needs no lookup");
    assert.deepEqual(prReads, []);
    store.tars.patch(current.id, current.revision, { publication: undefined }, now);

    // Tars cleanup archives a detached workspace even when branch deletion is on.
    const batch = createTarsBatchRuntime({ conversations: () => store.tarsConversations, responsibilities: () => store.tars, cleanup: runtime, pr, control: async () => { throw new Error("Unexpected control"); } });
    const preview = await batch.invoke({ operation: "preview", action: { kind: "cleanup", scope: { kind: "ids", ids: [created.id] }, deleteBranches: true, permanentlyDeleteArchived: false } });
    assert.equal(preview.items[0]!.reason, null, `Tars cleanup skipped: ${preview.items[0]!.reason}`);
    const tarsBranches = branches();
    const confirmed = await batch.invoke({ operation: "confirm", id: preview.id });
    assert.equal(confirmed.items[0]!.status, "applied", JSON.stringify(confirmed.items[0]));
    assert.equal(existsSync(tarsPath), false);
    assert.equal(branches(), tarsBranches);
  } finally {
    store.close();
    workspaceExecutionGate.setArchiveReader(() => []);
    workspaceExecutionGate.resume("detached");
    workspaceExecutionGate.resume("tars-detached");
    rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
