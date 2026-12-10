import { i18n } from "@/i18n/runtime";
import type { Attachment } from "@/types/chat";
import {
  DEFAULT_LENS_SESSION_ID,
  type LensAnnotation,
  type LensSourceMappingConfig,
} from "@/lib/lens/lens.types";
import {
  formatAnnotationsDisplayForChat,
  formatAnnotationsForChat,
  resolveLensAnnotationReview,
} from "@/lib/lens/lens-element-message";
import { LENS_CAPTURE_LIMITS } from "@/lib/lens/lens-annotation-schema";

export const LENS_COMMENT_IMAGE_ID_PREFIX = "lens-comment-image:";

function buildLensAnnotationsAttachmentId(args: {
  workspaceId: string;
  lensSessionId?: string;
}) {
  return `lens-annotations:${args.workspaceId}${
    args.lensSessionId ? `:${args.lensSessionId}` : ""
  }`;
}

export function getLensCommentImageId(args: {
  workspaceId: string;
  lensSessionId?: string;
  annotationId: string;
}) {
  const sessionSegment = args.lensSessionId
    ? `${args.lensSessionId}:`
    : "";
  return `${LENS_COMMENT_IMAGE_ID_PREFIX}${args.workspaceId}:${sessionSegment}${args.annotationId}`;
}

export function isLensCommentImageAttachment(
  attachment: Attachment,
  workspaceId: string,
  lensSessionId?: string,
) {
  if (attachment.kind !== "image") {
    return false;
  }
  const workspacePrefix = `${LENS_COMMENT_IMAGE_ID_PREFIX}${workspaceId}:`;
  if (!lensSessionId) {
    return attachment.id.startsWith(workspacePrefix);
  }
  const sessionPrefix = `${workspacePrefix}${lensSessionId}:`;
  if (attachment.id.startsWith(sessionPrefix)) {
    return true;
  }
  const suffix = attachment.id.slice(workspacePrefix.length);
  return (
    lensSessionId === DEFAULT_LENS_SESSION_ID &&
    attachment.id.startsWith(workspacePrefix) &&
    !suffix.includes(":")
  );
}

export function isAnyLensCommentImageAttachment(attachment: Attachment) {
  return (
    attachment.kind === "image" &&
    attachment.id.startsWith(LENS_COMMENT_IMAGE_ID_PREFIX)
  );
}

export function removeLensCommentImageAttachments(args: {
  attachments: readonly Attachment[];
  workspaceId: string;
  lensSessionId?: string;
  annotationIds: readonly string[];
}): Attachment[] {
  const imageIds = new Set(
    args.annotationIds.map((annotationId) =>
      getLensCommentImageId({
        workspaceId: args.workspaceId,
        lensSessionId: args.lensSessionId,
        annotationId,
      }),
    ),
  );
  return args.attachments.filter(
    (attachment) =>
      attachment.kind !== "image" || !imageIds.has(attachment.id),
  );
}

/** Drop orphaned captures when the draft has an authoritative list of comments. */
export function retainLensAnnotationImages(args: {
  attachments: readonly Attachment[];
  workspaceId: string;
  lensSessionId: string;
  annotationIds: readonly string[];
  restored: boolean;
}): readonly Attachment[] {
  if (!args.restored) return args.attachments;
  const { workspaceId, lensSessionId } = args;
  const imageIds = new Set<string>();
  for (const annotationId of args.annotationIds) {
    imageIds.add(getLensCommentImageId({ workspaceId, lensSessionId, annotationId }));
    if (lensSessionId === DEFAULT_LENS_SESSION_ID) {
      imageIds.add(getLensCommentImageId({ workspaceId, annotationId }));
    }
  }
  return args.attachments.filter((attachment) =>
    attachment.kind !== "image" ||
    !isLensCommentImageAttachment(attachment, workspaceId, lensSessionId) ||
    imageIds.has(attachment.id),
  );
}

