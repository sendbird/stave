import { i18n, useTranslation } from "@/i18n";
import { useCallback, useEffect } from "react";
import {
  getLensCommentImageId,
  isTargetLensAnnotationsAttachment,
  retainLensAnnotationImages,
  upsertLensAnnotationsAttachment,
} from "@/lib/lens/lens-annotation-attachment";
import { matchesSession, mergeAnnotationEntry } from "@/lib/lens/lens-log-format";
import type { LensAnnotation, LensSourceMappingConfig } from "@/lib/lens/lens.types";
import { useAppStore } from "@/store/app.store";

function isSameAnnotation(left: LensAnnotation, right: LensAnnotation) {
  return left.id === right.id && left.review.page.documentId === right.review.page.documentId;
}

/** Draft membership owns a comment after its add event, across task switches and panel remounts. */
export function useLensAnnotationSync({
  workspaceId,
  lensSessionId,
  hasLensApi,
  sourceMappingConfig,
}: {
  workspaceId: string;
  lensSessionId: string;
  hasLensApi: boolean;
  sourceMappingConfig: LensSourceMappingConfig;
}) {
  useTranslation();

  const updateDraft = useCallback((taskId: string, annotations: LensAnnotation[]) => {
    const store = useAppStore.getState();
    if (store.activeWorkspaceId !== workspaceId) return;
    const currentAttachments = store.promptDraftByTask[taskId]?.attachments ?? [];
    const retainedAttachments = retainLensAnnotationImages({
      attachments: currentAttachments,
      workspaceId,
      lensSessionId,
      annotationIds: annotations.map((annotation) => annotation.id),
      restored: true,
    });
    const nextAttachments = upsertLensAnnotationsAttachment({
      attachments: retainedAttachments,
      workspaceId,
      lensSessionId,
      annotations,
      sourceMappingConfig,
    });
    if (
      currentAttachments.length !== nextAttachments.length ||
      currentAttachments.some((attachment, index) => attachment !== nextAttachments[index])
    ) {
      store.updatePromptDraft({ taskId, patch: { attachments: nextAttachments } });
    }
  }, [lensSessionId, sourceMappingConfig, workspaceId]);

  const updateOwnedAnnotations = useCallback((
    update: (owned: LensAnnotation[]) => LensAnnotation[] | undefined,
  ) => {
    const store = useAppStore.getState();
    if (store.activeWorkspaceId !== workspaceId) return;
    for (const [taskId, draft] of Object.entries(store.promptDraftByTask)) {
      const owned = draft.attachments.find((item) =>
        isTargetLensAnnotationsAttachment(item, { workspaceId, lensSessionId }),
      )?.annotations;
      if (!owned) continue;
      const next = update(owned);
      if (next) updateDraft(taskId, next);
    }
  }, [lensSessionId, updateDraft, workspaceId]);

  const restoreAnnotations = useCallback((annotations: LensAnnotation[]) => {
    updateOwnedAnnotations((owned) =>
      annotations.filter((annotation) => owned.some((entry) => isSameAnnotation(entry, annotation))),
    );
  }, [updateOwnedAnnotations]);

  useEffect(() => {
    updateOwnedAnnotations((owned) => owned);
  }, [updateOwnedAnnotations]);

  useEffect(() => {
    if (!workspaceId || !hasLensApi) return;

    let cancelled = false;
    const captureAnnotationScreenshot = async (taskId: string, annotation: LensAnnotation) => {
      const imageId = getLensCommentImageId({ workspaceId, lensSessionId, annotationId: annotation.id });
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
      if (cancelled || !result?.ok || !result.dataUrl ||
        result.documentId !== annotation.review.page.documentId) return;

      const store = useAppStore.getState();
      if (store.activeWorkspaceId !== workspaceId) return;
      const attachments = store.promptDraftByTask[taskId]?.attachments ?? [];
      const owned = attachments.find((item) =>
        isTargetLensAnnotationsAttachment(item, { workspaceId, lensSessionId }),
      )?.annotations;
      if (!owned?.some((entry) => isSameAnnotation(entry, annotation)) ||
        attachments.some((item) => item.kind === "image" && item.id === imageId)) return;

      store.updatePromptDraft({
        taskId,
        patch: {
          attachments: [...attachments, {
            kind: "image",
            id: imageId,
            dataUrl: result.dataUrl,
            label: annotation.comment.trim() ||
              i18n.t("lens:useLensAnnotationSync.visualComment", { value1: annotation.pin }),
          }],
        },
      });
    };

    const unsubscribe = window.api?.lens?.subscribeAnnotationEvents?.((payload) => {
      if (!matchesSession(payload, workspaceId, lensSessionId)) return;
      if (payload.type === "clear") {
        updateOwnedAnnotations(() => []);
        return;
      }

      const annotation = payload.annotation;
      if (!annotation || payload.documentId !== annotation.review.page.documentId) return;
      if (payload.type === "remove" || payload.type === "update") {
        updateOwnedAnnotations((owned) => {
          if (!owned.some((entry) => isSameAnnotation(entry, annotation))) return;
          return payload.type === "remove"
            ? owned.filter((entry) => !isSameAnnotation(entry, annotation))
            : mergeAnnotationEntry(owned, annotation);
        });
        return;
      }
      if (payload.type !== "add") return;

      const store = useAppStore.getState();
      if (store.activeWorkspaceId !== workspaceId || !store.openTaskTabIds.includes(store.activeTaskId)) return;
      const taskId = store.activeTaskId;
      const current = store.promptDraftByTask[taskId]?.attachments.find((item) =>
        isTargetLensAnnotationsAttachment(item, { workspaceId, lensSessionId }),
      )?.annotations ?? [];
      updateDraft(taskId, mergeAnnotationEntry(current, annotation));
      void captureAnnotationScreenshot(taskId, annotation).catch(() => undefined);
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [hasLensApi, lensSessionId, updateDraft, updateOwnedAnnotations, workspaceId]);

  return restoreAnnotations;
}
