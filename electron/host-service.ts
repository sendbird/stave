import { createSharedMcpHostBroker, type SharedMcpHostRequest, type SharedMcpHostResponse } from "./host-service/shared-mcp-transport";
import { setSharedMcpRegistryPorts } from "./providers/shared-mcp-runtime";
import { getSharedMcpImportMap, parseSharedMcpImport, readSharedMcpImportFiles } from "./providers/shared-mcp-import";
import { buildClaudeEnv } from "./providers/claude-sdk-runtime";
import { isUsageLimitReservationId } from "../src/lib/providers/usage-limit-reservation";
import { requestClaudeBackgroundTask } from "./providers/claude-background-tasks";
import { getPullRequestStack, retargetPullRequestStack } from "./host-service/pull-request-stack-runtime";
import { TurnSnapshotService } from "./host-service/turn-snapshots";
import { TurnSnapshotOwnerSchema, TurnSnapshotRestoreSchema, TurnSnapshotListSchema, TurnSnapshotResultSchema } from "../src/lib/turn-snapshots";
import { onProviderLiveTurnsChanged, setTurnFileSnapshotCapture } from "./providers/runtime";
import { createHostTurnAdmission } from "./host-service/turn-admission-host";
import { createQueuedTurnRecoveryHandlers } from "./host-service/turn-admission-recovery";
import { TurnAdmissionWaitResultSchema } from "./host-service/turn-admission";
import { createTarsBatchRuntime } from "./host-service/tars-batch";
import { createHostTarsMergeArchiver } from "./host-service/tars-merge-archive";
import { createWorkspaceCleanupRuntime } from "./host-service/workspace-cleanup-runtime";
import { WorkspaceCleanupListArgsSchema, WorkspaceCleanupRequestIdSchema, WorkspaceCleanupPreviewArgsSchema, WorkspaceCleanupActArgsSchema, WorkspaceCleanupTargetSchema, WorkspaceCleanupPolicySchema, WorkspaceDiskUsageArgsSchema, SubAgentWorktreeRemoveArgsSchema, RunningAgentWorktreesSchema, WorkspaceTidyArgsSchema, WorkspaceAutomaticTidyArgsSchema } from "../src/lib/workspace-cleanup-contract";
import { UnclaimedDelegationArchiveArgsSchema } from "../src/lib/workspace-cleanup-contract";
import { z as cleanupZ } from "zod";
import { undoTarsAction } from "./host-service/tars-action-undo";
import { setRunQuestionAnswerer } from "./host-service/run-question-answer";
import { recordTurnCompletedChecks } from "./host-service/turn-check-digest";
import { findAutomationWorkspace } from "./host-service/automation-workspace-location";
import { createTarsExecutionRouter } from "./host-service/tars-execution-routing";
import { rememberAdaptiveQuota } from "./providers/adaptive-observations";
import { readTeamProviderUsage } from "./host-service/supervision/provider-usage-context";
import { registerDelegationPolicyObserver, resolveHostCallerGrant, resolveHostDelegationDefaults, resolveHostDelegationPolicy, resolveHostDelegationStrengths, syncDelegationPermissionSettings } from "./host-service/delegation-policy";
import { applyRuntimeLocale, i18n } from "../src/i18n/runtime";
import { readAgentHistory } from "./providers/agent-history";
import { currentProviderAccountId, withRequestAccountScope } from "./provider-accounts/runtime-scope";
import { withGatewayCredential } from "./provider-accounts/gateway-runtime";
import { createHostGatewayCredentialBroker, setHostGatewayCredentialBroker, requestHostGatewayCredentials, type HostGatewayCredentialRequest } from "./provider-accounts/host-gateway-credentials";
import { createHostSecretEnvBroker, setHostSecretEnvResolver, type HostSecretEnvRequest, type HostSecretEnvResponse } from "./shared/host-secret-env";
import { realpathSync } from "node:fs";
import { readPullRequestTemplate } from "./host-service/pull-request-template";
import { workspaceExecutionGate } from "./shared/workspace-execution-gate";
import { WorkspaceExecutionArgsSchema } from "../src/lib/performance/workspace-execution";
import { randomUUID } from "node:crypto";
import {
  buildPullRequestDescriptionPrompt,
  generateFallbackPullRequestDraft,
  mergePullRequestDraft,
  resolvePullRequestComparisonBaseRef,
  resolvePullRequestTitle,
} from "../src/lib/source-control-pr";
import { DEFAULT_PROMPT_PR_DESCRIPTION } from "../src/lib/providers/prompt-defaults";
import type { ProviderAccountSelection } from "../src/lib/providers/provider-account-selection";
import {
  cleanupAllScriptProcesses,
  getScriptStatuses,
  hasWorkspaceOrbitHost,
  runScriptEntry,
  runScriptHook,
  setWorkspaceScriptEventListener,
  stopAllWorkspaceScriptProcesses,
  stopScriptEntry,
} from "./main/workspace-scripts";
import {
  ensureHostServicePersistenceReady,
  resetHostServicePersistence,
} from "./host-service/persistence";
import {
  checkoutDefaultBranchDetached,
  checkoutScmBranch,
  cherryPickScmCommit,
  commitSourceControl,
  createScmBranch,
  createScmPullRequest,
  createScmTag,
  deleteScmBranch,
  deleteScmTag,
  diffSourceControlFile,
  discardSourceControlPath,
  fetchScmBranch,
  fetchGitHubPrStatus,
  fetchRepoMergeSettings,
  getScmCommitDetails,
  getScmCommitDiff,
  getScmCommitFiles,
  getScmGraph,
  getScmHistory,
  getScmStatus,
  listScmBranches,
  mergeScmBranch,
  mergeScmPr,
  pullScmBranch,
  pushScmBranch,
  rebaseScmBranch,
  renameScmBranch,
  resetScmCommit,
  revertScmCommit,
  setScmPrReady,
  stageAllSourceControl,
  stageSourceControlFile,
  stageSourceControlFiles,
  tryAutoFixLintErrors,
  unstageAllSourceControl,
  unstageSourceControlFile,
  updateScmPrBranch,
} from "./host-service/scm-runtime";
import { getScmReviewDiff, getScmReviewFileDiff } from "./host-service/scm-review-diff";
import {
  fetchPrCheckLogs,
  fetchPrContextIndex,
} from "./host-service/pr-context-runtime";
import { runGitHubPrActivity } from "./host-service/github-pr-activity-runtime";
import { runGitHubPrManage } from "./host-service/github-pr-manage-runtime";
import {
  fetchGitHubPullRequestReviewDetail,
  listGitHubPullRequests,
  submitGitHubPullRequestReview,
} from "./host-service/github-pr-review-runtime";
import * as localMcpRuntime from "./host-service/local-mcp-runtime";
import { createWorkspacePlanFileWriter } from "./host-service/local-mcp-plan-files";
import { loadUserPermissionOptions, runSupervisedTurn } from "./host-service/supervised-turn";
import { createAutomationRuntime } from "./host-service/automation-runtime";
import { createAgentPrAutoWatch } from "./host-service/agent-pr-auto-watch";
import { turnPullRequestEvidence } from "./host-service/turn-pr-evidence";
import { isPullRequestWatchEnabled } from "../src/lib/supervision/pull-request-watch";
import { createWakeUpRuntime } from "./host-service/wake-up-runtime";
import { createHostTarsPublisher, createHostTarsRuntime } from "./host-service/tars-host";
import { applyTarsDecision, confirmTarsProposal, type TarsDecisionPorts } from "./host-service/tars-decisions";
import { actTars } from "./host-service/tars-control";
import { reprioritizeTars } from "./host-service/tars-queue";
import { snapshotTarsWorkingChanges, tarsWorkingChangesRef, tarsWorkspacePath } from "./host-service/tars-working-changes";
import { createPullRequestWatchReader } from "./host-service/pull-request-watch-reader";
import { listTaskCompletionSignals, listUnrecordableSubagentAnswers, recordCommittedTurnAnswers } from "./host-service/delegated-task-signals";
import { createHostAgentRunRuntime, resolveWorkspacePath } from "./host-service/supervision/agent-run-host";
import { getProviderAccountRegistry } from "./provider-accounts/registry";
import { createHostConstrainedRouter } from "./host-service/supervision/agent-run-routing-host";
import { withConstrainedRoutingCancellation } from "./providers/constrained-routing-cancellation";
import { invokeAgentRunRuntime } from "./host-service/supervision/agent-run-runtime";
import {
  createHostAssignRuntime,
  hostAgentCatalogSynced,
  hostAgents,
  invokeAgentAction,
} from "./host-service/supervision/assign-host";
import { createTerminalRuntime } from "./host-service/terminal-runtime";
import { createCursorChatId } from "./host-service/cursor-chat-id";
import { discoverWorkspaceListeningPorts } from "./host-service/workspace-listening-ports";
import { getResourceProcessOwners } from "./shared/resource-process-owners";
import { getWorkspaceScriptProcess, listWorkspaceScriptProcessKeys } from "./main/workspace-scripts/state";
import { readHostServiceResourceMetrics } from "./host-service/resource-metrics";
import {
  parseExpectedHostParentPid,
  startHostParentWatchdog,
} from "./host-service/parent-watchdog";
import type {
  AnyHostServiceRequestEnvelope,
  AnyHostServiceResponseEnvelope,
  HostServiceEventMap,
  HostServiceEventName,
  HostLocalMcpAction,
  HostAutomationAction,
  HostWakeUpAction,
  HostServiceMethod,
  HostServiceResponseMap,
} from "./host-service/protocol";
import {
  providerRuntime,
  setProviderTurnAdmission,
  setAgentRunUserTurnResolver,
  setProviderDecisionAnsweredListener,
  setProviderTurnCommittedListener,
} from "./providers/runtime";
import { prepareDelegatedAgentRun } from "./host-service/supervision/delegated-agent-run-host";
import { handleMcpAppViewRequest } from "./providers/mcp-app-view-requests";
import { getProviderModelCatalog } from "./providers/provider-model-catalog";
import {
  archiveCodexThread,
  batchWriteCodexConfig,
  compactCodexThread,
  forkCodexThread,
  getCodexAppServerClientFromRuntimeOptions,
  getCodexAppServerSnapshot,
  getCodexMcpRuntimeStatus,
  getCodexModelCatalog,
  getCodexPluginDetail,
  resolveCodexExecutablePath,
  importCodexExternalConfig,
  installCodexPlugin,
  listCodexConfiguredMcpNames,
  readCodexThread,
  readCodexMcpResource,
  renameCodexThread,
  reviewCodexWorktreeDiff,
  rollbackCodexThread,
  setCodexExperimentalFeatureEnablement,
  suggestCodexPRDescription,
  startCodexMcpOauthLogin,
  startCodexReview,
  uninstallCodexPlugin,
  writeCodexConfigValue,
} from "./providers/codex-app-server-runtime";
import { getRateLimitsSnapshot } from "./providers/rate-limits/rate-limits-snapshot";
import { subscribeQuotaObservations } from "./providers/rate-limits/quota-observations";
import { closeKiroUsageConnection } from "./providers/rate-limits/kiro-usage-fetcher";
import {
  forkClaudeSession,
  getClaudeContextUsage,
  getClaudeMcpStatus,
  prewarmClaudeSdk,
  listClaudeInstalledPlugins,
  renameClaudeSession,
  reloadClaudePlugins,
  rewindClaudeFiles,
  reviewClaudeWorktreeDiff,
  suggestClaudePRDescription,
  startClaudeMcpOauthLogin,
} from "./providers/claude-sdk-runtime";
import { startCursorMcpOauthLogin } from "./providers/cursor-mcp-oauth";
import {
  classifyUtilityRoute,
  cancelUtilityRouteClassification,
  enhanceUtilityPrompt,
  suggestUtilityCommitMessage,
  suggestUtilityTaskName,
} from "./providers/utility-inference";
import { askSideQuestion } from "./host-service/side-question";
import {
  normalizePrePrReviewProvider,
  PRE_PR_REVIEW_BRANCH_DIFF_MAX_CHARS,
  PRE_PR_REVIEW_WORKING_TREE_DIFF_MAX_CHARS,
} from "../src/lib/source-control-review";
import {
  getCodexMcpStatus,
  getToolingStatusSnapshot,
  syncWorkspaceWithOriginMain,
} from "./main/utils/tooling-status";
import { isDoneEvent } from "./main/utils/provider-events";
import {
  prepareCliExecutableDiscovery,
  refreshMcpLoginShellEnv,
} from "./providers/cli-path-env";
import {
  resolveCommandCwd,
  runCommand,
  runCommandArgs,
} from "./main/utils/command";
import { ProviderDecisionDeliveryError } from "./providers/provider-decision-delivery-error";
import type { BridgeEvent, StreamTurnArgs } from "./providers/types";
import { truncateUtf8Middle } from "./shared/bounded-text";
import {
  HOST_SERVICE_PROTOCOL_BUFFER_MAX_BYTES,
  HOST_SERVICE_PROTOCOL_MESSAGE_MAX_BYTES,
  HOST_SERVICE_QUEUE_REJECTED_PREFIX,
  OutboundBacklog,
  outboundBacklogKind,
  outboundQueueLimitBytes,
  truncateHostServiceErrorMessage,
} from "./shared/host-service-transport";
import {
  JsonMessageFrameDecoder,
  serializeJsonFramedMessage,
} from "./shared/json-message-framing";
import { collectUntrackedWorkingTreeDiff } from "./host-service/pr-description-context";
import {
  buildIntentGuardFingerprint,
  IntentGuardFingerprintCache,
} from "./host-service/intent-guard-cache";
import {
  cancelSecondaryProviderRun,
  executeSecondaryProviderRun,
} from "./providers/secondary-run-executor";
import {
  applyMcpServerConfigMutation,
  listMcpServerConfigs,
  previewMcpServerConfigMutation,
} from "./providers/mcp-config-management";
import { claimHostServiceStdout } from "./host-service/stdout-guard";
import { toPersistenceTurnUsage } from "./persistence/turn-usage";
import type { PersistenceTurnUsage } from "./persistence/types";

