import { getLensLogLabel } from "@/lib/lens/lens-log-attachment";
import { i18n } from "@/i18n/runtime";
import {
  getLensCommentImageId,
  shouldIncludeImageAttachmentAsProviderContext,
} from "@/lib/lens/lens-annotation-attachment";
import { toDocumentContextPart } from "@/lib/documents/attached-document-context";
import type { Attachment, MessagePart, PromptDraft } from "@/types/chat";

export function getImageAttachmentMimeType(
  attachment: Extract<Attachment, { kind: "image" }>,
) {
  return attachment.mimeType?.trim() || "image/png";
}

/**
 * Visual comment texts, once per attachment id across the batch and the draft.
 * A batched draft keeps its visual comments in the batch item, so they must be
 * read there too or the agent never receives them.
 */
function createLensAnnotationTexts(display: boolean) {
  const seen = new Set<string>();
  return (attachments: readonly Attachment[]): string[] =>
    attachments.flatMap((attachment) => {
      if (attachment.kind !== "lens-annotations" || seen.has(attachment.id)) return [];
      seen.add(attachment.id);
      return [(display ? attachment.displayContent ?? attachment.content : attachment.content).trim()];
    });
}

export function buildPromptDraftContentForSend(draft: PromptDraft): string {
  const lensAnnotationTexts = createLensAnnotationTexts(false);
  const content = [
    ...(draft.promptBatch ?? []).flatMap((item) => [
      item.content.trim(),
      ...lensAnnotationTexts(item.attachments ?? []),
    ]),
    draft.text.trim(),
    ...lensAnnotationTexts(draft.attachments),
  ]
    .filter(Boolean)
    .join("\n\n");
  const hasHtmlComment = draft.attachments.some((item) => item.kind === "inline-render-comment") ||
    draft.promptBatch?.some((entry) => entry.attachments?.some((item) => item.kind === "inline-render-comment"));
  // i18n-ignore: model-facing prompt for an attachment-only send
  return content || (hasHtmlComment ? "Review the attached HTML comments." : "");
}

/**
 * Labels for attachments delivered as retrieved context (Lens log entries and
 * HTML render comments), once per attachment id across the batch and the draft,
 * matching `collectLensLogContext` and `collectInlineRenderCommentContext`.
 */
function createSentContextLabeler() {
  const seen = new Set<string>();
  return (attachments: readonly Attachment[]): string[] =>
    attachments.flatMap((item) => {
      if (item.kind !== "lens-log" && item.kind !== "inline-render-comment") return [];
      if (seen.has(item.id)) return [];
      seen.add(item.id);
      return [item.kind === "lens-log"
        ? `${getLensLogLabel(item)} · ${item.summary}`
        : `${i18n.t("session:inlineRender.commentAttachment")} · ${item.comment}`];
    });
}

