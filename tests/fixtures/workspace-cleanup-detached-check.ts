import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStore } from "../../electron/persistence/sqlite-store";
import { createWorkspaceCleanupRuntime } from "../../electron/host-service/workspace-cleanup-runtime";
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
    git(repo, "worktree", "add", "--detach", path, "main");
    const workspaceId = "detached";
    store.saveRepositoryRegistry({ repositories: [{ repositoryPath: repo, repositoryName: "Repository", lastOpenedAt: "2026-01-01", defaultBranch: "main",
      workspaces: [{ id: "base", name: "Default", updatedAt: "2026-01-01" }, { id: workspaceId, name: "Detached", updatedAt: "2026-01-01" }], activeWorkspaceId: "base",
      workspacePathById: { base: repo, [workspaceId]: path }, workspaceBranchById: { base: "main", [workspaceId]: "HEAD" },
      workspaceDefaultById: { base: true, [workspaceId]: false } }] });
    store.upsertWorkspace({ id: workspaceId, name: "Detached", snapshot: { activeTaskId: null, tasks: [], messagesByTask: {} } });
    // PR reads are refused so a detached checkout must never need one.
    const runtime = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => false,
      pr: () => { throw new Error("A detached checkout has no pull request to read"); } });
    const act = (action: "archive" | "restore", extra = {}) => runtime.act({ action, workspaceId, repositoryPath: repo, ...extra });
    const branches = () => git(repo, "for-each-ref", "--format=%(refname)", "refs/heads");

    // The checkout moved onto a branch: the recorded detached state no longer matches.
    git(path, "checkout", "-b", "moved");
    const moved = await act("archive");
    assert.equal(moved.ok, false);
    assert.match(moved.reason ?? "", /ownershipChanged/);
    git(path, "checkout", "--detach", "main");
    git(repo, "branch", "-D", "moved");

    // A detached checkout on a pushed commit archives; a branch deletion request has nothing to delete.
    const head = git(path, "rev-parse", "HEAD");
    const beforeBranches = branches();
    const archived = await act("archive", { deleteBranch: true });
    assert.deepEqual([archived.ok, archived.reason], [true, null], `archive refused: ${archived.reason}`);
    assert.equal(existsSync(path), false);
    assert.equal(branches(), beforeBranches);
    const record = store.listArchivedWorkspacesPersistence().find(entry => entry.workspaceId === workspaceId);
    assert.equal(record?.branch, "HEAD");
    assert.equal(record?.creationOptions?.detachedHead, head);

    // Restore re-creates the detached checkout on the recorded commit.
    const restored = await act("restore");
    assert.deepEqual([restored.ok, restored.readOnly, restored.reason], [true, false, null], `restore refused: ${restored.reason}`);
    assert.equal(git(path, "rev-parse", "HEAD"), head);
    assert.throws(() => git(path, "symbolic-ref", "--quiet", "HEAD"), "Restored checkout stays detached");
    assert.equal(store.loadRepositoryRegistry()[0]!.workspaceBranchById[workspaceId], "HEAD");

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
    const keptRestore = await act("restore");
    assert.deepEqual([keptRestore.ok, keptRestore.readOnly], [true, false], `kept restore refused: ${keptRestore.reason}`);
    assert.equal(git(path, "rev-parse", "HEAD"), local);
  } finally {
    store.close();
    workspaceExecutionGate.setArchiveReader(() => []);
    workspaceExecutionGate.resume("detached");
    rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
