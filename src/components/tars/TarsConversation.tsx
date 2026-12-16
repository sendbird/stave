import { TarsFilePreviewProvider } from "./TarsFilePreview";
import { ConfirmDialog } from "@/components/layout/ConfirmDialog";
import { ConversationMedia } from "@/components/ai-elements/conversation-media";
import { LinkifiedText } from "@/components/ui/linkified-text";
import { tarsMedia } from "./TarsAttachmentImages";
import { stageTarsPrCiFix } from "./ask-tars";
import { tarsCiPullRequest } from "@/lib/tars/pr-ci";
import { tarsReplyLacksNextStep } from "@/lib/tars/reply-next-step";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { isTarsBatchAction } from "@/lib/tars/batch";
import { TarsBatchProposal, TarsBatchRecordEntry, useTarsBatchRecords } from "./TarsBatchCard";
import { tarsWorkspaceRecordId } from "@/lib/tars/workspace-action";
import { tarsFollowUpNotice } from "@/lib/tars/events";
import { TarsWorkSelection } from "./TarsWorkSelection";
import { tarsRecordStyles as recordStyles } from "./tars-record.styles";
import { tarsSelectionStyles as selectionStyles } from "./tars-selection.styles";
import { changedReviewNotes, type TarsReviewNote } from "@/lib/tars/review-notes";
import { useTarsSnapshotStore } from "@/store/tars-snapshot-store";
import { setTarsDraftTarget } from "@/store/tars-draft-store";
import { useEffect, useLayoutEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Clock, FileDiff, MessageCircleQuestion, RefreshCw } from "lucide-react";
import { useTarsAttachments, useTarsAttachmentRunKeys, attachmentName } from "./use-tars-attachments";
import { useTranslation } from "@/i18n";
import { Toggle } from "@/components/aui/components/Toggle";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { composerTray } from "@/components/aui/recipes/composer-tray";
import { controlChrome } from "@/components/aui/recipes/control-chrome";
import { sx } from "@/components/aui/utils/stylex";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { TarsStartScreen } from "./TarsStart";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { TranscriptWideScope } from "@/components/ai-elements/transcript-wide";
import { transcriptWidthStyles, useTranscriptWidthTheme } from "@/components/ai-elements/transcript-width";
import { PromptInput } from "@/components/ai-elements/prompt-input";
import { buildModelSelectorValue } from "@/components/ai-elements/model-selector";
import type { TarsActionRecord, TarsActionReceipt, TarsAnswerInput, TarsAnswerResult, TarsAnswerSource, TarsConversationSettings, TarsDismissInput, TarsMessageView } from "@/lib/tars/conversation";
import {
  bindTarsShortAnswer, projectTarsDecisions, selectAnswerableTarsDecisions, tarsRecordedHoldReason, tarsUnverifiedDecisionId, type TarsDecisionView,
} from "@/lib/tars/decisions";
import { TARS_MESSAGE_MAX_CHARS, type TarsResponsibility } from "@/lib/tars/types";
import type { TarsConversationState } from "./use-tars-conversation";
import { describeTarsQueueWait } from "@/lib/tars/detail";
import { tarsSideViewStyles } from "./tars-side-view.styles";
import { tarsStyles as styles } from "./tars.styles";
import { tarsTrayStyles as trayStyles } from "./tars-tray.styles";
import { selectTarsActivityNotices, type TarsFlow } from "@/lib/tars/flow-model";
import type { BridgeFocusTarget } from "@/store/bridge-focus-store";
import type { TarsSideViewTarget } from "@/lib/tars/side-view";
import { TarsActivityNoticeLine, TarsFlowBlock } from "./TarsFlowBlock";
import { TarsActionRecordLine } from "./TarsActionRecordLine";
import { describeTarsDecisionSubject, TarsDecisionCard, type TarsDecisionCardContext, type TarsDecisionCardProps } from "./TarsDecisionCard";
import { tarsDockStyles as dockStyles } from "./tars-decision-dock.styles";
import { TarsAllowRuleError, TarsAllowRuleRecord, useTarsAllowRecords } from "./TarsAllowRules";
import { TarsDecisionDock, TarsWaitingRecord, type TarsDecisionDockController, type TarsDockItem } from "./TarsDecisionDock";
import { TarsAgentRequestCard, tarsRequestSource } from "./TarsAgentRequestCard";
import { useTarsAgentRequests } from "./use-tars-agent-requests";
import { orderTarsDock } from "@/lib/tars/agent-requests";
import { TarsPublishCard } from "./TarsPublishCard";
import { TarsNeverRuleNotice } from "./TarsNeverRuleNotice";
import { TarsPublishRecordLine } from "./TarsPublishRecordLine";
import { TarsRecordDetail, TarsRecordList, TarsRecordOpenWorkContext, TarsRecordRow, TarsRecordThread, TarsWorkChip } from "./TarsRecord";
import { TarsReceiptRow } from "./TarsReceiptRow";
import type { TarsPublishContext } from "./use-tars-publish";
import type { TarsBridgeApi } from "@/lib/tars/types";
import {
  appendTarsDraft, beginTarsDraftSend, restoreFailedTarsMessage, flushTarsDraft, hydrateTarsDraft, setTarsDraftText, setTarsDraftWorkingChanges, settleTarsDraftSend, useTarsDraftStore,
} from "@/store/tars-draft-store";
import {
  cancelTarsIntake, chooseTarsIntakeTargetAgain, keepTarsIntakeTarget, tarsIntakeHoldsSend, tarsIntakeStatus,
} from "@/store/tars-intake";
import { TarsIntakeSourceHeader } from "./TarsIntakeSource";
import {
  TarsComposerAttachments, TarsConversationError, TarsMessageAttachments, TarsMessageFailure, TarsMessageStatus, useTarsTextScale,
} from "./TarsMessageChrome";
import { tarsMessageStyles as chrome } from "./tars-message.styles";
import { TarsEdgeTime, type TarsTranscriptEntry } from "./TarsTranscriptLayout";
import { TarsAwayTranscript } from "./TarsAwaySummary";
import { tarsTranscriptStyles as transcriptStyles } from "./tars-transcript.styles";
import { TarsClearCard, TarsClearProposalRecord, TarsClearRecordLine, TarsSuggestionChips } from "./TarsClear";
import type { TarsClearContext } from "./use-tars-clear";
import type { TarsSuggestion } from "@/lib/tars/suggestions";
import type { TarsSuggestionsState } from "./use-tars-suggestions";

/** The composer's suggestions: the model's chips, their retry, and the facts they were written about. */
export interface TarsConversationSuggestions { state: TarsSuggestionsState; facts: readonly Pick<TarsSuggestion, "kind">[]; retry?: () => void }
import { useTarsNotificationFocus } from "./use-tars-notification-focus";

export { TarsActionRecordLine } from "./TarsActionRecordLine";

/** The longest message Tars accepts; over it the composer shows its one error line and does not send. */
const TARS_MESSAGE_LIMIT = TARS_MESSAGE_MAX_CHARS;

/** What the conversation needs to show a delegated responsibility's flow in place. */
export interface TarsFlowContext {
  /** The flow of an applied delegate receipt; null keeps the receipt line. */
  flowFor: (receipt: TarsActionReceipt) => TarsFlow | null;
  onShowInBridge: (target: BridgeFocusTarget) => void;
  /** Opens a flow node's part of the side view. */
  onOpenSide?: (target: TarsSideViewTarget) => void;
}

/** What the view asks of the conversation: put text in the composer, or answer a decision from outside the transcript. */
export interface TarsConversationController {
  /** Adds text to the draft (after what is there) and focuses the composer; nothing is sent. */
  insert: (text: string) => void;
  selectWork: (responsibilityId: string) => void;
  draftCheck: (responsibilityId: string, messageId: string) => "missing" | "busy" | "draft" | null;
  /** Shows the work's waiting decision card above the composer and moves focus to it; the composer takes focus when none waits. */
  showDecision: (responsibilityId: string) => void;
  showDecisionById: (decisionId: string) => "busy" | "missing" | null;
  answer: TarsDecisionAnswerHandler;
  focusComposer: () => void;
}

