import { useEffect, useSyncExternalStore } from "react";

const keyFor = (workspaceId: string) => `stave:completion-pause:v1:${workspaceId}`;
const hour = 60 * 60 * 1000;
const change = "stave:completion-pause";

/** Only routine successes can be silenced. Invalid or unavailable storage fails open. */
export function completionPauseUntil(workspaceId: string, now = Date.now()): number {
  try {
    const until = Number(window.localStorage.getItem(keyFor(workspaceId)));
    return Number.isSafeInteger(until) && until > now && until <= now + hour ? until : 0;
  } catch {
    return 0;
  }
}

export function setCompletionPause(workspaceId: string, pause: boolean): number {
  const until = pause ? Date.now() + hour : 0;
  if (pause) window.localStorage.setItem(keyFor(workspaceId), String(until));
  else window.localStorage.removeItem(keyFor(workspaceId));
  window.dispatchEvent(new Event(change));
  return until;
}

const inactive = () => () => {};

function subscribe(listener: () => void) {
  window.addEventListener(change, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(change, listener);
    window.removeEventListener("storage", listener);
  };
}

export function useCompletionPause(workspaceId: string, open: boolean) {
  const until = useSyncExternalStore(open ? subscribe : inactive, () => open ? completionPauseUntil(workspaceId) : 0, () => 0);
  useEffect(() => {
    if (!until) return;
    const timer = window.setTimeout(() => window.dispatchEvent(new Event(change)), Math.max(0, until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [until]);
  return until;
}
