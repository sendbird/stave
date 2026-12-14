import { BELL_SHORT_QUESTION_OPTIONS } from "@/lib/bridge/inline-interaction";
import { tarsAskRequestRef, type TarsDecisionView } from "./decisions";
import type { TarsControlInput, TarsPendingRequest, TarsResponsibility } from "./types";

/**
 * The approvals and questions the agents of Tars-owned work ask the user, as
 * the dock above the Tars composer offers them. A request is read only from a
 * responsibility's own `pendingRequests` (the work's task and the tasks of the
 * helpers its run delegated to), which the host fills; a task Tars does not
 * own never has a row here, and the host checks the same list before it
 * answers. The user answers; nothing here answers for them.
 */

/** The most options a question shows here; one with more is answered in its task. The notification bell's limit. */
export const TARS_AGENT_REQUEST_OPTION_MAX = BELL_SHORT_QUESTION_OPTIONS.max;
/** The longest typed answer the host accepts (`TarsControlInputSchema.answers`). */
export const TARS_AGENT_ANSWER_MAX_CHARS = 2_000;

export interface TarsAgentQuestion {
  key: string;
  question: string;
  /** Empty: the question is answered in words only. */
  options: ReadonlyArray<{ label: string; description: string | null }>;
  /** Typed words are an answer too: beside the options ("Other answer"), or the whole answer when there are none. */
  custom: boolean;
}

/** How one request is answered here: an approval's two buttons, a form of questions, or only in its task. */
export type TarsAgentRequestForm =
  | { kind: "approval" }
  | { kind: "options" | "text"; questions: readonly TarsAgentQuestion[] }
  | { kind: "task" };

export interface TarsAgentRequestItem {
  /** The dock item's id; `ref` names the request to the host. */
  id: string;
  ref: string;
  responsibilityId: string;
  /** The work's revision when the request was read; an answer is bound to it. */
  revision: number;
  title: string;
  /** Who asks: the work's own agent in its task, or a helper in a task of its run. */
  asker: "work" | "helper";
  /** The work's assigned agent, when the work itself asks. */
  agentId: string | null;
  /** When the wait began, for the dock's order. */
  since: string;
  request: TarsPendingRequest;
  form: TarsAgentRequestForm;
}

export function tarsAgentRequestId(ref: string) {
  return `request:${ref}`;
}

/** The form a request takes in the dock. Anything it cannot answer exactly as its task would is left to the task. */
export function tarsAgentRequestForm(request: TarsPendingRequest): TarsAgentRequestForm {
  if (request.kind === "approval") return { kind: "approval" };
  const questions = request.questions ?? [];
  if (request.partial || !questions.length || questions.some((question) => question.taskOnly || question.options.length > TARS_AGENT_REQUEST_OPTION_MAX))
    return { kind: "task" };
  return {
    kind: questions.some((question) => question.options.length) ? "options" : "text",
    questions: questions.map((question) => ({
      key: question.key, question: question.question,
      options: question.options.map((label, index) => ({ label, description: question.descriptions?.[index] || null })),
      custom: question.options.length === 0 || question.allowCustom === true,
    })),
  };
}

/** Work Tars holds and can answer for: it waits, or runs (the user's own turn in its task may ask them something). */
function answersThroughTars(row: Pick<TarsResponsibility, "state">) {
  return row.state === "waiting" || row.state === "running";
}

/** The request refs a waiting Tars decision already offers to answer: one fact is one dock item, and Tars's own card is it. */
function refsOfferedByDecisions(decisions: readonly Pick<TarsDecisionView, "state" | "options">[]) {
  const refs = new Set<string>();
  for (const decision of decisions) {
    if (decision.state !== "waiting") continue;
    const ask = tarsAskRequestRef(decision.options);
    if (ask) refs.add(ask.ref);
    for (const option of decision.options) if (option.kind === "control" && option.control.input?.requestRef) refs.add(option.control.input.requestRef);
  }
  return refs;
}

/**
 * Every request waiting on the user in Tars-owned work, oldest first. A
 * request leaves this list as soon as it leaves its responsibility's
 * `pendingRequests`: answered in its task or from the bell, or stale because
 * its turn ended or the run stopped, paused, ended or was taken over.
 */
export function collectTarsAgentRequests(responsibilities: readonly TarsResponsibility[],
  decisions: readonly Pick<TarsDecisionView, "state" | "options">[] = []): TarsAgentRequestItem[] {
  const offered = refsOfferedByDecisions(decisions);
  const items: TarsAgentRequestItem[] = [];
  const seen = new Set<string>();
  for (const row of responsibilities) {
    if (!answersThroughTars(row)) continue;
    for (const request of row.pendingRequests ?? []) {
      if (offered.has(request.ref) || seen.has(request.ref)) continue;
      seen.add(request.ref);
      items.push({ id: tarsAgentRequestId(request.ref), ref: request.ref, responsibilityId: row.id, revision: row.revision, title: row.title,
        asker: request.taskId === row.taskId ? "work" : "helper", agentId: request.taskId === row.taskId ? row.agentId ?? null : null,
        since: request.since ?? row.updatedAt, request, form: tarsAgentRequestForm(request) });
    }
  }
  return orderTarsDock(items);
}

/** The dock's one sequence: Tars's own decisions and the agents' requests together, oldest first; equal times keep their order. */
export function orderTarsDock<T extends { since: string }>(entries: readonly T[]): T[] {
  return entries.map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.since.localeCompare(b.entry.since) || a.index - b.index).map(({ entry }) => entry);
}

/** What the user chose for one request. */
export type TarsAgentRequestResponse =
  | { operation: "approve" | "deny" }
  | { operation: "answer"; answers: Readonly<Record<string, string>> };

/** One question's answer as the form holds it: a picked option, or typed words. */
export type TarsAgentAnswerDraft = { option: number } | { custom: string };

/** The answers to send, or null while a question is unanswered (or a typed answer is too long). */
export function tarsAgentAnswers(questions: readonly TarsAgentQuestion[], drafts: Readonly<Record<string, TarsAgentAnswerDraft | undefined>>): Record<string, string> | null {
  const answers: Record<string, string> = {};
  for (const question of questions) {
    const draft = drafts[question.key];
    const value = !draft ? "" : "option" in draft ? question.options[draft.option]?.label ?? "" : question.custom ? draft.custom.trim() : "";
    if (!value || value.length > TARS_AGENT_ANSWER_MAX_CHARS) return null;
    answers[question.key] = value;
  }
  return questions.length ? answers : null;
}

/** The control input the host's task operation takes for this response. */
export function tarsAgentRequestInput(item: Pick<TarsAgentRequestItem, "ref">, response: TarsAgentRequestResponse): TarsControlInput {
  return response.operation === "answer" ? { requestRef: item.ref, answers: { ...response.answers } } : { requestRef: item.ref };
}
