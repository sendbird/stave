import { i18n } from "@/i18n/runtime";
import { buildProviderOutputTruncationDisplay } from "@/lib/truncation-visibility";
import { formatProviderErrorDisplay } from "@/lib/providers/error-display";

const CLAUDE_WRITE_LOSS_COPY = {
  // i18n-ignore: stored runtime marker
  "Claude transcript and settings writes lost.": "session:systemEvent.claudeWritesLost",
  // i18n-ignore: stored runtime marker
  "Claude settings writes lost.": "session:systemEvent.claudeSettingsLost",
  // i18n-ignore: stored runtime marker
  "Claude transcript writes lost.": "session:systemEvent.claudeTranscriptLost",
} as const;

export function isClaudeWriteLoss(content: string): boolean {
  return Object.hasOwn(CLAUDE_WRITE_LOSS_COPY, content.trim());
}

const SYSTEM_EVENT_COPY = {
  ...CLAUDE_WRITE_LOSS_COPY,
  // i18n-ignore: canonical provider compaction markers; presentation only
  "Compacting conversation context": "session:systemEvent.compacting",
  // i18n-ignore: canonical provider compaction markers; presentation only
  "Context compacted": "session:systemEvent.compacted",
  // i18n-ignore: canonical stored transcript marker; translate only its presentation
  "Generation was stopped locally before completion.": "session:systemEvent.stopped",
  // i18n-ignore: canonical stored transcript marker; translate only its presentation
  "Generation stopped because the task was archived before this turn completed.": "session:systemEvent.archived",
  // i18n-ignore: canonical stored transcript marker; translate only its presentation
  "Managed run stopped from Stave before completion.": "session:systemEvent.managedStopped",
  // i18n-ignore: canonical stored runtime marker; translate only its presentation
  "Auto isn't available for this model; Claude will ask before actions.": "session:systemEvent.claudeAutoUnavailableModel",
  // i18n-ignore: canonical stored runtime marker; translate only its presentation
  "Auto isn't available right now; Claude will ask before actions.": "session:systemEvent.claudeAutoUnavailable",
} as const;

export function formatSystemEventDisplay(content: string): string {
  const normalized = content.trim().replace(/…$/, "");
  const key = Object.hasOwn(SYSTEM_EVENT_COPY, normalized)
    ? SYSTEM_EVENT_COPY[normalized as keyof typeof SYSTEM_EVENT_COPY]
    : undefined;
  // i18n-ignore: canonical runtime markers; never rewrite the stored transcript
  if (normalized === "Sending request to model") return i18n.t("session:systemEvent.sending");
  // i18n-ignore: canonical runtime marker
  if (normalized === "Checkpoint captured before Codex turn.") return i18n.t("session:systemEvent.checkpoint");
  // i18n-ignore: canonical runtime mode identifiers, not provider-generated prose
  const permissionMode = normalized.match(/^Claude permission mode changed from (default|acceptEdits|bypassPermissions|plan|dontAsk|auto) to (default|acceptEdits|bypassPermissions|plan|dontAsk|auto)\.$/);
  if (permissionMode) return i18n.t("session:systemEvent.claudePermissionModeChanged", { previous: permissionMode[1], mode: permissionMode[2] });
  // i18n-ignore: canonical runtime wrapper around provider-generated progress
  const progress = normalized.match(/^Subagent progress: (.+)$/s);
  if (progress) return i18n.t("session:systemEvent.subagentProgress", { summary: progress[1] });
  // i18n-ignore: canonical runtime plugin notices
  const plugin = normalized.match(/^Plugin (installed|install failed): (.+)$/s);
  if (plugin) {
    if (plugin[1] === "installed") return i18n.t("session:systemEvent.pluginInstalled", { name: plugin[2] });
    const split = plugin[2]!.indexOf(" — ");
    return split < 0
      ? i18n.t("session:systemEvent.pluginFailed", { name: plugin[2] })
      : i18n.t("session:systemEvent.pluginFailedReason", { name: plugin[2]!.slice(0, split), error: plugin[2]!.slice(split + 3) });
  }
  return key ? i18n.t(key) : formatProviderErrorDisplay(buildProviderOutputTruncationDisplay(content));
}
