import { isReadOnlyDelegationPolicy, type DelegationPermissionPolicy } from "../../../src/lib/runs/delegation-policy";
import { REVIEW_AGENT_ID } from "../../../src/lib/agents/review-before-done";
import { WorktreeCreationError } from "../../../src/lib/git-worktree-creation";
import type { AgentSnapshot } from "../../../src/lib/agents/compile";
import { resolveAgentDelegationWorkspace } from "../../../src/lib/agents/delegate";
import type { AgentModel, AgentPermission, AgentWorkspace } from "../../../src/lib/agents/schema";
import {
  fallBackToParentProvider,
  resolveDelegationProvider,
  shouldCheckDelegationProvider,
} from "../../../src/lib/runs/delegation-provider";
import type { ProviderStrengthMap } from "../../../src/lib/providers/provider-strength-presets";
import type { ProviderId } from "../../../src/lib/providers/provider.types";
import { DelegatedTaskTurnError } from "./delegated-task-turn-error";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import type { RoutingDecisionObservation } from "../../../src/lib/providers/routing-decision";
import {
  buildDelegatedTaskArtifactRef,
  buildDelegatedTaskPolicy,
  buildDelegatedTaskRunId,
  buildDelegatedTaskStepId,
  DelegatedTaskActionResponseSchema,
  DelegateTaskArgsSchema,
  DelegateTaskToolInputSchema,
  DelegatedTaskDetachArgsSchema,
  DelegatedTaskFollowUpArgsSchema,
  DelegatedTaskListArgsSchema,
  DelegatedTaskListSchema,
  DelegatedTaskRetryArgsSchema,
  DelegatedTaskStopArgsSchema,
  DelegatedTaskSummarySchema,
  DELEGATED_TASK_DETACHED_REASON,
  DELEGATED_TASK_LIST_LIMIT,
  DELEGATED_TASK_RUN_KIND,
  DELEGATED_TASK_STEP_KIND,
  DELEGATED_TASK_STOPPED_REASON,
  delegatedTaskResultReceipt,
  delegatedTaskWaitingReason,
  delegatedTaskWaitsForPerson,
  resolveDelegatedTaskWaitSeconds,
  describeDelegatedTaskRejection,
  isActiveDelegatedTaskPhase,
  isDelegatedTaskWorking,
  delegatedTaskMcpAnswerAt,
  delegatedTaskAnswerTurnId,
  MCP_DELEGATION_FOLLOW_UP_WINDOW_MS,
  MCP_DELEGATION_ANSWERED_CODE,
  DETACHED_FOLLOW_UP_WINDOW_MS,
  DELEGATED_TURN_COMPLETED_CODE,
  delegatedTaskFinishedAt,
  delegatedTaskTurnEndedAt,
  describeDelegationQueueHold,
  isQueuedDelegatedTask,
  type DelegationQueueHold,
  isReservedDelegationKey,
  resolveDelegatedTaskControls,
  toDelegatedTaskSummary,
  validateDelegatedTaskIdentity,
  type DelegatedTaskActionResponse,
  type DelegateTaskArgs,
  type DelegatedTaskRequestContext,
  type DelegatedTaskAccess,
  type DelegatedTaskEffort,
  type DelegatedTaskExpectedIdentity,
  type DelegatedTaskLifecycle,
  type DelegatedTaskPermissionProfile,
  type DelegatedTaskRejectionReason,
  type DelegatedTaskSummary,
} from "../../../src/lib/runs/delegated-task";
import { withUserLanguage } from "../../../src/lib/supervision/reply-language";
import {
  createPendingRun,
  createPendingRunStep,
  RUN_LEDGER_SCHEMA_VERSION,
  RUN_QUEUED_CODE,
  RUN_QUEUE_DROPPED_CODE,
  type RunReceiptDetail,
  type RunReceiptRecord,
  type RunRecord,
  type RunStepRecord,
  type RunStepTarget,
  boundResponseText,
} from "../../../src/lib/runs/run-domain";
import type { RunLedgerTransitionResult } from "../../persistence/run-ledger-store";
import {
  collectOwedDelegatedTaskAnswers,
  type DelegatedTaskAnswersArgs,
  type DelegatedTaskAnswerStore,
} from "../../../src/lib/runs/delegated-task-answers";
import { ReviewRevisionArgsSchema } from "../../../src/lib/reviews/review-revision";
import { revisionsMatch, type WorkspaceRevision } from "../../../src/lib/agent-runs/verification-contract";
import { captureReviewRevision, reviewRevisionState } from "./review-workspace-revisions";
import type { AgentRunDetail } from "../../../src/lib/agent-runs/api";
import type { DelegatedAgentRunStart, DelegatedAgentRunRead } from "../../../src/lib/agent-runs/delegated-run";
import { readDelegatedAgentCompletion } from "../../../src/lib/agent-runs/delegated-completion";
import { buildDelegatedTaskRuntimeOptions } from "../../../src/lib/runs/delegated-task-runtime";
import { selectedProviderAccount, type ProviderAccountSelection } from "../../../src/lib/providers/provider-account-selection";
import { getModelCapability } from "../../../src/lib/providers/model-catalog";
import { admitDelegationUsage, type ProviderUsageSummary, type TeamProviderId } from "../../../src/lib/agent-runs/provider-usage";
import { formatAgentRunReportMarkdown } from "../../../src/lib/agent-runs/report-markdown";
import { currentStageRecord } from "../../../src/lib/agent-runs/domain";
import { REPLY_QUEUE_EVENT_KIND } from "../../../src/lib/agent-runs/reply-queue";
import { i18n } from "../../../src/i18n/runtime";
import { z } from "zod";
import { USAGE_LIMIT_UNAVAILABLE_RETRY_MS } from "../../../src/lib/agent-runs/usage-limit";
import { dailyUsageWindow } from "../../../src/lib/usage/daily-limit";

/**
 * The delegated-task half of the run ledger. It records delegation; it never
 * executes. Creating the delegated task and running its turns is the normal task
 * machinery's job, reached through the injected host port, so a child is a real
 * Stave task that survives a restart rather than an in-process worker.
 */

export interface DelegatedTaskLedgerPort {
  resumeRunStep?: (args: { runId: string; stepId: string; executionId: string; idempotencyKey: string; now: string; detail?: unknown; reenter?: boolean }) => RunLedgerTransitionResult;
  /** Holds a delegation that cannot start yet. Absent, such a delegation is refused as before. */
  queueRunStep?: (args: { run: RunRecord; step: RunStepRecord; idempotencyKey: string; expectedUnstartedExecutionId?: string; expectedRetryExecutionId?: string; detail?: unknown; now: string }) => RunLedgerTransitionResult;
  getRunAggregate(args: { runId: string; stepId: string }): {
    run: RunRecord;
    step: RunStepRecord;
  } | null;
  claimRunStep(args: {
    run: RunRecord;
    step: RunStepRecord;
    executionId: string;
    idempotencyKey: string;
    detail?: unknown;
    now: string;
  }): RunLedgerTransitionResult;
  markRunStepWaiting(args: {
    runId: string;
    stepId: string;
    executionId: string;
    idempotencyKey: string;
    detail?: unknown;
    reenter?: boolean;
    now: string;
  }): RunLedgerTransitionResult;
  listRunReceipts(args: { runId: string }): RunReceiptRecord[];
  /** Which subagent answers the parent's turns carried. */
  delegatedAnswers: DelegatedTaskAnswerStore;
  completeRunStep(args: {
    runId: string;
    stepId: string;
    executionId: string;
    idempotencyKey: string;
    resultArtifactRef: string;
    detail?: unknown;
    now: string;
  }): RunLedgerTransitionResult;
  failRunStep(args: {
    runId: string;
    stepId: string;
    executionId: string;
    idempotencyKey: string;
    error: string;
    detail?: unknown;
    now: string;
  }): RunLedgerTransitionResult;
  cancelRunStep(args: {
    runId: string;
    stepId: string;
    idempotencyKey: string;
    expectedExecutionId?: string;
    detail?: unknown;
    error?: string;
    now: string;
  }): RunLedgerTransitionResult;
  interruptRunStep(args: {
    runId: string;
    stepId: string;
    idempotencyKey: string;
    error: string;
    now: string;
  }): RunLedgerTransitionResult;
  setRunStepTarget(args: {
    runId: string;
    stepId: string;
    target: RunStepTarget;
    expectedExecutionId?: string;
    expectedTurnExecutionId?: string;
  }): boolean;
  listRunAggregatesByOrigin(args: {
    originKind: string;
    originId: string;
    limit: number;
  }): Array<{ run: RunRecord; step: RunStepRecord }>;
  listActiveRunAggregatesByStepKind(args: { kind: "delegated-task-turn" }): Array<{
    run: RunRecord;
    step: RunStepRecord;
  }>;
  listRunAggregatesByOwnedTask(args: {
    taskId: string;
    limit: number;
  }): Array<{ run: RunRecord; step: RunStepRecord }>;
}

export interface DelegatedTaskWorkspaceLocation {
  workspaceId: string;
  workspacePath: string;
  repositoryPath: string;
}

export type CreatedDelegatedTaskWorkspace = DelegatedTaskWorkspaceLocation & { branch: string };

export interface DelegatedTaskHostPort {
  runAgentRun?: (args: DelegatedAgentRunStart & { onPrepared: () => Promise<boolean> }) => Promise<AgentRunDetail>;
  readAgentRun?: (args: { agentRunId: string }) => Promise<DelegatedAgentRunRead | null>;
  stopAgentRun?: (args: { agentRunId: string; workspaceId: string; taskId: string }) => Promise<unknown>;
  /** Continues a supervised child's Run stage that stopped for a person with its parent's bounded reply. */
  replyAgentRun?: (args: { agentRunId: string; stageId: string; attempt: number; feedback: string }) => Promise<unknown>;
  resolveWorkspace(args: {
    workspaceId: string;
  }): Promise<DelegatedTaskWorkspaceLocation | null>;
  createWorkspace(args: {
    origin: import("../../persistence/task-workspace-origins").WorkspaceOrigin;
    repositoryPath: string;
    name: string;
    fromBranch?: string;
  }): Promise<CreatedDelegatedTaskWorkspace>;
  /**
   * "The task is gone" and "the task machinery could not be reached" are
   * different answers: the first closes a delegation, the second must never
   * close one. They are kept apart in the contract so a host that is still
   * starting up cannot be read as a child that disappeared.
   */
  getTaskStatus(args: {
    workspaceId: string;
    taskId: string;
    turnId?: string;
  }): Promise<
    | {
        ok: true;
        activeTurnId: string | null;
        latestTurnId: string | null;
        latestTurnCompletedAt: string | null;
        latestTurnError: string | null;
        latestTurnOutcome?:
          | import("../../persistence/turn-terminal-receipt").TurnTerminalOutcome
          | null;
        /** The targeted turn's final answer, when it wrote one. */
        latestAssistantText?: string | null;
      }
    | { ok: false; reason: "missing" | "unavailable" }
  >;
  runTask(args: {
    workspaceId: string;
    taskId: string;
    title?: string;
    prompt: string;
    providerId: "claude-code" | "codex";
    model?: string;
    effort?: DelegateTaskArgs["effort"];
    permissionProfile: DelegateTaskArgs["permissionProfile"];
    permissionPolicy?: DelegationPermissionPolicy;
    /**
     * Stamped onto the delegated task row when the row is first created, so the
     * renderer can tell a delegated child from a peer task without reading the
     * ledger. The ledger remains the source of truth for the delegation itself.
     */
    parentTaskId: string;
    /** The accounts of the request that asked for this turn. */
    accounts?: ProviderAccountSelection;
    delegationBrief?: string;
    delegatedMcpServer?: string;
    /** Persist the exact execution identity before waiting for completion. */
    onStarted?: (turnId: string) => void;
  }): Promise<{ turnId: string; responseText?: string }>;
  stopTask(args: { workspaceId: string; taskId: string; expectedTurnId: string }): Promise<unknown>;
  /**
   * Clears the `parentTaskId` stamped by `runTask`, so a detached child
   * re-enters ordinary workspace task listings. Without it the listing
   * predicate keeps the task hidden forever — a possibly still-running
   * session nobody can find once the parent is archived.
   */
  releaseTaskParent(args: {
    workspaceId: string;
    taskId: string;
  }): Promise<unknown>;
}

/** The Stave turn calling `stave_delegate_task`, from the host's caller grant. */
export interface DelegateCaller {
  taskId: string;
  workspaceId: string | null;
  providerId?: ProviderId;
  /** The calling turn; absent for a caller that cannot name one. */
  turnId?: string;
  /** The agent run this turn belongs to, when it is a stage or reply turn of one. */
  agentRunId?: string;
  accounts?: ProviderAccountSelection;
}

type McpDelegationAccountResolution = { ok: true; accountProfileId: string; label: string; model: string } | { ok: false; message: string };

type McpDelegationTarget = Pick<RunReceiptDetail, "targetAccountProfileId" | "targetAccountLabel" | "server" | "mcpSource">;

function mcpSourceFor(providerId: ProviderId | undefined, accounts?: ProviderAccountSelection): RunReceiptDetail["mcpSource"] {
  if (providerId === "codex") return { providerId };
  if (providerId === "claude-code") return { providerId, accountProfileId: selectedProviderAccount(providerId, accounts) };
  return undefined;
}

interface DelegationDefaults {
  useAgentWorkspace?: boolean;
  generatedWorkspaceName?: boolean;
  parentTurnId?: string;
  inheritedEffort?: DelegatedTaskEffort;
  accounts?: ProviderAccountSelection;
  usageCheck?: { override: boolean };
  mcpTarget?: McpDelegationTarget;
}

interface DelegatedTaskCoordinatorDependencies {
  admissionWait?: (args: { taskId: string; waiting: boolean }) => Promise<unknown>;
  canStopTask?: (args: { workspaceId: string; taskId: string }) => Promise<boolean>;
  dailyUsageLimit?: (providerId: "claude-code" | "codex") => Promise<string | null>;
  cancelTurnRoute?: (requestId: string) => Promise<unknown>;
  resolveTurnRoute?: (input: import("../../../src/lib/routing/constrained-route").ConstrainedRouteInput) => Promise<import("../../../src/lib/routing/constrained-route").ConstrainedRouteResult>;
  getLedger: (() => DelegatedTaskLedgerPort) | (() => Promise<DelegatedTaskLedgerPort>);
  host: DelegatedTaskHostPort;
  archiveUnclaimedWorkspace?: (workspace: CreatedDelegatedTaskWorkspace) => Promise<boolean>;
  concurrencyLimit: number;
  readResourceRoot?: (parentTaskId: string) => string | null | Promise<string | null>;
  /**
   * Why the parent's agent run cannot start one more supervised helper right
   * now although it will be able to later; null when it can, or when the
   * reason will not clear by itself (that one is refused where it is found).
   */
  readHelperHold?: (parentTaskId: string) => DelegationQueueHold | null | Promise<DelegationQueueHold | null>;
  /** How often a non-empty queue is looked at again. A wait can clear without any delegation changing. */
  queuePollMs?: number;
  now?: () => string;
  createExecutionId?: () => string;
  onError?: (error: unknown, context: { scope: string; runId: string }) => void;
  onChange?: (args: { parentTaskId: string }) => void;
  /**
   * Applies `agentConfigId` to a delegation: the agent's options on the
   * request, or a refusal with the reason. Absent, a delegation naming an
   * agent is refused, because it cannot be honoured.
   */
  /** The commit checked out at a path; null when it cannot be read. Needed for `expectedHead`. */
  resolvePermissionPolicy?: (args: { parentTaskId: string; delegatedTaskId: string; providerId: "claude-code" | "codex"; permissionProfile?: DelegatedTaskPermissionProfile; access?: DelegatedTaskAccess; requestedProfile?: DelegatedTaskPermissionProfile; agentConfigId?: string; agentPermission?: AgentPermission }) => Promise<DelegationPermissionPolicy>;
  /**
   * The provider and effort of the parent's latest turn, for what a tool call
   * leaves out. Null (or absent) when unknown: the call must then name a provider.
   */
  resolveParentDefaults?: (args: { parentTaskId: string }) => Promise<{
    providerId: "claude-code" | "codex";
    effort?: DelegatedTaskEffort;
  } | null>;
  recordAgentAssignment?: (args: {
    snapshot: AgentSnapshot; standards?: string; executionId: string;
    target: RunStepTarget; repositoryPath: string; prompt: string; model?: string;
  }) => Promise<void>;
  readHead?: (workspacePath: string) => Promise<string | null>;
  readWorkspaceRevision?: (workspacePath: string) => Promise<WorkspaceRevision>;
  /**
   * The saved agent's model choice, read before the provider is decided so a
   * Fixed agent runs on its own provider and an Auto agent's preferred
   * provider is honoured. Null when there is no such active agent; absent,
   * the provider is the request's or the parent's.
   */
  readAgentModel?: (agentConfigId: string) => AgentModel | null | Promise<AgentModel | null>;
  /**
   * The Provider strengths table when Stave Auto and the table are on, else
   * null. A delegation follows it only for a saved agent's declared task class.
   */
  resolveDelegationStrengths?: () => Promise<ProviderStrengthMap | null>;
  /**
   * Whether a provider's CLI is installed here, so it can run a delegated task.
   * Checked only for a preferred provider that differs from the parent's; a
   * failed check counts as available, so the child reports its own error.
   */
  isProviderAvailable?: (providerId: "claude-code" | "codex") => Promise<boolean>;
  /**
   * Both providers' account usage for the calling turn's accounts, from the
   * readings Stave already holds. A model's new delegation is admitted against
   * it; null or a failed read admits, since unknown usage is not a refusal.
   */
  readProviderUsage?: (accounts: ProviderAccountSelection | undefined) => Promise<Record<TeamProviderId, ProviderUsageSummary> | null>;
  /**
   * The Claude account a call's `account` names, when the calling account may
   * hand MCP work to it (`provider-accounts/mcp-delegation.ts`), and the model
   * that work runs on. Absent, `account` is refused.
   */
  resolveMcpDelegationAccount?: (args: { callerProviderId?: ProviderId; callerAccountProfileId: string; account: string }) =>
    | McpDelegationAccountResolution
    | Promise<McpDelegationAccountResolution>;
  buildMcpDelegationBrief?: (args: { accountLabel: string; server?: string }) => string;
  applyAgent?: (
    args: DelegateTaskArgs,
  ) => Promise<
    | { ok: true; args: DelegateTaskArgs; agentContentHash: string; workspaceMode?: AgentWorkspace; snapshot?: AgentSnapshot; standards?: string }
    | { ok: false; message: string }
  >;
}