/**
 * Claimed before anything in this process can log: stdout carries the protocol
 * frames, and a single `console.log` landing between them fails the parent's
 * decoder. Everything else that writes to stdout now goes to stderr instead.
 */
const hostServiceStdout = claimHostServiceStdout();

type HostServiceOutboundMessage =
  | HostGatewayCredentialRequest
  | HostSecretEnvRequest
  | SharedMcpHostRequest
  | AnyHostServiceResponseEnvelope
  | {
      type: "ready";
    }
  | {
      type: "event";
      event: HostServiceEventName;
      payload: HostServiceEventMap[HostServiceEventName];
    };

const HOST_SERVICE_QUEUE_WARN_DEPTH = 24;
const HOST_SERVICE_QUEUE_WARN_BYTES = 256 * 1024;
const HOST_SERVICE_QUEUE_SLOW_WRITE_MS = 48;
const HOST_SERVICE_QUEUE_LOG_INTERVAL_MS = 2_000;
const HOST_SERVICE_SHUTDOWN_TIMEOUT_MS = 10_000;
/**
 * Absolute backstop after a shutdown has been triggered. Even if `shutdown()`
 * itself wedges past its internal timeout (a sync persistence close that
 * blocks, an exit path that never settles), the process still terminates
 * instead of lingering as a ghost that keeps provider subprocesses alive.
 */
const HOST_SERVICE_HARD_EXIT_TIMEOUT_MS =
  HOST_SERVICE_SHUTDOWN_TIMEOUT_MS + 5_000;
const HOST_PROVIDER_EVENT_STRING_MAX_BYTES = 128 * 1024;
const HOST_PROVIDER_EVENT_LIST_MAX_ITEMS = 32;
const HOST_SERVICE_STDIN_BUFFER_MAX_BYTES =
  HOST_SERVICE_PROTOCOL_BUFFER_MAX_BYTES;
const HOST_SERVICE_STDIN_MESSAGE_MAX_BYTES =
  HOST_SERVICE_PROTOCOL_MESSAGE_MAX_BYTES;

let messageWriteChain = Promise.resolve();
let pendingMessageCount = 0;
let pendingMessageBytes = 0;
let peakPendingMessageCount = 0;
let peakPendingMessageBytes = 0;
let lastBackpressureLogAt = 0;
let backpressureWarningActive = false;
let fatalHostServiceError: Error | null = null;
let shutdownTriggered = false;

function describeOutboundMessage(message: HostServiceOutboundMessage) {
  if (message.type === "gateway-credential-request" || message.type === "shared-mcp-request" || message.type === "secret-env-request") return message.type;
  if (message.type === "ready") {
    return "ready";
  }
  if (message.type === "response") {
    return `response:${message.id}`;
  }
  return `event:${message.event}`;
}

const isDevBuild = !!process.env.STAVE_DEV;
const gatewayCredentialBroker = createHostGatewayCredentialBroker((request) => writeMessage(request));
setHostGatewayCredentialBroker(gatewayCredentialBroker);
// Provider runtimes here cannot open the vault; bound secrets come from main.
const secretEnvBroker = createHostSecretEnvBroker((request) => writeMessage(request));
setHostSecretEnvResolver((secretIds) => secretEnvBroker.resolve(secretIds));
const sharedMcpBroker = createSharedMcpHostBroker((request) => writeMessage(request));
setSharedMcpRegistryPorts({
  load: () => sharedMcpBroker.request(),
  record: (provider, outcomes) => {
    try {
      ensureHostServicePersistenceReady().saveSharedMcpSessionStatus(provider, outcomes);
    } catch {
      // A Settings observation must not interrupt a provider session.
    }
  },
});

function logHostServiceQueue(message: string) {
  if (!isDevBuild) return;
  process.stderr.write(`[host-service:backpressure] ${message}\n`);
}

const outboundBacklog = new OutboundBacklog();
const QUEUE_REJECTION_LOG_INTERVAL_MS = 10_000;
let lastQueueRejectionLogAt = 0;
/**
 * In every build, a rejected message says what filled the queue; the main
 * process keeps these lines in its diagnostic log (`renderer-errors.log`).
 */
function logQueueRejection(label: string, messageBytes: number) {
  const now = Date.now();
  if (now - lastQueueRejectionLogAt < QUEUE_REJECTION_LOG_INTERVAL_MS) return;
  lastQueueRejectionLogAt = now;
  try {
    process.stderr.write(`${HOST_SERVICE_QUEUE_REJECTED_PREFIX} label=${label} bytes=${messageBytes} pendingBytes=${pendingMessageBytes} pendingMessages=${pendingMessageCount} top=${outboundBacklog.describeTop()}\n`);
  } catch {
    // Diagnostics never fail the host.
  }
}

function maybeLogQueueBackpressure(args: {
  reason: string;
  label: string;
  durationMs?: number;
}) {
  const overThreshold =
    pendingMessageCount >= HOST_SERVICE_QUEUE_WARN_DEPTH ||
    pendingMessageBytes >= HOST_SERVICE_QUEUE_WARN_BYTES;
  const isSlowWrite =
    typeof args.durationMs === "number" &&
    args.durationMs >= HOST_SERVICE_QUEUE_SLOW_WRITE_MS;
  if (!overThreshold && !isSlowWrite) {
    return;
  }
  const now = Date.now();
  if (now - lastBackpressureLogAt < HOST_SERVICE_QUEUE_LOG_INTERVAL_MS) {
    return;
  }
  lastBackpressureLogAt = now;
  backpressureWarningActive = true;
  const durationSuffix =
    typeof args.durationMs === "number" ? ` durationMs=${args.durationMs}` : "";
  logHostServiceQueue(
    `${args.reason} label=${args.label} pendingMessages=${pendingMessageCount} pendingBytes=${pendingMessageBytes} peakMessages=${peakPendingMessageCount} peakBytes=${peakPendingMessageBytes}${durationSuffix}`,
  );
}

function maybeLogQueueRecovery() {
  if (!backpressureWarningActive) {
    return;
  }
  if (pendingMessageCount > 0 || pendingMessageBytes > 0) {
    return;
  }
  backpressureWarningActive = false;
  logHostServiceQueue(
    `drained peakMessages=${peakPendingMessageCount} peakBytes=${peakPendingMessageBytes}`,
  );
}

function scheduleHardExit(exitCode: number) {
  const timer = setTimeout(() => {
    process.stderr.write(
      `[host-service] shutdown did not complete within ${HOST_SERVICE_HARD_EXIT_TIMEOUT_MS}ms; forcing exit\n`,
    );
    process.exit(exitCode);
  }, HOST_SERVICE_HARD_EXIT_TIMEOUT_MS);
  timer.unref?.();
}

/**
 * Single guarded path for every way this process can end (stdin close, fatal
 * protocol error, termination signal): run `shutdown()` exactly once so
 * provider subprocesses, PTYs, and the turn journal are cleaned up, and arm a
 * hard-exit backstop so a wedged shutdown still exits.
 */
function beginGuardedShutdown(args: { reason: string; exitCode: number }) {
  if (shutdownTriggered) {
    return false;
  }
  shutdownTriggered = true;
  scheduleHardExit(args.exitCode);
  void shutdown()
    .catch((shutdownError) => {
      process.stderr.write(
        `[host-service] shutdown error (${args.reason}): ${String(shutdownError)}\n`,
      );
    })
    .finally(() => {
      process.exit(args.exitCode);
    });
  return true;
}

function triggerFatalHostServiceError(error: Error) {
  if (fatalHostServiceError) {
    return;
  }
  fatalHostServiceError = error;
  process.stderr.write(`[host-service] ${error.message}\n`);
  beginGuardedShutdown({ reason: "fatal error", exitCode: 1 });
}

function shrinkProviderEventString(value: string, label: string) {
  return truncateUtf8Middle({
    value,
    maxBytes: HOST_PROVIDER_EVENT_STRING_MAX_BYTES,
    marker: `\n…<${label} truncated for transport>…\n`,
  });
}

function shrinkProviderStreamEventPayload(
  payload: HostServiceEventMap["provider.stream-event"],
): HostServiceEventMap["provider.stream-event"] {
  const event = payload.event;
  switch (event.type) {
    case "thinking":
      return {
        ...payload,
        event: {
          ...event,
          text: shrinkProviderEventString(event.text, "thinking"),
        },
      };
    case "text":
      return {
        ...payload,
        event: {
          ...event,
          text: shrinkProviderEventString(event.text, "text"),
        },
      };
    case "tool":
      return {
        ...payload,
        event: {
          ...event,
          input: shrinkProviderEventString(event.input, "tool-input"),
          output: event.output
            ? shrinkProviderEventString(event.output, "tool-output")
            : event.output,
        },
      };
    case "tool_result":
      return {
        ...payload,
        event: {
          ...event,
          output: shrinkProviderEventString(event.output, "tool-result"),
        },
      };
    case "diff":
      return {
        ...payload,
        event: {
          ...event,
          oldContent: shrinkProviderEventString(event.oldContent, "diff-old"),
          newContent: shrinkProviderEventString(event.newContent, "diff-new"),
        },
      };
    case "approval":
      return {
        ...payload,
        event: {
          ...event,
          description: shrinkProviderEventString(
            event.description,
            "approval-description",
          ),
        },
      };
    case "system":
      return {
        ...payload,
        event: {
          ...event,
          content: shrinkProviderEventString(event.content, "system"),
        },
      };
    case "subagent_progress":
      return {
        ...payload,
        event: {
          ...event,
          content: shrinkProviderEventString(
            event.content,
            "subagent-progress",
          ),
        },
      };
    case "error":
      return {
        ...payload,
        event: {
          ...event,
          message: shrinkProviderEventString(event.message, "error"),
        },
      };
    case "prompt_suggestions":
      return {
        ...payload,
        event: {
          ...event,
          suggestions: event.suggestions
            .slice(0, HOST_PROVIDER_EVENT_LIST_MAX_ITEMS)
            .map((suggestion) =>
              shrinkProviderEventString(suggestion, "prompt-suggestion"),
            ),
        },
      };
    default:
      return payload;
  }
}

function writeMessageNow(serializedMessage: string, label: string) {
  return new Promise<void>((resolve, reject) => {
    const startedAt = Date.now();
    hostServiceStdout.writeFrame(serializedMessage, (error) => {
      if (error) {
        reject(error);
        return;
      }
      maybeLogQueueBackpressure({
        reason: "slow-write",
        label,
        durationMs: Date.now() - startedAt,
      });
      resolve();
    });
  });
}

function writeMessage(message: HostServiceOutboundMessage) {
  const label = describeOutboundMessage(message);
  const serializedMessage = serializeJsonFramedMessage(message);
  const messageBytes = serializedMessage.serializedBytes;
  if (fatalHostServiceError) {
    return Promise.reject(fatalHostServiceError);
  }
  const queueLimitBytes = outboundQueueLimitBytes(message, messageBytes);
  if (pendingMessageBytes + messageBytes > queueLimitBytes) {
    const error = new Error(
      `protocol overflow: outbound queue exceeded ${queueLimitBytes} bytes`,
    );
    maybeLogQueueBackpressure({
      reason: "rejected",
      label,
    });
    logQueueRejection(label, messageBytes);
    return Promise.reject(error);
  }
  const backlogKind = outboundBacklogKind(message);
  outboundBacklog.add(backlogKind, messageBytes);
  pendingMessageCount += 1;
  pendingMessageBytes += messageBytes;
  peakPendingMessageCount = Math.max(
    peakPendingMessageCount,
    pendingMessageCount,
  );
  peakPendingMessageBytes = Math.max(
    peakPendingMessageBytes,
    pendingMessageBytes,
  );
  maybeLogQueueBackpressure({
    reason: "queued",
    label,
  });
  const nextWrite = messageWriteChain.then(
    () => writeMessageNow(serializedMessage.serialized, label),
    () => writeMessageNow(serializedMessage.serialized, label),
  );
  const trackedWrite = nextWrite
    .catch((error) => {
      triggerFatalHostServiceError(
        error instanceof Error ? error : new Error(String(error)),
      );
      throw error;
    })
    .finally(() => {
      pendingMessageCount = Math.max(0, pendingMessageCount - 1);
      pendingMessageBytes = Math.max(0, pendingMessageBytes - messageBytes);
      outboundBacklog.remove(backlogKind, messageBytes);
      maybeLogQueueRecovery();
    });
  messageWriteChain = trackedWrite.catch(() => {});
  return trackedWrite;
}

function emitEvent<TEvent extends HostServiceEventName>(
  event: TEvent,
  payload: HostServiceEventMap[TEvent],
) {
  const normalizedPayload =
    event === "provider.stream-event"
      ? shrinkProviderStreamEventPayload(
          payload as HostServiceEventMap["provider.stream-event"],
        )
      : payload;
  const writePromise = writeMessage({
    type: "event",
    event,
    payload: normalizedPayload as HostServiceEventMap[TEvent],
  });
  void writePromise.catch((error) => {
    process.stderr.write(
      `[host-service] failed to emit ${event}: ${String(error)}\n`,
    );
  });
  return writePromise;
}

