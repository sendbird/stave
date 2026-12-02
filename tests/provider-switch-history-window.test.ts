import { afterEach, expect, test } from "bun:test";
import { buildProviderTurnPromptWithHistoryReplay } from "@/lib/providers/provider-request-translators";
import { buildMessageId } from "@/lib/session/message-id";
import type { ProviderTurnRequest } from "@/lib/providers/provider.types";
import { compactProviderTurnRequestForTransport, HOST_SERVICE_PROVIDER_REQUEST_SOFT_MAX_BYTES } from "@/lib/providers/transport-bounds";
import { setMcpAppModelContext, takeMcpAppModelContextParts } from "@/lib/mcp-app/mcp-app-model-context";
import { projectReplayTextMessage, type TaskMessagePageQuery } from "@/lib/db/task-message-page";
import { loadResumeHistory } from "@/lib/providers/resume-history";
import { loadTaskMessagesPage } from "@/lib/db/workspaces.db";
import { buildCanonicalConversationRequest } from "@/lib/providers/canonical-request";
import type { ChatMessage } from "@/types/chat";


const originalWindow = globalThis.window;
afterEach(() => { globalThis.window = originalWindow; });

type Scenario = {
  label: string;
  count: number;
  cursorIndex?: number;
  previousSession?: boolean;
  padding?: number;
  large?: boolean;
  toolOutputSize?: number;
  loaderOnly?: boolean;
  emptyContent?: boolean;
  failure?: "throw" | "disjoint" | "deleted";
  refresh?: boolean;
  concurrentTurn?: boolean;
  rows: number;
  prefix: number;
};

