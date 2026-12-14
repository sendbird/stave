/**
 * Renderer side of "Tidy finished workspaces": one host call per project and
 * one toast with what it did. The host decides what is finished; nothing here
 * derives it again. Also the per-project "Tidy automatically" switch, read
 * once and shared by the sidebar menu and Settings.
 *
 * Used by: `RepositoryWorkspaceSidebar.tsx`, `command-palette-registry.ts`,
 * `WorkspaceCleanupSettings.tsx`.
 */
import { useSyncExternalStore } from "react";
import { i18n, type I18nKey } from "@/i18n";
import { toast } from "@/lib/notifications/toast";
import { WORKSPACE_TIDY_LEFT_REASONS, type WorkspaceTidyLeftReason, type WorkspaceTidyReport } from "@/lib/workspace-cleanup-contract";
import { openWorkspaceCleanup } from "./workspace-cleanup-events";

const LEFT_REASON_KEY = {
  inUse: "workspace:cleanupCenter.tidy.left.inUse",
  needsYou: "workspace:cleanupCenter.tidy.left.needsYou",
  uncommittedChanges: "workspace:cleanupCenter.tidy.left.uncommittedChanges",
  notMerged: "workspace:cleanupCenter.tidy.left.notMerged",
  noWorkOfItsOwn: "workspace:cleanupCenter.tidy.left.noWorkOfItsOwn",
  checkFailed: "workspace:cleanupCenter.tidy.left.checkFailed",
} as const satisfies Record<WorkspaceTidyLeftReason, I18nKey>;

/** The toast for a finished tidy: how many workspaces were archived and left, or that nothing was finished, and what was left by reason. */
export function describeWorkspaceTidyReport(report: WorkspaceTidyReport): { tidied: boolean; title: string; description?: string; left: number } {
  const tidied = report.archived.length > 0;
  const reasons = WORKSPACE_TIDY_LEFT_REASONS.flatMap((reason) => {
    const value = report.left.filter((row) => row.reason === reason).length;
    return value ? [i18n.t(LEFT_REASON_KEY[reason], { value })] : [];
  });
  return {
    tidied,
    title: tidied
      ? i18n.t("workspace:cleanupCenter.tidy.done", { archived: report.archived.length, left: report.left.length })
      : i18n.t("workspace:cleanupCenter.tidy.nothingFinished"),
    ...(reasons.length ? { description: reasons.join(" · ") } : {}),
    left: report.left.length,
  };
}

/** Show the project's finished candidates before removing any checkout. */
export function tidyFinishedWorkspaces(repositoryPath: string) {
  openWorkspaceCleanup({ repositoryPath, mode: "finished" });
}

const NONE: readonly string[] = [];
let automatic: readonly string[] = NONE;
let requested = false;
const listeners = new Set<() => void>();
function publish(next: readonly string[]) {
  automatic = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!requested) {
    requested = true;
    // A failed read is tried again by the next subscriber.
    void Promise.resolve(window.api?.workspaceCleanup?.automaticTidy?.()).then((result) => { if (result) publish(result.repositories); else requested = false; }, () => { requested = false; });
  }
  return () => { listeners.delete(listener); };
}
const snapshot = () => automatic;

/** Paths of the projects that tidy automatically. The array is replaced only when the setting changes. */
export function useAutomaticTidyRepositories(): readonly string[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function setAutomaticTidy(repositoryPath: string, enabled: boolean) {
  if (enabled) openWorkspaceCleanup({ repositoryPath, mode: "automatic" });
  else void saveAutomaticTidy(repositoryPath, false).catch(() => toast.error(i18n.t("workspace:cleanupCenter.tidy.automaticFailed")));
}

export async function saveAutomaticTidy(repositoryPath: string, enabled: boolean, delayHours?: 0 | 24 | 168) {
  const change = window.api?.workspaceCleanup?.automaticTidy;
  if (!change) throw new Error("unavailable"); // i18n-ignore: diagnostic
  publish((await change({ repositoryPath, enabled, delayHours })).repositories);
}
