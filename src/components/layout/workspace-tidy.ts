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
import { notifyWorkspaceCleanupChanged, openWorkspaceCleanup } from "./workspace-cleanup-events";

const LEFT_REASON_KEY = {
  inUse: "workspace:cleanupCenter.tidy.left.inUse",
  needsYou: "workspace:cleanupCenter.tidy.left.needsYou",
  uncommittedChanges: "workspace:cleanupCenter.tidy.left.uncommittedChanges",
  notMerged: "workspace:cleanupCenter.tidy.left.notMerged",
  noWorkOfItsOwn: "workspace:cleanupCenter.tidy.left.noWorkOfItsOwn",
  checkFailed: "workspace:cleanupCenter.tidy.left.checkFailed",
} as const satisfies Record<WorkspaceTidyLeftReason, I18nKey>;

/** The toast for a finished tidy: the three counts, or that nothing was finished, what was left by reason, and branches that stayed. */
export function describeWorkspaceTidyReport(report: WorkspaceTidyReport): { tidied: boolean; title: string; description?: string; left: number } {
  const tidied = report.archived.length + report.deletedBranches.length > 0;
  const reasons = WORKSPACE_TIDY_LEFT_REASONS.flatMap((reason) => {
    const value = report.left.filter((row) => row.reason === reason).length;
    return value ? [i18n.t(LEFT_REASON_KEY[reason], { value })] : [];
  });
  // An archived workspace whose local branch Git would not delete: the branch is still there.
  const branchesKept = report.archived.filter((row) => row.branchKept).length;
  if (branchesKept) reasons.push(i18n.t("workspace:cleanupCenter.tidy.branchKept", { value: branchesKept }));
  // An archived workspace whose ignored files were copied keeps its branch, so that restoring brings them back.
  const filesKept = report.archived.filter((row) => row.filesKept).length;
  if (filesKept) reasons.push(i18n.t("workspace:cleanupCenter.tidy.filesKept", { value: filesKept }));
  return {
    tidied,
    title: tidied
      ? i18n.t("workspace:cleanupCenter.tidy.done", { archived: report.archived.length, branches: report.deletedBranches.length, left: report.left.length })
      : i18n.t("workspace:cleanupCenter.tidy.nothingFinished"),
    ...(reasons.length ? { description: reasons.join(" · ") } : {}),
    left: report.left.length,
  };
}

const tidying = new Set<string>();
/** Tidies one project without asking. A second request for a project already being tidied is ignored. */
export async function tidyFinishedWorkspaces(repositoryPath: string) {
  if (tidying.has(repositoryPath)) return;
  tidying.add(repositoryPath);
  const progress = toast.loading(i18n.t("workspace:cleanupCenter.tidy.running"));
  try {
    const tidy = window.api?.workspaceCleanup?.tidy;
    if (!tidy) throw new Error("unavailable"); // i18n-ignore: diagnostic
    const report = await tidy({ repositoryPath });
    const summary = describeWorkspaceTidyReport(report);
    if (summary.tidied) {
      // The host broadcast each removal; this covers a mirror that missed one.
      try { await (await import("@/store/workspace-cleanup-sync")).refreshWorkspaceCleanupRegistry(); }
      catch (error) { console.warn("[workspace-cleanup] registry refresh failed", error); }
      notifyWorkspaceCleanupChanged();
    }
    toast.dismiss(progress);
    (summary.tidied ? toast.success : toast.info)(summary.title, {
      description: summary.description,
      duration: 12_000,
      ...(summary.left ? { action: { label: i18n.t("workspace:cleanupCenter.tidy.seeWhy"), onClick: () => openWorkspaceCleanup() } } : {}),
    });
  } catch {
    toast.dismiss(progress);
    toast.error(i18n.t("workspace:cleanupCenter.tidy.failed"));
  } finally { tidying.delete(repositoryPath); }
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

/** Turns "Tidy automatically" on or off for one project; the host stores it. */
export async function setAutomaticTidy(repositoryPath: string, enabled: boolean) {
  try {
    const change = window.api?.workspaceCleanup?.automaticTidy;
    if (!change) throw new Error("unavailable"); // i18n-ignore: diagnostic
    publish((await change({ repositoryPath, enabled })).repositories);
  } catch { toast.error(i18n.t("workspace:cleanupCenter.tidy.automaticFailed")); }
}
