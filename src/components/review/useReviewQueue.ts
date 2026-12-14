import { useMemo, useState } from "react";
import { taskAttentionTarget } from "@/lib/bridge/task-attention";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import {
  findReviewQueueAnchor,
  locateInReviewQueue,
  selectReviewQueue,
  type ReviewQueuePosition,
} from "@/lib/review/review-queue";
import { useAppStore } from "@/store/app.store";
import { useBridgeAttention } from "@/store/bridge-attention-store";

/**
 * Where the task under review sits among the reviews waiting on the user:
 * Bridge's own attention snapshot, read in Bridge's order. The task's place is
 * remembered once it leaves the queue (after Mark reviewed), so "next" stays
 * the review that followed it.
 */
export function useReviewQueue(args: { workspaceId: string; taskId: string }): ReviewQueuePosition {
  const items = useBridgeAttention((snapshot) => snapshot.items);
  const queue = useMemo(() => selectReviewQueue(items), [items]);
  const task = useMemo(() => ({ workspaceId: args.workspaceId, taskId: args.taskId }), [args.workspaceId, args.taskId]);
  const current = useMemo(() => findReviewQueueAnchor(queue, task), [queue, task]);
  // Derived state, updated during render: the last place the task held.
  const [remembered, setRemembered] = useState<BridgeAttentionItem | null>(null);
  if (current && current !== remembered) setRemembered(current);
  const anchor = current ?? (remembered && remembered.workspaceId === task.workspaceId && remembered.taskId === task.taskId ? remembered : null);
  return useMemo(() => locateInReviewQueue({ queue, task, anchor }), [queue, task, anchor]);
}

/**
 * Opens a waiting review where it lives: its repository, workspace and task
 * first, then the turn or stage it asks about, using the task's
 * attention navigation.
 */
export async function openReviewQueueItem(item: BridgeAttentionItem) {
  const taskId = item.taskId;
  if (!taskId) return;
  await useAppStore.getState().focusTaskAttention({
    repositoryPath: item.repositoryPath,
    workspaceId: item.workspaceId,
    taskId,
    target: taskAttentionTarget(item) ?? undefined,
  });
}
