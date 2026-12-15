import { taskPanelCriteria } from "@/lib/agent-runs/task-panel-criteria";
import { TaskRunDecisions, TaskRunDetails } from "./TaskRunProgress";
import { RunTeamLimits } from "./RunTeamLimits";
import { RunHeaderContract } from "./RunContract";
import { StateMark } from "@/components/aui/components/StateMark";
import { getStageDisplayTitle } from "@/lib/agent-runs/stage-display";
import { formatTime } from "@/i18n/format";
import { i18n, useTranslation } from "@/i18n";
import { useMemo } from "react";
import { Bot, Gauge, ListChecks, ListOrdered } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { Badge } from "@/components/aui/components/Badge";
import { StepRail } from "@/components/aui/components/StepRail";
import { IconTile, iconTileGlyphSizes } from "@/components/aui/components/IconTile";
import { sx } from "@/components/aui/utils/stylex";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { isActiveAgentRunState, latestStageRecord } from "@/lib/agent-runs/domain";
import { agentRunClockRunning, agentRunDuration, describeAgentRunResult, formatAgentRunBadge, type AgentRunDecision } from "@/lib/agent-runs/agent-run-status";
import { describeRunPlan } from "@/lib/agent-runs/progress";
import { describeRunWaitLiveness } from "@/lib/agent-runs/wait-liveness";
import { useAgentRunProgress } from "./useAgentRunProgress";
import type { StagePlan } from "@/lib/agent-runs/domain";
import { useTaskSubagentSources } from "@/components/session/useTaskSubagents";
import { AgentRunSubagents } from "./AgentRunSubagents";
import { projectAgentRunStages } from "@/lib/agent-runs/agent-run-view";
import { AGENT_CHECK_IN_LABELS } from "@/lib/agents/schema";
import { AgentRunDecisionLog } from "./AgentRunDecisionLog";
import { AgentRunDoneWhen } from "./AgentRunDoneWhen";
import { AgentRunPlan } from "./AgentRunPlan";
import { AgentRunOutcome, ResultChecks } from "./AgentRunResultCard";
import { AgentRunReportView } from "./AgentRunReportView";
import { AgentRunSummary } from "./AgentRunSummary";
import { ElapsedClock } from "./ElapsedClock";
import { StageCard } from "./StageCard";
import type { AgentRunReportActions } from "./useAgentRunReportActions";
import type { AgentRunActions } from "./useAgentRunActions";
import { agentRunResultStyles } from "./agent-run-result.styles";
import { agentRunStyles as styles } from "./agent-runs.styles";

const formatClock = (iso: string) =>
  formatTime(new Date(iso), { hour: "2-digit", minute: "2-digit" });

/**
 * An agent run in the Task panel's Details: the agent and its state, the
 * Done when lines, the stages and their reports when the agent has a
 * workflow, the result once it is ready, and what the run used. A one-stage
 * run shows the agent's own plan as its steps instead of a stage list. Stop, Take control and Retry stay with the run bar
 * while the run is active and with the transcript card once it ended, so the
 * tab says why without a third copy of them.
 */