// A hint only: main re-reads `provider.list-live-turns` for its idle-sleep
// blocker (`work-power-save.ts`) and resyncs on its own if this is dropped.
let liveTurnsChangeQueued = false;
onProviderLiveTurnsChanged(() => {
  if (liveTurnsChangeQueued) return;
  liveTurnsChangeQueued = true;
  queueMicrotask(() => {
    liveTurnsChangeQueued = false;
    void emitEvent("provider.live-turns-changed", {}).catch(() => {});
  });
});

const terminalRuntime = createTerminalRuntime({
  emitEvent,
  persistence: ensureHostServicePersistenceReady(),
});
const automationRuntime = createAutomationRuntime({
  isQueuedTurn: turnId => hostTurnAdmission.isQueued(turnId),
  persistence: ensureHostServicePersistenceReady(),
  runTask: localMcpRuntime.runTask,
  getTaskStatus: localMcpRuntime.getTaskStatus,
  getWorkspaceInformation: localMcpRuntime.getWorkspaceInformation,
  findWorkspace: findAutomationWorkspace,
  emitUnattendedAutomationsChanged: (payload) => {
    emitEvent("automation.unattended-authorizations-changed", payload);
  },
});
const agentRunRuntime = createHostAgentRunRuntime({
  isQueuedTurn: turnId => hostTurnAdmission.isQueued(turnId),
  // Read on each tick, after `assignRuntime` below exists.
  taskAgent: (taskId) => assignRuntime.agentForTask(taskId),
  delegatedAssignment: (taskId) => assignRuntime.assignmentForTask(taskId),
  emitChanged: (event) => {
    emitEvent("agent-run.changed", event);
  },
});
function turnSnapshots() {
  return new TurnSnapshotService(ensureHostServicePersistenceReady(), Number(process.env.STAVE_TURN_SNAPSHOT_LIMIT ?? 50), {
    hasRunningTerminal: (workspaceIds) => terminalRuntime.hasRunningWorkspaceProcesses(workspaceIds),
  });
}
// Capture is best effort: the service records why a turn has no snapshot and never throws.
setTurnFileSnapshotCapture(async (args) => {
  if (!args.workspaceId || !args.taskId || !args.turnId) return;
  await turnSnapshots().capture({workspaceId:args.workspaceId,taskId:args.taskId},args.turnId);
});
setAgentRunUserTurnResolver((args) => agentRunRuntime.prepareUserTurn(args));
// A subagent answer counts as delivered once the turn carrying it reaches its provider.
// One whose record keeps failing stops being resent, and the task says so once.
setProviderTurnCommittedListener((turn) => {
  const unrecordable = recordCommittedTurnAnswers(turn);
  // A delivered answer can make its subagent's workspace eligible for automatic cleanup.
  if (turn.subagentAnswers.length > unrecordable.length) workspaceCleanupRuntime.scheduleDelegatedSweep();
  if (unrecordable.length === 0 || !turn.workspaceId) return;
  void localMcpRuntime.notifySupervisorProblem({
    workspaceId: turn.workspaceId,
    taskId: turn.taskId,
    body: i18n.t("notifications:subagentAnswersUnrecorded"),
    payload: { source: "delegated-task", answers: unrecordable },
    dedupeKey: `delegated-task.answers_unrecorded:${turn.turnId}`,
  }).catch((error) => console.error("[delegated-task] unrecorded-answer warning failed", String(error)));
});
// The turn's record counts the time a decision waited on the user as waiting, not a stall.
setProviderDecisionAnsweredListener((answer) => {
  try {
    ensureHostServicePersistenceReady().turnDigests.recordDecisionAnswered(answer);
  } catch (error) {
    console.warn("[turn-digest] could not note an answered decision", error);
  }
});
setRunQuestionAnswerer((args) => agentRunRuntime.answerQuestion(args));
const assignRuntime = createHostAssignRuntime({
  emitChanged: (event) => emitEvent("agent.changed", event),
  // An agent run ends with the agent it ran as (released or replaced), now,
  // not at the next tick, so the user's next turn never lands inside it.
  onTaskAgentEnded: (taskId) => {
    void agentRunRuntime.endAgentRunForTask({ taskId }).catch((error) => {
      console.warn("[agent-runs] could not end the agent run of a released task", error);
    });
  },
});
const wakeUpRuntime = createWakeUpRuntime({
  persistence: ensureHostServicePersistenceReady(),
  isQueuedTurn: turnId => hostTurnAdmission.isQueued(turnId),
  getTaskSupervisionSnapshot: localMcpRuntime.getTaskSupervisionSnapshot,
  runSupervisedTurn,
  // A wake-up has no consent of its own: it runs with the user's settings.
  userPermissionOptions: loadUserPermissionOptions,
  // Wiring this is what makes completion observable at all: without it the
  // capability probe reports `unsupported` and a completion wake-up is
  // refused rather than left waiting for an event that never arrives.
  listCompletedDelegatedRuns: ({ taskId }) =>
    listTaskCompletionSignals({ taskId }),
  // What makes a pull request watch able to run at all; it reads the
  // checkout of the task's workspace, where its branch is.
  readPullRequestWatch: createPullRequestWatchReader({
    resolveWorkspacePath: async (workspaceId) => {
      const { repositories } = await localMcpRuntime.loadNormalizedRepositories();
      return (
        localMcpRuntime.findWorkspaceRegistration({ repositories, workspaceId })
          ?.workspacePath ?? null
      );
    },
  }),
  // A consumed receipt that never became a turn has to surface somewhere, or
  // "exactly one follow-up turn or one terminal notification" quietly becomes
  // neither.
  notifyWakeUpFailed: localMcpRuntime.notifyWakeUpFailed,
  // An agent run owns its lead task's automatic turns while it runs.
  getActiveAgentRunForTask: (taskId) =>
    agentRunRuntime.getActiveAgentRunForTask(taskId),
  emitChanged: (event) => {
    emitEvent("wake-up.changed", event);
  },
});
const agentPrAutoWatch = createAgentPrAutoWatch({
  wakeUps: wakeUpRuntime,
  context: async (candidate) => {
    const { repositories } = await localMcpRuntime.loadNormalizedRepositories();
    const registration = localMcpRuntime.findWorkspaceRegistration({ repositories, workspaceId: candidate.workspaceId });
    if (!registration) return null;
    const snapshot = await localMcpRuntime.getTaskSupervisionSnapshot(candidate);
    // One contract with the renderer: the synced global switch, overridden per repository.
    const enabled = isPullRequestWatchEnabled({
      globalSetting: ensureHostServicePersistenceReady().delegationPolicies.loadPullRequestWatchDefault(),
      repositoryOverride: registration.project.settingsOverrides?.createPrWatchEnabled,
    });
    return { cwd: registration.workspacePath, enabled, managed: snapshot.managed ?? false, snapshot };
  },
  evidence: turnPullRequestEvidence,
  owned: ({ workspaceId, number, url }) => ensureHostServicePersistenceReady().agentRuns.listActiveAgentRuns().some(run => run.workspaceId === workspaceId) ||
    ensureHostServicePersistenceReady().tars.snapshot().responsibilities.some(row =>
      (row.executionWorkspaceId === workspaceId && row.publication?.number === number || row.publication?.url === url)),
  onError: (error) => console.warn("[pr-auto-watch] discovery failed", error),
  // The tasks' notices read hints through the wake-up list.
  onHint: (hint) => { for (const taskId of hint.taskIds) emitEvent("wake-up.changed", { wakeUpId: "", workspaceId: hint.workspaceId, taskId }); },
});
function discoverAgentPullRequest(args: { workspaceId: string; taskId: string; turnId: string }) {
  turnPullRequestEvidence.complete(args.turnId);
  const turn = ensureHostServicePersistenceReady().listTurns({ ...args, limit: 1 })[0];
  if (turn) agentPrAutoWatch.notify({ ...args, startedAt: turn.createdAt, completedAt: turn.completedAt });
}
const tarsRuntime = createHostTarsRuntime({
  agentRuns: agentRunRuntime,
  assignments: assignRuntime,
  emitChanged: (event) => emitEvent("tars.changed", event),
});
// Publishing runs beside the runtime's queue: a push never holds up observation or controls.
const tarsPublisher = createHostTarsPublisher({ agentRuns: agentRunRuntime });
setWorkspaceScriptEventListener((envelope) => {
  emitEvent("workspace-scripts.event", envelope);
});
localMcpRuntime.setLocalMcpEventListener((event) => {
  if (event.type === "workspace-information-updated") {
    emitEvent("local-mcp.workspace-information-updated", event.payload);
    return;
  }
  if (event.type === "workspace-changed") {
    emitEvent("local-mcp.workspace-changed", event.payload);
    return;
  }
  emitEvent("local-mcp.task-turn-updated", event.payload);
  if (event.payload.done) {
    discoverAgentPullRequest(event.payload);
    agentRunRuntime.notifyTaskTurnFinished({ taskId: event.payload.taskId });
  }
});

registerDelegationPolicyObserver();
subscribeQuotaObservations((snapshot, metadata) => {
  rememberAdaptiveQuota(snapshot, metadata);
  try {
    ensureHostServicePersistenceReady().usageStatistics.recordQuota(snapshot, metadata, metadata.observedAt);
  } catch {
    console.warn("[usage-statistics] quota observation could not be saved");
  }
});

const writeWorkspacePlanFile = createWorkspacePlanFileWriter({
  resolveWorkspacePath: (workspaceId) => localMcpRuntime.resolveKnownWorkspacePath(workspaceId),
});

async function invokeLocalMcpAction(action: HostLocalMcpAction, args: unknown) {
  switch (action) {
    case "list-known-repositories":
      return localMcpRuntime.listKnownRepositories();
    case "register-repository":
      return localMcpRuntime.registerRepository(
        args as Parameters<typeof localMcpRuntime.registerRepository>[0],
      );
    case "create-workspace":
      return localMcpRuntime.createWorkspaceForLocalMcp(
        args as Parameters<typeof localMcpRuntime.createWorkspaceForLocalMcp>[0],
      );
    case "sync-delegation-permission-settings":
      return syncDelegationPermissionSettings(args);
    case "resolve-delegation-policy":
      return resolveHostDelegationPolicy(args as Parameters<typeof resolveHostDelegationPolicy>[0]);
    case "resolve-delegation-defaults":
      return resolveHostDelegationDefaults(args as Parameters<typeof resolveHostDelegationDefaults>[0]);
    case "resolve-delegation-strengths":
      return resolveHostDelegationStrengths();
    case "list-unrecordable-subagent-answers":
      return listUnrecordableSubagentAnswers({ parentTaskId: String((args as { parentTaskId?: unknown } | null)?.parentTaskId ?? "") });
    case "read-provider-usage":
      // The usage readings live in this process; a delegation's admission reads them here.
      return readTeamProviderUsage({ accounts: (args as { accounts?: ProviderAccountSelection } | null)?.accounts ?? {}, now: Date.now() });
    case "resolve-caller-grant":
      return resolveHostCallerGrant(args as Parameters<typeof resolveHostCallerGrant>[0]);
    case "run-task":
      return localMcpRuntime.runTask(
        args as Parameters<typeof localMcpRuntime.runTask>[0],
      );
    case "get-task-status":
      return localMcpRuntime.getTaskStatus(
        args as Parameters<typeof localMcpRuntime.getTaskStatus>[0],
      );
    case "list-workspace-tasks":
      return localMcpRuntime.listWorkspaceTasks(
        args as Parameters<typeof localMcpRuntime.listWorkspaceTasks>[0],
      );
    case "stop-external-task":
      return localMcpRuntime.stopManagedTaskTurn({
        ...(args as { workspaceId: string; taskId: string }),
        externalOnly: true,
      });
    case "release-task-parent":
      return localMcpRuntime.releaseTaskParent(
        args as Parameters<typeof localMcpRuntime.releaseTaskParent>[0],
      );
    case "respond-approval":
      return localMcpRuntime.respondApproval(
        args as Parameters<typeof localMcpRuntime.respondApproval>[0],
      );
    case "respond-user-input":
      return localMcpRuntime.respondUserInput(
        args as Parameters<typeof localMcpRuntime.respondUserInput>[0],
      );
    case "get-workspace-information":
      return localMcpRuntime.getWorkspaceInformation(
        args as Parameters<typeof localMcpRuntime.getWorkspaceInformation>[0],
      );
    case "replace-workspace-notes":
      return localMcpRuntime.replaceWorkspaceNotes(
        args as Parameters<typeof localMcpRuntime.replaceWorkspaceNotes>[0],
      );
    case "append-workspace-notes":
      return localMcpRuntime.appendWorkspaceNotes(
        args as Parameters<typeof localMcpRuntime.appendWorkspaceNotes>[0],
      );
    case "write-workspace-plan-file":
      return writeWorkspacePlanFile(args as Parameters<typeof writeWorkspacePlanFile>[0]);
    case "remember-repository-memory":
      return localMcpRuntime.rememberRepositoryMemory(
        args as Parameters<typeof localMcpRuntime.rememberRepositoryMemory>[0],
      );
    case "forget-repository-memory":
      return localMcpRuntime.forgetRepositoryMemory(
        args as Parameters<typeof localMcpRuntime.forgetRepositoryMemory>[0],
      );
    case "list-repository-memories":
      return localMcpRuntime.listRepositoryMemories(
        args as Parameters<typeof localMcpRuntime.listRepositoryMemories>[0],
      );
    case "clear-workspace-notes":
      return localMcpRuntime.clearWorkspaceNotes(
        args as Parameters<typeof localMcpRuntime.clearWorkspaceNotes>[0],
      );
    case "reset-workspace-information":
      return localMcpRuntime.resetWorkspaceInformation(
        args as Parameters<typeof localMcpRuntime.resetWorkspaceInformation>[0],
      );
    case "add-workspace-todo":
      return localMcpRuntime.addWorkspaceTodo(
        args as Parameters<typeof localMcpRuntime.addWorkspaceTodo>[0],
      );
    case "update-workspace-todo":
      return localMcpRuntime.updateWorkspaceTodo(
        args as Parameters<typeof localMcpRuntime.updateWorkspaceTodo>[0],
      );
    case "remove-workspace-todo":
      return localMcpRuntime.removeWorkspaceTodo(
        args as Parameters<typeof localMcpRuntime.removeWorkspaceTodo>[0],
      );
    case "add-workspace-resource":
      return localMcpRuntime.addWorkspaceResource(
        args as Parameters<typeof localMcpRuntime.addWorkspaceResource>[0],
      );
    case "remove-workspace-resource":
      return localMcpRuntime.removeWorkspaceResource(
        args as Parameters<typeof localMcpRuntime.removeWorkspaceResource>[0],
      );
    case "add-workspace-custom-field":
      return localMcpRuntime.addWorkspaceCustomField(
        args as Parameters<typeof localMcpRuntime.addWorkspaceCustomField>[0],
      );
    case "set-workspace-custom-field":
      return localMcpRuntime.setWorkspaceCustomField(
        args as Parameters<typeof localMcpRuntime.setWorkspaceCustomField>[0],
      );
    case "remove-workspace-custom-field":
      return localMcpRuntime.removeWorkspaceCustomField(
        args as Parameters<
          typeof localMcpRuntime.removeWorkspaceCustomField
        >[0],
      );
    case "add-workspace-crane-issue":
      return localMcpRuntime.addWorkspaceCraneIssue(
        args as Parameters<typeof localMcpRuntime.addWorkspaceCraneIssue>[0],
      );
    case "add-workspace-jira-issue":
      return localMcpRuntime.addWorkspaceJiraIssue(
        args as Parameters<typeof localMcpRuntime.addWorkspaceJiraIssue>[0],
      );
    case "update-workspace-storybook-resource-access":
      return localMcpRuntime.updateWorkspaceStorybookResourceAccess(
        args as Parameters<
          typeof localMcpRuntime.updateWorkspaceStorybookResourceAccess
        >[0],
      );
    default:
      action satisfies never;
      throw new Error(`Unsupported local MCP action: ${action}`);
  }
}

