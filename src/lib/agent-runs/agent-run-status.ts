import { isPinnedReviewerStage, matchingIndependentReview, stageReviewVerdict } from "./review-finalization";
import { describeAgentRunUsageLimit } from "./usage-limit";
import { activeEventWait, describeEventWaitDetail, describeEventWaitLabel, eventWaitChecksLink, eventWaitTargetLabel, type AgentRunEventWait, type EventWaitChecksLink } from "./event-wait";
import { getStageDisplayTitle } from "@/lib/agent-runs/stage-display";
import { findTaskPendingDecision } from "@/lib/bridge/task-status";
import { i18n } from "@/i18n/runtime";
/**
 * How an agent run reads. A run is an agent run (`agent-run.ts`) with one
 * implicit stage or the stages of the agent's workflow, so its surfaces drop
 * the workflow vocabulary (Agent run, workflow) and show the agent, a state,
 * the stages when there is more than one, the Done when lines and what the
 * run produced.
 *
 * Pure. Used by the agent run surfaces in `src/components/agent-runs/` for runs
 * marked `origin: "agent"`; a legacy run keeps its own copy of everything but
 * the badge, which every run wears (`describeAgentRunStatus`).
 */
import { describeRunPlan } from "./plan-progress";
import type { WorkState } from "@/components/aui/components/state-vocabulary";
import { formatDateTime, formatDuration } from "@/i18n/format";
import type { AgentRunPromptProvenance, ChatMessage } from "@/types/chat";
import { extractRunAssignment, hasAgentOrigin } from "./agent-run";
import type { AgentRunDetail } from "./api";
import { collectAcceptanceCriteria } from "./briefing";
import { isActiveAgentRunState, latestStageRecord, type AgentRun, type AgentRunStopReason, type StagePlan } from "./domain";
import { classifyStageEvidence, describeActionEvidence, isVerifiedEvidence } from "./evidence";
import { inheritedWorkspaceChecks, inheritedWorkspaceCheckProgress, inheritedWorkspaceCheckRevision, workspaceCheckMet, workspaceCheckMode, workspaceCheckProgress, workspaceCheckRevision, workspaceCheckRevisionMatches, type WorkspaceCheckProgress } from "./workspace-check";
import { type AgentRunBadgeTone, type StageState } from "./agent-run-view";
import { describeUsageShort } from "./usage";
import { activeMsAt } from "./active-time";
import { revisionsMatch } from "./verification-contract";

export { extractRunAssignment };

/**
 * The six badges a run wears. The sidebar mark, the Bridge card, the Run panel
 * and the run line all read them from `describeAgentRunStatus`, so they never
 * disagree. Waiting for an event or a usage reset is still Running.
 */
export const AGENT_RUN_BADGES = ["running", "needs-answer", "paused", "halted", "completed", "stopped"] as const;
export type AgentRunBadge = (typeof AGENT_RUN_BADGES)[number];

export const AGENT_RUN_BADGE_LABELS: Record<AgentRunBadge, string> = {
  get running() { return i18n.t("agentRuns:badge.running"); },
  get "needs-answer"() { return i18n.t("agentRuns:badge.needsAnswer"); },
  get paused() { return i18n.t("agentRuns:badge.paused"); },
  get halted() { return i18n.t("agentRuns:badge.halted"); },
  get completed() { return i18n.t("agentRuns:badge.completed"); },
  get stopped() { return i18n.t("agentRuns:badge.stopped"); },
};

/** A decision card the run's lead task holds open. */
export type AgentRunDecision = "question" | "approval";

/**
 * The decision card a lead task holds open, from its turn (`user_input`,
 * `approval`) or its Bridge status (`waiting-input`, `waiting-approval`).
 */
export function agentRunDecisionOf(pending: string | null | undefined): AgentRunDecision | null {
  if (pending === "approval" || pending === "waiting-approval") return "approval";
  if (pending === "user_input" || pending === "waiting-input") return "question";
  return null;
}

const decisionByMessages = new WeakMap<readonly ChatMessage[], AgentRunDecision | null>();

/**
 * The run's pending decision: a question or approval card its lead task's
 * messages hold unanswered. The one derivation every surface that shows a
 * run's badge uses, read from the same source as the Bridge card's status
 * (`findTaskPendingDecision`), so answering one of two approvals leaves every
 * surface on Needs your answer. Not the turn's single `pendingInteraction`
 * hint, which only tracks the prompts blocking the current turn (an async
 * question or one an earlier turn left open does not raise it).
 *
 * Remembered per messages array (the store replaces it on change), so the
 * store selectors that call it on every update stay a lookup.
 */
