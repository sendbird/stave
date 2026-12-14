import * as stylex from "@stylexjs/stylex";
import { Check } from "lucide-react";
import { useEffect, useEffectEvent, type KeyboardEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import { useTranslation } from "@/i18n";
import type { BridgeInboxEntry } from "@/lib/bridge/inbox-model";
import { useAppStore } from "@/store/app.store";
import { readApprovalDeliveryPhase, useApprovalDeliveryVersion } from "@/components/session/approval-delivery-guard";
import { classifyBellQuickAnswer, readBellRequest, readBellRequestTarget, type BellAnswer } from "@/store/bell-quick-answer";
import { ApprovalRowButtons, describeApprovalRowKeys, resolveApprovalRowKey } from "./BridgeRowInlineAnswer";
import { InboxRow } from "./InboxRow";
import { inboxRowStyles } from "./inbox-row.styles";
import { notificationsStyles } from "./top-bar-notifications.styles";
import { BELL_ANSWER_FEEDBACK_MS, resolveBellApprovalDelivery, type BellAnswerStatus } from "./useBellAnswerFeedback";

const styles = stylex.create({
  option: {
    maxInlineSize: "100%",
  },
});

export function BellInboxRow(props: {
  entry: BridgeInboxEntry;
  history: boolean;
  triggerLabel: string;
  feedback?: BellAnswerStatus;
  busy: boolean;
  onActivate: () => void;
  onAnswer: (answer: BellAnswer) => void;
  onMarkRead: () => void;
  onSettle: () => void;
  supplement?: ReactNode;
  children?: ReactNode;
}) {
  const { entry, feedback } = props;
  const { t } = useTranslation(["shell", "bridge", "notifications", "ui"]);
  const interaction = !props.history && (entry.kind === "approval" || entry.kind === "user-input");
  const request = useAppStore(useShallow((state) => interaction ? readBellRequest(state, entry) : null));
  // The composer and the bell send approvals through one guard, so a request gets one decision on its way.
  useApprovalDeliveryVersion();
  const target = interaction && entry.kind === "approval" ? readBellRequestTarget(entry) : null;
  const delivery = target ? resolveBellApprovalDelivery({
    feedback,
    requestPending: request?.status === "pending" && request.part.type === "approval",
    deliveryPhase: readApprovalDeliveryPhase(target.taskId, target.requestId),
  }) : "none";
  // Unconfirmed with the same request still pending: choose again.
  const chooseAgain = delivery === "unconfirmed";
  const inline = request?.status === "pending" && (!feedback || chooseAgain) && delivery !== "waiting"
    ? classifyBellQuickAnswer(request.part) : null;
  const failed = feedback === "failed" && !chooseAgain;
  const stale = request?.status === "stale";
  const hasUnsettledNotification = entry.notifications.some((notification) => !notification.resolvedAt);
  const sending = feedback === "sending" || (delivery === "waiting" && !feedback);
  const busy = props.busy || sending;
  const settle = useEffectEvent(props.onSettle);

  useEffect(() => {
    if (!stale || !hasUnsettledNotification || feedback || busy) return;
    const timer = window.setTimeout(() => settle(), BELL_ANSWER_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [stale, hasUnsettledNotification, feedback, busy]);

  function handleRowKeyDown(event: KeyboardEvent<HTMLLIElement>) {
    if (event.defaultPrevented || busy || failed || inline?.kind !== "approval") return;
    // Allow needs the whole request on screen; Deny never does.
    const approved = resolveApprovalRowKey({
      key: event.key,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      repeat: event.repeat,
      isComposing: event.nativeEvent.isComposing,
      target: event.target,
    });
    if (approved === null || (approved && inline.summary === null)) return;
    event.preventDefault();
    props.onAnswer({ approved });
  }

  const approval = !failed && inline?.kind === "approval" ? inline : null;
  const canApprove = approval !== null;
  const canAllow = approval?.summary != null;
  const shortQuestion = !failed && inline?.kind === "short-question" ? inline : null;
  const showOpenTask = interaction && (failed || (!feedback && !stale && !canAllow && !shortQuestion));
  const note = sending ? t("bridge:inlineAnswer.sending")
    : chooseAgain ? t("ui:approval.deliveryUnconfirmed")
    : feedback === "delivered" ? t("shell:topBarNotifications.answerSent")
    : feedback === "deliveredEarlier" ? t("notifications:asyncQuestionAnswer.earlierAnswerDelivered")
    // A request that can no longer be answered is a fact about the row, not an action: it reads as a note.
    : feedback === "skipped" || feedback === "settling" || (stale && !feedback) ? t("shell:topBarNotifications.requestUnavailable")
    : null;

  return (
    <InboxRow
      entry={shortQuestion
        ? { ...entry, detail: shortQuestion.question.question }
        : canAllow ? { ...entry, detail: approval.summary } : entry}
      triggerId={`notification-entry-${entry.id}`}
      triggerLabel={props.triggerLabel}
      triggerProps={canApprove ? { "aria-keyshortcuts": describeApprovalRowKeys(canAllow) } : undefined}
      busy={busy}
      onActivate={props.onActivate}
      onKeyDown={handleRowKeyDown}
      supplement={props.supplement}
      wrapDetail={Boolean(shortQuestion) || canAllow}
      actions={interaction || entry.unread ? (
        <>
          {canApprove ? (
            <ApprovalRowButtons
              compact={false}
              allowLabel={t("shell:topBarNotifications.allowOnceFor", { title: entry.title })}
              denyLabel={t("shell:topBarNotifications.denyFor", { title: entry.title })}
              disabled={busy}
              canAllow={canAllow}
              onAllow={() => props.onAnswer({ approved: true })}
              onDeny={() => props.onAnswer({ approved: false })}
            />
          ) : null}
          {shortQuestion?.options.map((option) => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant="outline"
              xstyle={styles.option}
              title={[option.label, option.description].filter(Boolean).join("\n")}
              aria-description={option.description}
              disabled={busy}
              onClick={() => props.onAnswer({ value: option.value })}
            >
              {option.label}
            </Button>
          ))}
          {showOpenTask ? (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={props.onActivate}>
              {t("shell:topBarNotifications.openTask")}
            </Button>
          ) : null}
          {failed ? <p role="alert" className={sx(inboxRowStyles.rowError)}>{t("shell:topBarNotifications.answerFailed")}</p> : null}
          {note ? <p role="status" className={sx(inboxRowStyles.inlineNote)}>{note}</p> : null}
          {entry.unread && !feedback && !stale ? (
            <Button type="button" size="sm" variant="ghost" xstyle={notificationsStyles.quietAction} disabled={busy} onClick={props.onMarkRead}>
              <Check className={sx(inboxRowStyles.rowActionIcon)} aria-hidden="true" />
              {t("shell:topBarNotifications.markRead")}
            </Button>
          ) : null}
        </>
      ) : undefined}
    >
      {props.children}
    </InboxRow>
  );
}
