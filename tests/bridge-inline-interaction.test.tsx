import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildShortQuestionAnswers,
  classifyBridgeInlineInteraction,
} from "@/lib/bridge/inline-interaction";
import { describeBridgeRowKeys, resolveBridgeRowKey } from "@/components/layout/BridgeRowInlineAnswer";
import type { TaskMessagesPage, WorkspaceShell } from "@/lib/db/workspaces.db";
import type { PersistedTurnSummary } from "@/lib/db/turns.db";
import { createEmptyWorkspaceState } from "@/store/workspace-session-state";
import type {
  ApprovalPart,
  ChatMessage,
  Task,
  UserInputPart,
  UserInputQuestion,
} from "@/types/chat";

// Three workspaces of one repository: the open one, one another surface has
// already cached, and one nobody has opened since the app started.
const REPOSITORY_PATH = "/tmp/bridge-inline-project";
const NOW = "2026-10-22T00:00:00.000Z";

const approval = (requestId: string, state: ApprovalPart["state"] = "approval-requested"): ApprovalPart => ({
  type: "approval", requestId, toolName: "Bash", description: "Run the focused tests", input: "bun test tests/bridge", state,
});
const question = (overrides: Partial<UserInputQuestion> = {}): UserInputQuestion => ({
  question: "Which environment should this deploy to?", header: "Env",
  options: [{ label: "Staging", description: "Safe" }, { label: "Production" }], ...overrides,
});
const userInput = (requestId: string, questions: UserInputQuestion[], state: UserInputPart["state"] = "input-requested"): UserInputPart => ({
  type: "user_input", requestId, toolName: "AskUserQuestion", questions, state,
});
const message = (id: string, part: ApprovalPart | UserInputPart, turnId: string): ChatMessage => ({
  id, role: "assistant", model: "gpt-5.5", providerId: "codex", content: "", turnId, parts: [part],
});
const task = (id: string, title: string): Task => ({ id, title, provider: "codex", updatedAt: NOW, unread: false });

const originalWindow = globalThis.window;
const providerApprovals: Array<Record<string, unknown>> = [];
const providerAnswers: Array<Record<string, unknown>> = [];

async function store() {
  return (await import("@/store/app.store")).useAppStore;
}

async function flush() {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
}

beforeEach(async () => {
  providerApprovals.length = 0;
  providerAnswers.length = 0;
  globalThis.window = {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: (callback: () => void) => globalThis.setTimeout(callback, 0),
    api: {
      provider: {
        respondApproval: async (args: Record<string, unknown>) => { providerApprovals.push(args); return { ok: true }; },
        respondUserInput: async (args: Record<string, unknown>) => { providerAnswers.push(args); return { ok: true }; },
      },
    },
  } as unknown as Window & typeof globalThis;
  const useAppStore = await store();
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    repositoryPath: REPOSITORY_PATH,
    activeWorkspaceId: "ws-open",
    activeTaskId: "task-open",
    workspaces: [
      { id: "ws-open", name: "open", updatedAt: NOW },
      { id: "ws-cached", name: "cached", updatedAt: NOW },
      { id: "ws-cold", name: "cold", updatedAt: NOW },
    ],
    tasks: [task("task-open", "Open task")],
    messagesByTask: { "task-open": [message("m-open", approval("approval-open"), "turn-open")] },
    activeTurnIdsByTask: { "task-open": "turn-open" },
    taskWorkspaceIdById: { "task-open": "ws-open", "task-cached": "ws-cached", "task-cold": "ws-cold" },
    workspaceRuntimeCacheById: {
      "ws-cached": {
        ...createEmptyWorkspaceState(),
        nativeSessionReadyByTask: {},
        tasks: [task("task-cached", "Cached task")],
        activeTaskId: "task-cached",
        messagesByTask: {
          "task-cached": [
            message("m-approval", approval("approval-cached"), "turn-cached"),
            message("m-question", userInput("question-cached", [question()]), "turn-cached"),
          ],
        },
        activeTurnIdsByTask: { "task-cached": "turn-cached" },
      },
    },
  });
});

afterEach(async () => {
  const useAppStore = await store();
  useAppStore.setState(useAppStore.getInitialState(), true);
  globalThis.window = originalWindow;
});

const cachedApproval = {
  repositoryPath: REPOSITORY_PATH, workspaceId: "ws-cached", taskId: "task-cached", turnId: "turn-cached",
  kind: "approval" as const, requestId: "approval-cached", messageId: "m-approval",
};

