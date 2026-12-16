import { PromptTextarea } from "@/components/ai-elements/PromptTextarea";
import { i18n, useTranslation, Trans } from "@/i18n";
import { ArrowRight, CornerDownRight, ListPlus, Pause, Square, UserRoundCheck, X } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useShallow } from "zustand/react/shallow";
import { createStore, useStore } from "zustand";
import { UserInputCard, type UserInputDraft } from "@/components/ai-elements/user-input-card";
import { TaskExecutionSummarySurface } from "@/components/layout/TaskExecutionSummarySurface";
import {
  DelegatedTaskParentBacklink,
  useDelegatedTaskRowController,
} from "@/components/session/DelegatedTaskRows";
import { BridgeHostRequest } from "./BridgeHostRequest";
import { BridgeDelegationCards } from "./BridgeDelegationCards";
import { useDelegatedTasks } from "@/components/session/useDelegatedTasks";
import {
  APPROVAL_DELIVERY_GUARD_MS,
  ToolApprovalCard,
} from "@/components/session/ToolApprovalCard";
import { Button, Loader } from "@/components/ui";
import { Tooltip } from "@/components/aui/components/Tooltip";
import {
  resolveBridgeCurrentTaskControlState,
  validateBridgeInteractionAction,
  validateBridgeQueueAction,
  validateBridgeTurnAction,
  type BridgeInteractionControlIdentity,
  type BridgeTaskControlIdentity,
} from "@/lib/bridge/control-plane";
import {
  isBridgeRequestShown,
  isOtherRepositoryInteraction,
  loadBridgeRequestFromOlderMessages,
  loadBridgeInteraction,
} from "@/lib/bridge/interaction-load";
import { bridgeInteractionOutlivesTurn } from "@/lib/bridge/interaction-respond";
import { bridgeAnswerNotice } from "@/lib/bridge/answer-outcome";
import { toast } from "@/lib/notifications/toast";
import { buildTaskExecutionSummary } from "@/lib/bridge/task-execution-summary";
import { providerSupportsMidTurnSteering } from "@/lib/providers/model-catalog";
import { isTaskManaged } from "@/lib/tasks";
import { resolveApprovalRequesterName } from "@/lib/approvals/approval-requester";
import { sx } from "@/components/aui/utils/stylex";
import { controlPanelStyles as styles } from "./bridge-task-control-panel.styles";
import { useAppStore } from "@/store/app.store";
import {
  findLatestPendingToolInteraction,
  findPendingApprovalMessageByRequestId,
  findPendingUserInputMessageByRequestId,
} from "@/store/provider-message.utils";
import type { ChatMessage } from "@/types/chat";
import { TarsOwnerBadge } from "@/components/tars/TarsOwnerBadge";
import { useTarsOwner, useTarsSnapshotRefresh } from "@/store/tars-snapshot-store";
import { routeTarsOwnedIntent, tarsOwnedOutcomeMessage, tarsStopEndsTurn, type TarsOwnedControlOutcome } from "@/store/tars-owned-control";
import { findActiveTaskRun, isRecordedUserTurn, tarsTaskTarget, type TarsOwnedIntent } from "@/lib/tars/ownership";
import { useBridgeTaskRun } from "@/components/tars/bridge-tars-owner";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";

const EMPTY_MESSAGES: ChatMessage[] = [];

/** Owned by the open Bridge, never persisted or shared with the task composer. */
export function createBridgeControlDrafts() {
  return {
    replies: createStore<Record<string, { text: string; sending?: "steer" | "queue" }>>(() => ({})),
    questions: new Map<string, UserInputDraft>(),
  };
}

export interface BridgeTaskControlTarget extends BridgeTaskControlIdentity {
  taskTitle?: string;
}

export interface BridgeTaskExpectedInteraction {
  kind: "approval" | "user-input";
  requestId: string;
  messageId?: string | null;
}

type BridgeControlAction =
  "approval" | "user-input" | "steer" | "queue" | "stop" | "takeover";

function restoreTriggerFocus(elementId?: string) {
  if (!elementId) {
    return;
  }
  window.requestAnimationFrame(() => {
    document.getElementById(elementId)?.focus();
  });
}

function resolveActionStatus(
  result: Awaited<
    ReturnType<ReturnType<typeof useAppStore.getState>["sendUserMessage"]>
  >,
) {
  switch (result.status) {
    case "steered":
      return {
        tone: "success" as const,
        text: i18n.t("bridge:bridgeTaskControlPanel.replySteeredIntoTheActiveTurn"),
      };
    case "queued":
      return {
        tone: "success" as const,
        text: i18n.t("bridge:bridgeTaskControlPanel.replyQueuedForTheNextTurn"),
      };
    case "started":
      return {
        tone: "success" as const,
        text: i18n.t("bridge:bridgeTaskControlPanel.aNewTurnStartedWithThisReply"),
      };
    case "run-started":
      return {
        tone: "success" as const,
        text: i18n.t("bridge:bridgeTaskControlPanel.theAgentStartedARunWithThis"),
      };
    case "steer-unavailable":
    case "steer-delivery-unknown":
    case "send-failed":
      return { tone: "error" as const, text: result.message };
    case "blocked":
      return {
        tone: "error" as const,
        text:
          result.message ??
          i18n.t("bridge:bridgeTaskControlPanel.theTaskChangedBeforeTheReplyCould"),
      };
  }
}

