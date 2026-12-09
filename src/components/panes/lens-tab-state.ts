import { useCallback, useSyncExternalStore } from "react";
import { DEFAULT_LENS_SESSION_ID } from "@/lib/lens/lens.types";

/**
 * Tiny module-level store mirroring per-session lens browser state
 * (title / favicon / loading / url) for tab chips and other chrome.
 *
 * A single global `lens.subscribeStateChangedEvents` subscription feeds a
 * per-session map; `useLensTabState` subscribes a component to exactly one
 * session. Every workspace's first Lens tab is `default`, so entries are keyed
 * by workspace and session: one workspace's page never names another's tab. Snapshots are referentially stable until that session's state
 * actually changes, so the hook is safe to call from hot tab-strip renders.
 */
export interface LensTabState {
  title?: string;
  faviconUrl?: string;
  loading?: boolean;
  url?: string;
}

const EMPTY_LENS_TAB_STATE: LensTabState = {};

const stateBySessionId = new Map<string, LensTabState>();
const listenersBySessionId = new Map<string, Set<() => void>>();

function getLensTabStateKey(workspaceId: string, lensSessionId: string) {
  return `${workspaceId}\u0000${lensSessionId}`;
}

let globalSubscriptionStarted = false;

function areStatesEqual(left: LensTabState, right: LensTabState): boolean {
  return (
    left.title === right.title &&
    left.faviconUrl === right.faviconUrl &&
    left.loading === right.loading &&
    left.url === right.url
  );
}

/**
 * Lazily attach the single renderer-wide subscription. Kept for the lifetime
 * of the window: lens sessions outlive any individual pane, and the map is
 * bounded by the number of live sessions (entries are cleared on tab close
 * via `clearLensTabState`).
 */
function ensureGlobalSubscription() {
  if (globalSubscriptionStarted || typeof window === "undefined") {
    return;
  }
  const subscribe = window.api?.lens?.subscribeStateChangedEvents;
  if (!subscribe) {
    // Browser-only mode (no preload). Retry on the next hook subscription.
    return;
  }
  globalSubscriptionStarted = true;
  subscribe((payload) => {
    const sessionId = getLensTabStateKey(
      payload.workspaceId,
      payload.lensSessionId ?? DEFAULT_LENS_SESSION_ID,
    );
    const next: LensTabState = {
      title: payload.title || undefined,
      faviconUrl: payload.faviconUrl,
      loading: payload.loading,
      url: payload.url || undefined,
    };
    const previous = stateBySessionId.get(sessionId);
    if (previous && areStatesEqual(previous, next)) {
      return;
    }
    stateBySessionId.set(sessionId, next);
    const listeners = listenersBySessionId.get(sessionId);
    if (!listeners) {
      return;
    }
    for (const listener of [...listeners]) {
      listener();
    }
  });
}

function subscribeToSession(lensSessionId: string, onChange: () => void) {
  // `lensSessionId` here is the workspace-scoped key.
  ensureGlobalSubscription();
  let listeners = listenersBySessionId.get(lensSessionId);
  if (!listeners) {
    listeners = new Set();
    listenersBySessionId.set(lensSessionId, listeners);
  }
  listeners.add(onChange);
  return () => {
    const current = listenersBySessionId.get(lensSessionId);
    current?.delete(onChange);
    if (current && current.size === 0) {
      listenersBySessionId.delete(lensSessionId);
    }
  };
}

/** Listen for one workspace's Lens session state; returns the unsubscribe. */
export function subscribeLensTabState(
  workspaceId: string,
  lensSessionId: string,
  onChange: () => void,
) {
  return subscribeToSession(getLensTabStateKey(workspaceId, lensSessionId), onChange);
}

export function getLensTabState(
  workspaceId: string | null | undefined,
  lensSessionId: string,
): LensTabState {
  if (!workspaceId) return EMPTY_LENS_TAB_STATE;
  return (
    stateBySessionId.get(getLensTabStateKey(workspaceId, lensSessionId)) ??
    EMPTY_LENS_TAB_STATE
  );
}

/** Drop cached state for a closed session (called from tab-close actions). */
export function clearLensTabState(
  workspaceId: string | null | undefined,
  lensSessionId: string,
) {
  if (!workspaceId) return;
  const key = getLensTabStateKey(workspaceId, lensSessionId);
  if (!stateBySessionId.delete(key)) {
    return;
  }
  const listeners = listenersBySessionId.get(key);
  if (!listeners) {
    return;
  }
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Live browser state (title/favicon/loading/url) for one lens session. */
export function useLensTabState(
  workspaceId: string | null | undefined,
  lensSessionId: string | null,
): LensTabState {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!workspaceId || !lensSessionId) {
        return () => {};
      }
      return subscribeLensTabState(workspaceId, lensSessionId, onStoreChange);
    },
    [workspaceId, lensSessionId],
  );
  const getSnapshot = useCallback(
    () =>
      lensSessionId
        ? getLensTabState(workspaceId, lensSessionId)
        : EMPTY_LENS_TAB_STATE,
    [workspaceId, lensSessionId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
