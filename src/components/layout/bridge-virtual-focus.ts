import { useEffect, useRef } from "react";
import { focusWhenMounted } from "@/hooks/use-windowed-list";

const REVEAL_EVENT = "bridge-reveal-row";

/**
 * Asks the mounted Bridge layout to scroll a logical task into view (the least
 * distance; nothing when it is visible). With `focus`, the task's control takes
 * focus once its row is mounted, unless focus moved elsewhere meanwhile.
 */
export function revealBridgeVirtualRow(key: string, focus = false) {
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: { key } }));
  if (focus) {
    // A task may also have a selection row in the attention list. Keep board
    // navigation on the board even when the destination is still mounting.
    const board = document.activeElement?.closest("[data-bridge-board-scroll]");
    focusWhenMounted(() => findBridgeRowControl(key, board ?? document));
  }
}

/** Calls `reveal` with each task key the board asks to show, through the latest closure. */
export function useBridgeRevealListener(reveal: (key: string) => void, enabled = true) {
  const latest = useRef(reveal);
  latest.current = reveal;
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: Event) => latest.current((event as CustomEvent<{ key: string }>).detail.key);
    window.addEventListener(REVEAL_EVENT, listener);
    return () => window.removeEventListener(REVEAL_EVENT, listener);
  }, [enabled]);
}

/** The control that represents a task's row in the current layout. */
export function findBridgeRowControl(key: string, root: ParentNode = document) {
  const row = root.querySelector<HTMLElement>(`[data-bridge-select-key="${CSS.escape(key)}"]`);
  if (!row) return null;
  if (row.matches("button,[tabindex='0']")) return row;
  return row.querySelector<HTMLElement>("button[id^='bridge-task-table-open-']")
    ?? row.querySelector<HTMLElement>("[data-agent-tree-card]")
    ?? row.querySelector<HTMLElement>("[data-bridge-task-row]")
    ?? row.querySelector<HTMLElement>("button,[tabindex='0']");
}
