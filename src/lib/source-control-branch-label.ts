import { i18n } from "@/i18n/runtime";
import { isDetachedHead } from "@/lib/detached-head";

export { DETACHED_HEAD_BRANCH, isDetachedHead } from "@/lib/detached-head";

/**
 * Render a stored branch value for display. A detached checkout is persisted as the raw
 * `HEAD` sentinel, which is meaningless to a reader, so surface it as a human label instead.
 */
export function formatBranchLabel(branch?: string | null) {
  const normalized = branch?.trim() ?? "";
  if (!normalized) {
    return "";
  }
  return isDetachedHead(normalized) ? i18n.t("shell:topBarBranchDropdown.detachedHEAD") : normalized;
}
