import { loadSharedMcpRegistry, recordSharedMcpSession } from "./shared-mcp-runtime";
import { buildCodexSharedMcpSessionConfig } from "./codex-runtime-config";
import { resolveBrowseCodexOverrides } from "./browse-browser";
import { runQuestionRequestId, RUN_QUESTION_WAIT_STOP_REASON } from "../../src/lib/agent-runs/persistent-question";
import { mapCodexRateLimitUpdates } from "./codex-rate-limit-updates";
import { mapCodexAsyncQuestions } from "./codex-async-questions";
import { getProviderAccountRegistry } from "../provider-accounts/registry";
import { currentProviderAccountId, providerAccountKey, withProviderAccountScope } from "../provider-accounts/runtime-scope";
import { createCodexModelResolutionTracker } from "./codex-model-resolution";
import { buildCodexCommandInput, buildCodexCommandResult } from "./codex-command-result";
import { createCodexTurnNotificationGate } from "./codex-turn-notification-gate";
import { createCodexApprovalReviewTracker } from "./codex-approval-review";
import { beginCodexInterruptedThreadCleanup, createCodexOrphanTurnCleanup } from "./codex-orphan-turn-cleanup";
import { retainResourceProcessOwner, forgetResourceProcess } from "../shared/resource-process-owners";
import { summarizeCodexAppServerDebugMessage, extractCodexAppServerErrorMessage, isCodexRoutingDiscoveryFailure } from "./codex-app-server-errors";
import { codexChildRequestOwner } from "./codex-request-owner";
export { summarizeCodexAppServerDebugMessage } from "./codex-app-server-errors";
import { CodexClientLifetime } from "./codex-thread-lifetime";
import { initializeCodexAppServer, retryCodexStartup } from "./codex-startup-retry";
import {
  buildCodexCompactionCompletedEvent,
  compactCodexThreadWithClient,
} from "./codex-compaction";
import type {
  BridgeEvent,
  ProviderResponderResult,
  ProviderSteerResponder,
  StreamTurnArgs,
} from "./types";
import type {
  ConnectedToolId,
  ConnectedToolStatusResponse,
} from "../../src/lib/providers/connected-tool-status";
import type {
  CodexAppServerSnapshotResponse,
  CodexExternalAgentConfigMigrationItem,
  CodexModelCatalogResponse,
  CodexMutationResponse,
  CodexPluginDetailResponse,
  CodexPluginInstallResponse,
  CodexReviewStartResponse,
  CodexThreadForkResponse,
  CodexThreadReadResponse,
  TurnRequestMeasurement,
} from "../../src/lib/providers/provider.types";
import { measureTurnRequest, withTurnRequestMeasurement } from "./turn-request-measurement";
import { buildCodexCliEnv, hasStaleLoginShellEnv, noteLoginShellEnvSpawn, refreshMcpLoginShellEnv, resolveCodexCliExecutablePath } from "./cli-path-env";
import {
  resolveCodexChatgptAuthTokensRefreshResponse,
  type CodexAccountReadResponse,
  type CodexChatgptAuthTokensRefreshParams,
  type CodexGetAuthStatusResponse,
} from "./codex-chatgpt-auth-tokens";

export { resolveCodexChatgptAuthTokensRefreshResponse };
import { describeJsonRpcLinePrefix } from "../shared/json-rpc-line";
import { stripReservedSecretEnvNames } from "../../src/lib/secrets/secrets";
import { resolveApprovalExpiresAt } from "../../src/lib/approvals/approval-expiry";
import { createTurnDiffTracker } from "./turn-diff-tracker";
import { toText } from "./utils";
import { getProviderNativeSlashCommandInput } from "../../src/lib/providers/provider-request-translators";
import {
  buildIntentGuardPrompt,
  buildReviewDiffPrompt,
  parseReviewFindings,
  PRE_PR_REVIEW_OUTPUT_SCHEMA,
  type PrePrReviewFinding,
} from "../../src/lib/source-control-review";
import { parsePullRequestSuggestionResponse } from "../../src/lib/source-control-pr";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import {
  appendBoundedText,
  createBoundedBridgeEventCollector,
  measureBridgeEventBytes,
  truncateBufferedText,
} from "./provider-buffering";
import { createToolTimingRecorder } from "./tool-timing";
import { byteLengthUtf8 } from "../shared/bounded-text";
import { Utf8LineBuffer } from "../shared/utf8-line-buffer";
import { normalizeConnectedToolIds } from "../../src/lib/providers/connected-tool-status";
import {
  createCodexConnectedToolStatusEntry,
  mapCodexMcpServerStatus,
  type CodexMcpServerStatus,
} from "./codex-app-server-mcp-status";
import { readStaveLocalMcpManifest } from "../main/stave-local-mcp-manifest";
import { createCodexMcpAppViewCapture, noteCodexMcpAppViewsSetting } from "./codex-mcp-app-views";
import { resolveBoundSecretEnv } from "../main/browser/secret-service";
import {
  getCodexMcpConfigPathGroups,
  McpConfigRefreshTracker,
} from "./mcp-config-refresh";
import {
  registerPendingCodexAppServerResponse,
  rejectAllPendingCodexAppServerResponses,
  takePendingCodexAppServerResponse,
  type PendingCodexAppServerResponse,
} from "./codex-app-server-pending-request";
import {
  buildCodexTurnSteerParams,
  CODEX_STEER_REQUEST_TIMEOUT_MS,
} from "./codex-app-server-steer";
import { mapCodexThreadForkResponse } from "./codex-thread-actions";
import { isRecord } from "./codex-app-server-json";
import { DEFAULT_READ_ONLY_PROMPT_LABEL } from "./read-only-prompt-labels";
import { buildCodexRouteClassificationThreadStartParams } from "./codex-route-classification";
import {
  buildCodexProcessExitEvents,
  buildCodexTerminalFailureEvents,
  CodexAppServerRpcError,
  resolveCodexTurnCompletionStopReason,
  toCodexUserFacingErrorMessage,
  toErrorMessage,
} from "./codex-app-server-errors";
import {
  ensureCodexThread,
  forgetCodexInstructionProfilesForExecutable,
  forgetCodexInstructionProfilesForTask,
} from "./codex-ensure-thread";
import {
  CODEX_TOOLLESS_CONFIG_OVERRIDES,
  runCodexReadOnlyPromptWithClient,
  type CodexReadOnlyPromptArgs,
  type CodexReadOnlyPromptResult,
} from "./codex-read-only-prompt";
import { isToolsDisabledTurn } from "./toolless-turn";
import { resolveGitHeadRef } from "./git-head-ref";
import {
  buildCodexGoalStatusEvent,
  normalizeCodexThreadGoal,
  readCodexGoalStatusEvent,
  runCodexCompactSlashCommand,
  runCodexGoalSlashCommand,
} from "./codex-goal-commands";
import { recordCodexRateLimits } from "./codex-rate-limits-cache";
import {
  mapCodexPluginDetail,
  mapCodexThreadSnapshot,
} from "./codex-snapshot-mappers";
import {
  collectCodexAppServerSnapshot,
  listCodexModelCatalogEntries,
} from "./codex-app-server-snapshot";
import {
  coerceElicitationAnswer,
  shouldAutoApproveStaveLocalMcpElicitation,
  type ElicitationFieldDescriptor,
} from "./codex-elicitation-mapping";
import {
  buildBoundSecretFingerprint,
  buildCodexSecondaryServerRequestDenial,
  buildCodexThreadResumeParams,
  buildCodexThreadStartParams,
  buildCodexTurnStartParams,
  buildSecretShellOverrides,
  deleteCodexSecondaryThread,
  resolveCodexSecondaryConfigOverrides,
  resolveCodexSecondaryRuntimeOptions,
  type CodexConfigOverrides,
} from "./codex-app-server-params";
import { mergeCodexTurnConfigOverrides } from "./codex-app-server-config-overrides";
import { noteCodexApiConnectionSpawn, readCodexTurnAccount, retireStaleCodexApiConnectionClient } from "./codex-api-connection";
import { currentCodexConnectionModels, noteCodexModelRefused } from "./codex-model-availability";
import { createCodexTurnModelRetry } from "./codex-turn-model-retry";
import { dropCodexTurn, revertCodexThreadTurns } from "./codex-thread-revert";
import { parsePositiveIntEnv } from "./runtime-shared";
import {
  PROVIDER_STDOUT_BUFFER_MAX_BYTES,
  PROVIDER_STDOUT_LINE_MAX_BYTES,
} from "./provider-stdout-limits";
import { createCodexMcpManagement } from "./codex-mcp-management";
import {
  buildCodexApprovalsAppliedEvent,
  codexAutoReviewRetryOptions,
  codexRequirementsAllowAutoReview,
  downgradeUnsupportedCodexRuntimeOptions,
  getCodexVersionCapabilities,
  isCodexAutoReviewInEffect,
  rememberCodexAutoReviewRejected,
  takeCodexAutoReviewFallbackNotice,
  withoutCodexAutoReview,
} from "./codex-runtime-capabilities";
import { mapCodexHookNotificationToBridgeEvent } from "./codex-hook-mapping";
import { mapCodexTurnPlanToTodoEvent } from "./codex-plan-mapping";
import {
  buildCodexFileChangeToolEvent,
  emitCodexFileChangeEvents,
} from "./codex-file-change-mapping";
import { createCodexDecisionDelivery } from "./codex-decision-delivery";
import { writeCodexServerResponse } from "./codex-server-response";
import { createCodexAppServerElicitationPauseController } from "./codex-elicitation-pause";
import { mapCodexServerRequestPresentation } from "./codex-server-request-mapping";
import { createCodexWorkerActivityMapper, foreignToolUseId } from "./codex-worker-activity";
import {
  parseProviderBrowserDomains,
  shouldActivateProviderBrowser,
} from "../../src/lib/provider-browser";
import {
  buildCodexNativeBrowserTurnConfigOverrides,
  resolveCodexNativeBrowserPluginEnabled,
} from "./codex-runtime-config";
import { prepareCodexImageAwareTurnInput } from "./native-image-input";
import {
  CodexThreadTokenUsage,
  normalizeCodexContextUsage,
} from "./codex-token-usage";

// This module stays the public entry point for the Codex App Server runtime, so
// helpers that moved into sibling modules are re-exported here unchanged.
export { formatCodexAppServerErrorMessage } from "./codex-app-server-errors";
export {
  formatCodexGoal,
  isCodexCompactSlashCommand,
  mapCodexThreadGoalToProviderGoal,
  parseCodexGoalSlashCommand,
  runCodexCompactSlashCommand,
  runCodexGoalSlashCommand,
  type CodexGoalSlashCommand,
  type CodexThreadGoal,
  type CodexThreadGoalStatus,
} from "./codex-goal-commands";
export { toCodexConfigLayerDisplayValue } from "./codex-snapshot-mappers";
export {
  buildCodexConfigOverrides,
  buildCodexMcpDisableConfigOverrides,
  buildCodexSecondaryServerRequestDenial,
  buildCodexThreadResumeParams,
  buildCodexThreadStartParams,
  buildCodexTurnStartParams,
  buildSandboxPolicy,
} from "./codex-app-server-params";
export { buildCodexUnattendedAutomationMcpOverrides } from "./codex-app-server-config-overrides";
export { applyCodexRuntimeCapabilityDowngrades } from "./codex-runtime-capabilities";
export { describeJsonRpcLinePrefix } from "../shared/json-rpc-line";
export { mapCodexHookNotificationToBridgeEvent } from "./codex-hook-mapping";
export { createCodexAppServerElicitationPauseController } from "./codex-elicitation-pause";
export {
  mapCodexElicitationToApproval,
  mapCodexElicitationToUserInput,
  shouldAutoApproveStaveLocalMcpElicitation,
} from "./codex-elicitation-mapping";

const clientByExecutablePath = new Map<string, CodexAppServerClient>();
const codexGlobalMcpConfigRefreshTracker = new McpConfigRefreshTracker();
const codexProjectMcpConfigRefreshTracker = new McpConfigRefreshTracker();
const activeCodexTurnsByExecutable = new Map<string, number>();
const pendingMcpRefreshExecutables = new Set<string>();
const APP_SERVER_INTERRUPT_GRACE_MS = 10_000;
const CODEX_CONFIG_READ_TIMEOUT_MS = 5_000;

/**
 * How long a Codex approval / user-input request can sit unanswered before
 * Stave auto-declines it. Mirrors Claude's
 * `CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS` (claude-sdk-runtime.ts):
 * without an equivalent fallback here, a dropped or never-delivered Codex
 * approval/user-input prompt (renderer never rendered it, IPC glitch, user
 * simply never responds) leaves the per-turn timeout controller paused
 * indefinitely (see `createTurnTimeoutController` in `runtime.ts`, which only
 * releases a decision's pause on that request's responder delivery, a
 * `tool_result` matching its id, or an `error` bridge event) — the turn, and
 * its task/workspace, would then show "active" forever.
 */
export const CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS = 45 * 60 * 1000;

export function resolveCodexApprovalDecisionTimeoutMs(args: {
  envValue?: string;
  override?: number;
}) {
  if (typeof args.override === "number" && Number.isFinite(args.override)) {
    return Math.max(0, Math.floor(args.override));
  }
  return parsePositiveIntEnv({
    value: args.envValue,
    fallback: CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
  });
}

const CODEX_APP_SERVER_STDOUT_BUFFER_MAX_BYTES = PROVIDER_STDOUT_BUFFER_MAX_BYTES;
const CODEX_APP_SERVER_STDOUT_SOFT_LINE_MAX_BYTES = 1 * 1024 * 1024;
const CODEX_APP_SERVER_STDOUT_HARD_LINE_MAX_BYTES = PROVIDER_STDOUT_LINE_MAX_BYTES;
/**
 * Grace period between the teardown SIGTERM and the SIGKILL escalation. A
 * wedged app-server that ignores SIGTERM would otherwise survive its own
 * teardown while a fresh one respawns, accumulating ghost processes.
 */