describe("which requests a Bridge row answers itself", () => {
  test("a row offers Allow once only when it can show the whole request", () => {
    const bash = (command: string, extra: Partial<ApprovalPart> = {}): ApprovalPart => ({
      ...approval("fit"), description: "Run a command", input: JSON.stringify({ command }), ...extra,
    });
    const summary = (part: ApprovalPart) => {
      const inline = classifyBridgeInlineInteraction(part);
      return inline.kind === "approval" ? inline.summary : "not-approval";
    };
    expect(summary(bash("bun test"))).toBe("Run a command · bun test");
    expect(summary(bash("bun test", { description: "bun test" }))).toBe("bun test");
    expect(summary(bash("git status", { input: JSON.stringify({ command: ["git", "status"] }) }))).toBe("Run a command · git status");
    // A plain-text input is not a command the row could parse; the summary is the description.
    expect(summary(approval("plain"))).toBe("Run the focused tests");
    expect(summary(bash(`rm -rf build && ${"x".repeat(120)}`))).toBeNull();
    expect(summary(bash("set -e\nbun test"))).toBeNull();
    expect(summary(bash("curl example.com", { risk: "network-access" }))).toBeNull();
    expect(summary(bash("bun test", { description: "Edit\nseveral files" }))).toBeNull();
    expect(summary(bash("bun test", { description: "d".repeat(161) }))).toBeNull();
    expect(summary({ ...approval("empty"), description: " " })).toBeNull();

    const key = (keyName: string) => ({ key: keyName, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false, target: null });
    const hidden = { inline: classifyBridgeInlineInteraction(bash("curl example.com", { risk: "network-access" })), busy: false };
    expect(resolveBridgeRowKey(key("a"), hidden)).toBeNull();
    expect(resolveBridgeRowKey(key("d"), hidden)).toEqual({ kind: "approval", approved: false });
    expect(describeBridgeRowKeys(hidden)).toBe("D");
    expect(describeBridgeRowKeys({ inline: classifyBridgeInlineInteraction(bash("bun test")) })).toMatch(/^(Meta|Control)\+Enter A D$/);
  });

  test("a pending approval is answered in the row", () => {
    expect(classifyBridgeInlineInteraction(approval("a")).kind).toBe("approval");
    expect(classifyBridgeInlineInteraction(approval("a", "approval-responded")).kind).toBe("open");
  });

  test("a short question is one single-select question with two to six options", () => {
    const short = classifyBridgeInlineInteraction(userInput("q", [question()]));
    expect(short.kind).toBe("short-question");
    // Yes/No questions are options too.
    expect(classifyBridgeInlineInteraction(userInput("q", [question({
      inputType: "boolean", options: [{ label: "Yes" }, { label: "No" }] })])).kind).toBe("short-question");
    const six = Array.from({ length: 6 }, (_, index) => ({ label: `Option ${index + 1}` }));
    expect(classifyBridgeInlineInteraction(userInput("q", [question({ options: six })])).kind).toBe("short-question");
  });

  test("long forms, free text, numbers and links open the task instead", () => {
    const open = (questions: UserInputQuestion[]) => classifyBridgeInlineInteraction(userInput("q", questions)).kind;
    expect(open([question(), question({ question: "And the region?" })])).toBe("open");
    expect(open([question({ multiSelect: true })])).toBe("open");
    expect(open([question({ options: [{ label: "Only" }] })])).toBe("open");
    expect(open([question({ options: Array.from({ length: 7 }, (_, index) => ({ label: `O${index}` })) })])).toBe("open");
    for (const inputType of ["text", "number", "integer", "url_notice"] as const) {
      expect(open([question({ inputType })])).toBe("open");
    }
    expect(classifyBridgeInlineInteraction(userInput("q", [question()], "input-responded")).kind).toBe("open");
    expect(classifyBridgeInlineInteraction(null).kind).toBe("open");
  });

  test("only a question that did not pause its turn outlives it", async () => {
    const { bridgeInteractionOutlivesTurn } = await import("@/lib/bridge/interaction-respond");
    expect(bridgeInteractionOutlivesTurn({ ...userInput("q", [question()]), delivery: "async" })).toBe(true);
    expect(bridgeInteractionOutlivesTurn(userInput("q", [question()]))).toBe(false);
    expect(bridgeInteractionOutlivesTurn(approval("a"))).toBe(false);
    expect(bridgeInteractionOutlivesTurn(null)).toBe(false);
  });

  test("a picked option is filed like every other surface files it", () => {
    expect(buildShortQuestionAnswers(question(), { value: "Production" })).toEqual({
      "Which environment should this deploy to?": "Production",
    });
    expect(buildShortQuestionAnswers(question({ key: "env" }), { value: "Staging" })).toEqual({ env: "Staging" });
  });
});

