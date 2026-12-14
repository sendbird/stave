import { afterEach, beforeEach, expect, test } from "bun:test";
import type { ApprovalPart, UserInputPart } from "@/types/chat";
import type { BridgeInteractionControlIdentity } from "@/lib/bridge/control-plane";

const original = globalThis.window;
const target: BridgeInteractionControlIdentity = {
  repositoryPath: "/tmp/other-project", workspaceId: "other", taskId: "task", requestId: "ask",
  messageId: "message", turnId: "turn", kind: "approval",
};
const approval: ApprovalPart = {
  type: "approval", toolName: "bash", input: "bun test", description: "Run tests",
  requestId: "ask", state: "approval-requested", supportsAllowAlways: true,
};
const question: UserInputPart = {
  type: "user_input", toolName: "AskUserQuestion", requestId: "ask", state: "input-requested",
  questions: [{ header: "Audience", question: "For whom?", options: [] }],
};
const store = async () => (await import("@/store/app.store")).useAppStore;
const deliveries: unknown[] = [];
let activeTurn = "turn";
let part: UserInputPart | ApprovalPart = approval;

beforeEach(async () => {
  const send = async (payload: unknown) => {
    deliveries.push(payload);
    return { ok: true, result: { ok: true, workspaceId: "other", taskId: "task", requestId: "ask" } };
  };
  deliveries.length = 0;
  activeTurn = "turn";
  part = approval;
  globalThis.window = {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    api: {
      localMcp: { respondApproval: send, respondUserInput: send },
      provider: { listLiveTurns: async () => ({ ok: true, hostStartedAt: 1, turns: [
        { taskId: "task", turnId: activeTurn, awaitingUser: true, providerId: "codex" },
      ] }) },
      persistence: {
        listWorkspaces: () => {}, loadWorkspace: () => {}, upsertWorkspace: () => {},
        loadTaskMessages: async () => ({
          ok: true, page: { totalCount: 1, offset: 0, limit: 1, hasMoreOlder: false,
            messages: [{ id: "message", role: "assistant", providerId: "codex", turnId: "turn",
              model: "m", content: "", parts: [part] }],
          },
        }),
      },
    },
  } as unknown as Window & typeof globalThis;
  const app = await store();
  app.setState({
    repositoryPath: "/tmp/current-project", activeWorkspaceId: "current",
    recentRepositories: [{ repositoryPath: target.repositoryPath, workspaces: [{ id: "other" }] }],
  } as never);
});
afterEach(async () => {
  const app = await store();
  app.setState(app.getInitialState(), true);
  globalThis.window = original;
});

test("Bridge pins an approval to the waiting host turn and message without touching the active project", async () => {
  const { readBridgeHostRequest, answerBridgeHostRequest } = await import("@/lib/bridge/bridge-host-request");
  const shown = await readBridgeHostRequest(target);
  expect(shown?.type).toBe("approval");
  expect(await answerBridgeHostRequest(target, shown!, { kind: "approval", approved: true, scope: "always" })).toBe("unknown");
  expect(await answerBridgeHostRequest(target, shown!, { kind: "approval", approved: false })).toBe("delivered");
  expect(deliveries).toEqual([{ workspaceId: "other", taskId: "task", requestId: "ask", approved: false,
    expectedTurnId: "turn", expectedMessageId: "message" }]);
  const state = (await store()).getState();
  expect(state.activeWorkspaceId).toBe("current");
  expect(state.workspaceRuntimeCacheById.other).toBeUndefined();
});

test("a different turn, message, payload or repository cannot take the answer", async () => {
  const { readBridgeHostRequest, answerBridgeHostRequest } = await import("@/lib/bridge/bridge-host-request");
  const shown = await readBridgeHostRequest(target);
  expect(shown).toBeTruthy();
  expect(await readBridgeHostRequest({ ...target, repositoryPath: "/tmp/not-registered" })).toBeNull();
  expect(await readBridgeHostRequest({ ...target, messageId: "another-message" })).toBeNull();
  activeTurn = "another-turn";
  expect(await answerBridgeHostRequest(target, shown!, { kind: "approval", approved: true })).toBe("unknown");
  activeTurn = "turn";
  part = { ...approval, input: "changed" };
  expect(await answerBridgeHostRequest(target, shown!, { kind: "approval", approved: true })).toBe("unknown");
  expect(deliveries).toHaveLength(0);
});

test("only a blocking question can be answered through a different project's host", async () => {
  const { readBridgeHostRequest, answerBridgeHostRequest } = await import("@/lib/bridge/bridge-host-request");
  const expected = { ...target, kind: "user-input" as const };
  part = { ...question, delivery: "async" };
  expect(await readBridgeHostRequest(expected)).toBeNull();
  part = question;
  const shown = await readBridgeHostRequest(expected);
  expect(shown?.type).toBe("user_input");
  const answers = { "For whom?": "Maintainers" };
  expect(await answerBridgeHostRequest(expected, shown!, { kind: "user-input", answers })).toBe("delivered");
  expect(deliveries).toEqual([{ workspaceId: "other", taskId: "task", requestId: "ask",
    expectedMessageId: "message", expectedTurnId: "turn", answers, denied: undefined }]);
});

