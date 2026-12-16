import { i18n, type I18nKey } from "@/i18n/runtime";
import { formatDuration, formatNumber, formatTime } from "@/i18n/format";
import { describeAgentRunStatus } from "@/lib/agent-runs/agent-run-status";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import type { WorkState } from "@/components/aui/components/state-vocabulary";
import { tarsSummaryExcerpt } from "./completion-summary";
import { describePrerequisite, describeTarsMergeArchiveReasons } from "./detail";
import type { TarsLiveProgress } from "./live-progress";
import { TARS_NEXT_ACTOR, tarsNextStep, type TarsNextActor, type TarsNextCode } from "./next-step";
import { tarsRecordedChangeCount } from "./outputs-model";
import type { TarsPublishReason } from "./publication";
import { isTarsPublishable } from "./publish-model";
import { projectTarsReport } from "./report-model";
import type { TarsTrayAttentionInput, TarsTrayAttentionRow, TarsTrayCard, TarsTrayDecision } from "./tray-model";
import { isTarsTaskOperation, type TarsControlOperation, type TarsResponsibility } from "./types";

/**
 * A Tars work card says one thing about its work: who has to do what next,
 * with at most one button. `next-step.ts` decides the step as a code from the
 * stored row and Bridge's rows; this file says that code as one translated
 * line ("You: see which criteria are unmet") and picks the button, using what
 * only this window knows (the run it read, the turn it observes).
 */

type CardFacts = Pick<TarsTrayCard, "row" | "attention" | "controls" | "run"> & Partial<Pick<TarsTrayCard, "followUp" | "progress" | "queue">>;

/** Why publishing a ready result failed, in the host's reason for it, and what the user can do. */
export function describeTarsPublishFailure(row: Pick<TarsResponsibility, "publication">): string {
  return i18n.t("shell:tars.goal.next.publishFailedBecause", { reason: i18n.t(`shell:tars.publish.reason.${row.publication?.reason ?? "unknown"}`) });
}

/**
 * The one action a card shows beside its line. Confirm and a control go
 * through the host's own paths; the rest only open something: the decision in
 * the conversation, a task, the report, the publish card, the pull request,
 * the daily limit's setting, or the composer with this work selected.
 */
export type TarsCardPrimary =
  | { kind: "confirm"; decision: TarsTrayDecision }
  | { kind: "control"; operation: TarsControlOperation }
  | { kind: "answer" }
  /** `request`: the task a request waits in (the work's own or a helper's) and the workspace it runs in; absent, the work's own task. `review`: the task holds a stage to sign off. */
  | { kind: "openTask"; request?: { taskId: string; workspaceId: string }; review?: boolean }
  | { kind: "openReport" }
  /** Opens the publish confirmation card; `retry` after a publication that failed. Nothing is pushed until the user confirms it there. */
  | { kind: "publish"; retry: boolean }
  | { kind: "openPullRequest"; url: string; number: number | null }
  | { kind: "changeLimit" }
  | { kind: "followUp" };

/**
 * Whether the work's task can be opened. Preparation names the task before it
 * prepares the workspace and creates the task (`tars-runtime.ts`), so until
 * the work's run exists that id leads nowhere.
 */
export function tarsTaskOpens(row: Pick<TarsResponsibility, "state" | "taskId" | "agentRunId">) {
  return Boolean(row.taskId) && !(row.state === "preparing" && !row.agentRunId);
}

/** The glyph a line leads with, from the shared state vocabulary. */
const MARK_OF = { you: "needs-you", tars: "working", waiting: "waiting", done: "ready" } as const satisfies Record<TarsNextActor, WorkState>;

const ACTOR_KEY = {
  you: "shell:tars.next.actor.you", tars: "shell:tars.next.actor.tars", waiting: "shell:tars.next.actor.waiting", done: "shell:tars.next.actor.done",
} as const satisfies Record<TarsNextActor, I18nKey>;

const CONFIRM_KEY = {
  pause: "shell:tars.next.confirm.pause", resume: "shell:tars.next.confirm.resume", cancel: "shell:tars.next.confirm.cancel",
  takeover: "shell:tars.next.confirm.takeover", handBack: "shell:tars.next.confirm.handBack", acceptCompletion: "shell:tars.next.confirm.acceptCompletion",
  startNow: "shell:tars.next.confirm.startNow", extend: "shell:tars.next.confirm.extend", retryStage: "shell:tars.next.confirm.retryStage",
  skipStage: "shell:tars.next.confirm.skipStage", signOff: "shell:tars.next.confirm.signOff", approve: "shell:tars.next.confirm.approve",
  deny: "shell:tars.next.confirm.deny", answer: "shell:tars.next.confirm.answer", message: "shell:tars.next.confirm.message",
  requestChanges: "shell:tars.next.confirm.requestChanges",
} as const satisfies Record<TarsControlOperation, I18nKey>;

