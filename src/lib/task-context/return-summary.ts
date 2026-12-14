import type { BridgeAttentionItem, BridgeAttentionKind } from "@/lib/bridge/attention-projection";
import { classifyProviderTurnStopReason } from "@/lib/providers/turn-stop-reason";
import type { TaskHandoffRecord } from "@/lib/task-context/handoff-record";
import type { ApprovalPart, ChatMessage } from "@/types/chat";

/**
 * The summary a task shows when you come back to it: the last decision, what
 * changed while you were away, why it stopped and what to do next, each with
 * the place it comes from. It is read from what Stave already holds (the
 * loaded conversation, the handoff record, Bridge's attention items); nothing
 * is stored for it.
 */

/** Away this long, a task you come back to shows its summary. */
export const RETURN_AWAY_MS = 15 * 60 * 1000;

/** An approval or answer keeps the message and request it was given in, so the summary links there. */
export type ReturnDecision =
  | { kind: "record"; text: string; at: string | null }
  | { kind: "approval"; toolName: string; description: string; approved: boolean; at: string | null; messageId: string; requestId: string }
  | { kind: "answer"; question: string; answer: string; at: string | null; messageId: string; requestId: string };

export interface ReturnChanges {
  /** Turns that finished after the visit. */
  turns: number;
  /** Files the agent changed after the visit. */
  files: number;
  /** Tool calls the agent made after the visit. */
  steps: number;
}

/**
 * What you had seen of the conversation at your last visit: how many parts
 * each reply had then, and which replies had finished. Parts are only ever
 * appended to a reply, so the ones past that count came after the visit; the
 * messages carry no time per step.
 */
export interface ReturnBaseline {
  partsByMessage: Record<string, number>;
  finished: string[];
}

export type ReturnStop =
  | {
      kind: "need";
      need: BridgeAttentionKind;
      since: string | null;
      detail: string | null;
      tarsDecision?: { responsibilityId: string; decisionId: string; preview?: BridgeAttentionItem["tarsQuestionPreview"] };
    }
  | { kind: "running" }
  | { kind: "finished" | "failed" | "stopped"; at: string | null }
  | { kind: "none" };

export type ReturnNext =
  | { kind: "answer" }
  | { kind: "review" }
  /** The failed reply, when one in this task's loaded conversation matches the failed turn. */
  | { kind: "inspect-failure"; messageId?: string }
  | { kind: "check-stall" }
  | { kind: "open-run" }
  | { kind: "remaining"; text: string }
  | { kind: "wait" }
  | { kind: "continue" };

/** A turn that finished while you were away. */
export interface ReturnTurn {
  /** The turn, or its reply when the reply carries no turn id. */
  id: string;
  /** Its last reply, where the conversation shows it. */
  messageId: string;
  outcome: "finished" | "failed" | "stopped";
  /** The first line of the message that started it; empty when not loaded. */
  prompt: string;
  /** Files it changed after the visit. */
  files: number;
}

export interface ReturnSummary {
  decision: ReturnDecision | null;
  changes: ReturnChanges;
  /** The turns that finished while you were away, oldest first. */
  turns: ReturnTurn[];
  stop: ReturnStop;
  next: ReturnNext;
}

/**
 * An approval you answered: shown to you, and not recorded as decided by a
 * Stave rule or the provider's permission mode. One without a record of who
 * decided (from before the record existed) counts as yours, as it was shown.
 */
export function isApprovalYouAnswered(part: ApprovalPart) {
  return part.prompted !== false && (!part.resolution || part.resolution.source === "user");
}

function messageTime(message: ChatMessage) {
  return message.completedAt ?? message.startedAt ?? null;
}

function lastListLine(text: string) {
  const lines = text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  return lines.at(-1) ?? null;
}

function firstListLine(text: string) {
  const lines = text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  return lines[0] ?? null;
}

/**
 * The task's last decision: the newest line of the handoff record's approved
 * decisions when it has them, else the newest approval or answer you gave in
 * the loaded conversation (not one a Stave rule or the provider's mode
 * decided).
 */
