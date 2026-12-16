import { describe, expect, test } from "bun:test";
import { applyAppLocale } from "@/i18n";
import { formatTime } from "@/i18n/format";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { BRIDGE_ATTENTION_TIER, collectBridgeTarsAttentionItems } from "@/lib/bridge/attention-projection";
import en from "@/locales/en/shell.json";
import ko from "@/locales/ko/shell.json";
import { buildTarsTrayFixtures } from "../src/dev/tars-preview/tars-fixtures";
import { collectTarsAttention, type TarsLane } from "../src/lib/tars/attention";
import { tarsNextAction, type TarsCardPrimary, type TarsNextView } from "../src/lib/tars/card-view";
import { TARS_NEXT_ACTOR, tarsLaneOf, tarsLaneOfStep, tarsNextStep, type TarsNextCode } from "../src/lib/tars/next-step";
import { TarsPublishReasonSchema } from "../src/lib/tars/publication";
import { buildTarsTray, type TarsTrayAttentionInput, type TarsTrayFollowUp } from "../src/lib/tars/tray-model";
import { TarsControlOperationSchema, TarsDetailCodeSchema, type TarsPendingDecision, type TarsPendingRequest, type TarsResponsibility } from "../src/lib/tars/types";
import { TARS_AT, tarsResponsibility } from "./fixtures/tars-host-bridge";

/** Every opener a full Tars view has. */
const can = { answer: true, report: true, publish: true, followUp: true };
const PR = "https://github.com/example/web/pull/123";

const work = (overrides: Partial<TarsResponsibility> = {}) => tarsResponsibility({ title: "Tidy the export logs", ...overrides });
const blocked = (detailCode: TarsResponsibility["detailCode"], reason?: string): Partial<TarsResponsibility> =>
  ({ state: "blocked", detail: "The host's own English words.", detailCode, detailParams: reason ? { reason } : null });
const paused = (state: "paused" | "waiting", reason: string): Partial<TarsResponsibility> =>
  ({ state, detail: reason, detailCode: "runPaused", detailParams: { reason } });
const queued = (queueWait?: TarsResponsibility["queueWait"]): Partial<TarsResponsibility> =>
  ({ state: "queued", taskId: null, agentRunId: null, executionWorkspaceId: null, queueWait });
const publication = (extra: Partial<NonNullable<TarsResponsibility["publication"]>> = {}): NonNullable<TarsResponsibility["publication"]> => ({
  agentRunId: "agent-run-1", state: "opened", failedStep: null, commit: "f00ba12", branch: "tars/export-logs", base: "main", commitMessage: "fix: tidy the export logs",
  title: "fix: tidy the export logs", url: PR, number: 123, error: null, reason: null, updatedAt: TARS_AT, ...extra });
const ready = (goal: TarsResponsibility["completionGoal"], extra: Partial<TarsResponsibility> = {}): Partial<TarsResponsibility> =>
  ({ state: "resultReady", completionGoal: goal, resultVerifiedRunId: "agent-run-1", ...extra });
const request = (kind: TarsPendingRequest["kind"], extra: Partial<TarsPendingRequest> = {}): TarsPendingRequest =>
  ({ kind, ref: "ref-1", requestId: "request-1", messageId: "message-1", taskId: "task-1", workspaceId: "ws-1", toolName: "", summary: "", ...extra });
const bridge = (kind: string, extra: Partial<TarsTrayAttentionInput> = {}): TarsTrayAttentionInput => ({ id: `${kind}:task-1`, kind, taskId: "task-1", workspaceId: "ws-1", ...extra });
const proposal = (operation: TarsPendingDecision["operation"], row: TarsResponsibility): TarsPendingDecision =>
  ({ responsibilityId: row.id, messageId: "message-plan", actionIndex: 0, operation, expectedRevision: row.revision, proposedAt: TARS_AT });

interface Case {
  /** The mapping table's row number, with a letter for each stored variant of that row. */
  n: string;
  row?: Partial<TarsResponsibility>;
  decisions?: (row: TarsResponsibility) => TarsPendingDecision[];
  attention?: TarsTrayAttentionInput[];
  followUp?: TarsTrayFollowUp;
  run?: AgentRunDetail;
  view?: TarsNextView;
  code: TarsNextCode;
  line: string | RegExp;
  primary: TarsCardPrimary | null | { kind: TarsCardPrimary["kind"] };
  lane: TarsLane;
}

/** One piece of work as its tray card, with Bridge's own rows for its state and decisions plus the rows given. */
function cardOf(c: Pick<Case, "row" | "decisions" | "attention" | "followUp" | "run">) {
  const row = work(c.row);
  const pendingDecisions = c.decisions?.(row) ?? [];
  const attentionItems = [...collectBridgeTarsAttentionItems(collectTarsAttention({ responsibilities: [row], pendingDecisions })), ...(c.attention ?? [])];
  const model = buildTarsTray({ responsibilities: [row], attentionItems, runs: c.run ? { [row.agentRunId!]: c.run } : {}, pendingDecisions });
  const card = Object.values(model.lanes).flat()[0]!;
  return c.followUp ? { ...card, followUp: c.followUp } : card;
}

