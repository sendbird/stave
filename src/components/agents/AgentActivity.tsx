import { formatDateTime } from "@/i18n/format";
import { StateMark } from "@/components/aui/components/StateMark";
import type { WorkState } from "@/components/aui/components/state-vocabulary";
import { i18n, useTranslation } from "@/i18n";
import { useCallback, useMemo, useState } from "react";
import { Badge, type BadgeTone } from "@/components/aui/components/Badge";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { transition } from "@/components/aui/recipes/transition";
import { Button } from "@/components/aui/components/Button";
import { Select } from "@/components/aui/components/Select";
import { Switch } from "@/components/aui/components/Switch";
import { sx } from "@/components/aui/utils/stylex";
import { ASSIGNMENT_STATE_LABELS, type AgentAssignment } from "@/lib/agents/assign";
import {
  AGENT_ACTIVITY_FILTERS,
  AGENT_ACTIVITY_FILTER_LABELS,
  matchesAgentActivityFilter,
  orderAgentActivityRows,
  summarizeAgentActivity,
  type AgentActivityFilter,
} from "@/lib/agents/agent-activity";
import { formatTimeAgo } from "@/i18n/format";
import { classifyTaskStatus, bridgeStatusToWorkState, resolveBridgeTaskSurfaceStatus, type BridgeTaskStatus } from "@/lib/bridge/task-status";
import { useBridgeAttentionStore } from "@/store/bridge-attention-store";
import { getBridgeAttentionTier, type BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { taskAttentionTarget, type TaskAttentionTarget } from "@/lib/bridge/task-attention";
import { BRIDGE_ATTENTION_KIND_LABEL } from "@/lib/bridge/bridge-vocabulary";
import { useResultReviews } from "@/lib/reviews/useResultReviews";
import { useAgentsViewStore } from "@/store/agents-view-store";
import { useAppStore } from "@/store/app.store";
import { useAgentAssignmentsStore } from "@/store/agent-assignments-store";
import type { AppState } from "@/store/app-store.types";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { useTarsSnapshotStore } from "@/store/tars-snapshot-store";
import { TARS_EXECUTION_AGENT_ID } from "@/lib/tars/agents";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { hasAgentOrigin } from "@/lib/agent-runs/agent-run";
import { agentRunDecisionOf, describeAgentRunProgress, describeAgentRunStatus, formatAgentRunBadge } from "@/lib/agent-runs/agent-run-status";
import { useAgentRunProgress } from "../agent-runs/useAgentRunProgress";
import { workflowStyles as styles } from "../workflows/workflows.styles";
import { agentStyles } from "./agents.styles";

/**
 * Live Bridge status for a set of tasks, without an unstable selector: the
 * selector returns a JSON string, so a streamed token that changes no task's
 * status leaves it equal, and the parsed map is memoized here. Mirrors the
 * sidebar's `useAgentsWithWork` pattern. A task in another workspace is read
 * from that workspace's runtime cache, as its Bridge card reads it.
 */
function useStatusByTaskId(
  tasks: ReadonlyArray<{ taskId: string; workspaceId: string | null }>,
  currentFailureTaskIds: ReadonlySet<string>,
): Record<string, BridgeTaskStatus> {
  const key = JSON.stringify(tasks.map((entry) => [entry.taskId, entry.workspaceId]));
  const entries = useMemo(() => JSON.parse(key) as Array<[string, string | null]>, [key]);
  const serialized = useAppStore(
    useCallback(
      (state: AppState) => {
        const byId: Record<string, BridgeTaskStatus> = {};
        for (const [id, workspaceId] of entries) {
          const session = workspaceId && workspaceId !== state.activeWorkspaceId
            ? state.workspaceRuntimeCacheById[workspaceId]
            : state;
          if (!session) continue;
          const task = session.tasks.find((candidate) => candidate.id === id);
          if (!task) continue;
          byId[id] = resolveBridgeTaskSurfaceStatus({
            hasCurrentFailure: currentFailureTaskIds.has(id),
            activeTurnId: session.activeTurnIdsByTask[id],
            status: classifyTaskStatus({
            task,
            messages: session.messagesByTask[id] ?? [],
            activeTurnId: session.activeTurnIdsByTask[id] ?? null,
            activity: state.providerTurnActivityByTask[id] ?? null,
            }),
          });
        }
        return JSON.stringify(byId);
      },
      [entries, currentFailureTaskIds],
    ),
  );
  return useMemo(() => JSON.parse(serialized) as Record<string, BridgeTaskStatus>, [serialized]);
}

/**
 * The newest agent run of each task Bridge knows (active, or ended in the last
 * half hour), keyed by task id. Selects the stable `details` map and derives
 * the index in a memo, never a new object in the selector.
 */
function useRunByTaskId(): Record<string, AgentRunDetail> {
  const details = useBridgeAgentRunsStore((state) => state.details);
  return useMemo(() => {
    const byTask: Record<string, AgentRunDetail> = {};
    for (const detail of Object.values(details)) {
      if (!hasAgentOrigin(detail.agentRun)) continue;
      const current = byTask[detail.agentRun.leadTaskId];
      if (!current || current.agentRun.createdAt < detail.agentRun.createdAt) byTask[detail.agentRun.leadTaskId] = detail;
    }
    return byTask;
  }, [details]);
}

function openAssignmentTask(row: AgentAssignment, target?: TaskAttentionTarget | null) {
  if (!row.taskId) return;
  useAgentsViewStore.getState().selectAgent(row.agentConfigId);
  // Showing the task leaves Agents itself; closing first would go back a step
  // and race the switch.
  void useAppStore.getState().focusTaskAttention({
    repositoryPath: row.repositoryPath,
    target: target ?? undefined,
    ...(row.workspaceId ? { workspaceId: row.workspaceId } : {}),
    taskId: row.taskId,
  });
}

/** Whether the Work list shows what Tars delegated, and the switch that changes it. */
export interface TarsWorkToggle {
  shown: boolean;
  onShownChange: (shown: boolean) => void;
}

/**
 * Tars runs its responsibilities as the Supervisor agent, so they would crowd
 * the Supervisor's Work list. They stay out by default; the switch appears
 * once Tars has had work, and shows them again.
 */
export function useTarsWorkFilter(agentConfigId: string): { excludeTars: boolean; toggle: TarsWorkToggle | undefined } {
  const applies = agentConfigId === TARS_EXECUTION_AGENT_ID;
  const tarsUsed = useTarsSnapshotStore((state) => Boolean(state.snapshot?.responsibilities.length));
  const [shown, setShown] = useState(false);
  const toggle = useMemo(() => (applies && tarsUsed ? { shown, onShownChange: setShown } : undefined), [applies, tarsUsed, shown]);
  return { excludeTars: applies && !shown, toggle };
}

/** The library is a roster, not a second queue. Show where a decision waits, and
 * only pick a default on entry so a new request cannot move an open editor. */
export function useAgentRoster() {
  const byTaskId = useAgentAssignmentsStore((state) => state.byTaskId);
  const blocking = useBridgeAttentionStore((state) => state.snapshot.blockingItems);
  const active = useAppStore((state) => state.activeTurnIdsByTask);
  return useMemo(() => {
    const roster = new Map<string, "needs-you" | "running">();
    const mark = (taskId: string | undefined, status: "needs-you" | "running") => {
      const agent = taskId && byTaskId[taskId];
      if (!agent || agent.state !== "started" || agent.agentConfigId === TARS_EXECUTION_AGENT_ID) return;
      if (!roster.has(agent.agentConfigId)) roster.set(agent.agentConfigId, status);
    };
    for (const item of blocking) mark(item.taskId, "needs-you");
    for (const [taskId, turnId] of Object.entries(active)) if (turnId) mark(taskId, "running");
    return roster;
  }, [byTaskId, blocking, active]);
}

/** Limit results to the time this agent actually owned each task. */
function RecentResults({ assignments }: { assignments: readonly AgentAssignment[] }) {
  const { t } = useTranslation("agents");
  const latestForAssignments = useMemo(() => assignments.flatMap((row) =>
    row.workspaceId && row.taskId && row.state === "started" ? [{
      repositoryPath: row.repositoryPath, workspaceId: row.workspaceId, taskId: row.taskId,
      start: row.createdAt, end: row.endedAt ?? null,
    }] : []), [assignments]);
  const { page, error, refresh } = useResultReviews({ latestForAssignments, limit: 5, includeEvidence: false });
  const results = page.results.flatMap((result) => {
    const row = assignments.find((entry) =>
      entry.taskId === result.taskId && entry.workspaceId === result.workspaceId && entry.repositoryPath === result.repositoryPath &&
      entry.state === "started" && entry.createdAt <= result.createdAt && (!entry.endedAt || result.createdAt < entry.endedAt),
    );
    return row ? [{ row, result }] : [];
  }).slice(0, 5);
  if (error) return (
    <div role="alert">{t("overview.resultError")}
      <Button variant="quiet" size="sm" onClick={refresh}>{i18n.t("common:actions.retry")}</Button>
    </div>
  );
  if (!results.length) return null;
  return (
    <section aria-label={t("overview.results")}>
      <div className={sx(agentStyles.workHeader)}><h3 className={sx(styles.sectionTitle)}>{t("overview.results")}</h3></div>
      <ul className={sx(agentStyles.workList)}>
        {results.map(({ result, row }) => (
          <li key={result.id} className={sx(agentStyles.workItem)}>
            <Button layout="host" variant="quiet" press="none" xstyle={[agentStyles.workRow, transition.colors, focusRing.ringInset]}
              onClick={() => openAssignmentTask(row, { kind: "turn", turnId: result.turnId })}>
              <span className={sx(agentStyles.workLine)}>
                <span className={sx(agentStyles.workTitle)}>{result.taskTitle || row.assignment}</span>
                <Badge size="sm" tone={result.outcome === "failed" ? "danger" : "neutral"}>
                  <StateMark state={result.outcome === "failed" ? "failed" : "ready"} size="xs" motion="still" />
                  {result.outcome === "failed" ? t("overview.failedResult") : t("overview.completed")}
                </Badge>
              </span>
              {result.summary ? <span className={sx(agentStyles.excerpt)}>{result.summary}</span> : null}
              <span className={sx(agentStyles.workMeta)}>
                {result.markedReviewedAt ? t("overview.reviewed") : t("overview.pending")} · {result.workspaceName} · {formatTimeAgo(new Date(result.createdAt))}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AgentActivity(props: { assignments: readonly AgentAssignment[]; tarsWork?: TarsWorkToggle; onRestore?: (assignment: string) => void }) {
  useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<AgentActivityFilter>("all");
  // Once an assignment ends, a later turn's status and requests belong to its new owner.
  const rows = useMemo(() => props.assignments.map((row) => (
    row.endedAt || row.state !== "started" ? { ...row, taskId: null } : row
  )), [props.assignments]);
  const tasks = useMemo(() => rows.flatMap((row) => row.taskId
    ? [{ taskId: row.taskId, workspaceId: row.workspaceId, repositoryPath: row.repositoryPath }] : []), [rows]);
  const hasResultsSource = props.assignments.some((row) => row.workspaceId && row.taskId && row.state === "started");
  const attentionItems = useBridgeAttentionStore((state) => state.snapshot.items);
  const byTask = useMemo(() => {
    const scoped = new Map<string, BridgeAttentionItem>();
    for (const item of attentionItems) {
      if (!item.taskId || scoped.has(item.taskId)) continue;
      if (tasks.some((task) => task.taskId === item.taskId && task.workspaceId === item.workspaceId &&
        task.repositoryPath === item.repositoryPath)) scoped.set(item.taskId, item);
    }
    return scoped;
  }, [tasks, attentionItems]);
  const attentionKindByTaskId = useMemo(() => Object.fromEntries(
    [...byTask].map(([id, item]) => [id, item.kind]),
  ), [byTask]);
  const currentFailureTaskIds = useMemo(() => new Set([...byTask].filter(([, item]) => item.kind === "run-failed").map(([id]) => id)), [byTask]);
  const statusByTaskId = useStatusByTaskId(tasks, currentFailureTaskIds);
  const runByTaskId = useRunByTaskId();
  const summary = useMemo(
    () => summarizeAgentActivity({ assignments: rows, statusByTaskId, attentionKindByTaskId }),
    [rows, statusByTaskId, attentionKindByTaskId],
  );
  const filtered = useMemo(
    () =>
      orderAgentActivityRows(
        rows.filter((row) => matchesAgentActivityFilter(row.state, filter,
          row.taskId ? statusByTaskId[row.taskId] : undefined,
          row.taskId ? attentionKindByTaskId[row.taskId] : undefined)),
        statusByTaskId,
        attentionKindByTaskId,
      ),
    [rows, filter, statusByTaskId, attentionKindByTaskId],
  );

  const original = useMemo(() => new Map(props.assignments.map((row) => [row.id, row])), [props.assignments]);
  // With Tars's work hidden the switch stays, so that work can be shown again.
  if (props.assignments.length === 0 && !props.tarsWork) return null;
  return (
    <section aria-label={i18n.t("agents:agentActivity.ariaLabel")} className={sx(agentStyles.activity)}>
      {props.assignments.length >= 100 ? <span className={sx(styles.hint)}>{i18n.t("agents:overview.range")}</span> : null}
      <section aria-label={i18n.t("agents:agentActivity.ariaLabel2")}>
        <div className={sx(agentStyles.workHeader)}>
          <h3 className={sx(styles.sectionTitle)}>
            {i18n.t("agents:agentActivity.agentActivity")}{" "}
            <span className={sx(agentStyles.workCount)}>{filtered.length}</span>
          </h3>
          {summary.needsYou > 0 ? (
            <Button
              size="sm"
              variant={filter === "attention" ? "secondary" : "quiet"}
              aria-pressed={filter === "attention"}
              onClick={() => { setExpanded(false); setFilter(filter === "attention" ? "all" : "attention"); }}
            >
              {i18n.t("agents:agentActivity.needsYou", { count: summary.needsYou })}
            </Button>
          ) : null}
          <Select
            size="sm"
            xstyle={agentStyles.workFilter}
            aria-label={i18n.t("agents:agentActivity.ariaLabel3")}
            value={filter}
            options={AGENT_ACTIVITY_FILTERS.map((value) => ({ value, label: AGENT_ACTIVITY_FILTER_LABELS[value] }))}
            onValueChange={(value) => { setExpanded(false); setFilter(String(value) as AgentActivityFilter); }}
          />
          {props.tarsWork ? (
            <Switch
              size="xs"
              label={i18n.t("agents:agentActivity.showTarsWork")}
              checked={props.tarsWork.shown}
              onCheckedChange={(checked) => props.tarsWork?.onShownChange(checked)}
            />
          ) : null}
        </div>
        {props.assignments.length === 0 ? (
          <p className={sx(styles.hint)}>{i18n.t("agents:agentActivity.noOwnWork")}</p>
        ) : filtered.length === 0 ? (
          <p className={sx(styles.hint)}>{i18n.t("agents:agentActivity.agentActivity2")}</p>
        ) : (
          <ul className={sx(agentStyles.workList)}>
            {(expanded ? filtered : filtered.slice(0, 5)).map((row) => {
              const source = original.get(row.id)!;
              const item = row.taskId ? byTask.get(row.taskId) : undefined;
              const blocking = item && getBridgeAttentionTier(item.kind) === "blocking" ? item : undefined;
              const live = row.taskId ? statusByTaskId[row.taskId] : undefined;
              // The run this agent is doing on the task, when Bridge has it.
              const run = row.taskId ? runByTaskId[row.taskId] : undefined;
              const ownRun = run && (!row.workspaceId || run.agentRun.workspaceId === row.workspaceId) &&
                run.agentRun.workflow.name === row.agentName && run.agentRun.createdAt >= row.createdAt ? run : undefined;
              // `live` waits on the user exactly when the task's messages hold an
              // unanswered card (`findTaskPendingDecision`), as on every run surface.
              const runStatus = ownRun ? describeAgentRunStatus(ownRun, agentRunDecisionOf(live)) : null;
              const state = row.endedAt
                ? { label: i18n.t("agents:overview.ended"), tone: "neutral" as const, mark: "stopped" as const }
                : blocking
                  ? { label: BRIDGE_ATTENTION_KIND_LABEL[blocking.kind], tone: "warning" as const, mark: "needs-you" as const }
                : runStatus
                  ? { label: formatAgentRunBadge(runStatus), tone: runStatus.tone, mark: runStatus.mark.state }
                : live
                  ? { label: BRIDGE_STATUS_LABELS[live], tone: BRIDGE_STATUS_TONES[live], mark: bridgeStatusToWorkState(live) }
                  : { label: ASSIGNMENT_STATE_LABELS[row.state], tone: ASSIGNMENT_STATE_TONES[row.state], mark: ASSIGNMENT_WORK_STATES[row.state] };
              const body = <WorkRowBody row={source} attention={blocking} run={ownRun} state={state} />;
              return (
                <li key={row.id} className={sx(agentStyles.workItem)}>
                  {source.taskId ? (
                    <Button
                      layout="host"
                      variant="quiet"
                      press="none"
                      xstyle={[agentStyles.workRow, transition.colors, focusRing.ringInset]}
                      title={i18n.t("agents:agentActivity.title", { value1: row.assignment })}
                      onClick={() => openAssignmentTask(source, blocking && taskAttentionTarget(blocking))}
                    >
                      {body}
                    </Button>
                  ) : (
                    <div className={sx(agentStyles.workRow)} title={row.assignment}>{body}</div>
                  )}
                  {props.onRestore && source.state === "failed" && !source.endedAt ? (
                    <div className={sx(agentStyles.retry)}>
                      <Button size="sm" variant="secondary" onClick={() => props.onRestore?.(source.assignment)}>
                        {i18n.t("agents:overview.restore")}
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {filtered.length > 5 ? (
          <Button variant="quiet" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? i18n.t("agents:overview.fewer") : i18n.t("agents:overview.more")}
          </Button>
        ) : null}
      </section>
      {hasResultsSource ? <RecentResults assignments={props.assignments} /> : null}
    </section>
  );
}

/**
 * One assignment: its first line and its state as a badge, then where the
 * run stands (plan or stage) and when it started. Each row subscribes only
 * to its task's live plan.
 */
function WorkRowBody(props: { attention?: BridgeAttentionItem; row: AgentAssignment; run: AgentRunDetail | undefined; state: { label: string; tone: BadgeTone; mark: WorkState } }) {
  useTranslation();
  const plan = useAgentRunProgress(props.run);
  const progress = props.run ? describeAgentRunProgress(props.run, plan) : null;
  const started = new Date(props.row.createdAt);
  const detail = props.attention?.detail ?? props.row.detail;
  const context = [props.attention?.workspaceName ?? props.row.branch, progress].filter(Boolean).join(" · ");
  const startedValid = !Number.isNaN(started.getTime());
  return (
    <>
      <span className={sx(agentStyles.workLine)}>
        <span className={sx(agentStyles.workTitle)}>{props.row.assignment.split("\n")[0]}</span>
        <Badge size="md" tone={props.state.tone} xstyle={agentStyles.description}>
          <StateMark state={props.state.mark} size="xs" motion="still" />
          {props.state.label}
        </Badge>
      </span>
      {detail ? <span className={sx(agentStyles.excerpt)}>{detail}</span> : null}
      {context || startedValid ? (
        // Where the run stands leads; without it the start time takes the line.
        <span className={sx(agentStyles.workLine)}>
          {context ? <span className={sx(agentStyles.workMeta)}>{context}</span> : null}
          {startedValid ? (
            <span className={sx(context ? agentStyles.workWhen : agentStyles.workMeta)} title={formatDateTime(started)}>{formatTimeAgo(started)}</span>
          ) : null}
        </span>
      ) : null}
    </>
  );
}

const BRIDGE_STATUS_TONES: Readonly<Record<BridgeTaskStatus, BadgeTone>> = {
  "waiting-input": "warning",
  "waiting-approval": "warning",
  error: "danger",
  // A quiet turn is still working (Bridge's rule): no warning, only its words say it went quiet.
  stalled: "accent",
  running: "accent",
  idle: "neutral",
};

/** Each assignment state as a shared work state, for `StateMark`; a live task status uses Bridge's. */
const ASSIGNMENT_WORK_STATES: Readonly<Record<AgentAssignment["state"], WorkState>> = {
  preparing: "working",
  started: "idle",
  failed: "failed",
  interrupted: "halted",
};

const ASSIGNMENT_STATE_TONES: Readonly<Record<AgentAssignment["state"], BadgeTone>> = {
  preparing: "accent",
  started: "neutral",
  failed: "danger",
  interrupted: "warning",
};

const BRIDGE_STATUS_LABELS: Readonly<Record<BridgeTaskStatus, string>> = {
  get "waiting-input"() { return i18n.t("agents:agentActivity.waitingInput"); },
  get "waiting-approval"() { return i18n.t("agents:agentActivity.waitingApproval"); },
  get error() { return i18n.t("agents:agentActivity.error"); },
  get stalled() { return i18n.t("agents:agentActivity.stalled"); },
  get running() { return i18n.t("agents:agentActivity.running"); },
  get idle() { return i18n.t("agents:agentActivity.idle"); },
};
