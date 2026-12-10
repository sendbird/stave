import { i18n } from "@/i18n";
import type { LensAnnotation } from "@/lib/lens/lens.types";

export interface LensCommentRowName {
  /** Visible row label: the pin and the element tag. */
  label: string;
  /** Comment text for accessible names, with its capture time when repeated. */
  comment: string;
}

/**
 * Names for each comment row. Older drafts can hold two rows with the same
 * number, tag and text; their capture time keeps the accessible names of the
 * select and remove buttons distinct.
 */
export function getLensCommentRowNames(annotations: readonly LensAnnotation[]): LensCommentRowName[] {
  return annotations.map((item) => {
    const label = `${item.pin}. ${item.tagName ?? i18n.t("lens:lensFeedbackTray.area")}`;
    const repeated = annotations.some((other) => other !== item && other.pin === item.pin &&
      other.tagName === item.tagName && other.comment === item.comment);
    return {
      label,
      comment: repeated
        ? i18n.t("lens:lensFeedbackTray.commentAddedAt", { comment: item.comment, time: formatCaptureTime(item.createdAt) })
        : item.comment,
    };
  });
}

function formatCaptureTime(createdAt: string) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime())
    ? createdAt
    : date.toLocaleTimeString(i18n.resolvedLanguage, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
