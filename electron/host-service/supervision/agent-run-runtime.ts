import { resolveAgentRunUsageLimitResumeAt, resolveUsageLimitRetryAt } from "../../../src/lib/agent-runs/usage-limit";
import { dailyUsageWindow } from "../../../src/lib/usage/daily-limit";
import { agentRunBrowserRequested } from "./agent-run-browser";
import { i18n } from "../../../src/i18n/runtime";
import { REPLY_QUEUE_EVENT_KIND, pendingQueuedReplies, replyQueueEvent, type QueuedReply } from "../../../src/lib/agent-runs/reply-queue";
import { describeDelegationQueueHold, type DelegationQueueHold } from "../../../src/lib/runs/delegated-task";
import { buildTarsRunCommand } from "../tars-ownership";
import { hasInheritedWorkspaceChecks, unmetInheritedWorkspaceChecks, unreportedStageCriteria } from "../../../src/lib/agent-runs/acceptance";
import { describeStageReportReceipt, isPinnedReviewerStage, matchingIndependentReview, skippableWorkReviewStage, workMergeCandidate } from "../../../src/lib/agent-runs/review-finalization";
import type { IndependentReview } from "../../../src/lib/agent-runs/domain";
import type { RunQuestionAnswer } from "../run-question-answer";
import { admitWorkspaceCheck } from "./workspace-check-admission";
import { createStageScriptRunner, type WorkspaceCheckDependencies, type WorkspaceScriptReceipt } from "./agent-run-workspace-script";
import { usageLimitedTurnRuntime, usageLimitedTurnEffort, usageLimitAccounts, observeUsageLimitQuota, turnEffortOf } from "./agent-run-usage-limit";
import { accountPoolReadOrder, agentRunPoolAccount, normalizeAgentRunAccountPool, type PoolAccountUsage } from "../../../src/lib/agent-runs/account-pool";
import { selectedProviderAccount } from "../../../src/lib/providers/provider-account-selection";
import type { AgentRunInitialContext } from "../../../src/lib/agent-runs/initial-context";
/**
 * Supervisor: runs agent runs. Each tick it reads the lead task, asks the pure
 * policy (`src/lib/agent-runs/policy.ts`) what to do, records the result, and
 * performs the I/O the decision names: start a stage turn, send the one
 * reminder, or run a Stave action.
 *
 * Used by: `electron/host-service.ts` (constructs it, starts and stops it,
 * dispatches `agent-run.invoke` actions to it, and forwards finished turns).
 *
 * Beside the wake-up runtime and bound by the same rules:
 * - a user's turn always wins; the agent run idles while any turn runs
 * - approvals and questions wait in the task; the agent run waits with them
 * - identity or runtime drift pauses; an archived task, the turn cap or
 *   expiry stops, always with a reason
 * - every turn start is recorded before it happens, keyed, so a restart
 *   reports an interrupted start instead of replaying it
 *
 * A stage completes only through a recorded stage report or a Stave action
 * result. Reports arrive through the stage-reporting tools, which name the
 * stage by the turn's agent run grant, never by ids from the model.
 */
import { readAdaptiveObservations } from "../../providers/adaptive-observations";
import { resolveAccountUsageBlock } from "../../../src/lib/providers/account-usage-block";
import { withRequestAccountScope } from "../../provider-accounts/runtime-scope";
import { ProviderAccountSelectionSchema } from "../../../src/lib/providers/provider-accounts";
import type { ProviderAccountSelection } from "../../../src/lib/providers/provider-account-selection";
import { AdaptiveRunPolicySchema, AgentResourceRequestSchema, AgentResourceRequestObjectSchema, constrainHelperResources, supportsAdaptiveEffort, type AdaptiveRunPolicy, type AdaptiveRoutingIntent, type ResourceLink } from "../../../src/lib/agent-runs/resources";
import { buildTeamLimitsInstructions, teamLimitsContextPart } from "./team-limits-context";
import { readTeamProviderUsage } from "./provider-usage-context";
import { selectAdaptiveRoute, type AgentRunReplyComposer, type AgentRunReplyRouteNote } from "../../../src/lib/agent-runs/adaptive-route";
import { randomUUID } from "node:crypto";
import { prepareRunTurn } from "./turn-preparation";
import { createRunOperationQueues } from "./run-operation-queues";
import { DelegatedAgentRunAuthoritySchema, type DelegatedAgentRunAuthority, type DelegatedAgentRunRead } from "../../../src/lib/agent-runs/delegated-run";
import { buildDelegatedTaskRuntimeOptions } from "../../../src/lib/runs/delegated-task-runtime";
import { isReadOnlyDelegationPolicy } from "../../../src/lib/runs/delegation-policy";
import type { AgentAssignment } from "../../../src/lib/agents/assign";
import { ZodError } from "zod";
import { validateBridgeQueueAction } from "../../../src/lib/bridge/control-plane";
import type {
  AgentRunChangedEvent,
  AgentRunDetail,
  AgentRunIdArgs,
  AgentRunInvokeResult,
  AgentRunListArgs,
  AgentRunNoteUserTurnArgs,
  AgentRunRequestChangesArgs,
  AgentRunStageRef,
} from "../../../src/lib/agent-runs/api";
import {
  currentEventWait,
  EventWaitInputSchema,
  isPullRequestEventWait,
  resolveEventWaitRequest,
  type AgentRunEventWait,
  type EventWaitReceipt,
} from "../../../src/lib/agent-runs/event-wait";
import { observeEventWait, planEventWaitRead, type DelegatedStallSignal } from "../../../src/lib/agent-runs/event-wait-observe";
import {
  PULL_REQUEST_WATCH_LIMITS,
  PullRequestWatchReadSchema,
  type PullRequestWatchEvent,
  type PullRequestWatchRead,
} from "../../../src/lib/supervision/pull-request-watch";
import { TaskCompletionSignalSchema, type TaskCompletionSignal } from "../../../src/lib/supervision/wake-up-policy";
import {
  AGENT_RUN_CONTEXT_SOURCE_ID,
  AGENT_RUN_REPLY_CLOSING,
  AGENT_RUN_REPLY_LANGUAGE_RULE,
  buildAgentRunBriefing,
  buildAgentRunTurnContextPart,
  buildAgentRunHostPromptInstructions,
  buildEventWakePrompt,
  buildStageNudgePrompt,
  buildChecksRepairPrompt,
  buildWaitExpiredPrompt,
  compileAgentRunStagePrompt,
  describeAgentRunExecutionContext,
  agentRunPermissionRuntimeOptions,
  type AgentRunBriefing,
  type AgentRunTurnReason,
} from "../../../src/lib/agent-runs/briefing";
import {
  acceptAgentRunRuntime,
  cancelAgentRun,
  pauseAgentRun,
  recordStageReport,
  requestStageChanges,
  resumeAgentRun,
  retryStage,
  restartStageAndResume,
  signOffStage,
  skipStage,
} from "../../../src/lib/agent-runs/commands";
import {
  buildAgentRunTurnKey,
  buildAgentRunTurnOutcomeKey,
  createAgentRun,
  currentStageRecord,
  EMPTY_STAGE_FACTS,
  formatAgentRunFingerprint,
  AGENT_RUN_LIMITS,
  isActiveAgentRunState,
  AgentRunCommandError,
  AgentRunStartInputSchema,
  workflowStageAt,
  StageBlockInputSchema,
  StageCompleteReportInputSchema,
  agentRunFingerprintsMatch,
  type AgentRun,
  type AgentRunAggregate,
  type AgentRunStageIdentity,
  type AgentRunChange,
  type AgentRunEvent,
  type AgentRunEventDraft,
  type AgentRunFingerprint,
  type AgentRunStageRecord,
  type AgentRunStartInput,
  type StageFacts,
} from "../../../src/lib/agent-runs/domain";
import {
  applyAgentRunDecision,
  decideAgentRunAction,
  runawayTurnStop,
  type ActionOutcome,
  type AgentRunDecision,
  type AgentRunObservation,
  type ObservedTurn,
} from "../../../src/lib/agent-runs/policy";
import {
  buildAgentRunReport,
  type AgentRunReport,
  type AgentRunWorkspaceState,
} from "../../../src/lib/agent-runs/report";
import {
  buildShareReportPrompt,
  formatAgentRunReportMarkdown,
  mergeReportIntoPullRequestBody,
  SLACK_THREAD_URL,
} from "../../../src/lib/agent-runs/report-markdown";
import { sumTurnUsage, type AgentRunUsage, type TurnUsageSample } from "../../../src/lib/agent-runs/usage";
import { AgentRunRouteSelectionSchema, projectAgentRunRoutes, type AgentRunRouteSelection, type AgentRunRouteTurnFacts } from "../../../src/lib/agent-runs/route-observation";
import { AGENT_RUN_CLOCK_EVENT_KINDS, projectAgentRunActiveTime, type AgentRunUserWaitReason } from "../../../src/lib/agent-runs/active-time";
import { aggregateAgentRunInsights, countReviewChangesRequested, countRunEvents, type AgentRunInsights } from "../../../src/lib/agent-runs/insights";
import { agentRunEndCause, extractRunAssignment, hasAgentOrigin } from "../../../src/lib/agent-runs/agent-run";
import { agentRunTurnAssignment } from "../../../src/lib/agent-runs/initial-context";
import type { CanonicalRetrievedContextPart, ProviderRuntimeOptions, RateLimitsSnapshotResponse } from "../../../src/lib/providers/provider.types";
import type { TurnTerminalReceipt } from "../../../src/lib/providers/turn-terminal-receipt";
import type { AgentRunPromptProvenance } from "../../../src/types/chat";
import type { AgentRunStore } from "../../persistence/agent-run-store";
import type { AgentRunStageGrant } from "../../providers/agent-run-grants";
import type { TaskSupervisionSnapshot } from "../local-mcp-runtime";
import type { HostAgentRunAction } from "../protocol";
import { agentRunTurnStartFailureDetail } from "../../../src/lib/agent-runs/turn-start-failure";
import { TURN_STALL_EVENT_KIND } from "../../../src/lib/agent-runs/stall-watchdog";
import { createTurnStallWatchdog, type TurnStallHostPorts } from "./turn-stall-watchdog";

/** Faster than wake-ups: an agent run is actively waiting on its own turns. */
const AGENT_RUN_TICK_INTERVAL_MS = 5_000;
/** How often a window hears that a waiting run's wait is still being looked at. */
const WAIT_OBSERVATION_ANNOUNCE_MS = 60_000;
/** Decisions that need no I/O chain within one tick, up to this bound. */
const MAX_DECISIONS_PER_EVALUATION = 8;
/** Replies that may wait for one delegated run at a time. */
const MAX_QUEUED_REPLIES = 5;
const RECENT_TURN_LIMIT = 20;
const DETAIL_EVENT_LIMIT = 200;
/**
 * A waiting run's pull request read that has not come back by then counts as
 * a failed read. Every `gh` call it makes has its own timeout; this bounds the
 * read as a whole.
 */
const EVENT_WAIT_READ_DEADLINE_MS = 5 * 60_000;

/** A pull request read a waiting run started outside its queue; a later tick applies it. */
interface PendingPullRequestRead {
  waitId: string;
  controller: AbortController;
  startedAt: number;
  /** Settles once the read landed (or was dropped); never rejects. */
  done: Promise<void>;
  result: PullRequestWatchRead | null;
}

const NO_ACTIVE_GRANT =
  "No run stage is active in this turn. Only a turn a run started can report a stage.";
const EMPTY_WORKSPACE_STATE: AgentRunWorkspaceState = {
  branch: null,
  branchPushed: false,
  openPullRequest: null,
};

type AgentRunStorePort = Pick<
  AgentRunStore,
  | "create"
  | "apply"
  | "recordEvent"
  | "getAggregate"
  | "getActiveAgentRunForTask"
  | "listActiveAgentRuns"
  | "listAttentionAgentRuns"
  | "workspaceRunPage"
  | "listRecentAgentRuns"
  | "listRecentEvents"
  | "listEventsByKind"
  | "latestEventSequence"
> & Partial<Pick<AgentRunStore, "resourceConfig" | "readResources" | "reserveChildResources" | "consumeResourceTurn" | "releaseResourceReservation" | "helperTurnRefusal" | "helperStartHold">>;

export interface AgentRunTurnRow {
  id: string;
  createdAt: string;
  completedAt: string | null;
  /** How the turn ended; written in the same transaction as `completedAt`. */
  terminalReceipt?: Pick<TurnTerminalReceipt, "outcome" | "outputObserved"> | null;
}

/**
 * A turn that ended failed before any output: the run refused it at admission
 * (a provider the run cannot switch to, a spent budget) or its provider failed
 * at once. It never reached the agent.
 */
function endedWithoutOutput(row: AgentRunTurnRow): boolean {
  return Boolean(row.completedAt) && row.terminalReceipt?.outcome === "failed" && row.terminalReceipt.outputObserved === false;
}

/** Host-only admission identity; never part of renderer/IPC start input. */
export interface AgentRunAdmission { tarsResponsibilityId: string }

export interface AgentRunRuntimeDependencies extends WorkspaceCheckDependencies, TurnStallHostPorts {
  dailyUsageLimit?: (providerId: AgentRun["fingerprint"]["providerId"]) => string | null;
  hasPendingControl?: (taskId: string) => boolean;
  store: AgentRunStorePort;
  prepareGatewayCredentials?: (args: { accounts: ProviderAccountSelection; signal: AbortSignal }) => Promise<import("../../provider-accounts/gateway-runtime").GatewayCredentials | undefined>;
  freezeResources?: (args: { run: AgentRun; authority?: DelegatedAgentRunAuthority; routingIntent?: AdaptiveRoutingIntent; accounts?: ProviderAccountSelection; admission?: AgentRunAdmission }) => AdaptiveRunPolicy;
  stopResourceTask?: (args: { workspaceId: string; taskId: string }) => Promise<unknown>;
  resourceExecutionLive?: (childRunId: string, executionId: string) => boolean;
  delegatedAssignment?: (taskId: string) => AgentAssignment | null;
  delegatedExecutionCurrent?: (agentRunId: string, taskId: string, authority: DelegatedAgentRunAuthority) => boolean;
  /** Agent names by id, so a stage another agent does can name it. */
  agentNames?: () => Readonly<Record<string, string>>;
  getTaskSupervisionSnapshot: (args: {
    workspaceId: string;
    taskId: string;
  }) => Promise<TaskSupervisionSnapshot>;
  /** The user message can commit before the turn is linked to the run. */
  hasTaskUserTurn?: (args: { workspaceId: string; taskId: string; turnId: string }) => boolean;
  /** The lead task's turns, newest first, straight from the turns table. */
  listRecentTurns: (args: {
    workspaceId: string;
    taskId: string;
    limit: number;
  }) => AgentRunTurnRow[];
  runSupervisedTurn: (args: {
    gatewayCredentials?: import("../../provider-accounts/gateway-runtime").GatewayCredentials;
    /** A reply or an answer the user sent through the run: admitted as a user turn. */
    admissionPriority?: "user";
    beforePromptPersist?: () => void;
    workspaceId: string;
    taskId: string;
    parentTaskId?: string;
    prompt: string;
    fingerprint: AgentRunFingerprint;
    runtimeOptions: ProviderRuntimeOptions;
    retrievedContextParts: CanonicalRetrievedContextPart[];
    hostPromptInstructions?: string;
    initialContext?: AgentRunInitialContext;
    /** Absent for a turn a Stave action asked for: it reports no stage. */
    agentRunStage?: AgentRunStageRef;
    /** On every turn of an agent run: marks the user row so it renders as the assignment. */
    agentRunPrompt?: AgentRunPromptProvenance;
    /** Persisted with the reply message before native provider dispatch. */
    questionAnswer?: RunQuestionAnswer;
    /** The turn after an account-pool switch: a new conversation on that account, never a stored or cached one. */
    freshSession?: boolean;
    /** The turn's ID, when the caller named it in advance; otherwise a new one. */
    turnId?: string;
  }) => Promise<{ turnId: string }>;
  /**
   * Reads the attachments a run's initial context names (`attachmentSource`)
   * for its first turn, from the store that keeps them; throws when they
   * cannot be read, so that turn does not start without them. Absent: a run
   * naming a source cannot start its first turn.
   */
  resolveAttachmentSource?: (args: { source: string; agentRun: AgentRun }) => Pick<AgentRunInitialContext, "fileContexts" | "imageContexts">;
  /**
   * The user's own provider permission settings, for turns no consent sets:
   * an agent run on "Your settings" (`manual`) and the report-sharing turn.
   * Absent: those turns pass no permissions (tests and headless callers).
   */
  userPermissionOptions?: (providerId: AgentRunFingerprint["providerId"]) => ProviderRuntimeOptions | undefined;
  /** Closes a turn left open by a stopped host; true when it was open. */
  completeInterruptedTurn: (turnId: string) => boolean;
  /** A turn the admission queue holds or restored; the boot sweep leaves it running. */
  isQueuedTurn?: (turnId: string) => boolean;
  countActiveDelegatedTasks: (taskId: string) => number;
  /** Whether the Local MCP server the model reports through is up. */
  isReportingAvailable: (options?: { fresh?: boolean }) => Promise<boolean>;
  resolveAgentRunGrant: (agentRunKey: string) => AgentRunStageGrant | null;
  resolveWorkspacePath: (workspaceId: string) => Promise<string | null>;
  archiveReportArtifacts?: (args: { artifacts: import("../../../src/lib/agent-runs/artifacts").ReportArtifact[]; previousArtifacts: import("../../../src/lib/agent-runs/artifacts").ReportArtifact[]; workspaceId: string; agentRunId: string; taskId: string; turnId: string }) => Promise<import("./report-artifacts").ArchivedReportArtifacts>;
  readReviewBaseline?: (cwd: string, startHead: string) => Promise<StageFacts["reviewBaseline"]>;
  readHeadSha: (cwd: string) => Promise<string | null>;
  readWorkspaceRevision?: (cwd: string) => Promise<import("../../../src/lib/agent-runs/verification-contract").WorkspaceRevision>;
  collectStageFacts: (args: {
    workspaceId: string;
    taskId: string;
    cwd: string | null;
    startHeadSha: string | null;
    reviewBaseline?: StageFacts["reviewBaseline"];
    checkMergedCommit?: string;
    turnIds: ReadonlySet<string>;
    currentTurnId?: string;
  }) => Promise<StageFacts>;
  /** What an agent run that ended short of its goal left behind. */
  readWorkspaceState?: (cwd: string | null) => Promise<AgentRunWorkspaceState>;
  /**
   * Runs the current Stave action stage. Absent until Stave actions are
   * wired, in which case an action stage blocks with a sentence.
   */
  performAction?: (args: { aggregate: AgentRunAggregate; signal?: AbortSignal; verifyWorkspace?: () => Promise<string | null> }) => Promise<ActionOutcome>;
  /**
   * Updates the workspace's pull request body with `merge(currentBody)`. Used
   * only for the explicit "Add to PR description" action.
   */
  updatePullRequestBody?: (args: {
    cwd: string;
    merge: (body: string) => string;
  }) => Promise<{ ok: true; url: string } | { ok: false; detail: string }>;
  /** Tells the user about a turn the agent run could not start. Never throws. */
  notifyAgentRunProblem?: (args: { agentRun: AgentRun; detail: string; dedupeKey: string }) => Promise<void> | void;
  /**
   * A turn's provider-reported usage and whether it has ended; null for an
   * unknown turn. Absent: agent runs show no spend.
   */
  readTurnUsage?: (args: {
    workspaceId: string;
    taskId: string;
    turnId: string;
  }) => { completed: boolean; usage: TurnUsageSample | null } | null;
  /**
   * Routes a turn of an agent run (`origin: "agent"`): the runtime and effort
   * it starts with, through Stave Auto and the task's pin or agent model.
   * Absent or null: the agent run's fingerprint, as for a legacy run.
   */
  routeAgentTurn?: (args: { agentRun: AgentRun; prompt: string; signal?: AbortSignal }) => Promise<AgentRunTurnRoute | null>;
  routeConstrainedTurn?: (args: import("../../../src/lib/routing/constrained-route").ConstrainedRouteInput, signal?: AbortSignal) => Promise<AgentRunTurnRoute>;
  /** Whether the task still runs as an agent. An agent run ends once it does not. Absent: it does. */
  taskRunsAsAgent?: (taskId: string) => boolean;
  /** How a turn ended. An agent run ends when the user stopped its turn. Absent: never read. */
  readTurnEnding?: (turnId: string) => "completed" | "stopped" | "failed";
  /** Persisted terminal evidence only; absent events stay unknown without affecting supervision. */
  readUsageLimitStop?: (turnId: string) => { accountProfileId?: string; resetsAt?: string } | null;
  /** The passing provider failure that ended a turn (`findTransientTurnFailure`); absent: never read. */
  readTransientFailure?: (turnId: string) => { message: string } | null;
  readAccountUsage?: (args: { fingerprint: AgentRunFingerprint; accounts: ProviderAccountSelection; workspaceId: string }) => Promise<RateLimitsSnapshotResponse | null>;
  /**
   * The provider's subscription accounts now, in Settings order, never API
   * connections. An account pool only ever uses these. Absent: the frozen pool as is.
   */
  listSubscriptionAccounts?: (providerId: AgentRunFingerprint["providerId"]) => ReadonlyArray<{ id: string; label: string }>;
  readObservedTurnEnding?: (turnId: string) => AgentRunRouteTurnFacts["ending"];
  /**
   * The wake-up runtime's pull request watch reader, for a run waiting on a
   * pull request's checks or review. It runs outside the run's queue; Pause,
   * Stop and Cancel abort `signal`. Absent: such a wait is refused.
   */
  readPullRequestWatch?: (args: {
    workspaceId: string;
    taskId: string;
    pullRequestNumber: number | null;
    /** `host/owner/repo` of a pull request named by URL; null: the workspace's repository. */
    repository?: string | null;
    events: PullRequestWatchEvent[];
    /** Also read approvals and change requests (a review wait). */
    reviews?: boolean;
    signal?: AbortSignal;
  }) => Promise<PullRequestWatchRead>;
  /**
   * The delegated-task completion feed wake-ups read, for a run waiting on
   * delegated work. Absent: such a wait is refused.
   */
  listCompletedDelegatedRuns?: (args: { workspaceId: string; taskId: string }) =>
    Promise<TaskCompletionSignal[]> | TaskCompletionSignal[];
  readIndependentReview?: (args: { workspaceId: string; taskId: string; turnIds: ReadonlySet<string> }) => IndependentReview | undefined;
  /** Delegated work of a task that stopped for a person; a waiting parent wakes once per stall. */
  listStalledDelegatedRuns?: (args: { workspaceId: string; taskId: string }) => Promise<DelegatedStallSignal[]> | DelegatedStallSignal[];
  /** The saved Agent a task's delegated task (by id or delegation key) runs as; null for a model-only one. */
  delegatedTargetAgent?: (args: { taskId: string; target: string }) => string | null;
  emitChanged?: (event: AgentRunChangedEvent) => void;
  now?: () => Date;
  setInterval?: typeof globalThis.setInterval;
  clearInterval?: typeof globalThis.clearInterval;
}

/** The runtime one agent-run turn starts on, and why. */
export interface AgentRunTurnRoute {
  minimumTier?: import("../../../src/lib/providers/auto-routing-profile").RouteTier;
  decision?: import("../../../src/lib/providers/utility-inference").UtilityInferenceMetadata;
  fingerprint: AgentRunFingerprint;
  runtimeOptions: ProviderRuntimeOptions;
  route: string;
  rationale: string;
  selection?: AgentRunRouteSelection | null;
}

