import { DEFAULT_LENS_SESSION_ID, type LensAnnotation } from "../../../src/lib/lens/lens.types";
import type { PersistenceWorkspaceShell } from "../../persistence/types";

export interface LensDraftAnnotations {
  taskId: string;
  taskTitle?: string;
  annotations: LensAnnotation[];
}

/**
 * Visual comments the user collected for one Lens session but has not sent,
 * grouped by the task draft that holds them. Mirrors the renderer's target
 * match (`isTargetLensAnnotationsAttachment`) without importing renderer i18n.
 */
export function collectLensDraftAnnotations(
  shell: Pick<PersistenceWorkspaceShell, "tasks" | "promptDraftByTask"> | null | undefined,
  target: { workspaceId: string; lensSessionId?: string },
): LensDraftAnnotations[] {
  if (!shell?.promptDraftByTask) return [];
  const sessionId = target.lensSessionId ?? DEFAULT_LENS_SESSION_ID;
  const titles = new Map(shell.tasks.map((task) => [task.id, task.title]));
  const result: LensDraftAnnotations[] = [];
  for (const [taskId, draft] of Object.entries(shell.promptDraftByTask)) {
    // Comments staged in the prompt batch are still unsent.
    const attachments = [
      ...(draft?.attachments ?? []),
      ...(draft?.promptBatch ?? []).flatMap((item) => item.attachments ?? []),
    ];
    const byId = new Map<string, LensAnnotation>();
    for (const attachment of attachments) {
      if (attachment.kind !== "lens-annotations" ||
        (attachment.workspaceId !== target.workspaceId && attachment.id !== `lens-annotations:${target.workspaceId}`) ||
        (attachment.lensSessionId ?? DEFAULT_LENS_SESSION_ID) !== sessionId) continue;
      for (const annotation of attachment.annotations ?? []) {
        if (!byId.has(annotation.id)) byId.set(annotation.id, annotation);
      }
    }
    const annotations = [...byId.values()];
    if (!annotations.length) continue;
    const taskTitle = titles.get(taskId);
    result.push({ taskId, ...(taskTitle ? { taskTitle } : {}), annotations: annotations.sort((a, b) => a.pin - b.pin) });
  }
  return result;
}