export function agentRunDecisionOfMessages(messages: ChatMessage[] | null | undefined): AgentRunDecision | null {
  if (!messages || messages.length === 0) return null;
  const known = decisionByMessages.get(messages);
  if (known !== undefined) return known;
  const decision = agentRunDecisionOf(findTaskPendingDecision(messages));
  decisionByMessages.set(messages, decision);
  return decision;
}

const STOP_REASON_TEXT: Record<AgentRunStopReason, string> = {
  get "task-unavailable"() { return i18n.t("agentRuns:agentRunStatus.taskUnavailable"); },
  get "turn-cap-reached"() { return i18n.t("agentRuns:agentRunStatus.turnCapReached"); },
  get "acceptance-unmet"() { return i18n.t("agentRuns:agentRunStatus.acceptanceUnmet"); },
  get expired() { return i18n.t("agentRuns:agentRunStatus.expired"); },
};

/** The glyph beside the words: its shape (a shared work state) and its color. */
export interface AgentRunStatusMark {
  state: WorkState;
  tone: StageState;
}

/** Each badge's tone and mark; a run waiting between turns wears the waiting mark. */
const BADGE_LOOK: Record<AgentRunBadge, { tone: AgentRunBadgeTone; mark: AgentRunStatusMark }> = {
  running: { tone: "accent", mark: { state: "working", tone: "active" } },
  "needs-answer": { tone: "warning", mark: { state: "needs-you", tone: "waiting" } },
  paused: { tone: "neutral", mark: { state: "paused", tone: "idle" } },
  halted: { tone: "warning", mark: { state: "halted", tone: "waiting" } },
  completed: { tone: "success", mark: { state: "ready", tone: "done" } },
  stopped: { tone: "neutral", mark: { state: "stopped", tone: "skipped" } },
};
const WAITING_LOOK = { tone: "neutral", mark: { state: "waiting", tone: "idle" } } as const;
const APPROVAL_MARK: AgentRunStatusMark = { state: "approval", tone: "waiting" };

/**
 * Each run badge as the shared work state. `describeAgentRunStatus` refines it
 * in two places only: a running run between turns wears `waiting`, and a run
 * asking for an approval wears `approval`; every run surface reads the result
 * from `AgentRunStatus.mark`.
 */
export function agentRunBadgeToWorkState(badge: AgentRunBadge): WorkState {
  return BADGE_LOOK[badge].mark.state;
}

/**
 * What recovers the run: ask the stage again, start a new run from the
 * assignment, or resume a run halted at the old turn limit.
 */
export type AgentRunRecovery = "retry-stage" | "new-run" | "resume";

export interface AgentRunStatus {
  badge: AgentRunBadge;
  /** The badge's word. */
  label: string;
  /** What the badge stands on, such as `Waiting · PR checks`, `Question` or `Blocked`. */
  subtitle: string | null;
  tone: AgentRunBadgeTone;
  mark: AgentRunStatusMark;
  /** Running between turns until an outside event or a usage reset. */
  waiting: boolean;
  /** The outside event the run waits for between turns, when that is why it waits. */
  eventWait: AgentRunEventWait | null;
  /** The agent's name; the run's implicit workflow carries it. */
  agentName: string;
  /** Why the run stands where it does, in one sentence. */
  reason: string | null;
  /** Set when the run stopped moving: it gets a reason card with Retry and Take control. */
  recovery: AgentRunRecovery | null;
}

/** `Halted · Blocked`: the badge and its subtitle, as one run of words. */
export function formatAgentRunBadge(status: Pick<AgentRunStatus, "label" | "subtitle">): string {
  return status.subtitle ? `${status.label} · ${status.subtitle}` : status.label;
}

/**
 * The Checks page of the pull request a running run sits waiting on, when the
 * host confirmed which one (`eventWaitChecksLink`); null for any other state.
 */
export function agentRunWaitChecksLink(detail: AgentRunDetail): EventWaitChecksLink | null {
  const { agentRun } = detail;
  const stage = agentRun.workflow.stages[agentRun.currentStageIndex];
  const record = stage ? latestStageRecord(detail.stages, stage.id) : undefined;
  return eventWaitChecksLink(activeEventWait(agentRun, record));
}

/**
 * The state of an agent run in the words people see: one of six badges, what
 * it stands on, and why. `decision` is the question or approval card the lead
 * task holds open, which only its messages know (`agentRunDecisionOfMessages`).
 */
