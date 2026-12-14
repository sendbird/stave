import { Archive } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/aui/components/Button";
import { sx } from "@/components/aui/utils/stylex";
import { useScopedTaskAgentRun } from "@/components/agent-runs/useAgentRun";
import { useTranslation } from "@/i18n";
import { isActiveDelegatedTaskPhase } from "@/lib/runs/delegated-task";
import { useAppStore } from "@/store/app.store";
import { shelfStyles as styles } from "./composer-shelf.styles";
import { TaskArchiveDialog, eligible } from "./TaskArchiveDialog";

interface Summary {
  taskId: string;
  ids: string[];
  ready: number;
  failed?: boolean;
}

function dismissed(taskId: string, ids: string[]) {
  try { return localStorage.getItem(`stave:wrap-up:${taskId}`) === JSON.stringify(ids); }
  catch { return false; }
}

/** Read ids first. Only inspect Git for a completion suggestion or an explicit preview. */
export function useTaskWrapUp(taskId: string, idle: boolean) {
  const { detail } = useScopedTaskAgentRun();
  const state = detail?.agentRun.state;
  const workspaces = useAppStore(store => store.workspaces);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [dialog, setDialog] = useState<string | null>(null);
  const open = dialog === taskId;
  useEffect(() => { setDialog(null); }, [taskId]);
  useEffect(() => {
    const read = window.api?.runs?.taskWorkspaceSummary;
    const api = window.api?.workspaceCleanup;
    if (!taskId || !read || !api || open) return;
    let revision = 0;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const current = ++revision;
      clearTimeout(timer);
      timer = setTimeout(() => {
        void (async () => {
          const { ids, suggested } = await read(taskId);
          if (revision !== current) return;
          const manual = { taskId, ids, ready: 0 };
          setSummary(manual);
          if (!ids.length || !idle || !(state === "completed" || (!state && suggested)) || dismissed(taskId, ids)) {
            return;
          }
          const children = await window.api?.runs?.listDelegatedTasks?.({ parentTaskId: taskId, includeFinished: true });
          if (revision !== current) return;
          if (!children || children.some(child => isActiveDelegatedTaskPhase(child.phase))) {
            return;
          }
          const { rows } = await api.list({ taskId }).catch(() => ({ rows: [] }));
          if (revision === current) setSummary({ taskId, ids, ready: rows.filter(eligible).length });
        })().catch(() => {
          if (revision === current) setSummary({ taskId, ids: [], ready: 0, failed: true });
        });
      }, 200);
    };
    refresh();
    const off = api.onChanged(refresh);
    const stop = window.api?.runs?.onDelegatedTasksChanged?.(event => {
      if (event.parentTaskId === taskId) refresh();
    });
    return () => { revision++; clearTimeout(timer); off(); stop?.(); };
  }, [taskId, idle, state, workspaces, open]);

  if (summary?.taskId !== taskId || (!summary.ids.length && !open && !summary.failed)) return null;
  const dismiss = () => {
    try { localStorage.setItem(`stave:wrap-up:${taskId}`, JSON.stringify(summary.ids)); }
    catch { /* In-memory dismissal still works. */ }
    setSummary({ ...summary, ready: 0 });
  };
  return { taskId, count: summary.ids.length, ready: idle ? summary.ready : 0, dismiss,
    open, show: () => { dismiss(); setDialog(taskId); }, close: () => setDialog(null) };
}

export function TaskWrapUp({ model }: { model: NonNullable<ReturnType<typeof useTaskWrapUp>> }) {
  const { t } = useTranslation("workspace");
  const text = !model.count ? t("wrapUp.error") : model.ready
    ? t("wrapUp.ready", { count: model.ready, total: model.count })
    : t("wrapUp.related", { count: model.count });
  return <div className={sx(styles.line)} data-testid="task-wrap-up">
    <span className={sx(styles.mark)}><Archive aria-hidden className={sx(styles.markIcon)} /></span>
    <p className={sx(styles.text)} title={text}>{text}</p>
    <span className={sx(styles.actions)}>
      {model.ready > 0 && <Button size="xs" variant="quiet" onClick={model.dismiss}>{t("wrapUp.later")}</Button>}
      <Button size="xs" variant="quiet" xstyle={styles.itemAccent} onClick={model.show}>
        {t(model.ready ? "wrapUp.review" : "wrapUp.title")}
      </Button>
    </span>
    {model.open && <TaskArchiveDialog key={model.taskId} taskId={model.taskId} close={model.close} />}
  </div>;
}