test("a Bridge follow-up preserves the current transcript and never hydrates another project", async () => {
  const { loadBridgeTask } = await import("@/lib/bridge/interaction-load");
  const app = await store();
  const existing = { id: "live", role: "assistant", content: "In progress", parts: [] };
  app.setState({
    workspaces: [{ id: "current", name: "Current" }],
    tasks: [{ id: "task", title: "Active" }],
    messagesByTask: { task: [existing] }, activeTurnIdsByTask: { task: "live-turn" },
  } as never);
  const fail = async (): Promise<never> => { throw new Error("Unexpected persistence read"); };
  const reads = { loadWorkspaceShell: fail, loadTaskMessagesPage: fail, listActiveWorkspaceTurns: fail };
  await loadBridgeTask({ workspaceId: "current", taskId: "task", repositoryPath: "/tmp/current-project" }, reads);
  expect(app.getState().messagesByTask.task[0]).toBe(existing);
  expect(app.getState().activeTurnIdsByTask.task).toBe("live-turn");
  await expect(loadBridgeTask(target, reads)).rejects.toThrow("another repository");
});

for (const kind of ["approval", "user-input"] as const) {
  test(`a confirmed remote ${kind} clears only the matching request, even when already read`, async () => {
    const { readBridgeHostRequest, answerBridgeHostRequest } = await import("@/lib/bridge/bridge-host-request");
    const expected = { ...target, kind };
    part = kind === "approval" ? approval : question;
    const notification = { ...target, id: "right", readAt: "2026-01-01T00:00:00Z",
      kind: kind === "approval" ? "task.approval_requested" : "task.user_input_requested",
      action: { type: "approval", messageId: "message", requestId: "ask" },
      payload: { messageId: "message", requestId: "ask" } };
    const calls: string[] = [];
    (await store()).setState({ notifications: [notification, { ...notification, id: "new", turnId: "next" },
      { ...notification, id: "other", repositoryPath: "/tmp/elsewhere" },
      { ...notification, id: "old", resolvedAt: "2026-01-01T01:00:00Z" }] as never,
      markNotificationRead: async ({ id, resolvedAt }) => { if (resolvedAt) calls.push(id); return true; } });
    const shown = await readBridgeHostRequest(expected);
    const response = kind === "approval" ? { kind, approved: true } : { kind, denied: true };
    activeTurn = "next";
    expect(await answerBridgeHostRequest(expected, shown!, response)).toBe("unknown");
    expect(calls).toEqual([]);
    activeTurn = "turn";
    expect(await answerBridgeHostRequest(expected, shown!, response)).toBe("delivered");
    expect(calls).toEqual(["right"]);
  });
}

test("a late reply shows the recorded decision and never resubmits it", async () => {
  const { readBridgeHostRequest, answerBridgeHostRequest } = await import("@/lib/bridge/bridge-host-request");
  const shown = await readBridgeHostRequest(target);
  window.api.localMcp!.respondApproval = async () => ({ ok: false, reason: "already-answered" });
  expect(await answerBridgeHostRequest(target, shown!, { kind: "approval", approved: true })).toBe("closed");
  part = { ...approval, state: "output-denied" };
  activeTurn = "another";
  expect(await readBridgeHostRequest(target, true)).toEqual(part);
  expect(await readBridgeHostRequest(target)).toBeNull();
  expect(await answerBridgeHostRequest(target, shown!, { kind: "approval", approved: true })).toBe("unknown");
});

test("cancelling the Bridge project switch during the outgoing save leaves the filesystem on the original project", async () => {
  const app = await store();
  const { workspaceFsAdapter } = await import("@/lib/fs");
  const controller = new AbortController();
  const setRoot = workspaceFsAdapter.setRoot;
  const changes: string[] = [];
  workspaceFsAdapter.setRoot = async ({ rootPath }) => { changes.push(rootPath); };
  try {
    app.setState({ recentRepositories: [], flushActiveWorkspaceSnapshot: async () => { controller.abort(); } } as never);
    await expect(app.getState().openRepository({ repositoryPath: "/tmp/destination", stayOnSurface: controller.signal })).rejects.toThrow();
    expect(app.getState().repositoryPath).toBe("/tmp/current-project");
    expect(changes).toEqual([]);
  } finally {
    workspaceFsAdapter.setRoot = setRoot;
  }
});

test("a failed host read cannot cache an old unfinished turn and block the next resume", async () => {
  const { loadBridgeTask } = await import("@/lib/bridge/interaction-load");
  const app = await store();
  const expected = { ...target, repositoryPath: "/tmp/current-project" };
  const task = { id: "task", title: "Resume me", provider: "codex" };
  app.setState({ workspaces: [{ id: "other", name: "Other" }],
    usageLimitPauseByTask: { task: { workspaceId: "other", stoppedTurn: true, providerId: "codex", resetsAt: null, pausedAt: 1 } } } as never);
  const reads = {
    loadWorkspaceShell: async () => ({ tasks: [task], activeTaskId: "task" }),
    loadTaskMessagesPage: async () => ({ messages: [], totalCount: 0 }),
    listActiveWorkspaceTurns: async () => [{ taskId: "task", id: "old", createdAt: "2026-01-01T00:00:00Z" }],
  } as never;
  const provider = window.api!.provider!;
  provider.listLiveTurns = async () => { throw new Error("Host offline"); };
  await expect(loadBridgeTask(expected, reads)).rejects.toThrow();
  expect(app.getState().workspaceRuntimeCacheById.other).toBeUndefined();
  expect(app.getState().usageLimitPauseByTask.task).toBeDefined();
  provider.listLiveTurns = async () => ({ ok: true, hostStartedAt: Date.now(), turns: [] });
  await loadBridgeTask(expected, reads);
  expect(app.getState().workspaceRuntimeCacheById.other?.activeTurnIdsByTask.task).toBeUndefined();
  expect(app.getState().workspaceRuntimeCacheById.other?.messagesByTask.task).toEqual([]);
});