export interface AgentRunReportReceipt {
  recorded: true;
  stage: string;
  revision: number;
  note: string;
}

export interface AgentRunRuntime {
  reserveChildResources: (args: { parentTaskId: string; childRunId: string; executionId: string; requestedTurns: number; expectedRootRunId?: string; providerId?: "claude-code" | "codex"; model?: string }) => { policy: AdaptiveRunPolicy; link: ResourceLink; capacity: number } | null;
  releaseChildResources: (link: ResourceLink) => void;
  requestResources: (args: { agentRunKey: string; request: unknown }) => Promise<{ recorded: true }>;
  start: () => void;
  stop: () => void;
  /**
   * Evaluates every active agent run now, each on its own queue, instead of at
   * the next interval. Resolves once each run's evaluation has run; a run whose
   * evaluation is already queued shares it.
   */
  requestTick: () => Promise<void>;
  /**
   * Resolves once the pull request reads of waiting runs have landed and every
   * run's queued operations, the ticks they asked for included, have run. For
   * tests and shutdown; a tick never waits on it.
   */
  whenIdle: () => Promise<void>;
  /** Forwarded when a host-run turn finishes, so the agent run reacts at once. */
  notifyTaskTurnFinished: (args: { taskId: string }) => void;
  answerQuestion: (args: { workspaceId: string; taskId: string; stage: AgentRunStageIdentity; prompt: string; questionAnswer: RunQuestionAnswer }) => Promise<void>;
  prepareUserTurn: (args: { taskId: string; workspaceId?: string; turnId: string; providerId?: string; prompt?: string; composer?: AgentRunReplyComposer }) => { agentRunStage: AgentRunStageIdentity; managedTask: boolean; context: CanonicalRetrievedContextPart; hostPromptInstructions: string; runtimeOptions?: ProviderRuntimeOptions; runtimeOptionsMode?: "routing" | "delegation";
    /** Set when the reply runs on another model than the composer sent, so its route line can say so. */
    routeNote?: AgentRunReplyRouteNote } | null;
  resourceRootForTask: (taskId: string) => string | null;
  /** Why this task's run cannot start one more helper now although it can later; see `AgentRunStore.helperStartHold`. */
  helperStartHoldForTask: (taskId: string) => import("../../../src/lib/runs/delegated-task").DelegationQueueHold | null;
  getActiveAgentRunForTask: (taskId: string) => AgentRun | null;
  readDelegatedAgentRun: (args: AgentRunIdArgs) => Promise<DelegatedAgentRunRead>;
  /**
   * Ends the task's active agent run because the agent it ran as was released
   * or replaced. True when a run ended. A legacy run is left alone.
   */
  endAgentRunForTask: (args: { taskId: string; delegatedOnly?: boolean }) => Promise<boolean>;
  startAgentRun: (input: AgentRunStartInput, guard?: () => void, admission?: AgentRunAdmission) => Promise<AgentRunDetail>;
  prepareDelegatedAgentRun: (args: { agentRunId: string; model: string; input: AgentRunStartInput; authority: DelegatedAgentRunAuthority; resourceLink?: ResourceLink }) => Promise<AgentRunDetail>;
  isDelegatedExecutionCurrent: (agentRunId: string, taskId: string, authority: DelegatedAgentRunAuthority) => boolean;
  activateDelegatedAgentRun: (args: { agentRunId: string; executionId: string }) => Promise<AgentRunDetail>;
  isDelegatedAgentRunActivated: (agentRunId: string) => boolean;
  list: (args?: AgentRunListArgs) => Promise<{ agentRuns: AgentRun[]; nextOffset?: number | null }>;
  get: (args: AgentRunIdArgs) => Promise<AgentRunDetail>;
  /** What the agent run's turns spent; null for an unknown agent run or no usage reader. */
  readUsage: (args: AgentRunIdArgs) => AgentRunUsage | null;
  /** How agent runs that ended in the last `days` went, per workflow and provider. */
  getInsights: (args?: { days?: number }) => Promise<AgentRunInsights>;
  /** `guard` (Tars only) rechecks ownership inside the run's command queue, as pause and resume do. */
  signOff: (args: AgentRunStageRef, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  requestChanges: (args: AgentRunRequestChangesArgs, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  /**
   * The user's words to a primary run's current AI stage as a reply turn in
   * its task, as if typed in the task's composer while the stage waits or
   * runs between turns. Tars only; refused while a turn or a request is open.
   */
  /** `turnId` names the reply's turn when the caller must find it later (a Tars delivery after a restart). */
  replyAsUser: (args: { agentRunId: string; prompt: string; turnId?: string; fileContexts?: AgentRunInitialContext["fileContexts"] }, guard?: (run: AgentRun) => void) => Promise<void>;
  reply: (args: AgentRunRequestChangesArgs, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  skipStage: (args: AgentRunStageRef, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  retryStage: (args: AgentRunStageRef, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  pause: (args: AgentRunIdArgs, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  resume: (args: AgentRunIdArgs, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  takeOver: (args: AgentRunIdArgs, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  /** Hands a taken-over run back: a fresh attempt of its started current stage, then resume, in one transition. */
  restartStageAndResume: (args: AgentRunIdArgs, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  acceptRuntime: (args: AgentRunIdArgs) => Promise<AgentRunDetail>;
  noteUserTurn: (args: AgentRunNoteUserTurnArgs) => Promise<AgentRunDetail>;
  cancel: (args: AgentRunIdArgs, guard?: (run: AgentRun) => void) => Promise<AgentRunDetail>;
  /** Adds the ended agent run's report to its pull request body. */
  addReportToPullRequest: (args: AgentRunIdArgs) => Promise<{ prUrl: string }>;
  /** Posts the ended agent run's report to a Slack thread through a turn on its lead task. */
  shareReport: (args: { agentRunId: string; threadUrl: string }) => Promise<{ shared: true }>;
  getForGrant: (args: { agentRunKey: string }) => Promise<AgentRunBriefing>;
  reportStage: (args: { agentRunKey: string; report: unknown }) => Promise<AgentRunReportReceipt>;
  blockStage: (args: { agentRunKey: string; block: unknown }) => Promise<AgentRunReportReceipt>;
  /** `stave_wait_for_event`: the run waits for one outside event, replacing any earlier wait. */
  waitForEvent: (args: { agentRunKey: string; request: unknown }) => Promise<EventWaitReceipt>;
  runWorkspaceScript: (args: { agentRunKey: string; scriptId: string }) => Promise<WorkspaceScriptReceipt>;
}

function refuse(message: string): never {
  throw new AgentRunCommandError("refused", message);
}

/** Model-facing: what a refused report must restate, each criterion verbatim. */
export function describeUnreportedCriteria(texts: string[]): string {
  return [
    "Not recorded: acceptanceCriteria must name every required criterion by its exact text, and these are missing:",
    ...texts.map((text) => `- ${JSON.stringify(text)}`),
    "Copy each text above into `text` unchanged, give its real status (met, unmet or unverified) and put evidence and caveats in `evidence`, not in `text`. Continue any remaining work you can do and call stave_report_stage again. Use stave_block_stage only for a specific prerequisite you cannot obtain yourself.",
  ].join("\n").slice(0, 8_000);
}

function stageKey(record: Pick<AgentRunStageRecord, "agentRunId" | "stageId" | "attempt">) {
  return `${record.agentRunId}:${record.stageId}:${record.attempt}`;
}

function hasEffect(change: AgentRunChange, aggregate: AgentRunAggregate) {
  return (
    change.upserts.length > 0 ||
    change.events.length > 0 ||
    change.agentRun !== aggregate.agentRun
  );
}

function describeError(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function createAgentRunRuntime(deps: AgentRunRuntimeDependencies): AgentRunRuntime {
  const now = deps.now ?? (() => new Date());
  const setIntervalImpl = deps.setInterval ?? globalThis.setInterval;
  const clearIntervalImpl = deps.clearInterval ?? globalThis.clearInterval;
  const { store } = deps;
  let intervalHandle: ReturnType<typeof globalThis.setInterval> | null = null;
  const queues = createRunOperationQueues();
  /** Each run's next evaluation while it waits in that run's queue; a tick then shares it. */
  const queuedEvaluations = new Map<string, Promise<void>>();
  /** Helpers a root that ended is ending, each on its own queue, per root run. */
  const helperEndings = new Map<string, Promise<void>>();
  /** Helpers with an end already queued, so repeated ticks do not pile more. */
  const endingHelpers = new Set<string>();
  /** Turns this runtime started, per agent run; hydrated from `turn-linked`. */
  const agentRunTurnIds = new Map<string, Set<string>>();
  /** Agent run turns Stave stopped in the middle of; hydrated from `turn-interrupted`. */
  const interruptedTurnIds = new Map<string, Set<string>>();
  /** User turns already recorded as replies, per agent run; hydrated from `user-turn`. */
  const userTurnIds = new Map<string, Set<string>>();
  /** The composer choice for the user's running turn, per agent run. */
  const userTurnIntents = new Map<string, AgentRunNoteUserTurnArgs["intent"]>();
  /** The last ended turn whose facts were collected, per stage attempt. */
  const factsCollectedThrough = new Map<string, string>();
  /** What a Stave action produced, per stage attempt. */
  const actionOutcomes = new Map<string, ActionOutcome>();
  const actionControllers = new Map<string, { key: string; controller: AbortController }>();
  const preparationControllers = new Map<string, AbortController>();
  const evaluationControllers = new Map<string, AbortController>();
  /** A queued control already withdraws this run's permission to admit more work. */
  const pendingInterruptions = new Map<string, number>();
  let stopGeneration = 0;
  /** Set between `start` and `stop`: the host's own lifetime, which the run clocks follow. */
  let hostStarted = false;
  /** The pull request read a waiting run has out, per agent run. */
  const pullRequestReads = new Map<string, PendingPullRequestRead>();
  /**
   * When each waiting run's wait was last looked at, and when a window was
   * last told. Memory only: a restarted host simply has not looked yet, and
   * the run's saved shape stays readable by older builds.
   */
  const waitObservations = new Map<string, { waitId: string; observedAt: number; announcedAt: number }>();
  /**
   * Whether each active run was last recorded waiting on the user, so a tick
   * writes `user-wait-started`/`-ended` only when that changes. Hydrated from
   * the run's events, so a restarted host continues where they left off.
   */
  const userWaits = new Map<string, boolean>();

  /** Aborts a run's read: its result, if it ever lands, is never applied. */
  function dropPullRequestRead(agentRunId: string) {
    const pending = pullRequestReads.get(agentRunId);
    if (!pending) return;
    pullRequestReads.delete(agentRunId);
    pending.controller.abort();
  }

  function interruptRun(agentRunId: string): () => void {
    pendingInterruptions.set(agentRunId, (pendingInterruptions.get(agentRunId) ?? 0) + 1);
    evaluationControllers.get(agentRunId)?.abort();
    actionControllers.get(agentRunId)?.controller.abort();
    scriptRunner.abort(agentRunId);
    preparationControllers.get(agentRunId)?.abort();
    dropPullRequestRead(agentRunId);
    return () => {
      const remaining = (pendingInterruptions.get(agentRunId) ?? 1) - 1;
      if (remaining) pendingInterruptions.set(agentRunId, remaining);
      else pendingInterruptions.delete(agentRunId);
    };
  }
  // A finished turn's usage-limit verdict never changes, so it is read once
  // instead of re-parsing the turn's stream on every tick. A turn that just
  // finished may still be flushing events, so a miss is cached only later.
  const usageLimitStops = new Map<string, { accountProfileId?: string; resetsAt?: string } | null>();
  const USAGE_LIMIT_STOP_SETTLE_MS = 10_000;
  const readUsageLimitStop = (row: { id: string; completedAt?: string | null }) => {
    if (usageLimitStops.has(row.id)) return usageLimitStops.get(row.id) ?? null;
    let stop: { accountProfileId?: string; resetsAt?: string } | null = null;
    try {
      stop = deps.readUsageLimitStop?.(row.id) ?? null;
    } catch {
      return null;
    }
    const settled = row.completedAt ? now().getTime() - Date.parse(row.completedAt) > USAGE_LIMIT_STOP_SETTLE_MS : false;
    if (stop || settled) {
      if (usageLimitStops.size >= 500) usageLimitStops.delete(usageLimitStops.keys().next().value!);
      usageLimitStops.set(row.id, stop);
    }
    return stop;
  };
  // A passing provider failure is read the same way, once per settled turn.
  const providerFailures = new Map<string, { message: string } | null>();
  const readProviderFailure = (row: { id: string; completedAt?: string | null }) => {
    if (providerFailures.has(row.id)) return providerFailures.get(row.id) ?? null;
    let failure: { message: string } | null = null;
    try {
      failure = deps.readTransientFailure?.(row.id) ?? null;
    } catch {
      return null;
    }
    const settled = row.completedAt ? now().getTime() - Date.parse(row.completedAt) > USAGE_LIMIT_STOP_SETTLE_MS : false;
    if (failure || settled) {
      if (providerFailures.size >= 500) providerFailures.delete(providerFailures.keys().next().value!);
      providerFailures.set(row.id, failure);
    }
    return failure;
  };

  function requireInitialEffortSupport(policy: AdaptiveRunPolicy) {
    const observed = policy.accountProfileId ? readAdaptiveObservations(policy.providerId, policy.accountProfileId, now().getTime()) : null;
    if (!supportsAdaptiveEffort(policy.providerId, policy.allowedModels[0]!, policy.initialEffort, observed?.catalog?.catalog.ok ? observed.catalog.catalog.models : null))
      refuse("The cached model catalog does not support this Run's effort. Choose a supported effort before starting.");
  }

  /**
   * The team limits every Agent run starts with. A pin the limits cannot keep
   * (an effort the model does not support, a model off the API connection)
   * refuses the start with its reason; a host without resource support starts
   * the run on its own max turns.
   */
  function freezeTeamLimits(run: AgentRun, input: Pick<AgentRunStartInput, "origin" | "routingIntent" | "accounts">, admission?: AgentRunAdmission): AdaptiveRunPolicy | null {
    if (input.origin !== "agent" || !store.consumeResourceTurn || !deps.freezeResources) return null;
    if (deps.taskRunsAsAgent && !deps.taskRunsAsAgent(run.leadTaskId)) return null;
    const policy = AdaptiveRunPolicySchema.parse(deps.freezeResources({ run, routingIntent: input.routingIntent, accounts: input.accounts, admission }));
    requireInitialEffortSupport(policy);
    return policy;
  }

  /**
   * Every tick evaluation, command, reply and report of a run runs in that
   * run's own queue: two evaluations of one run never interleave, and a report
   * never lands between its run's read and write. Different runs never wait on
   * each other, so one run's slow task read, routing, start or action delays
   * only that run.
   *
   * What is shared between runs, and how it stays consistent without a
   * host-wide queue:
   * - A task's admission (start, delegated preparation, an end for its task)
   *   queues on the task and on its current run (`enqueueTask`): one active run
   *   per task, in the order those were asked. Other tasks are not involved.
   * - A root's helpers: budget entries (reserve, spend, release) are each one
   *   SQLite savepoint that checks the budget again, so they need no queue; a
   *   helper the root ends, or whose execution ended, is cancelled on the
   *   helper's own queue (`endHelper`), never written from another run's.
   * - The boot sweep closes every active run's interrupted turns in one
   *   operation that holds all their queues. It is the one host-wide section
   *   left: synchronous, no I/O, once per start (`reconcileInterruptedStarts`).
   */
  const runKey = (agentRunId: string) => `run:${agentRunId}`;
  const taskKey = (taskId: string) => `task:${taskId}`;

  /** Settles once the helpers a run ended are cancelled; never rejects. */
  const helpersEnded = (agentRunId: string) => helperEndings.get(agentRunId) ?? Promise.resolve();

  /** Queues on one run. The result also waits for helpers that operation ended, outside the queue. */
  function enqueueRun<T>(agentRunId: string, operation: () => Promise<T> | T): Promise<T> {
    return queues.enqueue(runKey(agentRunId), operation).then(
      (value) => helpersEnded(agentRunId).then(() => value),
      (error: unknown) => helpersEnded(agentRunId).then(() => { throw error; }),
    );
  }

  /**
   * Queues a task's admission on the task and on its current run, if it has
   * one. A start also holds the run it creates (`newRunId`), so that run's
   * first evaluation, and anything else asked of it, waits for its creation.
   */
  function enqueueTask<T>(taskId: unknown, operation: () => Promise<T> | T, newRunId?: string): Promise<T> {
    const created = newRunId ? [runKey(newRunId)] : [];
    // An invalid id still queues, on a key of its own, so its parse refuses inside as before.
    if (typeof taskId !== "string") return queues.enqueue([taskKey(""), ...created], operation);
    const active = store.getActiveAgentRunForTask(taskId);
    if (!active) return queues.enqueue([taskKey(taskId), ...created], operation);
    return queues.enqueue([taskKey(taskId), runKey(active.id), ...created], operation).then(
      (value) => helpersEnded(active.id).then(() => value),
      (error: unknown) => helpersEnded(active.id).then(() => { throw error; }),
    );
  }

  /** Queues on the run a stage grant names; an unknown grant is refused inside, as before. */
  function enqueueGrant<T>(agentRunKey: string, operation: () => Promise<T> | T): Promise<T> {
    let agentRunId: string | undefined;
    try {
      agentRunId = deps.resolveAgentRunGrant(agentRunKey)?.agentRunId;
    } catch {
      agentRunId = undefined;
    }
    return agentRunId ? enqueueRun(agentRunId, operation) : queues.enqueue(`grant:${agentRunKey}`, operation);
  }

  /**
   * The run's own newest event. A helper's turn or end writes a budget entry
   * on its root's log from the helper's queue; that never makes the root's
   * turn preparation stale, since the turn's budget is checked again when spent.
   */
  const ownEventSequence = (agentRunId: string) => store.latestEventSequence(agentRunId, ["resource-budget"]);

  function emit(agentRun: AgentRun) {
    try {
      deps.emitChanged?.({
        agentRunId: agentRun.id,
        workspaceId: agentRun.workspaceId,
        leadTaskId: agentRun.leadTaskId,
        state: agentRun.state,
        currentStageIndex: agentRun.currentStageIndex,
        updatedAt: agentRun.updatedAt,
      });
    } catch (error) {
      console.warn("[agent-runs] failed to announce a run change", error);
    }
  }

  function requireAggregate(agentRunId: string): AgentRunAggregate {
    const aggregate = store.getAggregate(agentRunId);
    if (!aggregate) throw new AgentRunCommandError("not-active", `Run not found: ${agentRunId}`);
    return aggregate;
  }

  function delegatedAuthority(agentRun: AgentRun): DelegatedAgentRunAuthority | null {
    const started = store.listEventsByKind(agentRun.id, ["agent-run-started"])[0];
    if (!started || !("delegation" in started.detail)) return null;
    // Invalid persisted authority fails closed; it must not become primary user permissions.
    return DelegatedAgentRunAuthoritySchema.parse(started.detail.delegation);
  }

  /**
   * The accounts a run's own turns use: those selected when it was asked for,
   * with an adaptive policy's frozen account winning for its provider. Without
   * them a host-started turn would fall back to System default.
   */
  function runAccountOptions(agentRun: AgentRun, resources: { policy: AdaptiveRunPolicy } | null | undefined): ProviderAccountSelection {
    const started = store.listEventsByKind(agentRun.id, ["agent-run-started"])[0];
    const recorded = ProviderAccountSelectionSchema.safeParse(started?.detail.accounts);
    const accounts: ProviderAccountSelection = recorded.success ? { ...recorded.data } : {};
    const frozen = resources?.policy.accountProfileId;
    if (frozen) accounts[resources.policy.providerId === "codex" ? "codexAccountProfileId" : "claudeAccountProfileId"] = frozen;
    // A pooled run stays on the pool account its last limit or switch named.
    const pooled = agentRunPoolAccount(agentRun);
    if (pooled) accounts[pooled.providerId === "codex" ? "codexAccountProfileId" : "claudeAccountProfileId"] = pooled.accountProfileId;
    return accounts;
  }

  /**
   * The permissions every turn of a run starts from: the user's own provider
   * settings, with the run's recorded consent replacing only the approval
   * method. Stage turns and the user's replies in a stage share this.
   */
  function runPermissionOptions(agentRun: AgentRun, providerId: AgentRunFingerprint["providerId"]): ProviderRuntimeOptions {
    return agentRunPermissionRuntimeOptions(providerId, agentRun.consent.permissionMode, deps.userPermissionOptions?.(providerId));
  }

  function subscriptionAccountIds(providerId: AgentRunFingerprint["providerId"]) {
    return deps.listSubscriptionAccounts?.(providerId).map((account) => account.id);
  }


  function requireDelegatedAssignment(agentRun: Pick<AgentRun, "leadTaskId" | "workspaceId">, authority: DelegatedAgentRunAuthority) {
    const assignment = deps.delegatedAssignment?.(agentRun.leadTaskId);
    if (!assignment || assignment.role !== "delegate" || assignment.taskId !== agentRun.leadTaskId ||
        assignment.workspaceId !== agentRun.workspaceId || assignment.agentConfigId !== authority.agentConfigId ||
        assignment.agentContentHash !== authority.agentContentHash || assignment.requestId !== `delegated:${authority.executionId}`)
      refuse("The frozen delegated Agent assignment is no longer available. Stop or retry this delegation.");
    return assignment;
  }

  function delegatedRunActivated(agentRun: AgentRun) {
    return store.listEventsByKind(agentRun.id, ["resumed"]).some((event) => event.detail.delegationActivated === true);
  }

  const dailyUsageHold = (): DelegationQueueHold => ({ kind: "usage-limit", scope: "daily", resetsAt: dailyUsageWindow(now()).to });

  /** Why a reply to this delegated run's stage cannot be delivered now although it can be later; null when it can. */
  async function replyHold(agentRun: AgentRun): Promise<DelegationQueueHold | null> {
    const pausedHold = (run: AgentRun): DelegationQueueHold => run.pauseReason === "usage-limit"
      ? run.dailyUsageLimit ? dailyUsageHold() : { kind: "usage-limit", resetsAt: run.usageLimit?.resumeAt ?? null }
      : { kind: "run-paused" };
    if (agentRun.state === "paused") return pausedHold(agentRun);
    const link = store.resourceConfig?.(agentRun.id)?.link;
    const root = link ? store.getAggregate(link.rootRunId)?.agentRun : null;
    if (root?.state === "paused") return pausedHold(root);
    const snapshot = await readSnapshot(agentRun);
    if (!snapshot.exists || snapshot.archived || snapshot.providerId !== agentRun.fingerprint.providerId) return null;
    if (snapshot.activeTurnId || snapshot.pendingApprovalCount || snapshot.pendingUserInputCount) return { kind: "turn-in-progress" };
    if (deps.dailyUsageLimit?.(agentRun.fingerprint.providerId)) return dailyUsageHold();
    return null;
  }

  function recordQueuedReplyDelivery(agentRun: AgentRun, reply: QueuedReply, linked: AgentRunEventDraft) {
    store.apply({ agentRun, upserts: [], events: [linked, replyQueueEvent(agentRun.id, "delivered", reply, "")] }, now());
    emit(agentRun);
  }

  function reconcileQueuedReplyDeliveries(agentRun: AgentRun) {
    if (!deps.hasTaskUserTurn) return;
    const pending = new Map(pendingQueuedReplies(store.listEventsByKind(agentRun.id, [REPLY_QUEUE_EVENT_KIND]))
      .map((reply) => [reply.key, reply]));
    if (!pending.size) return;
    for (const event of store.listEventsByKind(agentRun.id, ["turn-started"])) {
      const { replyKey, turnId, browserRequested, effort } = event.detail;
      if (!event.idempotencyKey || typeof replyKey !== "string" || typeof turnId !== "string") continue;
      const reply = pending.get(replyKey);
      if (!reply || !deps.hasTaskUserTurn({ workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, turnId })) continue;
      recordQueuedReplyDelivery(agentRun, reply, {
        kind: "turn-linked", idempotencyKey: buildAgentRunTurnOutcomeKey(event.idempotencyKey, "linked"),
        detail: { agentRunId: agentRun.id, stageId: reply.stageId, attempt: reply.attempt, turnId, browserRequested, ...(effort ? { effort } : {}) },
      });
      turnIdsFor(agentRun.id).add(turnId);
      userTurnIntents.delete(agentRun.id);
      pending.delete(replyKey);
    }
  }

  /**
   * Delivers the oldest queued reply as the run's next turn once nothing holds
   * it, and drops the ones whose stage moved on. True when this tick belongs to the reply.
   */
  async function deliverQueuedReply(aggregate: AgentRunAggregate): Promise<boolean> {
    const { agentRun } = aggregate;
    const pending = pendingQueuedReplies(store.listEventsByKind(agentRun.id, [REPLY_QUEUE_EVENT_KIND]));
    if (pending.length === 0) return false;
    const record = currentStageRecord(aggregate);
    const open = workflowStageAt(agentRun, agentRun.currentStageIndex).kind === "ai" && !["completed", "skipped", "cancelled"].includes(record.status);
    const current = pending.filter((reply) => open && reply.stageId === record.stageId && reply.attempt === record.attempt);
    for (const reply of pending) {
      if (!current.includes(reply)) recordEvent(agentRun, replyQueueEvent(agentRun.id, "dropped", reply, i18n.t("workspace:delegatedTask.replyDroppedStageMoved")));
    }
    const reply = current[0];
    if (!reply || agentRun.state !== "running") return false;
    const hold = await replyHold(agentRun);
    if (hold) return hold.kind === "usage-limit" && hold.scope === "daily";
    const runaway = runawayTurnStop(agentRun);
    if (runaway?.action === "stop") { stopAtTurnCap(aggregate, runaway.detail); return true; }
    if (!(await deps.isReportingAvailable({ fresh: true }))) return false;
    await startAgentRunTurn(aggregate, { action: "start-stage-turn", stageIndex: agentRun.currentStageIndex, attempt: record.attempt, reason: "continue-after-user" },
      "continue-after-user", `The user's reply to this stage waited in the queue and is delivered now:\n${reply.feedback}\n\nHandle this guidance once, continue the current stage, and report or block it using the stage tools. Do not restart the original assignment.`, true,
      { queuedReply: reply });
    return true;
  }

  function applyChange(change: AgentRunChange): AgentRunAggregate {
    store.apply(change, now());
    scriptRunner.onChange(change);
    // A read belongs to one wait of a running run: a pause, an end or a replaced wait drops it.
    const read = pullRequestReads.get(change.agentRun.id);
    if (read && (change.agentRun.state !== "running" || change.agentRun.eventWait?.id !== read.waitId))
      dropPullRequestRead(change.agentRun.id);
    const owned = actionControllers.get(change.agentRun.id);
    if (owned && (change.agentRun.state !== "running" || change.upserts.some((stage) =>
      stageKey(stage) === owned.key && ["completed", "skipped", "cancelled"].includes(stage.status)))) {
      owned.controller.abort();
      actionControllers.delete(change.agentRun.id);
    }
    if (change.agentRun.state !== "running" || !change.agentRun.eventWait) waitObservations.delete(change.agentRun.id);
    if (!isActiveAgentRunState(change.agentRun.state)) {
      const config = store.resourceConfig?.(change.agentRun.id);
      if (config?.link) store.releaseResourceReservation?.(config.link, now());
      else if (config) {
        const rootRunId = change.agentRun.id;
        const endings = (store.readResources?.(rootRunId)?.reservations ?? [])
          .filter((reservation) => !reservation.released)
          .map((reservation) => endHelper(rootRunId, reservation, "root-ended"));
        if (endings.length > 0) {
          const all = Promise.all([helpersEnded(rootRunId), ...endings]).then(() => undefined);
          helperEndings.set(rootRunId, all);
          void all.then(() => { if (helperEndings.get(rootRunId) === all) helperEndings.delete(rootRunId); });
        }
      }
      reconcileQueuedReplyDeliveries(change.agentRun);
      forgetEndedRun(change.agentRun.id);
      // A reply still queued for a run that ended has nothing left to continue.
      for (const reply of pendingQueuedReplies(store.listEventsByKind(change.agentRun.id, [REPLY_QUEUE_EVENT_KIND])))
        store.recordEvent(change.agentRun.id, replyQueueEvent(change.agentRun.id, "dropped", reply, i18n.t("workspace:delegatedTask.queueDroppedRunEnded")), now());
    }
    emit(change.agentRun);
    return requireAggregate(change.agentRun.id);
  }

  /**
   * Ends one helper of a root on the helper's own queue: the helper's in-flight
   * work is aborted at once, and the cancel lands after it, so no write from
   * the root's queue ever races the helper's own read and write. A helper that
   * already ended only has its unused reservation released. `execution-ended`
   * (the tick's recovery) acts only once the helper's exact execution is gone.
   * Settles once done; never rejects.
   */
  function endHelper(
    rootRunId: string,
    reservation: { childRunId: string; reservationId: string; executionId: string },
    cause: "root-ended" | "execution-ended",
  ): Promise<void> {
    const { childRunId } = reservation;
    // Every tick looks again; one recovery per helper is enough while it waits for the helper's queue.
    const recovery = cause === "execution-ended";
    if (recovery && endingHelpers.has(childRunId)) return Promise.resolve();
    if (recovery) endingHelpers.add(childRunId);
    const releaseInterruption = interruptRun(childRunId);
    return queues.enqueue(runKey(childRunId), () => {
      if (cause === "execution-ended" && deps.resourceExecutionLive?.(childRunId, reservation.executionId)) return;
      const child = store.getAggregate(childRunId);
      if (child && isActiveAgentRunState(child.agentRun.state)) {
        applyChange(cancelAgentRun({ aggregate: child, now: now() }));
        if (cause === "root-ended") void deps.stopResourceTask?.({ workspaceId: child.agentRun.workspaceId, taskId: child.agentRun.leadTaskId }).catch((error) => {
          console.error("[agent-runs] resource child stop failed", { agentRunId: childRunId, detail: describeError(error, "Stop failed") });
        });
      } else store.releaseResourceReservation?.({ rootRunId, reservationId: reservation.reservationId, executionId: reservation.executionId }, now());
    }).catch((error: unknown) => {
      console.error("[agent-runs] resource child end failed", { agentRunId: childRunId, detail: describeError(error, "Invalid resource state") });
    }).finally(() => {
      if (recovery) endingHelpers.delete(childRunId);
      releaseInterruption();
    });
  }

  /**
   * An ended run never ticks again, so its per-attempt state goes. The turn id
   * sets are rebuilt from events if its detail is read later.
   */
  function forgetEndedRun(agentRunId: string) {
    agentRunTurnIds.delete(agentRunId);
    interruptedTurnIds.delete(agentRunId);
    userTurnIds.delete(agentRunId);
    userTurnIntents.delete(agentRunId);
    userWaits.delete(agentRunId);
    stallWatchdog.forget(agentRunId);
    const attemptPrefix = `${agentRunId}:`;
    for (const key of [...factsCollectedThrough.keys()]) if (key.startsWith(attemptPrefix)) factsCollectedThrough.delete(key);
    for (const key of [...actionOutcomes.keys()]) if (key.startsWith(attemptPrefix)) actionOutcomes.delete(key);
  }

  /** Records an event outside a transition and tells the surface it changed. */
  function recordEvent(agentRun: AgentRun, draft: AgentRunEventDraft): boolean {
    const inserted = store.recordEvent(agentRun.id, draft, now());
    if (inserted) emit(agentRun);
    return inserted;
  }

  /**
   * Records a linked turn as one Stave stopped in the middle of, with why, so
   * its end resumes the stage instead of ending the run or spending the
   * reminder. False for a turn the run never linked.
   */
  function recordLinkedInterruption(agentRun: AgentRun, turnId: string, reason: string): boolean {
    const linked = store.listEventsByKind(agentRun.id, ["turn-linked"]).find((event) => event.detail.turnId === turnId);
    if (!linked?.idempotencyKey) return false;
    recordEvent(agentRun, {
      kind: "turn-interrupted",
      idempotencyKey: buildAgentRunTurnOutcomeKey(linked.idempotencyKey.replace(/:linked$/, ""), "interrupted"),
      detail: { stageId: linked.detail.stageId, attempt: linked.detail.attempt, turnId, reason },
    });
    turnIdsFromEvents(interruptedTurnIds, agentRun.id, "turn-interrupted").add(turnId);
    return true;
  }

  /** Watches each run's own running turn for silence (`turn-stall-watchdog.ts`). */
  const stallWatchdog = createTurnStallWatchdog({
    now,
    readTurnLiveness: deps.readTurnLiveness,
    nudgeStalledTurn: deps.nudgeStalledTurn,
    stopStalledTurn: deps.stopStalledTurn,
    isQueuedTurn: deps.isQueuedTurn,
    listStallEvents: (agentRunId) => store.listEventsByKind(agentRunId, [TURN_STALL_EVENT_KIND]),
    recordEvent,
    recordInterruption: (agentRun, turnId) => void recordLinkedInterruption(agentRun, turnId, "stalled"),
    markStuck: (agentRunId, detail) => {
      const latest = store.getAggregate(agentRunId);
      if (latest?.agentRun.state === "running") applyChange(applyAgentRunDecision({ aggregate: latest, decision: { action: "mark-stuck", detail }, now: now() }));
    },
  });

  function turnIdsFromEvents(
    cache: Map<string, Set<string>>,
    agentRunId: string,
    kind: "turn-linked" | "turn-interrupted" | "user-turn",
  ): Set<string> {
    let ids = cache.get(agentRunId);
    if (!ids) {
      ids = new Set(
        store
          .listEventsByKind(agentRunId, [kind])
          .flatMap((event) => (typeof event.detail.turnId === "string" ? [event.detail.turnId] : [])),
      );
      // Every id here is also an event, so an evicted run's set is rebuilt on its next read.
      if (cache.size >= 500) cache.delete(cache.keys().next().value!);
      cache.set(agentRunId, ids);
    }
    return ids;
  }

  function turnIdsFor(agentRunId: string): Set<string> {
    return turnIdsFromEvents(agentRunTurnIds, agentRunId, "turn-linked");
  }

  /**
   * Counts each user turn that ended on the lead task during the agent run once,
   * as a reply, keyed by its turn id.
   */
  function recordEndedUserTurns(agentRun: AgentRun, turns: readonly AgentRunTurnRow[], ours: Set<string>) {
    const recorded = turnIdsFromEvents(userTurnIds, agentRun.id, "user-turn");
    const since = Date.parse(agentRun.createdAt);
    for (const row of [...turns].reverse()) {
      if (!row.completedAt || ours.has(row.id) || recorded.has(row.id)) continue;
      if (Date.parse(row.createdAt) < since) continue;
      recorded.add(row.id);
      recordEvent(agentRun, {
        kind: "user-turn",
        idempotencyKey: `${agentRun.id}:user-turn:${row.id}`,
        detail: { turnId: row.id },
      });
    }
  }

  /** When the current attempt was last marked stuck. */
  function stuckAt(agentRun: AgentRun, record: AgentRunStageRecord): string | null {
    if (record.status !== "stuck") return null;
    return (
      store
        .listEventsByKind(agentRun.id, ["stage-stuck"])
        .filter((event) => event.detail.stageId === record.stageId && event.detail.attempt === record.attempt)
        .at(-1)?.createdAt ?? null
    );
  }

  /** Whether a turn, the user's or the agent run's, runs on the lead task. */
  async function hasRunningTurn(agentRun: AgentRun): Promise<boolean> {
    const snapshot = await readSnapshot(agentRun);
    if (snapshot.activeTurnId) return true;
    if (!snapshot.exists) return false;
    return deps
      .listRecentTurns({ workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, limit: RECENT_TURN_LIMIT })
      .some((row) => !row.completedAt);
  }

  /** Usage of turns that ended never changes; read each once. */
  const endedTurnUsage = new Map<string, TurnUsageSample | null>();
  // Observation must not populate the supervisor's separate turn-ending cache.
  const observedTurnEndings = new Map<string, AgentRunRouteTurnFacts["ending"]>();
  function observedTurnEnding(turnId: string): AgentRunRouteTurnFacts["ending"] {
    if (observedTurnEndings.has(turnId)) return observedTurnEndings.get(turnId)!;
    try {
      const ending = deps.readObservedTurnEnding?.(turnId) ?? null;
      if (ending) observedTurnEndings.set(turnId, ending);
      if (observedTurnEndings.size > 500) observedTurnEndings.delete(observedTurnEndings.keys().next().value!);
      return ending;
    } catch {
      return null;
    }
  }

  function usageOf(agentRun: AgentRun): { usage?: AgentRunUsage; turns: Map<string, Omit<AgentRunRouteTurnFacts, "ending">> } {
    const read = deps.readTurnUsage;
    const turns = new Map<string, Omit<AgentRunRouteTurnFacts, "ending">>();
    if (!read) return { turns };
    const samples = [...turnIdsFor(agentRun.id)].map((turnId) => {
      const row = endedTurnUsage.has(turnId)
        ? { completed: true, usage: endedTurnUsage.get(turnId)! }
        : read({ workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, turnId });
      if (row?.completed && !endedTurnUsage.has(turnId)) {
        if (endedTurnUsage.size >= 500) endedTurnUsage.delete(endedTurnUsage.keys().next().value!);
        endedTurnUsage.set(turnId, row.usage);
      }
      if (row) turns.set(turnId, row);
      return row?.usage ?? null;
    });
    return { usage: sumTurnUsage(samples), turns };
  }

  function detailOf(agentRunId: string, report: AgentRunReport | null = null, aggregate = requireAggregate(agentRunId)): AgentRunDetail {
    const { usage, turns: usageRows } = usageOf(aggregate.agentRun);
    const turns = new Map([...usageRows].map(([turnId, row]) =>
      [turnId, { ...row, ending: row.completed ? observedTurnEnding(turnId) : null }] as const));
    const routing = projectAgentRunRoutes({
      agentRunId,
      events: store.listEventsByKind(agentRunId, ["turn-started", "turn-linked", "turn-failed", "turn-interrupted"]),
      stages: aggregate.stages,
      turns,
    });
    // Read from every retained transition, not the window the detail carries.
    const activeTime = projectAgentRunActiveTime(aggregate.agentRun, store.listEventsByKind(agentRunId, AGENT_RUN_CLOCK_EVENT_KINDS));
    return {
      agentRun: aggregate.agentRun,
      stages: aggregate.stages,
      events: store.listRecentEvents(agentRunId, DETAIL_EVENT_LIMIT),
      report: report ? { ...report, routing, activeMs: activeTime.activeMs, ...(usage ? { usage } : {}) } : null,
      routing,
      activeTime,
      ...(store.readResources?.(agentRunId) ? { resources: store.readResources!(agentRunId)! } : {}),
      ...(usage ? { usage } : {}),
      ...eventWaitObservationOf(aggregate.agentRun),
    };
  }

  function eventWaitObservationOf(agentRun: AgentRun): { eventWaitObservedAt?: string } {
    const seen = waitObservations.get(agentRun.id);
    return seen && agentRun.state === "running" && agentRun.eventWait?.id === seen.waitId
      ? { eventWaitObservedAt: new Date(seen.observedAt).toISOString() }
      : {};
  }

  /**
   * Records a look at a waiting run's wait. The window hears of it at most once
   * a minute, so a quiet wait still reads as watched without a refresh every tick.
   */
  function noteWaitObserved(agentRun: AgentRun, waitId: string) {
    const at = now().getTime();
    const seen = waitObservations.get(agentRun.id);
    const fresh = !seen || seen.waitId !== waitId;
    const announce = fresh || at - seen.announcedAt >= WAIT_OBSERVATION_ANNOUNCE_MS;
    waitObservations.set(agentRun.id, { waitId, observedAt: at, announcedAt: announce ? at : seen.announcedAt });
    if (announce) emit(agentRun);
  }

  async function readSnapshot(agentRun: AgentRun): Promise<TaskSupervisionSnapshot> {
    try {
      return await deps.getTaskSupervisionSnapshot({
        workspaceId: agentRun.workspaceId,
        taskId: agentRun.leadTaskId,
      });
    } catch {
      // An unreadable workspace pauses the agent run; it is not a verdict that
      // the task is gone. Only a read that succeeded says a workspace was
      // deleted (`workspaceGone`), which ends the run.
      return {
        workspaceId: agentRun.workspaceId,
        taskId: agentRun.leadTaskId,
        repositoryPath: null,
        exists: false,
        archived: false,
        providerId: null,
        model: null,
        activeTurnId: null,
        pendingApprovalCount: 0,
        pendingUserInputCount: 0,
      };
    }
  }

  /**
   * A pause the user chose, or a takeover, may stop the run's own turn: Tars's
   * controls do, after holding the run. That stop interrupted the turn; it did
   * not end the run (`agentRunEndCause`). Any such hold while the turn ran
   * counts: the abort does not wait for the turn, so a resume may land before
   * it ends. Recorded like a restart's interruption, with the hold's reason,
   * so the stage later resumes without its reminder.
   */
  function recordPauseInterruption(agentRun: AgentRun, row: AgentRunTurnRow, interrupted: Set<string>) {
    if (!row.completedAt || turnEnding(row.id) !== "stopped") return;
    const [startedAt, endedAt] = [Date.parse(row.createdAt), Date.parse(row.completedAt)];
    const held = store.listEventsByKind(agentRun.id, ["paused"]).filter((event) =>
      (event.detail.reason === "paused-by-user" || event.detail.reason === "taken-over") &&
      Date.parse(event.createdAt) >= startedAt && Date.parse(event.createdAt) <= endedAt).at(-1);
    if (!held) return;
    if (recordLinkedInterruption(agentRun, row.id, String(held.detail.reason))) interrupted.add(row.id);
  }

  async function observe(aggregate: AgentRunAggregate, signal: AbortSignal): Promise<{
    observation: AgentRunObservation;
    turns: AgentRunTurnRow[];
  }> {
    const { agentRun } = aggregate;
    const snapshot = await prepareRunTurn(signal, () => readSnapshot(agentRun));
    signal.throwIfAborted();
    // The supervisor queues work onto a task from outside it, which is the
    // staleness question the bridge control plane already answers.
    const identity = validateBridgeQueueAction({
      expected: {
        repositoryPath: agentRun.repositoryPath,
        workspaceId: agentRun.workspaceId,
        taskId: agentRun.leadTaskId,
      },
      current: {
        repositoryPath: snapshot.repositoryPath,
        workspaceId: snapshot.exists ? snapshot.workspaceId : null,
        taskId: snapshot.exists ? snapshot.taskId : null,
        turnId: snapshot.activeTurnId,
        messages: [],
      },
    });
    const ours = turnIdsFor(agentRun.id);
    // The turns table is read directly: a turn the user runs from the
    // composer shows up there before the host's session cache knows it.
    // A user turn that ended without output (a reply the run refused, a
    // provider that failed at once) is not a reply: the agent never saw it,
    // so it must not continue the stage, resume a wait or count as a reply.
    const turns = snapshot.exists
      ? deps.listRecentTurns({
          workspaceId: agentRun.workspaceId,
          taskId: agentRun.leadTaskId,
          limit: RECENT_TURN_LIMIT,
        }).filter((row) => ours.has(row.id) || !endedWithoutOutput(row))
      : [];
    recordEndedUserTurns(agentRun, turns, ours);
    const interrupted = turnIdsFromEvents(interruptedTurnIds, agentRun.id, "turn-interrupted");
    const toObserved = (row: Pick<AgentRunTurnRow, "id" | "createdAt">): ObservedTurn => ({
      turnId: row.id,
      startedBy: ours.has(row.id) ? "agentRun" : "user",
      startedAt: row.createdAt,
    });
    const openRow = turns.find((row) => !row.completedAt);
    const activeTurn = snapshot.activeTurnId
      ? toObserved(
          turns.find((row) => row.id === snapshot.activeTurnId) ?? {
            id: snapshot.activeTurnId,
            createdAt: now().toISOString(),
          },
        )
      : openRow
        ? toObserved(openRow)
        : null;
    const record = currentStageRecord(aggregate);
    const attemptStartedAt = record.startedAt ? Date.parse(record.startedAt) : null;
    const endedRow =
      attemptStartedAt === null
        ? undefined
        : turns.find(
            (row) => row.completedAt && Date.parse(row.createdAt) >= attemptStartedAt,
          );
    if (endedRow && ours.has(endedRow.id) && !interrupted.has(endedRow.id)) recordPauseInterruption(agentRun, endedRow, interrupted);
    const stop = endedRow ? readUsageLimitStop(endedRow) : null;
    const usageLimited = stop && endedRow ? { ...stop, ...usageLimitedTurnRuntime({ aggregate,
      events: store.listEventsByKind(agentRun.id, ["turn-started", "turn-linked"]), turnId: endedRow.id,
      accounts: runAccountOptions(agentRun, store.resourceConfig?.(agentRun.id)), accountProfileId: stop.accountProfileId }) } : null;
    const providerFailure = endedRow && !usageLimited && !interrupted.has(endedRow.id) ? readProviderFailure(endedRow) : null;
    const stage = workflowStageAt(agentRun, agentRun.currentStageIndex);
    return {
      turns,
      observation: {
        leadTask: {
          workspaceAvailable: Boolean(snapshot.repositoryPath),
          workspaceGone: snapshot.workspaceGone === true,
          taskExists: snapshot.exists,
          taskArchived: snapshot.archived,
          identity: identity.ok ? { ok: true } : { ok: false, reason: identity.reason },
          fingerprint:
            snapshot.providerId && snapshot.model
              ? { providerId: snapshot.providerId, model: snapshot.model }
              : null,
          activeTurn,
          pendingApprovalCount: snapshot.pendingApprovalCount,
          pendingUserInputCount: snapshot.pendingUserInputCount,
          activeDelegatedTaskCount: snapshot.exists
            ? deps.countActiveDelegatedTasks(agentRun.leadTaskId)
            : 0,
        },
        reportingAvailable: await prepareRunTurn(signal, () => deps.isReportingAvailable()),
        delegated: delegatedAuthority(agentRun) !== null,
        lastEndedTurn: endedRow
          ? {
              ...toObserved(endedRow),
              endedAt: endedRow.completedAt,
              ...(usageLimited ? { usageLimited } : {}),
              ...(interrupted.has(endedRow.id) ? { interrupted: true } : {}),
              ...(interrupted.has(endedRow.id) && store.listEventsByKind(agentRun.id, ["turn-interrupted"]).some((event) =>
                event.detail.turnId === endedRow.id && event.detail.reason === "stalled") ? { stalled: true } : {}),
              ...(providerFailure ? { providerFailure } : {}),
            }
          : null,
        userTurnIntent:
          activeTurn?.startedBy === "user" ? (userTurnIntents.get(agentRun.id) ?? null) : null,
        actionOutcome:
          stage.kind === "action" ? (actionOutcomes.get(stageKey(record)) ?? null) : null,
        stageStuckAt: stuckAt(agentRun, record),
        ...(providerFailure ? { providerRetries: store.listEventsByKind(agentRun.id, ["turn-started"]).filter((event) =>
          event.detail.reason === "retry-after-provider-error" && event.detail.stageId === record.stageId && event.detail.attempt === record.attempt).length } : {}),
      },
    };
  }

  /**
   * Records what Stave observed in the current attempt's turns once a new one
   * has ended, before the policy acts on its report.
   */
  async function refreshFacts(
    aggregate: AgentRunAggregate,
    observation: AgentRunObservation,
    turns: AgentRunTurnRow[],
    signal: AbortSignal,
  ): Promise<AgentRunAggregate> {
    const last = observation.lastEndedTurn;
    const record = currentStageRecord(aggregate);
    const { agentRun } = aggregate;
    if (!last || !record.startedAt) return aggregate;
    if (workflowStageAt(agentRun, agentRun.currentStageIndex).kind !== "ai") return aggregate;
    const key = stageKey(record);
    if (factsCollectedThrough.get(key) === last.turnId) return aggregate;
    const attemptStartedAt = Date.parse(record.startedAt);
    const turnIds = new Set(
      turns
        .filter((row) => row.completedAt && Date.parse(row.createdAt) >= attemptStartedAt)
        .map((row) => row.id),
    );
    let facts: StageFacts;
    try {
      const cwd = await prepareRunTurn(signal, () => deps.resolveWorkspacePath(agentRun.workspaceId));
      facts = await prepareRunTurn(signal, () => deps.collectStageFacts({
        checkMergedCommit: workMergeCandidate(aggregate),
        workspaceId: agentRun.workspaceId,
        taskId: agentRun.leadTaskId,
        cwd,
        startHeadSha: record.startHeadSha,
        reviewBaseline: record.facts?.reviewBaseline,
        turnIds,
        currentTurnId: last.turnId,
      }));
      signal.throwIfAborted();
      // A plan older than the messages read keeps standing until a newer one.
      const previousPlan = record.facts?.plan;
      facts = {
        ...facts,
        ...(record.facts?.reviewBaseline !== undefined ? { reviewBaseline: record.facts.reviewBaseline } : {}),
        ...(record.facts?.workspaceCheckNotice ? { workspaceCheckNotice: record.facts.workspaceCheckNotice } : {}),
        ...(record.facts?.workspaceScripts ? { workspaceScripts: record.facts.workspaceScripts } : {}),
        currentTurnId: last.turnId,
        ...(!facts.plan && previousPlan ? { plan: previousPlan } : {}),
      };
    } catch (error) {
      if (signal.aborted) throw error;
      console.warn("[agent-runs] failed to collect stage facts", error, { agentRunId: agentRun.id });
      // Keep useful history, but it is not evidence of the workspace after this turn.
      return applyChange({ agentRun, upserts: [{ ...record, facts: { ...(record.facts ?? EMPTY_STAGE_FACTS),
        workspaceRevision: { status: "unknown", reason: "unavailable" } } }], events: [] });
    }
    factsCollectedThrough.set(key, last.turnId);
    return applyChange({ agentRun, upserts: [{ ...record, facts }], events: [] });
  }

  /**
   * A waiting run's pull request read runs outside the run's queue, so a slow
   * or hung `gh` never holds that run's own tick, Pause or Stop. A tick takes the
   * result a read brought back for this same wait, or starts one when the
   * watch is due and none is out; the read asks for a tick when it lands. A
   * read past `EVENT_WAIT_READ_DEADLINE_MS` is dropped and counts as failed.
   */
  function takePullRequestRead(agentRun: AgentRun, wait: AgentRunEventWait): PullRequestWatchRead | undefined {
    const read = deps.readPullRequestWatch;
    if (!read) return undefined;
    const pending = pullRequestReads.get(agentRun.id);
    if (pending && pending.waitId !== wait.id) dropPullRequestRead(agentRun.id);
    else if (pending?.result) {
      pullRequestReads.delete(agentRun.id);
      // A result left unapplied that long (the workspace was unavailable, say) is read again instead.
      if (now().getTime() - pending.startedAt < EVENT_WAIT_READ_DEADLINE_MS) return pending.result;
    } else if (pending) {
      if (now().getTime() - pending.startedAt < EVENT_WAIT_READ_DEADLINE_MS) return undefined;
      dropPullRequestRead(agentRun.id);
      return { ok: false, error: `The pull request read did not finish within ${EVENT_WAIT_READ_DEADLINE_MS / 60_000} minutes.` };
    }
    const plan = planEventWaitRead(wait, now()).pullRequest;
    if (!plan) return undefined;
    const controller = new AbortController();
    const entry: PendingPullRequestRead = { waitId: wait.id, controller, startedAt: now().getTime(), result: null, done: Promise.resolve() };
    entry.done = Promise.resolve()
      .then(() => read({ workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, ...plan, signal: controller.signal }))
      .then((result) => PullRequestWatchReadSchema.parse(result))
      .catch((error: unknown): PullRequestWatchRead => ({
        ok: false, error: describeError(error, "Stave could not read the pull request.").slice(0, PULL_REQUEST_WATCH_LIMITS.maxErrorChars),
      }))
      .then((result) => {
        if (controller.signal.aborted || pullRequestReads.get(agentRun.id) !== entry) return;
        entry.result = result;
        void requestTick();
      });
    pullRequestReads.set(agentRun.id, entry);
    return undefined;
  }

  /**
   * Records when the run starts or stops waiting on the user, for its active
   * time: an approval or question its lead task holds open, or the current
   * stage waiting for its sign-off. Written on the change only, at the tick
   * that sees it; the policy never reads these events.
   */
  function observeUserWait(aggregate: AgentRunAggregate, observation: AgentRunObservation) {
    const { agentRun } = aggregate;
    const lead = observation.leadTask;
    // An unreadable task says nothing about its cards; the run pauses or stops on its own.
    if (!lead.taskExists) return;
    const reason: AgentRunUserWaitReason | null = lead.pendingApprovalCount > 0
      ? "approval"
      : lead.pendingUserInputCount > 0
        ? "question"
        : currentStageRecord(aggregate).status === "awaiting-sign-off" ? "sign-off" : null;
    let recorded = userWaits.get(agentRun.id);
    if (recorded === undefined) {
      recorded = store.listEventsByKind(agentRun.id, ["user-wait-started", "user-wait-ended"]).at(-1)?.kind === "user-wait-started";
      userWaits.set(agentRun.id, recorded);
    }
    if ((reason !== null) === recorded) return;
    recordEvent(agentRun, reason
      ? { kind: "user-wait-started", idempotencyKey: null, detail: { reason } }
      : { kind: "user-wait-ended", idempotencyKey: null, detail: {} });
    userWaits.set(agentRun.id, reason !== null);
  }

  /**
   * Reads what the run's event wait waits for, while the run waits between
   * turns: the pull request on the watch's poll interval (in the background,
   * see `takePullRequestRead`), the completion feed and the clock on every
   * tick. Records what the read taught the wait (poll state) and leaves the
   * event on the observation for the policy. Expiry and the wake cap are the
   * policy's; past its expiry a wait reads nothing new, except that a time
   * wait whose time has come still wakes the run.
   */
  async function observeRunEventWait(
    aggregate: AgentRunAggregate,
    observation: AgentRunObservation,
    signal: AbortSignal,
  ): Promise<AgentRunAggregate> {
    const { agentRun } = aggregate;
    const record = currentStageRecord(aggregate);
    const wait = currentEventWait(agentRun, record);
    const lead = observation.leadTask;
    if (agentRun.state !== "running" || wait?.status !== "waiting") return aggregate;
    const save = (next: typeof wait) => {
      const latest = requireAggregate(agentRun.id);
      if (latest.agentRun.eventWait?.id !== wait.id || latest.agentRun.updatedAt !== agentRun.updatedAt) return latest;
      // Bookkeeping, not a change of state: the run's updatedAt stays.
      return applyChange({ agentRun: { ...latest.agentRun, eventWait: next }, upserts: [], events: [] });
    };
    const busy = Boolean(lead.activeTurn || lead.pendingApprovalCount || lead.pendingUserInputCount);
    // A turn runs (the user's reply, say): the run is not sitting in its wait
    // right now, and a read taken before that turn would be stale after it.
    if (busy) {
      dropPullRequestRead(agentRun.id);
      if (!wait.waitingSince) return aggregate;
      const { waitingSince: _settled, ...rest } = wait;
      return save(rest);
    }
    // Reaching a time wait's `at` wins over its expiry when both are due.
    const expired = Date.parse(wait.expiresAt) <= now().getTime();
    if (!lead.workspaceAvailable || !lead.identity.ok || record.status !== "running" ||
        wait.wakes >= wait.maxWakes || (expired && wait.kind !== "time")) return aggregate;
    const pullRequestRead = isPullRequestEventWait(wait.kind) ? takePullRequestRead(agentRun, wait) : undefined;
    let completions: TaskCompletionSignal[] | undefined;
    let stalls: DelegatedStallSignal[] | undefined;
    if (planEventWaitRead(wait, now()).completions && deps.listCompletedDelegatedRuns) {
      try {
        completions = (await prepareRunTurn(signal, async () => deps.listCompletedDelegatedRuns!({ workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId })))
          .map((signal) => TaskCompletionSignalSchema.parse(signal));
        stalls = deps.listStalledDelegatedRuns
          ? await prepareRunTurn(signal, async () => deps.listStalledDelegatedRuns!({ workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId }))
          : undefined;
      } catch (error) {
        if (signal.aborted) throw error;
        // A ledger read that fails this tick is no verdict; the wait reads again next tick.
        console.warn("[agent-runs] could not read delegated completions for a wait", error, { agentRunId: agentRun.id });
      }
    }
    const observed = observeEventWait({ wait, now: now(), parentTaskId: agentRun.leadTaskId, pullRequestRead, completions, stalls });
    observation.eventWait = observed.outcome;
    const next = observed.wait.waitingSince ? observed.wait : { ...observed.wait, waitingSince: now().toISOString() };
    const saved = JSON.stringify(next) === JSON.stringify(wait) ? aggregate : save(next);
    noteWaitObserved(saved.agentRun, wait.id);
    return saved;
  }

  /**
   * A helper that cannot take another turn because only the parent's
   * integration turn is left of the team's guard against loops ends there:
   * its parent reads a finished child. A paused parent or a released
   * reservation ends nothing here.
   */
  function stopHelperOutOfTurns(aggregate: AgentRunAggregate): boolean {
    if (store.helperTurnRefusal?.(aggregate.agentRun.id) !== "shared-budget") return false;
    stopAtTurnCap(aggregate, i18n.t("agentRuns:policy.helperTeamDetail"));
    return true;
  }

  function stopAtTurnCap(aggregate: AgentRunAggregate, detail: string) {
    applyChange(applyAgentRunDecision({ aggregate, now: now(), decision: { action: "stop", reason: "turn-cap-reached", detail } }));
  }

  async function markStartFailure(agentRunId: string, detail: string) {
    const aggregate = store.getAggregate(agentRunId);
    if (!aggregate || !isActiveAgentRunState(aggregate.agentRun.state)) return;
    const snapshot = await readSnapshot(aggregate.agentRun);
    // A turn the user began between the tick's read and the start is not a
    // failure; the policy picks the stage up after that turn.
    if (snapshot.activeTurnId) return;
    applyChange(
      applyAgentRunDecision({
        aggregate,
        decision: {
          action: "mark-stuck",
          detail: agentRunTurnStartFailureDetail(detail),
        },
        now: now(),
      }),
    );
    await notify(aggregate.agentRun, `A run turn could not start: ${detail}`);
  }

  async function notify(agentRun: AgentRun, detail: string) {
    try {
      // A retry can fail with identical prose. Deduplicate the recorded event,
      // not the message, which may also include changing provider diagnostics.
      await deps.notifyAgentRunProblem?.({
        agentRun, detail, dedupeKey: `agentRun.turn_failed:${agentRun.id}:${ownEventSequence(agentRun.id)}`,
      });
    } catch (error) {
      console.warn("[agent-runs] failed to notify about a run problem", error, {
        agentRunId: agentRun.id,
      });
    }
  }

  /** How each ended turn ended; it never changes, so each is read once. */
  const turnEndings = new Map<string, "completed" | "stopped" | "failed">();
  function turnEnding(turnId: string) {
    if (!deps.readTurnEnding) return null;
    let ending = turnEndings.get(turnId);
    if (!ending) {
      ending = deps.readTurnEnding(turnId);
      turnEndings.set(turnId, ending);
      if (turnEndings.size > 500) turnEndings.delete(turnEndings.keys().next().value!);
    }
    return ending;
  }

  /** An agent run's route for its next turn; null keeps the agent run's fingerprint. */
  async function routeAgentTurn(agentRun: AgentRun, signal: AbortSignal): Promise<AgentRunTurnRoute | null> {
    if (!deps.routeAgentTurn) return null;
    try {
      // The assignment is the work every turn of the run continues; the
      // classifier reads the task's recent history for continuity.
      return await deps.routeAgentTurn({ agentRun, prompt: `${agentRunTurnAssignment(agentRun)}\n\n${describeAgentRunExecutionContext(requireAggregate(agentRun.id))}`, signal });
    } catch (error) {
      signal.throwIfAborted();
      console.warn("[agent-runs] could not route an agent run turn; using the task's model", error, {
        agentRunId: agentRun.id,
      });
      return null;
    }
  }

  /**
   * Ends an active agent run the user stopped, or whose task stopped running
   * as the agent. True when it ended. The transcript stays as it is.
   */
  function endAgentRunIfLeft(aggregate: AgentRunAggregate, observation: AgentRunObservation): boolean {
    const { agentRun } = aggregate;
    if (!hasAgentOrigin(agentRun)) return false;
    const last = observation.lastEndedTurn;
    const cause = agentRunEndCause({
      taskRunsAsAgent: deps.taskRunsAsAgent?.(agentRun.leadTaskId) ?? true,
      lastEndedTurn: last,
      lastTurnEnding: last?.startedBy === "agentRun" && !last.interrupted ? turnEnding(last.turnId) : null,
      turnActive: Boolean(observation.leadTask.activeTurn),
    });
    if (!cause) return false;
    applyChange(cancelAgentRun({ aggregate, now: now(), endedBy: cause }));
    return true;
  }

  /**
   * Starts one agent run turn. Stage turns carry the stage identity, which mints
   * the reporting grant; a turn a Stave action asked for reports nothing and
   * carries none.
   */
  /**
   * The run's initial context for one of its turns. A question's provenance
   * and the attachments another store keeps (`attachmentSource`) belong to
   * the first turn only: the source is read for that turn and merged into its
   * file and image contexts, and a later turn carries neither.
   */
  function turnInitialContext(agentRun: AgentRun, isContinuation: boolean,
    replyFiles?: AgentRunInitialContext["fileContexts"]): AgentRunInitialContext | undefined {
    const { fullAssignment: _assignment, attachmentSource: source, firstTurnFiles: _pinned, ...rest } = agentRun.initialContext ?? {};
    if (replyFiles?.length) rest.fileContexts = [...(rest.fileContexts ?? []), ...replyFiles];
    if (!agentRun.initialContext && !replyFiles?.length) return undefined;
    if (isContinuation) return rest.questionReply ? { ...rest, questionReply: undefined } : rest;
    if (!source) return rest;
    // i18n-ignore: run diagnostic recorded with the turn that could not start
    if (!deps.resolveAttachmentSource) throw new Error("This host cannot read the attachments this run carries.");
    const read = deps.resolveAttachmentSource({ source, agentRun });
    return { ...rest,
      ...(read.fileContexts?.length ? { fileContexts: [...(rest.fileContexts ?? []), ...read.fileContexts] } : {}),
      ...(read.imageContexts?.length ? { imageContexts: [...(rest.imageContexts ?? []), ...read.imageContexts] } : {}) };
  }

  function pauseForDailyLimit(aggregate: AgentRunAggregate, providerId: AgentRun["fingerprint"]["providerId"]): boolean {
    const detail = deps.dailyUsageLimit?.(providerId);
    if (!detail) return false;
    const change = applyAgentRunDecision({ aggregate, now: now(), decision: { action: "pause", reason: "usage-limit", detail } });
    // A daily pause rechecks local usage on each tick instead of using the subscription reservation.
    change.agentRun.usageLimit = undefined;
    change.agentRun.dailyUsageLimit = true;
    applyChange(change);
    return true;
  }

  async function startAgentRunTurn(
    aggregate: AgentRunAggregate,
    decision: Extract<
      AgentRunDecision,
      { action: "start-stage-turn" | "nudge" | "start-action-turn" }
    >,
    reason: AgentRunTurnReason,
    actionPrompt?: string,
    userReply = false,
    options: {
      beforeDispatch?: () => void;
      requestedTurnId?: string;
      replyFiles?: AgentRunInitialContext["fileContexts"];
      queuedReply?: QueuedReply;
    } = {},
  ) {
    const { beforeDispatch, requestedTurnId, replyFiles, queuedReply } = options;
    const { agentRun } = aggregate;
    const assignment = agentRunTurnAssignment(agentRun);
    const before = currentStageRecord(aggregate);
    // Routed before anything is recorded, so a slow classifier leaves no half-started turn.
    const delegation = delegatedAuthority(agentRun);
    if (delegation) requireDelegatedAssignment(agentRun, delegation);
    if (delegation && !deps.delegatedExecutionCurrent?.(agentRun.id, agentRun.leadTaskId, delegation)) {
      applyChange(cancelAgentRun({ aggregate, now: now() }));
      return;
    }
    const preparedSequence = ownEventSequence(agentRun.id);
    const controller = new AbortController();
    const resources = store.resourceConfig?.(agentRun.id);
    if (resources?.link) {
      const root = store.getAggregate(resources.link.rootRunId);
      if (!root || !isActiveAgentRunState(root.agentRun.state)) { applyChange(cancelAgentRun({ aggregate, now: now() })); return; }
      if (root.agentRun.state !== "running") return;
    }
    const remainingBudget = resources ? store.readResources?.(agentRun.id) : null;
    if (remainingBudget && !resources?.link && remainingBudget.activeHelpers > 0 && remainingBudget.remaining <= remainingBudget.policy.parentReserve) return;
    // The team used its whole guard against loops: the run ends there, as at its own ceiling.
    if (remainingBudget && !resources?.link && remainingBudget.activeHelpers === 0 && remainingBudget.remaining < 1) {
      stopAtTurnCap(aggregate, i18n.t("agentRuns:policy.teamDetail", { value1: remainingBudget.teamTurns }));
      return;
    }
    const resetContinuation = agentRun.usageLimit && agentRun.pauseReason === null &&
      store.listEventsByKind(agentRun.id, ["turn-linked"]).at(-1)?.detail.turnId === agentRun.usageLimit.turnId ? agentRun.usageLimit : null;
    // The continuation runs with the effort the limited turn ran with, not the task's current one.
    const resumeEffort = resetContinuation
      ? usageLimitedTurnEffort(store.listEventsByKind(agentRun.id, ["turn-linked"]), resetContinuation.turnId) : null;
    // After a pool switch the cached observations of the account in use apply, not the frozen one's.
    const observedAccount = resources ? (agentRunPoolAccount(agentRun)?.accountProfileId ?? resources.policy.accountProfileId) : undefined;
    let observed = !resetContinuation && resources && observedAccount ? readAdaptiveObservations(resources.policy.providerId, observedAccount, now().getTime()) : null;
    const catalogModels = observed?.catalog?.catalog.ok && observed.catalog.catalog.models.length ? observed.catalog.catalog.models : null;
    // A cached catalog can reject a proposal; it never silently replaces a pinned/current model.
    let adaptive = !resetContinuation && resources ? selectAdaptiveRoute(resources.policy, aggregate, store.listEventsByKind(agentRun.id, ["resource-request", "resource-decision", "turn-linked"]), catalogModels) : null;
    preparationControllers.set(agentRun.id, controller);
    let reviewBaseline: StageFacts["reviewBaseline"];
    let routed: AgentRunTurnRoute | null, startHeadSha = before.startHeadSha;
    let dispatchQuota = observed?.quota?.snapshot ?? null;
    let gatewayCredentials: import("../../provider-accounts/gateway-runtime").GatewayCredentials | undefined;
    try {
      // A missing/expired cache is not evidence that this account can start work.
      // Refresh once at the dispatch boundary, scoped to the Run's captured account.
      if (!resetContinuation && resources && !observed?.quota && deps.readAccountUsage) {
        dispatchQuota = await prepareRunTurn(controller.signal, () => deps.readAccountUsage!({
          fingerprint: agentRun.fingerprint, accounts: runAccountOptions(agentRun, resources), workspaceId: agentRun.workspaceId,
        }).catch(() => null));
        if (observedAccount) observed = readAdaptiveObservations(resources.policy.providerId, observedAccount, now().getTime());
      }
      const initialDecision = !actionPrompt && !agentRun.turnCount ? delegation?.initialDecision : undefined;
      // A model pinned in the composer is not classified again: nothing automatic may replace it.
      const constrained = !resetContinuation && !initialDecision && !adaptive?.composerPin?.model && (resources || delegation) && deps.routeConstrainedTurn ? await prepareRunTurn(controller.signal, () => deps.routeConstrainedTurn!({
        workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, providerId: agentRun.fingerprint.providerId as "codex" | "claude-code",
        prompt: actionPrompt ?? assignment, model: adaptive?.model ?? agentRun.fingerprint.model,
        effort: adaptive?.effort ?? delegation?.effort, modelPinned: resources?.policy.modelLocked ?? delegation?.modelPinned,
        effortPinned: resources?.policy.effortLocked ?? delegation?.effortPinned, accounts: runAccountOptions(agentRun, resources),
        autoRouting: resources?.policy.autoRouting,
        allowedModels: resources?.policy.allowedModels ?? delegation?.allowedModels,
      }, controller.signal)) : null;
      if (adaptive && constrained?.route === "auto" && resources) adaptive = selectAdaptiveRoute(resources.policy, aggregate,
        store.listEventsByKind(agentRun.id, ["resource-request", "resource-decision", "turn-linked"]), catalogModels,
        { model: constrained.fingerprint.model, effort: constrained.runtimeOptions.codexReasoningEffort ?? constrained.runtimeOptions.claudeEffort, rationale: constrained.rationale,
          ...(!delegation && !resources.link && constrained.minimumTier ? { minimumTier: constrained.minimumTier } : {}) });
      routed = resetContinuation ? { fingerprint: resetContinuation.fingerprint, runtimeOptions: { ...resumeEffort }, route: "agent-model", rationale: "Resume on the usage-limited turn's account and model.", selection: null } : adaptive ? {
        fingerprint: { providerId: resources!.policy.providerId, model: adaptive.model }, runtimeOptions: adaptive.runtimeOptions,
        route: "adaptive", rationale: String(adaptive.decision?.reason ?? "Frozen Balanced route; no unsupported escalation."),
        selection: { version: 1, source: "adaptive", previous: agentRun.fingerprint,
          selected: { providerId: resources!.policy.providerId, model: adaptive.model }, requestedEffort: adaptive.effort,
          effortSource: "adaptive", inputs: { quota: observed?.quota ? "cached" : "not-provided", catalog: catalogModels ? "cached" : "frozen", availability: observed?.quota || observed?.catalog ? "cached" : "not-provided" } },
      } : constrained ?? (initialDecision ? { fingerprint: agentRun.fingerprint, runtimeOptions: buildDelegatedTaskRuntimeOptions({ providerId: agentRun.fingerprint.providerId, model: agentRun.fingerprint.model, effort: delegation?.effort, permissionPolicy: delegation?.permissionPolicy }), route: "auto", rationale: "Admitted Decision route.", selection: null } : null) ?? await prepareRunTurn(controller.signal, () => !delegation && hasAgentOrigin(agentRun)
        ? withRequestAccountScope(runAccountOptions(agentRun, resources), () => routeAgentTurn(agentRun, controller.signal)) : Promise.resolve(null));
      if (routed && constrained?.decision) routed.decision = constrained.decision;
      if (routed && initialDecision) routed.decision = { routing: initialDecision, providerId: initialDecision.providerId === "codex" || initialDecision.providerId === "claude-code" ? initialDecision.providerId : null, model: initialDecision.model, selectionReason: "explicit", degraded: initialDecision.fallback, attempts: [] };
      if (!resetContinuation && deps.prepareGatewayCredentials) gatewayCredentials = await prepareRunTurn(controller.signal, () =>
        deps.prepareGatewayCredentials!({ accounts: runAccountOptions(agentRun, resources), signal: controller.signal }));
      if (!startHeadSha) startHeadSha = await prepareRunTurn(controller.signal, async () => {
        const cwd = await deps.resolveWorkspacePath(agentRun.workspaceId);
        const head = cwd ? await deps.readHeadSha(cwd).catch(() => null) : null;
        const stage = agentRun.workflow.stages[agentRun.currentStageIndex];
        if (cwd && head && !before.startedAt && before.attempt === 1 && deps.readReviewBaseline &&
            (skippableWorkReviewStage(agentRun)?.useWorkReviewAssessment || (stage?.kind === "ai" && stage.skipIfReviewPassed))) {
          reviewBaseline = await deps.readReviewBaseline(cwd, head).catch(() => null);
        }
        return head;
      });
      const snapshot = await prepareRunTurn(controller.signal, () => readSnapshot(agentRun));
      beforeDispatch?.();
      if (!snapshot.exists || snapshot.archived || snapshot.activeTurnId || snapshot.pendingApprovalCount || snapshot.pendingUserInputCount) return;
      controller.signal.throwIfAborted();
    } catch (error) {
      if (controller.signal.aborted) return;
      throw error;
    } finally {
      if (preparationControllers.get(agentRun.id) === controller) preparationControllers.delete(agentRun.id);
    }
    const latest = requireAggregate(agentRun.id);
    // Preparation is read-only: a changed run/attempt cannot authorize its old result.
    if (ownEventSequence(agentRun.id) !== preparedSequence ||
        latest.agentRun.state !== "running" || latest.agentRun.updatedAt !== agentRun.updatedAt ||
        latest.agentRun.turnCount !== agentRun.turnCount ||
        currentStageRecord(latest).attempt !== before.attempt || currentStageRecord(latest).stageId !== before.stageId) return;
    // The root runs on its own queue, so it may pause or end while its helper prepares: the helper then starts nothing now.
    if (resources?.link && store.getAggregate(resources.link.rootRunId)?.agentRun.state !== "running") return;
    const providerId = routed?.fingerprint.providerId ?? agentRun.fingerprint.providerId;
    if (queuedReply ? deps.dailyUsageLimit?.(providerId) : pauseForDailyLimit(aggregate, providerId)) return "daily-limit";
    const change = applyAgentRunDecision({ aggregate, decision, now: now() });
    if (delegation && !deps.delegatedExecutionCurrent?.(agentRun.id, agentRun.leadTaskId, delegation)) {
      applyChange(cancelAgentRun({ aggregate, now: now() }));
      return;
    }
    // The user may release the agent while the awaits above run; an agent run
    // then ends here instead of starting one more stage turn as plain chat.
    if (hasAgentOrigin(agentRun) && deps.taskRunsAsAgent && !deps.taskRunsAsAgent(agentRun.leadTaskId)) {
      applyChange(cancelAgentRun({ aggregate, now: now(), endedBy: "released" }));
      return;
    }
    const turnKey = buildAgentRunTurnKey({
      agentRunId: agentRun.id,
      stageId: before.stageId,
      attempt: before.attempt,
      turn: change.agentRun.turnCount,
    });
    const availability = resources && dispatchQuota ? resolveAccountUsageBlock({
      providerId: resources.policy.providerId, model: adaptive?.model, snapshot: dispatchQuota, now: now().getTime(),
    }) === null : undefined;
    if (adaptive && !supportsAdaptiveEffort(resources!.policy.providerId, adaptive.model, adaptive.effort, catalogModels)) {
      await markStartFailure(agentRun.id, "The cached model catalog does not support this Run's effort. Refresh it and retry; pinned settings cannot be changed silently."); return;
    }
    if (availability === false && resources) {
      const fingerprint = routed?.fingerprint ?? agentRun.fingerprint;
      const quota = observeUsageLimitQuota(fingerprint, dispatchQuota, now());
      applyChange(applyAgentRunDecision({ aggregate, now: now(), decision: { action: "pause", reason: "usage-limit", detail: "",
        usageLimit: { turnId: `quota:${before.stageId}:${before.attempt}:${agentRun.turnCount}`, fingerprint,
          accountProfileId: observedAccount!, resetsAt: quota.resetsAt ?? null,
          resumeAt: resolveAgentRunUsageLimitResumeAt(quota.resetsAt ?? null, now()) ?? resolveUsageLimitRetryAt(now()) } } }));
      return;
    }
    if (observed?.catalog?.catalog.ok === false || (adaptive && catalogModels && !catalogModels.some((entry) => entry.model === adaptive.model))) {
      await markStartFailure(agentRun.id, "Cached account observations report this provider unavailable. Refresh it and retry; this Run cannot switch providers."); return;
    }
    const browserRequested = agentRunBrowserRequested({ assignment, delegated: !!delegation,
      events: store.listEventsByKind(agentRun.id, ["turn-linked"]) });
    const resumedDelegatedEffort = AgentResourceRequestObjectSchema.shape.effort.safeParse(resumeEffort?.claudeEffort ?? resumeEffort?.codexReasoningEffort).data;
    const runtimeOptions: ProviderRuntimeOptions = { ...(delegation ? buildDelegatedTaskRuntimeOptions({
        providerId: agentRun.fingerprint.providerId, model: routed?.fingerprint.model ?? agentRun.fingerprint.model,
        effort: AgentResourceRequestObjectSchema.shape.effort.parse(adaptive?.runtimeOptions.claudeEffort ?? adaptive?.runtimeOptions.codexReasoningEffort ?? resumedDelegatedEffort ?? delegation.effort), permissionPolicy: delegation.permissionPolicy,
      }) : {
        ...runPermissionOptions(agentRun, routed?.fingerprint.providerId ?? agentRun.fingerprint.providerId),
        ...routed?.runtimeOptions,
        ...(browserRequested ? { providerBrowserAlwaysOn: true } : {}),
      }), ...runAccountOptions(agentRun, resources), ...(resetContinuation ? usageLimitAccounts(resetContinuation.fingerprint, resetContinuation.accountProfileId, {}) : {}) };
    const effort = turnEffortOf(runtimeOptions);
    // Persist the exact turn ID with the reply's start before dispatch. The prompt row
    // proves delivery if the transaction linking that turn fails or the host stops.
    const replyTurnId = queuedReply ? crypto.randomUUID() : undefined;
    const hasReplyPrompt = () => replyTurnId && deps.hasTaskUserTurn?.({
      workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, turnId: replyTurnId,
    });
    const routeSelection = AgentRunRouteSelectionSchema.safeParse(routed?.selection);
    // The turn count, the stage record and the keyed `turn-started` event are
    // written together, before the turn exists.
    const startChange: AgentRunChange = {
      ...change,
      upserts: change.upserts.map((record) =>
        record.stageId === before.stageId && record.attempt === before.attempt
          ? {
              ...record, startHeadSha,
              ...(reviewBaseline !== undefined ? { facts: { ...(record.facts ?? EMPTY_STAGE_FACTS), reviewBaseline } } : {}),
              ...(userReply ? { report: null, nudged: false } : {}),
            }
          : record,
      ),
      events: [
        ...change.events,
        {
          kind: "turn-started",
          idempotencyKey: turnKey,
          detail: {
            stageId: before.stageId,
            attempt: before.attempt,
            reason,
            ...(queuedReply ? { replyKey: queuedReply.key, turnId: replyTurnId, browserRequested,
              ...(Object.keys(effort).length ? { effort } : {}) } : {}),
            fingerprint: routed?.fingerprint ?? agentRun.fingerprint,
            accountProfileId: resetContinuation?.accountProfileId ?? selectedProviderAccount(routed?.fingerprint.providerId ?? agentRun.fingerprint.providerId, runAccountOptions(agentRun, resources)),
            ...(routed
              ? { route: routed.route, model: formatAgentRunFingerprint(routed.fingerprint), rationale: routed.rationale.slice(0, 300) }
              : {}),
            ...(observed ? { resourceObservations: { accountProfileId: resources!.policy.accountProfileId,
              quotaObservedAt: observed.quota?.metadata.observedAt ?? null, quotaSource: observed.quota?.metadata.source ?? null,
              catalogObservedAt: observed.catalog?.observedAt ?? null } } : {}),
            ...(routeSelection.success ? { routeSelection: routeSelection.data } : {}),
            ...(routed?.decision?.routing ? { routingDecision: routed.decision.routing } : {}),
          },
        },
      ],
    };
    const recordStart = () => {
      if (resources && !store.consumeResourceTurn?.(agentRun.id, turnKey, now())) return null;
      if (adaptive?.decision) recordEvent(agentRun, { kind: "resource-decision", idempotencyKey: `${agentRun.id}:resource-decision:${adaptive.requestSequence ?? `auto:${agentRun.turnCount}`}`, detail: adaptive.decision });
      return applyChange(startChange);
    };
    const guardedReply = Boolean(beforeDispatch || replyFiles?.length);
    const budgetUnavailable = "The shared turn budget is unavailable. Wait for helpers to finish or stop one, or start a new Run.";
    // Guarded replies prepare their context without touching the run. Charge the turn
    // only at prompt persistence, after both the task gate and the delivery guard.
    const started = guardedReply ? { agentRun: startChange.agentRun, stages: [
      ...aggregate.stages.filter((record) => !startChange.upserts.some((next) => stageKey(next) === stageKey(record))),
      ...startChange.upserts,
    ] } : recordStart();
    if (!started) {
      if (resources?.link && stopHelperOutOfTurns(aggregate)) return;
      await markStartFailure(agentRun.id, budgetUnavailable);
      return;
    }
    let startRecorded = !guardedReply;
    const identity = { agentRunId: agentRun.id, stageId: before.stageId, attempt: before.attempt };
    // The wait as it stood before this turn: a wake or an expired wait is gone from `started`.
    const priorWait = currentEventWait(agentRun, before);
    const wake = decision.action === "start-stage-turn" ? decision.wake : undefined;
    const prompt =
      actionPrompt ??
      (reason === "nudge"
        ? buildStageNudgePrompt(started)
        : wake
          ? buildEventWakePrompt(started, wake)
          : reason === "resume-after-wait-expired" && priorWait
            ? buildWaitExpiredPrompt(started, priorWait)
            : compileAgentRunStagePrompt(started, deps.agentNames?.()));
    // Starting attempts spend turns before dispatch, even when no user row
    // lands. Only a linked prior turn makes this a continuation.
    const isContinuation = store.listEventsByKind(agentRun.id, ["turn-linked"])
      .some((event) => typeof event.detail.turnId === "string");
    let dispatched = false;
    try {
      const pinned = agentRun.initialContext?.firstTurnFiles;
      const initialFiles = pinned && !requestedTurnId && !(deps.hasTaskUserTurn?.({
        workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, turnId: pinned.turnId,
      }) ?? isContinuation) ? pinned : undefined;
      const turnId = replyTurnId ?? requestedTurnId ?? initialFiles?.turnId;
      const hostPromptInstructions = [
        buildAgentRunHostPromptInstructions(started, reason),
        ...(resources ? [buildTeamLimitsInstructions(resources.policy, true)] : []),
      ].join("\n\n");
      const turn = await deps.runSupervisedTurn({
        ...(turnId ? { turnId } : {}),
        ...(resetContinuation || deps.prepareGatewayCredentials ? { gatewayCredentials: gatewayCredentials ?? {} } : {}),
        workspaceId: agentRun.workspaceId,
        taskId: agentRun.leadTaskId,
        ...(delegation ? { parentTaskId: delegation.parentTaskId } : {}),
        prompt,
        // Read here, inside the turn's start: attachments that cannot be read fail this turn's start.
        initialContext: turnInitialContext(agentRun, isContinuation, replyFiles ?? initialFiles?.files),
        ...(guardedReply ? { beforePromptPersist: () => {
          beforeDispatch?.();
          if (!recordStart()) refuse(budgetUnavailable);
          startRecorded = true;
        } } : {}),
        fingerprint: routed?.fingerprint ?? agentRun.fingerprint,
        runtimeOptions,
        hostPromptInstructions,
        retrievedContextParts: [buildAgentRunTurnContextPart({ aggregate: started, reason }), ...(resources ? [teamLimitsContextPart(resources.policy, store.readResources?.(agentRun.id) ?? null, turnKey,
          readTeamProviderUsage({ accounts: runAccountOptions(agentRun, resources), now: now().getTime(),
            ...(observedAccount ? { runAccount: { providerId: resources.policy.providerId, accountProfileId: observedAccount } } : {}) }))] : [])],
        ...(actionPrompt === undefined || userReply || reason === "repair-checks" ? { agentRunStage: identity } : {}),
        ...(reason === "resume-after-account-switch" ? { freshSession: true } : {}),
        ...(hasAgentOrigin(agentRun)
          ? { agentRunPrompt: {
              agentRunId: agentRun.id,
              assignment: extractRunAssignment(prompt, assignment),
              stageIndex: started.agentRun.currentStageIndex,
              isContinuation,
              stageId: identity.stageId,
            } }
          : {}),
      });
      dispatched = true;
      turnIdsFor(agentRun.id).add(turn.turnId);
      userTurnIntents.delete(agentRun.id);
      // The effort is kept so a turn a usage limit ends resumes with it.
      const linked: AgentRunEventDraft = {
        kind: "turn-linked",
        idempotencyKey: buildAgentRunTurnOutcomeKey(turnKey, "linked"),
        detail: { ...identity, turnId: turn.turnId, browserRequested, ...(Object.keys(effort).length ? { effort } : {}) },
      };
      if (queuedReply) recordQueuedReplyDelivery(started.agentRun, queuedReply, linked);
      else recordEvent(started.agentRun, linked);
    } catch (error) {
      if (!startRecorded || queuedReply && (dispatched || hasReplyPrompt())) throw error;
      const detail = describeError(error, "The provider did not start the turn.");
      recordEvent(started.agentRun, {
        kind: "turn-failed",
        idempotencyKey: buildAgentRunTurnOutcomeKey(turnKey, "failed"),
        detail: { ...identity, detail: detail.slice(0, 500) },
      });
      await markStartFailure(agentRun.id, detail);
    }
  }

  /** Starts the turn the current action asked for; the action resumes after it. */
  async function startActionTurn(
    aggregate: AgentRunAggregate,
    decision: Extract<AgentRunDecision, { action: "start-action-turn" }>,
  ) {
    const key = stageKey(currentStageRecord(aggregate));
    const requested = actionOutcomes.get(key);
    if (requested?.status !== "needs-turn") return;
    // Consumed here, so the finished turn leads back to the action instead of
    // asking for another turn.
    actionOutcomes.set(key, { status: "in-progress" });
    await startAgentRunTurn(aggregate, decision, requested.reason, buildChecksRepairPrompt(aggregate, requested.prompt));
  }

  async function executeAction(
    aggregate: AgentRunAggregate,
    decision: AgentRunDecision,
  ): Promise<ActionOutcome> {
    const delegation = delegatedAuthority(aggregate.agentRun);
    if (delegation) {
      requireDelegatedAssignment(aggregate.agentRun, delegation);
      if (!deps.delegatedExecutionCurrent?.(aggregate.agentRun.id, aggregate.agentRun.leadTaskId, delegation)) {
        applyChange(cancelAgentRun({ aggregate, now: now() }));
        return { status: "in-progress" };
      }
    }
    const change = applyAgentRunDecision({ aggregate, decision, now: now() });
    const current = hasEffect(change, aggregate) ? applyChange(change) : aggregate;
    const record = currentStageRecord(current);
    const stage = workflowStageAt(current.agentRun, current.agentRun.currentStageIndex);
    if (deps.taskAgent?.(current.agentRun.leadTaskId)?.permission === "read-only" ||
        delegation && isReadOnlyDelegationPolicy(delegation.permissionPolicy.providerId, delegation.permissionPolicy)) {
      const denied: ActionOutcome = { status: "failed", detail: "This Agent is read-only and cannot execute host action stages. Use an AI stage within its permission policy." };
      actionOutcomes.set(stageKey(record), denied);
      return denied;
    }
    // The action records its own events, such as the checks it observed.
    const lastSequence = () => store.listRecentEvents(current.agentRun.id, 1).at(-1)?.sequence ?? 0;
    const sequenceBefore = lastSequence();
    let owned = actionControllers.get(current.agentRun.id);
    if (!owned || owned.key !== stageKey(record)) {
      owned?.controller.abort();
      owned = { key: stageKey(record), controller: new AbortController() };
      actionControllers.set(current.agentRun.id, owned);
    }
    const verifyWorkspace = stage.kind === "action" && stage.action.type !== "run-script" && hasInheritedWorkspaceChecks(current) ? async () => {
      const cwd = await deps.resolveWorkspacePath(current.agentRun.workspaceId).catch(() => null);
      const workspaceRevision = cwd && deps.readWorkspaceRevision
        ? await deps.readWorkspaceRevision(cwd).catch(() => ({ status: "unknown" as const, reason: "unavailable" as const }))
        : { status: "unknown" as const, reason: "unavailable" as const };
      return unmetInheritedWorkspaceChecks(current, { ...record, facts: { ...(record.facts ?? EMPTY_STAGE_FACTS), workspaceRevision } })
        ? i18n.t("agentRuns:policy.publicationNeedsCurrentCheck") : null;
    } : undefined;
    // Polling remote state does not consume workspace evidence. Publication
    // callbacks and successful action completion still verify the current work.
    const verificationProblem = stage.kind === "action" && stage.action.type === "open-draft-pr" ? await verifyWorkspace?.() : null;
    if (verificationProblem) {
      const failed: ActionOutcome = { status: "failed", detail: i18n.t("agentRuns:policy.actionNeedsCurrentCheck") };
      actionOutcomes.set(stageKey(record), failed);
      return failed;
    }
    if (owned.controller.signal.aborted) {
      const interrupted: ActionOutcome = { status: "failed", detail: "The action was interrupted. Inspect any side effects before retrying the stage." };
      actionOutcomes.set(stageKey(record), interrupted);
      return interrupted;
    }
    let outcome: ActionOutcome = deps.performAction
      ? await deps.performAction({ aggregate: current, signal: owned.controller.signal, verifyWorkspace }).catch((error: unknown) => ({
          status: "failed" as const,
          detail: describeError(error, "The Stave action failed."),
        }))
      : {
          status: "failed",
          detail: `This version of Stave cannot run the "${stage.title}" action yet. Skip the stage or cancel the run.`,
        };
    if (owned.controller.signal.aborted) outcome = { status: "failed", detail: "The action was interrupted. Inspect any side effects before retrying the stage." };
    actionOutcomes.set(stageKey(record), outcome);
    if (lastSequence() !== sequenceBefore) emit(current.agentRun);
    if (outcome.status === "succeeded") {
      const cwd = await deps.resolveWorkspacePath(current.agentRun.workspaceId);
      const workspaceRevision = cwd && deps.readWorkspaceRevision ? await deps.readWorkspaceRevision(cwd) : { status: "unknown" as const, reason: "unavailable" as const };
      if (owned.controller.signal.aborted) {
        const interrupted: ActionOutcome = { status: "failed", detail: "The action was interrupted. Inspect any side effects before retrying the stage." };
        actionOutcomes.set(stageKey(record), interrupted);
        return interrupted;
      }
      // The report reads the result from the stage's facts, as verified evidence.
      applyChange({
        agentRun: current.agentRun,
        upserts: [
          { ...record, facts: { ...(record.facts ?? EMPTY_STAGE_FACTS), action: outcome.result, workspaceRevision } },
        ],
        events: [],
      });
    }
    return outcome;
  }

  /** Runs the policy for one agent run until it idles or starts a turn. */
  async function evaluate(agentRunId: string) {
    if (pendingInterruptions.has(agentRunId)) return;
    const controller = new AbortController();
    evaluationControllers.set(agentRunId, controller);
    try {
      await evaluateUntilIdle(agentRunId, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (evaluationControllers.get(agentRunId) === controller) evaluationControllers.delete(agentRunId);
    }
  }

  async function evaluateUntilIdle(agentRunId: string, signal: AbortSignal) {
    let aggregate = store.getAggregate(agentRunId);
    if (aggregate) reconcileQueuedReplyDeliveries(aggregate.agentRun);
    for (
      let step = 0;
      aggregate && isActiveAgentRunState(aggregate.agentRun.state) && step < MAX_DECISIONS_PER_EVALUATION;
      step += 1
    ) {
      signal.throwIfAborted();
      if (deps.hasPendingControl?.(aggregate.agentRun.leadTaskId)) return;
      const { observation, turns } = await observe(aggregate, signal);
      signal.throwIfAborted();
      observeUserWait(aggregate, observation);
      const { agentRun } = aggregate;
      if (agentRun.state === "paused" && agentRun.pauseReason === "usage-limit" && agentRun.dailyUsageLimit && deps.dailyUsageLimit) {
        observation.dailyUsageLimitCleared = deps.dailyUsageLimit(agentRun.fingerprint.providerId) === null;
      }
      const waiting = agentRun.usageLimit;
      const limited = observation.lastEndedTurn?.usageLimited;
      const due = aggregate.agentRun.state === "paused" && aggregate.agentRun.pauseReason === "usage-limit" &&
        waiting && Date.parse(waiting.resumeAt ?? resolveUsageLimitRetryAt(new Date(aggregate.agentRun.updatedAt))) <= now().getTime();
      // The policy keeps a reservation idle while the task's runtime drifted;
      // reading usage then would repeat a forced read on every tick.
      const leadFingerprint = observation.leadTask.fingerprint;
      const runtimeDrifted = aggregate.agentRun.origin !== "agent" && Boolean(leadFingerprint) &&
        !agentRunFingerprintsMatch(aggregate.agentRun.fingerprint, leadFingerprint!);
      // A due reservation is read whatever the lead task is doing, as the policy
      // resumes it then; a new limit is read once the task is between turns.
      const betweenTurns = !observation.leadTask.activeTurn && !observation.leadTask.pendingApprovalCount && !observation.leadTask.pendingUserInputCount;
      if (deps.readAccountUsage && observation.leadTask.workspaceAvailable && observation.leadTask.identity.ok && !runtimeDrifted &&
          (due || (betweenTurns && aggregate.agentRun.state === "running" && limited && waiting?.turnId !== observation.lastEndedTurn?.turnId))) {
        const runtime = due ? waiting! : limited!;
        const baseAccounts = runAccountOptions(aggregate.agentRun, store.resourceConfig?.(agentRunId));
        // Pool off (or not applicable): only the limited account, exactly as before.
        const pool = accountPoolReadOrder({ agentRun: aggregate.agentRun, providerId: runtime.fingerprint.providerId,
          limitedAccountId: runtime.accountProfileId, due: Boolean(due), subscriptionAccountIds: subscriptionAccountIds(runtime.fingerprint.providerId) });
        const workspaceId = aggregate.agentRun.workspaceId;
        const controller = new AbortController();
        preparationControllers.set(agentRunId, controller);
        const usage: PoolAccountUsage[] = [];
        try {
          // Official usage signals only, one account at a time, until one has usage left.
          for (const accountProfileId of pool ?? [runtime.accountProfileId]) {
            const snapshot = await prepareRunTurn(controller.signal, () => deps.readAccountUsage!({ fingerprint: runtime.fingerprint,
              accounts: usageLimitAccounts(runtime.fingerprint, accountProfileId, baseAccounts), workspaceId }).catch(() => null));
            controller.signal.throwIfAborted();
            const quota = observeUsageLimitQuota(runtime.fingerprint, snapshot, now());
            usage.push({ accountProfileId, ...quota });
            if (quota.status === "headroom" && (due || accountProfileId !== runtime.accountProfileId)) break;
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          throw error;
        } finally {
          if (preparationControllers.get(agentRunId) === controller) preparationControllers.delete(agentRunId);
        }
        const own = usage.find((entry) => entry.accountProfileId === runtime.accountProfileId);
        // Pool off: the policy tells an unreadable read from one without a reset, at the limit and at a due resume.
        if (pool) observation.accountPoolUsage = usage;
        else observation.usageLimitResume = own;
        if (!due && limited && own?.resetsAt) limited.resetsAt = own.resetsAt;
      }
      // Facts first, so a run that ends here keeps its last turn's plan and evidence.
      aggregate = await refreshFacts(aggregate, observation, turns, signal);
      signal.throwIfAborted();
      if (endAgentRunIfLeft(aggregate, observation)) return;
      aggregate = await observeRunEventWait(aggregate, observation, signal);
      signal.throwIfAborted();
      // A queued reply goes first: it is the guidance the next turn was waiting for.
      if (await deliverQueuedReply(aggregate)) return;
      signal.throwIfAborted();
      // A silent turn of the run's own is nudged, restarted or handed to a person here: the policy idles while a turn runs.
      if (await stallWatchdog.watch(aggregate, observation)) return;
      signal.throwIfAborted();
      const decision = decideAgentRunAction({ aggregate, observation, now: now() });
      if (decision.action === "complete-stage" && !store.resourceConfig?.(agentRunId)?.link && store.resourceConfig?.(agentRunId)) {
        if ((store.readResources?.(agentRunId)?.activeHelpers ?? 0) > 0) return;
        const record = currentStageRecord(aggregate);
        const events = store.listEventsByKind(agentRunId, ["resource-budget", "report"]);
        const lastRelease = events.filter((event) => event.kind === "resource-budget" && event.detail.operation === "release").at(-1)?.sequence ?? 0;
        const lastReport = events.filter((event) => event.kind === "report" && event.detail.stageId === record.stageId && event.detail.attempt === record.attempt && event.detail.outcome === "complete").at(-1)?.sequence ?? 0;
        if (lastRelease > lastReport && workflowStageAt(aggregate.agentRun, aggregate.agentRun.currentStageIndex).kind === "ai") {
          const capped = runawayTurnStop(aggregate.agentRun);
          if (capped) { applyChange(applyAgentRunDecision({ aggregate, decision: capped, now: now() })); return; }
          await startAgentRunTurn(aggregate, { action: "start-stage-turn", stageIndex: aggregate.agentRun.currentStageIndex, attempt: record.attempt, reason: "stage-start" },
            "stage-start", `${compileAgentRunStagePrompt(aggregate, deps.agentNames?.())}\nIntegrate the final helper outcomes, verify the complete assignment, then report this stage again. An earlier report predates those helper outcomes.`, true);
          return;
        }
      }
      if (["start-stage-turn", "nudge", "start-action-turn", "execute-action", "request-sign-off"].includes(decision.action) &&
          pauseForDailyLimit(aggregate, aggregate.agentRun.fingerprint.providerId)) return;
      switch (decision.action) {
        case "idle":
        case "wait":
          return;
        case "start-stage-turn":
          await startAgentRunTurn(aggregate, decision, decision.reason);
          return;
        case "nudge":
          await startAgentRunTurn(aggregate, decision, "nudge");
          return;
        case "start-action-turn":
          await startActionTurn(aggregate, decision);
          return;
        case "execute-action": {
          // An action still underway changes nothing until the next tick.
          const outcome = await executeAction(aggregate, decision);
          signal.throwIfAborted();
          if (outcome.status === "in-progress") return;
          break;
        }
        case "switch-account": {
          // The event carries the accounts' names, so the timeline and report keep them after a rename or removal.
          const names = deps.listSubscriptionAccounts?.(decision.usageLimit.fingerprint.providerId) ?? [];
          const nameOf = (id: string) => names.find((account) => account.id === id)?.label;
          const change = applyAgentRunDecision({ aggregate, decision, now: now() });
          applyChange({ ...change, events: change.events.map((event) => event.kind !== "account-switched" ? event : { ...event, detail: {
            ...event.detail, ...(nameOf(decision.from) ? { fromLabel: nameOf(decision.from) } : {}), ...(nameOf(decision.to) ? { toLabel: nameOf(decision.to) } : {}) } }) });
          break;
        }
        case "stop":
        case "pause":
        case "resume":
        case "block":
        case "request-sign-off":
        case "mark-stuck":
        case "complete-stage": {
          const change = applyAgentRunDecision({ aggregate, decision, now: now() });
          if (hasEffect(change, aggregate)) applyChange(change);
          break;
        }
        default:
          decision satisfies never;
          return;
      }
      aggregate = store.getAggregate(agentRunId);
    }
  }

  /**
   * Releases reservations whose exact persisted execution ended; missing
   * evidence retains capacity. A helper still active is ended on its own
   * queue (`endHelper`), so this never waits on any run.
   */
  function recoverResourceReservations(): Promise<void>[] {
    if (!deps.resourceExecutionLive) return [];
    const recoveries: Promise<void>[] = [];
    for (const root of store.listActiveAgentRuns()) {
      try {
        const config = store.resourceConfig?.(root.id);
        if (!config || config.link) continue;
        for (const row of store.readResources?.(root.id)?.reservations ?? []) {
          if (!row.released && !deps.resourceExecutionLive(row.childRunId, row.executionId))
            recoveries.push(endHelper(root.id, row, "execution-ended"));
        }
      } catch (error) {
        console.error("[agent-runs] resource recovery failed", { agentRunId: root.id, detail: describeError(error, "Invalid resource state") });
      }
    }
    return recoveries;
  }

  /**
   * Queues one evaluation of a run on its own queue, or shares the one already
   * waiting there. An evaluation that has started does not absorb a later
   * request: the run may have changed since it read. Never rejects.
   */
  function requestEvaluation(agentRunId: string): Promise<void> {
    const queued = queuedEvaluations.get(agentRunId);
    if (queued) return queued;
    const generation = stopGeneration;
    const evaluation: Promise<void> = enqueueRun(agentRunId, async () => {
      if (queuedEvaluations.get(agentRunId) === evaluation) queuedEvaluations.delete(agentRunId);
      if (generation !== stopGeneration) return;
      try {
        await evaluate(agentRunId);
      } catch (error) {
        console.error("[agent-runs] run evaluation failed", error, { agentRunId });
      }
    });
    queuedEvaluations.set(agentRunId, evaluation);
    return evaluation;
  }

  /** Every active run is evaluated on its own queue; one slow run delays only itself. */
  function requestTick(): Promise<void> {
    try {
      const recoveries = recoverResourceReservations();
      const evaluations = store.listActiveAgentRuns().map((agentRun) => requestEvaluation(agentRun.id));
      return Promise.all([...recoveries, ...evaluations]).then(() => undefined);
    } catch (error) {
      console.error("[agent-runs] tick failed", error);
      return Promise.resolve();
    }
  }

  async function whenIdle() {
    for (;;) {
      const out = [...pullRequestReads.values()].filter((read) => !read.result).map((read) => read.done);
      if (out.length > 0) {
        await Promise.all(out);
        continue;
      }
      // A landed read has asked for its tick; wait for it and every queued operation, then for any read it started.
      await queues.drain();
      if (![...pullRequestReads.values()].some((read) => !read.result)) return;
    }
  }

  const INTERRUPTED_START = "Stave stopped before this stage's turn started.";

  /**
   * Closes the agent run turn a stopped host left open and records it as
   * interrupted, so the stage resumes instead of spending its reminder; then
   * settles every start that never reached a turn. Returns those starts.
   */
  function closeInterruptedTurns(agentRun: AgentRun): AgentRunEvent[] {
    const events = store.listEventsByKind(agentRun.id, ["turn-started", "turn-linked", "turn-failed"]);
    const settled = new Set(
      events.flatMap((event) =>
        event.kind !== "turn-started" && event.idempotencyKey ? [event.idempotencyKey] : [],
      ),
    );
    const latestLinked = events.filter((event) => event.kind === "turn-linked").at(-1);
    const turnId = latestLinked?.detail.turnId;
    if (typeof turnId === "string" && !deps.isQueuedTurn?.(turnId) && deps.completeInterruptedTurn(turnId) && latestLinked?.idempotencyKey) {
      const turnKey = latestLinked.idempotencyKey.replace(/:linked$/, "");
      recordEvent(agentRun, {
        kind: "turn-interrupted",
        idempotencyKey: buildAgentRunTurnOutcomeKey(turnKey, "interrupted"),
        detail: { stageId: latestLinked.detail.stageId, attempt: latestLinked.detail.attempt, turnId },
      });
      interruptedTurnIds.get(agentRun.id)?.add(turnId);
    }
    const orphans = events.filter(
      (event) =>
        event.kind === "turn-started" &&
        event.idempotencyKey &&
        !settled.has(buildAgentRunTurnOutcomeKey(event.idempotencyKey, "linked")) &&
        !settled.has(buildAgentRunTurnOutcomeKey(event.idempotencyKey, "failed")),
    );
    for (const orphan of orphans) {
      recordEvent(agentRun, {
        kind: "turn-failed",
        idempotencyKey: buildAgentRunTurnOutcomeKey(orphan.idempotencyKey!, "failed"),
        detail: { stageId: orphan.detail.stageId, attempt: orphan.detail.attempt, detail: INTERRUPTED_START },
      });
    }
    return orphans;
  }

  /** A start that never reached a turn marks its stage stuck and tells the user. */
  async function reportInterruptedStarts(agentRun: AgentRun, orphans: readonly AgentRunEvent[]) {
    const aggregate = requireAggregate(agentRun.id);
    const record = currentStageRecord(aggregate);
    const hitsCurrentAttempt = orphans.some(
      (orphan) => orphan.detail.stageId === record.stageId && orphan.detail.attempt === record.attempt,
    );
    if (hitsCurrentAttempt && record.status === "running") {
      applyChange(
        applyAgentRunDecision({
          aggregate,
          decision: { action: "mark-stuck", detail: `${INTERRUPTED_START} Retry the stage to continue.` },
          now: now(),
        }),
      );
    }
    await notify(agentRun, `A run turn was interrupted: ${INTERRUPTED_START}`);
  }

  /**
   * The host is up again for an active run, for its active time. After a clean
   * stop the clock simply goes on; after a crash it stops where the host was
   * last seen alive: the run's newest event or change.
   */
  function recordHostStarted(agentRun: AgentRun) {
    const last = store.listEventsByKind(agentRun.id, ["host-stopped", "host-started"]).at(-1);
    const lastSeenAt = [store.listRecentEvents(agentRun.id, 1).at(-1)?.createdAt, agentRun.updatedAt]
      .filter((value): value is string => Boolean(value))
      .reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest));
    store.recordEvent(agentRun.id, {
      kind: "host-started",
      idempotencyKey: null,
      detail: last?.kind === "host-stopped" ? {} : { lastSeenAt },
    }, now());
  }

  /** The host is stopping: every active run's clock stands until it starts again. */
  function recordHostStopped() {
    for (const agentRun of store.listActiveAgentRuns()) {
      try {
        store.recordEvent(agentRun.id, { kind: "host-stopped", idempotencyKey: null, detail: {} }, now());
      } catch (error) {
        console.error("[agent-runs] failed to record the host stop", error, { agentRunId: agentRun.id });
      }
    }
  }

  /**
   * Boot sweep. The host stopped, so no agent run turn is running: the latest
   * one is closed if it was left open, and a start that was recorded but never
   * reached a turn is reported and marks its stage stuck. It is never
   * replayed. Every agent run's turns are closed before anyone is notified: a
   * notification loads the workspace session, which would otherwise keep a
   * turn another agent run has not closed yet as running.
   *
   * The closes are the one operation that holds every active run's queue: it
   * is synchronous and does no I/O, so it holds them only for that moment.
   * Each run then reports its own interrupted starts on its own queue, queued
   * here before the first tick can evaluate it, so a start is never replayed.
   */
  function reconcileInterruptedStarts(): Promise<void> {
    const agentRuns = store.listActiveAgentRuns();
    const closed = queues.enqueue(agentRuns.map((agentRun) => runKey(agentRun.id)), () => {
      const interrupted = new Map<string, AgentRunEvent[]>();
      for (const agentRun of agentRuns) {
        try {
          // Before this sweep records anything at the boot's time.
          recordHostStarted(agentRun);
        } catch (error) {
          console.error("[agent-runs] failed to record the host start", error, { agentRunId: agentRun.id });
        }
        try {
          reconcileQueuedReplyDeliveries(agentRun);
          const orphans = closeInterruptedTurns(agentRun);
          if (orphans.length > 0) interrupted.set(agentRun.id, orphans);
        } catch (error) {
          console.error("[agent-runs] failed to close an interrupted run turn", error, {
            agentRunId: agentRun.id,
          });
        }
      }
      return interrupted;
    });
    return Promise.all(agentRuns.map((agentRun) => enqueueRun(agentRun.id, async () => {
      // Settled already: this run's queue reaches here only after the closes.
      const orphans = (await closed).get(agentRun.id);
      if (orphans) await reportInterruptedStarts(agentRun, orphans);
    }).catch((error: unknown) => {
      console.error("[agent-runs] failed to reconcile an interrupted run", error, {
        agentRunId: agentRun.id,
      });
    }))).then(() => undefined);
  }

  function start() {
    if (intervalHandle) return;
    hostStarted = true;
    try {
      void reconcileInterruptedStarts();
    } catch (error) {
      console.error("[agent-runs] boot reconciliation failed", error);
    }
    intervalHandle = setIntervalImpl(() => void requestTick(), AGENT_RUN_TICK_INTERVAL_MS);
    void requestTick();
  }

  function stop() {
    // Only a runtime that started owns the host's lifetime.
    if (hostStarted) {
      hostStarted = false;
      try {
        recordHostStopped();
      } catch (error) {
        console.error("[agent-runs] failed to record the host stop", error);
      }
    }
    stopGeneration += 1;
    for (const controller of evaluationControllers.values()) controller.abort();
    scriptRunner.stop();
    for (const owned of actionControllers.values()) owned.controller.abort();
    for (const controller of preparationControllers.values()) controller.abort();
    for (const agentRunId of [...pullRequestReads.keys()]) dropPullRequestRead(agentRunId);
    if (intervalHandle) {
      clearIntervalImpl(intervalHandle);
      intervalHandle = null;
    }
  }

  async function getDetail({ agentRunId }: AgentRunIdArgs): Promise<AgentRunDetail> {
    let aggregate = requireAggregate(agentRunId);
    const { agentRun } = aggregate;
    if (deps.readWorkspaceRevision && aggregate.stages.some((stage) => stage.facts?.workspaceScripts?.length || stage.facts?.action?.type === "run-script" && stage.facts.action.verification)) {
      const cwd = await deps.resolveWorkspacePath(agentRun.workspaceId).catch(() => null);
      const workspaceRevision = cwd ? await deps.readWorkspaceRevision(cwd).catch(() => ({ status: "unknown" as const, reason: "unavailable" as const })) : { status: "unknown" as const, reason: "unavailable" as const };
      aggregate = { ...aggregate, stages: aggregate.stages.map((stage) => stage.facts ? { ...stage, facts: { ...stage.facts, workspaceRevision } } : stage) };
    }
    if (isActiveAgentRunState(agentRun.state)) return detailOf(agentRunId, null, aggregate);
    let workspace = EMPTY_WORKSPACE_STATE;
    if (agentRun.state !== "completed" && deps.readWorkspaceState) {
      const cwd = await deps.resolveWorkspacePath(agentRun.workspaceId).catch(() => null);
      workspace = await deps.readWorkspaceState(cwd).catch(() => EMPTY_WORKSPACE_STATE);
    }
    return detailOf(
      agentRunId,
      buildAgentRunReport({
        aggregate,
        workspace,
        endedAt: new Date(agentRun.updatedAt),
        events: store.listRecentEvents(agentRunId, AGENT_RUN_LIMITS.maxRetainedEvents),
      }),
      aggregate,
    );
  }

  /** A user command: one pure transition, applied, then a tick to act on it. */
  function command(
    agentRunId: string,
    build: (aggregate: AgentRunAggregate) => AgentRunChange | Promise<AgentRunChange>,
  ): Promise<AgentRunDetail> {
    return enqueueRun(agentRunId, async () => {
      const aggregate = requireAggregate(agentRunId);
      const change = await buildTarsRunCommand(aggregate, build, store);
      if (hasEffect(change, aggregate)) applyChange(change);
      void requestTick();
      return detailOf(agentRunId);
    });
  }

  function stageIdentity(args: AgentRunStageRef) {
    return { stageId: args.stageId, attempt: args.attempt };
  }

  /** The grant's stage, refused once the turn ended or the stage moved on. */
  function requireGrant(agentRunKey: string): { grant: AgentRunStageGrant; aggregate: AgentRunAggregate } {
    const grant = deps.resolveAgentRunGrant(agentRunKey);
    if (!grant) throw new AgentRunCommandError("stale-identity", NO_ACTIVE_GRANT);
    const aggregate = requireAggregate(grant.agentRunId);
    if (aggregate.agentRun.leadTaskId !== grant.taskId) {
      throw new AgentRunCommandError("stale-identity", NO_ACTIVE_GRANT);
    }
    return { grant, aggregate };
  }

  function receipt(aggregate: AgentRunAggregate, note: string): AgentRunReportReceipt {
    const record = currentStageRecord(aggregate);
    return {
      recorded: true,
      stage: workflowStageAt(aggregate.agentRun, aggregate.agentRun.currentStageIndex).title,
      revision: record.reportRevision,
      note,
    };
  }

  const scriptRunner = createStageScriptRunner({ ...deps, enqueue: (operation, agentRunKey) => enqueueGrant(agentRunKey, operation), requireGrant, applyChange,
    isDelegated: (aggregate) => delegatedAuthority(aggregate.agentRun) !== null,
    isChecksRepairTurn: (grant) => {
      const events = store.listEventsByKind(grant.agentRunId, ["turn-started", "turn-linked"])
        .filter((event) => event.detail.stageId === grant.stageId && event.detail.attempt === grant.attempt);
      return events.some((started) => started.kind === "turn-started" && started.detail.reason === "repair-checks" &&
        started.idempotencyKey && events.some((linked) => linked.kind === "turn-linked" && linked.detail.turnId === grant.turnId &&
          linked.idempotencyKey === buildAgentRunTurnOutcomeKey(started.idempotencyKey!, "linked")));
    },
  });
  return {
    runWorkspaceScript: scriptRunner.run,
    reserveChildResources: (args) => store.reserveChildResources?.({ ...args, now: now() }) ?? null,
    releaseChildResources: (link) => { store.releaseResourceReservation?.(link, now()); },
    requestResources: ({ agentRunKey, request }) => enqueueGrant(agentRunKey, () => {
      const { grant, aggregate } = requireGrant(agentRunKey);
      const config = store.resourceConfig?.(aggregate.agentRun.id);
      if (!config) refuse("Adaptive resources are not enabled for this Run.");
      if (aggregate.agentRun.state !== "running") refuse("This run is not running, so it takes no resource proposal.");
      const stage = currentStageRecord(aggregate);
      if (stage.stageId !== grant.stageId || stage.attempt !== grant.attempt) refuse("This stage grant is stale.");
      // A reply to a blocked or stuck stage is a turn of that stage, as for reports and waits.
      if (!["running", "blocked", "stuck"].includes(stage.status)) refuse("The current stage is not running, so it takes no resource proposal.");
      const parsed = AgentResourceRequestSchema.parse(request);
      recordEvent(aggregate.agentRun, { kind: "resource-request", idempotencyKey: `${aggregate.agentRun.id}:resource-request:${grant.turnId}`,
        detail: { stageId: grant.stageId, attempt: grant.attempt, turnId: grant.turnId, request: parsed } });
      return { recorded: true as const };
    }),
    isDelegatedAgentRunActivated: (agentRunId) => delegatedRunActivated(requireAggregate(agentRunId).agentRun),
    isDelegatedExecutionCurrent: (agentRunId, taskId, authority) => deps.delegatedExecutionCurrent?.(agentRunId, taskId, authority) === true,
    start,
    stop,
    requestTick,
    whenIdle,
    notifyTaskTurnFinished: ({ taskId }) => {
      if (store.getActiveAgentRunForTask(taskId)) void requestTick();
    },
    answerQuestion: (args) => enqueueRun(args.stage.agentRunId, async () => {
      const aggregate = requireAggregate(args.stage.agentRunId);
      const run = aggregate.agentRun, record = currentStageRecord(aggregate);
      // The question is moot once its run ended or its stage attempt moved on; a paused run only waits.
      if (run.workspaceId !== args.workspaceId || run.leadTaskId !== args.taskId || !isActiveAgentRunState(run.state) ||
          record.stageId !== args.stage.stageId || record.attempt !== args.stage.attempt || workflowStageAt(run, run.currentStageIndex).kind !== "ai")
        throw new AgentRunCommandError("not-active", i18n.t("agentRuns:persistentQuestion.stageChanged"));
      if (run.state !== "running" || !["running", "blocked", "stuck"].includes(record.status)) refuse(i18n.t("agentRuns:persistentQuestion.resumeFirst"));
      const snapshot = await readSnapshot(run);
      if (!snapshot.exists || snapshot.archived || snapshot.activeTurnId || snapshot.pendingApprovalCount || !snapshot.providerId || !snapshot.model)
        refuse(i18n.t("agentRuns:persistentQuestion.waitForRequest"));
      if (!(await deps.isReportingAvailable({ fresh: true }))) refuse(i18n.t("agentRuns:persistentQuestion.reportingUnavailable"));
      await deps.runSupervisedTurn({ workspaceId: args.workspaceId, taskId: args.taskId,
        admissionPriority: "user",
        ...(delegatedAuthority(run) ? { parentTaskId: delegatedAuthority(run)!.parentTaskId } : {}),
        prompt: args.prompt, questionAnswer: args.questionAnswer, fingerprint: { providerId: snapshot.providerId, model: snapshot.model } as AgentRunFingerprint,
        runtimeOptions: runAccountOptions(run, store.resourceConfig?.(run.id)), retrievedContextParts: [] });
      // The normal provider admission calls prepareUserTurn: the reply is a
      // user turn of this stage, not another automatic stage-start or nudge.
    }),
    prepareUserTurn: ({ taskId, workspaceId, turnId, providerId, prompt, composer }) => {
      let run = store.getActiveAgentRunForTask(taskId);
      if (!run || !hasAgentOrigin(run) || (workspaceId && run.workspaceId !== workspaceId)) return null;
      let aggregate = requireAggregate(run.id);
      const authority = delegatedAuthority(run);
      if (authority) {
        requireDelegatedAssignment(run, authority);
        if (!delegatedRunActivated(run) || !deps.delegatedExecutionCurrent?.(run.id, taskId, authority)) refuse("This delegation is no longer admitted.");
        if (providerId && providerId !== run.fingerprint.providerId) refuse("A delegated Agent reply must keep its admitted provider. Stop or retry it to change providers.");
        if (run.state !== "running") refuse("Resume the delegated Agent run before sending a stage reply.");
      }
      // A reply continues a run whose wait ran out, as Resume does: the reply is
      // the stage's next turn, so the ended wait needs no turn of its own.
      const endedWait = run.state === "paused" && run.pauseReason === "wait-expired" ? run.eventWait : undefined;
      if (endedWait) {
        const resumed = resumeAgentRun({ aggregate, now: now() });
        const { eventWait: _ended, ...continued } = resumed.agentRun;
        aggregate = applyChange({ ...resumed, agentRun: continued });
        run = aggregate.agentRun;
      }
      if (run.state !== "running") return null;
      const record = currentStageRecord(aggregate);
      const stage = workflowStageAt(run, run.currentStageIndex);
      if (stage.kind !== "ai" || !["running", "blocked", "stuck"].includes(record.status)) {
        if (authority) refuse("Use the delegated Agent run controls to resume or approve its current stage before sending a reply.");
        return null;
      }
      const resources = store.resourceConfig?.(run.id);
      if (resources && providerId && providerId !== resources.policy.providerId) refuse("This run keeps the provider it started on. Switch back to it, or cancel the run to change providers.");
      // After a pool switch the reply runs on, and is checked against, the account the run moved to.
      const replyAccount = resources ? (agentRunPoolAccount(run)?.accountProfileId ?? resources.policy.accountProfileId) : undefined;
      const observed = resources && replyAccount ? readAdaptiveObservations(resources.policy.providerId, replyAccount, now().getTime()) : null;
      const replyCatalog = observed?.catalog?.catalog.ok && observed.catalog.catalog.models.length ? observed.catalog.catalog.models : null;
      // A delegated run keeps the route its parent admitted; only a primary run follows its own composer.
      // A reply admitted again keeps the decisions recorded for it the first time.
      const selection = authority || turnIdsFor(run.id).has(turnId) ? undefined : composer;
      const pinned = selection?.model === "pinned" || selection?.effortPinned === true;
      // The reply is the stage's next turn, so it decides a pending proposal as a supervised turn would,
      // with the composer's Auto pick as the automatic proposal and its pin above both.
      const adaptive = resources ? selectAdaptiveRoute(resources.policy, aggregate,
        store.listEventsByKind(run.id, ["resource-request", "resource-decision", "turn-linked"]), replyCatalog,
        selection?.model === "auto" && selection.requestedModel
          ? { model: selection.requestedModel, ...(selection.requestedEffort ? { effort: selection.requestedEffort } : {}), rationale: selection.rationale ?? "Auto routed the reply.",
            ...(!resources.link && selection.minimumTier ? { minimumTier: selection.minimumTier } : {}) }
          : undefined,
        selection ? { modelPinned: selection.model === "pinned", effortPinned: selection.effortPinned === true,
          ...(pinned && selection.requestedModel ? { model: selection.requestedModel } : {}),
          ...(pinned && selection.requestedEffort ? { effort: selection.requestedEffort } : {}) } : undefined) : null;
      if (adaptive?.composerRefusal) refuse(adaptive.composerRefusal);
      if (adaptive && !supportsAdaptiveEffort(resources!.policy.providerId, adaptive.model, adaptive.effort, observed?.catalog?.catalog.ok ? observed.catalog.catalog.models : null))
        refuse("The cached model catalog does not support this Run's effort. Refresh it and retry; pinned settings cannot be changed silently.");
      if (resources && (observed?.quota && resolveAccountUsageBlock({ providerId: resources.policy.providerId, model: adaptive?.model,
          snapshot: observed.quota.snapshot, now: now().getTime() }) !== null || observed?.catalog?.catalog.ok === false ||
          (adaptive && observed?.catalog?.catalog.ok && observed.catalog.catalog.models.length > 0 && !observed.catalog.catalog.models.some((entry) => entry.model === adaptive.model))))
        refuse("Cached account observations report this provider unavailable. Refresh it and retry; this Run cannot switch providers.");
      // A person's reply in a primary run is not an automatic turn: like the run's own turn count, the
      // shared budget leaves it out, so it is never refused for helpers' turns. The automatic turns
      // after it still count. A delegated run's reply comes through its parent and draws on the budget.
      if (resources?.link && !store.consumeResourceTurn?.(run.id, `${run.id}:user-reply:${turnId}`, now())) {
        if (stopHelperOutOfTurns(aggregate)) refuse("This helper's team reached the turns at which Stave ends a likely loop, so it ended; its parent continues with what it finished.");
        refuse("This helper cannot take the reply right now. Resume its parent run, or stop the helper.");
      }
      const agentRunStage = { agentRunId: run.id, stageId: record.stageId, attempt: record.attempt };
      // Recorded only once the reply is admitted, before it links, as a supervised dispatch does.
      if (adaptive?.composerDecision)
        recordEvent(run, { kind: "resource-decision", idempotencyKey: `${run.id}:resource-decision:composer:${turnId}`, detail: adaptive.composerDecision });
      if (adaptive?.decision)
        recordEvent(run, { kind: "resource-decision", idempotencyKey: `${run.id}:resource-decision:${adaptive.requestSequence ?? `reply-auto:${turnId}`}`, detail: adaptive.decision });
      const browserRequested = agentRunBrowserRequested({ assignment: agentRunTurnAssignment(run), prompt, delegated: !!authority,
        events: store.listEventsByKind(run.id, ["turn-linked"]) });
      turnIdsFor(run.id).add(turnId);
      const routeSelection = adaptive && resources ? {
        version: 1, source: "adaptive",
        previous: { providerId: resources.policy.providerId, model: selection?.requestedModel || adaptive.model },
        selected: { providerId: resources.policy.providerId, model: adaptive.model },
        requestedEffort: adaptive.effort, effortSource: "adaptive",
        inputs: { quota: observed?.quota ? "cached" : "not-provided", catalog: replyCatalog ? "cached" : "frozen",
          availability: observed?.quota || observed?.catalog ? "cached" : "not-provided" },
      } satisfies AgentRunRouteSelection : undefined;
      recordEvent(run, { kind: "turn-linked", idempotencyKey: `${run.id}:user-reply:${turnId}`, detail: {
        ...agentRunStage, turnId, reason: "user-reply", browserRequested, ...(routeSelection ? { routeSelection } : {}),
      } });
      recordEvent(run, { kind: "user-turn", idempotencyKey: `${run.id}:user-turn:${turnId}`, detail: { turnId } });
      const accountOptions = resources && replyAccount ? (resources.policy.providerId === "codex" ? { codexAccountProfileId: replyAccount } : { claudeAccountProfileId: replyAccount }) : {};
      // Refresh the transcript even when the Run changed only the effort.
      const routeNote: AgentRunReplyRouteNote | undefined = adaptive ? {
        model: adaptive.model,
        ...(selection && selection.model !== "pinned" && selection.requestedModel && adaptive.model !== selection.requestedModel
          ? { cause: adaptive.cause ?? "route" } : {}),
      } : undefined;
      return { agentRunStage, managedTask: authority != null, hostPromptInstructions: `${AGENT_RUN_REPLY_LANGUAGE_RULE}\n${AGENT_RUN_REPLY_CLOSING}`,
        runtimeOptionsMode: authority ? "delegation" : "routing", ...(routeNote ? { routeNote } : {}), ...(authority ? { runtimeOptions: { ...accountOptions, ... buildDelegatedTaskRuntimeOptions({
        providerId: run.fingerprint.providerId, model: adaptive?.model ?? run.fingerprint.model, effort: AgentResourceRequestObjectSchema.shape.effort.parse(adaptive?.runtimeOptions.claudeEffort ?? adaptive?.runtimeOptions.codexReasoningEffort ?? authority.effort), permissionPolicy: authority.permissionPolicy,
      }) } } : { runtimeOptions: { ...accountOptions,
        // The reply is a turn of the run: the run's consent, not the composer's settings alone.
        ...runPermissionOptions(run, providerId === "codex" || providerId === "claude-code" ? providerId : run.fingerprint.providerId),
        ...(browserRequested ? { providerBrowserAlwaysOn: true } : {}),
        ...(adaptive ? { model: adaptive.model, ...adaptive.runtimeOptions } : {}) } }), context: {
        type: "retrieved_context", sourceId: AGENT_RUN_CONTEXT_SOURCE_ID, title: "Agent stage reply",
        content: `${AGENT_RUN_REPLY_LANGUAGE_RULE}\n${describeAgentRunExecutionContext(aggregate)}\n${endedWait ? `Your wait for ${endedWait.kind}${endedWait.target ? ` on ${endedWait.target}` : ""} ended without the event, and the user's reply continues the run.\n` : ""}${AGENT_RUN_REPLY_CLOSING}`,
      } };
    },
    resourceRootForTask: (taskId) => {
      const run = store.getActiveAgentRunForTask(taskId);
      return run && store.resourceConfig?.(run.id) ? run.id : null;
    },
    helperStartHoldForTask: (taskId) => store.helperStartHold?.(taskId, now()) ?? null,
    getActiveAgentRunForTask: (taskId) => store.getActiveAgentRunForTask(taskId),
    readDelegatedAgentRun: async (args) => store.getAggregate(args.agentRunId)
      ? { ...await getDetail(args), delegationActivated: delegatedRunActivated(requireAggregate(args.agentRunId).agentRun) }
      : { missing: true },
    endAgentRunForTask: ({ taskId, delegatedOnly }) => {
      const current = store.getActiveAgentRunForTask(taskId);
      const releaseInterruption = current && hasAgentOrigin(current) && (!delegatedOnly || delegatedAuthority(current))
        ? interruptRun(current.id) : () => {};
      return enqueueTask(taskId, () => {
        const active = store.getActiveAgentRunForTask(taskId);
        const aggregate = active && hasAgentOrigin(active) ? store.getAggregate(active.id) : null;
        if (!aggregate || !isActiveAgentRunState(aggregate.agentRun.state)) return false;
        if (delegatedOnly && !delegatedAuthority(aggregate.agentRun)) return false;
        applyChange(cancelAgentRun({ aggregate, now: now(), endedBy: "released" }));
        return true;
      }).finally(releaseInterruption);
    },
    prepareDelegatedAgentRun: ({ agentRunId, model, input: rawInput, authority: rawAuthority, resourceLink }) =>
      enqueueTask((rawInput as { leadTaskId?: unknown } | null)?.leadTaskId, async () => {
        const input = AgentRunStartInputSchema.parse(rawInput);
        if (input.workflow.stages.some((stage) => stage.kind === "ai" && stage.acceptanceCriteria?.some((criterion) => criterion.verification === "stave-check")))
          refuse(i18n.t("agentRuns:workspaceCheck.delegated"));
        const authority = DelegatedAgentRunAuthoritySchema.parse(rawAuthority);
        if (input.origin !== "agent" || input.maxTurns > AGENT_RUN_LIMITS.defaultMaxTurns || input.consent.authorizedEffectStageIds.length)
          refuse("Invalid delegated supervision policy.");
        requireDelegatedAssignment(input, authority);
        if (!deps.delegatedExecutionCurrent?.(agentRunId, input.leadTaskId, authority)) refuse("The delegation is no longer admitted.");
        const known = store.getAggregate(agentRunId);
        if (known) {
          if (known.agentRun.workspaceId !== input.workspaceId || known.agentRun.leadTaskId !== input.leadTaskId ||
              known.agentRun.fingerprint.model !== model || known.agentRun.maxTurns !== input.maxTurns ||
              JSON.stringify(delegatedAuthority(known.agentRun)) !== JSON.stringify(authority))
            refuse("The delegated supervisor identity does not match this execution.");
          return detailOf(agentRunId);
        }
        if (store.getActiveAgentRunForTask(input.leadTaskId)) refuse("This delegated task already has an active run.");
        const snapshot = await deps.getTaskSupervisionSnapshot({ workspaceId: input.workspaceId, taskId: input.leadTaskId });
        if (!snapshot.exists || !snapshot.repositoryPath || snapshot.archived || snapshot.activeTurnId ||
            snapshot.providerId !== authority.permissionPolicy.providerId || snapshot.model !== model)
          refuse("The delegated task is unavailable or its runtime identity changed.");
        if (!(await deps.isReportingAvailable({ fresh: true }))) refuse("Local reporting tools must be available before delegated supervision starts.");
        if (resourceLink) {
          const budget = store.readResources?.(resourceLink.rootRunId), root = store.getAggregate(resourceLink.rootRunId);
          const reservation = budget?.reservations.find((row) => row.reservationId === resourceLink.reservationId);
          if (root?.agentRun.state !== "running" || !reservation || reservation.released || reservation.executionId !== authority.executionId || reservation.childRunId !== agentRunId)
            refuse("The exact parent reservation ended during child preparation.");
        }
        const dailyRefusal = deps.dailyUsageLimit?.(snapshot.providerId);
        if (dailyRefusal) throw new AgentRunCommandError("daily-usage-limit", dailyRefusal);
        const change = createAgentRun({ id: agentRunId, input, repositoryPath: snapshot.repositoryPath,
          fingerprint: { providerId: authority.permissionPolicy.providerId, model }, now: now() });
        change.agentRun = { ...change.agentRun, state: "paused", pauseReason: "paused-by-user" };
        const memberResources = resourceLink ? constrainHelperResources(store.resourceConfig!(resourceLink.rootRunId)!.policy, AdaptiveRunPolicySchema.parse(deps.freezeResources?.({ run: change.agentRun, authority, accounts: input.accounts })), model) : null;
        if (memberResources) requireInitialEffortSupport(memberResources);
        change.events = change.events.map((event) => ({ ...event,
          idempotencyKey: `delegated:${authority.executionId}:prepared`, detail: { ...event.detail, delegation: authority, ...(memberResources ? { resources: memberResources, resourceLink } : {}) } }));
        const created = store.create(change, now());
        if (!created.ok) refuse(created.message);
        emit(change.agentRun);
        return detailOf(agentRunId);
      }, agentRunId),
    activateDelegatedAgentRun: ({ agentRunId, executionId }) =>
      enqueueRun(agentRunId, () => {
        const aggregate = requireAggregate(agentRunId);
        const authority = delegatedAuthority(aggregate.agentRun);
        if (!authority || authority.executionId !== executionId) refuse("The delegated execution changed before activation.");
        requireDelegatedAssignment(aggregate.agentRun, authority);
        if (!deps.delegatedExecutionCurrent?.(agentRunId, aggregate.agentRun.leadTaskId, authority)) refuse("The delegation is no longer admitted.");
        if (!delegatedRunActivated(aggregate.agentRun)) {
          const change = resumeAgentRun({ aggregate, now: now() });
          change.events.push({ kind: "resumed", idempotencyKey: `delegated:${executionId}:activated`, detail: { delegationActivated: true } });
          applyChange(change);
        }
        void requestTick();
        return detailOf(agentRunId);
      }),
    startAgentRun: (rawInput, guard, admission) => {
      const agentRunId = randomUUID();
      return enqueueTask((rawInput as { leadTaskId?: unknown } | null)?.leadTaskId, async () => {
        guard?.();
        const input = AgentRunStartInputSchema.parse(rawInput);
        // Binding reads only the workspace's script configuration; no git snapshot here.
        const check = admitWorkspaceCheck({ workflow: input.workflow,
          agent: input.origin === "agent" ? deps.taskAgent?.(input.leadTaskId) ?? null : null,
          scripts: await deps.listWorkspaceActionScripts?.(input.workspaceId) ?? [] });
        input.workflow = check.workflow;
        const existing = store.getActiveAgentRunForTask(input.leadTaskId);
        if (existing) {
          refuse("This task already has an active run. Cancel it or wait for it to end before starting another.");
        }
        const snapshot = await deps.getTaskSupervisionSnapshot({
          workspaceId: input.workspaceId,
          taskId: input.leadTaskId,
        });
        if (!snapshot.exists || !snapshot.repositoryPath) refuse("The lead task was not found.");
        if (snapshot.archived) refuse("The lead task is archived, so a run cannot run on it.");
        if (
          (snapshot.providerId !== "claude-code" && snapshot.providerId !== "codex") ||
          !snapshot.model
        ) {
          refuse("Runs run on Claude and Codex tasks.");
        }
        if (input.routingIntent?.modelProviderId && input.routingIntent.modelProviderId !== snapshot.providerId)
          refuse("The captured provider changed before Run admission. Restore it or submit a new assignment.");
        const dailyRefusal = deps.dailyUsageLimit?.(snapshot.providerId);
        if (dailyRefusal) throw new AgentRunCommandError("daily-usage-limit", dailyRefusal);
        if (!(await deps.isReportingAvailable({ fresh: true }))) {
          refuse(
            "Stave's local tools are off, so the agent could not report its stages. Turn on Local MCP in Settings, or send the assignment as a single turn.",
          );
        }
        // The pool keeps only the provider's subscription accounts, the run's account first.
        const { accountPool: requestedPool, ...rest } = input;
        const accountPool = normalizeAgentRunAccountPool({ pool: requestedPool,
          currentAccountId: selectedProviderAccount(snapshot.providerId, input.accounts), subscriptionAccountIds: subscriptionAccountIds(snapshot.providerId) });
        const finalDailyRefusal = deps.dailyUsageLimit?.(snapshot.providerId);
        if (finalDailyRefusal) throw new AgentRunCommandError("daily-usage-limit", finalDailyRefusal);
        const change = createAgentRun({
          id: agentRunId,
          input: { ...rest, ...(accountPool ? { accountPool } : {}) },
          repositoryPath: snapshot.repositoryPath,
          fingerprint: { providerId: snapshot.providerId, model: snapshot.model },
          now: now(),
        });
        if (check.notice) {
          change.upserts[change.upserts.length - 1]!.facts = { ...EMPTY_STAGE_FACTS, workspaceCheckNotice: check.notice };
          change.events[0]!.detail.workspaceCheckNotice = check.notice;
        }
        if (input.routingIntent) change.events = change.events.map((event) => ({ ...event,
          idempotencyKey: `${change.agentRun.id}:started`, detail: { ...event.detail, routingIntent: input.routingIntent } }));
        const policy = freezeTeamLimits(change.agentRun, input, admission);
        if (policy) change.events = change.events.map((event) => ({ ...event, idempotencyKey: `${change.agentRun.id}:started`, detail: { ...event.detail, resources: policy } }));
        guard?.();
        const created = store.create(change, now());
        if (!created.ok) refuse(created.message);
        emit(change.agentRun);
        void requestTick();
        return detailOf(change.agentRun.id);
      }, agentRunId);
    },
    list: async (args = {}) => {
      const page = args.workspaceId ? store.workspaceRunPage(args.workspaceId, args.limit, args.leadTaskId, args.offset) : null;
      const recent = page?.agentRuns ?? store.listRecentAgentRuns(args.limit);
      const active = args.includeActive ? store.listActiveAgentRuns().filter((run) => !args.workspaceId || run.workspaceId === args.workspaceId) : [];
      const attention = args.includeAttention ? store.listAttentionAgentRuns().filter((run) => !args.workspaceId || run.workspaceId === args.workspaceId) : [];
      return { ...(args.leadTaskId && page ? { nextOffset: page.nextOffset } : {}), agentRuns: [...new Map([...recent, ...active, ...attention].map((run) => [run.id, run])).values()].filter((run) => !args.leadTaskId || run.leadTaskId === args.leadTaskId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
    },
    get: getDetail,
    getInsights: async ({ days = 30 } = {}) => {
      const since = now().getTime() - days * 24 * 60 * 60_000;
      // A run whose stage records cannot be read keeps its event-based result; it must not fail the whole view.
      const reviewChangesRequestedOf = (agentRunId: string) => {
        try { return countReviewChangesRequested(store.getAggregate(agentRunId)?.stages ?? []); } catch { return 0; }
      };
      const samples = store
        .listRecentAgentRuns(200)
        .filter((agentRun) => !isActiveAgentRunState(agentRun.state) && Date.parse(agentRun.updatedAt) >= since)
        .map((agentRun) => ({
          agentRunId: agentRun.id,
          workspaceId: agentRun.workspaceId,
          leadTaskId: agentRun.leadTaskId,
          name: agentRun.workflow.name,
          kind: hasAgentOrigin(agentRun) ? ("agent" as const) : ("workflow" as const),
          providerId: agentRun.fingerprint.providerId,
          state: agentRun.state,
          stopReason: agentRun.stopReason,
          startedAt: agentRun.createdAt,
          endedAt: agentRun.updatedAt,
          counts: {
            ...countRunEvents(store.listRecentEvents(agentRun.id, AGENT_RUN_LIMITS.maxRetainedEvents)),
            reviewChangesRequested: reviewChangesRequestedOf(agentRun.id),
          },
          usage: usageOf(agentRun).usage ?? null,
        }));
      return aggregateAgentRunInsights(samples, days);
    },
    readUsage: ({ agentRunId }) => {
      const aggregate = store.getAggregate(agentRunId);
      return aggregate ? (usageOf(aggregate.agentRun).usage ?? null) : null;
    },
    addReportToPullRequest: async ({ agentRunId }) => {
      const detail = await getDetail({ agentRunId });
      if (!detail.report) refuse("The report is ready once the run ends.");
      const update = deps.updatePullRequestBody;
      if (!update) refuse("This version of Stave cannot edit pull requests.");
      const cwd = await deps.resolveWorkspacePath(detail.agentRun.workspaceId);
      if (!cwd) refuse("The workspace folder could not be found.");
      const markdown = formatAgentRunReportMarkdown(detail.report);
      const result = await update({
        cwd,
        merge: (body) => mergeReportIntoPullRequestBody(body, markdown),
      });
      if (!result.ok) refuse(result.detail);
      return { prUrl: result.url };
    },
    shareReport: ({ agentRunId, threadUrl }) =>
      enqueueRun(agentRunId, async () => {
        if (!SLACK_THREAD_URL.test(threadUrl)) refuse("Paste a Slack thread link, such as https://acme.slack.com/archives/C123/p456.");
        const detail = await getDetail({ agentRunId });
        if (!detail.report) refuse("The report is ready once the run ends.");
        const snapshot = await readSnapshot(detail.agentRun);
        if (!snapshot.exists || snapshot.archived || !snapshot.providerId || !snapshot.model) {
          refuse("The run's task is gone or archived, so it cannot post the report.");
        }
        if (snapshot.activeTurnId) refuse("The task is in a turn. Share the report once it finishes.");
        await deps.runSupervisedTurn({
          workspaceId: detail.agentRun.workspaceId,
          taskId: detail.agentRun.leadTaskId,
          prompt: buildShareReportPrompt(threadUrl, formatAgentRunReportMarkdown(detail.report)),
          fingerprint: { providerId: snapshot.providerId, model: snapshot.model } as AgentRunFingerprint,
          // The agent run has ended, so its consent no longer applies: the post
          // runs with the user's own settings, not the runtime's fallbacks.
          runtimeOptions: { ...deps.userPermissionOptions?.(snapshot.providerId as AgentRunFingerprint["providerId"]) },
          retrievedContextParts: [],
        });
        recordEvent(detail.agentRun, { kind: "report-shared", idempotencyKey: null, detail: { threadUrl } });
        return { shared: true as const };
      }),
    signOff: (args, guard) =>
      command(args.agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        return signOffStage({ aggregate, expected: stageIdentity(args), now: now() });
      }),
    requestChanges: (args, guard) =>
      command(args.agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        return requestStageChanges({
          aggregate,
          expected: stageIdentity(args),
          feedback: args.feedback,
          now: now(),
        });
      }),
    replyAsUser: ({ agentRunId, prompt, turnId, fileContexts }, guard) => enqueueRun(agentRunId, async () => {
      const aggregate = requireAggregate(agentRunId);
      guard?.(aggregate.agentRun);
      const run = aggregate.agentRun, record = currentStageRecord(aggregate);
      if (delegatedAuthority(run)) refuse("A delegated run takes replies through its parent.");
      if (!isActiveAgentRunState(run.state) || workflowStageAt(run, run.currentStageIndex).kind !== "ai")
        throw new AgentRunCommandError("not-active", "The run's current stage cannot take a reply.");
      if (run.state !== "running" || !["running", "blocked", "stuck"].includes(record.status)) refuse("Resume the run before sending it a reply.");
      const text = prompt.trim();
      // The bound of a Tars task message (`TARS_TASK_TEXT_MAX_CHARS`).
      if (!text || text.length > 8_000) refuse("Send a reply of bounded length.");
      const snapshot = await readSnapshot(run);
      if (!snapshot.exists || snapshot.archived || !snapshot.providerId || !snapshot.model) refuse("The run's task is unavailable.");
      if (snapshot.activeTurnId) refuse("A turn is running in the task. Send the reply when it ends.");
      if (snapshot.pendingApprovalCount || snapshot.pendingUserInputCount) refuse("Answer the request waiting in the task first.");
      if (!(await deps.isReportingAvailable({ fresh: true }))) refuse("Local reporting tools must be available before the run continues.");
      // Rechecked after the reads: nothing may take the run over in between.
      guard?.(requireAggregate(agentRunId).agentRun);
      // Manager guidance resumes the supervised stage, including an independent review.
      // Keep queued delivery identity so restart reconciliation can find the same turn.
      if (guard && (record.status === "blocked" || record.status === "stuck")) {
        await startAgentRunTurn(aggregate, { action: "start-stage-turn", stageIndex: run.currentStageIndex,
          attempt: record.attempt, reason: "continue-after-user" }, "continue-after-user", text, true,
          { beforeDispatch: () => guard(requireAggregate(agentRunId).agentRun), requestedTurnId: turnId, replyFiles: fileContexts });
        return;
      }
      // A plain chat turn on the lead task: provider admission links it to the stage as the user's reply (`prepareUserTurn`).
      await deps.runSupervisedTurn({ workspaceId: run.workspaceId, taskId: run.leadTaskId, prompt: text, admissionPriority: "user", ...(turnId ? { turnId } : {}),
        fingerprint: { providerId: snapshot.providerId, model: snapshot.model } as AgentRunFingerprint,
        runtimeOptions: runAccountOptions(run, store.resourceConfig?.(run.id)), retrievedContextParts: [],
        ...(fileContexts?.length ? { initialContext: { fileContexts } } : {}),
        // Providing this hook also opts file-only replies into the task control gate.
        ...(guard || fileContexts?.length ? { beforePromptPersist: () => guard?.(requireAggregate(agentRunId).agentRun) } : {}) });
    }),
    reply: (args, guard) => enqueueRun(args.agentRunId, async () => {
      const aggregate = requireAggregate(args.agentRunId);
      guard?.(aggregate.agentRun);
      const { agentRun } = aggregate, record = currentStageRecord(aggregate);
      if (record.stageId !== args.stageId || record.attempt !== args.attempt)
        throw new AgentRunCommandError("stale-identity", "The delegated stage changed. Refresh before replying.");
      const authority = delegatedAuthority(agentRun);
      const feedback = args.feedback.trim();
      const enqueueReply = (hold: DelegationQueueHold) => {
        if (pendingQueuedReplies(store.listEventsByKind(agentRun.id, [REPLY_QUEUE_EVENT_KIND])).length >= MAX_QUEUED_REPLIES)
          refuse(i18n.t("workspace:delegatedTask.replyQueueFull"));
        recordEvent(requireAggregate(agentRun.id).agentRun, replyQueueEvent(agentRun.id, "queued", { key: randomUUID(), stageId: record.stageId,
          attempt: record.attempt, feedback, reason: describeDelegationQueueHold(hold, now()) }));
      };
      // A reply that only has to wait (a paused run, a busy turn or a usage limit) is queued and
      // delivered by the tick. A representative's reply keeps its own guarded path.
      if (!guard && authority && delegatedRunActivated(agentRun) && workflowStageAt(agentRun, agentRun.currentStageIndex).kind === "ai" &&
          feedback && feedback.length <= AGENT_RUN_LIMITS.maxFeedbackChars &&
          (agentRun.state === "paused" || (agentRun.state === "running" && ["blocked", "stuck"].includes(record.status)))) {
        const hold = await replyHold(agentRun);
        if (hold) {
          enqueueReply(hold);
          return detailOf(agentRun.id);
        }
      }
      if (!authority || !delegatedRunActivated(agentRun) || agentRun.state !== "running" ||
          workflowStageAt(agentRun, agentRun.currentStageIndex).kind !== "ai" || !["blocked", "stuck"].includes(record.status) ||
          !feedback || feedback.length > AGENT_RUN_LIMITS.maxFeedbackChars)
        refuse("Reply to an active blocked delegated AI stage with bounded guidance.");
      // A blocked delegated run at the guard against loops cannot continue: it ends there, so its parent reads a finished child.
      const runaway = runawayTurnStop(agentRun);
      if (runaway?.action === "stop") {
        stopAtTurnCap(aggregate, runaway.detail);
        refuse("The delegated Agent reached Stave's turn ceiling for runs that loop and ended; its parent continues with what it finished. Retry with a new assignment to continue the work.");
      }
      const snapshot = await readSnapshot(agentRun);
      if (!snapshot.exists || snapshot.archived || snapshot.providerId !== agentRun.fingerprint.providerId)
        refuse("The delegated task is unavailable or its provider changed. Stop or retry the delegation.");
      if (snapshot.activeTurnId || snapshot.pendingApprovalCount || snapshot.pendingUserInputCount)
        refuse("Answer the current request or wait for the active turn before replying to this stage.");
      if (!(await deps.isReportingAvailable({ fresh: true }))) refuse("Local reporting tools must be available before the delegated Agent continues.");
      guard?.(requireAggregate(agentRun.id).agentRun);
      const result = await startAgentRunTurn(aggregate, { action: "start-stage-turn", stageIndex: agentRun.currentStageIndex,
        attempt: record.attempt, reason: "continue-after-user" }, "continue-after-user",
        `The ${guard ? "owning Tars representative" : "user"} replied to the blocked stage:\n${feedback}\n\nHandle this guidance once, continue the current stage, and report or block it using the stage tools. Do not restart the original assignment.`, true, { beforeDispatch: guard ? () => guard(requireAggregate(agentRun.id).agentRun) : undefined });
      if (!guard && result === "daily-limit") enqueueReply(dailyUsageHold());
      return detailOf(agentRun.id);
    }),
    skipStage: (args, guard) =>
      command(args.agentRunId, async (aggregate) => {
        guard?.(aggregate.agentRun);
        const betweenTurns = !(await hasRunningTurn(aggregate.agentRun));
        // Rechecked after the await: nothing may take the run over in between.
        guard?.(aggregate.agentRun);
        return skipStage({ aggregate, expected: stageIdentity(args), now: now(), betweenTurns });
      }),
    retryStage: (args, guard) =>
      command(args.agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        return retryStage({ aggregate, expected: stageIdentity(args), now: now() });
      }),
    pause: ({ agentRunId }, guard) => {
      guard?.(requireAggregate(agentRunId).agentRun);
      const releaseInterruption = interruptRun(agentRunId);
      return command(agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        return pauseAgentRun({ aggregate, reason: "paused-by-user", now: now() });
      }).finally(releaseInterruption);
    },
    resume: ({ agentRunId }, guard) =>
      command(agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        if (delegatedAuthority(aggregate.agentRun) && !delegatedRunActivated(aggregate.agentRun))
          refuse("Delegation admission did not finish. Stop or retry it from the parent task.");
        return resumeAgentRun({ aggregate, now: now() });
      }),
    takeOver: ({ agentRunId }, guard) => {
      guard?.(requireAggregate(agentRunId).agentRun);
      const releaseInterruption = interruptRun(agentRunId);
      return command(agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        return pauseAgentRun({ aggregate, reason: "taken-over", now: now() });
      }).finally(releaseInterruption);
    },
    restartStageAndResume: ({ agentRunId }, guard) =>
      command(agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        if (delegatedAuthority(aggregate.agentRun) && !delegatedRunActivated(aggregate.agentRun))
          refuse("Delegation admission did not finish. Stop or retry it from the parent task.");
        return restartStageAndResume({ aggregate, now: now() });
      }),
    acceptRuntime: ({ agentRunId }) =>
      command(agentRunId, async (aggregate) => {
        if (delegatedAuthority(aggregate.agentRun)) refuse("This delegated run keeps its admitted provider and model. Retry explicitly to change them.");
        const snapshot = await readSnapshot(aggregate.agentRun);
        if (
          (snapshot.providerId !== "claude-code" && snapshot.providerId !== "codex") ||
          !snapshot.model
        ) {
          refuse("Runs run on Claude and Codex tasks. Switch the lead task back to one of them to continue.");
        }
        return acceptAgentRunRuntime({
          aggregate,
          fingerprint: { providerId: snapshot.providerId, model: snapshot.model },
          now: now(),
        });
      }),
    // Records the composer's choice only. The reply itself is counted once, by
    // turn id, when the runtime sees the user's turn end.
    noteUserTurn: ({ agentRunId, intent }) => {
      const releaseInterruption = intent === "take-over" ? interruptRun(agentRunId) : () => {};
      return command(agentRunId, (aggregate) => {
        if (intent === "take-over") {
          userTurnIntents.delete(agentRunId);
          return pauseAgentRun({ aggregate, reason: "taken-over", now: now() });
        }
        if (!isActiveAgentRunState(aggregate.agentRun.state)) {
          throw new AgentRunCommandError("not-active", "This run has already ended.");
        }
        userTurnIntents.set(agentRunId, intent);
        return { agentRun: aggregate.agentRun, upserts: [], events: [] };
      }).finally(releaseInterruption);
    },
    cancel: ({ agentRunId }, guard) => {
      guard?.(requireAggregate(agentRunId).agentRun);
      const releaseInterruption = interruptRun(agentRunId);
      return command(agentRunId, (aggregate) => {
        guard?.(aggregate.agentRun);
        return cancelAgentRun({ aggregate, now: now() });
      }).finally(releaseInterruption);
    },
    getForGrant: ({ agentRunKey }) =>
      enqueueGrant(agentRunKey, () => {
        const { grant, aggregate } = requireGrant(agentRunKey);
        const record = currentStageRecord(aggregate);
        if (record.stageId !== grant.stageId || record.attempt !== grant.attempt) {
          throw new AgentRunCommandError(
            "stale-identity",
            "The run has moved on from this turn's stage.",
          );
        }
        return { ...buildAgentRunBriefing(aggregate), ...(store.readResources?.(aggregate.agentRun.id) ? { resources: store.readResources!(aggregate.agentRun.id)!, stageTurnIds: store.listEventsByKind(aggregate.agentRun.id, ["turn-linked"]).filter((event) => event.detail.stageId === grant.stageId && event.detail.attempt === grant.attempt).map((event) => String(event.detail.turnId)) } : {}) };
      }),
    reportStage: ({ agentRunKey, report }) =>
      enqueueGrant(agentRunKey, async () => {
        const { grant, aggregate } = requireGrant(agentRunKey);
        const input = StageCompleteReportInputSchema.parse(report);
        const stage = workflowStageAt(aggregate.agentRun, aggregate.agentRun.currentStageIndex);
        if (stage.kind !== "ai") refuse("Stave action stages finish through their host action result, not a stage report.");
        // Stave matches criteria only by exact text. A paraphrase would record a
        // report that halts the run for its user, so it is refused here while the
        // agent can still restate it in this turn.
        const record = currentStageRecord(aggregate);
        if (record.stageId === grant.stageId && record.attempt === grant.attempt) {
          const unreported = unreportedStageCriteria(aggregate, record, input);
          if (unreported.length) refuse(describeUnreportedCriteria(unreported));
        }
        // Refuse stale grants/report limits before allocating any saved entries.
        recordStageReport({ aggregate, expected: { stageId: grant.stageId, attempt: grant.attempt }, report: { outcome: "complete", ...input, artifacts: [] }, turnId: grant.turnId, now: now() });
        const archived = await deps.archiveReportArtifacts?.({ artifacts: input.artifacts, previousArtifacts: aggregate.stages.flatMap((entry) => entry.report?.outcome === "complete" ? entry.report.artifacts : []), workspaceId: aggregate.agentRun.workspaceId, agentRunId: aggregate.agentRun.id, taskId: aggregate.agentRun.leadTaskId, turnId: grant.turnId });
        const artifacts = archived?.artifacts ?? input.artifacts;
        try {
          // Also for work that may end the run unreviewed: the skip compares this revision with the facts read after the turn.
          const needsRevision = Boolean(record.facts?.workspaceScripts?.length) || input.reviewVerdict !== undefined || hasInheritedWorkspaceChecks(aggregate) || stage.acceptanceCriteria?.some((criterion) => criterion.verification === "stave-check") || Boolean(skippableWorkReviewStage(aggregate.agentRun));
          const cwd = needsRevision && deps.readWorkspaceRevision ? await deps.resolveWorkspacePath(aggregate.agentRun.workspaceId) : null;
          const workspaceRevision = needsRevision ? cwd ? await deps.readWorkspaceRevision!(cwd).catch(() => ({ status: "unknown" as const, reason: "unavailable" as const })) : { status: "unknown" as const, reason: "unavailable" as const } : undefined;
          let independentReview: IndependentReview | undefined;
          if (input.reviewVerdict && isPinnedReviewerStage(stage) && deps.readIndependentReview) {
            const turnIds = new Set([grant.turnId]);
            for (const event of store.listEventsByKind(aggregate.agentRun.id, ["turn-linked"])) {
              if (event.detail.stageId === grant.stageId && event.detail.attempt === grant.attempt && typeof event.detail.turnId === "string") {
                turnIds.add(event.detail.turnId);
              }
            }
            try {
              const review = deps.readIndependentReview({ workspaceId: aggregate.agentRun.workspaceId, taskId: grant.taskId, turnIds });
              independentReview = matchingIndependentReview({ reviewVerdict: input.reviewVerdict, workspaceRevision, independentReview: review });
            } catch (error) {
              console.warn("[agent-runs] failed to read independent review", error, { agentRunId: aggregate.agentRun.id });
            }
          }
          const next = applyChange(
            recordStageReport({
              aggregate,
              expected: { stageId: grant.stageId, attempt: grant.attempt },
              report: { outcome: "complete", ...input, artifacts },
              workspaceRevision,
              independentReview,
              turnId: grant.turnId,
              now: now(),
            }),
          );
          return receipt(next, describeStageReportReceipt(next));
        } catch (error) {
          // A post-commit notification/read failure must not remove pages already recorded.
          const persisted = store.getAggregate(aggregate.agentRun.id)?.stages.find((entry) => entry.stageId === record.stageId && entry.attempt === record.attempt);
          if (!persisted || persisted.reportRevision <= record.reportRevision) await archived?.discard();
          throw error;
        }
      }),
    blockStage: ({ agentRunKey, block }) =>
      enqueueGrant(agentRunKey, () => {
        const { grant, aggregate } = requireGrant(agentRunKey);
        if (workflowStageAt(aggregate.agentRun, aggregate.agentRun.currentStageIndex).kind !== "ai") refuse("Stave action stages finish through their host action result, not a stage report.");
        const input = StageBlockInputSchema.parse(block);
        const next = applyChange(
          recordStageReport({
            aggregate,
            expected: { stageId: grant.stageId, attempt: grant.attempt },
            report: { outcome: "blocked", ...input },
            turnId: grant.turnId,
            now: now(),
          }),
        );
        return receipt(
          next,
          "Recorded. The run waits for the user when this turn ends; a reply in the task resumes the stage.",
        );
      }),
    waitForEvent: ({ agentRunKey, request }) =>
      enqueueGrant(agentRunKey, () => {
        const { grant, aggregate } = requireGrant(agentRunKey);
        const { agentRun } = aggregate;
        const record = currentStageRecord(aggregate);
        if (workflowStageAt(agentRun, agentRun.currentStageIndex).kind !== "ai") refuse("Stave action stages wait through their host action, not an event-wait request.");
        if (record.stageId !== grant.stageId || record.attempt !== grant.attempt) {
          throw new AgentRunCommandError("stale-identity", "The run has moved on from this turn's stage.");
        }
        if (!isActiveAgentRunState(agentRun.state)) refuse("This run has ended, so it cannot wait.");
        if (!["running", "blocked", "stuck"].includes(record.status)) refuse("The current stage is not running, so the run cannot wait in it.");
        const input = EventWaitInputSchema.parse(request);
        if (isPullRequestEventWait(input.kind) && !deps.readPullRequestWatch) refuse("This Stave cannot read pull requests, so the run cannot wait for one.");
        if (input.kind === "delegated_completion" && !deps.listCompletedDelegatedRuns) refuse("This Stave cannot read delegated work, so the run cannot wait for it.");
        const at = now();
        // Review comments and delegated work count from the start of the asking turn: what came later is new to it.
        const turnStart = deps.listRecentTurns({ workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, limit: RECENT_TURN_LIMIT })
          .find((row) => row.id === grant.turnId)?.createdAt;
        const resolved = resolveEventWaitRequest({
          input, id: randomUUID(), now: at, stageId: grant.stageId, attempt: grant.attempt, turnId: grant.turnId,
          since: turnStart ? new Date(Math.min(Date.parse(turnStart), at.getTime())) : at,
          previous: currentEventWait(agentRun, record),
        });
        if (!resolved.ok) refuse(resolved.message);
        // A delegated task is shown by the saved Agent it runs as, not its id; the label rides on the event so older builds still read the wait.
        const agentConfigId = resolved.wait.kind === "delegated_completion" && resolved.wait.target
          ? deps.delegatedTargetAgent?.({ taskId: agentRun.leadTaskId, target: resolved.wait.target }) : null;
        const targetLabel = agentConfigId ? deps.agentNames?.()[agentConfigId]?.trim().slice(0, 120) : undefined;
        const { wait } = resolved;
        applyChange({
          agentRun: { ...agentRun, eventWait: wait, updatedAt: at.toISOString() },
          // Waiting from a reply to a blocked or stuck stage takes the stage up again.
          upserts: record.status === "running" ? [] : [{ ...record, status: "running", blockReason: null, detail: null }],
          events: [{
            kind: "wait-registered",
            idempotencyKey: `${agentRun.id}:wait:${wait.id}:registered`,
            detail: {
              waitId: wait.id, waitKind: wait.kind, target: wait.target, ...(targetLabel ? { targetLabel } : {}), at: wait.at, expiresAt: wait.expiresAt,
              maxWakes: wait.maxWakes, stageId: wait.stageId, attempt: wait.attempt, turnId: wait.turnId,
              ...(agentRun.eventWait ? { replacedWaitId: agentRun.eventWait.id } : {}),
            },
          }],
        });
        return { waitId: wait.id, expiresAt: wait.expiresAt };
      }),
  };
}

function formatZodError(error: ZodError) {
  const issue = error.issues[0];
  if (!issue) return "The request was not valid.";
  const path = issue.path.join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

/**
 * Dispatches one `agent-run.invoke` request. A refused command comes back as a
 * result with its code and sentence rather than as an error, so the surface
 * can tell a stale card from a failure.
 */
export async function invokeAgentRunRuntime(
  runtime: AgentRunRuntime,
  action: HostAgentRunAction,
  args: unknown,
): Promise<AgentRunInvokeResult<unknown>> {
  try {
    return { ok: true, value: await dispatch(runtime, action, args) };
  } catch (error) {
    if (error instanceof AgentRunCommandError) {
      return { ok: false, code: error.code, message: error.message };
    }
    if (error instanceof ZodError) {
      return { ok: false, code: "invalid-args", message: formatZodError(error) };
    }
    throw error;
  }
}

function dispatch(runtime: AgentRunRuntime, action: HostAgentRunAction, args: unknown) {
  // Arguments are validated by the main-process IPC schemas and the MCP tool
  // schemas before they reach the host; start and reports re-parse their own.
  switch (action) {
    case "start":
      return runtime.startAgentRun(args as AgentRunStartInput);
    case "list":
      return runtime.list(args as AgentRunListArgs | undefined);
    case "share-report":
      return runtime.shareReport(args as { agentRunId: string; threadUrl: string });
    case "insights":
      return runtime.getInsights(args as { days?: number } | undefined);
    case "get":
      return runtime.get(args as AgentRunIdArgs);
    case "sign-off":
      return runtime.signOff(args as AgentRunStageRef);
    case "request-changes":
      return runtime.requestChanges(args as AgentRunRequestChangesArgs);
    case "reply":
      return runtime.reply(args as AgentRunRequestChangesArgs);
    case "skip-stage":
      return runtime.skipStage(args as AgentRunStageRef);
    case "retry-stage":
      return runtime.retryStage(args as AgentRunStageRef);
    case "pause":
      return runtime.pause(args as AgentRunIdArgs);
    case "resume":
      return runtime.resume(args as AgentRunIdArgs);
    case "take-over":
      return runtime.takeOver(args as AgentRunIdArgs);
    case "accept-runtime":
      return runtime.acceptRuntime(args as AgentRunIdArgs);
    case "note-user-turn":
      return runtime.noteUserTurn(args as AgentRunNoteUserTurnArgs);
    case "cancel":
      return runtime.cancel(args as AgentRunIdArgs);
    case "add-report-to-pr":
      return runtime.addReportToPullRequest(args as AgentRunIdArgs);
    case "get-for-grant":
      return runtime.getForGrant(args as { agentRunKey: string });
    case "report-stage":
      return runtime.reportStage(args as { agentRunKey: string; report: unknown });
    case "resources-for-task":
      return { rootRunId: runtime.resourceRootForTask(String((args as { taskId?: string })?.taskId ?? "")),
        helperHold: runtime.helperStartHoldForTask(String((args as { taskId?: string })?.taskId ?? "")) };
    case "request-resources":
      return runtime.requestResources(args as { agentRunKey: string; request: unknown });
    case "block-stage":
      return runtime.blockStage(args as { agentRunKey: string; block: unknown });
    case "wait-for-event":
      return runtime.waitForEvent(args as { agentRunKey: string; request: unknown });
    case "run-workspace-script":
      return runtime.runWorkspaceScript(args as { agentRunKey: string; scriptId: string });
    default:
      action satisfies never;
      throw new Error(`Unsupported run action: ${String(action)}`);
  }
}