export function describeAgentRunStatus(detail: AgentRunDetail, decision: AgentRunDecision | null = null): AgentRunStatus {
  const { agentRun } = detail;
  const agentName = agentRun.workflow.name;
  const make = (
    badge: AgentRunBadge,
    subtitle: string | null = null,
    extra: { reason?: string | null; recovery?: AgentRunRecovery | null; mark?: AgentRunStatusMark } = {},
  ): AgentRunStatus => ({
    badge,
    label: AGENT_RUN_BADGE_LABELS[badge],
    subtitle,
    tone: BADGE_LOOK[badge].tone,
    mark: extra.mark ?? BADGE_LOOK[badge].mark,
    waiting: false,
    eventWait: null,
    agentName,
    reason: extra.reason ?? null,
    recovery: extra.recovery ?? null,
  });
  // Running, between turns: "Running · Waiting · PR checks".
  const waiting = (subtitle: string, reason: string, eventWait: AgentRunEventWait | null = null): AgentRunStatus => ({
    ...make("running", subtitle, { reason, mark: WAITING_LOOK.mark }),
    tone: WAITING_LOOK.tone,
    waiting: true,
    eventWait,
  });
  const paused = (): AgentRunStatus => {
    const reason = agentRun.reasonDetail ?? i18n.t("agentRuns:agentRunStatus.extraCopy213");
    switch (agentRun.pauseReason) {
      case "usage-limit": {
        if (agentRun.dailyUsageLimit || (agentRun.usageLimit && !agentRun.usageLimit.resumeAt)) return waiting(i18n.t("agentRuns:badge.usageLimit"), describeAgentRunUsageLimit(agentRun));
        const resumeAt = agentRun.usageLimit?.resumeAt;
        return resumeAt
          ? waiting(i18n.t("agentRuns:badge.usageWait", { time: formatDateTime(resumeAt) }), describeAgentRunUsageLimit(agentRun))
          : make("halted", i18n.t("agentRuns:badge.usageLimit"), { reason: describeAgentRunUsageLimit(agentRun) });
      }
      case "limit-reached":
        // Only runs halted before turn counts stopped pausing a run; Resume continues them.
        return make("halted", i18n.t("agentRuns:limit.reached"), { reason, recovery: "resume" });
      case "wait-expired":
        return make("halted", i18n.t("agentRuns:badge.waitExpired"), { reason });
      case "task-identity-changed":
      case "runtime-changed":
        return make("halted", i18n.t("agentRuns:badge.recoveryNeeded"), { reason });
      case "taken-over":
        return make("paused", i18n.t("agentRuns:badge.takenOver"), { reason });
      case "paused-by-user":
      case null:
        return make("paused", null, { reason });
    }
  };
  switch (agentRun.state) {
    case "completed":
      return make("completed");
    case "cancelled":
      return make("stopped");
    case "stopped":
      return make("stopped", null, {
        reason: agentRun.reasonDetail ?? (agentRun.stopReason ? STOP_REASON_TEXT[agentRun.stopReason] : null),
        recovery: "new-run",
      });
    case "paused":
      return paused();
    case "running":
      break;
  }
  if (decision) {
    return make("needs-answer", i18n.t(decision === "approval" ? "agentRuns:badge.approval" : "agentRuns:badge.question"), {
      mark: decision === "approval" ? APPROVAL_MARK : undefined,
    });
  }
  const stage = agentRun.workflow.stages[agentRun.currentStageIndex];
  const record = stage ? latestStageRecord(detail.stages, stage.id) : undefined;
  const wait = activeEventWait(agentRun, record);
  if (wait) return waiting(describeEventWaitLabel(wait), describeEventWaitDetail(wait, eventWaitTargetLabel(detail.events, wait)), wait);
  switch (record?.status) {
    case "awaiting-sign-off":
      // A sign-off is the approval card of a stage that asks first.
      return make("needs-answer", i18n.t("agentRuns:badge.approval"), {
        mark: APPROVAL_MARK,
        reason: stage ? i18n.t("agentRuns:agentRunStatus.extraCopy217", { value1: getStageDisplayTitle(stage) }) : i18n.t("agentRuns:agentRunStatus.extraCopy218"),
      });
    case "blocked":
      return make("halted", i18n.t("agentRuns:badge.blocked"), {
        reason: record.blockReason === "reporting-unavailable"
          ? i18n.t("agentRuns:agentRunStatus.extraCopy214")
          : (record.detail ?? i18n.t("agentRuns:agentRunStatus.extraCopy215")),
        recovery: record.blockReason === "action-failed" || record.blockReason === "acceptance-unmet" ? "retry-stage" : null,
      });
    case "stuck":
      return make("halted", i18n.t("agentRuns:badge.blocked"), {
        reason: record.detail ?? i18n.t("agentRuns:agentRunStatus.extraCopy216"),
        recovery: "retry-stage",
      });
    default:
      return make("running");
  }
}

/**
 * The run's wall-clock span: from its start to now, or to its last change once
 * it ended, pauses and waits included.
 */
