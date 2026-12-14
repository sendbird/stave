import type { ProviderId } from "@/lib/providers/provider.types";

/**
 * Every notification kind, in one list that the IPC schema, the renderer
 * database adapter and the SQLite store all read, so adding a kind is one edit.
 */
export const APP_NOTIFICATION_KINDS = [
  "task.turn_completed",
  "task.turn_failed",
  "task.approval_requested",
  "task.user_input_requested",
  "agent_run.sign_off_requested",
  "agent_run.blocked",
  "agent_run.stuck",
  "agent_run.completed",
  "tars.decision_requested",
  "tars.result_ready",
  "tars.blocked",
] as const;

export type AppNotificationKind = (typeof APP_NOTIFICATION_KINDS)[number];

/** Whether the notification history has been read. A failed read keeps the last list. */
export type NotificationsLoad =
  | { status: "pending" }
  | { status: "ready" }
  | { status: "error"; message: string };

/** An agent run that stopped for the user: a sign-off, a blocker or a stuck stage. */
export function isAgentRunAttentionNotificationKind(kind: AppNotificationKind) {
  return kind === "agent_run.sign_off_requested" || kind === "agent_run.blocked" || kind === "agent_run.stuck";
}

export function isTarsNotificationKind(kind: AppNotificationKind) {
  return kind === "tars.decision_requested" || kind === "tars.result_ready" || kind === "tars.blocked";
}

export interface AppNotificationApprovalAction {
  type: "approval";
  requestId: string;
  messageId?: string | null;
}

export type AppNotificationAction = AppNotificationApprovalAction;

export interface AppNotification {
  id: string;
  kind: AppNotificationKind;
  title: string;
  body: string;
  repositoryPath: string | null;
  repositoryName: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  taskId: string | null;
  taskTitle: string | null;
  turnId: string | null;
  providerId: ProviderId | null;
  action: AppNotificationAction | null;
  payload: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
  resolvedAt?: string | null;
  expiresAt?: string | null;
}

export interface AppNotificationCreateInput extends Omit<
  AppNotification,
  "createdAt" | "readAt"
> {
  createdAt?: string;
  readAt?: string | null;
  dedupeKey?: string | null;
}

export const DEFAULT_READ_NOTIFICATION_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;

/**
 * Hard cap on retained notification history. Anything past the newest entries
 * is deleted automatically. Unresolved attention notifications are exempt:
 * their request is still answerable, so dropping one would strand the task.
 */
export const MAX_NOTIFICATION_HISTORY = 50;

export function isNotificationAttentionKind(kind: AppNotificationKind) {
  return (
    kind === "task.approval_requested" || kind === "task.user_input_requested" || isTarsNotificationKind(kind)
  );
}

/**
 * Notifications that keep a task unread until the user reads it: every
 * attention kind plus agent runs that stopped for the user.
 */
export function isTaskReadAttentionKind(kind: AppNotificationKind) {
  return isNotificationAttentionKind(kind) || isAgentRunAttentionNotificationKind(kind);
}

/** Completion notifications follow the task's read mark, so the bell count does too. */
export function isTaskCompletionNotificationKind(kind: AppNotificationKind) {
  return kind === "task.turn_completed" || kind === "task.turn_failed";
}

export function isNotificationPendingAttention(
  notification: Pick<AppNotification, "kind" | "resolvedAt">,
) {
  return (
    isNotificationAttentionKind(notification.kind) && !notification.resolvedAt
  );
}

/**
 * Rows retention never drops while they still hold: an unanswered request,
 * and an agent run's notification for the stop it is in now. That stop's row
 * is its dedupe record; Bridge re-reads active runs at launch, so losing the
 * row raised the same stop as new on every restart. Batched sign-off
 * reminders (`source: "agent-run-reminder"`) age out like other history.
 * The SQLite store states the same rule as `KEPT_UNTIL_RESOLVED_SQL`.
 */
export function isNotificationKeptUntilResolved(
  notification: Pick<AppNotification, "kind" | "resolvedAt" | "payload">,
) {
  if (notification.resolvedAt) return false;
  return isNotificationAttentionKind(notification.kind) || isNotificationRaisedFromState(notification);
}

/**
 * Unresolved rows Stave raises again from live state at every launch: an
 * agent run's current stop (Bridge) and an open Tars request (Tars sync). The
 * row is the only record that it was raised, so removing it brings it back as
 * new. A completed Tars result (`tarsCompletion`) is not one: Tars sync treats
 * completed work as seen at launch and never raises it again.
 * The SQLite store states the same rule as `RAISED_FROM_STATE_SQL`.
 */
export function isNotificationRaisedFromState(
  notification: Pick<AppNotification, "kind" | "resolvedAt" | "payload">,
) {
  if (notification.resolvedAt) return false;
  if (isTarsNotificationKind(notification.kind)) return notification.payload?.tarsCompletion !== true;
  return isAgentRunAttentionNotificationKind(notification.kind) && notification.payload?.source === "agent-run";
}

/**
 * Read or resolved rows "Clear history" removes. A row raised from live state
 * stays while it holds: clearing it would only bring it back on the next launch.
 */
export function isNotificationHistoryClearable(
  notification: Pick<AppNotification, "kind" | "readAt" | "resolvedAt" | "payload">,
) {
  return Boolean(notification.readAt || notification.resolvedAt) && !isNotificationRaisedFromState(notification);
}

export function buildNotificationExpiresAt(args: {
  readAt: string;
  retentionMs?: number;
}) {
  const readAtMs = Date.parse(args.readAt);
  const baseMs = Number.isFinite(readAtMs) ? readAtMs : Date.now();
  return new Date(
    baseMs + (args.retentionMs ?? DEFAULT_READ_NOTIFICATION_RETENTION_MS),
  ).toISOString();
}

export function isNotificationUnread(
  notification: Pick<AppNotification, "readAt">,
) {
  return !notification.readAt;
}

export function workspaceHasActiveTurns(args: {
  activeTurnIdsByTask: Record<string, string | undefined>;
}) {
  return Object.values(args.activeTurnIdsByTask).some((turnId) =>
    Boolean(turnId),
  );
}

export function sortNotificationsNewestFirst<
  T extends Pick<AppNotification, "createdAt" | "id">,
>(notifications: T[]) {
  return [...notifications].sort((left, right) => {
    if (left.createdAt === right.createdAt) {
      return right.id.localeCompare(left.id);
    }
    return right.createdAt.localeCompare(left.createdAt);
  });
}

/**
 * Keeps the newest `limit` notifications plus every row kept until resolved
 * (`isNotificationKeptUntilResolved`), and drops the rest. Returned newest-first.
 */
export function trimNotificationsToHistoryLimit<
  T extends Pick<AppNotification, "createdAt" | "id" | "kind" | "resolvedAt" | "payload">,
>(notifications: T[], limit: number = MAX_NOTIFICATION_HISTORY) {
  const maxHistory = Math.max(1, limit);
  const kept: T[] = [];
  let retained = 0;
  for (const notification of sortNotificationsNewestFirst(notifications)) {
    if (isNotificationKeptUntilResolved(notification)) {
      kept.push(notification);
      continue;
    }
    if (retained < maxHistory) {
      kept.push(notification);
      retained += 1;
    }
  }
  return kept;
}
