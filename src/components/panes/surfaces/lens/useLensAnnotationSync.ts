import { useTranslation } from "@/i18n";
import { i18n } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import {
  getLensCommentImageId,
  isLensCommentImageAttachment,
  upsertLensAnnotationsAttachment,
} from "@/lib/lens/lens-annotation-attachment";
import {
  matchesSession,
  mergeAnnotationEntry,
} from "@/lib/lens/lens-log-format";
import {
  type LensAnnotation,
  type LensAnnotationEventPayload,
  type LensSourceMappingConfig,
} from "@/lib/lens/lens.types";
import { useAppStore } from "@/store/app.store";

/** Annotation data owned by one Lens session, independent of overlay mode. */
export type LensAnnotationSyncHandle = {
  annotations: LensAnnotation[];
  /**
   * Replace the annotation set. The session-lifecycle effect uses this to
   * clear a previous generation and to seed the set restored from main.
   */
  setAnnotations: (annotations: LensAnnotation[]) => void;
};

/**
 * Annotation data pipeline for one Lens session: guest events in, prompt-draft
 * attachments out.
 *
 * Deliberately separate from `useLensOverlayModes`. Whether visual-comment mode
 * is armed is a property of the in-page overlay and disappears in its current
 * form once the interactive chrome becomes React; the annotations themselves
 * are session data that outlives the mode and survives that change untouched.
 */
