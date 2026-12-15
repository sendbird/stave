import { resolveTurnModelInfo } from "../../src/lib/providers/turn-model-info";
import { describeNativeProviderAvailability } from "./provider-availability";
import { providerAccountEventMapper } from "../provider-accounts/events";
import { currentProviderAccountId, withProviderAccountScope, providerAccountKey, providerAccountKeyMatchesTask } from "../provider-accounts/runtime-scope";
import { workspaceExecutionGate } from "../shared/workspace-execution-gate";
import { delegatedReplyRuntimeOptions } from "../../src/lib/agent-runs/delegated-run";
import {
  cleanupClaudeMcpOauthFlows,
  cleanupClaudeTask,
  getClaudeCommandCatalog,
  streamClaudeWithSdk,
} from "./claude-sdk-runtime";
import {
  cleanupCodexAppServerTask,
  disposeAllCodexAppServerClients,
  streamCodexWithAppServer,
} from "./codex-app-server-runtime";
import {
  describeCursorAvailability,
  streamCursorWithAcp,
} from "./cursor/cursor-acp-profile";
import {
  describeKiroAvailability,
  streamKiroWithAcp,
} from "./kiro/kiro-acp-profile";
import {
  describeOpenCodeAvailability,
  streamOpenCodeWithAcp,
} from "./opencode/opencode-acp-profile";
import {
  appendBoundedBridgeEvent,
  dropBufferedBridgeEvents,
} from "./provider-buffering";
import { getProviderConnectedToolStatus } from "./connected-tool-status";
import type { ProviderLiveTurns } from "../../src/lib/providers/live-turns";
import type {
  BridgeEvent,
  ProviderResponderResult,
  ProviderPromptAcceptance,
  ProviderRuntime,
  StreamTurnArgs,
} from "./types";
import { getProviderNativeSlashCommandInput } from "../../src/lib/providers/provider-request-translators";
import { SUBAGENT_RESULTS_SOURCE_ID } from "../../src/lib/providers/transport-bounds";
import {
  getCodexSlashCommandCatalogDetail,
  listCodexSlashCommands,
} from "../../src/lib/providers/codex-command-catalog";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  createEmptyProviderRuntimeCapabilities,
} from "../../src/lib/providers/runtime-capabilities";
import {
  PROVIDER_STEER_ACK_TIMEOUT_MS,
  waitForSteerDelivery,
} from "../../src/lib/providers/steer-delivery";
import { registerAgentRunGrant } from "./agent-run-grants";
import { isToolsDisabledTurn, TOOLLESS_TURN_UNSUPPORTED_MESSAGE } from "./toolless-turn";
import { ensureWorkspaceScratch } from "../main/utils/workspace-scratch";
import { createProviderApprovalRouter } from "./provider-approval-router";
import {
  createProviderTurnLifecycle,
  type ProviderTurnLifecycleSnapshot,
} from "./provider-turn-lifecycle";
import { DEFAULT_PROVIDER_TIMEOUT_MS } from "../../src/lib/providers/runtime-option-contract";
import type { TaskAgentTurn } from "./task-agent-turn";
import { registerCallerGrant } from "./caller-grants";
import { applyTurnPolicy } from "./turn-policy-entry";

const sdkTurnTimeoutMs = Number(
  process.env.STAVE_PROVIDER_TIMEOUT_MS ?? DEFAULT_PROVIDER_TIMEOUT_MS,
);
const COMPLETED_STREAM_TTL_MS = 60 * 1000;
const ACTIVE_STREAM_RETAINED_BYTES_MAX = 512 * 1024;
const DEFAULT_PROVIDER_TASK_KEY = "default";
/**
 * A resumed Codex thread keeps the Local MCP connection and tool catalog it
 * started with, so a changed grant key starts a fresh thread. The agent run key
 * is therefore stable per task, and later turns keep
 * sending it with no active grant behind it.
 */
const codexAgentRunChannelKeyByTask = new Map<string, string>();

function getProviderTaskKey(taskId?: string) {
  return providerAccountKey("codex", taskId?.trim() || DEFAULT_PROVIDER_TASK_KEY);
}

function getOrCreateCodexAgentRunChannelKey(taskId: string) {
  const taskKey = getProviderTaskKey(taskId);
  const existing = codexAgentRunChannelKeyByTask.get(taskKey);
  if (existing) return existing;
  const agentRunKey = randomUUID();
  codexAgentRunChannelKeyByTask.set(taskKey, agentRunKey);
  return agentRunKey;
}

type TurnTimeoutController = {
  promise: Promise<null>;
  /**
   * Suspend the turn clock while the UI waits on one user decision. Pass the
   * decision's `requestId` as `key`: pauses are tracked per decision, so a
   * re-emitted approval can't leave a phantom pause behind and an unrelated
   * signal can't release a decision that is still waiting. Keyless calls get an
   * anonymous per-call pause (legacy refcount behaviour).
   */
  pauseForDecision: (args?: { key?: string }) => void;
  resumeAfterDecision: (args?: { key?: string }) => void;
  /** Release every outstanding decision pause (terminal stream signals). */
  resumeAllDecisions: () => void;
  /** Suspend the clock for a named runtime phase (e.g. an advisor consult). */
  pausePhase: (args: { phase: string }) => void;
  resumePhase: (args: { phase: string }) => void;
  dispose: () => void;
  readonly timedOut: boolean;
  /** Diagnostics: which decision pauses are still outstanding. */
  readonly pausedDecisionKeys: string[];
};

const ANONYMOUS_DECISION_PAUSE_PREFIX = "anonymous:";

type ActiveRuntimeSession = {
  turnId: string;
  providerId: StreamTurnArgs["providerId"];
  taskId?: string;
  streamId?: string;
  abort?: () => void;
  respondApproval?: (args: {
    requestId: string;
    approved: boolean;
    reason?: string;
    scope?: "once" | "always";
  }) => ProviderResponderResult | Promise<ProviderResponderResult>;
  respondUserInput?: (args: {
    requestId: string;
    answers?: Record<string, string>;
    denied?: boolean;
  }) => ProviderResponderResult | Promise<ProviderResponderResult>;
  steer?: (args: {
    text: string;
    clientMessageId?: string;
  }) => Promise<ProviderResponderResult>;
  timeoutController?: TurnTimeoutController;
};

const activeSessions = new Map<string, ActiveRuntimeSession>();
type ActiveStreamSession = {
  events: BridgeEvent[];
  done: boolean;
  updatedAt: number;
  baseCursor: number;
  retainedBytes: number;
};

const activeStreams = new Map<string, ActiveStreamSession>();
let completedStreamExpiryTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Tracks in-flight turn promises so `shutdown()` can await their completion
 * before the caller closes the persistence layer.  Without this, abort is
 * fire-and-forget and the `.finally()` → `onDone()` callback races with
 * SQLite being closed → "database connection is not open".
 */
const activeTurnPromises = new Map<string, Promise<void>>();
let lastCompletedLifecycleSnapshot: ProviderTurnLifecycleSnapshot | null = null;

const liveTurnListeners = new Set<() => void>();

/** Called after a turn starts or ends, or starts or stops waiting on a user decision. */
export function onProviderLiveTurnsChanged(listener: () => void) {
  liveTurnListeners.add(listener);
  return () => { liveTurnListeners.delete(listener); };
}

function notifyLiveTurnsChanged() {
  for (const listener of liveTurnListeners) listener();
}

export function getProviderRuntimeLifecycleSnapshot() {
  return {
    activeSessionCount: activeSessions.size,
    activeStreamCount: activeStreams.size,
    activeTurnPromiseCount: activeTurnPromises.size,
    lastCompleted: lastCompletedLifecycleSnapshot,
  };
}
function upsertActiveSession(args: {
  turnId: string;
  providerId: StreamTurnArgs["providerId"];
  taskId?: string;
  streamId?: string;
  abort?: () => void;
  respondApproval?: ActiveRuntimeSession["respondApproval"];
  respondUserInput?: ActiveRuntimeSession["respondUserInput"];
  steer?: ActiveRuntimeSession["steer"];
  timeoutController?: TurnTimeoutController;
}) {
  const current = activeSessions.get(args.turnId);
  if (!current) queueMicrotask(notifyLiveTurnsChanged);
  activeSessions.set(args.turnId, {
    turnId: args.turnId,
    providerId: args.providerId,
    taskId: args.taskId ?? current?.taskId,
    streamId: args.streamId ?? current?.streamId,
    abort: args.abort ?? current?.abort,
    respondApproval: args.respondApproval ?? current?.respondApproval,
    respondUserInput: args.respondUserInput ?? current?.respondUserInput,
    steer: args.steer ?? current?.steer,
    timeoutController: args.timeoutController ?? current?.timeoutController,
  });
}

