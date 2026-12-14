import { TaskStageProgress, TaskCriteria } from "./TaskRunProgress";
import { AgentRunPlan } from "./AgentRunPlan";
import { useAgentRunProgress } from "./useAgentRunProgress";
import { formatTime, formatDuration } from "@/i18n/format";
import { StateMark } from "@/components/aui/components/StateMark";
import { i18n, useTranslation } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  Ellipsis,
  Gauge,
  ListChecks,
  ListOrdered,
  Pause,
  Play,
  Target,
} from "lucide-react";
import { Badge } from "@/components/aui/components/Badge";
import { Button } from "@/components/aui/components/Button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui";
import { DropdownMenu } from "@/components/aui/components/DropdownMenu";
import { IconTile, iconTileGlyphSizes } from "@/components/aui/components/IconTile";
import { StepRail } from "@/components/aui/components/StepRail";
import { sx } from "@/components/aui/utils/stylex";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { currentStageRecord, isActiveAgentRunState, latestStageRecord } from "@/lib/agent-runs/domain";
import { collectAcceptanceCriteria } from "@/lib/agent-runs/briefing";
import {
  describeCheckIns,
  describeAgentRunStatusLine,
  projectAgentRunStages,
} from "@/lib/agent-runs/agent-run-view";
import { describeAgentRunStatus, describeCriterionChecks, type AgentRunDecision } from "@/lib/agent-runs/agent-run-status";
import { CriterionChecksNote } from "./AgentRunDoneWhen";
import type { AcceptanceCriterion } from "@/lib/workflows/stage-prompt";
import { useAppStore } from "@/store/app.store";
import { agentRunStageKey, useAgentRunFailure, useAgentRunsStore } from "@/store/agent-runs-store";
import { hasAgentOrigin } from "@/lib/agent-runs/agent-run";
import { AgentRunOverview } from "./AgentRunOverview";
import { useAgentRunActions, type AgentRunActions } from "./useAgentRunActions";
import { AgentRunDecisionLog } from "./AgentRunDecisionLog";
import { AgentRunReportView } from "./AgentRunReportView";
import { useAgentRunReportActions, type AgentRunReportActions } from "./useAgentRunReportActions";
import { AgentRunSummary } from "./AgentRunSummary";
import { ElapsedClock } from "./ElapsedClock";
import { StageCard } from "./StageCard";
import { StageTrack } from "./StageTrack";
import { useAgentRunDecision, useNow, usePrefersReducedMotion } from "./useAgentRun";
import { agentRunStyles as styles } from "./agent-runs.styles";

const CRITERION_PRESENTATION = {
  met: { get label() { return i18n.t("agentRuns:agentRunPanel.label"); }, icon: CircleCheck, tone: styles.toneDone },
  unmet: { get label() { return i18n.t("agentRuns:agentRunPanel.label2"); }, icon: CircleX, tone: styles.toneAttention },
  unverified: { get label() { return i18n.t("agentRuns:agentRunPanel.label3"); }, icon: CircleDashed, tone: styles.toneIdle },
} as const satisfies Record<AcceptanceCriterion["status"], unknown>;

const TILE_TONES = {
  accent: "accent",
  warning: "warning",
  danger: "danger",
  success: "success",
  neutral: "neutral",
} as const;

/** The latest acceptance criteria any stage reported, in workflow order. */
function latestCriteria(detail: AgentRunDetail): AcceptanceCriterion[] {
  return collectAcceptanceCriteria(detail, true);
}

function latestSignOffTime(detail: AgentRunDetail) {
  for (let index = detail.events.length - 1; index >= 0; index -= 1) {
    if (detail.events[index]!.kind === "sign-off") return detail.events[index]!.createdAt;
  }
  return null;
}

const formatClock = (iso: string) =>
  formatTime(new Date(iso), { hour: "2-digit", minute: "2-digit" });

