import { collectInlineRenderCommentContext } from "@/lib/inline-render/inline-render-comment";
import { collectLensLogContext } from "@/lib/lens/lens-log-attachment";
import { isWorkspacePreparing, useWorkspaceCreationStore } from "@/store/workspace-creation-progress";
import { noteWorkspaceMessage } from "@/lib/bridge/workspace-settlement";
import { i18n } from "@/i18n/runtime";
import { selectedProviderAccount, snapshotProviderAccounts } from "@/lib/providers/provider-account-selection";
import { labelNativeImageAttachments } from "@/store/attachment-image-delivery";
import type { AppState, SendUserMessageResult } from "@/store/app-store.types";
import { CanonicalRetrievedContextPart } from "@/lib/providers/provider.types";
import { resolveAuxLaneRuntime } from "@/lib/providers/auxiliary-inference-policy";
import { eventsIndicateFileEdits } from "@/lib/providers/tool-names";
import { collectTurnStartRetrievedContextParts } from "@/store/repository-memory-runtime";
import type { DelegatedTaskAnswerRef } from "@/lib/runs/delegated-task-answers";
import { takeMcpAppModelContextParts } from "@/lib/mcp-app/mcp-app-model-context";
import { buildCurrentTaskAwarenessRetrievedContextParts } from "@/lib/task-context/current-task-awareness";
import { collectTaskReferenceContextParts } from "@/store/attached-task-context-runtime";
import { collectAttachedDocumentContextParts, collectWorkspaceDocumentEditContextParts, syncWorkspaceDocumentsAtTurnEnd } from "@/store/workspace-documents-store";
import { collectInlineRenderContextParts } from "@/store/inline-render-context-runtime";
import {
  extractWorkspaceInformationReferencesFromText,
  formatWorkspaceInformationReferencesContext,
  type LensReferenceState,
  type WorkspaceInformationReference,
} from "@/lib/workspace-information-references";
import { guardTypedTextDuringSend, parkFailedOutgoingSend } from "@/store/app-store-failed-send-actions";
import { createSubmittedPromptDraftLifecycle } from "@/store/submitted-prompt-draft-lifecycle";
import { buildCanonicalConversationRequest } from "@/lib/providers/canonical-request";
import { loadTaskProviderRequestHistory } from "@/store/task-provider-request-history";
import { applyModelRuntimePreference } from "@/lib/providers/model-runtime-preferences";
import { resolveTurnModelInfo } from "@/lib/providers/turn-model-info";
import { buildAutoRoutingDecisionRecord } from "@/lib/routing/auto-routing";
import { endPendingAutoRoute } from "@/store/pending-auto-routing-store";
import {
  buildAutoRoutingModelResolvedEvent,
  isAutoRoutingUnavailableForSend,
  resolveAutoRoutingForSend,
  resolveComposerSelection,
} from "@/store/auto-routing-dispatch";
import { partitionStalePrContexts } from "@/lib/pr-context";
import { isTaskManaged } from "@/lib/tasks";
import { resolveSkillSelections } from "@/lib/skills/catalog";
import {
  resolveProviderTurnDisplayState,
  startProviderTurnActivity,
} from "@/lib/providers/turn-status";
import { noteRateLimitsProviderActivity } from "@/lib/providers/rate-limits-poll-policy";
import { noteTurnSpendChanged } from "@/lib/providers/use-turn-spend";
import { buildTurnActivityFlushPatch } from "@/store/turn-activity-retention";
import {
  applyDetectedWorkspaceResources,
  detectWorkspaceResourcesInText,
  type WorkspaceInformationState,
} from "@/lib/workspace-information";
import {
  findLatestPendingApproval,
  findLatestPendingUserInput,
} from "@/store/provider-message.utils";
import {
  finishCompareRunsForTask,
  resolveCompareTurnOutcome,
} from "@/lib/compare-runs";
import { launchReadyCompareJudgesFromStore } from "@/store/compare-run-judge";
import {
  applyRepositoryBasePromptToRuntimeOptions,
  buildProviderRuntimeOptions,
  buildUtilityInferenceContext,
} from "@/store/provider-runtime-options";
import { maybeSuggestUtilityTaskName } from "@/store/utility-inference-runtime";
import {
  prepareTaskSendView,
  buildPendingProviderTurnState,
  buildRecentTimestamp,
  resolveMidTurnSteeringContext,
} from "@/store/chat-state-helpers";
import { createProviderTurnEventController, reportProviderEventConsumerFailure, runProviderTurn } from "@/store/provider-turn-runtime";
import { endUsageLimitPauseOnTurnStart, settleTaskQueueAfterTurn } from "@/store/task-work-pause-wiring";
import { guardSendAgainstAccountUsage } from "@/store/account-usage-guard";
import { toast } from "@/lib/notifications/toast";
import { applySteeredTurnState } from "@/store/steer-turn-state";
import { resolveAgentRunInitialContext } from "@/store/agent-run-initial-context";
import { prepareAgentRunForSend } from "@/store/agent-run-send";
import {
  createProviderBrowserFallbackTracker,
  maybeStartProviderBrowserFallbackTurn,
} from "@/store/provider-browser-auto-fallback";
import { buildFailedSteerResult } from "@/store/steer-submit";
import {
  applyPendingProviderEventsToStoreState,
  getWorkspaceSessionForState,
} from "@/store/workspace-runtime-state";
import type { Attachment, ChatMessage, PromptDraft, Task } from "@/types/chat";
import {
  buildCodexGoalQueuedTurns,
  buildQueuedTurnFromDraft,
  resolveDraftFileContexts,
  getDraftImageContexts,
  getPromptDraftAttachments,
  promptDraftReferencesLens,
} from "@/store/prompt-draft-context";
import {
  buildPromptDraftContentForSend,
  buildPromptDraftDisplayContentForSend,
  buildPromptDraftDisplayPartsForSend,
} from "@/store/prompt-draft-message-content";
import {
  resolvePromptDraftRuntimeState,
  resolveTurnModelForSend,
} from "@/store/prompt-draft-runtime";
import {
  buildPreservedQueuedDraft,
  resolvePromptDraftAfterSend,
  resolvePromptDraftSendState,
} from "@/store/prompt-draft-send";
import {
  buildClearedPromptDraft,
  hasPromptDraftPayload,
  normalizePromptDraftForStorage,
} from "@/store/prompt-draft-state";
import { readMessageIdTurnId } from "@/lib/session/message-id";
import { withoutTurnScopedContexts } from "@/lib/task-context/turn-scoped-context";
import {
  scheduleWorkspaceSnapshotPersist,
  type WorkspaceSessionState,
} from "@/store/workspace-session-state";
import {
  resolveRepositoryBasePrompt,
  resolveTaskTurnWorkspaceContext,
  resolveWorkspaceName,
} from "@/store/repository.utils";
import { selectEffectiveSettings } from "@/store/project-settings-overrides";
import {
  buildApprovalNotificationInputs,
  buildTaskTurnCompletedNotificationInput,
  buildTaskTurnFailedNotificationInput,
  buildUserInputNotificationInputs,
  findTrustedApprovalResponses,
} from "@/store/app-notification-builders";
import type { StoreApi } from "zustand";
import type { NotificationAttentionSync } from "@/store/notification-attention-sync";
import type { createAppStoreNotificationRuntime } from "@/store/app-store-notification-runtime";
import type { createProviderTurnStallTimerScheduler } from "@/store/provider-turn-stall-abort";
import type { createProviderTurnLivenessReporter } from "@/store/provider-turn-stall-rearm";
import type { createSteerQueueReservations } from "@/store/steer-queue-reservations";
import type { createQueuedTaskTurnDispatcher } from "@/store/queued-task-turn-dispatch";
import type { createWorkspaceTurnSummaryGenerator } from "@/store/workspace-turn-summary-runtime";
import type { ScriptTrigger } from "@/lib/workspace-scripts";

function buildWorkspaceInformationReferencesRetrievedContext(args: {
  promptDraft: PromptDraft;
  workspaceInformation: WorkspaceInformationState;
  lensState?: LensReferenceState | null;
}): CanonicalRetrievedContextPart | null {
  const referencesByKey = new Map<string, WorkspaceInformationReference>();
  const addReference = (reference: WorkspaceInformationReference) => {
    const key =
      reference.scope === "section"
        ? `${reference.section}:section`
        : `${reference.section}:item:${reference.itemId ?? ""}`;
    referencesByKey.set(key, reference);
  };

  getPromptDraftAttachments(args.promptDraft)
    .filter(
      (
        attachment,
      ): attachment is Extract<Attachment, { kind: "workspace-information" }> =>
        attachment.kind === "workspace-information",
    )
    .forEach((attachment) => addReference(attachment.reference));

  [
    args.promptDraft.text,
    ...(args.promptDraft.promptBatch ?? []).map((item) => item.content),
    ...(args.promptDraft.queuedTurns ?? []).map((item) => item.content),
  ].forEach((text) => {
    extractWorkspaceInformationReferencesFromText(text).forEach(addReference);
  });

  const references = [...referencesByKey.values()];
  if (references.length === 0) {
    return null;
  }

  const content = formatWorkspaceInformationReferencesContext({
    info: args.workspaceInformation,
    references,
    lens: args.lensState ?? null,
  });
  if (!content.trim()) {
    return null;
  }

  return {
    type: "retrieved_context",
    sourceId: "stave:workspace-information-references",
    title: "Explicit Information Panel References", // i18n-ignore: model-facing retrieved context heading
    content: [
      "The user explicitly referenced these Information panel entries from the prompt composer.",
      "Treat section references as the full current section and item references as the specific item.",
      ...(references.some((reference) => reference.section === "lens")
        ? [
            "`@lens` refers to the built-in Lens browser panel and its currently loaded page.",
          ]
        : []),
      "",
      content,
    ].join("\n"),
  };
}