async function invokeAutomationAction(action: HostAutomationAction, args: unknown) {
  switch (action) {
    case "list":
      return automationRuntime.list();
    case "create":
      return automationRuntime.create(
        args as Parameters<typeof automationRuntime.create>[0],
      );
    case "update":
      return automationRuntime.update(
        args as Parameters<typeof automationRuntime.update>[0],
      );
    case "remove":
      return automationRuntime.remove(
        args as Parameters<typeof automationRuntime.remove>[0],
      );
    case "set-enabled":
      return automationRuntime.setEnabled(
        args as Parameters<typeof automationRuntime.setEnabled>[0],
      );
    case "set-provider-timeout":
      return automationRuntime.setProviderTimeoutMs(
        args as Parameters<typeof automationRuntime.setProviderTimeoutMs>[0],
      );
    case "run-now":
      return automationRuntime.runNow(
        args as Parameters<typeof automationRuntime.runNow>[0],
      );
    case "list-information-references":
      return automationRuntime.listInformationReferences(
        args as Parameters<typeof automationRuntime.listInformationReferences>[0],
      );
    default:
      action satisfies never;
      throw new Error(`Unsupported automation action: ${String(action)}`);
  }
}

async function invokeWakeUpAction(
  action: HostWakeUpAction,
  args: unknown,
) {
  switch (action) {
    case "list": {
      const listArgs = args as Parameters<typeof wakeUpRuntime.list>[0];
      return { ...(await wakeUpRuntime.list(listArgs)), autoWatchHints: agentPrAutoWatch.hints(listArgs?.workspaceId) };
    }
    case "get":
      return wakeUpRuntime.get(
        args as Parameters<typeof wakeUpRuntime.get>[0],
      );
    case "create":
      return wakeUpRuntime.create(
        args as Parameters<typeof wakeUpRuntime.create>[0],
      );
    case "create-automatic":
      return wakeUpRuntime.create(
        args as Parameters<typeof wakeUpRuntime.create>[0],
        { automatic: true },
      );
    case "sync-settings": {
      const value = (args as { createPrWatchEnabled?: unknown } | null)?.createPrWatchEnabled;
      if (typeof value !== "boolean") throw new Error("Invalid wake-up settings.");
      ensureHostServicePersistenceReady().delegationPolicies.savePullRequestWatchDefault(value);
      return { ok: true };
    }
    case "update":
      return wakeUpRuntime.update(
        args as Parameters<typeof wakeUpRuntime.update>[0],
      );
    case "pause":
      return wakeUpRuntime.pause(
        args as Parameters<typeof wakeUpRuntime.pause>[0],
      );
    case "resume":
      return wakeUpRuntime.resume(
        args as Parameters<typeof wakeUpRuntime.resume>[0],
      );
    case "remove":
      return wakeUpRuntime.remove(
        args as Parameters<typeof wakeUpRuntime.remove>[0],
      );
    default:
      action satisfies never;
      throw new Error(`Unsupported supervisor action: ${String(action)}`);
  }
}

/** Max time a buffered turn event waits before being flushed to SQLite. */
const TURN_EVENT_FLUSH_INTERVAL_MS = 300;
/** Flush immediately once this many events are buffered, regardless of timer. */
const TURN_EVENT_FLUSH_MAX_PENDING = 64;

/**
 * Finalizers for in-flight push turns. Shutdown walks this so a turn that
 * never reached its terminal event still gets its buffered journal entries
 * flushed (and its flush timer cleared) before persistence closes.
 */
const activePushTurnFlushFinalizers = new Set<() => void>();

function flushActivePushTurnEvents() {
  for (const finalize of Array.from(activePushTurnFlushFinalizers)) {
    try {
      finalize();
    } catch (error) {
      process.stderr.write(
        `[host-service] failed to flush push-turn events during shutdown: ${String(error)}\n`,
      );
    }
  }
}

const reservedPushStreams = new Map<string, string>();

function startPushProviderTurn(args: StreamTurnArgs) {
  const turnId = args.turnId ?? randomUUID();
  const reserved = isUsageLimitReservationId(turnId);
  const existingStream = reservedPushStreams.get(turnId);
  if (existingStream) return { ok: true, streamId: existingStream, turnId } as const;
  const store = args.taskId ? ensureHostServicePersistenceReady() : null;
  let sequence = store?.getStreamEvents({ turnId }).at(-1)?.sequence ?? 0;
  let completed = false;

  // W1 Phase 0 — durable turn-event journaling. Buffer events and flush to
  // SQLite in batches so the provider stream hot path never blocks on a
  // per-event DB write (the unbounded per-event journal it replaces was purged).
  let persistEnabled = false;
  let pendingTurnEvents: Array<{ sequence: number; event: BridgeEvent }> = [];
  let turnEventFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const flushTurnEvents = () => {
    if (!persistEnabled || !store || pendingTurnEvents.length === 0) {
      return;
    }
    const batch = pendingTurnEvents;
    pendingTurnEvents = [];
    try {
      store.saveStreamEvents({ turnId, events: batch });
    } catch (error) {
      console.warn(
        "[provider:persistence] failed to save stream events",
        error,
        { turnId, count: batch.length, providerId: args.providerId },
      );
    }
  };

  const stopTurnEventFlushTimer = () => {
    if (turnEventFlushTimer) {
      clearTimeout(turnEventFlushTimer);
      turnEventFlushTimer = null;
    }
  };

  // One-shot, unref'd, and re-armed only while events are actually pending: a
  // turn that stalls forever holds at most one 300ms timer instead of an
  // eternal interval, and the timer never keeps the process alive on its own.
  const scheduleTurnEventFlush = () => {
    if (turnEventFlushTimer) {
      return;
    }
    turnEventFlushTimer = setTimeout(() => {
      turnEventFlushTimer = null;
      flushTurnEvents();
    }, TURN_EVENT_FLUSH_INTERVAL_MS);
    turnEventFlushTimer.unref?.();
  };

  const finalizeTurnEventFlush = () => {
    activePushTurnFlushFinalizers.delete(finalizeTurnEventFlush);
    stopTurnEventFlushTimer();
    flushTurnEvents();
  };
  const beginPersistence = () => {
    if (!args.taskId || !store || persistEnabled) return;
    persistEnabled = true;
    activePushTurnFlushFinalizers.add(finalizeTurnEventFlush);
    try {
      store.beginTurn({
        id: turnId,
        workspaceId: args.workspaceId ?? "default",
        taskId: args.taskId,
        providerId: args.providerId,
        accountProfileId: args.providerId === "claude-code" || args.providerId === "codex"
          ? (args.providerId === "codex" ? args.runtimeOptions?.codexAccountProfileId : args.runtimeOptions?.claudeAccountProfileId) ?? currentProviderAccountId(args.providerId) : "system-default",
        modelId: args.runtimeOptions?.model,
      });
    } catch (error) {
      console.warn("[provider:persistence] failed to begin turn", error, {
        turnId,
        providerId: args.providerId,
        taskId: args.taskId,
        workspaceId: args.workspaceId ?? null,
      });
    }
  };
  // A queued reservation can be retried after a restart. Its turn row only
  // begins when the host has durably claimed the dispatch.
  if (!reserved) beginPersistence();

  let latestTurnUsage: PersistenceTurnUsage | null = null;
  const started = providerRuntime.startTurnStream(
    {
      ...args,
      turnId,
    },
    {
      bufferEvents: true,
      onEvent: (turnEvent) => {
        if (reserved && turnEvent.type === "turn_admission" && turnEvent.state === "running") {
          beginPersistence();
        }
        sequence += 1;

        // The last `usage` event of a turn is its authoritative total; earlier
        // ones are throttled running totals of the same counters.
        if (turnEvent.type === "usage") {
          latestTurnUsage = toPersistenceTurnUsage(turnEvent);
        }

        if (args.taskId && args.workspaceId) {
          turnPullRequestEvidence.observe({ turnId, workspaceId: args.workspaceId, taskId: args.taskId, event: turnEvent });
        }
        if (persistEnabled) {
          pendingTurnEvents.push({ sequence, event: turnEvent });
          if (pendingTurnEvents.length >= TURN_EVENT_FLUSH_MAX_PENDING) {
            flushTurnEvents();
          } else {
            scheduleTurnEventFlush();
          }
        }

        emitEvent("provider.stream-event", {
          streamId: started.streamId,
          event: turnEvent,
          sequence,
          done: isDoneEvent({ event: turnEvent }),
          taskId: args.taskId ?? null,
          workspaceId: args.workspaceId ?? null,
          providerId: args.providerId,
          turnId: args.taskId ? turnId : null,
        });
      },
      onDone: () => {
        if (reserved) reservedPushStreams.delete(turnId);
        finalizeTurnEventFlush();
        if (!completed && persistEnabled && args.taskId && store) {
          completed = true;
          try {
            store.completeTurn({
              id: turnId,
              completedAt: new Date().toISOString(),
              usage: latestTurnUsage,
            });
          } catch (error) {
            console.warn(
              "[provider:persistence] failed to complete turn",
              error,
              {
                turnId,
                providerId: args.providerId,
                taskId: args.taskId,
              },
            );
          }
          // A reply during an agent run is guidance for the current stage; the
          // agent run picks it up now instead of at its next interval.
          if (args.workspaceId) discoverAgentPullRequest({ workspaceId: args.workspaceId, taskId: args.taskId, turnId });
          agentRunRuntime.notifyTaskTurnFinished({ taskId: args.taskId });
        }
      },
    },
  );

  if (reserved) reservedPushStreams.set(turnId, started.streamId);
  return {
    ok: true,
    streamId: started.streamId,
    turnId: args.taskId ? turnId : null,
  } as const;
}

async function suggestProviderCommitMessage(
  args: import("./host-service/protocol").HostProviderSuggestCommitMessageArgs,
) {
  const cwd = args.cwd;
  const [diffResult, statusResult] = await Promise.all([
    runCommandArgs({ command: "git", commandArgs: ["diff", "HEAD"], cwd }),
    runCommandArgs({
      command: "git",
      commandArgs: ["status", "--porcelain"],
      cwd,
    }),
  ]);

  const diff = diffResult.ok ? diffResult.stdout.trim() : "";
  const fileList = statusResult.ok ? statusResult.stdout.trim() : "";
  return suggestUtilityCommitMessage({ ...args, diff, fileList });
}

