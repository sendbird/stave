import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStore } from "../../electron/persistence/sqlite-store";
import { createWorkspaceCleanupRuntime } from "../../electron/host-service/workspace-cleanup-runtime";
import { createTarsBatchRuntime } from "../../electron/host-service/tars-batch";
import { countOtherOpenTasks, createTarsMergeArchiver } from "../../electron/host-service/tars-merge-archive";
import { tarsMergeArchivePending } from "../../src/lib/tars/merge-archive";
import { TarsBatchRecordSchema } from "../../src/lib/tars/batch";

/**
 * The archive after a merge over real Git worktrees and SQLite, through the
 * real cleanup runtime: what is archived, what is kept and why, across a
 * restart, and that no branch, remote branch or workspace is ever deleted.
 */
async function main() {
  const root = mkdtempSync(join(tmpdir(), "tars-merge-archive-"));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  let store: SqliteStore | undefined;
  try {
    const repo = join(root, "repository");
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Test"); git(repo, "config", "user.email", "test@example.test"); git(repo, "config", "commit.gpgsign", "false");
    git(repo, "commit", "--allow-empty", "-m", "test: initial");
    const remote = join(root, "remote.git"); git(root, "init", "--bare", remote); git(repo, "remote", "add", "origin", remote); git(repo, "push", "-u", "origin", "main");
    const dbPath = join(root, "state.sqlite");
    store = new SqliteStore({ dbPath, runMaintenance: false });
    const at = "2026-11-16T00:00:00.000Z";
    // `merged`: the head branch was deleted on the remote after the merge. `pushed`: it is still there.
    const cases = ["merged", "pushed", "dirty", "usertask", "shared", "accepted", "off", "own"];
    const paths: Record<string, string> = { base: repo };
    const tips: Record<string, string> = {};
    const ids: Record<string, string> = {};
    for (const id of cases) {
      paths[id] = join(root, id); git(repo, "worktree", "add", "-b", id, paths[id]!);
      writeFileSync(join(paths[id]!, `${id}.txt`), id); git(paths[id]!, "add", "."); git(paths[id]!, "commit", "-m", `test: ${id}`);
      if (id !== "merged") git(paths[id]!, "push", "-u", "origin", id);
      tips[id] = git(paths[id]!, "rev-parse", "HEAD").trim();
      // The work's own task never counts against it; `usertask` also holds a task the user opened.
      const tasks = [{ id: `task-${id}`, title: id, provider: "codex" as const, updatedAt: at, unread: false },
        ...(id === "usertask" ? [{ id: "mine", title: "My own task", provider: "codex" as const, updatedAt: at, unread: false }] : [])];
      store.upsertWorkspace({ id, name: id, snapshot: { activeTaskId: null, tasks, messagesByTask: {} } });
      const row = store.tars.create({ requestId: id, title: id, instruction: "Verify work", acceptanceCriteria: ["Verified"], completionGoal: "merge",
        workspaceId: id === "own" ? "own" : "base", repositoryPath: repo, providerId: "codex" }, at);
      ids[id] = row.id;
      const named = store.tars.patch(row.id, row.revision, { agentRunId: `run-${id}`, taskId: `task-${id}`, executionWorkspaceId: id }, at);
      store.tars.patch(row.id, named.revision, { state: "completed", ...(id === "accepted" ? { completionConfirmedAt: at } : { mergeArchive: tarsMergeArchivePending(tips[id]!, at) }),
        publication: { agentRunId: `run-${id}`, state: "opened", failedStep: null, commit: tips[id]!, branch: id, base: "main", commitMessage: `test: ${id}`, title: id,
          url: `https://github.com/example/repo/pull/${cases.indexOf(id) + 1}`, number: cases.indexOf(id) + 1, error: null, reason: null, updatedAt: at,
          watch: { startedAt: at, nextAt: at, polls: 1, stopped: "merged", fixRounds: 0 } } }, at);
    }
    // Other work that has not ended runs in `shared`.
    const sharing = store.tars.create({ requestId: "sharing", title: "sharing", instruction: "Verify work", acceptanceCriteria: ["Verified"], workspaceId: "base", repositoryPath: repo, providerId: "codex" }, at);
    store.tars.patch(sharing.id, sharing.revision, { state: "paused", executionWorkspaceId: "shared" }, at);
    store.saveRepositoryRegistry({ repositories: [{ repositoryPath: repo, repositoryName: "Repository", lastOpenedAt: "2026-11-16", defaultBranch: "main", workspaces: ["base", ...cases].map(id => ({ id, name: id, updatedAt: "2026-11-16" })), activeWorkspaceId: "base", workspacePathById: paths, workspaceBranchById: Object.fromEntries(["base", ...cases].map(id => [id, id === "base" ? "main" : id])), workspaceDefaultById: { base: true } }] });
    writeFileSync(join(paths.dirty!, "changed.txt"), "keep");
    // GitHub reports each branch's pull request merged at the branch's own tip.
    const pr = async ({ target }: { target?: string }) => ({ ok: true, stderr: "", pr: target && tips[target] ? { state: "MERGED", number: cases.indexOf(target) + 1,
      url: `https://github.com/example/repo/pull/${cases.indexOf(target) + 1}`, headRefName: target, headRefOid: tips[target], baseRefName: "main", mergedAt: at } as never : null });
    const actions: string[] = [];
    const host = () => {
      const cleanup = createWorkspaceCleanupRuntime({ store: () => store!, hasTerminals: () => false, pr });
      const recording = { list: cleanup.list, act: ((...args: Parameters<typeof cleanup.act>) => { actions.push(`${args[0].action}:${args[0].workspaceId}`); return cleanup.act(...args); }) as typeof cleanup.act };
      return { cleanup, archiver: createTarsMergeArchiver({ responsibilities: () => store!.tars, conversations: () => store!.tarsConversations, cleanup: recording,
        otherOpenTasks: (workspaceId, taskId) => countOtherOpenTasks(store!, workspaceId, taskId),
        archivedWorkspaceIds: () => new Set(store!.listArchivedWorkspacesPersistence().map(record => record.workspaceId)),
        onError: error => { throw error; } }) };
    };
    const archive = (id: string) => store!.tars.get(ids[id]!)!.mergeArchive;
    const archivedIds = () => store!.listArchivedWorkspacesPersistence().map(record => record.workspaceId).sort();
    const receipts = () => store!.tarsConversations.readBatchRecords().map(record => TarsBatchRecordSchema.parse(record));

    // With the setting off nothing is read and nothing is archived; the records close without a note.
    store.tarsConversations.configure({ providerId: "codex", model: "test-model", maxTurns: 6, archiveMergedWorkspaces: false });
    await host().archiver.tick();
    assert.deepEqual(actions, []);
    assert.deepEqual(archivedIds(), []);
    for (const id of cases.filter(id => id !== "accepted")) assert.equal(archive(id)?.state, "closed", id);
    // Turned on again: the work whose merge is observed from now on is archived. `off` completed while it was off and stays.
    store.tarsConversations.configure({ providerId: "codex", model: "test-model", maxTurns: 6 });
    for (const id of cases.filter(id => id !== "accepted" && id !== "off")) {
      const row = store.tars.get(ids[id]!)!;
      store.tars.patch(row.id, row.revision, { mergeArchive: tarsMergeArchivePending(tips[id]!, new Date().toISOString()) }, at);
    }

    // The host restarts between the completion and the archive: the saved records are all the next host needs.
    store.close(); store = new SqliteStore({ dbPath, runMaintenance: false });
    await host().archiver.tick();
    store.close(); store = new SqliteStore({ dbPath, runMaintenance: false });
    const restarted = host();
    await restarted.archiver.tick(); await restarted.archiver.tick();

    assert.deepEqual(archivedIds(), ["merged", "pushed"]);
    assert.deepEqual(actions.sort(), ["archive:merged", "archive:pushed"], "each workspace is archived once, and only archive is ever asked for");
    for (const id of ["merged", "pushed"]) { assert.equal(existsSync(paths[id]!), false, id); assert.equal(archive(id)?.state, "archived", id); }
    assert.deepEqual(receipts().map(record => [record.origin, record.state, record.items.map(item => `${item.action}:${item.workspaceId}:${item.status}`).join()]).sort(),
      [["mergeArchive", "applied", "archive:merged:applied"], ["mergeArchive", "applied", "archive:pushed:applied"]]);
    // Kept, each for its own reason, with the checkout and its files untouched.
    assert.deepEqual({ ...archive("dirty"), updatedAt: "" }, { state: "kept", commit: tips.dirty, attempts: 1, reason: "changedFiles", updatedAt: "" });
    assert.equal(archive("usertask")?.state, "kept"); assert.equal(archive("usertask")?.reason, "otherOpenTask");
    assert.equal(archive("own")?.state, "kept"); assert.equal(archive("own")?.reason, "requesterWorkspace");
    assert.equal(archive("shared")?.state, "pending"); assert.match(archive("shared")?.reason ?? "", /sharedWithActiveWork/);
    assert.equal(archive("accepted"), undefined, "work the user accepted has no record and is never archived");
    assert.equal(archive("off")?.state, "closed");
    for (const id of ["dirty", "usertask", "own", "shared", "accepted", "off"]) assert.equal(existsSync(join(paths[id]!, `${id}.txt`)), true, id);
    assert.equal(existsSync(join(paths.dirty!, "changed.txt")), true);

    // Nothing is deleted: every branch, every pushed remote branch and every workspace record is still there.
    for (const id of cases) git(repo, "show-ref", "--verify", `refs/heads/${id}`);
    for (const id of cases.filter(id => id !== "merged")) git(remote, "show-ref", "--verify", `refs/heads/${id}`);
    assert.deepEqual(store.listDeletedWorkspaceIds(), []);
    assert.equal(git(repo, "rev-parse", "refs/heads/merged").trim(), tips.merged);

    // The record's Restore is the existing one: the checkout comes back, and Tars does not archive it again.
    const batch = createTarsBatchRuntime({ conversations: () => store!.tarsConversations, responsibilities: () => store!.tars, cleanup: restarted.cleanup, pr, control: async () => { throw new Error("Unexpected control"); } });
    const restored = await batch.invoke({ operation: "restore", id: `merge-archive:${ids.merged}:${tips.merged}` });
    assert.equal(restored.state, "restored");
    assert.equal(existsSync(join(paths.merged!, "merged.txt")), true);
    await restarted.archiver.tick();
    assert.deepEqual(archivedIds(), ["pushed"]);
    assert.deepEqual(actions.sort(), ["archive:merged", "archive:pushed"]);
  } finally { store?.close(); rmSync(root, { recursive: true, force: true }); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