function toClaudeErrorEvents(args: { message: string }): BridgeEvent[] {
  return [
    { type: "error", message: args.message, recoverable: true },
    { type: "done", stop_reason: "runtime_failure" },
  ];
}

function toCodexErrorEvents(args: { message: string }): BridgeEvent[] {
  return [
    { type: "error", message: args.message, recoverable: true },
    { type: "done", stop_reason: "runtime_failure" },
  ];
}

function toInteractiveAcpErrorEvents(args: { message: string }): BridgeEvent[] {
  return [
    { type: "error", message: args.message, recoverable: true },
    { type: "done", stop_reason: "runtime_failure" },
  ];
}

function abortActive(args: { turnId: string }) {
  const session = activeSessions.get(args.turnId);
  const aborter = session?.abort;
  if (!aborter) {
    return false;
  }
  aborter();
  if (activeSessions.delete(args.turnId)) notifyLiveTurnsChanged();
  return true;
}

function clearActiveTurnState(args: { turnId: string }) {
  if (activeSessions.delete(args.turnId)) notifyLiveTurnsChanged();
}

/** When this host process booted; turns created earlier died with the previous host. */
const HOST_PROCESS_STARTED_AT = Math.floor(performance.timeOrigin);

/**
 * Every turn this host still runs, including an aborted one that is still
 * settling. `awaitingUser` marks a turn held on an approval or a blocking question.
 */
function listLiveTurns() {
  const turns: ProviderLiveTurns["turns"] = summarizeActiveTurns()
    .map(({ turnId, providerId, taskId, awaitingUser }) => ({ turnId, providerId, ...(taskId ? { taskId } : {}), ...(awaitingUser ? { awaitingUser } : {}) }));
  for (const turnId of activeTurnPromises.keys()) {
    if (!activeSessions.has(turnId)) turns.push({ turnId, providerId: "unknown" });
  }
  return { ok: true as const, hostStartedAt: HOST_PROCESS_STARTED_AT, turns };
}

function summarizeActiveTurns() {
  return Array.from(activeSessions.values()).map((session) => ({
    turnId: session.turnId,
    providerId: session.providerId,
    taskId: session.taskId,
    awaitingUser: session.timeoutController?.pausedDecisionKeys.length ? true as const : undefined,
  }));
}

/**
 * Inject a bridge warning into the active stream for a given turn, if any is
 * open. The UI picks these up via the same channel as runtime errors, so the
 * renderer can surface a toast/log entry instead of silently ignoring a failed
 * IPC response. Safe to call when no stream exists — it simply no-ops.
 */
function emitBridgeWarningForTurn(args: { turnId: string; message: string }) {
  const streamId = activeSessions.get(args.turnId)?.streamId;
  if (!streamId) {
    return;
  }
  const session = activeStreams.get(streamId);
  if (!session) {
    return;
  }
  appendStreamEvent(session, {
    type: "error",
    message: args.message,
    recoverable: true,
  });
  session.updatedAt = Date.now();
}

type ResponderKind = "approval" | "user-input" | "steer";

let decisionAnsweredListener: ((args: { turnId: string; requestId: string; at: string }) => void) | null = null;
/**
 * Told when Stave delivered the user's answer to an approval or question, so
 * the turn's record can tell time spent waiting on the user from a stall.
 */
export function setProviderDecisionAnsweredListener(listener: typeof decisionAnsweredListener) {
  decisionAnsweredListener = listener;
}

function describeResponderKind(kind: ResponderKind) {
  if (kind === "approval") {
    return "approval";
  }
  if (kind === "steer") {
    return "steer";
  }
  return "user-input";
}

function describeResponderSuccessLabel(kind: ResponderKind) {
  if (kind === "approval") {
    return "Approval";
  }
  if (kind === "steer") {
    return "Steer";
  }
  return "User-input";
}

/**
 * Shared delivery path for `respondApproval` / `respondUserInput`.
 *
 * Why the indirection:
 * - Both responders share the same miss paths (no active session / responder
 *   rejected with unknown-request), and both need to surface a bridge warning
 *   so the renderer can react even though the direct IPC `ok:false` response
 *   is often unhandled by hot UI surfaces.
 * - Capturing pending request IDs and active turn IDs in the error message
 *   turns an opaque "didn't land" into a diagnosable "we expected X, got Y".
 */
async function deliverResponderResult<
  Responder extends (
    ...args: never[]
  ) => ProviderResponderResult | Promise<ProviderResponderResult>,
