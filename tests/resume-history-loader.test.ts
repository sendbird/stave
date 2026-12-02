import { expect, test } from "bun:test";
import type { ReplayTextMessage, TaskMessagePage } from "@/lib/db/task-message-page";
import { loadResumeHistory } from "@/lib/providers/resume-history";
import type { ChatMessage } from "@/types/chat";

type Query = { offset?: number; messageId?: string; limit?: number };

function createStoredMessages(count: number): ChatMessage[] {
  return Array.from({ length: count }, (_, index): ChatMessage => ({
    id: `m${index}`,
    role: index % 2 === 0 ? "user" : "assistant",
    providerId: "codex",
    model: "test-model",
    content: `text ${index}`,
    parts: [],
  }));
}

/** Pages the way storage does: newest first by offset, anchor offset = newer rows. */
function createPageReader(stored: ChatMessage[]) {
  const queries: Query[] = [];
  const readPage = (query: Query): TaskMessagePage<ReplayTextMessage> => {
    queries.push(query);
    const limit = query.limit ?? 120;
    const anchorIndex = query.messageId ? stored.findIndex((message) => message.id === query.messageId) : -1;
    const offset = anchorIndex >= 0
      ? Math.max(0, stored.length - anchorIndex - 1 - Math.floor(limit / 2))
      : query.offset ?? 0;
    const start = Math.max(stored.length - offset - limit, 0);
    const end = Math.max(stored.length - offset, 0);
    return {
      messages: stored.slice(start, end).map(({ id, role, model, providerId, content }) => ({ id, role, model, providerId, content })),
      totalCount: stored.length,
      limit,
      offset,
      hasMoreOlder: start > 0,
    };
  };
  return { queries, readPage };
}

test("a cursor that storage no longer holds keeps the loaded window", async () => {
  const stored = createStoredMessages(120);
  const history = stored.slice(-24);
  const { readPage } = createPageReader(stored);

  const result = await loadResumeHistory({
    history,
    messageCount: stored.length,
    session: { nativeSessionId: "session-1", syncedThroughMessageId: "deleted" },
    readPage,
  });

  // More than three pages of older rows exist, so only the anchor check can
  // tell that none of them is known to be unsynced.
  expect(result).toEqual({ history });
});

test("a cursor newer than the scanned rows keeps the loaded window", async () => {
  const stored = createStoredMessages(120);
  const cursor = stored[110]!;
  const history = stored.slice(-24).filter((message) => message.id !== cursor.id);
  const { readPage } = createPageReader(stored);

  const result = await loadResumeHistory({
    history,
    messageCount: stored.length,
    session: { nativeSessionId: "session-1", syncedThroughMessageId: cursor.id },
    readPage,
  });

  expect(result).toEqual({ history });
});

test("rows already in the loaded window are not prepended again", async () => {
  const stored = createStoredMessages(60);
  // A window whose first entry is not its oldest stored row.
  const history = stored.slice(-24).reverse();
  const { readPage } = createPageReader(stored);

  const result = await loadResumeHistory({
    history,
    messageCount: stored.length,
    session: { nativeSessionId: "session-1", syncedThroughMessageId: "m30" },
    readPage,
  });

  const ids = result?.history.map((message) => message.id) ?? [];
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.slice(0, result?.historyPrefixLength)).toEqual(["m30", "m31", "m32", "m33", "m34", "m35"]);
  expect(ids.slice(result?.historyPrefixLength)).toEqual(history.map((message) => message.id));
});

test("a read that throws keeps the loaded window", async () => {
  const stored = createStoredMessages(60);
  const history = stored.slice(-24);

  const result = await loadResumeHistory({
    history,
    messageCount: stored.length,
    session: { nativeSessionId: "session-1", syncedThroughMessageId: "m30" },
    readPage: () => { throw new Error("storage unavailable"); },
  });

  expect(result).toEqual({ history });
});