const PUBLISH_REASON_KEY = {
  notOwned: "shell:tars.next.publishReason.notOwned", notCompleted: "shell:tars.next.publishReason.notCompleted", notVerified: "shell:tars.next.publishReason.notVerified",
  stale: "shell:tars.next.publishReason.stale", noWorkspace: "shell:tars.next.publishReason.noWorkspace", noChanges: "shell:tars.next.publishReason.noChanges",
  noRemote: "shell:tars.next.publishReason.noRemote", baseUnavailable: "shell:tars.next.publishReason.baseUnavailable", ghUnavailable: "shell:tars.next.publishReason.ghUnavailable",
  wrongBranch: "shell:tars.next.publishReason.wrongBranch", alreadyPublished: "shell:tars.next.publishReason.alreadyPublished", inProgress: "shell:tars.next.publishReason.inProgress",
  publishFailed: "shell:tars.next.publishReason.publishFailed", notByFollowUp: "shell:tars.next.publishReason.notByFollowUp", unknown: "shell:tars.next.publishReason.unknown",
} as const satisfies Record<TarsPublishReason, I18nKey>;

/** The line of every code that needs no words from the work itself. */
const FIXED_LINE = {
  unverified: "shell:tars.next.unverified", taskRequest: "shell:tars.next.requestBare", repeatedQuestion: "shell:tars.next.repeatedQuestion",
  resultConfirm: "shell:tars.next.resultConfirm", resultPublish: "shell:tars.next.resultPublish", resultPublishing: "shell:tars.next.resultPublishing",
  resultFollowUpQueued: "shell:tars.next.resultFollowUpQueued", repeatedResult: "shell:tars.next.repeatedResult",
  unmet: "shell:tars.next.unmet", loop: "shell:tars.next.loop", expired: "shell:tars.next.expired", stopped: "shell:tars.next.stopped",
  taskGone: "shell:tars.next.taskGone", scopeGone: "shell:tars.next.scopeGone", notVerified: "shell:tars.next.notVerified", userRunEnded: "shell:tars.next.userRunEnded",
  mergedDifferentHead: "shell:tars.next.mergedDifferentHead",
  assessmentFailed: "shell:tars.next.assessmentFailed", staleVerification: "shell:tars.next.staleVerification", mergedBaseUnavailable: "shell:tars.next.mergedBaseUnavailable", preparationFailed: "shell:tars.next.preparationFailed", workingChangesGone: "shell:tars.next.workingChangesGone",
  taskChanged: "shell:tars.next.taskChanged", agentUnavailable: "shell:tars.next.agentUnavailable", unreadable: "shell:tars.next.unreadable",
  controlledElsewhere: "shell:tars.next.controlledElsewhere", turnStartFailed: "shell:tars.next.turnStartFailed", noReport: "shell:tars.next.noReport",
  actionFailed: "shell:tars.next.actionFailed", dailyLimit: "shell:tars.next.dailyLimit",
  dailyReset: "shell:tars.next.dailyReset", missingReservation: "shell:tars.next.missingReservation", pausedTaskChanged: "shell:tars.next.pausedTaskChanged",
  pausedRuntimeChanged: "shell:tars.next.pausedRuntimeChanged", pausedWaitExpired: "shell:tars.next.pausedWaitExpired", pausedLimitReached: "shell:tars.next.pausedLimitReached",
  queueStorageBusy: "shell:tars.next.queueStorageBusy", pausedByYou: "shell:tars.next.pausedByYou",
  stoppedInTask: "shell:tars.next.stoppedInTask", takenOver: "shell:tars.next.takenOver", yourTurn: "shell:tars.next.yourTurn",
  preparing: "shell:tars.next.preparing", helper: "shell:tars.next.helper", checkingExisting: "shell:tars.next.checkingExisting", followingUp: "shell:tars.next.followingUp",
  doneAccepted: "shell:tars.next.doneAccepted", doneFinishedByUser: "shell:tars.next.doneFinishedByUser", doneCancelled: "shell:tars.next.doneCancelled",
} as const satisfies Partial<Record<TarsNextCode, I18nKey>>;