export function useLensAnnotationSync(args: {
  workspaceId: string;
  lensSessionId: string;
  hasLensApi: boolean;
  activeTaskId: string | null;
  sourceMappingConfig: LensSourceMappingConfig;
}): LensAnnotationSyncHandle {
  useTranslation();
  const {
    workspaceId,
    lensSessionId,
    hasLensApi,
    activeTaskId,
    sourceMappingConfig,
  } = args;

  const [annotations, setAnnotations] = useState<LensAnnotation[]>([]);
  // The task each comment was made for, by annotation ID. A comment is pinned
  // to the task active when it was added (or, for a set restored from main,
  // when it is first synced), so switching tasks while its capture runs never
  // moves it to, or copies it into, the task switched to.
  const recipientsRef = useRef(new Map<string, string>());
  // Tasks whose comment was deleted or cleared and whose draft still holds it:
  // the next sync takes it out of each one's draft, not only the active task's.
  const formerRecipientsRef = useRef(new Set<string>());
  const activeTaskIdRef = useRef(activeTaskId);
  useEffect(() => {
    activeTaskIdRef.current = activeTaskId;
  }, [activeTaskId]);

  useEffect(() => {
    if (!workspaceId || !hasLensApi) {
      return;
    }

    let cancelled = false;
    const pendingCaptures = new Set<string>();
    const recipients = recipientsRef.current;
    const formerRecipients = formerRecipientsRef.current;

    const captureAnnotationScreenshot = async (annotation: LensAnnotation) => {
      const recipientTaskId = recipients.get(annotation.id);
      if (!recipientTaskId) {
        return;
      }
      const imageId = getLensCommentImageId({
        workspaceId,
        lensSessionId,
        annotationId: annotation.id,
      });
      const storeBeforeCapture = useAppStore.getState();
      const currentDraftBeforeCapture =
        storeBeforeCapture.promptDraftByTask[recipientTaskId];
      if (
        currentDraftBeforeCapture?.attachments.some(
          (attachment) =>
            attachment.kind === "image" && attachment.id === imageId,
        )
      ) {
        return;
      }
      const result = await window.api?.lens?.screenshot?.({
        workspaceId,
        lensSessionId,
        options: {
          clip: {
            x: Math.max(0, Math.round(annotation.rect.x)),
            y: Math.max(0, Math.round(annotation.rect.y)),
            width: Math.max(1, Math.round(annotation.rect.width)),
            height: Math.max(1, Math.round(annotation.rect.height)),
          },
          documentId: annotation.review.page.documentId,
        },
      });
      if (
        cancelled || !pendingCaptures.delete(annotation.id) ||
        !result?.ok ||
        !result.dataUrl ||
        result.documentId !== annotation.review.page.documentId
      ) {
        return;
      }
      const store = useAppStore.getState();
      const currentDraft = store.promptDraftByTask[recipientTaskId];
      const currentAttachments = currentDraft?.attachments ?? [];
      if (
        currentAttachments.some(
          (attachment) =>
            attachment.kind === "image" && attachment.id === imageId,
        )
      ) {
        return;
      }
      store.updatePromptDraft({
        taskId: recipientTaskId,
        patch: {
          attachments: [
            ...currentAttachments,
            {
              kind: "image",
              id: imageId,
              dataUrl: result.dataUrl,
              label:
                annotation.comment.trim() || i18n.t("lens:useLensAnnotationSync.visualComment", { value1: annotation.pin }),
            },
          ],
        },
      });
    };

    const unsubscribe = window.api?.lens?.subscribeAnnotationEvents?.(
      (payload: LensAnnotationEventPayload) => {
        if (!matchesSession(payload, workspaceId, lensSessionId)) {
          return;
        }

        if (payload.type === "clear") {
          pendingCaptures.clear();
          for (const taskId of recipients.values()) formerRecipients.add(taskId);
          recipients.clear();
          setAnnotations([]);
          return;
        }
        if (
          payload.type === "remove" &&
          payload.annotation &&
          payload.documentId === payload.annotation.review.page.documentId
        ) {
          pendingCaptures.delete(payload.annotation.id);
          const recipientTaskId = recipients.get(payload.annotation.id);
          if (recipientTaskId) formerRecipients.add(recipientTaskId);
          recipients.delete(payload.annotation.id);
          setAnnotations((current) =>
            current.filter(
              (annotation) => annotation.id !== payload.annotation?.id,
            ),
          );
          return;
        }
        if (
          (payload.type === "add" || payload.type === "update") &&
          payload.annotation &&
          payload.documentId === payload.annotation.review.page.documentId
        ) {
          setAnnotations((current) =>
            mergeAnnotationEntry(
              current.filter(
                (annotation) =>
                  annotation.review.page.documentId === payload.documentId,
              ),
              payload.annotation!,
            ),
          );
          if (payload.type === "add") {
            const taskId = activeTaskIdRef.current;
            if (taskId && !recipients.has(payload.annotation.id)) {
              recipients.set(payload.annotation.id, taskId);
            }
            pendingCaptures.add(payload.annotation.id);
            void captureAnnotationScreenshot(payload.annotation).catch(() => pendingCaptures.delete(payload.annotation!.id));
          }
        }
      },
    );

    return () => {
      cancelled = true;
      pendingCaptures.clear();
      unsubscribe?.();
    };
  }, [hasLensApi, lensSessionId, workspaceId]);

  useEffect(() => {
    if (!workspaceId) {
      return;
    }

    // Only the comments made for a task reach its draft; a comment without
    // a recipient yet (restored from main) is pinned to the active task now.
    const recipients = recipientsRef.current;
    if (activeTaskId) {
      for (const annotation of annotations) {
        if (!recipients.has(annotation.id)) recipients.set(annotation.id, activeTaskId);
      }
    }
    // The active task, and every task a deleted or cleared comment was made
    // for, even while another task is shown.
    const taskIds = new Set(formerRecipientsRef.current);
    formerRecipientsRef.current.clear();
    if (activeTaskId) taskIds.add(activeTaskId);
    for (const taskId of taskIds) {
      const taskAnnotations = annotations.filter((annotation) => recipients.get(annotation.id) === taskId);
      const store = useAppStore.getState();
      const currentDraft = store.promptDraftByTask[taskId];
      const currentAttachments = currentDraft?.attachments ?? [];
      const currentAnnotationIds = new Set(
        taskAnnotations.map((annotation) =>
          getLensCommentImageId({
            workspaceId,
            lensSessionId,
            annotationId: annotation.id,
          }),
        ),
      );
      const retainedAttachments = currentAttachments.filter((attachment) => {
        if (
          attachment.kind !== "image" ||
          !isLensCommentImageAttachment(attachment, workspaceId, lensSessionId)
        ) {
          return true;
        }
        return currentAnnotationIds.has(attachment.id);
      });
      const nextAttachments = upsertLensAnnotationsAttachment({
        attachments: retainedAttachments,
        workspaceId,
        lensSessionId,
        annotations: taskAnnotations,
        sourceMappingConfig,
      });
      if (
        JSON.stringify(currentAttachments) === JSON.stringify(nextAttachments)
      ) {
        continue;
      }
      store.updatePromptDraft({
        taskId,
        patch: {
          attachments: nextAttachments,
        },
      });
    }
  }, [
    activeTaskId,
    annotations,
    lensSessionId,
    sourceMappingConfig,
    workspaceId,
  ]);

  return { annotations, setAnnotations };
}