>(args: {
  kind: ResponderKind;
  turnId: string;
  requestId: string;
  selectResponder: (session: ActiveRuntimeSession) => Responder | undefined;
  invoke: (
    responder: NoInfer<Responder>,
  ) => ProviderResponderResult | Promise<ProviderResponderResult>;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  message: string;
  timedOut?: boolean;
  reason?: import("../../src/lib/providers/provider.types").ProviderDecisionFailureReason;
  /**
   * The provider can no longer answer this request: the turn has no live
   * session, or its runtime no longer knows the request id. Unset for a
   * timeout, where the provider may still accept the answer.
   */
  unanswerable?: true;
}> {
  const label = describeResponderKind(args.kind);
  const successLabel = describeResponderSuccessLabel(args.kind);
  const session = activeSessions.get(args.turnId);
  const responder = session ? args.selectResponder(session) : undefined;
  if (!session || !responder) {
    const activeTurns = summarizeActiveTurns();
    const activeTurnIds = activeTurns.map((entry) => entry.turnId);
    const message =
      `No active ${label} responder for turn ${args.turnId}. ` +
      `requestId=${args.requestId}. activeTurnIds=[${activeTurnIds.join(", ")}]`;
    // Try to surface the warning onto an adjacent live stream for the same
    // taskId even though the turn itself is gone — best-effort only.
    for (const entry of activeTurns) {
      emitBridgeWarningForTurn({ turnId: entry.turnId, message });
    }
    return {
      ok: false,
      message,
      ...(args.kind === "steer" ? {} : { reason: "request-interrupted" as const }),
      unanswerable: true,
    };
  }

  const response = Promise.resolve().then(() => args.invoke(responder));
  const delivery =
    args.timeoutMs === undefined
      ? ({ status: "resolved", value: await response } as const)
      : await waitForSteerDelivery({
          response,
          timeoutMs: args.timeoutMs,
        });
  if (delivery.status === "timed-out") {
    const message =
      `${successLabel} delivery acknowledgement timed out after ` +
      `${Math.round(args.timeoutMs! / 1_000)}s for turn ${args.turnId}. ` +
      `requestId=${args.requestId}. The provider may still accept it; wait for the current response before retrying or queueing.`;
    emitBridgeWarningForTurn({ turnId: args.turnId, message });
    return { ok: false, message, timedOut: true };
  }

  const result = delivery.value;
  if (result.ok) {
    // The user has made their decision — resume the turn-level timeout so
    // the provider's generation budget resumes from the full allowance.
    // Keyed by `requestId` so this releases exactly the decision that was just
    // answered: steering is additive (it answers no pending decision) and its
    // own request id is never in the paused set, so it stays a no-op.
    session.timeoutController?.resumeAfterDecision({ key: args.requestId });
    if (args.kind !== "steer") {
      try {
        decisionAnsweredListener?.({ turnId: args.turnId, requestId: args.requestId, at: new Date().toISOString() });
      } catch (error) {
        console.warn("[provider-runtime] could not note an answered decision", error);
      }
    }
    return {
      ok: true,
      message: `${successLabel} response delivered to turn ${args.turnId}. requestId=${args.requestId}`,
    };
  }

  const pendingIds = result.pendingRequestIds.join(", ");
  const rejectionDetails = {
    "turn-not-steerable": "turn not steerable",
    "unknown-request": "unknown request",
    "already-answering": "request is already being answered",
    "already-answered": "request was already answered",
    "request-interrupted": "request was interrupted",
    "write-failed": "transport write failed",
  } as const;
  const message =
    `${successLabel} responder rejected (${rejectionDetails[result.reason]}) for turn ${args.turnId}. ` +
    `requestId=${args.requestId}. pendingRequestIds=[${pendingIds}]`;
  if (result.reason !== "already-answered" && result.reason !== "already-answering") {
    emitBridgeWarningForTurn({ turnId: args.turnId, message });
  }
  return {
    ok: false,
    message,
    ...(result.reason === "turn-not-steerable" ? {} : { reason: result.reason }),
    ...(result.reason === "unknown-request" || result.reason === "request-interrupted"
      ? { unanswerable: true as const }
      : {}),
  };
}

function pruneExpiredStreams(now = Date.now()) {
  if (completedStreamExpiryTimer) clearTimeout(completedStreamExpiryTimer);
  completedStreamExpiryTimer = null;
  let nextExpiry = Number.POSITIVE_INFINITY;
  for (const [streamId, session] of activeStreams) {
    // Silence is not completion: approvals and long tool calls still need replay.
    if (!session.done) continue;
    const expiresAt = session.updatedAt + COMPLETED_STREAM_TTL_MS;
    if (now >= expiresAt) activeStreams.delete(streamId);
    else nextExpiry = Math.min(nextExpiry, expiresAt);
  }
  if (Number.isFinite(nextExpiry)) {
    completedStreamExpiryTimer = setTimeout(
      () => pruneExpiredStreams(),
      nextExpiry - now,
    );
    completedStreamExpiryTimer.unref?.();
  }
}

function getStreamEndCursor(session: ActiveStreamSession) {
  return session.baseCursor + session.events.length;
}

function compactStreamToCursor(session: ActiveStreamSession, cursor: number) {
  const nextCursor = Math.max(
    session.baseCursor,
    Math.min(cursor, getStreamEndCursor(session)),
  );
  const dropCount = nextCursor - session.baseCursor;
  if (dropCount > 0) {
    session.retainedBytes = dropBufferedBridgeEvents({
      events: session.events,
      retainedBytes: session.retainedBytes,
      dropCount,
    });
    session.baseCursor = nextCursor;
  }
  return nextCursor;
}

function appendStreamEvent(session: ActiveStreamSession, event: BridgeEvent) {
  const result = appendBoundedBridgeEvent({
    events: session.events,
    next: event,
    retainedBytes: session.retainedBytes,
    maxBytes: ACTIVE_STREAM_RETAINED_BYTES_MAX,
  });
  session.retainedBytes = result.retainedBytes;
  session.baseCursor += result.droppedCount;
}

function cleanupProviderTaskState(taskId: string) {
  for (const key of codexAgentRunChannelKeyByTask.keys()) {
    if (providerAccountKeyMatchesTask(key, taskId)) codexAgentRunChannelKeyByTask.delete(key);
  }
  cleanupClaudeTask(taskId);
  cleanupCodexAppServerTask(taskId);
}

function clearActiveTaskSessions(args: { taskId: string }) {
  for (const [turnId, session] of activeSessions.entries()) {
    if (session.taskId !== args.taskId) {
      continue;
    }
    session.abort?.();
    activeSessions.delete(turnId);
    notifyLiveTurnsChanged();
  }
}

/**
 * Turn-level timeout that can be paused while the UI is waiting on a user
 * decision (approval, user-input elicitation, or blocking plan review).
 *
 * Why pausing matters: without this, an unattended approval prompt that sits
 * idle for longer than `sdkTurnTimeoutMs` (12 hours by default) silently aborts
 * the turn the moment the user finally clicks Approve. That produces the
 * "plan completed but UI is stuck" symptom because the abort races with
 * the tool_result, corrupting replay state.
 *
 * Semantics:
 * - The timer starts when the turn is created.
 * - `pauseForDecision({ key })` is called each time the bridge emits `approval`
 *   or `user_input`, keyed by the decision's request id.
 * - `resumeAfterDecision({ key })` is called when a responder fires
 *   successfully (via respondApproval/respondUserInput) OR on a `tool_result`
 *   whose `tool_use_id` matches the request.
 * - On resume we deliberately **reset** the remaining budget to the full
 *   `timeoutMs` rather than continue where we paused: the user's
 *   deliberation latency should never eat the provider's generation budget.
 * - `dispose()` is called from the finally block regardless of outcome.
 *
 * Why pauses are keyed instead of refcounted: a bare counter has to be
 * perfectly balanced or it desynchronises in one of two ways, both observed as
 * "the turn hangs forever."
 * - Over-pausing: the same decision pausing twice (a replayed/re-emitted
 *   approval event) leaves the count above zero after the single matching
 *   resume, so the clock never restarts and the turn sits paused for good.
 * - Over-resuming: any `tool_result` decremented the count, so an unrelated
 *   tool finishing while an approval was still on screen restarted the clock
 *   and could abort the turn mid-deliberation — the exact failure the pause
 *   exists to prevent.
 * Keying by `requestId` makes both impossible: a duplicate pause for a known
 * decision is a no-op, and a resume for an unknown key never releases someone
 * else's pause. Runtime phases that are not user decisions (the advisor
 * preflight) use `pausePhase`/`resumePhase` so a terminal
 * `resumeAllDecisions()` cannot unpause them behind their own `finally`.
 *
 * Deliberately *not* capped: an approval may legitimately sit unanswered for
 * hours while the user is away, so there is no wall-clock ceiling on a pause
 * here. Reclaiming a turn nobody will ever answer is the renderer's job — see
 * `createStalledProviderTurnAborter` in `src/store/provider-turn-stall-abort.ts`,
 * which force-aborts through this runtime once the prompt is gone and the
 * stream has been silent past its grace window.
 */
export function createTurnTimeoutController(args: {
  timeoutMs: number;
  onTimeout: () => void;
  /** Called when the turn starts or stops waiting on any user decision. */
  onDecisionWaitChange?: () => void;
}): TurnTimeoutController {
  let remainingMs = args.timeoutMs;
  let handle: NodeJS.Timeout | null = null;
  let disposed = false;
  let timedOut = false;
  const pausedDecisionKeys = new Set<string>();
  const pausedPhases = new Set<string>();
  let anonymousDecisionSeq = 0;

  let resolvePromise: (value: null) => void = () => {};
  const promise = new Promise<null>((resolve) => {
    resolvePromise = resolve;
  });

  const stopTimer = () => {
    if (handle !== null) {
      clearTimeout(handle);
      handle = null;
    }
  };

  const start = () => {
    if (disposed || handle !== null || timedOut) {
      return;
    }
    handle = setTimeout(() => {
      handle = null;
      if (disposed || timedOut) {
        return;
      }
      timedOut = true;
      args.onTimeout();
      resolvePromise(null);
    }, remainingMs);
  };

  const isPaused = () => pausedDecisionKeys.size > 0 || pausedPhases.size > 0;
  const reportDecisionWait = (wasWaiting: boolean) => {
    if (wasWaiting !== pausedDecisionKeys.size > 0) args.onDecisionWaitChange?.();
  };

  /**
   * Apply the timer side effect for a pause-set transition. Called after every
   * mutation so a nested pause (two decisions at once, or a decision arriving
   * during the advisor preflight) neither restarts the clock early nor stops an
   * already-stopped one.
   */
  const syncTimerToPauseState = (wasPaused: boolean) => {
    const paused = isPaused();
    if (paused === wasPaused) {
      return;
    }
    if (paused) {
      stopTimer();
      return;
    }
    remainingMs = args.timeoutMs;
    start();
  };

  const pauseForDecision = (options?: { key?: string }) => {
    if (disposed || timedOut) {
      return;
    }
    const key =
      options?.key ??
      `${ANONYMOUS_DECISION_PAUSE_PREFIX}${(anonymousDecisionSeq += 1)}`;
    if (pausedDecisionKeys.has(key)) {
      // Same decision paused twice (re-emitted approval / replayed event).
      return;
    }
    const wasPaused = isPaused();
    const wasWaiting = pausedDecisionKeys.size > 0;
    pausedDecisionKeys.add(key);
    syncTimerToPauseState(wasPaused);
    reportDecisionWait(wasWaiting);
  };

  const resumeAfterDecision = (options?: { key?: string }) => {
    if (disposed || timedOut) {
      return;
    }
    const wasPaused = isPaused();
    const wasWaiting = pausedDecisionKeys.size > 0;
    if (options?.key !== undefined) {
      if (!pausedDecisionKeys.delete(options.key)) {
        // Unknown or already-resumed decision: never release a pause that
        // belongs to a decision still waiting on the user.
        return;
      }
    } else {
      const anonymousKey = [...pausedDecisionKeys].find((candidate) =>
        candidate.startsWith(ANONYMOUS_DECISION_PAUSE_PREFIX),
      );
      if (anonymousKey === undefined) {
        return;
      }
      pausedDecisionKeys.delete(anonymousKey);
    }
    syncTimerToPauseState(wasPaused);
    reportDecisionWait(wasWaiting);
  };

  const resumeAllDecisions = () => {
    if (disposed || timedOut || pausedDecisionKeys.size === 0) {
      return;
    }
    const wasPaused = isPaused();
    pausedDecisionKeys.clear();
    syncTimerToPauseState(wasPaused);
    reportDecisionWait(true);
  };

  const pausePhase = (options: { phase: string }) => {
    if (disposed || timedOut || pausedPhases.has(options.phase)) {
      return;
    }
    const wasPaused = isPaused();
    pausedPhases.add(options.phase);
    syncTimerToPauseState(wasPaused);
  };

  const resumePhase = (options: { phase: string }) => {
    if (disposed || timedOut) {
      return;
    }
    const wasPaused = isPaused();
    if (!pausedPhases.delete(options.phase)) {
      return;
    }
    syncTimerToPauseState(wasPaused);
  };

  const dispose = () => {
    disposed = true;
    stopTimer();
  };

  start();

  return {
    promise,
    pauseForDecision,
    resumeAfterDecision,
    resumeAllDecisions,
    pausePhase,
    resumePhase,
    dispose,
    get timedOut() {
      return timedOut;
    },
    get pausedDecisionKeys() {
      return [...pausedDecisionKeys];
    },
  };
}

export function getProviderDecisionRequestId(event: BridgeEvent) {
  if (event.type === "approval" || (event.type === "user_input" && event.delivery !== "async")) {
    return event.requestId;
  }
  return null;
}

let agentRunUserTurnResolver: ((args: { taskId: string; workspaceId?: string; turnId: string; providerId?: string; prompt?: string; composer?: import("../../src/lib/agent-runs/adaptive-route").AgentRunReplyComposer }) => { agentRunStage: NonNullable<StreamTurnArgs["agentRunStage"]>; managedTask: boolean; context: import("../../src/lib/providers/provider.types").CanonicalRetrievedContextPart; hostPromptInstructions?: string; runtimeOptions?: StreamTurnArgs["runtimeOptions"]; runtimeOptionsMode?: "routing" | "delegation"; routeNote?: import("../../src/lib/agent-runs/adaptive-route").AgentRunReplyRouteNote } | null) | null = null;
export function setAgentRunUserTurnResolver(resolver: typeof agentRunUserTurnResolver) {
  agentRunUserTurnResolver = resolver;
}

/** Mandatory policy is captured once by the host before a primary turn starts. */
let taskAgentTurnResolver: ((turn: StreamTurnArgs) => TaskAgentTurn | null) | null = null;
export function setTaskAgentTurnResolver(resolver: typeof taskAgentTurnResolver) {
  taskAgentTurnResolver = resolver;
}
/**
 * The notice a task's turns carry once the user released its Agent; see
 * `releasedAgentInstructions` in `src/lib/agents/runtime-options.ts`.
 */
let releasedTaskAgentResolver: ((taskId: string) => string | null) | null = null;
export function setReleasedTaskAgentResolver(resolver: typeof releasedTaskAgentResolver) {
  releasedTaskAgentResolver = resolver;
}
/**
 * Cursor, Kiro and OpenCode have no instruction channel: a released Agent's notice
 * (carried as `agentInstructions`) goes into the prompt once per native
 * session, the same way the Agent's own preamble went in. In memory: after a
 * restart a session gets the notice once more, which is harmless.
 */
const deliveredReleasedAgentPrompts = new Set<string>();
const MAX_DELIVERED_RELEASED_AGENT_PROMPTS = 500;
function releasedAgentPromptHooks(args: { providerId: string; taskId?: string; notice?: string }) {
  const notice = args.notice?.trim();
  if (!args.taskId || !notice) return null;
  let pending: string | null = null;
  return {
    prepare: (nativeSessionId: string) => {
      const key = `${args.providerId}\u0000${args.taskId}\u0000${nativeSessionId}\u0000${notice}`;
      pending = deliveredReleasedAgentPrompts.has(key) ? null : key;
      return pending ? notice : null;
    },
    acknowledge: () => {
      if (!pending) return;
      if (deliveredReleasedAgentPrompts.size >= MAX_DELIVERED_RELEASED_AGENT_PROMPTS) {
        const oldest = deliveredReleasedAgentPrompts.values().next().value;
        if (oldest !== undefined) deliveredReleasedAgentPrompts.delete(oldest);
      }
      deliveredReleasedAgentPrompts.add(pending);
      pending = null;
    },
  };
}
let taskPermissionObserver: ((args: {
  taskId: string; providerId: StreamTurnArgs["providerId"];
  options: NonNullable<StreamTurnArgs["runtimeOptions"]>;
}) => void) | null = null;
export function setTaskPermissionObserver(observer: typeof taskPermissionObserver) {
  taskPermissionObserver = observer;
}

let turnFileSnapshotCapture: ((args: StreamTurnArgs) => Promise<void>) | undefined;
export function setTurnFileSnapshotCapture(capture: typeof turnFileSnapshotCapture) { turnFileSnapshotCapture = capture; }
export interface ProviderTurnAdmission {
  acquire(args: StreamTurnArgs, changed?: (state: { state: "queued" | "running"; ahead: number }) => void): Promise<void>;
  release(turnId: string): void;
  cancel(turnId: string): boolean;
  cancelTask(taskId: string): void;
  freeze?(): void;
  isQueued?(turnId: string): boolean;
}
let turnAdmission: ProviderTurnAdmission | null = null;
export function setProviderTurnAdmission(admission: ProviderTurnAdmission | null) { turnAdmission = admission; }
type ProviderTurnCommittedListener = (turn: { taskId: string; workspaceId?: string; turnId: string; subagentAnswers: NonNullable<StreamTurnArgs["subagentAnswers"]> }) => void;
let turnCommittedListener: ProviderTurnCommittedListener | undefined;
/** Told once the provider accepted the prompt of a turn that carries subagent answers; never for a turn refused or failed before that. */
export function setProviderTurnCommittedListener(listener: ProviderTurnCommittedListener | undefined) { turnCommittedListener = listener; }

async function runProviderTurn(rawArgs: StreamTurnArgs & { onEvent?: (event: BridgeEvent) => void }) {
  // The composer's selection is read here once and never reaches a provider.
  const { composerSelection, ...sentOptions } = rawArgs.runtimeOptions ?? {};
  // So are the subagent answers its context carries: recorded once the provider accepts the prompt.
  const { subagentAnswers, ...unclaimedArgs } = rawArgs;
  rawArgs = { ...unclaimedArgs, turnId: rawArgs.turnId ?? randomUUID(), ...(rawArgs.runtimeOptions ? { runtimeOptions: sentOptions } : {}) };
  const release = workspaceExecutionGate.acquire(rawArgs);
  let preparingPolicy = true;
  let admitted = false;
  let routeNote: import("../../src/lib/agent-runs/adaptive-route").AgentRunReplyRouteNote | undefined;
  try {
    if (!rawArgs.executionPolicy && turnAdmission) {
      // Admission saves the answers the turn carries, so a start it runs again after a restart records them.
      await turnAdmission.acquire({ ...rawArgs, runtimeOptions: { ...rawArgs.runtimeOptions, ...(composerSelection ? { composerSelection } : {}) }, ...(subagentAnswers ? { subagentAnswers } : {}) }, state => rawArgs.onEvent?.({ type: "turn_admission", ...state }));
      admitted = true;
      // The terminal event frees the slot at once, whatever ended the turn
      // (timeout, abort, provider error, user stop), together with any
      // re-acquire a delegate wait left queued. `finally` repeats it harmlessly.
      const admittedTurnId = rawArgs.turnId!, forward = rawArgs.onEvent;
      rawArgs = { ...rawArgs, onEvent: (event) => { if (event.type === "done") turnAdmission?.release(admittedTurnId); forward?.(event); } };
    }
    // A tool-less request is never a stage reply: rebuilding its options would drop `toolsDisabled`.
    if (rawArgs.taskId && rawArgs.turnId && rawArgs.conversation?.mode === "chat" && !rawArgs.unattendedAutomation && !rawArgs.executionPolicy && !rawArgs.agentRunStage &&
        !isToolsDisabledTurn(rawArgs.runtimeOptions) && (rawArgs.providerId === "claude-code" || rawArgs.providerId === "codex")) {
      // A pinned effort is the user's; the effort option may carry Auto's pick instead.
      const { effort: pinnedEffort, ...selection } = composerSelection ?? { model: "default" as const, effortPinned: false };
      const requestedEffort = selection.effortPinned && pinnedEffort ? pinnedEffort
        : rawArgs.providerId === "codex" ? sentOptions.codexReasoningEffort : sentOptions.claudeEffort;
      const stage = agentRunUserTurnResolver?.({ taskId: rawArgs.taskId, workspaceId: rawArgs.workspaceId, turnId: rawArgs.turnId, providerId: rawArgs.providerId, prompt: rawArgs.prompt,
        ...(composerSelection ? { composer: { ...selection, ...(sentOptions.model ? { requestedModel: sentOptions.model } : {}),
          ...(requestedEffort ? { requestedEffort } : {}) } } : {}) });
      routeNote = stage?.routeNote;
      if (stage) rawArgs = { ...rawArgs, agentRunStage: stage.agentRunStage, managedTask: stage.managedTask,
        ...(rawArgs.providerId === "codex" ? { hostPromptInstructions: stage.hostPromptInstructions } : {}),
        ...(stage.runtimeOptions ? { runtimeOptions: stage.runtimeOptionsMode === "routing" ? { ...rawArgs.runtimeOptions, ...stage.runtimeOptions } : delegatedReplyRuntimeOptions(rawArgs.runtimeOptions, stage.runtimeOptions) } : {}),
        conversation: { ...rawArgs.conversation, contextParts: [...rawArgs.conversation.contextParts, stage.context] } };
    }
    // A tool-less turn never becomes an Agent turn: the Agent's options would replace `toolsDisabled`.
    const agentTurn = rawArgs.taskId && !rawArgs.executionPolicy && !isToolsDisabledTurn(rawArgs.runtimeOptions)
      ? taskAgentTurnResolver?.(rawArgs) ?? null : null;
    // Native agent tools come only from the saved assignment; caller values are dropped.
    const { nativeSubagents: _unowned, nativePlanTools: _unownedPlan, ...ownOptions } = rawArgs.runtimeOptions ?? {};
    // A task whose Agent was released says so in the Agent channel, so the
    // model stops obeying the role its resumed session still remembers.
    const releasedNotice = !agentTurn && rawArgs.taskId && !rawArgs.executionPolicy && !ownOptions.agentInstructions
      ? releasedTaskAgentResolver?.(rawArgs.taskId) ?? null : null;
    const chatOptions = releasedNotice ? { ...ownOptions, agentInstructions: releasedNotice } : ownOptions;
    const turnArgs = applyTurnPolicy(agentTurn
      ? { ...rawArgs, runtimeOptions: agentTurn.runtimeOptions }
      : { ...rawArgs, ...(rawArgs.runtimeOptions || releasedNotice ? { runtimeOptions: chatOptions } : {}) }, agentTurn?.turnPolicy);
    // Delegation inherits the resolved policy, so a helper gets this turn's autonomy and never more.
    if (turnArgs.taskId && turnArgs.turnPolicy) {
      taskPermissionObserver?.({
        taskId: turnArgs.taskId,
        providerId: turnArgs.providerId,
        options: turnArgs.runtimeOptions ?? {},
      });
    }
    // A snapshot is best effort; its failure must never stop the turn.
    if (turnArgs.conversation?.mode === "chat" && turnArgs.workspaceId && turnArgs.taskId) {
      try { await turnFileSnapshotCapture?.(turnArgs); }
      catch (error) { console.warn("[turn-snapshots] capture failed", { turnId: turnArgs.turnId, error: String(error) }); }
    }
    preparingPolicy = false;
    return await runScopedProviderTurn({ ...turnArgs, onPromptAccepted: subagentAnswerCommit(turnArgs, subagentAnswers) }, agentTurn, routeNote);
  } catch (error) {
    if (!preparingPolicy) throw error;
    // Mandatory task policy cannot fail open or escape the stream's terminal contract.
    const lifecycle = createProviderTurnLifecycle({ onEvent: rawArgs.onEvent });
    // A run's refusal of a reply (a pin it cannot run, a spent budget) is written to be shown as-is.
    if (error instanceof Error && error.message === "turnAdmissionCancelled") {
      lifecycle.finish("user_abort");
      return lifecycle.events();
    }
    const refusal = error instanceof Error && error.name === "AgentRunCommandError" ? error.message : null;
    // The shown message is generic; keep the cause (admission validation, Agent compile) diagnosable.
    if (!refusal) console.error("[provider-turn] turn preparation failed", { turnId: rawArgs.turnId, taskId: rawArgs.taskId, error });
    lifecycle.emit({ type: "error", recoverable: false,
      message: refusal ?? "The task's Agent configuration could not be applied. Check its assignment and provider before retrying." });
    lifecycle.finish("runtime_failure");
    return lifecycle.events();
  } finally { if (admitted) turnAdmission?.release(rawArgs.turnId!); release(); }
}

/**
 * The hook a provider adapter calls when its provider accepted the prompt:
 * only then are the turn's subagent answers recorded as delivered. None when
 * the prompt cannot carry them: no conversation, a native slash command (sent
 * alone), or a context without the Subagent results part.
 */
function subagentAnswerCommit(turn: StreamTurnArgs, answers: StreamTurnArgs["subagentAnswers"]) {
  const taskId = turn.taskId, turnId = turn.turnId, workspaceId = turn.workspaceId;
  if (!answers?.length || !taskId || !turnId || !turn.conversation || getProviderNativeSlashCommandInput(turn.conversation)) return undefined;
  if (!turn.conversation.contextParts.some((part) => part.type === "retrieved_context" && part.sourceId === SUBAGENT_RESULTS_SOURCE_ID)) return undefined;
  let committed = false;
  return () => {
    if (committed) return;
    committed = true;
    try { turnCommittedListener?.({ taskId, ...(workspaceId ? { workspaceId } : {}), turnId, subagentAnswers: answers }); }
    catch (error) { console.error("[provider-runtime] turn commit listener failed", { turnId, error: String(error) }); }
  };
}

async function runScopedProviderTurn(
  args: StreamTurnArgs & ProviderPromptAcceptance & { onEvent?: (event: BridgeEvent) => void },
  agentTurn?: TaskAgentTurn | null,
  routeNote?: import("../../src/lib/agent-runs/adaptive-route").AgentRunReplyRouteNote,
) {
  return await withProviderAccountScope(args.runtimeOptions, async () => {
    const stamp = providerAccountEventMapper(args);
    const events = await runProviderTurnImpl({
      ...args, onEvent: (event) => args.onEvent?.(stamp(event)),
    }, agentTurn, routeNote);
    return events.map(stamp);
  });
}

async function runProviderTurnImpl(
  args: StreamTurnArgs & ProviderPromptAcceptance & { onEvent?: (event: BridgeEvent) => void },
  agentTurn?: TaskAgentTurn | null,
  routeNote?: import("../../src/lib/agent-runs/adaptive-route").AgentRunReplyRouteNote,
) {
  const lifecycle = createProviderTurnLifecycle({
    onEvent: args.onEvent,
  });
  if (agentTurn) lifecycle.emit({ type: "agent_provenance", provenance: agentTurn.provenance });
  if (routeNote) {
    const runtimeOptions = args.runtimeOptions ?? {};
    const modelInfo = resolveTurnModelInfo({ providerId: args.providerId, runtimeOptions });
    lifecycle.emit({
      type: "model_resolved",
      resolvedProviderId: args.providerId,
      resolvedModel: runtimeOptions.model ?? routeNote.model,
      ...(modelInfo ? { modelInfo } : {}),
      ...(routeNote.cause ? { agentRunRoute: { cause: routeNote.cause } } : {}),
    });
  }
  const finishLifecycle = (
    reason: "completed" | "runtime_failure" | "user_abort",
  ) => {
    lifecycle.finish(reason);
    lastCompletedLifecycleSnapshot = lifecycle.snapshot();
    return lifecycle.events();
  };
  // Only Claude and Codex can run a turn with every tool off; any other provider refuses it.
  if (isToolsDisabledTurn(args.runtimeOptions) && args.providerId !== "claude-code" && args.providerId !== "codex") {
    lifecycle.emit({ type: "error", recoverable: false, message: TOOLLESS_TURN_UNSUPPORTED_MESSAGE });
    return finishLifecycle("runtime_failure");
  }
  // A turn runs shell commands, file writes and git operations inside `cwd`.
  // Each adapter used to fall back to the host process directory when the
  // caller supplied no workspace path, which silently pointed a task at an
  // unrelated checkout. Refuse the turn here instead, once, for every provider.
  if (!args.cwd || !path.isAbsolute(args.cwd)) {
    lifecycle.emit({
      type: "error",
      message:
        "Provider turn refused: the task has no resolved workspace folder " +
        `(cwd=${JSON.stringify(args.cwd ?? null)}). ` +
        "Reopen or relink the workspace so the turn runs inside it.",
      recoverable: false,
    });
    return finishLifecycle("runtime_failure");
  }
  // The scratch folder the Claude and Codex prompts point at. A tool-less or
  // read-only secondary turn writes nothing, so it does not create one. ACP
  // providers get the folder too (Lens screenshots land there), though they
  // have no system prompt to mention it.
  //
  // Not awaited: the turn's abort and lifecycle wiring must not wait on disk
  // I/O. The folder takes milliseconds, long before the model's first write
  // there; a missing workspace folder is the turn's own problem, not this one's.
  if (args.executionPolicy !== "secondary-read-only" && !isToolsDisabledTurn(args.runtimeOptions)) {
    void ensureWorkspaceScratch(args.cwd).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
      console.warn("[provider-runtime] workspace scratch folder unavailable", { error: String(error) });
    });
  }
  const turnId = args.turnId ?? randomUUID();
  let abortRequested = false;
  let revokeTurnGrants = () => {};
  let activePhaseAborter: (() => void) | null = null;
  const abortTurn = () => {
    if (abortRequested) {
      return;
    }
    abortRequested = true;
    revokeTurnGrants();
    activePhaseAborter?.();
  };
  const registerPhaseAborter = (aborter: () => void) => {
    activePhaseAborter = aborter;
    if (abortRequested) {
      aborter();
    }
  };
  const updateActiveSession = (
    patch: Pick<
      ActiveRuntimeSession,
      "respondApproval" | "respondUserInput" | "steer"
    >,
  ) => {
    if (abortRequested) {
      return;
    }
    upsertActiveSession({
      turnId,
      providerId: args.providerId,
      taskId: args.taskId,
      ...patch,
    });
  };
  const approvalRouter = createProviderApprovalRouter();
  upsertActiveSession({
    turnId,
    providerId: args.providerId,
    taskId: args.taskId,
    abort: abortTurn,
    respondApproval: approvalRouter.respond,
  });
  const turnTimeoutMs =
    args.runtimeOptions?.providerTimeoutMs ?? sdkTurnTimeoutMs;

  // Shared across every primary provider: a pausable timeout controller keeps
  // approval, user-input, and blocking-plan waits from silently timing out the
  // turn. See
  // `createTurnTimeoutController` for the full rationale.
  const timeoutController = createTurnTimeoutController({
    timeoutMs: turnTimeoutMs,
    onTimeout: () => {
      abortActive({ turnId });
    },
    onDecisionWaitChange: notifyLiveTurnsChanged,
  });
  upsertActiveSession({
    turnId,
    providerId: args.providerId,
    taskId: args.taskId,
    timeoutController,
  });

  const runStreamWithPausableTimeout = async <T>(
    task: Promise<T>,
  ): Promise<T | null> => {
    return Promise.race([task, timeoutController.promise]);
  };

  const wrapStreamOnEvent =
    (downstream?: (event: BridgeEvent) => void) => (event: BridgeEvent) => {
      if (timeoutController.timedOut) {
        return;
      }
      // Pause the turn clock the moment we ask the user to decide, keyed by the
      // decision's request id. Resume is driven by the responder delivery in
      // `deliverResponderResult`, with defensive fallbacks below so a crashed
      // adapter can't leave the controller paused forever.
      const decisionRequestId = getProviderDecisionRequestId(event);
      if (decisionRequestId) {
        timeoutController.pauseForDecision({ key: decisionRequestId });
      } else if (event.type === "tool_result") {
        // "Decision processed" fallback: Claude's approval `requestId` *is* the
        // tool use id, so a tool finishing releases its own approval pause and
        // nobody else's. A `tool_use_id` that matches no pause is ignored.
        timeoutController.resumeAfterDecision({ key: event.tool_use_id });
      } else if (event.type === "error") {
        // The stream failed: no outstanding decision will ever be answered, so
        // holding their pauses would strand the turn with a stopped clock.
        timeoutController.resumeAllDecisions();
      }
      downstream?.(event);
    };

  const retainsCodexChannels = Boolean(
    args.taskId?.trim() &&
      args.executionPolicy !== "secondary-read-only" &&
      args.providerId === "codex",
  );
  const retainedCodexAgentRunChannelKey = retainsCodexChannels
    ? codexAgentRunChannelKeyByTask.get(getProviderTaskKey(args.taskId))
    : undefined;
  const effectiveArgs: typeof args = {
    ...args,
    staveTurnGrants: {
      ...(retainedCodexAgentRunChannelKey
        ? { agentRunKey: retainedCodexAgentRunChannelKey }
        : {}),
    },
  };
  const emittedPrimaryEvents: BridgeEvent[] = [];
  const emitPrimaryEvent = (event: BridgeEvent) => {
    const provenance = agentTurn?.observe(event);
    if (provenance) lifecycle.emit(provenance);
    emittedPrimaryEvents.push(event);
    lifecycle.emit(event);
  };
  // An agent run turn reports its stage through Local MCP. The grant names the
  // stage attempt, so the host resolves identity from the key and the model
  // never passes it. Agent runs run on Claude and Codex tasks only.
  let agentRunGrantHandle: ReturnType<typeof registerAgentRunGrant> | null = null;
  const agentRunTaskId = args.taskId?.trim();
  if (
    args.agentRunStage &&
    agentRunTaskId &&
    args.executionPolicy !== "secondary-read-only" &&
    (args.providerId === "claude-code" || args.providerId === "codex")
  ) {
    const agentRunKey =
      args.providerId === "codex"
        ? getOrCreateCodexAgentRunChannelKey(agentRunTaskId)
        : randomUUID();
    agentRunGrantHandle = registerAgentRunGrant({
      agentRunKey,
      ...args.agentRunStage,
      turnId,
      taskId: agentRunTaskId,
    });
    effectiveArgs.staveTurnGrants = {
      ...effectiveArgs.staveTurnGrants,
      agentRunKey,
    };
  }
  // Every task turn names itself to Local MCP, so a tool resolves its caller
  // from the host instead of trusting the ids a model passes.
  const callerGrantHandle = agentRunTaskId && args.executionPolicy !== "secondary-read-only"
    ? registerCallerGrant({
        taskId: agentRunTaskId,
        turnId,
        workspaceId: args.workspaceId?.trim() || null,
        ...(args.agentRunStage?.agentRunId ? { agentRunId: args.agentRunStage.agentRunId } : {}),
        providerId: args.providerId,
        autonomy: args.turnPolicy?.autonomy ?? null,
        agentMode: args.turnPolicy?.agentMode ?? false,
        // Resolved inside this turn's account scope.
        accounts: {
          claudeAccountProfileId: currentProviderAccountId("claude-code"),
          codexAccountProfileId: currentProviderAccountId("codex"),
        },
      })
    : null;
  if (callerGrantHandle) {
    effectiveArgs.staveTurnGrants = {
      ...effectiveArgs.staveTurnGrants,
      callerKey: callerGrantHandle.key,
    };
  }
  revokeTurnGrants = () => {
    callerGrantHandle?.revoke();
    agentRunGrantHandle?.revoke();
    agentRunGrantHandle = null;
  };
  if (abortRequested) revokeTurnGrants();
  const emitMissingReturnedEvents = (events: BridgeEvent[]) => {
    const emittedCounts = new Map<string, number>();
    for (const event of emittedPrimaryEvents) {
      const key = JSON.stringify(event);
      emittedCounts.set(key, (emittedCounts.get(key) ?? 0) + 1);
    }
    for (const event of events) {
      // The shared lifecycle owns the final abort classification. A timed-out
      // adapter can return its locally collected user-abort terminal after the
      // live callback was correctly suppressed; replaying it here would hide
      // the outer runtime_failure terminal.
      if (abortRequested && event.type === "done") {
        continue;
      }
      const key = JSON.stringify(event);
      const remaining = emittedCounts.get(key) ?? 0;
      if (remaining > 0) {
        emittedCounts.set(key, remaining - 1);
        continue;
      }
      emitPrimaryEvent(event);
    }
  };
  if (effectiveArgs.providerId === "claude-code") {
    try {
      const events = await runStreamWithPausableTimeout(
        streamClaudeWithSdk({
          ...effectiveArgs,
          onEvent: wrapStreamOnEvent(emitPrimaryEvent),
          registerAbort: registerPhaseAborter,
          registerApprovalResponder: (responder) => {
            approvalRouter.registerPrimary(responder);
          },
          registerUserInputResponder: (responder) => {
            updateActiveSession({ respondUserInput: responder });
          },
          registerSteerResponder: (responder) => {
            updateActiveSession({ steer: responder });
          },
        }),
      );
      if (events && events.length > 0) {
        emitMissingReturnedEvents(events);
        return finishLifecycle(
          abortRequested
            ? timeoutController.timedOut
              ? "runtime_failure"
              : "user_abort"
            : "completed",
        );
      }
      if (abortRequested) {
        if (timeoutController.timedOut) {
          emitPrimaryEvent({
            type: "error",
            message: `Provider turn timed out. timeout=${turnTimeoutMs}ms`,
            recoverable: true,
          });
          return finishLifecycle("runtime_failure");
        }
        return finishLifecycle("user_abort");
      }
      const fallback = toClaudeErrorEvents({
        message: `Claude SDK unavailable/timeout. Check claude login and SDK environment. timeout=${turnTimeoutMs}ms`,
      });
      fallback.forEach((event) => emitPrimaryEvent(event));
      lastCompletedLifecycleSnapshot = lifecycle.snapshot();
      return lifecycle.events();
    } catch (error) {
      if (abortRequested && !timeoutController.timedOut) {
        return finishLifecycle("user_abort");
      }
      emitPrimaryEvent({
        type: "error",
        message: timeoutController.timedOut
          ? `Provider turn timed out. timeout=${turnTimeoutMs}ms`
          : `Claude provider stream failed: ${String(error)}`,
        recoverable: true,
      });
      return finishLifecycle("runtime_failure");
    } finally {
      revokeTurnGrants();
      timeoutController.dispose();
      clearActiveTurnState({ turnId });
    }
  }

  if (
    effectiveArgs.providerId === "cursor" ||
    effectiveArgs.providerId === "kiro" ||
    effectiveArgs.providerId === "opencode"
  ) {
    const acpProviderId = effectiveArgs.providerId;
    const providerLabel =
      acpProviderId === "cursor"
        ? "Cursor"
        : acpProviderId === "kiro"
          ? "Kiro"
          : "OpenCode";
    const streamWithAcp =
      acpProviderId === "cursor"
        ? streamCursorWithAcp
        : acpProviderId === "kiro"
          ? streamKiroWithAcp
          : streamOpenCodeWithAcp;
    const releasedPrompt = agentTurn ? null : releasedAgentPromptHooks({
      providerId: effectiveArgs.providerId, taskId: effectiveArgs.taskId, notice: effectiveArgs.runtimeOptions?.agentInstructions,
    });
    try {
      const events = await runStreamWithPausableTimeout(
        streamWithAcp({
          ...effectiveArgs,
          prepareTaskAgentPrompt: agentTurn?.prepareSessionPrompt ?? releasedPrompt?.prepare,
          acknowledgeTaskAgentPrompt: () => {
            releasedPrompt?.acknowledge();
            const evidence = agentTurn?.acknowledgeSessionPrompt();
            if (evidence) lifecycle.emit(evidence);
          },
          onEvent: wrapStreamOnEvent(emitPrimaryEvent),
          registerAbort: registerPhaseAborter,
          registerApprovalResponder: (responder) => {
            approvalRouter.registerPrimary(responder);
          },
          registerUserInputResponder: (responder) => {
            updateActiveSession({ respondUserInput: responder });
          },
          registerSteerResponder: (responder) => {
            updateActiveSession({ steer: responder });
          },
        }),
      );
      if (events && events.length > 0) {
        emitMissingReturnedEvents(events);
        return finishLifecycle(
          abortRequested
            ? timeoutController.timedOut
              ? "runtime_failure"
              : "user_abort"
            : "completed",
        );
      }
      if (abortRequested) {
        if (timeoutController.timedOut) {
          emitPrimaryEvent({
            type: "error",
            message: `Provider turn timed out. timeout=${turnTimeoutMs}ms`,
            recoverable: true,
          });
          return finishLifecycle("runtime_failure");
        }
        return finishLifecycle("user_abort");
      }
      const fallback = toInteractiveAcpErrorEvents({
        message: `${providerLabel} unavailable/timeout. Check CLI authentication and ACP support. timeout=${turnTimeoutMs}ms`,
      });
      fallback.forEach((event) => emitPrimaryEvent(event));
      lastCompletedLifecycleSnapshot = lifecycle.snapshot();
      return lifecycle.events();
    } catch (error) {
      if (abortRequested && !timeoutController.timedOut) {
        return finishLifecycle("user_abort");
      }
      emitPrimaryEvent({
        type: "error",
        message: timeoutController.timedOut
          ? `Provider turn timed out. timeout=${turnTimeoutMs}ms`
          : `${providerLabel} provider stream failed: ${String(error)}`,
        recoverable: true,
      });
      return finishLifecycle("runtime_failure");
    } finally {
      revokeTurnGrants();
      timeoutController.dispose();
      clearActiveTurnState({ turnId });
    }
  }

  try {
    const events = await runStreamWithPausableTimeout(
      streamCodexWithAppServer({
        ...effectiveArgs,
        onEvent: wrapStreamOnEvent(emitPrimaryEvent),
        registerAbort: registerPhaseAborter,
        registerApprovalResponder: (responder) => {
          approvalRouter.registerPrimary(responder);
        },
        registerUserInputResponder: (responder) => {
          updateActiveSession({ respondUserInput: responder });
        },
        registerSteerResponder: (responder) => {
          updateActiveSession({ steer: responder });
        },
      }),
    );
    if (events && events.length > 0) {
      emitMissingReturnedEvents(events);
      return finishLifecycle(
        abortRequested
          ? timeoutController.timedOut
            ? "runtime_failure"
            : "user_abort"
          : "completed",
      );
    }
    if (abortRequested) {
      if (timeoutController.timedOut) {
        emitPrimaryEvent({
          type: "error",
          message: `Provider turn timed out. timeout=${turnTimeoutMs}ms`,
          recoverable: true,
        });
        return finishLifecycle("runtime_failure");
      }
      return finishLifecycle("user_abort");
    }
    const fallback = toCodexErrorEvents({
      message: `Codex unavailable/timeout. Check codex auth and runtime environment. timeout=${turnTimeoutMs}ms`,
    });
    fallback.forEach((event) => emitPrimaryEvent(event));
    lastCompletedLifecycleSnapshot = lifecycle.snapshot();
    return lifecycle.events();
  } catch (error) {
    if (abortRequested && !timeoutController.timedOut) {
      return finishLifecycle("user_abort");
    }
    emitPrimaryEvent({
      type: "error",
      message: timeoutController.timedOut
        ? `Provider turn timed out. timeout=${turnTimeoutMs}ms`
        : `Codex provider stream failed: ${String(error)}`,
      recoverable: true,
    });
    return finishLifecycle("runtime_failure");
  } finally {
    revokeTurnGrants();
    timeoutController.dispose();
    clearActiveTurnState({ turnId });
  }
}

