import { i18n } from "@/i18n/runtime";
import type { AppNotification, AppNotificationCreateInput } from "@/lib/notifications/notification.types";
import { isTarsNotificationKind } from "@/lib/notifications/notification.types";
import { collectTarsAttention, tarsResultNotificationId } from "./attention";
import { tarsProfileIdOf } from "./profile-id";
import type { TarsProfile } from "./profiles";
import type { TarsSnapshot } from "./types";

export interface TarsNotificationTarget { responsibilityId: string; decisionId?: string; profileId?: string }

type NotificationKey = "decisionRequested" | "resultReady" | "blocked";

/**
 * Tray, Bridge and notifications read the same live facts, never action
 * receipts. With more than one active profile a notification names the profile
 * its work belongs to and carries it, so opening it shows that profile.
 */
export function describeTarsNotifications(snapshot: TarsSnapshot, profiles: readonly Pick<TarsProfile, "id" | "name" | "archivedAt">[] = []): AppNotificationCreateInput[] {
  const signals = collectTarsAttention(snapshot);
  const named = profiles.filter((profile) => !profile.archivedAt).length > 1;
  const rows = new Map(snapshot.responsibilities.map((row) => [row.id, row]));
  const profileOf = (responsibilityId: string) => {
    const row = rows.get(responsibilityId);
    return named && row ? profiles.find((profile) => profile.id === tarsProfileIdOf(row)) : undefined;
  };
  const headline = (key: NotificationKey, responsibilityId: string, title: string) => {
    const profile = profileOf(responsibilityId);
    return profile ? i18n.t(`notifications:tars.profile.${key}`, { profile: profile.name, title }) : i18n.t(`notifications:tars.${key}`, { title });
  };
  const owner = (responsibilityId: string) => { const profile = profileOf(responsibilityId); return profile ? { profileId: profile.id } : {}; };
  const decisionsByWork = new Set(signals.filter((signal) => signal.kind === "tars-decision").map((signal) => signal.responsibilityId));
  // As in Bridge, a decision already speaks for blocked work; announce it once.
  const notifications: AppNotificationCreateInput[] = signals.filter((signal) => signal.kind !== "tars-blocked" || !decisionsByWork.has(signal.responsibilityId)).map((signal) => {
    const kind = signal.kind === "tars-blocked" ? "tars.blocked"
      : signal.prompt?.kind === "resultReady" ? "tars.result_ready" : "tars.decision_requested";
    const title = signal.title.slice(0, 400);
    const id = signal.prompt?.kind === "resultReady" ? signal.prompt.notificationId ?? signal.id : signal.id;
    return {
      id,
      kind,
      title: headline(kind === "tars.blocked" ? "blocked" : kind === "tars.result_ready" ? "resultReady" : "decisionRequested", signal.responsibilityId, title),
      body: title,
      repositoryPath: signal.repositoryPath,
      repositoryName: signal.repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) ?? null,
      workspaceId: signal.workspaceId,
      workspaceName: null,
      taskId: signal.taskId,
      taskTitle: title,
      turnId: null,
      providerId: null,
      action: null,
      payload: { source: "tars", tarsSignalId: signal.id, responsibilityId: signal.responsibilityId,
        ...(signal.decisionId ? { decisionId: signal.decisionId } : {}), ...owner(signal.responsibilityId) },
      dedupeKey: id,
    };
  });
  for (const row of snapshot.responsibilities) {
    // A decision waiting on the same work already brings the user to it, and
    // published work speaks through its pull request's own notices.
    if (row.state !== "completed" || !row.agentRunId || row.publication || decisionsByWork.has(row.id)) continue;
    const id = tarsResultNotificationId(row.id, row.agentRunId);
    notifications.push({ id, kind: "tars.result_ready", title: headline("resultReady", row.id, row.title), body: row.title,
      repositoryPath: row.repositoryPath, repositoryName: row.repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) ?? null,
      workspaceId: row.executionWorkspaceId ?? row.workspaceId, workspaceName: null, taskId: row.taskId, taskTitle: row.title,
      turnId: null, providerId: null, action: null, payload: { source: "tars", responsibilityId: row.id, tarsSignalId: id, tarsCompletion: true, ...owner(row.id) }, dedupeKey: id });
  }
  return notifications;
}

/** Tars opens globally; a notification never switches to its execution task. */
export function readTarsNotificationTarget(notification: Pick<AppNotification, "kind" | "payload">): TarsNotificationTarget | null {
  const { responsibilityId, decisionId, profileId } = notification.payload;
  if (!isTarsNotificationKind(notification.kind) || typeof responsibilityId !== "string" || !responsibilityId) return null;
  return { responsibilityId, ...(typeof decisionId === "string" && decisionId ? { decisionId } : {}), ...(typeof profileId === "string" && profileId ? { profileId } : {}) };
}
