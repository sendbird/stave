import { create } from "zustand";

/**
 * A reopened Lens tab's page restore, kept apart from the tab itself: the tab
 * is back as soon as it is created; its original page is restored afterwards
 * and may fail. `session`: the Lens session could not be opened, so there is
 * no live page to retry in. `navigation`: the session is live but the
 * original address did not load, so it can be tried again in that session.
 */
export interface LensRestoreState {
  workspaceId: string;
  lensSessionId: string;
  url: string;
  status: "restoring" | "failed";
  failure?: "session" | "navigation";
}

export const useLensRestoreStore = create<{ byKey: Record<string, LensRestoreState> }>(() => ({ byKey: {} }));

export function lensRestoreKey(workspaceId: string, lensSessionId: string) {
  return `${workspaceId}\u0000${lensSessionId}`;
}

export function setLensRestore(state: LensRestoreState) {
  const key = lensRestoreKey(state.workspaceId, state.lensSessionId);
  useLensRestoreStore.setState((current) => ({ byKey: { ...current.byKey, [key]: state } }));
}

export function clearLensRestore(workspaceId: string, lensSessionId: string) {
  const key = lensRestoreKey(workspaceId, lensSessionId);
  if (!(key in useLensRestoreStore.getState().byKey)) return;
  useLensRestoreStore.setState((current) => {
    const byKey = { ...current.byKey };
    delete byKey[key];
    return { byKey };
  });
}

export function readLensRestore(workspaceId: string, lensSessionId: string): LensRestoreState | undefined {
  return useLensRestoreStore.getState().byKey[lensRestoreKey(workspaceId, lensSessionId)];
}