const CODEX_APP_SERVER_KILL_ESCALATION_MS = 2_000;
const CODEX_APP_SERVER_COLLECTED_EVENTS_MAX_BYTES = 512 * 1024;
const CODEX_APP_SERVER_MESSAGE_BUFFER_MAX_BYTES = 256 * 1024;
const CODEX_APP_SERVER_TOOL_OUTPUT_BUFFER_MAX_BYTES = 256 * 1024;
const CODEX_APP_SERVER_PARTIAL_TOOL_OUTPUT_MAX_BYTES = 128 * 1024;
const CODEX_APP_SERVER_FINAL_TOOL_OUTPUT_MAX_BYTES = 256 * 1024;
const CODEX_APP_SERVER_PARTIAL_TOOL_EMIT_THROTTLE_MS = 200;
/** Throttle live usage updates; completion still emits the authoritative total. */
const CODEX_APP_SERVER_USAGE_EMIT_THROTTLE_MS = 1_000;
const CODEX_APP_SERVER_OVERFLOW_TAIL_EVENTS: BridgeEvent[] = [
  {
    type: "error",
    message:
      "Codex App Server turn output was truncated in non-stream replay because the retained snapshot limit was exceeded.",
    recoverable: true,
  },
  { type: "done", stop_reason: "output_overflow" },
];
const CODEX_APP_SERVER_OVERFLOW_TAIL_BYTES =
  CODEX_APP_SERVER_OVERFLOW_TAIL_EVENTS.reduce(
    (total, event) => total + measureBridgeEventBytes(event),
    0,
  );

type JsonRpcId = string | number;
type JsonRpcMessage = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

interface PendingApprovalRequest {
  serverRequestId: JsonRpcId;
  responseKind:
    | "review"
    | "commandExecution"
    | "fileChange"
    | "permissions"
    | "elicitation";
  permissions?: {
    network?: unknown;
    fileSystem?: unknown;
  } | null;
}

interface PendingUserInputRequest {
  serverRequestId: JsonRpcId;
  responseKind: "tool" | "elicitation";
  elicitationMode?: "form" | "url";
  elicitationFields?: ElicitationFieldDescriptor[];
}

async function refreshCodexChatgptAuthTokens(args: {
  executablePath: string;
  previousAccountId?: string | null;
}) {
  const client = new CodexAppServerClient(args.executablePath);
  try {
    const [authStatus, accountStatus] = await Promise.all([
      client.request<CodexGetAuthStatusResponse>("getAuthStatus", {
        includeToken: true,
        refreshToken: true,
      }),
      client.request<CodexAccountReadResponse>("account/read", {
        refreshToken: true,
      }),
    ]);

    const response = resolveCodexChatgptAuthTokensRefreshResponse({
      authStatus,
      accountStatus,
      previousAccountId: args.previousAccountId,
    });
    if (!response) {
      throw new Error(
        "Codex ChatGPT token refresh requires an active ChatGPT login with a refreshable access token.",
      );
    }
    return response;
  } finally {
    client.dispose("Closed temporary Codex auth refresh client.");
  }
}

/**
 * Whether this thread will actually see `stave_lens_*` tools: the server has to
 * be attached *and* still be registering the browser tools. Instructing a
 * model to prioritize tools it does not have is the same failure the
 * connection gate exists to prevent, just reached from the other side.
 */
async function hasStaveLensToolsForCodex(hasEmbeddedStaveLocalMcp: boolean) {
  if (!hasEmbeddedStaveLocalMcp) {
    return false;
  }
  try {
    // Imported lazily: `stave-mcp-config` reads `electron.app` at module scope,
    // which this runtime module must not require just to be loadable.
    const { readStaveLocalMcpConfig } =
      await import("../main/stave-mcp-config");
    return (await readStaveLocalMcpConfig()).browserToolsEnabled !== false;
  } catch {
    return true;
  }
}

function appendBoundedCodexBuffer(args: {
  current: string;
  chunk: string;
  keep: "prefix" | "suffix";
  maxBytes: number;
}) {
  return appendBoundedText({
    current: args.current,
    chunk: args.chunk,
    keep: args.keep,
    maxBytes: args.maxBytes,
  });
}

function truncateCodexSnapshot(args: { value: string; maxBytes: number }) {
  return truncateBufferedText({
    value: args.value,
    maxBytes: args.maxBytes,
  });
}

type CodexMcpToolCallItem = {
  id?: string;
  type?: string;
  server?: string;
  tool?: string;
  arguments?: unknown;
  result?: unknown;
  error?: { message?: string | null } | null;
  status?: string;
};

function serializeCodexMcpToolCallArguments(value: unknown) {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return toText(value ?? {});
  }
}

function buildCodexMcpToolCallInputEvent(
  item: CodexMcpToolCallItem,
): Extract<BridgeEvent, { type: "tool" }> {
  const itemId = typeof item.id === "string" ? item.id : "";
  return {
    type: "tool",
    ...(itemId ? { toolUseId: itemId } : {}),
    toolName: `${item.server ?? "mcp"}:${item.tool ?? "tool"}`,
    input: truncateCodexSnapshot({
      value: serializeCodexMcpToolCallArguments(item.arguments),
      maxBytes: CODEX_APP_SERVER_TOOL_OUTPUT_BUFFER_MAX_BYTES,
    }),
    state: "input-available",
  };
}

function buildCodexThreadStartedEvents(args: {
  threadId?: string;
}): BridgeEvent[] {
  const threadId = args.threadId?.trim();
  if (!threadId) {
    return [];
  }
  return [
    {
      type: "provider_session",
      providerId: "codex",
      nativeSessionId: threadId,
    },
  ];
}

export function resolveCodexExecutablePath(
  args: { explicitPath?: string } = {},
) {
  return resolveCodexCliExecutablePath({
    explicitPath: args.explicitPath,
  });
}

function shouldDebugCodexAppServerMessage(message: JsonRpcMessage) {
  return (
    message.method === "error" ||
    message.method === "turn/started" ||
    message.method === "turn/completed"
  );
}

class CodexAppServerClient {
  private process: ChildProcessWithoutNullStreams | null = null;
  private processStartedAt: number | null = null;
  private startupPromise: Promise<void> | null = null;
  private startupAbort = new AbortController();
  private nextRequestId = 1;
  private pendingResponses = new Map<
    JsonRpcId,
    PendingCodexAppServerResponse
  >();
  private listeners = new Set<(message: JsonRpcMessage) => void>();
  private exitListeners = new Set<(message: string) => void>();
  private readonly lifetime = new CodexClientLifetime({
    isRunning: () => this.process !== null && this.initialized,
    isBusy: () =>
      Boolean(this.startupPromise) ||
      this.pendingResponses.size > 0 ||
      this.listeners.size > 0 ||
      (activeCodexTurnsByExecutable.get(providerAccountKey("codex", this.executablePath, this.accountProfileId)) ?? 0) > 0,
    retire: () => this.dispose("Closed idle Codex App Server."),
    unsubscribe: async (threadId) => {
      await this.sendRequest(
        "thread/unsubscribe",
        { threadId },
        { timeoutMs: 5_000 },
      );
    },
    onError: () =>
      console.warn(
        "[codex-app-server-runtime] idle thread release failed; idle client retirement remains enabled.",
      ),
  });
  readonly threadLifetime = this.lifetime.threads;
  readonly tokenUsage = new CodexThreadTokenUsage();

  private initialized = false;
  /** Whether this process declared the MCP Apps UI extension; null until started. */
  mcpAppExtensionAdvertised: boolean | null = null;
  structuredContextSupported = false;
  private lastErrorMessage: string | null = null;
  constructor(
    private readonly executablePath: string,
    private readonly secretEnv: Record<string, string> = {},
    private readonly accountProfileId = currentProviderAccountId("codex"),
  ) {}

  async ensureStarted() {
    if (this.process && this.initialized) {
      return;
    }
    if (this.startupPromise) {
      return this.startupPromise;
    }
    this.startupAbort = new AbortController();
    this.startupPromise = withProviderAccountScope({ codexAccountProfileId: this.accountProfileId }, () => retryCodexStartup(async () => {
      try { await this.start(); } catch (error) {
        this.teardownProcess(toErrorMessage(error));
        throw error;
      }
    }, { initialize: true, signal: this.startupAbort.signal }));
    try {
      await this.startupPromise;
    } finally {
      this.startupPromise = null;
    }
  }

