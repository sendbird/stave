import { create } from "zustand";
import { useAppStore } from "./app.store";

/** One task row Bridge should show with its control panel open. */
export interface BridgeFocusTarget {
  workspaceId: string;
  taskId: string;
}

/**
 * A pending "open Bridge on this row" request from the Tars tray, a flow node
 * or another surface. BridgeView consumes it once and clears it by id, so a
 * later request is never swallowed by an earlier one.
 */
export const useBridgeFocusStore = create<{ request: (BridgeFocusTarget & { id: number }) | null }>(() => ({ request: null }));

let nextRequestId = 0;

/** Opens Bridge on `target`; plain `openBridgeView` keeps Bridge's current view. */
export function openBridgeAt(target: BridgeFocusTarget) {
  nextRequestId += 1;
  useBridgeFocusStore.setState({ request: { ...target, id: nextRequestId } });
  useAppStore.getState().openBridgeView();
}

/** Called by BridgeView after it showed the row (or found it gone). */
export function clearBridgeFocus(id: number) {
  if (useBridgeFocusStore.getState().request?.id === id) useBridgeFocusStore.setState({ request: null });
}
