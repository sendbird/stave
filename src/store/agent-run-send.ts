import { i18n } from "@/i18n/runtime";
/**
 * The composer's side of agent runs (`src/lib/agent-runs/agent-run.ts`).
 *
 * - Send: a prompt on a task that runs as an agent, with no run active, starts
 *   a run on the agent run engine; every other send stays the plain turn it was.
 *   The prompt is drawn as a pending row (`pending-auto-routing-store.ts`)
 *   until the run writes its first user row, because the host routes the
 *   run's turn before it writes anything.
 * - Stop: stopping a task's turn while its run is active cancels the run first,
 *   so the run never continues after the turn the user stopped. A run an
 *   active Tars responsibility holds is never cancelled: Tars pauses it
 *   instead (`tars-owned-control.ts`), and only the turn stops.
 *
 * The agent runs store registers the bridge below, so the send path and the stop
 * action never import it (it imports the app store).
 */
import type { AgentRunCommandResponse, AgentRunStartArgs } from "@/lib/agent-runs/api";
import { buildAgentRunAssignment, buildAgentRunStartInput, planAgentPromptSend } from "@/lib/agent-runs/agent-run";
import { useAgentAssignmentsStore } from "@/store/agent-assignments-store";
import type { AppState, SendUserMessageResult } from "@/store/app-store.types";
import { buildOutgoingUserMessage, buildRecentTimestamp } from "@/store/chat-state-helpers";
import { appendFailedOutgoingSend, buildFailedOutgoingSend } from "@/store/failed-send-recovery";
import {
  beginPendingAgentRun,
  endPendingAutoRoute,
  hasPendingAgentRun,
  updatePendingAutoRoute,
} from "@/store/pending-auto-routing-store";
import { buildClearedPromptDraft, hasPromptDraftPayload } from "@/store/prompt-draft-state";
import type { WorkspaceSessionState } from "@/store/workspace-session-state";
import type { PromptDraft } from "@/types/chat";
import { selectedProviderAccount, type ProviderAccountSelection } from "@/lib/providers/provider-account-selection";
import { buildAgentRunAccountPool, isPoolableAccount } from "@/lib/agent-runs/account-pool";
import { useProviderAccounts } from "@/lib/providers/use-provider-accounts";
import { readProviderAccountIdentity, useProviderAccountIdentities } from "@/lib/providers/use-provider-account-identity";
import { toast } from "@/lib/notifications/toast";
import { isTaskArchived } from "@/lib/tasks";
import { reportTarsOwnedOutcome, routeTarsOwnedIntent, tarsStopEndsTurn } from "@/store/tars-owned-control";
import type { TarsOwnershipTarget } from "@/lib/tars/ownership";

/** How a run's first prompt left the pending row: written by the run, or never. */
export type AgentRunFirstPromptEnd = { outcome: "landed" } | { outcome: "ended"; reason: string | null };

export interface AgentRunBridge {
  /**
   * The task's active agent run (an agent run or a legacy run), null for
   * none, undefined while the workspace's agent runs are not loaded.
   */
  activeAgentRun: (workspaceId: string, taskId: string) => {
    id: string;
    agentOrigin: boolean;
    providerId?: import("@/lib/providers/provider.types").ProviderId;
    /** The run's workflow id; a Tars run's names its responsibility. */
    workflowId?: string;
  } | null | undefined;
  /** Whether the run recorded the turn as the user's own (not one of its automatic turns). */
  isUserTurn?: (agentRunId: string, turnId: string) => boolean;
  /** Resolve unknown run state for the task, including in a background workspace. */
  resolveActiveAgentRun?: (workspaceId: string, taskId: string) => Promise<ReturnType<AgentRunBridge["activeAgentRun"]>>;
  start: (input: AgentRunStartArgs) => Promise<AgentRunCommandResponse>;
  cancel: (agentRunId: string) => Promise<AgentRunCommandResponse>;
  /**
   * Calls `onEnd` once, when the task's transcript holds the run's first user
   * row or the run ended without writing one.
   */
  watchFirstPrompt: (
    args: { workspaceId: string; taskId: string; agentRunId: string },
    onEnd: (end: AgentRunFirstPromptEnd) => void,
  ) => void;
}

let bridge: AgentRunBridge | null = null;

export function registerAgentRunBridge(next: AgentRunBridge | null) {
  bridge = next;
}

/**
 * The Tars ownership target of a task as the agent runs mirror sees it: its
 * active run, none, or (outside the loaded workspace) unknown.
 */