export function shouldIncludeImageAttachmentAsProviderContext(
  attachment: Attachment,
  includeLensCommentImages: boolean,
): attachment is Extract<Attachment, { kind: "image" }> {
  return (
    attachment.kind === "image" &&
    (includeLensCommentImages || !isAnyLensCommentImageAttachment(attachment))
  );
}

export function buildLensAnnotationsAttachment(args: {
  id?: string;
  workspaceId: string;
  lensSessionId?: string;
  annotations: readonly LensAnnotation[];
  sourceMappingConfig: LensSourceMappingConfig;
}): Extract<Attachment, { kind: "lens-annotations" }> {
  const annotations = [...args.annotations].sort(
    (left, right) => left.pin - right.pin,
  );
  return {
    kind: "lens-annotations",
    id: args.id ?? buildLensAnnotationsAttachmentId(args),
    workspaceId: args.workspaceId,
    ...(args.lensSessionId ? { lensSessionId: args.lensSessionId } : {}),
    label: i18n.t("lens:annotations.title"),
    count: annotations.length,
    summary: annotations
      .map((annotation) => {
        const feedback = resolveLensAnnotationReview(annotation).feedback;
        return `${annotation.pin}. [${feedback.intent}/${feedback.priority}] ${feedback.comment.trim()}`;
      })
      .filter(Boolean)
      .join(" · "),
    content: formatAnnotationsForChat(annotations, args.sourceMappingConfig),
    displayContent: formatAnnotationsDisplayForChat(annotations),
    annotations,
  };
}

export function isTargetLensAnnotationsAttachment(
  attachment: Attachment,
  args: {
    workspaceId: string;
    lensSessionId?: string;
  },
): attachment is Extract<Attachment, { kind: "lens-annotations" }> {
  const targetSessionId = args.lensSessionId ?? DEFAULT_LENS_SESSION_ID;
  return (
    attachment.kind === "lens-annotations" &&
    (attachment.workspaceId === args.workspaceId ||
      attachment.id === `lens-annotations:${args.workspaceId}`) &&
    (attachment.lensSessionId ?? DEFAULT_LENS_SESSION_ID) === targetSessionId
  );
}

type LensPinDraft = {
  attachments: readonly Attachment[];
  promptBatch?: readonly { attachments?: readonly Attachment[] }[];
};

/**
 * Comments of one Lens session that a draft already queued in its prompt
 * batch. They are sent with the draft, so their pins stay taken.
 */
export function getLensBatchedAnnotations(
  draft: LensPinDraft | undefined,
  target: { workspaceId: string; lensSessionId?: string },
): LensAnnotation[] {
  return (draft?.promptBatch ?? []).flatMap((item) =>
    (item.attachments ?? []).flatMap((attachment) =>
      isTargetLensAnnotationsAttachment(attachment, target) ? attachment.annotations ?? [] : []));
}

/**
 * Highest pin any task draft holds for one Lens session, its prompt batch
 * included. Annotation mode seeds the page with it so a draft that spans
 * documents or an app restart keeps unique numbers.
 */
export function getLensDraftPinFloor(
  drafts: Readonly<Record<string, LensPinDraft | undefined>>,
  target: { workspaceId: string; lensSessionId?: string },
): number {
  let floor = 0;
  for (const draft of Object.values(drafts)) {
    const annotations = [
      ...(draft?.attachments ?? []).flatMap((attachment) =>
        isTargetLensAnnotationsAttachment(attachment, target) ? attachment.annotations ?? [] : []),
      ...getLensBatchedAnnotations(draft, target),
    ];
    for (const annotation of annotations) {
      if (Number.isFinite(annotation.pin)) floor = Math.max(floor, Math.floor(annotation.pin));
    }
  }
  return Math.min(floor, LENS_CAPTURE_LIMITS.pin);
}

/**
 * True when a new comment would reuse a number the draft already shows. The
 * session counter prevents this; the check covers drafts saved by older
 * builds and a main process restarted without them.
 */
