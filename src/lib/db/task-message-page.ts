import { BOUNDED_HISTORY_MAX_CHARS, shortenHistoryText } from "../providers/bounded-history";
import type { ChatMessage } from "@/types/chat";

export type TaskMessagePageQuery = {
  workspaceId: string;
  taskId: string;
  limit?: number;
  offset?: number;
  messageId?: string;
  projection?: "replay-text";
};

export type ReplayTextMessage<Provider extends string = ChatMessage["providerId"]> =
  Pick<ChatMessage, "id" | "role" | "model" | "content"> & { providerId: Provider };

export interface TaskMessagePage<Message> {
  messages: Message[];
  totalCount: number;
  limit: number;
  offset: number;
  hasMoreOlder: boolean;
}

export function boundReplayText(content: string): string {
  // Excerpt boundaries can split a surrogate pair. Keep the same valid Unicode
  // in inline snapshots and in SQLite's UTF-8 result.
  return shortenHistoryText(content.trim(), BOUNDED_HISTORY_MAX_CHARS)
    .replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
}

export function projectReplayTextMessage<Provider extends string>(
  { id, role, model, providerId, content }: ReplayTextMessage<Provider>,
): ReplayTextMessage<Provider> {
  return { id, role, model, providerId, content: boundReplayText(content) };
}