export function tarsTargetForTask(workspaceId: string, taskId: string): TarsOwnershipTarget {
  const active = bridge?.activeAgentRun(workspaceId, taskId);
  if (active === undefined) return { taskId, workspaceId };
  return { taskId, workspaceId, agentRunId: active?.id ?? null, agentRunWorkflowId: active?.workflowId ?? null };
}

/** Auto replies keep the provider the active Run admitted; host admission remains authoritative. */
export function agentRunProviderForSend(workspaceId: string, taskId: string) {
  return bridge?.activeAgentRun(workspaceId, taskId)?.providerId;
}

type AgentRunSendArgs = {
  set: (update: (state: AppState) => Partial<AppState>) => void;
  workspaceId: string;
  taskId: string;
  providerId: string;
  prompt: string;
  promptDraft: Pick<PromptDraft, "attachedFilePaths" | "attachments"> & Pick<Partial<PromptDraft>, "promptBatch" | "runtimeOverrides" | "questionReply">;
  resolveInitialContext?: () => Promise<import("@/lib/agent-runs/initial-context").AgentRunInitialContext>;
  turnActive: boolean;
  queued: boolean;
  queuedTurnId?: string;
  turnOrigin: "conversation" | "utility";
  preservePromptDraft?: boolean;
  persistRecoveredDraft?: (session: WorkspaceSessionState) => void;
  /** The accounts this send runs on (a queued send's are captured at enqueue). */
  accounts?: ProviderAccountSelection;
  now?: Date;
};

const resolvingRunTasks = new Set<string>();

const UNSENT_RUN_REASON = "agentRuns:agentRunSend.unsentReason";

/**
 * The pool a Run asked for with its pool on: the run's account, then the
 * provider's other subscription accounts in Settings order whose sign-in check
 * confirmed a sign-in, without the ones the user left out. A check that has not
 * answered yet runs first; an account still not confirmed stays out. The host
 * checks the pool again against its own account list.
 */
export async function resolveStartAccountPool(args: {
  providerId: string;
  accounts?: ProviderAccountSelection;
  excludedAccountIds?: readonly string[];
}) {
  if (args.providerId !== "claude-code" && args.providerId !== "codex") return null;
  const providerId = args.providerId;
  if (!useProviderAccounts.getState().loaded) await useProviderAccounts.getState().refresh().catch(() => undefined);
  const { profiles } = useProviderAccounts.getState();
  const currentAccountId = selectedProviderAccount(providerId, args.accounts);
  const excluded = new Set(args.excludedAccountIds ?? []);
  const candidates = profiles.filter((profile) => profile.providerId === providerId && isPoolableAccount(profile) &&
    profile.id !== currentAccountId && !excluded.has(profile.id));
  // Main caches the sign-in probe, so this only asks for answers not yet loaded.
  await Promise.all(candidates.filter((profile) => !readProviderAccountIdentity(providerId, profile.id)).map((profile) =>
    useProviderAccountIdentities.getState().load({ providerId, profileId: profile.id }).catch(() => undefined)));
  return buildAgentRunAccountPool({
    providerId,
    currentAccountId,
    profiles,
    excludedAccountIds: args.excludedAccountIds,
    signedInAccountIds: candidates.filter((profile) =>
      readProviderAccountIdentity(providerId, profile.id)?.state === "signed-in").map((profile) => profile.id),
  });
}

type RecoveryState = Pick<
  AppState,
  | "activeWorkspaceId"
  | "promptDraftByTask"
  | "failedSendsByTask"
  | "tasks"
  | "taskWorkspaceIdById"
  | "workspaceRuntimeCacheById"
>;

function patchAgentRunDraft(state: RecoveryState, workspaceId: string, taskId: string, draft: PromptDraft): Partial<AppState> {
  if (state.activeWorkspaceId === workspaceId) {
    return { promptDraftByTask: { ...state.promptDraftByTask, [taskId]: draft } };
  }
  const cached = state.workspaceRuntimeCacheById[workspaceId];
  if (!cached) return {};
  return {
    workspaceRuntimeCacheById: {
      ...state.workspaceRuntimeCacheById,
      [workspaceId]: { ...cached, promptDraftByTask: { ...cached.promptDraftByTask, [taskId]: draft } },
    },
  };
}

/**
 * Whether the task is still open in the app: listed and not archived where its
 * workspace's tasks are loaded, else still owned by the workspace (closing a
 * workspace drops its tasks' ownership).
 */
function isTaskStillOpen(state: RecoveryState, workspaceId: string, taskId: string) {
  const tasks =
    workspaceId === state.activeWorkspaceId ? state.tasks : state.workspaceRuntimeCacheById[workspaceId]?.tasks;
  if (!tasks) return state.taskWorkspaceIdById[taskId] === workspaceId;
  const task = tasks.find((entry) => entry.id === taskId);
  return Boolean(task && !isTaskArchived(task));
}

