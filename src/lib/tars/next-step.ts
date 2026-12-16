import type { AgentRunPauseReason, AgentRunStopReason } from "@/lib/agent-runs/domain";
import type { BridgeAttentionKind } from "@/lib/bridge/attention-projection";
import { isTarsResponsibilityTerminal, selectTarsAttentionRows, tarsStateSignalId, type TarsAttentionRowLike, type TarsLane } from "./attention";
import { canAcceptTarsCompletion, tarsGoalNext } from "./completion";
import { TarsDetailCodeSchema, type TarsDetailCode, type TarsResponsibility, type TarsStageWait } from "./types";

/**
 * Who has to do what next for one piece of Tars work, as a code.
 *
 * Every stored state, detail code, pause and stop reason, stage wait, queue
 * wait and Bridge attention kind ends in exactly one code here, and each code
 * names one actor. The tray files work by that actor (`tarsLaneOf`), the card
 * says the code as one line (`card-view.ts`), and the sidebar counts the
 * same lane, so the three cannot disagree.
 *
 * The groups are checked in this order; the first that applies wins:
 * 1. a decision Tars asks the user (a proposal to confirm, a question, an
 *    unverified completion), whatever the stored state;
 * 2. a request waiting in the work's task or a helper's task;
 * 3. a ready result, by its goal's next step;
 * 4. a stop, by its reason;
 * 5. a wait nobody has to act on;
 * 6. Tars working;
 * 7. ended work.
 *
 * Pure, without translation or run details: the host and the renderer read it.
 * The lane never depends on what only the renderer knows (the run this window
 * read, the follow-up schedule): those only choose between codes of one lane.
 */
export type TarsNextActor = "you" | "tars" | "waiting" | "done";

export const TARS_NEXT_ACTOR = {
  // 1. Tars asks the user.
  confirm: "you", ask: "you", unverified: "you",
  // 2. A request in a task.
  approval: "you", question: "you", stageQuestion: "you", signOff: "you", taskRequest: "you", repeatedQuestion: "you",
  // 3. A ready result.
  resultConfirm: "you", resultPublish: "you", resultPublishing: "tars", resultPublishFailed: "you", resultReview: "you",
  resultFollowUpQueued: "waiting", repeatedResult: "you", mergedDifferentHead: "you",
  // 4. The work stopped.
  unmet: "you", loop: "you", expired: "you", stopped: "you", taskGone: "you", scopeGone: "you", notVerified: "you", userRunEnded: "you",
  assessmentFailed: "you", staleVerification: "you", mergedBaseUnavailable: "you", preparationFailed: "you", workingChangesGone: "you", taskChanged: "you", agentUnavailable: "you", unreadable: "you",
  controlledElsewhere: "you", turnStartFailed: "you", noReport: "you", actionFailed: "you", blocker: "you", dailyLimit: "you",
  pausedTaskChanged: "you", pausedRuntimeChanged: "you", pausedWaitExpired: "you", pausedLimitReached: "you",
  // 5. Nobody has to act.
  queuePrerequisite: "waiting", queueCheckMerge: "you", queueStopped: "you", queueCapacity: "waiting", queueStorageBusy: "waiting", queueTurn: "waiting", pausedByYou: "waiting", stoppedInTask: "waiting", takenOver: "waiting",
  dailyReset: "waiting", missingReservation: "you", providerLimit: "waiting", eventWait: "waiting", yourTurn: "waiting", nextCheck: "waiting",
  // 6. Tars is working.
  preparing: "tars", working: "tars", helper: "tars", checkingExisting: "tars", followingUp: "tars",
  // 7. Ended.
  donePullRequest: "done", doneMerged: "done", doneVerified: "done", doneAccepted: "done", doneFinishedByUser: "done", doneLaterRun: "done", doneCancelled: "done",
} as const satisfies Record<string, TarsNextActor>;

export type TarsNextCode = keyof typeof TARS_NEXT_ACTOR;

/** The fields of one Bridge attention row this rule reads; `confirms` marks a Tars proposal that is still live. */
export interface TarsNextAttention { id?: string; kind?: string; confirms?: boolean }

export type TarsNextRow = Pick<TarsResponsibility, "id" | "revision" | "state" | "detailCode" | "detailParams" | "completionGoal" | "publication" | "executionPending"
  | "agentRunId" | "failedFollowUpId" | "queueWait" | "stageWait" | "pendingRequests" | "waitingTaskId">;