async function collectProviderPullRequestContext(args: {
  cwd?: string;
  baseBranch?: string;
  headBranch?: string;
}) {
  const cwd = resolveCommandCwd({ cwd: args.cwd });
  const baseBranch = args.baseBranch?.trim() || "main";
  const expectedBranch = args.headBranch?.trim() || undefined;

  const remoteBranchesResult = await runCommandArgs({
    command: "git",
    commandArgs: ["branch", "-r", "--format=%(refname:short)"],
    cwd,
  });
  const comparisonBaseRef = resolvePullRequestComparisonBaseRef({
    baseBranch,
    remoteBranches: remoteBranchesResult.ok
      ? remoteBranchesResult.stdout
          .split("\n")
          .map((branch) => branch.trim())
          .filter(Boolean)
      : [],
  });
  const [
    diffResult,
    trackedWorkingTreeDiffResult,
    untrackedWorkingTreeDiff,
    logResult,
    statResult,
    statusResult,
    prTemplateResult,
    agentsResult,
    branchResult,
  ] = await Promise.all([
    runCommandArgs({
      command: "git",
      commandArgs: [
        "diff",
        "--no-ext-diff",
        "--unified=2",
        `${comparisonBaseRef}...HEAD`,
      ],
      cwd,
    }),
    runCommandArgs({
      command: "git",
      commandArgs: ["diff", "--no-ext-diff", "--unified=2", "HEAD"],
      cwd,
    }),
    collectUntrackedWorkingTreeDiff({ cwd }),
    runCommandArgs({
      command: "git",
      commandArgs: [
        "log",
        `${comparisonBaseRef}..HEAD`,
        "--pretty=format:%h %s",
        "--no-merges",
      ],
      cwd,
    }),
    runCommandArgs({
      command: "git",
      commandArgs: ["diff", `${comparisonBaseRef}...HEAD`, "--stat"],
      cwd,
    }),
    runCommandArgs({
      command: "git",
      commandArgs: ["status", "--porcelain"],
      cwd,
    }),
    readPullRequestTemplate(cwd),
    runCommand({ command: "cat AGENTS.md 2>/dev/null || true", cwd }),
    runCommandArgs({
      command: "git",
      commandArgs: ["rev-parse", "--abbrev-ref", "HEAD"],
      cwd,
    }),
  ]);

  const gitDetectedBranch = branchResult.ok
    ? branchResult.stdout.trim()
    : "HEAD";
  const headBranch = expectedBranch || gitDetectedBranch;

  if (
    expectedBranch &&
    gitDetectedBranch !== "HEAD" &&
    gitDetectedBranch !== expectedBranch
  ) {
    return { ok: false, headBranch: gitDetectedBranch } as const;
  }

  const diff = diffResult.ok ? diffResult.stdout.trim() : "";
  const workingTreeDiff = [
    trackedWorkingTreeDiffResult.ok
      ? trackedWorkingTreeDiffResult.stdout.trim()
      : "",
    untrackedWorkingTreeDiff.trim(),
  ]
    .filter(Boolean)
    .join("\n");
  const commitLog = logResult.ok ? logResult.stdout.trim() : "";
  const fileList = [
    statResult.ok ? statResult.stdout.trim() : "",
    statusResult.ok ? statusResult.stdout.trim() : "",
  ]
    .filter(Boolean)
    .join("\n");
  const prTemplateContent = prTemplateResult;
  const agentsContent = agentsResult.ok
    ? agentsResult.stdout.trim()
    : undefined;

  return {
    ok: true,
    cwd,
    baseBranch,
    headBranch,
    diff,
    workingTreeDiff,
    commitLog,
    fileList,
    prTemplateContent,
    agentsContent,
  } as const;
}

async function suggestProviderPRDescription(args: {
  cwd?: string;
  baseBranch?: string;
  headBranch?: string;
  providerId?: StreamTurnArgs["providerId"];
  promptTemplate?: string;
  workspaceContext?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}) {
  const context = await collectProviderPullRequestContext(args);
  if (!context.ok) {
    return { ok: false, headBranch: context.headBranch };
  }

  const fallbackDraft = generateFallbackPullRequestDraft({
    baseBranch: context.baseBranch,
    headBranch: context.headBranch,
    commitLog: context.commitLog,
    fileList: context.fileList,
  });

  const baseTemplate =
    args.promptTemplate === undefined
      ? DEFAULT_PROMPT_PR_DESCRIPTION
      : args.promptTemplate.trim();
  const prompt = baseTemplate
    ? buildPullRequestDescriptionPrompt({
        baseTemplate,
        baseBranch: context.baseBranch,
        headBranch: context.headBranch,
        commitLog: context.commitLog,
        fileList: context.fileList,
        diff: context.diff,
        workingTreeDiff: context.workingTreeDiff,
        prTemplateContent: context.prTemplateContent,
        agentsContent: context.agentsContent,
        workspaceContext: args.workspaceContext,
      })
    : "";
  const suggestion = !prompt
    ? { ok: false as const }
    : args.providerId === "codex"
      ? await suggestCodexPRDescription({
          cwd: context.cwd,
          prompt,
          model: args.runtimeOptions?.model,
          runtimeOptions: args.runtimeOptions,
        })
      : await suggestClaudePRDescription({
          cwd: context.cwd,
          prompt,
          model: args.runtimeOptions?.model,
        });
  const mergedDraft = mergePullRequestDraft({
    fallbackTitle: fallbackDraft.title,
    fallbackBody: fallbackDraft.body,
    generatedTitle: suggestion.title,
    generatedBody: suggestion.body,
  });
  const resolvedTitle = resolvePullRequestTitle({
    currentTitle: mergedDraft.title,
    commitLog: context.commitLog,
    headBranch: context.headBranch,
  });

  return {
    ok: true,
    title: resolvedTitle,
    body: mergedDraft.body,
    headBranch: context.headBranch,
  };
}

/** Per-worktree fingerprint of the last intent-guard verdict. */
const intentGuardCache = new IntentGuardFingerprintCache<
  Awaited<ReturnType<typeof reviewClaudeWorktreeDiff>>["findings"]
>();

async function reviewProviderDiff(args: {
  cwd?: string;
  baseBranch?: string;
  headBranch?: string;
  providerId?: StreamTurnArgs["providerId"];
  model?: string;
  mode?: "review" | "intent";
  intentContext?: string;
  intentFingerprintGate?: boolean;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}) {
  const providerId = normalizePrePrReviewProvider(args.providerId);
  const context = await collectProviderPullRequestContext(args);
  if (!context.ok) {
    return {
      ok: false,
      findings: [],
      headBranch: context.headBranch,
      providerId,
    };
  }

  // Repeated intent-guard checks over an unchanged diff answer themselves.
  const intentFingerprint =
    args.intentFingerprintGate && args.mode === "intent" && args.intentContext
      ? buildIntentGuardFingerprint({
          intentContext: args.intentContext,
          diff: context.diff,
          workingTreeDiff: context.workingTreeDiff,
          providerId,
          model: args.model ?? args.runtimeOptions?.model,
        })
      : null;
  if (intentFingerprint) {
    const cached = intentGuardCache.get(context.cwd, intentFingerprint);
    if (cached) {
      return {
        ok: true,
        findings: cached,
        headBranch: context.headBranch,
        providerId,
        unchanged: true,
      };
    }
  }

  const reviewArgs = {
    cwd: context.cwd,
    diff: context.diff,
    workingTreeDiff: context.workingTreeDiff,
    commitLog: context.commitLog,
    fileList: context.fileList,
    baseBranch: context.baseBranch,
    headBranch: context.headBranch,
    agentsContent: context.agentsContent,
    model: args.model ?? args.runtimeOptions?.model,
    mode: args.mode,
    intentContext: args.intentContext,
  };
  const review =
    providerId === "codex"
      ? await reviewCodexWorktreeDiff({
          ...reviewArgs,
          runtimeOptions: args.runtimeOptions,
        })
      : await reviewClaudeWorktreeDiff(reviewArgs);

  const findings = review.findings ?? [];
  if (intentFingerprint && review.ok) {
    intentGuardCache.set(context.cwd, intentFingerprint, findings);
  }

  return {
    ok: review.ok,
    findings,
    headBranch: context.headBranch,
    providerId,
    truncated:
      context.diff.length > PRE_PR_REVIEW_BRANCH_DIFF_MAX_CHARS ||
      context.workingTreeDiff.length >
        PRE_PR_REVIEW_WORKING_TREE_DIFF_MAX_CHARS,
  };
}

async function respond<TMethod extends HostServiceMethod>(
  id: number,
  result: HostServiceResponseMap[TMethod],
) {
  await writeMessage({
    type: "response",
    id,
    ok: true,
    result,
  } as AnyHostServiceResponseEnvelope);
}

/**
 * Truncated so the response stays small enough to safely bypass the outbound
 * queue cap (see {@link outboundQueueLimitBytes}).
 */
async function respondError(id: number, error: unknown) {
  await writeMessage({
    type: "response",
    id,
    ok: false,
    ...(error instanceof ProviderDecisionDeliveryError ? { decisionFailureReason: error.reason } : {}),
    error: truncateHostServiceErrorMessage(
      error instanceof Error ? error.message : String(error),
    ),
  });
}

async function shutdown() {
  gatewayCredentialBroker.close();
  sharedMcpBroker.close();
  secretEnvBroker.close();
  setWorkspaceScriptEventListener(null);
  localMcpRuntime.setLocalMcpEventListener(null);
  automationRuntime.stop();
  agentPrAutoWatch.stop();
  wakeUpRuntime.stop();
  tarsPublisher.watcher.stop();
  tarsMergeArchiver.stop();
  tarsRuntime.stop();
  agentRunRuntime.stop();
  const infrastructureCleanup = Promise.allSettled([
    terminalRuntime.cleanupAll(),
    cleanupAllScriptProcesses(),
  ]);
  const cleanup = (async () => {
    // Provider shutdown can emit final error/done events into the local MCP
    // queue. Drain that queue only after every provider has settled.
    await Promise.allSettled([
      providerRuntime.shutdown(),
      closeKiroUsageConnection(),
    ]);
    await Promise.allSettled([localMcpRuntime.cleanupLocalMcpRuntime()]);
    await infrastructureCleanup;
  })();
  // A cleanup step that never settles (a pty that will not die, a provider SDK
  // that hangs) used to leave the process alive but unable to answer anything.
  await Promise.race([
    cleanup,
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        process.stderr.write(
          `[host-service] shutdown cleanup exceeded ${HOST_SERVICE_SHUTDOWN_TIMEOUT_MS}ms; continuing\n`,
        );
        resolve();
      }, HOST_SERVICE_SHUTDOWN_TIMEOUT_MS);
      timer.unref?.();
    }),
  ]);
  // Persist whatever the still-running push turns had buffered (and clear
  // their flush timers) before the store closes underneath them.
  flushActivePushTurnEvents();
  resetHostServicePersistence();
}

async function loadMergedCodexMcpStatus(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}) {
  // Settings' MCP refresh is how a user re-reads a token just exported in the
  // shell profile. The runtime status read below fetches this account's shared
  // App Server, which restarts (now, or once its turns finish) when it was
  // spawned with a value that is now stale, whichever refresh re-read it.
  const executablePath = resolveCodexExecutablePath({
    explicitPath: args.runtimeOptions?.codexBinaryPath,
  });
  if (executablePath) {
    await refreshMcpLoginShellEnv({
      provider: "codex",
      executablePath,
      cwd: args.cwd,
      accountProfileId: args.runtimeOptions?.codexAccountProfileId,
    }).catch(() => []);
  }
  const checkedAt = Date.now();
  const [configured, runtime] = await Promise.all([
    getCodexMcpStatus({
      codexBinaryPath: args.runtimeOptions?.codexBinaryPath,
    }),
    getCodexMcpRuntimeStatus(args),
  ]);
  const runtimeByName = new Map(
    runtime.servers.map((server) => [server.name, server]),
  );
  const servers: typeof runtime.servers = configured.servers.map((server) => {
    const live = runtimeByName.get(server.name);
    runtimeByName.delete(server.name);
    if (!live) {
      return {
        ...server,
        connectionStatus: server.enabled ? "unknown" : "disabled",
        statusUpdatedAt: server.statusUpdatedAt ?? checkedAt,
      } as const;
    }
    return {
      ...server,
      ...live,
      enabled: server.enabled,
      disabledReason: server.disabledReason,
      connectionStatus: server.enabled
        ? live.connectionStatus
        : ("disabled" as const),
      statusUpdatedAt:
        live.statusUpdatedAt ?? server.statusUpdatedAt ?? checkedAt,
      transportType:
        server.transportType !== "unknown"
          ? server.transportType
          : live.transportType,
      url: server.url ?? live.url,
      bearerTokenEnvVar: server.bearerTokenEnvVar ?? live.bearerTokenEnvVar,
      authStatus: live.authStatus ?? server.authStatus,
      startupTimeoutSec: server.startupTimeoutSec ?? live.startupTimeoutSec,
      toolTimeoutSec: server.toolTimeoutSec ?? live.toolTimeoutSec,
    };
  });
  servers.push(...runtimeByName.values());

  return {
    ok: configured.ok || runtime.ok,
    detail: [configured.detail, runtime.detail].filter(Boolean).join(" "),
    servers,
  };
}

function requestNeedsCliDiscovery(method: string) {
  if (method === "tooling.get-status") {
    return true;
  }
  if (
    method === "provider.abort-turn" ||
    method === "provider.list-live-turns" ||
    method === "provider.read-stream-turn" ||
    method === "provider.ack-stream-turn" ||
    method === "provider.steer-turn" ||
    method === "provider.background-task" ||
    method === "provider.respond-approval" ||
    method === "provider.respond-user-input"
  ) {
    return false;
  }
  return method.startsWith("provider.") || method === "delegated-agent.resolve-route";
}

async function handleRequest(request: AnyHostServiceRequestEnvelope) {
  applyRuntimeLocale(request.displayLocale);
  return withGatewayCredential(request.gatewayCredential, () =>
    withRequestAccountScope(request.params, () => handleAccountRequest(request)));
}

const hostTurnAdmission = createHostTurnAdmission(ensureHostServicePersistenceReady());
setProviderTurnAdmission(hostTurnAdmission.admission);
const admissionRefreshTimer = setInterval(() => hostTurnAdmission.refresh(), 1000);
admissionRefreshTimer.unref();