/**
 * Gives an Agent-mode prompt back when its run ended before writing it: into
 * the composer when the composer of the same workspace is still empty, else
 * as a failed send with Retry, so text typed meanwhile is never overwritten.
 * A task archived or closed meanwhile gets nothing: it has nowhere to show it.
 */
export function recoverUnsentAgentRunPrompt(
  state: RecoveryState,
  args: {
    workspaceId: string;
    taskId: string;
    prompt: string;
    /** The composer draft the send cleared; undefined when the send kept it. */
    submittedDraft: PromptDraft | undefined;
    recoveryDraft?: PromptDraft;
    reason: string | null;
  },
): Partial<AppState> {
  if (!isTaskStillOpen(state, args.workspaceId, args.taskId)) return {};
  const drafts = state.activeWorkspaceId === args.workspaceId
    ? state.promptDraftByTask
    : state.workspaceRuntimeCacheById[args.workspaceId]?.promptDraftByTask;
  const current = drafts?.[args.taskId];
  if (args.submittedDraft && drafts && (!current || !hasPromptDraftPayload(current))) {
    return patchAgentRunDraft(state, args.workspaceId, args.taskId, {
      ...buildClearedPromptDraft(current ?? args.submittedDraft),
      text: args.submittedDraft.text,
      attachedFilePaths: args.submittedDraft.attachedFilePaths,
      attachments: args.submittedDraft.attachments,
      promptBatch: args.submittedDraft.promptBatch,
    });
  }
  const recoveryDraft = args.recoveryDraft ?? args.submittedDraft;
  return {
    failedSendsByTask: appendFailedOutgoingSend(
      state.failedSendsByTask,
      buildFailedOutgoingSend({
        id: crypto.randomUUID(),
        taskId: args.taskId,
        failedAt: buildRecentTimestamp(),
        draft: {
          text: args.prompt,
          questionReply: recoveryDraft?.questionReply,
          attachedFilePaths: [...(recoveryDraft?.attachedFilePaths ?? []), ...(recoveryDraft?.promptBatch ?? []).flatMap((item) => item.attachedFilePaths ?? [])],
          attachments: [...(recoveryDraft?.attachments ?? []), ...(recoveryDraft?.promptBatch ?? []).flatMap((item) => item.attachments ?? [])],
          ...(recoveryDraft?.runtimeOverrides ? { runtimeOverrides: recoveryDraft.runtimeOverrides } : {}),
        },
        error: args.reason ?? i18n.t(UNSENT_RUN_REASON),
      }),
    ),
  };
}

/**
 * Decides synchronously whether this send starts an agent run, so a Chat send
 * keeps its synchronous path (the submitted draft is cleared before any await,
 * and a workspace switch cannot revive it). Returns null for a plain turn —
 * Chat, a run already active or starting, a turn running — or a start or refusal to await.
 * The draft is cleared and drawn as a pending row before the start is requested.
 * A refused start restores the prompt and blocks the
 * send, so work requested as a run never silently becomes a single turn.
 */