export type TarsDecisionAnswerHandler = (decision: TarsDecisionView, optionIndex: number, source: TarsAnswerSource) => void;

/** A clear proposal in place of its receipt: the card while it waits, its record once confirmed, one line once declined. */
function TarsClearProposal({ view, clear }: { view: TarsClearContext["proposals"][number]; clear: TarsClearContext }) {
  const { t } = useTranslation(["shell"]);
  if (view.record) return <TarsClearProposalRecord record={view.record} busy={clear.busy} error={clear.errors.get(view.record.requestId)}
    onUndo={() => void clear.undo(view.record!.requestId)} />;
  if (clear.declined.has(view.requestId)) return <TarsRecordList><TarsRecordRow state="stopped" lead={t("shell:tars.record.clear")}
    subject={t("shell:tars.clear.card.declined")} data-tars-clear-proposal="declined" /></TarsRecordList>;
  return <TarsClearCard id={view.requestId} scopes={view.scopes} counts={clear.counts} busy={clear.busy} error={clear.errors.get(view.requestId)}
    onDecline={() => clear.decline(view.requestId)} onConfirm={(source) => void clear.clear(view.scopes, source, view.requestId)} />;
}

/** A publish proposal in place of its receipt: the card while it waits, else one line. */
function TarsPublishProposal({ view, publish, titleOf, matchedRules }: { view: TarsPublishContext["proposals"][number]; publish: TarsPublishContext; titleOf?: (id: string) => string | undefined;
  /** The user's "never do" rules the host matched for this proposal. */
  matchedRules?: TarsActionReceipt["matchedRules"] }) {
  const { t } = useTranslation(["shell"]);
  const row = publish.rowOf(view.responsibilityId);
  const title = titleOf?.(view.responsibilityId) ?? view.responsibilityId;
  if (view.record && view.state === "settled") return <TarsRecordList><TarsPublishRecordLine record={view.record} row={row} title={title} onRetry={publish.retryFor(view.record) ?? undefined} /></TarsRecordList>;
  const line = (text: string, kind: "invalid" | "declined") => <TarsRecordList>
    <TarsRecordRow state={kind === "invalid" ? "skipped" : "stopped"} values={<TarsWorkChip title={title} responsibilityId={view.responsibilityId} />} subject={text}
      data-tars-publish-proposal={kind} /></TarsRecordList>;
  if (view.state === "invalid") return line(t("shell:tars.publish.proposal.invalid"), "invalid");
  if (publish.declined.has(view.requestId)) return line(t("shell:tars.publish.proposal.declined"), "declined");
  if (!row) return null;
  const { preview, state } = publish.previewOf(row.id);
  return <TarsPublishCard id={view.requestId} row={row} preview={preview} previewState={state} initial={view.record} busy={publish.busyId === view.requestId}
    error={publish.errors.get(view.requestId)} onDecline={() => publish.onDecline(view.requestId)} notice={<TarsNeverRuleNotice matches={matchedRules} />}
    onPublish={view.checked ? (words, source) => publish.onPublish({ id: view.requestId, responsibilityId: row.id, expectedRevision: view.expectedRevision }, words, source) : undefined} />;
}

