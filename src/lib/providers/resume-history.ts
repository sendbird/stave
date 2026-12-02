import { MAX_TASK_MESSAGE_PAGE_PAYLOAD_BYTES, type TaskMessagePageQuery } from "@/lib/db/task-message-page-budget";
import type { ProviderSessionCursor, TaskMessagesPage } from "@/lib/db/workspaces.db";
import type { ChatMessage } from "@/types/chat";
import { BOUNDED_HISTORY_MAX_CHARS, formatHistoryReplayLine, shortenHistoryText } from "./bounded-history";
import { canonicalHistoryText, toCanonicalConversationMessage } from "./canonical-request";
import { MAX_RESUME_HISTORY_PREFIX_MESSAGES } from "./provider-session-history-schema";

const RESUME_HISTORY_PAGE_SIZE = 24;
type MessagePage = Pick<TaskMessagesPage, "messages" | "offset" | "hasMoreOlder" | "totalCount">;
type ReadMessagePage = (query: TaskMessagePageQuery) => MessagePage | null | Promise<MessagePage | null>;

type ResumeHistory = {
  history: ChatMessage[];
  historyPrefixLength?: number;
  historyCappedCursorIds?: string[];
};

function historyText(message: ChatMessage) {
  return canonicalHistoryText(toCanonicalConversationMessage({ message }));
}

/** Read three recent pages at most, with a one-row overlap to verify each join. */
async function completeResumeHistory(args: {
  history: ChatMessage[];
  cursor: string;
  replayChars: number;
  readPage: ReadMessagePage;
  filterMessages?: (messages: ChatMessage[]) => ChatMessage[];
}): Promise<ResumeHistory> {
  const original = { history: args.history };
  const read = (query: Omit<TaskMessagePageQuery, "maxPayloadBytes">) =>
    args.readPage({ ...query, maxPayloadBytes: MAX_TASK_MESSAGE_PAGE_PAYLOAD_BYTES });
  try {
    let first = args.history[0]!;
    const anchor = await read({ messageId: first.id, limit: 1 });
    if (anchor?.messages[0]?.id !== first.id) return original;

    let offset = anchor.offset;
    let replayChars = args.replayChars;
    let found = false;
    let oldestOffset = offset;
    const prefix: ChatMessage[] = [];
    for (let scanned = 0; scanned < MAX_RESUME_HISTORY_PREFIX_MESSAGES; scanned += RESUME_HISTORY_PAGE_SIZE) {
      const page = await read({ offset, limit: RESUME_HISTORY_PAGE_SIZE + 1 });
      if (page?.offset !== offset || page.totalCount !== anchor.totalCount ||
          page.messages.at(-1)?.id !== first.id) return original;

      const older = page.messages.slice(0, -1).reverse();
      const eligible = args.filterMessages ? new Set(args.filterMessages(older)) : null;
      for (let index = 0; index < older.length; index++) {
        const message = older[index]!;
        oldestOffset = offset + index + 1;
        if (message.id !== args.cursor && eligible && !eligible.has(message)) continue;
        found = message.id === args.cursor;
        const text = found ? "" : historyText(message);
        prefix.push({
          id: message.id, role: message.role, providerId: message.providerId, model: message.model,
          content: shortenHistoryText(text, BOUNDED_HISTORY_MAX_CHARS), parts: [],
        });
        replayChars += formatHistoryReplayLine({ role: message.role, text }).length + 1;
        if (found || replayChars >= BOUNDED_HISTORY_MAX_CHARS) break;
      }
      if (found) break;
      if (!page.hasMoreOlder && oldestOffset === offset + older.length) return original;
      if (replayChars >= BOUNDED_HISTORY_MAX_CHARS || !older.length) break;
      first = page.messages[0]!;
      offset += older.length;
    }

    if (prefix.length === 0) return original;
    if (!found) {
      const cursorAnchor = await read({ messageId: args.cursor, limit: 1 });
      // A deleted or newer cursor does not prove that this prefix is unsynced.
      if (
        cursorAnchor?.messages[0]?.id !== args.cursor ||
        cursorAnchor.totalCount !== anchor.totalCount ||
        cursorAnchor.offset <= oldestOffset
      ) return original;
    }
    return {
      history: [...prefix.reverse(), ...args.history],
      historyPrefixLength: prefix.length,
      ...(!found ? { historyCappedCursorIds: [args.cursor] } : {}),
    };
  } catch {
    // Storage is supplementary. A failed read must not prevent sending the turn.
    return original;
  }
}

export function loadResumeHistory(args: {
  history: ChatMessage[];
  messageCount?: number;
  session?: ProviderSessionCursor | null;
  readPage: ReadMessagePage;
  filterMessages?: (messages: ChatMessage[]) => ChatMessage[];
}): Promise<ResumeHistory> | null {
  const cursor = args.session?.syncedThroughMessageId?.trim();
  if (
    !cursor ||
    args.history.length === 0 ||
    (args.messageCount ?? args.history.length) <= args.history.length ||
    args.history.some((message) => message.id === cursor)
  ) return null;

  let replayChars = -1;
  for (const message of args.history) {
    replayChars += formatHistoryReplayLine({ role: message.role, text: historyText(message) }).length + 1;
    if (replayChars >= BOUNDED_HISTORY_MAX_CHARS) return null;
  }
  return completeResumeHistory({ ...args, cursor, replayChars });
}
