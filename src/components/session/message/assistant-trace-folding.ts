import { isClaudeWriteLoss } from "@/lib/session/system-event-display";
import type { ChatMessage } from "@/types/chat";
import { getTraceToolStep, type AssistantTraceEntry } from "./assistant-trace-builder";

/**
 * A request someone still has to answer never folds away. A pending file
 * change needs the trace only while the turn runs; afterwards the changed-file
 * block below the trace carries it.
 */
function awaitsDecision(entry: AssistantTraceEntry, isRunning: boolean): boolean {
  if (entry.kind === "approval") return entry.part.state === "approval-requested";
  return isRunning && entry.kind === "diff" && entry.parts.some((part) => part.status === "pending");
}

/**
 * History preserves the original order of the folded steps. While a turn runs,
 * the collapsed trace still shows what steering needs: the latest interim
 * message and the subagents still working. Apart from pending decisions, a
 * finished turn shows no rows until the header opens. Tool failures stay on
 * their own rows inside the history.
 */
export function foldAssistantTrace(
  entries: readonly AssistantTraceEntry[],
  { isRunning, hasTrailingResponse }: { isRunning: boolean; hasTrailingResponse: boolean },
) {
  // Questions and save warnings stay beside the reply, even when history opens.
  const writeWarnings: Extract<AssistantTraceEntry, { kind: "system" }>[] = [];
  const history = entries.filter((entry) => {
    if (entry.kind === "user_input") return false;
    if (entry.kind !== "system" || !isClaudeWriteLoss(entry.part.content)) return true;
    if (!writeWarnings.some(({ part }) => part.content.trim() === entry.part.content.trim())) {
      writeWarnings.push(entry);
    }
    return false;
  });
  const latestInterim = isRunning && !hasTrailingResponse
    ? history.findLast((entry) => entry.kind === "assistant_text")
    : undefined;
  const visible = history.filter((entry) =>
    awaitsDecision(entry, isRunning) || (isRunning && (
      entry === latestInterim ||
      (entry.kind === "subagent" && getTraceToolStep(entry)?.state !== "output-available")
    )));
  return { history, visible, writeWarnings, stepCount: history.filter(getTraceToolStep).length };
}

/**
 * The progress notes a finished turn may keep above its reply: only the prose
 * the assistant wrote for the reader along the way, in the order it was
 * written. Reasoning, tool input and output, system notices and the reply
 * itself stay out.
 */
export function selectInterimNotes(history: readonly AssistantTraceEntry[]) {
  return history.filter(
    (entry): entry is Extract<AssistantTraceEntry, { kind: "assistant_text" }> =>
      entry.kind === "assistant_text",
  );
}

/**
 * Who has the folded history open. `choice` is what the reader picked from
 * the header and survives the turn finishing; without one, the preference
 * decides. A jump to a step (conversation find, Activity, a decision link)
 * and the failed-call filter only borrow the view: releasing them leaves
 * `choice` as it was before.
 */
export type TraceDisclosure = {
  choice?: boolean;
  /** A jump opened the history for its target and holds it open. */
  revealHold?: boolean;
  /** The failed-call filter replaces the history with the failed steps. */
  failures?: boolean;
};

export function isTraceHistoryOpen(
  state: TraceDisclosure,
  { preference, revealing }: { preference: boolean; revealing: boolean },
): boolean {
  if (revealing || state.revealHold) return true;
  if (state.failures) return false;
  return state.choice ?? preference;
}

/** A jump into the folded history holds it open without becoming the reader's choice. */
export function holdTraceReveal(state: TraceDisclosure): TraceDisclosure {
  return { choice: state.choice, revealHold: true };
}

/**
 * The header button. Closing a history that a jump opened returns to the
 * reader's earlier choice when that choice was closed; otherwise the press
 * itself is the new choice.
 */
export function toggleTraceHistory(
  state: TraceDisclosure,
  { open, preference }: { open: boolean; preference: boolean },
): TraceDisclosure {
  if (!open) return { choice: true };
  if (state.revealHold && !(state.choice ?? preference)) return { choice: state.choice };
  return { choice: false };
}

/** The failed-call filter. Turning it off returns to the reader's earlier choice. */
export function toggleTraceFailures(state: TraceDisclosure): TraceDisclosure {
  return state.failures ? { choice: state.choice } : { choice: state.choice, failures: true };
}

export function getTraceElapsedMs(
  message: Pick<ChatMessage, "startedAt" | "completedAt">,
  nowMs?: number,
): number | undefined {
  const start = Date.parse(message.startedAt ?? "");
  const end = message.completedAt ? Date.parse(message.completedAt) : nowMs;
  return end !== undefined && Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? end - start
    : undefined;
}

/** Search indexes message prose and tool names. Match those same fields in trace order. */
export function findTraceSearchEntry(entries: readonly AssistantTraceEntry[], query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return;
  return entries.find((entry) => {
    const text = entry.kind === "assistant_text"
      ? entry.parts.map((part) => part.text).join("\n")
      : getTraceToolStep(entry)?.toolName;
    return text !== undefined && terms.every((term) => text.toLowerCase().includes(term));
  });
}