export function TarsConversationMessage({ message, receipts, name, busy, onCancel, onResend, onRecheck, titleOf, agentNameOf, flows, decisions, onAnswer, answerErrors, context, publish, clear, onOpenWaiting, onCiFixDraft, recordsByRequest }: {
  onCiFixDraft?: (url: string) => void;
  recordsByRequest?: ReadonlyMap<string, TarsActionRecord>;
  message: TarsMessageView; receipts: TarsActionReceipt[]; name: string; busy: boolean; onCancel: () => void;
  /** Puts a failed message's words back in the message box; absent, its failure offers no action. */
  onResend?: () => boolean | void;
  onRecheck?: () => void;
  titleOf?: (responsibilityId: string) => string | undefined;
  /** The display name of a delegate action's agent. */
  agentNameOf?: (agentId: string) => string | undefined;
  flows?: TarsFlowContext;
  /** This message's decisions (`projectTarsDecisions`); a receipt with one shows as its card. */
  decisions?: readonly TarsDecisionView[];
  /** Absent: cards show their state without buttons. */
  onAnswer?: TarsDecisionAnswerHandler;
  answerErrors?: ReadonlyMap<string, string>;
  /** What a decision card shows about its target, and where Esc leaves it. */
  context?: TarsDecisionCardContext;
  /** Publish proposals and their cards; absent, a publish proposal stays a receipt line. */
  publish?: TarsPublishContext;
  /** Clear proposals and their cards; absent, a clear proposal stays a receipt line. */
  clear?: TarsClearContext;
  /** Waiting forms live in the dock; their history entries open that queue item. */
  onOpenWaiting?: (id: string) => void;
}) {
  const { t } = useTranslation(["shell", "sourceControl"]);
  const cards = new Map((decisions ?? []).filter((view) => view.messageId === message.id).map((view) => [view.actionIndex, view]));
  const publishViews = new Map((publish?.proposals ?? []).filter((view) => view.messageId === message.id).map((view) => [view.actionIndex, view]));
  const clearViews = new Map((clear?.available ? clear.proposals : []).filter((view) => view.messageId === message.id).map((view) => [view.actionIndex, view]));
  // An applied delegation reads as its flow block, and a decision as its card, so their receipt lines would only repeat them.
  const flowed = receipts.map((receipt) => ({ receipt, flow: flows?.flowFor(receipt) ?? null, card: receipt.action.kind === "workspace" && receipt.status === "applied" ? null : cards.get(receipt.actionIndex) ?? null }));
  const delegated = flowed.filter(({ receipt, flow, card }) =>
    receipt.action.kind === "delegate" && (flow || card?.state === "waiting"));
  const lines = flowed.filter((entry) => !entry.flow && !entry.card && !publishViews.has(entry.receipt.actionIndex) && !clearViews.has(entry.receipt.actionIndex))
    .map((entry) => entry.receipt).filter(receipt => !isTarsBatchAction(receipt.action) || receipt.status === "rejected");
  const origin = message.origin;
  const userWords = !origin;
  const bubble = message.text ? <div className={sx(chrome.userBubble)} data-tars-user-bubble=""><MessageContent><LinkifiedText as="p" className={sx(chrome.messageText)} text={message.text} /></MessageContent></div> : null;
  // An automatic follow-up the work outran was never sent: its line says so itself, as one item, with no "Cancelled" status under it.
  const superseded = origin?.kind === "followUp" && message.state === "cancelled";
  // A chosen option is recorded on its card; an automatic follow-up (or a re-ask) says why it exists, with its time on the rail. Neither is shown as the user's words.
  const followUpTitle = origin?.kind === "followUp" ? titleOf?.(origin.responsibilityId) ?? origin.responsibilityId : null;
  const originLine = origin?.kind === "reask" ? t(`shell:tars.decision.reaskLine.${origin.reason}`)
    : origin?.kind === "followUp" ? t(`shell:tars.followUp.line.${origin.reason === "stageAsksUser" && origin.stage === "gate" ? "stageGate" : origin.reason}`)
      : null;
  const head = origin?.kind === "reask" ? <TarsRecordRow state="info" icon={MessageCircleQuestion} subject={originLine} data-tars-reask="" at={message.createdAt} />
    : origin?.kind === "followUp" ? <TarsRecordRow state={superseded ? "skipped" : "info"} icon={RefreshCw} data-tars-follow-up={origin.reason} at={message.createdAt}
      subject={originLine} wrapSubject values={<span className={sx(recordStyles.followUpTitle)}>{followUpTitle}</span>}
      detail={superseded ? <TarsRecordDetail data-tars-follow-up-superseded="">{t("shell:tars.followUp.superseded")}</TarsRecordDetail> : null} />
      : null;
  const ci = message.state === "answered" && message.decision?.ciFailureHead && userWords ? tarsCiPullRequest(message.text) : null;
  const outcome = [
    message.reply !== null ? <Message key="reply" from="assistant" aria-label={t("shell:tars.conversation.replyFrom", { name })} data-tars-reply=""><MessageContent>
      {/* A wide table may claim the transcript's wide measure; prose, code and cards keep the reading column. */}
      <TranscriptWideScope enabled><MessageResponse fileLinkContext="none" lineBreaks="paragraph">{message.reply}</MessageResponse></TranscriptWideScope></MessageContent></Message>
      : message.state === "failed" ? <TarsMessageFailure key="failure" message={message} onRecheck={onRecheck} onResend={userWords && onResend ? onResend : undefined} />
        : message.state !== "answered" && !superseded ? <TarsMessageStatus key="status" state={message.state} busy={busy} onCancel={onCancel} inspection={message.inspection} /> : null,
    ci && onCiFixDraft ? <div key="ciFix"><Button type="button" size="sm" variant="secondary"
      data-testid="tars-ci-fix-draft" onClick={() => onCiFixDraft(ci.url)}>{t("sourceControl:tarsCI.fixAction")}</Button></div> : null,
    // Why it has not started yet, or that its first attempt failed and Tars is trying once more: never a silent wait.
    message.state === "queued" && message.waiting ? <TarsRecordList key="waiting"><TarsRecordRow state="info" icon={Clock} at={message.waiting.since}
      subject={t(`shell:tars.conversation.waiting.${message.waiting.reason}`)} data-tars-message-waiting={message.waiting.reason} /></TarsRecordList>
      : message.state === "reasoning" && message.retry ? <TarsRecordList key="retry"><TarsRecordRow state="info" icon={RefreshCw} at={message.retry.at}
        subject={t(`shell:tars.conversation.retrying.${message.retry.cause}`)} data-tars-message-retry={message.retry.cause} /></TarsRecordList>
        : null,
    // Whatever the reply says, and whatever a later round retried, the user can tell the provider's default model wrote the answer.
    message.state === "answered" && message.defaultModel ? <TarsRecordList key="defaultModel"><TarsRecordRow state="info" icon={RefreshCw}
      subject={t("shell:tars.conversation.answeredOnDefaultModel")} data-tars-message-default-model="" /></TarsRecordList> : null,
    // A short decline that gives no reason or way on still leaves the user one.
    message.state === "answered" && userWords && message.reply && !message.decision?.actions.length && tarsReplyLacksNextStep(message.reply)
      ? <TarsRecordList key="noNextStep"><TarsRecordRow state="info" icon={MessageCircleQuestion}
        subject={t("shell:tars.conversation.noNextStep")} data-tars-no-next-step="" /></TarsRecordList> : null,
    // Actions the model returned malformed were left out; the reply and the valid ones stay.
    message.decision?.dropped?.length ? <TarsRecordList key="dropped"><TarsRecordRow state="skipped"
      subject={t("shell:tars.conversation.droppedActions", { count: message.decision.dropped.length })} data-tars-dropped-actions={message.decision.dropped.length} /></TarsRecordList> : null,
    lines.length ? <TarsRecordList key="lines" aria-label={t("shell:tars.conversation.actions")}>
      {lines.map((receipt) => <TarsReceiptRow key={receipt.actionIndex} receipt={receipt} titleOf={titleOf} agentNameOf={agentNameOf} record={recordsByRequest?.get(tarsWorkspaceRecordId(receipt.messageId, receipt.actionIndex))} workspaceNameOf={context?.workspaceNameOf} />)}
    </TarsRecordList> : null,
    ...flowed.map(({ receipt, card }) => card
      ? card.state === "waiting" && onOpenWaiting ? <TarsWaitingRecord key={`decision:${receipt.actionIndex}`} id={card.id} subject={describeTarsDecisionSubject(card, titleOf)} onOpen={() => onOpenWaiting(card.id)} />
      : <TarsDecisionCard key={`decision:${receipt.actionIndex}`} decision={card} titleOf={titleOf} {...context} busy={busy} error={answerErrors?.get(card.id)}
        onAnswer={onAnswer ? (view, index, source) => onAnswer(view, index, source) : undefined} /> : null),
    ...(publish ? [...publishViews.values()].map((view) => view.state === "waiting" && !publish.declined.has(view.requestId) && onOpenWaiting
      ? <TarsWaitingRecord key={`publish:${view.actionIndex}`} id={view.requestId} subject={t("shell:tars.publish.card.title")} onOpen={() => onOpenWaiting(view.requestId)} />
      : <TarsPublishProposal key={`publish:${view.actionIndex}`} view={view} publish={publish} titleOf={titleOf}
      matchedRules={receipts.find((receipt) => receipt.actionIndex === view.actionIndex)?.matchedRules} />) : []),
    ...receipts.filter(receipt => isTarsBatchAction(receipt.action) && receipt.status !== "rejected").map(receipt => isTarsBatchAction(receipt.action) ? <TarsBatchProposal key={`batch:${receipt.actionIndex}`} action={receipt.action} receipt={receipt} /> : null),
    ...(clear ? [...clearViews.values()].map((view) => <TarsClearProposal key={`clear:${view.actionIndex}`} view={view} clear={clear} />) : []),
    delegated.length > 1 ? <details key="workGroup" data-tars-work-group="">
      <summary className={sx(tarsSideViewStyles.compareTrigger)}>{t("shell:tars.tray.runGroup")}</summary>
      <TarsRecordList aria-label={t("shell:tars.tray.runGroup")}>
        {delegated.map(({ receipt, card, flow }) => {
          const action = receipt.action;
          if (action.kind !== "delegate") return null;
          const row = flow && context?.rowOf?.(flow.responsibilityId);
          const workspace = context?.workspaceNameOf?.(action.workspaceId) ?? action.workspaceId;
          const wait = row?.state === "queued" ? describeTarsQueueWait(row) : null;
          return <TarsRecordRow key={receipt.actionIndex} state={flow ? "info" : "pending"}
            lead={flow ? flow.state ? t(`shell:tars.states.${flow.state}`) : t("shell:tars.flow.notFinished") : t("shell:tars.tray.confirmFirst")}
            subject={flow?.title ?? action.title} detail={wait ? t("shell:tars.tray.waitIn", { workspace, wait }) : workspace}
            actions={flow && flows?.onOpenSide ? <Button size="xs" variant="ghost"
              onClick={() => flows.onOpenSide?.({ responsibilityId: flow.responsibilityId, kind: flow.progress ? "timeline" : "brief" })}>
              {t(flow.progress ? "shell:tars.tray.monitor.timeline" : "shell:tars.tray.monitor.brief")}
            </Button> : card && onOpenWaiting ? <Button size="xs" variant="ghost"
              onClick={() => onOpenWaiting(card.id)}>{t("shell:tars.dock.review")}</Button> : null} />;
        })}
      </TarsRecordList>
    </details> : null,
    ...flowed.map(({ receipt, flow }) => flow
      ? <TarsFlowBlock key={`flow:${receipt.actionIndex}`} flow={flow} agentNameOf={agentNameOf} onShowInBridge={flows?.onShowInBridge} onOpenSide={flows?.onOpenSide} /> : null),
  ];
  return <div className={sx(chrome.exchange)} data-tars-message={message.id} data-tars-message-origin={origin?.kind}>
    {head
      // The origin line heads everything the follow-up led to, so its reply reads as Tars's own and never as a separate record and message.
      ? <TarsRecordThread head={head} role="group" aria-label={followUpTitle ? t("shell:tars.followUp.line.withTitle", { reason: originLine, title: followUpTitle }) : originLine ?? undefined}>{outcome}</TarsRecordThread>
      : <>
        {origin?.kind === "answer" ? null
          // The user's words sit on the trailing side in a bubble no wider than they need, under what came with them; Tars's reply reads full-width.
          : <Message from="user" aria-label={t("shell:tars.conversation.you")} data-tars-user-message=""><div className={sx(chrome.userColumn)}>
            {message.target ? <p className={sx(selectionStyles.messageTarget)} data-tars-message-target={message.target.responsibilityId}>
              {context?.rowOf?.(message.target.responsibilityId)
                ? <TarsWorkChip title={titleOf?.(message.target.responsibilityId) ?? message.target.responsibilityId} responsibilityId={message.target.responsibilityId} />
                : t("shell:tars.selection.messageTarget", { title: titleOf?.(message.target.responsibilityId) ?? message.target.responsibilityId })}
            </p> : null}
            <TarsMessageAttachments messageId={message.id} attachments={message.attachments ?? []} workingChanges={Boolean(message.includeWorkingChanges)}
              unsentMarkdown={message.state === "answered" && !message.decision?.actions.some((action) =>
                action.kind === "control" && action.input?.savedMarkdown) ? message.savedMarkdown : undefined} />
            {/* The time sits beside the bubble on its last line, shown on hover or focus. */}
            {bubble ? <div className={sx(transcriptStyles.bubbleRow)}><TarsEdgeTime at={message.createdAt} />{bubble}</div> : null}
          </div></Message>}
        {outcome}
      </>}
  </div>;
}