const cleanupLists = new Map<string, AbortController>();
const workspaceCleanupRuntime = createWorkspaceCleanupRuntime({ store: ensureHostServicePersistenceReady, hasTerminals: workspaceId => terminalRuntime.hasWorkspaceSessions(workspaceId), changed: event => emitEvent("workspace.cleanup-changed", event) });
workspaceCleanupRuntime.start();
const tarsBatchRuntime = createTarsBatchRuntime({
  conversations: () => ensureHostServicePersistenceReady().tarsConversations,
  responsibilities: () => ensureHostServicePersistenceReady().tars,
  cleanup: workspaceCleanupRuntime,
  undo: (requestId, expectedRevision, profileId) => {
    const persistence = ensureHostServicePersistenceReady();
    return undoTarsAction({ requestId, expectedRevision, profileId }, { conversations: persistence.tarsConversations, responsibilities: persistence.tars,
      readRegistry: () => persistence.loadRepositoryRegistry(), serialize: tarsRuntime.serializeUndo,
      control: (action, ledger) => tarsRuntime.act(action, ledger) });
  },
  control: input => actTars(input, { conversations: ensureHostServicePersistenceReady().tarsConversations, runtime: tarsRuntime, responsibilities: ensureHostServicePersistenceReady().tars }),
});
// Archives a work's execution workspace once the pull request watch recorded its merge (`tars-merge-archive.ts`).
const tarsMergeArchiver = createHostTarsMergeArchiver(ensureHostServicePersistenceReady, workspaceCleanupRuntime);

function readListeningPortOwners() {
  const owners = new Map<number, Set<string>>();
  const registry = getResourceProcessOwners();
  for (const pid of terminalRuntime.listPtyPids()) {
    const workspaceIds = registry.get(pid)?.filter((owner) => owner.active).map((owner) => owner.workspaceId);
    if (workspaceIds?.length) owners.set(pid, new Set(workspaceIds));
  }
  for (const key of listWorkspaceScriptProcessKeys()) {
    const script = getWorkspaceScriptProcess(key);
    const pid = script?.process?.pid;
    if (!script || script.aborted || !pid) continue;
    const workspaceIds = owners.get(pid) ?? new Set<string>();
    workspaceIds.add(script.workspaceId);
    owners.set(pid, workspaceIds);
  }
  return owners;
}

