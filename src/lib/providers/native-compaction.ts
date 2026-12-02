import { i18n } from "@/i18n/runtime";
import type { ProviderId } from "./provider.types";
/** Native compaction operates on one existing provider session, not task history. */
export function isConversationCompactCommand(input: string): boolean {
  return /^\/compact(?:\s|$)/i.test(input.trimStart());
}

export function requireCompactResumeSession(
  input: string,
  sessionId?: string | null,
) {
  if (isConversationCompactCommand(input) && !sessionId?.trim()) {
    throw new Error(
      i18n.t("providers:nativeCompaction.thereIsNoResumableConversationTo"),
    );
  }
}

/**
 * Whether a provider's runtime refuses `/compact` when it has no session to
 * resume. The Claude and Codex runtimes call `requireCompactResumeSession`
 * before sending; the other providers receive the command as typed.
 */
export function compactRequiresResumeSession(providerId: ProviderId): boolean {
  return providerId === "claude-code" || providerId === "codex";
}