/**
 * The composer's one per-message choice, icon-only at every width like the
 * composer's other controls. Its accessible name is the full choice (the
 * Toggle's hidden label), the tooltip leads with that same name, and what it
 * does is the tooltip's second line and the control's description.
 */
function TarsWorkingChangesToggle({ pressed, disabled, onPressedChange }: { pressed: boolean; disabled: boolean; onPressedChange: (pressed: boolean) => void }) {
  const { t } = useTranslation(["shell"]);
  const hintId = useId();
  const label = t("shell:tars.conversation.workingChanges.toggle");
  const hint = t("shell:tars.conversation.workingChanges.hint");
  return <>
    <Tooltip content={<span className={sx(styles.tooltipBody)}><span>{label}</span><span className={sx(styles.tooltipHint)}>{hint}</span></span>}>
      <Toggle size="sm" iconOnly pressed={pressed} disabled={disabled} onPressedChange={(next) => onPressedChange(next)}
        xstyle={pressed ? chrome.toggleQuietPressed : [controlChrome.triggerQuiet, chrome.toggleQuiet]}
        icon={<FileDiff aria-hidden="true" className={sx(styles.toggleIcon)} />} aria-describedby={hintId} data-tars-working-changes-toggle="">
        {label}
      </Toggle>
    </Tooltip>
    <VisuallyHidden id={hintId}>{hint}</VisuallyHidden>
  </>;
}

function byMessage<T extends { messageId: string | null }>(items?: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items ?? []) {
    if (item.messageId === null) continue;
    const group = groups.get(item.messageId);
    if (group) group.push(item);
    else groups.set(item.messageId, [item]);
  }
  return groups;
}

