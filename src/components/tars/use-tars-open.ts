import { useEffect, useRef } from "react";
import { create } from "zustand";
import { useAppStore } from "@/store/app.store";
import { selectNewTarsOpenRequests, type TarsOpenAction } from "@/lib/tars/open";
import type { TarsActionReceipt } from "@/lib/tars/conversation";
import type { TarsResponsibility } from "@/lib/tars/types";

type TaskOpenTarget = { taskId: string; workspaceId: string; repositoryPath: string; responsibilityId?: string };
type TaskOpenRequest = TaskOpenTarget | { taskId: string };
type TaskOpenAttempt = { target: TaskOpenTarget; controller: AbortController };

export const useTaskOpen = create<{ pending: TaskOpenAttempt | null; failed: TaskOpenRequest | null }>(() => ({ pending: null, failed: null }));

export function resetTarsTaskOpen() {
  useTaskOpen.getState().pending?.controller.abort();
  useTaskOpen.setState({ pending: null, failed: null });
}

export function useTarsTaskOpenLifecycle(rows: readonly TarsResponsibility[] | undefined) {
  const failed = useTaskOpen((state) => state.failed);
  const pending = useTaskOpen((state) => state.pending);
  useEffect(() => {
    const unsubscribe = useAppStore.subscribe((next, previous) => {
      if (next.activeAppSurface.kind !== "tars") {
        if (previous.activeAppSurface.kind === "tars") resetTarsTaskOpen();
        return;
      }
      const { pending, failed } = useTaskOpen.getState();
      const target = pending?.target ?? failed;
      if (!target || !("workspaceId" in target) || target.workspaceId !== next.activeWorkspaceId || next.tasks === previous.tasks) return;
      const task = next.tasks.find(({ id }) => id === target.taskId);
      if (task?.archivedAt || (!task && previous.activeWorkspaceId === target.workspaceId &&
          previous.tasks.some(({ id }) => id === target.taskId))) resetTarsTaskOpen();
    });
    return () => { unsubscribe(); resetTarsTaskOpen(); };
  }, []);
  useEffect(() => {
    const target = pending?.target ?? failed;
    if (rows && target && "responsibilityId" in target && target.responsibilityId &&
        !rows.some((row) => row.id === target.responsibilityId)) resetTarsTaskOpen();
  }, [rows, pending, failed]);
  return { failedTask: failed, openingTask: pending !== null };
}

export async function openTarsTask(request: TaskOpenRequest, rows: readonly TarsResponsibility[]) {
  if (useTaskOpen.getState().pending) return;
  let target: TaskOpenTarget;
  if ("workspaceId" in request) {
    target = request;
  } else {
    const matches = rows.filter((row) => row.taskId === request.taskId);
    if (matches.length !== 1) { useTaskOpen.setState({ failed: request }); return; }
    const row = matches[0]!;
    target = { taskId: request.taskId, workspaceId: row.executionWorkspaceId ?? row.workspaceId, repositoryPath: row.repositoryPath, responsibilityId: row.id };
  }
  const controller = new AbortController();
  useTaskOpen.setState({ pending: { target, controller }, failed: null });
  try {
    const { responsibilityId: _responsibilityId, ...location } = target;
    await useAppStore.getState().focusTaskAttention({ ...location, refreshFromPersistence: true, stayOnSurface: controller.signal });
    if (controller.signal.aborted) return;
    const { tasks, activeWorkspaceId } = useAppStore.getState();
    const task = activeWorkspaceId === target.workspaceId ? tasks.find(({ id }) => id === target.taskId) : undefined;
    if (task?.archivedAt) { resetTarsTaskOpen(); return; }
    if (!task) throw new Error("Navigation target unavailable");
    resetTarsTaskOpen();
    useAppStore.getState().exitToWorkspace("tars");
  } catch {
    if (!controller.signal.aborted) useTaskOpen.setState({ pending: null, failed: target });
  }
}

/** Resolve UI destinations again against the current mirror; no caller-supplied paths. */
export async function navigateTarsOpen(action: TarsOpenAction, rows: readonly TarsResponsibility[], openActivity: () => void) {
  const store = useAppStore.getState();
  if (action.target === "activity") { openActivity(); return; }
  if (action.target === "bridge") { store.openBridgeView(); return; }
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
