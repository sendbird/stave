import { ConversationMedia, GalleryMessage } from "@/components/ai-elements/conversation-media";
import { taskMedia } from "./message/task-media";
import { FeatureEnableHint } from "./FeatureEnableHint";
import { TurnFileActions, UndoFileRestore } from "./TurnFileActions";
import { canOfferClaudeFileRewind } from "./turn-file-action-availability";
import { useTurnHasSnapshot } from "./turn-snapshot-catalog";
import { SearchHighlight } from "@/components/system/SearchHighlight";
import { useWholeTaskFind } from "./use-whole-task-find";
import { TranscriptFind } from "@/components/system/TranscriptFind";
import { MessageFindQueryContext } from "@/components/ai-elements/markdown-details";
import { ConversationFindTrigger } from "./conversation-find";
import { conversationFindMarker } from "./conversation-find.stylex";
import { isConversationFindShortcut } from "./conversation-find-matching";
import { TranscriptDelegationsProvider } from "./message/transcript-delegations-context";
import { TranscriptEntranceScope } from "./transcript-entrance-scope";
import { QuestionReplyRow } from "./message/QuestionReplyRow";
import { EmptyState } from "@/components/aui/components/EmptyState";
import {
  clearTaskMessagesLoadFailure,
  useTaskMessageLoadFailures,
} from "@/store/task-message-load-failures";
import { questionReplyAnswerText } from "@/lib/question-reply";
import { i18n, useTranslation } from "@/i18n";
import { formatDate, formatDuration } from "@/i18n/format";
import { MessageTimeDetails } from "./MessageTimeDetails";
import { buildConversationDateSeparators } from "./conversation-time";
import {
  memo,
  useId,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type CSSProperties,
} from "react";
import type { VirtuosoHandle } from "react-virtuoso";
import { Undo2 } from "lucide-react";
import { Button, Loader, toast } from "@/components/ui";
import { Separator } from "@/components/aui/components/Separator";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Conversation,
  ConversationColumn,
  ConversationContent,
  ConversationVirtualList,
  type ConversationManualScrollIntentHandle,
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  TurnModelChip,
} from "@/components/ai-elements";
import {
  decideTranscriptReveal,
  findMessageIndexByDecision,
  findMessageIndexByToolUseId,
  getReasoningTraceExpansionMode,
  TRANSCRIPT_REVEAL_MAX_PAGES,
  TRANSCRIPT_STEP_ANCHOR_HOLD_MS,
  TRANSCRIPT_STEP_FOCUS_MAX_FRAMES,
  TRANSCRIPT_STEP_REAIM_FRAMES,
  getMessageScrollFingerprint,
  shouldShowConversationLoadingState,
} from "@/components/session/chat-panel.utils";
import { TaskPullRequestWatchNotice } from "@/components/session/TaskPullRequestWatchNotice";
import { FailedOutgoingMessages } from "@/components/session/FailedOutgoingMessages";
import { TurnDocumentRevisions } from "@/components/session/TurnDocumentRevisions";
import {
  AutoRouteLine,
  PendingAutoRouteStatus,
} from "@/components/session/AutoRouteLine";
import { autoRouteLineStyles } from "@/components/session/auto-route-line.styles";
import { usePendingAutoRoutingStore } from "@/store/pending-auto-routing-store";
import { useScopedTaskId } from "@/components/session/task-scope-context";
import { ChatScrollToBottomButton } from "@/components/session/chat-scroll-button";
import {
  getTurnModelInfoLabel,
  getTurnModelInfoParts,
} from "@/lib/providers/turn-model-info";
import {
  findTurnAccountProfile,
  resolveTurnAccountRef,
  shouldShowTurnAccountInline,
} from "@/lib/providers/turn-account";
import { useProviderAccounts } from "@/lib/providers/use-provider-accounts";
import { TurnModelTooltip } from "@/components/session/TurnModelTooltip";
import { sx } from "@/components/aui/utils/stylex";
import { chatPanelStyles as styles } from "./chat-panel.styles";
import {
  buildModelChangeMarkers,
  buildUserMessageGroups,
  formatUserMessageGroupNotes,
  formatUserMessageNoteLabel,
  getUserMessageNoteKind,
  type UserMessageGroupPosition,
} from "./chat-panel-row-groups";
import { resolveUserMessageClipboardPlainText } from "@/lib/user-message-copy";
import { useAppStore } from "@/store/app.store";
import { findLatestPendingToolInteraction } from "@/store/provider-message.utils";
import {
  retainTaskScrollToLatestNonce,
  taskScrollAnchorCache,
} from "@/store/task-scroll.utils";
import type { ChatMessage, MessagePart } from "@/types/chat";
import type { PromptCacheTurnSnapshot } from "@/lib/providers/usage-cache";
import type { ClaudeFileRewindResponse } from "@/lib/providers/provider.types";
import { useShallow } from "zustand/react/shallow";
import { CopyButton } from "./chat-panel-message-parts";
import { ConversationTurnActions } from "./ConversationTurnActions";
import { HandoffFollowUpAction } from "./HandoffFollowUpAction";
import { QuoteActions } from "./QuoteActions";
import { TarsFollowUpAction } from "./TarsFollowUpAction";
import {
  MessageUsageSummary,
  providerMayOmitTurnUsage,
} from "./message-usage-summary";
import {
  ConversationTurnRail,
  type ConversationTurnRailHandle,
} from "./ConversationTurnRail";
import {
  buildConversationTurnRailItems,
  findActiveConversationTurnMessageId,
} from "./conversation-turn-rail.utils";
import { AssistantMessageBody } from "./message/assistant-trace";
import { buildAssistantTrace } from "./message/assistant-trace-builder";
import { findTraceSearchEntry, getTraceElapsedMs } from "./message/assistant-trace-folding";
import { TranscriptWideScope } from "@/components/ai-elements/transcript-wide";
import { visibleSteerMessageSegments } from "@/lib/session/steer-message-segments";
import { TaskStartGuide } from "./TaskStartGuide";
import { SessionLoadingState } from "./SessionLoadingState";
import {
  AgentRunBubbleFrame,
  AgentRunPromptRow,
  AgentRunStageCard,
  agentRunPromptLayout,
  useAgentRunPrompt,
} from "@/components/agent-runs/AgentRunPrompt";
import { AgentRunResultCard } from "@/components/agent-runs/AgentRunResultCard";
import { ReturnSummaryCard } from "@/components/session/return-summary/ReturnSummaryCard";
import { useTaskReturnStore } from "@/store/task-return-store";
import {
  claimReturnReveal,
  releaseReturnReveal,
  RETURN_REVEAL_SETTLE_MS,
  useReturnAnchor,
} from "@/components/session/return-summary/use-return-anchor";
import { StageDivider } from "@/components/agent-runs/StageDivider";
import type { TaskProviderSessionState } from "@/lib/db/workspaces.db";
import {
  buildConversationTurnActionStateByMessageId,
  type ConversationTurnActionState,
} from "@/lib/providers/thread-actions";

const EMPTY_MESSAGES: ChatMessage[] = [];
const EMPTY_PROVIDER_SESSION: TaskProviderSessionState = {};

/**
 * Back-to-back user bubbles share their right edge, so the corners where one
 * meets the next tighten to the mark radius (top-left, top-right, bottom-right,
 * bottom-left).
 */
const PANEL_RADIUS = vars["--aui-radius-panel"];
const JOINED_RADIUS = vars["--aui-radius-mark"];
const USER_GROUP_BUBBLE_RADIUS: Record<UserMessageGroupPosition, string> = {
  first: `${PANEL_RADIUS} ${PANEL_RADIUS} ${JOINED_RADIUS} ${PANEL_RADIUS}`,
  middle: `${PANEL_RADIUS} ${JOINED_RADIUS} ${JOINED_RADIUS} ${PANEL_RADIUS}`,
  last: `${PANEL_RADIUS} ${JOINED_RADIUS} ${PANEL_RADIUS} ${PANEL_RADIUS}`,
};