export function AgentRunOverview(props: {
  detail: AgentRunDetail;
  plan?: StagePlan | null;
  now: number;
  reportActions?: AgentRunReportActions;
  actions?: AgentRunActions;
  failure?: string | null;
  /** Retry or skip the current stage of a run with a workflow. */
  onCommand?: (command: "retryStage" | "skipStage", identity: { agentRunId: string; stageId: string; attempt: number }) => unknown;
  /** Jumps from a stage's evidence to its tool call in the transcript. */
  onShowTool?: (toolCallId: string) => void;
  /** The question or approval card the lead task holds open. */
  decision?: AgentRunDecision | null;
  /** The Task panel states the run's state above: drop the badge row. */
  stateShownAbove?: boolean;
}) {
  useTranslation();
  const { detail, now, actions = {}, onCommand } = props;
  const { agentRun } = detail;
  const result = describeAgentRunResult(detail, now, props.decision ?? null);
  const { status } = result;
  const active = isActiveAgentRunState(agentRun.state);
  const panel = props.stateShownAbove;
  // Open conditions already appear above the tabs. Keep the source of each successful check here.
  const criteria = panel ? taskPanelCriteria(agentRun, result.doneWhen).filter(line => line.status.startsWith("met")) : result.doneWhen;
  const met = result.doneWhen.filter(line => line.status.startsWith("met")).length;
  // The badge names the state; its subtitle and the line beside it say why, or how long.
  const describeStatus = (clock: number) => [
    status.subtitle,
    status.reason ?? (active
      ? i18n.t(detail.activeTime ? "agentRuns:activeTime.soFar" : "agentRuns:agentRunOverview.statusText", { value1: agentRunDuration(detail, clock) })
      : result.duration),
  ]
    .filter(Boolean)
    .join(" · ");
  const staged = agentRun.workflow.stages.length > 1;
  const rows = useMemo(() => (staged ? projectAgentRunStages(detail, new Date(now)) : null), [detail, now, staged, i18n.language]);
  const observedPlan = useAgentRunProgress(detail);
  const plan = props.plan ?? observedPlan;
  const delegates = useTaskSubagentSources(agentRun.leadTaskId, props.stateShownAbove && !status.eventWait ? null : detail);
  const subagents = delegates.rows;
  // A waiting run says how long, when Stave last looked and what its delegates need, as the composer line does.
  const describeLiveness = (clock: number) => {
    const liveness = describeRunWaitLiveness({
      eventWait: status.eventWait,
      observedAt: detail.eventWaitObservedAt,
      delegates: { ...delegates, parentTaskId: agentRun.leadTaskId },
      now: clock,
    });
    const text = liveness.since
      ? [i18n.t("agentRuns:eventWait.waitedFor", { time: liveness.since.text }), ...liveness.notes.map((note) => note.text)].join(" · ")
      : liveness.notes.map((note) => note.text).join(" · ");
    return { ...liveness, text };
  };
  // The Task panel keeps workflow instructions and accounting behind Run details.
  const workflowTitle = staged && !panel ? agentRun.workflow.stages.map((stage) => getStageDisplayTitle(stage)).join(" → ") : null;
  const needsRecovery = rows?.some(row => row.current && (row.status === "blocked" || row.status === "stuck"));
  const stageList = rows ? (
    <section className={sx(styles.section, styles.sectionRule)} aria-label={i18n.t("agentRuns:agentRunOverview.ariaLabel3")}>
      <div className={sx(styles.sectionHeader)}>
        <ListOrdered aria-hidden className={sx(styles.sectionIcon)} />
        <h3 className={sx(styles.sectionTitle)}>{i18n.t("agentRuns:agentRunOverview.agentRunOverview6")}</h3>
        <span className={sx(styles.sectionAside)}>{i18n.t("agentRuns:agentRunOverview.sentence2", { value1: AGENT_CHECK_IN_LABELS[agentRun.consent.checkIns] })}</span>
      </div>
      <StepRail density="compact" role="list">
        {rows.map((row) => {
          const record = row.current && active ? latestStageRecord(detail.stages, row.stage.id) : null;
          const identity = record ? { agentRunId: agentRun.id, stageId: record.stageId, attempt: record.attempt } : null;
          return (
            <StageCard
              key={row.stage.id}
              row={row}
              decisionsShownAbove={panel}
              last={row.index === rows.length - 1}
              busy={actions.busy}
              onShowTool={props.onShowTool}
              {...(identity && onCommand
                ? {
                    onRetry: () => void onCommand("retryStage", identity),
                    onSkip: () => void onCommand("skipStage", identity),
                  }
                : {})}
            />
          );
        })}
      </StepRail>
    </section>
  ) : null;
  const usage = (
    <>
      {detail.resources ? <RunTeamLimits resources={detail.resources} /> : null}
      <section className={sx(styles.section, styles.sectionRule)} aria-label={i18n.t("agentRuns:agentRunOverview.ariaLabel5")}>
        <div className={sx(styles.sectionHeader)}>
          <Gauge aria-hidden className={sx(styles.sectionIcon)} />
          <h3 className={sx(styles.sectionTitle)}>{i18n.t("agentRuns:agentRunOverview.agentRunOverview8")}</h3>
        </div>
        <AgentRunSummary
          agentRun={agentRun}
          usage={detail.usage ?? null}
          active={active}
          activeTime={detail.activeTime ?? null}
          now={now}
          formatClock={formatClock}
        />
      </section>
    </>
  );
  return (
    <section className={sx(styles.panel)} aria-label={`${status.agentName}: ${formatAgentRunBadge(status)}`} data-badge={status.badge} data-testid="agent-run-panel">
      <header className={sx(styles.head)}>
        <div className={sx(styles.headRow)}>
          <IconTile size="sm" xstyle={styles.headTile} tone={status.tone}>
            <Bot size={iconTileGlyphSizes.sm} />
          </IconTile>
          <div className={sx(styles.headText)}>
            <p className={sx(styles.eyebrow)} title={workflowTitle ?? undefined}>
              {status.agentName}
              {workflowTitle ? i18n.t("agentRuns:agentRunOverview.agentRunOverview", { value1: workflowTitle }) : ""}
            </p>
            <h2 className={sx(styles.title)} title={agentRun.assignment}>
              {agentRun.assignment}
            </h2>
          </div>
        </div>
        {props.stateShownAbove ? null : (
          <div className={sx(styles.statusRow)}>
            <Badge size="sm" tone={status.tone} xstyle={styles.badge}>
              <StateMark state={status.mark.state} size="xs" motion="still" />
              {status.label}
            </Badge>
            {/* How long reads to the second on its own clock; the panel keeps a slower one. */}
            <ElapsedClock live={agentRunClockRunning(detail)} now={now}>
              {(clock) => {
                const statusText = describeStatus(clock);
                return (
                  <span className={sx(styles.statusText)} title={statusText}>
                    {statusText}
                  </span>
                );
              }}
            </ElapsedClock>
          </div>
        )}
        {status.recovery === "resume" && actions.onResume ? (
          <Button variant="secondary" size="xs" disabled={actions.busy} onClick={actions.onResume}>
            {i18n.t("agentRuns:limit.resume")}
          </Button>
        ) : null}
        {/* Only a run with something to say about its wait keeps that clock running. */}
        {active && describeLiveness(now).text ? (
          <ElapsedClock live now={now}>
            {(clock) => {
              const liveness = describeLiveness(clock);
              return liveness.text ? (
                <p
                  data-testid="agent-run-wait-liveness"
                  className={sx(styles.notice, styles.statusText, liveness.notes.some((note) => note.tone === "warning") && styles.toneWaiting)}
                  title={[liveness.since?.title, liveness.text].filter(Boolean).join(" · ")}
                >
                  {liveness.text}
                </p>
              ) : null;
            }}
          </ElapsedClock>
        ) : null}
        {!panel && !staged && !plan && active ? <p className={sx(styles.notice, styles.statusText)} title={describeRunPlan(plan)}>{describeRunPlan(plan)}</p> : null}
        {!panel ? <RunHeaderContract detail={detail} /> : null}
      </header>

      {props.failure ? (
        <p className={sx(styles.error)} role="alert">
          {props.failure}
        </p>
      ) : null}

      {plan ? (
        // The plan names itself and counts its steps; it announces what changes after the first render.
        <div className={sx(styles.section, styles.sectionRule)}>
          <AgentRunPlan items={plan.items} live={status.badge === "running" && !status.waiting} />
        </div>
      ) : null}

      {panel && <TaskRunDecisions detail={detail} />}
      {!panel || needsRecovery ? stageList : null}

      {panel ? (
        <ResultChecks panel result={{ doneWhen: criteria, staveChecks: result.staveChecks }} />
      ) : (
        <section className={sx(styles.section, styles.sectionRule)} aria-label={i18n.t("agentRuns:agentRunOverview.ariaLabel")}>
          <div className={sx(styles.sectionHeader)}>
            <ListChecks aria-hidden className={sx(styles.sectionIcon)} />
            <h3 className={sx(styles.sectionTitle)}>{i18n.t("agentRuns:agentRunOverview.agentRunOverview2")}</h3>
            <span className={sx(styles.sectionAside)}>{i18n.t("agentRuns:agentRunOverview.sentence1", { value1: met, value2: criteria.length })}</span>
          </div>
          <AgentRunDoneWhen lines={criteria} staveChecks={result.staveChecks} />
        </section>
      )}

      {!props.stateShownAbove ? <AgentRunDecisionLog detail={detail} /> : null}
      {!props.stateShownAbove ? <AgentRunSubagents rows={subagents} /> : null}

      {status.badge === "completed" ? (
        <section className={sx(styles.section, styles.sectionRule)} aria-label={i18n.t("agentRuns:agentRunOverview.ariaLabel4")}>
          <div className={sx(agentRunResultStyles.group, panel && agentRunResultStyles.panelGroup)}>
            <AgentRunOutcome panel={panel} result={result} actions={actions} />
          </div>
        </section>
      ) : null}

      {detail.report && !props.stateShownAbove ? (
        <AgentRunReportView report={detail.report} actions={props.reportActions} context="panel" agentOrigin />
      ) : null}

      {panel ? (
        <TaskRunDetails>
          <RunHeaderContract detail={detail} />
          {!needsRecovery ? stageList : null}
          {usage}
        </TaskRunDetails>
      ) : usage}
    </section>
  );
}