export function prepareAgentRunForSend(
  args: AgentRunSendArgs,
): (() => Promise<SendUserMessageResult | null>) | null {
  if (!args.turnActive && resolvingRunTasks.has(args.taskId)) return async () => ({ status: "blocked" });
  const agent = useAgentAssignmentsStore.getState().byTaskId[args.taskId];
  const activeBridge = bridge;
  const active = activeBridge?.activeAgentRun(args.workspaceId, args.taskId);
  const assignment = buildAgentRunAssignment(args.prompt, args.promptDraft);
  const plan = planAgentPromptSend({
    taskRunsAsAgent: Boolean(agent),
    // A run still starting counts as active: its first prompt is on the way.
    runActive: Boolean(active) || hasPendingAgentRun(args.taskId),
    turnActive: args.turnActive,
    queued: args.queued,
    turnOrigin: args.turnOrigin,
    providerId: args.providerId,
    prompt: assignment,
  });
  if (plan.kind === "plain-turn" || !agent) return null;
  if (plan.kind === "blocked" || !activeBridge) return async () => {
    const message = plan.kind === "blocked"
      ? i18n.t("agentRuns:agentRunSend.unsupportedProvider")
      : i18n.t("agentRuns:agentRunsStore.message");
    toast.warning(i18n.t("agentRuns:agentRunSend.copy"), { description: message });
    return { status: "blocked", message };
  };
  const recoveryDraft: PromptDraft = structuredClone({ ...args.promptDraft, text: args.prompt });
  let submittedDraft: PromptDraft | undefined;
  if (!args.preservePromptDraft && !args.queued) {
    args.set((state) => {
      submittedDraft = state.activeWorkspaceId === args.workspaceId
        ? state.promptDraftByTask[args.taskId]
        : state.workspaceRuntimeCacheById[args.workspaceId]?.promptDraftByTask[args.taskId];
      return patchAgentRunDraft(state, args.workspaceId, args.taskId, buildClearedPromptDraft(submittedDraft));
    });
  }
  // The row the run will write: the assignment, its instructions to come.
  const pendingId = `agent-run:${crypto.randomUUID()}`;
  const ownsRow = beginPendingAgentRun({
    id: pendingId,
    taskId: args.taskId,
    startedAt: Date.now(),
    userMessage: buildOutgoingUserMessage({ id: `pending-${pendingId}`, content: args.prompt.trim(), questionReply: args.promptDraft.questionReply }),
  });
  const needsLoad = active === undefined;
  if (needsLoad) resolvingRunTasks.add(args.taskId);
  const recoverPrompt = (reason: string | null) => {
    let backgroundSession: WorkspaceSessionState | undefined;
    args.set((state) => {
      const patch = recoverUnsentAgentRunPrompt(state, {
        workspaceId: args.workspaceId, taskId: args.taskId, prompt: args.prompt,
        submittedDraft, recoveryDraft, reason,
      });
      backgroundSession = patch.workspaceRuntimeCacheById?.[args.workspaceId];
      return patch.promptDraftByTask
        ? { ...patch, promptDraftPersistenceVersion: state.promptDraftPersistenceVersion + 1 }
        : patch;
    });
    if (backgroundSession) args.persistRecoveredDraft?.(backgroundSession);
  };
  return async () => {
    const response = await Promise.resolve().then(async () => {
      if (needsLoad) {
        try {
          const loaded = await activeBridge.resolveActiveAgentRun?.(args.workspaceId, args.taskId);
          if (loaded === undefined) throw new Error(i18n.t(UNSENT_RUN_REASON));
          if (loaded) {
            if (ownsRow) endPendingAutoRoute({ taskId: args.taskId, id: pendingId });
            return null;
          }
        } finally {
          resolvingRunTasks.delete(args.taskId);
        }
      }
      return activeBridge.start(
        buildAgentRunStartInput({
          workspaceId: args.workspaceId,
          taskId: args.taskId,
          agent: { name: agent.agentName, workflow: agent.agentWorkflow, checkIns: agent.agentCheckIns, permission: agent.agentPermission, tools: agent.agentTools,
            ...(agent.agentReviewBeforeDone ? { reviewBeforeDone: agent.agentReviewBeforeDone } : {}) },
          assignment,
          ...(args.resolveInitialContext ? { initialContext: await args.resolveInitialContext() } : {}),
          // The composer's pins as sent: the run freezes its team limits from them, not from a later edit.
          routingIntent: (() => {
            const { model, modelProviderId, autoRouting, claudeEffort, codexReasoningEffort, claudeAccountProfileId, codexAccountProfileId } = args.promptDraft.runtimeOverrides ?? {};
            return { model, modelProviderId: modelProviderId ?? (args.providerId === "codex" || args.providerId === "claude-code" ? args.providerId : undefined), autoRouting, claudeEffort, codexReasoningEffort, claudeAccountProfileId, codexAccountProfileId };
          })(),
          ...(args.accounts ? { accounts: args.accounts } : {}),
          accountPool: args.promptDraft.runtimeOverrides?.agentRunAccountPool?.enabled
            ? await resolveStartAccountPool({ providerId: args.providerId, accounts: args.accounts,
              excludedAccountIds: args.promptDraft.runtimeOverrides.agentRunAccountPool.excludedAccountIds })
            : null,
          now: args.now ?? new Date(),
        }),
      );
    })
      .catch((error): AgentRunCommandResponse => ({ ok: false, agentRun: null, ...(error instanceof Error ? { message: error.message } : {}) }));
    if (response === null) return null;
    if (!response.ok || !response.agentRun) {
      if (ownsRow) endPendingAutoRoute({ taskId: args.taskId, id: pendingId });
      const message = response.message ?? i18n.t("agentRuns:agentRunSend.unsentReason");
      recoverPrompt(message);
      toast.warning(i18n.t("agentRuns:agentRunSend.copy"), { description: message });
      return { status: "blocked", message };
    }
    if (args.queuedTurnId) args.set((state) => {
      const remove = (draft: PromptDraft | undefined) => draft ? { ...draft, queuedTurns: draft.queuedTurns?.filter((turn) => turn.id !== args.queuedTurnId),
        queuedNextTurn: undefined } : draft;
      if (state.activeWorkspaceId === args.workspaceId) return { promptDraftByTask: { ...state.promptDraftByTask, [args.taskId]: remove(state.promptDraftByTask[args.taskId])! }, workspaceSnapshotVersion: state.workspaceSnapshotVersion + 1 };
      const cached = state.workspaceRuntimeCacheById[args.workspaceId];
      return cached ? { workspaceRuntimeCacheById: { ...state.workspaceRuntimeCacheById, [args.workspaceId]: { ...cached,
        promptDraftByTask: { ...cached.promptDraftByTask, [args.taskId]: remove(cached.promptDraftByTask[args.taskId])! } } } } : {};
    });
    const agentRunId = response.agentRun.agentRun.id;
    if (ownsRow) {
      updatePendingAutoRoute({ taskId: args.taskId, id: pendingId, patch: { agentRun: { agentRunId } } });
      activeBridge.watchFirstPrompt({ workspaceId: args.workspaceId, taskId: args.taskId, agentRunId }, (end) => {
        endPendingAutoRoute({ taskId: args.taskId, id: pendingId });
        if (end.outcome !== "ended") return;
        recoverPrompt(end.reason);
      });
    }
    return { status: "run-started", taskId: args.taskId, workspaceId: args.workspaceId, agentRunId };
  };
}