export function agentRunWallClockMs(detail: AgentRunDetail, now: number): number {
  const { agentRun } = detail;
  const end = isActiveAgentRunState(agentRun.state) ? now : Date.parse(agentRun.updatedAt);
  return Math.max(0, end - Date.parse(agentRun.createdAt));
}

/**
 * How long the run has worked, or worked: its active time when the host
 * reports it (pauses, waits on the user and host downtime left out), else its
 * wall-clock span from an older host.
 */
export function agentRunElapsedMs(detail: AgentRunDetail, now: number): number {
  return detail.activeTime ? activeMsAt(detail.activeTime, now) : agentRunWallClockMs(detail, now);
}

/**
 * Whether the run's time is still counting, so a surface keeps its clock
 * live: while the host reports a span counting, or for an older host while the
 * run is active.
 */
export function agentRunClockRunning(detail: AgentRunDetail): boolean {
  return detail.activeTime ? detail.activeTime.activeSince !== null : isActiveAgentRunState(detail.agentRun.state);
}

/**
 * How long the run has worked, or worked, in the shared duration words
 * (`2m 10s`), as Bridge reads a task: `agentRunElapsedMs`.
 */
export function agentRunDuration(detail: AgentRunDetail, now: number): string {
  return formatDuration(agentRunElapsedMs(detail, now));
}

export type DoneWhenStatus = "met-verified" | "met-reported" | "unmet" | "unverified";

export const DONE_WHEN_LABELS: Record<DoneWhenStatus, string> = {
  get "met-verified"() { return i18n.t("agentRuns:agentRunStatus.metVerified"); },
  get "met-reported"() { return i18n.t("agentRuns:agentRunStatus.metReported"); },
  get unmet() { return i18n.t("agentRuns:agentRunStatus.unmet"); },
  get unverified() { return i18n.t("agentRuns:agentRunStatus.unverified"); },
};

export interface AgentRunDoneWhenLine {
  text: string;
  status: DoneWhenStatus;
  label: string;
  /** Derived from the stage definition before any criteria were reported. */
  stageFallback?: true;
  /** A workspace check criterion: which of its actions passed. */
  checks?: WorkspaceCheckProgress;
}

/**
 * The run's latest report, with what Stave saw of it: the last AI stage that
 * reported complete, else the last AI stage (or, in a run of Stave actions
 * only, the first stage) as it stands. A one-stage run reads its one stage.
 */
function reportOf(detail: AgentRunDetail) {
  const stages = detail.agentRun.workflow.stages;
  const ai = stages.filter((candidate) => candidate.kind === "ai");
  const reported = [...ai]
    .reverse()
    .find((candidate) => latestStageRecord(detail.stages, candidate.id)?.report?.outcome === "complete");
  const stage = reported ?? ai.at(-1) ?? stages[0];
  const record = stage ? latestStageRecord(detail.stages, stage.id) : undefined;
  const report = record?.report?.outcome === "complete" ? record.report : null;
  const evidence = report ? classifyStageEvidence(report, record?.facts ?? null, { inherited: stage !== undefined && stages.indexOf(stage) < detail.agentRun.currentStageIndex }) : [];
  return { stage, record, report, evidence };
}

/**
 * Whether the latest word on a criterion is Stave's own check, in the order
 * `collectAcceptanceCriteria` settles it: stage by stage up to the current one,
 * within a stage its report, then a Run script action's result, then its host
 * check. Met-verified when that latest word is a Stave check that passed on the
 * stage's latest attempt; not verified when it is one that did not; null when
 * it is a report, so the reported status stands.
 */