/** The codes whose line carries words from the work: a question, a stage, a reason, a time, a number. */
type WordedCode = Exclude<TarsNextCode, keyof typeof FIXED_LINE>;

/** What only this window knows about running work; absent, the line says what the row and the run say. */
export interface TarsNextView {
  readFailed?: boolean;
  live?: Pick<TarsLiveProgress, "running" | "freshness" | "observedAt" | "stage"> | null;
  now?: number;
}

function wordsOf(entry: TarsTrayAttentionRow<TarsTrayAttentionInput> | undefined) {
  return entry?.item.detail?.trim() || null;
}

function entryOf(card: CardFacts, kind: string) {
  return card.attention.find((entry) => entry.item.kind === kind);
}

/** The request a card's line names, as the host last observed it in the work's task or a helper's. */
function pendingOf(row: TarsResponsibility, kind: "approval" | "question") {
  return row.state === "waiting" ? row.pendingRequests?.find((request) => request.kind === kind) : undefined;
}

function publicationOf(row: TarsResponsibility) {
  return row.publication?.state === "opened" && row.publication.url ? row.publication : null;
}

/** The proposal the line and the button speak for: one that changes the work itself before one that answers in its task. */
function proposalOf(card: CardFacts): TarsTrayDecision | null {
  const decisions = card.attention.flatMap((entry) => entry.decision ? [entry.decision] : []);
  return decisions.find((decision) => !isTarsTaskOperation(decision.operation)) ?? decisions[0] ?? null;
}


/** Running work: the stage in hand, or that nothing was observed, never a step it did not report. */
function workingLine(card: CardFacts, view: TarsNextView) {
  const { live, now = Date.now() } = view;
  if (view.readFailed || live?.running && (live.freshness === "none" || live.freshness === "stale" && live.observedAt === null))
    return i18n.t("shell:tars.next.unconfirmed");
  if (live?.running && live.freshness === "stale" && live.observedAt !== null)
    return i18n.t("shell:tars.next.stale", { duration: formatDuration(Math.max(0, now - live.observedAt), { units: 1 }) });
  const stage = live?.stage ?? card.progress?.current ?? null;
  if (!stage) return i18n.t("shell:tars.next.working");
  return stage.attempt > 1 ? i18n.t("shell:tars.next.stageAttempt", { title: stage.title, attempt: stage.attempt }) : i18n.t("shell:tars.next.stage", { title: stage.title });
}