test.each<Scenario>([
  { label: "skips reads for a previous cursor outside the window", count: 50, cursorIndex: 49, previousSession: true, rows: 0, prefix: 0 },
  { label: "skips reads when the window fills the replay budget", count: 50, padding: 800, rows: 0, prefix: 0 },
  { label: "replays a small gap exactly once", count: 50, rows: 26, prefix: 23 },
  { label: "replays a 22-message gap with large tool outputs", count: 50, loaderOnly: true, toolOutputSize: 200_000, rows: 26, prefix: 23 },
  { label: "scans through an empty-content row with large tool output", count: 50, loaderOnly: true, toolOutputSize: 200_000, emptyContent: true, rows: 26, prefix: 23 },
  { label: "bounds a large gap and preserves the input and file attachment", count: 600, large: true, rows: 77, prefix: 72 },
  { label: "preserves the input and file attachment across a gap with large tool outputs", count: 600, large: true, toolOutputSize: 200_000, rows: 77, prefix: 72 },
  { label: "uses the window if the cursor was deleted", count: 50, failure: "deleted", rows: 29, prefix: 0 },
  { label: "uses the window after a failed read", count: 50, failure: "throw", rows: 0, prefix: 0 },
  { label: "uses the window after a nonjoining page", count: 50, failure: "disjoint", rows: 26, prefix: 0 },
  { label: "keeps one-shot context after an equivalent state refresh", count: 50, refresh: true, rows: 26, prefix: 23 },
  { label: "keeps one-shot context when a concurrent turn takes the task", count: 50, concurrentTurn: true, rows: 26, prefix: 23 },
])("sending after a task opens $label", async ({
  count, padding = 0, cursorIndex = 3, previousSession, large, toolOutputSize = large ? 3_000 : 0, loaderOnly, emptyContent, failure, refresh, concurrentTurn, rows, prefix,
}) => {
  const workspaceId = "history-window-workspace";
  const taskId = "history-window-task";
  const durable: ChatMessage[] = Array.from({ length: count }, (_, index) => ({
    id: buildMessageId({ taskId, count: index, turnId: `original-${Math.floor(index / 2)}` }),
    role: index % 2 ? "assistant" : "user",
    model: "test",
    providerId: index < 4 ? (index % 2 ? "codex" : "user") : (index % 2 ? "claude-code" : "user"),
    content: emptyContent && index === 15 ? "" : `Transcript message [${index}].${"x".repeat(padding)}`,
    parts: toolOutputSize && index % 2
      ? [{
          type: "tool_use", toolName: "read", input: "{}", state: "output-available",
          // The transport fixture targets large outputs in the unloaded gap.
          output: "t".repeat(large && index >= count - 24 ? 3_000 : toolOutputSize),
        }]
      : [],
  }));
  const cursor = failure === "deleted" ? "deleted-message" : durable[cursorIndex]!.id;
  const requests: Array<ProviderTurnRequest & { providerId: "codex" }> = [];
  const input = large ? "u".repeat(40_000) : "Continue.";
  const file = large ? "f".repeat(150_000) : "";
  let reads = 0;
  let rowsRead = 0;
  let storageBytes = 0;
  let requestedRows = 0;
  let onBackfillStart: (() => void) | undefined;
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
        loadTaskMessages: async ({ limit = 120, offset = 0, messageId, projection }: TaskMessagePageQuery) => {
          const isBackfill = Boolean(messageId || offset);
          if (isBackfill) {
            reads++;
            requestedRows += limit;
            onBackfillStart?.();
            if (failure === "throw") throw new Error("Supplementary read failed");
          }
          const anchor = durable.findIndex((message) => message.id === messageId);
          const resolvedOffset = anchor < 0 ? offset : Math.max(0, durable.length - anchor - 1 - Math.floor(limit / 2));
          const end = Math.max(0, durable.length - resolvedOffset);
          const page = durable.slice(Math.max(0, end - limit), end);
          const messages = projection === "replay-text" ? page.map(projectReplayTextMessage) : page;
          expect(projection).toBe(isBackfill ? "replay-text" : undefined);
          if (isBackfill) {
            rowsRead += messages.length;
            storageBytes += new TextEncoder().encode(JSON.stringify({ messages, limit, offset: resolvedOffset, totalCount: durable.length, hasMoreOlder: end > messages.length })).length;
          }
          if (failure === "disjoint" && offset) messages[messages.length - 1] = durable.at(-1)!;
          return {
            ok: true,
            page: { messages, limit, offset: resolvedOffset, totalCount: durable.length, hasMoreOlder: end > messages.length },
          };
        },
      },
      provider: {
        startPushTurn: async (request: ProviderTurnRequest & { providerId: "codex" }) => {
          requests.push(request);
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
        nativeSessionId: "stored-codex-thread",
        syncedThroughMessageId: cursor,
        ...(previousSession ? { syncedThroughMessageIdBySession: { "earlier-codex-thread": durable[3]!.id } } : {}),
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
  const queuedTurnId = concurrentTurn ? "queued-send" : undefined;
  if (queuedTurnId) {
    useAppStore.getState().updatePromptDraft({
      taskId,
      patch: { queuedTurns: [{
        id: queuedTurnId, queuedAt: "2026-04-09T00:00:00.000Z", content: input,
        attachedFilePaths: [], attachments: [],
      }] },
    });
  }
  if (refresh || concurrentTurn) {
    setMcpAppModelContext({ taskId, viewId: "view", server: "server", tool: "tool", text: "One-shot context." });
    onBackfillStart = () => {
      onBackfillStart = undefined;
      useAppStore.setState((state) => concurrentTurn ? {
        activeTurnIdsByTask: { [taskId]: "other-turn" },
      } : {
        providerSessionByTask: { [taskId]: { ...state.providerSessionByTask[taskId] } },
        messagesByTask: { [taskId]: state.messagesByTask[taskId]!.map((message) => ({ ...message })) },
      });
    };
  }
  if (loaderOnly) {
    const nativeSessionId = "stored-codex-thread";
    const history = useAppStore.getState().messagesByTask[taskId]!;
    const resumed = await loadResumeHistory({
      history,
      messageCount: count,
      session: { nativeSessionId, syncedThroughMessageId: cursor },
      readPage: (query) => loadTaskMessagesPage({ ...query, workspaceId, taskId }),
    });
    const { prompt, historyReplay } = buildProviderTurnPromptWithHistoryReplay({
      providerId: "codex", prompt: input, activeResumeSessionId: nativeSessionId,
      conversation: buildCanonicalConversationRequest({
        ...resumed, history: resumed?.history ?? history,
        providerId: "codex", userInput: input, nativeSessionId, syncedThroughMessageId: cursor,
      }),
    });
    expect(rowsRead).toBe(rows);
    expect(storageBytes).toBeLessThan(4_000);
    expect(resumed?.historyPrefixLength).toBe(prefix);
    expect(historyReplay.replayedHistoryChars).toBe(emptyContent ? 1510 : 1534);
    expect(resumed?.history.map((message) => message.id)).toEqual(durable.slice(3).map((message) => message.id));
    for (const message of durable.slice(4)) {
      if (message.content) expect(prompt.split(message.content)).toHaveLength(2);
    }
    expect(prompt).not.toContain(durable[3]!.content);
    if (emptyContent) {
      expect(resumed?.history.find((message) => message.id === durable[15]!.id)).toMatchObject({ content: "", parts: [] });
      expect(prompt).not.toContain("tttttttttt");
    }
    return;
  }

  const result = await useAppStore.getState().sendUserMessage({
    taskId, providerOverride: "codex", content: input, turnOrigin: "conversation", queuedTurnId,
    ...(large ? { fileContexts: [{ filePath: "notes.txt", content: file, language: "text" }] } : {}),
  });
  if (concurrentTurn) {
    expect(result).toMatchObject({ status: "blocked" });
    expect(takeMcpAppModelContextParts(taskId)[0]?.content).toContain("One-shot context.");
    expect(useAppStore.getState().promptDraftByTask[taskId]?.queuedTurns?.map((turn) => turn.id)).toEqual([queuedTurnId]);
    expect(requests).toHaveLength(0);
    return;
  }

  expect(result).toMatchObject({ status: "started" });
  expect(requests).toHaveLength(1);
  const sent = requests[0]!;
  const request = sent.conversation!;
  const method = "provider.start-push-turn";
  const compacted = compactProviderTurnRequestForTransport({ method, request: sent });
  const measure = (params: typeof sent) =>
    new TextEncoder().encode(JSON.stringify({ type: "request", id: 1, method, params })).length + 1;
  const requestBytes = measure(sent);
  const replay = (conversation: typeof request, activeResumeSessionId: string | null = "stored-codex-thread") =>
    buildProviderTurnPromptWithHistoryReplay({ providerId: "codex", conversation, prompt: input, activeResumeSessionId });
  const originalWindow = { ...request, history: request.history.slice(-24), resume: { nativeSessionId: "stored-codex-thread", syncedThroughMessageId: cursor } };
  const { prompt, historyReplay } = replay(request);
  const attachment = compacted.conversation?.contextParts.find((part) => part.type === "file_context");
  expect(rowsRead).toBe(rows);
  if (rows === 0 && failure !== "throw") expect(reads).toBe(0);
  if (failure === "throw") expect(reads).toBe(1);
  expect(request.resume?.historyPrefixLength ?? 0).toBe(refresh ? 0 : prefix);
  expect(request.resume?.syncedThroughMessageId).toBe(cursor);
  expect(replay(request, null)).toEqual(replay(originalWindow, null));
  expect(useAppStore.getState().messagesByTask[taskId]?.map((message) => message.id)).not.toContain(durable[4]!.id);

  if (previousSession) {
    expect(historyReplay.replayedHistoryChars).toBe(0);
    expect(replay(request, "earlier-codex-thread").historyReplay).toEqual(replay(originalWindow, null).historyReplay);
  } else if (large) {
    expect(storageBytes).toBeLessThan(12_000);
    expect(requestBytes).toBeLessThan(HOST_SERVICE_PROVIDER_REQUEST_SOFT_MAX_BYTES);
    expect(measure(compacted)).toBeLessThan(HOST_SERVICE_PROVIDER_REQUEST_SOFT_MAX_BYTES);
    expect(compacted.conversation?.input.content).toBe(input);
    expect(attachment?.content).toBe(file);
    const withoutPrefix = { ...sent, conversation: originalWindow };
    const tightLimit = measure(withoutPrefix);
    expect(requestBytes).toBeGreaterThan(tightLimit);
    const tight = compactProviderTurnRequestForTransport({ method, request: sent, maxBytes: tightLimit });
    expect(tight.conversation?.input).toEqual(withoutPrefix.conversation.input);
    expect(tight.conversation?.contextParts).toEqual(withoutPrefix.conversation.contextParts);
    const smallerLimit = tightLimit - 1;
    expect(compactProviderTurnRequestForTransport({ method, request: sent, maxBytes: smallerLimit }))
      .toEqual(compactProviderTurnRequestForTransport({ method, request: withoutPrefix, maxBytes: smallerLimit }));
    expect(request.resume?.historyCappedCursorIds).toEqual([cursor]);
    expect(request.history.slice(0, prefix).every((message) => message.parts.length === 0)).toBe(true);
  } else if (padding || failure || refresh) {
    expect({ prompt, historyReplay }).toEqual(replay(originalWindow));
    if (refresh) expect(request.contextParts.find((part) => part.type === "retrieved_context" && part.sourceId === "stave:mcp-app-view:view")?.content).toContain("One-shot context.");
  } else {
    expect(requestedRows).toBeLessThanOrEqual(22 + 24);
    expect(replay(originalWindow).historyReplay.replayedHistoryChars).toBe(803);
    expect(historyReplay.replayedHistoryChars).toBe(1534);
    for (const message of durable.slice(4)) expect(prompt.split(message.content)).toHaveLength(2);
    expect(prompt).not.toContain(durable[3]!.content);
  }
});
