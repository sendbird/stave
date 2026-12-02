import type { ProviderSessionCursor, TaskMessagesPage } from "@/lib/db/workspaces.db";
import type { ChatMessage } from "@/types/chat";

/** Bound the request independently of the 12,000-character prompt budget. */
const MAX_RESUME_HISTORY_MESSAGES = 500;

type MessagePage = Pick<TaskMessagesPage, "messages" | "offset" | "hasMoreOlder">;
type PageQuery = { limit: number; offset?: number; messageId?: string };

function needsResumeHistory(args: {
  history: ChatMessage[];
  messageCount?: number;
  cursor?: string;
}) {
  return Boolean(
    args.cursor &&
    args.history.length < MAX_RESUME_HISTORY_MESSAGES &&
    (args.messageCount ?? args.history.length) > args.history.length &&
    !args.history.some((message) => message.id === args.cursor),
  );
}

/** Extend the request alone. The original window remains the fresh-session fallback. */
async function completeResumeHistory(args: {
  history: ChatMessage[];
  cursor: string;
  readPage: (query: PageQuery) => MessagePage | null | Promise<MessagePage | null>;
}) {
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
  const cursorIndex = olderMessages.findIndex((message) => message.id === args.cursor);
  if (cursorIndex === -1) {
    if (!page.hasMoreOlder) return original;
    const cursor = await args.readPage({ messageId: args.cursor, limit: 1 });
    if (cursor?.messages[0]?.id !== args.cursor || cursor.offset < offset + limit) return original;
  }

  const residentIds = new Set(args.history.map((message) => message.id));
  const prefix = olderMessages.slice(Math.max(0, cursorIndex)).filter((message) => !residentIds.has(message.id));
  return {
    history: [...prefix, ...args.history],
    historyPrefixLength: prefix.length,
  };
}

export function loadResumeHistory(args: {
  history: ChatMessage[];
  messageCount?: number;
  session?: ProviderSessionCursor | null;
  readPage: Parameters<typeof completeResumeHistory>[0]["readPage"];
}) {
  const cursor = args.session?.syncedThroughMessageId;
  return cursor && needsResumeHistory({ ...args, cursor }) ? completeResumeHistory({ ...args, cursor }) : null;
}