function wordedLine(code: WordedCode, card: CardFacts, view: TarsNextView): string {
  const { row } = card;
  // The question a line quotes, or the line that says there is one when its words are not known here.
  const asked = (question: string | null | undefined, bare: string) => question?.trim() ? i18n.t("shell:tars.next.answer", { question: question.trim() }) : bare;
  const number = publicationOf(row)?.number ?? null;
  switch (code) {
    case "confirm": {
      const proposal = proposalOf(card);
      return proposal ? i18n.t(CONFIRM_KEY[proposal.operation]) : i18n.t("shell:tars.next.askBare");
    }
    case "ask":
      // Bridge's row wraps the question in its own sentence; the line quotes the question itself, as Tars asked it.
      return asked(card.attention.find((entry) => entry.question)?.question, i18n.t("shell:tars.next.askBare"));
    case "approval": {
      const pending = pendingOf(row, "approval");
      const request = pending ? [pending.toolName.trim(), pending.summary.trim()].filter(Boolean).join(": ") : wordsOf(entryOf(card, "approval"));
      return request ? i18n.t("shell:tars.next.approval", { request }) : i18n.t("shell:tars.next.requestBare");
    }
    case "question": {
      const pending = pendingOf(row, "question");
      return asked(pending ? pending.questions?.[0]?.question || pending.summary : wordsOf(entryOf(card, "user-input")), i18n.t("shell:tars.next.requestBare"));
    }
    case "stageQuestion":
      return asked(row.stageWait?.missing, i18n.t("shell:tars.next.requestBare"));
    case "signOff": {
      const stage = view.live?.stage?.title ?? card.progress?.current?.title;
      return stage ? i18n.t("shell:tars.next.signOff", { stage }) : i18n.t("shell:tars.next.signOffBare");
    }
    case "resultPublishFailed":
      return i18n.t("shell:tars.next.resultPublishFailed", { reason: i18n.t(PUBLISH_REASON_KEY[row.publication?.reason ?? "unknown"]) });
    case "resultReview":
      return number ? i18n.t("shell:tars.next.resultReview", { number }) : i18n.t("shell:tars.next.resultReviewUnnumbered");
    case "blocker": {
      const missing = row.stageWait?.missing?.trim();
      return missing ? i18n.t("shell:tars.next.blocker", { missing }) : i18n.t("shell:tars.next.blockerBare");
    }
    case "queueTurn":
      return card.queue && card.queue.total > 1 ? i18n.t("shell:tars.next.queuePosition", { position: formatNumber(card.queue.position), total: formatNumber(card.queue.total) })
        : i18n.t("shell:tars.next.queueTurn");
    case "queueCheckMerge":
    case "queuePrerequisite":
    case "queueStopped": {
      const wait = row.queueWait;
      return describePrerequisite(wait?.code === "prerequisite" ? wait : null);
    }
    case "queueCapacity":
      if (row.queueWait?.code !== "capacity") return i18n.t("shell:tars.next.queueTurn");
      return i18n.t(row.queueWait.scope === "profile" ? "shell:tars.next.queueProfileCapacity" : "shell:tars.next.queueCapacity",
        { active: row.queueWait.active, limit: row.queueWait.limit });
    case "providerLimit": {
      const resumeAt = card.run?.agentRun.usageLimit?.resumeAt;
      return resumeAt ? i18n.t("shell:tars.next.providerLimit", { time: formatTime(resumeAt) }) : i18n.t("shell:tars.next.providerLimitBare");
    }
    case "eventWait": {
      const status = card.run ? describeAgentRunStatus(card.run) : null;
      const event = status?.waiting ? status.reason?.trim() : null;
      return event ? i18n.t("shell:tars.next.eventWait", { event }) : i18n.t("shell:tars.next.eventWaitBare");
    }
    case "nextCheck":
      return card.followUp?.at ? i18n.t("shell:tars.next.nextCheck", { time: formatTime(card.followUp.at) }) : i18n.t("shell:tars.next.followingUp");
    case "working":
      return workingLine(card, view);
    case "donePullRequest":
      return number ? i18n.t("shell:tars.next.donePullRequest", { number }) : i18n.t("shell:tars.next.donePullRequestUnnumbered");
    case "doneMerged": {
      // A workspace Tars could not archive after the merge is the one thing left over from finished work, so the line says it.
      const kept = describeTarsMergeArchiveReasons(row);
      if (kept) return i18n.t("shell:tars.next.doneMergedKept", { reasons: kept });
      return number ? i18n.t("shell:tars.next.doneMerged", { number }) : i18n.t("shell:tars.next.doneMergedUnnumbered");
    }
    case "doneLaterRun":
      return number ? i18n.t("shell:tars.next.doneLaterRun", { number }) : i18n.t("shell:tars.next.doneLaterRunUnnumbered");
    case "doneVerified": {
      const summary = card.run ? tarsSummaryExcerpt(projectTarsReport(row, card.run).summary ?? "") : "";
      return summary ? i18n.t("shell:tars.next.doneSummary", { summary }) : i18n.t("shell:tars.next.doneVerified");
    }
  }
}

/** What a code's button does when everything it needs is there; `resolvePrimary` falls back when it is not. */
type PrimaryPlan = "confirm" | "answer" | "request" | "review" | "report" | "task" | "publish" | "retryPublish" | "pullRequest" | "resume" | "cancel"
  | "retryStage" | "startNow" | "handBack" | "followUp" | "changeLimit" | "none";

