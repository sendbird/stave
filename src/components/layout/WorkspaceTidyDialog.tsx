import { useEffect, useRef, useState } from "react";
import { NativeSelect } from "@/components/aui/components/NativeSelect";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { runWorkspaceCleanupAction } from "@/lib/workspace-cleanup-activity";
import { useTranslation } from "@/i18n";
import { formatResourceBytes } from "@/lib/performance/resource-manager";
import type { WorkspaceTidyReport } from "@/lib/workspace-cleanup-contract";
import { useAppStore } from "@/store/app.store";
import { refreshWorkspaceCleanupRegistry } from "@/store/workspace-cleanup-sync";
import { cleanupStyles as styles } from "./workspace-cleanup-center.styles";
import { notifyWorkspaceCleanupChanged } from "./workspace-cleanup-events";
import { workspaceCleanupReasonText } from "./workspace-cleanup-reasons";
import { describeWorkspaceTidyReport, saveAutomaticTidy } from "./workspace-tidy";

export function WorkspaceTidyDialog({ repositoryPath, automatic, close }: {
  repositoryPath: string;
  automatic: boolean;
  close: () => void;
}) {
  const { t } = useTranslation(["workspace", "common"]);
  const repositoryName = useAppStore(state =>
    state.recentRepositories.find(repository => repository.repositoryPath === repositoryPath)?.repositoryName ?? repositoryPath,
  );
  const [preview, setPreview] = useState<WorkspaceTidyReport>();
  const [result, setResult] = useState<WorkspaceTidyReport>();
  const [restored, setRestored] = useState<Record<string, string | null>>({});
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [delay, setDelay] = useState<0 | 24 | 168>(24);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [reading, setReading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(false);
  const [read, setRead] = useState(0);
  const previewRequest = useRef<{ repositoryPath: string; read: number; promise: Promise<WorkspaceTidyReport> } | null>(null);
  useEffect(() => {
    let active = true;
    const existing = previewRequest.current;
    const request = existing?.repositoryPath === repositoryPath && existing.read === read ? existing.promise :
      window.api?.workspaceCleanup?.tidy?.({ repositoryPath, dryRun: true, includeSelection: true }) ?? Promise.reject();
    previewRequest.current = { repositoryPath, read, promise: request };
    void request.then(data => {
      if (active) setPreview(data);
    }, () => {
      if (active) setError(true);
    }).finally(() => {
      if (active) setReading(false);
    });
    return () => { active = false; };
  }, [repositoryPath, read]);
  const rows = preview?.archived.filter(row => row.selection) ?? [];
  const targets = rows.filter(row => selected.has(row.workspaceId));
  const confirm = async () => {
    setWorking(true);
    setError(false);
    try {
      if (automatic) {
        await saveAutomaticTidy(repositoryPath, true, delay);
        close();
      } else {
        const tidy = window.api?.workspaceCleanup?.tidy;
        if (!tidy) throw new Error("unavailable"); // i18n-ignore: diagnostic
        const report = await tidy({ repositoryPath, confirmed: targets.flatMap(row => row.selection ?? []), deleteBranch });
        setResult(report);
        try { await refreshWorkspaceCleanupRegistry(); }
        catch (error) { console.warn("[workspace-cleanup] registry refresh failed", error); }
        notifyWorkspaceCleanupChanged();
      }
    } catch { setError(true); }
    finally { setWorking(false); }
  };
  const restore = async (workspaceId: string) => {
    setWorking(true);
    try {
      const api = window.api?.workspaceCleanup;
      if (!api) throw new Error("unavailable"); // i18n-ignore: diagnostic
      const outcome = await runWorkspaceCleanupAction(api, { action: "restore", workspaceId, repositoryPath });
      setRestored(previous => ({ ...previous, [workspaceId]: outcome.reason ?? (outcome.ok ? null : "unavailable") }));
      await refreshWorkspaceCleanupRegistry();
      notifyWorkspaceCleanupChanged();
    } catch {
      setRestored(previous => ({ ...previous, [workspaceId]: previous[workspaceId] === null ? null : "unavailable" }));
    } finally { setWorking(false); }
  };
  const changes = result ?? preview;
  const summary = result && describeWorkspaceTidyReport(result);
  return <Dialog open onOpenChange={open => { if (!open && !working) close(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t(automatic ? "cleanupCenter.tidy.reviewAutomatic" : "cleanupCenter.tidy.action")}</DialogTitle>
        <DialogDescription>{repositoryName}</DialogDescription>
      </DialogHeader>
      {automatic ? <p className={sx(styles.status)}>{t("cleanupCenter.tidy.automaticReviewDescription")}</p> :
        <p className={sx(styles.status)}>{t("cleanupCenter.tidy.previewDescription")}</p>}
      {automatic && <NativeSelect label={t("cleanupCenter.tidy.delay")} value={String(delay)} disabled={working}
        options={[
          { value: "0", label: t("cleanupCenter.tidy.delayNone") },
          { value: "24", label: t("cleanupCenter.tidy.delayDay") },
          { value: "168", label: t("cleanupCenter.tidy.delayWeek") },
        ]}
        onChange={event => {
          const value = Number(event.target.value);
          if (value === 0 || value === 24 || value === 168) setDelay(value);
        }} />}
      {reading && <p role="status">{t("cleanupDialog.progress.checks")}</p>}
      {error && <p role="alert">{t("cleanupCenter.unavailable")}</p>}
      {summary && <p role="status">{summary.title}</p>}
      {changes && <ul className={sx(styles.confirmList)}>
        {changes.archived.map(row => <li key={row.workspaceId} className={sx(styles.confirmItem)}>
          {!automatic && !result && row.selection ? <Checkbox label={row.name} checked={selected.has(row.workspaceId)} disabled={working} onCheckedChange={checked => setSelected(previous => {
            const next = new Set(previous);
            if (checked) next.add(row.workspaceId); else next.delete(row.workspaceId);
            return next;
          })} /> : <span>{row.name}</span>}
          <span className={sx(styles.muted)}>{row.branch}
            {row.selection && <> · {row.selection.path} · {row.bytes == null ? t("cleanupDialog.row.notScanned") : formatResourceBytes(row.bytes)}</>}
            {result && <> · {t(restored[row.workspaceId] === null ? "cleanupCenter.tidy.restored" : row.detail === "worktreeLeftoverFiles" ? "cleanupCenter.folderRetained" : "cleanupCenter.tidy.folderRemoved")}
              {row.detail && <> · {workspaceCleanupReasonText(row.detail)}</>}</>}
          </span>
          {restored[row.workspaceId] && <span role="status" className={sx(styles.status)}>{workspaceCleanupReasonText(restored[row.workspaceId]!)}</span>}
          {result && restored[row.workspaceId] !== null && row.detail !== "worktreeLeftoverFiles" && <div className={sx(styles.actions)}>
            <Button size="sm" variant="secondary" disabled={working} onClick={() => void restore(row.workspaceId)}>{t("cleanupCenter.restore")}</Button>
          </div>}
        </li>)}
        {changes.left.map(row => <li key={row.id} className={sx(styles.confirmItem)}>
          <span>{row.name}</span>
          <span className={sx(styles.muted)}>{row.detail ? workspaceCleanupReasonText(row.detail) : t(`cleanupCenter.tidy.left.${row.reason}`, { value: 1 })}</span>
        </li>)}
      </ul>}
      {!result && !automatic && rows.length > 0 && <>
        <Button size="sm" variant="ghost" disabled={working} onClick={() => setSelected(new Set(rows.map(row => row.workspaceId)))}>{t("cleanupCenter.tidy.selectFinished")}</Button>
        <Checkbox label={t("cleanupCenter.alsoDeleteBranch")} description={t("cleanupCenter.tidy.branchDeletionDescription")} checked={deleteBranch} disabled={working} onCheckedChange={value => setDeleteBranch(Boolean(value))} />
      </>}
      <div className={sx(styles.actions)}>
        <Button variant="secondary" disabled={working} onClick={close}>{t(result ? "common:actions.close" : "common:actions.cancel")}</Button>
        {error && !preview && <Button onClick={() => { setError(false); setReading(true); setRead(read + 1); }}>{t("common:actions.retry")}</Button>}
        {preview && !result && <Button variant={automatic ? "default" : "destructive"} disabled={working || (!automatic && !targets.length)}
          onClick={() => void confirm()}>
          {working ? t("cleanupCenter.tidy.running") : automatic ? t("cleanupCenter.tidy.enableAutomatic") : t("cleanupCenter.removeFolders", { count: targets.length })}
        </Button>}
      </div>
    </DialogContent>
  </Dialog>;
}