/** The panel's status once Tars settled a stop or take-over: what changed, or the translated refusal. */
export function describeBridgeTarsOutcome(outcome: Exclude<TarsOwnedControlOutcome, { kind: "direct" | "held" }>) {
  const message = tarsOwnedOutcomeMessage(outcome);
  return { tone: message.tone, text: i18n.t(message.key) };
}

interface BridgeTaskControlPanelProps {
  target: BridgeTaskControlTarget;
  drafts?: ReturnType<typeof createBridgeControlDrafts>;
  expectedInteraction?: BridgeTaskExpectedInteraction;
  /** Answer the pinned request without offering task navigation or execution controls. */
  interactionOnly?: boolean;
  embedded?: boolean;
  followUpTurnId?: string;
  returnFocusElementId?: string;
  onOpenTask: (target: BridgeTaskControlTarget) => void;
  onClose: () => void;
}

export function BridgeTaskControlPanel(args: BridgeTaskControlPanelProps) {
  const elsewhere = useAppStore(state => state.repositoryPath !== args.target.repositoryPath);
  const { repositoryPath, workspaceId, taskId, turnId } = args.target;
  const { kind, messageId, requestId } = args.expectedInteraction ?? {};
  const request = useMemo(() => kind && requestId
    ? { repositoryPath, workspaceId, taskId, turnId, kind, messageId, requestId } : null,
  [repositoryPath, workspaceId, taskId, turnId, kind, messageId, requestId]);
  if (args.embedded && elsewhere) {
    if (!request) return null;
    const key = JSON.stringify([repositoryPath, workspaceId, taskId, turnId ?? null, messageId, requestId]);
    return <BridgeHostRequest key={key} request={request} draftKey={key} drafts={args.drafts?.questions} />;
  }
  return <LocalTaskControls {...args} expectedIdentity={request} />;
}

