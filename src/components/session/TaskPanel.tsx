import { ChevronDown, ChevronRight, Network, Terminal } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { AgentRunDecisionLog } from "@/components/agent-runs/AgentRunDecisionLog";
import { TaskRunHistory, useLinkedTaskRun } from "./TaskRunHistory";
import { TaskRunPicker } from "./TaskRunPicker";
import { TaskTurnPlan } from "./TaskTurnPlan";
import { i18n, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { vars } from "../aui/tokens/tokens.stylex";
import { sx } from "../aui/utils/stylex";
import { localStack } from "@/lib/ui-layers.stylex";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RightRailPanelHeader, RightRailPanelTitle } from "@/components/layout/RightRailPanelShell";
import { formatWorkQueueWorkspaceLabel } from "@/components/layout/RepositoryWorkspaceSidebar.utils";
import { FlowPanel } from "@/components/agents/FlowPanel";
import { AgentRunPanel } from "@/components/agent-runs/AgentRunPanel";
import { WakeUpSection } from "@/components/agent-runs/WakeUpSection";
import { useNow } from "@/components/agent-runs/useAgentRun";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { isActiveAgentRunState } from "@/lib/agent-runs/domain";
import { untitledTaskTitle } from "@/lib/task-context/attached-task-context";
import { isTaskManaged } from "@/lib/tasks";
import { useAppStore } from "@/store/app.store";
import type { AppState } from "@/store/app-store.types";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { useAgentRunsStore, useTaskAgentRun } from "@/store/agent-runs-store";
import { hasAgentOrigin } from "@/lib/agent-runs/agent-run";
import { BackgroundTasksSection, useTaskBackground } from "./BackgroundTasksSection";
import { TaskResultReviews } from "./TaskResultReviews";
import { SubagentsSection } from "./SubagentsSection";
import { TaskPanelEmpty } from "./TaskPanelEmpty";
import { TaskPanelSummary } from "./TaskPanelSummary";
import { TurnActivityHistory, useTaskTurnHistory } from "./TurnActivityHistory";
import {
  buildTaskPanelStatus,
  describeTaskActivityNow,
  parseTaskPendingRequests,
  taskPendingRequestsKey,
} from "./task-panel-state";
import type { ProviderTurnActivitySnapshot, RetainedTurnActivity } from "@/lib/providers/turn-status";
import type { ChatMessage } from "@/types/chat";

const NO_MESSAGES: ChatMessage[] = [];

type TaskPanelSettled = readonly [ChatMessage[], ProviderTurnActivitySnapshot | null, RetainedTurnActivity | null];
const NO_SETTLED: TaskPanelSettled = [NO_MESSAGES, null, null];

/**
 * What only a settled turn needs: the messages (its answer, files and ending)
 * and its activity snapshots. While a turn runs and the panel follows it, it
 * reads none of them, so a streaming turn's text deltas never re-render it;
 * the open requests and the live turn's prompt come from their own selectors.
 */
export function selectTaskPanelSettled(taskId: string, followsSettledTurn: boolean) {
  return (state: Pick<AppState, "messagesByTask" | "activeTurnIdsByTask" | "providerTurnActivityByTask" | "retainedTurnActivityByTask">): TaskPanelSettled =>
    followsSettledTurn || !state.activeTurnIdsByTask[taskId]
      ? [
          state.messagesByTask[taskId] ?? NO_MESSAGES,
          state.providerTurnActivityByTask[taskId] ?? null,
          state.retainedTurnActivityByTask[taskId] ?? null,
        ]
      : NO_SETTLED;
}

/** The record views under the summary, in the order their tabs are drawn. */
export const TASK_PANEL_SECTIONS = ["steps", "outputs", "activity"] as const;
export type TaskPanelSection = (typeof TASK_PANEL_SECTIONS)[number];

function isTaskPanelSection(value: unknown): value is TaskPanelSection {
  return TASK_PANEL_SECTIONS.some((section) => section === value);
}