export interface TarsNextFacts {
  row: TarsNextRow;
  /** Bridge's rows for this work (its own task, a helper's task, and Tars's own kinds). */
  attention: readonly TarsNextAttention[];
  /** Tars's next automatic look, when this window knows it; it never changes the lane. */
  followUp?: "pending" | "deferred" | "following" | "exhausted" | "exhaustedResult" | "nextCheck" | null;
  /** The work's run waits to be woken by an outside event, when this window read the run. */
  eventWait?: boolean;
}

/** What each Bridge kind means for the work's next step. Review rows stop nothing and ask nothing: they stay a note in the card's detail. */
type AttentionRole = "tars" | "approval" | "question" | "signOff" | "stuck" | "blocked" | "failed" | "stateRow" | "note";
const ATTENTION_ROLE = {
  "tars-decision": "tars", "tars-blocked": "stateRow",
  approval: "approval", "user-input": "question", "agent-run-sign-off": "signOff",
  "agent-run-stuck": "stuck", "agent-run-blocked": "blocked", "run-failed": "failed",
  "turn-stalled": "note", "result-ready": "note", "pr-ready-to-merge": "note", "pr-checks-failed": "note", "pr-changes-requested": "note",
  "pr-merge-conflict": "note", "pr-behind-base": "note",
} as const satisfies Record<BridgeAttentionKind, AttentionRole>;

function roleOf(kind: string | undefined): AttentionRole {
  return kind && Object.hasOwn(ATTENTION_ROLE, kind) ? ATTENTION_ROLE[kind as BridgeAttentionKind] : "note";
}

const PAUSE_REASON_CODE = {
  "paused-by-user": "pausedByYou", "taken-over": "takenOver", "task-identity-changed": "pausedTaskChanged", "runtime-changed": "pausedRuntimeChanged",
  "usage-limit": "providerLimit", "wait-expired": "pausedWaitExpired", "limit-reached": "pausedLimitReached",
} as const satisfies Record<AgentRunPauseReason, TarsNextCode>;

const STOP_REASON_CODE = {
  "task-unavailable": "taskGone", "turn-cap-reached": "loop", "acceptance-unmet": "unmet", expired: "expired",
} as const satisfies Record<AgentRunStopReason, TarsNextCode>;

const STAGE_GATE_CODE = {
  acceptanceUnmet: "unmet", stuck: "noReport", reportingUnavailable: "noReport", actionFailed: "actionFailed", blocker: "blocker",
} as const satisfies Record<NonNullable<TarsStageWait["gate"]>, TarsNextCode>;

const QUEUE_WAIT_CODE = {
  prerequisite: "queuePrerequisite", capacity: "queueCapacity", storageBusy: "queueStorageBusy", unknown: "queueTurn",
} as const satisfies Record<NonNullable<TarsResponsibility["queueWait"]>["code"], TarsNextCode>;

function reasonCode<K extends Record<string, TarsNextCode>>(codes: K, reason: string | undefined): TarsNextCode | null {
  return reason && Object.hasOwn(codes, reason) ? codes[reason as keyof K]! : null;
}

/**
 * The code a detail code stands for on work that has not ended, in the state
 * the host saves it with:
 * - `blocked` (preparation or observation failed, or the run ended short):
 *   every code but the ones named below;
 * - `waiting` (the run paused or its stage could not start): `runPaused`,
 *   `turnStartFailed`, `waitingForUser`, and `dailyUsageLimit`, which
 *   preparation also saves as `blocked`;
 * - `paused`: `stoppedInTask`, and an ownership code when the pause found the
 *   task controlled elsewhere;
 * - `running`: `followingUserRun`, `userTurnInTask`.
 * Null for a code that only ended work carries, and for free text.
 */