describe("answering from Bridge", () => {
  test("a cached workspace's approval is delivered and recorded in its task without switching", async () => {
    const { respondToBridgeInteraction } = await import("@/lib/bridge/interaction-respond");
    const useAppStore = await store();
    expect(respondToBridgeInteraction(cachedApproval, { kind: "approval", approved: true }).ok).toBe(true);
    await flush();
    expect(providerApprovals).toEqual([{ turnId: "turn-cached", requestId: "approval-cached", approved: true }]);
    const state = useAppStore.getState();
    expect(state.activeWorkspaceId).toBe("ws-open");
    const recorded = state.workspaceRuntimeCacheById["ws-cached"]?.messagesByTask["task-cached"]?.[0]?.parts[0];
    // Exactly what answering in the task records.
    expect(recorded).toMatchObject({ type: "approval", requestId: "approval-cached", state: "approval-responded" });
  });

  test("a second answer while the first is in flight is not sent", async () => {
    const { respondToBridgeInteraction } = await import("@/lib/bridge/interaction-respond");
    const useAppStore = await store();
    expect(respondToBridgeInteraction(cachedApproval, { kind: "approval", approved: true }).ok).toBe(true);
    // The task's own card, the same moment: still pending in state, already in flight.
    useAppStore.getState().resolveApproval({ taskId: "task-cached", messageId: "m-approval", requestId: "approval-cached", approved: false });
    await flush();
    expect(providerApprovals).toHaveLength(1);
    // Once recorded, the request is no longer there to answer.
    const again = respondToBridgeInteraction(cachedApproval, { kind: "approval", approved: true });
    expect(again.ok).toBe(false);
    expect(providerApprovals).toHaveLength(1);
  });

  test("a request answered elsewhere, or from a replaced turn, is refused", async () => {
    const { respondToBridgeInteraction } = await import("@/lib/bridge/interaction-respond");
    const useAppStore = await store();
    const cached = useAppStore.getState().workspaceRuntimeCacheById["ws-cached"]!;
    useAppStore.setState({ workspaceRuntimeCacheById: { "ws-cached": { ...cached,
      messagesByTask: { "task-cached": [message("m-approval", approval("approval-cached", "approval-responded"), "turn-cached")] } } } });
    const answered = respondToBridgeInteraction(cachedApproval, { kind: "approval", approved: true });
    expect(answered).toEqual({ ok: false, reason: "This request was already answered or expired. Review the latest task state." });

    useAppStore.setState({ workspaceRuntimeCacheById: { "ws-cached": { ...cached, activeTurnIdsByTask: { "task-cached": "turn-replaced" } } } });
    const replaced = respondToBridgeInteraction(cachedApproval, { kind: "approval", approved: true });
    expect(replaced).toEqual({ ok: false, reason: "The turn changed before this action was sent. Review the latest task state." });
    expect(providerApprovals).toEqual([]);
  });

  test("a short question is answered with its key and recorded", async () => {
    const { respondToBridgeInteraction } = await import("@/lib/bridge/interaction-respond");
    const useAppStore = await store();
    const result = respondToBridgeInteraction(
      { ...cachedApproval, kind: "user-input", requestId: "question-cached", messageId: "m-question" },
      { kind: "user-input", answers: buildShortQuestionAnswers(question(), { value: "Staging" }) },
    );
    expect(result.ok).toBe(true);
    await flush();
    expect(providerAnswers).toEqual([{ turnId: "turn-cached", requestId: "question-cached",
      answers: { "Which environment should this deploy to?": "Staging" }, denied: undefined }]);
    const recorded = useAppStore.getState().workspaceRuntimeCacheById["ws-cached"]?.messagesByTask["task-cached"]?.[1]?.parts[0];
    expect(recorded).toMatchObject({ state: "input-responded", answers: { "Which environment should this deploy to?": "Staging" } });
  });

  test("a cold workspace's request is loaded on demand, then answered", async () => {
    const { loadBridgeInteraction } = await import("@/lib/bridge/interaction-load");
    const { respondToBridgeInteraction } = await import("@/lib/bridge/interaction-respond");
    const useAppStore = await store();
    const coldTask = task("task-cold", "Cold task");
    const shell: WorkspaceShell = { ...createEmptyWorkspaceState(), activeTaskId: "task-cold", tasks: [coldTask], messageCountByTask: { "task-cold": 1 } };
    const page: TaskMessagesPage = { messages: [message("m-cold", approval("approval-cold"), "turn-cold")], totalCount: 1, limit: 120, offset: 0, hasMoreOlder: false };
    const turns: PersistedTurnSummary[] = [{ id: "turn-cold", workspaceId: "ws-cold", taskId: "task-cold", providerId: "codex", createdAt: NOW, completedAt: null }];
    const identity = { repositoryPath: REPOSITORY_PATH, workspaceId: "ws-cold", taskId: "task-cold", turnId: "turn-cold",
      kind: "approval" as const, requestId: "approval-cold", messageId: "m-cold" };
    expect(respondToBridgeInteraction(identity, { kind: "approval", approved: true }).ok).toBe(false);
    await loadBridgeInteraction(identity, { loadWorkspaceShell: async () => shell, loadTaskMessagesPage: async () => page,
      listActiveWorkspaceTurns: async () => turns });
    expect(useAppStore.getState().activeWorkspaceId).toBe("ws-open");
    expect(respondToBridgeInteraction(identity, { kind: "approval", approved: false }).ok).toBe(true);
    await flush();
    expect(providerApprovals).toEqual([{ turnId: "turn-cold", requestId: "approval-cold", approved: false }]);
  });

  test("another repository's request is not loaded or answered here", async () => {
    const { loadBridgeInteraction } = await import("@/lib/bridge/interaction-load");
    const { respondToBridgeInteraction } = await import("@/lib/bridge/interaction-respond");
    const elsewhere = { ...cachedApproval, repositoryPath: "/tmp/another-project" };
    let read = false;
    await expect(loadBridgeInteraction(elsewhere, {
      loadWorkspaceShell: async () => { read = true; return null; },
      loadTaskMessagesPage: async () => { read = true; throw new Error("unreachable"); },
      listActiveWorkspaceTurns: async () => { read = true; return []; },
    })).rejects.toThrow("This request belongs to another repository. Open the task to answer it.");
    expect(read).toBe(false);
    expect(respondToBridgeInteraction(elsewhere, { kind: "approval", approved: true }).ok).toBe(false);
    expect(providerApprovals).toEqual([]);
  });
});

