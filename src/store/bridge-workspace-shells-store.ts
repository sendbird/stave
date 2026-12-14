/**
 * Task lists of workspaces Bridge shows but nobody has opened, read once per
 * Bridge visit and shared by every surface that needs them: a workspace card
 * and the task table read the same entry instead of each loading its own copy.
 *
 * Workspaces that are open (or cached in the runtime) never come through here;
 * their live session is the source. The cache is dropped when Bridge closes, so
 * the next visit reads fresh task lists, as a card used to on every mount.
 */
import { useEffect } from "react";
import { create } from "zustand";
import {
  loadWorkspaceShellSummary,
  type WorkspaceShellSummary,
} from "@/lib/db/workspaces.db";

export type BridgeWorkspaceShellEntry =
  | { status: "loading" }
  | { status: "loaded"; shell: WorkspaceShellSummary | null }
  | { status: "failed" };

interface BridgeWorkspaceShellsState {
  byWorkspaceId: Record<string, BridgeWorkspaceShellEntry>;
}

export const useBridgeWorkspaceShellsStore = create<BridgeWorkspaceShellsState>(
  () => ({ byWorkspaceId: {} }),
);

// Bumped on reset, so a read still in flight when Bridge closes cannot land
// in the next visit's cache.
let generation = 0;

/** Test seam and Bridge's exit: forget every read. */
export function resetBridgeWorkspaceShells() {
  generation += 1;
  useBridgeWorkspaceShellsStore.setState({ byWorkspaceId: {} });
}

function setEntry(workspaceId: string, entry: BridgeWorkspaceShellEntry) {
  useBridgeWorkspaceShellsStore.setState((state) => ({
    byWorkspaceId: { ...state.byWorkspaceId, [workspaceId]: entry },
  }));
}

/**
 * Starts the read for a workspace unless one exists (loading, loaded or
 * failed). A failed read stays failed for this visit, as a card's did.
 */
export function requestBridgeWorkspaceShell(
  workspaceId: string,
  load: typeof loadWorkspaceShellSummary = loadWorkspaceShellSummary,
) {
  if (useBridgeWorkspaceShellsStore.getState().byWorkspaceId[workspaceId]) {
    return;
  }
  const requestedIn = generation;
  const settle = (entry: BridgeWorkspaceShellEntry) => {
    if (requestedIn === generation) setEntry(workspaceId, entry);
  };
  setEntry(workspaceId, { status: "loading" });
  void load({ workspaceId }).then(
    (shell) => settle({ status: "loaded", shell }),
    () => settle({ status: "failed" }),
  );
}

/**
 * Reads a workspace again when this visit already holds an entry for it: the
 * host added a task after the first read. Without an entry nobody is showing
 * the workspace, and the next visit reads it fresh.
 */
export function refreshBridgeWorkspaceShell(
  workspaceId: string,
  load: typeof loadWorkspaceShellSummary = loadWorkspaceShellSummary,
) {
  if (!useBridgeWorkspaceShellsStore.getState().byWorkspaceId[workspaceId]) {
    return;
  }
  const requestedIn = generation;
  void load({ workspaceId }).then(
    (shell) => {
      if (requestedIn === generation) setEntry(workspaceId, { status: "loaded", shell });
    },
    // The earlier entry stays; a failed re-read is not worse than no re-read.
    () => {},
  );
}

/** Reads again the workspaces whose read failed (the table's Retry). */
export function retryBridgeWorkspaceShells(
  workspaceIds: readonly string[],
  load: typeof loadWorkspaceShellSummary = loadWorkspaceShellSummary,
) {
  for (const workspaceId of workspaceIds) {
    if (useBridgeWorkspaceShellsStore.getState().byWorkspaceId[workspaceId]?.status !== "failed") {
      continue;
    }
    useBridgeWorkspaceShellsStore.setState((state) => {
      const { [workspaceId]: _failed, ...rest } = state.byWorkspaceId;
      return { byWorkspaceId: rest };
    });
    requestBridgeWorkspaceShell(workspaceId, load);
  }
}

/** One workspace's entry, read only when `enabled` (it has no live session). */
export function useBridgeWorkspaceShell(workspaceId: string, enabled: boolean) {
  const entry = useBridgeWorkspaceShellsStore(
    (state) => state.byWorkspaceId[workspaceId],
  );
  useEffect(() => {
    if (enabled) {
      requestBridgeWorkspaceShell(workspaceId);
    }
  }, [enabled, workspaceId]);
  return enabled ? entry : undefined;
}

/** Every entry, for surfaces that read many workspaces at once. */
export function useBridgeWorkspaceShells(workspaceIds: readonly string[]) {
  const byWorkspaceId = useBridgeWorkspaceShellsStore((state) => state.byWorkspaceId);
  const key = workspaceIds.join("\u0000");
  useEffect(() => {
    for (const workspaceId of key ? key.split("\u0000") : []) {
      requestBridgeWorkspaceShell(workspaceId);
    }
  }, [key]);
  return byWorkspaceId;
}
