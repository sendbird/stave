import {
  unreadNotificationIds,
  type BridgeInboxEntry,
} from "@/lib/bridge/inbox-model";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { openTarsAt } from "@/store/tars-notification-focus-store";
import { useAppStore } from "@/store/app.store";

/**
 * Marks every unread notification behind an entry as read. Opening an entry
 * is reading it, wherever it was opened, so Bridge and the bell agree on its
 * read state afterwards. An entry no notification speaks for has nothing to
 * mark.
 */
export function markInboxEntryRead(
  entry: Pick<BridgeInboxEntry, "notifications"> | null | undefined,
) {
  if (!entry) {
    return;
  }
  const { markNotificationRead } = useAppStore.getState();
  for (const id of unreadNotificationIds(entry)) {
    void markNotificationRead({ id });
  }
}

export function openBridgeTarsItem(item: BridgeAttentionItem) {
  if (item.tarsDecisionId && item.tarsResponsibilityId) openTarsAt({ kind: "decision", responsibilityId: item.tarsResponsibilityId, decisionId: item.tarsDecisionId });
  else if (item.tarsResponsibilityId) openTarsAt({ kind: "report", responsibilityId: item.tarsResponsibilityId });
  else useAppStore.getState().openTars();
}

export type InboxOpenResult =
  | { status: "opened" }
  | { status: "archived-task"; taskId: string; taskTitle: string };

/**
 * Opens what an entry names, the same way from Bridge and the bell: through its
 * notification when one speaks for it (a delegated child's request opens its
 * root task), otherwise the item's task, or its workspace for a pull request
 * row. Opening reads the entry.
 */
export async function openInboxEntry(
  entry: BridgeInboxEntry,
): Promise<InboxOpenResult> {
  markInboxEntryRead(entry);
  const state = useAppStore.getState();
  const notification = entry.notifications[0];
  if (notification) {
    return state.openNotificationContext({
      notificationId: notification.id,
      targetSurface: "task",
    });
  }
  const item = entry.item;
  if (!item) {
    return { status: "opened" };
  }
  if (item.kind === "tars-decision" || item.source === "tars") {
    openBridgeTarsItem(item);
    return { status: "opened" };
  }
  if (item.taskId) {
    await state.focusTaskAttention({
      repositoryPath: item.repositoryPath,
      workspaceId: item.workspaceId,
      taskId: item.taskId,
    });
    return { status: "opened" };
  }
  if (useAppStore.getState().repositoryPath !== item.repositoryPath) {
    await useAppStore.getState().openRepository({ repositoryPath: item.repositoryPath });
  }
  if (useAppStore.getState().activeWorkspaceId !== item.workspaceId) {
    await useAppStore.getState().switchWorkspace({ workspaceId: item.workspaceId });
  }
  return { status: "opened" };
}