type StoreSet = StoreApi<AppState>["setState"];
type StoreGet = StoreApi<AppState>["getState"];

export function createSendUserMessageAction(args: {
  set: StoreSet;
  get: StoreGet;
  emptyPromptDraft: PromptDraft;
  resolveTaskRuntimeTarget: (args: { state: AppState; taskId: string }) => {
    workspaceId: string;
    isActiveWorkspace: boolean;
    session: WorkspaceSessionState;
    task: Task;
  } | null;
  incrementWorkspaceSnapshotVersion: (
    state: Pick<AppState, "workspaceSnapshotVersion">,
  ) => number;
  recordTurnFileEdits: (turnId: string) => void;
  runScriptHookInBackground: (args: {
    workspaceId: string;
    trigger: ScriptTrigger;
    taskId?: string;
    taskTitle?: string;
    turnId?: string;
  }) => void;
  clearProviderTurnStallTimer: (taskId: string) => void;
  scheduleProviderTurnStallTimer: ReturnType<
    typeof createProviderTurnStallTimerScheduler
  >;
  reportProviderTurnLiveness: ReturnType<
    typeof createProviderTurnLivenessReporter
  >;
  steerQueueReservations: ReturnType<typeof createSteerQueueReservations>;
  dispatchNextQueuedTaskTurn: ReturnType<typeof createQueuedTaskTurnDispatcher>;
  drainQueueAfterSteerSettled: (target: {
    workspaceId: string;
    taskId: string;
  }) => void;
  persistWorkspaceSessionInBackground: (args: {
    workspaceId: string;
    session: WorkspaceSessionState;
  }) => void;
  generateWorkspaceTurnSummaryInBackground: ReturnType<
    typeof createWorkspaceTurnSummaryGenerator
  >;
  attentionSync: NotificationAttentionSync;
  persistNotifications: ReturnType<
    typeof createAppStoreNotificationRuntime
  >["persistNotifications"];
}): AppState["sendUserMessage"] {
  const {
    set,
    get,
    emptyPromptDraft: EMPTY_PROMPT_DRAFT,
    resolveTaskRuntimeTarget,
    incrementWorkspaceSnapshotVersion,
    recordTurnFileEdits,
    runScriptHookInBackground,
    clearProviderTurnStallTimer,
    scheduleProviderTurnStallTimer,
    reportProviderTurnLiveness,
    steerQueueReservations,
    dispatchNextQueuedTaskTurn,
    drainQueueAfterSteerSettled,
    persistWorkspaceSessionInBackground,
    generateWorkspaceTurnSummaryInBackground,
    attentionSync,
    persistNotifications,
  } = args;
  return async ({
    taskId,
    content,
    questionReply,
    providerOverride,
    expectedWorkspaceId,
    runtimeOverrides,
    preservePromptDraft,
    fileContexts,
    imageContexts,
    submitIntent: requestedIntent, idleCompact,
    turnOrigin,
    queuedTurnId,
    usageLimitResume,
    attachedFilePaths: payloadAttachedFilePaths,
    attachments: payloadAttachments,
    declinePendingApprovals,
  }) => {
    const turnId = usageLimitResume?.turnId ?? crypto.randomUUID();
    let state = get();
    let resolvedTaskId = taskId;
    const sourcePromptDraftTaskId = taskId || "draft:session";
    let sourcePromptDraft =
      state.promptDraftByTask[sourcePromptDraftTaskId] ?? EMPTY_PROMPT_DRAFT;
    let runtimeTarget = resolvedTaskId
      ? resolveTaskRuntimeTarget({
          state,
          taskId: resolvedTaskId,
        })
      : null;
    if (expectedWorkspaceId && runtimeTarget?.workspaceId !== expectedWorkspaceId) {
      return { status: "blocked" };
    }
    const owner = runtimeTarget?.workspaceId ?? state.activeWorkspaceId;
    if (isWorkspacePreparing(useWorkspaceCreationStore.getState().byId[owner])) return { status: "blocked" };
    let task = runtimeTarget?.task ?? null;
    const {archived,hasActiveTurn}=prepareTaskSendView(task,runtimeTarget?.session.activeTurnIdsByTask,state.requestTaskScrollToLatest);
    if (usageLimitResume && (!task || hasActiveTurn)) return { status: "blocked" };
    if(archived) return {status:"blocked"} satisfies SendUserMessageResult;

    if (!task) {
      const seededTaskId = crypto.randomUUID();
      const seededProvider =
        providerOverride ?? state.draftProvider ?? "claude-code";
      const seededTitleText = resolveSkillSelections({
        text: content,
        skills: state.skillCatalog.skills,
        providerId: seededProvider,
      }).normalizedText;
      const seededTitle =
        seededTitleText.split("\n")[0]?.trim().slice(0, 48) || i18n.t("notifications:appStoreSendUserMessage.newTask");
      const seededTask: Task = {
        id: seededTaskId,
        title: seededTitle,
        provider: seededProvider,
        updatedAt: buildRecentTimestamp(),
        unread: false,
        archivedAt: null,
        controlMode: "interactive",
        controlOwner: "stave",
      };
      set((nextState) => ({
        tasks: [seededTask, ...nextState.tasks],
        activeTaskId: seededTaskId,
        messagesByTask: {
          ...nextState.messagesByTask,
          [seededTaskId]: nextState.messagesByTask[seededTaskId] ?? [],
        },
        messageCountByTask: {
          ...nextState.messageCountByTask,
          [seededTaskId]: nextState.messageCountByTask[seededTaskId] ?? 0,
        },
        nativeSessionReadyByTask: {
          ...nextState.nativeSessionReadyByTask,
          [seededTaskId]: false,
        },
        providerSessionByTask: {
          ...nextState.providerSessionByTask,
          [seededTaskId]: {},
        },
        taskWorkspaceIdById: {
          ...nextState.taskWorkspaceIdById,
          [seededTaskId]: nextState.activeWorkspaceId,
        },
        promptDraftByTask: {
          ...nextState.promptDraftByTask,
          [seededTaskId]: {
            text: "",
            attachedFilePaths: [],
            attachments: [],
            ...(sourcePromptDraft.runtimeOverrides
              ? { runtimeOverrides: sourcePromptDraft.runtimeOverrides }
              : {}),
          },
        },
        workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(nextState),
      }));
      state = get();
      resolvedTaskId = seededTaskId;
      sourcePromptDraft =
        state.promptDraftByTask[sourcePromptDraftTaskId] ?? EMPTY_PROMPT_DRAFT;
      runtimeTarget = resolveTaskRuntimeTarget({
        state,
        taskId: resolvedTaskId,
      });
      task = seededTask;
    }
    if (!task || !runtimeTarget) return { status: "blocked" } satisfies SendUserMessageResult;
    if (isTaskManaged(task)) return { status: "blocked" } satisfies SendUserMessageResult;
    let provider =
      providerOverride ??
      task?.provider ??
      state.draftProvider ??
      "claude-code";
    const taskWorkspaceId = runtimeTarget.workspaceId;
    if (!taskWorkspaceId) {
      return { status: "blocked" } satisfies SendUserMessageResult;
    }
    const taskWorkspace = resolveTaskTurnWorkspaceContext({
      state,
      workspaceId: taskWorkspaceId,
      taskId: resolvedTaskId,
    });
    const workspaceCwd = taskWorkspace.cwd;
    // A missing workspace folder must never fall through to a host default.
    if (!workspaceCwd) {
      const message =
        i18n.t("notifications:appStoreSendUserMessage.thisTaskSWorkspaceFolderCouldNotBeResolvedSoTheTurnWouldRunOutsideTheWorkspaceReopenO");
      toast.warning(i18n.t("notifications:appStoreSendUserMessage.workspaceFolderUnavailable"), {
        description: message,
      });
      return {
        status: "blocked",
        reason: "workspace-path-missing",
        message,
      } satisfies SendUserMessageResult;
    }
    const taskWorkspaceSession = runtimeTarget.session;
    // Settings scope: model, effort and permission defaults come from the
    // task's project when it overrides them; explicit draft choices still win.
    const turnSettings = selectEffectiveSettings(state, taskWorkspace.repositoryPath);
    const withoutPriorAttempt = (history: ChatMessage[]) => usageLimitResume
      ? history.filter((message) => message.turnId !== turnId && readMessageIdTurnId({ taskId: resolvedTaskId, id: message.id }) !== turnId)
      : history;
    const existingHistory = withoutPriorAttempt(taskWorkspaceSession.messagesByTask[resolvedTaskId] ?? []);
    if (idleCompact && (hasActiveTurn || !idleCompact.isCurrent())) return { status: "blocked" };
    // The native compact turn cannot accept steering. Keep fresh input in the normal task queue.
    const submitIntent = requestedIntent === "steer" && !queuedTurnId && !declinePendingApprovals && task?.provider === "codex" && hasActiveTurn &&
      existingHistory.some(m => m.role === "user" && m.content.trim().toLowerCase() === "/compact" &&
        (m.turnId ?? readMessageIdTurnId({ taskId: resolvedTaskId, id: m.id })) === taskWorkspaceSession.activeTurnIdsByTask[resolvedTaskId])
      ? "queue" : requestedIntent;
    // A steer that declines the pending approvals may pass: the steer branch
    // declines them once nothing else can refuse the message.
    if (findLatestPendingApproval({ messages: existingHistory }) && !(declinePendingApprovals && hasActiveTurn && submitIntent === "steer")) {
      return { status: "blocked", reason: "approval-pending" } satisfies SendUserMessageResult;
    }
    if (findLatestPendingUserInput({ messages: existingHistory, blockingOnly: true })) {
      return { status: "blocked" } satisfies SendUserMessageResult;
    }
    const storedPromptDraftForTask =
      taskWorkspaceSession.promptDraftByTask[resolvedTaskId];
    const promptDraftSendState = resolvePromptDraftSendState({
      content,
      questionReply,
      preservePromptDraft,
      runtimeOverrides,
      sourceDraft: sourcePromptDraft,
      storedDraft: storedPromptDraftForTask,
      queuedTurnId,
      payloadAttachedFilePaths,
      payloadAttachments,
    });
    if (!promptDraftSendState) {
      return { status: "blocked" } satisfies SendUserMessageResult;
    }
    const { promptDraft, queuedTurnToSend, remainingQueuedTurns } =
      promptDraftSendState;
    const turnAccounts = snapshotProviderAccounts({ ...state.settings, ...promptDraft.runtimeOverrides });
    if (
      isAutoRoutingUnavailableForSend({
        promptDraft,
        autoRoutingEnabled: state.settings.autoRoutingEnabled,
        steeringActiveTurn: hasActiveTurn && submitIntent === "steer",
      })
    ) {
      const message =
        i18n.t("notifications:appStoreSendUserMessage.staveAutoIsTurnedOffEnableItInSettingsOrChooseAProviderModelBeforeSending");
      toast.warning(i18n.t("notifications:appStoreSendUserMessage.staveAutoIsUnavailable"), { description: message });
      return {
        status: "blocked",
        reason: "auto-routing-disabled",
        message,
      } satisfies SendUserMessageResult;
    }
    const composerDraft = runtimeOverrides
      ? normalizePromptDraftForStorage({
          ...promptDraft,
          runtimeOverrides:
            storedPromptDraftForTask?.runtimeOverrides ??
            sourcePromptDraft.runtimeOverrides,
        })
      : promptDraft;
    // A queued turn dispatches on the provider captured when it was
    // queued (auto and manual dispatch alike); the composer's current
    // selection only applies to new sends. Legacy queue items without a
    // stored provider keep following the task's current provider. Stave
    // Auto items re-route at dispatch instead of pinning the task model.
    if (queuedTurnToSend?.providerId && !queuedTurnToSend.autoRouting) {
      provider = queuedTurnToSend.providerId;
    }
    const codexGoalQueuedTurns = buildCodexGoalQueuedTurns({
      accounts: turnAccounts,
      provider,
      content,
      turnId,
    });
    const promptContent = buildPromptDraftContentForSend(promptDraft);
    const promptDisplayContent = buildPromptDraftDisplayContentForSend(promptDraft);
    const promptDisplayParts = buildPromptDraftDisplayPartsForSend(promptDraft);
    const activeTurnId =
      taskWorkspaceSession.activeTurnIdsByTask[resolvedTaskId];
    const suggestTitle = (session: WorkspaceSessionState, history: ChatMessage[], model: string) => {
      const normalizedPrompt = resolveSkillSelections({
        text: promptContent, skills: state.skillCatalog.skills, providerId: provider,
      }).normalizedText;
      maybeSuggestUtilityTaskName({
        task: session.tasks.find((candidate) => candidate.id === resolvedTaskId),
        priorUserTurnCount: history.filter((message) => message.role === "user").length,
        prompt: normalizedPrompt || promptContent,
        history,
        lane: resolveAuxLaneRuntime({
          lane: "taskName", policy: turnSettings.auxiliaryInferencePolicy,
          shared: turnSettings.auxiliaryInferenceDefault, activeProviderId: provider,
        }),
        context: buildUtilityInferenceContext({ cwd: workspaceCwd, provider, model, settings: turnSettings, lane: "taskName" }),
        onTitle: (title) => get().renameTask({ taskId: resolvedTaskId, title, source: "auto" }),
      });
    };
    // Decided synchronously: a Chat send must not pass an await before its draft is cleared.
    const agentRunStart = !usageLimitResume && prepareAgentRunForSend({ set, workspaceId: taskWorkspaceId, taskId: resolvedTaskId,
      persistRecoveredDraft: (session) => persistWorkspaceSessionInBackground({ workspaceId: taskWorkspaceId, session }),
      resolveInitialContext: () => resolveAgentRunInitialContext({ getState: get, workspaceId: taskWorkspaceId, taskId: resolvedTaskId,
        prompt: promptContent, promptDraft, session: taskWorkspaceSession, fileContexts, imageContexts,
        includeLensCommentImages: state.settings.lensVisualCommentScreenshotsAsImageContext,
        informationContext: (lensState) => buildWorkspaceInformationReferencesRetrievedContext({ promptDraft, workspaceInformation: taskWorkspaceSession.workspaceInformation, lensState }) }),
      providerId: provider, prompt: promptContent, promptDraft,
      turnActive: Boolean(activeTurnId), queued: Boolean(queuedTurnToSend), turnOrigin, preservePromptDraft, queuedTurnId: queuedTurnToSend?.id, accounts: turnAccounts });
    let composerClearedForRun = false;
    if (agentRunStart) {
      const runQueuedTurn = queuedTurnToSend ? { taskId: resolvedTaskId, queuedTurnId: queuedTurnToSend.id } : null;
      const result = await steerQueueReservations.holdWhile(runQueuedTurn, agentRunStart);
      if (result?.status === "run-started") {
        if (runQueuedTurn) steerQueueReservations.markDelivered(runQueuedTurn);
        const session = getWorkspaceSessionForState({ state: get(), workspaceId: taskWorkspaceId });
        if (session) suggestTitle(session, existingHistory, resolveTurnModelForSend({ providerId: provider, runtimeOverrides: promptDraft.runtimeOverrides, settings: turnSettings }));
      }
      if (result) return result;
      // Hydration already cleared this draft; keep subsequent edits and recovery.
      composerClearedForRun = !preservePromptDraft && !queuedTurnToSend;
    }
    // When the watchdog offers continuation, submitting stops the quiet
    // turn and sends a fresh message. Confirmed activity and pending prompts
    // keep the regular steer and queue behavior.
    const activeTurnStalled =
      !!activeTurnId &&
      resolveProviderTurnDisplayState({
        activeTurnId,
        activity: get().providerTurnActivityByTask[resolvedTaskId],
      }) === "stalled";
    if (activeTurnId && activeTurnStalled) {
      get().abortTaskTurn({ taskId: resolvedTaskId });
    }
    // A steered queue item is reserved before the usage guard's `await`, so a concurrent steer, turn-end
    // draining and a removal's Undo all see it as taken. Every early return below lets it go and re-drains.
    const steerClaim = queuedTurnToSend && activeTurnId && !activeTurnStalled && submitIntent === "steer" ? { taskId: resolvedTaskId, queuedTurnId: queuedTurnToSend.id } : null;
    if (steerClaim && !steerQueueReservations.reserve(steerClaim)) return { status: "blocked" } satisfies SendUserMessageResult;
    const dropSteerClaim = <T>(result: T): T => {
      if (steerClaim) { steerQueueReservations.release(steerClaim); drainQueueAfterSteerSettled({ workspaceId: taskWorkspaceId, taskId: resolvedTaskId }); }
      return result;
    };
    if (activeTurnId && !activeTurnStalled && submitIntent === "steer") {
      const activeTurnAssistantMessage = [...existingHistory]
        .reverse()
        .find(
          (message) =>
            message.turnId === activeTurnId && message.role === "assistant",
        );
      const steerAccountUsageBlock = activeTurnAssistantMessage?.nativeProviderSessionId ? await guardSendAgainstAccountUsage(
        get,
        providerOverride ??
          task?.provider ??
          state.draftProvider ??
          "claude-code",
        { model: activeTurnAssistantMessage?.model, accountProfileId: activeTurnAssistantMessage.nativeAccountProfileId ?? "system-default" },
      ) : null;
      if (steerAccountUsageBlock) return dropSteerClaim(steerAccountUsageBlock);
    }
    // A queued item dispatched during a live turn is already in line to
    // auto-dispatch, so sending it here would duplicate it — unless the
    // caller explicitly asked to steer, which promotes it into the running
    // turn instead of waiting (see the steer branch below). An item whose
    // own steer is still in flight is off limits to every path, steer
    // included: the provider may be about to accept it.
    if (
      queuedTurnToSend &&
      ((!steerClaim && steerQueueReservations.blocksDispatch({
        taskId: resolvedTaskId,
        queuedTurnId: queuedTurnToSend.id,
      })) ||
        (activeTurnId && !activeTurnStalled && submitIntent !== "steer"))
    ) {
      return { status: "blocked" } satisfies SendUserMessageResult;
    }
    if (activeTurnId && !activeTurnStalled && submitIntent === "steer") {
      // Mid-turn steering: an explicit user choice (Enter, mirroring
      // Codex CLI), not a priority/fallback pair with queueing (Tab).
      // Every eligibility gate below is a hard requirement — if any
      // fails, this returns `steer-unavailable` immediately and does
      // NOT fall through to the queue path. The caller decides what to
      // do with that (e.g. tell the user to press Tab to queue).
      const steerTurn = window.api?.provider?.steerTurn;
      if (!steerTurn) {
        return dropSteerClaim({
          status: "steer-unavailable",
          taskId: resolvedTaskId,
          workspaceId: taskWorkspaceId,
          message: i18n.t("notifications:appStoreSendUserMessage.midTurnSteeringIsNotAvailableInThisBuild"),
        } satisfies SendUserMessageResult);
      }
      const steeringContext = resolveMidTurnSteeringContext({
        activeTurnId,
        activity: state.providerTurnActivityByTask[resolvedTaskId],
        fallbackProviderId: provider,
        messages: existingHistory,
        hasAttachments:
          (promptDraft.attachments?.length ?? 0) > 0 ||
          (promptDraft.attachedFilePaths?.length ?? 0) > 0,
      });
      if (steeringContext.unavailableMessage) {
        return dropSteerClaim({
          status: "steer-unavailable",
          taskId: resolvedTaskId,
          workspaceId: taskWorkspaceId,
          message: steeringContext.unavailableMessage,
        } satisfies SendUserMessageResult);
      }
      if (declinePendingApprovals && !(await declinePendingApprovals())) return dropSteerClaim({ status: "blocked" } satisfies SendUserMessageResult);
      const activeTurnProvider = steeringContext.providerId;
      const clientMessageId = crypto.randomUUID();
      const steerResult = await steerQueueReservations.submitSteer({
        taskId: resolvedTaskId,
        queuedTurnId: queuedTurnToSend?.id,
        send: steerTurn,
        request: {
          turnId: activeTurnId,
          text: promptContent,
          enabled: Boolean(declinePendingApprovals) || get().settings.midTurnSteeringEnabled,
          clientMessageId,
          questionReply: promptDraft.questionReply,
        },
      });
      if (!steerResult.ok) {
        // The steered item is back in the queue (rejected) or held out of
        // automatic dispatch (unconfirmed). Either way the turn it was
        // aimed at may have finished while the provider was deciding, so
        // re-check the queue: turn completion already ran and skipped it.
        drainQueueAfterSteerSettled({
          workspaceId: taskWorkspaceId,
          taskId: resolvedTaskId,
        });
        return buildFailedSteerResult({
          result: steerResult,
          taskId: resolvedTaskId,
          workspaceId: taskWorkspaceId,
        });
      }
      set((nextState) =>
        applySteeredTurnState({
          state: nextState,
          workspaceId: taskWorkspaceId,
          taskId: resolvedTaskId,
          turnId: activeTurnId,
          providerId: activeTurnProvider,
          content: promptContent,
          clientMessageId,
          storedDraft: storedPromptDraftForTask,
          sourceDraft: sourcePromptDraft,
          sentDraft: promptDraft,
          preservePromptDraft,
          steeredQueuedTurn: queuedTurnToSend,
          incrementWorkspaceSnapshotVersion,
        }),
      );
      // Runs after the state update above has taken the steered item out
      // of the queue, so a drain here can never re-send it.
      drainQueueAfterSteerSettled({
        workspaceId: taskWorkspaceId,
        taskId: resolvedTaskId,
      });
      return {
        status: "steered",
        taskId: resolvedTaskId,
        workspaceId: taskWorkspaceId,
        turnId: activeTurnId,
      } satisfies SendUserMessageResult;
    }
    if (activeTurnId && !activeTurnStalled) {
      // submitIntent is "queue" or omitted: queue unconditionally, with
      // no steer attempt at all — this is byte-for-byte the pre-steering
      // behavior for every caller that doesn't explicitly opt into
      // "steer" (suggestion clicks, etc.).
      const queuedTurn = buildQueuedTurnFromDraft({
        draft: promptDraft,
        settings: turnSettings,
        sourceTurnId: activeTurnId,
        content: promptContent,
        ...(promptDraft.runtimeOverrides?.autoRouting === true
          ? { autoRouting: true }
          : {
              // Pin the selection at queue time so switching provider/model
              // while the current turn streams never retargets queued turns.
              providerId: provider,
              model: resolveTurnModelForSend({
                providerId: provider,
                runtimeOverrides: promptDraft.runtimeOverrides,
                settings: turnSettings,
              }),
            }),
      });
      const storedDraft =
        taskWorkspaceSession.promptDraftByTask[resolvedTaskId] ??
        sourcePromptDraft;
      const queuedPromptDraft = normalizePromptDraftForStorage({
        ...storedDraft,
        ...(preservePromptDraft
          ? {}
          : {
              text: "",
              attachedFilePaths: [],
              attachments: [],
              promptBatch: undefined,
            }),
        queuedTurns: [...(storedDraft.queuedTurns ?? []), queuedTurn],
        queuedNextTurn: undefined,
      });
      set((nextState) => {
        if (taskWorkspaceId === nextState.activeWorkspaceId) {
          return {
            promptDraftByTask: {
              ...nextState.promptDraftByTask,
              [resolvedTaskId]: queuedPromptDraft,
            },
            workspaceSnapshotVersion:
              incrementWorkspaceSnapshotVersion(nextState),
          };
        }

        const cachedSession =
          nextState.workspaceRuntimeCacheById[taskWorkspaceId];
        if (!cachedSession) {
          return nextState;
        }

        return {
          workspaceRuntimeCacheById: {
            ...nextState.workspaceRuntimeCacheById,
            [taskWorkspaceId]: {
              ...cachedSession,
              promptDraftByTask: {
                ...cachedSession.promptDraftByTask,
                [resolvedTaskId]: queuedPromptDraft,
              },
            },
          },
        };
      });
      return {
        status: "queued",
        taskId: resolvedTaskId,
        workspaceId: taskWorkspaceId,
      } satisfies SendUserMessageResult;
    }
    if (!hasPromptDraftPayload(promptDraft)) {
      return { status: "blocked" } satisfies SendUserMessageResult;
    }

    const updatePromptDraftsForWorkspace = (
      draftsByTaskId: Record<string, PromptDraft>,
    ) => {
      set((nextState) => {
        if (taskWorkspaceId === nextState.activeWorkspaceId) {
          return {
            promptDraftByTask: {
              ...nextState.promptDraftByTask,
              ...draftsByTaskId,
            },
            workspaceSnapshotVersion:
              incrementWorkspaceSnapshotVersion(nextState),
          };
        }

        const cachedSession =
          nextState.workspaceRuntimeCacheById[taskWorkspaceId];
        if (!cachedSession) {
          return nextState;
        }

        return {
          workspaceRuntimeCacheById: {
            ...nextState.workspaceRuntimeCacheById,
            [taskWorkspaceId]: {
              ...cachedSession,
              promptDraftByTask: {
                ...cachedSession.promptDraftByTask,
                ...draftsByTaskId,
              },
            },
          },
        };
      });
    };

    // Manual queued-turn dispatch keeps the composer draft intact and
    // only removes the dispatched item from the queue; a normal send
    // clears the submitted draft.
    const preservedQueuedDispatchDraft = buildPreservedQueuedDraft({
      sourceDraft: storedPromptDraftForTask ?? sourcePromptDraft,
      queuedTurn: queuedTurnToSend,
      queuedTurns: codexGoalQueuedTurns,
      remainingQueuedTurns,
    });
    const draftAfterSend = (currentDraft?: PromptDraft) =>
      resolvePromptDraftAfterSend({ currentDraft, storedDraft: storedPromptDraftForTask, sourceDraft: sourcePromptDraft,
        sentDraft: promptDraft, preservePromptDraft: Boolean(usageLimitResume) || preservePromptDraft || composerClearedForRun, preservedQueuedDraft: preservedQueuedDispatchDraft, queuedTurns: codexGoalQueuedTurns });

    const submittedPromptDraft = createSubmittedPromptDraftLifecycle({
      taskId: resolvedTaskId,
      sourceTaskId: sourcePromptDraftTaskId,
      preservePromptDraft,
      promptDraft,
      composerDraft,
      sourcePromptDraft,
      storedDraft: storedPromptDraftForTask,
      preservedQueuedDispatchDraft,
      queuedTurns: codexGoalQueuedTurns,
      queuedTurnToSend,
      updateDrafts: updatePromptDraftsForWorkspace, composerClearedAtSend: composerClearedForRun,
      ...guardTypedTextDuringSend({ get, set, taskId: resolvedTaskId, workspaceId: taskWorkspaceId, draft: promptDraft }),
    });

    // A reserved send keeps its queue item on disk until the host claims it.
    if (!usageLimitResume) submittedPromptDraft.clear();

    try {
      // A queued turn's stored model (queue-time selection) wins over the
      // composer's current override; see resolveTurnModelForSend.
      let activeModel = resolveTurnModelForSend({
        providerId: provider,
        queuedTurnModel: queuedTurnToSend?.autoRouting
          ? undefined
          : queuedTurnToSend?.model,
        runtimeOverrides: promptDraft.runtimeOverrides,
        settings: turnSettings,
      });

      const { fileContexts: resolvedFileContexts, delivery: resolvedDelivery } = await resolveDraftFileContexts({
        promptDraft, session: taskWorkspaceSession, workspaceRootPath: workspaceCwd, fileContexts,
      });
      // Only an immediate chat send labels its attachments: a queued or
      // scheduled dispatch and a usage-limit resume record nothing.
      let attachmentDelivery = !queuedTurnToSend && !usageLimitResume && resolvedDelivery.length > 0 ? resolvedDelivery : undefined;
      const resolvedImageContexts = getDraftImageContexts({
        promptDraft,
        imageContexts,
        includeLensCommentImages:
          state.settings.lensVisualCommentScreenshotsAsImageContext,
      });
      state = get();
      const latestWorkspaceSession = getWorkspaceSessionForState({
        state,
        workspaceId: taskWorkspaceId,
      });
      if (!latestWorkspaceSession) {
        submittedPromptDraft.restore();
        return { status: "blocked" } satisfies SendUserMessageResult;
      }
      const latestHistory = withoutPriorAttempt(latestWorkspaceSession.messagesByTask[resolvedTaskId] ?? existingHistory);
      if (latestWorkspaceSession.activeTurnIdsByTask[resolvedTaskId]) {
        submittedPromptDraft.restore();
        return { status: "blocked" } satisfies SendUserMessageResult;
      }
      const approvalPending = Boolean(findLatestPendingApproval({ messages: latestHistory }));
      if (approvalPending || findLatestPendingUserInput({ messages: latestHistory, blockingOnly: true })) {
        submittedPromptDraft.restore();
        return { status: "blocked", ...(approvalPending ? { reason: "approval-pending" as const } : {}) } satisfies SendUserMessageResult;
      }

      const autoRoutingDecision = await resolveAutoRoutingForSend({
        workspaceId: taskWorkspaceId,
        taskId: resolvedTaskId,
        state,
        promptDraft,
        provider,
        activeModel,
        prompt: promptContent,
        history: latestHistory,
        fileContextCount: resolvedFileContexts.length,
        workspaceCwd,
        // The classifier can take seconds; the transcript shows the prompt meanwhile.
        pendingRow: { turnId, message: { content: promptContent, displayContent: promptDisplayContent, displayParts: promptDisplayParts,
          questionReply: promptDraft.questionReply,
          fileContexts: resolvedFileContexts, imageContexts: resolvedImageContexts, dispatchedFromQueue: Boolean(queuedTurnToSend),
          attachmentDelivery } },
      });
      const afterRouting = get();
      const routedSession = getWorkspaceSessionForState({
        state: afterRouting,
        workspaceId: taskWorkspaceId,
      });
      if (
        !routedSession?.tasks.some((entry) => entry.id === resolvedTaskId) ||
        routedSession.activeTurnIdsByTask[resolvedTaskId] ||
        (autoRoutingDecision && !afterRouting.settings.autoRoutingEnabled)
      ) {
        submittedPromptDraft.restore();
        return { status: "blocked" } satisfies SendUserMessageResult;
      }
      if (autoRoutingDecision) {
        provider = autoRoutingDecision.providerId;
        activeModel = autoRoutingDecision.model;
      }
      attachmentDelivery = await labelNativeImageAttachments({ records: attachmentDelivery, providerId: provider, model: activeModel, codexRuntime: { binaryPath: turnSettings.codexBinaryPath, accountProfileId: selectedProviderAccount("codex", turnAccounts) } });
      if (!hasActiveTurn || activeTurnStalled) {
        const accountUsageBlock = await guardSendAgainstAccountUsage(
          get,
          provider,
          { model: activeModel, accountProfileId: selectedProviderAccount(provider, turnAccounts) },
        );
        if (accountUsageBlock) {
          submittedPromptDraft.restore();
          return accountUsageBlock;
        }
      }
      if (autoRoutingDecision && autoRoutingDecision.source !== "disabled") {
        const record = buildAutoRoutingDecisionRecord({
          decision: autoRoutingDecision,
          prompt: promptContent,
          turnId,
        });
        set((current) => ({
          autoRoutingDecisionByTask: {
            ...current.autoRoutingDecisionByTask,
            [resolvedTaskId]: record,
          },
        }));
      }

      const skillSelection = resolveSkillSelections({
        text: promptContent,
        skills: state.skillCatalog.skills,
        providerId: provider,
      });
      const normalizedPrompt = skillSelection.normalizedText;

      const pendingHistory = loadTaskProviderRequestHistory({
        workspaceId: taskWorkspaceId, taskId: resolvedTaskId, fallbackHistory: latestHistory,
        readSession: () => getWorkspaceSessionForState({ state: get(), workspaceId: taskWorkspaceId }),
        providerId: provider, accountProfileId: selectedProviderAccount(provider, turnAccounts),
        filterMessages: withoutPriorAttempt,
      });
      const preparedHistory = pendingHistory instanceof Promise ? await pendingHistory : pendingHistory;
      if (!preparedHistory || (idleCompact && (provider !== "codex" || preparedHistory.cursor?.nativeSessionId !== idleCompact.nativeId ||
        !idleCompact.isCurrent())) || (usageLimitResume && !usageLimitResume.isCurrent())) {
        submittedPromptDraft.restore();
        return { status: "blocked" } satisfies SendUserMessageResult;
      }
      const { session: sendSession, cursor: providerSessionCursor, window: sendHistory, requestHistory } = preparedHistory;
      suggestTitle(sendSession, sendHistory, activeModel);
      const providerSession = sendSession.providerSessionByTask[resolvedTaskId];
      const taskWorkspaceTasks = sendSession.tasks;
      let taskWorkspaceInformation = sendSession.workspaceInformation;

      // ── Information panel auto-fill ───────────────────────────────────────
      // Detect registerable resources (Jira/PR/Confluence/Figma/Slack/
      // Storybook/Amplify URLs) in the submitted prompt and register them
      // before the turn context is built, so this turn's injected context
      // already includes them. Dedup is keyed on canonical identity (e.g.
      // Jira issue key), not the raw URL, so re-sent links are no-ops.
      if (!taskWorkspace.isDefault) {
        const detectedPromptResources =
          detectWorkspaceResourcesInText(promptContent);
        if (detectedPromptResources.length > 0) {
          const autofill = applyDetectedWorkspaceResources({
            current: taskWorkspaceInformation,
            detected: detectedPromptResources,
          });
          if (autofill.state !== taskWorkspaceInformation) {
            taskWorkspaceInformation = autofill.state;
            get().applyExternalWorkspaceInformationUpdate({
              workspaceId: taskWorkspaceId,
              workspaceInformation: autofill.state,
            });
            const sessionForPersist = getWorkspaceSessionForState({
              state: get(),
              workspaceId: taskWorkspaceId,
            });
            if (sessionForPersist) {
              persistWorkspaceSessionInBackground({
                workspaceId: taskWorkspaceId,
                session: sessionForPersist,
              });
            }
          }
        }
      }

      // ── PR context staleness gate ──────────────────────────────────────────
      // A PR-context attachment is evidence about one commit. Once the PR
      // head moves, that evidence is withheld from the turn until the user
      // refreshes it in the PR context dialog — an agent acting on a CI log
      // from a superseded commit is worse than one with no log at all.
      const currentWorkspacePr =
        state.workspacePrInfoById[taskWorkspaceId]?.pr ?? null;
      const { fresh: freshSourceContexts } = partitionStalePrContexts({
        // A turn-scoped part an earlier build saved (an agent run stage) never
        // rides along with a user's turn.
        parts: withoutTurnScopedContexts(task.sourceContexts ?? []),
        currentPrUrl: currentWorkspacePr?.url ?? null,
        currentHeadSha: currentWorkspacePr?.headRefOid ?? null,
      });

      const retrievedContextParts: CanonicalRetrievedContextPart[] = [
        ...collectLensLogContext(promptDraft),
        ...collectInlineRenderCommentContext(promptDraft),
        ...buildCurrentTaskAwarenessRetrievedContextParts({
          workspaceId: taskWorkspaceId,
          workspaceName: taskWorkspace.workspaceName,
          workspacePath: workspaceCwd,
          workspaceBranch: taskWorkspace.workspaceBranch,
          repositoryName: taskWorkspace.repositoryName,
          repositoryPath: taskWorkspace.repositoryPath,
          taskId: resolvedTaskId,
          tasks: taskWorkspaceTasks,
          workspaceInformation: taskWorkspaceInformation,
        }),
        ...freshSourceContexts,
      ];
      // ── Memory, subagent receipts, handoff record: cross-turn state from main ──
      const deliveredAnswers: DelegatedTaskAnswerRef[] = [];
      retrievedContextParts.push(
        ...(await collectTurnStartRetrievedContextParts({
          workspaceId: taskWorkspaceId, turnId, providerSession: providerSessionCursor,
          repositoryPath: taskWorkspace.repositoryPath,
          parentTaskId: resolvedTaskId,
          history: sendHistory, deliveredAnswers,
          prompt: normalizedPrompt || promptContent,
          promptDraft,
        })),
      );
      // `@lens` references resolve against the live Lens browser state.
      let lensReferenceState: LensReferenceState | null = null;
      if (promptDraftReferencesLens(promptDraft)) {
        try {
          const lensStateResult = await window.api?.lens?.getState?.({
            workspaceId: taskWorkspaceId,
          });
          lensReferenceState =
            lensStateResult?.ok && lensStateResult.state
              ? lensStateResult.state
              : null;
        } catch {
          lensReferenceState = null;
        }
      }
      const workspaceInformationReferencesContext =
        buildWorkspaceInformationReferencesRetrievedContext({
          promptDraft,
          workspaceInformation: taskWorkspaceInformation,
          lensState: lensReferenceState,
        });
      if (workspaceInformationReferencesContext) {
        retrievedContextParts.push(workspaceInformationReferencesContext);
      }
      retrievedContextParts.push(...(await collectTaskReferenceContextParts({
        getState: get, prompt: normalizedPrompt || promptContent, promptDraft,
        currentTaskId: resolvedTaskId, tasks: taskWorkspaceTasks,
        messagesByTask: sendSession.messagesByTask,
      })));
      // Documents attached from other workspaces travel as their pinned revision.
      retrievedContextParts.push(...(await collectAttachedDocumentContextParts({ promptDraft })));
      // Edits to this task's documents since its last turn travel as a diff.
      retrievedContextParts.push(...(await collectWorkspaceDocumentEditContextParts({ workspaceId: taskWorkspaceId, rootPath: workspaceCwd ?? "", taskId: resolvedTaskId })));
      // State this task's inline pages reported, labelled as untrusted page data.
      retrievedContextParts.push(...(await collectInlineRenderContextParts({ workspaceId: taskWorkspaceId, taskId: resolvedTaskId })));
      // What this task's MCP App views reported since its last turn, as untrusted data.
      retrievedContextParts.push(...takeMcpAppModelContextParts(resolvedTaskId));
      // ──────────────────────────────────────────────────────────────────────

      const modelRuntimeSettings = applyModelRuntimePreference({
        settings: selectEffectiveSettings(get(), taskWorkspace.repositoryPath),
        providerId: provider,
        model: activeModel,
      });
      const resolvedPromptDraftRuntimeState = resolvePromptDraftRuntimeState({
        promptDraft,
        fallback: modelRuntimeSettings,
      });
      const providerRuntimeOptions = buildProviderRuntimeOptions({
        provider,
        model: activeModel,
        settings: {
          ...modelRuntimeSettings,
          ...resolvedPromptDraftRuntimeState,
          ...turnAccounts,
          codexFastMode:
            resolvedPromptDraftRuntimeState.codexFastMode ??
            modelRuntimeSettings.codexFastMode,
          cursorFastMode:
            resolvedPromptDraftRuntimeState.cursorFastMode ??
            modelRuntimeSettings.cursorFastMode,
          ...(autoRoutingDecision?.claudeEffort
            ? { claudeEffort: autoRoutingDecision.claudeEffort }
            : {}),
          ...(autoRoutingDecision?.codexReasoningEffort
            ? {
                codexReasoningEffort: autoRoutingDecision.codexReasoningEffort,
              }
            : {}),
        },
        boundSecretIds: resolvedPromptDraftRuntimeState.boundSecretIds,
        providerSession,
      });
      const modelInfo = resolveTurnModelInfo({
        providerId: provider,
        runtimeOptions: providerRuntimeOptions,
      });
      const conversation = buildCanonicalConversationRequest({
        turnId,
        taskId: resolvedTaskId,
        workspaceId: taskWorkspaceId,
        providerId: provider,
        model: activeModel,
        ...requestHistory,
        userInput: normalizedPrompt,
        mode: "chat",
        fileContexts:
          resolvedFileContexts.length > 0 ? resolvedFileContexts : undefined,
        imageContexts:
          resolvedImageContexts.length > 0 ? resolvedImageContexts : undefined,
        skillContexts: skillSelection.selectedSkills,
        nativeSessionId: providerSessionCursor?.nativeSessionId ?? null,
        syncedThroughMessageId: providerSessionCursor?.syncedThroughMessageId ?? null,
        syncedThroughMessageIdBySession: providerSessionCursor?.syncedThroughMessageIdBySession,
        retrievedContextParts,
      });
      const prompt = normalizedPrompt;
      if (usageLimitResume && !usageLimitResume.isCurrent()) return { status: "blocked" };
      submittedPromptDraft.commit();
      // A message is real activity: it brings a settled workspace back, and
      // the Work queue's merge rule only settles after a merge that follows it.
      set((nextState) => ({
        workspaceSettlementById: noteWorkspaceMessage(
          nextState.workspaceSettlementById,
          taskWorkspaceId,
          new Date().toISOString(),
        ),
      }));

      if (taskWorkspaceId === get().activeWorkspaceId) {
        set((nextState) => {
          const pendingTurnState = buildPendingProviderTurnState({
            tasks: nextState.tasks,
            messagesByTask: nextState.messagesByTask,
            messageCountByTask: nextState.messageCountByTask,
            activeTurnIdsByTask: nextState.activeTurnIdsByTask,
            taskWorkspaceIdById: nextState.taskWorkspaceIdById,
            workspaceSnapshotVersion: nextState.workspaceSnapshotVersion,
            taskId: resolvedTaskId,
            taskWorkspaceId,
            turnId,
            provider,
            activeModel,
            modelInfo,
            content: promptContent,
            displayContent: promptDisplayContent,
            displayParts: promptDisplayParts,
            questionReply: promptDraft.questionReply,
            fileContexts:
              resolvedFileContexts.length > 0
                ? resolvedFileContexts
                : undefined,
            imageContexts:
              resolvedImageContexts.length > 0
                ? resolvedImageContexts
                : undefined,
            attachmentDelivery,
            ...(queuedTurnToSend ? { dispatchedFromQueue: true } : {}),
            ...(usageLimitResume ? { replaceUnsentAttempt: true } : {}),
          });

          return {
            ...pendingTurnState,
            promptDraftByTask: {
              ...nextState.promptDraftByTask,
              // Queued-turn dispatch: the composer draft was already
              // preserved (queue trimmed) by the optimistic clear — keep
              // whatever is current instead of clearing it.
              [resolvedTaskId]: draftAfterSend(
                nextState.promptDraftByTask[resolvedTaskId],
              ),
              ...(!preservePromptDraft &&
              sourcePromptDraftTaskId !== resolvedTaskId
                ? {
                    [sourcePromptDraftTaskId]: buildClearedPromptDraft(
                      nextState.promptDraftByTask[sourcePromptDraftTaskId] ??
                        sourcePromptDraft,
                    ),
                  }
                : {}),
            },
          };
        });
      } else {
        set((nextState) => {
          const cachedSession =
            nextState.workspaceRuntimeCacheById[taskWorkspaceId];
          if (!cachedSession) {
            return nextState;
          }

          const pendingTurnState = buildPendingProviderTurnState({
            tasks: cachedSession.tasks,
            messagesByTask: cachedSession.messagesByTask,
            messageCountByTask: cachedSession.messageCountByTask,
            activeTurnIdsByTask: cachedSession.activeTurnIdsByTask,
            taskWorkspaceIdById: nextState.taskWorkspaceIdById,
            workspaceSnapshotVersion: nextState.workspaceSnapshotVersion,
            taskId: resolvedTaskId,
            taskWorkspaceId,
            turnId,
            provider,
            activeModel,
            modelInfo,
            content: promptContent,
            displayContent: promptDisplayContent,
            displayParts: promptDisplayParts,
            questionReply: promptDraft.questionReply,
            fileContexts:
              resolvedFileContexts.length > 0
                ? resolvedFileContexts
                : undefined,
            imageContexts:
              resolvedImageContexts.length > 0
                ? resolvedImageContexts
                : undefined,
            attachmentDelivery,
            ...(queuedTurnToSend ? { dispatchedFromQueue: true } : {}),
            ...(usageLimitResume ? { replaceUnsentAttempt: true } : {}),
          });

          return {
            workspaceRuntimeCacheById: {
              ...nextState.workspaceRuntimeCacheById,
              [taskWorkspaceId]: {
                ...cachedSession,
                tasks: pendingTurnState.tasks,
                messagesByTask: pendingTurnState.messagesByTask,
                messageCountByTask: pendingTurnState.messageCountByTask,
                activeTurnIdsByTask: pendingTurnState.activeTurnIdsByTask,
                promptDraftByTask: {
                  ...cachedSession.promptDraftByTask,
                  [resolvedTaskId]: draftAfterSend(
                    cachedSession.promptDraftByTask[resolvedTaskId],
                  ),
                },
              },
            },
          };
        });

        const inactiveWorkspaceSession =
          get().workspaceRuntimeCacheById[taskWorkspaceId];
        if (inactiveWorkspaceSession) {
          scheduleWorkspaceSnapshotPersist({
            workspaceId: taskWorkspaceId,
            workspaceName: resolveWorkspaceName({
              state: get(),
              workspaceId: taskWorkspaceId,
            }),
            activeTaskId: inactiveWorkspaceSession.activeTaskId,
            tasks: inactiveWorkspaceSession.tasks,
            messagesByTask: inactiveWorkspaceSession.messagesByTask,
            promptDraftByTask: inactiveWorkspaceSession.promptDraftByTask,
            reviewCommentsByTask: inactiveWorkspaceSession.reviewCommentsByTask,
            workspaceInformation: inactiveWorkspaceSession.workspaceInformation,
            editorTabs: inactiveWorkspaceSession.editorTabs,
            activeEditorTabId: inactiveWorkspaceSession.activeEditorTabId,
            terminalTabs: inactiveWorkspaceSession.terminalTabs,
            activeTerminalTabId: inactiveWorkspaceSession.activeTerminalTabId,
            terminalDocked: inactiveWorkspaceSession.terminalDocked,
            cliSessionTabs: inactiveWorkspaceSession.cliSessionTabs,
            activeCliSessionTabId:
              inactiveWorkspaceSession.activeCliSessionTabId,
            activeSurface: inactiveWorkspaceSession.activeSurface,
            openTaskTabIds: inactiveWorkspaceSession.openTaskTabIds,
            lensTabs: inactiveWorkspaceSession.lensTabs,
            mcpAppTabs: inactiveWorkspaceSession.mcpAppTabs,
            paneTabMeta: inactiveWorkspaceSession.paneTabMeta,
            dockLayout: inactiveWorkspaceSession.dockLayout,
            providerSessionByTask:
              inactiveWorkspaceSession.providerSessionByTask,
          });
        }
      }
      // Same tick as the row insert: Auto's pending row hands straight over.
      endPendingAutoRoute({ taskId: resolvedTaskId, id: turnId });
      if (!usageLimitResume) endUsageLimitPauseOnTurnStart(get, resolvedTaskId, turnOrigin);

      const turnActivityStartedAt = Date.now();
      // The usage meter's cadence is driven by real turn activity rather
      // than a wall clock, and this is the authoritative "this provider's
      // quota is being spent now" signal.
      noteRateLimitsProviderActivity(provider, turnActivityStartedAt);
      set((nextState) => ({
        providerTurnActivityByTask: startProviderTurnActivity({
          activityByTask: nextState.providerTurnActivityByTask,
          taskId: resolvedTaskId,
          turnId,
          providerId: provider,
          now: turnActivityStartedAt,
        }),
      }));
      scheduleProviderTurnStallTimer({
        taskId: resolvedTaskId,
        turnId,
        lastEventAt: turnActivityStartedAt,
      });

      const providerBrowserFallbackTracker = createProviderBrowserFallbackTracker({
        prompt,
        providerId: provider,
        turnOrigin,
        runtimeOptions: providerRuntimeOptions,
        runtimeOverrides: promptDraft.runtimeOverrides,
      });
      const providerTurnEventController = createProviderTurnEventController({
        onFlushError: (failure) => reportProviderEventConsumerFailure({ ...failure, provider, taskId: resolvedTaskId, turnId }),
        onEventArrived: () => {
          // Keeps a long-running turn inside the active usage tier
          // without a store write; the policy only re-arms its loop on
          // the quiet-to-active transition.
          noteRateLimitsProviderActivity(provider);
          reportProviderTurnLiveness({
            taskId: resolvedTaskId,
            turnId,
          });
        },
        flushEvents: (pendingEvents) => {
          providerBrowserFallbackTracker.observe(pendingEvents);
          if (eventsIndicateFileEdits(pendingEvents)) {
            recordTurnFileEdits(turnId);
          }
          let persistInactiveWorkspaceSession: {
            workspaceId: string;
            session: WorkspaceSessionState;
          } | null = null;
          let updatedSession: WorkspaceSessionState | null = null;
          const currentState = get();
          const applied = applyPendingProviderEventsToStoreState({
            state: currentState,
            taskWorkspaceId,
            taskId: resolvedTaskId,
            events: pendingEvents,
            provider,
            model: activeModel,
            turnId,
          });
          // Resolve the turn against the task's owning workspace
          // session (runtime cache when inactive) — `state.activeTurnIdsByTask`
          // only reflects the active workspace, so checking it directly
          // froze activity updates and disarmed stall detection for
          // turns running in a backgrounded workspace.
          const owningTurnSession = getWorkspaceSessionForState({
            state: currentState,
            workspaceId: taskWorkspaceId,
          });
          const turnStillActive =
            owningTurnSession?.activeTurnIdsByTask[resolvedTaskId] === turnId;
          const turnActivityPatch = turnStillActive
            ? buildTurnActivityFlushPatch({
                activityByTask: currentState.providerTurnActivityByTask,
                retainedByTask: currentState.retainedTurnActivityByTask,
                taskId: resolvedTaskId,
                turnId,
                providerId: provider,
                events: pendingEvents,
              })
            : null;
          const nextTurnActivityByTask =
            turnActivityPatch?.providerTurnActivityByTask ??
            currentState.providerTurnActivityByTask;
          persistInactiveWorkspaceSession =
            applied.persistInactiveWorkspaceSession;
          updatedSession = applied.updatedSession;
          if (applied.stateChanged || turnActivityPatch) {
            set({
              ...applied.statePatch,
              ...turnActivityPatch,
            });
          }
          const done = pendingEvents.findLast((event) => event.type === "done");
          if (turnStillActive && done) {
            clearProviderTurnStallTimer(resolvedTaskId);
          } else if (turnStillActive) {
            const nextActivity = nextTurnActivityByTask[resolvedTaskId];
            if (nextActivity) {
              scheduleProviderTurnStallTimer({
                taskId: resolvedTaskId,
                turnId,
                lastEventAt: nextActivity.lastEventAt,
              });
            }
          }
          const persistedInactiveWorkspaceSession =
            persistInactiveWorkspaceSession as {
              workspaceId: string;
              session: WorkspaceSessionState;
            } | null;
          const latestState = get();
          if (persistedInactiveWorkspaceSession !== null) {
            const persisted = persistedInactiveWorkspaceSession.session;
            scheduleWorkspaceSnapshotPersist({
              workspaceId: persistedInactiveWorkspaceSession.workspaceId,
              workspaceName: resolveWorkspaceName({
                state: latestState,
                workspaceId: persistedInactiveWorkspaceSession.workspaceId,
              }),
              activeTaskId: persisted.activeTaskId,
              tasks: persisted.tasks,
              messagesByTask: persisted.messagesByTask,
              promptDraftByTask: persisted.promptDraftByTask,
              reviewCommentsByTask: persisted.reviewCommentsByTask,
              workspaceInformation: persisted.workspaceInformation,
              editorTabs: persisted.editorTabs,
              activeEditorTabId: persisted.activeEditorTabId,
              terminalTabs: persisted.terminalTabs,
              activeTerminalTabId: persisted.activeTerminalTabId,
              terminalDocked: persisted.terminalDocked,
              cliSessionTabs: persisted.cliSessionTabs,
              activeCliSessionTabId: persisted.activeCliSessionTabId,
              activeSurface: persisted.activeSurface,
              openTaskTabIds: persisted.openTaskTabIds,
              lensTabs: persisted.lensTabs,
              mcpAppTabs: persisted.mcpAppTabs,
              paneTabMeta: persisted.paneTabMeta,
              dockLayout: persisted.dockLayout,
              providerSessionByTask: persisted.providerSessionByTask,
            });
          }
          const notificationSession =
            updatedSession as WorkspaceSessionState | null;
          let notificationWrites: Promise<unknown> = Promise.resolve();
          if (notificationSession) {
            const notificationsToPersist = buildApprovalNotificationInputs({
              state: latestState,
              session: notificationSession,
              workspaceId: taskWorkspaceId,
              taskId: resolvedTaskId,
              turnId,
              provider,
              events: pendingEvents,
              trustedTools: latestState.settings.trustedTools,
            });
            notificationsToPersist.push(
              ...buildUserInputNotificationInputs({
                state: latestState,
                session: notificationSession,
                workspaceId: taskWorkspaceId,
                taskId: resolvedTaskId,
                turnId,
                provider,
                events: pendingEvents,
              }),
            );
            const failureNotification = buildTaskTurnFailedNotificationInput({
              state: latestState,
              session: notificationSession,
              workspaceId: taskWorkspaceId,
              taskId: resolvedTaskId,
              turnId,
              provider,
              events: pendingEvents,
            });
            if (failureNotification) {
              notificationsToPersist.push(failureNotification);
            } else {
              const completionNotification =
                buildTaskTurnCompletedNotificationInput({
                  state: latestState,
                  session: notificationSession,
                  workspaceId: taskWorkspaceId,
                  taskId: resolvedTaskId,
                  turnId,
                  provider,
                  events: pendingEvents,
                });
              if (completionNotification) {
                notificationsToPersist.push(completionNotification);
              }
            }
            if (notificationsToPersist.length > 0) {
              notificationWrites = persistNotifications(notificationsToPersist);
            }
            const trustedApprovalResponses = findTrustedApprovalResponses({
              session: notificationSession,
              taskId: resolvedTaskId,
              events: pendingEvents,
              trustedTools: latestState.settings.trustedTools,
            });
            for (const response of trustedApprovalResponses) {
              void latestState.resolveApproval({
                taskId: resolvedTaskId,
                ...response,
                approved: true, decidedBy: { source: "rule", reason: "trusted-tool" },
              });
            }
          }
          // Keep durable interaction needs aligned with the task
          // window: requests answered elsewhere (managed host, trusted
          // auto-approval) stop being actionable right away, and a turn
          // that ended can no longer accept an answer at all.
          void notificationWrites.then(() => {
            // Read the session again: a trusted auto-approval may have
            // answered the request while the notification was still
            // being written.
            const settled =
              getWorkspaceSessionForState({
                state: get(),
                workspaceId: taskWorkspaceId,
              }) ?? notificationSession;
            attentionSync.syncTaskInteractions({
              taskId: resolvedTaskId,
              messages: settled?.messagesByTask[resolvedTaskId] ?? [],
              endedTurnId: applied.turnCompleted ? turnId : undefined,
            });
          });
          if (applied.turnCompleted) {
            // A finished turn is the one moment the provider's usage is
            // known to have changed, so this — not a timer — is what
            // makes the meter correct. The host-side per-provider cache
            // floor debounces bursts of short turns into one read.
            noteRateLimitsProviderActivity(provider);
            void get().refreshRateLimits({ providers: [provider] }).catch(() => undefined);
            noteTurnSpendChanged();
            const compareOutcome = resolveCompareTurnOutcome(pendingEvents);
            set((state) => {
              const compareRunsById = finishCompareRunsForTask({
                runsById: state.compareRunsById,
                taskId: resolvedTaskId,
                outcome: compareOutcome.status,
                error:
                  compareOutcome.status === "completed"
                    ? undefined
                    : compareOutcome.error,
                now: buildRecentTimestamp(),
              });
              return compareRunsById === state.compareRunsById
                ? state
                : { compareRunsById };
            });
            void launchReadyCompareJudgesFromStore(get, set);
            const latestWorkspaceSession = getWorkspaceSessionForState({
              state: latestState,
              workspaceId: taskWorkspaceId,
            });
            settleTaskQueueAfterTurn(get, dispatchNextQueuedTaskTurn, {
              workspaceId: taskWorkspaceId, taskId: resolvedTaskId, turnId,
              providerId: provider, model: activeModel, accountProfileId: selectedProviderAccount(provider, turnAccounts), turnOrigin,
              done,
            });
            maybeStartProviderBrowserFallbackTurn(get, {
              taskId: resolvedTaskId,
              events: pendingEvents,
              tracker: providerBrowserFallbackTracker,
              session: latestWorkspaceSession,
            });
            const completedTask =
              latestWorkspaceSession?.tasks.find(
                (task) => task.id === resolvedTaskId,
              ) ??
              latestState.tasks.find((task) => task.id === resolvedTaskId) ??
              null;
            runScriptHookInBackground({
              workspaceId: taskWorkspaceId,
              trigger: "turn.completed",
              taskId: resolvedTaskId,
              taskTitle: completedTask?.title,
              turnId,
            });
            generateWorkspaceTurnSummaryInBackground({
              workspaceId: taskWorkspaceId,
              repositoryPath: taskWorkspace.repositoryPath,
              taskId: resolvedTaskId,
              turnId,
            });
            syncWorkspaceDocumentsAtTurnEnd({ workspaceId: taskWorkspaceId, rootPath: workspaceCwd ?? "", taskId: resolvedTaskId, turnId,
              onChanged: () => get().notifyWorkspacePlansChanged() });
          }
        },
      });

      runScriptHookInBackground({
        workspaceId: taskWorkspaceId,
        trigger: "turn.started",
        taskId: resolvedTaskId,
        taskTitle: task?.title,
        turnId,
      });

      const routedModelEvent = buildAutoRoutingModelResolvedEvent({ decision: autoRoutingDecision, provider, model: activeModel });
      if (routedModelEvent) providerTurnEventController.handleEvent(routedModelEvent);

      let admissionSettlement: Promise<void> | undefined;
      runProviderTurn({
        turnId,
        provider,
        prompt,
        conversation,
        taskId: resolvedTaskId,
        workspaceId: taskWorkspaceId,
        cwd: workspaceCwd,
        runtimeOptions: applyRepositoryBasePromptToRuntimeOptions({
          runtimeOptions: { ...providerRuntimeOptions,
            composerSelection: resolveComposerSelection({ provider, runtimeOverrides: promptDraft.runtimeOverrides, decision: autoRoutingDecision }) },
          repositoryBasePrompt: resolveRepositoryBasePrompt({
            repositoryPath: taskWorkspace.repositoryPath,
            recentRepositories: get().recentRepositories,
          }),
        }),
        // Recorded as delivered by the host once the provider has the turn.
        ...(deliveredAnswers.length > 0 ? { subagentAnswers: deliveredAnswers } : {}),
        onEvent: ({ event }) => {
          if (event.type === "turn_admission" && event.state === "running") {
            admissionSettlement ??= usageLimitResume?.onAdmitted();
          }
          // Settle the claimed queue item before a terminal event can replace
          // its pause or wake another queued send.
          if (event.type === "done" && admissionSettlement) {
            void admissionSettlement.then(() => providerTurnEventController.handleEvent(event));
          } else {
            providerTurnEventController.handleEvent(event);
          }
        },
      });
      return {
        status: "started",
        taskId: resolvedTaskId,
        workspaceId: taskWorkspaceId,
        turnId,
      } satisfies SendUserMessageResult;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        submittedPromptDraft.restore();
        return { status: "blocked" } satisfies SendUserMessageResult;
      }
      if (
        usageLimitResume ||
        queuedTurnToSend ||
        turnOrigin !== "conversation" ||
        submittedPromptDraft.isCommitted()
      ) {
        // None of these can be recovered from a failed bubble: a queued
        // item returns to the queue untouched, a utility turn is not the
        // task's dialogue and has its own error surface, and a committed
        // turn already left the app.
        submittedPromptDraft.restore();
        throw error;
      }
      return parkFailedOutgoingSend({
        set,
        taskId: resolvedTaskId,
        workspaceId: taskWorkspaceId,
        draft: promptDraft,
        error,
      });
    } finally {
      endPendingAutoRoute({ taskId: resolvedTaskId, id: turnId });
    }
  };
}