function hostCheckResult(detail: AgentRunDetail, text: string): { status: DoneWhenStatus; checks?: WorkspaceCheckProgress } | null {
  const key = text.trim();
  let result: { status: DoneWhenStatus; checks?: WorkspaceCheckProgress } | null = null;
  const { agentRun } = detail;
  const currentStage = agentRun.workflow.stages[agentRun.currentStageIndex];
  const current = currentStage ? latestStageRecord(detail.stages, currentStage.id) : undefined;
  const ownCheck = currentStage?.acceptanceCriteria?.find((criterion) => criterion.text.trim() === key);
  if (current && ownCheck) {
    if (currentStage?.kind === "ai" && ownCheck.verification === "stave-check") {
      const mode = workspaceCheckMode(ownCheck);
      return {
        status: workspaceCheckMet(current, ownCheck.scriptIds, ownCheck.scriptDefinitions, mode) ? "met-verified" : "unverified",
        checks: workspaceCheckProgress(current, ownCheck.scriptIds, ownCheck.scriptDefinitions, { mode }),
      };
    }
    if (currentStage?.kind === "action" && currentStage.action.type === "run-script")
      return { status: current.facts?.action?.type === "run-script" && isVerifiedEvidence(describeActionEvidence(current.facts.action, current.facts)) ? "met-verified" : "unverified" };
  }
  const inherited = inheritedWorkspaceChecks(detail).get(key);
  if (current && inherited && !(currentStage?.kind === "ai" && currentStage.role === "plan")) {
    const reported = current.report?.outcome === "complete" ? current.report.acceptanceCriteria?.find((criterion) => criterion.text.trim() === key) : undefined;
    if (reported && reported.status !== "met") return null;
    return {
      status: inheritedWorkspaceCheckRevision(detail, current, inherited) ? "met-verified" : "unverified",
      ...(inherited.actionScriptId ? {} : { checks: inheritedWorkspaceCheckProgress(detail, current, inherited) }),
    };
  }
  for (let index = 0; index <= agentRun.currentStageIndex && index < agentRun.workflow.stages.length; index += 1) {
    const stage = agentRun.workflow.stages[index]!;
    const record = latestStageRecord(detail.stages, stage.id);
    if (!record) continue;
    const reported = record.report?.outcome === "complete" && record.report.acceptanceCriteria?.some((criterion) => criterion.text.trim() === key);
    const scriptAction = stage.kind === "action" && record.facts?.action?.type === "run-script" && stage.acceptanceCriteria?.some((criterion) => criterion.text.trim() === key)
      ? record.facts.action : null;
    const hostCheck = stage.kind === "ai" ? stage.acceptanceCriteria?.find((criterion) => criterion.verification === "stave-check" && criterion.text.trim() === key) : undefined;
    const earlier = index < agentRun.currentStageIndex;
    if (scriptAction) result = { status: isVerifiedEvidence(describeActionEvidence(scriptAction, record.facts, undefined, { inherited: earlier })) ? "met-verified" : "unverified" };
    else if (hostCheck) {
      const mode = workspaceCheckMode(hostCheck);
      result = {
        status: (earlier
          ? workspaceCheckRevisionMatches(workspaceCheckRevision(record, hostCheck.scriptIds, hostCheck.scriptDefinitions, mode), record.facts?.workspaceRevision)
          : workspaceCheckMet(record, hostCheck.scriptIds, hostCheck.scriptDefinitions, mode)) ? "met-verified" : "unverified",
        checks: workspaceCheckProgress(record, hostCheck.scriptIds, hostCheck.scriptDefinitions, { inherited: earlier, mode }),
      };
    }
    else if (reported) result = null;
  }
  return result;
}

/** Which actions of a workspace check criterion passed, when Stave's own check decides it. */
export function describeCriterionChecks(detail: AgentRunDetail, text: string): WorkspaceCheckProgress | undefined {
  return hostCheckResult(detail, text)?.checks;
}

/**
 * The run's Done when: the criteria the agent reported, else the assignment's
 * own line, each with its status. Only a `stave-check` criterion can read as
 * checked by Stave, and only when Stave's own check met it; every other line
 * stays the agent's word. `describeStaveChecks` lists what Stave saw succeed.
 */
export function describeDoneWhen(detail: AgentRunDetail): AgentRunDoneWhenLine[] {
  const { stage, record } = reportOf(detail);
  const line = (text: string, status: DoneWhenStatus, checks?: WorkspaceCheckProgress): AgentRunDoneWhenLine => ({
    text,
    status,
    label: DONE_WHEN_LABELS[status],
    ...(checks ? { checks } : {}),
  });
  const criteria = collectAcceptanceCriteria(detail, true);
  if (criteria.length > 0) {
    return criteria.map((criterion) => {
      const host = hostCheckResult(detail, criterion.text);
      return host
        ? line(criterion.text, host.status, host.checks)
        : line(criterion.text, criterion.status === "met" ? "met-reported" : criterion.status);
    });
  }
  const fallback = (text: string, completed: boolean): AgentRunDoneWhenLine => ({
    ...line(text, completed ? "met-reported" : "unverified"),
    stageFallback: true,
  });
  const stages = detail.agentRun.workflow.stages;
  if (stages.length > 1) {
    return stages.flatMap((candidate) => candidate.kind === "ai"
      ? [fallback(candidate.doneWhen, latestStageRecord(detail.stages, candidate.id)?.status === "completed")]
      : []);
  }
  const text = stage?.kind === "ai" ? stage.doneWhen : (stage?.title ?? "");
  if (!text) return [];
  // No criteria were reported: the stage's own line holds once it reports complete.
  return [fallback(text, record?.status === "completed")];
}

/**
 * The checks Stave saw succeed on the current work, once each: a workspace
 * check by its action name (its commands can run long), anything else by
 * command or label.
 */
