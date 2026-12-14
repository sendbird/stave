import { i18n } from "@/i18n";
import type { BridgeInboxEntry } from "@/lib/bridge/inbox-model";
import {
  isNotificationHistoryClearable,
  isNotificationUnread,
  type AppNotification,
} from "@/lib/notifications/notification.types";

/**
 * The bell's views. All, Unread and Errors filter the live inbox (every Bridge
 * item and the notifications still unread); History holds what was read and
 * has no item left.
 */
export type NotificationView = "all" | "unread" | "errors" | "history";

export function getNextNotificationView(args: {
  isOpening: boolean;
  previousView: NotificationView;
}): NotificationView {
  return args.isOpening ? "unread" : args.previousView;
}

/**
 * History entries "Clear history" would remove. An agent run still stopped
 * for the user and an open Tars request stay, so a History holding only
 * those has nothing to clear.
 */
export function countClearableHistory(entries: readonly Pick<BridgeInboxEntry, "notifications">[]) {
  return entries.filter((entry) => entry.notifications.some(isNotificationHistoryClearable)).length;
}

/** The toast after "Clear history": what it removed, and what History still holds. */
export function describeClearedHistory(args: {
  cleared: number;
  remaining: readonly Pick<AppNotification, "readAt">[];
}) {
  const kept = args.remaining.filter((notification) => !isNotificationUnread(notification)).length;
  return {
    title: args.cleared === 0
      ? i18n.t("shell:topBarNotifications.nothingToClear")
      : args.cleared === 1
        ? i18n.t("shell:topBarNotifications.cleared1Notification")
        : i18n.t("shell:topBarNotifications.clearedNotifications", { value1: args.cleared }),
    description: kept > 0
      ? i18n.t("shell:topBarNotifications.historyKeptWhileNeeded", { count: kept })
      : i18n.t("shell:topBarNotifications.everyNotificationThatWasInHistoryWas"),
  };
}