function hashDelegatedTaskInput(args: DelegateTaskArgs, agentContentHash?: string | null, targetAccountProfileId?: string) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        prompt: args.prompt,
        providerId: args.providerId,
        model: args.model ?? null,
        effort: args.effort ?? null,
        permissionProfile: args.permissionProfile ?? "inherit",
        // Only when narrowed, so hashes recorded before `access` existed still match.
        ...(args.access === "read-only" ? { access: args.access } : {}),
        lifecycle: args.lifecycle,
        ...(args.lifecycle === "supervised" ? { maxTurns: args.maxTurns ?? 30 } : {}),
        workspace: args.workspace,
        ...(agentContentHash ? { agentContentHash } : {}),
        ...(targetAccountProfileId ? { targetAccountProfileId } : {}),
      }),
    )
    .digest("hex");
}

/**
 * The key a tool call gets when it names none: readable from the prompt, and
 * fixed by everything that makes it a different request — the parent, the
 * provider, the model and the prompt — so sending the same call again names
 * the same child instead of starting a second one.
 */
export function deriveDelegationKey(args: {
  parentTaskId: string;
  /** The provider the delegation resolved to, not only the one the call named. */
  providerId: "claude-code" | "codex";
  model?: string;
  prompt: string;
  /** Distinguishes the same prompt sent to two agents; absent keeps older keys. */
  agentConfigId?: string;
  targetAccountProfileId?: string;
}) {
  const digest = createHash("sha256")
    .update(JSON.stringify([
      args.parentTaskId,
      args.providerId,
      args.model ?? null,
      args.prompt,
      ...(args.agentConfigId ? [args.agentConfigId] : []),
      ...(args.targetAccountProfileId ? [{ targetAccountProfileId: args.targetAccountProfileId }] : []),
    ]))
    .digest("hex");
  const slug = args.prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  const key = `${slug || "task"}-${digest.slice(0, 12)}`;
  // A prompt that reads "Stave review …" must not land on the composer's keys.
  return isReservedDelegationKey(key) ? `task-${key}` : key;
}

/**
 * A deterministic task id keeps the delegation's identity outside the ledger
 * consistent with the identity inside it: the ledger row is written with the
 * child's id *before* the task exists, so a crash between the two leaves a
 * recorded child rather than an orphan.
 */
function deriveDelegatedTaskId(runId: string) {
  const digest = createHash("sha256").update(runId).digest("hex");
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    digest.slice(12, 16),
    digest.slice(16, 20),
    digest.slice(20, 32),
  ].join("-");
}

