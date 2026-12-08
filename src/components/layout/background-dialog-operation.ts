import { i18n } from "@/i18n";
import { toast } from "@/lib/notifications/toast";
import { useAppStore } from "@/store/app.store";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

const modalSelector = '[role="dialog"][aria-modal="true"]:not([data-ending-style])';

/** Toasts outlive their origin component. Deliver the result to a mounted owner of that target. */
export function createDialogRecovery<Result>() {
  const handlers = new Map<string, Set<(result: Result) => boolean>>();
  return {
    useTarget(key: string | null, onRecover: (result: Result) => boolean) {
      const latest = useRef(onRecover);
      latest.current = onRecover;
      useLayoutEffect(() => {
        if (!key) return;
        const callbacks = handlers.get(key) ?? new Set();
        const callback = (result: Result) => latest.current(result);
        handlers.set(key, callbacks);
        callbacks.add(callback);
        return () => {
          callbacks.delete(callback);
          if (!callbacks.size) handlers.delete(key);
        };
      }, [key]);
    },
    recover(key: string, result: Result) {
      return [...(handlers.get(key) ?? [])].reverse().some((show) => show(result));
    },
  };
}

export function dialogRecoveryTarget(cwd: string | undefined, prUrl: string) {
  return JSON.stringify([cwd, prUrl]);
}

export function createDialogPendingState() {
  const pending = new Set<string>();
  const listeners = new Set<() => void>();
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
  function notify() { for (const listener of listeners) listener(); }
  return {
    isPending(key: string) { return pending.has(key); },
    usePending(key: string | null) {
      // Dialog actions start in the renderer, so no action is pending in a server snapshot.
      return useSyncExternalStore(subscribe, () => key !== null && pending.has(key), () => false);
    },
    start(key: string) {
      if (pending.has(key)) return false;
      pending.add(key);
      notify();
      return true;
    },
    finish(key: string) {
      pending.delete(key);
      notify();
    },
  };
}

/** Keep confirmation feedback outside the modal while the pinned request runs. */
export function startBackgroundDialogOperation(title: string) {
  const origin = useAppStore.getState();
  const initialModal = document.activeElement?.closest(modalSelector);
  const toastId = toast.loading(title);

  function sameView() {
    const current = useAppStore.getState();
    return origin.repositoryPath === current.repositoryPath
      && origin.activeWorkspaceId === current.activeWorkspaceId
      && origin.activeTaskId === current.activeTaskId
      && origin.activeAppSurface === current.activeAppSurface
      && origin.activeSurface === current.activeSurface;
  }

  return {
    progress(title: string, description?: string) {
      toast.update(toastId, { title, description: description ?? "" });
    },
    finish() {
      toast.dismiss(toastId);
    },
    success(title: string, description?: string) {
      toast.update(toastId, { title, description: description ?? "", tone: "success" });
    },
    attention(args: {
      title: string;
      description?: string;
      tone?: "error" | "warning" | "success";
      /** Returns false when this surface can no longer show the pinned result. */
      recover?: () => boolean;
    }) {
      toast.dismiss(toastId);
      const anotherModal = Array.from(document.querySelectorAll(modalSelector)).some((modal) => modal !== initialModal);
      if (sameView() && !anotherModal && args.recover?.()) return;
      toast[args.tone ?? "error"](args.title, {
        description: args.description,
        ...(args.recover ? {
          duration: 0,
          action: {
            label: i18n.t("common:labels.details"),
            onClick: (event) => {
              if (document.querySelector(modalSelector) || !args.recover?.()) event.preventDefault();
            },
          },
        } : {}),
      });
    },
  };
}