function taskPanelSectionLabel(section: TaskPanelSection) {
  switch (section) {
    case "activity":
      return i18n.t("session:taskPanel.activity");
    case "steps":
      return i18n.t("session:taskPanel.steps");
    case "outputs":
      return i18n.t("session:taskPanel.outputs");
  }
}

/**
 * The right rail's Task panel, one scrolling column read top to bottom: where
 * the task stands (one line, from the one status function), what the user
 * must do when something waits on them, the result or why it stopped, the
 * conditions still open, then the record views (overview, outputs and
 * activity) one tab at a time. A caption under the bar
 * names the task and its workspace, so switching tasks never leaves the panel
 * ambiguous.
 */
export function TaskPanel() {
  useTranslation();
  const workspaceId = useAppStore((state) => state.activeWorkspaceId);
  const taskId = useAppStore((state) => state.activeTaskId);
  const repositoryPath = useAppStore((state) => state.repositoryPath);
  const task = useAppStore((state) =>
    state.tasks.find((item) => item.id === state.activeTaskId),
  );
  const workspaceLabel = useAppStore(selectTaskPanelWorkspaceLabel);
  const latestAgentRun = useTaskAgentRun(workspaceId, taskId);
  const runFocus = useAppStore((state) => state.focusAgentRunRequest?.taskId === taskId ? state.focusAgentRunRequest : null);
  const localRun = useAgentRunsStore((state) => runFocus ? state.details[runFocus.agentRunId] : undefined);
  const bridgeRun = useBridgeAgentRunsStore((state) => runFocus ? state.details[runFocus.agentRunId] : undefined);
  const linked = useLinkedTaskRun(workspaceId, taskId, runFocus, localRun ?? bridgeRun ?? (latestAgentRun?.agentRun.id === runFocus?.agentRunId ? latestAgentRun : undefined));
  if (!workspaceId || !taskId || !task) {
    return <TaskPanelEmpty hasWorkspace={Boolean(workspaceId)} />;
  }
  return (
    <TaskPanelView
      key={`${workspaceId}:${taskId}`}
      workspaceId={workspaceId}
      taskId={taskId}
      repositoryPath={repositoryPath}
      managed={isTaskManaged(task)}
      taskTitle={untitledTaskTitle(task.title)}
      workspaceLabel={workspaceLabel}
      agentRun={latestAgentRun}
      runFocus={runFocus}
      linkedRun={linked}
    />
  );
}

/**
 * The caption's workspace: one identifier, as the work queue names it — the
 * name the user gave the workspace, else its branch.
 */
export function selectTaskPanelWorkspaceLabel(
  state: Pick<AppState, "activeWorkspaceId" | "workspaces" | "workspaceBranchById" | "workspaceDefaultById">,
) {
  const id = state.activeWorkspaceId;
  return formatWorkQueueWorkspaceLabel({
    name: state.workspaces.find((workspace) => workspace.id === id)?.name ?? "",
    branch: state.workspaceBranchById[id],
    isDefault: Boolean(state.workspaceDefaultById[id]),
  });
}

// Session-only choices, bounded independently of the workspace history.
const lastSections = new Map<string, TaskPanelSection>();