const confirmable = ["pause", "resume", "cancel", "takeover", "handBack", "acceptCompletion", "startNow", "extend", "retryStage", "skipStage", "signOff"] as const;
const answeredInTask = ["approve", "deny", "answer", "message", "requestChanges"] as const;
const CONFIRM_LINE = {
  pause: "You: confirm Tars's proposal to pause this work", resume: "You: confirm Tars's proposal to resume this work", cancel: "You: confirm Tars's proposal to cancel this work",
  takeover: "You: confirm Tars's proposal to hand this work to you", handBack: "You: confirm Tars's proposal to take this work back",
  acceptCompletion: "You: confirm Tars's proposal to accept this as done without a verified check", startNow: "You: confirm Tars's proposal to start this queued work now",
  extend: "You: confirm Tars's proposal to give this run more turns", retryStage: "You: confirm Tars's proposal to retry the current stage",
  skipStage: "You: confirm Tars's proposal to skip the current stage", signOff: "You: confirm Tars's proposal to sign off the waiting stage",
  approve: "You: confirm Tars's proposal to approve a request in the task", deny: "You: confirm Tars's proposal to deny a request in the task",
  answer: "You: confirm Tars's proposal to answer a question in the task", message: "You: confirm Tars's proposal to send your words to the task",
  requestChanges: "You: confirm Tars's proposal to request changes on the waiting stage",
} as const;
const PUBLISH_REASON = {
  notOwned: "Tars does not hold this work", notCompleted: "its run has not ended", notVerified: "the workspace does not match the verified revision",
  stale: "the work changed since the card was shown", noWorkspace: "its workspace is gone", noChanges: "there is nothing to publish",
  noRemote: "there is no GitHub remote named origin", baseUnavailable: "the base branch could not be read", ghUnavailable: "the GitHub CLI is not available",
  wrongBranch: "the workspace is not on the work's branch", alreadyPublished: "its pull request is already open", inProgress: "another publish is still running",
  publishFailed: "a publish step failed", notByFollowUp: "an automatic follow-up cannot publish", unknown: "it could not be published",
} as const;

const resumeAt = "2026-11-05T03:01:00.000Z";
const checkAt = "2099-11-05T04:30:00.000Z";
const baseRun = () => buildTarsTrayFixtures(new Date(TARS_AT)).runs["run-billing"]!;
const limitedRun = (): AgentRunDetail => { const run = baseRun(); return { ...run, agentRun: { ...run.agentRun, id: "agent-run-1", state: "paused", pauseReason: "usage-limit",
  usageLimit: { turnId: "turn-1", resetsAt: "2026-11-05T03:00:00.000Z", resumeAt, accountProfileId: "account", fingerprint: run.agentRun.fingerprint } } }; };
const eventRun = (): AgentRunDetail => { const run = baseRun(); return { ...run, agentRun: { ...run.agentRun, id: "agent-run-1", eventWait: { id: "wait-1", kind: "time", target: null,
  at: checkAt, stageId: "cause", attempt: 2, turnId: null, registeredAt: TARS_AT, since: TARS_AT, expiresAt: checkAt, maxWakes: 1, wakes: 0, status: "waiting", waitingSince: TARS_AT, consumedKeys: [] } } }; };
const stage = { id: "verify", title: "Verify", status: "running", attempt: 1, position: 2, total: 3 } as unknown as NonNullable<NonNullable<TarsNextView["live"]>["stage"]>;

