import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/aui/components/Button";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { sx } from "@/components/aui/utils/stylex";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WorkspaceArchivePreview, cleanupRowKey, useArchiveWarning } from "@/components/layout/WorkspaceArchivePreview";
import { cleanupStyles as styles } from "@/components/layout/workspace-cleanup-center.styles";
import { workspaceCleanupReasonText } from "@/components/layout/workspace-cleanup-reasons";
import { openWorkspaceCleanup } from "@/components/layout/workspace-cleanup-events";
import { useTranslation } from "@/i18n";
import { runWorkspaceCleanupAction } from "@/lib/workspace-cleanup-activity";
import type { WorkspaceCleanupRow } from "@/lib/workspace-cleanup-contract";

export const eligible = (row: WorkspaceCleanupRow) =>
  !row.archived && !row.branchOnly && !row.linkedWorktree && Boolean(row.taskHead) && !row.blockers.length;

export function TaskArchiveDialog({ taskId, close }: { taskId: string; close: () => void }) {
  const { t } = useTranslation("workspace");
  const api = window.api!.workspaceCleanup!;
  const [rows, setRows] = useState<WorkspaceCleanupRow[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [results, setResults] = useState(() => new Map<string, string>());
  const targets = rows.filter(row => eligible(row) && selected.includes(cleanupRowKey(row)));
  const warning = useArchiveWarning(targets, rows);
  const load = useCallback(async (initial: boolean) => {
    setBusy(true);
    setError(false);
    try {
      const snapshot = await api.list({ taskId });
      setRows(snapshot.rows);
      setSelected(initial ? snapshot.rows.filter(eligible).map(cleanupRowKey) : []);
    } catch { setError(true); }
    finally { setBusy(false); }
  }, [api, taskId]);
  useEffect(() => { void load(true); }, [load]);

  async function archive() {
    setBusy(true);
    const report = new Map(results);
    for (const row of targets) {
      const key = cleanupRowKey(row);
      try {
        const result = await runWorkspaceCleanupAction(api, {
          action: "archive", taskId, workspaceId: row.id, repositoryPath: row.repositoryPath,
          confirmedCheckout: { path: row.path, branch: row.branch, linked: false }, confirmedTaskHead: row.taskHead,
        });
        const status = result.ok ? t("wrapUp.done") : "";
        const reason = result.reason ? workspaceCleanupReasonText(result.reason) : "";
        report.set(key, [status, reason].filter(Boolean).join(" · ") || t("cleanupCenter.reasonUnknown"));
      } catch { report.set(key, t("cleanupCenter.reasonUnknown")); }
    }
    setResults(report);
    await load(false);
  }

  return <Dialog open onOpenChange={next => { if (!next && !busy) close(); }}>
    <DialogContent showCloseButton={false}>
      <DialogHeader><DialogTitle>{t("wrapUp.title")}</DialogTitle>
        <DialogDescription>{t("wrapUp.description")}</DialogDescription>
      </DialogHeader>
      {busy && <p role="status">{t("wrapUp.busy")}</p>}
      {error && <p role="alert">{t("wrapUp.error")}</p>}
      {!busy && !error && !rows.length && <p>{t("wrapUp.empty")}</p>}
      {rows.length > 0 && <div className={sx(styles.confirmList)}>
        {rows.map(row => {
          const key = cleanupRowKey(row);
          const checked = selected.includes(key);
          return <div key={key} className={sx(styles.row)}>
            <Checkbox controlOnly xstyle={styles.checkbox} aria-label={t("cleanupDialog.row.select", { name: row.name })}
              disabled={!eligible(row) || busy || error} checked={checked}
              onCheckedChange={() => setSelected(keys => checked ? keys.filter(id => id !== key) : [...keys, key])} />
            <div className={sx(styles.identity)}>
              <strong className={sx(styles.status)}>{row.name}</strong>
              <span className={sx(styles.muted)}>{row.branch}</span>
              <span className={sx(styles.muted)}>{row.path}</span>
              {row.archived && !results.has(key) && <span className={sx(styles.status)}>{t("cleanupCenter.archived")}</span>}
              {results.has(key) && <span className={sx(styles.status)}>{results.get(key)}</span>}
              {(!row.archived || row.leftoverFiles) && row.blockers.map(code =>
                <span key={code} className={sx(styles.status)}>{workspaceCleanupReasonText(code)}</span>)}
            </div>
          </div>;
        })}
      </div>}
      {targets.length > 0 && !error && <WorkspaceArchivePreview rows={targets} warning={warning} close={close} />}
      <div className={sx(styles.actions)}>
        {results.size > 0 && <Button size="sm" variant="quiet" disabled={busy} onClick={() => { close(); openWorkspaceCleanup(); }}>{t("cleanupCenter.title")}</Button>}
        <Button size="sm" variant="quiet" disabled={busy} onClick={close}>{t("wrapUp.close")}</Button>
        {error ? <Button size="sm" onClick={() => void load(false)}>{t("wrapUp.retry")}</Button>
          : targets.length > 0 && <Button size="sm" disabled={busy || Boolean(warning)} onClick={() => void archive()}>
            {t("wrapUp.archive", { count: targets.length })}
          </Button>}
      </div>
    </DialogContent>
  </Dialog>;
}
