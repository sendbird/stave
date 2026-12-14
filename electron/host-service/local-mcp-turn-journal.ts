import { classifyProviderTurnStopReason } from "../../src/lib/providers/turn-status";
import type { TurnTerminalReceipt } from "../persistence/turn-terminal-receipt";
import type { BridgeEvent } from "../providers/types";
import type { PersistedTurnStreamEvent } from "../persistence/turn-event-payload";
import { hostTurnLiveness } from "./turn-liveness";

const TURN_EVENT_FLUSH_MAX_PENDING = 64;
/**
 * A buffered turn that has not appended anything for this long is considered
 * abandoned (stopped, steered away, or taken over without a terminal event)
 * and gets flushed on the next write so its events are persisted instead of
 * stranded in memory forever.
 */
const TURN_EVENT_STALE_BUFFER_MS = 5 * 60 * 1000;
/**
 * Hard cap on concurrently buffered turns. When exceeded, the least recently
 * touched buffers are flushed first so total pending memory stays bounded even
 * if stale sweeping alone cannot keep up.
 */
const TURN_EVENT_MAX_BUFFERED_TURNS = 64;

interface PendingTurnEvent {
  sequence: number;
  event: BridgeEvent;
}

interface PendingTurnBuffer {
  events: PendingTurnEvent[];
  lastAppendedAt: number;
}

export function createLocalMcpTurnJournal(args: {
  persistEvents: (input: {
    turnId: string;
    events: PendingTurnEvent[];
  }) => void;
  onPersistError?: (
    error: unknown,
    context: {
      turnId: string;
      count: number;
    },
  ) => void;
  now?: () => number;
  staleBufferMs?: number;
  maxBufferedTurns?: number;
  /** Hears every event as it arrives, before buffering delays its write. */
  liveness?: Pick<typeof hostTurnLiveness, "observe">;
}) {
  const now = args.now ?? Date.now;
  const liveness = args.liveness ?? hostTurnLiveness;
  const staleBufferMs = args.staleBufferMs ?? TURN_EVENT_STALE_BUFFER_MS;
  const maxBufferedTurns =
    args.maxBufferedTurns ?? TURN_EVENT_MAX_BUFFERED_TURNS;
  const pendingTurnEventsById = new Map<string, PendingTurnBuffer>();

  function flush(turnId: string) {
    const pending = pendingTurnEventsById.get(turnId);
    if (!pending || pending.events.length === 0) {
      return;
    }
    pendingTurnEventsById.delete(turnId);
    try {
      args.persistEvents({ turnId, events: pending.events });
    } catch (error) {
      args.onPersistError?.(error, {
        turnId,
        count: pending.events.length,
      });
    }
  }

  /**
   * The stop/stale-turn call sites cannot always tell the journal a turn is
   * over (a stopped or taken-over turn just never appends again), so every
   * write sweeps abandoned buffers: anything untouched for `staleBufferMs` is
   * flushed to persistence, and the least recently touched buffers are flushed
   * whenever the total exceeds `maxBufferedTurns`.
   */
  function sweepStaleBuffers(currentTurnId: string, timestamp: number) {
    const staleTurnIds: string[] = [];
    for (const [turnId, pending] of pendingTurnEventsById) {
      if (turnId === currentTurnId) {
        continue;
      }
      if (timestamp - pending.lastAppendedAt >= staleBufferMs) {
        staleTurnIds.push(turnId);
      }
    }
    for (const turnId of staleTurnIds) {
      flush(turnId);
    }

    if (pendingTurnEventsById.size <= maxBufferedTurns) {
      return;
    }
    const oldestFirst = Array.from(pendingTurnEventsById.entries())
      .filter(([turnId]) => turnId !== currentTurnId)
      .sort(([, a], [, b]) => a.lastAppendedAt - b.lastAppendedAt);
    for (const [turnId] of oldestFirst) {
      if (pendingTurnEventsById.size <= maxBufferedTurns) {
        break;
      }
      flush(turnId);
    }
  }

  return {
    flush,
    append(input: PendingTurnEvent & { turnId: string }) {
      const timestamp = now();
      liveness.observe(input.turnId, input.event, timestamp);
      const pending = pendingTurnEventsById.get(input.turnId) ?? {
        events: [],
        lastAppendedAt: timestamp,
      };
      pending.events.push({
        sequence: input.sequence,
        event: input.event,
      });
      pending.lastAppendedAt = timestamp;
      pendingTurnEventsById.set(input.turnId, pending);
      if (
        pending.events.length >= TURN_EVENT_FLUSH_MAX_PENDING ||
        input.event.type === "done"
      ) {
        flush(input.turnId);
      }
      sweepStaleBuffers(input.turnId, timestamp);
    },
    flushAll() {
      for (const turnId of Array.from(pendingTurnEventsById.keys())) {
        flush(turnId);
      }
    },
  };
}