export function buildPromptDraftDisplayContentForSend(
  draft: PromptDraft,
): string {
  const labelSentContext = createSentContextLabeler();
  const lensAnnotationTexts = createLensAnnotationTexts(true);
  return [
    ...(draft.promptBatch ?? []).flatMap((item) => [
      item.content.trim(),
      ...lensAnnotationTexts(item.attachments ?? []),
      ...labelSentContext(item.attachments ?? []),
    ]),
    draft.text.trim(),
    ...lensAnnotationTexts(draft.attachments),
    ...labelSentContext(draft.attachments),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function toTaskContextPart(
  attachment: Extract<Attachment, { kind: "task-context" }>,
): MessagePart {
  return {
    type: "task_context",
    taskId: attachment.taskId,
    workspaceId: attachment.workspaceId,
    title: attachment.title,
    scope: attachment.scope,
    ...(attachment.findingIds?.length ? { findingIds: [...attachment.findingIds] } : {}),
  };
}

export function buildPromptDraftDisplayPartsForSend(
  draft: PromptDraft,
): MessagePart[] | undefined {
  const parts: MessagePart[] = [];
  let hasLensAnnotation = false;
  let hasWorkspaceInformationReference = false;
  const labelSentContext = createSentContextLabeler();

  const batchLensAnnotationTexts = createLensAnnotationTexts(true);
  for (const item of draft.promptBatch ?? []) {
    const text = item.content.trim();
    if (text) parts.push({ type: "text", text });
    for (const comment of batchLensAnnotationTexts(item.attachments ?? [])) {
      if (comment) parts.push({ type: "text", text: comment });
    }
    for (const label of labelSentContext(item.attachments ?? [])) {
      parts.push({ type: "text", text: label });
    }
    for (const attachment of item.attachments ?? []) {
      if (attachment.kind === "task-context") {
        parts.push(toTaskContextPart(attachment));
        continue;
      }
      if (attachment.kind === "document-context") {
        parts.push(toDocumentContextPart(attachment));
        continue;
      }
      if (shouldIncludeImageAttachmentAsProviderContext(attachment, true)) {
        parts.push({
          type: "image_context",
          dataUrl: attachment.dataUrl,
          label: attachment.label,
          mimeType: getImageAttachmentMimeType(attachment),
        });
      }
    }
  }

  const draftText = draft.text.trim();
  if (draftText) parts.push({ type: "text", text: draftText });

  for (const label of labelSentContext(draft.attachments)) {
    hasWorkspaceInformationReference = true;
    parts.push({ type: "text", text: label });
  }

  for (const attachment of draft.attachments) {
    if (attachment.kind !== "workspace-information") continue;
    hasWorkspaceInformationReference = true;
    parts.push({
      type: "workspace_information_context",
      reference: attachment.reference,
    });
  }

  for (const attachment of draft.attachments) {
    if (attachment.kind !== "task-context") continue;
    hasWorkspaceInformationReference = true;
    parts.push(toTaskContextPart(attachment));
  }

  for (const attachment of draft.attachments) {
    if (attachment.kind !== "document-context") continue;
    hasWorkspaceInformationReference = true;
    parts.push(toDocumentContextPart(attachment));
  }

  const imageAttachmentsById = new Map(
    draft.attachments
      .filter(
        (attachment): attachment is Extract<Attachment, { kind: "image" }> =>
          attachment.kind === "image",
      )
      .map((attachment) => [attachment.id, attachment]),
  );

  for (const attachment of draft.attachments) {
    if (attachment.kind !== "lens-annotations") continue;
    hasLensAnnotation = true;
    for (const annotation of attachment.annotations ?? []) {
      const lensFeedback = attachment.workspaceId ? { workspaceId: attachment.workspaceId, lensSessionId: attachment.lensSessionId, annotation } : undefined;
      if (annotation.pastedImage) {
        parts.push({
          type: "image_context",
          dataUrl: annotation.pastedImage,
          label: i18n.t("lens:annotations.pastedImageForPin", { pin: annotation.pin }),
          mimeType: "image/jpeg",
        });
      }
      const screenshot = attachment.workspaceId
        ? imageAttachmentsById.get(
            getLensCommentImageId({
              workspaceId: attachment.workspaceId,
              lensSessionId: attachment.lensSessionId,
              annotationId: annotation.id,
            }),
          )
        : null;
      if (screenshot) {
        parts.push({
          type: "image_context",
          dataUrl: screenshot.dataUrl,
          lensFeedback,
          label:
            annotation.comment.trim() || i18n.t("notifications:promptDraftMessageContent.visualComment", { pin: annotation.pin }),
          mimeType: getImageAttachmentMimeType(screenshot),
        });
        continue;
      }
      const comment = annotation.comment.trim();
      parts.push({ type: "text", text: comment, lensFeedback });
    }
  }

  const hasBatchAttachment = (draft.promptBatch ?? []).some(
    (item) => (item.attachments?.length ?? 0) > 0,
  );
  const hasStructuredContent =
    hasLensAnnotation ||
    hasBatchAttachment ||
    hasWorkspaceInformationReference;
  return hasStructuredContent && parts.length > 0 ? parts : undefined;
}
