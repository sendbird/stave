import { resolveLensAnnotationRemovalTargets } from "@/lib/lens/lens-annotation-attachment";
import { useAppStore } from "@/store/app.store";
import { getWorkspaceSessionForState } from "@/store/workspace-runtime-state";

/** Retire only the pins from the draft this send actually took ownership of. */
export async function sendComposerDraft(
  args: Parameters<ReturnType<typeof useAppStore.getState>["sendUserMessage"]>[0],
) {
  const store = useAppStore.getState();
  const taskId = args.taskId;
  const workspaceId = store.taskWorkspaceIdById[taskId] ?? store.activeWorkspaceId;
  const draft = getWorkspaceSessionForState({ state: store, workspaceId })
    ?.promptDraftByTask[taskId];
  const submittedPins = args.preservePromptDraft || args.queuedTurnId ? [] :
    resolveLensAnnotationRemovalTargets({
      attachments: args.attachments ?? draft?.attachments ?? [],
      fallbackWorkspaceId: workspaceId,
    });

  const result = await store.sendUserMessage(args);
  if (
    result.status === "started" ||
    result.status === "queued" ||
    result.status === "steered" ||
    result.status === "run-started" ||
    result.status === "send-failed"
  ) {
    for (const pin of submittedPins) {
      // A pin may already be gone after navigation. The submission owns its evidence now.
      void window.api?.lens?.removeAnnotation?.(pin).catch(() => undefined);
    }
  }
  return result;
}
