import { useAppStore } from "./app.store";
import { create } from "zustand";
import type { TarsNotificationTarget } from "@/lib/tars/notifications";
import { showTarsProfileOfWork } from "./tars-profiles-store";

export const useTarsNotificationFocusStore = create<{
  request: (TarsNotificationTarget & { id: number; destination?: "brief" | "report" | "publish" | "decision" }) | null;
}>(() => ({ request: null }));

let nextId = 0;

export function requestTarsNotificationFocus(target: TarsNotificationTarget) {
  // The panel shows the work's own profile before it looks for the work.
  showTarsProfileOfWork(target.responsibilityId, target.profileId);
  useTarsNotificationFocusStore.setState({ request: { ...target, id: ++nextId } });
}

export function clearTarsNotificationFocus(id: number) {
  if (useTarsNotificationFocusStore.getState().request?.id === id) useTarsNotificationFocusStore.setState({ request: null });
}

export function openTarsAt(target: { kind: "brief" | "report" | "publish"; responsibilityId: string } | { kind: "decision"; responsibilityId: string; decisionId: string }) {
  showTarsProfileOfWork(target.responsibilityId);
  useTarsNotificationFocusStore.setState({ request: {
    id: ++nextId, responsibilityId: target.responsibilityId, destination: target.kind,
    ...(target.kind === "decision" ? { decisionId: target.decisionId } : {}),
  } });
  useAppStore.getState().openTars();
}
