import { afterEach, expect, test } from "bun:test";
import { buildProviderTurnPromptWithHistoryReplay } from "@/lib/providers/provider-request-translators";
import { buildMessageId } from "@/lib/session/message-id";
import type { CanonicalConversationRequest } from "@/lib/providers/provider.types";
import type { ChatMessage } from "@/types/chat";
import { measureTurnRequest } from "../electron/providers/turn-request-measurement";

const originalWindow = globalThis.window;
afterEach(() => { globalThis.window = originalWindow; });

test.each([
  { label: "includes the unloaded messages after the resume cursor", count: 50, padding: 0, first: 3, deleted: false },
  { label: "counts budget omissions across the unloaded and loaded messages", count: 50, padding: 800, first: 3, deleted: false },
  { label: "uses only the original window if the cursor was deleted", count: 50, padding: 0, first: 26, deleted: true },
  { label: "caps backfill at the latest 500 messages when the cursor is older", count: 550, padding: 0, first: 50, deleted: false },
  { label: "backfills a previously used session's cursor", count: 50, padding: 0, first: 3, deleted: true, alternate: true },
])("sending after a task opens $label", async ({ count, padding, first, deleted, alternate }) => {
  const workspaceId = "history-window-workspace";
  const taskId = "history-window-task";
  const durable: ChatMessage[] = Array.from({ length: count }, (_, index) => ({
    id: buildMessageId({ taskId, count: index, turnId: `original-${Math.floor(index / 2)}` }),
    role: index % 2 ? "assistant" : "user",
    model: "test",
    providerId: index < 4 ? (index % 2 ? "codex" : "user") : (index % 2 ? "claude-code" : "user"),
    content: `Transcript message [${index}].${"x".repeat(padding)}`,
    parts: [],
  }));
  const cursor = deleted ? "deleted-message" : durable[3]!.id;
  const requests: CanonicalConversationRequest[] = [];
  globalThis.window = {
    innerHeight: 720,
    localStorage: { getItem: () => null, setItem: () => undefined },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    api: {
      persistence: {
        listWorkspaces: async () => [],
        loadWorkspace: async () => null,
        upsertWorkspace: async () => ({ ok: true }),
        loadTaskMessages: async ({ limit, offset = 0, messageId }: { limit: number; offset?: number; messageId?: string }) => {
          const anchor = durable.findIndex((message) => message.id === messageId);
          const resolvedOffset = anchor < 0 ? offset : Math.max(0, durable.length - anchor - 1 - Math.floor(limit / 2));
          const end = Math.max(0, durable.length - resolvedOffset);
          return {
            ok: true,
            page: {
              messages: durable.slice(Math.max(0, end - limit), end), limit, offset: resolvedOffset,
              totalCount: durable.length, hasMoreOlder: end > limit,
            },
          };
        },
      },
      provider: {
        startPushTurn: async ({ conversation }: { conversation: CanonicalConversationRequest }) => {
          requests.push(conversation);
          return { ok: true, streamId: "history-window-stream", turnId: "history-window-turn" };
        },
        subscribeStreamEvents: () => () => undefined,
      },
    },
  } as unknown as typeof globalThis.window;

  const { useAppStore } = await import("@/store/app.store");
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    hasHydratedWorkspaces: true,
    activeWorkspaceId: workspaceId,
    activeTaskId: taskId,
    repositoryPath: "/tmp/stave-project",
    workspacePathById: { [workspaceId]: "/tmp/stave-project" },
    workspaceDefaultById: { [workspaceId]: true },
    taskWorkspaceIdById: { [taskId]: workspaceId },
    tasks: [{ id: taskId, title: "Existing task", provider: "claude-code", updatedAt: "2026-04-09T00:00:00.000Z", unread: false, archivedAt: null }],
    providerSessionByTask: {
      [taskId]: { codex: {
        nativeSessionId: alternate ? "latest-codex-thread" : "earlier-codex-thread",
        syncedThroughMessageId: cursor,
        ...(alternate ? { syncedThroughMessageIdBySession: { "earlier-codex-thread": durable[3]!.id } } : {}),
      } },
    },
  });

  const { createTaskMessagePageLoader } = await import("@/store/task-message-page-loader");
  const load = createTaskMessagePageLoader({
    get: useAppStore.getState,
    set: useAppStore.setState,
    attentionSync: { syncTaskInteractions: () => undefined } as Parameters<typeof createTaskMessagePageLoader>[0]["attentionSync"],
  });
  expect(await load({ workspaceId, taskId, mode: "latest" })).toBe("loaded");
  expect(useAppStore.getState().messagesByTask[taskId]?.map((message) => message.id)).toEqual(durable.slice(-24).map((message) => message.id));
  expect(await useAppStore.getState().sendUserMessage({ taskId, providerOverride: "codex", content: "Continue.", turnOrigin: "conversation" })).toMatchObject({ status: "started" });
  expect(requests).toHaveLength(1);

  const request = requests[0]!;
  expect(request.resume?.syncedThroughMessageId).toBe(cursor);
  const { prompt, historyReplay } = buildProviderTurnPromptWithHistoryReplay({
    providerId: "codex", conversation: request, prompt: "Continue.", activeResumeSessionId: "earlier-codex-thread",
  });
  if (count === 50 && padding === 0 && !deleted) expect(historyReplay.replayedHistoryChars).toBe(1534);
  expect(request.history.map((message) => message.messageId)).toEqual(durable.slice(first).map((message) => message.id));
  expect(useAppStore.getState().messagesByTask[taskId]?.map((message) => message.id)).not.toContain(durable[4]!.id);
  expect(prompt).not.toContain("Transcript message [3].");
  if (padding) {
    expect(measureTurnRequest({ resumed: true, historyReplay })).toEqual({
      nativeSession: "resumed", replayedHistoryChars: 11_999, omittedHistoryMessages: 31,
    });
    expect(prompt).toContain("Transcript message [4].");
  } else if (count === 50) {
    const start = deleted && !alternate ? 26 : 4;
    for (const message of durable.slice(start)) expect(prompt.split(message.content)).toHaveLength(2);
    expect(historyReplay.omittedHistoryMessages).toBe(0);
  }
  expect(prompt).toContain(`Transcript message [${count - 1}].`);

  if (alternate) {
    const originalSession = buildProviderTurnPromptWithHistoryReplay({
      providerId: "codex", conversation: request, prompt: "Continue.", activeResumeSessionId: "latest-codex-thread",
    });
    expect(originalSession.prompt).toContain(durable[26]!.content);
    expect(originalSession.prompt).not.toContain(durable[4]!.content);
  }

  const fresh = buildProviderTurnPromptWithHistoryReplay({
    providerId: "codex", conversation: request, prompt: "Continue.", activeResumeSessionId: null,
  });
  const originalWindow = buildProviderTurnPromptWithHistoryReplay({
    providerId: "codex", conversation: { ...request, history: request.history.slice(-24), resume: { nativeSessionId: "earlier-codex-thread", syncedThroughMessageId: cursor } },
    prompt: "Continue.", activeResumeSessionId: null,
  });
  expect(fresh).toEqual(originalWindow);
});
