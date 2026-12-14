import { isDelegationExchangeLive, type DelegationExchange } from "./exchange";

/**
 * Where one subagent of a message stands for the reader.
 *
 * `received` needs evidence that the parent got the result: an in-turn
 * subagent hands its answer back as the tool result, while a delegated task
 * counts only once its result was carried into a parent turn. A delegated
 * task that finished without that evidence is `completed`; a launch handle
 * alone never reaches either.
 */
export type MessageSubagentState =
  | "needsYou"
  | "working"
  | "received"
  | "completed"
  | "failed"
  | "stopped"
  | "unresolved";

export function classifyMessageSubagent(exchange: DelegationExchange): MessageSubagentState {
  switch (exchange.outcome.status) {
    case "needs_user":
      return "needsYou";
    case "queued":
    case "running":
    case "waiting":
      return "working";
    case "returned":
      return exchange.kind === "subagent" || exchange.ref.resultCarried === true
        ? "received"
        : "completed";
    case "failed":
    case "timed_out":
      return "failed";
    case "cancelled":
      return "stopped";
    case "unresolved":
      return "unresolved";
  }
}

export type MessageSubagentCounts = Record<MessageSubagentState, number> & { total: number };

/** Counts for one message's subagents only; another turn's rows never reach here. */
export function countMessageSubagents(rows: readonly DelegationExchange[]): MessageSubagentCounts {
  const counts: MessageSubagentCounts = {
    needsYou: 0, working: 0, received: 0, completed: 0, failed: 0, stopped: 0, unresolved: 0, total: rows.length,
  };
  for (const row of rows) counts[classifyMessageSubagent(row)] += 1;
  return counts;
}

/**
 * A row that stays in view when the list is folded: a person has to answer
 * it, it is still running (in the background once the parent turn ended), it
 * failed, stopped, has unknown status or did not deliver its result.
 */
export function needsMessageSubagentAttention(exchange: DelegationExchange): boolean {
  const state = classifyMessageSubagent(exchange);
  return state === "needsYou" || state === "working" || state === "failed" || state === "stopped" ||
    state === "unresolved" || (state === "completed" && exchange.ref.resultCarried === false);
}

const ORDER: Record<MessageSubagentState, number> = {
  needsYou: 0, working: 1, received: 2, completed: 2, failed: 2, stopped: 2, unresolved: 2,
};

/**
 * The list for one message. While the parent turn runs, or while any
 * subagent is still live, it is open by default; once the parent has ended
 * and every subagent has settled it folds to a one-line summary. The reader's
 * own choice wins either way. A folded list still shows the rows that need
 * attention, so a new question or failure never hides behind the summary.
 */
export function planMessageSubagents(
  rows: readonly DelegationExchange[],
  { parentRunning, choice }: { parentRunning: boolean; choice?: boolean },
) {
  const ordered = rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) =>
      ORDER[classifyMessageSubagent(left.row)] - ORDER[classifyMessageSubagent(right.row)] ||
      left.index - right.index)
    .map(({ row }) => row);
  const defaultOpen = parentRunning || rows.some(isDelegationExchangeLive);
  const open = choice ?? defaultOpen;
  return {
    open,
    shown: open ? ordered : ordered.filter(needsMessageSubagentAttention),
    counts: countMessageSubagents(rows),
  };
}
