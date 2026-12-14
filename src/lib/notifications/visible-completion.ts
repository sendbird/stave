import type { AppState } from "@/store/app-store.types";
import type { AppNotification } from "./notification.types";

/** The active tab alone cannot tell whether the answer is on screen. */
export function isViewingCompletion(state: AppState, item: AppNotification): boolean {
  if (
    item.kind !== "task.turn_completed" || !item.taskId || !item.turnId ||
    !item.workspaceId || state.activeWorkspaceId !== item.workspaceId ||
    state.activeAppSurface.kind !== "workspace" || state.activeSurface.kind !== "task" ||
    state.activeSurface.taskId !== item.taskId || typeof document === "undefined" ||
    document.visibilityState !== "visible" || !document.hasFocus()
  ) return false;
  const answer = state.messagesByTask[item.taskId]?.findLast(
    message => message.role === "assistant" && message.turnId === item.turnId,
  );
  if (!answer) return false;
  const selector = `[data-transcript-scroller][data-testid="conversation-scroll-${CSS.escape(item.taskId)}"] [data-message-id="${CSS.escape(answer.id)}"]`;
  for (const row of document.querySelectorAll<HTMLElement>(selector)) {
    const scroller = row.closest("[data-transcript-scroller]");
    if (!scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 2) continue;
    const bounds = row.getBoundingClientRect();
    const viewport = scroller.getBoundingClientRect();
    const top = Math.max(viewport.top, bounds.top);
    const bottom = Math.min(viewport.bottom, bounds.bottom);
    if (bottom > top && row.contains(document.elementFromPoint(
      bounds.left + bounds.width / 2, (top + bottom) / 2,
    ))) return true;
  }
  return false;
}