export function describeStaveChecks(detail: AgentRunDetail): string[] {
  const reported = reportOf(detail);
  const completed = detail.agentRun.state === "completed" && (!reported.report || reported.record?.status === "completed")
    ? completedStages(detail) : [];
  const final = completed.at(-1)?.record.facts?.workspaceRevision;
  const evidence = completed.length ? completed.flatMap(({ record }, index) => {
    // Earlier checks count only if they still apply to the final workspace.
    if (index !== completed.length - 1 && !revisionsMatch(record.facts?.workspaceRevision, final)) return [];
    const report = record.report?.outcome === "complete" ? record.report : null;
    const action = record.facts?.action;
    return [
      ...classifyStageEvidence(report, record.facts),
      ...(action?.type === "run-script"
        ? [{ ...describeActionEvidence(action, record.facts), scriptId: action.scriptId }] : []),
    ];
  }) : reported.evidence;
  const passed = new Set<string>();
  for (const item of evidence) {
    const name = (item.scriptId ?? item.command ?? item.label).trim();
    if (!name) continue;
    if (isVerifiedEvidence(item)) passed.add(name);
    else if (item.outcome === "failed" || item.scriptId) passed.delete(name);
  }
  return [...passed];
}

export interface AgentRunChanges {
  files: number;
  insertions: number;
  deletions: number;
}

function changeRecord(detail: AgentRunDetail) {
  if (detail.agentRun.state !== "completed") return reportOf(detail).record;
  // Each diff starts at its own stage attempt's HEAD. A later diff may cover
  // only part of the run, and summing diffs would count overlapping edits twice.
  const changed = detail.stages.filter(({ facts }) =>
    facts && (facts.changedPathsTruncated || facts.changedPaths?.length || facts.diff?.filesChanged),
  );
  return changed.length === 1 ? changed[0] : undefined;
}

/** The recorded shortstat, when one stage accounts for the observed changes. */
export function describeAgentRunChanges(detail: AgentRunDetail): AgentRunChanges | null {
  const diff = changeRecord(detail)?.facts?.diff;
  return diff && diff.filesChanged > 0
    ? { files: diff.filesChanged, insertions: diff.insertions, deletions: diff.deletions }
    : null;
}

/**
 * The stage whose observed diff `describeAgentRunChanges` counts, to open in
 * Review on the same files; null when there is no diff or no start commit to
 * diff from.
 */
export function agentRunChangesStage(detail: AgentRunDetail): { agentRunId: string; stageId: string; attempt: number } | null {
  const record = changeRecord(detail);
  return record?.facts?.diff && record.startHeadSha
    ? { agentRunId: detail.agentRun.id, stageId: record.stageId, attempt: record.attempt }
    : null;
}

export interface AgentRunPullRequestLink {
  url: string;
  number: number;
}

/** The pull request the run's report links to, when it names one. */
export function findAgentRunPullRequest(detail: AgentRunDetail): AgentRunPullRequestLink | null {
  const { report, evidence } = reportOf(detail);
  const urls = [
    ...(detail.report?.links.map((link) => link.url) ?? []),
    ...(report?.artifacts.map((artifact) => artifact.url) ?? []),
    ...evidence.flatMap((item) => (item.ref ? [item.ref] : [])),
  ];
  for (const url of urls) {
    const number = /\/pull\/(\d+)/.exec(url)?.[1];
    if (number) return { url, number: Number(number) };
  }
  return null;
}

export interface AgentRunResult {
  status: AgentRunStatus;
  duration: string;
  doneWhen: AgentRunDoneWhenLine[];
  /** Checks Stave itself saw succeed; empty when it saw none. */
  staveChecks: string[];
  changes: AgentRunChanges | null;
  pullRequest: AgentRunPullRequestLink | null;
  summaries: Array<{ stageId: string; title: string; text: string; reviewVerdict?: "passed" | "changes-requested" }>;
  independentReview: { reviewedCommit: string; finalCommit?: string; coverage: "matches" | "changed" | "unknown" } | null;
  spent: string | null;
}

/** A skipped repair after a re-review must not hide the repair that ran. */
function completedStages(detail: AgentRunDetail) {
  const completed = detail.stages.filter((record) => record.status === "completed");
  return detail.agentRun.workflow.stages.flatMap((stage) => {
    const record = latestStageRecord(completed, stage.id);
    return record ? [{ stage, record }] : [];
  }).sort((a, b) => (a.record.endedAt ?? "").localeCompare(b.record.endedAt ?? ""));
}

function describeStageSummaries(detail: AgentRunDetail): AgentRunResult["summaries"] {
  return completedStages(detail).flatMap(({ stage, record }) => {
    const report = record.report?.outcome === "complete" ? record.report : null;
    const action = record.facts?.action;
    const text = report?.summary.trim() || (action ? describeActionEvidence(action, record.facts).label : "");
    const reviewVerdict = stageReviewVerdict(stage, report);
    if (!text && !reviewVerdict) return [];
    return [{ stageId: stage.id, title: getStageDisplayTitle(stage), text, reviewVerdict }];
  });
}

