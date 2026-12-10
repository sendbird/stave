import { afterEach, expect, mock, test } from "bun:test";
import type { ChatMessage, Task } from "../src/types/chat";

const workspaceId = "worktree:task-list";
const base = { provider: "codex", unread: false } as const;
const userTask: Task = { ...base, id: "user", title: "User task", updatedAt: "2026-10-06T03:00:00Z", controlMode: "interactive", controlOwner: "stave" };
const externalTask: Task = { ...base, id: "external", title: "Bot task", updatedAt: "2026-10-06T05:00:00Z", controlMode: "managed", controlOwner: "external" };
const supervisedTask: Task = { ...base, id: "supervised", title: "Agent run lead", updatedAt: "2026-10-06T04:00:00Z", controlMode: "managed", controlOwner: "stave" };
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
  tasks = [userTask, externalTask];
  messagesByTask = { user: [{ id: "broken" }] };
  const listed = await runtime.listWorkspaceTasks({ workspaceId });
  expect(listed.tasks.find((task) => task.taskId === "user")).toMatchObject({ pendingApprovalCount: null, pendingUserInputCount: null });
  expect(listed.tasks.find((task) => task.taskId === "external")).toMatchObject({ pendingApprovalCount: 0 });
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
  // The ordinary stop path keeps its shape: no reason, and a supervisor-driven task still stops through it.
  expect(await runtime.stopManagedTaskTurn({ workspaceId, taskId: "user" })).toEqual({ workspaceId, taskId: "user", stopped: false });
});