export function resolveTargetedTurnError(args: {
  completedAt: string | null;
  receipt?: TurnTerminalReceipt | null;
  events: PersistedTurnStreamEvent[];
}) {
  if (!args.completedAt) {
    return null;
  }
  if (args.receipt?.completedAt) return args.receipt.error;
  if (args.events.length === 0) {
    return null;
  }

  let lastError: Extract<BridgeEvent, { type: "error" }> | null = null;
  let stopReason: string | null = null;
  let outputObserved = false;
  for (const entry of args.events) {
    const event = entry.event;
    if (!event) {
      continue;
    }
    if (event.type === "error") {
      lastError = event;
      continue;
    }
    if (event.type === "done") {
      stopReason = event.stop_reason?.trim() || null;
      continue;
    }
    if (
      (event.type === "text" && event.text.trim().length > 0) ||
      event.type === "tool" ||
      event.type === "tool_result" ||
      event.type === "diff"
    ) {
      outputObserved = true;
    }
  }

  if (classifyProviderTurnStopReason(stopReason ?? undefined) === "failed") {
    return lastError?.message || "Provider runtime failed before responding.";
  }
  if (classifyProviderTurnStopReason(stopReason ?? undefined) === "cancelled") {
    return "Provider turn was interrupted before it completed.";
  }
  if (lastError && !lastError.recoverable) {
    return lastError.message;
  }
  // Legacy retained events cannot prove absence: compaction removed output.
  if (!outputObserved) return null;
  return null;
}

export function resolveTargetedTurnOutcome(args: {
  completedAt: string | null;
  receipt?: TurnTerminalReceipt | null;
  events: PersistedTurnStreamEvent[];
}): import("../persistence/turn-terminal-receipt").TurnTerminalOutcome | null {
  if (!args.completedAt) return null;
  if (args.receipt?.completedAt) return args.receipt.outcome;
  const error = resolveTargetedTurnError(args);
  if (error)
    return args.events.some(
      (entry) =>
        entry.event?.type === "done" &&
        classifyProviderTurnStopReason(entry.event.stop_reason) === "cancelled",
    )
      ? "cancelled"
      : "failed";
  // Missing/truncated retained output is unknown for pre-receipt turns.
  return args.events.some((entry) => {
    const event = entry.event;
    return (
      event &&
      ((event.type === "text" && event.text.trim().length > 0) ||
        event.type === "tool" ||
        event.type === "tool_result" ||
        event.type === "diff")
    );
  })
    ? "completed"
    : "unknown";
}

export function projectTurnStatus(args: {
  turn: import("../persistence/types").PersistenceTurnSummary | null;
  messages: import("../../src/types/chat").ChatMessage[];
  targeted: boolean;
  readOlderMessages?: (offset: number) => import("../../src/types/chat").ChatMessage[];
  memoryError: string | null;
  readEvents: (turnId: string) => PersistedTurnStreamEvent[];
}) {
  const result = args.turn
    ? {
        completedAt: args.turn.completedAt,
        receipt: args.turn.terminalReceipt,
        events: args.turn.terminalReceipt ? [] : args.readEvents(args.turn.id),
      }
    : null;
  const answer = (messages: typeof args.messages) => [...messages].reverse().find((message) =>
    message.role === "assistant" && message.content.trim() &&
    (!args.targeted || (args.turn && message.turnId === args.turn.id)),
  )?.content;
  let text = answer(args.messages);
  // A reference may point behind the resident window after follow-up turns.
  // Read back only until the turn's own rows or anything older; the receipt
  // answers for a turn that left no message, or for history that cannot be read.
  const turn = args.turn;
  const reachedTurn = (page: typeof args.messages) => !!turn && page.some((message) =>
    message.turnId === turn.id || (message.startedAt !== undefined && message.startedAt < turn.createdAt));
  if (!text && args.targeted && turn && args.readOlderMessages && !reachedTurn(args.messages)) {
    let offset = args.messages.length;
    while (!text) {
      let page: typeof args.messages;
      try { page = args.readOlderMessages(offset); } catch { break; }
      if (!page.length) break;
      text = answer(page);
      if (reachedTurn(page)) break;
      offset += page.length;
    }
  }
  return {
    latestTurnError: result
      ? result.receipt?.completedAt
        ? resolveTargetedTurnError(result)
        : (args.memoryError ?? resolveTargetedTurnError(result))
      : null,
    latestTurnOutcome: result ? resolveTargetedTurnOutcome(result) : null,
    latestAssistantText: text ?? (args.targeted ? args.turn?.terminalReceipt?.responseText ?? null : null),
  };
}