function codeStep(row: Pick<TarsNextRow, "state" | "detailCode" | "detailParams" | "completionGoal" | "executionPending">): TarsNextCode | null {
  const parsed = TarsDetailCodeSchema.safeParse(row.detailCode);
  if (!parsed.success) return null;
  const code: TarsDetailCode = parsed.data;
  const reason = row.detailParams?.reason;
  switch (code) {
    case "runStopped": return reasonCode(STOP_REASON_CODE, reason) ?? "stopped";
    case "runPaused": return reason === "missing-reservation" ? "missingReservation" : reasonCode(PAUSE_REASON_CODE, reason) ?? "pausedByYou";
    case "incompleteReport": return "unmet";
    case "unverifiedCompletion": return canAcceptTarsCompletion(row) ? "unverified" : "notVerified";
    case "userRunReportedCompletion": case "userRunEnded": return "userRunEnded";
    case "staleVerification": return "staleVerification";
    case "mergedBaseUnavailable": return "mergedBaseUnavailable";
    case "preparationFailed": return "preparationFailed";
    case "workingChangesUnavailable": return "workingChangesGone";
    case "scopeUnregistered": return "scopeGone";
    case "taskUnavailable": return "taskGone";
    case "taskIdentityChanged": case "taskInUse": return "taskChanged";
    case "executionAgentUnavailable": return "agentUnavailable";
    case "assignmentUnavailable": case "ownershipUnverified": case "observationFailed": return "unreadable";
    case "ownershipChanged": case "takenOverInTask": return "controlledElsewhere";
    case "turnStartFailed": return "turnStartFailed";
    case "dailyUsageLimit": return row.state === "waiting" ? "dailyReset" : "dailyLimit";
    // Thrown only while the work is already held, and that hold is what is saved: it reads as the pause it was.
    case "admissionWithdrawn": return "pausedByYou";
    case "stoppedInTask": return "stoppedInTask";
    case "executionExists": return "checkingExisting";
    case "waitingForUser": return "taskRequest";
    case "followingUserRun": case "userTurnInTask": return "yourTurn";
    case "acceptedWithoutVerification": case "runCancelled": case "finishedByUser": case "userRunAfterPublication": return null;
  }
}

/** Work that stands still because the user chose so: they took it over, paused it, or stopped a turn in its task. */
function heldByChoice(row: Pick<TarsNextRow, "state" | "detailCode">) {
  return row.state === "takenOver" || (row.state === "paused" && (!row.detailCode || row.detailCode === "stoppedInTask"));
}

function doneCode(row: TarsNextRow): TarsNextCode {
  if (row.state === "cancelled") return "doneCancelled";
  if (row.detailCode === "finishedByUser") return "doneFinishedByUser";
  if (row.detailCode === "userRunAfterPublication") return "doneLaterRun";
  if (row.detailCode === "acceptedWithoutVerification") return "doneAccepted";
  const publication = row.publication?.state === "opened" && row.publication.url ? row.publication : null;
  if (publication) return publication.watch?.stopped === "merged" ? "doneMerged" : "donePullRequest";
  return "doneVerified";
}

function resultCode(row: TarsNextRow): TarsNextCode {
  if (row.executionPending) return "resultFollowUpQueued";
  const next = tarsGoalNext(row);
  switch (next) {
    case "publishing": return "resultPublishing";
    case "publishFailed": return "resultPublishFailed";
    case "publish": return "resultPublish";
    case "mergeUnknown": return "resultReview";
    case "confirm": case "complete": case "execution": return "resultConfirm";
  }
}

/** A request waiting in a task, by the most specific thing known about it; null when nothing asks. */
function requestCode(row: TarsNextRow, roles: ReadonlySet<AttentionRole>): TarsNextCode | null {
  const waiting = row.state === "waiting";
  const pending = waiting ? row.pendingRequests ?? [] : [];
  if (roles.has("approval") || pending.some((request) => request.kind === "approval")) return "approval";
  if (roles.has("question") || pending.some((request) => request.kind === "question")) return "question";
  if (waiting && row.stageWait?.kind === "question") return "stageQuestion";
  if (roles.has("signOff") || (waiting && row.stageWait?.kind === "signOff")) return "signOff";
  return waiting && row.detailCode === "waitingForUser" ? "taskRequest" : null;
}

/** What Bridge says stopped the work's task, when the row itself does not say it. */
function haltCode(row: TarsNextRow, roles: ReadonlySet<AttentionRole>): TarsNextCode | null {
  const gate = row.state === "waiting" && row.stageWait?.kind === "gate" ? row.stageWait.gate : undefined;
  if (gate) return STAGE_GATE_CODE[gate];
  if (roles.has("stuck")) return "noReport";
  if (roles.has("blocked")) return "actionFailed";
  return roles.has("failed") ? "stopped" : null;
}

function goingCode(facts: TarsNextFacts): TarsNextCode {
  const { row } = facts;
  if (row.state === "waiting" && row.waitingTaskId) return "helper";
  if (facts.eventWait) return "eventWait";
  if (facts.followUp === "nextCheck" || facts.followUp === "deferred") return "nextCheck";
  return facts.followUp === "pending" || facts.followUp === "following" ? "followingUp" : "working";
}