function escapeAttributeSelectorValue(value: string) {
  return value.replace(/["\\]/g, "\\$&");
}

const MemoizedAssistantMessageBody = memo(AssistantMessageBody);

function getMessageElapsedLabel(args: {
  message: Pick<ChatMessage, "startedAt" | "completedAt">;
  nowMs?: number;
}) {
  const elapsed = getTraceElapsedMs(args.message, args.nowMs);
  return elapsed === undefined ? null : formatDuration(elapsed);
}

interface MessageRowProps {
  taskId: string;
  activeTurnId?: string;
  chatStreamingEnabled: boolean;
  isFirst?: boolean;
  /** A pending send drawn as the transcript's only row has no turn above it. */
  opensTranscript?: boolean;
  dateSeparator?: string;
  liveStreamingMessageId?: string;
  showInterimMessages: boolean;
  traceExpansionMode: "auto" | "manual";
  threadActionState?: ConversationTurnActionState;
  /** The latest finished Claude reply carries the file checkpoint tip, once. */
  message: {
    id: string;
    turnId?: string;
    role: "user" | "assistant";
    providerId: ChatMessage["providerId"];
    nativeAccountProfileId?: string;
    nativeProviderSessionId?: string;
    nativeProviderTurnId?: string;
    model: string;
    modelInfo?: ChatMessage["modelInfo"];
    modelResolution?: ChatMessage["modelResolution"];
    modelExecution?: ChatMessage["modelExecution"];
    content: string;
    displayContent?: string;
    startedAt?: string;
    completedAt?: string;
    parts: MessagePart[];
    displayParts?: MessagePart[];
    isStreaming?: boolean;
    steerDeliveryState?: ChatMessage["steerDeliveryState"];
    dispatchedFromQueue?: ChatMessage["dispatchedFromQueue"];
    agentRunPrompt?: ChatMessage["agentRunPrompt"];
    questionReply?: ChatMessage["questionReply"];
    providerBoundary?: ChatMessage["providerBoundary"];
    usage?: ChatMessage["usage"];
    delegatedUsage?: ChatMessage["delegatedUsage"];
  };
  /** Previous assistant turn of this task, for prompt-cache miss detection. */
  previousAssistantTurn?: PromptCacheTurnSnapshot | null;
  /** On a user message: the turn it started, for an agent run stage divider. */
  startedTurnId?: string;
  /** An Agent-mode send still waiting on its run: drawn as the row the run will write. */
  pendingAgentRun?: boolean;
  /** On a turn's last reply: that turn, for the documents it wrote. */
  documentTurnId?: string;
  /** The tool step a Turn Activity jump is revealing in this message. */
  revealToolUseId?: string;
  revealRequestId?: string;
  /** The indexed search match the transcript is revealing inside this message. */
  revealTraceEntryId?: string;
  findTrace?: boolean;
  searchMatch?: { query: string; snippet: string };
  /** The return summary sits beside this message: where you had left off. */
  returnSummary?: "before" | "after";
  /** On a reply whose model differs from the reply before it: both models. */
  modelChangeFrom?: string;
  modelChangeTo?: string;
  /** On a user message sent right after another: its place in that group. */
  userGroupPosition?: UserMessageGroupPosition;
  /** On a group's last message: the group's steer and queue notes. */
  userGroupNote?: string;
}

/**
 * The slice of an assistant message that cache-miss detection compares. Kept
 * to primitives so a memoized row only re-renders when one of them changes.
 */
function toPromptCacheTurnSnapshot(
  message: ChatMessage,
): PromptCacheTurnSnapshot {
  return {
    providerId: message.providerId,
    model: message.model,
    nativeSessionId: message.nativeProviderSessionId ?? null,
    usage: message.usage ?? null,
  };
}

const MessageRow = memo(function MessageRow(args: MessageRowProps) {
  useTranslation();
  const {
    taskId,
    activeTurnId,
    chatStreamingEnabled,
    isFirst,
    liveStreamingMessageId,
    showInterimMessages,
    traceExpansionMode,
    threadActionState,
    message,
    previousAssistantTurn,
    startedTurnId,
    pendingAgentRun,
  } = args;
  const showRespondingWave =
    Boolean(activeTurnId) &&
    message.id === liveStreamingMessageId &&
    message.role === "assistant" &&
    message.isStreaming;
  const [historyAction, setHistoryAction] = useState<
    "preview" | "rewind" | null
  >(null);
  const [rewindDialogOpen, setRewindDialogOpen] = useState(false);
  const [timeDetailsOpen, setTimeDetailsOpen] = useState(false);
  const [rewindPreview, setRewindPreview] =
    useState<ClaudeFileRewindResponse | null>(null);
  const [rewindClaudeFilesFromMessage, capabilities, workspaceId] = useAppStore(
    useShallow((state) => [
      state.rewindClaudeFilesFromMessage,
      message.providerBoundary
        ? state.providerRuntimeCapabilities[message.providerBoundary.providerId]
        : null,
      state.taskWorkspaceIdById[taskId],
    ]),
  );
  // Claude history recorded before turn snapshots keeps the native file rewind.
  const hasTurnSnapshot = useTurnHasSnapshot(workspaceId, taskId, startedTurnId ?? message.turnId);
  const canRewindFiles = canOfferClaudeFileRewind({
    message,
    activeTurnId,
    rewindSupported: Boolean(capabilities?.history.rewind.files),
    hasSnapshot: hasTurnSnapshot,
  });
  // The live row owns its clock; ticking must not rerender the conversation.
  const [elapsedAnchorMs, setElapsedAnchorMs] = useState(() => Date.now());
  const clockActive =
    Boolean(activeTurnId) && message.id === liveStreamingMessageId;
  useEffect(() => {
    if (!clockActive) return;
    setElapsedAnchorMs(Date.now());
    const timer = window.setInterval(
      () => setElapsedAnchorMs(Date.now()),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [clockActive]);
  const elapsedLabel = useMemo(
    () =>
      getMessageElapsedLabel({
        message,
        nowMs: clockActive ? elapsedAnchorMs : undefined,
      }),
    [clockActive, elapsedAnchorMs, message],
  );
  const messageText = message.displayContent ?? message.content;
  // An agent run's first prompt: the user's assignment, with Stave's compiled
  // instructions folded below it.
  const isUser = message.role === "user";
  const questionReply = isUser ? message.questionReply : undefined;
  const resolvedAgentRunPrompt = useAgentRunPrompt({
    taskId,
    turnId: isUser && !questionReply ? startedTurnId : undefined,
    text: messageText,
    provenance: isUser ? message.agentRunPrompt : undefined,
    pending: isUser && pendingAgentRun,
  });
  const agentRunPrompt = questionReply ? null : resolvedAgentRunPrompt;
  const userMessageSourceText = questionReply
    ? questionReplyAnswerText(questionReply)
    : (agentRunPrompt?.assignment ?? messageText);
  const promptLayout = agentRunPromptLayout(agentRunPrompt);
  // Copy and the timestamp belong to the words a person sent. A run turn
  // Stave wrote alone (a later stage's card, the reminder to report) draws no
  // bubble, so it draws neither; its action row stays only for history actions.
  const staveWroteTurn = !promptLayout.bubble;
  const bodyMessage = useMemo(
    () =>
      agentRunPrompt?.assignment
        ? {
            ...message,
            content: agentRunPrompt.assignment,
            displayContent: agentRunPrompt.assignment,
            parts: [{ type: "text" as const, text: agentRunPrompt.assignment }],
            displayParts: undefined,
          }
        : message,
    [agentRunPrompt?.assignment, message],
  );
  const turnModelInfoParts = getTurnModelInfoParts(message);
  // The account list is a stable array replaced only on refresh, so every row
  // can read it without re-rendering on unrelated store writes.
  const accountProfiles = useProviderAccounts((state) => state.profiles);
  const turnAccount = useMemo(() => {
    const ref = resolveTurnAccountRef(message);
    if (!ref) return undefined;
    const profile = findTurnAccountProfile(accountProfiles, ref);
    return {
      ref,
      profile,
      inline: shouldShowTurnAccountInline(accountProfiles, ref.providerId),
    };
  }, [
    accountProfiles,
    message.providerId,
    message.nativeAccountProfileId,
    message.nativeProviderSessionId,
    message.nativeProviderTurnId,
  ]);
  const turnAccountName = turnAccount
    ? (turnAccount.profile?.label ??
      i18n.t("providers:turnModelInfo.removedAccount"))
    : undefined;
  const turnModelLabel = getTurnModelInfoLabel(message);
  const turnModelInfoLabel = turnAccountName
    ? `${turnModelLabel} · ${i18n.t("providers:turnModelInfo.account", { name: turnAccountName })}`
    : turnModelLabel;
  // A group of back-to-back messages names its steers once, under its last.
  const ownNoteKind = getUserMessageNoteKind(message);
  const steerDeliveryLabel = args.userGroupPosition
    ? args.userGroupPosition === "last"
      ? args.userGroupNote
      : null
    : ownNoteKind
      ? formatUserMessageNoteLabel(ownNoteKind)
      : null;

  function handleUserMessageCopy(event: ReactClipboardEvent<HTMLDivElement>) {
    if (message.role !== "user") {
      return;
    }
    const selectedText = window.getSelection()?.toString() ?? "";
    const clipboardText = resolveUserMessageClipboardPlainText({
      sourceMarkdown: userMessageSourceText,
      selectedText,
    });
    if (!clipboardText) {
      return;
    }
    event.clipboardData.setData("text/plain", clipboardText);
    event.preventDefault();
  }

  async function handleRewindPreview() {
    setRewindPreview(null);
    setRewindDialogOpen(true);
    setHistoryAction("preview");
    try {
      const result = await rewindClaudeFilesFromMessage({
        taskId,
        messageId: message.id,
        dryRun: true,
      });
      setRewindPreview(result);
    } catch (error) {
      setRewindPreview({
        ok: false,
        canRewind: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setHistoryAction(null);
    }
  }

  async function handleRewindConfirm() {
    setHistoryAction("rewind");
    try {
      const result = await rewindClaudeFilesFromMessage({
        taskId,
        messageId: message.id,
        dryRun: false,
      });
      if (result.ok && result.canRewind) {
        setRewindDialogOpen(false);
        toast.success(i18n.t("session:chatPanel.handleRewindConfirm"), {
          description: i18n.t("session:chatPanel.description", {
            value1: result.filesChanged?.length ?? 0,
          }),
        });
      } else {
        setRewindPreview(result);
        toast.error(i18n.t("session:chatPanel.handleRewindConfirm2"), {
          description: result.detail,
        });
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setRewindPreview({ ok: false, canRewind: false, detail });
      toast.error(i18n.t("session:chatPanel.handleRewindConfirm3"), {
        description: detail,
      });
    } finally {
      setHistoryAction(null);
    }
  }

  return (
    <div
      data-message-id={message.id}
      data-content-search-match={args.searchMatch ? "true" : undefined}
      data-conversation-turn-id={
        message.role === "assistant" && threadActionState
          ? message.id
          : undefined
      }
      className={sx(
        isFirst && styles.rowFirst,
        !isFirst &&
          !args.opensTranscript &&
          message.role === "user" &&
          (!args.userGroupPosition || args.userGroupPosition === "first") &&
          styles.rowTurnStart,
        args.userGroupPosition &&
          args.userGroupPosition !== "last" &&
          styles.rowGroupedWithNext,
      )}
    >
      {args.searchMatch ? (
        <p className={sx(styles.searchMatch)}>
          <SearchHighlight
            text={args.searchMatch.snippet}
            query={args.searchMatch.query}
          />
        </p>
      ) : null}
      {args.dateSeparator ? (
        <div className={sx(styles.dateSeparator)} data-conversation-date>
          <time dateTime={args.dateSeparator}>
            {formatDate(args.dateSeparator, { dateStyle: "long" })}
          </time>
        </div>
      ) : null}
      {args.returnSummary === "before" ? <ReturnSummaryCard taskId={taskId} /> : null}
      {message.role === "user" ? (
        <StageDivider taskId={taskId} turnId={startedTurnId} />
      ) : null}
      {message.role === "assistant" &&
      args.modelChangeFrom &&
      args.modelChangeTo ? (
        <Separator
          data-testid="model-change-separator"
          label={i18n.t("session:chatPanel.modelChange", {
            from: args.modelChangeFrom,
            to: args.modelChangeTo,
          })}
          aria-label={i18n.t("session:chatPanel.modelChangeLabel", {
            from: args.modelChangeFrom,
            to: args.modelChangeTo,
          })}
          xstyle={styles.modelChange}
        />
      ) : null}
      {/* A stage card is Stave's, so its turn sits on the agent's side. */}
      <GalleryMessage.Provider value={message.id}>
      <Message
        from={promptLayout.stage ? "assistant" : message.role}
        style={
          args.userGroupPosition && !promptLayout.stage
            ? ({
                "--message-bubble-radius":
                  USER_GROUP_BUBBLE_RADIUS[args.userGroupPosition],
              } as CSSProperties)
            : undefined
        }
      >
        <div
          className={sx(
            styles.shell,
            timeDetailsOpen && styles.shellDetailsOpen,
            message.role === "assistant" || promptLayout.stage
              ? styles.shellAssistant
              : styles.shellUser,
          )}
        >
          {message.role === "assistant" && message.modelResolution ? (
            <AutoRouteLine
              resolution={message.modelResolution}
              message={message}
            />
          ) : null}
          {/* A run prompt with no words of the user's draws no bubble: the
              bubble holds only what the person wrote. */}
          {promptLayout.bubble &&
          (!questionReply || Boolean(userMessageSourceText)) ? (
            <AgentRunBubbleFrame
              framed={promptLayout.row !== null || Boolean(questionReply)}
            >
              <MessageContent
                className={
                  message.role === "assistant"
                    ? sx(styles.assistantContent)
                    : undefined
                }
                onCopy={handleUserMessageCopy}
              >
                <TranscriptWideScope enabled={message.role === "assistant"}>
                  <MemoizedAssistantMessageBody
                    message={bodyMessage}
                    taskId={taskId}
                    messageId={message.id}
                    streamingEnabled={chatStreamingEnabled}
                    traceExpansionMode={traceExpansionMode}
                    showInterimMessages={showInterimMessages}
                    revealToolUseId={args.revealToolUseId}
                    revealRequestId={args.revealRequestId}
                    findTrace={args.findTrace}
                    revealTraceEntryId={args.revealTraceEntryId}
                  />
                </TranscriptWideScope>
                {message.role === "assistant" && args.documentTurnId ? (
                  <TurnDocumentRevisions turnId={args.documentTurnId} />
                ) : null}
              </MessageContent>
            </AgentRunBubbleFrame>
          ) : null}
          {promptLayout.stage ? (
            <AgentRunStageCard stage={promptLayout.stage} />
          ) : null}
          {agentRunPrompt && promptLayout.row ? (
            <AgentRunPromptRow
              text={agentRunPrompt.instructions}
              kind={promptLayout.row}
              align={promptLayout.stage ? "start" : "end"}
            />
          ) : null}
          {questionReply ? <QuestionReplyRow reply={questionReply} /> : null}
          {message.role === "user" && steerDeliveryLabel ? (
            <span className={sx(styles.steerLabel)}>{steerDeliveryLabel}</span>
          ) : null}
          {!staveWroteTurn || canRewindFiles ? (
            <MessageActions
              className={sx(
                message.role === "user" &&
                  !promptLayout.stage &&
                  styles.actionsUser,
                (message.role === "assistant" || promptLayout.stage) &&
                  styles.actionsAssistant,
              )}
            >
              <div className={sx(styles.actionRow)}>
                {message.providerId !== "user" && message.model ? (
                  <MessageAction
                    key="provider-action"
                    label={turnModelInfoLabel}
                    tooltip={
                      <TurnModelTooltip
                        modelLabel={turnModelLabel}
                        account={turnAccount}
                      />
                    }
                    press="none"
                    // The notation is a flat metadata row, so the action shell
                    // is stripped back to a positioning wrapper.
                    className={sx(styles.providerAction)}
                  >
                    <TurnModelChip
                      providerId={message.providerId}
                      model={message.model}
                      parts={turnModelInfoParts}
                      account={
                        turnAccount?.inline ? turnAccountName : undefined
                      }
                    />
                  </MessageAction>
                ) : null}
                {message.role === "assistant" && elapsedLabel ? (
                  <MessageAction
                    key="elapsed-action"
                    label={i18n.t("session:chatPanel.label")}
                    className={sx(styles.elapsedAction)}
                  >
                    {elapsedLabel}
                  </MessageAction>
                ) : null}
                {!staveWroteTurn &&
                (!questionReply || userMessageSourceText) ? (
                  <CopyButton key="copy-action" text={userMessageSourceText} />
                ) : null}
                {!staveWroteTurn ? (
                  <MessageTimeDetails
                    message={message}
                    onOpenChange={setTimeDetailsOpen}
                    className={sx(styles.turnActionsReveal)}
                  />
                ) : null}
                {canRewindFiles ? (
                  <MessageAction
                    key="rewind-action"
                    label={i18n.t("session:chatPanel.label2")}
                    disabled={historyAction != null}
                    onClick={() => void handleRewindPreview()}
                  >
                    {historyAction === "preview" ? (
                      <Loader aria-hidden size="xs" variant="scan" />
                    ) : (
                      <Undo2 className={sx(styles.rewindIcon)} />
                    )}
                  </MessageAction>
                ) : null}
                {/* Kiro can finish a turn with no usage record; the summary
                    still mounts so it can say so. Cursor never reports over
                    ACP, so an empty Cursor turn stays badge-less. */}
                {message.role === "assistant" &&
                (message.usage ||
                  message.delegatedUsage?.length ||
                  providerMayOmitTurnUsage(message.providerId)) &&
                !showRespondingWave ? (
                  <MessageUsageSummary
                    usage={message.usage}
                    delegatedUsage={message.delegatedUsage}
                    providerId={message.providerId}
                    model={message.model}
                    nativeProviderSessionId={message.nativeProviderSessionId}
                    previousTurn={previousAssistantTurn}
                  />
                ) : null}
                {message.role === "assistant" && !message.isStreaming ? (
                  <QuoteActions taskId={taskId} messageId={message.id} text={messageText} />
                ) : null}
                {message.role === "assistant" && !threadActionState ? (
                  <>
                    <TurnFileActions taskId={taskId} messageId={message.id} />
                    {/* Providers without thread actions still offer the handoff and Tars follow-ups. */}
                    <HandoffFollowUpAction taskId={taskId} messageId={message.id} />
                    <TarsFollowUpAction taskId={taskId} messageId={message.id} />
                  </>
                ) : null}
                {message.role === "assistant" && threadActionState ? (
                  <ConversationTurnActions
                    taskId={taskId}
                    messageId={message.id}
                    state={threadActionState}
                    className={sx(styles.turnActionsReveal)}
                  />
                ) : null}
              </div>
            </MessageActions>
          ) : null}
          {canRewindFiles || rewindDialogOpen ? (
            <Dialog
              open={rewindDialogOpen}
              onOpenChange={(open) => {
                if (historyAction !== "rewind") {
                  setRewindDialogOpen(open);
                }
              }}
            >
              <DialogContent
                showCloseButton={false}
                xstyle={styles.dialogContent}
              >
                <DialogHeader>
                  <DialogTitle>
                    {i18n.t("session:chatPanel.messageRow")}
                  </DialogTitle>
                  <DialogDescription>
                    {i18n.t("session:chatPanel.messageRow2")}
                  </DialogDescription>
                </DialogHeader>
                <div aria-live="polite" className={sx(styles.dialogBody)}>
                  {historyAction === "preview" && !rewindPreview ? (
                    <div className={sx(styles.dialogStatusRow)}>
                      <Loader aria-hidden size="xs" variant="scan" />
                      {i18n.t("session:chatPanel.messageRow3")}
                    </div>
                  ) : rewindPreview?.ok && rewindPreview.canRewind ? (
                    <>
                      <p className={sx(styles.dialogFilesLine)}>
                        {i18n.t("session:chatPanel.sentence39", {
                          value1: rewindPreview.filesChanged?.length ?? 0,
                          value2:
                            rewindPreview.insertions != null ||
                            rewindPreview.deletions != null
                              ? ` · +${rewindPreview.insertions ?? 0} / −${rewindPreview.deletions ?? 0}`
                              : "",
                        })}
                      </p>
                      {rewindPreview.filesChanged?.length ? (
                        <ul
                          aria-label={i18n.t("session:chatPanel.ariaLabel")}
                          className={sx(styles.dialogFileList)}
                        >
                          {rewindPreview.filesChanged.map((filePath) => (
                            <li
                              key={filePath}
                              className={sx(styles.dialogFileItem)}
                            >
                              {filePath}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className={sx(styles.dialogEmpty)}>
                          {i18n.t("session:chatPanel.messageRow5")}
                        </p>
                      )}
                    </>
                  ) : rewindPreview ? (
                    <p className={sx(styles.dialogError)}>
                      {rewindPreview.detail}
                    </p>
                  ) : null}
                </div>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={historyAction === "rewind"}
                    onClick={() => setRewindDialogOpen(false)}
                  >
                    {i18n.t("session:chatPanel.messageRow6")}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={
                      historyAction != null ||
                      !rewindPreview?.ok ||
                      !rewindPreview.canRewind
                    }
                    onClick={() => void handleRewindConfirm()}
                  >
                    {historyAction === "rewind" ? (
                      <Loader aria-hidden size="xs" variant="persist" />
                    ) : null}
                    {i18n.t("session:chatPanel.messageRow7")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : null}
        </div>
      </Message>
      </GalleryMessage.Provider>
      {args.returnSummary === "after" ? <ReturnSummaryCard taskId={taskId} /> : null}
    </div>
  );
});

/**
 * A send still waiting on Auto's classifier: the prompt as it will appear once
 * the turn starts, with the route status where the response will stream. The
 * turn-start update replaces this with the real rows in the same tick.
 *
 * An Agent-mode send draws only the prompt, as the row its run will write
 * (the assignment, its instructions folded): the run bar carries the status,
 * and the row the run writes replaces this one in the same render.
 */
function PendingAutoRouteTurn(props: {
  /** The task's first row, inside the empty transcript's padded layout. */
  first?: boolean;
  previousDate?: string;
  taskId: string;
  chatStreamingEnabled: boolean;
  showInterimMessages: boolean;
  traceExpansionMode: "auto" | "manual";
}) {
  useTranslation();
  const pending = usePendingAutoRoutingStore(
    (state) => state.byTaskId[props.taskId],
  );
  if (!pending) {
    return null;
  }
  return (
    <div
      className={sx(
        autoRouteLineStyles.pendingTurn,
        props.first && autoRouteLineStyles.pendingTurnFirst,
      )}
      data-testid={
        pending.agentRun ? "pending-agent-run-turn" : "pending-auto-route-turn"
      }
    >
      <MessageRow
        taskId={props.taskId}
        dateSeparator={buildConversationDateSeparators([
          { id: "previous", startedAt: props.previousDate },
          pending.userMessage,
        ]).get(pending.userMessage.id)}
        chatStreamingEnabled={props.chatStreamingEnabled}
        showInterimMessages={props.showInterimMessages}
        traceExpansionMode={props.traceExpansionMode}
        message={pending.userMessage}
        opensTranscript={props.first}
        pendingAgentRun={Boolean(pending.agentRun)}
      />
      {pending.agentRun ? null : (
        <Message from="assistant">
          <div className={sx(styles.shell, styles.shellAssistant)}>
            <PendingAutoRouteStatus pending={pending} />
          </div>
        </Message>
      )}
    </div>
  );
}

function ChatPanelMessageList(props: {
  findScopeId: string;
  scrollActivationKey?: string | number;
}) {
  useTranslation();
  const taskId = useScopedTaskId();
  const [
    activeTurnId,
    chatStreamingEnabled,
    showConversationTurnRail,
    showInterimMessages,
    reasoningExpansionMode,
    loadTaskMessages,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.activeTurnIdsByTask[taskId],
          state.settings.chatStreamingEnabled,
          state.settings.showConversationTurnRail,
          state.settings.showInterimMessages,
          state.settings.reasoningExpansionMode,
          state.loadTaskMessages,
        ] as const,
    ),
  );
  const messages = useAppStore(
    (state) =>
      state.taskHistoryMessagesByTask[taskId] ??
      state.messagesByTask[taskId] ??
      EMPTY_MESSAGES,
  );
  const [finding, setFinding] = useState(false);
  const [findQuery, setFindQuery] = useState("");

  const [findFocusRequest, setFindFocusRequest] = useState(0);
  const [focusFindTrigger, setFocusFindTrigger] = useState(false);
  const hasFailedSends = useAppStore(
    (state) => (state.failedSendsByTask[taskId]?.length ?? 0) > 0,
  );
  // The pending row's identity and phase, as a primitive: it keys the
  // bottom-pin so the row stays in view as it appears and changes.
  const pendingAutoRouteKey = usePendingAutoRoutingStore((state) => {
    const pending = state.byTaskId[taskId];
    return pending ? `${pending.id}:${pending.phase}` : null;
  });
  const providerSession = useAppStore(
    (state) => state.providerSessionByTask[taskId] ?? EMPTY_PROVIDER_SESSION,
  );
  const providerRuntimeCapabilities = useAppStore(
    (state) => state.providerRuntimeCapabilities,
  );
  const totalMessageCount = useAppStore(
    (state) => state.messageCountByTask[taskId] ?? 0,
  );
  const focusPendingInteractionRequest = useAppStore(
    (state) => state.focusPendingInteractionRequest,
  );
  const scrollToLatestMessageRequest = useAppStore(
    (state) => state.scrollToLatestMessageRequest,
  );
  const focusTranscriptToolRequest = useAppStore(
    (state) => state.focusTranscriptToolRequest,
  );
  const taskMessagesLoading = useAppStore(
    (state) => state.taskMessagesLoadingByTask[taskId] === true,
  );
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  const manualScrollIntentRef =
    useRef<ConversationManualScrollIntentHandle | null>(null);
  const readingLine = useRef<{
    node: HTMLElement;
    offset: number;
    scrollTop: number;
  } | null>(null);
  const keepReadingLine = useCallback((container: HTMLDivElement) => {
    const line = readingLine.current;
    // A late image or tool row can grow above the reader. Only adjust the
    // same mounted row when neither the reader nor the browser has moved it.
    if (!line || container.scrollTop !== line.scrollTop ||
        !container.contains(line.node) || Date.now() < suppressAnchorUntilRef.current) return;
    const delta = line.node.getBoundingClientRect().top -
      container.getBoundingClientRect().top + line.offset;
    if (Math.abs(delta) > 1) container.scrollTop += delta;
  }, []);
  const requestedTurn = useRef<{ messageId: string; pendingUntil: number } | null>(null);
  const turnRailRef = useRef<ConversationTurnRailHandle | null>(null);
  const turnRailNavigationFrameRef = useRef<number | null>(null);
  const retainedScrollToLatestMessageNonceRef = useRef(0);
  retainedScrollToLatestMessageNonceRef.current = retainTaskScrollToLatestNonce(
    {
      currentNonce: retainedScrollToLatestMessageNonceRef.current,
      request: scrollToLatestMessageRequest,
      taskId,
    },
  );
  const scrollToLatestMessageRequestNonce =
    retainedScrollToLatestMessageNonceRef.current;
  const [turnCompletionScrollTick, setTurnCompletionScrollTick] = useState(0);
  // A width change (e.g. a pane split narrowing this surface) re-wraps the
  // transcript taller. Virtuoso's own resize handler only re-pins while it
  // still believes it is at the bottom; if the initial bottom-pin had not yet
  // settled when the resize lands, that belief is already lost and the last
  // message is left stranded above the fold. Re-issue an explicit bottom
  // scroll on such a resize while the pane still intends the bottom.
  const [layoutRepinTick, setLayoutRepinTick] = useState(0);
  // While a layout reflow (a pane split narrowing this surface) is re-pinning
  // to the bottom, the scroll handler must not misread the transient gap as a
  // deliberate scroll-up and freeze the transcript on a reading anchor. The
  // window is short and only opens on a width change, so ordinary scroll-up
  // anchoring is unaffected.
  const suppressAnchorUntilRef = useRef(0);
  const previousActiveTurnIdRef = useRef<string | undefined>(activeTurnId);

  const visibleMessages = useMemo(
    () => visibleSteerMessageSegments(messages),
    [messages],
  );
  // Where you had left off, when this visit is a return with news.
  const returnAnchor = useReturnAnchor(taskId, visibleMessages);
  const returnAnchorMessageId = returnAnchor?.messageId;
  const returnAnchorPlacement = returnAnchor?.placement;
  const returnArrivalAt = returnAnchor?.arrivalAt;
  const currentArrivalAt = useTaskReturnStore(
    (state) => state.arrivalByTask[taskId]?.at,
  );
  const dateSeparators = useMemo(
    () => buildConversationDateSeparators(visibleMessages),
    [visibleMessages],
  );
  // Primitive strings per row, so a memoized row only re-renders when its own
  // marker or group changes.
  const modelChangeMarkers = useMemo(
    () => buildModelChangeMarkers(visibleMessages),
    [visibleMessages, i18n.language],
  );
  const userMessageGroups = useMemo(
    () => buildUserMessageGroups(visibleMessages, dateSeparators),
    [dateSeparators, visibleMessages],
  );
  const threadActionStateByMessageId = useMemo(
    () =>
      buildConversationTurnActionStateByMessageId({
        messages,
        providerSession,
        hasActiveTurn: Boolean(activeTurnId),
        runtimeCapabilities: providerRuntimeCapabilities,
      }),
    [activeTurnId, messages, providerRuntimeCapabilities, providerSession],
  );
  const turnRailItems = useMemo(
    () =>
      buildConversationTurnRailItems({
        messages: visibleMessages,
        actionStateByMessageId: threadActionStateByMessageId,
      }),
    [threadActionStateByMessageId, visibleMessages, i18n.language],
  );
  const newerMessageCount = useAppStore(
    (state) => (state.taskMessageWindowOffsetByTask[taskId] ?? 0) + (state.taskHistoryMessagesByTask[taskId] ? Math.max(0, (state.messageCountByTask[taskId] ?? 0) - (state.taskHistoryMessageCountByTask[taskId] ?? state.messageCountByTask[taskId] ?? 0)) : 0),
  );
  const workspaceId = useAppStore(
    (state) => state.taskWorkspaceIdById[taskId] ?? state.activeWorkspaceId,
  );
  const wholeTaskFind = useWholeTaskFind({
    taskId,
    workspaceId,
    query: findQuery,
    messages: useAppStore((state)=>state.messagesByTask[taskId] ?? EMPTY_MESSAGES),
    enabled: finding,
  });
  const hasOlderMessages =
    messages.length + newerMessageCount < totalMessageCount;
  // A read of this task's messages failed: never draw that as a new task, and
  // say so at the older-messages row.
  const messagesLoadFailed = useTaskMessageLoadFailures(
    (state) => state.failedByTask[taskId] === true,
  );
  const retryMessages = (mode: "latest" | "older" | "newer") => {
    clearTaskMessagesLoadFailure(taskId);
    void loadTaskMessages({ taskId, mode });
  };
  const showConversationLoadingState = shouldShowConversationLoadingState({
    visibleMessageCount: visibleMessages.length,
    totalMessageCount,
    taskMessagesLoading,
  });
  // With no rows the content pads itself; once the list draws, the list pads
  // its items and the rows after it take the column instead.
  const usesInnerLayout =
    visibleMessages.length === 0 && !showConversationLoadingState;
  // A new task's pending send is its only row: no empty list before it, so it
  // sits where its real first row will.
  const pendingIsFirstRow = usesInnerLayout && Boolean(pendingAutoRouteKey);
  const liveStreamingMessageId = activeTurnId && newerMessageCount === 0
    ? visibleMessages.at(-1)?.id
    : undefined;
  const latestVisibleMessageId = visibleMessages.at(-1)?.id;
  const lastVisibleMessageScrollFingerprint = useMemo(
    () => getMessageScrollFingerprint(visibleMessages.at(-1)),
    [visibleMessages],
  );
  const autoScrollKey = `${visibleMessages.length}:${lastVisibleMessageScrollFingerprint}:${pendingAutoRouteKey ?? ""}`;
  const forceScrollKey = newerMessageCount > 0 ? undefined : [
    scrollToLatestMessageRequestNonce,
    latestVisibleMessageId ?? "none",
    turnCompletionScrollTick,
    layoutRepinTick,
  ].join(":");
  const scrollContextKey = taskId;
  const messageIndexById = useMemo(
    () =>
      new Map(
        visibleMessages.map((message, index) => [message.id, index] as const),
      ),
    [visibleMessages],
  );
  // Each assistant turn is compared with the assistant turn before it so the
  // usage badge can name a prompt-cache miss and its likely cause. Snapshots
  // are memoized per message id so a memoized row keeps its identity.
  const previousAssistantTurnByMessageId = useMemo(() => {
    const map = new Map<string, PromptCacheTurnSnapshot | null>();
    let previous: PromptCacheTurnSnapshot | null = null;
    for (const message of visibleMessages) {
      if (message.role !== "assistant") {
        continue;
      }
      map.set(message.id, previous);
      if (message.usage) {
        previous = toPromptCacheTurnSnapshot(message);
      }
    }
    return map;
  }, [visibleMessages]);
  // A user message starts the turn of the assistant message after it. Agent run
  // stage dividers are keyed by that turn.
  const startedTurnIdByUserMessageId = useMemo(() => {
    const map = new Map<string, string>();
    let pendingUserMessageId: string | null = null;
    for (const message of visibleMessages) {
      if (message.role === "user") {
        pendingUserMessageId = message.id;
      } else if (pendingUserMessageId && message.turnId) {
        map.set(pendingUserMessageId, message.turnId);
        pendingUserMessageId = null;
      }
    }
    return map;
  }, [visibleMessages]);
  // A turn's documents show once, under its last finished reply.
  const documentTurnIdByMessageId = useMemo(() => {
    const lastMessageIdByTurn = new Map<string, string>();
    for (const message of visibleMessages) {
      if (message.role === "assistant" && message.turnId) {
        lastMessageIdByTurn.set(message.turnId, message.id);
      }
    }
    const map = new Map<string, string>();
    for (const message of visibleMessages) {
      if (
        message.turnId &&
        !message.isStreaming &&
        lastMessageIdByTurn.get(message.turnId) === message.id
      ) {
        map.set(message.id, message.turnId);
      }
    }
    return map;
  }, [visibleMessages]);
  const returnAnchorIndex = returnAnchorMessageId
    ? messageIndexById.get(returnAnchorMessageId)
    : undefined;
  const restoreAnchor = taskScrollAnchorCache.get(scrollContextKey);
  const restoreItemIndex = restoreAnchor
    ? messageIndexById.get(restoreAnchor.messageId)
    : undefined;
  // Re-pin to the bottom when this surface's width changes and the pane still
  // intends the bottom (no saved reading anchor). A pane split narrows the
  // conversation and re-wraps its messages taller; the explicit bottom intent
  // must survive that reflow. Width-only: a height change is the composer
  // growing/shrinking, which Virtuoso already follows.
  const hasBottomIntent = restoreItemIndex == null;
  useEffect(() => {
    if (!hasBottomIntent || typeof ResizeObserver === "undefined") {
      return;
    }
    const container = document.querySelector<HTMLElement>(
      `[data-testid="conversation-scroll-${escapeAttributeSelectorValue(taskId)}"]`,
    );
    if (!container) {
      return;
    }
    let lastWidth = container.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      if (nextWidth === lastWidth || nextWidth <= 0) {
        return;
      }
      lastWidth = nextWidth;
      // The pane still intends the bottom (guarded by `hasBottomIntent`, which
      // turns false as soon as the scroll handler saves a reading anchor), so a
      // width reflow should snap the latest message back into view. Open a
      // short window that stops the scroll handler from anchoring on the
      // transient gap this reflow opens, drop any anchor already recorded, and
      // ask the conversation to re-pin.
      suppressAnchorUntilRef.current = Date.now() + 500;
      taskScrollAnchorCache.delete(scrollContextKey);
      setLayoutRepinTick((current) => current + 1);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasBottomIntent, taskId, scrollContextKey]);
  const traceExpansionMode = getReasoningTraceExpansionMode({
    reasoningExpansionMode,
  });
  const pendingInteraction = useMemo(
    () => findLatestPendingToolInteraction({ messages: visibleMessages }),
    [visibleMessages],
  );

  useEffect(() => {
    return () => {
      if (turnRailNavigationFrameRef.current !== null) {
        window.cancelAnimationFrame(turnRailNavigationFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (previousActiveTurnIdRef.current && !activeTurnId && hasBottomIntent) {
      setTurnCompletionScrollTick((current) => current + 1);
    }
    previousActiveTurnIdRef.current = activeTurnId;
  }, [activeTurnId, hasBottomIntent]);

  useEffect(() => {
    if (restoreAnchor && restoreItemIndex == null && !taskMessagesLoading) {
      // An anchor whose message is no longer resident cannot be restored
      // safely. Drop it once loading settles so later activations use the
      // explicit bottom fallback instead of retrying stale geometry.
      taskScrollAnchorCache.delete(scrollContextKey);
    }
  }, [restoreAnchor, restoreItemIndex, scrollContextKey, taskMessagesLoading]);

  useEffect(() => {
    if (
      !focusPendingInteractionRequest ||
      focusPendingInteractionRequest.taskId !== taskId ||
      focusPendingInteractionRequest.exact ||
      !pendingInteraction
    ) {
      return;
    }

    const messageIndex = visibleMessages.findIndex(
      (message) => message.id === pendingInteraction.messageId,
    );
    if (messageIndex < 0) {
      return;
    }

    virtuosoRef.current?.scrollToIndex({
      index: messageIndex,
      align: "center",
      behavior: "smooth",
    });

    const requestId = pendingInteraction.part.requestId;
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        const node = document.querySelector<HTMLElement>(
          `[data-pending-interaction-request-id="${escapeAttributeSelectorValue(requestId)}"]`,
        );
        node?.scrollIntoView({ block: "center", behavior: "smooth" });
        node?.focus({ preventScroll: true });
      });
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) {
        window.cancelAnimationFrame(secondFrame);
      }
    };
  }, [
    taskId,
    focusPendingInteractionRequest,
    pendingInteraction,
    visibleMessages,
  ]);

  // A Turn Activity row asked to be shown in the conversation. Same two-step as
  // the pending-interaction focus above: the virtualized list has to mount the
  // message before its tool step exists in the DOM to scroll to.
  //
  // The request is a standing store value with no natural end — unlike the
  // pending-interaction one above, which stops when the prompt is answered — so
  // the nonce it carries is what marks it spent. Without that, `visibleMessages`
  // hands this effect a fresh array on every provider flush and a single row
  // click would keep yanking the transcript back to that step, and focus away
  // from the composer, for the rest of the session.
  //
  // A step outside the loaded window pages older messages in until it appears,
  // and every way the search can end (not in the conversation, too far back, a
  // failed load) says so instead of leaving the click with no answer.
  const handledFocusTranscriptNonceRef = useRef<number | null>(null);
  const transcriptRevealRef = useRef<{
    nonce: number;
    pages: number;
    inFlight: boolean;
  } | null>(null);
  const [transcriptRevealTick, setTranscriptRevealTick] = useState(0);
  // The step being revealed (a tool call, or an approval or answer you gave):
  // its row opens the trace that holds it, and focus moves once it is on screen.
  const [findTraceMessageId, setFindTraceMessageId] = useState<string>();
  const [searchMatch, setSearchMatch] = useState<{
    messageId: string;
    query: string;
    snippet: string;
  } | null>(null);
  // `target` reveals the message itself (a turn's reply, from its start) or
  // the return summary beside it, without moving focus.
  const [revealedStep, setRevealedStep] = useState<{
    messageId: string;
    toolUseId?: string;
    requestId?: string;
    traceEntryId?: string;
    searchQuery?: string;
    searchSnippet?: string;
    target?: "message" | "return-summary";
  } | null>(null);
  // Read by the focus wait below without restarting it on every provider flush.
  const visibleMessagesRef = useRef(visibleMessages);
  useEffect(() => {
    visibleMessagesRef.current = visibleMessages;
  }, [visibleMessages]);
  useEffect(() => {
    if (
      !focusTranscriptToolRequest ||
      focusTranscriptToolRequest.taskId !== taskId ||
      handledFocusTranscriptNonceRef.current ===
        focusTranscriptToolRequest.nonce
    ) {
      return;
    }
    const {
      toolUseId,
      decision,
      nonce,
      messageId: targetMessageId,
      searchQuery,
      searchSnippet,
    } = focusTranscriptToolRequest;
    const messageIndex = decision
      ? findMessageIndexByDecision({ messages: visibleMessages, ...decision })
      : targetMessageId
        ? visibleMessages.findIndex((message) => message.id === targetMessageId)
        : findMessageIndexByToolUseId({
            messages: visibleMessages,
            toolUseId: toolUseId ?? "",
          });
    if (transcriptRevealRef.current?.nonce !== nonce) {
      transcriptRevealRef.current = { nonce, pages: 0, inFlight: false };
    }
    const reveal = transcriptRevealRef.current;
    const step = decideTranscriptReveal({
      found: messageIndex >= 0,
      loading: taskMessagesLoading || reveal.inFlight,
      hasOlderMessages: targetMessageId ? reveal.pages === 0 : hasOlderMessages,
      pagesLoaded: reveal.pages,
      maxPages: TRANSCRIPT_REVEAL_MAX_PAGES,
    });
    if (step === "wait") {
      return;
    }
    if (step === "load-older") {
      reveal.inFlight = true;
      reveal.pages += 1;
      void loadTaskMessages({
        taskId,
        mode: "older",
        messageId: targetMessageId,
      }).then((result) => {
        if (transcriptRevealRef.current !== reveal) {
          return;
        }
        reveal.inFlight = false;
        if (result === "failed") {
          handledFocusTranscriptNonceRef.current = nonce;
          toast.error(i18n.t("session:chatPanel.transcriptStepLoadFailed"));
          return;
        }
        // Re-evaluate even when the page changed nothing on screen.
        setTranscriptRevealTick((tick) => tick + 1);
      });
      return;
    }
    handledFocusTranscriptNonceRef.current = nonce;
    if (step === "not-found") {
      toast.info(i18n.t("session:chatPanel.transcriptStepNotFound"));
      return;
    }
    if (step === "page-limit") {
      toast.info(i18n.t("session:chatPanel.transcriptStepTooFar"));
      return;
    }

    if (targetMessageId) {
      taskScrollAnchorCache.save(scrollContextKey, { messageId: targetMessageId, offset: 0 });
    }
    // Leave follow-the-bottom first, as the turn rail does: otherwise the next
    // height change (a row measured on the way, the trace opening) pulls the
    // transcript back to the latest message.
    manualScrollIntentRef.current?.markManualScrollIntent();
    // The jump renders the target's rows a frame late. A scroll report in
    // between would save a reading anchor from rows on their way out, and the
    // next render would restore to it, away from the step. The focus wait
    // below saves the anchor once the step is on screen.
    suppressAnchorUntilRef.current =
      Date.now() + TRANSCRIPT_STEP_ANCHOR_HOLD_MS;
    virtuosoRef.current?.scrollToIndex({
      index: messageIndex,
      align: targetMessageId ? "start" : "center",
      behavior: "auto",
    });
    const message = visibleMessages[messageIndex];
    if (message) {
      const traceEntry = searchQuery && message.role === "assistant" && !message.displayParts?.length
        ? findTraceSearchEntry(buildAssistantTrace({ message }).entries, searchQuery)
        : undefined;
      const messageId = message.id;
      setFindTraceMessageId(finding && searchQuery && (traceEntry || toolUseId) ? messageId : undefined);
      setRevealedStep(
        decision
          ? { messageId, requestId: decision.requestId }
          : toolUseId
            ? { messageId, toolUseId, searchQuery, searchSnippet }
            : traceEntry
              ? { messageId, traceEntryId: traceEntry.id, searchQuery, searchSnippet }
              : { messageId, target: "message", searchQuery, searchSnippet },
      );
    }
  }, [
    focusTranscriptToolRequest,
    finding,
    hasOlderMessages,
    loadTaskMessages,
    taskId,
    taskMessagesLoading,
    transcriptRevealTick,
    visibleMessages,
    scrollContextKey,
  ]);

  // Kept apart from the effect above so a provider flush, which hands that one
  // new messages, cannot cancel the wait. A finished turn's trace mounts
  // collapsed, so the step only exists once its row has opened it.
  useEffect(() => {
    if (!revealedStep) {
      return;
    }
    if (revealedStep.searchSnippet) {
      setSearchMatch({
        messageId: revealedStep.messageId,
        query: revealedStep.searchQuery ?? "",
        snippet: revealedStep.searchSnippet,
      });
    }
    const messageSelector = `[data-testid="conversation-scroll-${escapeAttributeSelectorValue(taskId)}"] [data-message-id="${escapeAttributeSelectorValue(revealedStep.messageId)}"]`;
    const requestId = revealedStep.requestId && escapeAttributeSelectorValue(revealedStep.requestId);
    const selector = revealedStep.target === "message"
      ? messageSelector
      : revealedStep.target === "return-summary"
        ? `${messageSelector} [data-testid="return-summary"]`
        : requestId
          ? [
              `${messageSelector} [data-approval-request-id="${requestId}"]`,
              `${messageSelector} [data-user-input-request-id="${requestId}"]`,
            ].join(", ")
          : revealedStep.traceEntryId
            ? `${messageSelector} [data-trace-anchor="${escapeAttributeSelectorValue(revealedStep.traceEntryId)}"]`
            : `${messageSelector} [data-tool-use-id="${escapeAttributeSelectorValue(revealedStep.toolUseId ?? "")}"]`;
    // Where the step now is becomes the reading anchor a later render keeps.
    const anchorAtStep = () => {
      suppressAnchorUntilRef.current = 0;
      const container = document.querySelector<HTMLElement>(
        `[data-testid="conversation-scroll-${escapeAttributeSelectorValue(taskId)}"]`,
      );
      const row = container?.querySelector<HTMLElement>(
        `[data-message-id="${escapeAttributeSelectorValue(revealedStep.messageId)}"]`,
      );
      if (container && row) {
        taskScrollAnchorCache.save(scrollContextKey, {
          messageId: revealedStep.messageId,
          offset: Math.round(
            container.getBoundingClientRect().top -
              row.getBoundingClientRect().top,
          ),
        });
      }
    };
    let frames = 0;
    let frame = 0;
    let settledFrames = 0;
    const focusStep = () => {
      const node = document.querySelector<HTMLElement>(selector);
      if (node) {
        // A message is read from its start; a step or the summary is centered.
        // Only a step takes focus: the others are places to read from.
        if (!revealedStep.target) {
          const viewport = node.closest("[data-transcript-scroller]")?.getBoundingClientRect();
          const bounds = node.getBoundingClientRect();
          const center = (bounds.top + bounds.bottom) / 2;
          const inView = viewport && center >= viewport.top && center <= viewport.bottom;
          // The virtual list can still apply its coarse message scroll after
          // the folded row mounts. Confirm the exact row after it remeasures.
          if (settledFrames === 0 || !inView) {
            node.scrollIntoView({ block: "center", behavior: "auto" });
            node.focus({ preventScroll: true });
            settledFrames = 0;
          }
          settledFrames += 1;
          if (settledFrames < 4 && ++frames < TRANSCRIPT_STEP_FOCUS_MAX_FRAMES) {
            frame = window.requestAnimationFrame(focusStep);
            return;
          }
        } else {
          node.scrollIntoView({
            block: revealedStep.target === "message" ? "start" : "center",
            behavior: "auto",
          });
        }
        if (
          revealedStep.target === "message" &&
          (revealedStep.searchSnippet ||
            document.activeElement?.closest('[data-testid="return-summary"]'))
        ) {
          // The card's button may scroll out of the list and unmount: focus
          // moves with the reader to the reply instead of falling to the page.
          if (!node.hasAttribute("tabindex")) {
            node.setAttribute("tabindex", "-1");
          }
          node.focus({ preventScroll: true });
        }
        anchorAtStep();
      } else if (frames > 0 && frames % TRANSCRIPT_STEP_REAIM_FRAMES === 0) {
        settledFrames = 0;
        // Rows on the way measure taller or shorter than estimated, so the
        // first jump can land a few rows off with the target not mounted:
        // aim again until it mounts.
        const index = visibleMessagesRef.current.findIndex(
          (message) => message.id === revealedStep.messageId,
        );
        if (index >= 0) {
          virtuosoRef.current?.scrollToIndex({
            index,
            align: "center",
            behavior: "auto",
          });
        }
      }
      if (node || ++frames >= TRANSCRIPT_STEP_FOCUS_MAX_FRAMES) {
        if (!node) {
          suppressAnchorUntilRef.current = 0;
        }
        setRevealedStep((current) =>
          current === revealedStep ? null : current,
        );
        return;
      }
      frame = window.requestAnimationFrame(focusStep);
    };
    frame = window.requestAnimationFrame(focusStep);
    return () => window.cancelAnimationFrame(frame);
  }, [revealedStep, scrollContextKey, taskId]);

  // Coming back to the task opens the conversation where you had left off:
  // once per return, when new messages follow the summary, the transcript
  // moves to it the way a decision's Show does. It waits for the transcript's
  // own first pins to the bottom to settle, which would undo an earlier move.
  // At the end of the conversation the summary is in view already. A return
  // is claimed once, also when it needs no move, so a reply arriving later
  // does not pull the reader away from the bottom.
  const returnRevealPending =
    returnAnchorIndex !== undefined && returnArrivalAt
      ? `${returnArrivalAt}|${returnAnchorMessageId}|${
          returnAnchorPlacement === "after" &&
          returnAnchorIndex === visibleMessages.length - 1
            ? "in-view"
            : "move"
        }`
      : null;
  // A return with nothing to say once its conversation is on screen spends
  // its move: news that shows up later (a reply while you watch) does not
  // pull you away from where you are reading.
  useEffect(() => {
    if (
      currentArrivalAt &&
      !returnAnchorMessageId &&
      visibleMessages.length > 0 &&
      !taskMessagesLoading
    ) {
      claimReturnReveal(taskId, currentArrivalAt);
    }
  }, [
    currentArrivalAt,
    returnAnchorMessageId,
    taskId,
    taskMessagesLoading,
    visibleMessages.length,
  ]);
  useEffect(() => {
    if (!returnRevealPending || !returnArrivalAt || !returnAnchorMessageId) {
      return;
    }
    if (!claimReturnReveal(taskId, returnArrivalAt)) {
      return;
    }
    if (returnRevealPending.endsWith("|in-view")) {
      return;
    }
    const messageId = returnAnchorMessageId;
    let moved = false;
    const timer = window.setTimeout(() => {
      moved = true;
      const index = visibleMessagesRef.current.findIndex(
        (message) => message.id === messageId,
      );
      if (index < 0) {
        return;
      }
      manualScrollIntentRef.current?.markManualScrollIntent();
      suppressAnchorUntilRef.current =
        Date.now() + TRANSCRIPT_STEP_ANCHOR_HOLD_MS;
      virtuosoRef.current?.scrollToIndex({
        index,
        align: "center",
        behavior: "auto",
      });
      setRevealedStep({ messageId, target: "return-summary" });
    }, RETURN_REVEAL_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
      // Unmounted or changed before the move ran: the next run may try again.
      if (!moved) {
        releaseReturnReveal(taskId, returnArrivalAt);
      }
    };
  }, [returnAnchorMessageId, returnArrivalAt, returnRevealPending, taskId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isConversationFindShortcut(event, props.findScopeId)) return;
      event.preventDefault();
      setFinding(true);
      setFindFocusRequest((request) => request + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.findScopeId]);
  const clearFindMatch = () => {
    setSearchMatch(null);
    setFindTraceMessageId(undefined);
    setRevealedStep((step) => step?.searchQuery ? null : step);
  };
  const stepFind = (backward: boolean) => {
    void wholeTaskFind.step(backward).then((hit) => {
      if (!hit) return;
      const state = useAppStore.getState();
      useAppStore.setState({
        focusTranscriptToolRequest: {
          taskId,
          messageId: hit.messageId,
          searchQuery: findQuery,
          searchSnippet: hit.snippet,
          nonce: (state.focusTranscriptToolRequest?.nonce ?? 0) + 1,
        },
      });
    });
  };
  return (
    // Find opens the `<details>` appendices that hold the query while it is open.
    <MessageFindQueryContext.Provider value={finding ? findQuery : ""}>
      {finding ? (
        <TranscriptFind
          query={findQuery}
          onQuery={(value) => {
            setFindQuery(value);
            clearFindMatch();
          }}
          onStep={stepFind}
          onClose={(restoresFocus) => {
            setFocusFindTrigger(!restoresFocus);
            setFinding(false);
            clearFindMatch();
          }}
          label={i18n.t("common:transcriptFind.wholeTask")}
          canStep={wholeTaskFind.results.length > 0}
          focusRequest={findFocusRequest}
          result={
            findQuery.trim().length < 2
              ? i18n.t("common:transcriptFind.minimum")
              : wholeTaskFind.status === "searching"
                ? i18n.t("common:transcriptFind.searching")
                : wholeTaskFind.status === "error"
                  ? i18n.t("common:transcriptFind.failed")
                  : !wholeTaskFind.results.length
                    ? i18n.t("common:transcriptFind.none")
                    : i18n.t("common:transcriptFind.position", {
                        current: wholeTaskFind.position,
                        total:
                          wholeTaskFind.offset + wholeTaskFind.results.length,
                        more: wholeTaskFind.nextOffset !== null ? "+" : "",
                      })
          }
        />
      ) : (
        <ConversationFindTrigger
          autoFocus={focusFindTrigger}
          onOpen={() => setFinding(true)}
        />
      )}
      <ConversationMedia collect={() => taskMedia(visibleMessages)}>
      <ConversationContent
        data-transcript-scroller=""
        data-testid={`conversation-scroll-${taskId}`}
        autoScrollKey={autoScrollKey}
        autoScrollBehavior="auto"
        forceScrollKey={forceScrollKey}
        scrollScopeKey={scrollContextKey}
        forceScrollScopeKey={scrollContextKey}
        manualScrollIntentRef={manualScrollIntentRef}
        restoreScrollPosition={restoreItemIndex != null}
        withInnerLayout={usesInnerLayout}
        onScrollPositionChange={({ atBottom, container }) => {
          readingLine.current = null;
          const navigation = requestedTurn.current;
          const explicit = navigation?.messageId;
          const target = explicit ? container.querySelector<HTMLElement>(
            `[data-conversation-turn-id="${escapeAttributeSelectorValue(explicit)}"]`,
          ) : null;
          const bounds = target?.getBoundingClientRect();
          const viewport = container.getBoundingClientRect();
          if (navigation) {
            // Ignore the outgoing rows until the virtual list first shows the
            // destination. Once it arrives, ordinary scrolling wins immediately.
            if (bounds && bounds.bottom > viewport.top && bounds.top < viewport.bottom) {
              navigation.pendingUntil = 0;
            } else if (Date.now() < navigation.pendingUntil) {
              return;
            } else {
              requestedTurn.current = null;
            }
          }
          const nextActiveRailMessageId = requestedTurn.current?.messageId ?? (atBottom
            ? turnRailItems.at(-1)?.messageId
            : findActiveConversationTurnMessageId({
                turns: Array.from(
                  container.querySelectorAll<HTMLElement>(
                    "[data-conversation-turn-id]",
                  ),
                ).flatMap((node) => {
                  const messageId = node.dataset.conversationTurnId;
                  if (!messageId) {
                    return [];
                  }
                  const bounds = node.getBoundingClientRect();
                  return [
                    {
                      messageId,
                      top: bounds.top,
                      bottom: bounds.bottom,
                    },
                  ];
                }),
                viewportTop: container.getBoundingClientRect().top,
                viewportHeight: container.clientHeight,
              }));
          if (nextActiveRailMessageId) {
            turnRailRef.current?.setActiveMessageId(nextActiveRailMessageId);
          }

          if (atBottom) {
            taskScrollAnchorCache.delete(scrollContextKey);
            return;
          }
          // A width reflow is mid-repin: ignore the transient non-bottom gap it
          // opens rather than freezing the transcript on a reading anchor.
          if (Date.now() < suppressAnchorUntilRef.current) {
            return;
          }
          const containerTop = viewport.top;
          const anchorNode = Array.from(
            container.querySelectorAll<HTMLElement>("[data-message-id]"),
          ).find((node) => node.getBoundingClientRect().bottom > containerTop);
          const messageId = anchorNode?.dataset.messageId;
          if (!anchorNode || !messageId) {
            return;
          }
          // Keep a signed offset for the first row below "Load older".
          const anchorTop = anchorNode.getBoundingClientRect().top;
          const offset = Math.round(containerTop - anchorTop);
          // During a fast wheel gesture the old virtual rows may remain mounted
          // for a frame. Wait for an on-screen row before correcting resizes.
          if (anchorTop < viewport.bottom) {
            readingLine.current = { node: anchorNode, offset, scrollTop: container.scrollTop };
          }
          taskScrollAnchorCache.save(scrollContextKey, { messageId, offset });
        }}
      >
        {hasOlderMessages && visibleMessages.length > 0 ? (
          <div className={sx(styles.loadOlderRow)}>
            {messagesLoadFailed && !taskMessagesLoading ? (
              <span role="alert" className={sx(styles.loadOlderFailed)}>
                {i18n.t("session:chatPanel.olderMessagesFailed")}
              </span>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={taskMessagesLoading}
              className={sx(styles.loadOlderButton)}
              onClick={() => retryMessages("older")}
            >
              {taskMessagesLoading
                ? i18n.t("session:chatPanel.chatPanelMessageList")
                : i18n.t("session:chatPanel.chatPanelMessageList2", {
                    value1:
                      totalMessageCount - messages.length - newerMessageCount,
                  })}
            </Button>
          </div>
        ) : null}
        {showConversationLoadingState ? (
          <SessionLoadingState
            testId="conversation-loading-state"
            title={i18n.t("session:chatPanel.title")}
            description={i18n.t("session:chatPanel.description2")}
          />
        ) : visibleMessages.length === 0 &&
          totalMessageCount > 0 &&
          messagesLoadFailed ? (
          <EmptyState
            role="alert"
            tone="danger"
            title={i18n.t("session:chatPanel.messagesFailedTitle")}
            description={i18n.t("session:chatPanel.messagesFailedDescription")}
            action={{
              children: i18n.t("common:actions.retry"),
              onClick: () => retryMessages("latest"),
            }}
          />
        ) : visibleMessages.length === 0 &&
          !hasFailedSends &&
          !pendingAutoRouteKey ? (
          <TaskStartGuide />
        ) : pendingIsFirstRow ? null : (
          <ConversationVirtualList
            listKey={scrollContextKey}
            listRef={virtuosoRef}
            data={visibleMessages}
            forceScrollKey={forceScrollKey}
            forceScrollScopeKey={scrollContextKey}
            restoreKey={props.scrollActivationKey}
            restoreItemIndex={restoreItemIndex}
            restoreItemId={restoreAnchor?.messageId}
            restoreItemOffset={restoreAnchor?.offset}
            onReadingLayoutChange={keepReadingLine}
            itemKey={(_, message) => message.id}
            itemContent={(index, message) => (
              <MessageRow
                taskId={taskId}
                findTrace={findTraceMessageId === message.id}
                searchMatch={
                  searchMatch?.messageId === message.id
                    ? searchMatch
                    : undefined
                }
                activeTurnId={activeTurnId}
                chatStreamingEnabled={chatStreamingEnabled}
                isFirst={index === 0}
                dateSeparator={dateSeparators.get(message.id)}
                liveStreamingMessageId={liveStreamingMessageId}
                showInterimMessages={showInterimMessages}
                traceExpansionMode={traceExpansionMode}
                threadActionState={threadActionStateByMessageId.get(message.id)}
                message={message}
                previousAssistantTurn={previousAssistantTurnByMessageId.get(
                  message.id,
                )}
                startedTurnId={startedTurnIdByUserMessageId.get(message.id)}
                documentTurnId={documentTurnIdByMessageId.get(message.id)}
                revealToolUseId={
                  revealedStep?.messageId === message.id
                    ? revealedStep.toolUseId
                    : undefined
                }
                revealRequestId={revealedStep?.messageId === message.id ? revealedStep.requestId : undefined}
                revealTraceEntryId={
                  revealedStep?.messageId === message.id
                    ? revealedStep.traceEntryId
                    : undefined
                }
                returnSummary={
                  message.id === returnAnchorMessageId
                    ? returnAnchorPlacement
                    : undefined
                }
                modelChangeFrom={modelChangeMarkers.get(message.id)?.from}
                modelChangeTo={modelChangeMarkers.get(message.id)?.to}
                userGroupPosition={userMessageGroups.get(message.id)?.position}
                userGroupNote={formatUserMessageGroupNotes(
                  userMessageGroups.get(message.id)?.notes,
                )}
              />
            )}
          />
        )}
        {newerMessageCount > 0 ? (
          <div className={sx(styles.loadOlderRow)}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={taskMessagesLoading}
              className={sx(styles.loadOlderButton)}
              onClick={() => retryMessages("newer")}
            >
              {i18n.t("common:transcriptFind.newer", {
                count: newerMessageCount,
              })}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={taskMessagesLoading}
              onClick={() => retryMessages("latest")}
            >
              {i18n.t("common:transcriptFind.latest")}
            </Button>
          </div>
        ) : null}
        <ConversationColumn flush={usesInnerLayout}>
          <TaskPullRequestWatchNotice workspaceId={workspaceId} taskId={taskId} />
          <AgentRunResultCard taskId={taskId} />
          <FailedOutgoingMessages taskId={taskId} />
          <PendingAutoRouteTurn
            first={pendingIsFirstRow}
            previousDate={Array.from(dateSeparators.values()).at(-1)}
            taskId={taskId}
            chatStreamingEnabled={chatStreamingEnabled}
            showInterimMessages={showInterimMessages}
            traceExpansionMode={traceExpansionMode}
          />
        </ConversationColumn>
      </ConversationContent>
      </ConversationMedia>
      {showConversationTurnRail ? (
        <ConversationTurnRail
          ref={turnRailRef}
          taskId={taskId}
          items={turnRailItems}
          hasEarlierMessages={hasOlderMessages}
          onNavigate={(item) => {
            manualScrollIntentRef.current?.markManualScrollIntent();
            if (turnRailNavigationFrameRef.current !== null) {
              window.cancelAnimationFrame(turnRailNavigationFrameRef.current);
            }
            turnRailNavigationFrameRef.current = window.requestAnimationFrame(
              () => {
                turnRailNavigationFrameRef.current = null;
                requestedTurn.current = {
                  messageId: item.messageId,
                  pendingUntil: Date.now() + TRANSCRIPT_STEP_ANCHOR_HOLD_MS,
                };
                readingLine.current = null;
                virtuosoRef.current?.scrollToIndex({
                  index: item.messageIndex,
                  align: "center",
                  behavior: "auto",
                });
                turnRailRef.current?.setActiveMessageId(item.messageId);
              },
            );
          }}
        />
      ) : null}
    </MessageFindQueryContext.Provider>
  );
}

const MemoizedChatPanelMessageList = memo(ChatPanelMessageList);

export function ChatPanel(props: { scrollActivationKey?: string | number }) {
  const findScopeId = useId();
  useTranslation();
  const taskId = useScopedTaskId();
  return (
    <TranscriptDelegationsProvider key={taskId} taskId={taskId}>
      {/* Virtualized rows remount on scroll: no AUI entrance replays here. */}
      <TranscriptEntranceScope>
        <Conversation
          data-chat-panel={findScopeId}
          className={sx(conversationFindMarker)}
        >
          <UndoFileRestore taskId={taskId} />
          <div className={sx(styles.panelColumn)}>
            <MemoizedChatPanelMessageList
              findScopeId={findScopeId}
              scrollActivationKey={props.scrollActivationKey}
            />
          </div>
          <ChatScrollToBottomButton taskId={taskId} />
        </Conversation>
      </TranscriptEntranceScope>
    </TranscriptDelegationsProvider>
  );
}