const PRIMARY_PLAN = {
  confirm: "confirm", ask: "answer", unverified: "answer",
  approval: "request", question: "request", stageQuestion: "request", signOff: "review", taskRequest: "request", repeatedQuestion: "request",
  resultConfirm: "report", resultPublish: "publish", resultPublishing: "none", resultPublishFailed: "retryPublish", resultReview: "pullRequest",
  resultFollowUpQueued: "none", repeatedResult: "report", mergedDifferentHead: "pullRequest",
  unmet: "report", loop: "report", expired: "report", stopped: "task", taskGone: "cancel", scopeGone: "cancel", notVerified: "report", userRunEnded: "resume",
  // Its run ended, so the host refuses Resume: only new verification work, asked through Tars, checks it again.
  assessmentFailed: "followUp", staleVerification: "followUp", mergedBaseUnavailable: "resume", preparationFailed: "resume", workingChangesGone: "cancel", taskChanged: "followUp", agentUnavailable: "resume", unreadable: "task",
  controlledElsewhere: "task", turnStartFailed: "retryStage", noReport: "retryStage", actionFailed: "report", blocker: "task", dailyLimit: "changeLimit", dailyReset: "none", missingReservation: "task",
  pausedTaskChanged: "resume", pausedRuntimeChanged: "resume", pausedWaitExpired: "resume", pausedLimitReached: "resume",
  queuePrerequisite: "none", queueCheckMerge: "none", queueStopped: "cancel", queueCapacity: "startNow", queueStorageBusy: "startNow", queueTurn: "startNow", pausedByYou: "resume", stoppedInTask: "resume", takenOver: "handBack",
  providerLimit: "none", eventWait: "none", yourTurn: "none", nextCheck: "none",
  preparing: "none", working: "none", helper: "none", checkingExisting: "none", followingUp: "none",
  donePullRequest: "pullRequest", doneMerged: "pullRequest", doneVerified: "report", doneAccepted: "report", doneFinishedByUser: "none", doneLaterRun: "pullRequest",
  doneCancelled: "report",
} as const satisfies Record<TarsNextCode, PrimaryPlan>;

/** Which openers this view has; a card never offers a button that leads nowhere. */
export interface TarsCardOpeners { answer: boolean; report: boolean; publish?: boolean; followUp?: boolean }

function resolvePrimary(plan: PrimaryPlan, card: CardFacts, can: TarsCardOpeners): TarsCardPrimary | null {
  const { row } = card;
  // The card's title already opens the work's task, so the task is a button only where the line itself sends the user there.
  const openTask: TarsCardPrimary | null = tarsTaskOpens(row) ? { kind: "openTask" } : null;
  const ended = row.state === "completed" || row.state === "cancelled";
  // Ended work opens its report only once this window has read the run the report comes from.
  const openReport: TarsCardPrimary | null = can.report && row.agentRunId && (!ended || card.run) ? { kind: "openReport" } : null;
  // A button this view cannot honour is left out: the line still says what to do.
  const control = (operation: TarsControlOperation, admitted: boolean): TarsCardPrimary | null => admitted ? { kind: "control", operation } : null;
  switch (plan) {
    case "none": return null;
    case "confirm": {
      const proposal = proposalOf(card);
      // An answer in the task (approve, answer, words) is confirmed only on the conversation card that shows it.
      if (proposal && !isTarsTaskOperation(proposal.operation)) return { kind: "confirm", decision: proposal };
      return can.answer ? { kind: "answer" } : null;
    }
    case "answer":
      // A decision Tars asks is answered on its conversation card; a view without one leaves the task.
      if (card.attention.some((entry) => entry.item.kind === "tars-decision")) return can.answer ? { kind: "answer" } : null;
      // The stored row says a decision is due before the decision reached this window: the report shows what it is about.
      return openReport ?? (card.controls.includes("acceptCompletion") ? { kind: "control", operation: "acceptCompletion" } : null);
    case "request": case "review": {
      // A request is answered where it waits: in its own task, which may be a helper's, in the workspace that task runs in.
      const item = card.attention.find((entry) => entry.item.taskId && ["approval", "user-input", "agent-run-sign-off"].includes(entry.item.kind))?.item;
      const pending = row.state === "waiting" ? row.pendingRequests?.[0] : undefined;
      const taskId = item?.taskId ?? pending?.taskId ?? (row.state === "waiting" ? row.waitingTaskId : undefined);
      const review = plan === "review" ? { review: true } : {};
      // An approval or question of the work's agents is answered in the dock above the composer, which also links to its task.
      if (plan === "request" && can.answer && row.state === "waiting" && row.pendingRequests?.length) return { kind: "answer" };
      if (taskId && taskId !== row.taskId) return { kind: "openTask", request: { taskId, workspaceId: item?.workspaceId ?? pending?.workspaceId ?? row.executionWorkspaceId ?? row.workspaceId }, ...review };
      return openTask ? { ...openTask, ...review } : null;
    }
    case "report": return openReport;
    case "task": return openTask;
    case "publish": case "retryPublish":
      return can.publish && isTarsPublishable(row) ? { kind: "publish", retry: plan === "retryPublish" } : openReport;
    case "pullRequest": {
      const publication = publicationOf(row);
      return publication ? { kind: "openPullRequest", url: publication.url!, number: publication.number } : openReport;
    }
    // The host resumes paused or blocked work, and waiting work whose run paused.
    case "resume": return control("resume", row.state === "paused" || row.state === "blocked" || (row.state === "waiting" && Boolean(row.agentRunId)));
    case "retryStage": return control("retryStage", Boolean(row.agentRunId));
    case "cancel": return control("cancel", card.controls.includes("cancel"));
    case "startNow": return card.controls.includes("startNow") ? { kind: "control", operation: "startNow" } : null;
    case "handBack": return card.controls.includes("handBack") ? { kind: "control", operation: "handBack" } : null;
    case "followUp": return can.followUp ? { kind: "followUp" } : null;
    case "changeLimit": return { kind: "changeLimit" };
  }
}

