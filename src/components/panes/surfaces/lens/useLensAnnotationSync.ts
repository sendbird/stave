import { useTranslation } from "@/i18n";
import { i18n } from "@/i18n";
import { useCallback, useEffect, useState } from "react";
import {
  getLensCommentImageId,
  retainLensAnnotationImages,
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
  /**
   * Replace the annotation set. The session-lifecycle effect uses this to
   * clear a previous generation and to seed the set restored from main.
   */
  setAnnotations: (annotations: LensAnnotation[] | null) => void;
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

  // A remounted panel has not read the existing notes yet. Only an
  // authoritative empty list may remove the session's draft attachments.
  const [{ annotations, restored }, setAnnotationState] = useState({
    annotations: [] as LensAnnotation[],
    restored: false,
  });
  const setAnnotations = useCallback((next: LensAnnotation[] | null) => {
    setAnnotationState({ annotations: next ?? [], restored: next !== null });
  }, []);

  useEffect(() => {
    if (!workspaceId || !hasLensApi) {
      return;
    }

    let cancelled = false;
    const pendingCaptures = new Set<string>();

    const captureAnnotationScreenshot = async (annotation: LensAnnotation) => {
      if (!activeTaskId) {
        return;
      }
      const imageId = getLensCommentImageId({
        workspaceId,
        lensSessionId,
        annotationId: annotation.id,
      });
      const storeBeforeCapture = useAppStore.getState();
      const currentDraftBeforeCapture =
        storeBeforeCapture.promptDraftByTask[activeTaskId];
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
      const currentDraft = store.promptDraftByTask[activeTaskId];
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
        taskId: activeTaskId,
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
          setAnnotations([]);
          return;
        }
        if (
          payload.type === "remove" &&
          payload.annotation &&
          payload.documentId === payload.annotation.review.page.documentId
        ) {
          pendingCaptures.delete(payload.annotation.id);
          setAnnotationState((current) => ({
            ...current,
            annotations: current.annotations.filter(
              (annotation) => annotation.id !== payload.annotation?.id,
            ),
          }));
          return;
        }
        if (
          (payload.type === "add" || payload.type === "update") &&
          payload.annotation &&
          payload.documentId === payload.annotation.review.page.documentId
        ) {
          setAnnotationState((current) => ({
            ...current,
            annotations: mergeAnnotationEntry(
              current.annotations.filter(
                (annotation) =>
                  annotation.review.page.documentId === payload.documentId,
              ),
              payload.annotation!,
            ),
          }));
          if (payload.type === "add") {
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
  }, [activeTaskId, hasLensApi, lensSessionId, setAnnotations, workspaceId]);

  useEffect(() => {
    if (!activeTaskId || !workspaceId || (!restored && annotations.length === 0)) {
      return;
    }

    const store = useAppStore.getState();
    const currentDraft = store.promptDraftByTask[activeTaskId];
    const currentAttachments = currentDraft?.attachments ?? [];
    const retainedAttachments = retainLensAnnotationImages({
      attachments: currentAttachments,
      workspaceId,
      lensSessionId,
      annotationIds: annotations.map((annotation) => annotation.id),
      restored,
    });
    const nextAttachments = upsertLensAnnotationsAttachment({
      attachments: retainedAttachments,
      workspaceId,
      lensSessionId,
      annotations,
      sourceMappingConfig,
    });
    if (
      currentAttachments.length === nextAttachments.length &&
      currentAttachments.every((attachment, index) => attachment === nextAttachments[index])
    ) {
      return;
    }
    store.updatePromptDraft({
      taskId: activeTaskId,
      patch: {
        attachments: nextAttachments,
      },
    });
  }, [
    activeTaskId,
    annotations,
    lensSessionId,
    restored,
    sourceMappingConfig,
    workspaceId,
  ]);

  return { setAnnotations };
}