  subscribe(listener: (message: JsonRpcMessage) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onProcessExit(listener: (message: string) => void) {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  async request<T = unknown>(
    method: string,
    params: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    this.lifetime.suspend();
    try {
      await this.ensureStarted();
      if (options?.signal?.aborted) throw new Error(`Codex App Server ${method} was canceled.`);
      // JSON-RPC carries unknown data; the caller owns the response contract.
      const startupRequest = ["account/read", "thread/start", "thread/resume"].includes(method);
      const send = () => this.sendRequest(method, params, { ...options, timeoutMs: options?.timeoutMs ?? (startupRequest ? 30_000 : undefined) });
      return (await (startupRequest
        ? retryCodexStartup(send, { signal: options?.signal }) : send())) as T;
    } finally {
      this.lifetime.schedule();
    }
  }

  respond(requestId: JsonRpcId, result: unknown, signal?: AbortSignal) {
    return this.writeResponse({ jsonrpc: "2.0", id: requestId, result }, signal);
  }

  respondError(requestId: JsonRpcId, error: { code: number; message: string; data?: unknown }) {
    return this.writeResponse({ jsonrpc: "2.0", id: requestId, error });
  }

  private async writeResponse(payload: JsonRpcMessage, signal?: AbortSignal) {
    const child = this.process;
    if (!child) throw new Error("Codex App Server is not running.");
    if (child.exitCode !== null || child.signalCode !== null || child.stdin.destroyed || !child.stdin.writable) {
      this.teardownProcess("Codex App Server stdin is closed.");
      throw new Error("Codex App Server stdin is closed.");
    }
    await writeCodexServerResponse({
      stdin: child.stdin, payload, signal,
      onExit: (listener) => this.onProcessExit(listener),
      onTimeout: () => {
        if (this.process === child) this.teardownProcess("Codex App Server stdin write timed out.");
      },
    });
  }

  getLastErrorMessage() {
    return this.lastErrorMessage;
  }

  getProcessId() {
    return this.process?.pid;
  }

  getProcessStartedAt() {
    return this.processStartedAt;
  }

  dispose(message = "Codex App Server closed.") {
    this.startupAbort.abort();
    if (!this.process) {
      this.lastErrorMessage = message;
      return;
    }
    this.teardownProcess(message);
  }

  private async start() {
    if (this.process) {
      this.teardownProcess("Restarting Codex App Server.");
    }

    const processStartedAt = Date.now();
    this.lastErrorMessage = null;
    const child = spawn(
      this.executablePath,
      ["app-server", "--listen", "stdio://"],
      {
        stdio: ["pipe", "pipe", "pipe"],
        // Runtime-owned env wins over reserved bound-secret names, as in Claude.
        env: {
          ...stripReservedSecretEnvNames(this.secretEnv),
          ...noteCodexApiConnectionSpawn(this, noteLoginShellEnvSpawn(this, (loginShellValues) => buildCodexCliEnv({ executablePath: this.executablePath, accountProfileId: this.accountProfileId, loginShellValues }))),
        },
        cwd: process.cwd(),
      },
    );
    this.process = child;
    if (child.pid) {
      const pid = child.pid;
      child.once("exit", () => forgetResourceProcess(pid));
      child.once("error", () => forgetResourceProcess(pid));
    }
    this.processStartedAt = processStartedAt;
    this.initialized = false;
    const stdoutLineBuffer = new Utf8LineBuffer({
      label: "codex-app-server stdout",
      maxBufferBytes: CODEX_APP_SERVER_STDOUT_BUFFER_MAX_BYTES,
      maxLineBytes: CODEX_APP_SERVER_STDOUT_HARD_LINE_MAX_BYTES,
      // Drop oversized lines without taking down unrelated shared sessions.
      // Log only size and JSON-RPC envelope metadata, never payload content.
      onOversizedLine: ({ lineBytes, linePrefix }) => {
        const described = describeJsonRpcLinePrefix(linePrefix);
        console.warn(
          "[codex-app-server-runtime] dropped oversized stdout line",
          {
            lineBytes,
            maxLineBytes: CODEX_APP_SERVER_STDOUT_HARD_LINE_MAX_BYTES,
            ...described,
          },
        );
        // Reject a dropped pending response instead of waiting for its deadline.
        if (described.responseId !== null) {
          const pending = takePendingCodexAppServerResponse({
            pendingResponses: this.pendingResponses,
            requestId: described.responseId,
          });
          if (pending) {
            pending.reject(
              new Error(
                `Codex App Server response was dropped: oversized line (${lineBytes} bytes) exceeded ${CODEX_APP_SERVER_STDOUT_HARD_LINE_MAX_BYTES} bytes.`,
              ),
            );
          }
        }
      },
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (child !== this.process) {
        return;
      }
      let lines: string[];
      try {
        lines = stdoutLineBuffer.append(chunk);
      } catch (error) {
        this.teardownProcess(
          error instanceof Error ? error.message : String(error),
        );
        return;
      }
      for (const line of lines) {
        if (line.length === 0) {
          continue;
        }
        if (!this.handleProtocolLine(line)) {
          return;
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      if (child !== this.process) return;
      const text = String(chunk);
      if (text.trim().length > 0) {
        this.lastErrorMessage = text.trim();
      }
    });

    child.once("exit", (_code, signal) => {
      // A superseded child's late exit must not tear down its replacement.
      if (child !== this.process) {
        return;
      }
      this.teardownProcess(
        this.lastErrorMessage && isCodexRoutingDiscoveryFailure(this.lastErrorMessage)
          ? this.lastErrorMessage : signal
          ? `Codex App Server exited with signal ${signal}.`
          : "Codex App Server exited.",
      );
    });

    // Handle spawn/stdin failures locally so they cannot crash the shared host.
    child.on("error", (error) => {
      if (child !== this.process) {
        return;
      }
      this.teardownProcess(
        `Codex App Server process error: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    child.stdin.on?.("error", (error: unknown) => {
      if (child !== this.process) {
        return;
      }
      this.teardownProcess(
        `Codex App Server stdin error: ${error instanceof Error ? error.message : String(error)}`,
      );
    });

    const features = await initializeCodexAppServer(this.sendRequest.bind(this));
    this.mcpAppExtensionAdvertised = features.mcpAppExtensionAdvertised;
    this.structuredContextSupported = features.structuredContextSupported;
    this.writeToProcessStdin(child, {
      jsonrpc: "2.0",
      method: "initialized",
      params: {},
    });
    this.initialized = true;
  }

  /** Best-effort framed write; start() handles async stdin errors. */
  private writeToProcessStdin(
    child: ChildProcessWithoutNullStreams,
    payload: unknown,
  ): boolean {
    const stdin = child.stdin;
    if (!stdin || stdin.destroyed || stdin.writable === false) {
      return false;
    }
    try {
      stdin.write(JSON.stringify(payload) + "\n");
      return true;
    } catch {
      return false;
    }
  }

  private async sendRequest(
    method: string,
    params: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<unknown> {
    const child = this.process;
    if (!child) {
      throw new Error("Codex App Server is not running.");
    }

    const requestId = this.nextRequestId++;
    return new Promise<unknown>((resolve, reject) => {
      const registered = registerPendingCodexAppServerResponse({
        pendingResponses: this.pendingResponses,
        requestId,
        method,
        timeoutMs: options?.timeoutMs,
        signal: options?.signal,
        resolve,
        reject,
      });
      if (!registered) {
        reject(new Error(`Codex App Server ${method} was canceled.`));
        return;
      }
      const wrote = this.writeToProcessStdin(child, {
        jsonrpc: "2.0",
        id: requestId,
        method,
        params,
      });
      if (!wrote) {
        // Reject immediately instead of waiting for the request deadline on a
        // write that never reached the process.
        const pending = takePendingCodexAppServerResponse({
          pendingResponses: this.pendingResponses,
          requestId,
        });
        pending?.reject(
          new Error(`Codex App Server stdin is not writable (${method}).`),
        );
      }
    });
  }

  private handleMessage(line: string) {
    const message = this.parseMessage(line);
    if (!message) {
      return;
    }
    this.dispatchMessage(message);
  }

  private parseMessage(line: string) {
    try {
      return JSON.parse(line) as JsonRpcMessage;
    } catch {
      return null;
    }
  }

  private handleProtocolLine(line: string) {
    const lineBytes = byteLengthUtf8(line);
    if (lineBytes > CODEX_APP_SERVER_STDOUT_SOFT_LINE_MAX_BYTES) {
      const message = this.parseMessage(line);
      if (!message) {
        this.teardownProcess(
          `Codex App Server protocol overflow: oversized line (${lineBytes} bytes) was not valid JSON-RPC.`,
        );
        return false;
      }
      this.dispatchMessage(message);
      return true;
    }
    this.handleMessage(line);
    return true;
  }

  private dispatchMessage(message: JsonRpcMessage) {
    withProviderAccountScope({ codexAccountProfileId: this.accountProfileId }, () => this.dispatchAccountMessage(message));
  }

  private dispatchAccountMessage(message: JsonRpcMessage) {
    this.lifetime.observe(message);
    try {
      codexMcpManagement.captureNotification(this.executablePath, message, this.accountProfileId);
    } catch (error) {
      // Diagnostics capture must never break protocol dispatch.
      console.warn(
        "[codex-app-server-runtime] failed to capture notification",
        error,
      );
    }
    const hasResponseId =
      Object.prototype.hasOwnProperty.call(message, "id") &&
      (Object.prototype.hasOwnProperty.call(message, "result") ||
        Object.prototype.hasOwnProperty.call(message, "error"));
    if (hasResponseId) {
      const id = message.id as JsonRpcId;
      const pending = takePendingCodexAppServerResponse({
        pendingResponses: this.pendingResponses,
        requestId: id,
      });
      if (!pending) {
        return;
      }
      if (message.error) {
        pending.reject(
          new CodexAppServerRpcError(
            message.error.message || "Codex App Server request failed.",
            message.error.code,
          ),
        );
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    this.tokenUsage.observe(message);
    for (const listener of this.listeners) {
      try {
        listener(message);
      } catch (error) {
        // A throwing subscriber runs inside the stdout 'data' callback; an
        // escaped exception there would take down the whole host service.
        console.warn(
          "[codex-app-server-runtime] notification listener failed",
          error,
        );
      }
    }
  }

  private teardownProcess(message: string) {
    this.lifetime.clear();
    const current = this.process;
    this.process = null;
    this.processStartedAt = null;
    this.initialized = false;
    this.structuredContextSupported = false;
    this.lastErrorMessage = message;
    if (current && !current.killed) {
      current.kill();
    }
    // Escalate to SIGKILL if the process ignores SIGTERM; otherwise a wedged
    // app-server survives its own teardown while a replacement respawns.
    if (current && current.exitCode === null && current.signalCode === null) {
      const killTimer = setTimeout(() => {
        if (current.exitCode === null && current.signalCode === null) {
          try {
            current.kill("SIGKILL");
          } catch {
            // The process is already gone.
          }
        }
      }, CODEX_APP_SERVER_KILL_ESCALATION_MS);
      killTimer.unref?.();
    }
    rejectAllPendingCodexAppServerResponses({
      pendingResponses: this.pendingResponses,
      error: new Error(message),
    });

    // Notify turn-level listeners so waitForTurnCompletion resolves.
    for (const listener of this.exitListeners) {
      try {
        listener(message);
      } catch {
        // Swallow — listener errors must not break teardown.
      }
    }
    this.exitListeners.clear();
  }
}

function getCodexAppServerClient(args: { executablePath: string }) {
  const executablePath = args.executablePath.trim();
  if (currentProviderAccountId("codex") !== "system-default") getProviderAccountRegistry().resolveDirectory({ providerId: "codex", profileId: currentProviderAccountId("codex") });
  if (hasStaleLoginShellEnv(clientByExecutablePath.get(providerAccountKey("codex", executablePath)))) scheduleCodexAppServerRestartForMcpChange(executablePath);
  const existing = clientByExecutablePath.get(providerAccountKey("codex", executablePath));
  if (existing && !retireStaleCodexApiConnectionClient(existing, activeCodexTurnsByExecutable.get(providerAccountKey("codex", executablePath)) ?? 0)) return existing;
  const client = new CodexAppServerClient(executablePath);
  clientByExecutablePath.set(providerAccountKey("codex", executablePath), client);
  return client;
}

/**
 * Dispose every cached shared app-server client. Called from
 * `providerRuntime.shutdown()` so the shared `codex app-server` processes are
 * actually terminated on exit instead of surviving as ghosts.
 */
export function disposeAllCodexAppServerClients(
  message = "Stave is shutting down.",
) {
  for (const client of clientByExecutablePath.values()) {
    client.dispose(message);
  }
  clientByExecutablePath.clear();
}

/** Restart the shared App Server after an MCP change: now when idle, or once its running turns finish. */
function scheduleCodexAppServerRestartForMcpChange(executablePath: string) {
  if ((activeCodexTurnsByExecutable.get(providerAccountKey("codex", executablePath)) ?? 0) > 0) {
    pendingMcpRefreshExecutables.add(providerAccountKey("codex", executablePath));
    return;
  }
  clientByExecutablePath
    .get(providerAccountKey("codex", executablePath))
    ?.dispose("Restarting Codex App Server after MCP configuration change.");
  clientByExecutablePath.delete(providerAccountKey("codex", executablePath));
  forgetCodexInstructionProfilesForExecutable(executablePath);
}

async function resolveCodexMcpConfigPathGroups(args: {
  client: CodexAppServerClient;
  cwd: string;
  codexHome?: string;
}) {
  let configLayers: unknown[] = [];
  try {
    const response = await args.client.request<{ layers?: unknown[] }>(
      "config/read",
      {
        includeLayers: true,
        cwd: args.cwd,
      },
      { timeoutMs: CODEX_CONFIG_READ_TIMEOUT_MS },
    );
    configLayers = Array.isArray(response.layers) ? response.layers : [];
  } catch {
    // Keep static path fallbacks when config/read is unavailable.
  }
  return getCodexMcpConfigPathGroups({
    cwd: args.cwd,
    codexHome: args.codexHome,
    configLayers,
  });
}

function finishCodexTurn(
  executablePath: string,
  transientClient?: CodexAppServerClient | null,
) {
  transientClient?.dispose("Closed secret-bound Codex App Server.");
  const activeTurns =
    (activeCodexTurnsByExecutable.get(providerAccountKey("codex", executablePath)) ?? 1) - 1;
  if (activeTurns > 0) {
    activeCodexTurnsByExecutable.set(providerAccountKey("codex", executablePath), activeTurns);
    return;
  }
  activeCodexTurnsByExecutable.delete(providerAccountKey("codex", executablePath));
  if (pendingMcpRefreshExecutables.delete(providerAccountKey("codex", executablePath))) {
    scheduleCodexAppServerRestartForMcpChange(executablePath);
  }
}

export function cleanupCodexAppServerTask(taskId: string) {
  forgetCodexInstructionProfilesForTask(taskId);
}

export function getCodexAppServerClientFromRuntimeOptions(args: {
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}) {
  const executablePath = resolveCodexExecutablePath({
    explicitPath: args.runtimeOptions?.codexBinaryPath,
  });
  if (!executablePath) {
    throw new Error("Codex executable not found.");
  }
  return withProviderAccountScope(args.runtimeOptions, () => getCodexAppServerClient({ executablePath }));
}

const codexMcpManagement = createCodexMcpManagement({
  resolveExecutablePath: resolveCodexExecutablePath,
  getClient: getCodexAppServerClient,
  formatError: toCodexUserFacingErrorMessage,
});

export const getCodexMcpRuntimeStatus = codexMcpManagement.getRuntimeStatus;
export const startCodexMcpOauthLogin = codexMcpManagement.startOauthLogin;
export const readCodexMcpResource = codexMcpManagement.readResource;
export const listCodexConfiguredMcpNames = codexMcpManagement.configuredNames;
export const listCodexMcpServerConfigs = codexMcpManagement.listConfigs;
export const previewCodexMcpServerConfigMutation =
  codexMcpManagement.previewConfigMutation;
export const applyCodexMcpServerConfigMutation =
  codexMcpManagement.applyConfigMutation;
export const readCodexMcpShareDraft = codexMcpManagement.readShareDraft;

export async function getCodexModelCatalog(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  /**
   * Stops the paginated sweep when the caller has already been cancelled. The
   * Advisor preflight passes its abort signal here; without it the sweep kept
   * running after the turn was gone.
   */
  signal?: AbortSignal;
}): Promise<CodexModelCatalogResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    const models = await listCodexModelCatalogEntries({
      client,
      signal: args.signal,
    });
    return {
      ok: true,
      detail: "Loaded Codex model catalog from App Server.",
      models,
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
      models: [],
    };
  }
}

export async function getCodexAppServerSnapshot(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexAppServerSnapshotResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    const cwd = args.cwd?.trim() || process.cwd();
    const executablePath = resolveCodexExecutablePath({
      explicitPath: args.runtimeOptions?.codexBinaryPath,
    });
    const capabilities = executablePath
      ? getCodexVersionCapabilities(executablePath)
      : null;
    return await collectCodexAppServerSnapshot({
      client,
      cwd,
      hooksInventory: Boolean(capabilities?.hooks.inventory),
    });
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
      sectionErrors: {},
    };
  }
}

export async function getCodexPluginDetail(args: {
  marketplacePath: string;
  pluginName: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexPluginDetailResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    const response = await client.request<any>("plugin/read", {
      marketplacePath: args.marketplacePath,
      pluginName: args.pluginName,
    });
    return {
      ok: true,
      detail: `Loaded plugin details for ${args.pluginName}.`,
      plugin: mapCodexPluginDetail(response.plugin),
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function installCodexPlugin(args: {
  marketplacePath: string;
  pluginName: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexPluginInstallResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    const response = await client.request<any>("plugin/install", {
      marketplacePath: args.marketplacePath,
      pluginName: args.pluginName,
      forceRemoteSync: false,
    });
    return {
      ok: true,
      detail: `Installed Codex plugin ${args.pluginName}.`,
      authPolicy:
        typeof response?.authPolicy === "string" ? response.authPolicy : null,
      appsNeedingAuth: Array.isArray(response?.appsNeedingAuth)
        ? response.appsNeedingAuth.map((app: any) => ({
            id: String(app?.id ?? ""),
            name: String(app?.name ?? ""),
            description:
              typeof app?.description === "string" ? app.description : null,
            installUrl:
              typeof app?.installUrl === "string" ? app.installUrl : null,
            needsAuth: Boolean(app?.needsAuth),
          }))
        : [],
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
      authPolicy: null,
      appsNeedingAuth: [],
    };
  }
}

export async function uninstallCodexPlugin(args: {
  pluginId: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    await client.request("plugin/uninstall", {
      pluginId: args.pluginId,
      forceRemoteSync: false,
    });
    return {
      ok: true,
      detail: `Uninstalled Codex plugin ${args.pluginId}.`,
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function setCodexExperimentalFeatureEnablement(args: {
  enablement: Record<string, boolean>;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    await client.request("experimentalFeature/enablement/set", {
      enablement: args.enablement,
    });
    return {
      ok: true,
      detail: "Updated Codex experimental feature enablement.",
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function renameCodexThread(args: {
  threadId: string;
  name: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    await client.request("thread/name/set", {
      threadId: args.threadId,
      name: args.name,
    });
    return {
      ok: true,
      detail: "Renamed Codex thread.",
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function readCodexThread(args: {
  includeTurns?: boolean;
  threadId: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexThreadReadResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    const response = await client.request<any>("thread/read", {
      threadId: args.threadId,
      ...(args.includeTurns ? { includeTurns: true } : {}),
    });
    const rawThread =
      response?.thread && typeof response.thread === "object"
        ? (response.thread as Record<string, unknown>)
        : null;
    if (!rawThread) {
      return {
        ok: false,
        detail: "Codex App Server did not return a thread payload.",
      };
    }
    const snapshot = mapCodexThreadSnapshot(
      rawThread,
      Boolean(rawThread.archived),
    );
    return {
      ok: true,
      detail: "Loaded Codex thread details.",
      thread: {
        ...snapshot,
        turnCount: Array.isArray((rawThread as any).turns)
          ? (rawThread as any).turns.length
          : null,
        raw: rawThread,
      },
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function forkCodexThread(args: {
  threadId: string;
  lastTurnId?: string;
  beforeTurnId?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexThreadForkResponse> {
  try {
    const executablePath = resolveCodexExecutablePath({
      explicitPath: args.runtimeOptions?.codexBinaryPath,
    });
    if (!executablePath) {
      return { ok: false, detail: "Codex executable not found." };
    }
    const boundaryRequested = Boolean(args.lastTurnId || args.beforeTurnId);
    if (
      boundaryRequested &&
      getCodexVersionCapabilities(executablePath).history.forkBoundary !==
        "turn"
    ) {
      return {
        ok: false,
        detail: "The selected Codex version does not support turn-level forks.",
      };
    }
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    const response = await client.request<any>("thread/fork", {
      threadId: args.threadId,
      ...(args.lastTurnId ? { lastTurnId: args.lastTurnId } : {}),
      ...(args.beforeTurnId ? { beforeTurnId: args.beforeTurnId } : {}),
    });
    return mapCodexThreadForkResponse(response);
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function archiveCodexThread(args: {
  threadId: string;
  archived?: boolean;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    await client.request(
      args.archived === false ? "thread/unarchive" : "thread/archive",
      { threadId: args.threadId },
    );
    return {
      ok: true,
      detail:
        args.archived === false
          ? "Restored Codex thread from archive."
          : "Archived Codex thread.",
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function compactCodexThread(args: {
  threadId: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    return await compactCodexThreadWithClient(
      getCodexAppServerClientFromRuntimeOptions(args),
      args.threadId,
    );
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({ message: toErrorMessage(error) }),
    };
  }
}

export async function rollbackCodexThread(args: {
  threadId: string;
  numTurns: number;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    if (client.threadLifetime.isActive(args.threadId)) return { ok: false, detail: "Wait for the current turn to finish before rolling back the conversation." };
    await revertCodexThreadTurns({
      request: <T>(method: string, params: unknown) => client.request<T>(method, params),
      threadId: args.threadId,
      numTurns: args.numTurns,
    });
    return {
      ok: true,
      detail: `Rolled back ${args.numTurns} turn(s) from the Codex thread.`,
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function startCodexReview(args: {
  threadId: string;
  delivery?: "inline" | "detached";
  target:
    | { type: "uncommittedChanges" }
    | { type: "baseBranch"; baseBranch: string }
    | { type: "commit"; sha: string; title?: string }
    | { type: "custom"; instructions: string };
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexReviewStartResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    const target =
      args.target.type === "uncommittedChanges"
        ? { type: "uncommittedChanges" as const }
        : args.target.type === "baseBranch"
          ? { type: "baseBranch" as const, branch: args.target.baseBranch }
          : args.target.type === "commit"
            ? {
                type: "commit" as const,
                sha: args.target.sha,
                title: args.target.title ?? null,
              }
            : {
                type: "custom" as const,
                instructions: args.target.instructions,
              };
    const response = await client.request<any>("review/start", {
      threadId: args.threadId,
      delivery: args.delivery ?? "detached",
      target,
    });
    return {
      ok: true,
      detail:
        args.delivery === "inline"
          ? "Started inline Codex review."
          : "Started detached Codex review thread.",
      reviewThreadId:
        typeof response?.reviewThreadId === "string"
          ? response.reviewThreadId
          : undefined,
      turnId:
        typeof response?.turn?.id === "string" ? response.turn.id : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function importCodexExternalConfig(args: {
  migrationItems: CodexExternalAgentConfigMigrationItem[];
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    await client.request("externalAgentConfig/import", {
      migrationItems: args.migrationItems,
    });
    return {
      ok: true,
      detail: "Imported external agent config into Codex.",
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function writeCodexConfigValue(args: {
  keyPath: string;
  value: unknown;
  mergeStrategy?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    await client.request("config/value/write", {
      keyPath: args.keyPath,
      value: args.value,
      ...(args.mergeStrategy ? { mergeStrategy: args.mergeStrategy } : {}),
    });
    return {
      ok: true,
      detail: `Updated Codex config value at ${args.keyPath}.`,
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function batchWriteCodexConfig(args: {
  edits: Array<{
    keyPath: string;
    value: unknown;
    mergeStrategy?: string;
  }>;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<CodexMutationResponse> {
  try {
    const client = getCodexAppServerClientFromRuntimeOptions(args);
    await client.request("config/batchWrite", {
      edits: args.edits.map((edit) => ({
        keyPath: edit.keyPath,
        value: edit.value,
        ...(edit.mergeStrategy ? { mergeStrategy: edit.mergeStrategy } : {}),
      })),
    });
    return {
      ok: true,
      detail: `Applied ${args.edits.length} Codex config edit(s).`,
    };
  } catch (error) {
    return {
      ok: false,
      detail: toCodexUserFacingErrorMessage({
        message: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function getCodexConnectedToolStatus(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  toolIds?: ConnectedToolId[];
}): Promise<ConnectedToolStatusResponse> {
  const toolIds = normalizeConnectedToolIds(args.toolIds);
  const executablePath = resolveCodexExecutablePath({
    explicitPath: args.runtimeOptions?.codexBinaryPath,
  });
  if (!executablePath) {
    return {
      ok: false,
      providerId: "codex",
      detail: "Codex executable not found.",
      tools: toolIds.map((toolId) =>
        createCodexConnectedToolStatusEntry({
          id: toolId,
          state: "error",
          available: false,
          detail: "Codex executable not found.",
        }),
      ),
    };
  }

  try {
    const client = getCodexAppServerClient({
      executablePath,
    });
    const response = await client.request<{ data: CodexMcpServerStatus[] }>(
      "mcpServerStatus/list",
      {},
    );
    return {
      ok: true,
      providerId: "codex",
      detail: "Loaded Codex MCP server status from App Server.",
      tools: toolIds.map((toolId) =>
        mapCodexMcpServerStatus({
          toolId,
          servers: response.data ?? [],
        }),
      ),
    };
  } catch (error) {
    const detail = toCodexUserFacingErrorMessage({
      message: error instanceof Error ? error.message : String(error),
    });
    return {
      ok: false,
      providerId: "codex",
      detail,
      tools: toolIds.map((toolId) =>
        createCodexConnectedToolStatusEntry({
          id: toolId,
          state: "error",
          available: false,
          detail,
        }),
      ),
    };
  }
}

export async function runCodexReadOnlyPrompt(
  args: CodexReadOnlyPromptArgs,
): Promise<CodexReadOnlyPromptResult> {
  const runtimeCwd =
    args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
  const label = args.label?.trim() || DEFAULT_READ_ONLY_PROMPT_LABEL;
  if (args.signal?.aborted) {
    return { ok: false, aborted: true, detail: `${label} was aborted.` };
  }
  const codexExecutablePath = resolveCodexExecutablePath({
    explicitPath: args.runtimeOptions?.codexBinaryPath,
  });
  if (!codexExecutablePath) {
    return { ok: false, detail: "Codex executable not found." };
  }
  const client = getCodexAppServerClient({
    executablePath: codexExecutablePath,
  });
  return runCodexReadOnlyPromptWithClient({
    ...args,
    ...(args.routeClassification
      ? { isolated: true, resumeSessionId: undefined, preserveSession: false }
      : {}),
    label,
    runtimeCwd,
    request: <T>(method: string, params: unknown) =>
      client.request<T>(method, params),
    respond: (requestId, result) =>
      client.respond(requestId as JsonRpcId, result),
    subscribe: (listener) => client.subscribe(listener),
    readTurnUsage: (threadId, turnId) => client.tokenUsage.read(threadId, turnId),
    buildThreadStartParams: args.routeClassification
      ? buildCodexRouteClassificationThreadStartParams
      : buildCodexThreadStartParams,
    buildThreadResumeParams: buildCodexThreadResumeParams,
    buildTurnStartParams: buildCodexTurnStartParams,
    modelCatalogOwner: client,
    connectionModels: currentCodexConnectionModels(),
  });
}

export async function suggestCodexPRDescription(args: {
  cwd?: string;
  prompt: string;
  model?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<{ ok: boolean; title?: string; body?: string }> {
  // The prompt carries the diff and log: no shell, tools or MCP to read more.
  const result = await runCodexReadOnlyPrompt({ ...args, isolated: true, toolsDisabled: true });
  if (!result.ok || !result.text) {
    return { ok: false };
  }
  const { title, body } = parsePullRequestSuggestionResponse(result.text);
  return title || body ? { ok: true, title, body } : { ok: false };
}

// Runs an isolated single-turn Codex review over the PR diff. It deliberately
// uses an ephemeral read-only App Server thread so review state cannot leak
// into the user's conversation thread and cannot mutate the workspace.
export async function reviewCodexWorktreeDiff(args: {
  cwd?: string;
  diff: string;
  workingTreeDiff: string;
  commitLog: string;
  fileList: string;
  baseBranch: string;
  headBranch: string;
  agentsContent?: string;
  model?: string;
  mode?: "review" | "intent";
  intentContext?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<{ ok: boolean; findings?: PrePrReviewFinding[] }> {
  const prompt =
    args.mode === "intent"
      ? buildIntentGuardPrompt({
          diff: args.diff,
          workingTreeDiff: args.workingTreeDiff,
          fileList: args.fileList,
          intentContext: args.intentContext ?? "",
        })
      : buildReviewDiffPrompt(args);
  const result = await runCodexReadOnlyPrompt({
    cwd: args.cwd,
    prompt,
    model: args.model,
    outputSchema: PRE_PR_REVIEW_OUTPUT_SCHEMA,
    runtimeOptions: args.runtimeOptions,
    // The diff under review is untrusted: it gets no shell, tools or MCP.
    isolated: true,
    toolsDisabled: true,
  });
  return result.ok
    ? { ok: true, findings: parseReviewFindings(result.text ?? "") }
    : { ok: false };
}

export async function streamCodexWithAppServer(
  args: StreamTurnArgs & {
    onEvent?: (event: BridgeEvent) => void;
    registerAbort?: (aborter: () => void) => void;
    registerApprovalResponder?: (
      responder: (args: {
        requestId: string;
        approved: boolean;
      }) => Promise<ProviderResponderResult>,
    ) => void;
    registerUserInputResponder?: (
      responder: (args: {
        requestId: string;
        answers?: Record<string, string>;
        denied?: boolean;
      }) => Promise<ProviderResponderResult>,
    ) => void;
    registerSteerResponder?: (responder: ProviderSteerResponder) => void;
  } & import("./types").ProviderPromptAcceptance,
): Promise<BridgeEvent[] | null> {
  // A tool-less turn (`isToolsDisabledTurn`) is a secondary read-only turn too: MCP isolation, no Stave MCP.
  const toolsDisabled = isToolsDisabledTurn(args.runtimeOptions);
  const secondaryReadOnly = args.executionPolicy === "secondary-read-only" || toolsDisabled;
  const requestedRuntimeOptions = resolveCodexSecondaryRuntimeOptions({
    enabled: secondaryReadOnly,
    runtimeOptions: args.runtimeOptions,
  });
  const runtimeCwd =
    args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
  const codexExecutablePath = resolveCodexExecutablePath({
    explicitPath: requestedRuntimeOptions?.codexBinaryPath,
  });
  if (!codexExecutablePath) {
    const unavailableEvents = buildCodexTerminalFailureEvents({
      message:
        "Codex runtime failure: Codex CLI not found in runtime override, STAVE_CODEX_CLI_PATH, login-shell PATH, or home-bin candidates. Install `codex` or configure a Codex path override.",
    });
    unavailableEvents.forEach((event) => args.onEvent?.(event));
    return unavailableEvents;
  }
  let runtimeOptions = downgradeUnsupportedCodexRuntimeOptions({
    executablePath: codexExecutablePath,
    runtimeOptions: requestedRuntimeOptions,
  });
  const providerBrowserRequested = shouldActivateProviderBrowser({
    prompt: args.prompt,
    secondaryReadOnly,
    unattendedAutomation: Boolean(args.unattendedAutomation),
    alwaysEnabled: runtimeOptions?.providerBrowserAlwaysOn === true,
    autoFallbackEnabled: runtimeOptions?.providerBrowserAutoFallback === true,
    autoArmEnabled: runtimeOptions?.providerBrowserAutoArm === true,
    autoFallbackDomains: parseProviderBrowserDomains(
      runtimeOptions?.providerBrowserAutoFallbackDomains,
    ),
  });
  const codexCapabilities = getCodexVersionCapabilities(codexExecutablePath);

  // A per-turn process lets Codex resolve MCP bearer_token_env_var settings
  // without exposing bound values to shared clients or read-only analysis.
  const boundSecretEnv =
    secondaryReadOnly ||
    !runtimeOptions?.boundSecretIds ||
    runtimeOptions.boundSecretIds.length === 0
      ? {}
      : await resolveBoundSecretEnv({ ids: runtimeOptions.boundSecretIds });
  const codexRuntimeEnv = buildCodexCliEnv({
    executablePath: codexExecutablePath,
  });
  let client = getCodexAppServerClient({
    executablePath: codexExecutablePath,
  });
  try { await client.ensureStarted(); } catch (error) {
    const events = buildCodexTerminalFailureEvents({ message: toErrorMessage(error) });
    events.forEach((event) => args.onEvent?.(event));
    return events;
  }
  const codexMcpConfigPaths = await resolveCodexMcpConfigPathGroups({
    client,
    cwd: runtimeCwd,
    codexHome: codexRuntimeEnv.CODEX_HOME,
  });
  const codexMcpScope = `codex:${codexExecutablePath}:${codexRuntimeEnv.CODEX_HOME ?? "default"}`;
  const [globalMcpRefresh, projectMcpRefresh] = await Promise.all([
    codexGlobalMcpConfigRefreshTracker.check({
      scopeKey: codexMcpScope,
      paths: codexMcpConfigPaths.globalPaths,
      processStartedAt: client.getProcessStartedAt() ?? undefined,
    }),
    codexProjectMcpConfigRefreshTracker.check({
      scopeKey: `${codexMcpScope}:${runtimeCwd}`,
      paths: codexMcpConfigPaths.projectPaths,
      processStartedAt: client.getProcessStartedAt() ?? undefined,
    }),
  ]);
  // Toggling MCP App views changes what `initialize` declares, so it restarts too.
  const mcpAppAdvertisementStale = noteCodexMcpAppViewsSetting({ enabled: requestedRuntimeOptions?.mcpAppViews, advertised: client.getProcessId() ? client.mcpAppExtensionAdvertised : null });
  if (globalMcpRefresh.changed || projectMcpRefresh.changed || mcpAppAdvertisementStale) {
    // The restarted process also reads the shell variables the new config names.
    await refreshMcpLoginShellEnv({ provider: "codex", executablePath: codexExecutablePath, cwd: runtimeCwd }).catch(() => []);
    // App Server reads config.toml at process start and resumed threads retain
    // their MCP catalog, so restart and force fresh native threads.
    scheduleCodexAppServerRestartForMcpChange(codexExecutablePath);
  }

  const transientSecretClient =
    Object.keys(boundSecretEnv).length > 0
      ? new CodexAppServerClient(codexExecutablePath, boundSecretEnv)
      : null;
  client =
    transientSecretClient ??
    getCodexAppServerClient({ executablePath: codexExecutablePath });
  activeCodexTurnsByExecutable.set(
    providerAccountKey("codex", codexExecutablePath),
    (activeCodexTurnsByExecutable.get(providerAccountKey("codex", codexExecutablePath)) ?? 0) + 1,
  );
  let releaseResourceOwner = () => {};
  try {
    try {
      await client.ensureStarted();
      const resourcePid = client.getProcessId();
      if (resourcePid) releaseResourceOwner = retainResourceProcessOwner(resourcePid, args);
      // An API connection checks its saved key here instead of a Codex sign-in.
      const account = await readCodexTurnAccount(client.request.bind(client));
      if (!account.account && account.requiresOpenaiAuth) {
        const events = buildCodexTerminalFailureEvents({
          message: "Codex authentication failed. Run `codex login` and retry.",
        });
        events.forEach((event) => args.onEvent?.(event));
        return events;
      }
    } catch (error) {
      const events = buildCodexTerminalFailureEvents({
        message: error instanceof Error ? error.message : String(error),
      });
      events.forEach((event) => args.onEvent?.(event));
      return events;
    }

    // Managed requirements can rule out auto-review on a runtime that has it.
    // Auto then runs as it did before auto-review instead of failing the turn.
    // An unreadable answer leaves the request to the thread response check.
    if (runtimeOptions?.codexApprovalsReviewer === "auto_review") {
      const allowed = await client
        .request<unknown>("configRequirements/read", {}, { timeoutMs: CODEX_CONFIG_READ_TIMEOUT_MS })
        .then(codexRequirementsAllowAutoReview, () => true);
      if (!allowed) runtimeOptions = withoutCodexAutoReview(runtimeOptions, true);
    }

    let secondaryConfigOverrides: CodexConfigOverrides | undefined;
    if (secondaryReadOnly) {
      try {
        // The thread cwd matters: project config layers between it and the repo
        // root decide which MCP servers actually exist for this thread.
        secondaryConfigOverrides = await resolveCodexSecondaryConfigOverrides(
          client.request.bind(client),
          runtimeCwd,
        );
      } catch {
        const events: BridgeEvent[] = [
          {
            type: "error",
            message:
              "Codex secondary execution could not establish MCP isolation.",
            recoverable: false,
          },
          { type: "done", stop_reason: "runtime_failure" },
        ];
        events.forEach((event) => args.onEvent?.(event));
        return events;
      }
    }

    const nativeBrowserPluginEnabled =
      await resolveCodexNativeBrowserPluginEnabled({
        requested: providerBrowserRequested && runtimeOptions?.providerBrowserBackend !== "browse",
        cwd: runtimeCwd,
        request: client.request.bind(client),
      });

    const secretShellOverrides = buildSecretShellOverrides(boundSecretEnv);
    const boundSecretFingerprint = buildBoundSecretFingerprint(boundSecretEnv);
    const nativeSlashCommandTurn = Boolean(
      args.conversation &&
      getProviderNativeSlashCommandInput(args.conversation),
    );
    const staveLocalMcpManifest =
      secondaryReadOnly || nativeSlashCommandTurn
        ? null
        : await readStaveLocalMcpManifest();
    const sharedMcp = secondaryReadOnly
      ? undefined
      : await buildCodexSharedMcpSessionConfig({
          entries: await loadSharedMcpRegistry(),
          cwd: runtimeCwd,
          client,
        });
    // A shared MCP entry already named or launching browse stays the only one.
    const browseOverrides = await resolveBrowseCodexOverrides({
      requested: providerBrowserRequested, backend: runtimeOptions?.providerBrowserBackend, cwd: runtimeCwd,
      request: client.request.bind(client), sharedServers: sharedMcp?.overrides.mcp_servers,
    });
    const mergedConfigOverrides = await mergeCodexTurnConfigOverrides({
      base: {
        ...(secondaryConfigOverrides ?? {}),
        ...sharedMcp?.overrides,
        ...browseOverrides,
        ...buildCodexNativeBrowserTurnConfigOverrides({
          requested: providerBrowserRequested && runtimeOptions?.providerBrowserBackend !== "browse",
          userEnabled: nativeBrowserPluginEnabled,
        }),
        ...(toolsDisabled ? CODEX_TOOLLESS_CONFIG_OVERRIDES : {}),
      },
      secretShellOverrides,
      staveLocalMcpManifest,
      turnGrants: args.staveTurnGrants,
      secondaryReadOnly,
      unattendedAutomationAuthorizationToken:
        args.unattendedAutomation?.authorizationToken,
    });

    // Lens and account MCP guidance feed the thread’s instruction profile.
    const hasEmbeddedStaveLocalMcp = staveLocalMcpManifest !== null;
    const hasStaveLensTools = await hasStaveLensToolsForCodex(hasEmbeddedStaveLocalMcp);
    const mcpDelegationPrompt = hasEmbeddedStaveLocalMcp && !toolsDisabled && args.staveTurnGrants
      ? await codexMcpManagement.delegationPrompt(client, runtimeCwd) : null;

    const requestedModel = runtimeOptions?.model;
    const structuredContext = !secondaryReadOnly && client.structuredContextSupported;
    let resolvedModel: string | undefined;
    let fallbackModel: string | undefined;
    let threadId: string;
    let resumedThreadId: string | null;
    let releaseThread: () => void;
    let instructionRefresh: string | null;
    let commitInstructionRefresh: (structured: boolean) => void;
    let threadApprovalsReviewer: unknown;
    let autoReviewRejected: true | undefined;
    try {
      ({
        threadId,
        resumedThreadId,
        releaseThread,
        instructionRefresh,
        commitInstructionRefresh,
        resolvedModel,
        fallbackModel,
        approvalsReviewer: threadApprovalsReviewer,
        autoReviewRejected,
      } =
        await ensureCodexThread({
          client,
          input: args.prompt,
          executablePath: codexExecutablePath,
          taskId: args.taskId,
          cwd: runtimeCwd,
          conversation: args.conversation,
          structuredContext,
          runtimeOptions,
          ephemeral: secondaryReadOnly,
          ...(args.freshSession ? { fresh: true } : {}),
          configOverrides: mergedConfigOverrides,
          sharedMcpEntryIds: sharedMcp?.selection.selected.map(({ id }) => id),
          boundSecretFingerprint,
          secondaryReadOnly,
          hasStaveLocalMcp: hasStaveLensTools, mcpDelegationPrompt,
          turnGrants: args.staveTurnGrants,
        }));
    } catch (error) {
      const events = buildCodexTerminalFailureEvents({
        message: error instanceof Error ? error.message : String(error),
      });
      events.forEach((event) => args.onEvent?.(event));
      return events;
    }
    recordSharedMcpSession("codex", sharedMcp?.selection);
    if (fallbackModel) {
      runtimeOptions = {
        ...runtimeOptions,
        model: resolvedModel?.trim() || fallbackModel,
      };
    }
    // Codex reports the reviewer it actually applied (account or plan limits
    // can leave it at `user`). On-request with a person as the reviewer would
    // ask for every escalation, so this turn runs as Auto did before, as it
    // does when App Server refused auto-review (`ensureCodexThread` retried).
    if (autoReviewRejected) rememberCodexAutoReviewRejected(codexExecutablePath);
    if (
      runtimeOptions?.codexApprovalsReviewer === "auto_review" &&
      (autoReviewRejected || !isCodexAutoReviewInEffect(threadApprovalsReviewer))
    ) {
      runtimeOptions = withoutCodexAutoReview(runtimeOptions, true);
    }

    // A model the runtime lists can still be refused to this account once the
    // turn runs; that turn reruns once on the predecessor (see the module).
    const turnModelRetry = createCodexTurnModelRetry({
      model: runtimeOptions?.model,
      connectionModels: currentCodexConnectionModels(),
      enabled: !fallbackModel,
    });
    try {
      const eventCollector = createBoundedBridgeEventCollector({
        maxBytes: CODEX_APP_SERVER_COLLECTED_EVENTS_MAX_BYTES,
        reserveTailBytes: CODEX_APP_SERVER_OVERFLOW_TAIL_BYTES,
      });
      const events: BridgeEvent[] = eventCollector.events;
      let hasEmittedDone = false, awaitingQuestion = false;
      const toolTiming = createToolTimingRecorder(); // Observed tool start/end; every emitted event passes through it.
      // App Server 0.177.4 also records timestamps on the item itself, so a
      // completed-only notification can recover the original start.
      const observeToolTime = (method: string, params: Record<string, unknown>, child?: string) => {
        if (method !== "item/started" && method !== "item/completed") return;
        const item = params.item;
        if (!isRecord(item) || typeof item.id !== "string" || !item.id) return;
        switch (item.type) {
          case "commandExecution": case "mcpToolCall": case "fileChange": case "webSearch":
            break;
          case "collabToolCall": case "collabAgentToolCall": case "subAgentActivity": case "todo_list":
            if (child) return;
            break;
          default: return;
        }
        const id = child ? foreignToolUseId(child, item.id) : item.id;
        if (method === "item/started") toolTiming.observe(id, params.startedAtMs ?? item.startedAtMs);
        else toolTiming.observe(id, item.startedAtMs, params.completedAtMs ?? item.completedAtMs);
      };
      // Set once the prompt is built; usage events from then on carry it.
      let turnRequest: TurnRequestMeasurement | undefined;
      const emitBridgeEvent = (rawEvent: BridgeEvent) => {
        let event = withTurnRequestMeasurement(toolTiming.stamp(rawEvent), turnRequest);
        turnModelRetry.observe(event);
        if (event.type === "done") {
          if (awaitingQuestion) event = { ...event, stop_reason: RUN_QUESTION_WAIT_STOP_REASON };
          hasEmittedDone = true;
        }
        eventCollector.append(event);
        args.onEvent?.(event);
      };
      const emitBridgeEvents = (nextEvents: BridgeEvent[]) => {
        nextEvents.forEach(emitBridgeEvent);
      };
      const finalizeCollectedEvents = () => {
        if (eventCollector.overflowed) {
          for (const overflowEvent of CODEX_APP_SERVER_OVERFLOW_TAIL_EVENTS) {
            eventCollector.appendTail(overflowEvent);
          }
          if (!hasEmittedDone) {
            args.onEvent?.({ type: "done" });
          }
        } else if (
          !hasEmittedDone &&
          events[events.length - 1]?.type !== "done"
        ) {
          const doneEvent: BridgeEvent = { type: "done" };
          eventCollector.appendTail(doneEvent);
          args.onEvent?.(doneEvent);
        }
        return events;
      };

      const announceAutoReviewFallback = () => {
        const notice = takeCodexAutoReviewFallbackNotice({
          requested: requestedRuntimeOptions, effective: runtimeOptions,
          key: args.agentRunStage?.agentRunId ?? args.taskId,
        });
        if (notice) emitBridgeEvent(notice);
      };
      announceAutoReviewFallback();
      const modelResolution = createCodexModelResolutionTracker(requestedModel);
      emitBridgeEvents(
        modelResolution.resolve(
          resolvedModel ?? runtimeOptions?.model,
          undefined,
          fallbackModel ? "staveModelFallback" : undefined,
        ),
      );
      emitBridgeEvents(buildCodexThreadStartedEvents({ threadId }));
      const syncedGoalEvent = await readCodexGoalStatusEvent({
        client,
        threadId,
      });
      if (syncedGoalEvent) {
        emitBridgeEvent(syncedGoalEvent);
      }
      const turnInput = await prepareCodexImageAwareTurnInput({
        cwd: runtimeCwd,
        providerId: args.providerId,
        prompt: args.prompt,
        conversation: args.conversation,
        structuredContext,
        instructionRefresh,
        hostPromptInstructions: args.hostPromptInstructions,
        activeResumeSessionId: resumedThreadId,
        taskId: args.taskId,
        hasEmbeddedStaveLocalMcp,
        model: runtimeOptions?.model,
        request: (method, params) => client.request(method, params),
      });
      const providerPrompt = turnInput.prompt;
      turnRequest = measureTurnRequest({ resumed: Boolean(resumedThreadId), historyReplay: turnInput.historyReplay });

      const goalCommandEvents = await runCodexGoalSlashCommand({
        client,
        threadId,
        input: providerPrompt,
      });
      if (goalCommandEvents) {
        emitBridgeEvents(goalCommandEvents);
        return finalizeCollectedEvents();
      }

      const compactCommandEvents = await runCodexCompactSlashCommand({
        client,
        threadId,
        input: providerPrompt,
        cwd: runtimeCwd,
        registerAbort: args.registerAbort,
        onProgress: emitBridgeEvent,
      });
      if (compactCommandEvents) {
        emitBridgeEvents(compactCommandEvents);
        return finalizeCollectedEvents();
      }

      const diffTracker = await createTurnDiffTracker({ cwd: runtimeCwd });

      const toolOutputBuffers = new Map<string, string>();
      const toolOutputLastEmitAt = new Map<string, number>();
      const streamedAgentMessageIds = new Set<string>();
      const streamedReasoningIds = new Set<string>();
      const startedMcpToolCallIds = new Set<string>();
      // A command's `tool` event is announced at `item/started` so its streamed
      // `outputDelta` chunks have a work item to attach to. Without that opener
      // the turn-status reducer drops every partial result (it has no item to
      // update) and a long-running command stays invisible until it finishes —
      // exactly the window where "what is it doing" matters most.
      const startedCommandExecutionIds = new Set<string>();
      /** Same opener contract as commands, for Codex's file edits. */
      const startedFileChangeIds = new Set<string>();
      const workerActivity = createCodexWorkerActivityMapper({
        inputMaxBytes: CODEX_APP_SERVER_TOOL_OUTPUT_BUFFER_MAX_BYTES,
        outputMaxBytes: CODEX_APP_SERVER_FINAL_TOOL_OUTPUT_MAX_BYTES,
      });
      const pendingApprovalRequests = new Map<string, PendingApprovalRequest>();
      const pendingUserInputRequests = new Map<
        string,
        PendingUserInputRequest
      >();
      let latestUsage: {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens?: number;
      } | null = null;
      let lastUsageEmitAt = 0;
      let appServerTurnId = "";
      const turnNotificationGate = createCodexTurnNotificationGate<JsonRpcMessage>();
      const interruptedCleanup: { finish: ((safe: boolean) => void) | null } = { finish: null };
      let abortRequested = false;
      let completed = false;
      // A turn notification held before turn/start named the turn: one may be running.
      let turnSeenBeforeStart = false;
      let resolveTurnCompletion: (() => void) | null = null;
      let interruptFallbackHandle: ReturnType<typeof setTimeout> | null = null;
      let lastAppServerErrorMessage: string | null = null;
      /** A turn refused for its model, held while it reruns on `model`. */
      let refusedTurn: { message: JsonRpcMessage; model: string } | null = null;
      const takeRefusedTurn = () => {
        const refused = refusedTurn;
        refusedTurn = null;
        return refused;
      };
      let promptAccepted = false;
      const codexDebug =
        runtimeOptions?.debug ?? process.env.STAVE_CODEX_DEBUG === "1";
      const elicitationPauseController =
        createCodexAppServerElicitationPauseController({
          client,
          threadId,
          debug: codexDebug,
        });
      const newTurnWait = () => new Promise<void>((resolve) => {
        resolveTurnCompletion = resolve;
      });
      let waitForTurnCompletion = newTurnWait();
      const approvalReviews = createCodexApprovalReviewTracker(threadId);
      const mcpAppViews = createCodexMcpAppViewCapture({
        enabled: runtimeOptions?.mcpAppViews === true && !secondaryReadOnly,
        client, threadId, workspaceId: args.workspaceId ?? null, taskId: args.taskId ?? null,
        executablePath: codexExecutablePath, accountProfileId: currentProviderAccountId("codex"),
        emit: (event) => { if (!completed) emitBridgeEvent(event); },
      });

      // ── Approval / user-input auto-decline: symmetric with Claude's
      // `waitForClaudeToolDecision` timeout fallback. See
      // `CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS` for the rationale. ──
      const codexApprovalDecisionTimeoutMs =
        resolveCodexApprovalDecisionTimeoutMs({
          envValue: process.env.STAVE_CODEX_APPROVAL_TIMEOUT_MS,
        });
      const decisionDelivery = createCodexDecisionDelivery(client.respond.bind(client));
      const buildApprovalAutoDeclineTimeoutEvent = (args: {
        kind: "approval" | "user_input";
        toolName: string;
        requestId: string;
      }): BridgeEvent => {
        const seconds = Math.round(codexApprovalDecisionTimeoutMs / 1000);
        const label = args.kind === "user_input" ? "answer" : "approval";
        return {
          type: "error",
          message: `Stave did not receive an ${label} decision for ${args.toolName} (request ${args.requestId}) within ${seconds}s. The request was denied automatically so the turn could continue. If this happened while you were reviewing the request, the approval responder may have been lost — please report this with the devtools console logs.`,
          recoverable: true,
        };
      };
      /** Starts the request's auto-decline timer and returns when it fires, for the card. */
      const scheduleApprovalAutoDecline = (args: {
        requestId: string;
        toolName: string;
      }): string | undefined => {
        decisionDelivery.scheduleExpiry(args.requestId, codexApprovalDecisionTimeoutMs, () => {
          const pending = pendingApprovalRequests.get(args.requestId);
          if (!pending || completed) {
            return;
          }
          pendingApprovalRequests.delete(args.requestId);
          void client.respond(
            pending.serverRequestId,
            pending.responseKind === "elicitation"
              ? { action: "decline" }
              : { decision: "decline" },
          ).then(() => {
            if (completed || abortRequested) return;
            emitBridgeEvent(buildApprovalAutoDeclineTimeoutEvent({ kind: "approval", ...args }));
            emitBridgeEvent({ type: "approval_resolved", requestId: args.requestId, toolName: args.toolName,
              decision: "denied", source: "rule", reason: "timeout", decidedAt: new Date().toISOString() });
          }, interruptTurn).finally(() => elicitationPauseController.end(args.requestId));
        });
        return resolveApprovalExpiresAt({ timeoutMs: codexApprovalDecisionTimeoutMs });
      };
      const runStage = args.managedTask ? undefined : args.agentRunStage; // a managed run's controller answers; today's timeout stays
      const scheduleUserInputAutoDecline = (args: {
        event: Extract<BridgeEvent, { type: "user_input" }>;
      }) => {
        decisionDelivery.scheduleExpiry(args.event.requestId, codexApprovalDecisionTimeoutMs, () => {
          const pending = pendingUserInputRequests.get(args.event.requestId);
          if (!pending || completed) {
            return;
          }
          console.warn("[provider-runtime] Codex user-input request auto-declined after timeout",
            { threadId, requestId: args.event.requestId, timeoutMs: codexApprovalDecisionTimeoutMs });
          if (runStage) {
            // The entry stays pending: the turn's cleanup declines the server request, as for an aborted approval.
            emitBridgeEvent({ ...args.event, delivery: "async" });
            awaitingQuestion = true; interruptTurn();
            return;
          }
          pendingUserInputRequests.delete(args.event.requestId);
          void client
            .respond(
              pending.serverRequestId,
              pending.responseKind === "elicitation"
                ? { action: "decline" as const }
                : { answers: {} },
            )
            .then(() => {
              if (completed || abortRequested) return;
              emitBridgeEvent(buildApprovalAutoDeclineTimeoutEvent({ kind: "user_input", toolName: args.event.toolName, requestId: args.event.requestId }));
            }, interruptTurn)
            .finally(() => elicitationPauseController.end(args.event.requestId));
        });
      };

      const clearInterruptFallback = () => {
        if (interruptFallbackHandle == null) {
          return;
        }
        clearTimeout(interruptFallbackHandle);
        interruptFallbackHandle = null;
      };

      /** `rerun`: the turn reruns, so answers to its requests stay deliverable. */
      const finishTurnWait = (rerun = false) => {
        if (completed) {
          return;
        }
        completed = true;
        if (!rerun) decisionDelivery.interrupt();
        clearInterruptFallback();
        const resolve = resolveTurnCompletion;
        resolveTurnCompletion = null;
        resolve?.();
      };

      args.registerApprovalResponder?.(async ({ requestId, approved }) => {
        const result = await decisionDelivery.respond(requestId, pendingApprovalRequests, (pending) => {
          switch (pending.responseKind) {
            case "commandExecution":
            case "fileChange":
              return { decision: approved ? "accept" : "decline" };
            case "permissions":
              return { scope: "turn", permissions: approved ? {
                ...(pending.permissions?.network ? { network: pending.permissions.network } : {}),
                ...(pending.permissions?.fileSystem ? { fileSystem: pending.permissions.fileSystem } : {}),
              } : {} };
            case "elicitation":
              return { action: approved ? "accept" : "decline" };
            case "review":
              return { decision: approved ? "approved" : "denied" };
          }
        });
        if (result.ok) void elicitationPauseController.end(requestId);
        return result;
      });

      args.registerUserInputResponder?.(async ({ requestId, answers, denied }) => {
        // After the timeout saved the question, only the saved card takes the answer.
        if (awaitingQuestion) {
          return { ok: false, reason: "unknown-request", pendingRequestIds: [...pendingUserInputRequests.keys()] };
        }
        const result = await decisionDelivery.respond(requestId, pendingUserInputRequests, (pending) => {
          if (pending.responseKind === "tool") {
            return { answers: denied ? {} : Object.fromEntries(
              Object.entries(answers ?? {}).map(([key, value]) => [key, { answers: [value] }]),
            ) };
          }
          if (denied) return { action: "decline" };
          if (pending.elicitationMode === "url") return { action: "accept" };
          const content = Object.fromEntries((pending.elicitationFields ?? []).flatMap((field) => {
            const rawValue = answers?.[field.key];
            if (typeof rawValue !== "string") return [];
            const coerced = coerceElicitationAnswer({ rawValue, field });
            return coerced === undefined ? [] : [[field.key, coerced]];
          }));
          return { action: "accept", content };
        });
        if (result.ok) void elicitationPauseController.end(requestId);
        return result;
      });

      args.registerSteerResponder?.(async ({ text, clientMessageId }) => {
        if (!appServerTurnId || completed) {
          return {
            ok: false,
            reason: "turn-not-steerable",
            pendingRequestIds: [],
          };
        }
        try {
          const steerResponse = await client.request<{ turnId: string }>(
            "turn/steer",
            buildCodexTurnSteerParams({
              threadId,
              expectedTurnId: appServerTurnId,
              text,
              clientMessageId,
            }),
            { timeoutMs: CODEX_STEER_REQUEST_TIMEOUT_MS },
          );
          // CRITICAL: the steer response may carry a *new* turnId. The notification
          // filter (see the `client.subscribe` handler below) drops any message
          // whose `params.turnId` doesn't match `appServerTurnId`. If we don't
          // reassign it here, all subsequent streamed output for the rest of the
          // turn is silently dropped while the turn still visibly "completes".
          // Reassigning live also fixes abort-after-steer, since every
          // `turn/interrupt` call site reads `appServerTurnId` by reference.
          if (
            typeof steerResponse?.turnId === "string" &&
            steerResponse.turnId.length > 0
          ) {
            appServerTurnId = steerResponse.turnId;
          }
          return { ok: true };
        } catch (error) {
          console.warn("[codex-app-server-runtime] turn/steer rejected", {
            threadId,
            appServerTurnId,
            error: toErrorMessage(error),
          });
          return {
            ok: false,
            reason: "turn-not-steerable",
            pendingRequestIds: [],
          };
        }
      });

      const handleAppServerMessage = (message: JsonRpcMessage) => {
        if (codexDebug && shouldDebugCodexAppServerMessage(message)) {
          console.debug("[codex-app-server-runtime] raw lifecycle message", {
            activeThreadId: threadId,
            activeTurnId: appServerTurnId || null,
            message: summarizeCodexAppServerDebugMessage(message),
          });
        }
        if (completed) {
          return;
        }
        if (!message.method) {
          return;
        }

        if (Object.prototype.hasOwnProperty.call(message, "id")) {
          const requestParams = isRecord(message.params)
            ? message.params
            : null;
          const requestThreadId =
            typeof requestParams?.threadId === "string"
              ? requestParams.threadId
              : null;
          // Notifications are thread-filtered further down, but requests were
          // not: with the App Server client shared process-wide, a request raised
          // on another thread (an isolated Advisor thread, or another task's turn)
          // surfaced in *this* turn's UI and was answered on its behalf.
          if (
            requestThreadId &&
            threadId &&
            requestThreadId !== threadId &&
            !workerActivity.ownsChildThread(requestThreadId)
          ) {
            return;
          }
          const requestId = String(message.id);
          const secondaryDenial = secondaryReadOnly
            ? buildCodexSecondaryServerRequestDenial(message.method)
            : null;
          if (secondaryDenial) {
            void client
              .respond(message.id as JsonRpcId, secondaryDenial)
              .catch(() => {});
            emitBridgeEvent({
              type: "error",
              message:
                "Codex secondary execution requested an interactive or privileged operation.",
              recoverable: false,
            });
            return;
          }
          const params = (message.params ?? {}) as Record<string, unknown>;
          const presentation = mapCodexServerRequestPresentation({
            method: message.method,
            params,
            requestId,
          });
          const childRequestOwner = codexChildRequestOwner({ requestThreadId, threadId });
          const presentApproval = (approval: Extract<typeof presentation, { kind: "approval" }>) => {
            pendingApprovalRequests.set(requestId, { serverRequestId: message.id as JsonRpcId, ...approval.pending });
            void elicitationPauseController.begin(requestId);
            const expiresAt = scheduleApprovalAutoDecline({ requestId, toolName: approval.event.toolName });
            emitBridgeEvent({ ...approval.event, ...childRequestOwner, ...(expiresAt ? { expiresAt } : {}) });
          };
          if (
            message.method === "mcpServer/elicitation/request" &&
            presentation?.kind === "approval" &&
            shouldAutoApproveStaveLocalMcpElicitation({
              enabled:
                runtimeOptions?.codexAutoApproveStaveLocalMcpTools === true,
              params,
            })
          ) {
            // Stave's prompt-free tools are approved by a setting. If the
            // write fails while the turn is live, let the user answer.
            void client.respond(message.id as JsonRpcId, { action: "accept" }).then(() => {
              if (completed || abortRequested) return;
              emitBridgeEvent({ type: "approval_resolved", requestId, toolName: presentation.event.toolName,
                decision: "allowed", source: "rule", reason: "stave-tool", decidedAt: new Date().toISOString() });
            }, () => {
              if (!completed && !abortRequested) presentApproval(presentation);
            });
            return;
          }
          if (presentation?.kind === "approval") {
            presentApproval(presentation);
            return;
          }
          if (presentation?.kind === "user_input") {
            const scopedId = runQuestionRequestId(runStage, requestId, args.turnId);
            pendingUserInputRequests.set(scopedId, {
              serverRequestId: message.id as JsonRpcId,
              ...presentation.pending,
            });
            void elicitationPauseController.begin(scopedId);
            scheduleUserInputAutoDecline({ event: { ...presentation.event, requestId: scopedId, ...childRequestOwner } });
            emitBridgeEvent({ ...presentation.event, requestId: scopedId, ...childRequestOwner });
            return;
          }
          if (presentation?.kind === "unrenderable") {
            emitBridgeEvent(presentation.event);
            void client.respond(message.id as JsonRpcId, {
              action: "cancel",
            }).catch(() => {});
            return;
          }
          switch (message.method) {
            case "item/tool/call":
              emitBridgeEvent({
                type: "error",
                message: `${message.method} is not supported in Stave yet.`,
                recoverable: true,
              });
              void client.respond(message.id as JsonRpcId, {}).catch(() => {});
              return;
            case "account/chatgptAuthTokens/refresh": {
              const params = (message.params ??
                {}) as CodexChatgptAuthTokensRefreshParams;
              void refreshCodexChatgptAuthTokens({
                executablePath: codexExecutablePath,
                previousAccountId: params.previousAccountId,
              }).then(
                (response) => client.respond(message.id as JsonRpcId, response),
                (error) => {
                  const messageText = toCodexUserFacingErrorMessage({ message: toErrorMessage(error) });
                  emitBridgeEvent({ type: "error", message: messageText, recoverable: true });
                  return client.respondError(message.id as JsonRpcId, { code: -32000, message: messageText });
                },
              ).catch(() => {});
              return;
            }
            default:
              return;
          }
        }

        const params = (message.params ?? {}) as Record<string, unknown>;
        if (message.method === "thread/goal/updated") {
          const goal = normalizeCodexThreadGoal(params.goal);
          const eventThreadId =
            typeof params.threadId === "string"
              ? params.threadId
              : goal?.threadId;
          if (eventThreadId === threadId && goal) {
            emitBridgeEvent(buildCodexGoalStatusEvent(goal));
          }
          return;
        }
        if (message.method === "thread/goal/cleared") {
          const eventThreadId =
            typeof params.threadId === "string" ? params.threadId : "";
          if (eventThreadId === threadId) {
            emitBridgeEvent(buildCodexGoalStatusEvent(null));
          }
          return;
        }
        const eventThreadId =
          typeof params.threadId === "string" ? params.threadId : "";
        if (eventThreadId && eventThreadId !== threadId) {
          if (!appServerTurnId) return turnNotificationGate.holdForeign(message);
          const mapped = workerActivity.mapForeignNotification({
            method: message.method,
            threadId: eventThreadId,
            params,
          });
          if (mapped.events.length) observeToolTime(message.method, params, eventThreadId);
          emitBridgeEvents(mapped.events);
          return;
        }
        if (!turnNotificationGate.shouldDeliver(message, appServerTurnId)) {
          if (!appServerTurnId) turnSeenBeforeStart = true;
          return;
        }
        observeToolTime(message.method, params);
        switch (message.method) {
          case "item/autoApprovalReview/completed":
            return approvalReviews.emitCompleted(params, appServerTurnId, emitBridgeEvent, abortRequested);
          case "model/rerouted":
            if (eventThreadId === threadId) {
              emitBridgeEvents(modelResolution.noteReroute(params, appServerTurnId));
            }
            return;
          case "turn/plan/updated": // The lead's plan: worker threads were routed away above.
            emitBridgeEvents([mapCodexTurnPlanToTodoEvent(params)].filter((event) => event !== null));
            return;
          case "hook/started":
          case "hook/completed": {
            if (!codexCapabilities.hooks.lifecycleEvents) {
              return;
            }
            const hookEvent = mapCodexHookNotificationToBridgeEvent(params);
            if (hookEvent) {
              emitBridgeEvent(hookEvent);
            }
            return;
          }
          case "item/started": {
            const workerMapping = workerActivity.mapStarted(params.item);
            if (workerMapping.handled) {
              emitBridgeEvents(workerMapping.events);
              return;
            }
            const startedItem = params.item as
              { type?: string; id?: string; command?: string; cwd?: string; commandActions?: unknown } | undefined;
            const startedItemId =
              typeof startedItem?.id === "string" ? startedItem.id : "";
            if (startedItem?.type === "contextCompaction") {
              emitBridgeEvent({
                type: "system",
                content: "Compacting conversation context…",
              });
              return;
            }
            if (startedItem?.type === "commandExecution") {
              if (
                !startedItemId ||
                startedCommandExecutionIds.has(startedItemId)
              ) {
                return;
              }
              startedCommandExecutionIds.add(startedItemId);
              emitBridgeEvent({
                type: "tool",
                toolUseId: startedItemId,
                toolName: "bash",
                input: buildCodexCommandInput(startedItem),
                state: "input-available",
              });
              return;
            }
            if (startedItem?.type === "fileChange") {
              if (!startedItemId || startedFileChangeIds.has(startedItemId)) {
                return;
              }
              const openEvent = buildCodexFileChangeToolEvent({
                itemId: startedItemId,
                item: params.item as { changes?: Array<{ path?: string }> },
              });
              if (openEvent) {
                startedFileChangeIds.add(startedItemId);
                emitBridgeEvent(openEvent);
              }
              return;
            }
            const item = params.item as CodexMcpToolCallItem | undefined;
            if (item?.type !== "mcpToolCall") {
              return;
            }
            const itemId = typeof item.id === "string" ? item.id : "";
            if (!itemId || startedMcpToolCallIds.has(itemId)) {
              return;
            }
            startedMcpToolCallIds.add(itemId);
            emitBridgeEvent(
              buildCodexMcpToolCallInputEvent(item),
            );
            return;
          }
          case "item/agentMessage/delta": {
            const itemId =
              typeof params.itemId === "string" ? params.itemId : "";
            const delta = typeof params.delta === "string" ? params.delta : "";
            if (!delta) {
              return;
            }
            streamedAgentMessageIds.add(itemId);
            emitBridgeEvent({
              type: "text",
              text: delta,
              ...(itemId ? { segmentId: itemId } : {}),
            });
            return;
          }
          case "item/reasoning/textDelta": {
            const itemId =
              typeof params.itemId === "string" ? params.itemId : "";
            const delta = typeof params.delta === "string" ? params.delta : "";
            if (!delta) {
              return;
            }
            streamedReasoningIds.add(itemId);
            emitBridgeEvent({
              type: "thinking",
              text: delta,
              isStreaming: true,
            });
            return;
          }
          case "item/reasoning/summaryTextDelta": {
            const itemId =
              typeof params.itemId === "string" ? params.itemId : "";
            const delta = typeof params.delta === "string" ? params.delta : "";
            if (!delta) {
              return;
            }
            streamedReasoningIds.add(itemId);
            emitBridgeEvent({
              type: "thinking",
              text: delta,
              isStreaming: true,
            });
            return;
          }
          case "item/commandExecution/outputDelta": {
            const itemId =
              typeof params.itemId === "string" ? params.itemId : "";
            const delta = typeof params.delta === "string" ? params.delta : "";
            if (!itemId || !delta) {
              return;
            }
            const next = appendBoundedCodexBuffer({
              current: toolOutputBuffers.get(itemId) ?? "",
              chunk: delta,
              keep: "suffix",
              maxBytes: CODEX_APP_SERVER_TOOL_OUTPUT_BUFFER_MAX_BYTES,
            });
            toolOutputBuffers.set(itemId, next);
            const now = Date.now();
            const lastEmitAt = toolOutputLastEmitAt.get(itemId) ?? 0;
            if (
              now - lastEmitAt >=
              CODEX_APP_SERVER_PARTIAL_TOOL_EMIT_THROTTLE_MS
            ) {
              toolOutputLastEmitAt.set(itemId, now);
              emitBridgeEvent({
                type: "tool_result",
                tool_use_id: itemId,
                output: truncateCodexSnapshot({
                  value: next,
                  maxBytes: CODEX_APP_SERVER_PARTIAL_TOOL_OUTPUT_MAX_BYTES,
                }),
                isPartial: true,
              });
            }
            return;
          }
          case "item/mcpToolCall/progress": {
            const itemId =
              typeof params.itemId === "string" ? params.itemId : "";
            const progressMessage =
              typeof params.message === "string" ? params.message : "";
            if (!progressMessage) {
              return;
            }
            // `itemId` is a tool-use id, never an agent id. Only tag `agentId`
            // when this item actually spawned a child thread Codex named.
            const progressAgentId = itemId
              ? (workerActivity.agentIdForToolUseId(itemId) ?? "")
              : "";
            emitBridgeEvent({
              type: "subagent_progress",
              ...(itemId ? { toolUseId: itemId } : {}),
              content: progressMessage,
              ...(progressAgentId ? { agentId: progressAgentId } : {}),
            });
            return;
          }
          case "account/rateLimits/updated": {
            // Account-level push (no threadId/turnId). Recording it here lets
            // the status bar read fresh limits without an active
            // `account/rateLimits/read` while the user is working.
            recordCodexRateLimits({
              buckets: mapCodexRateLimitUpdates(params),
              source: "notification",
            });
            return;
          }
          case "thread/tokenUsage/updated": {
            const contextUsage = normalizeCodexContextUsage(params.tokenUsage);
            if (contextUsage) emitBridgeEvent(contextUsage);
            // The whole turn so far, not `last` (one model request).
            const normalizedUsage = client.tokenUsage.read(threadId, typeof params.turnId === "string" ? params.turnId : appServerTurnId);
            if (!normalizedUsage) {
              return;
            }
            latestUsage = normalizedUsage;
            // Replay overwrites the assistant message's usage fields rather than
            // accumulating them, so emitting the running total repeatedly is
            // safe and keeps the Usage metric live instead of blank until the
            // turn ends. Waiting for the first output token keeps a usage ping
            // from opening an assistant message before the model has said
            // anything; `turn/completed` still emits the authoritative total.
            const usageNow = Date.now();
            if (
              latestUsage.outputTokens > 0 &&
              usageNow - lastUsageEmitAt >=
                CODEX_APP_SERVER_USAGE_EMIT_THROTTLE_MS
            ) {
              lastUsageEmitAt = usageNow;
              emitBridgeEvent({ type: "usage", ...latestUsage });
            }
            return;
          }
          case "error": {
            const errorMessage =
              extractCodexAppServerErrorMessage(params) ??
              "Codex App Server error.";
            lastAppServerErrorMessage = errorMessage;
            if (params.willRetry !== true && turnModelRetry.holdsError(errorMessage)) return;
            if (params.willRetry === true) {
              emitBridgeEvent({ type: "provider_activity", activity: { kind: "retry" } });
            }
            emitBridgeEvent({
              type: "error",
              message: toCodexUserFacingErrorMessage({ message: errorMessage }),
              recoverable: true,
            });
            return;
          }
          case "item/completed": {
            const workerMapping = workerActivity.mapCompleted(params.item);
            if (workerMapping.handled) {
              emitBridgeEvents(workerMapping.events);
              return;
            }
            const item = params.item as
              { type?: string; id?: string } | undefined;
            if (!item?.type) {
              return;
            }
            const itemId = typeof item.id === "string" ? item.id : "";
            switch (item.type) {
              case "contextCompaction":
                emitBridgeEvent(
                  buildCodexCompactionCompletedEvent("auto", runtimeCwd),
                );
                return;
              case "agentMessage": {
                const question = mapCodexAsyncQuestions(item);
                // The item's text (same segment id) still flows below: it is the
                // turn's response for receipts and history; the trace hides it.
                if (question) emitBridgeEvent(question);
                const text =
                  typeof (item as { text?: unknown }).text === "string"
                    ? String((item as { text?: unknown }).text)
                    : "";
                if (!streamedAgentMessageIds.has(itemId) && text) {
                  emitBridgeEvent({
                    type: "text",
                    text: truncateCodexSnapshot({
                      value: text,
                      maxBytes: CODEX_APP_SERVER_MESSAGE_BUFFER_MAX_BYTES,
                    }),
                    ...(itemId ? { segmentId: itemId } : {}),
                  });
                }
                return;
              }
              case "plan": {
                // Stave never starts Codex in plan collaboration mode, so a
                // proposed-plan item is unexpected; keep its text visible as
                // an ordinary reply rather than dropping it.
                const text =
                  typeof (item as { text?: unknown }).text === "string"
                    ? String((item as { text?: unknown }).text)
                    : "";
                if (text.trim().length > 0) {
                  emitBridgeEvent({
                    type: "text",
                    text: truncateCodexSnapshot({
                      value: text,
                      maxBytes: CODEX_APP_SERVER_MESSAGE_BUFFER_MAX_BYTES,
                    }),
                    ...(itemId ? { segmentId: itemId } : {}),
                  });
                }
                return;
              }
              case "reasoning": {
                const reasoningItem = item as {
                  content?: string[];
                  summary?: string[];
                };
                if (!streamedReasoningIds.has(itemId)) {
                  const text = truncateCodexSnapshot({
                    value: [
                      ...(reasoningItem.summary ?? []),
                      ...(reasoningItem.content ?? []),
                    ].join("\n"),
                    maxBytes: CODEX_APP_SERVER_MESSAGE_BUFFER_MAX_BYTES,
                  });
                  if (text.trim().length > 0) {
                    emitBridgeEvent({
                      type: "thinking",
                      text,
                      isStreaming: false,
                    });
                    return;
                  }
                  return;
                }
                emitBridgeEvent({
                  type: "thinking",
                  text: "",
                  isStreaming: false,
                });
                return;
              }
              case "commandExecution": {
                const commandItem = item as {
                  command?: string;
                  cwd?: string;
                  commandActions?: unknown;
                  aggregatedOutput?: string | null;
                  status?: string;
                  exitCode?: number | null;
                };
                if (itemId) {
                  toolOutputLastEmitAt.delete(itemId);
                }
                const output = truncateCodexSnapshot({
                  value:
                    typeof commandItem.aggregatedOutput === "string"
                      ? commandItem.aggregatedOutput
                      : (toolOutputBuffers.get(itemId) ?? ""),
                  maxBytes: CODEX_APP_SERVER_FINAL_TOOL_OUTPUT_MAX_BYTES,
                });
                if (itemId) {
                  toolOutputBuffers.delete(itemId);
                }
                // `item/started` already opened this command (and its streamed
                // output has been landing against it), so only re-announce the
                // tool when the opener never arrived.
                const alreadyStarted = Boolean(
                  itemId && startedCommandExecutionIds.delete(itemId),
                );
                emitBridgeEvents([
                  ...(alreadyStarted
                    ? []
                    : [
                        {
                          type: "tool" as const,
                          ...(itemId ? { toolUseId: itemId } : {}),
                          toolName: "bash",
                          input: buildCodexCommandInput(commandItem),
                          state: "input-available" as const,
                        },
                      ]),
                  buildCodexCommandResult({ ...commandItem, id: itemId }, output),
                ]);
                return;
              }
              case "mcpToolCall": {
                const mcpItem = item as CodexMcpToolCallItem;
                const completedEvents: BridgeEvent[] = [];
                if (!itemId || !startedMcpToolCallIds.delete(itemId)) {
                  completedEvents.push(
                    buildCodexMcpToolCallInputEvent(mcpItem),
                  );
                }
                completedEvents.push({
                  type: "tool_result",
                  tool_use_id: itemId,
                  output: mcpItem.error?.message
                    ? `[error] ${mcpItem.error.message}`
                    : truncateCodexSnapshot({
                        value: toText(mcpItem.result ?? ""),
                        maxBytes: CODEX_APP_SERVER_FINAL_TOOL_OUTPUT_MAX_BYTES,
                      }),
                  ...(mcpItem.status === "failed" ? { isError: true } : {}),
                });
                emitBridgeEvents(completedEvents);
                mcpAppViews.observeCompleted(mcpItem, completedEvents.at(-1));
                return;
              }
              case "webSearch": {
                const query =
                  typeof (item as { query?: unknown }).query === "string"
                    ? String((item as { query?: unknown }).query)
                    : "";
                emitBridgeEvents([
                  {
                    type: "tool",
                    ...(itemId ? { toolUseId: itemId } : {}),
                    toolName: "web_search",
                    input: query,
                    state: "input-available",
                  },
                  {
                    type: "tool_result",
                    tool_use_id: itemId,
                    output: "",
                  },
                ]);
                return;
              }
              case "fileChange": {
                emitCodexFileChangeEvents({
                  itemId,
                  item: item as {
                    changes?: Array<{ path?: string }>;
                    status?: string;
                  },
                  alreadyStarted: Boolean(
                    itemId && startedFileChangeIds.delete(itemId),
                  ),
                  diffTracker,
                  emit: emitBridgeEvents,
                });
                return;
              }
              case "todo_list": {
                // Legacy todo_list items, as the TodoWrite event every to-do view reads.
                const todoItem = item as {
                  items?: Array<{ text?: string; completed?: boolean }>;
                };
                const todos = (todoItem.items ?? []).map((entry) => ({
                  content: entry.text ?? "",
                  status: entry.completed ? "completed" : "pending",
                }));
                emitBridgeEvent({
                  type: "tool",
                  ...(itemId ? { toolUseId: itemId } : {}),
                  toolName: "TodoWrite",
                  input: JSON.stringify({ todos }),
                  state: "output-available",
                });
                return;
              }
              default:
                return;
            }
          }
          case "turn/completed": {
            // A view still being captured lands before the turn's `done`.
            if (mcpAppViews.hasPending()) {
              void mcpAppViews.settle().then(() => handleAppServerMessage(message));
              return;
            }
            if (!appServerTurnId && typeof params.turnId === "string") {
              emitBridgeEvents(modelResolution.flush(params.turnId));
            }
            const turn = params.turn as
              | {
                  status?: string;
                  error?: { message?: string | null; codexErrorInfo?: unknown } | null;
                }
              | undefined;
            const rerunModel = turn?.status === "failed" && !abortRequested
              ? turnModelRetry.take(turn.error?.message ?? lastAppServerErrorMessage ?? "", turn.error?.codexErrorInfo)
              : undefined;
            if (rerunModel) {
              noteCodexModelRefused({ owner: client, model: runtimeOptions?.model });
              refusedTurn = { message, model: rerunModel };
              finishTurnWait(true);
              return;
            }
            if (turn?.status === "failed" && !abortRequested) {
              const [terminalError] = buildCodexTerminalFailureEvents({
                message:
                  turn.error?.message ??
                  lastAppServerErrorMessage ??
                  "Codex App Server turn failed.",
                stopReason: "failed",
              });
              emitBridgeEvent(terminalError);
            }
            if (latestUsage) {
              emitBridgeEvent({
                type: "usage",
                ...latestUsage,
              });
            }
            const stopReason = resolveCodexTurnCompletionStopReason({
              status: turn?.status,
              abortRequested,
              errorMessage: turn?.error?.message ?? lastAppServerErrorMessage,
              errorInfo: turn?.error?.codexErrorInfo,
            });
            emitBridgeEvent({
              type: "done",
              ...(stopReason ? { stop_reason: stopReason } : {}),
            });
            finishTurnWait();
            return;
          }
          default:
            return;
        }
      };
      const unsubscribe = client.subscribe(handleAppServerMessage);
      const orphanRequestAbortController = new AbortController();
      const orphanCleanup = createCodexOrphanTurnCleanup<JsonRpcMessage>({
        threadId,
        subscribe: (listener) => client.subscribe(listener),
        interrupt: (turnId) => client.request("turn/interrupt", { threadId, turnId },
          { signal: orphanRequestAbortController.signal }),
        graceMs: APP_SERVER_INTERRUPT_GRACE_MS,
      });
      // ── Process-death listener: resolve waitForTurnCompletion if the app
      // server exits unexpectedly so the turn never hangs forever. ──
      const unsubscribeProcessExit = client.onProcessExit((exitMessage) => {
        if (completed) {
          return;
        }
        console.warn(
          "[provider-runtime] Codex app-server process exited during turn",
          { threadId, appServerTurnId: appServerTurnId || null, exitMessage },
        );
        emitBridgeEvents(buildCodexProcessExitEvents({ message: exitMessage, abortRequested }));
        finishTurnWait();
      });

      // ── Register abort BEFORE turn/start so the user can cancel at any
      // point, including while the turn/start request is still in flight. ──
      const interruptTurn = () => {
        if (completed || abortRequested) return;
        abortRequested = true;
        decisionDelivery.interrupt();
        interruptedCleanup.finish ??= beginCodexInterruptedThreadCleanup(threadId);
        if (!appServerTurnId) {
          // turn/start hasn't resolved yet — no turnId to interrupt.
          // Resolve the wait so the Promise.race below exits.
          emitBridgeEvent({ type: "done", stop_reason: "user_abort" });
          finishTurnWait();
          return;
        }
        // Normal interrupt: we have a turnId.
        clearInterruptFallback();
        interruptFallbackHandle = setTimeout(() => {
          interruptFallbackHandle = null;
          if (completed) {
            return;
          }
          console.warn(
            "[provider-runtime] Codex app-server interrupt did not settle after 10 seconds",
            { threadId, appServerTurnId },
          );
          emitBridgeEvent({ type: "done", stop_reason: "user_abort" });
          finishTurnWait();
        }, APP_SERVER_INTERRUPT_GRACE_MS);
        void client
          .request("turn/interrupt", {
            threadId,
            turnId: appServerTurnId,
          }, { signal: orphanRequestAbortController.signal })
          .catch((error) => {
            if (orphanRequestAbortController.signal.aborted) return;
            console.warn(
              "[provider-runtime] Codex app-server interrupt request failed",
              {
                threadId,
                appServerTurnId,
                error: toErrorMessage(error),
              },
            );
          });
      };
      args.registerAbort?.(interruptTurn);
      try {
        if (abortRequested) {
          interruptedCleanup.finish?.(true);
          return finalizeCollectedEvents();
        }
        const gitRef = resolveGitHeadRef({ cwd: runtimeCwd });
        emitBridgeEvent({
          type: "system",
          content: "Checkpoint captured before Codex turn.",
          compactBoundary: {
            trigger: "turn_start",
            ...(gitRef ? { gitRef } : {}),
          },
        });

        // Race turn/start against waitForTurnCompletion so an abort (or
        // process death) during the request isn't blocked until the outer
        // 3-hour timeout.
        const startTurn = () => client.request<{ turn: { id: string } }>(
          "turn/start",
          buildCodexTurnStartParams({
            threadId,
            cwd: runtimeCwd,
            prompt: turnInput.turnPrompt,
            additionalContext: turnInput.additionalContext,
            runtimeOptions,
            nativeImageItems: turnInput.nativeImageItems,
          }),
          { signal: orphanRequestAbortController.signal },
        );
        // At most twice: a turn refused for its model reruns once on the
        // predecessor, after the refused turn leaves the thread.
        for (;;) {
          let turnStartPromise = startTurn();
          const raceTurnStart = () => Promise.race([
            turnStartPromise,
            waitForTurnCompletion.then(() => null as null),
          ]);

          // A turn/start refused for auto-review has not started a turn: retry
          // it once as Auto was before, like `ensureCodexThread` does. Any turn
          // notification first means a turn may be running; never send it twice.
          const turnResponse = await raceTurnStart().catch((error: unknown) => {
            const turnMayHaveStarted = completed || turnSeenBeforeStart;
            const retryOptions = turnMayHaveStarted ? null : codexAutoReviewRetryOptions(runtimeOptions, error);
            if (!retryOptions) throw error;
            runtimeOptions = retryOptions;
            turnStartPromise = startTurn();
            return raceTurnStart().then((response) => {
              if (response) {
                rememberCodexAutoReviewRejected(codexExecutablePath);
                announceAutoReviewFallback();
              }
              return response;
            });
          });

          // If waitForTurnCompletion won the race (abort or process death during
          // turn/start), clean up the orphaned turn/start and return.
          if (turnResponse == null || completed) {
            const safe = await orphanCleanup.settle(turnStartPromise);
            orphanRequestAbortController.abort();
            interruptedCleanup.finish?.(safe);
            return finalizeCollectedEvents();
          }

          appServerTurnId = turnResponse.turn.id;
          if (turnInput.instructionRefreshTransport) commitInstructionRefresh(turnInput.instructionRefreshTransport === "structured");
          emitBridgeEvents(modelResolution.flush(appServerTurnId));
          if (!promptAccepted) { promptAccepted = true; turnInput.commitRetrievedContextDedup(); args.onPromptAccepted?.(); } // The host records the subagent answers this prompt carries; a rerun carries the same prompt.
          emitBridgeEvent({
            type: "provider_turn",
            providerId: "codex",
            nativeSessionId: threadId,
            nativeTurnId: appServerTurnId,
          });
          // Once per started turn: the approvals Codex accepted it with, for its provenance and the run's contract.
          const appliedApprovals = buildCodexApprovalsAppliedEvent({ requested: requestedRuntimeOptions, effective: runtimeOptions });
          if (appliedApprovals) emitBridgeEvent(appliedApprovals);
          if (codexCapabilities.history.forkBoundary === "turn") {
            emitBridgeEvent({
              type: "history_boundary",
              providerId: "codex",
              boundaryKind: "turn",
              nativeId: appServerTurnId,
              targetRole: "assistant",
            });
          }
          turnNotificationGate.takePending(appServerTurnId).forEach(handleAppServerMessage);
          if (codexDebug) {
            console.debug("[codex-app-server-runtime] turn/start acknowledged", {
              threadId,
              turnId: appServerTurnId,
            });
          }

          // If the user pressed stop while turn/start was in flight, we now have
          // a turnId and can send a proper interrupt.
          if (abortRequested) {
            clearInterruptFallback();
            interruptFallbackHandle = setTimeout(() => {
              interruptFallbackHandle = null;
              if (completed) {
                return;
              }
              emitBridgeEvent({ type: "done", stop_reason: "user_abort" });
              finishTurnWait();
            }, APP_SERVER_INTERRUPT_GRACE_MS);
            void client
              .request("turn/interrupt", {
                threadId,
                turnId: appServerTurnId,
              }, { signal: orphanRequestAbortController.signal })
              .catch(() => {});
          }

          await waitForTurnCompletion;
          const refused = takeRefusedTurn();
          if (!refused) break;
          const refusedTurnId = appServerTurnId;
          waitForTurnCompletion = newTurnWait();
          appServerTurnId = "";
          completed = false;
          const dropped = await dropCodexTurn({
            request: <T>(method: string, params: unknown) => client.request<T>(method, params),
            threadId,
            turnId: refusedTurnId,
          });
          if (completed || !dropped) {
            // Stopped meanwhile, or the refused turn could not leave the thread:
            // report the refusal as the turn's outcome instead of rerunning.
            appServerTurnId = refusedTurnId;
            if (!completed) handleAppServerMessage(refused.message);
            break;
          }
          turnSeenBeforeStart = false;
          lastAppServerErrorMessage = null;
          latestUsage = null;
          turnNotificationGate.clear();
          runtimeOptions = { ...runtimeOptions, model: refused.model };
          emitBridgeEvents(modelResolution.resolve(refused.model, undefined, "staveModelFallback"));
        }

        return finalizeCollectedEvents();
      } catch (error) {
        // Distinguish abort from real failures (symmetric with claude-sdk-runtime).
        const isAbort =
          (error instanceof Error && error.name === "AbortError") ||
          (error instanceof Error && /aborted|cancel/i.test(error.message));
        if (isAbort) {
          console.info("[provider-runtime] Codex app-server turn aborted", {
            threadId,
            appServerTurnId,
          });
          emitBridgeEvent({ type: "done", stop_reason: "user_abort" });
          return finalizeCollectedEvents();
        }
        const [errorEvent] = buildCodexTerminalFailureEvents({
          message: error instanceof Error ? error.message : String(error),
        });
        emitBridgeEvent(errorEvent);
        emitBridgeEvent({ type: "done", stop_reason: "runtime_failure" });
        return finalizeCollectedEvents();
      } finally {
        decisionDelivery.interrupt();
        orphanRequestAbortController.abort();
        clearInterruptFallback();
        unsubscribeProcessExit();
        // Reject any pending approval/input requests so the Codex app-server
        // doesn't hang waiting for a response that will never arrive.
        for (const [id, pending] of pendingApprovalRequests) {
          decisionDelivery.clearDeadline(id);
          if (decisionDelivery.isAnswering(id)) continue;
          const declinePayload =
            pending.responseKind === "elicitation"
              ? { action: "decline" as const }
              : { decision: "decline" as const };
          void client
            .respond(pending.serverRequestId, declinePayload)
            .catch(() => {});
          pendingApprovalRequests.delete(id);
        }
        for (const [id, pending] of pendingUserInputRequests) {
          decisionDelivery.clearDeadline(id);
          if (decisionDelivery.isAnswering(id)) continue;
          const declinePayload =
            pending.responseKind === "elicitation"
              ? { action: "decline" as const }
              : { answers: {} };
          void client
            .respond(pending.serverRequestId, declinePayload)
            .catch(() => {});
          pendingUserInputRequests.delete(id);
        }
        await elicitationPauseController.endAll();
        interruptedCleanup.finish?.(!abortRequested || orphanCleanup.hasCompleted(appServerTurnId));
        orphanCleanup.dispose();
        turnNotificationGate.clear();
        unsubscribe();
      }
    } finally {
      releaseThread();
      await deleteCodexSecondaryThread({
        enabled: secondaryReadOnly,
        threadId,
        request: client.request.bind(client),
      });
    }
  } finally {
    releaseResourceOwner();
    finishCodexTurn(codexExecutablePath, transientSecretClient);
  }
}