export const providerRuntime: ProviderRuntime = {
  streamTurn: (args) => runProviderTurn(args),
  startTurnStream: (args, options) => {
    const releaseAdmission = workspaceExecutionGate.acquire(args);
    pruneExpiredStreams();
    const streamId = randomUUID();
    const turnId = args.turnId ?? randomUUID();
    const shouldBufferForPolling = options?.bufferEvents ?? !options?.onEvent;
    const session: ActiveStreamSession = {
      events: [],
      done: false,
      updatedAt: Date.now(),
      baseCursor: 0,
      retainedBytes: 0,
    };
    activeStreams.set(streamId, session);
    const stamp = providerAccountEventMapper(args);
    const deliveryLifecycle = createProviderTurnLifecycle({
      onEvent: (rawEvent) => {
        const event = stamp(rawEvent);
        if (shouldBufferForPolling) {
          appendStreamEvent(session, event);
        }
        session.updatedAt = Date.now();
        options?.onEvent?.(event);
      },
    });
    upsertActiveSession({
      turnId,
      providerId: args.providerId,
      taskId: args.taskId,
      streamId,
    });
    queueMicrotask(() => {
      const turnPromise = runProviderTurn({
        ...args,
        turnId,
        onEvent: (event) => {
          deliveryLifecycle.emit(event);
        },
      })
        .then(() => undefined)
        .catch((error) => {
          const errorEvent: BridgeEvent = {
            type: "error",
            message: `Provider stream failed: ${String(error)}`,
            recoverable: true,
          };
          deliveryLifecycle.emit(errorEvent);
          deliveryLifecycle.finish("runtime_failure");
        })
        .finally(() => {
          if (!deliveryLifecycle.terminal) {
            deliveryLifecycle.finish("runtime_failure");
          }
          releaseAdmission();
          session.done = true;
          session.updatedAt = Date.now();
          clearActiveTurnState({ turnId });
          if (activeTurnPromises.delete(turnId)) notifyLiveTurnsChanged();
          if (!shouldBufferForPolling) {
            activeStreams.delete(streamId);
          }
          pruneExpiredStreams();
          options?.onDone?.();
        });
      activeTurnPromises.set(turnId, turnPromise);
    });
    return { ok: true, streamId };
  },
  readTurnStream: ({ streamId, cursor }) => {
    pruneExpiredStreams();
    const session = activeStreams.get(streamId);
    if (!session) {
      return {
        ok: false,
        events: [],
        cursor,
        done: true,
        message: "Stream session not found.",
      };
    }
    const safeCursor = Number.isFinite(cursor) ? cursor : 0;
    if (safeCursor < session.baseCursor) {
      return {
        ok: false,
        events: [],
        cursor: session.baseCursor,
        done: session.done,
        message: "Stream cursor is older than the retained replay window.",
      };
    }
    const nextCursor = compactStreamToCursor(session, safeCursor);
    const events = session.events.slice();
    const outCursor = nextCursor + events.length;
    const done = session.done;
    session.updatedAt = Date.now();
    if (done && session.events.length === 0) {
      activeStreams.delete(streamId);
    }
    return {
      ok: true,
      events,
      cursor: outCursor,
      done,
    };
  },
  ackTurnStream: ({ streamId, cursor }) => {
    pruneExpiredStreams();
    const session = activeStreams.get(streamId);
    if (!session) {
      return {
        ok: false,
        message: "Stream session not found.",
      };
    }
    const safeCursor = Number.isFinite(cursor) ? cursor : 0;
    if (safeCursor < session.baseCursor) {
      return {
        ok: false,
        message: "Stream cursor is older than the retained replay window.",
      };
    }
    compactStreamToCursor(session, safeCursor);
    session.updatedAt = Date.now();
    if (session.done && session.events.length === 0) {
      activeStreams.delete(streamId);
    }
    return {
      ok: true,
    };
  },
  abortTurn: ({ turnId }) => {
    const queued = turnAdmission?.cancel(turnId) ?? false;
    const ok = abortActive({ turnId }) || queued;
    if (!ok) {
      return { ok: false, message: "No active provider turn." };
    }
    return { ok: true, message: "Provider turn aborted." };
  },
  listLiveTurns: () => listLiveTurns(),
  cleanupTask: ({ taskId }) => {
    turnAdmission?.cancelTask(taskId);
    clearActiveTaskSessions({ taskId });
    cleanupProviderTaskState(taskId);
    return {
      ok: true,
      message: `Cleaned provider runtime state for task ${taskId}.`,
    };
  },
  respondApproval: ({ turnId, requestId, approved, reason, scope }) =>
    deliverResponderResult<
      NonNullable<ActiveRuntimeSession["respondApproval"]>
    >({
      kind: "approval",
      turnId,
      requestId,
      invoke: (responder) => responder({ requestId, approved, reason, scope }),
      selectResponder: (session) => session.respondApproval,
      timeoutMs: PROVIDER_STEER_ACK_TIMEOUT_MS,
    }),
  respondUserInput: ({ turnId, requestId, answers, denied }) =>
    deliverResponderResult<
      NonNullable<ActiveRuntimeSession["respondUserInput"]>
    >({
      kind: "user-input",
      turnId,
      requestId,
      invoke: (responder) => responder({ requestId, answers, denied }),
      selectResponder: (session) => session.respondUserInput,
      timeoutMs: PROVIDER_STEER_ACK_TIMEOUT_MS,
    }),
  steerTurn: async ({ turnId, text, enabled, clientMessageId }) => {
    // `enabled` is the renderer's `settings.midTurnSteeringEnabled` toggle —
    // the primary, user-facing on/off switch. `STAVE_ENABLE_MID_TURN_STEERING`
    // remains as a legacy/ops fallback for builds where the setting hasn't
    // been surfaced or touched.
    if (
      enabled !== true &&
      process.env.STAVE_ENABLE_MID_TURN_STEERING !== "1"
    ) {
      return {
        ok: false,
        message:
          "Mid-turn steering is disabled. Enable it in Settings → Steer / Queue (or set STAVE_ENABLE_MID_TURN_STEERING=1).",
        delivery: "rejected" as const,
      };
    }
    const result = await deliverResponderResult<
      NonNullable<ActiveRuntimeSession["steer"]>
    >({
      kind: "steer",
      turnId,
      requestId: clientMessageId ?? turnId,
      invoke: (responder) => responder({ text, clientMessageId }),
      selectResponder: (session) => session.steer,
      timeoutMs: PROVIDER_STEER_ACK_TIMEOUT_MS,
    });
    const { timedOut, unanswerable: _unanswerable, ...response } = result;
    return {
      ...response,
      delivery: timedOut
        ? ("unknown" as const)
        : response.ok
          ? ("accepted" as const)
          : ("rejected" as const),
    };
  },
  checkAvailability: async ({ providerId, runtimeOptions }) => {
    if (providerId === "claude-code") {
      return describeNativeProviderAvailability({ providerId, runtimeOptions });
    }
    if (providerId === "codex") {
      return describeNativeProviderAvailability({ providerId, runtimeOptions });
    }
    if (providerId === "cursor") {
      const result = await describeCursorAvailability({ runtimeOptions });
      return { ok: true, ...result };
    }
    if (providerId === "kiro") {
      const result = await describeKiroAvailability({ runtimeOptions });
      return { ok: true, ...result };
    }
    if (providerId === "opencode") {
      const result = await describeOpenCodeAvailability({ runtimeOptions });
      return { ok: true, ...result };
    }
    return {
      ok: false,
      available: false,
      detail: `Unsupported provider: ${providerId}`,
      capabilities: createEmptyProviderRuntimeCapabilities(),
    };
  },
  getCommandCatalog: async ({ providerId, cwd, runtimeOptions }) => {
    if (providerId === "claude-code") {
      // Timeout and in-flight de-duplication live inside the runtime so a
      // timed-out probe actually tears down its `claude` subprocess instead of
      // leaking one that still holds MCP connector sessions.
      return await getClaudeCommandCatalog({ cwd, runtimeOptions });
    }

    if (providerId === "cursor" || providerId === "kiro" || providerId === "opencode") {
      return {
        ok: true,
        supported: false,
        commands: [],
        detail: `${providerId === "cursor" ? "Cursor" : providerId === "kiro" ? "Kiro" : "OpenCode"} command catalog integration is not available.`,
      };
    }

    return {
      ok: true,
      supported: true,
      commands: listCodexSlashCommands(),
      detail: getCodexSlashCommandCatalogDetail(),
    };
  },
  getConnectedToolStatus: async (args) => getProviderConnectedToolStatus(args),
  shutdown: async () => {
    turnAdmission?.freeze?.();
    cleanupClaudeMcpOauthFlows();
    const taskIds = new Set<string>();
    for (const session of activeSessions.values()) {
      session.abort?.();
      if (session.taskId) {
        taskIds.add(session.taskId);
      }
    }

    // Wait for in-flight turn promises so their `.finally()` → `onDone()`
    // callbacks complete *before* the caller closes the persistence layer.
    // Without this, completeTurn() races with SQLite close.
    if (activeTurnPromises.size > 0) {
      await Promise.allSettled([...activeTurnPromises].filter(([id]) => !turnAdmission?.isQueued?.(id)).map(([, promise]) => promise));
    }

    activeSessions.clear();
    activeStreams.clear();
    if (completedStreamExpiryTimer) clearTimeout(completedStreamExpiryTimer);
    completedStreamExpiryTimer = null;
    activeTurnPromises.clear();
    codexAgentRunChannelKeyByTask.clear();
    cleanupProviderTaskState(DEFAULT_PROVIDER_TASK_KEY);
    for (const taskId of taskIds) {
      cleanupProviderTaskState(taskId);
    }
    // Terminate the shared `codex app-server` processes; without this they
    // outlive the host service as ghost children.
    disposeAllCodexAppServerClients();
  },
};