async function handleAccountRequest(request: AnyHostServiceRequestEnvelope) {
  if (requestNeedsCliDiscovery(request.method)) {
    // Discovery may initialize login shells. Turns and tooling probes must see
    // CLAUDE_CONFIG_DIR / CODEX_HOME from that shell; PTY traffic, turn stop,
    // and in-turn acknowledgements stay live.
    await prepareCliExecutableDiscovery();
  }
  switch (request.method) {
    case "turn-admission.wait":
      await respond(request.id, TurnAdmissionWaitResultSchema.parse(await hostTurnAdmission.wait(request.params)));
      return;
    case "turn-admission.take-restored":
      await respond(request.id, { items: hostTurnAdmission.takeRestored() });
      return;
    case "service.get-resource-metrics": {
      const metrics = await readHostServiceResourceMetrics({
        ptyPids: terminalRuntime.listPtyPids(),
      });
      const store = ensureHostServicePersistenceReady();
      const titles = new Map<string, Map<string, string>>();
      for (const child of metrics.childProcesses) {
        for (const owner of child.owners ?? []) {
          if (!owner.taskId) continue;
          let workspaceTitles = titles.get(owner.workspaceId);
          if (!workspaceTitles) {
            workspaceTitles = new Map(store.listWorkspaceTasks({ workspaceId: owner.workspaceId }).map((task) => [task.id, task.title]));
            titles.set(owner.workspaceId, workspaceTitles);
          }
          owner.taskTitle = workspaceTitles.get(owner.taskId);
        }
      }
      await respond(request.id, metrics);
      return;
    }
    case "service.shutdown": {
      // Guard re-entrancy: a signal, stdin close, or duplicate request may
      // already be running the one allowed shutdown pass. In that case just
      // acknowledge and let the in-flight pass finish and exit the process.
      const firstTrigger = !shutdownTriggered;
      if (firstTrigger) {
        shutdownTriggered = true;
        scheduleHardExit(0);
        await shutdown();
      }
      await respond(request.id, { ok: true });
      if (firstTrigger) {
        setImmediate(() => process.exit(0));
      }
      return;
    }
    case "workspace.cleanup-preview": {
      const { runningAgentWorktrees, ...args } = WorkspaceCleanupPreviewArgsSchema.extend({ runningAgentWorktrees: RunningAgentWorktreesSchema.optional() }).parse(request.params);
      // Delegated children carry their parent and what keeps them, as in the cleanup list.
      const previewed = await workspaceCleanupRuntime.preview(args, runningAgentWorktrees);
      await respond(request.id, { ...previewed, rows: await workspaceCleanupRuntime.annotateDelegatedChildren(previewed.rows) }); return;
    }
    case "workspace.cleanup-list": {
      // Main adds the sub-agent worktrees Activity sees running; the renderer's own arguments stay strict.
      const { runningAgentWorktrees, requestId, ...options } = WorkspaceCleanupListArgsSchema.extend({ runningAgentWorktrees: RunningAgentWorktreesSchema.optional() }).parse(request.params);
      const controller = new AbortController();
      if (requestId) cleanupLists.set(requestId, controller);
      try {
        const listed = await workspaceCleanupRuntime.listForDialog(options.scanDisk, runningAgentWorktrees, requestId ? controller.signal : undefined, options);
        await respond(request.id, listed);
      } finally {
        controller.abort();
        if (requestId) cleanupLists.delete(requestId);
      }
      return;
    }
    case "workspace.cleanup-cancel-list": {
      const { requestId } = cleanupZ.object({ requestId: WorkspaceCleanupRequestIdSchema }).strict().parse(request.params);
      cleanupLists.get(requestId)?.abort();
      await respond(request.id, { ok: true });
      return;
    }
    // Main asks after a delegation changes phase; the sweep runs shortly and coalesces repeats.
    case "workspace.delegated-cleanup-sweep": {
      cleanupZ.object({}).strict().parse(request.params ?? {});
      workspaceCleanupRuntime.scheduleDelegatedSweep();
      await respond(request.id, { scheduled: true }); return;
    }
    case "workspace.subagent-worktree-remove": {
      const { runningAgentWorktrees, ...args } = SubAgentWorktreeRemoveArgsSchema.extend({ runningAgentWorktrees: RunningAgentWorktreesSchema.optional() }).parse(request.params);
      await respond(request.id, await workspaceCleanupRuntime.removeSubAgentWorktree(args, runningAgentWorktrees)); return;
    }
    case "workspace.cleanup-act":
      await respond(request.id, await workspaceCleanupRuntime.act(WorkspaceCleanupActArgsSchema.parse(request.params))); return;
    case "workspace.cleanup-restore-from-mcp":
      await respond(request.id, await workspaceCleanupRuntime.restoreFromMcp(WorkspaceCleanupTargetSchema.parse(request.params))); return;
    case "workspace.archive-unclaimed-delegation":
      await respond(request.id, await workspaceCleanupRuntime.archiveUnclaimedDelegation(UnclaimedDelegationArchiveArgsSchema.parse(request.params))); return;
    case "workspace.cleanup-configure":
      await respond(request.id, workspaceCleanupRuntime.configure(WorkspaceCleanupPolicySchema.parse(request.params))); return;
    case "workspace.disk-usage":
      await respond(request.id, await workspaceCleanupRuntime.diskUsage(WorkspaceDiskUsageArgsSchema.parse(request.params ?? {}).refresh)); return;
    case "workspace.cleanup-run":
      cleanupZ.object({}).strict().parse(request.params);
      await respond(request.id, await workspaceCleanupRuntime.runNow()); return;
    case "workspace.cleanup-tidy":
      await respond(request.id, await workspaceCleanupRuntime.tidy(WorkspaceTidyArgsSchema.parse(request.params))); return;
    case "workspace.cleanup-tidy-automatic": {
      // An empty object reads the setting; anything else must be a complete change.
      const read = cleanupZ.object({}).strict().safeParse(request.params).success;
      await respond(request.id, workspaceCleanupRuntime.automaticTidy(read ? undefined : WorkspaceAutomaticTidyArgsSchema.parse(request.params))); return;
    }
    case "workspace.execution-status":
      await respond(request.id, workspaceExecutionGate.snapshot());
      return;
    case "workspace.execution": {
      try {
        const args = WorkspaceExecutionArgsSchema.parse(request.params);
        const repositories = ensureHostServicePersistenceReady().loadRepositoryRegistry();
        const owners = repositories.filter((repository) => repository.workspaces.some((workspace) => workspace.id === args.workspaceId));
        if (owners.length !== 1 || !owners[0]?.workspacePathById[args.workspaceId] || realpathSync(owners[0].workspacePathById[args.workspaceId]!) !== realpathSync(args.workspacePath)) {
          throw new Error("Workspace ownership changed. Refresh Resource Manager and try again.");
        }
        if (args.action === "resume") workspaceExecutionGate.resume(args.workspaceId);
        else await workspaceExecutionGate.stop(args, async () => {
          const results = await Promise.allSettled([
            terminalRuntime.stopWorkspace(args.workspaceId),
            stopAllWorkspaceScriptProcesses({ workspaceId: args.workspaceId }),
          ]);
          const failure = results.find((result) => result.status === "rejected");
          if (failure?.status === "rejected") throw failure.reason;
        });
        await respond(request.id, { ok: true, states: workspaceExecutionGate.snapshot() });
      } catch (error) {
        await respond(request.id, { ok: false, states: workspaceExecutionGate.snapshot(), message: String(error) });
      }
      return;
    }
    case "terminal.create-session":
      await respond(request.id, terminalRuntime.createSession(request.params));
      return;
    case "terminal.create-cli-session":
      await respond(
        request.id,
        terminalRuntime.createCliSession(request.params),
      );
      return;
    case "terminal.create-provider-login-session":
      await respond(request.id, terminalRuntime.createProviderLoginSession(request.params));
      return;
    case "terminal.create-cursor-chat-id":
      await respond(request.id, await createCursorChatId(request.params));
      return;
    case "terminal.write-session":
      await respond(request.id, terminalRuntime.writeSession(request.params));
      return;
    case "terminal.ack-session-output":
      await respond(
        request.id,
        terminalRuntime.ackSessionOutput(request.params),
      );
      return;
    case "terminal.read-session":
      await respond(request.id, terminalRuntime.readSession(request.params));
      return;
    case "terminal.set-session-delivery-mode":
      await respond(
        request.id,
        terminalRuntime.setSessionDeliveryMode(request.params),
      );
      return;
    case "terminal.resize-session":
      await respond(request.id, terminalRuntime.resizeSession(request.params));
      return;
    case "terminal.close-session":
      await respond(request.id, await terminalRuntime.closeSession(request.params));
      return;
    case "terminal.buffer-session-output":
      await respond(
        request.id,
        terminalRuntime.bufferSessionOutput(request.params),
      );
      return;
    case "terminal.attach-session":
      await respond(
        request.id,
        await terminalRuntime.attachSession(request.params),
      );
      return;
    case "terminal.detach-session":
      await respond(request.id, terminalRuntime.detachSession(request.params));
      return;
    case "terminal.resume-session-stream":
      await respond(
        request.id,
        terminalRuntime.resumeSessionStream(request.params),
      );
      return;
    case "terminal.get-slot-state":
      await respond(request.id, terminalRuntime.getSlotState(request.params));
      return;
    case "terminal.get-session-resume-info":
      await respond(
        request.id,
        terminalRuntime.getSessionResumeInfo(request.params),
      );
      return;
    case "terminal.close-sessions-by-slot-prefix":
      await respond(
        request.id,
        await terminalRuntime.closeSessionsBySlotPrefix(request.params),
      );
      return;
    case "terminal.cleanup-all":
      await terminalRuntime.cleanupAll();
      await respond(request.id, { ok: true });
      return;
    case "workspace-scripts.run-entry":
      await respond(request.id, await runScriptEntry(request.params));
      return;
    case "workspace-scripts.run-hook": {
      const summary = await runScriptHook(request.params);
      recordTurnCompletedChecks(request.params, summary, ensureHostServicePersistenceReady());
      await respond(request.id, { ok: true, summary });
      return;
    }
    case "workspace-scripts.stop-entry":
      await stopScriptEntry(request.params);
      await respond(request.id, { ok: true });
      return;
    case "workspace-scripts.stop-all":
      await stopAllWorkspaceScriptProcesses(request.params);
      await respond(request.id, { ok: true });
      return;
    case "workspace-scripts.get-status":
      await respond(request.id, {
        statuses: getScriptStatuses(request.params),
      });
      return;
    case "workspace-scripts.has-orbit-host":
      await respond(request.id, {
        matches: hasWorkspaceOrbitHost(
          request.params.workspaceId,
          request.params.host,
        ),
      });
      return;
    case "workspace-scripts.list-ports": {
      const { workspaceId } = request.params;
      const { repositories } = await localMcpRuntime.loadNormalizedRepositories();
      const registration = localMcpRuntime.findWorkspaceRegistration({ repositories, workspaceId });
      const result = registration
        ? await discoverWorkspaceListeningPorts({
            workspaceId,
            workspacePath: registration.workspacePath,
            knownPaths: repositories.flatMap((repository) => [
              repository.repositoryPath,
              ...Object.values(repository.workspacePathById),
              ...(repository.linkedWorkspacePaths ?? []),
              ...(repository.archivedWorkspacePaths ?? []),
            ]),
            readOwners: readListeningPortOwners,
          })
        : { status: "unavailable" };
      await respond(request.id, result);
      return;
    }
    case "workspace-scripts.cleanup-all":
      await cleanupAllScriptProcesses();
      await respond(request.id, { ok: true });
      return;
    case "turn-snapshots.list":
      await respond(request.id, TurnSnapshotListSchema.parse(await turnSnapshots().list(TurnSnapshotOwnerSchema.parse(request.params)))); return;
    case "turn-snapshots.restore":
      await respond(request.id, TurnSnapshotResultSchema.parse(await turnSnapshots().restore(TurnSnapshotRestoreSchema.parse(request.params)))); return;
    case "turn-snapshots.undo":
      await respond(request.id, TurnSnapshotResultSchema.parse(await turnSnapshots().undo(TurnSnapshotOwnerSchema.parse(request.params)))); return;
    case "provider.stream-turn":
      await respond(
        request.id,
        await providerRuntime.streamTurn(request.params),
      );
      return;
    case "runs.execute-secondary":
      await respond(
        request.id,
        await executeSecondaryProviderRun(request.params, providerRuntime),
      );
      return;
    case "runs.cancel-secondary":
      await respond(
        request.id,
        cancelSecondaryProviderRun(request.params, providerRuntime),
      );
      return;
    case "provider.start-stream-turn":
      await respond(
        request.id,
        providerRuntime.startTurnStream(request.params),
      );
      return;
    case "provider.start-push-turn":
      await respond(request.id, startPushProviderTurn(request.params));
      return;
    case "provider.read-stream-turn":
      await respond(request.id, providerRuntime.readTurnStream(request.params));
      return;
    case "provider.ack-stream-turn":
      await respond(request.id, providerRuntime.ackTurnStream(request.params));
      return;
    case "provider.abort-turn":
      await respond(request.id, providerRuntime.abortTurn(request.params));
      return;
    case "provider.list-live-turns":
      await respond(request.id, providerRuntime.listLiveTurns());
      return;
    case "provider.cleanup-task":
      await respond(request.id, providerRuntime.cleanupTask(request.params));
      return;
    case "provider.respond-approval":
      await respond(
        request.id,
        await providerRuntime.respondApproval(request.params),
      );
      return;
    case "provider.respond-user-input":
      await respond(
        request.id,
        await providerRuntime.respondUserInput(request.params),
      );
      return;
    case "provider.background-task":
      await respond(request.id, await requestClaudeBackgroundTask(request.params));
      return;
    case "provider.steer-turn":
      await respond(
        request.id,
        await localMcpRuntime.steerTaskTurn(request.params),
      );
      return;
    case "provider.check-availability":
      await respond(
        request.id,
        await providerRuntime.checkAvailability(request.params),
      );
      return;
    case "provider.get-command-catalog":
      await respond(
        request.id,
        await providerRuntime.getCommandCatalog(request.params),
      );
      return;
    case "provider.get-connected-tool-status":
      await respond(
        request.id,
        await providerRuntime.getConnectedToolStatus(request.params),
      );
      return;
    case "provider.get-claude-context-usage":
      await respond(request.id, await getClaudeContextUsage(request.params));
      return;
    case "provider.fork-claude-session":
      await respond(request.id, await forkClaudeSession(request.params));
      return;
    case "provider.rewind-claude-files":
      await respond(request.id, await rewindClaudeFiles(request.params));
      return;
    case "provider.rename-claude-session":
      await respond(request.id, await renameClaudeSession(request.params));
      return;
    case "provider.reload-claude-plugins":
      await respond(request.id, await reloadClaudePlugins(request.params));
      return;
    case "provider.list-claude-plugins":
      await respond(
        request.id,
        await listClaudeInstalledPlugins(request.params),
      );
      return;
    case "provider.get-claude-mcp-status":
      await respond(request.id, await getClaudeMcpStatus(request.params));
      return;
    case "provider.get-codex-mcp-status":
      await respond(request.id, await loadMergedCodexMcpStatus(request.params));
      return;
    case "provider.list-codex-configured-mcp-names":
      await respond(request.id, await listCodexConfiguredMcpNames(request.params));
      return;
    case "shared-mcp.status":
      await respond(request.id, ensureHostServicePersistenceReady().loadSharedMcpSessionStatus(request.params.ids));
      return;
    case "shared-mcp.import-preview": {
      const params = request.params;
      let servers;
      try {
        if (params.source === "codex") {
          const client = getCodexAppServerClientFromRuntimeOptions({ runtimeOptions: { codexBinaryPath: params.codexBinaryPath } });
          const reply = await client.request<Record<string, unknown>>("config/read", { cwd: params.cwd });
          servers = getSharedMcpImportMap("codex", reply);
        } else {
          const claudeConfigDir = params.source === "claude"
            ? buildClaudeEnv({ executablePath: params.claudeBinaryPath ?? "", cwd: params.cwd }).CLAUDE_CONFIG_DIR
            : undefined;
          servers = await readSharedMcpImportFiles(params, { claudeConfigDir });
        }
      } catch {
        // A provider's parse error may quote the source, including credentials.
        throw new Error("Could not read the MCP import source.");
      }
      await respond(request.id, parseSharedMcpImport(params.source, servers));
      return;
    }
    case "provider.list-mcp-server-configs":
      await respond(request.id, await listMcpServerConfigs(request.params));
      return;
    case "provider.preview-mcp-server-config-mutation":
      await respond(
        request.id,
        await previewMcpServerConfigMutation(request.params),
      );
      return;
    case "provider.apply-mcp-server-config-mutation":
      await respond(
        request.id,
        await applyMcpServerConfigMutation(request.params),
      );
      return;
    case "provider.get-codex-model-catalog":
      await respond(request.id, await getCodexModelCatalog(request.params));
      return;
    case "provider.get-model-catalog":
      await respond(request.id, await getProviderModelCatalog(request.params));
      return;
    case "provider.get-codex-app-server-snapshot":
      await respond(
        request.id,
        await getCodexAppServerSnapshot(request.params),
      );
      return;
    case "provider.get-rate-limits-snapshot": {
      const snapshot = await getRateLimitsSnapshot(request.params);
      await respond(request.id, snapshot);
      return;
    }
    case "provider.get-codex-plugin-detail":
      await respond(request.id, await getCodexPluginDetail(request.params));
      return;
    case "provider.install-codex-plugin":
      await respond(request.id, await installCodexPlugin(request.params));
      return;
    case "provider.uninstall-codex-plugin":
      await respond(request.id, await uninstallCodexPlugin(request.params));
      return;
    case "provider.set-codex-experimental-feature-enablement":
      await respond(
        request.id,
        await setCodexExperimentalFeatureEnablement(request.params),
      );
      return;
    case "provider.start-codex-mcp-oauth-login":
      await respond(request.id, await startCodexMcpOauthLogin(request.params));
      return;
    case "provider.start-claude-mcp-oauth-login":
      await respond(request.id, await startClaudeMcpOauthLogin(request.params));
      return;
    case "provider.start-cursor-mcp-oauth-login":
      await respond(request.id, await startCursorMcpOauthLogin(request.params));
      return;
    case "provider.read-codex-mcp-resource":
      await respond(request.id, await readCodexMcpResource(request.params));
      return;
    case "provider.mcp-app-request":
      await respond(request.id, await handleMcpAppViewRequest(request.params, {
        getCodexClient: (record) => getCodexAppServerClientFromRuntimeOptions({ runtimeOptions: {
          ...(record.executablePath ? { codexBinaryPath: record.executablePath } : {}),
          ...(record.accountProfileId ? { codexAccountProfileId: record.accountProfileId } : {}),
        } }),
      }));
      return;
    case "provider.rename-codex-thread":
      await respond(request.id, await renameCodexThread(request.params));
      return;
    case "provider.read-agent-history":
      await respond(request.id, await readAgentHistory(request.params));
      return;
    case "provider.read-codex-thread":
      await respond(request.id, await readCodexThread(request.params));
      return;
    case "provider.fork-codex-thread":
      await respond(request.id, await forkCodexThread(request.params));
      return;
    case "provider.archive-codex-thread":
      await respond(request.id, await archiveCodexThread(request.params));
      return;
    case "provider.compact-codex-thread":
      await respond(request.id, await compactCodexThread(request.params));
      return;
    case "provider.rollback-codex-thread":
      await respond(request.id, await rollbackCodexThread(request.params));
      return;
    case "provider.start-codex-review":
      await respond(request.id, await startCodexReview(request.params));
      return;
    case "provider.import-codex-external-config":
      await respond(
        request.id,
        await importCodexExternalConfig(request.params),
      );
      return;
    case "provider.write-codex-config-value":
      await respond(request.id, await writeCodexConfigValue(request.params));
      return;
    case "provider.batch-write-codex-config":
      await respond(request.id, await batchWriteCodexConfig(request.params));
      return;
    case "provider.suggest-task-name":
      await respond(request.id, await suggestUtilityTaskName(request.params));
      return;
    case "provider.cancel-route-classification":
      cancelUtilityRouteClassification(request.params.requestId);
      await respond(request.id, undefined);
      return;
    case "provider.classify-route":
      await respond(request.id, await classifyUtilityRoute(request.params));
      return;
    case "provider.enhance-prompt":
      await respond(request.id, await enhanceUtilityPrompt(request.params));
      return;
    case "provider.ask-side-question":
      await respond(request.id, await askSideQuestion(request.params));
      return;
    case "provider.suggest-commit-message":
      await respond(
        request.id,
        await suggestProviderCommitMessage(request.params),
      );
      return;
    case "provider.suggest-pr-description":
      await respond(
        request.id,
        await suggestProviderPRDescription(request.params),
      );
      return;
    case "provider.review-diff":
      await respond(request.id, await reviewProviderDiff(request.params));
      return;
    case "tooling.get-status":
      await respond(request.id, await getToolingStatusSnapshot(request.params));
      return;
    case "tooling.sync-origin-main":
      await respond(
        request.id,
        await syncWorkspaceWithOriginMain(request.params),
      );
      return;
    case "scm.status":
      await respond(request.id, await getScmStatus(request.params));
      return;
    case "scm.stage-all":
      await respond(request.id, await stageAllSourceControl(request.params));
      return;
    case "scm.unstage-all":
      await respond(request.id, await unstageAllSourceControl(request.params));
      return;
    case "scm.commit":
      await respond(request.id, await commitSourceControl(request.params));
      return;
    case "scm.try-auto-fix-lint":
      await respond(request.id, await tryAutoFixLintErrors(request.params));
      return;
    case "scm.stage-file":
      await respond(request.id, await stageSourceControlFile(request.params));
      return;
    case "scm.stage-files":
      await respond(request.id, await stageSourceControlFiles(request.params));
      return;
    case "scm.unstage-file":
      await respond(request.id, await unstageSourceControlFile(request.params));
      return;
    case "scm.discard-file":
      await respond(request.id, await discardSourceControlPath(request.params));
      return;
    case "scm.diff":
      await respond(request.id, await diffSourceControlFile(request.params));
      return;
    case "scm.graph":
      await respond(request.id, await getScmGraph(request.params));
      return;
    case "scm.commit-details":
      await respond(request.id, await getScmCommitDetails(request.params));
      return;
    case "scm.commit-files":
      await respond(request.id, await getScmCommitFiles(request.params));
      return;
    case "scm.commit-diff":
      await respond(request.id, await getScmCommitDiff(request.params));
      return;
    case "scm.review-diff":
      await respond(request.id, await getScmReviewDiff(request.params));
      return;
    case "scm.review-file-diff":
      await respond(request.id, await getScmReviewFileDiff(request.params));
      return;
    case "scm.history":
      await respond(request.id, await getScmHistory(request.params));
      return;
    case "scm.list-branches":
      await respond(request.id, await listScmBranches(request.params));
      return;
    case "scm.fetch-branch":
      await respond(request.id, await fetchScmBranch(request.params));
      return;
    case "scm.create-branch":
      await respond(request.id, await createScmBranch(request.params));
      return;
    case "scm.checkout-branch":
      await respond(request.id, await checkoutScmBranch(request.params));
      return;
    case "scm.checkout-default-branch-detached":
      await respond(
        request.id,
        await checkoutDefaultBranchDetached(request.params),
      );
      return;
    case "scm.pull-branch":
      await respond(request.id, await pullScmBranch(request.params));
      return;
    case "scm.merge-branch":
      await respond(request.id, await mergeScmBranch(request.params));
      return;
    case "scm.rebase-branch":
      await respond(request.id, await rebaseScmBranch(request.params));
      return;
    case "scm.cherry-pick":
      await respond(request.id, await cherryPickScmCommit(request.params));
      return;
    case "scm.revert":
      await respond(request.id, await revertScmCommit(request.params));
      return;
    case "scm.reset":
      await respond(request.id, await resetScmCommit(request.params));
      return;
    case "scm.create-tag":
      await respond(request.id, await createScmTag(request.params));
      return;
    case "scm.delete-tag":
      await respond(request.id, await deleteScmTag(request.params));
      return;
    case "scm.rename-branch":
      await respond(request.id, await renameScmBranch(request.params));
      return;
    case "scm.delete-branch":
      await respond(request.id, await deleteScmBranch(request.params));
      return;
    case "scm.push":
      await respond(request.id, await pushScmBranch(request.params));
      return;
    case "scm.get-pr-stack":
      await respond(request.id, await getPullRequestStack(request.params));
      return;
    case "scm.retarget-pr-stack":
      await respond(request.id, await retargetPullRequestStack(request.params));
      return;
    case "scm.get-pr-status":
      await respond(request.id, await fetchGitHubPrStatus({ ...request.params, includeTrackedBranch: true }));
      return;
    case "scm.get-repo-merge-settings":
      await respond(request.id, await fetchRepoMergeSettings(request.params));
      return;
    case "scm.get-pr-status-for-url":
      await respond(
        request.id,
        await fetchGitHubPrStatus({
          cwd: request.params.cwd,
          target: request.params.url,
        }),
      );
      return;
    case "scm.fetch-pr-context-index":
      await respond(request.id, await fetchPrContextIndex(request.params));
      return;
    case "scm.fetch-pr-check-logs":
      await respond(request.id, await fetchPrCheckLogs(request.params));
      return;
    case "scm.list-github-prs":
      await respond(request.id, await listGitHubPullRequests(request.params));
      return;
    case "scm.get-github-pr-review-detail":
      await respond(
        request.id,
        await fetchGitHubPullRequestReviewDetail(request.params),
      );
      return;
    case "scm.github-pr-activity":
      await respond(request.id, await runGitHubPrActivity(request.params));
      return;
    case "scm.pr-manage":
      await respond(request.id, { outcome: await runGitHubPrManage(request.params) });
      return;
    case "scm.submit-github-pr-review":
      await respond(
        request.id,
        await submitGitHubPullRequestReview(request.params),
      );
      return;
    case "scm.set-pr-ready":
      await respond(request.id, await setScmPrReady(request.params));
      return;
    case "scm.merge-pr":
      await respond(request.id, await mergeScmPr(request.params));
      return;
    case "scm.update-pr-branch":
      await respond(request.id, await updateScmPrBranch(request.params));
      return;
    case "scm.create-pr":
      await respond(request.id, await createScmPullRequest(request.params));
      return;
    case "local-mcp.invoke":
      await respond(
        request.id,
        await invokeLocalMcpAction(request.params.action, request.params.args),
      );
      return;
    case "crane.run-task":
      await respond(
        request.id,
        await localMcpRuntime.runLocallyApprovedCraneKickoff(request.params),
      );
      return;
    case "crane.release-task-control":
      await respond(
        request.id,
        await localMcpRuntime.releaseLocallyManagedTaskControl(request.params),
      );
      return;
    case "task.take-over":
      await respond(
        request.id,
        await localMcpRuntime.takeOverManagedTaskControl(request.params,
          () => agentRunRuntime.endAgentRunForTask({ taskId: request.params.taskId, delegatedOnly: true })),
      );
      return;
    case "task.stop":
      await respond(
        request.id,
        await localMcpRuntime.stopManagedTaskTurn(request.params),
      );
      return;
    case "automation.invoke":
      await respond(
        request.id,
        await invokeAutomationAction(request.params.action, request.params.args),
      );
      return;
    case "wake-up.invoke":
      await respond(
        request.id,
        await invokeWakeUpAction(
          request.params.action,
          request.params.args,
        ),
      );
      return;
    case "agent-run.invoke":
      await respond(
        request.id,
        await invokeAgentRunRuntime(
          agentRunRuntime,
          request.params.action,
          request.params.args,
        ),
      );
      return;
    case "tars.invoke":
      await respond(request.id, await (request.params.action === "get" ? tarsRuntime.get() : tarsRuntime[request.params.action](request.params.args)));
      return;
    case "tars.apply-decision":
    case "tars.confirm-proposal": {
      const persistence = ensureHostServicePersistenceReady();
      // One set of ports: a held work proposal the user confirmed is admitted exactly as an unheld one.
      const ports: TarsDecisionPorts = {
        conversations: persistence.tarsConversations, responsibilities: persistence.tars, profiles: persistence.tarsProfiles,
        readRegistry: () => persistence.loadRepositoryRegistry(),
        agents: hostAgents, agentCatalogReady: hostAgentCatalogSynced,
        routeExecution: createTarsExecutionRouter({ fixedAgent: id => hostAgents().find(agent => agent.id === id)?.model.mode === "fixed",
          read: accounts => getRateLimitsSnapshot({ runtimeOptions: accounts, providers: ["claude-code", "codex"], force: true, reason: "dispatch-guard" }) }),
        requestTick: () => tarsRuntime.requestTick(),
        control: (action, ledger) => tarsRuntime.act(action, ledger),
        publish: (input, requiresConfirmation) => tarsPublisher.publish(input, requiresConfirmation),
        merge: tarsPublisher.merger,
        workspace: { read: id => persistence.workspaceInformation.read(id), write: (id, info, now) => persistence.workspaceInformation.write(id, info, now), changed: (workspaceId, workspaceInformation) => localMcpRuntime.emitWorkspaceInformationUpdate({ workspaceId, workspaceInformation }) },
        snapshotWorkingChanges: ({ workspaceId, messageId, date }) => snapshotTarsWorkingChanges({
          workspacePath: tarsWorkspacePath(workspaceId, persistence.loadRepositoryRegistry()),
          ref: tarsWorkingChangesRef(messageId, workspaceId),
          // i18n-ignore: Git commit message, kept in the repository's history
          message: `chore(tars): start from working changes\n\nSnapshot of the uncommitted changes in workspace ${workspaceId} for Tars message ${messageId}.`,
          date,
        }),
      };
      await respond(request.id, request.method === "tars.confirm-proposal"
        ? await confirmTarsProposal(request.params, ports) : await applyTarsDecision(request.params, ports));
      return;
    }
    case "tars.act":
      await respond(request.id, await actTars(request.params, {
        conversations: ensureHostServicePersistenceReady().tarsConversations, runtime: tarsRuntime,
        responsibilities: ensureHostServicePersistenceReady().tars,
      }));
      return;
    case "tars.pr-review":
      await tarsPublisher.watcher.confirm(request.params);
      await respond(request.id, { ok: true });
      return;
    case "tars.publish":
      await respond(request.id, await tarsPublisher.publish(request.params));
      return;
    case "tars.publish-preview":
      await respond(request.id, await tarsPublisher.preview(request.params));
      return;
    case "tars.remote-branch":
      await respond(request.id, await tarsPublisher.remoteBranch(request.params));
      return;
    case "tars.brief":
      await respond(request.id, await tarsRuntime.brief(request.params));
      return;
    case "tars.batch":
      await respond(request.id, await tarsBatchRuntime.invoke(request.params)); return;
    case "tars.batches":
      await respond(request.id, tarsBatchRuntime.list()); return;
    case "tars.undo-action": {
      const persistence = ensureHostServicePersistenceReady();
      await respond(request.id, await undoTarsAction(request.params, {
        conversations: persistence.tarsConversations, responsibilities: persistence.tars,
        workspace: { read: id => persistence.workspaceInformation.read(id), write: (id, info, now) => persistence.workspaceInformation.write(id, info, now), changed: (workspaceId, workspaceInformation) => localMcpRuntime.emitWorkspaceInformationUpdate({ workspaceId, workspaceInformation }) },
        readRegistry: () => persistence.loadRepositoryRegistry(), serialize: tarsRuntime.serializeUndo, withdrawDelivery: tarsRuntime.withdrawDelivery,
        control: (action, ledger) => tarsRuntime.act(action, ledger),
      }));
      return;
    }
    case "tars.reprioritize": {
      const persistence = ensureHostServicePersistenceReady();
      await respond(request.id, await reprioritizeTars(request.params, {
        conversations: persistence.tarsConversations, responsibilities: persistence.tars,
        readRegistry: () => persistence.loadRepositoryRegistry(), requestTick: () => tarsRuntime.requestTick(),
      }));
      return;
    }
    case "delegated-agent.prepare":
      await respond(request.id, await prepareDelegatedAgentRun({ start: request.params, runtime: agentRunRuntime,
        assignmentForTask: (taskId) => assignRuntime.assignmentForTask(taskId), createTask: localMcpRuntime.createIdleTask }));
      return;
    case "delegated-agent.resolve-route": {
      const persistence = ensureHostServicePersistenceReady();
      const router = createHostConstrainedRouter({ runs: persistence.agentRuns, assignment: (taskId) => assignRuntime.assignmentForTask(taskId),
        settings: () => persistence.delegationPolicies.loadRouteSettings(), profiles: () => getProviderAccountRegistry().list(),
        history: ({ workspaceId, taskId }) => persistence.loadTaskMessagesPage({ workspaceId, taskId, limit: 12 })?.messages ?? [],
        cwd: resolveWorkspacePath,
        classify: (input, signal) => classifyUtilityRoute(input, undefined, undefined, signal) });
      await respond(request.id, await withConstrainedRoutingCancellation(request.params.requestId, (signal) => router(request.params, signal))); return;
    }
    case "delegated-agent.activate":
      await respond(request.id, await agentRunRuntime.activateDelegatedAgentRun(request.params));
      return;
    case "delegated-agent.read":
      await respond(request.id, await agentRunRuntime.readDelegatedAgentRun(request.params));
      return;
    case "agent.invoke":
      await respond(request.id, await invokeAgentAction(assignRuntime, request.params.action, request.params.args));
      return;
    default:
      request satisfies never;
  }
}