export function TarsConversation({ reviewBundle, clearReview, state, name, initialSettings, titleOf, rowOf, workspaceNameOf, onOpenTask, agentNameOf, flows, floor, responsibilities, onAnswer, onDismissDecision, sidePanel, controller, publish, onOpenPublish, notices, composerStatus, draftBridge, draftProfileId, requestBridge, clear, suggestions }: {
  state: TarsConversationState; name: string; initialSettings: TarsConversationSettings; titleOf?: (responsibilityId: string) => string | undefined;
  rowOf?: TarsDecisionCardProps["rowOf"];
  workspaceNameOf?: TarsDecisionCardProps["workspaceNameOf"];
  reviewBundle?: { work: string; run: string; notes: readonly TarsReviewNote[]; text: string };
  clearReview?: (sent: boolean) => void;
  onOpenTask?: TarsDecisionCardProps["onOpenTask"];
  agentNameOf?: (agentId: string) => string | undefined;
  flows?: TarsFlowContext;
  /** Keeps the conversation at its minimum width while the tray is pinned beside it. */
  floor?: boolean;
  /** The last snapshot's responsibilities; null before one was read, so no target-bound decision is offered on a guess. */
  responsibilities?: readonly TarsResponsibility[] | null;
  /** Sends one answer through the host; null when it could not be sent. */
  onAnswer?: (input: TarsAnswerInput) => Promise<TarsAnswerResult | null>;
  /** Dismisses one waiting decision card; null when it could not be sent. Absent: cards offer no Dismiss. */
  onDismissDecision?: (input: TarsDismissInput) => Promise<TarsAnswerResult | null>;
  /** The narrow side view: between the transcript and the composer, so both stay in view. */
  sidePanel?: ReactNode;
  controller?: Ref<TarsConversationController>;
  /** Publish cards: word proposals in place, records of cards the user opened, and the card open now at the end. */
  publish?: TarsPublishContext;
  onOpenPublish?: (row: TarsResponsibility) => void;
  notices?: ReactNode;
  /** The work running now, in the composer band above the message field; absent while nothing runs. */
  composerStatus?: ReactNode;
  /** Where the draft is saved across restarts; absent, it lasts for this window. */
  draftBridge?: Pick<TarsBridgeApi, "getDraft" | "saveDraft">;
  /** The profile this conversation is of, whose draft `draftBridge` reads and writes; absent is the default profile. */
  draftProfileId?: string;
  /** Where an answer to an agent's request is sent; absent, the app's Tars bridge. */
  requestBridge?: TarsBridgeApi;
  /** Clear proposals, clear records and their Undo; absent on bridges without clearing. */
  clear?: TarsClearContext;
  /**
   * Suggested requests shown above the composer while the message box is
   * empty: what Tars's model wrote (`state`), its retry, and the observed facts
   * it wrote about, which the start screen does not ask again.
   */
  suggestions?: TarsConversationSuggestions;
}) {
  const { t } = useTranslation(["shell"]);
  // The draft outlives this view (see `tars-draft-store`): leaving Tars and coming back, or restarting, shows it again. Its files stay for this window.
  const text = useTarsDraftStore((draft) => draft.text);
  const savedMarkdown = useTarsDraftStore((draft) => draft.savedMarkdown);
  const target = useTarsDraftStore((draft) => draft.target);
  // An imported Task message: where it came from, apart from the work the draft sends to. A mismatch holds every send until the user chooses.
  const intake = useTarsDraftStore((draft) => draft.intake);
  const rowById = (id: string) => rowOf?.(id) ?? responsibilities?.find((row) => row.id === id);
  const targetRow = target ? rowById(target.responsibilityId) : undefined;
  const attachmentRunKeys = useTarsAttachmentRunKeys(targetRow, Boolean(savedMarkdown?.length));
  const deliverableMarkdown = savedMarkdown?.filter((ref) => attachmentRunKeys?.has(ref.artifactId.slice(0, 16)));
  const intakeStatus = tarsIntakeStatus(intake, target, rowById);
  const workMentionOptions = useMemo(() => (responsibilities ?? []).map((row) => ({
    id: row.id, title: row.title,
    description: `${t(`shell:tars.states.${row.state}`)} · ${row.repositoryPath} · ${row.id}`,
    searchText: `${row.title} ${row.repositoryPath} ${row.id}`,
  })), [responsibilities, t]);
  const attached = useTarsAttachments();
  // Per message and off by default: the next send carries it, then it resets.
  const includeWorkingChanges = useTarsDraftStore((draft) => draft.includeWorkingChanges);
  const draftReady = useTarsDraftStore((draft) => draft.ready);
  useLayoutEffect(() => {
    void hydrateTarsDraft(draftBridge, draftProfileId);
    return () => { void flushTarsDraft(); };
  }, [draftBridge, draftProfileId]);
  const [answerErrors, setAnswerErrors] = useState<ReadonlyMap<string, string>>(new Map());
  // A retry belongs only to the exact draft that failed, including its target and files.
  const requestId = useTarsDraftStore(draft => draft.requestId);
  const failedRequest = state.failedRequest;
  const sendFailed = Boolean(failedRequest && requestId === failedRequest);
  const textScale = useTarsTextScale();
  const [answering, setAnswering] = useState(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<TarsDecisionDockController>(null);
  const openWaiting = (id: string) => dockRef.current?.show(id) ?? false;
  const composerErrorId = useId();
  const settings = state.conversation?.settings ?? initialSettings;
  const decisions = useMemo(() => state.conversation ? projectTarsDecisions({ messages: state.conversation.messages, receipts: state.conversation.receipts,
    records: state.conversation.records, answers: state.conversation.answers ?? [], activity: state.conversation.activity,
    responsibilities: responsibilities ?? null }) : [], [responsibilities, state.conversation]);
  // Index once per snapshot. Typing must not scan the entire ledger for each message.
  const receiptsByMessage = useMemo(() => byMessage(state.conversation?.receipts), [state.conversation?.receipts]);
  const decisionsByMessage = useMemo(() => byMessage(decisions), [decisions]);
  const publishByMessage = useMemo(() => byMessage(publish?.proposals), [publish?.proposals]);
  const clearByMessage = useMemo(() => byMessage(clear?.proposals), [clear?.proposals]);
  const recordsByRequest = useMemo(() => new Map(state.conversation?.records.map(record => [record.requestId, record])), [state.conversation?.records]);
  const decisionIds = useMemo(() => new Set(decisions.map((view) => view.id)), [decisions]);
  // What the agents of Tars-owned work ask the user; an answer's record is read into the conversation once the host settled it.
  const requests = useTarsAgentRequests({ responsibilities, decisions, bridge: requestBridge, onSettled: () => { void state.refresh(); } });
  const batches = useTarsBatchRecords(draftProfileId);
  const allowRecords = useTarsAllowRecords();
  const timeline = useMemo(() => [
    ...(state.conversation?.messages ?? []).map((value) => ({ kind: "message" as const, id: `message:${value.id}`, at: value.createdAt, value })),
    // Only completion, a block and an unasked end reach the transcript; live progress stays in the tray and flow blocks.
    ...selectTarsActivityNotices(state.conversation?.activity ?? [], state.conversation?.records ?? [])
      .map((value) => ({ kind: "activity" as const, id: `activity:${value.activity.id}`, at: value.activity.createdAt, value })),
    // A decision's own record shows on its card, never twice; a Work reset's cancellations read as its one clear record.
    ...(state.conversation?.records ?? []).filter((value) => value.action.kind !== "workspace" && !value.requestId.startsWith("batch:") && !value.requestId.startsWith("clear-work:") && !value.requestId.startsWith("answer:") && !decisionIds.has(value.requestId))
      .map((value) => ({ kind: "record" as const, id: `record:${value.requestId}`, at: value.createdAt, value })),
    // A card the user opened leaves its confirmation's outcome where it was confirmed.
    ...(publish?.records ?? []).map((value) => ({ kind: "publish" as const, id: `publish:${value.requestId}`, at: value.createdAt, value })),
    // A change Tars did not follow up because it repeated without progress says so once, where it happened.
    ...(state.conversation?.events ?? []).filter((value) => value.status === "exhausted")
      .map((value) => ({ kind: "event" as const, id: `event:${value.key}`, at: value.processedAt ?? value.createdAt, value })),
    // A clear from a button (or a restored conversation clear) stays where it happened, with its Undo.
    ...(clear?.records ?? []).map((value) => ({ kind: "clear" as const, id: `clear:${value.requestId}`, at: value.createdAt, value })),
    // A cleanup confirmed from the Done lane stays where it happened, with its Restore.
    ...batches.records.map((record) => ({ kind: "batch" as const, id: `batch:${record.id}`, at: record.createdAt,
      value: { record, revision: `${record.state}:${record.items.map((item) => item.status).join(",")}` } })),
    // An "Always allow" saved from a card stays where it was saved, with its Undo.
    ...allowRecords.map((rule) => ({ kind: "allow" as const, id: `allow:${rule.key}:${rule.repositoryPath ?? ""}`, at: rule.savedAt, value: { rule, revision: rule.savedAt } })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)), [allowRecords, batches.records, clear?.records, decisionIds, publish?.records, state.conversation]);
  const scrollKey = timeline.map((item) => `${item.id}:${item.kind === "activity" ? item.value.activity.revision : item.kind === "event" ? item.value.status : item.value.revision}`).join("|")
    + (clear?.active ? `|cleared:${clear.active.requestId}` : "")
    + decisions.map((view) => `${view.id}:${view.state}`).join("|") + (publish?.proposals ?? []).map((view) => `${view.requestId}:${view.state}`).join("|")
    + (publish?.open ? `|open:${publish.open.id}` : "");
  const tooLong = text.length > TARS_MESSAGE_LIMIT;
  const [reviewError, setReviewError] = useState(false);
  const [unlinking, setUnlinking] = useState<typeof reviewBundle>();
  const [checkingNotes, setCheckingNotes] = useState(false);
  const currentRun = useRef(targetRow?.agentRunId);
  useLayoutEffect(() => { currentRun.current = targetRow?.agentRunId; }, [targetRow?.agentRunId]);
  const reviewCheck = useRef<AbortController | null>(null);
  useEffect(() => () => reviewCheck.current?.abort(), []);
  useEffect(() => {
    if (draftReady && reviewBundle && !text.trim()) { clearReview?.(false); setReviewError(false); }
  }, [draftReady, reviewBundle, text, clearReview]);
  const readFailed = useTarsSnapshotStore(store => store.readFailed);
  const composerDisabled = checkingNotes || !state.available || !state.conversation || state.busy || !draftReady || attached.reading || attachmentRunKeys === null;
  const focusComposer = () => composerRef.current?.querySelector<HTMLElement>("[contenteditable='true'], textarea")?.focus();
  const verifyRequest = (responsibilityId: string) => t("shell:tars.decision.verifyRequest", { title: titleOf?.(responsibilityId) ?? responsibilityId });
  /**
   * Click, key and words take this one path; only Stave's "ask for new
   * verification work" stays in the composer, added after the draft so nothing
   * the user wrote is lost. Resolves whether the answer was taken.
   */
  const answer = (decision: TarsDecisionView, optionIndex: number, source: TarsAnswerSource): Promise<boolean> => {
    if (useTarsSnapshotStore.getState().readFailed) return Promise.resolve(false);
    const option = decision.options[optionIndex];
    if (!option) return Promise.resolve(false);
    if (option.kind === "verify") {
      appendTarsDraft(verifyRequest(option.responsibilityId));
      focusComposer();
      return Promise.resolve(false);
    }
    if (!onAnswer || answering) return Promise.resolve(false);
    setAnswering(true);
    return onAnswer({ decisionId: decision.id, optionIndex, source }).catch(() => null).then((result) => {
      const message = !result ? t("shell:tars.decision.refusal.failed") : result.refusal ? t(`shell:tars.decision.refusal.${result.refusal}`) : null;
      setAnswerErrors((current) => {
        const next = new Map(current);
        if (message) next.set(decision.id, message); else next.delete(decision.id);
        return next;
      });
      // A recorded answer the host refused (its card shows why) was not taken either.
      return !message && result?.answer?.status === "applied";
    }).finally(() => setAnswering(false));
  };
  const cardHandler = onAnswer ? answer : undefined;
  /** Dismiss closes the card for good without an option; a refusal or a failure stays with the card, like an answer's. */
  const dismissDecision = onDismissDecision ? (decision: TarsDecisionView, source: TarsDismissInput["source"]) => {
    if (answering) return;
    setAnswering(true);
    void onDismissDecision({ decisionId: decision.id, source }).catch(() => null).then((result) => {
      const message = !result ? t("shell:tars.decision.refusal.dismissFailed") : result.refusal ? t(`shell:tars.decision.refusal.${result.refusal}`) : null;
      setAnswerErrors((current) => {
        const next = new Map(current);
        if (message) next.set(decision.id, message); else next.delete(decision.id);
        return next;
      });
      if (!message) focusComposer();
    }).finally(() => setAnswering(false));
  } : undefined;
  // Esc on a waiting card leaves it waiting and hands focus back to the message box; Dismiss closes it.
  // A question names why Tars did not answer its request itself only from the host's own hold of an answer to that same request.
  const holdReasonOf = (target: { responsibilityId: string; ref: string }) => tarsRecordedHoldReason(decisions, target);
  const cardContext: TarsDecisionCardContext = { rowOf, workspaceNameOf, holdReasonOf, onDismiss: focusComposer, onDismissDecision: dismissDecision, onOpenTask };
  // A record's work chip opens the work's brief in the side view; without a side view it stays a plain value.
  const openSide = flows?.onOpenSide;
  const openWork = useMemo(() => openSide ? (responsibilityId: string) => openSide({ responsibilityId, kind: "brief" }) : null, [openSide]);
  const insertDraft = (quote: string) => {
    appendTarsDraft(quote);
    focusComposer();
  };
  const emptyDraft = !intake && !target && !requestId && !text && !attached.parts.length && !savedMarkdown?.length && !reviewBundle;
  const draftCheck = (responsibilityId: string, messageId: string) => {
    if (readFailed || rowById(responsibilityId)?.failedFollowUpId !== messageId) return "missing";
    if (composerDisabled) return "busy";
    if (!emptyDraft) return "draft";
    setTarsDraftTarget({ responsibilityId });
    setTarsDraftText(t("shell:tars.conversation.failure.checkRequest"));
    focusComposer();
    return null;
  };
  useImperativeHandle(controller, () => ({
    draftCheck,
    insert: insertDraft,
    selectWork: (responsibilityId) => { setTarsDraftTarget({ responsibilityId }); focusComposer(); },
    showDecisionById: id => openWaiting(id) ? null
      : state.busy || answering || requests.busy || publish?.busyId ? "busy" : "missing",
    showDecision: (responsibilityId) => {
      const waiting = decisions.find((view) => view.state === "waiting" && view.targets.some((target) => target.responsibilityId === responsibilityId))
        ?? requests.items.find((item) => item.responsibilityId === responsibilityId);
      if (waiting && dockRef.current) dockRef.current.show(waiting.id); else focusComposer();
    },
    answer, focusComposer,
  }));
  /** The composer's send, also what Retry runs after a send that failed: the same draft is the same request. */
  const submit = async (submitted: string) => {
    if (composerDisabled || (!submitted.trim() && !attached.parts.length) || submitted.length > TARS_MESSAGE_LIMIT) return;
    // Imported context and selected work differ, or another work is being chosen: nothing goes out until the user decides.
    if (tarsIntakeHoldsSend(intakeStatus)) return;
    if (reviewBundle) {
      if (reviewCheck.current) return;
      const before = useTarsDraftStore.getState();
      const check = new AbortController();
      reviewCheck.current = check;
      setCheckingNotes(true);
      try {
        const stale = await changedReviewNotes(reviewBundle.notes, window.api?.sourceControl?.getReviewFileDiff);
        if (check.signal.aborted) return;
        const current = useTarsDraftStore.getState();
        if (before !== current || current.target?.responsibilityId !== reviewBundle.work ||
            currentRun.current !== reviewBundle.run || stale.size) {
          setReviewError(true);
          return;
        }
        setReviewError(false);
      } finally { reviewCheck.current = null; setCheckingNotes(false); }
    }
    // A short answer binds to the one waiting decision; anything else is a message to Tars.
    const bound = onAnswer && !useTarsDraftStore.getState().requestId && !target && !attached.parts.length ? bindTarsShortAnswer(submitted, selectAnswerableTarsDecisions(decisions)) : null;
    if ((bound || target) && useTarsSnapshotStore.getState().readFailed) {
      toast.info(t("shell:tars.waitForWork"));
      return;
    }
    if (bound) {
      // A different agent's request may be in front. Reveal the decision without moving
      // focus: Enter on a focused card could pick the recommendation instead of the typed option.
      if (dockRef.current?.activeId !== bound.decision.id) {
        if (dockRef.current?.show(bound.decision.id, false)) toast.info(t("shell:tars.dock.reviewBeforeAnswer"));
        return;
      }
      const option = bound.decision.options[bound.optionIndex];
      // The words were only the answer, so the verification request takes their place.
      if (option?.kind === "verify") { setTarsDraftText(verifyRequest(option.responsibilityId)); focusComposer(); return; }
      // The answer clears the draft only once it was taken, and only if it still holds those words; a refused or failed answer leaves them.
      const draft = useTarsDraftStore.getState();
      if (await answer(bound.decision, bound.optionIndex, "words") && useTarsDraftStore.getState() === draft) setTarsDraftText("");
      return;
    }
    // An unchanged draft, choice and files retry the same request (a lost acknowledgement cannot send twice); any edit is a new message.
    const sending = await beginTarsDraftSend();
    // The request ID could not be saved with the draft, so nothing was sent: the words stay and the send shows as failed.
    if (!sending) { state.reportSendFailure(useTarsDraftStore.getState().requestId); return; }
    const pinned = sending.savedMarkdown?.filter((ref) =>
      sending.target?.responsibilityId === targetRow?.id && attachmentRunKeys?.has(ref.artifactId.slice(0, 16)));
    const message = await state.send({ requestId: sending.requestId, text: submitted, ...(sending.attachments.length ? { attachments: [...sending.attachments] } : {}),
      ...(pinned?.length ? { savedMarkdown: pinned } : {}), ...(sending.includeWorkingChanges ? { includeWorkingChanges: true } : {}), ...(sending.target ? { target: sending.target } : {}) }, initialSettings);
    settleTarsDraftSend({ ...sending, outcome: !message ? "unsent" : message.state === "failed" ? "failed" : "sent" });
    if (message && message.state !== "failed") {
      if (reviewBundle) clearReview?.(true);
    }
  };
  const resend = (message: TarsMessageView) => {
    if (composerDisabled || !restoreFailedTarsMessage(message)) return false;
    focusComposer();
    return true;
  };
  const widthTheme = useTranscriptWidthTheme();
  const unverifiedCard = (activity: { responsibilityId: string; revision: number }) =>
    decisions.find((view) => view.id === tarsUnverifiedDecisionId(activity.responsibilityId, activity.revision));
  const canDraftFor = ({ responsibilityId, observedRevision }: { responsibilityId: string; observedRevision: number }) =>
    rowById(responsibilityId)?.revision === observedRevision && emptyDraft;
  const recheck = (message: TarsMessageView) => {
    const origin = message.origin;
    if (message.state !== "failed" || origin?.kind !== "followUp" || composerDisabled || readFailed || !emptyDraft ||
      rowById(origin.responsibilityId)?.failedFollowUpId !== message.id) return undefined;
    return () => { draftCheck(origin.responsibilityId, message.id); };
  };
  /** One timeline entry: a message's exchange or a card in the flow, or a record that joins its neighbours' list. */
  const nodeOf = (item: (typeof timeline)[number]): TarsTranscriptEntry["node"] => {
    if (item.kind === "message") return <TarsConversationMessage key={item.id} message={item.value} recordsByRequest={recordsByRequest}
      receipts={receiptsByMessage.get(item.value.id) ?? []} name={name} busy={state.busy || answering} onCancel={() => void state.cancel(item.value.id)}
      onCiFixDraft={url => { if (stageTarsPrCiFix(url)) focusComposer(); }}
      onResend={() => resend(item.value)} onRecheck={recheck(item.value)}
      titleOf={titleOf} agentNameOf={agentNameOf} flows={flows} decisions={decisionsByMessage.get(item.value.id)} onAnswer={cardHandler} answerErrors={answerErrors} context={cardContext}
      publish={publish && publishByMessage.has(item.value.id) ? { ...publish, proposals: publishByMessage.get(item.value.id)! } : undefined}
      clear={clear && clearByMessage.has(item.value.id) ? { ...clear, proposals: clearByMessage.get(item.value.id)! } : undefined}
      onOpenWaiting={openWaiting} />;
    if (item.kind === "allow") return { record: <TarsAllowRuleRecord key={item.id} rule={item.value.rule} /> };
    if (item.kind === "batch") return { record: <TarsBatchRecordEntry key={item.id} record={item.value.record} /> };
    if (item.kind === "clear") return { record: <TarsClearRecordLine key={item.id} record={item.value} busy={clear?.busy} error={clear?.errors.get(item.value.requestId)}
      onUndo={clear ? () => void clear.undo(item.value.requestId) : undefined} /> };
    if (item.kind === "publish") return { record: <TarsPublishRecordLine key={item.id} record={item.value} row={publish?.rowOf(item.value.responsibilityId)}
      title={titleOf?.(item.value.responsibilityId)} onRetry={publish?.retryFor(item.value) ?? undefined} /> };
    if (item.kind === "record") return { record: <TarsActionRecordLine key={item.id} record={item.value} title={titleOf?.("responsibilityId" in item.value.action ? item.value.action.responsibilityId : "")} /> };
    if (item.kind === "event") {
      const { responsibilityId } = item.value;
      const canCompose = canDraftFor(item.value);
      return { record: <TarsRecordRow key={item.id} state="halted" data-tars-follow-up-exhausted={responsibilityId} at={item.at}
        wrapSubject subject={t(`shell:tars.followUp.${tarsFollowUpNotice({ kind: item.value.kind, status: "exhausted" as const })}`, { title: titleOf?.(responsibilityId) ?? responsibilityId })}
        actions={canCompose ? <Button type="button" variant="secondary" size="xs" data-tars-follow-up-compose=""
          disabled={composerDisabled || readFailed} onClick={() => { setTarsDraftTarget({ responsibilityId }); focusComposer(); }}>
          {t("shell:tars.selection.followUp")}
        </Button> : null} /> };
    }
    // Stave's unverified-completion choice is a decision card where its blocked notice would be.
    const card = item.value.activity.detailCode === "unverifiedCompletion" ? unverifiedCard(item.value.activity) : undefined;
    // It pads like an exchange, so the gap above and below it is the transcript's one gap between entries.
    return card ? <div key={item.id} className={sx(chrome.exchange)}>
      {card.state === "waiting" ? <TarsWaitingRecord id={card.id} subject={describeTarsDecisionSubject(card, titleOf)} onOpen={() => openWaiting(card.id)} /> : <TarsDecisionCard decision={card} titleOf={titleOf} {...cardContext} busy={state.busy || answering} onAnswer={cardHandler} error={answerErrors.get(card.id)} />}</div>
      : { record: <TarsActivityNoticeLine key={item.id} notice={item.value} /> };
  };
  // One sequence, oldest first: Tars's own decisions and what the agents of its work ask the user.
  const dockItems: TarsDockItem[] = orderTarsDock([
    ...decisions.filter((view) => view.state === "waiting").map((decision) => ({
      id: decision.id, since: decision.since, label: describeTarsDecisionSubject(decision, titleOf) || name,
      detail: decision.targets.map(target => titleOf?.(target.responsibilityId) ?? target.responsibilityId).join(" · "),
      keywords: decision.targets.map(target => target.responsibilityId),
      node: <TarsDecisionCard decision={decision} titleOf={titleOf} {...cardContext}
        onDismiss={() => dockRef.current?.skip()} busy={readFailed || state.busy || answering} onAnswer={cardHandler} error={answerErrors.get(decision.id)} />,
    })),
    ...requests.items.map((item) => {
      const agentName = item.agentId ? agentNameOf?.(item.agentId) : undefined;
      return {
        id: item.id, since: item.since, defer: true,
        label: item.request.summary.trim() || item.request.toolName || item.title,
        detail: tarsRequestSource(item, agentName),
        keywords: [item.responsibilityId, item.request.taskId, item.request.requestId, item.request.toolName, ...(item.request.questions ?? []).map(q => q.question)],
        node: <TarsAgentRequestCard item={item} agentName={agentName}
          state={requests.stateOf(item.id)} busy={readFailed || answering || requests.busy} onDismiss={() => dockRef.current?.skip()} onOpenTask={onOpenTask}
          onRespond={(response, source) => { if (!useTarsSnapshotStore.getState().readFailed) void requests.respond(item, response, source); }} />,
      };
    }),
  ]);
  if (publish) {
    for (const view of publish.proposals) {
      if (view.state !== "waiting" || publish.declined.has(view.requestId)) continue;
      dockItems.push({ id: view.requestId, label: t("shell:tars.publish.card.title"),
        detail: titleOf?.(view.responsibilityId) ?? view.responsibilityId, keywords: [view.responsibilityId],
        node: <TarsPublishProposal view={view} publish={publish} titleOf={titleOf}
        matchedRules={state.conversation?.receipts.find((receipt) => receipt.messageId === view.messageId && receipt.actionIndex === view.actionIndex)?.matchedRules} /> });
    }
    const open = publish.open;
    const row = open ? publish.rowOf(open.responsibilityId) : null;
    if (open && row) {
      const { preview, state: previewState } = publish.previewOf(row.id);
      dockItems.push({ id: open.id, label: t("shell:tars.publish.card.title"), detail: row.title, keywords: [row.id],
        node: <TarsPublishCard id={open.id} row={row} preview={preview} previewState={previewState} initial={open.initial}
        busy={publish.busyId === open.id} error={publish.errors.get(open.id)} onDecline={() => publish.onDecline(open.id)}
        onPublish={(words, source) => publish.onPublish({ id: open.id, responsibilityId: row.id, expectedRevision: null }, words, source)} /> });
    }
  }
  const focusSettled = (id: string) => {
    const record = composerRef.current?.closest("[data-tars-chat]")?.querySelector<HTMLElement>(`[data-tars-decision="${CSS.escape(id)}"] [tabindex="-1"]`);
    if (record) record.focus({ preventScroll: true }); else focusComposer();
  };
  const targetUnavailable = useTarsNotificationFocus({ ready: Boolean(state.conversation && responsibilities), busy: state.busy || answering || Boolean(publish?.busyId),
    items: dockItems, responsibilities, dock: dockRef, openSide: flows?.onOpenSide, openPublish: onOpenPublish, focusComposer });
  // The transcript and the composer take the same width step, measured on this column.
  return <div className={sx(styles.chat, transcriptWidthStyles.surface, floor && trayStyles.conversationFloor)} style={textScale} data-tars-chat="">
    <Conversation className={sx(widthTheme)}>
      <TarsFilePreviewProvider key={draftProfileId}>
      <ConversationMedia testId="tars-attachment-viewer"
        collect={() => timeline.flatMap(item => item.kind === "message" ? tarsMedia(item.value) : [])}>
      <ConversationContent scrollScopeKey="personal-representative" autoScrollKey={`${scrollKey}|error:${state.error ?? ""}`} data-testid="tars-transcript">
        {targetUnavailable ? <p role="status">{t("shell:tars.taskRequest.unavailable")}</p> : null}
        {!state.available ? <p role="status">{t("shell:tars.conversation.unavailable")}</p> : null}
        {!state.conversation && state.available && !state.error ? <p role="status">{t("shell:tars.conversation.loading")}</p> : null}
        {/* The active conversation clear leads what is left, with its Restore. */}
        {clear?.active ? <TarsRecordList><TarsClearRecordLine record={clear.active} busy={clear.busy} error={clear.errors.get(clear.active.requestId)}
          onUndo={() => void clear.undo(clear.active!.requestId)} /></TarsRecordList> : null}
        {/* Nothing to show yet, or everything cleared: the start screen. It leaves out an example a chip above the composer already asks. */}
        {state.conversation && !timeline.some((item) => item.kind !== "clear")
          ? <TarsStartScreen name={name} onExample={insertDraft} suggestions={!text.trim() && !composerDisabled ? suggestions?.facts : undefined} /> : null}
        <TarsRecordOpenWorkContext value={openWork}>
        {/* The transcript, with the "while you were away" summary where the user left. */}
        <TarsAwayTranscript entries={timeline.map((item) => ({ id: item.id, at: item.at, node: nodeOf(item) }))} conversation={state.conversation}
          decisions={decisions} publishProposals={publish?.proposals} titleOf={titleOf} onOpenSide={openSide} onOpenWaiting={openWaiting} />
        <TarsAllowRuleError />
        {batches.error ? <p role="alert">{t("shell:tars.batch.failed")}</p> : null}
        {/* A request that did not go through says so at the end, beside the message box that still holds the words. */}
        {state.error && (!failedRequest || sendFailed) ? <TarsConversationError error={state.error} send={sendFailed}
          onRetry={() => {
            if (!sendFailed) { void state.refresh(); return; }
            const draft = useTarsDraftStore.getState();
            if (draft.requestId === failedRequest) void submit(draft.text.trim());
          }} /> : null}
        </TarsRecordOpenWorkContext>
      </ConversationContent>
      </ConversationMedia>
      </TarsFilePreviewProvider>
      <ConversationScrollButton />
    </Conversation>
    {sidePanel}
    {notices ? <div className={sx(styles.noticeAnchor)}><div className={sx(styles.notices)} data-tars-notices="">{notices}</div></div> : null}
    {/* The AUI #809 tray composer: a tinted band around the raised input; its one quiet line appears only for the over-limit error. */}
    <div ref={composerRef} className={sx(styles.composer, widthTheme, dockItems.length > 0 && dockStyles.composer, dockItems.length > 0 && Boolean(sidePanel) && dockStyles.composerWithSide)} data-tars-composer="">
      <TarsRecordOpenWorkContext value={openWork}>
        <TarsDecisionDock items={dockItems} controller={dockRef} preferredId={publish?.open?.id} busy={state.busy || answering || requests.busy || Boolean(publish?.busyId)}
          onEmptyFocus={focusSettled} onDismiss={focusComposer} />
      </TarsRecordOpenWorkContext>
      {reviewBundle && reviewError ? <div className={sx(selectionStyles.toolbar)} role="alert">
        <span>{t("shell:tars.tray.bundleStale")}</span>
        {text.includes(reviewBundle.text) ? <Button size="xs" variant="secondary" disabled={checkingNotes} onClick={() => {
          setTarsDraftText(text.replace(reviewBundle.text, "").trim());
          clearReview?.(false);
          setReviewError(false);
        }}>{t("shell:tars.tray.discardBundle")}</Button> : <>
          <Button size="xs" variant="secondary" disabled={checkingNotes} onClick={() => setUnlinking(reviewBundle)}>
            {t("shell:tars.tray.unlinkReview")}
          </Button>
          <ConfirmDialog open={unlinking === reviewBundle} tone="neutral" defaultFocus="cancel"
            title={t("shell:tars.tray.unlinkTitle")} description={t("shell:tars.tray.unlinkDetail")}
            confirmLabel={t("shell:tars.tray.unlinkReview")} onCancel={() => setUnlinking(undefined)}
            onConfirm={() => {
              setUnlinking(undefined);
              if (reviewCheck.current || unlinking !== reviewBundle) return;
              clearReview?.(false);
              setReviewError(false);
            }} />
        </>}
      </div> : null}
      <TarsIntakeSourceHeader source={intake?.source ?? null} target={target} status={intakeStatus} rowOf={rowById} disabled={composerDisabled}
        onKeep={() => { keepTarsIntakeTarget(); focusComposer(); }} onChoose={() => { chooseTarsIntakeTargetAgain(); focusComposer(); }}
        onCancel={() => { cancelTarsIntake(); focusComposer(); }} />
      {/* Suggestions only fill an empty message box; they never send. */}
      <div className={sx(selectionStyles.toolbar)} data-tars-selection-toolbar="">
        {suggestions && !text.trim() && !composerDisabled ? <TarsSuggestionChips state={suggestions.state} xstyle={selectionStyles.suggestions} onRetry={suggestions.retry} onPick={(words) => { setTarsDraftText(words); focusComposer(); }} /> : null}
        <TarsWorkSelection rows={responsibilities ?? []} target={target} disabled={composerDisabled}
          onSelect={(next) => { setTarsDraftTarget(next); focusComposer(); }}
          onOpen={openSide ? (responsibilityId) => openSide({ responsibilityId, kind: "report" }) : undefined} />
      </div>
      <div className={sx(composerTray.tray, dockStyles.tray)}>
      {composerStatus}
      {targetRow && attached.parts.length ? <span className={sx(selectionStyles.messageTarget)} data-tars-attachment-target="">
        {t("shell:tars.tray.targetFiles", { title: targetRow.title, files: attached.parts.length })}
      </span> : null}
      <input ref={attached.picker} type="file" multiple hidden aria-label={t("shell:tars.conversation.attachments.select")} onChange={(event) => { void attached.add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
      <PromptInput minimal chrome="tray" invalid={tooLong} errorMessageId={composerErrorId} value={text} onValueChange={setTarsDraftText} disabled={composerDisabled}
        selectionMentions={{ options: workMentionOptions, heading: t("shell:tars.selection.choose"), emptyText: t("shell:tars.selection.empty"), hint: t("shell:tars.selection.hint"),
          onSelect: (responsibilityId) => setTarsDraftTarget({ responsibilityId }) }}
        sendAccessory={<TarsWorkingChangesToggle pressed={includeWorkingChanges} disabled={composerDisabled} onPressedChange={setTarsDraftWorkingChanges} />}
        selectedModel={buildModelSelectorValue({ providerId: settings.providerId, model: settings.model })} modelOptions={[]} onModelSelect={() => undefined}
        attachedFilePaths={attached.parts.map(attachmentName)} plainText allowPlainTextAttachments
        attachmentsRow={<TarsComposerAttachments parts={attached.parts} nameOf={attachmentName}
          savedMarkdown={deliverableMarkdown} textOnlyTo={target && attachmentRunKeys !== null ? targetRow?.title ?? t("shell:tars.selection.unavailable", { id: target.responsibilityId }) : null}
          onRemove={composerDisabled ? undefined : (removed) => attached.keep(attached.parts.map(attachmentName).filter((name) => name !== removed))} />}
        onAttachFilesChange={({ filePaths }) => attached.keep(filePaths)} onOpenFileSelector={() => attached.picker.current?.click()}
        onPasteFiles={({ files }) => attached.add(files)} windowShortcutsEnabled={false}
        onSubmit={({ text: submitted }) => submit(submitted)} />
      {attached.error ? <p role="alert" className={sx(composerTray.footnote, composerTray.footnoteError)}>{attached.error}</p> : null}
      {tooLong ? <p id={composerErrorId} className={sx(composerTray.footnote, composerTray.footnoteError)} role="alert" data-tars-composer-error="tooLong">{t("shell:tars.conversation.tooLong")}</p> : null}
      </div>
    </div>
  </div>;
}