/** `prepareAgentRunForSend` and its start in one call. */
export async function startAgentRunForSend(args: AgentRunSendArgs): Promise<SendUserMessageResult | null> {
  const start = prepareAgentRunForSend(args);
  return start ? await start() : null;
}

const stoppingTaskIds = new Set<string>();

/**
 * Settles the run before its turn stops, and says whether the turn may then
 * stop. Every Stop reaches this through `abortTaskTurn`, so it is the one
 * place a stop could cancel a run. A run an active Tars responsibility holds
 * is paused through Tars and recorded as a task-view control; one Tars already
 * paused, or whose ownership cannot be read while the last snapshot or the
 * run's marker shows Tars holding it, is left as it is. When Tars refused or
 * could not be asked, only the user's own turn stops. Any other run is
 * cancelled, as before.
 */
async function settleAgentRunBeforeStop(activeBridge: AgentRunBridge, args: {
  workspaceId: string; taskId: string; agentRunId: string; workflowId?: string; turnId: string | null;
}) {
  const outcome = await routeTarsOwnedIntent({
    target: { taskId: args.taskId, agentRunId: args.agentRunId, agentRunWorkflowId: args.workflowId ?? null, workspaceId: args.workspaceId },
    intent: "pause",
    source: "task",
  });
  if (!reportTarsOwnedOutcome(outcome)) await activeBridge.cancel(args.agentRunId);
  return { endTurn: tarsStopEndsTurn(outcome, Boolean(args.turnId && activeBridge.isUserTurn?.(args.agentRunId, args.turnId))), cascadeAllowed: outcome.kind === "direct" };
}

/**
 * Settles the task's active agent run before its turn is stopped (it cancels
 * the run, or pauses it through Tars when Tars holds it), then stops the turn
 * through `stopTurn`. True when the stop waits on the run; false when there is
 * no run and the caller stops the turn itself.
 */
export function cancelAgentRunBeforeStop(args: {
  workspaceId: string | null | undefined;
  taskId: string;
  /** The in-flight turn, to tell the user's own turn from the run's automatic one. */
  turnId?: string | null;
  stopTurn: (cascadeAllowed: boolean) => void;
  onSettled?: (endTurn: boolean) => void;
}): boolean {
  const activeBridge = bridge;
  if (!activeBridge || !args.workspaceId || stoppingTaskIds.has(args.taskId)) return false;
  const active = activeBridge.activeAgentRun(args.workspaceId, args.taskId);
  if (!active?.agentOrigin) return false;
  stoppingTaskIds.add(args.taskId);
  void settleAgentRunBeforeStop(activeBridge, { workspaceId: args.workspaceId, taskId: args.taskId, agentRunId: active.id,
    workflowId: active.workflowId, turnId: args.turnId ?? null })
    .catch(() => ({endTurn:true,cascadeAllowed:false}))
    .then(({endTurn,cascadeAllowed}) => {
      try {
        if (endTurn) args.stopTurn(cascadeAllowed);
        args.onSettled?.(endTurn);
      } finally {
        stoppingTaskIds.delete(args.taskId);
      }
    });
  return true;
}