export function isLensDraftPinTaken(
  draft: readonly LensAnnotation[],
  annotation: LensAnnotation,
): boolean {
  return draft.some((entry) =>
    entry.pin === annotation.pin &&
    !(entry.id === annotation.id &&
      entry.review.page.documentId === annotation.review.page.documentId),
  );
}

function preserveExistingAnnotationFeedback(args: {
  existing?: Extract<Attachment, { kind: "lens-annotations" }>;
  annotations: readonly LensAnnotation[];
}): LensAnnotation[] {
  const existingById = new Map(
    (args.existing?.annotations ?? []).map((annotation) => [
      annotation.id,
      annotation,
    ]),
  );

  return args.annotations.map((annotation) => {
    const existing = existingById.get(annotation.id);
    if (!existing) {
      return annotation;
    }
    const review = resolveLensAnnotationReview(annotation);
    const existingReview = resolveLensAnnotationReview(existing);
    if (review.page.documentId !== existingReview.page.documentId) {
      return annotation;
    }
    return {
      ...annotation,
      comment: existingReview.feedback.comment,
      review: {
        ...review,
        feedback: existingReview.feedback,
      },
    };
  });
}

export function upsertLensAnnotationsAttachment(args: {
  attachments: readonly Attachment[];
  workspaceId: string;
  lensSessionId?: string;
  annotations: readonly LensAnnotation[];
  sourceMappingConfig: LensSourceMappingConfig;
}) {
  const existingIndex = args.attachments.findIndex((attachment) =>
    isTargetLensAnnotationsAttachment(attachment, args),
  );
  const existing = args.attachments[existingIndex];
  const existingAttachment = existing?.kind === "lens-annotations" ? existing : undefined;
  const nextAttachments: Attachment[] = args.attachments.filter(
    (attachment) => !isTargetLensAnnotationsAttachment(attachment, args),
  );
  if (args.annotations.length === 0) {
    return nextAttachments;
  }
  const annotations = preserveExistingAnnotationFeedback({
    existing: existingAttachment,
    annotations: args.annotations,
  });
  const next = buildLensAnnotationsAttachment({
    id: existingAttachment?.id,
    workspaceId: args.workspaceId,
    lensSessionId: args.lensSessionId,
    annotations,
    sourceMappingConfig: args.sourceMappingConfig,
  });
  if (!existingAttachment) return [...nextAttachments, next];
  // Preserve order and identity of equivalent entries so callers can compare
  // the draft without serializing image attachments.
  nextAttachments.splice(existingIndex, 0,
    JSON.stringify(existingAttachment) === JSON.stringify(next) ? existingAttachment : next,
  );
  return nextAttachments;
}

export function replaceLensDraftAnnotations(
  args: Parameters<typeof upsertLensAnnotationsAttachment>[0] & { lensSessionId: string },
) {
  return upsertLensAnnotationsAttachment({
    ...args,
    attachments: retainLensAnnotationImages({
      ...args,
      annotationIds: args.annotations.map((annotation) => annotation.id),
      restored: true,
    }),
  });
}

interface LensAnnotationRemovalTarget {
  workspaceId: string;
  lensSessionId?: string;
  annotationId: string;
  documentId: string;
}

/** Sending one draft removes only the pins that draft owns. */
export function resolveLensAnnotationRemovalTargets(args: {
  attachments: readonly Attachment[];
  fallbackWorkspaceId?: string;
}): LensAnnotationRemovalTarget[] {
  return args.attachments.flatMap((attachment) => {
    if (attachment.kind !== "lens-annotations") return [];
    const workspaceId = attachment.workspaceId ?? args.fallbackWorkspaceId;
    if (!workspaceId) return [];
    return (attachment.annotations ?? []).map((annotation) => ({
      workspaceId,
      lensSessionId: attachment.lensSessionId,
      annotationId: annotation.id,
      documentId: resolveLensAnnotationReview(annotation).page.documentId,
    }));
  });
}
