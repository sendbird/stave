import { afterEach, expect, mock, test } from "bun:test";
import type { ChatMessage, Task } from "../src/types/chat";

const workspaceId = "worktree:task-list";
const base = { provider: "codex", unread: false } as const;
const userTask: Task = { ...base, id: "user", title: "User task", updatedAt: "2026-10-06T03:00:00Z", controlMode: "interactive", controlOwner: "stave" };
const externalTask: Task = { ...base, id: "external", title: "Bot task", updatedAt: "2026-10-06T05:00:00Z", controlMode: "managed", controlOwner: "external" };
// No current path creates a managed task Stave owns; older saved data can still hold one.
const supervisedTask: Task = { ...base, id: "supervised", title: "Legacy Stave-managed task", updatedAt: "2026-10-06T04:00:00Z", controlMode: "managed", controlOwner: "stave" };
const childTask: Task = { ...base, id: "child", title: "Subagent", updatedAt: "2026-10-06T06:00:00Z", controlMode: "managed", controlOwner: "external", parentTaskId: "user" };
const archivedTask: Task = { ...base, id: "archived", title: "Old", updatedAt: "2026-10-06T07:00:00Z", controlMode: "interactive", controlOwner: "stave", archivedAt: "2026-10-06T08:00:00Z" };

const waiting = (id: string, type: "approval" | "user_input"): ChatMessage => ({
  id, role: "assistant", model: "gpt", providerId: "codex", content: "", isStreaming: false,
  parts: [type === "approval"
    ? { type: "approval", toolName: "Bash", description: "run tests", requestId: `${id}-r`, state: "approval-requested" }
    : { type: "user_input", toolName: "AskUserQuestion", requestId: `${id}-q`, state: "input-requested", questions: [{ question: "Which?", header: "Pick", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }], multiSelect: false }] }],
} as unknown as ChatMessage);

let tasks: Task[] = [];
let activeTurns: Array<{ id: string; taskId: string }> = [];
let messagesByTask: Record<string, unknown[]> = {};
let unreadableTaskIds = new Set<string>();
let tailReads = 0;
let completedTurns: string[] = [];
const store = {
  loadRepositoryRegistry: () => [{
    repositoryPath: "/tmp/task-list/project", repositoryName: "Project", defaultBranch: "main",
    workspaces: [{ id: workspaceId, name: "Work", updatedAt: userTask.updatedAt }],
    activeWorkspaceId: workspaceId, workspaceDefaultById: {},
    workspacePathById: { [workspaceId]: "/tmp/task-list/worktree" }, workspaceBranchById: {},
  }],
  loadWorkspaceShell: () => ({
    tasks, activeTaskId: tasks[0]?.id ?? "", providerSessionByTask: {}, messageCountByTask: {}, promptDraftByTask: {},
  }),
  listActiveTurnsForWorkspace: () => activeTurns.map((turn) => ({ ...turn, completedAt: null })),
  loadTaskMessagesPage: ({ taskId }: { taskId: string }) => ({ messages: messagesByTask[taskId] ?? [], totalCount: (messagesByTask[taskId] ?? []).length }),
  loadTaskMessageTails: ({ taskIds, limit }: { taskIds: readonly string[]; limit: number }) => {
    tailReads += 1;
    return Object.fromEntries(taskIds.map((taskId) => [taskId, unreadableTaskIds.has(taskId) ? null : (messagesByTask[taskId] ?? []).slice(-limit)]));
  },
  completeTurn: ({ id }: { id: string }) => { completedTurns.push(id); },
  listWorkspaceTasks: () => tasks,
  upsertWorkspace: () => {},
};
mock.module("electron", () => ({ app: { getPath: () => "/tmp/task-list/user-data" } }));
mock.module("../electron/host-service/persistence", () => ({
  ensureHostServicePersistenceReady: () => store, resetHostServicePersistence: () => {},
  resolveHostServiceUserDataPath: () => "/tmp/task-list/user-data",
}));
const runtime = await import("../electron/host-service/local-mcp-runtime");

afterEach(async () => {
  await runtime.cleanupLocalMcpRuntime();
  tasks = [];
  activeTurns = [];
  messagesByTask = {};
  unreadableTaskIds = new Set();
  tailReads = 0;
  completedTurns = [];
});

test("lists a workspace's tasks newest first with who drives them, leaving out subagents and archived tasks by default", async () => {
  tasks = [userTask, externalTask, supervisedTask, childTask, archivedTask];
  activeTurns = [{ id: "turn-ext", taskId: "external" }];
  messagesByTask = { user: [waiting("m1", "approval"), waiting("m2", "user_input")] };
  const listed = await runtime.listWorkspaceTasks({ workspaceId });
  expect(listed.total).toBe(3);
  expect(listed.tasks.map((task) => task.taskId)).toEqual(["external", "supervised", "user"]);
  expect(listed.tasks[0]).toMatchObject({ control: "external", activeTurnId: "turn-ext", parentTaskId: null, archived: false });
  expect(listed.tasks[1]).toMatchObject({ control: "stave", activeTurnId: null });
  expect(listed.tasks[2]).toMatchObject({ control: "interactive", pendingApprovalCount: 1, pendingUserInputCount: 1 });

  const all = await runtime.listWorkspaceTasks({ workspaceId, includeArchived: true, includeSubagents: true, limit: 2 });
  expect(all.total).toBe(5);
  expect(all.tasks.map((task) => task.taskId)).toEqual(["archived", "child"]);
  expect(all.tasks[1]).toMatchObject({ parentTaskId: "user" });
});

