import { useEffect, useState } from "react";
import { useAppStore } from "@/store/app.store";
import { hasPromptDraftPayload } from "@/store/prompt-draft-state";
import { findLatestPendingApproval, findLatestPendingUserInput } from "@/store/provider-message.utils";
import { getProviderSessionId } from "@/lib/providers/provider-sessions";
import { selectEffectiveSettings } from "@/store/project-settings-overrides";
import type { ChatMessage } from "@/types/chat";

// An opt-in belongs to the mounted conversation and its native account.
// Recheck the original reading after every async send preparation step.
export function useIdleCompact(taskId: string | null | undefined, latest: ChatMessage | undefined, percent: number, busy: boolean) {
  const [enabled, setEnabled] = useState(false);
  const workspaceId = useAppStore(s => s.activeWorkspaceId);
  const active = useAppStore(s => s.activeTaskId === taskId);
  const nativeId = latest?.nativeProviderSessionId;
  useEffect(() => setEnabled(false), [taskId, workspaceId, nativeId, latest?.id, active, busy]);
  useEffect(() => {
    if (!enabled || busy || !active || !taskId || !nativeId || !latest || !(percent >= 85) ||
        latest.providerId !== "codex" || latest.role !== "assistant" || latest.isStreaming ||
        !latest.completedAt || latest.parts.some(p => p.type === "system_event" && p.compactBoundary)) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempted = false;
    let interrupted = false;
    function ready() {
      const s = useAppStore.getState();
      if (disposed || interrupted || document.hidden || !document.hasFocus() || s.activeWorkspaceId !== workspaceId ||
          s.activeTaskId !== taskId || !taskId || s.activeTurnIdsByTask[taskId] ||
          !s.tasks.some(t => t.id === taskId && !t.archivedAt && t.provider === "codex")) return false;
      const messages = s.messagesByTask[taskId] ?? [];
      const draft = s.promptDraftByTask[taskId];
      if (messages.at(-1) !== latest || (draft && (hasPromptDraftPayload(draft) ||
          draft.queuedTurns?.length || draft.queuedNextTurn)) || findLatestPendingApproval({ messages }) ||
          findLatestPendingUserInput({ messages })) return false;
      const settings = selectEffectiveSettings(s, s.repositoryPath);
      return !draft?.runtimeOverrides?.autoRouting && getProviderSessionId({
        sessions: s.providerSessionByTask[taskId], providerId: "codex",
        accountProfileId: settings.codexAccountProfileId,
      }) === nativeId;
    }
    const schedule = () => {
      clearTimeout(timer);
      if (attempted) { interrupted = true; return; }
      if (document.hidden) return;
      timer = setTimeout(async () => {
        if (!ready()) { if (!disposed) setEnabled(false); return; }
        attempted = true;
        try {
          await useAppStore.getState().sendUserMessage({
            taskId, expectedWorkspaceId: workspaceId, content: "/compact",
            turnOrigin: "utility", preservePromptDraft: true,
            idleCompact: { nativeId, isCurrent: ready },
          });
        } catch {
          // Never retry a failed utility turn automatically.
        } finally {
          if (!disposed) setEnabled(false);
        }
      }, 15000);
    };
    const events = ["keydown", "pointerdown", "input", "wheel", "focus", "visibilitychange"];
    for (const e of events) document.addEventListener(e, schedule, true);
    schedule();
    return () => {
      disposed = true;
      clearTimeout(timer);
      for (const e of events) document.removeEventListener(e, schedule, true);
    };
  }, [active, busy, enabled, latest, nativeId, percent, taskId, workspaceId]);
  return { enabled, toggle: () => setEnabled(value => !value) };
}
