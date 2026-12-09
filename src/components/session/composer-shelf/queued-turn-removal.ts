import { i18n } from "@/i18n";
import { offerUndoToast } from "@/lib/notifications/pending-undo";
import type { PromptDraftQueuedTurn } from "@/types/chat";

/**
 * Editing a queued message may not leave it with nothing to send. Save and
 * Enter both go through this check, so neither can drop the message.
 */
export function canSaveQueuedTurnEdit(
  item: Pick<PromptDraftQueuedTurn, "attachedFilePaths" | "attachments">,
  content: string,
): boolean {
  return (
    content.trim().length > 0 ||
    item.attachedFilePaths.length > 0 ||
    item.attachments.length > 0
  );
}

/**
 * The queue after an edit, or null when the edit is refused: the item is gone
 * or the edit would leave it empty. A changed text no longer answers the
 * question it was queued for, so its structured reply is dropped.
 */
export function applyQueuedTurnEdit(
  queuedTurns: readonly PromptDraftQueuedTurn[],
  edit: { itemId: string; content: string },
): PromptDraftQueuedTurn[] | null {
  const item = queuedTurns.find((candidate) => candidate.id === edit.itemId);
  if (!item || !canSaveQueuedTurnEdit(item, edit.content)) {
    return null;
  }
  return queuedTurns.map((candidate) =>
    candidate.id === edit.itemId
      ? {
          ...candidate,
          content: edit.content,
          questionReply:
            edit.content === candidate.content
              ? candidate.questionReply
              : undefined,
        }
      : candidate,
  );
}

/** A queued message the user removed, with what stood before it. */
export interface RemovedQueuedTurn {
  item: PromptDraftQueuedTurn;
  /** Ids that preceded it in the queue at removal, nearest first. */
  precedingIds: readonly string[];
}

/**
 * Remove queued messages and remember them for Undo.
 *
 * `isClaimed` reports an item a send has already taken but not yet finished
 * (a steer waiting for the provider, a send held for a usage limit). Such an
 * item still leaves the list, but it is not offered back: it may be delivered
 * anyway, and restoring it would send it twice. Every other removed item can
 * no longer be sent, because every send reads the item from the queue.
 */
export function removeQueuedTurns(args: {
  queuedTurns: readonly PromptDraftQueuedTurn[];
  itemIds: readonly string[] | "all";
  isClaimed?: (itemId: string) => boolean;
}): {
  next: PromptDraftQueuedTurn[];
  removed: RemovedQueuedTurn[];
} {
  const removeIds =
    args.itemIds === "all" ? null : new Set(args.itemIds);
  const next: PromptDraftQueuedTurn[] = [];
  const removed: RemovedQueuedTurn[] = [];
  args.queuedTurns.forEach((item, index) => {
    if (removeIds && !removeIds.has(item.id)) {
      next.push(item);
      return;
    }
    if (args.isClaimed?.(item.id)) {
      return;
    }
    removed.push({
      item,
      precedingIds: args.queuedTurns
        .slice(0, index)
        .map((candidate) => candidate.id)
        .reverse(),
    });
  });
  return { next, removed };
}

/**
 * Put removed messages back into the queue as it is now.
 *
 * Each returns after the nearest message that preceded it and is still
 * queued (or already restored), or to the front when none is. Messages queued
 * since the removal stay where they are, behind the restored ones they were
 * queued after. A message whose id is queued already is not added again.
 */
export function restoreRemovedQueuedTurns(
  current: readonly PromptDraftQueuedTurn[],
  removed: readonly RemovedQueuedTurn[],
): PromptDraftQueuedTurn[] {
  const next = [...current];
  for (const entry of removed) {
    if (next.some((item) => item.id === entry.item.id)) {
      continue;
    }
    let insertAt = 0;
    for (const precedingId of entry.precedingIds) {
      const index = next.findIndex((item) => item.id === precedingId);
      if (index >= 0) {
        insertAt = index + 1;
        break;
      }
    }
    next.splice(insertAt, 0, entry.item);
  }
  return next;
}

/**
 * Offer Undo for removed queued messages. Undo reads the queue again when it
 * runs and writes the restored list through `write`; it can run only while the
 * toast is showing. It asks `isClaimed` again and leaves out any message a send
 * has taken or delivered since. Nothing is offered when nothing can come back.
 */
export function offerQueuedTurnRemovalUndo(args: {
  removed: readonly RemovedQueuedTurn[];
  read: () => readonly PromptDraftQueuedTurn[];
  write: (next: PromptDraftQueuedTurn[]) => void;
  isClaimed?: (itemId: string) => boolean;
}): string | null {
  if (args.removed.length === 0) {
    return null;
  }
  return offerUndoToast(
    i18n.t("composer:shelfQueue.removedToast", { count: args.removed.length }),
    {
      undoLabel: i18n.t("common:actions.undo"),
      onUndo: () => {
        const current = args.read();
        const unsent = args.removed.filter((entry) => !args.isClaimed?.(entry.item.id));
        const next = restoreRemovedQueuedTurns(current, unsent);
        if (next.length !== current.length) {
          args.write(next);
        }
      },
    },
  );
}
