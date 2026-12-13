import { useId } from "react";
import { Button } from "@/components/aui/components/Button";
import { useAsync } from "@/components/aui/utils/async";
import { sx } from "@/components/aui/utils/stylex";
import { SearchablePicker } from "@/components/layout/settings-searchable-picker";
import { i18n, useTranslation } from "@/i18n";
import { formatDateTime } from "@/i18n/format";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import type { AgentRun } from "@/lib/agent-runs/domain";
import { turnActivityHistoryStyles as styles } from "./turn-activity-history.styles";

/** History is scoped to this task. Listing never installs old runs in the live store. */
export function TaskRunPicker(props: {
  workspaceId: string;
  taskId: string;
  current?: AgentRunDetail;
  selected?: string;
  linked?: AgentRunDetail | null;
  onSelect: (id: string | null) => void;
}) {
  const { t } = useTranslation("session");
  const labelId = useId();
  const { taskId, workspaceId, current, selected, linked, onSelect } = props;
  const currentId = current?.agentRun.id;
  const { state, refresh } = useAsync(async () => {
    const api = window.api?.agentRuns;
    if (!api?.list) return [];
    const history = new Map<string, AgentRun>();
    for (let offset = 0; ;) {
      const page = await api.list({ workspaceId, leadTaskId: taskId, limit: 200, offset });
      if (!page.ok) throw new Error(page.message);
      for (const run of page.agentRuns) {
        if (run.workspaceId === workspaceId && run.leadTaskId === taskId && run.id !== currentId)
          history.set(run.id, run);
      }
      if (page.nextOffset == null || page.nextOffset <= offset) break;
      offset = page.nextOffset;
    }
    return [...history.values()];
  }, [workspaceId, taskId, currentId]);
  if (state.status === "error") {
    return (
      <div className={sx(styles.bar)}>
        <p role="alert" className={sx(styles.notice)}>{t("taskPanel.runError")}</p>
        <Button size="xs" variant="quiet" onClick={refresh}>{i18n.t("common:actions.retry")}</Button>
      </div>
    );
  }
  const runs = new Map<string, AgentRun>();
  if (state.status === "ready") {
    for (const run of state.data) {
      if (run.workspaceId === workspaceId && run.leadTaskId === taskId && run.id !== currentId) runs.set(run.id, run);
    }
  }
  // A deep link can still reach an assignment older than the workspace list.
  if (linked && selected && linked.agentRun.id === selected) runs.set(selected, linked.agentRun);
  if (!runs.size) return null;
  const options = [...runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((run) => ({
    value: run.id,
    label: run.assignment,
    detail: [run.workflow.name, formatDateTime(run.createdAt), run.id].join(" · "),
  }));
  return (
    <div className={sx(styles.bar)} data-testid="task-run-picker">
      <span className={sx(styles.label)} id={labelId}>{t("taskPanel.run")}</span>
      <SearchablePicker
        labelledBy={labelId}
        value={selected ?? ""}
        fallbackLabel={selected}
        options={[{ value: "", label: t("taskPanel.currentTask"), keywords: current ? [current.agentRun.id, current.agentRun.assignment] : [] }, ...options]}
        placeholder={t("taskPanel.currentTask")}
        searchPlaceholder={t("taskPanel.runSearch")}
        emptyText={t("taskPanel.noRuns")}
        onSelect={(value) => onSelect(value || null)}
        triggerXstyle={styles.picker}
      />
    </div>
  );
}
