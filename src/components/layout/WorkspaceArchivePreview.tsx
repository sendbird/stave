import { FolderMinus, ShieldCheck } from "lucide-react";
import { Banner } from "@/components/aui/components/Banner";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import { useTranslation } from "@/i18n";
import type { WorkspaceCleanupRow } from "@/lib/workspace-cleanup-contract";
import { useAppStore } from "@/store/app.store";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { cleanupStyles as styles } from "./workspace-cleanup-center.styles";
import { workspaceCleanupReasonText } from "./workspace-cleanup-reasons";

export const cleanupRowKey = (row: Pick<WorkspaceCleanupRow, "repositoryPath" | "id">) => `${row.repositoryPath}\n${row.id}`;

/** A refreshed selection must never silently shrink a batch the user is confirming. */
export function useArchiveWarning(preview: WorkspaceCleanupRow[] | null, rows?: WorkspaceCleanupRow[]) {
  const details = useBridgeAgentRunsStore(state => preview ? state.details : null);
  if (!preview || !details) return null;
  const current = new Map(rows?.map(row => [cleanupRowKey(row), row]));
  const running = new Map(Object.values(details)
    .filter(({ agentRun, stages }) => agentRun.state === "running" && stages.some(stage => stage.status === "running"))
    .map(({ agentRun }) => [cleanupRowKey({ id: agentRun.workspaceId, repositoryPath: agentRun.repositoryPath }), agentRun]));
  for (const original of preview) {
    const key = cleanupRowKey(original);
    const next = current.get(key);
    if (!next || next.archived || next.branchOnly || original.path !== next.path || original.branch !== next.branch ||
        Boolean(original.linkedWorktree) !== Boolean(next.linkedWorktree)) {
      return { name: original.name, reason: "ownershipChanged" };
    }
    if (original.checkoutTip && original.checkoutTip !== next.checkoutTip) return { name: original.name, reason: "checkoutTipChanged" };
    const run = running.get(key);
    if (run) return { name: original.name, reason: "runningRun", run };
    const added = next.blockers.filter(reason => !original.blockers.includes(reason));
    if (added.length) return { name: original.name, reason: added.join(",") };
    if (next.blockers.includes("changedFiles") && !next.canSaveChanges) return { name: original.name, reason: "changedFiles" };
  }
  return null;
}

export function WorkspaceArchivePreview({ rows, warning, close }: {
  rows: WorkspaceCleanupRow[];
  warning: ReturnType<typeof useArchiveWarning>;
  close: () => void;
}) {
  const { t } = useTranslation(["workspace", "bridge"]);
  const run = warning?.run;
  return <>
    <div className={sx(styles.archiveDetail)} data-cleanup-keeps="">
      <ShieldCheck aria-hidden className={sx(styles.archiveIcon)} />
      <span>{t("cleanupCenter.archiveKeeps")}</span>
    </div>
    {rows.some(row => !row.linkedWorktree) && <div className={sx(styles.archiveDetail)} data-cleanup-removes="">
      <FolderMinus aria-hidden className={sx(styles.archiveIcon)} />
      <span>{t("cleanupCenter.archiveRemoves")}</span>
    </div>}
    {warning && <Banner tone="warning" role="alert" title={t("cleanupCenter.archiveChanged", { name: warning.name })}
      action={run && <Button size="sm" variant="secondary" onClick={() => {
        close();
        void useAppStore.getState().focusTaskAttention({
          repositoryPath: run.repositoryPath, workspaceId: run.workspaceId, taskId: run.leadTaskId,
          target: { kind: "run", agentRunId: run.id },
        });
      }}>{t("bridge:bridgeTaskControlPanel.openTask")}</Button>}>
      {workspaceCleanupReasonText(warning.reason)}
    </Banner>}
  </>;
}