const CASES: Case[] = [
  // 1. Tars asks the user: wins over every stored state.
  ...confirmable.map((operation, index): Case => ({ n: `${index + 1}`, decisions: (row) => [proposal(operation, row)], code: "confirm", line: CONFIRM_LINE[operation],
    primary: { kind: "confirm", decision: { messageId: "message-plan", actionIndex: 0, responsibilityId: "goal", operation, expectedRevision: 4 } }, lane: "needsYou" })),
  // An answer in the task is confirmed on the conversation card that shows it.
  ...answeredInTask.map((operation, index): Case => ({ n: `${index + 12}`, decisions: (row) => [proposal(operation, row)], code: "confirm", line: CONFIRM_LINE[operation], primary: { kind: "answer" }, lane: "needsYou" })),
  { n: "17", decisions: (row) => [{ kind: "ask", responsibilityId: row.id, messageId: "message-ask", actionIndex: 0, operation: null, expectedRevision: row.revision, proposedAt: TARS_AT,
    question: "Which database should the export read?", optionCount: 2 }], code: "ask", line: "You: answer “Which database should the export read?”", primary: { kind: "answer" }, lane: "needsYou" },
  { n: "18", row: { ...blocked("unverifiedCompletion"), completionGoal: "confirmation" }, decisions: (row) => [{ kind: "unverifiedCompletion", responsibilityId: row.id, messageId: null, actionIndex: null,
    operation: null, expectedRevision: row.revision, proposedAt: TARS_AT }], code: "unverified", line: "You: decide whether this is done — no check confirmed it", primary: { kind: "answer" }, lane: "needsYou" },
  // Before the decision reaches this window the stored row says the same, and leads to the report.
  { n: "18b", row: { ...blocked("unverifiedCompletion"), completionGoal: "confirmation" }, code: "unverified", line: "You: decide whether this is done — no check confirmed it", primary: { kind: "openReport" }, lane: "needsYou" },

  // 2. A request waits in a task.
  { n: "19", row: { state: "waiting", detailCode: "waitingForUser", detail: "waiting", pendingRequests: [request("approval", { toolName: "Bash", summary: "bun run db:migrate --target invoices" })] },
    code: "approval", line: "You: approve Bash: bun run db:migrate --target invoices", primary: { kind: "answer" }, lane: "needsYou" },
  { n: "19b", row: { state: "waiting", detailCode: "waitingForUser", detail: "waiting", waitingTaskId: "task-helper" },
    attention: [bridge("approval", { id: "interaction:approval:exec-helper:task-helper:request-1", taskId: "task-helper", workspaceId: "exec-helper", detail: "Bash: run the database migration" })],
    code: "approval", line: "You: approve Bash: run the database migration", primary: { kind: "openTask", request: { taskId: "task-helper", workspaceId: "exec-helper" } }, lane: "needsYou" },
  { n: "19c", attention: [bridge("approval")], code: "approval", line: "You: answer the request waiting in the task", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "20", row: { state: "waiting", detailCode: "waitingForUser", detail: "waiting", pendingRequests: [request("question", { summary: "A question", questions: [{ key: "column", question: "Keep the old column?", options: ["Yes", "No"] }] })] },
    code: "question", line: "You: answer “Keep the old column?”", primary: { kind: "answer" }, lane: "needsYou" },
  { n: "20b", attention: [bridge("user-input", { detail: "Which region should it deploy to?" })], code: "question", line: "You: answer “Which region should it deploy to?”", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "21", row: { state: "waiting", stageWait: { kind: "question", missing: "Which region should it deploy to?" } }, code: "stageQuestion", line: "You: answer “Which region should it deploy to?”", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "22", attention: [bridge("agent-run-sign-off")], view: { live: { running: true, freshness: "fresh", observedAt: null, stage } }, code: "signOff", line: "You: sign off the Verify stage",
    primary: { kind: "openTask", review: true }, lane: "needsYou" },
  { n: "22b", row: { state: "waiting", stageWait: { kind: "signOff" } }, code: "signOff", line: "You: sign off the waiting stage", primary: { kind: "openTask", review: true }, lane: "needsYou" },
  { n: "22c", row: { state: "waiting", detailCode: "waitingForUser", detail: "waiting" }, code: "taskRequest", line: "You: answer the request waiting in the task", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "23", attention: [bridge("user-input", { detail: "Which region should it deploy to?" })], followUp: { status: "exhausted", at: null }, code: "repeatedQuestion",
    line: "You: answer it yourself — the same question kept coming back", primary: { kind: "openTask" }, lane: "needsYou" },

  // 3. The result is ready.
  { n: "24", row: ready("confirmation"), code: "resultConfirm", line: "You: check the result and accept it", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "25", row: ready("pullRequest"), code: "resultPublish", line: "You: confirm publishing to open a PR", primary: { kind: "publish", retry: false }, lane: "needsYou" },
  { n: "25b", row: ready("merge"), code: "resultPublish", line: "You: confirm publishing to open a PR", primary: { kind: "publish", retry: false }, lane: "needsYou" },
  ...(["committing", "committed", "pushed"] as const).map((state, index): Case => ({ n: `26${"abc"[index]}`, row: ready("pullRequest", { publication: publication({ state, url: null, number: null }) }),
    code: "resultPublishing", line: "Tars: opening the pull request", primary: null, lane: "running" })),
  ...TarsPublishReasonSchema.options.map((reason): Case => ({ n: `27:${reason}`,
    row: ready("pullRequest", { publication: publication({ state: "failed", failedStep: "pr", url: null, number: null, error: "gh pr create failed.", reason }) }),
    code: "resultPublishFailed", line: `You: retry publishing — ${PUBLISH_REASON[reason]}`, primary: { kind: "publish", retry: true }, lane: "needsYou" })),
  { n: "28", row: ready("merge", { publication: publication() }), code: "resultReview", line: "You: review PR #123", primary: { kind: "openPullRequest", url: PR, number: 123 }, lane: "needsYou" },
  { n: "29", row: ready("confirmation", { executionPending: true }), code: "resultFollowUpQueued", line: "Waiting: your follow-up starts when a slot is free", primary: null, lane: "running" },
  { n: "30", row: ready("confirmation"), followUp: { status: "exhaustedResult", at: null }, code: "repeatedResult", line: "You: decide how to continue — the same result kept coming back", primary: { kind: "openReport" }, lane: "needsYou" },

  // 4. The work stopped.
  { n: "31", row: blocked("runStopped", "acceptance-unmet"), code: "unmet", line: "You: see which criteria are unmet", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "31b", row: blocked("incompleteReport"), code: "unmet", line: "You: see which criteria are unmet", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "31c", row: { state: "waiting", stageWait: { kind: "gate", gate: "acceptanceUnmet" } }, code: "unmet", line: "You: see which criteria are unmet", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "32", row: blocked("runStopped", "turn-cap-reached"), code: "loop", line: "You: check the result — stopped as a likely loop", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "33", row: blocked("runStopped", "expired"), code: "expired", line: "You: check the result — it ran too long", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "34", row: blocked("runStopped"), code: "stopped", line: "You: see why it stopped", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "34b", attention: [bridge("run-failed", { detail: "The provider returned an error." })], code: "stopped", line: "You: see why it stopped", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "34c", row: { state: "blocked", detail: "Free text from an older host.", detailCode: null }, code: "stopped", line: "You: see why it stopped", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "35", row: blocked("runStopped", "task-unavailable"), code: "taskGone", line: "You: cancel and ask again — its task is gone", primary: { kind: "control", operation: "cancel" }, lane: "needsYou" },
  { n: "35b", row: blocked("taskUnavailable"), code: "taskGone", line: "You: cancel and ask again — its task is gone", primary: { kind: "control", operation: "cancel" }, lane: "needsYou" },
  // Corrected against the host: the scope check fails when the source workspace left the project, not when the task is gone.
  { n: "35c", row: blocked("scopeUnregistered"), code: "scopeGone", line: "You: cancel and ask again — its source workspace left the project", primary: { kind: "control", operation: "cancel" }, lane: "needsYou" },
  { n: "36", row: { ...blocked("unverifiedCompletion"), completionGoal: "pullRequest" }, code: "notVerified", line: "You: see what was not verified", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "36b", row: { ...blocked("unverifiedCompletion"), completionGoal: "merge" }, code: "notVerified", line: "You: see what was not verified", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "37", row: blocked("userRunEnded"), code: "userRunEnded", line: "You: resume so Tars can check what your run did", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
  { n: "37b", row: blocked("userRunReportedCompletion"), code: "userRunEnded", line: "You: resume so Tars can check what your run did", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
  // Corrected against the host: Resume is refused once the run ended, so the next step is a new check asked through Tars.
  { n: "37a", row: { ...blocked("staleVerification"), failedFollowUpId: "failed" }, code: "assessmentFailed", line: "You: Tars couldn’t complete the automatic check", primary: { kind: "followUp" }, lane: "needsYou" },
  { n: "37b", row: { state: "completed", failedFollowUpId: "failed-ci" }, code: "assessmentFailed", line: "You: Tars couldn’t complete the automatic check", primary: { kind: "followUp" }, lane: "needsYou" },
  { n: "38", row: blocked("staleVerification"), code: "staleVerification", line: "You: ask Tars to check again — its last check is out of date", primary: { kind: "followUp" }, lane: "needsYou" },
  { n: "38a", row: blocked("mergedBaseUnavailable"), code: "mergedBaseUnavailable", line: "You: verify the merged base, then resume", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
  { n: "39", row: blocked("preparationFailed"), code: "preparationFailed", line: "You: check the post-create command, then resume", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
  { n: "40", row: blocked("workingChangesUnavailable"), code: "workingChangesGone", line: "You: cancel and ask again — the saved copy of your changes is gone", primary: { kind: "control", operation: "cancel" }, lane: "needsYou" },
  { n: "41", row: blocked("taskIdentityChanged"), code: "taskChanged", line: "You: ask Tars to start this again — its task changed", primary: { kind: "followUp" }, lane: "needsYou" },
  { n: "41b", row: blocked("taskInUse"), code: "taskChanged", line: "You: ask Tars to start this again — its task changed", primary: { kind: "followUp" }, lane: "needsYou" },
  { n: "42", row: blocked("executionAgentUnavailable"), code: "agentUnavailable", line: "You: make the Supervisor agent available, then resume", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
  ...(["assignmentUnavailable", "ownershipUnverified", "observationFailed"] as const).map((code, index): Case => ({ n: `43${"abc"[index]}`, row: blocked(code), code: "unreadable",
    line: "You: check the task — Tars could not read it", primary: { kind: "openTask" }, lane: "needsYou" })),
  { n: "44", row: blocked("ownershipChanged"), code: "controlledElsewhere", line: "You: continue in the task — it is controlled there now", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "44b", row: blocked("takenOverInTask"), code: "controlledElsewhere", line: "You: continue in the task — it is controlled there now", primary: { kind: "openTask" }, lane: "needsYou" },
  // The host also saves an ownership loss with the pause that found it.
  { n: "44c", row: { ...blocked("ownershipChanged"), state: "paused" }, code: "controlledElsewhere", line: "You: continue in the task — it is controlled there now", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "45", row: { state: "waiting", detail: "The stage could not start.", detailCode: "turnStartFailed" }, code: "turnStartFailed", line: "You: retry the stage — it could not start",
    primary: { kind: "control", operation: "retryStage" }, lane: "needsYou" },
  { n: "46", attention: [bridge("agent-run-stuck")], code: "noReport", line: "You: retry the stage — no report came back", primary: { kind: "control", operation: "retryStage" }, lane: "needsYou" },
  { n: "46b", row: { state: "waiting", stageWait: { kind: "gate", gate: "stuck" } }, code: "noReport", line: "You: retry the stage — no report came back", primary: { kind: "control", operation: "retryStage" }, lane: "needsYou" },
  { n: "46c", row: { state: "waiting", stageWait: { kind: "gate", gate: "reportingUnavailable" } }, code: "noReport", line: "You: retry the stage — no report came back", primary: { kind: "control", operation: "retryStage" }, lane: "needsYou" },
  { n: "47", attention: [bridge("agent-run-blocked")], code: "actionFailed", line: "You: see what failed", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "47b", row: { state: "waiting", stageWait: { kind: "gate", gate: "actionFailed" } }, code: "actionFailed", line: "You: see what failed", primary: { kind: "openReport" }, lane: "needsYou" },
  { n: "48", row: { state: "waiting", stageWait: { kind: "gate", gate: "blocker", missing: "The staging database is down" } }, code: "blocker", line: "You: clear what blocks it: “The staging database is down”",
    primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "48b", row: { state: "waiting", stageWait: { kind: "gate", gate: "blocker" } }, code: "blocker", line: "You: clear what blocks it", primary: { kind: "openTask" }, lane: "needsYou" },
  { n: "49", row: { state: "waiting", detail: "limit", detailCode: "dailyUsageLimit" }, code: "dailyReset", line: "Waiting: the daily limit to reset", primary: null, lane: "running" },
  { n: "49c", row: { state: "waiting", detailCode: "runPaused", detailParams: { reason: "missing-reservation" } }, code: "missingReservation", line: "You: check the run — no usage check is scheduled", primary: { kind: "openTask" }, lane: "needsYou" },
  // Corrected against the host: preparation refuses new work over the limit as blocked.
  { n: "49b", row: blocked("dailyUsageLimit"), code: "dailyLimit", line: "You: raise the daily limit, or wait for it to reset", primary: { kind: "changeLimit" }, lane: "needsYou" },
  ...(["paused", "waiting"] as const).flatMap((state): Case[] => [
    { n: `50:${state}`, row: paused(state, "task-identity-changed"), code: "pausedTaskChanged", line: "You: check the task, then resume", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
    { n: `51:${state}`, row: paused(state, "runtime-changed"), code: "pausedRuntimeChanged", line: "You: resume to continue with the new provider settings", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
    { n: `52:${state}`, row: paused(state, "wait-expired"), code: "pausedWaitExpired", line: "You: resume, or tell Tars what to do — what it waited for did not happen", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
    { n: `53:${state}`, row: paused(state, "limit-reached"), code: "pausedLimitReached", line: "You: resume to continue past the old turn limit", primary: { kind: "control", operation: "resume" }, lane: "needsYou" },
  ]),

  // 5. Nobody has to act.
  { n: "53a", row: queued({ code: "prerequisite", title: "Review", state: "running" }), code: "queuePrerequisite", line: "Waiting: finish “Review” first", primary: null, lane: "running" },
  { n: "53c", row: queued({ code: "prerequisite", title: "Review", state: "blocked" }), code: "queuePrerequisite", line: "Waiting: “Review” is blocked", primary: null, lane: "running" },
  { n: "53d", row: queued({ code: "prerequisite", title: "Review", state: "resultReady" }), code: "queuePrerequisite", line: "Waiting: “Review” needs confirmation", primary: null, lane: "running" },
  { n: "53e", row: queued({ code: "prerequisite", title: "Review", state: "completed", merge: "unconfirmed", pullRequest: PR }),
    code: "queueCheckMerge", line: "You: check PR access for “Review”", primary: { kind: "openPullRequest", url: PR, number: null }, lane: "needsYou" },
  { n: "53f", row: queued({ code: "prerequisite", title: "Review", state: "completed", merge: "unpublished" }),
    code: "queueCheckMerge", line: "You: publish and merge “Review” first", primary: null, lane: "needsYou" },
  { n: "53b", row: queued({ code: "prerequisite", title: "Review", state: "cancelled" }), code: "queueStopped", line: "You: “Review” was cancelled", primary: { kind: "control", operation: "cancel" }, lane: "needsYou" },
  { n: "54", row: queued({ code: "capacity", scope: "global", active: 2, limit: 3 }), code: "queueCapacity", line: "Waiting: global limit · 2/3 slots used", primary: { kind: "control", operation: "startNow" }, lane: "running" },
  { n: "55", row: queued({ code: "storageBusy" }), code: "queueStorageBusy", line: "Waiting: Stave is saving other changes — starts shortly", primary: { kind: "control", operation: "startNow" }, lane: "running" },
  { n: "56", row: queued({ code: "unknown" }), code: "queueTurn", line: "Waiting: its turn in the queue", primary: { kind: "control", operation: "startNow" }, lane: "running" },
  { n: "56b", row: queued(), code: "queueTurn", line: "Waiting: its turn in the queue", primary: { kind: "control", operation: "startNow" }, lane: "running" },
  { n: "57", row: { state: "paused" }, code: "pausedByYou", line: "Waiting: paused by you", primary: { kind: "control", operation: "resume" }, lane: "running" },
  { n: "57b", row: paused("waiting", "paused-by-user"), code: "pausedByYou", line: "Waiting: paused by you", primary: { kind: "control", operation: "resume" }, lane: "running" },
  { n: "57c", row: { state: "paused", detail: "withdrawn", detailCode: "admissionWithdrawn" }, code: "pausedByYou", line: "Waiting: paused by you", primary: { kind: "control", operation: "resume" }, lane: "running" },
  { n: "58", row: { state: "paused", detail: "stopped", detailCode: "stoppedInTask" }, code: "stoppedInTask", line: "Waiting: your next message in the task, or resume", primary: { kind: "control", operation: "resume" }, lane: "running" },
  { n: "59", row: { state: "takenOver" }, code: "takenOver", line: "Waiting: you took this over", primary: { kind: "control", operation: "handBack" }, lane: "running" },
  { n: "59b", row: { state: "takenOver", detail: "stopped", detailCode: "stoppedInTask" }, code: "takenOver", line: "Waiting: you took this over", primary: { kind: "control", operation: "handBack" }, lane: "running" },
  { n: "59c", row: paused("waiting", "taken-over"), code: "takenOver", line: "Waiting: you took this over", primary: null, lane: "running" },
  { n: "60", row: paused("waiting", "usage-limit"), run: limitedRun(), code: "providerLimit", line: `Waiting: provider limit resets ${formatTime(resumeAt)}`, primary: null, lane: "running" },
  { n: "60b", row: paused("paused", "usage-limit"), code: "providerLimit", line: "Waiting: the provider limit to reset", primary: null, lane: "running" },
  { n: "61", run: eventRun(), code: "eventWait", line: /^Waiting: .+/, primary: null, lane: "running" },
  { n: "62", row: { detail: "following", detailCode: "followingUserRun" }, code: "yourTurn", line: "Waiting: you are working in the task — Tars continues when you finish", primary: null, lane: "running" },
  { n: "62b", row: { detail: "turn", detailCode: "userTurnInTask" }, code: "yourTurn", line: "Waiting: you are working in the task — Tars continues when you finish", primary: null, lane: "running" },
  { n: "63", followUp: { status: "nextCheck", at: checkAt }, code: "nextCheck", line: `Waiting: Tars checks again at ${formatTime(checkAt)}`, primary: null, lane: "running" },
  { n: "63b", followUp: { status: "deferred", at: checkAt }, code: "nextCheck", line: `Waiting: Tars checks again at ${formatTime(checkAt)}`, primary: null, lane: "running" },

  // 6. Tars is working.
  { n: "64", row: { state: "preparing", agentRunId: null, executionWorkspaceId: null }, code: "preparing", line: "Tars: preparing the workspace", primary: null, lane: "running" },
  { n: "65", view: { live: { running: true, freshness: "fresh", observedAt: null, stage } }, code: "working", line: "Tars: on stage Verify", primary: null, lane: "running" },
  { n: "65b", view: { live: { running: true, freshness: "fresh", observedAt: null, stage: { ...stage, attempt: 2 } } }, code: "working", line: "Tars: on stage Verify, attempt 2", primary: null, lane: "running" },
  { n: "66", code: "working", line: "Tars: working — no progress reported yet", primary: null, lane: "running" },
  { n: "67", view: { live: { running: true, freshness: "stale", observedAt: Date.parse(TARS_AT), stage }, now: Date.parse(TARS_AT) + 9 * 60_000 }, code: "working", line: /^Tars: no update for 9 ?m/, primary: { kind: "openTask" }, lane: "running" },
  { n: "67a", view: { live: { running: true, freshness: "stale", observedAt: null, stage } }, code: "working", line: "Tars: current progress unconfirmed", primary: { kind: "openTask" }, lane: "running" },
  { n: "67b", view: { live: { running: true, freshness: "none", observedAt: null, stage: null } }, code: "working", line: "Tars: current progress unconfirmed", primary: null, lane: "running" },
  { n: "68", row: { state: "waiting", waitingTaskId: "task-helper" }, code: "helper", line: "Tars: waiting for a helper to finish", primary: null, lane: "running" },
  { n: "69", row: blocked("executionExists"), code: "checkingExisting", line: "Tars: checking the work already in this task", primary: null, lane: "running" },
  { n: "70", followUp: { status: "pending", at: null }, code: "followingUp", line: "Tars: looking at the latest change", primary: null, lane: "running" },
  { n: "70b", followUp: { status: "following", at: null }, code: "followingUp", line: "Tars: looking at the latest change", primary: null, lane: "running" },
  ...Object.entries(BRIDGE_ATTENTION_TIER).filter(([kind, tier]) => tier === "review" && !kind.startsWith("tars-")).map(([kind]): Case => ({ n: `71:${kind}`,
    attention: [bridge(kind, { detail: `Bridge says ${kind}` })], code: "working", line: "Tars: working — no progress reported yet", primary: null, lane: "running" })),

  // 7. Ended.
  { n: "72", row: { state: "completed", publication: publication() }, code: "donePullRequest", line: "Done: PR #123 open", primary: { kind: "openPullRequest", url: PR, number: 123 }, lane: "done" },
  { n: "72b", row: { state: "completed", publication: publication({ watch: { startedAt: TARS_AT, nextAt: TARS_AT, polls: 1, stopped: "merged", fixRounds: 0 } }) }, code: "doneMerged",
    line: "Done: PR #123 merged", primary: { kind: "openPullRequest", url: PR, number: 123 }, lane: "done" },
  { n: "72d", row: { state: "completed", publication: publication({ watch: { startedAt: TARS_AT, nextAt: TARS_AT, polls: 1, stopped: "mergedDifferentHead", fixRounds: 0 } }) }, code: "mergedDifferentHead",
    line: "You: review the PR — it merged a different commit", primary: { kind: "openPullRequest", url: PR, number: 123 }, lane: "needsYou" },
  { n: "72c", row: { state: "completed", publication: publication({ number: null }) }, code: "donePullRequest", line: "Done: PR open", primary: { kind: "openPullRequest", url: PR, number: null }, lane: "done" },
  // Without the run this window has no report to open; the title still opens the task.
  { n: "73", row: { state: "completed" }, code: "doneVerified", line: "Done: the requested goal is complete", primary: null, lane: "done" },
  { n: "74", row: { state: "completed", detail: "accepted", detailCode: "acceptedWithoutVerification" }, code: "doneAccepted", line: "Done: accepted by you without a verified check", primary: null, lane: "done" },
  { n: "75", row: { state: "completed", detail: "finished", detailCode: "finishedByUser" }, code: "doneFinishedByUser", line: "Done: finished by you in the task — not verified by Tars", primary: null, lane: "done" },
  { n: "75b", row: { state: "completed", detail: "finished", detailCode: "finishedByUser", publication: publication() }, code: "doneFinishedByUser", line: "Done: finished by you in the task — not verified by Tars", primary: null, lane: "done" },
  { n: "76", row: { state: "completed", detail: "later run", detailCode: "userRunAfterPublication", publication: publication() }, code: "doneLaterRun", line: "Done: PR #123 open — your later run left no result",
    primary: { kind: "openPullRequest", url: PR, number: 123 }, lane: "done" },
  { n: "77", row: { state: "cancelled", detail: "cancelled", detailCode: "runCancelled" }, code: "doneCancelled", line: "Done: cancelled — changes already made stay", primary: null, lane: "done" },
];

describe("the next action of Tars work: one line and at most one button for every stored combination", () => {
  for (const c of CASES) {
    test(`row ${c.n}: ${c.code}`, async () => {
      await applyAppLocale("en");
      const card = cardOf(c);
      const next = tarsNextAction(card, can, c.view);
      expect(next.code).toBe(c.code);
      if (typeof c.line === "string") expect(next.line).toBe(c.line); else expect(next.line).toMatch(c.line);
      // The line starts with who acts, and that word is the actor the code names.
      expect(next.actor).toBe(TARS_NEXT_ACTOR[c.code]);
      expect(next.line.startsWith(`${next.actorWord}:`)).toBe(true);
      if (c.primary === null) expect(next.primary).toBeNull(); else expect(next.primary).toMatchObject(c.primary);
      // The group the tray files the card under is the line's own actor, whatever only this window knows.
      expect(card.lane).toBe(c.lane);
      expect(tarsLaneOfStep(next.code)).toBe(c.lane);
    });
  }

  test("every code has at least one row here, and the table covers every operation, detail code and publish failure", () => {
    const covered = new Set(CASES.map((c) => c.code));
    expect(Object.keys(TARS_NEXT_ACTOR).filter((code) => !covered.has(code as TarsNextCode))).toEqual([]);
    expect([...confirmable, ...answeredInTask].sort()).toEqual([...TarsControlOperationSchema.options].sort());
    const codes = new Set(CASES.map((c) => c.row?.detailCode).filter(Boolean));
    expect(TarsDetailCodeSchema.options.filter((code) => !codes.has(code))).toEqual([]);
    expect(Object.keys(PUBLISH_REASON).sort()).toEqual([...TarsPublishReasonSchema.options].sort());
  });

  test("a view without an opener never offers a button that leads nowhere", async () => {
    await applyAppLocale("en");
    const bare = { answer: false, report: false, publish: false, followUp: false };
    const of = (n: string) => tarsNextAction(cardOf(CASES.find((c) => c.n === n)!), bare).primary;
    // What cannot be opened here is left out; the card's title still opens the task.
    for (const n of ["17", "24", "25", "31", "38"]) expect(of(n), n).toBeNull();
    // A step that sends the user to the task keeps its button, and a control needs no opener.
    expect(of("34")).toEqual({ kind: "openTask" });
    expect(of("37")).toEqual({ kind: "control", operation: "resume" });
    // Work with no task yet has nothing to open.
    expect(tarsNextAction(cardOf({ row: { ...blocked("runStopped"), taskId: null } }), bare).primary).toBeNull();
  });
});

describe("what Bridge lists never moves held work, and a decision Tars asks always does", () => {
  test("work the user took over or paused stays in progress whatever its task asks; Tars's own question still needs them", () => {
    for (const held of [work({ state: "takenOver" }), work({ state: "paused" }), work({ state: "paused", detailCode: "stoppedInTask", detail: "stopped" })]) {
      for (const kind of ["approval", "user-input", "agent-run-sign-off", "run-failed", "agent-run-stuck", "agent-run-blocked"])
        expect(tarsLaneOf(held, [{ id: `${kind}:task-1`, kind }]), `${held.state}:${kind}`).toBe("running");
      expect(tarsLaneOf(held, [{ id: "tars:decision:message-ask:0", kind: "tars-decision" }])).toBe("needsYou");
    }
  });

  test("the lane reads the row alone: the run and the follow-up schedule only choose between lines of one group", () => {
    for (const c of CASES) {
      const card = cardOf(c);
      const attention = card.attention.map((entry) => ({ id: entry.item.id, kind: entry.item.kind, confirms: entry.decision !== null }));
      const withoutWindow = tarsNextStep({ row: card.row, attention });
      expect(tarsLaneOfStep(withoutWindow), c.n).toBe(c.lane);
    }
  });
});

describe("the next-action copy", () => {
  const next = (bundle: typeof en) => bundle.tars.next as unknown as Record<string, string | Record<string, string>>;
  const lines = (bundle: typeof en) => Object.entries(next(bundle)).flatMap(([key, value]) => key === "actor" || key === "publishReason" || key === "button" ? []
    : typeof value === "string" ? [[key, value] as const] : Object.entries(value).map(([inner, text]) => [`${key}.${inner}`, text] as const));

  test("every line begins with one of the four actor words and a colon, in English and Korean", () => {
    for (const bundle of [en, ko]) {
      const actors = Object.values(next(bundle).actor as Record<string, string>);
      expect(actors).toHaveLength(4);
      for (const [key, text] of lines(bundle)) expect(actors.some((actor) => text.startsWith(`${actor}: `)), `${key}: ${text}`).toBe(true);
    }
    expect(next(ko).actor).toEqual({ you: "나", tars: "Tars", waiting: "대기", done: "끝남" });
  });

  test("a Korean line names the same actor as its English line", () => {
    const actorOf = (bundle: typeof en, text: string) => Object.entries(next(bundle).actor as Record<string, string>).find(([, word]) => text.startsWith(`${word}: `))?.[0];
    const korean = new Map(lines(ko));
    for (const [key, text] of lines(en)) expect(actorOf(ko, korean.get(key) ?? ""), key).toBe(actorOf(en, text)!);
  });
});