export function tarsNextStep(facts: TarsNextFacts): TarsNextCode {
  const { row } = facts;
  const review = tarsStateSignalId(row);
  // The row Stave adds for a blocked or ready result is said by the state itself; a decision Tars proposed or asked is one more, and comes first.
  const decisions = facts.attention.filter((entry) => roleOf(entry.kind) === "tars" && entry.id !== review);
  if (decisions.some((entry) => entry.confirms)) return "confirm";
  if (decisions.length) return decisions.every((entry) => entry.id?.startsWith("tars:decision:unverified:")) ? "unverified" : "ask";
  if ((row.state === "resultReady" || row.state === "completed") && !row.executionPending
    && row.publication?.watch?.stopped === "mergedDifferentHead") return "mergedDifferentHead";
  if (isTarsResponsibilityTerminal(row)) return row.failedFollowUpId ? "assessmentFailed" : doneCode(row);
  // While work is held by choice, what Bridge lists for its task neither stops it nor asks anything new: it goes on when the user says.
  const roles = new Set(heldByChoice(row) ? [] : facts.attention.map((entry) => roleOf(entry.kind)));
  const request = requestCode(row, roles);
  if (request) return facts.followUp === "exhausted" ? "repeatedQuestion" : request;
  if (row.failedFollowUpId) return "assessmentFailed";
  const ended = (code: TarsNextCode): TarsNextCode => facts.followUp === "exhaustedResult" && TARS_NEXT_ACTOR[code] === "you" ? "repeatedResult" : code;
  switch (row.state) {
    case "resultReady": return ended(resultCode(row));
    case "blocked": {
      const code = codeStep(row) ?? "stopped";
      // An unverified completion and Tars's own check of an existing run are not results that repeat.
      return code === "unverified" || code === "checkingExisting" ? code : ended(code);
    }
    case "takenOver": return "takenOver";
    case "queued":
      if (row.queueWait?.code === "prerequisite" && (row.queueWait.state === "cancelled" || row.queueWait.merge === "unavailable" || !row.queueWait.title)) return "queueStopped";
      if (row.queueWait?.code === "prerequisite" && (row.queueWait.merge === "unconfirmed" || row.queueWait.merge === "unpublished")) return "queueCheckMerge";
      return row.queueWait ? QUEUE_WAIT_CODE[row.queueWait.code] : "queueTurn";
    case "paused": return codeStep(row) ?? "pausedByYou";
    case "preparing":
      if (!row.agentRunId) return "preparing";
      return haltCode(row, roles) ?? goingCode(facts);
    case "waiting": return codeStep(row) ?? haltCode(row, roles) ?? goingCode(facts);
    case "running": {
      const code = codeStep(row);
      return haltCode(row, roles) ?? (code === "yourTurn" ? code : goingCode(facts));
    }
    case "completed": case "cancelled": return doneCode(row);
  }
}

const LANE_OF = { you: "needsYou", tars: "running", waiting: "running", done: "done" } as const satisfies Record<TarsNextActor, TarsLane>;

/** The tray's three groups follow the actor: Needs you, In progress (Tars works, or a wait nobody acts on), Done. */
export function tarsLaneOfStep(code: TarsNextCode): TarsLane {
  return LANE_OF[TARS_NEXT_ACTOR[code]];
}

/**
 * Where a responsibility sits in the tray, from its row and Bridge's rows for
 * it. Work the user took over or paused themselves is in progress: nobody is
 * blocked, and it goes on when they say. A running work whose only rows are
 * review notes (a pull request's status, a quiet turn) stays in progress too.
 */
export function tarsLaneOf(row: TarsNextRow, attention: readonly TarsNextAttention[]): TarsLane {
  return tarsLaneOfStep(tarsNextStep({ row, attention }));
}

/**
 * How many pieces of Tars work need the user: the cards the tray's "needs
 * you" lane holds, one per piece of work however many rows Bridge lists for it.
 * The lane header, the tray's indicator and the sidebar's Tars entry all say
 * this number.
 */
export function countTarsWorkNeedingUser(items: readonly TarsAttentionRowLike[], responsibilities: readonly TarsResponsibility[]): number {
  const { byResponsibility } = selectTarsAttentionRows(items, responsibilities);
  return responsibilities.filter((row) => tarsLaneOf(row, byResponsibility.get(row.id) ?? []) === "needsYou").length;
}