function LocalTaskControls(args: BridgeTaskControlPanelProps & { expectedIdentity: BridgeInteractionControlIdentity | null }) {
  const { expectedIdentity } = args;
  const { t: tI18n } = useTranslation(["bridge", "shell"]);
  const panelId = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const [
    activeRepositoryPath,
    activeWorkspaceId,
    activeTasks,
    activeMessagesByTask,
    activeWorkspaceTurnIdsByTask,
    runtimeState,
    activity,
    verification,
    rateLimits,
    midTurnSteeringEnabled,
    resolveApproval,
    resolveUserInput,
    sendUserMessage,
    abortTaskTurn,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.repositoryPath,
          state.activeWorkspaceId,
          state.repositoryPath === args.target.repositoryPath &&
          state.activeWorkspaceId === args.target.workspaceId
            ? state.tasks
            : null,
          state.repositoryPath === args.target.repositoryPath &&
          state.activeWorkspaceId === args.target.workspaceId
            ? state.messagesByTask
            : null,
          state.repositoryPath === args.target.repositoryPath &&
          state.activeWorkspaceId === args.target.workspaceId
            ? state.activeTurnIdsByTask
            : null,
          state.workspaceRuntimeCacheById[args.target.workspaceId] ?? null,
          state.providerTurnActivityByTask[args.target.taskId] ?? null,
          state.turnVerificationByWorkspace[args.target.workspaceId] ?? null,
          state.rateLimitsSnapshot,
          state.settings.midTurnSteeringEnabled,
          state.resolveApproval,
          state.resolveUserInput,
          state.sendUserMessage,
          state.abortTaskTurn,
        ] as const,
    ),
  );
  const [localAction, setBusyAction] = useState<BridgeControlAction | null>(null);
  const [status, setStatus] = useState<{
    tone: "neutral" | "success" | "error";
    text: string;
  } | null>(null);
  const isActiveWorkspace =
    activeRepositoryPath === args.target.repositoryPath &&
    activeWorkspaceId === args.target.workspaceId;
  const tasks = isActiveWorkspace
    ? (activeTasks ?? [])
    : (runtimeState?.tasks ?? []);
  const messagesByTask = isActiveWorkspace
    ? (activeMessagesByTask ?? {})
    : (runtimeState?.messagesByTask ?? {});
  const currentTurnIdsByTask = isActiveWorkspace
    ? (activeWorkspaceTurnIdsByTask ?? {})
    : (runtimeState?.activeTurnIdsByTask ?? {});
  const task =
    tasks.find((candidate) => candidate.id === args.target.taskId) ?? null;
  const messages = messagesByTask[args.target.taskId] ?? EMPTY_MESSAGES;
  const activeTurnId = currentTurnIdsByTask[args.target.taskId] ?? null;
  const [drafts] = useState(() => args.drafts ?? createBridgeControlDrafts());
  const taskScope = [args.target.repositoryPath, args.target.workspaceId, args.target.taskId];
  const replyKey = JSON.stringify([...taskScope, activeTurnId ?? args.followUpTurnId]);
  const draft = useStore(drafts.replies, (state) => state[replyKey]);
  const reply = draft?.text ?? "";
  const busyAction = draft?.sending ?? localAction;
  const expectedTurnId = args.target.turnId ?? activeTurnId;
  const managed = isTaskManaged(task);
  // A host-owned turn answers through the host, like a managed task.
  const hostOwnedTurn = useAppStore(
    (state) =>
      activeTurnId != null &&
      state.hostOwnedTurnIdsByTask[args.target.taskId] === activeTurnId,
  );
  const answersThroughHost = managed || hostOwnedTurn;
  const pendingInteraction = useMemo(() => {
    if (args.expectedInteraction?.kind === "approval") {
      return findPendingApprovalMessageByRequestId({
        messages,
        requestId: args.expectedInteraction.requestId,
      });
    }
    if (args.expectedInteraction?.kind === "user-input") {
      return findPendingUserInputMessageByRequestId({
        messages,
        requestId: args.expectedInteraction.requestId,
      });
    }
    return findLatestPendingToolInteraction({ messages });
  }, [args.expectedInteraction, messages]);
  // As in the row: a question that did not pause its turn outlives it.
  const outlivesTurn = bridgeInteractionOutlivesTurn(pendingInteraction?.part);
  const questionKey = JSON.stringify([...taskScope, outlivesTurn ? null : activeTurnId,
    pendingInteraction?.messageId, pendingInteraction?.part.requestId]);
  const interactionTurnMatches =
    outlivesTurn ||
    (!args.interactionOnly && managed) ||
    (Boolean(activeTurnId) &&
      (!expectedTurnId || activeTurnId === expectedTurnId));
  const interactionMessageMatches = !args.expectedInteraction?.messageId || pendingInteraction?.messageId === args.expectedInteraction.messageId;
  const pendingPart = interactionTurnMatches && interactionMessageMatches
    ? (pendingInteraction?.part ?? null)
    : null;
  const pendingRequester =
    pendingPart?.type === "approval" && pendingPart.ownerAgentId
      ? resolveApprovalRequesterName({
          parts: messages.find((message) => message.id === pendingInteraction?.messageId)?.parts,
          ownerAgentId: pendingPart.ownerAgentId,
        })
      : null;
  // A request in a workspace nobody has opened yet is not "answered": its task
  // is read on demand (open repository only) before anything is judged stale.
  const messageCount = useAppStore((state) => isActiveWorkspace
    ? state.messageCountByTask[args.target.taskId]
    : state.workspaceRuntimeCacheById[args.target.workspaceId]?.messageCountByTask[args.target.taskId]);
  const taskLoaded = Boolean(task) && messagesByTask[args.target.taskId] !== undefined;
  const otherRepository = isOtherRepositoryInteraction(args.target, {
    repositoryPath: activeRepositoryPath,
  });
  const [requestLoad, setRequestLoad] = useState<{
    status: "idle" | "loading" | "failed";
    error?: string;
  }>({ status: "idle" });
  const olderPages = Boolean(expectedIdentity && taskLoaded &&
    messages.length < (messageCount ?? 0) && !isBridgeRequestShown(messages, expectedIdentity));
  const needsRequestLoad = Boolean(expectedIdentity) && (!taskLoaded || olderPages) && !otherRepository;
  useEffect(() => {
    if (!needsRequestLoad || !expectedIdentity) {
      return;
    }
    let active = true;
    setRequestLoad({ status: "loading" });
    const load = taskLoaded
      ? loadBridgeRequestFromOlderMessages(expectedIdentity)
      : loadBridgeInteraction(expectedIdentity).then(() => true);
    load.then(
      (found) => {
        if (active) setRequestLoad({ status: found ? "idle" : "failed" });
      },
      (cause: unknown) => {
        if (!active) return;
        setRequestLoad({
          status: "failed",
          error: cause instanceof Error ? cause.message : String(cause),
        });
      },
    );
    return () => {
      active = false;
    };
  }, [expectedIdentity, needsRequestLoad, taskLoaded]);
  const hasStaleExpectedInteraction =
    Boolean(args.expectedInteraction) &&
    taskLoaded && !olderPages && busyAction !== "approval" && busyAction !== "user-input" &&
    status?.tone !== "success" &&
    (!pendingInteraction || !interactionTurnMatches || !interactionMessageMatches);
  const requestNotice = !args.expectedInteraction || (taskLoaded && !olderPages)
    ? null
    : otherRepository
      ? { tone: "neutral" as const, text: tI18n("bridge:inlineAnswer.otherRepository") }
      : requestLoad.status === "failed"
        ? { tone: "error" as const, text: requestLoad.error ?? tI18n("bridge:inlineAnswer.loadFailed") }
        : { tone: "neutral" as const, text: tI18n("bridge:inlineAnswer.loading") };
  // The panel's agent count and its child rows must describe the same listing.
  // The count comes from the turn's work graph, and ledger-owned children only
  // reach that graph through this merge — previously it ran only when the Turn
  // Activity shelf was mounted, so a panel opened from Bridge could count fewer
  // agents than the rows it draws directly underneath.
  const delegatedTasks = useDelegatedTasks({
    parentTaskId: args.target.taskId,
    parentWorkspaceId: args.target.workspaceId,
    repositoryPath: args.target.repositoryPath,
    enabled: !args.interactionOnly && !args.embedded,
  });
  const { children: delegatedTaskRows } = delegatedTasks;
  const delegationController = useDelegatedTaskRowController({ source: delegatedTasks, repositoryPath: args.target.repositoryPath });
  const syncDelegatedTasksIntoTurnGraph = useAppStore(
    (state) => state.syncDelegatedTasksIntoTurnGraph,
  );
  useEffect(() => {
    if (args.interactionOnly) return;
    syncDelegatedTasksIntoTurnGraph({
      taskId: args.target.taskId,
      children: delegatedTaskRows,
    });
  }, [args.interactionOnly, args.target.taskId, delegatedTaskRows, syncDelegatedTasksIntoTurnGraph]);
  const summary = useMemo(
    () =>
      buildTaskExecutionSummary({
        taskId: args.target.taskId,
        providerId: task?.provider ?? "claude-code",
        messages,
        activity,
        verification,
        rateLimits,
      }),
    [
      activity,
      args.target.taskId,
      messages,
      rateLimits,
      task?.provider,
      verification, i18n.resolvedLanguage],
  );
  const canSteer =
    Boolean(activeTurnId) &&
    Boolean(task) &&
    !managed &&
    midTurnSteeringEnabled &&
    providerSupportsMidTurnSteering({
      providerId: task?.provider ?? "claude-code",
    });
  const followUp = Boolean(args.followUpTurnId && !activeTurnId && !args.expectedInteraction && taskLoaded);
  const canQuickReply =
    !args.interactionOnly && (Boolean(activeTurnId) || followUp) && Boolean(task) && !managed && !pendingPart;
  // Work an active Tars responsibility holds: its stop and take-over go through
  // Tars, so the responsibility follows and the conversation records them.
  // Judged by the task's own active run, as the task view does: a run you started there is never Tars's.
  const bridgeRun = useBridgeTaskRun(args.target.workspaceId, args.target.taskId);
  const tarsOwner = useTarsOwner(tarsTaskTarget(args.target.taskId, args.target.workspaceId, bridgeRun));
  useTarsSnapshotRefresh(!args.interactionOnly);
  // Once Tars paused it there is nothing to pause; Stop then ends only your own turn.
  const tarsPauses = tarsOwner !== null && tarsOwner.state !== "paused";

  useEffect(() => {
    if (args.embedded) return;
    const frameId = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [args.embedded]);

  const closePanel = () => {
    args.onClose();
    restoreTriggerFocus(args.returnFocusElementId);
  };

  const handlePanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    closePanel();
  };

  const getFreshCurrentState = () =>
    resolveBridgeCurrentTaskControlState({
      state: useAppStore.getState(),
      expected: args.target,
    });

  // A sent answer keeps the controls busy until the request leaves pending —
  // its recorded state says how it ended — or the delivery guard passes, so a
  // delivery that failed silently can be retried.
  const [sentRequestId, setSentRequestId] = useState<string | null>(null);
  // A user-input answer whose outcome is still out; its outcome, not the card, says it was delivered.
  const awaitingOutcome = useRef<string | null>(null);
  const panelOpen = useRef(true);
  // The request this panel last sent, as `taskId:requestId`. A card reuses one
  // panel for its tasks, so a late outcome may belong to a request it no
  // longer shows; that outcome must not touch the current controls.
  const lastSentRequest = useRef<string | null>(null);
  useEffect(() => {
    panelOpen.current = true;
    return () => { panelOpen.current = false; };
  }, []);
  useEffect(() => {
    if (!sentRequestId) {
      return;
    }
    if (pendingInteraction?.part.requestId === sentRequestId) {
      const timer = window.setTimeout(() => {
        setSentRequestId(null);
        setBusyAction(null);
        setStatus({
          tone: "neutral",
          text: tI18n("bridge:bridgeTaskControlPanel.theProviderIsStillProcessingThisResponse"),
        });
      }, APPROVAL_DELIVERY_GUARD_MS);
      return () => window.clearTimeout(timer);
    }
    const recorded = messages
      .flatMap((message) => message.parts)
      .find(
        (part) =>
          (part.type === "approval" || part.type === "user_input") &&
          part.requestId === sentRequestId,
      );
    const interrupted =
      recorded?.type === "approval"
        ? recorded.state === "approval-interrupted"
        : recorded?.type === "user_input"
          ? recorded.state === "input-interrupted"
          : true;
    if (!interrupted && awaitingOutcome.current === sentRequestId) return;
    setSentRequestId(null);
    setBusyAction(null);
    setStatus(
      interrupted
        ? {
            tone: "neutral",
            text: tI18n("bridge:bridgeTaskControlPanel.theRequestChangedDeliveryCannotBeConfirmed"),
          }
        : {
            tone: "success",
            text: tI18n("bridge:bridgeTaskControlPanel.responseDeliveredTheTaskCanContinue"),
          },
    );
  }, [messages, pendingInteraction, sentRequestId, tI18n]);

  const runInteractionAction = (input: {
    kind: "approval" | "user-input";
    approved?: boolean;
    scope?: "once" | "always";
    answers?: Record<string, string>;
    denied?: boolean;
  }) => {
    if (!pendingInteraction || busyAction) {
      return;
    }
    const expected: BridgeInteractionControlIdentity = {
      ...args.target,
      turnId: bridgeInteractionOutlivesTurn(pendingInteraction.part)
        ? null
        : args.interactionOnly
          ? expectedTurnId
          : managed
            ? activeTurnId
            : expectedTurnId,
      kind: input.kind,
      requestId: pendingInteraction.part.requestId,
      messageId: args.expectedInteraction?.messageId ?? pendingInteraction.messageId,
    };
    const validation = validateBridgeInteractionAction({
      expected,
      current: getFreshCurrentState(),
    });
    if (!validation.ok) {
      setStatus({ tone: "error", text: validation.reason });
      return;
    }
    if (!validation.messageId) {
      setStatus({
        tone: "error",
        text: tI18n("bridge:bridgeTaskControlPanel.thePendingRequestNoLongerHasA"),
      });
      return;
    }
    setBusyAction(input.kind);
    setStatus({ tone: "neutral", text: tI18n("bridge:bridgeTaskControlPanel.sendingResponse") });
    const sentKey = `${args.target.taskId}:${expected.requestId}`;
    lastSentRequest.current = sentKey;
    if (input.kind === "approval") {
      resolveApproval({
        taskId: args.target.taskId,
        messageId: validation.messageId,
        requestId: expected.requestId,
        approved: Boolean(input.approved),
        ...(input.approved && input.scope === "always"
          ? { scope: "always" as const }
          : {}),
      });
    } else {
      awaitingOutcome.current = expected.requestId;
      const settle = (outcome: Parameters<typeof bridgeAnswerNotice>[0]) => {
        if (outcome.status === "delivered") drafts.questions.delete(questionKey);
        if (awaitingOutcome.current === expected.requestId) awaitingOutcome.current = null;
        // Shown here only while the panel is open and its last request is still this one.
        const notice = bridgeAnswerNotice(outcome, panelOpen.current && lastSentRequest.current === sentKey);
        const earlierText = i18n.t("notifications:asyncQuestionAnswer.earlierAnswerDelivered");
        if (notice.kind === "earlier" && notice.via === "toast") toast.info(earlierText);
        if (notice.kind === "none" || (notice.kind === "earlier" && notice.via === "toast")) return;
        setSentRequestId(null);
        setBusyAction(null);
        setStatus(notice.kind === "earlier"
          ? { tone: "neutral", text: earlierText }
          : notice.kind === "failed"
            ? { tone: "error", text: notice.message }
            : notice.kind === "changed"
              ? { tone: "neutral", text: tI18n("bridge:bridgeTaskControlPanel.theRequestChangedDeliveryCannotBeConfirmed") }
              : { tone: "success", text: tI18n("bridge:bridgeTaskControlPanel.responseDeliveredTheTaskCanContinue") });
      };
      void resolveUserInput({
        taskId: args.target.taskId,
        messageId: validation.messageId,
        requestId: expected.requestId,
        answers: input.answers,
        denied: input.denied,
      }).then(settle, (error: unknown) => settle({ status: "failed", message: String(error) }));
    }
    setSentRequestId(expected.requestId);
  };

  const sendQuickReply = async (intent: "steer" | "queue") => {
    const content = reply.trim();
    if (!content || busyAction || (!activeTurnId && !followUp) || drafts.replies.getState()[replyKey]?.sending) {
      return;
    }
    const expected = {
      ...args.target,
      turnId: activeTurnId,
    };
    const current = getFreshCurrentState();
    if (current.turnId !== activeTurnId) {
      setStatus({ tone: "error", text: tI18n("bridge:bridgeTaskControlPanel.theTaskChangedBeforeTheReplyCould") });
      return;
    }
    const validation =
      intent === "steer"
        ? validateBridgeTurnAction({ expected, current })
        : validateBridgeQueueAction({ expected, current });
    if (!validation.ok) {
      setStatus({ tone: "error", text: validation.reason });
      return;
    }
    const freshState = useAppStore.getState();
    const targetRuntimeOverrides =
      (freshState.activeWorkspaceId === args.target.workspaceId
        ? freshState.promptDraftByTask[args.target.taskId]
        : freshState.workspaceRuntimeCacheById[args.target.workspaceId]
            ?.promptDraftByTask[args.target.taskId]
      )?.runtimeOverrides;
    // Keep the lock on this exact turn even if the panel unmounts before the send settles.
    drafts.replies.setState({ [replyKey]: { text: reply, sending: intent } });
    setStatus({
      tone: "neutral",
      text: intent === "steer" ? tI18n("bridge:bridgeTaskControlPanel.steeringReply") : tI18n("bridge:bridgeTaskControlPanel.queueingReply"),
    });
    try {
      const result = await sendUserMessage({
        taskId: args.target.taskId,
        expectedWorkspaceId: args.target.workspaceId,
        content,
        submitIntent: intent,
        turnOrigin: "conversation",
        preservePromptDraft: true,
        runtimeOverrides: targetRuntimeOverrides,
      });
      const nextStatus = resolveActionStatus(result);
      setStatus(nextStatus);
      drafts.replies.setState({ [replyKey]: { text: nextStatus.tone === "success" ? "" : reply } });
    } catch (error) {
      drafts.replies.setState({ [replyKey]: { text: reply } });
      setStatus({ tone: "error", text: error instanceof Error ? error.message : tI18n("bridge:bridgeTaskControlPanel.theTaskChangedBeforeTheReplyCould") });
    }
  };

  /**
   * Stop and take over. Work Tars holds goes through Tars's control path
   * (a stop pauses it; a take-over never cancels its run), and a stop then
   * ends only the in-flight turn. Other work stops its active turn as before,
   * after the same fresh identity check.
   */
  const runOwnershipControl = async (intent: TarsOwnedIntent) => {
    if (busyAction) {
      return;
    }
    const turnId = intent === "pause" ? activeTurnId : null;
    const expected = { ...args.target, turnId };
    if (turnId) {
      const validation = validateBridgeTurnAction({ expected, current: getFreshCurrentState() });
      if (!validation.ok) {
        setStatus({ tone: "error", text: validation.reason });
        return;
      }
    }
    setBusyAction(intent === "pause" ? "stop" : "takeover");
    const runs = useBridgeAgentRunsStore.getState();
    const run = findActiveTaskRun(runs.details, args.target.workspaceId, args.target.taskId) ?? (runs.loaded ? null : undefined);
    const outcome = await routeTarsOwnedIntent({
      target: tarsTaskTarget(args.target.taskId, args.target.workspaceId, run),
      intent,
      source: "bridge",
    });
    if (outcome.kind === "direct" && !turnId) {
      setStatus({ tone: "neutral", text: i18n.t("shell:tars.owner.notHeld") });
      setBusyAction(null);
      return;
    }
    // The ownership read took a moment: the turn must still be the one shown.
    const validation = turnId ? validateBridgeTurnAction({ expected, current: getFreshCurrentState() }) : null;
    // A pause Tars refused or could not send leaves the run going: only your own turn stops then.
    if (validation?.ok && tarsStopEndsTurn(outcome, isRecordedUserTurn(run?.events, turnId))) {
      // Tars already settled the run, so only the turn stops; the store never cancels Tars's run either.
      abortTaskTurn({ taskId: args.target.taskId, cascade: outcome.kind === "direct", keepAgentRun: outcome.kind !== "direct" });
    }
    if (outcome.kind === "held") {
      setStatus(turnId
        ? { tone: "success", text: i18n.t("shell:tars.owner.turnOnly") }
        : { tone: "neutral", text: i18n.t("shell:tars.controlReasons.alreadyPaused") });
    } else if (outcome.kind !== "direct") {
      setStatus(describeBridgeTarsOutcome(outcome));
    } else if (validation?.ok) {
      setStatus({ tone: "success", text: tI18n("bridge:bridgeTaskControlPanel.stopRequestedForTheActiveTurn") });
    } else if (validation) {
      setStatus({ tone: "error", text: validation.reason });
    }
    setBusyAction(null);
  };

  const stopTurn = () => {
    if (!activeTurnId && !tarsPauses) {
      return;
    }
    void runOwnershipControl("pause");
  };

  return (
    <section
      ref={panelRef}
      id={panelId}
      className={sx(styles.panel, args.embedded && styles.embedded)}
      aria-label={tI18n("bridge:bridgeTaskControlPanel.controlsForValue", { value1: task?.title || args.target.taskTitle || "task" })}
      tabIndex={-1}
      onKeyDown={handlePanelKeyDown}
    >
      {!args.embedded && <div className={sx(styles.header)}>
        <div className={sx(styles.headerText)}>
          <h3 className={sx(styles.title)}>
            {args.interactionOnly ? (args.expectedInteraction?.kind === "approval" ? tI18n("bridge:bridgeTaskControlPanel.approvalRequested") : tI18n("bridge:bridgeTaskControlPanel.question")) : task?.title || args.target.taskTitle || tI18n("bridge:bridgeTaskControlPanel.taskControls")}
          </h3>
          {!args.interactionOnly ? <p className={sx(styles.subtitle)}>
            {tI18n("bridge:bridgeTaskControlPanel.reviewActivityAnswerRequestsOrDirectThe")}</p> : null}
        </div>
        <div className={sx(styles.headerActions)}>
          {tarsOwner ? <TarsOwnerBadge observingUserRun={tarsOwner.observingUserRun} /> : null}
          {!args.interactionOnly ? <Button
            type="button"
            size="sm"
            variant="outline"
            xstyle={styles.action}
            onClick={() => args.onOpenTask(args.target)}
          >
            {tI18n("bridge:bridgeTaskControlPanel.openTask")}<ArrowRight className={sx(styles.actionIcon)} aria-hidden="true" />
          </Button> : null}
          <Tooltip content={args.interactionOnly ? tI18n("bridge:bridgeTaskControlPanel.closeRequest") : tI18n("bridge:bridgeTaskControlPanel.closeTaskControls")}>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              xstyle={styles.closeAction}
              aria-label={args.interactionOnly ? tI18n("bridge:bridgeTaskControlPanel.closeRequest") : tI18n("bridge:bridgeTaskControlPanel.closeTaskControls")}
              onClick={closePanel}
            >
              <X className={sx(styles.closeIcon)} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
      </div>}

      {!args.embedded && !args.interactionOnly ? <><TaskExecutionSummarySurface summary={summary} xstyle={styles.section} />

      <DelegatedTaskParentBacklink
        taskId={args.target.taskId}
        repositoryPath={args.target.repositoryPath}
        className={sx(styles.section)}
      />
      <BridgeDelegationCards
        {...delegationController}
        rows={delegatedTaskRows}
        repositoryPath={args.target.repositoryPath}
        parentWorkspaceId={args.target.workspaceId}
        listError={delegatedTasks.error}
        onRetryList={delegatedTasks.actions.refresh}
        className={sx(styles.section)}
      /></> : null}

      {requestNotice ? (
        <div
          className={sx(
            styles.staleNotice,
            requestNotice.tone === "error" && styles.statusError,
          )}
          role={requestNotice.tone === "error" ? "alert" : "status"}
        >
          {requestNotice.text}
        </div>
      ) : null}

      {hasStaleExpectedInteraction ? (
        <div
          className={sx(styles.staleNotice)}
          role="status"
        >
          {args.interactionOnly ? tI18n("bridge:bridgeTaskControlPanel.thisRequestWasAnsweredExpiredOrBelongs") : tI18n("bridge:bridgeTaskControlPanel.thisRequestWasAlreadyAnsweredOrExpired")}
        </div>
      ) : null}

      {pendingPart?.type === "approval" ? (
        <div className={sx(styles.section)}>
          {/* A managed task or a host-owned turn answers through the host,
              which keeps no standing grant, so it is not offered "Always
              allow" (the same rule as the transcript and the composer). */}
          <ToolApprovalCard
            allowAlways={!answersThroughHost}
            busy={busyAction === "approval"}
            density={args.embedded ? "default" : "compact"}
            disabled={busyAction != null}
            note={
              busyAction != null && busyAction !== "approval" ? (
                <span className={sx(styles.replyHint)}>
                  {i18n.t("bridge:additionalCopy.message4")}
                </span>
              ) : undefined
            }
            onDecide={(decision) =>
              runInteractionAction({
                kind: "approval",
                approved: decision.approved,
                scope: decision.scope,
              })
            }
            part={pendingPart}
            requestedBy={pendingRequester ?? undefined}
          />
        </div>
      ) : null}

      {pendingPart?.type === "user_input" ? (
        <div className={sx(styles.section)}>
          <UserInputCard key={questionKey}
            draft={{ key: questionKey, cache: drafts.questions }}
            toolName={pendingPart.toolName}
            questions={pendingPart.questions}
            state={pendingPart.state}
            answers={pendingPart.answers}
            disabled={busyAction != null}
            disabledReason={
              busyAction ? i18n.t("bridge:additionalCopy.message5") : undefined
            }
            onSubmit={(answers) =>
              runInteractionAction({ kind: "user-input", answers })
            }
            onDeny={() =>
              runInteractionAction({ kind: "user-input", denied: true })
            }
          />
        </div>
      ) : null}

      {canQuickReply ? (
        <div className={sx(styles.replyCard)}>
          <label
            htmlFor={`${panelId}-quick-reply`}
            className={sx(styles.replyLabel)}
          >
            {followUp ? args.followUpTurnId === "idle" ? tI18n("bridge:bridge.continue") : tI18n("bridge:bridge.followUp") : tI18n("bridge:bridgeTaskControlPanel.quickReply")}</label>
          {!followUp && <p className={sx(styles.replyHint)}>
            {tI18n("bridge:bridgeTaskControlPanel.steerChangesTheActiveTurnNowQueue")}</p>}
          <PromptTextarea controlOnly
            id={`${panelId}-quick-reply`}
            value={reply}
            disabled={busyAction != null}
            xstyle={styles.replyInput}
            placeholder={tI18n("bridge:bridgeTaskControlPanel.addACorrectionConstraintOrNextStep")}
            onChange={(event) => drafts.replies.setState({ [replyKey]: { text: event.target.value } })}
          />
          <div className={sx(styles.replyActions)}>
            {!followUp && <Button
              type="button"
              size="sm"
              xstyle={styles.action}
              disabled={!reply.trim() || busyAction != null || !canSteer}
              title={
                canSteer
                  ? tI18n("bridge:bridgeTaskControlPanel.sendIntoTheActiveTurn")
                  : midTurnSteeringEnabled
                    ? tI18n("bridge:bridgeTaskControlPanel.thisProviderCannotSteerTheActiveTurn")
                    : tI18n("bridge:bridgeTaskControlPanel.enableMidTurnSteeringInSettingsChat")
              }
              onClick={() => void sendQuickReply("steer")}
            >
              {busyAction === "steer" ? (
                <Loader aria-hidden="true" size="xs" variant="parallel" />
              ) : (
                <CornerDownRight
                  className={sx(styles.actionIcon)}
                  aria-hidden="true"
                />
              )}
              {tI18n("bridge:bridgeTaskControlPanel.steerNow")}</Button>}
            <Button
              type="button"
              size="sm"
              variant="outline"
              xstyle={styles.action}
              disabled={!reply.trim() || busyAction != null}
              onClick={() => void sendQuickReply("queue")}
            >
              {busyAction === "queue" ? (
                <Loader aria-hidden="true" size="xs" variant="parallel" />
              ) : (
                <ListPlus className={sx(styles.actionIcon)} aria-hidden="true" />
              )}
              {followUp ? tI18n("bridge:bridge.send") : tI18n("bridge:bridgeTaskControlPanel.queueNext")}</Button>
          </div>
        </div>
      ) : !args.interactionOnly && managed && (activeTurnId || followUp) && !pendingPart ? (
        <p className={sx(styles.managedNotice)}>
          {tI18n("bridge:bridgeTaskControlPanel.thisTaskIsExternallyManagedOpenIt")}</p>
      ) : null}

      {(activeTurnId || tarsOwner) && !args.interactionOnly && !args.embedded ? (
        <div className={sx(styles.turnFooter)}>
          <div className={sx(styles.headerText)}>
            {tarsOwner ? <p className={sx(styles.turnText)}>{tI18n(tarsOwner.observingUserRun ? "shell:tars.owner.observingHint" : "shell:tars.owner.bridgeHint")}</p> : null}
            {activeTurnId ? <p className={sx(styles.turnText)}>
              <Trans t={tI18n} i18nKey="bridge:bridgeTaskControlPanel.activeTurn" values={{ id: activeTurnId.slice(0, 8) }} components={{ turn: <span className={sx(styles.turnId)} /> }} />
            </p> : null}
          </div>
          <div className={sx(styles.headerActions)}>
            {tarsOwner ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                xstyle={styles.action}
                disabled={busyAction != null}
                onClick={() => void runOwnershipControl("takeover")}
              >
                <UserRoundCheck className={sx(styles.actionIcon)} aria-hidden="true" />
                {tI18n("shell:tars.takeOver")}</Button>
            ) : null}
            {tarsPauses ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                xstyle={styles.action}
                disabled={busyAction != null}
                onClick={stopTurn}
              >
                <Pause className={sx(styles.actionIcon)} aria-hidden="true" />
                {tI18n("shell:tars.pause")}</Button>
            ) : activeTurnId ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                xstyle={styles.action}
                disabled={busyAction != null}
                onClick={stopTurn}
              >
                <Square className={sx(styles.stopIcon)} aria-hidden="true" />
                {tI18n("bridge:bridgeTaskControlPanel.stop")}</Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <p
        className={sx(
          styles.status,
          status?.tone === "error"
            ? styles.statusError
            : status?.tone === "success"
              ? styles.statusSuccess
              : styles.statusNeutral,
        )}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {status?.text ?? ""}
      </p>
    </section>
  );
}
