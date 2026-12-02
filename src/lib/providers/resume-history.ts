import type { ProviderSessionCursor, TaskMessagesPage } from "@/lib/db/workspaces.db";
import type { ChatMessage } from "@/types/chat";

/** Bound the request independently of the 12,000-character prompt budget. */
const MAX_RESUME_HISTORY_MESSAGES = 500;

type MessagePage = Pick<TaskMessagesPage, "messages" | "offset" | "hasMoreOlder">;
type PageQuery = { limit: number; offset?: number; messageId?: string };
type ReadMessagePage = (query: PageQuery) => MessagePage | null | Promise<MessagePage | null>;

type ResumeHistory = {
  history: ChatMessage[];
  historyPrefixLength?: number;
  historyCappedCursorIds?: string[];
};

function getUnloadedResumeCursors(args: {
  history: ChatMessage[];
  messageCount?: number;
  session?: ProviderSessionCursor | null;
}): string[] {
  if (
    !args.session ||
    args.history.length >= MAX_RESUME_HISTORY_MESSAGES ||
    (args.messageCount ?? args.history.length) <= args.history.length
  ) return [];

  const storedCursors = Object.values(args.session.syncedThroughMessageIdBySession ?? {});
  if (args.session.syncedThroughMessageId) storedCursors.push(args.session.syncedThroughMessageId);
  if (!storedCursors.length) return [];

  const residentIds = new Set(args.history.map((message) => message.id));
  return [...new Set(storedCursors)].filter((cursor) => !residentIds.has(cursor));
}

/** Extend the request alone. The original window remains the fresh-session fallback. */
async function completeResumeHistory(args: {
  history: ChatMessage[];
  unloadedCursors: string[];
  readPage: ReadMessagePage;
}): Promise<ResumeHistory> {
  const original = { history: args.history };
  const first = args.history[0];
  const anchor = first ? await args.readPage({ messageId: first.id, limit: 1 }) : null;
  // The live window may have changed since it was stored. Never join disjoint pages.
  if (first && anchor?.messages[0]?.id !== first.id) return original;

  const offset = anchor?.offset ?? 0;
  const limit = MAX_RESUME_HISTORY_MESSAGES - args.history.length + (anchor ? 1 : 0);
  const page = await args.readPage({ offset, limit });
  if (!page || (first && page.messages.at(-1)?.id !== first.id)) return original;

  const olderMessages = first ? page.messages.slice(0, -1) : page.messages;
  let prefixStart = olderMessages.length;
  const cappedCursorIds: string[] = [];
  const missingCursors: string[] = [];
  for (const cursor of args.unloadedCursors) {
    const cursorIndex = olderMessages.findIndex((message) => message.id === cursor);
    if (cursorIndex >= 0) prefixStart = Math.min(prefixStart, cursorIndex);
    else missingCursors.push(cursor);
  }
  if (page.hasMoreOlder) {
    const anchors = await Promise.all(
      missingCursors.map((messageId) => args.readPage({ messageId, limit: 1 })),
    );
    for (const [index, cursor] of missingCursors.entries()) {
      const cursorAnchor = anchors[index];
      if (cursorAnchor?.messages[0]?.id === cursor && cursorAnchor.offset >= offset + limit) {
        cappedCursorIds.push(cursor);
      }
    }
    if (cappedCursorIds.length) prefixStart = 0;
  }

  const residentIds = new Set(args.history.map((message) => message.id));
  const prefix = olderMessages.slice(prefixStart).filter((message) => !residentIds.has(message.id));
  return {
    history: [...prefix, ...args.history],
    historyPrefixLength: prefix.length,
    historyCappedCursorIds: cappedCursorIds,
  };
}

export function loadResumeHistory(args: {
  history: ChatMessage[];
  messageCount?: number;
  session?: ProviderSessionCursor | null;
  readPage: ReadMessagePage;
}): Promise<ResumeHistory> | null {
  const unloadedCursors = getUnloadedResumeCursors(args);
  return unloadedCursors.length ? completeResumeHistory({ ...args, unloadedCursors }) : null;
}