type AgentRunDetailViewProps = {
  detail: AgentRunDetail;
  now: number;
  onCommand: ReturnType<typeof useAgentRunsStore.getState>["runCommand"];
  onShowTool?: (toolCallId: string) => void;
  reportActions?: AgentRunReportActions;
  reducedMotion?: boolean;
  busy?: boolean;
  failure?: string | null;
  /** What an agent run's panel offers; a legacy run uses `onCommand`. */
  agentActions?: AgentRunActions;
  /** The question or approval card the lead task holds open. */
  decision?: AgentRunDecision | null;
  /**
   * The Task panel already states the run's state on its top line: drop the
   * redundant badge row and retain the current stage and progress track.
   */
  stateShownAbove?: boolean;
};

/** The agent run in the Task panel's Details: the stage list for a workflow, the agent and its result for a run. */
export function AgentRunDetailView(props: AgentRunDetailViewProps) {
  useTranslation();
  return hasAgentOrigin(props.detail.agentRun) ? (
    <AgentRunOverview
      detail={props.detail}
      now={props.now}
      decision={props.decision}
      reportActions={props.reportActions}
      actions={props.agentActions}
      failure={props.failure}
      onCommand={props.onCommand}
      onShowTool={props.onShowTool}
      stateShownAbove={props.stateShownAbove}
    />
  ) : (
    <LegacyWorkflowRunDetailView {...props} />
  );
}

