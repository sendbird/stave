import { QuestionReplyRow } from "./message/QuestionReplyRow";
import { questionReplyDisplayText } from "@/lib/question-reply";
import { AgentRunBubbleFrame } from "@/components/agent-runs/AgentRunPrompt";
import { i18n, useTranslation } from "@/i18n";
import { useState } from "react";
import { Pencil, RotateCcw, TriangleAlert, X } from "lucide-react";
import { Loader, toast } from "@/components/ui";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
} from "@/components/ai-elements/message";
import { useAppStore } from "@/store/app.store";
import { copyTextToClipboard } from "@/lib/clipboard";
import { offerUndoToast } from "@/lib/notifications/pending-undo";
import {
  describeFailedSendAttachments,
  type FailedOutgoingSend,
} from "@/store/failed-send-recovery";
import { sx } from "@/components/aui/utils/stylex";
import { failedOutgoingMessagesStyles as styles } from "./failed-outgoing-messages.styles";

const EMPTY_FAILED_SENDS: FailedOutgoingSend[] = [];

/**
 * One outgoing message that never reached the provider.
 *
 * Retry sends the same text and attachments again. Edit moves them into the
 * composer to change first, but only into an empty one: a composer holding
 * something the user typed after the failure is never overwritten, and the
 * text is copied instead. Dismiss drops the payload, with Undo for a moment.
 */
export function FailedOutgoingMessageBubble(props: {
  send: FailedOutgoingSend;
  retryPending: boolean;
  onRetry: () => void;
  onEdit: () => void;
  onDismiss: () => void;
}) {
  useTranslation();
  const { send, retryPending } = props;
  const text = send.questionReply ? questionReplyDisplayText(send.questionReply) : send.text;
  const attachmentSummary = describeFailedSendAttachments(send);

  return (
    <Message from="user" data-failed-outgoing-message={send.id}>
      <div className={sx(styles.bubble)}>
        {text || attachmentSummary ? (
          <AgentRunBubbleFrame framed={Boolean(send.questionReply)}>
            <MessageContent className={sx(styles.content)}>
              {text ? <span>{text}</span> : null}
              {attachmentSummary ? (
                <span className={sx(styles.attachmentSummary)}>
                  {attachmentSummary}
                </span>
              ) : null}
            </MessageContent>
          </AgentRunBubbleFrame>
        ) : null}
        {send.questionReply ? <QuestionReplyRow reply={send.questionReply} /> : null}
        <span className={sx(styles.statusRow)}>
          <TriangleAlert className={sx(styles.statusIcon)} aria-hidden="true" />
          <span className={sx(styles.statusText)} title={send.reason}>{i18n.t("session:failedOutgoingMessages.sentence44", { value1: send.reason })}</span>
        </span>
        <MessageActions
          className={sx(styles.actions)}
          role="group"
          aria-label={i18n.t("session:failedOutgoingMessages.ariaLabel")}
        >
          <MessageAction
            label={i18n.t("session:failedOutgoingMessages.label")}
            tooltip={i18n.t("session:failedOutgoingMessages.tooltip")}
            data-failed-send-action="retry"
            aria-busy={retryPending}
            disabled={retryPending}
            onClick={props.onRetry}
          >
            {retryPending ? (
              <Loader aria-hidden size="xs" variant="persist" />
            ) : (
              <RotateCcw aria-hidden="true" />
            )}
            {i18n.t("session:failedOutgoingMessages.failedOutgoingMessageBubble2")}</MessageAction>
          <MessageAction
            label={i18n.t("session:failedOutgoingMessages.editLabel")}
            tooltip={i18n.t("session:failedOutgoingMessages.editTooltip")}
            data-failed-send-action="edit"
            disabled={retryPending}
            onClick={props.onEdit}
          >
            <Pencil aria-hidden="true" />
            {i18n.t("session:failedOutgoingMessages.editLabel")}</MessageAction>
          <MessageAction
            label={i18n.t("session:failedOutgoingMessages.label2")}
            tooltip={i18n.t("session:failedOutgoingMessages.tooltip2")}
            data-failed-send-action="dismiss"
            disabled={retryPending}
            onClick={props.onDismiss}
          >
            <X aria-hidden="true" />
            {i18n.t("session:failedOutgoingMessages.failedOutgoingMessageBubble3")}</MessageAction>
        </MessageActions>
      </div>
    </Message>
  );
}

function ConnectedFailedOutgoingMessage(props: { send: FailedOutgoingSend }) {
  useTranslation();
  const { send } = props;
  const [retryPending, setRetryPending] = useState(false);
  const retryFailedSend = useAppStore((state) => state.retryFailedSend);
  const dismissFailedSend = useAppStore((state) => state.dismissFailedSend);
  const restoreFailedSend = useAppStore((state) => state.restoreFailedSend);
  const moveFailedSendToComposer = useAppStore((state) => state.moveFailedSendToComposer);
  return (
    <FailedOutgoingMessageBubble
      send={send}
      retryPending={retryPending}
      onRetry={() => {
        if (retryPending) {
          return;
        }
        setRetryPending(true);
        void retryFailedSend({ taskId: send.taskId, id: send.id })
          .then((result) => {
            if (result?.status === "blocked") {
              toast.error(i18n.t("session:failedOutgoingMessages.copy"), {
                description:
                  i18n.t("session:failedOutgoingMessages.description"),
              });
            }
          })
          .finally(() => {
            setRetryPending(false);
          });
      }}
      onEdit={() => {
        if (moveFailedSendToComposer({ taskId: send.taskId, id: send.id }) !== "composer-busy") {
          return;
        }
        const text = send.questionReply ? questionReplyDisplayText(send.questionReply) : send.text;
        void copyTextToClipboard(text).then(
          () =>
            toast.info(i18n.t("session:failedOutgoingMessages.editCopied"), {
              description: i18n.t("session:failedOutgoingMessages.editCopiedDescription"),
            }),
          () => toast.error(i18n.t("session:failedOutgoingMessages.editCopyFailed")),
        );
      }}
      onDismiss={() => {
        const index = (useAppStore.getState().failedSendsByTask[send.taskId] ?? []).findIndex(
          (item) => item.id === send.id,
        );
        dismissFailedSend({ taskId: send.taskId, id: send.id });
        offerUndoToast(i18n.t("session:failedOutgoingMessages.dismissed"), {
          undoLabel: i18n.t("common:actions.undo"),
          onUndo: () => restoreFailedSend({ send, index: Math.max(0, index) }),
        });
      }}
    />
  );
}

export function FailedOutgoingMessages(props: { taskId: string }) {
  useTranslation();
  const sends = useAppStore(
    (state) => state.failedSendsByTask[props.taskId] ?? EMPTY_FAILED_SENDS,
  );
  if (sends.length === 0) {
    return null;
  }
  return (
    <div
      className={sx(styles.list)}
      data-testid="failed-outgoing-messages"
    >
      {sends.map((send) => (
        <ConnectedFailedOutgoingMessage key={send.id} send={send} />
      ))}
    </div>
  );
}