export interface TarsNextAction {
  code: TarsNextCode;
  actor: TarsNextActor;
  /** The actor's word, which the line begins with, so a surface can weight it. */
  actorWord: string;
  /** The whole line, "who: what": one translated sentence. */
  line: string;
  /** The glyph the line leads with. */
  mark: WorkState;
  primary: TarsCardPrimary | null;
}

/**
 * The work's next action: one line and at most one button. `can` says which
 * openers this view has; `view` carries what this window observes of running
 * work. The lane the card sits in follows the same code (`tarsLaneOf`), read
 * without the run, so the line and the group never disagree.
 */
export function tarsNextAction(card: CardFacts, can: TarsCardOpeners, view: TarsNextView = {}): TarsNextAction {
  const run = card.run?.agentRun;
  const code = tarsNextStep({
    row: card.row,
    attention: card.attention.map((entry) => ({ id: entry.item.id, kind: entry.item.kind, confirms: entry.decision !== null })),
    followUp: card.followUp?.status ?? null,
    eventWait: run?.eventWait?.status === "waiting",
  });
  const actor = TARS_NEXT_ACTOR[code];
  const line = Object.hasOwn(FIXED_LINE, code) ? i18n.t(FIXED_LINE[code as keyof typeof FIXED_LINE]) : wordedLine(code as WordedCode, card, view);
  return {
    code, actor, line, actorWord: i18n.t(ACTOR_KEY[actor]),
    mark: code === "approval" ? "approval" : code === "doneCancelled" ? "stopped"
      : code === "doneAccepted" || code === "doneFinishedByUser" || code === "doneLaterRun" ? "idle" : MARK_OF[actor],
    primary: (code === "queuePrerequisite" || code === "queueCheckMerge") && card.row.queueWait?.code === "prerequisite" && card.row.queueWait.pullRequest
      ? { kind: "openPullRequest", url: card.row.queueWait.pullRequest, number: null }
      : resolvePrimary(code === "working" && view.live?.running && view.live.freshness === "stale" ? "task" : PRIMARY_PLAN[code], card, can),
  };
}

/** A card's shortcut targets: each is offered only when it exists. */
export interface TarsCardShortcuts {
  pullRequest: { url: string; number: number | null } | null;
  /** The files the run recorded as changed; `files` is null when the change has no usable count. */
  changes: { files: number | null } | null;
  /** The execution workspace Tars created for the work; never the workspace the request came from. */
  workspace: { workspaceId: string } | null;
}

/** The count walks the run's stage records; a run this window read is one object until it changes, so it is counted once. */
const changeCounts = new WeakMap<AgentRunDetail, number | null>();

function changedFiles(run: AgentRunDetail): number | null {
  if (!changeCounts.has(run)) changeCounts.set(run, tarsRecordedChangeCount(run));
  return changeCounts.get(run) ?? null;
}

/**
 * Where a card's shortcut line leads: the work's pull request once it is
 * open, its changes once its run recorded some, and its own workspace once
 * that exists. Work that is still being set up has none of them, and a
 * workspace Tars archived after the merge is no longer there to go to.
 */
export function tarsCardShortcuts(card: Pick<TarsTrayCard, "row" | "run">): TarsCardShortcuts {
  const { row } = card;
  const publication = publicationOf(row);
  const files = card.run && card.run.agentRun.id === row.agentRunId ? changedFiles(card.run) : 0;
  return {
    pullRequest: publication ? { url: publication.url!, number: publication.number } : null,
    changes: files === 0 ? null : { files },
    workspace: row.executionWorkspaceId && row.mergeArchive?.state !== "archived" ? { workspaceId: row.executionWorkspaceId } : null,
  };
}