function LegacyWorkflowRunDetailView(props: AgentRunDetailViewProps) {
  useTranslation();
  const plan = useAgentRunProgress(props.detail);
  const { detail, now, onCommand } = props;
  const { agentRun } = detail;
  const [expanded, setExpanded] = useState(true);
  const rows = useMemo(() => projectAgentRunStages(detail, new Date(now)), [detail, now, i18n.language]);
  const line = describeAgentRunStatusLine(detail);
  const badge = describeAgentRunStatus(detail, props.decision ?? null);
  const active = isActiveAgentRunState(agentRun.state);
  const record = active ? currentStageRecord(detail) : null;
  const identity = record ? { agentRunId: agentRun.id, stageId: record.stageId, attempt: record.attempt } : null;
  const criteria = latestCriteria(detail);
  const signedOffAt = latestSignOffTime(detail);
  const userPause = agentRun.pauseReason === "paused-by-user" || agentRun.pauseReason === "taken-over" ||
    agentRun.pauseReason === "usage-limit" || agentRun.pauseReason === "wait-expired" || agentRun.pauseReason === "limit-reached";
  // The badge already names the state; its subtitle and the line beside it say where and why.
  const describeStatus = (clock: number) => active
    ? [
        badge.subtitle,
        line.title,
        line.detail,
        formatDuration(clock - Date.parse(line.since)),
      ]
        .filter(Boolean)
        .join(" · ")
    : (agentRun.reasonDetail ?? i18n.t("agentRuns:agentRunPanel.statusText", { value1: formatClock(agentRun.updatedAt) }));
  return (
    <section className={sx(styles.panel)} aria-label={i18n.t("agentRuns:agentRunPanel.ariaLabel", { value1: agentRun.workflow.name })} data-badge={badge.badge} data-testid="agent-run-panel">
      <header className={sx(styles.head)}>
        <div className={sx(styles.headRow)}>
          <IconTile size="sm" xstyle={styles.headTile} tone={TILE_TONES[badge.tone]}>
            <Target size={iconTileGlyphSizes.sm} />
          </IconTile>
          <div className={sx(styles.headText)}>
            <p className={sx(styles.eyebrow)}>{i18n.t("agentRuns:agentRunPanel.sentence3", { value1: agentRun.workflow.name })}</p>
            <h2 className={sx(styles.title)} title={agentRun.assignment}>
              {agentRun.assignment}
            </h2>
          </div>
          {active ? (
            <div className={sx(styles.headActions)}>
              {agentRun.state === "running" ? (
                <Button
                  variant="quiet"
                  size="xs"
                  disabled={props.busy}
                  onClick={() => void onCommand("pause", { agentRunId: agentRun.id })}
                >
                  <Pause aria-hidden />
                  {i18n.t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView2")}</Button>
              ) : null}
              {agentRun.state === "paused" && userPause ? (
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={props.busy}
                  onClick={() => void onCommand("resume", { agentRunId: agentRun.id })}
                >
                  <Play aria-hidden />
                  {i18n.t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView3")}</Button>
              ) : null}
              <Tooltip>
                <DropdownMenu
                  placement="bottom-end"
                  trigger={<Ellipsis aria-hidden />}
                  triggerProps={{
                    render: (
                      <TooltipTrigger
                        render={
                          <Button variant="quiet" size="xs" iconOnly aria-label={i18n.t("agentRuns:agentRunPanel.ariaLabel2")} />
                        }
                      />
                    ),
                  }}
                  groups={[
                    {
                      items: [
                        {
                          label: i18n.t("agentRuns:agentRunPanel.label4"),
                          tone: "danger",
                          disabled: props.busy,
                          onSelect: () => void onCommand("cancel", { agentRunId: agentRun.id }),
                        },
                      ],
                    },
                  ]}
                />
                <TooltipContent>{i18n.t("agentRuns:agentRunPanel.ariaLabel2")}</TooltipContent>
              </Tooltip>
            </div>
          ) : null}
        </div>
        {props.stateShownAbove ? null : (
          <>
            <div className={sx(styles.statusRow)}>
              <Badge size="sm" tone={badge.tone} xstyle={styles.badge}>
                <StateMark state={badge.mark.state} size="xs" motion="still" />
                {badge.label}
              </Badge>
              {/* The elapsed part reads to the second on its own clock; the panel keeps a slower one. */}
              <ElapsedClock live={active} now={now}>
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
          </>
        )}
        {props.stateShownAbove ? (
          <TaskStageProgress
            rows={rows}
            paused={agentRun.state === "paused"}
            stopped={agentRun.state === "stopped"}
            expanded={expanded}
            onToggle={() => setExpanded(!expanded)}
          />
        ) : (
          <StageTrack
            rows={rows}
            size="md"
            paused={agentRun.state === "paused"}
            tone={agentRun.state === "stopped" ? "attention" : undefined}
          />
        )}
        {agentRun.pauseReason === "runtime-changed" ? (
          <div className={sx(styles.callout, styles.calloutNeutral)}>
            <span>{agentRun.reasonDetail ?? i18n.t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView4")}</span>
            <div className={sx(styles.actions)}>
              <Button
                size="xs"
                variant="secondary"
                disabled={props.busy}
                onClick={() => void onCommand("acceptRuntime", { agentRunId: agentRun.id })}
              >
                {i18n.t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView5")}</Button>
            </div>
          </div>
        ) : null}
      </header>

      {props.failure ? (
        <p className={sx(styles.error)} role="alert">
          {props.failure}
        </p>
      ) : null}

      {plan ? (
        <div className={sx(styles.section, styles.sectionRule)}>
          <AgentRunPlan items={plan.items} live={Boolean(active && agentRun.state === "running")} />
        </div>
      ) : null}

      {criteria.length > 0 ? (
        <section className={sx(styles.section, styles.sectionRule)} aria-label={i18n.t("agentRuns:agentRunPanel.ariaLabel3")}>
          <div className={sx(styles.sectionHeader)}>
            <ListChecks aria-hidden className={sx(styles.sectionIcon)} />
            <h3 className={sx(styles.sectionTitle)}>{i18n.t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView6")}</h3>
            <span className={sx(styles.sectionAside)}>{i18n.t("agentRuns:agentRunPanel.sentence4", { value1: criteria.filter((criterion) => criterion.status === "met").length, value2: criteria.length })}</span>
          </div>
          <TaskCriteria lines={criteria} compact={props.stateShownAbove}>
            <ul className={sx(styles.checkList)}>
              {criteria.map((criterion) => {
                const presentation = CRITERION_PRESENTATION[criterion.status];
                const Icon = presentation.icon;
                const checks = describeCriterionChecks(detail, criterion.text);
                return (
                  <li key={criterion.text} className={sx(styles.check)}>
                    <span className={sx(styles.checkMark)}>
                      <Icon aria-hidden className={sx(styles.icon, presentation.tone)} />
                    </span>
                    <span className={sx(styles.checkText)}>
                      {criterion.text}
                      {checks ? <CriterionChecksNote checks={checks} /> : null}
                    </span>
                    <span className={sx(styles.checkState, presentation.tone)}>{presentation.label}</span>
                  </li>
                );
              })}
            </ul>
          </TaskCriteria>
          {signedOffAt ? <p className={sx(styles.checkNote)}>{i18n.t("agentRuns:agentRunPanel.sentence5", { value1: formatClock(signedOffAt) })}</p> : null}
        </section>
      ) : null}

      {expanded || !props.stateShownAbove ? (
        <section className={sx(styles.section, styles.sectionRule)} aria-label={i18n.t("agentRuns:agentRunPanel.ariaLabel4")}>
          <div className={sx(styles.sectionHeader)}>
            <ListOrdered aria-hidden className={sx(styles.sectionIcon)} />
            <h3 className={sx(styles.sectionTitle)}>{i18n.t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView10")}</h3>
            <span className={sx(styles.sectionAside)}>{describeCheckIns(agentRun)}</span>
          </div>
          <StepRail density="compact" role="list">
            {rows.map((row) => (
              <StageCard
                key={row.stage.id}
                row={row}
                last={row.index === rows.length - 1}
                busy={props.busy}
                onShowTool={props.onShowTool}
                {...(row.current && identity
                  ? {
                      onRetry: () => void onCommand("retryStage", identity),
                      onSkip: () => void onCommand("skipStage", identity),
                    }
                  : {})}
              />
            ))}
          </StepRail>
        </section>
      ) : null}

      {!props.stateShownAbove ? <AgentRunDecisionLog detail={detail} /> : null}

      {detail.report && !props.stateShownAbove ? (
        <AgentRunReportView report={detail.report} actions={props.reportActions} context="panel" />
      ) : null}

      <section className={sx(styles.section, styles.sectionRule)} aria-label={i18n.t("agentRuns:agentRunPanel.ariaLabel5")}>
        <div className={sx(styles.sectionHeader)}>
          <Gauge aria-hidden className={sx(styles.sectionIcon)} />
          <h3 className={sx(styles.sectionTitle)}>{i18n.t("agentRuns:agentRunPanel.legacyWorkflowRunDetailView11")}</h3>
        </div>
        <AgentRunSummary agentRun={agentRun} usage={detail.usage ?? null} active={active} activeTime={detail.activeTime ?? null} now={now} formatClock={formatClock} />
      </section>
    </section>
  );
}

/**
 * The agent run in the Task panel's Details, with the commands that steer it.
 * The panel's top line states the run's state, so the run reads without its
 * badge. Shown only for a task that has an agent run; a task without one shows
 * its flow there instead; a run starts when work is assigned to an agent.
 */
export function AgentRunPanel(props: { taskId: string; detail: AgentRunDetail }) {
  useTranslation();
  const { detail } = props;
  const runCommand = useAgentRunsStore((state) => state.runCommand);
  const refreshAgentRun = useAgentRunsStore((state) => state.refreshAgentRun);
  const agentRunId = detail.agentRun.id;
  const busy = useAgentRunsStore((state) => Boolean(state.pendingByAgentRun[agentRunId]));
  const stage = detail.agentRun.workflow.stages[detail.agentRun.currentStageIndex];
  const record = stage ? latestStageRecord(detail.stages, stage.id) : null;
  const failure = useAgentRunFailure(agentRunId, record ? agentRunStageKey(record) : null);
  const focusTranscriptTool = useAppStore((state) => state.focusTranscriptTool);
  const reportActions = useAgentRunReportActions(detail);
  const agentActions = useAgentRunActions(detail);
  const active = isActiveAgentRunState(detail.agentRun.state);
  const now = useNow(active);
  const reducedMotion = usePrefersReducedMotion();
  const decision = useAgentRunDecision(active ? detail.agentRun.leadTaskId : null);
  // A finished agent run's report is built on request; fetch it once.
  const needsReport = !active && !detail.report;
  useEffect(() => {
    if (needsReport) void refreshAgentRun(agentRunId);
  }, [needsReport, agentRunId, refreshAgentRun]);
  return (
    <AgentRunDetailView
      detail={detail}
      now={now}
      decision={decision}
      busy={busy}
      failure={failure}
      reducedMotion={reducedMotion}
      onCommand={runCommand}
      reportActions={reportActions}
      agentActions={agentActions}
      onShowTool={(toolUseId) => focusTranscriptTool({ taskId: props.taskId, toolUseId })}
      stateShownAbove
    />
  );
}