export function findLastDecision(
  messages: readonly ChatMessage[],
  record: TaskHandoffRecord | null,
): ReturnDecision | null {
  const decisions = record?.sections.decisions;
  const recorded = decisions?.text ? lastListLine(decisions.text) : null;
  if (recorded) {
    return { kind: "record", text: recorded, at: decisions?.updatedAt ?? null };
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant") continue;
    for (let partIndex = message.parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.parts[partIndex];
      if (
        part?.type === "approval" &&
        (part.state === "approval-responded" || part.state === "output-denied") &&
        isApprovalYouAnswered(part)
      ) {
        return {
          kind: "approval",
          toolName: part.toolName,
          description: part.description.trim().split("\n")[0] ?? "",
          approved: part.state === "approval-responded",
          at: messageTime(message),
          messageId: message.id,
          requestId: part.requestId,
        };
      }
      if (part?.type === "user_input" && part.state === "input-responded" && part.answers) {
        const question = part.questions[0];
        const answer = question ? part.answers[question.key ?? question.question] ?? Object.values(part.answers)[0] : undefined;
        if (question && answer) {
          return {
            kind: "answer",
            question: question.question,
            answer,
            at: messageTime(message),
            messageId: message.id,
            requestId: part.requestId,
          };
        }
      }
    }
  }
  return null;
}

function isFinishedReply(message: ChatMessage) {
  return Boolean(message.completedAt) && !message.isStreaming;
}

/** What you see of the conversation now, kept for when you come back. */
export function captureReturnBaseline(messages: readonly ChatMessage[]): ReturnBaseline {
  const partsByMessage: Record<string, number> = {};
  const finished: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    partsByMessage[message.id] = message.parts.length;
    if (isFinishedReply(message)) finished.push(message.id);
  }
  return { partsByMessage, finished };
}

/**
 * What the agent did after the visit, from the loaded conversation and what
 * you had seen then: a reply you had seen counts only the parts it gained
 * (a turn still running when you left counts its later steps, and only
 * those once it finishes); a reply after the last one you had seen counts
 * whole, and one before it (an older page loaded since) does not count. A
 * turn counts as finished when one of its replies finished after the visit.
 */
export function countChangesSince(messages: readonly ChatMessage[], baseline: ReturnBaseline): ReturnChanges {
  let lastSeenIndex = -1;
  messages.forEach((message, index) => {
    if (baseline.partsByMessage[message.id] !== undefined) lastSeenIndex = index;
  });
  const finishedBefore = new Set(baseline.finished);
  const turns = new Set<string>();
  const files = new Set<string>();
  let steps = 0;
  messages.forEach((message, index) => {
    if (message.role !== "assistant") return;
    const seenParts = baseline.partsByMessage[message.id];
    if (seenParts === undefined && index < lastSeenIndex) return;
    if (isFinishedReply(message) && !finishedBefore.has(message.id)) turns.add(message.turnId ?? message.id);
    for (const part of message.parts.slice(seenParts ?? 0)) {
      if (part.type === "code_diff") files.add(part.filePath);
      else if (part.type === "tool_use" && !part.ownerAgentId && !part.parentToolUseId) steps += 1;
    }
  });
  return { turns: turns.size, files: files.size, steps };
}

function firstLine(text: string) {
  return text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
}

/**
 * The turns that finished after the visit, counted as `countChangesSince`
 * counts them: each with the message that started it and the files it changed
 * since you left.
 */
export function listTurnsSince(messages: readonly ChatMessage[], baseline: ReturnBaseline): ReturnTurn[] {
  let lastSeenIndex = -1;
  messages.forEach((message, index) => {
    if (baseline.partsByMessage[message.id] !== undefined) lastSeenIndex = index;
  });
  const finishedBefore = new Set(baseline.finished);
  type Entry = ReturnTurn & { fileSet: Set<string>; finishedSince: boolean };
  const turns = new Map<string, Entry>();
  let prompt = "";
  messages.forEach((message, index) => {
    if (message.role === "user") {
      prompt = firstLine(message.displayContent ?? message.content);
      return;
    }
    const seenParts = baseline.partsByMessage[message.id];
    if (seenParts === undefined && index < lastSeenIndex) return;
    const id = message.turnId ?? message.id;
    const entry: Entry = turns.get(id) ?? {
      id, messageId: message.id, outcome: "finished", prompt, files: 0, fileSet: new Set<string>(), finishedSince: false,
    };
    for (const part of message.parts.slice(seenParts ?? 0)) {
      if (part.type === "code_diff") entry.fileSet.add(part.filePath);
    }
    if (isFinishedReply(message) && !finishedBefore.has(message.id)) {
      const outcome = classifyProviderTurnStopReason(message.terminalStopReason);
      entry.messageId = message.id;
      entry.outcome = outcome === "failed" ? "failed" : outcome === "cancelled" ? "stopped" : "finished";
      entry.finishedSince = true;
    }
    turns.set(id, entry);
  });
  const listed: ReturnTurn[] = [];
  for (const turn of turns.values()) {
    if (!turn.finishedSince) continue;
    listed.push({ id: turn.id, messageId: turn.messageId, outcome: turn.outcome, prompt: turn.prompt, files: turn.fileSet.size });
  }
  return listed;
}

