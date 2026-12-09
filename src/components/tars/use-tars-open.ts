import { useEffect, useRef } from "react";
import { create } from "zustand";
import { useAppStore } from "@/store/app.store";
import { selectNewTarsOpenRequests, type TarsOpenAction } from "@/lib/tars/open";
import type { TarsActionReceipt } from "@/lib/tars/conversation";
import type { TarsResponsibility } from "@/lib/tars/types";

type TaskOpenTarget = { taskId: string; workspaceId: string; repositoryPath: string };
type TaskOpenRequest = TaskOpenTarget | { taskId: string };

// Repository and workspace navigation can unmount Tars before the task loads.
export const useTaskOpen = create<{ pending: TaskOpenRequest | null; failed: TaskOpenRequest | null }>(() => ({ pending: null, failed: null }));

export function resetTarsTaskOpen() {
  useTaskOpen.setState({ pending: null, failed: null });
}

export async function openTarsTask(request: TaskOpenRequest, rows: readonly TarsResponsibility[]) {
  if (useTaskOpen.getState().pending) return;
  const attempt = { ...request };
  useTaskOpen.setState({ pending: attempt });
  const before = useAppStore.getState();
  let target: TaskOpenTarget | null = "workspaceId" in request ? request : null;
  try {
    if (!target) {
      const matches = rows.filter((row) => row.taskId === request.taskId);
      if (matches.length !== 1) throw new Error("Navigation target unavailable");
      const row = matches[0]!;
      target = { taskId: request.taskId, workspaceId: row.executionWorkspaceId ?? row.workspaceId, repositoryPath: row.repositoryPath };
    }
    await before.focusTaskAttention({ ...target, refreshFromPersistence: true });
    if (!useAppStore.getState().tasks.some((task) => task.id === request.taskId)) throw new Error("Navigation target unavailable");
    if (useTaskOpen.getState().pending !== attempt) return;
    resetTarsTaskOpen();
    before.exitToWorkspace("tars");
  } catch {
    if (useTaskOpen.getState().pending !== attempt) return;
    useTaskOpen.setState({ pending: null, failed: target ?? request });
    const after = useAppStore.getState();
    const switchedToTarget = target && ((after.repositoryPath === target.repositoryPath && before.repositoryPath !== after.repositoryPath)
      || (after.activeWorkspaceId === target.workspaceId && before.activeWorkspaceId !== after.activeWorkspaceId));
    if (after.activeAppSurface.kind === "workspace" && switchedToTarget) after.openTars();
  }
}

/** Resolve UI destinations again against the current mirror; no caller-supplied paths. */
export async function navigateTarsOpen(action: TarsOpenAction, rows: readonly TarsResponsibility[], openActivity: () => void) {
  const store = useAppStore.getState();
  if (action.target === "activity") { openActivity(); return; }
  if (action.target === "fleet") { store.openFleetView(); return; }
  if (action.target === "task") {
    await openTarsTask({ taskId: action.id! }, rows);
    return;
  }
  const matches = store.recentRepositories.filter(repository => repository.workspaces.some(workspace => workspace.id === action.id));
  if (matches.length !== 1) throw new Error("Navigation target unavailable");
  if (store.repositoryPath !== matches[0]!.repositoryPath) await store.openRepository({ repositoryPath: matches[0]!.repositoryPath });
  await useAppStore.getState().refreshWorkspaces();
  if (!useAppStore.getState().workspaces.some(workspace => workspace.id === action.id)) throw new Error("Navigation target unavailable");
  await useAppStore.getState().switchWorkspace({ workspaceId: action.id! });
  if (useAppStore.getState().activeWorkspaceId !== action.id) throw new Error("Navigation target unavailable");
  store.exitToWorkspace("tars");
}

export function useTarsOpenRequests(receipts: readonly TarsActionReceipt[] | undefined, rows: readonly TarsResponsibility[], ready: boolean,
  openActivity: () => void, onError: () => void) {
  const seen = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!receipts || seen.current && !ready) return;
    const next = selectNewTarsOpenRequests(receipts, seen.current);
    seen.current = next.seen;
    const action = next.requests.at(-1);
    if (action) void navigateTarsOpen(action, rows, openActivity).catch(onError);
  }, [receipts, rows, ready, openActivity, onError]);
}
