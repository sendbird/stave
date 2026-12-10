import { i18n, useTranslation } from "@/i18n";
import { useCallback, useEffect } from "react";
import { toast } from "@/components/ui";
import {
  getLensCommentImageId,
  getLensBatchedAnnotations,
  isLensDraftPinTaken,
  isTargetLensAnnotationsAttachment,
  replaceLensDraftAnnotations,
} from "@/lib/lens/lens-annotation-attachment";
import { LENS_CAPTURE_LIMITS } from "@/lib/lens/lens-annotation-schema";
import { matchesSession, mergeAnnotationEntry } from "@/lib/lens/lens-log-format";
import type { LensAnnotation, LensSourceMappingConfig } from "@/lib/lens/lens.types";
import { useAppStore } from "@/store/app.store";
import { getWorkspaceSessionForState } from "@/store/workspace-runtime-state";

function isSameAnnotation(left: LensAnnotation, right: LensAnnotation) {
  return left.id === right.id && left.review.page.documentId === right.review.page.documentId;
}

/** A pending capture belongs to the draft, even if its initiating panel unmounts. */
export async function captureLensDraftAnnotation({
  workspaceId, lensSessionId, taskId, annotation,
}: {
  workspaceId: string; lensSessionId: string; taskId: string; annotation: LensAnnotation;
}) {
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
  if (!result?.ok || !result.dataUrl || result.documentId !== annotation.review.page.documentId) return;

  const store = useAppStore.getState();
  if ((store.taskWorkspaceIdById[taskId] ?? store.activeWorkspaceId) !== workspaceId) return;
  const session = getWorkspaceSessionForState({ state: store, workspaceId });
  const attachments = session?.promptDraftByTask[taskId]?.attachments ?? [];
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
    const nextAttachments = replaceLensDraftAnnotations({
      attachments: currentAttachments,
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

  useEffect(() => {
    updateOwnedAnnotations((owned) => owned);
  }, [updateOwnedAnnotations]);

  useEffect(() => {
    if (!workspaceId || !hasLensApi) return;

    const unsubscribe = window.api?.lens?.subscribeAnnotationEvents?.((payload) => {
      if (!matchesSession(payload, workspaceId, lensSessionId)) return;
      // A document change clears its live pins. Drafts keep their captured evidence.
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
      const rejectLivePin = (message: string) => {
        toast.error(message);
        void window.api?.lens?.removeAnnotation?.({
          workspaceId, lensSessionId, annotationId: annotation.id,
          documentId: annotation.review.page.documentId,
        }).catch(() => undefined);
      };
      const batched = getLensBatchedAnnotations(store.promptDraftByTask[taskId], { workspaceId, lensSessionId });
      // Already queued to send with this draft; adding it again would show it twice.
      if (batched.some((entry) => isSameAnnotation(entry, annotation))) return;
      const isKnown = current.some((entry) => isSameAnnotation(entry, annotation));
      if (current.length >= LENS_CAPTURE_LIMITS.annotations && !isKnown) {
        rejectLivePin(i18n.t("lens:useLensAnnotationSync.draftCommentLimit", { limit: LENS_CAPTURE_LIMITS.annotations }));
        return;
      }
      // A draft names each comment by its pin; never show one number twice.
      if (!isKnown && isLensDraftPinTaken([...current, ...batched], annotation)) {
        rejectLivePin(i18n.t("lens:useLensAnnotationSync.draftCommentNumberInUse", { pin: annotation.pin }));
        return;
      }
      updateDraft(taskId, mergeAnnotationEntry(current, annotation));
      void captureLensDraftAnnotation({ workspaceId, lensSessionId, taskId, annotation }).catch(() => undefined);
    });

    return unsubscribe;
  }, [hasLensApi, lensSessionId, updateDraft, updateOwnedAnnotations, workspaceId]);
}