function describeIndependentReview(detail: AgentRunDetail): AgentRunResult["independentReview"] {
  if (detail.agentRun.state !== "completed") return null;
  const completed = completedStages(detail);
  const reviewStage = completed.findLast(({ stage }) => isPinnedReviewerStage(stage));
  const report = reviewStage?.record.report;
  const review = matchingIndependentReview(report?.outcome === "complete" ? report : undefined);
  if (!review?.revision.cleanCommit) return null;
  const reviewedCommit = review.revision.cleanCommit;
  const final = completed.at(-1)?.record.facts?.workspaceRevision;
  if (final?.status !== "known") return { reviewedCommit, coverage: "unknown" };
  if (final.cleanCommit === reviewedCommit) {
    return { reviewedCommit, coverage: revisionsMatch(review.revision, final) ? "matches" : "unknown" };
  }
  return { reviewedCommit, finalCommit: final.cleanCommit, coverage: "changed" };
}

/** Everything the Result card and the panel's Result section show. */
export function describeAgentRunResult(detail: AgentRunDetail, now: number, decision: AgentRunDecision | null = null): AgentRunResult {
  return {
    status: describeAgentRunStatus(detail, decision),
    duration: agentRunDuration(detail, now),
    doneWhen: describeDoneWhen(detail),
    staveChecks: describeStaveChecks(detail),
    changes: describeAgentRunChanges(detail),
    pullRequest: findAgentRunPullRequest(detail),
    summaries: describeStageSummaries(detail),
    independentReview: describeIndependentReview(detail),
    spent: describeUsageShort(detail.usage),
  };
}

export type AgentRunCardKind = "result" | "reason";

/**
 * What an agent run leaves at the end of its conversation: the result once it
 * is ready, the reason with Retry and Take control once it failed. Nothing
 * while the run is active, because the run bar owns its state and actions
 * then, nothing after the user stopped it, and nothing once a message started
 * after the run ended (the card is history).
 */
export function selectAgentRunCard(args: {
  detail: AgentRunDetail;
  lastMessageStartedAt?: string | null;
}): AgentRunCardKind | null {
  const { agentRun } = args.detail;
  if (!hasAgentOrigin(agentRun) || isActiveAgentRunState(agentRun.state)) return null;
  if (args.lastMessageStartedAt && Date.parse(args.lastMessageStartedAt) > Date.parse(agentRun.updatedAt)) return null;
  const status = describeAgentRunStatus(args.detail);
  if (status.badge === "completed") return "result";
  return status.recovery ? "reason" : null;
}

/** A user bubble of an agent run: the user's words and the compiled prompt folded under them. */
/** A stage or continuation that a run turn ran, for Stave's stage card in the transcript. */
export interface AgentRunPromptStage {
  /** Position in the workflow, 0-based. */
  index: number;
  total: number;
  title: string;
  doneWhen: string;
  instruction: string;
}

export interface AgentRunPromptView {
  /** The assignment as the user wrote it; null for a prompt that carries none. */
  assignment: string | null;
  /** The whole compiled prompt, for the disclosure; null while the run has not written it. */
  instructions: string | null;
  /**
   * The stage this automatic continuation started: the host
   * draws Stave's stage card instead of repeating the assignment as the
   * user's bubble. Null for the original input, a follow-up, or an unlinked turn.
   */
  stage: AgentRunPromptStage | null;
}

/**
 * The stage a continuation ran. A marked row names it;
 * an older row is found through the run's `turn-linked` event for the turn.
 * Null for the original input (which shows the user's words), an action
 * stage, or a turn the run has not linked.
 */
export function resolveAgentRunPromptStage(args: {
  run: Pick<AgentRun, "workflow"> | null | undefined;
  provenance?: Pick<AgentRunPromptProvenance, "stageIndex" | "stageId" | "isContinuation"> | null;
  turnId?: string;
  events?: AgentRunDetail["events"];
}): AgentRunPromptStage | null {
  const stages = args.run?.workflow.stages;
  if (!stages) return null;
  let stageId = args.provenance?.stageId ?? null;
  let index = typeof args.provenance?.stageIndex === "number" ? args.provenance.stageIndex : -1;
  if (stageId === null && index < 0 && args.turnId) {
    for (const event of args.events ?? []) {
      if (event.kind === "turn-linked" && event.detail.turnId === args.turnId && typeof event.detail.stageId === "string") {
        stageId = event.detail.stageId;
        break;
      }
    }
  }
  if (stageId !== null) index = stages.findIndex((stage) => stage.id === stageId);
  if (index < 0) return null;
  if (index === 0) {
    // New rows carry this at dispatch. Older rows use event order, never the
    // current stage attempt (which would change historical messages on Retry).
    let continuation = args.provenance?.isContinuation;
    if (continuation === undefined && args.turnId) {
      const linked = (args.events ?? []).filter((event) => event.kind === "turn-linked" && typeof event.detail.turnId === "string");
      const own = linked.find((event) => event.detail.turnId === args.turnId);
      continuation = Boolean(own && linked.some((event) => event.sequence < own.sequence));
    }
    if (!continuation) return null;
  }
  const stage = stages[index];
  if (!stage || stage.kind !== "ai") return null;
  return { index, total: stages.length, title: getStageDisplayTitle(stage), doneWhen: stage.doneWhen, instruction: stage.instruction };
}

