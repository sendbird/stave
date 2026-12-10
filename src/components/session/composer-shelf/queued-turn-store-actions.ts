import { useAppStore } from "@/store/app.store";
import { selectTaskPromptDraft } from "@/store/prompt-draft-state";
import type { PromptDraftQueuedTurn } from "@/types/chat";
import {
  applyQueuedTurnEdit,
  offerQueuedTurnRemovalUndo,
  removeQueuedTurns,
} from "./queued-turn-removal";

/** What a task has queued now, read from the store rather than a render. */
export function readTaskQueuedTurns(taskId: string): PromptDraftQueuedTurn[] {
  return selectTaskPromptDraft(useAppStore.getState(), taskId)?.queuedTurns ?? [];
}

/**
 * Save and Enter in the queue editor both land here, so an edit that would
 * leave the message empty is refused once, for both. Returns whether it saved.
 */
export function editTaskQueuedTurn(args: {
  taskId: string;
  edit: { itemId: string; content: string };
  write: (queuedTurns: PromptDraftQueuedTurn[]) => void;
}): boolean {
  const next = applyQueuedTurnEdit(readTaskQueuedTurns(args.taskId), args.edit);
  if (!next) {
    return false;
  }
  args.write(next);
  return true;
}

/**
 * Removes from what is queued now and offers Undo for what was removed. Undo
 * writes back into the same task's queue as it is then, so messages queued or
 * sent meanwhile are kept as they are. A message a send has claimed, at removal
 * or by the time Undo runs, is not brought back.
 */
export function removeTaskQueuedTurnsWithUndo(args: {
  taskId: string;
  itemIds: readonly string[] | "all";
  write: (queuedTurns: PromptDraftQueuedTurn[]) => void;
  clearAll: (remaining: PromptDraftQueuedTurn[]) => void;
}): void {
  const { taskId, itemIds } = args;
  const isClaimed = (queuedTurnId: string) =>
    useAppStore.getState().isQueuedTurnSendClaimed({ taskId, queuedTurnId });
  const { next, removed } = removeQueuedTurns({
    queuedTurns: readTaskQueuedTurns(taskId),
    itemIds,
    isClaimed,
  });
  if (itemIds === "all") {
    args.clearAll(next);
  } else {
    args.write(next);
  }
  offerQueuedTurnRemovalUndo({
    removed,
    read: () => readTaskQueuedTurns(taskId),
    isClaimed,
    write: (restored) =>
      useAppStore.getState().updatePromptDraft({ taskId, patch: { queuedTurns: restored } }),
  });
}
