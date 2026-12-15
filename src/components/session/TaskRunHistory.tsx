import { useEffect, useState } from "react";
import { StepRail } from "@/components/aui/components/StepRail";
import { AgentRunDecisionLog } from "@/components/agent-runs/AgentRunDecisionLog";
import { AgentRunReportView } from "@/components/agent-runs/AgentRunReportView";
import { TaskRunDecisions, TaskRunDetails } from "@/components/agent-runs/TaskRunProgress";
import { StageCard } from "@/components/agent-runs/StageCard";
import { StageTrack } from "@/components/agent-runs/StageTrack";
import { useTranslation } from "@/i18n";
import { formatDateTime } from "@/i18n/format";
import { hasAgentOrigin } from "@/lib/agent-runs/agent-run";
import { describeAgentRunStatus } from "@/lib/agent-runs/agent-run-status";
import { projectAgentRunStages } from "@/lib/agent-runs/agent-run-view";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import type { AppState } from "@/store/app-store.types";
import type { TaskPanelSection } from "./TaskPanel";

/** Historical links never populate the active-run index or inherit its controls. */
export function matchesTaskRun(
  detail: AgentRunDetail | undefined,
  workspaceId: string,
  taskId: string,
  agentRunId: string,
): detail is AgentRunDetail {
  return detail?.agentRun.id === agentRunId && detail.agentRun.workspaceId === workspaceId &&
    detail.agentRun.leadTaskId === taskId;
}

export function useLinkedTaskRun(
  workspaceId: string,
  taskId: string,
  focus: AppState["focusAgentRunRequest"],
  cached: AgentRunDetail | undefined,
) {
  const [read, setRead] = useState<{ workspaceId: string; focus: typeof focus; detail?: AgentRunDetail }>();
  const id = focus?.agentRunId;
  const found = id && matchesTaskRun(cached, workspaceId, taskId, id) ? cached : undefined;
  useEffect(() => {
    if (!focus || found) return;
    let canceled = false;
    async function load(target: NonNullable<typeof focus>) {
      const response = await window.api?.agentRuns?.get({ agentRunId: target.agentRunId }).catch(() => null);
      if (canceled) return;
      const detail = response?.ok ? response.agentRun ?? undefined : undefined;
      setRead({ workspaceId, focus: target, detail: matchesTaskRun(detail, workspaceId, taskId, target.agentRunId) ? detail : undefined });
    }
    void load(focus);
    return () => { canceled = true; };
  }, [workspaceId, taskId, focus, found]);
  return found ?? (read?.workspaceId === workspaceId && read.focus === focus ? read.detail ?? null : undefined);
}

/** No task-wide turn, output or control is safe to attach to an older run. */
export function TaskRunHistory({ detail, section }: { detail: AgentRunDetail; section: TaskPanelSection }) {
  const { t } = useTranslation("session");
  const { agentRun, report } = detail;
  if (section === "outputs") {
    return report ? <AgentRunReportView report={report} agentOrigin={hasAgentOrigin(agentRun)} />
      : <span>{t("taskPanel.noReport")}</span>;
  }
  const agentOverview = section === "steps" && hasAgentOrigin(agentRun);
  const rows = projectAgentRunStages(detail, new Date(agentRun.updatedAt));
  const status = describeAgentRunStatus(detail, null);
  return (
    <>
      {section === "steps" ? (
        <>
          <strong>{agentRun.assignment}</strong>
          <span>{[status.label, status.reason, formatDateTime(agentRun.updatedAt)].filter(Boolean).join(" · ")}</span>
          {agentOverview ? <TaskRunDecisions detail={detail} /> : null}
        </>
      ) : <AgentRunDecisionLog detail={detail} />}
      <TaskRunDetails required={!agentOverview}>
        {section === "steps" ? <StageTrack rows={rows} paused={agentRun.state === "paused"} size="md" showPercent={false} /> : null}
        <StepRail density="compact" role="list">
          {rows.map((row) => <StageCard key={row.stage.id} row={row} decisionsShownAbove={agentOverview} last={row.index === rows.length - 1} />)}
        </StepRail>
      </TaskRunDetails>
    </>
  );
}