/**
 * How a user message reads as an agent run's prompt, or null when it is not
 * one. The host marks the rows a run writes (`agentRunPrompt`), so they split
 * from their first frame. A row written before the mark is found through the
 * run that started its turn (`runAssignment`). A send still waiting on its
 * run (`pending`) draws the assignment, the instructions to come; a blank
 * one is not a run prompt yet.
 */
export function resolveAgentRunPrompt(args: {
  text: string;
  provenance?: AgentRunPromptProvenance | null;
  runAssignment?: string | null;
  pending?: boolean;
  /** The stage the turn ran when it is not the first (`resolveAgentRunPromptStage`). */
  stage?: AgentRunPromptStage | null;
}): AgentRunPromptView | null {
  if (args.pending) {
    // A send with no words (attachments only) has nothing to split: it stays
    // the user's own message rather than read as a prompt from Stave.
    const assignment = args.text.trim();
    return assignment ? { assignment, instructions: null, stage: null } : null;
  }
  // Only a stage prompt carries the assignment; a follow-up has no stage card.
  const withStage = (assignment: string | null): AgentRunPromptView => ({
    assignment,
    instructions: args.text,
    stage: assignment ? (args.stage ?? null) : null,
  });
  if (args.provenance) return withStage(args.provenance.assignment?.trim() || null);
  if (typeof args.runAssignment === "string") {
    return withStage(extractRunAssignment(args.text, args.runAssignment));
  }
  return null;
}

export type AgentRunFirstPromptState = "pending" | "landed" | "ended";

/**
 * Where an Agent-mode send stands between the composer and the first user
 * row its run writes: `landed` once the transcript holds that row, `ended`
 * when the run ended without writing one, `pending` otherwise. A run that is
 * stuck or waits on the user before its first turn stays pending: its bar
 * says why, and its prompt stays in view until Retry writes the row.
 */
export function resolveAgentRunFirstPrompt(args: {
  agentRunId: string;
  messages: readonly Pick<ChatMessage, "role" | "turnId" | "agentRunPrompt">[];
  detail: AgentRunDetail | undefined;
}): AgentRunFirstPromptState {
  const linked = new Set<string>();
  for (const event of args.detail?.events ?? []) {
    if (event.kind === "turn-linked" && typeof event.detail.turnId === "string") linked.add(event.detail.turnId);
  }
  for (const message of args.messages) {
    if (message.role === "user" && message.agentRunPrompt?.agentRunId === args.agentRunId) return "landed";
    if (message.turnId && linked.has(message.turnId)) return "landed";
  }
  // A linked turn has written its row; the transcript has yet to load it.
  if (!args.detail || linked.size > 0) return "pending";
  return isActiveAgentRunState(args.detail.agentRun.state) ? "pending" : "ended";
}

/**
 * The plan a one-stage run shows as its steps: the agent's latest to-do list,
 * stored on the stage record when a turn ends. Null for a run with a workflow
 * (its stages are the steps) or before the agent wrote a list.
 */
export function agentRunStoredPlan(detail: AgentRunDetail | null | undefined): StagePlan | null {
  const stages = detail?.agentRun.workflow.stages;
  if (!detail || !stages || stages.length !== 1) return null;
  return latestStageRecord(detail.stages, stages[0]!.id)?.facts?.plan ?? null;
}

/**
 * Where a run stands, in a few words: its current stage of a workflow
 * ("Reproduce 2/3"), else its plan ("Plan 3/5"), else nothing.
 */
export function describeAgentRunProgress(detail: AgentRunDetail, plan = agentRunStoredPlan(detail)): string | null {
  const { stages } = detail.agentRun.workflow;
  if (stages.length > 1) {
    const index = Math.min(detail.agentRun.currentStageIndex, stages.length - 1);
    return `${stages[index]!.title} ${index + 1}/${stages.length}`;
  }
  return plan ? describeRunPlan(plan) : null;
}
