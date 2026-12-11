import type { AgentRunEvent, AgentRunEventDraft } from "./domain";

/**
 * A reply to a delegated run's stage that could not be delivered yet, because
 * the run is paused, its turn is still going or a usage limit holds it. It
 * is kept as run events, so it survives a restart. A successful turn start
 * records delivery, and a failed start leaves the reply queued. A reply whose stage moved on, or whose run
 * ended, is dropped with the reason recorded.
 */
export const REPLY_QUEUE_EVENT_KIND = "reply-queue" as const;

export interface QueuedReply {
  key: string;
  stageId: string;
  attempt: number;
  feedback: string;
  /** Why it waits, as shown to the person and returned to the sender. */
  reason: string;
}

type ReplyQueueOperation = "queued" | "delivered" | "dropped";

/** Keyed, so the store never prunes it and the same operation is written once. */
export function replyQueueEvent(agentRunId: string, operation: ReplyQueueOperation, reply: QueuedReply, reason = reply.reason): AgentRunEventDraft {
  return {
    kind: REPLY_QUEUE_EVENT_KIND,
    idempotencyKey: `${agentRunId}:reply-queue:${reply.key}:${operation}`,
    detail: operation === "queued"
      ? { operation, key: reply.key, stageId: reply.stageId, attempt: reply.attempt, feedback: reply.feedback, reason }
      : { operation, key: reply.key, stageId: reply.stageId, attempt: reply.attempt, reason },
  };
}

/** The replies still waiting, oldest first: queued and neither delivered nor dropped. */
export function pendingQueuedReplies(events: readonly Pick<AgentRunEvent, "kind" | "detail">[]): QueuedReply[] {
  const pending = new Map<string, QueuedReply>();
  for (const event of events) {
    if (event.kind !== REPLY_QUEUE_EVENT_KIND || typeof event.detail.key !== "string") continue;
    const { key, operation, stageId, attempt, feedback, reason } = event.detail;
    if (operation !== "queued") { pending.delete(key); continue; }
    if (typeof stageId !== "string" || typeof attempt !== "number" || typeof feedback !== "string") continue;
    pending.set(key, { key, stageId, attempt, feedback, reason: typeof reason === "string" ? reason : "" });
  }
  return [...pending.values()];
}
