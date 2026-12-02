import type { ReplayTextMessage, TaskMessagePage, TaskMessagePageQuery } from "@/lib/db/task-message-page";
import type { ProviderSessionCursor } from "@/lib/db/workspaces.db";
import type { ChatMessage } from "@/types/chat";
import { BOUNDED_HISTORY_MAX_CHARS, formatHistoryReplayLine } from "./bounded-history";
import { canonicalHistoryText, toCanonicalConversationMessage } from "./canonical-request";
import { MAX_RESUME_HISTORY_PREFIX_MESSAGES } from "./provider-session-history-schema";

const RESUME_HISTORY_PAGE_SIZE = 24;
type MessagePage = TaskMessagePage<ReplayTextMessage>;
type PageQuery = Pick<TaskMessagePageQuery, "offset" | "messageId" | "limit">;
type ReadMessagePage = (query: PageQuery & { projection: "replay-text" }) => MessagePage | null | Promise<MessagePage | null>;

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
  const read = (query: PageQuery) => args.readPage({ ...query, projection: "replay-text" });
  try {
    let firstId = args.history[0]!.id;
    const anchor = await read({ messageId: firstId, limit: 1 });
    if (anchor?.messages[0]?.id !== firstId) return original;

    let offset = anchor.offset;
    let replayChars = args.replayChars;
    let found = false;
    let oldestOffset = offset;
    // A stored row that is already in the window must not be replayed twice.
    const residentIds = new Set(args.history.map((message) => message.id));
    const prefix: ChatMessage[] = [];
    for (let scanned = 0; scanned < MAX_RESUME_HISTORY_PREFIX_MESSAGES; scanned += RESUME_HISTORY_PAGE_SIZE) {
      const page = await read({ offset, limit: RESUME_HISTORY_PAGE_SIZE + 1 });
      if (page?.offset !== offset || page.totalCount !== anchor.totalCount ||
          page.messages.at(-1)?.id !== firstId) return original;

      const older = page.messages.slice(0, -1).reverse().map((message): ChatMessage => ({ ...message, parts: [] }));
      const eligible = args.filterMessages ? new Set(args.filterMessages(older)) : null;
      for (let index = 0; index < older.length; index++) {
        const message = older[index]!;
        oldestOffset = offset + index + 1;
        if (residentIds.has(message.id)) continue;
        if (message.id !== args.cursor && eligible && !eligible.has(message)) continue;
        found = message.id === args.cursor;
        const text = found ? "" : message.content;
        prefix.push({ ...message, content: text });
        replayChars += formatHistoryReplayLine({ role: message.role, text }).length + 1;
        if (found || replayChars >= BOUNDED_HISTORY_MAX_CHARS) break;
      }
      if (found) break;
      if (!page.hasMoreOlder && oldestOffset === offset + older.length) return original;
      if (replayChars >= BOUNDED_HISTORY_MAX_CHARS || !older.length) break;
      firstId = page.messages[0]!.id;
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