function isPathOwnedByRepository(args: { repositoryPath: string; cwd: string }) {
  if (!path.isAbsolute(args.repositoryPath) || !path.isAbsolute(args.cwd)) {
    return false;
  }
  const repositoryPath = path.resolve(args.repositoryPath);
  const cwd = path.resolve(args.cwd);
  if (repositoryPath === path.parse(repositoryPath).root) {
    return false;
  }
  const relative = path.relative(repositoryPath, cwd);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

function sanitizeChildError(error: unknown) {
  const message =
    error instanceof Error
      ? error.message.trim()
      : typeof error === "string"
        ? error.trim()
        : "";
  return (message || "The delegated task failed to start.").slice(0, 1_000);
}

const TRANSITION_REASONS: ReadonlySet<string> = new Set([
  "already-active",
  "already-completed",
  "attempt-limit-reached",
  "cancelled",
  "input-mismatch",
  "invalid-state",
  "not-found",
  "run-conflict",
  // A step whose execution moved on is a stale caller, not an unknown state:
  // the distinction is what lets a refused control say why it was refused.
  "stale-execution",
  "step-conflict",
  "workspace-writer-busy",
]);

function toRejectionReason(reason: string): DelegatedTaskRejectionReason {
  return TRANSITION_REASONS.has(reason)
    ? (reason as DelegatedTaskRejectionReason)
    : "invalid-state";
}

function acceptedReceiptForRun(
  ledger: Pick<DelegatedTaskLedgerPort, "listRunReceipts">,
  runId: string,
  attempt: number,
) {
  return ledger
    .listRunReceipts({ runId })
    .findLast(
      (receipt) =>
        receipt.type === "accepted" && receipt.detail?.attempt === attempt,
    );
}

/** Store only a read-only Reviewer's verdict on the clean commit it was pinned to. */
function pinnedReviewerResult(detail: AgentRunDetail, claim: RunReceiptDetail | null | undefined, providerId: RunStepTarget["providerId"]) {
  if (claim?.agentConfigId !== REVIEW_AGENT_ID || claim.workspaceMode !== "same-workspace" || !claim.expectedHead ||
      !isReadOnlyDelegationPolicy(providerId, claim.permissionPolicy)) return;
  const record = currentStageRecord(detail);
  const report = record.report;
  if (record.status !== "completed" || report?.outcome !== "complete" || !report.reviewVerdict) return;
  const revision = report.workspaceRevision;
  if (revision?.status !== "known" || !revision.cleanCommit?.startsWith(claim.expectedHead.toLowerCase()) ||
      record.startHeadSha !== revision.cleanCommit || !revisionsMatch(revision, record.facts?.workspaceRevision)) return;
  return { reviewVerdict: report.reviewVerdict, reviewCompletedRevision: revision };
}

function accountsForDelegatedTurn(accounts: ProviderAccountSelection | undefined, targetAccountProfileId?: string) {
  return targetAccountProfileId ? { ...accounts, claudeAccountProfileId: targetAccountProfileId } : accounts;
}

function summaryFromTransition(
  ledger: Pick<DelegatedTaskLedgerPort, "listRunReceipts">,
  transition: RunLedgerTransitionResult,
): DelegatedTaskSummary | null {
  if (!transition.run || !transition.step) {
    return null;
  }
  return summaryFromAggregate(ledger, { run: transition.run, step: transition.step });
}

function summaryFromAggregate(
  ledger: Pick<DelegatedTaskLedgerPort, "listRunReceipts">,
  aggregate: { run: RunRecord; step: RunStepRecord },
  delivery?: DelegatedTaskAnswerStore,
): DelegatedTaskSummary | null {
  const receipts = ledger.listRunReceipts({ runId: aggregate.run.id });
  const resultReceipt = delegatedTaskResultReceipt(receipts, aggregate.step);
  const summary = toDelegatedTaskSummary({
    run: aggregate.run,
    step: aggregate.step,
    acceptedReceipt: receipts.find(
      (receipt) => receipt.type === "accepted" && receipt.detail?.attempt === aggregate.step.attempt,
    ),
    resultReceipt,
    mcpAnswerAt: delegatedTaskMcpAnswerAt(receipts, aggregate.step),
    turnEndedAt: delegatedTaskTurnEndedAt(receipts, aggregate.step),
    waitingReason: delegatedTaskWaitingReason(receipts, aggregate.step),
    waitsForPerson: delegatedTaskWaitsForPerson(receipts, aggregate.step),
  });
  if (summary && resultReceipt && delivery?.wasCarried) {
    summary.resultCarried = delivery.wasCarried(aggregate.run.id, resultReceipt.sequence);
  }
  return summary;
}

function rejected(
  reason: DelegatedTaskRejectionReason,
  child: DelegatedTaskSummary | null = null,
  message?: string,
): DelegatedTaskActionResponse {
  return DelegatedTaskActionResponseSchema.parse({
    accepted: false,
    duplicate: false,
    reason,
    message: message ?? describeDelegatedTaskRejection(reason),
    child,
  });
}

function accepted(args: {
  duplicate: boolean;
  child: DelegatedTaskSummary | null;
}): DelegatedTaskActionResponse {
  return DelegatedTaskActionResponseSchema.parse({
    accepted: true,
    duplicate: args.duplicate,
    reason: null,
    message: null,
    child: args.child,
  });
}

export function createDelegatedTaskCoordinator(
  dependencies: DelegatedTaskCoordinatorDependencies,
) {
  const now = dependencies.now ?? (() => new Date().toISOString());
  const createExecutionId = dependencies.createExecutionId ?? randomUUID;
  const inFlightByStepId = new Map<string, Promise<void>>();

  const followUpTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const getLedger = async () => dependencies.getLedger();
  // Read-only source watermarks suppress out-of-order observations without a receipt per event.
  const supervisorSequences = new Map<string, number>();

  const reportError = (
    error: unknown,
    context: { scope: string; runId: string },
  ) => {
    dependencies.onError?.(error, context);
  };

  /**
   * A delegation changes phase on its own schedule — a turn ends, a restart
   * reconciles — so the parent surface is told rather than left to poll for it.
   */
  const notifyChanged = (parentTaskId: string) => {
    try {
      dependencies.onChange?.({ parentTaskId });
    } catch (error) {
      reportError(error, { scope: "notify-change", runId: parentTaskId });
    }
    // A child that settled may have freed the slot a queued one waits for.
    scheduleQueuePass();
  };

  const clearMcpFollowUpExpiry = (stepId: string) => {
    clearTimeout(followUpTimers.get(stepId));
    followUpTimers.delete(stepId);
  };

  /** When an open child's follow-up window ends: it is then recorded completed. */
  const followUpWindowEnd = (child: DelegatedTaskSummary) => {
    const finishedAt = child.phase === "waiting" ? delegatedTaskFinishedAt(child) : null;
    return finishedAt ? Date.parse(finishedAt) + (child.mcpAnswerAt ? MCP_DELEGATION_FOLLOW_UP_WINDOW_MS : DETACHED_FOLLOW_UP_WINDOW_MS) : null;
  };

  /**
   * Records a finished open child (an answered account delegation, a detached
   * helper whose turn ended) completed once its follow-up window is over, so
   * finished work never needs a stop to leave the active list.
   */
  const expireMcpFollowUp = (ledger: DelegatedTaskLedgerPort, child: DelegatedTaskSummary) => {
    const windowEnd = followUpWindowEnd(child);
    if (windowEnd === null) return false;
    const timestamp = now();
    if (Date.parse(timestamp) < windowEnd) return false;
    const step = ledger.getRunAggregate(child)?.step;
    if (!step?.executionId || !step.target?.turnId || step.status !== "waiting" || step.target.turnId !== child.delegatedTurnId) return false;
    const transition = ledger.completeRunStep({
      runId: child.runId, stepId: child.stepId, executionId: step.executionId,
      idempotencyKey: `child:${step.executionId}:${child.mcpAnswerAt ? "mcp-follow-up-expired" : "follow-up-window-ended"}`,
      resultArtifactRef: buildDelegatedTaskArtifactRef({
        workspaceId: step.target.workspaceId, taskId: step.target.taskId, turnId: step.target.turnId,
      }),
      now: timestamp,
    });
    if (transition.accepted) {
      clearMcpFollowUpExpiry(child.stepId);
      if (!transition.duplicate) notifyChanged(child.parentTaskId);
    }
    return transition.accepted;
  };

  const scheduleMcpFollowUpExpiry = (child: DelegatedTaskSummary) => {
    const windowEnd = followUpWindowEnd(child);
    if (windowEnd === null || followUpTimers.has(child.stepId)) return;
    const { runId, stepId } = child;
    const remaining = windowEnd - Date.parse(now());
    const timer = setTimeout(() => {
      followUpTimers.delete(stepId);
      void getLedger().then((ledger) => {
        const aggregate = ledger.getRunAggregate({ runId, stepId });
        const current = aggregate && summaryFromAggregate(ledger, aggregate);
        if (current && !expireMcpFollowUp(ledger, current)) scheduleMcpFollowUpExpiry(current);
      }).catch((error) => reportError(error, { scope: "mcp-follow-up-expiry", runId }));
    }, Math.max(0, remaining));
    timer.unref?.();
    followUpTimers.set(stepId, timer);
  };

  /** A fresh turn identity, so a late settle of an earlier turn cannot land on this one. */
  const nextTurnTarget = (target: RunStepTarget): RunStepTarget =>
    ({ ...target, turnExecutionId: randomUUID(), turnId: null });

  /**
   * Writers no longer share a checkout: a writing subagent gets its own
   * worktree unless the caller explicitly asks for the same workspace, and
   * then only while no other writing subagent is live there. Read-only
   * subagents run beside anything.
   */
  type WriterRequest = { workspaceId: string; runId: string; policy?: DelegationPermissionPolicy; providerId: "claude-code" | "codex" };
  const sameWorkspaceWriters = (ledger: DelegatedTaskLedgerPort, args: WriterRequest) => {
    if (isReadOnlyDelegationPolicy(args.providerId, args.policy)) return [];
    return ledger.listActiveRunAggregatesByStepKind({ kind: DELEGATED_TASK_STEP_KIND }).filter((aggregate) => {
      const target = aggregate.step.target;
      if (!target || aggregate.run.id === args.runId || target.workspaceId !== args.workspaceId) return false;
      // A queued subagent has not started: it writes nothing yet.
      if (aggregate.step.status === "pending" && !aggregate.step.executionId) return false;
      // A parked detached subagent is not writing between its turns.
      if (aggregate.step.status === "waiting" && !inFlightByStepId.has(aggregate.step.id) &&
          !acceptedReceiptForRun(ledger, aggregate.run.id, aggregate.step.attempt)?.detail?.agentRunId) return false;
      const policy = acceptedReceiptForRun(ledger, aggregate.run.id, aggregate.step.attempt)?.detail?.permissionPolicy;
      return !isReadOnlyDelegationPolicy(target.providerId, policy);
    });
  };
  const sameWorkspaceWriter = (ledger: DelegatedTaskLedgerPort, args: WriterRequest) =>
    sameWorkspaceWriters(ledger, args)[0] ?? null;
  /**
   * A conflicting writer may be a row a restart left running whose own parent
   * has not reconciled since: each parent reconciles only its own children. So
   * before a writer is refused, only the rows that refuse it are reconciled;
   * no other parent's pass is waited on. The `sameWorkspaceWriter` check that
   * follows then sees whether they are still live.
   */
  const revalidateSameWorkspaceWriters = async (ledger: DelegatedTaskLedgerPort, args: WriterRequest) => {
    const conflicts = sameWorkspaceWriters(ledger, args);
    if (conflicts.length === 0) return;
    await reconcile({ runIds: new Set(conflicts.map(({ run }) => run.id)) })
      .catch((error) => reportError(error, { scope: "reconcile-writer", runId: args.runId }));
  };

  const writerBusy = (holder: { run: RunRecord; step: RunStepRecord }, child: DelegatedTaskSummary | null) =>
    rejected("workspace-writer-busy", child,
      `Subagent ${holder.step.target?.taskId ?? holder.step.id} is already writing in this workspace. Run this one in a new worktree, or wait for it to finish.`);

  /**
   * Turn the child's outcome into a ledger receipt. Detached and account
   * delegations park in `waiting` so the same child can take follow-ups.
   */
  const settleAfterTurn = (args: {
    ledger: DelegatedTaskLedgerPort;
    runId: string;
    stepId: string;
    executionId: string;
    lifecycle: DelegatedTaskLifecycle;
    target: RunStepTarget;
    turnId: string;
    providerId: "claude-code" | "codex";
    permissionPolicy?: DelegationPermissionPolicy;
    /** The turn's final answer, recorded bounded so the caller gets it back. */
    responseText?: string | null;
    routingDecision?: RoutingDecisionObservation;
    reviewCompletedRevision?: WorkspaceRevision;
    accountDelegation?: boolean;
  }) => {
    const timestamp = now();
    const responseText = boundResponseText(args.responseText);
    const current = args.ledger.getRunAggregate({ runId: args.runId, stepId: args.stepId });
    if (!current || current.step.executionId !== args.executionId || current.step.target?.turnExecutionId !== args.target.turnExecutionId)
      return { accepted: false as const, reason: "stale-execution" as const, run: current?.run ?? null, step: current?.step ?? null, receipts: [] as [] };
    args.ledger.setRunStepTarget({
      runId: args.runId,
      stepId: args.stepId,
      target: { ...args.target, turnId: args.turnId },
      expectedExecutionId: args.executionId,
      expectedTurnExecutionId: args.target.turnExecutionId,
    });
    if (args.lifecycle === "detached" || args.accountDelegation) {
      // Keyed per turn and allowed to re-enter `waiting`: a detached child
      // parks in `waiting` between turns, so a follow-up turn's completion
      // must still write its own receipt and move `updatedAt` instead of
      // short-circuiting as a duplicate of the first turn's settle.
      const transition = args.ledger.markRunStepWaiting({
        runId: args.runId,
        stepId: args.stepId,
        executionId: args.executionId,
        idempotencyKey: `child:${args.executionId}:turn:${args.turnId}`,
        detail: { code: args.accountDelegation ? MCP_DELEGATION_ANSWERED_CODE : DELEGATED_TURN_COMPLETED_CODE, providerId: args.providerId, ...(args.permissionPolicy ? { permissionPolicy: args.permissionPolicy } : {}), ...(responseText ? { responseText } : {}), ...(args.routingDecision ? { routingDecision: args.routingDecision } : {}) },
        reenter: true,
        now: timestamp,
      });
      const summary = summaryFromTransition(args.ledger, transition);
      if (summary) scheduleMcpFollowUpExpiry(summary);
      return transition;
    }
    return args.ledger.completeRunStep({
      runId: args.runId,
      stepId: args.stepId,
      executionId: args.executionId,
      idempotencyKey: `child:${args.executionId}:completed`,
      resultArtifactRef: buildDelegatedTaskArtifactRef({
        workspaceId: args.target.workspaceId,
        taskId: args.target.taskId,
        turnId: args.turnId,
      }),
      detail: { code: DELEGATED_TURN_COMPLETED_CODE, providerId: args.providerId,
        ...(args.routingDecision ? { routingDecision: args.routingDecision } : {}),
        ...(responseText ? { responseText } : {}),
        ...(args.reviewCompletedRevision ? { reviewCompletedRevision: args.reviewCompletedRevision } : {}) },
      now: timestamp,
    });
  };

  const settleAgentRun = (args: {
    ledger: DelegatedTaskLedgerPort; runId: string; stepId: string; executionId: string;
    target: RunStepTarget; detail: AgentRunDetail | null;
  }) => {
    const current = args.ledger.getRunAggregate({ runId: args.runId, stepId: args.stepId });
    if (!current || current.step.executionId !== args.executionId ||
        current.step.target?.turnExecutionId !== args.target.turnExecutionId || !isActiveDelegatedTaskPhase(current.step.status)) return null;
    const claim = acceptedReceiptForRun(args.ledger, args.runId, current.step.attempt);
    const agentRunId = claim?.detail?.agentRunId;
    if (!agentRunId) return null;
    const completion = readDelegatedAgentCompletion({ expected: { agentRunId, taskId: args.target.taskId, workspaceId: args.target.workspaceId }, detail: args.detail });
    const sequence = args.detail?.events.at(-1)?.sequence ?? 0;
    const latest = [...args.ledger.listRunReceipts({ runId: args.runId })].reverse()
      .find((receipt) => receipt.executionId === args.executionId && receipt.detail?.agentRunId === agentRunId && receipt.detail.supervisorSequence);
    const knownSequence = Math.max(latest?.detail?.supervisorSequence ?? 0, supervisorSequences.get(args.executionId) ?? 0);
    if (sequence && sequence < knownSequence) return null;
    if (completion.kind !== "unknown" && sequence) {
      supervisorSequences.delete(args.executionId);
      supervisorSequences.set(args.executionId, sequence);
      if (supervisorSequences.size > 500) supervisorSequences.delete(supervisorSequences.keys().next().value!);
    }
    if (completion.kind === "completed") {
      const review = pinnedReviewerResult(args.detail!, claim?.detail, args.target.providerId);
      const summary = formatAgentRunReportMarkdown(completion.report);
      // i18n-ignore: model-facing delegation response
      const responseText = review ? `Review verdict: ${review.reviewVerdict}\n\n${summary}` : summary;
      const linked = args.detail!.events.filter((event) => event.kind === "turn-linked" && typeof event.detail.turnId === "string").at(-1);
      const turnId = typeof linked?.detail.turnId === "string" ? linked.detail.turnId : null;
      args.ledger.setRunStepTarget({ runId: args.runId, stepId: args.stepId, target: { ...args.target, turnId },
        expectedExecutionId: args.executionId, expectedTurnExecutionId: args.target.turnExecutionId });
      return args.ledger.completeRunStep({ runId: args.runId, stepId: args.stepId, executionId: args.executionId,
        idempotencyKey: `child:${args.executionId}:completed`,
        resultArtifactRef: buildDelegatedTaskArtifactRef({ workspaceId: args.target.workspaceId, taskId: args.target.taskId, turnId }),
        detail: { code: "child-agent-run-completed", agentRunId, ...(sequence ? { supervisorSequence: sequence } : {}),
          ...review, responseText: boundResponseText(responseText) }, now: now() });
    }
    if (completion.kind === "cancelled")
      return args.ledger.cancelRunStep({ runId: args.runId, stepId: args.stepId, expectedExecutionId: args.executionId,
        idempotencyKey: `child:${args.executionId}:cancelled`, error: args.detail?.agentRun.reasonDetail ?? "The delegated Agent run was cancelled.", now: now() });
    // A stopped child's report (a review's findings, say) still reaches the parent as its answer.
    if (completion.kind === "stopped")
      return args.ledger.failRunStep({ runId: args.runId, stepId: args.stepId, executionId: args.executionId,
        idempotencyKey: `child:${args.executionId}:stopped`, error: args.detail?.agentRun.reasonDetail ?? "The delegated Agent reached its execution limit before completion.",
        detail: { code: "child-agent-run-stopped", agentRunId,
          ...(completion.report ? { responseText: boundResponseText(formatAgentRunReportMarkdown(completion.report)) } : {}) }, now: now() });
    if (completion.kind === "waiting") {
      const message = args.detail?.agentRun.reasonDetail ?? (args.detail ? currentStageRecord(args.detail).detail : null) ?? `Delegated Agent ${completion.reason}; open its task to respond or resume.`;
      // A usage reset resumes the child on its own; any other wait needs a person.
      const code = completion.reason === "usage-reset" ? "child-agent-run-usage-reset" : "child-agent-run-waiting";
      // The same words can mean another kind of wait (a usage pause that can no longer resume on its own).
      if (current.step.status === "waiting" && (sequence <= (latest?.detail?.supervisorSequence ?? 0) ||
          (latest?.detail?.message === message && latest?.detail?.code === code))) return null;
      return args.ledger.markRunStepWaiting({ runId: args.runId, stepId: args.stepId, executionId: args.executionId,
        idempotencyKey: `child:${args.executionId}:waiting:${sequence}`,
        detail: { code, agentRunId, ...(sequence ? { supervisorSequence: sequence } : {}), message }, reenter: true, now: now() });
    }
    if (completion.kind === "running" && current.step.status === "waiting")
      return args.ledger.resumeRunStep?.({ runId: args.runId, stepId: args.stepId, executionId: args.executionId,
        idempotencyKey: `child:${args.executionId}:resumed:${sequence}`, detail: { agentRunId, ...(sequence ? { supervisorSequence: sequence } : {}) }, reenter: true, now: now() }) ?? null;
    return null;
  };

  /**
   * Run one turn of a delegation and record what it did. The first turn of a
   * delegation and a later follow-up turn differ only in which execution owns
   * the step, so both go through here and settle the same way.
   */
  const routingRequests = new Map<string, string>();
  const runChildTurn = (args: {
    ledger: DelegatedTaskLedgerPort;
    runId: string;
    stepId: string;
    parentTaskId: string;
    executionId: string;
    target: RunStepTarget;
    scope: "start-child" | "follow-up-child";
    requeueForDailyLimit?: () => void;
    agentAssignment?: {
      snapshot: AgentSnapshot; standards?: string; repositoryPath: string;
    };
    turn: {
      prompt: string;
      title?: string;
      model?: string;
      effort?: DelegateTaskArgs["effort"];
      effortPinned?: boolean;
      permissionProfile?: DelegatedTaskPermissionProfile;
      permissionPolicy?: DelegationPermissionPolicy;
      lifecycle: DelegatedTaskLifecycle;
      agentRunId?: string;
      maxTurns?: number;
      resourceRootRunId?: string;
      /** The accounts of the request that asked for this turn; absent means System default. */
      accounts?: ProviderAccountSelection;
      mcpTarget?: McpDelegationTarget;
    };
  }) => {
    args.target = { ...args.target, turnId: null };
    args.ledger.setRunStepTarget({
      runId: args.runId,
      stepId: args.stepId,
      target: args.target,
      expectedExecutionId: args.executionId,
      expectedTurnExecutionId: args.target.turnExecutionId,
    });
    const started = (async () => {
      let routingDecision: RoutingDecisionObservation | undefined;
      try {
        // The claim is durable before this host read. Root admission sees it,
        // or this read sees a root created before the claim reached persistence.
        if (args.turn.lifecycle === "supervised" && dependencies.readResourceRoot &&
            (await dependencies.readResourceRoot(args.parentTaskId)) !== (args.turn.resourceRootRunId ?? null))
          throw new Error("The parent resource Run changed before helper execution.");
        if (args.agentAssignment) {
          if (!dependencies.recordAgentAssignment) throw new Error("Delegated Agent snapshots cannot be recorded.");
          await dependencies.recordAgentAssignment({
            ...args.agentAssignment, executionId: args.executionId, target: args.target,
            prompt: args.turn.prompt, model: args.turn.model,
          });
        }
        const requestId = crypto.randomUUID();
        if (dependencies.resolveTurnRoute) routingRequests.set(args.executionId, requestId);
        const routed = await dependencies.resolveTurnRoute?.({ requestId, workspaceId: args.target.workspaceId, taskId: args.target.taskId, parentTaskId: args.parentTaskId,
          providerId: args.target.providerId, prompt: args.turn.prompt, model: args.turn.model, effort: args.turn.effort,
          modelPinned: Boolean(args.turn.model), effortPinned: args.turn.effortPinned, accounts: args.turn.accounts,
          mcpTargetAccountProfileId: args.turn.mcpTarget?.targetAccountProfileId }).finally(() => { routingRequests.delete(args.executionId); });
        routingDecision = routed?.decision?.routing;
        const dailyRefusal = dependencies.dailyUsageLimit ? await dependencies.dailyUsageLimit(args.target.providerId) : null;
        const current = args.ledger.getRunAggregate({ runId: args.runId, stepId: args.stepId });
        if (!current || current.step.executionId !== args.executionId || (!isActiveDelegatedTaskPhase(current.step.status) && current.step.error !== DELEGATED_TASK_DETACHED_REASON)) return;
        if (dailyRefusal) {
          if (args.requeueForDailyLimit && current.step.status === "running") {
            args.requeueForDailyLimit();
            return;
          }
          throw new Error(dailyRefusal);
        }
        const model = routed?.fingerprint.model ?? args.turn.model;
        const effort = (routed?.runtimeOptions.codexReasoningEffort ?? routed?.runtimeOptions.claudeEffort ?? args.turn.effort) as DelegateTaskArgs["effort"];
        if (args.turn.lifecycle === "supervised") {
          if (!args.turn.agentRunId || !args.agentAssignment || !args.turn.permissionPolicy || !dependencies.host.runAgentRun)
            throw new Error("Supervised delegated Agent execution is unavailable.");
          const detail = await dependencies.host.runAgentRun({
            agentRunId: args.turn.agentRunId, workspaceId: args.target.workspaceId, taskId: args.target.taskId,
            title: args.turn.title ?? args.agentAssignment.snapshot.agent.name, prompt: args.turn.prompt,
            model: buildDelegatedTaskRuntimeOptions({ providerId: args.target.providerId, model }).model!,
            maxTurns: args.turn.maxTurns ?? 30,
            authority: { parentTaskId: args.parentTaskId, executionId: args.executionId,
              ...(args.turn.resourceRootRunId ? { resourceRootRunId: args.turn.resourceRootRunId } : {}),
              agentConfigId: args.agentAssignment.snapshot.agentConfigId, agentContentHash: args.agentAssignment.snapshot.contentHash,
              permissionPolicy: args.turn.permissionPolicy, modelPinned: Boolean(args.turn.model), effortPinned: args.turn.effortPinned === true, ...(effort ? { effort } : {}), ...(routed ? { allowedModels: routed.allowedModels } : {}), ...(routed?.decision?.routing ? { initialDecision: routed.decision.routing } : {}) },
            ...(args.turn.accounts ? { accounts: args.turn.accounts } : {}),
            onPrepared: async () => {
              const current = args.ledger.getRunAggregate({ runId: args.runId, stepId: args.stepId });
              return Boolean(current && current.step.executionId === args.executionId &&
                current.step.target?.turnExecutionId === args.target.turnExecutionId && isActiveDelegatedTaskPhase(current.step.status));
            },
          });
          settleAgentRun({ ...args, detail });
          return;
        }
        const { targetAccountProfileId, targetAccountLabel, server } = args.turn.mcpTarget ?? {};
        const delegationBrief = targetAccountProfileId
          ? dependencies.buildMcpDelegationBrief?.({ accountLabel: targetAccountLabel ?? targetAccountProfileId, server })
          : undefined;
        const result = await dependencies.host.runTask({
          workspaceId: args.target.workspaceId,
          taskId: args.target.taskId,
          parentTaskId: args.parentTaskId,
          title: args.turn.title,
          prompt: args.turn.prompt,
          delegationBrief,
          ...(targetAccountProfileId && server ? { delegatedMcpServer: server } : {}),
          providerId: args.target.providerId,
          model,
          effort,
          permissionProfile: args.turn.permissionProfile,
          permissionPolicy: args.turn.permissionPolicy,
          ...(args.turn.accounts ? { accounts: args.turn.accounts } : {}),
          onStarted: (turnId) => {
            const current = args.ledger.getRunAggregate({
              runId: args.runId,
              stepId: args.stepId,
            });
            if (
              current?.step.executionId !== args.executionId ||
              current.step.target?.turnExecutionId !== args.target.turnExecutionId
            )
              return;
            args.target.turnId = turnId;
            args.ledger.setRunStepTarget({
              runId: args.runId,
              stepId: args.stepId,
              target: { ...args.target, turnId },
              expectedExecutionId: args.executionId,
              expectedTurnExecutionId: args.target.turnExecutionId,
            });
            if (current.step.status === "cancelled" && current.step.error !== DELEGATED_TASK_DETACHED_REASON)
              void dependencies.host.stopTask({ workspaceId: args.target.workspaceId, taskId: args.target.taskId, expectedTurnId: turnId }).catch((error) => reportError(error, { scope: "cancel-started-child", runId: args.runId }));
            if (current.step.status === "cancelled" && current.step.error === DELEGATED_TASK_DETACHED_REASON)
              void dependencies.host.releaseTaskParent({ workspaceId: args.target.workspaceId, taskId: args.target.taskId }).catch((error) => reportError(error, { scope: "detach-started-child", runId: args.runId }));
          },
        });
        const currentRun = args.ledger.getRunAggregate({ runId: args.runId, stepId: args.stepId });
        const reviewCompletedRevision = currentRun && acceptedReceiptForRun(args.ledger, args.runId, currentRun.step.attempt)?.detail?.reviewSourceRevision
          ? await captureReviewRevision({ workspaceId: args.target.workspaceId, repositoryPath: currentRun.run.ownership.repositoryPath,
            resolveWorkspace: dependencies.host.resolveWorkspace, readRevision: dependencies.readWorkspaceRevision }) : undefined;
        settleAfterTurn({
          ledger: args.ledger,
          runId: args.runId,
          stepId: args.stepId,
          executionId: args.executionId,
          lifecycle: args.turn.lifecycle,
          target: args.target,
          turnId: result.turnId,
          providerId: args.target.providerId,
          permissionPolicy: args.turn.permissionPolicy,
          responseText: result.responseText,
          routingDecision,
          reviewCompletedRevision,
          accountDelegation: Boolean(targetAccountProfileId),
        });
      } catch (error) {
        if (args.turn.agentRunId) {
          await dependencies.host.stopAgentRun?.({ agentRunId: args.turn.agentRunId, workspaceId: args.target.workspaceId, taskId: args.target.taskId })
            .catch((stopError) => reportError(stopError, { scope: "stop-failed-supervisor", runId: args.runId }));
        }
        const current = args.ledger.getRunAggregate({
          runId: args.runId,
          stepId: args.stepId,
        });
        if (!current || current.step.executionId !== args.executionId || current.step.target?.turnExecutionId !== args.target.turnExecutionId || !isActiveDelegatedTaskPhase(current.step.status)) {
          return;
        }
        if (error instanceof DelegatedTaskTurnError) {
          if (error.outcome === "cancelled")
            args.ledger.cancelRunStep({
              runId: args.runId,
              stepId: args.stepId,
              expectedExecutionId: args.executionId,
              idempotencyKey: `child:${args.executionId}:cancelled`,
              error: error.message,
              now: now(),
            });
          else
            args.ledger.interruptRunStep({
              runId: args.runId,
              stepId: args.stepId,
              idempotencyKey: `child:${args.executionId}:unknown`,
              error: error.message,
              now: now(),
            });
          return;
        }
        args.ledger.failRunStep({
          runId: args.runId,
          stepId: args.stepId,
          executionId: args.executionId,
          idempotencyKey: `child:${args.executionId}:failed`,
          error: sanitizeChildError(error),
          detail: {
            code: "delegated-task-failure",
            providerId: args.target.providerId,
            ...(routingDecision ? { routingDecision } : {}),
          },
          now: now(),
        });
      }
    })()
      .catch((error) => {
        reportError(error, { scope: args.scope, runId: args.runId });
      })
      .finally(() => {
        if (inFlightByStepId.get(args.stepId) === started) {
          inFlightByStepId.delete(args.stepId);
        }
        notifyChanged(args.parentTaskId);
      });
    inFlightByStepId.set(args.stepId, started);
  };

  /**
   * Restart recovery. A child is a real task, so the ledger cannot assume it
   * died with the app: every active delegation is compared against the live
   * task and settled to what actually happened — still running, finished while
   * Stave was down, failed, or genuinely interrupted.
   *
   * A delegation whose task machinery could not be reached is deferred, never
   * closed. `deferred > 0` means the pass has to run again before the ledger
   * matches reality.
   *
   * Delegations are checked concurrently: each touches only its own ledger
   * row, through idempotent transitions, so one child's slow read never holds
   * back another's. `parentTaskId` limits the pass to one parent's children,
   * `runIds` to those delegations.
   */
  const reconcile = async (scope?: { taskId: string; agentRunId: string } | { parentTaskId: string } | { runIds: ReadonlySet<string> }) => {
    const ledger = await getLedger();
    const aggregates = ledger.listActiveRunAggregatesByStepKind({
      kind: DELEGATED_TASK_STEP_KIND,
    }).filter(({ run, step }) => !scope || ("runIds" in scope ? scope.runIds.has(run.id) : "parentTaskId" in scope ? run.origin.id === scope.parentTaskId : step.target?.taskId === scope.taskId &&
      acceptedReceiptForRun(ledger, run.id, step.attempt)?.detail?.agentRunId === scope.agentRunId));
    let reconciled = 0;
    let deferred = 0;
    await Promise.all(aggregates.map(async (aggregate) => {
      const summary = summaryFromAggregate(ledger, aggregate);
      const target = aggregate.step.target;
      const executionId = aggregate.step.executionId;
      // Queued, not started: nothing to compare against a live task. The queue pass starts or drops it.
      if (summary && aggregate.step.status === "pending" && !executionId) return;
      if (!summary || !target || !executionId) {
        const transition = ledger.interruptRunStep({
          runId: aggregate.run.id,
          stepId: aggregate.step.id,
          idempotencyKey: `restart:${aggregate.step.id}`,
          error: "The delegation lost its delegated task identity.",
          now: now(),
        });
        reconciled += transition.accepted ? 1 : 0;
        return;
      }
      if (inFlightByStepId.has(aggregate.step.id) && !summary.agentRunId) {
        // This process is still running the turn; its own settlement is
        // authoritative.
        return;
      }
      if (summary.phase === "waiting" && delegatedTaskFinishedAt(summary)) {
        // Finished and open for follow-ups: nothing to settle until its window ends.
        if (expireMcpFollowUp(ledger, summary)) reconciled += 1;
        else scheduleMcpFollowUpExpiry(summary);
        return;
      }
      if (summary.agentRunId) {
        const observation = await dependencies.host.readAgentRun?.({ agentRunId: summary.agentRunId }).catch(() => null) ?? null;
        if (observation && "missing" in observation && !inFlightByStepId.has(aggregate.step.id)) {
          const transition = ledger.interruptRunStep({ runId: aggregate.run.id, stepId: aggregate.step.id,
            idempotencyKey: `child:${executionId}:missing-supervisor`, error: "Delegation preparation was interrupted before its supervisor was saved. Retry explicitly.", now: now() });
          if (transition.accepted) reconciled += 1;
          return;
        }
        const detail = observation && !("missing" in observation) ? observation : null;
        if (detail?.delegationActivated === false && inFlightByStepId.has(aggregate.step.id)) return;
        if (detail?.agentRun.id === summary.agentRunId && detail.agentRun.leadTaskId === target.taskId &&
            detail.agentRun.workspaceId === target.workspaceId && !inFlightByStepId.has(aggregate.step.id) &&
            detail.agentRun.state === "paused" && detail.agentRun.turnCount === 0 &&
            detail.delegationActivated === false) {
          // A crash before admission acknowledged preparation cannot authorize replay.
          const interrupted = ledger.interruptRunStep({ runId: aggregate.run.id, stepId: aggregate.step.id,
            idempotencyKey: `child:${executionId}:unactivated`, error: "Delegation preparation was interrupted before activation. Retry explicitly.", now: now() });
          await dependencies.host.stopAgentRun?.({ agentRunId: summary.agentRunId, workspaceId: target.workspaceId, taskId: target.taskId }).catch(() => undefined);
          if (interrupted.accepted) reconciled += 1;
          return;
        }
        const transition = settleAgentRun({ ledger, runId: aggregate.run.id, stepId: aggregate.step.id,
          executionId, target, detail });
        if (transition?.accepted) reconciled += 1;
        else deferred += 1;
        return;
      }
      const status = await dependencies.host
        .getTaskStatus({
          workspaceId: target.workspaceId,
          taskId: target.taskId,
          ...(target.turnId ? { turnId: target.turnId } : {}),
        })
        .catch(() => ({ ok: false, reason: "unavailable" }) as const);
      if (!status.ok) {
        if (status.reason === "unavailable") {
          deferred += 1;
          return;
        }
        const transition = ledger.interruptRunStep({
          runId: aggregate.run.id,
          stepId: aggregate.step.id,
          idempotencyKey: `restart:${executionId}`,
          error: "The delegated task is no longer present.",
          now: now(),
        });
        reconciled += transition.accepted ? 1 : 0;
        return;
      }
      const accountDelegation = Boolean(acceptedReceiptForRun(ledger, aggregate.run.id, aggregate.step.attempt)?.detail?.targetAccountProfileId);
      if (!accountDelegation && summary.lifecycle === "detached" && summary.phase === "waiting") {
        // Parked open on purpose; whatever the child does next belongs to its
        // own task surface, not to this delegation's receipts.
        return;
      }
      if (
        status.activeTurnId &&
        (!target.turnId || status.activeTurnId === target.turnId)
      ) {
        // The child is genuinely still working — typically across a restart,
        // where no in-process watcher will settle the row when its turn ends.
        // Counting it as deferred keeps `ensureReconciled` unsettled, so the
        // next list/delegate/control read reconciles again and eventually
        // records the turn's outcome instead of leaving a `running` row (and
        // its concurrency slot) occupied forever.
        deferred += 1;
        return;
      }
      // A turn that finished before this attempt was claimed belongs to an
      // earlier attempt. Settling attempt N from attempt N-1's turn would
      // close a retry with results the retry never produced, so such a row
      // falls through to the interrupted receipt instead.
      const claimedAt = aggregate.step.startedAt;
      const isPreviousMcpAnswer = summary.phase === "waiting" && ledger.listRunReceipts({ runId: aggregate.run.id }).some((receipt) =>
        receipt.type === "waiting" && receipt.executionId === executionId && receipt.detail?.code === MCP_DELEGATION_ANSWERED_CODE &&
        delegatedTaskAnswerTurnId(receipt, aggregate.step) === status.latestTurnId);
      const staleLatestTurn = isPreviousMcpAnswer || Boolean(
        claimedAt &&
        status.latestTurnCompletedAt &&
        Date.parse(status.latestTurnCompletedAt) < Date.parse(claimedAt),
      );
      if (!staleLatestTurn && status.latestTurnOutcome === "cancelled") {
        const transition = ledger.cancelRunStep({
          runId: aggregate.run.id,
          stepId: aggregate.step.id,
          expectedExecutionId: executionId,
          idempotencyKey: `restart:${executionId}:cancelled`,
          error:
            status.latestTurnError ??
            "Provider turn was interrupted before it completed.",
          now: now(),
        });
        reconciled += transition.accepted ? 1 : 0;
        return;
      }
      if (!staleLatestTurn && status.latestTurnError) {
        const transition = ledger.failRunStep({
          runId: aggregate.run.id,
          stepId: aggregate.step.id,
          executionId,
          idempotencyKey: `restart:${executionId}:failed`,
          error: status.latestTurnError,
          detail: {
            code: "delegated-task-failure",
            providerId: target.providerId,
          },
          now: now(),
        });
        reconciled += transition.accepted ? 1 : 0;
        return;
      }
      if (
        !staleLatestTurn &&
        status.latestTurnId &&
        status.latestTurnCompletedAt &&
        status.latestTurnOutcome !== "unknown" &&
        (!target.turnId || status.latestTurnId === target.turnId)
      ) {
        const transition = settleAfterTurn({
          ledger,
          runId: aggregate.run.id,
          stepId: aggregate.step.id,
          executionId,
          lifecycle: summary.lifecycle,
          target,
          turnId: status.latestTurnId,
          providerId: target.providerId,
          responseText: status.latestAssistantText,
          accountDelegation,
        });
        reconciled += transition.accepted ? 1 : 0;
        return;
      }
      const transition = ledger.interruptRunStep({
        runId: aggregate.run.id,
        stepId: aggregate.step.id,
        idempotencyKey: `restart:${executionId}`,
        error: "Stave restarted before the delegated task's turn finished.",
        now: now(),
      });
      reconciled += transition.accepted ? 1 : 0;
    }));
    if (reconciled > 0) {
      for (const parentTaskId of new Set(
        aggregates.map((aggregate) => aggregate.run.origin.id),
      )) {
        notifyChanged(parentTaskId);
      }
    }
    // After a restart, what an earlier process queued is looked at here.
    scheduleQueuePass();
    return { reconciled, deferred };
  };

  /**
   * A parent's delegations are reconciled again on its next delegation read or
   * write until one pass over them completes with nothing deferred, so a host
   * service that was still starting up at boot does not leave stale rows
   * behind. Each parent passes over only its own children: a slow or still
   * running child of one parent never holds back another parent's delegate,
   * list or control.
   */
  const settledParents = new Set<string>();
  const reconcilePasses = new Map<string, Promise<void>>();
  const ensureReconciled = async (parentTaskId: string) => {
    if (settledParents.has(parentTaskId)) {
      return;
    }
    let pass = reconcilePasses.get(parentTaskId);
    if (!pass) {
      pass = reconcile({ parentTaskId })
        .then((result) => {
          if (result.deferred === 0) settledParents.add(parentTaskId);
        })
        .catch((error) => {
          reportError(error, { scope: "reconcile", runId: "*" });
        })
        .finally(() => {
          reconcilePasses.delete(parentTaskId);
        });
      reconcilePasses.set(parentTaskId, pass);
    }
    await pass;
  };

  const resolveChildWorkspace = async (args: {
    parentTaskId: string;
    workspace: Extract<DelegateTaskArgs["workspace"], { mode: "new-worktree" }>;
    parentWorkspace: DelegatedTaskWorkspaceLocation;
    generatedName?: boolean;
  }) => {
    const { name, fromBranch } = args.workspace;
    const create = (name: string) => dependencies.host.createWorkspace({
      repositoryPath: args.parentWorkspace.repositoryPath, name, fromBranch,
      origin: { source: "delegate", parentTaskId: args.parentTaskId, parentWorkspaceId: args.parentWorkspace.workspaceId },
    });
    try {
      return await create(name);
    } catch (error) {
      const failure = error instanceof WorktreeCreationError ? error.failure : null;
      if (args.generatedName && (failure?.code === "branch_exists" || failure?.code === "branch_checked_out") && failure.suggestedBranch) {
        return create(failure.suggestedBranch);
      }
      throw error;
    }
  };

  /**
   * Read one delegation back from the ledger and check it still is what the
   * caller thinks it is. Every control the parent surface offers goes through
   * here first, so a control prepared against an identity that has since moved
   * is refused with a reason instead of landing on the delegation that replaced
   * it.
   */
  const resolveForAction = async (args: {
    parentTaskId: string;
    delegationKey: string;
    expected?: DelegatedTaskExpectedIdentity;
  }) => {
    const runId = buildDelegatedTaskRunId({
      parentTaskId: args.parentTaskId,
      delegationKey: args.delegationKey,
    });
    const stepId = buildDelegatedTaskStepId(runId);
    const ledger = await getLedger();
    await ensureReconciled(args.parentTaskId);
    let aggregate = ledger.getRunAggregate({ runId, stepId });
    let child = aggregate ? summaryFromAggregate(ledger, aggregate) : null;
    if (child && expireMcpFollowUp(ledger, child)) {
      aggregate = ledger.getRunAggregate({ runId, stepId });
      child = aggregate ? summaryFromAggregate(ledger, aggregate) : null;
    }
    if (!child) {
      return { ok: false as const, rejection: rejected("not-found") };
    }
    if (args.expected) {
      const identity = validateDelegatedTaskIdentity({
        expected: args.expected,
        child,
      });
      if (!identity.ok) {
        return {
          ok: false as const,
          rejection: rejected(identity.reason, child, identity.message),
        };
      }
    }
    return {
      ok: true as const,
      ledger,
      runId,
      stepId,
      child,
      step: aggregate!.step,
    };
  };

  /**
   * One delegation admission at a time per parent task. The admission path
   * counts live children, resolves a workspace, and only then claims the
   * ledger row — with awaits in between, two parallel delegates could both
   * pass the concurrency check (or both cut a worktree for the same key)
   * before either claim lands. Serializing per parent makes the count that is
   * checked the count that is claimed against. The map entry is removed once
   * its chain drains so an idle parent leaves no state behind.
   */
  const stoppingTasks = new Set<string>();
  // A stop can finish while admission is awaiting a provider or a workspace.
  // Invalidate those requests without waiting on a lock held by the caller.
  type Admission = {
    parentTaskId: string;
    stopped: boolean;
    prepared?: { workspace: CreatedDelegatedTaskWorkspace; ledger: DelegatedTaskLedgerPort; runId: string; stepId: string };
  };
  const pendingAdmissions = new Set<Admission>();
  const trackAdmission = async (
    parentTaskId: string,
    submit: (ticket: Admission) => Promise<DelegatedTaskActionResponse>,
  ) => {
    if (stoppingTasks.has(parentTaskId)) return rejected("invalid-state", null, "parent-stopping");
    const ticket: Admission = { parentTaskId, stopped: false };
    pendingAdmissions.add(ticket);
    try {
      return await submit(ticket);
    } finally {
      pendingAdmissions.delete(ticket);
    }
  };

  const delegationLocksByParent = new Map<string, Promise<void>>();
  const withParentDelegationLock = <T>(
    parentTaskId: string,
    operation: () => Promise<T>,
  ): Promise<T> => {
    const previous =
      delegationLocksByParent.get(parentTaskId) ?? Promise.resolve();
    const run = previous.then(operation, operation);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    delegationLocksByParent.set(parentTaskId, tail);
    void tail.then(() => {
      if (delegationLocksByParent.get(parentTaskId) === tail) {
        delegationLocksByParent.delete(parentTaskId);
      }
    });
    return run;
  };

  // Display history is paginated. Admission and cancellation must see every
  // active sibling, even after a long series of short-lived delegations.
  const activeChildren = (ledger: DelegatedTaskLedgerPort, parentTaskId: string) =>
    ledger.listActiveRunAggregatesByStepKind({ kind: DELEGATED_TASK_STEP_KIND })
      .filter(({ run }) => run.origin.kind === "task" && run.origin.id === parentTaskId);

  const delegateChild = async (
    rawArgs: unknown,
    defaults: DelegationDefaults = {},
    existingTicket?: Admission,
  ): Promise<DelegatedTaskActionResponse> => {
    const parsed = DelegateTaskArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return rejected("invalid-request", null, parsed.error.issues.map(issue => issue.message).join("; ").slice(0, 500));
    }
    if (existingTicket) return prepareDelegation(parsed.data, defaults, existingTicket);
    return trackAdmission(parsed.data.parentTaskId, (ticket) => prepareDelegation(parsed.data, defaults, ticket));
  };

  const prepareDelegation = async (requested: DelegateTaskArgs, defaults: DelegationDefaults, ticket: Admission) => {
    let args = requested;
    let agentContentHash: string | null = null;
    let agentAssignment: { snapshot: AgentSnapshot; standards?: string } | undefined;
    if (args.agentConfigId) {
      const applied = dependencies.applyAgent
        ? await dependencies.applyAgent(args).catch((error: unknown) => ({ ok: false as const, message: String(error) }))
        : { ok: false as const, message: "Agents are not available here." };
      if (!applied.ok) return rejected("agent-refused", null, applied.message.slice(0, 500));
      args = applied.args;
      if (defaults.useAgentWorkspace) {
        args = { ...args, workspace: resolveAgentDelegationWorkspace({
          access: args.access, expectedHead: args.expectedHead,
          agentWorkspace: applied.workspaceMode, newWorktreeName: `subagent-${args.delegationKey}`,
        }) };
      }
      agentContentHash = applied.agentContentHash;
      if (applied.snapshot) agentAssignment = { snapshot: applied.snapshot, standards: applied.standards };
    }
    // An effort the agent fixed is explicit; the parent's only fills a gap.
    const resourceRootRunId = await dependencies.readResourceRoot?.(args.parentTaskId);
    const effort = args.effort ?? defaults.inheritedEffort;
    return withParentDelegationLock(args.parentTaskId, async () => {
      if (ticket.stopped) return rejected("invalid-state", null, "parent-stopping");
      let response: DelegatedTaskActionResponse;
      let workspaceKept: string | undefined;
      try {
        response = await admitDelegation(ticket, args, agentContentHash, agentAssignment, effort, resourceRootRunId, defaults, requested);
      } finally {
        const prepared = ticket.prepared;
        if (prepared && dependencies.archiveUnclaimedWorkspace) {
          const { ledger, runId, stepId, workspace } = prepared;
          try {
            // A successful queue or claim owns this workspace, even if dispatch later fails.
            if (ledger.getRunAggregate({ runId, stepId })?.run.ownership.workspaceId !== workspace.workspaceId &&
                !await dependencies.archiveUnclaimedWorkspace(workspace)) workspaceKept = workspace.branch;
          } catch (error) {
            workspaceKept = workspace.branch;
            reportError(error, { scope: "archive-unclaimed-workspace", runId });
          }
        }
      }
      if (!response.accepted && workspaceKept) {
        const note = ` Stave kept the prepared workspace on branch "${workspaceKept}" because it could not safely archive it.`;
        response = { ...response, message: (response.message ?? "").slice(0, Math.max(0, 500 - note.length)) + note.slice(0, 500) };
      }
      return response;
    });
  };

  // ── Queue ───────────────────────────────────────────────────────────────
  // A delegation that cannot start for a reason that clears by itself is
  // recorded as a step that has not started, with its request on the queue
  // receipt. It is started in the order it was queued once the reason is gone,
  // also after a restart, and dropped with a recorded reason when it can no
  // longer start.
  const dailyUsageHold = (): DelegationQueueHold =>
    ({ kind: "usage-limit", scope: "daily", resetsAt: dailyUsageWindow(new Date(now())).to });
  const QueuedRequestSchema = z.object({ args: z.unknown(), defaults: z.record(z.string(), z.unknown()).optional(), resourceRootRunId: z.string().nullable().optional() });
  const queuedRequestFor = (ledger: DelegatedTaskLedgerPort, runId: string) => {
    const stored = ledger.listRunReceipts({ runId }).findLast((receipt) => receipt.detail?.code === RUN_QUEUED_CODE && receipt.detail.queuedRequest)?.detail?.queuedRequest;
    try { return stored ? QueuedRequestSchema.parse(JSON.parse(stored)) : null; } catch { return null; }
  };
  // A retry joins at the end, even if its original delegation is much older.
  // Changes to the hold reason never change this position.
  const queuedSince = (ledger: DelegatedTaskLedgerPort, runId: string, fallback: string) =>
    ledger.listRunReceipts({ runId }).findLast((receipt) =>
      receipt.detail?.code === RUN_QUEUED_CODE && receipt.detail.queuedRequest)?.timestamp ?? fallback;
  const queuedSteps = (ledger: DelegatedTaskLedgerPort) => ledger.listActiveRunAggregatesByStepKind({ kind: DELEGATED_TASK_STEP_KIND })
    .filter(({ step }) => step.status === "pending" && !step.executionId)
    .map((row) => ({ ...row, since: queuedSince(ledger, row.run.id, row.run.createdAt) }))
    .sort((left, right) => left.since.localeCompare(right.since) || left.run.id.localeCompare(right.run.id));
  const dropQueued = (ledger: DelegatedTaskLedgerPort, aggregate: { run: RunRecord; step: RunStepRecord }, reason: string) => {
    const transition = ledger.cancelRunStep({ runId: aggregate.run.id, stepId: aggregate.step.id, idempotencyKey: `queue-dropped:${aggregate.step.id}`,
      detail: { code: RUN_QUEUE_DROPPED_CODE, message: reason, providerId: aggregate.step.target?.providerId }, error: reason, now: now() });
    if (transition.accepted && !transition.duplicate) notifyChanged(aggregate.run.origin.id);
  };
  const queuedUsageWakeAt = new Map<string, number>();
  const queuePollMs = dependencies.queuePollMs ?? 5_000;
  const queueDelay = (runId: string, clock: number) => {
    const wakeAt = queuedUsageWakeAt.get(runId);
    if (wakeAt === undefined) return queuePollMs;
    // A pass that could not recheck usage must not keep scheduling the old wake.
    return wakeAt > clock ? wakeAt - clock : Math.max(queuePollMs, USAGE_LIMIT_UNAVAILABLE_RETRY_MS);
  };
  let queueTimer: ReturnType<typeof setTimeout> | null = null;
  let queueTimerAt = Infinity;
  let queuePass: Promise<void> | null = null;
  // True until a pass finds the queue empty, so a queue left by an earlier process is looked at.
  let queueMayHold = true;
  const scheduleQueuePass = (delayMs = 0) => {
    const at = Date.now() + delayMs;
    if (queuePass || !queueMayHold || at >= queueTimerAt) return;
    clearTimeout(queueTimer ?? undefined);
    queueTimerAt = at;
    queueTimer = setTimeout(() => { void drainQueue(); }, delayMs);
    queueTimer.unref?.();
  };
  const drainQueue = (): Promise<void> => {
    clearTimeout(queueTimer ?? undefined);
    queueTimer = null;
    queueTimerAt = Infinity;
    let nextDelay = queuePollMs;
    queuePass ??= (async () => {
      const ledger = await getLedger();
      try {
        for (const aggregate of queuedSteps(ledger)) {
          const parentTaskId = aggregate.run.origin.id;
          const queued = queuedRequestFor(ledger, aggregate.run.id);
          // i18n-ignore: a ledger row written by another version; never shown as a choice
          if (!queued) { dropQueued(ledger, aggregate, "The queued request could not be read back."); continue; }
          if (queued.resourceRootRunId && dependencies.readResourceRoot) {
            let root: string | null;
            try { root = await dependencies.readResourceRoot(parentTaskId); } catch { continue; }
            // The run that queued it ended or was stopped: its helper no longer has a run to work for.
            if (queued.resourceRootRunId !== root) { dropQueued(ledger, aggregate, i18n.t("workspace:delegatedTask.queueDroppedRunEnded")); continue; }
          }
          const response = await delegateChild(queued.args, queued.defaults as DelegationDefaults | undefined);
          const fresh = ledger.getRunAggregate({ runId: aggregate.run.id, stepId: aggregate.step.id });
          // Only a refusal that waiting cannot clear drops a request. Usage, a host still
          // coming up, and an active workspace writer are temporary.
          if (!response.accepted && response.reason !== "usage-limited" && response.reason !== "workspace-unavailable" && response.reason !== "workspace-writer-busy" && fresh?.step.status === "pending")
            dropQueued(ledger, fresh, i18n.t("workspace:delegatedTask.queueDropped", { reason: response.message ?? response.reason ?? "" }));
        }
      } finally {
        const remaining = queuedSteps(ledger);
        queueMayHold = remaining.length > 0;
        const remainingIds = new Set(remaining.map(({ run }) => run.id));
        for (const id of queuedUsageWakeAt.keys()) if (!remainingIds.has(id)) queuedUsageWakeAt.delete(id);
        // Only the first queued helper for each parent can start. Recheck its usage
        // at the reset, or on the usual usage retry interval if it might clear earlier.
        const firstByParent = new Map<string, string>();
        for (const { run } of remaining) {
          if (!firstByParent.has(run.origin.id)) firstByParent.set(run.origin.id, run.id);
        }
        const clock = Date.now();
        nextDelay = Math.min(...[...firstByParent.values()].map((id) => queueDelay(id, clock)));
      }
    })().catch((error) => reportError(error, { scope: "queue", runId: "*" })).finally(() => {
      queuePass = null;
      scheduleQueuePass(nextDelay);
    });
    return queuePass;
  };

  /**
   * `effort` is the tier the child runs at: the requested one, or the one it
   * inherited. Only the requested one is part of the input hash, the same way
   * an inherited permission policy is not, so a retry sent after the parent
   * changed effort still names the same delegation.
   */
  const admitDelegation = async (
    ticket: Admission,
    args: DelegateTaskArgs,
    agentContentHash: string | null = null,
    agentAssignment?: { snapshot: AgentSnapshot; standards?: string },
    effort: DelegatedTaskEffort | undefined = args.effort,
    expectedResourceRoot?: string | null,
    defaults: DelegationDefaults = {},
    /** The request as it was sent, kept with a queued delegation so it starts as asked. */
    requested: DelegateTaskArgs = args,
  ): Promise<DelegatedTaskActionResponse> => {
    const runId = buildDelegatedTaskRunId({
      parentTaskId: args.parentTaskId,
      delegationKey: args.delegationKey,
    });
    const stepId = buildDelegatedTaskStepId(runId);
    const ledger = await getLedger();

    // ── Parent ownership ────────────────────────────────────────────────
    // A delegation is only legitimate if the caller's parent task really
    // lives in the workspace it names, and that workspace really belongs to
    // the project path the run will be recorded under.
    const parentWorkspace = await dependencies.host.resolveWorkspace({
      workspaceId: args.parentWorkspaceId,
    });
    if (
      !parentWorkspace ||
      !isPathOwnedByRepository({
        repositoryPath: args.repositoryPath,
        cwd: parentWorkspace.workspacePath,
      })
    ) {
      return rejected("invalid-ownership");
    }
    const parentStatus = await dependencies.host
      .getTaskStatus({
        workspaceId: args.parentWorkspaceId,
        taskId: args.parentTaskId,
      })
      .catch(() => ({ ok: false, reason: "unavailable" }) as const);
    if (!parentStatus.ok) {
      return rejected(
        parentStatus.reason === "missing"
          ? "invalid-ownership"
          : "workspace-unavailable",
      );
    }
    await ensureReconciled(args.parentTaskId);

    const existing = ledger.getRunAggregate({ runId, stepId });
    const existingSummary = existing
      ? summaryFromAggregate(ledger, existing)
      : null;
    // The row this key already queued, which this call may now start. It has no claim yet.
    const queuedRow = existing && existing.step.status === "pending" && !existing.step.executionId ? existing : null;
    const started = queuedRow ? null : existing;
    const existingDetail = started ? acceptedReceiptForRun(ledger, runId, started.step.attempt)?.detail : null;
    if (started && existingDetail?.targetAccountProfileId !== defaults.mcpTarget?.targetAccountProfileId) {
      return rejected("invalid-request", null, "This delegation key already belongs to a different account selection.");
    }
    const mcpTarget = started ? existingDetail : defaults.mcpTarget;
    const { targetAccountProfileId, targetAccountLabel, server } = mcpTarget ?? {};
    const mcpSource = mcpTarget?.mcpSource ?? defaults.mcpTarget?.mcpSource;
    if (existing && (args.retry || queuedRow) && targetAccountProfileId) {
      const refusal = await mcpContinuationRefusal({ targetAccountProfileId, mcpSource }, args.parentTaskId, { accounts: defaults.accounts });
      if (refusal) return rejected("invalid-request", existingSummary, refusal);
    }
    const accounts = accountsForDelegatedTurn(defaults.accounts, targetAccountProfileId);

    // ── Concurrency ─────────────────────────────────────────────────────
    // Counted per parent task over live children only, and never against the
    // delegation being re-sent, so a retry of a finished child cannot be
    // blocked by its own row.
    const others = activeChildren(ledger, args.parentTaskId)
      .flatMap((aggregate) => {
        const summary = summaryFromAggregate(ledger, aggregate);
        return summary && summary.runId !== runId ? [summary] : [];
      });
    // A queued child holds no slot: it waits for one.
    const activeOthers = others.filter((child) => isDelegatedTaskWorking(child) && !isQueuedDelegatedTask(child));
    const retryId = args.retry && existing && (existing.step.status === "failed" || existing.step.status === "interrupted") &&
      existing.step.attempt < existing.run.policy.maxAttempts ? existing.step.executionId : null;
    const canQueue = Boolean(ledger.queueRunStep) && (Boolean(queuedRow || retryId) || !existing && !args.retry);
    // Queued children start in the order they were queued, so nothing new passes one that still waits.
    const queuedAt = queuedRow ? queuedSince(ledger, runId, queuedRow.run.createdAt) : null;
    const queuedAhead = others.some((child) => {
      if (!isQueuedDelegatedTask(child)) return false;
      if (!queuedAt) return true;
      const since = queuedSince(ledger, child.runId, child.createdAt);
      return since < queuedAt || (since === queuedAt && child.runId < runId);
    });
    let hold: DelegationQueueHold | null = null;
    if (activeOthers.length >= dependencies.concurrencyLimit || (canQueue && queuedAhead)) {
      if (!canQueue) return rejected("concurrency-limit-reached", existingSummary);
      hold = { kind: "helper-slot" };
    } else if (canQueue && args.lifecycle === "supervised" && dependencies.readHelperHold) {
      hold = await Promise.resolve(dependencies.readHelperHold(args.parentTaskId)).catch(() => null);
    }

    if (existingSummary && !args.retry && !queuedRow) {
      // The same key always names the same child. Re-sending it reports the
      // child that exists instead of starting a second one.
      if (isActiveDelegatedTaskPhase(existingSummary.phase)) {
        return accepted({ duplicate: true, child: existingSummary });
      }
    }

    queuedUsageWakeAt.delete(runId);
    // ── Account usage ───────────────────────────────────────────────────
    // A model's new attempt does not start where the account cannot run it,
    // or where it would spend what the user's other tasks still need. A
    // re-sent key that starts nothing keeps its own answer.
    if (defaults.usageCheck && (!existingSummary || args.retry || queuedRow)) {
      const usage = dependencies.readProviderUsage
        ? await dependencies.readProviderUsage(accounts).catch(() => null)
        : null;
      const targetUsage = usage?.[args.providerId];
      const status = targetUsage?.status;
      const mcpLimited = targetAccountProfileId && !defaults.usageCheck.override && (status === "critical" || status === "exhausted");
      const admission = mcpLimited ? {
        ok: false as const, scope: "account" as const, resetsAt: targetUsage?.resetsAt ?? null,
        message: `The ${targetAccountLabel ?? targetAccountProfileId} account's usage is ${status}, so Stave did not start MCP work there. Tell the user which MCP step is still open.`,
      } : admitDelegationUsage({ providerId: args.providerId, model: args.model, usage, override: defaults.usageCheck.override });
      if (!admission.ok) {
        if (!canQueue) return rejected("usage-limited", existingSummary, admission.message.slice(0, 500));
        hold ??= { kind: "usage-limit", scope: admission.scope, resetsAt: admission.resetsAt };
      }
    }

    if (dependencies.dailyUsageLimit && (!hold || defaults.usageCheck?.override) && (!existingSummary || args.retry || queuedRow)) {
      const dailyRefusal = await dependencies.dailyUsageLimit(args.providerId);
      if (dailyRefusal) {
        if (!canQueue) return rejected("usage-limited", existingSummary, dailyRefusal);
        hold ??= dailyUsageHold();
      }
    }

    // ── Pinned commit ───────────────────────────────────────────────────
    // Work meant for one commit never starts against another: a review that
    // ran on a later HEAD would report on code nobody asked about.
    if (args.expectedHead && args.workspace.mode !== "same-workspace") {
      return rejected("invalid-request", null, "A pinned commit needs the child to work in the same workspace.");
    }
    if (ticket.stopped) return rejected("invalid-state", null, "parent-stopping");
    const unavailableSupervisor = args.lifecycle === "supervised" &&
      (!agentAssignment || !dependencies.resolvePermissionPolicy || !dependencies.host.runAgentRun);
    if (unavailableSupervisor && (!hold || (hold.kind === "usage-limit" && hold.scope))) {
      return rejected("agent-refused", existingSummary, "Supervised saved-Agent execution is unavailable. No one-turn fallback was started.");
    }
    // A retry reuses the workspace the delegation already owns; only a first
    // attempt may cut a new worktree.
    let delegatedWorkspaceId = existingSummary?.delegatedWorkspaceId ?? parentWorkspace.workspaceId;
    if (!existingSummary && args.workspace.mode === "new-worktree") {
      try {
        const workspace = await resolveChildWorkspace({ parentTaskId: args.parentTaskId, workspace: args.workspace, parentWorkspace, generatedName: defaults.generatedWorkspaceName });
        ticket.prepared = { workspace, ledger, runId, stepId };
        delegatedWorkspaceId = workspace.workspaceId;
      } catch (error) {
        const detail = error instanceof WorktreeCreationError ? error.message.slice(0, 500) : undefined;
        return rejected("workspace-unavailable", existingSummary, detail);
      }
    }

    const delegatedTaskId =
      existingSummary?.delegatedTaskId ?? deriveDelegatedTaskId(runId);
    let target: RunStepTarget = {
      taskId: delegatedTaskId,
      workspaceId: delegatedWorkspaceId,
      turnId: null,
      providerId: args.providerId,
    };
    const enqueueStart = (hold: DelegationQueueHold, expectedUnstartedExecutionId?: string) => {
      if (ticket.stopped) return rejected("invalid-state", null, "parent-stopping");
      const reason = describeDelegationQueueHold(hold, new Date(now()));
      // Written once, and again only when the reason it waits for changed.
      if (expectedUnstartedExecutionId || !queuedRow || existingSummary?.reason !== reason) {
        const queuedAt = now();
        const transition = ledger.queueRunStep!({
          run: createPendingRun({ id: runId, kind: DELEGATED_TASK_RUN_KIND, origin: { kind: "task", id: args.parentTaskId },
            ownership: { repositoryPath: args.repositoryPath, workspaceId: delegatedWorkspaceId, taskId: delegatedTaskId },
            policy: buildDelegatedTaskPolicy(args.lifecycle),
            provenance: { createdBy: "delegated-task-coordinator", schemaVersion: RUN_LEDGER_SCHEMA_VERSION }, now: queuedAt }),
          step: createPendingRunStep({ id: stepId, runId, kind: DELEGATED_TASK_STEP_KIND, target, dependencyIds: [],
            inputHash: hashDelegatedTaskInput(args, agentContentHash, targetAccountProfileId), now: queuedAt }),
          idempotencyKey: `${args.delegationKey}:queued:${expectedUnstartedExecutionId ?? queuedAt}:${hold.kind}`,
          expectedUnstartedExecutionId,
          expectedRetryExecutionId: expectedUnstartedExecutionId ? undefined : retryId ?? undefined,
          detail: { message: reason, providerId: args.providerId, ...(args.model ? { model: args.model } : {}),
            ...(queuedRow && !expectedUnstartedExecutionId ? {} : { queuedRequest: JSON.stringify({ args: requested, defaults, resourceRootRunId: expectedResourceRoot ?? null }) }) },
          now: queuedAt,
        });
        if (!transition.accepted) return rejected(toRejectionReason(transition.reason), summaryFromTransition(ledger, transition) ?? existingSummary);
        notifyChanged(args.parentTaskId);
      }
      queueMayHold = true;
      if (hold.kind === "usage-limit") {
        const clock = Date.now();
        const resetDelay = Date.parse(hold.resetsAt ?? "") - Date.parse(now());
        queuedUsageWakeAt.set(runId, clock + (resetDelay > 0
          ? Math.min(resetDelay, USAGE_LIMIT_UNAVAILABLE_RETRY_MS)
          : USAGE_LIMIT_UNAVAILABLE_RETRY_MS));
      }
      scheduleQueuePass(queueDelay(runId, Date.now()));
      const fresh = ledger.getRunAggregate({ runId, stepId });
      // i18n-ignore: model-facing delegation response
      return { ...accepted({ duplicate: Boolean(queuedRow), child: fresh ? summaryFromAggregate(ledger, fresh) : existingSummary }),
        message: `${reason} Stave starts it by itself when that clears, in the order it was queued, and its answer arrives with a later turn. Do not send it again or wait in a loop.` };
    };
    if (hold && ledger.queueRunStep) return enqueueStart(hold);
    const permissionPolicy = await dependencies.resolvePermissionPolicy?.({ parentTaskId: args.parentTaskId, delegatedTaskId, providerId: args.providerId, permissionProfile: args.permissionProfile, ...(args.access ? { access: args.access } : {}), ...(args.requestedPermissionProfile ? { requestedProfile: args.requestedPermissionProfile } : {}), agentConfigId: args.agentConfigId, agentPermission: agentAssignment?.snapshot.agent.permission });
    if (args.lifecycle === "supervised" && !permissionPolicy)
      return rejected("agent-refused", existingSummary, "Supervised saved-Agent execution is unavailable. No one-turn fallback was started.");
    target = nextTurnTarget(target);
    const writerRequest = { workspaceId: delegatedWorkspaceId, runId, policy: permissionPolicy, providerId: args.providerId };
    await revalidateSameWorkspaceWriters(ledger, writerRequest);
    const writer = sameWorkspaceWriter(ledger, writerRequest);
    if (writer) return writerBusy(writer, existingSummary);
    const timestamp = now();
    const executionId = createExecutionId();
    const agentRunId = args.lifecycle === "supervised" ? deriveDelegatedTaskId(`supervised:${executionId}`) : undefined;
    const attempt = existing ? existing.step.attempt : 0;
    const reviewSourceRevision = isReservedDelegationKey(args.delegationKey)
      ? await captureReviewRevision({ workspaceId: delegatedWorkspaceId, repositoryPath: args.repositoryPath,
        resolveWorkspace: dependencies.host.resolveWorkspace, readRevision: dependencies.readWorkspaceRevision }) : undefined;
    const parentResourceRoot = expectedResourceRoot === undefined ? await dependencies.readResourceRoot?.(args.parentTaskId) : expectedResourceRoot;
    if (dependencies.readResourceRoot && (await dependencies.readResourceRoot(args.parentTaskId)) !== parentResourceRoot)
      return rejected("agent-refused", existingSummary, "The parent's Agent run changed during admission. Submit a new helper request.");
    // Only a supervised saved-Agent helper draws on the run's shared turn budget;
    // a one-turn or detached helper runs as it would outside a run.
    const resourceRootRunId = args.lifecycle === "supervised" ? parentResourceRoot : null;
    if (ticket.stopped) return rejected("invalid-state", null, "parent-stopping");
    const transition = ledger.claimRunStep({
      run: createPendingRun({
        id: runId,
        kind: DELEGATED_TASK_RUN_KIND,
        origin: { kind: "task", id: args.parentTaskId },
        ownership: {
          repositoryPath: args.repositoryPath,
          workspaceId: delegatedWorkspaceId,
          taskId: delegatedTaskId,
        },
        policy: buildDelegatedTaskPolicy(args.lifecycle),
        provenance: {
          createdBy: "delegated-task-coordinator",
          schemaVersion: RUN_LEDGER_SCHEMA_VERSION,
        },
        now: timestamp,
      }),
      step: createPendingRunStep({
        id: stepId,
        runId,
        kind: DELEGATED_TASK_STEP_KIND,
        target,
        dependencyIds: [],
        inputHash: hashDelegatedTaskInput(args, agentContentHash, targetAccountProfileId),
        now: timestamp,
      }),
      executionId,
      idempotencyKey: queuedRow ? `${args.delegationKey}:claim:${executionId}` : args.retry
        ? `${args.delegationKey}:attempt-${attempt + 1}`
        : args.delegationKey,
      // Recorded on the claim receipt so a later retry can preserve the
      // delegation's original model, effort, posture and workspace strategy —
      // the step row itself only keeps a hash of the inputs.
      detail: {
        providerId: args.providerId,
        ...(args.model ? { model: args.model } : {}),
        ...(targetAccountProfileId ? { targetAccountProfileId, targetAccountLabel, server, mcpSource } : {}),
        ...(effort ? { effort } : {}),
        permissionProfile: args.permissionProfile,
        ...(args.access ? { access: args.access } : {}),
        ...(permissionPolicy ? { permissionPolicy } : {}),
        workspaceMode: args.workspace.mode,
        ...(args.agentConfigId ? { agentConfigId: args.agentConfigId } : {}),
        ...(agentContentHash ? { agentContentHash } : {}),
        ...(agentRunId ? { agentRunId, supervisorMaxTurns: args.maxTurns ?? 30 } : {}),
        ...(resourceRootRunId ? { resourceRootRunId } : {}),
        ...(args.expectedHead ? { expectedHead: args.expectedHead } : {}),
        ...(args.expectedHead && defaults.parentTurnId ? { parentTurnId: defaults.parentTurnId } : {}),
        ...(reviewSourceRevision ? { reviewSourceRevision } : {}),
      },
      now: timestamp,
    });

    if (!transition.accepted) {
      return rejected(
        toRejectionReason(transition.reason),
        summaryFromTransition(ledger, transition) ?? existingSummary,
      );
    }
    const child = summaryFromTransition(ledger, transition);
    if (transition.duplicate || !child) {
      return accepted({
        duplicate: true,
        child: child ?? existingSummary,
      });
    }

    if (args.expectedHead) {
      const workspace = await dependencies.host.resolveWorkspace({ workspaceId: delegatedWorkspaceId });
      const head = workspace && dependencies.readHead ? await dependencies.readHead(workspace.workspacePath).catch(() => null) : null;
      const expected = args.expectedHead.toLowerCase();
      if (!head || !(head.toLowerCase().startsWith(expected) || expected.startsWith(head.toLowerCase()))) {
        ledger.failRunStep({ runId, stepId, executionId, idempotencyKey: `child:${executionId}:head-mismatch`, error: "The workspace commit changed before admitted work could start.", now: now() });
        return rejected("head-mismatch", summaryFromAggregate(ledger, ledger.getRunAggregate({ runId, stepId })!), "The workspace commit changed before admitted work could start. Nothing was started.");
      }
    }

    runChildTurn({
      ledger,
      runId,
      stepId,
      parentTaskId: args.parentTaskId,
      executionId,
      target,
      scope: "start-child",
      requeueForDailyLimit: ledger.queueRunStep ? () => enqueueStart(dailyUsageHold(), executionId) : undefined,
      ...(agentAssignment ? { agentAssignment: { ...agentAssignment, repositoryPath: args.repositoryPath } } : {}),
      turn: {
        prompt: args.prompt,
        title: args.title,
        model: args.model,
        effort,
        effortPinned: args.effort !== undefined,
        permissionProfile: args.permissionProfile,
        permissionPolicy,
        lifecycle: args.lifecycle,
        ...(agentRunId ? { agentRunId, maxTurns: args.maxTurns ?? 30 } : {}),
        ...(resourceRootRunId ? { resourceRootRunId } : {}),
        ...(accounts ? { accounts } : {}),
        ...(mcpTarget ? { mcpTarget } : {}),
      },
    });
    notifyChanged(args.parentTaskId);
    return accepted({ duplicate: false, child });
  };

  /** Every delegation that owns a task, newest first. */
  const listParentLinks = async (args: { delegatedTaskId: string }) => {
    const ledger = await getLedger();
    return ledger
      .listRunAggregatesByOwnedTask({
        taskId: args.delegatedTaskId,
        limit: DELEGATED_TASK_LIST_LIMIT,
      })
      .flatMap((aggregate) => {
        const summary = summaryFromAggregate(ledger, aggregate);
        return summary && summary.delegatedTaskId === args.delegatedTaskId
          ? [summary]
          : [];
      });
  };

  const getParentLink = async (args: { delegatedTaskId: string }) =>
    (await listParentLinks(args))[0] ?? null;

  /**
   * One level deep: a turn a delegation started never starts subagents of its
   * own. A task a delegation created stays an ordinary task, though: once the
   * user runs their own turn or agent run in it, that turn is the user's and
   * may delegate within its own run's limits. A turn counts as the
   * delegation's when it is the delegation's turn or a turn of the agent run
   * the delegation supervises, and, while an active delegation is starting a
   * turn whose id is not recorded yet, any turn in the task. That includes a
   * follow-up, which stays `waiting` while its turn starts. A caller without a
   * turn id is treated as the delegation's.
   */
  const callerActsForDelegation = async (caller: DelegateCaller): Promise<boolean> => {
    const links = await listParentLinks({ delegatedTaskId: caller.taskId });
    if (links.length === 0) return false;
    const turnId = caller.turnId?.trim();
    if (!turnId) return true;
    return links.some((link) => {
      if (link.delegatedTurnId === turnId) return true;
      if (link.agentRunId && caller.agentRunId === link.agentRunId) return true;
      return isActiveDelegatedTaskPhase(link.phase) && !link.delegatedTurnId && !link.agentRunId;
    });
  };

  /**
   * `stave_delegate_task`: a model supplies only what matters. The provider
   * and effort default to the parent's, the child to one turn in the same
   * workspace, and the key to one derived from the request. A legacy
   * `permissionProfile` is accepted but no longer applied — `guided` and
   * `manual` made every child tool call prompt — and is kept as provenance.
   */
  const delegateFromTool = async (
    rawInput: unknown,
    caller?: DelegateCaller,
  ): Promise<DelegatedTaskActionResponse> => {
    const parsed = DelegateTaskToolInputSchema.safeParse(rawInput);
    if (!parsed.success) return rejected("invalid-request");
    const input = parsed.data;
    if (input.server && !input.account)
      return rejected("invalid-request", null, "`server` requires `account`.");
    // A Stave turn acts for its own task: the host's grant names it, and an id
    // the model typed for any other task or workspace is refused.
    if (caller && input.parentTaskId?.trim() && input.parentTaskId.trim() !== caller.taskId)
      return rejected("invalid-ownership", null, "parentTaskId must be the calling task. A turn can only start subagents for its own task.");
    if (caller?.workspaceId && input.parentWorkspaceId?.trim() && input.parentWorkspaceId.trim() !== caller.workspaceId)
      return rejected("invalid-ownership", null, "parentWorkspaceId must be the calling task's workspace.");
    const parentTaskId = caller?.taskId ?? input.parentTaskId?.trim();
    const parentWorkspaceId = caller?.workspaceId ?? input.parentWorkspaceId?.trim();
    if (!parentTaskId || !parentWorkspaceId)
      return rejected("invalid-request", null, "Name the calling task and its workspace (parentTaskId, parentWorkspaceId).");
    return trackAdmission(parentTaskId, (ticket) => prepareToolDelegation(input, parentTaskId, parentWorkspaceId, ticket, caller));
  };

  const prepareToolDelegation = async (
    input: z.infer<typeof DelegateTaskToolInputSchema>, parentTaskId: string, parentWorkspaceId: string,
    ticket: Admission, caller?: DelegateCaller,
  ): Promise<DelegatedTaskActionResponse> => {
    // One level deep: a subagent's own work stays in its turn (`callerActsForDelegation`).
    // An unreadable ledger cannot show the caller is not a subagent, so nothing starts.
    if (caller) {
      const nested = await callerActsForDelegation(caller).then((value) => ({ ok: true as const, value }), () => ({ ok: false as const }));
      if (!nested.ok)
        return rejected("invalid-state", null, "Stave could not read whether this task is itself a subagent, so it started nothing. Try again.");
      if (nested.value)
        return rejected("invalid-request", null, "A subagent cannot start subagents of its own. Do this work in this turn, or report what still needs another agent so the task that delegated you can start it.");
    }
    // MCP work for another of the user's Claude accounts: one step, in this
    // workspace so the subagent reads what the caller wrote, on a model sized
    // for tool calls, and never while that account's usage is nearly spent.
    let mcpTarget: McpDelegationTarget | undefined;
    if (input.account) {
      if (!caller || !dependencies.resolveMcpDelegationAccount)
        return rejected("invalid-request", null, "`account` works only inside a Stave turn.");
      if (input.provider === "codex" || input.agentConfigId)
        return rejected("invalid-request", null, "`account` names a Claude account for MCP work. Omit `provider` and `agentConfigId`.");
      const mcpSource = mcpSourceFor(caller.providerId ?? "claude-code", caller.accounts);
      if (!mcpSource)
        return rejected("invalid-request", null, "Account MCP delegation is available to Claude and Codex turns.");
      const target = await dependencies.resolveMcpDelegationAccount({
        callerProviderId: caller.providerId,
        callerAccountProfileId: selectedProviderAccount("claude-code", caller.accounts),
        account: input.account,
      });
      if (!target.ok) return rejected("invalid-request", null, target.message.slice(0, 500));
      const model = input.model?.trim() || target.model;
      if (getModelCapability({ model })?.providerId !== "claude-code")
        return rejected("invalid-request", null, "Choose a Claude model for account MCP delegation, or omit `model` to use Sonnet.");
      mcpTarget = { targetAccountProfileId: target.accountProfileId, targetAccountLabel: target.label, server: input.server, mcpSource };
      input = {
        ...input,
        provider: "claude-code",
        model,
        effort: input.effort ?? "medium",
        workspace: input.workspace ?? { mode: "same-workspace" },
      };
    }
    const repositoryPath = input.repositoryPath?.trim() ||
      (await dependencies.host.resolveWorkspace({ workspaceId: parentWorkspaceId }).catch(() => null))?.repositoryPath;
    if (!repositoryPath) return rejected("workspace-unavailable");
    const parent =
      input.provider && input.effort
        ? null
        : await (dependencies.resolveParentDefaults?.({ parentTaskId }) ?? Promise.resolve(null))
            .catch(() => null);
    // The agent is read before the provider is chosen: a Fixed agent's model
    // only exists on its own provider, and an Auto agent may prefer one.
    const agentModel = input.agentConfigId && dependencies.readAgentModel
      ? await Promise.resolve(dependencies.readAgentModel(input.agentConfigId)).catch(() => null)
      : null;
    // Strengths rank below an agent's own preference and an explicit provider,
    // and apply only to a saved agent that declares its task class.
    const strengthTaskClass =
      !input.provider && agentModel?.mode === "auto" && !agentModel.preferredProvider
        ? agentModel.taskClass
        : undefined;
    const strengths = strengthTaskClass && dependencies.resolveDelegationStrengths
      ? await dependencies.resolveDelegationStrengths().catch(() => null)
      : null;
    const strengthProviderId = strengthTaskClass
      ? (strengths as Partial<Record<string, "claude-code" | "codex">> | null)?.[strengthTaskClass] ?? null
      : null;
    let providerResolution = resolveDelegationProvider({
      ...(input.provider ? { explicit: input.provider } : {}),
      agentModel,
      ...(input.agentConfigId ? { agentConfigId: input.agentConfigId } : {}),
      parentProviderId: parent?.providerId ?? null,
      strengthProviderId,
    });
    // A preference is not a pin: a provider that cannot run here falls back
    // to the parent's instead of creating a child that cannot start.
    if (
      providerResolution.ok &&
      dependencies.isProviderAvailable &&
      shouldCheckDelegationProvider(providerResolution, parent?.providerId) &&
      !(await dependencies.isProviderAvailable(providerResolution.providerId).catch(() => true))
    ) {
      providerResolution = fallBackToParentProvider(providerResolution, parent?.providerId);
    }
    if (!providerResolution.ok)
      return rejected(
        providerResolution.code === "provider-conflict" ? "agent-refused" : "invalid-request",
        null,
        providerResolution.message,
      );
    const providerId = providerResolution.providerId;
    // The caller names the user's language; the brief carries it to the child,
    // where it stays in the history its follow-up turns read.
    const prompt = withUserLanguage(input.prompt.trim(), input.userLanguage);
    const model = input.model?.trim() || undefined;
    const legacyProfile = input.permissionProfile;
    if (input.delegationKey && isReservedDelegationKey(input.delegationKey))
      return rejected("invalid-request", null, "Delegation keys starting with \"stave-review-\" are reserved for reviews the user starts from the composer.");
    const delegationKey = input.delegationKey ??
      deriveDelegationKey({
        parentTaskId,
        providerId,
        model,
        prompt,
        targetAccountProfileId: mcpTarget?.targetAccountProfileId,
        ...(input.agentConfigId ? { agentConfigId: input.agentConfigId } : {}),
      });
    if (ticket.stopped) return rejected("invalid-state", null, "parent-stopping");
    const response = await delegateChild(
      {
        repositoryPath,
        parentWorkspaceId,
        parentTaskId,
        delegationKey,
        prompt,
        ...(input.title ? { title: input.title } : {}),
        providerId,
        ...(model ? { model } : {}),
        ...(input.effort ? { effort: input.effort } : {}),
        access: input.access ?? "inherit",
        ...(legacyProfile === "guided" || legacyProfile === "manual"
          ? { requestedPermissionProfile: legacyProfile }
          : {}),
        lifecycle: input.lifecycle ?? (input.agentConfigId ? "supervised" : "one-turn"),
        // Ignored as a limit, kept as input: a call sent again stays the same request (`hashDelegatedTaskInput`).
        ...(input.maxTurns !== undefined ? { maxTurns: input.maxTurns } : {}),
        // Agent-specific defaults can only be resolved after admission loads the preset.
        workspace: input.workspace ?? (input.access === "read-only" || input.expectedHead
          ? { mode: "same-workspace" }
          : { mode: "new-worktree", name: `subagent-${delegationKey}`.slice(0, 120) }),
        ...(input.expectedHead ? { expectedHead: input.expectedHead } : {}),
        ...(input.agentConfigId ? { agentConfigId: input.agentConfigId } : {}),
        retry: input.retry ?? false,
      },
      {
        parentTurnId: caller?.turnId,
        inheritedEffort: parent?.providerId === providerId ? parent.effort : undefined,
        accounts: caller?.accounts,
        mcpTarget,
        ...(input.agentConfigId && !input.workspace ? { useAgentWorkspace: true } : {}),
        ...(!input.workspace ? { generatedWorkspaceName: true } : {}),
        usageCheck: { override: input.usageOverride === "user-request" },
      },
      ticket,
    );
    const waitSeconds = resolveDelegatedTaskWaitSeconds(input.wait, input.access, Boolean(mcpTarget));
    // A queued subagent has not started: the call answers with why it waits.
    if (!waitSeconds || !response.accepted || !response.child || isQueuedDelegatedTask(response.child)) return response;
    return waitWithAdmission(parentTaskId, response, waitSeconds);
  };

  const waitWithAdmission = async (parentTaskId: string, response: DelegatedTaskActionResponse, waitSeconds: number) => {
    const deadline = Date.now() + waitSeconds * 1_000;
    // The parent gives its slot to its helper while it waits.
    await Promise.resolve(dependencies.admissionWait?.({ taskId: parentTaskId, waiting: true })).catch((error) => {
      console.warn("[delegation] could not lend the parent's turn slot", String(error));
    });
    try { return await waitForAnswer(response, waitSeconds * 1_000); }
    finally {
      // Taking the slot back never holds the tool call past the documented
      // wait: at the deadline the call returns and the re-acquire continues.
      // A parent turn that ends first drops its pending re-acquire.
      const reacquired = Promise.resolve(dependencies.admissionWait?.({ taskId: parentTaskId, waiting: false })).catch((error) => {
        console.warn("[delegation] could not take the parent's turn slot back", String(error));
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        reacquired,
        new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, deadline - Date.now())); timer.unref?.(); }),
      ]).finally(() => clearTimeout(timer));
    }
  };

  /**
   * Hold the caller until the subagent's turn settles or the wait ends, then
   * answer with the fresh row, whose `result` carries the bounded answer. A
   * subagent still working keeps running; nothing is cancelled by the wait.
   */
  const waitForAnswer = async (
    response: DelegatedTaskActionResponse,
    waitMs: number,
  ): Promise<DelegatedTaskActionResponse> => {
    const child = response.child!;
    const inFlight = inFlightByStepId.get(child.stepId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settled = inFlight
      ? await Promise.race([
          inFlight.then(() => true),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), waitMs);
            timer.unref?.();
          }),
        ]).finally(() => clearTimeout(timer))
      : true;
    const ledger = await getLedger();
    const aggregate = ledger.getRunAggregate({ runId: child.runId, stepId: child.stepId });
    const fresh = (aggregate && summaryFromAggregate(ledger, aggregate)) ?? child;
    return DelegatedTaskActionResponseSchema.parse({
      ...response,
      child: fresh,
      message: isQueuedDelegatedTask(fresh) ? fresh.reason : settled
        ? null
        : "The subagent is still working. Its answer arrives with this task's next turn under Subagent results.",
    });
  };

  async function mcpContinuationRefusal(target: McpDelegationTarget | null | undefined, parentTaskId: string, context: DelegatedTaskRequestContext) {
    const account = target?.targetAccountProfileId;
    if (!account) return null;
    const caller = mcpSourceFor(context.callerProviderId, context.accounts);
    // Older receipts have only the target. Recheck the current caller, or
    // resolve the parent's provider for a user-initiated continuation.
    const source = target?.mcpSource ?? caller ?? mcpSourceFor(
      (await dependencies.resolveParentDefaults?.({ parentTaskId }).catch(() => null))?.providerId, context.accounts,
    );
    if (!source) return "Stave could not identify the source for this MCP delegation. Start a new delegation from the parent task.";
    const check = async (origin: NonNullable<RunReceiptDetail["mcpSource"]>) => {
      const access = await dependencies.resolveMcpDelegationAccount?.({
        callerProviderId: origin.providerId,
        callerAccountProfileId: origin.providerId === "claude-code" ? origin.accountProfileId : selectedProviderAccount("claude-code", context.accounts),
        account,
      });
      return access?.ok && access.accountProfileId === account ? null
        : access?.ok === false ? access.message : "The saved MCP delegation account is unavailable.";
    };
    const refusal = await check(source);
    if (refusal || !caller || (source.providerId === caller.providerId &&
      (source.providerId === "codex" || (caller.providerId === "claude-code" && source.accountProfileId === caller.accountProfileId)))) return refusal;
    return check(caller);
  }

  const stopChild = async (rawArgs: unknown): Promise<DelegatedTaskActionResponse> => {
      const parsed = DelegatedTaskStopArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return rejected("invalid-request");
      }
      const args = parsed.data;
      const resolved = await resolveForAction(args);
      if (!resolved.ok) {
        return resolved.rejection;
      }
      const { ledger, runId, stepId } = resolved;
      if (resolved.child.phase === "cancelled") return accepted({ duplicate: true, child: resolved.child });
      // A finished detached helper this stop already closed.
      if (resolved.child.phase === "completed" && ledger.listRunReceipts({ runId }).some((receipt) =>
        receipt.type === "completed" && receipt.detail?.code === "delegated-task-closed")) return accepted({ duplicate: true, child: resolved.child });
      if (!isActiveDelegatedTaskPhase(resolved.child.phase)) return rejected("invalid-state", resolved.child);
      if (dependencies.canStopTask && !await dependencies.canStopTask({ workspaceId: resolved.child.delegatedWorkspaceId, taskId: resolved.child.delegatedTaskId })) {
        return { ...rejected("invalid-ownership", resolved.child), message: "managed by Tars" };
      }
      const skippedDescendants: string[] = [];
      const requestId = resolved.step.executionId ? routingRequests.get(resolved.step.executionId) : undefined;
      // The host may have acknowledged a start while ownership was checked.
      // Never apply an old stop to a replacement attempt or follow-up.
      const current = ledger.getRunAggregate({ runId, stepId });
      if (!current || current.step.executionId !== resolved.step.executionId ||
        current.step.target?.turnExecutionId !== resolved.step.target?.turnExecutionId)
        return rejected("invalid-state", resolved.child);
      const target = current.step.target;
      // Closing a detached helper whose turn already ended cancels nothing: its
      // finished work is recorded completed, with the closing words as the note.
      const finishedExecutionId = resolved.child.turnEndedAt && !inFlightByStepId.has(stepId) ? resolved.step.executionId : null;
      const transition = finishedExecutionId && target ? ledger.completeRunStep({
        runId, stepId, executionId: finishedExecutionId,
        idempotencyKey: `stop:${args.delegationKey}`,
        resultArtifactRef: buildDelegatedTaskArtifactRef({ workspaceId: target.workspaceId, taskId: target.taskId, turnId: target.turnId }),
        detail: { code: "delegated-task-closed", message: args.reason, providerId: target.providerId },
        now: now(),
      }) : ledger.cancelRunStep({
        runId,
        stepId,
        idempotencyKey: `stop:${args.delegationKey}`,
        detail: {
          code: "delegated-task-stopped",
          message: args.reason,
          providerId: target?.providerId,
        },
        error: args.reason ?? DELEGATED_TASK_STOPPED_REASON,
        now: now(),
      });
      if (!transition.accepted) {
        return rejected(
          toRejectionReason(transition.reason),
          summaryFromTransition(resolved.ledger, transition),
        );
      }
      clearMcpFollowUpExpiry(resolved.stepId);
      stoppingTasks.add(resolved.child.delegatedTaskId);
      for (const ticket of pendingAdmissions) {
        if (ticket.parentTaskId === resolved.child.delegatedTaskId) ticket.stopped = true;
      }
      try {
        // A queued child never started: there is no task to stop.
        if (!transition.duplicate && target && !isQueuedDelegatedTask(resolved.child)) {
          if (requestId) void dependencies.cancelTurnRoute?.(requestId).catch(() => {});
          // Cancelling the ledger row is the durable half; asking the delegated task
          // to stop is best effort, because a child that already ended is a
          // successful stop.
          try {
            if (resolved.child.agentRunId && dependencies.host.stopAgentRun) {
              await dependencies.host.stopAgentRun({ agentRunId: resolved.child.agentRunId, workspaceId: target.workspaceId, taskId: target.taskId });
            } else if (target.turnId) {
              // An unacknowledged start is stopped by onStarted instead.
              await dependencies.host.stopTask({ workspaceId: target.workspaceId, taskId: target.taskId, expectedTurnId: target.turnId });
            }
          } catch (error) {
            reportError(error, { scope: "stop-child", runId });
            skippedDescendants.push(`${target.taskId}: ${String(error)}`);
          }
        }
        const descendants = activeChildren(ledger, resolved.child.delegatedTaskId);
        for (const aggregate of descendants) {
          const child = summaryFromAggregate(ledger, aggregate);
          if (!child || !isActiveDelegatedTaskPhase(child.phase)) continue;
          try {
            const result = await stopChild({ parentTaskId: resolved.child.delegatedTaskId, delegationKey: child.delegationKey, reason: args.reason });
            if (!result.accepted || result.message) skippedDescendants.push(`${child.delegatedTaskId}: ${result.message ?? result.reason ?? "refused"}`);
          } catch (error) { skippedDescendants.push(`${child.delegatedTaskId}: ${String(error)}`); }
        }
        notifyChanged(args.parentTaskId);
        return { ...accepted({
          duplicate: transition.duplicate,
          child: summaryFromTransition(resolved.ledger, transition),
        }), message: skippedDescendants.length ? skippedDescendants.join("; ").slice(0, 500) : null };
      } finally {
        stoppingTasks.delete(resolved.child.delegatedTaskId);
      }

  };

  return {
    delegate: delegateChild,
    delegateFromTool,
    async reviewRevision(rawArgs: unknown) {
      const parsed = ReviewRevisionArgsSchema.safeParse(rawArgs);
      if (!parsed.success || !isReservedDelegationKey(parsed.data.delegationKey)) return null;
      const resolved = await resolveForAction(parsed.data);
      if (!resolved.ok) return null;
      const aggregate = resolved.ledger.getRunAggregate({ runId: resolved.runId, stepId: resolved.stepId });
      if (!aggregate) return null;
      const current = await captureReviewRevision({ workspaceId: resolved.child.delegatedWorkspaceId,
        repositoryPath: aggregate.run.ownership.repositoryPath, resolveWorkspace: dependencies.host.resolveWorkspace,
        readRevision: dependencies.readWorkspaceRevision });
      const latest = resolved.ledger.getRunAggregate({ runId: resolved.runId, stepId: resolved.stepId });
      if (!latest || latest.step.attempt !== aggregate.step.attempt || latest.step.executionId !== aggregate.step.executionId) return null;
      return reviewRevisionState(resolved.ledger.listRunReceipts({ runId: resolved.runId }), aggregate.step, current);
    },

    /**
     * A fresh attempt on a delegation that ended without succeeding. Provider
     * and lifecycle come from the delegation the ledger already holds; model,
     * effort and permission profile come from the original claim receipt unless the
     * caller explicitly overrides the profile; and the retry always reuses the
     * workspace the delegation already owns. That keeps the retry the same
     * delegation rather than a new one borrowing its key — only the prompt is
     * expected to change.
     */
    async retry(rawArgs: unknown, context: DelegatedTaskRequestContext = {}): Promise<DelegatedTaskActionResponse> {
      const parsed = DelegatedTaskRetryArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return rejected("invalid-request");
      }
      const args = parsed.data;
      const resolved = await resolveForAction(args);
      if (!resolved.ok) {
        return resolved.rejection;
      }
      if (!resolveDelegatedTaskControls(resolved.child).canRetry) {
        return rejected("invalid-state", resolved.child);
      }
      // The first claim receipt carries the inputs the delegation was created
      // with. Best effort on purpose: a delegation claimed before the receipt
      // recorded them simply falls back to the defaults it used to get.
      let originalClaim: RunReceiptRecord | undefined;
      try {
        originalClaim = resolved.ledger
          .listRunReceipts({ runId: resolved.runId })
          .find((receipt) => receipt.type === "accepted");
      } catch (error) {
        reportError(error, { scope: "retry-child", runId: resolved.runId });
      }
      return delegateChild({
        repositoryPath: args.repositoryPath,
        parentWorkspaceId: args.parentWorkspaceId,
        parentTaskId: args.parentTaskId,
        delegationKey: args.delegationKey,
        prompt: args.prompt,
        providerId: resolved.child.providerId,
        ...(originalClaim?.detail?.model
          ? { model: originalClaim.detail.model }
          : {}),
        ...(originalClaim?.detail?.effort
          ? { effort: originalClaim.detail.effort }
          : {}),
        permissionProfile:
          args.permissionProfile ??
          originalClaim?.detail?.permissionProfile ??
          "inherit",
        ...(originalClaim?.detail?.access ? { access: originalClaim.detail.access } : {}),
        // The retry runs as the same agent, applied to the new prompt again.
        ...(originalClaim?.detail?.agentConfigId ? { agentConfigId: originalClaim.detail.agentConfigId } : {}),
        // A pinned delegation stays pinned: a retry after the workspace moved is refused.
        ...(originalClaim?.detail?.expectedHead ? { expectedHead: originalClaim.detail.expectedHead } : {}),
        lifecycle: resolved.child.lifecycle,
        ...(originalClaim?.detail?.supervisorMaxTurns ? { maxTurns: originalClaim.detail.supervisorMaxTurns } : {}),
        // Inert on a retry — the delegation keeps the workspace it already
        // owns (`delegatedWorkspaceId` is reused), so a new-worktree delegation
        // retries inside its original worktree and never cuts a second one.
        workspace: { mode: "same-workspace" },
        retry: true,
      }, { accounts: context.accounts, mcpTarget: originalClaim?.detail ?? undefined, parentTurnId: originalClaim?.detail?.parentTurnId });
    },

    /**
     * One more turn on a child that is parked open. The delegation stays in
     * `waiting` for the whole follow-up — the ledger records the delegation's
     * lifecycle, and the child's own task surface is where its turn-by-turn
     * state lives.
     */
    async followUp(rawArgs: unknown, context: DelegatedTaskRequestContext = {}): Promise<DelegatedTaskActionResponse> {
      const parsed = DelegatedTaskFollowUpArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return rejected("invalid-request");
      }
      const args = parsed.data;
      const resolved = await resolveForAction(args);
      if (!resolved.ok) {
        return resolved.rejection;
      }
      let target = resolved.step.target;
      const previousTarget = target;
      const executionId = resolved.step.executionId;
      if (
        !resolveDelegatedTaskControls(resolved.child).canFollowUp ||
        !target ||
        !executionId
      ) {
        return rejected("invalid-state", resolved.child);
      }
      if (resolved.child.lifecycle === "supervised") {
        // A supervised Run keeps the permissions it was admitted with; a reply cannot
        // narrow or widen them, so an explicit profile is refused rather than ignored.
        if (args.permissionProfile && args.permissionProfile !== "inherit") return rejected("invalid-request", resolved.child);
        // The child's own Run keeps its admitted permissions, model and budget; the
        // runtime re-checks that its stage still waits before it continues. Its
        // supervisor stays in flight while it waits, so that is not "already active".
        const agentRunId = resolved.child.agentRunId!;
        const read = await dependencies.host.readAgentRun?.({ agentRunId }).catch(() => null) ?? null;
        const detail = read && !("missing" in read) ? read : null;
        const stage = detail?.stages.filter((record) => record.stageId === detail.agentRun.workflow.stages[detail.agentRun.currentStageIndex]?.id).at(-1);
        if (!detail || !stage || !dependencies.host.replyAgentRun) return rejected("invalid-state", resolved.child);
        const seenSequence = detail.events.at(-1)?.sequence ?? 0;
        let replied: unknown;
        try {
          replied = await dependencies.host.replyAgentRun({ agentRunId, stageId: stage.stageId, attempt: stage.attempt, feedback: args.prompt });
        } catch (error) {
          // The run's own words say what does not clear by waiting.
          return rejected("stale-execution", resolved.child, error instanceof Error && error.message ? error.message.slice(0, 500) : undefined);
        }
        // The run could not take the reply yet and holds it in its queue.
        const queued = (replied as Partial<AgentRunDetail> | null)?.events?.findLast((event) =>
          event.kind === REPLY_QUEUE_EVENT_KIND && event.sequence > seenSequence && event.detail.operation === "queued");
        // i18n-ignore: model-facing delegation response
        if (queued) return { ...accepted({ duplicate: false, child: resolved.child }),
          message: `${typeof queued.detail.reason === "string" ? queued.detail.reason : "Queued."} Stave delivers the reply by itself when that clears. Do not send it again or wait in a loop.` };
        return accepted({ duplicate: false, child: resolved.child });
      }
      if (inFlightByStepId.has(resolved.stepId)) {
        return rejected("already-active", resolved.child);
      }
      const originalClaim = acceptedReceiptForRun(resolved.ledger, resolved.runId, resolved.step.attempt);
      const mcpRefusal = await mcpContinuationRefusal(originalClaim?.detail, args.parentTaskId, context);
      if (mcpRefusal) return rejected("invalid-request", resolved.child, mcpRefusal);
      const permissionPolicy = await dependencies.resolvePermissionPolicy?.({ parentTaskId: args.parentTaskId, delegatedTaskId: target.taskId, providerId: target.providerId, permissionProfile: args.permissionProfile, agentConfigId: originalClaim?.detail?.agentConfigId });
      // Before the checks below, which stay synchronous with the target update.
      await revalidateSameWorkspaceWriters(resolved.ledger, { workspaceId: target.workspaceId, runId: resolved.runId, policy: permissionPolicy, providerId: target.providerId });
      if (inFlightByStepId.has(resolved.stepId)) return rejected("already-active", resolved.child);
      const fresh = resolved.ledger.getRunAggregate({ runId: resolved.runId, stepId: resolved.stepId });
      if (!fresh || fresh.step.executionId !== executionId || fresh.step.status !== "waiting") return rejected("stale-execution", resolved.child);
      if (expireMcpFollowUp(resolved.ledger, resolved.child)) return rejected("invalid-state", resolved.child);
      target = nextTurnTarget(target);
      const writer = sameWorkspaceWriter(resolved.ledger, { workspaceId: target.workspaceId, runId: resolved.runId, policy: permissionPolicy, providerId: target.providerId });
      if (writer) return writerBusy(writer, resolved.child);
      if (!resolved.ledger.setRunStepTarget({ runId: resolved.runId, stepId: resolved.stepId, target, expectedExecutionId: executionId }))
        return rejected("stale-execution", resolved.child);
      if (originalClaim?.detail?.expectedHead) {
        const workspace = await dependencies.host.resolveWorkspace({ workspaceId: target.workspaceId });
        const head = workspace && dependencies.readHead ? await dependencies.readHead(workspace.workspacePath).catch(() => null) : null;
        const expected = originalClaim.detail.expectedHead.toLowerCase();
        const current = resolved.ledger.getRunAggregate({ runId: resolved.runId, stepId: resolved.stepId });
        if (!current || current.step.executionId !== executionId || current.step.target?.turnExecutionId !== target.turnExecutionId || current.step.status !== "waiting") {
          return rejected("stale-execution", resolved.child);
        }
        if (!head || !(head.toLowerCase().startsWith(expected) || expected.startsWith(head.toLowerCase()))) {
          resolved.ledger.setRunStepTarget({ runId: resolved.runId, stepId: resolved.stepId, target: previousTarget!, expectedExecutionId: executionId, expectedTurnExecutionId: target.turnExecutionId });
          return rejected("head-mismatch", resolved.child);
        }
      }
      clearMcpFollowUpExpiry(resolved.stepId);
      runChildTurn({
        ledger: resolved.ledger,
        runId: resolved.runId,
        stepId: resolved.stepId,
        parentTaskId: args.parentTaskId,
        executionId,
        target,
        scope: "follow-up-child",
        turn: {
          prompt: args.prompt,
          model: originalClaim?.detail?.model,
          effort: originalClaim?.detail?.effort,
          permissionProfile: args.permissionProfile,
          permissionPolicy,
          lifecycle: resolved.child.lifecycle,
          accounts: accountsForDelegatedTurn(context.accounts, originalClaim?.detail?.targetAccountProfileId),
          mcpTarget: originalClaim?.detail ?? undefined,
        },
      });
      const response = accepted({ duplicate: false, child: resolved.child });
      return context.waitForAccountAnswer && originalClaim?.detail?.targetAccountProfileId
        ? waitWithAdmission(args.parentTaskId, response, resolveDelegatedTaskWaitSeconds(undefined, undefined, true))
        : response;
    },

    /**
     * Release the delegation and leave the child running. Only the parent's
     * claim ends here: the delegated task is never asked to stop, which is the one
     * thing that separates this from `stop`.
     */
    async detach(rawArgs: unknown): Promise<DelegatedTaskActionResponse> {
      const parsed = DelegatedTaskDetachArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return rejected("invalid-request");
      }
      const args = parsed.data;
      const resolved = await resolveForAction(args);
      if (!resolved.ok) {
        return resolved.rejection;
      }
      if (!resolveDelegatedTaskControls(resolved.child).canDetach) {
        return rejected("invalid-state", resolved.child);
      }
      const transition = resolved.ledger.cancelRunStep({
        runId: resolved.runId,
        stepId: resolved.stepId,
        idempotencyKey: `detach:${args.delegationKey}`,
        detail: {
          code: "delegated-task-detached",
          providerId: resolved.child.providerId,
        },
        error: DELEGATED_TASK_DETACHED_REASON,
        now: now(),
      });
      if (!transition.accepted) {
        return rejected(
          toRejectionReason(transition.reason),
          summaryFromTransition(resolved.ledger, transition) ?? resolved.child,
        );
      }
      clearMcpFollowUpExpiry(resolved.stepId);
      // The child is an ordinary task from here on, so its delegation stamp
      // must go too — that stamp is what hides it from workspace task
      // listings. Best effort: the ledger release above is the authority, and
      // an unreachable host must not turn a completed detach into a refusal.
      const target = resolved.step.target;
      if (target && !transition.duplicate) {
        try {
          await dependencies.host.releaseTaskParent({
            workspaceId: target.workspaceId,
            taskId: target.taskId,
          });
        } catch (error) {
          reportError(error, { scope: "detach-child", runId: resolved.runId });
        }
      }
      notifyChanged(args.parentTaskId);
      return accepted({
        duplicate: transition.duplicate,
        child: summaryFromTransition(resolved.ledger, transition),
      });
    },

    async list(rawArgs: unknown) {
      const parsed = DelegatedTaskListArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return DelegatedTaskListSchema.parse([]);
      }
      const ledger = await getLedger();
      await ensureReconciled(parsed.data.parentTaskId);
      const summaries = ledger
        .listRunAggregatesByOrigin({
          originKind: "task",
          originId: parsed.data.parentTaskId,
          limit: DELEGATED_TASK_LIST_LIMIT,
        })
        .flatMap((aggregate) => {
          const summary = summaryFromAggregate(ledger, aggregate, ledger.delegatedAnswers);
          return summary ? [summary] : [];
        })
        .filter(
          (summary) =>
            parsed.data.includeFinished ||
            isActiveDelegatedTaskPhase(summary.phase),
        );
      return DelegatedTaskListSchema.parse(summaries);
    },

    /** The subagent answers no turn of this parent carried yet, oldest first. */
    async collectAnswers(args: DelegatedTaskAnswersArgs) {
      const ledger = await getLedger();
      await ensureReconciled(args.parentTaskId);
      return collectOwedDelegatedTaskAnswers(ledger, { ...args, now: now() });
    },

    stop: stopChild,

    reconcile,

    /** Start or drop what waits in the queue now; the coordinator also does this by itself. */
    processQueue: () => drainQueue(),

    /**
     * Settle the delegations this process started but has not yet recorded a
     * terminal receipt for. The ledger is the durable record either way — this
     * only lets a caller wait for the in-process half rather than racing it.
     */
    async waitForInFlight() {
      await Promise.all([...inFlightByStepId.values()]);
    },

    /**
     * The delegation that owns a task, seen from the child's side. A delegated task
     * is an ordinary task, so the only way its own surface can show who
     * delegated it is to ask the ledger.
     */
    getParentLink,

    async get(args: { parentTaskId: string; delegationKey: string }) {
      const runId = buildDelegatedTaskRunId(args);
      const ledger = await getLedger();
      const aggregate = ledger.getRunAggregate({
        runId,
        stepId: buildDelegatedTaskStepId(runId),
      });
      const summary = aggregate
        ? summaryFromAggregate(ledger, aggregate)
        : null;
      return summary ? DelegatedTaskSummarySchema.parse(summary) : null;
    },
  };
}

export type DelegatedTaskCoordinator = ReturnType<
  typeof createDelegatedTaskCoordinator
>;