test("an unreadable task history leaves its counts unknown instead of failing the whole list", async () => {
  tasks = [userTask, externalTask, supervisedTask];
  messagesByTask = { user: [{ id: "broken" }] };
  unreadableTaskIds = new Set(["supervised"]);
  const listed = await runtime.listWorkspaceTasks({ workspaceId });
  // A message that does not decode, and rows the store could not read.
  expect(listed.tasks.find((task) => task.taskId === "user")).toMatchObject({ pendingApprovalCount: null, pendingUserInputCount: null });
  expect(listed.tasks.find((task) => task.taskId === "supervised")).toMatchObject({ pendingApprovalCount: null, pendingUserInputCount: null });
  expect(listed.tasks.find((task) => task.taskId === "external")).toMatchObject({ pendingApprovalCount: 0 });
});

test("the returned rows read their messages in one batch from the store, whatever the limit", async () => {
  tasks = [userTask, externalTask, supervisedTask, archivedTask];
  await runtime.listWorkspaceTasks({ workspaceId, includeArchived: true, limit: 3 });
  expect(tailReads).toBe(1);
});

test("a refused start on a running task the user drives leaves it the user's, so a Local MCP stop still refuses it", async () => {
  tasks = [userTask];
  activeTurns = [{ id: "turn-user", taskId: "user" }];
  await expect(runtime.runTask({ workspaceId, taskId: "user", prompt: "Take this over" })).rejects.toThrow("Task already has an active turn");
  expect((await runtime.listWorkspaceTasks({ workspaceId })).tasks[0]).toMatchObject({ taskId: "user", control: "interactive", activeTurnId: "turn-user" });
  expect(await runtime.stopManagedTaskTurn({ workspaceId, taskId: "user", externalOnly: true })).toMatchObject({ stopped: false, reason: "notManaged" });
  expect(completedTurns).toEqual([]);
});

test("an external-only stop ends the running turn of a task a Local MCP client drives", async () => {
  tasks = [externalTask];
  activeTurns = [{ id: "turn-ext", taskId: "external" }];
  expect(await runtime.stopManagedTaskTurn({ workspaceId, taskId: "external", externalOnly: true }))
    .toEqual({ workspaceId, taskId: "external", stopped: true, turnId: "turn-ext" });
  expect(completedTurns).toEqual(["turn-ext"]);
  expect((await runtime.listWorkspaceTasks({ workspaceId })).tasks[0]).toMatchObject({ taskId: "external", activeTurnId: null });
});

test("an unknown workspace is an error", async () => {
  await expect(runtime.listWorkspaceTasks({ workspaceId: "worktree:missing" })).rejects.toThrow("Workspace not found");
});

test("an external-only stop refuses tasks the user, a supervisor or a delegation owns, and idle ones, without stopping them", async () => {
  tasks = [userTask, externalTask, supervisedTask, childTask];
  activeTurns = [
    { id: "turn-user", taskId: "user" },
    { id: "turn-sup", taskId: "supervised" },
    { id: "turn-child", taskId: "child" },
  ];
  const stop = (taskId: string) => runtime.stopManagedTaskTurn({ workspaceId, taskId, externalOnly: true });
  expect(await stop("user")).toMatchObject({ stopped: false, reason: "notManaged" });
  expect(await stop("supervised")).toMatchObject({ stopped: false, reason: "notExternal" });
  expect(await stop("child")).toMatchObject({ stopped: false, reason: "delegated" });
  expect(await stop("external")).toMatchObject({ stopped: false, reason: "notRunning" });
  // Without externalOnly (the renderer's stop, take-over, the agent run host) the result keeps its old shape: no reason.
  expect(await runtime.stopManagedTaskTurn({ workspaceId, taskId: "user" })).toEqual({ workspaceId, taskId: "user", stopped: false });
  expect(await runtime.stopManagedTaskTurn({ workspaceId, taskId: "external" })).toEqual({ workspaceId, taskId: "external", stopped: false });
  expect(completedTurns).toEqual([]);
});


test("a delayed delegation stop cannot interrupt another turn of the same task", async () => {
  tasks = [externalTask];
  activeTurns = [{ id: "turn-current", taskId: "external" }];
  const stop = (expectedTurnId: string) => runtime.stopManagedTaskTurn({ workspaceId, taskId: "external", expectedTurnId });
  expect(await stop("turn-old")).toMatchObject({ stopped: false });
  expect(completedTurns).toEqual([]);
  expect(await stop("turn-current")).toMatchObject({ stopped: true, turnId: "turn-current" });
});