async function main() {
  startHostParentWatchdog({
    expectedParentPid: parseExpectedHostParentPid(
      process.env.STAVE_HOST_PARENT_PID,
    ),
    onParentMissing: () => {
      triggerFatalHostServiceError(
        new Error("parent process exited; stopping orphaned host service"),
      );
    },
  });
  prewarmClaudeSdk();
  void prepareCliExecutableDiscovery();
  const stdinFrameDecoder = new JsonMessageFrameDecoder({
    label: "host-service stdin",
    maxBufferBytes: HOST_SERVICE_STDIN_BUFFER_MAX_BYTES,
    maxMessageBytes: HOST_SERVICE_STDIN_MESSAGE_MAX_BYTES,
  });
  let stdinClosed = false;
  const handleStdinClosed = () => {
    if (stdinClosed) {
      return;
    }
    stdinClosed = true;
    beginGuardedShutdown({ reason: "stdin closed", exitCode: 0 });
  };

  // The default disposition for these signals kills the process instantly,
  // orphaning provider CLI subprocesses (and their MCP-server children), the
  // shared Codex app-server, and PTYs, and dropping buffered journal events.
  // Route them into the same guarded shutdown path as stdin close.
  const handleTerminationSignal = (signal: NodeJS.Signals) => {
    beginGuardedShutdown({ reason: `signal ${signal}`, exitCode: 0 });
  };
  process.on("SIGTERM", handleTerminationSignal);
  process.on("SIGINT", handleTerminationSignal);
  if (process.platform !== "win32") {
    process.on("SIGHUP", handleTerminationSignal);
  }

  // Last-resort safety nets: a throw escaping a subprocess event callback or a
  // timer must not hard-crash the shared host service without cleanup. An
  // uncaught exception leaves state unknowable, so shut down gracefully (kill
  // provider children, flush the journal) and let the client respawn us; a
  // stray rejection is settled state, so log it and keep serving other tasks.
  process.on("uncaughtException", (error) => {
    triggerFatalHostServiceError(
      error instanceof Error
        ? error
        : new Error(`uncaught exception: ${String(error)}`),
    );
  });
  process.on("unhandledRejection", (reason) => {
    const detail =
      reason instanceof Error
        ? (reason.stack ?? reason.message)
        : String(reason);
    process.stderr.write(`[host-service] unhandled rejection: ${detail}\n`);
  });

  process.stdin.on("data", (chunk: Buffer) => {
    let messages: string[];
    try {
      messages = stdinFrameDecoder.append(chunk);
    } catch (error) {
      triggerFatalHostServiceError(
        error instanceof Error ? error : new Error(String(error)),
      );
      return;
    }
    for (const message of messages) {
      if (!message.trim()) {
        continue;
      }
      void (async () => {
        let request: AnyHostServiceRequestEnvelope | SharedMcpHostResponse | import("./provider-accounts/host-gateway-credentials").HostGatewayCredentialResponse | HostSecretEnvResponse;
        try {
          request = JSON.parse(message) as typeof request;
        } catch {
          return;
        }
        if (request.type === "shared-mcp-response") {
          sharedMcpBroker.receive(request);
          return;
        }
        if (request.type === "gateway-credential-response") {
          gatewayCredentialBroker.receive(request);
          return;
        }
        if (request.type === "secret-env-response") {
          secretEnvBroker.receive(request);
          return;
        }
        if (request.type !== "request") {
          return;
        }
        try {
          await handleRequest(request);
        } catch (error) {
          await respondError(request.id, error).catch((respondFailure) => {
            // The caller is now guaranteed to hang until its own backstop
            // fires, so make the cause visible instead of silently dropping it.
            process.stderr.write(
              `[host-service] failed to deliver error response for request ${request.id} (${request.method}): ${String(respondFailure)}\n`,
            );
          });
        }
      })();
    }
  });

  process.stdin.on("end", handleStdinClosed);
  process.stdin.on("close", handleStdinClosed);

  const queuedTurnRecovery = createQueuedTurnRecoveryHandlers({
    store: ensureHostServicePersistenceReady(),
    authorizationForTurn: turnId => automationRuntime.authorizationForTurn(turnId),
    requestCredentials: accounts => requestHostGatewayCredentials(accounts),
    resumeQueuedProviderTurn: localMcpRuntime.resumeQueuedProviderTurn,
    notify: localMcpRuntime.notifySupervisorProblem,
  });
  // Before any request: a renderer that takes its restored starts finds them all.
  hostTurnAdmission.restoreRendererStarts(queuedTurnRecovery);
  // Announce readiness only once stdin is actually being consumed, so the first
  // request can never land before this process is able to read it.
  await writeMessage({ type: "ready" });
  automationRuntime.start({ deferScheduling: true });
  await hostTurnAdmission.recover(queuedTurnRecovery);
  automationRuntime.start();
  wakeUpRuntime.start();
  agentRunRuntime.start();
  assignRuntime.start();
  tarsRuntime.start();
  // Nothing publishes before this: an unfinished publication from before the restart becomes retryable.
  tarsPublisher.recover();
  tarsPublisher.watcher.start();
  tarsMergeArchiver.start();
}


void main().catch((error) => {
  process.stderr.write(`[host-service] ${String(error)}\n`);
  process.exit(1);
});