/** The turn picker belongs to Activity. It never changes the run in Overview or Outputs. */
export function TaskPanelView(props: {
  workspaceId: string;
  taskId: string;
  repositoryPath: string | null;
  /** A managed task's subagents are read-only until the user takes over. */
  managed: boolean;
  /** The caption: the task's title and its workspace's one-word name. */
  taskTitle: string;
  workspaceLabel: string;
  agentRun: AgentRunDetail | undefined;
  linkedRun?: AgentRunDetail | null;
  runFocus?: AppState["focusAgentRunRequest"];
}) {
  useTranslation();
  const { workspaceId, taskId, repositoryPath, agentRun } = props;
  const history = useTaskTurnHistory(workspaceId, taskId);
  const hasBackground = useTaskBackground(taskId).rows.length > 0;
  const agentMode = hasAgentOrigin(agentRun?.agentRun);
  const workspaceLabel = agentMode && props.workspaceLabel === props.taskTitle ? "" : props.workspaceLabel;
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  const taskKey = JSON.stringify([workspaceId, taskId]);
  const [section, setSection] = useState<TaskPanelSection>(() => lastSections.get(taskKey) ?? "steps");
  const [expanded, setExpanded] = useState({ subagents: false, background: false });
  const { runFocus, linkedRun } = props;
  const historical = Boolean(runFocus && runFocus.agentRunId !== agentRun?.agentRun.id);
  const [openedFor, setOpenedFor] = useState<AppState["focusAgentRunRequest"]>();
  const focusingRun = Boolean(runFocus && runFocus !== openedFor);
  const shownSection = focusingRun ? "steps" : section;
  const turnSelection = shownSection === "activity" && !historical ? selectedTurnId : null;
  const liveTurnId = useAppStore((state) => state.activeTurnIdsByTask[taskId] ?? null);
  const prInfo = useAppStore((state) => state.workspacePrInfoById[workspaceId]);
  // Strings and a primitive: equal across text deltas, so they re-render nothing.
  const pendingKey = useAppStore((state) =>
    taskPendingRequestsKey(state.messagesByTask[taskId] ?? NO_MESSAGES, state.activeTurnIdsByTask[taskId] ?? null),
  );
  const livePending = useAppStore((state) => {
    const live = state.activeTurnIdsByTask[taskId];
    const snapshot = state.providerTurnActivityByTask[taskId];
    return live && snapshot?.turnId === live ? (snapshot.pendingInteraction ?? null) : null;
  });
  const activityNow = useAppStore((state) =>
    describeTaskActivityNow(state.providerTurnActivityByTask[taskId], state.activeTurnIdsByTask[taskId] ?? null),
  );
  const [messages, activity, retained] = useAppStore(
    useShallow(selectTaskPanelSettled(taskId, turnSelection !== null)),
  );
  const pending = useMemo(() => parseTaskPendingRequests(pendingKey), [pendingKey]);
  const now = useNow(Boolean(agentRun && isActiveAgentRunState(agentRun.agentRun.state)));
  const turns = history.state.status === "ready" ? history.state.data.turns : null;
  const view = useMemo(
    () => buildTaskPanelStatus({
      messages,
      liveTurnId,
      activity,
      retained,
      history: turns,
      agentRun,
      prInfo,
      selectedTurnId: turnSelection,
      now,
      pending,
      livePending,
    }),
    // The state's reasons and labels are translated.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, liveTurnId, activity, retained, turns, agentRun, prInfo, turnSelection, now, pending, livePending, i18n.language],
  );
  const runDetailsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusingRun || !runFocus || !runDetailsRef.current || (historical && linkedRun === undefined)) return;
    setOpenedFor(runFocus);
    setSection("steps");
    runDetailsRef.current.scrollIntoView({ block: "nearest" });
    runDetailsRef.current.focus({ preventScroll: true });
    if (runFocus.notificationId && (!historical || linkedRun)) {
      void useAppStore.getState().markNotificationRead({ id: runFocus.notificationId });
    }
  }, [focusingRun, runFocus, historical, linkedRun]);
  function choose(next: TaskPanelSection) {
    setSection(next);
    lastSections.delete(taskKey);
    lastSections.set(taskKey, next);
    if (lastSections.size > 100) lastSections.delete(lastSections.keys().next().value!);
  }
  function selectRun(agentRunId: string | null) {
    const state = useAppStore.getState();
    if (state.activeTaskId !== taskId || state.activeWorkspaceId !== workspaceId) return;
    setSelectedTurnId(null);
    choose("steps");
    useAppStore.setState({
      focusAgentRunRequest: agentRunId ? { taskId, agentRunId, nonce: (state.focusAgentRunRequest?.nonce ?? 0) + 1 } : null,
    });
  }
  const older = linkedRun && historical ? <TaskRunHistory key={linkedRun.agentRun.id} detail={linkedRun} section={shownSection} /> : null;
  return (
    <div className={sx(styles.root)}>
      <RightRailPanelHeader>
        <RightRailPanelTitle panelId="task" />
      </RightRailPanelHeader>
      <div className={sx(styles.body)} data-testid="task-panel-scroll">
        <p
          className={sx(styles.caption)}
          title={[props.taskTitle, workspaceLabel].filter(Boolean).join(" · ")}
        >
          <span className={sx(styles.captionTitle)}>{props.taskTitle}</span>
          {workspaceLabel ? (
            <>
              {" "}
              <span aria-hidden="true" className={sx(styles.captionSeparator)}>·</span>
              {" "}
              <span className={sx(styles.captionWorkspace)}>{workspaceLabel}</span>
            </>
          ) : null}
        </p>
        <TaskPanelSummary
          workspaceId={workspaceId}
          taskId={taskId}
          view={view}
          historical={historical}
          activityNow={activityNow}
          agentRun={agentRun}
          onShowLatest={() => setSelectedTurnId(null)}
          onShowHistory={!historical && shownSection !== "activity" ? () => {
            setSelectedTurnId(null);
            choose("activity");
          } : undefined}
        />
        <TaskRunPicker
          workspaceId={workspaceId}
          taskId={taskId}
          current={agentRun}
          selected={historical ? runFocus?.agentRunId : undefined}
          linked={linkedRun}
          onSelect={selectRun}
        />
        {historical && runFocus ? (
          <div ref={runDetailsRef} tabIndex={-1} className={sx(styles.linked)} data-testid="task-linked-run">
            <p role="status" className={sx(styles.notice)}>
              {linkedRun ? i18n.t("session:taskPanel.pastRun", { id: runFocus.agentRunId })
                : linkedRun === null ? i18n.t("session:taskPanel.missingRun") : i18n.t("session:taskResultReviews.taskResultReviews5")}
            </p>
            <Button size="xs" variant="secondary" onClick={() => {
              if (useAppStore.getState().focusAgentRunRequest === runFocus) {
                selectRun(null);
              }
            }}>{i18n.t("session:taskPanel.currentTask")}</Button>
          </div>
        ) : null}
        <Tabs
          variant="line"
          size="xs"
          value={shownSection}
          onValueChange={(value) => {
            if (isTaskPanelSection(value)) choose(value);
          }}
          xstyle={styles.tabs}
          data-testid="task-sections"
        >
          <TabsList aria-label={i18n.t("session:taskPanel.sections")} xstyle={styles.tabList}>
            {TASK_PANEL_SECTIONS.map((item) => (
              <TabsTrigger key={item} value={item} xstyle={styles.tab} data-testid={`task-section-${item}`}>
                {taskPanelSectionLabel(item)}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="steps" xstyle={[styles.section, styles.sectionPadded]}>
            {historical ? older : (
              <>
                {agentRun ? (
                  <div ref={runDetailsRef} tabIndex={-1}><AgentRunPanel key={agentRun.agentRun.id} taskId={taskId} detail={agentRun} /></div>
                ) : (
                  <>
                    <TaskTurnPlan taskId={taskId} />
                    <FlowPanel workspaceId={workspaceId} taskId={taskId} repositoryPath={repositoryPath} />
                  </>
                )}
                <WakeUpSection workspaceId={workspaceId} taskId={taskId} />
                {(["subagents", "background"] as const).map((name) => {
                  if (agentMode && (name === "background" ? !hasBackground : !repositoryPath)) return null;
                  const open = expanded[name];
                  const Mark = name === "background" ? Terminal : Network;
                  const Chevron = open ? ChevronDown : ChevronRight;
                  const label = name === "background" ? i18n.t("session:backgroundTasks.title") : i18n.t("session:taskPanel.subagents");
                  const group = (content: ReactNode) => (
                    <div className={sx(styles.group)} key={name}>
                      <Button
                        variant="quiet"
                        size="xs"
                        xstyle={styles.disclosure}
                        data-testid={`task-section-${name}`}
                        aria-expanded={open}
                        onClick={() => setExpanded((previous) => ({ ...previous, [name]: !previous[name] }))}
                      >
                        <Mark aria-hidden />{label}<Chevron aria-hidden />
                      </Button>
                      {open ? <section aria-label={label}>{content}</section> : null}
                    </div>
                  );
                  if (name === "background") return group(<BackgroundTasksSection workspaceId={workspaceId} taskId={taskId} />);
                  if (!repositoryPath) return group(<p className={sx(styles.notice)}>{i18n.t("session:taskPanel.taskPanelView")}</p>);
                  const agents = (
                    <SubagentsSection key={name} workspaceId={workspaceId} taskId={taskId} repositoryPath={repositoryPath}
                      readOnly={props.managed} renderGroup={agentMode ? group : undefined} />
                  );
                  return agentMode ? agents : group(agents);
                })}
              </>
            )}
          </TabsContent>
          <TabsContent value="outputs" xstyle={[styles.section, styles.sectionPadded]}>
            {historical ? older : <TaskResultReviews workspaceId={workspaceId} taskId={taskId} />}
          </TabsContent>
          <TabsContent value="activity" xstyle={[styles.section, historical && styles.sectionPadded]}>
            {historical ? older : (
              <>
                <TurnActivityHistory
                  workspaceId={workspaceId}
                  taskId={taskId}
                  history={history}
                  selected={selectedTurnId}
                  onSelect={setSelectedTurnId}
                />
                {agentRun && !turnSelection ? <AgentRunDecisionLog key={agentRun.agentRun.id} detail={agentRun} /> : null}
              </>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

const styles = stylex.create({
  root: { display: "flex", flexDirection: "column", height: "100%", minHeight: 0 },
  // One scrolling column: the summary on top, then the tabs and the selected
  // view. Nothing inside it scrolls on its own, so a wheel anywhere moves it.
  body: {
    display: "flex",
    flex: "1 1 0",
    flexDirection: "column",
    minHeight: 0,
    minWidth: 0,
    overflowY: "auto",
  },
  // One line, starting on the panel title's edge. The workspace gives way
  // first when the rail is narrow; the title keeps the room it can.
  caption: {
    alignItems: "baseline",
    display: "flex",
    flexShrink: 0,
    fontSize: vars["--aui-font-size-body"],
    gap: vars["--aui-space-4"],
    lineHeight: vars["--aui-line-height-tight"],
    margin: 0,
    minWidth: 0,
    paddingBlockStart: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
    whiteSpace: "nowrap",
  },
  captionTitle: {
    color: vars["--aui-color-text"],
    fontWeight: vars["--aui-font-weight-medium"],
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  captionSeparator: { color: vars["--aui-color-text-muted"], flexShrink: 0 },
  captionWorkspace: {
    color: vars["--aui-color-text-muted"],
    flexShrink: 4,
    minWidth: "6ch",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  linked: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    paddingInline: vars["--aui-space-12"],
    gap: vars["--aui-space-8"],
    overflowWrap: "anywhere",
  },
  group: { display: "flex", flexDirection: "column", minWidth: 0, gap: vars["--aui-space-8"] },
  disclosure: { justifyContent: "flex-start", paddingInline: 0, width: "100%" },
  notice: {
    margin: 0,
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
    color: vars["--aui-color-text-muted"],
  },
  tabs: {
    flexShrink: 0,
    gap: 0,
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  // The strip stays at the top of the column while the selected view scrolls
  // under it. A rail narrower than the three labels scrolls the strip sideways
  // instead of clipping Outputs. Like the Changes panel's view bar, a line
  // strip gets air above it and none below: its baseline is the divider
  // between the summary and the selected view.
  tabList: {
    backgroundColor: vars["--aui-color-surface"],
    borderRadius: 0,
    gap: vars["--aui-space-16"],
    insetBlockStart: 0,
    minWidth: 0,
    overflowX: "auto",
    overflowY: "hidden",
    paddingBlockEnd: 0,
    paddingBlockStart: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
    position: "sticky",
    scrollbarWidth: "none",
    zIndex: localStack["--stave-stack-overlay"],
  },
  tab: { flex: "none", paddingInline: 0 },
  section: { display: "flex", flexDirection: "column", minWidth: 0, paddingBlockEnd: vars["--aui-space-16"] },
  sectionPadded: {
    gap: vars["--aui-space-20"],
    paddingBlockStart: vars["--aui-space-12"],
    paddingInline: vars["--aui-space-12"],
  },
});
