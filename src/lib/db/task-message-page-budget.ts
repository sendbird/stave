export const MAX_TASK_MESSAGE_PAGE_PAYLOAD_BYTES = 64 * 1024;

export type TaskMessagePageQuery = {
  limit?: number;
  offset?: number;
  messageId?: string;
  /** Maximum stored row payload to return for this page. */
  maxPayloadBytes?: number;
};

/** Keep a contiguous newest slice when paging a legacy inline snapshot. */
export function boundTaskMessagePagePayload<T>(messages: T[], maxPayloadBytes?: number): T[] {
  if (maxPayloadBytes === undefined) return messages;
  const encoder = new TextEncoder();
  let remaining = maxPayloadBytes;
  let index = messages.length;
  while (index > 0) {
    remaining -= encoder.encode(JSON.stringify(messages[index - 1])).length;
    if (remaining < 0) break;
    index--;
  }
  return messages.slice(index);
}