describe("loading cold requests", () => {
  // One workspace nobody has opened, with two tasks whose turns both run.
  const coldShell = (): WorkspaceShell => ({
    ...createEmptyWorkspaceState(), activeTaskId: "task-cold",
    tasks: [task("task-cold", "Cold task"), task("task-cold-b", "Second cold task")],
    messageCountByTask: { "task-cold": 1, "task-cold-b": 1 },
  });
  const coldTurns: PersistedTurnSummary[] = [
    { id: "turn-cold", workspaceId: "ws-cold", taskId: "task-cold", providerId: "codex", createdAt: NOW, completedAt: null },
    { id: "turn-cold-b", workspaceId: "ws-cold", taskId: "task-cold-b", providerId: "codex", createdAt: NOW, completedAt: null },
  ];
  const pageOf = (messageId: string, requestId: string, turnId: string): TaskMessagesPage => ({
    messages: [message(messageId, approval(requestId), turnId)], totalCount: 1, limit: 120, offset: 0, hasMoreOlder: false,
  });
  const identityOf = (taskId: string, turnId: string, requestId: string, messageId: string) => ({
    repositoryPath: REPOSITORY_PATH, workspaceId: "ws-cold", taskId, turnId, kind: "approval" as const, requestId, messageId,
  });

  test("loading one task's request keeps the workspace's other running turns", async () => {
    const { loadBridgeInteraction } = await import("@/lib/bridge/interaction-load");
    const useAppStore = await store();
    await loadBridgeInteraction(identityOf("task-cold", "turn-cold", "approval-cold", "m-cold"), {
      loadWorkspaceShell: async () => coldShell(),
      loadTaskMessagesPage: async () => pageOf("m-cold", "approval-cold", "turn-cold"),
      listActiveWorkspaceTurns: async () => coldTurns,
    });
    const cached = useAppStore.getState().workspaceRuntimeCacheById["ws-cold"];
    expect(cached?.activeTurnIdsByTask).toEqual({ "task-cold": "turn-cold", "task-cold-b": "turn-cold-b" });
    expect(cached?.messageCountByTask).toMatchObject({ "task-cold": 1, "task-cold-b": 1 });
  });

  test("two reads of one cold workspace at once both land, and both requests can be answered", async () => {
    const { loadBridgeInteraction } = await import("@/lib/bridge/interaction-load");
    const { respondToBridgeInteraction } = await import("@/lib/bridge/interaction-respond");
    const useAppStore = await store();
    let releaseSecond: () => void = () => {};
    const secondPage = new Promise<TaskMessagesPage>((resolve) => {
      releaseSecond = () => resolve(pageOf("m-cold-b", "approval-cold-b", "turn-cold-b"));
    });
    const reads = {
      loadWorkspaceShell: async () => coldShell(),
      loadTaskMessagesPage: async ({ taskId }: { taskId: string }) =>
        taskId === "task-cold" ? pageOf("m-cold", "approval-cold", "turn-cold") : secondPage,
      listActiveWorkspaceTurns: async () => coldTurns,
    } as unknown as import("@/lib/bridge/interaction-load").BridgeInteractionReads;
    const first = identityOf("task-cold", "turn-cold", "approval-cold", "m-cold");
    const second = identityOf("task-cold-b", "turn-cold-b", "approval-cold-b", "m-cold-b");
    // Both start before either lands.
    const loadingSecond = loadBridgeInteraction(second, reads);
    await loadBridgeInteraction(first, reads);
    releaseSecond();
    await loadingSecond;

    const cached = useAppStore.getState().workspaceRuntimeCacheById["ws-cold"];
    expect(cached?.messagesByTask["task-cold"]?.[0]?.id).toBe("m-cold");
    expect(cached?.messagesByTask["task-cold-b"]?.[0]?.id).toBe("m-cold-b");
    expect(respondToBridgeInteraction(first, { kind: "approval", approved: true }).ok).toBe(true);
    expect(respondToBridgeInteraction(second, { kind: "approval", approved: true }).ok).toBe(true);
  });

  test("a provider update for one task survives another task's overlapping load of the workspace", async () => {
    const { loadBridgeInteraction } = await import("@/lib/bridge/interaction-load");
    const useAppStore = await store();
    // A loaded workspace whose two running tasks' messages are not read yet.
    const warmTasks = [task("task-warm-a", "First"), task("task-warm-b", "Second")];
    useAppStore.setState((state) => ({
      workspaces: [...state.workspaces, { id: "ws-warm", name: "warm", updatedAt: NOW }],
      taskWorkspaceIdById: { ...state.taskWorkspaceIdById, "task-warm-a": "ws-warm", "task-warm-b": "ws-warm" },
      workspaceRuntimeCacheById: {
        ...state.workspaceRuntimeCacheById,
        "ws-warm": {
          ...createEmptyWorkspaceState(), nativeSessionReadyByTask: {}, tasks: warmTasks, activeTaskId: "task-warm-a",
          messagesByTask: {}, activeTurnIdsByTask: { "task-warm-a": "turn-warm-a", "task-warm-b": "turn-warm-b" },
        },
      },
    }));
    const shell: WorkspaceShell = { ...createEmptyWorkspaceState(), activeTaskId: "task-warm-a", tasks: warmTasks,
      messageCountByTask: { "task-warm-a": 1, "task-warm-b": 1 } };
    const turns: PersistedTurnSummary[] = [
      { id: "turn-warm-a", workspaceId: "ws-warm", taskId: "task-warm-a", providerId: "codex", createdAt: NOW, completedAt: null },
      { id: "turn-warm-b", workspaceId: "ws-warm", taskId: "task-warm-b", providerId: "codex", createdAt: NOW, completedAt: null },
    ];
    const deferredPage = () => {
      let resolve: (page: TaskMessagesPage) => void = () => {};
      const promise = new Promise<TaskMessagesPage>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const pageA = deferredPage();
    const pageB = deferredPage();
    const reads = {
      loadWorkspaceShell: async () => shell,
      loadTaskMessagesPage: ({ taskId }: { taskId: string }) => (taskId === "task-warm-a" ? pageA.promise : pageB.promise),
      listActiveWorkspaceTurns: async () => turns,
    } as unknown as import("@/lib/bridge/interaction-load").BridgeInteractionReads;
    const identity = (taskId: string, turnId: string, requestId: string, messageId: string) => ({
      repositoryPath: REPOSITORY_PATH, workspaceId: "ws-warm", taskId, turnId, kind: "approval" as const, requestId, messageId,
    });
    const loadingB = loadBridgeInteraction(identity("task-warm-b", "turn-warm-b", "approval-warm-b", "m-warm-b"), reads);
    const loadingA = loadBridgeInteraction(identity("task-warm-a", "turn-warm-a", "approval-warm-a", "m-warm-a"), reads);
    // The provider records the answer to B while both reads are out.
    const answered = message("m-warm-b", approval("approval-warm-b", "approval-responded"), "turn-warm-b");
    useAppStore.setState((state) => {
      const warm = state.workspaceRuntimeCacheById["ws-warm"]!;
      return { workspaceRuntimeCacheById: { ...state.workspaceRuntimeCacheById,
        "ws-warm": { ...warm, messagesByTask: { ...warm.messagesByTask, "task-warm-b": [answered] } } } };
    });
    // A lands first; then B's page, read before the answer, lands late.
    pageA.resolve({ messages: [message("m-warm-a", approval("approval-warm-a"), "turn-warm-a")], totalCount: 1, limit: 120, offset: 0, hasMoreOlder: false });
    await loadingA;
    pageB.resolve({ messages: [message("m-warm-b", approval("approval-warm-b"), "turn-warm-b")], totalCount: 1, limit: 120, offset: 0, hasMoreOlder: false });
    await loadingB;

    const warm = useAppStore.getState().workspaceRuntimeCacheById["ws-warm"];
    const answeredPart = warm?.messagesByTask["task-warm-b"]?.[0]?.parts[0] as ApprovalPart | undefined;
    expect(answeredPart?.state).toBe("approval-responded");
    expect(warm?.messagesByTask["task-warm-a"]?.[0]?.id).toBe("m-warm-a");
  });

  test("a provider update that lands during the read still wins over the stored page", async () => {
    const { loadBridgeInteraction } = await import("@/lib/bridge/interaction-load");
    const useAppStore = await store();
    let releasePage: () => void = () => {};
    const page = new Promise<TaskMessagesPage>((resolve) => {
      releasePage = () => resolve(pageOf("m-cold", "approval-cold", "turn-cold"));
    });
    const loading = loadBridgeInteraction(identityOf("task-cold", "turn-cold", "approval-cold", "m-cold"), {
      loadWorkspaceShell: async () => coldShell(),
      loadTaskMessagesPage: async () => page,
      listActiveWorkspaceTurns: async () => coldTurns,
    });
    // The live session arrives first, with a newer message for the task.
    const live = message("m-live", approval("approval-live"), "turn-cold");
    useAppStore.setState((state) => ({
      workspaceRuntimeCacheById: {
        ...state.workspaceRuntimeCacheById,
        "ws-cold": {
          ...createEmptyWorkspaceState(), nativeSessionReadyByTask: {}, tasks: [task("task-cold", "Cold task")],
          activeTaskId: "task-cold", messagesByTask: { "task-cold": [live] }, activeTurnIdsByTask: { "task-cold": "turn-cold" },
        },
      },
    }));
    releasePage();
    await loading;
    expect(useAppStore.getState().workspaceRuntimeCacheById["ws-cold"]?.messagesByTask["task-cold"]).toEqual([live]);
  });
});

describe("a request older than the loaded messages", () => {
  const filler = (index: number): ChatMessage => ({
    id: `m-filler-${index}`, role: "assistant", model: "gpt-5.5", providerId: "codex", content: `${index}`,
    parts: [{ type: "text", text: `${index}` }],
  });
  const older = message("m-older", userInput("question-older", [question()]), "turn-cached");
  // The full history: the question first, then 9 later messages.
  const history = [older, ...Array.from({ length: 9 }, (_, index) => filler(index))];
  const identity = { ...cachedApproval, kind: "user-input" as const, requestId: "question-older", messageId: "m-older" };

  async function cacheLatest(count: number) {
    const useAppStore = await store();
    const cached = useAppStore.getState().workspaceRuntimeCacheById["ws-cached"]!;
    useAppStore.setState({ workspaceRuntimeCacheById: { "ws-cached": { ...cached,
      messagesByTask: { "task-cached": history.slice(-count) }, messageCountByTask: { "task-cached": history.length } } } });
    return useAppStore;
  }
  // Prepends the next older page of three, as the store's older-page load does.
  const pageOlder = (useAppStore: Awaited<ReturnType<typeof store>>, calls: string[]) => async (taskId: string) => {
    calls.push(taskId);
    const cached = useAppStore.getState().workspaceRuntimeCacheById["ws-cached"]!;
    const loaded = cached.messagesByTask["task-cached"] ?? [];
    const start = Math.max(history.length - loaded.length - 3, 0);
    useAppStore.setState({ workspaceRuntimeCacheById: { "ws-cached": { ...cached,
      messagesByTask: { "task-cached": [...history.slice(start, history.length - loaded.length), ...loaded] } } } });
  };

  test("the request counts as shown by its message, or by its request id when no message was named", async () => {
    const { isBridgeRequestShown } = await import("@/lib/bridge/interaction-load");
    expect(isBridgeRequestShown(history, identity)).toBe(true);
    expect(isBridgeRequestShown(history.slice(1), identity)).toBe(false);
    expect(isBridgeRequestShown(history, { requestId: "question-older", messageId: null })).toBe(true);
    expect(isBridgeRequestShown(history.slice(1), { requestId: "question-older", messageId: null })).toBe(false);
  });

  test("older pages are read until the request's message is loaded", async () => {
    const { loadBridgeRequestFromOlderMessages } = await import("@/lib/bridge/interaction-load");
    const useAppStore = await cacheLatest(4);
    const calls: string[] = [];
    expect(await loadBridgeRequestFromOlderMessages(identity, pageOlder(useAppStore, calls))).toBe(true);
    expect(calls).toEqual(["task-cached", "task-cached"]);
    expect(useAppStore.getState().workspaceRuntimeCacheById["ws-cached"]?.messagesByTask["task-cached"]?.[0]?.id).toBe("m-older");
  });

  test("with every message loaded, or when a page brings nothing, the search stops", async () => {
    const { loadBridgeRequestFromOlderMessages } = await import("@/lib/bridge/interaction-load");
    const missing = { ...identity, messageId: "m-gone", requestId: "question-gone" };
    const useAppStore = await cacheLatest(history.length);
    const calls: string[] = [];
    expect(await loadBridgeRequestFromOlderMessages(missing, pageOlder(useAppStore, calls))).toBe(false);
    expect(calls).toEqual([]);
    await cacheLatest(4);
    expect(await loadBridgeRequestFromOlderMessages(identity, async () => {})).toBe(false);
  });
});

describe("the Bridge row", () => {
  type Interaction = import("@/components/layout/useBridgeRowInteraction").BridgeRowInteraction;
  function interaction(overrides: Partial<Interaction>): Interaction {
    return {
      identity: { ...cachedApproval }, inline: { kind: "open" }, pending: false, otherRepository: false,
      settled: false, loading: false, error: null, busy: false, managed: false,
      ensureLoaded: () => {}, respond: () => ({ ok: true }), ...overrides,
    };
  }
  async function renderAnswer(value: Interaction) {
    const { BridgeRowInlineAnswer } = await import("@/components/layout/BridgeRowInlineAnswer");
    return renderToStaticMarkup(createElement(BridgeRowInlineAnswer, { interaction: value, onAnswer: () => {} }));
  }

  test("an approval is answered on the row's line with Allow and Deny and A / D", async () => {
    const { describeBridgeRowKeys } = await import("@/components/layout/BridgeRowInlineAnswer");
    const value = interaction({ inline: classifyBridgeInlineInteraction(approval("approval-cached")), pending: true });
    const html = await renderAnswer(value);
    expect(html).toContain('data-bridge-inline-answer="approval"');
    expect(html).toMatch(/aria-keyshortcuts="(Meta|Control)\+Enter A"[^>]*aria-label="Allow Bash once"/);
    expect(html).toMatch(/aria-keyshortcuts="D"[^>]*aria-label="Deny Bash"|aria-label="Deny Bash"[^>]*aria-keyshortcuts="D"/);
    expect(html).toContain(">Allow<");
    expect(html).toContain(">Deny<");
    expect(describeBridgeRowKeys(value)).toMatch(/^(Meta|Control)\+Enter A D$/);
    // A standing grant is decided in the task's controls, never from the row.
    expect(html).not.toContain("Always allow");
    const busy = await renderAnswer({ ...value, busy: true });
    expect(busy).not.toContain(">Allow<");
    expect(busy).toContain("Sending the answer…");
    // The guard passed with the request still pending: the row says so and
    // offers the answers again.
    const unconfirmed = await renderAnswer({ ...value, unconfirmed: true });
    expect(unconfirmed).toContain(">Allow<");
    expect(unconfirmed).toContain("Couldn&#x27;t confirm delivery.");
    expect(await renderAnswer({ ...value, unconfirmed: true, busy: true })).not.toContain("Couldn&#x27;t confirm delivery.");
  });

  test("a short question offers its options with their number keys", async () => {
    const { describeBridgeRowKeys } = await import("@/components/layout/BridgeRowInlineAnswer");
    const value = interaction({ inline: classifyBridgeInlineInteraction(userInput("question-cached", [question()])), pending: true });
    const html = await renderAnswer(value);
    expect(html).toContain('data-bridge-inline-answer="short-question"');
    expect(html).toContain("Which environment should this deploy to?");
    expect(html).toMatch(/aria-keyshortcuts="1"[^>]*>[\s\S]*?Staging/);
    expect(html).toMatch(/aria-keyshortcuts="2"[^>]*>[\s\S]*?Production/);
    expect(describeBridgeRowKeys(value)).toBe("1 2");
    expect(await renderAnswer({ ...value, busy: true })).toContain("Sending the answer…");
  });

  test("a long form, another repository, a cold load and a settled request say why there are no answers", async () => {
    const { describeBridgeRowKeys } = await import("@/components/layout/BridgeRowInlineAnswer");
    const longForm = interaction({
      inline: classifyBridgeInlineInteraction(userInput("q", [question(), question({ question: "And the region?" })])),
      pending: true,
    });
    expect(await renderAnswer(longForm)).toContain("Answer this in the task.");
    expect(describeBridgeRowKeys(longForm)).toBeUndefined();
    expect(await renderAnswer(interaction({ settled: true }))).toContain("This request was answered or expired.");
    expect(await renderAnswer(interaction({ loading: true }))).toContain("Loading request…");
    expect(await renderAnswer(interaction({ otherRepository: true }))).toContain(
      "This request belongs to another repository. Open the task to answer it.");
    expect(await renderAnswer(interaction({ error: "This task is no longer available." }))).toContain('role="alert"');
    // A cold row before it is focused draws nothing extra.
    expect(await renderAnswer(interaction({}))).toBe("");
  });

  test("every task row offers Open, beside its other actions", async () => {
    const { BridgeAttentionInbox } = await import("@/components/layout/BridgeAttentionInbox");
    const html = renderToStaticMarkup(createElement(BridgeAttentionInbox, {
      items: [{ id: "interaction:approval:ws-cached:task-cached:approval-cached", kind: "approval", priority: 1,
        repositoryPath: REPOSITORY_PATH, repositoryName: "project", workspaceId: "ws-cached", workspaceName: "cached",
        taskId: "task-cached", taskTitle: "Cached task", turnId: "turn-cached", requestId: "approval-cached",
        messageId: "m-approval", createdAt: NOW, source: "live" }],
      selectedAttentionId: null, busyAttentionId: null, onOpen: () => {}, onOpenTask: () => {},
      onMarkRead: () => {}, onDismiss: () => {}, onSnooze: () => {}, onOpenPr: () => {}, onClearReview: () => {},
      onRestoreSnoozed: () => {}, onClearSelection: () => {},
    }));
    expect(html).toContain('aria-label="Open Cached task in cached"');
  });
});

describe("row keys", () => {
  test("A, D and 1–9 answer only unmodified, fresh key presses outside fields", async () => {
    const { resolveBridgeRowKey } = await import("@/components/layout/BridgeRowInlineAnswer");
    const approvalRow = { inline: classifyBridgeInlineInteraction(approval("a")), busy: false };
    const questionRow = { inline: classifyBridgeInlineInteraction(userInput("q", [question()])), busy: false };
    const press = (key: string, extra: Record<string, unknown> = {}) => ({
      key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, target: null, ...extra,
    });
    expect(resolveBridgeRowKey(press("a"), approvalRow)).toEqual({ kind: "approval", approved: true, scope: "once" });
    expect(resolveBridgeRowKey(press("d"), approvalRow)).toEqual({ kind: "approval", approved: false });
    expect(resolveBridgeRowKey(press("2"), questionRow)).toEqual({
      kind: "user-input", answers: { "Which environment should this deploy to?": "Production" } });
    expect(resolveBridgeRowKey(press("3"), questionRow)).toBeNull();
    expect(resolveBridgeRowKey(press("1"), approvalRow)).toBeNull();
    for (const extra of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }]) {
      expect(resolveBridgeRowKey(press("a", extra), approvalRow)).toBeNull();
    }
    // Cmd/Ctrl+Enter allows once, as on every approval surface; never a plain
    // Enter (it opens the row), a held key or a short question's row.
    for (const extra of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(resolveBridgeRowKey(press("Enter", extra), approvalRow)).toEqual({ kind: "approval", approved: true, scope: "once" });
      expect(resolveBridgeRowKey(press("Enter", extra), questionRow)).toBeNull();
    }
    expect(resolveBridgeRowKey(press("Enter"), approvalRow)).toBeNull();
    expect(resolveBridgeRowKey(press("Enter", { metaKey: true, repeat: true }), approvalRow)).toBeNull();
    expect(resolveBridgeRowKey(press("Enter", { metaKey: true, shiftKey: true }), approvalRow)).toBeNull();
    expect(resolveBridgeRowKey(press("Enter", { metaKey: true }), { ...approvalRow, busy: true })).toBeNull();
    expect(resolveBridgeRowKey(press("a"), { ...approvalRow, busy: true })).toBeNull();
  });

  test("the bell reads A and D on an approval row with the same guards", async () => {
    const { resolveApprovalRowKey } = await import("@/components/layout/BridgeRowInlineAnswer");
    const press = (key: string, extra: Record<string, unknown> = {}) => ({
      key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, target: null, ...extra,
    });
    expect(resolveApprovalRowKey(press("a"))).toBe(true);
    expect(resolveApprovalRowKey(press("A"))).toBe(true);
    expect(resolveApprovalRowKey(press("d"))).toBe(false);
    expect(resolveApprovalRowKey(press("1"))).toBeNull();
    for (const extra of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }]) {
      expect(resolveApprovalRowKey(press("a", extra))).toBeNull();
    }
    expect(resolveApprovalRowKey(press("a", { target: { tagName: "TEXTAREA" } }))).toBeNull();
    expect(resolveApprovalRowKey(press("Enter", { metaKey: true }))).toBe(true);
    expect(resolveApprovalRowKey(press("Enter", { ctrlKey: true }))).toBe(true);
    expect(resolveApprovalRowKey(press("Enter"))).toBeNull();
    expect(resolveApprovalRowKey(press("Enter", { metaKey: true, target: { tagName: "TEXTAREA" } }))).toBeNull();
  });

  test("Bridge rows and the bell draw the same Allow and Deny with their key hints", async () => {
    const { ApprovalRowButtons } = await import("@/components/layout/BridgeRowInlineAnswer");
    const html = renderToStaticMarkup(createElement(ApprovalRowButtons, {
      allowLabel: "Allow the request in Ship once", denyLabel: "Deny the request in Ship",
      onAllow: () => {}, onDeny: () => {},
    }));
    expect(html).toMatch(/aria-keyshortcuts="(Meta|Control)\+Enter A"[^>]*aria-label="Allow the request in Ship once"/);
    expect(html).toMatch(/aria-keyshortcuts="D"[^>]*aria-label="Deny the request in Ship"/);
    expect(html).toMatch(/>A<\/kbd><span[^>]*>Allow</);
    expect(html).toMatch(/>D<\/kbd><span[^>]*>Deny</);
    expect(html).not.toContain("Allow once");
  });
});