/**
 * Where the summary sits in the conversation: right after the last message you
 * had seen (your messages up to the visit and the replies you had seen), so
 * what happened while you were away follows it. Before the first message when
 * none of the loaded ones had been seen. Null for an empty conversation.
 */
export function findReturnAnchor(
  messages: readonly ChatMessage[],
  visit: { at: string; baseline: ReturnBaseline },
): { messageId: string; placement: "after" | "before" } | null {
  const visitMs = Date.parse(visit.at);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    const seen = message.role === "user"
      ? Date.parse(message.startedAt ?? "") <= visitMs
      : visit.baseline.partsByMessage[message.id] !== undefined;
    if (seen) return { messageId: message.id, placement: "after" };
  }
  const first = messages[0];
  return first ? { messageId: first.id, placement: "before" } : null;
}

/**
 * What the return is read from, as the arrival left it: the conversation up to
 * the first message you wrote after coming back (what came after is not
 * "while you were away"), the last visit, and whether you have written since.
 * Null when it is not a return.
 */
export function resolveReturnContext(args: {
  messages: readonly ChatMessage[];
  arrival: { at: string; leftAt: string | null; baseline: ReturnBaseline | null };
}) {
  const arrivedMs = Date.parse(args.arrival.at);
  // A visit this session is when you left: a short absence is no return, and
  // that is known without reading the conversation (this runs on every update).
  if (args.arrival.leftAt && !isReturn({ lastVisitAt: args.arrival.leftAt, now: arrivedMs })) return null;
  const replyIndex = args.messages.findIndex(
    (message) => message.role === "user" && Date.parse(message.startedAt ?? "") > arrivedMs,
  );
  const messages = replyIndex < 0 ? args.messages : args.messages.slice(0, replyIndex);
  const visit = resolveLastVisit({
    messages: messages.filter((message) => Date.parse(message.startedAt ?? "") <= arrivedMs),
    leftAt: args.arrival.leftAt,
    baseline: args.arrival.baseline,
  });
  if (!visit || !isReturn({ lastVisitAt: visit.at, now: arrivedMs })) return null;
  return { messages, visit, wroteSince: replyIndex >= 0 };
}

function resolveStop(args: {
  messages: readonly ChatMessage[];
  need: BridgeAttentionItem | null;
  running: boolean;
}): ReturnStop {
  if (args.need) {
    return {
      kind: "need",
      need: args.need.kind,
      since: args.need.waitingSince ?? null,
      detail: args.need.detail?.trim() || null,
      ...(args.need.tarsResponsibilityId && args.need.tarsDecisionId ? { tarsDecision: {
        responsibilityId: args.need.tarsResponsibilityId,
        decisionId: args.need.tarsDecisionId,
        preview: args.need.tarsQuestionPreview,
      } } : {}),
    };
  }
  if (args.running) return { kind: "running" };
  const reply = [...args.messages].reverse().find((message) => message.role === "assistant" && !message.isStreaming);
  if (!reply) return { kind: "none" };
  const outcome = classifyProviderTurnStopReason(reply.terminalStopReason);
  return {
    kind: outcome === "failed" ? "failed" : outcome === "cancelled" ? "stopped" : "finished",
    at: messageTime(reply),
  };
}

/**
 * The reply that failed: for a failed run Bridge reported, the reply of the
 * turn it names (the message it names when that reply belongs to the turn);
 * for a conversation whose last reply failed, that reply. None when the turn
 * is not loaded or the attention item names no turn, so an older failure in
 * the same task is never taken for it.
 */
