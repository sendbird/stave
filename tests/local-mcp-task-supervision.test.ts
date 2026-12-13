import { afterEach, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { WorkspaceArchiveStore } from "../electron/persistence/workspace-archive-store";
import type { Task } from "../src/types/chat";

const workspaceId = "worktree:supervision";
const taskId = "renderer-created-task";
const task: Task = { id: taskId, title: "New goal", provider: "codex", updatedAt: "2026-10-06T00:00:00Z", unread: false };
let tasks: Task[] = [];
let model = "gpt-6-sol";
let activeTurnId: string | null = null;
let registered = true;
// The saved records a workspace leaves behind: its history row, an archive or a deletion marker.
const records = new Database(":memory:");
records.exec("CREATE TABLE workspaces (id TEXT PRIMARY KEY)");
const workspaceArchives = new WorkspaceArchiveStore(records as never);
const resetRecords = () => {
  records.exec("DELETE FROM workspaces; DELETE FROM workspace_archives; DELETE FROM workspace_deletions");
  records.prepare("INSERT INTO workspaces(id) VALUES(?)").run(workspaceId);
};
resetRecords();
const store = {
  workspaceArchives,
  loadRepositoryRegistry: () => !registered ? [] : [{
    repositoryPath: "/tmp/supervision/project", repositoryName: "Project", defaultBranch: "main",
    workspaces: [{ id: workspaceId, name: "Work", updatedAt: task.updatedAt }],
    activeWorkspaceId: workspaceId, workspaceDefaultById: {},
    workspacePathById: { [workspaceId]: "/tmp/supervision/worktree" }, workspaceBranchById: {},
  }],
  loadWorkspaceShell: () => ({
    tasks, activeTaskId: tasks[0]?.id ?? "", providerSessionByTask: {}, messageCountByTask: {},
    promptDraftByTask: { [taskId]: { text: "", runtimeOverrides: { model, modelProviderId: "codex" } } },
  }),
  listActiveTurnsForWorkspace: () => activeTurnId ? [{ id: activeTurnId, taskId, completedAt: null }] : [],
  loadTaskMessagesPage: () => ({ messages: [], totalCount: 0 }),
};
mock.module("electron", () => ({ app: { getPath: () => "/tmp/supervision/user-data" } }));
mock.module("../electron/host-service/persistence", () => ({
  ensureHostServicePersistenceReady: () => store, resetHostServicePersistence: () => {},
  resolveHostServiceUserDataPath: () => "/tmp/supervision/user-data",
}));
const runtime = await import("../electron/host-service/local-mcp-runtime");
const snapshot = () => runtime.getTaskSupervisionSnapshot({ workspaceId, taskId });

afterEach(async () => {
  await runtime.cleanupLocalMcpRuntime();
  tasks = [];
  model = "gpt-6-sol";
  activeTurnId = null;
  registered = true;
  resetRecords();
});

test("supervision does not find a saved task until its workspace is in the saved registry", async () => {
  // A just-created workspace whose snapshot is saved but whose registry save
  // is still debounced: an agent run refuses "The lead task was not found."
  registered = false;
  tasks = [task];
  expect(await snapshot()).toMatchObject({ exists: false, repositoryPath: null });
  // Its history row is saved, so nothing says the workspace is gone.
  expect((await snapshot()).workspaceGone).toBeUndefined();
  registered = true;
  expect(await snapshot()).toMatchObject({ exists: true, repositoryPath: "/tmp/supervision/project" });
});

test("supervision finds a renderer-created task after an empty workspace was cached", async () => {
  expect((await snapshot()).exists).toBe(false);
  tasks = [task];
  for (let i = 0; i < 3; i++) expect(await snapshot()).toMatchObject({ exists: true, model, taskId });
});

test("supervision reads current archival, model and active turn rather than cached values", async () => {
  tasks = [task];
  expect(await snapshot()).toMatchObject({ archived: false, model: "gpt-6-sol", activeTurnId: null });
  tasks = [{ ...task, archivedAt: "2026-10-06T01:00:00Z" }];
  model = "gpt-6.1-sol";
  activeTurnId = "new-turn";
  expect(await snapshot()).toMatchObject({ archived: true, model, activeTurnId });
  tasks = [];
  expect((await snapshot()).exists).toBe(false);
});

test("an unlisted workspace is gone only when its records say it was deleted, never while it is archived", async () => {
  registered = false;
  tasks = [task];
  // Archived: restorable with its tasks, so it only reads as not listed.
  records.prepare("INSERT INTO workspace_archives(workspace_id,repository_path,path,branch,name,archived_at) VALUES(?,?,?,?,?,?)")
    .run(workspaceId, "/tmp/supervision/project", "/tmp/supervision/worktree", "feature", "Work", "2026-10-06T02:00:00Z");
  expect(workspaceArchives.unregisteredFate(workspaceId)).toBe("archived");
  expect(await snapshot()).toMatchObject({ exists: false, repositoryPath: null });
  expect((await snapshot()).workspaceGone).toBeUndefined();

  // Deleted permanently: the marker says so even before the archive row is cleared.
  records.exec("DELETE FROM workspace_archives");
  records.prepare("INSERT INTO workspace_deletions(workspace_id,deleted_at) VALUES(?,?)").run(workspaceId, "2026-10-06T03:00:00Z");
  expect(workspaceArchives.unregisteredFate(workspaceId)).toBe("deleted");
  expect(await snapshot()).toMatchObject({ exists: false, repositoryPath: null, workspaceGone: true });

  // Closed before deletion markers existed: no marker, but no history row either.
  records.exec("DELETE FROM workspace_deletions; DELETE FROM workspaces");
  expect(workspaceArchives.unregisteredFate(workspaceId)).toBe("deleted");
  expect(await snapshot()).toMatchObject({ exists: false, workspaceGone: true });

  // A listed workspace is never judged by these records.
  registered = true;
  expect(await snapshot()).toMatchObject({ exists: true, repositoryPath: "/tmp/supervision/project" });
  expect((await snapshot()).workspaceGone).toBeUndefined();
});