function findFailedReplyId(args: {
  messages: readonly ChatMessage[];
  need: BridgeAttentionItem | null;
  stop: ReturnStop;
}): string | undefined {
  if (args.stop.kind === "need") {
    const turnId = args.need?.turnId;
    if (!turnId) return undefined;
    const replies = args.messages.filter((message) => message.role === "assistant" && message.turnId === turnId);
    const named = args.need?.messageId ? replies.find((message) => message.id === args.need?.messageId) : undefined;
    return (named ?? replies.at(-1))?.id;
  }
  if (args.stop.kind !== "failed") return undefined;
  return [...args.messages].reverse().find((message) => message.role === "assistant" && !message.isStreaming)?.id;
}

function inspectFailure(messageId: string | undefined): ReturnNext {
  return messageId ? { kind: "inspect-failure", messageId } : { kind: "inspect-failure" };
}

function resolveNext(
  stop: ReturnStop,
  record: TaskHandoffRecord | null,
  failure: { messages: readonly ChatMessage[]; need: BridgeAttentionItem | null },
): ReturnNext {
  if (stop.kind === "need") {
    switch (stop.need) {
      case "approval":
      case "user-input":
        return { kind: "answer" };
      case "result-ready":
        return { kind: "review" };
      case "run-failed":
        return inspectFailure(findFailedReplyId({ ...failure, stop }));
      case "turn-stalled":
        return { kind: "check-stall" };
      case "agent-run-sign-off":
      case "agent-run-blocked":
      case "agent-run-stuck":
        return { kind: "open-run" };
      default:
        break;
    }
  }
  if (stop.kind === "failed") return inspectFailure(findFailedReplyId({ ...failure, stop }));
  const remaining = record?.sections.remaining?.text ? firstListLine(record.sections.remaining.text) : null;
  if (remaining) return { kind: "remaining", text: remaining };
  if (stop.kind === "running") return { kind: "wait" };
  return { kind: "continue" };
}

export function buildReturnSummary(args: {
  messages: readonly ChatMessage[];
  record: TaskHandoffRecord | null;
  /** The task's most urgent Bridge attention item, if any. */
  need: BridgeAttentionItem | null;
  running: boolean;
  /** What you had seen at the last visit (`resolveLastVisit`). */
  baseline: ReturnBaseline;
}): ReturnSummary {
  const stop = resolveStop(args);
  return {
    decision: findLastDecision(args.messages, args.record),
    changes: countChangesSince(args.messages, args.baseline),
    turns: listTurnsSince(args.messages, args.baseline),
    stop,
    next: resolveNext(stop, args.record, { messages: args.messages, need: args.need }),
  };
}

/**
 * When you last were at the task, and what you had seen then: the time you
 * left it during this app session with what was loaded then, else your last
 * message in it with the conversation up to it. Null when neither is known.
 */
export function resolveLastVisit(args: {
  messages: readonly ChatMessage[];
  leftAt: string | null;
  /** Captured when you left; without it, the replies begun by then count as seen. */
  baseline?: ReturnBaseline | null;
}): { at: string; kind: "visit" | "message"; baseline: ReturnBaseline } | null {
  if (args.leftAt) {
    const leftMs = Date.parse(args.leftAt);
    return {
      at: args.leftAt,
      kind: "visit",
      baseline: args.baseline ?? captureReturnBaseline(
        args.messages.filter((message) => Date.parse(message.startedAt ?? "") <= leftMs),
      ),
    };
  }
  for (let index = args.messages.length - 1; index >= 0; index -= 1) {
    const message = args.messages[index];
    if (message?.role === "user" && message.startedAt) {
      return { at: message.startedAt, kind: "message", baseline: captureReturnBaseline(args.messages.slice(0, index + 1)) };
    }
  }
  return null;
}

/** Whether coming back now, after the last visit, is a return worth a summary. */
export function isReturn(args: { lastVisitAt: string; now: number }) {
  const at = Date.parse(args.lastVisitAt);
  return Number.isFinite(at) && args.now - at >= RETURN_AWAY_MS;
}

/** Whether the summary has anything to say: something happened, or the task waits on you. */
export function hasReturnNews(summary: ReturnSummary) {
  return (
    summary.changes.turns > 0 ||
    summary.changes.files > 0 ||
    summary.changes.steps > 0 ||
    summary.stop.kind === "need"
  );
}
