import { TaskUnreadDot, TaskReadMenu, withUnreadName } from "@/components/session/TaskReadIndicator";
import { useUnreadTaskIds } from "@/lib/task-read-state-client";
import { PullRequestStackSlot } from "./pull-request/PullRequestStackSlot";
import { pullRequestStackRevision } from "./pull-request/use-pull-request-stack";
import { BridgeVirtualCardTasks, type BridgeVirtualRowProps } from "./BridgeVirtualCardTasks";
import { createPortal } from "react-dom";
import { bridgeSelectionRowMarker } from "./bridge-selection.stylex";
import { BridgeSelectionCheckbox, useBridgeSelectionRows } from "./BridgeSelection";
import { i18n, useTranslation } from "@/i18n";
import { formatTimeAgo } from "@/i18n/format";
import { BridgeAgentRunStrip, useBridgeActiveAgentRun } from "@/components/agent-runs/BridgeAgentRunStrip";
import { hasAgentOrigin } from "@/lib/agent-runs/agent-run";
import { agentRunDecisionOfMessages, describeAgentRunStatus, formatAgentRunBadge } from "@/lib/agent-runs/agent-run-status";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { ArrowRight, GitBranch, Moon } from "lucide-react";
import { WORK_STATE } from "@/components/aui/components/state-vocabulary";
import { StateMark } from "@/components/aui/components/StateMark";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { BridgeTaskActivityLine } from "@/components/layout/BridgeTaskActivityLine";
import { BRIDGE_ATTENTION_KIND_LABEL } from "@/lib/bridge/bridge-vocabulary";
import {
  BridgeTaskControlPanel,
  type BridgeTaskControlTarget,
} from "@/components/layout/BridgeTaskControlPanel";
import { PrStatusIcon } from "@/components/layout/PrStatusIcon";
import { prToneBadgeStyles } from "@/components/layout/pr-status.styles";
import { ProviderMark } from "@/components/system/ProviderMark";
import { Badge } from "@/components/aui/components/Badge";
import { AgentAvatar } from "@/components/agents/AgentAvatar";
import { useAgentAssignmentsStore } from "@/store/agent-assignments-store";
import { useBridgeWorkspaceShell } from "@/store/bridge-workspace-shells-store";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { transition } from "@/components/aui/recipes/transition";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import { cardStyles as styles } from "./bridge-workspace-card.styles";
import {
  normalizeBridgeSearchQuery,
  orderBridgeCardTaskRows,
} from "@/lib/bridge/card-task-rows";
import { SearchHighlight } from "@/components/system/SearchHighlight";
import { getProviderLabel } from "@/lib/providers/model-catalog";
import type { WorkspaceShellSummary } from "@/lib/db/workspaces.db";
import {
  getBridgeAttentionTier,
  type BridgeAttentionItem,
  type BridgeAttentionKind,
} from "@/lib/bridge/attention-projection";
import { orderByWorkAttention, rankWorkAttention } from "@/lib/bridge/work-attention-order";
import {
  classifyTaskStatus,
  resolveBridgeTaskSurfaceStatus,
  compareBridgeTaskStatus,
  bridgeStatusToWorkState,
  type BridgeDisplayStatus,
  type BridgeTaskStatus,
} from "@/lib/bridge/task-status";
import {
  classifyBridgeWorkspaceActivity,
  hasBridgeLiveTask,
  isPhantomDefaultWorkspace,
  matchesBridgeBoardFilter,
  resolveBridgeWorkspaceActivityAt,
  selectBridgeOpenTasks,
  type BridgeBoardFilter,
  type BridgeWorkspaceActivity,
} from "@/lib/bridge/workspace-activity";
import { PR_STATUS_VISUAL, type WorkspacePrStatus } from "@/lib/pr-status";
import { formatBranchLabel } from "@/lib/source-control-branch-label";
import { ActivityTimestamp } from "@/components/system/ActivityTimestamp";
import {
  resolveWorkspaceTodoStatus,
  type WorkspaceTodoItem,
} from "@/lib/workspace-information";
import { useAppStore } from "@/store/app.store";
import { isDefaultWorkspaceName } from "@/store/repository.utils";
import { BridgeTarsOwnerLabel } from "@/components/tars/bridge-tars-owner";
import type { ChatMessage, Task } from "@/types/chat";

/** Above this many shown tasks a card windows its expanded task list. */
const BRIDGE_CARD_TASK_WINDOW_THRESHOLD = 80;
const EMPTY_TASKS: Task[] = [];
const EMPTY_MESSAGES: ChatMessage[] = [];
const EMPTY_MESSAGES_BY_TASK: Record<string, ChatMessage[]> = {};
const EMPTY_MESSAGE_COUNT_BY_TASK: Record<string, number> = {};
const EMPTY_ACTIVE_TURN_IDS_BY_TASK: Record<string, string | undefined> = {};
const EMPTY_TODOS: WorkspaceTodoItem[] = [];

/** How many task chips a card shows before folding the rest away. */
const BRIDGE_CARD_TASK_LIMIT = 3;

export type BridgeWorkspaceCardView = {
  id: string;
  name: string;
  isDefault: boolean;
  branch?: string;
};

export type BridgeWorkspaceCardVisibility = {
  visible: boolean;
  /** Suppressed as a fabricated default row rather than filtered out. */
  isPhantom: boolean;
  activity: BridgeWorkspaceActivity;
  activityAt: string | null;
  /**
   * The most urgent known status among the card's open tasks (null when none
   * has runtime state yet). The board orders cards with it through the shared
   * Work queue rule.
   */
  leadingStatus: BridgeTaskStatus | null;
  taskKeys: string[];
};

type BridgeCardTaskView = {
  task: Task;
  status: BridgeDisplayStatus;
  updatedLabel: string;
};

export function getBridgeWorkspaceKey(repositoryPath: string, workspaceId: string) {
  return JSON.stringify([repositoryPath, workspaceId]);
}

export function getBridgeTaskKey(
  repositoryPath: string,
  workspaceId: string,
  taskId: string,
) {
  return JSON.stringify([repositoryPath, workspaceId, taskId]);
}

export function formatBridgeWorkspaceName(name: string, branch?: string) {
  if (isDefaultWorkspaceName(name)) {
    const branchLabel = formatBranchLabel(branch);
    return branchLabel ? i18n.t("bridge:bridgeWorkspaceCard.defaultValue", { branchLabel: branchLabel }) : i18n.t("bridge:bridgeWorkspaceCard.default");
  }
  return name;
}

/** The task's provider mark, named on hover and to assistive tech. */
export function BridgeProviderIcon({ provider }: { provider: Task["provider"] }) {
  const { t: tI18n } = useTranslation(["bridge"]);
  const label = getProviderLabel({ providerId: provider });
  return (
    <span className={sx(styles.providerMark)}>
      <ProviderMark
        providerId={provider}
        size="sm"
        xstyle={styles.providerIcon}
        label={tI18n("bridge:bridgeWorkspaceCard.valueProvider", { label })}
      />
    </span>
  );
}

function BridgeCardPrBadge({ status }: { status: WorkspacePrStatus | null }) {
  const { t: tI18n } = useTranslation(["bridge"]);
  if (!status || status === "no_pr") {
    return null;
  }
  const visual = PR_STATUS_VISUAL[status];
  return (
    <Badge
      xstyle={[styles.chip, prToneBadgeStyles[visual.tone]]}
      title={tI18n("bridge:bridgeWorkspaceCard.pullRequestValue", { value1: visual.label })}
      tone="neutral"
    >
      <PrStatusIcon status={status} />
      {visual.label}
    </Badge>
  );
}

export function BridgeWorkspaceCard(args: {
  mountTarget?: HTMLElement | null;
  repositoryPath: string;
  repositoryName: string;
  workspace: BridgeWorkspaceCardView;
  isCurrentRepository: boolean;
  repositoryCollapsed?: boolean;
  filter: BridgeBoardFilter;
  searchQuery: string;
  nowMs: number;
  attentionItems: BridgeAttentionItem[];
  expandedTaskKey: string | null;
  cardKey: string;
  onOpenTask: (target: {
    repositoryPath: string;
    workspaceId: string;
    taskId: string;
  }) => void;
  onOpenWorkspace: (target: {
    repositoryPath: string;
    workspaceId: string;
  }) => void;
  onToggleTaskControl: (target: BridgeTaskControlTarget) => void;
  onVisibilityChange: (
    cardKey: string,
    visibility: BridgeWorkspaceCardVisibility,
  ) => void;
}) {
  const { t: tI18n } = useTranslation(["bridge"]);
  const taskKeyFor = (taskId: string) =>
    getBridgeTaskKey(args.repositoryPath, args.workspace.id, taskId);
  const taskRowKey = useCallback(
    (row: { task: { id: string } }) => getBridgeTaskKey(args.repositoryPath, args.workspace.id, row.task.id),
    [args.repositoryPath, args.workspace.id],
  );
  const [
    activeRepositoryPath,
    activeWorkspaceId,
    activeTasks,
    activeMessagesByTask,
    activeMessageCountByTask,
    activeTurnIdsByTask,
    activeOpenTaskTabIds,
    providerTurnActivityByTask,
    runtimeState,
    prStatus,
    activeTodos,
    lastActiveAt,
  ] = useAppStore(
    useShallow((state) => {
      const isActive =
        state.repositoryPath === args.repositoryPath &&
        state.activeWorkspaceId === args.workspace.id;
      return [
        state.repositoryPath,
        state.activeWorkspaceId,
        isActive ? state.tasks : EMPTY_TASKS,
        isActive ? state.messagesByTask : EMPTY_MESSAGES_BY_TASK,
        isActive ? state.messageCountByTask : EMPTY_MESSAGE_COUNT_BY_TASK,
        isActive ? state.activeTurnIdsByTask : EMPTY_ACTIVE_TURN_IDS_BY_TASK,
        isActive ? state.openTaskTabIds : null,
        state.providerTurnActivityByTask,
        state.workspaceRuntimeCacheById[args.workspace.id] ?? null,
        state.workspacePrInfoById[args.workspace.id]?.derived ?? null,
        isActive
          ? state.workspaceInformation.todos
          : (state.workspaceRuntimeCacheById[args.workspace.id]
              ?.workspaceInformation.todos ?? EMPTY_TODOS),
        state.workspaceLastActiveAtById[args.workspace.id] ?? null,
      ] as const;
    }),
  );

  const workspacePath = useAppStore((state) => state.workspacePathById[args.workspace.id]);
  // Re-read the stack only when the PR itself changed, not on every status poll.
  const prRevision = useAppStore((state) => pullRequestStackRevision(state.workspacePrInfoById[args.workspace.id]?.pr));
  const prUrl = useAppStore((state) => state.workspacePrInfoById[args.workspace.id]?.pr?.url);
  const [showAllTasks, setShowAllTasks] = useState(false);

  const isActiveWorkspace =
    activeRepositoryPath === args.repositoryPath &&
    activeWorkspaceId === args.workspace.id;
  const hasRuntimeState = isActiveWorkspace || Boolean(runtimeState);

  // An unopened workspace's task list comes from the shared Bridge read, the
  // same entry the task table uses.
  const shellEntry = useBridgeWorkspaceShell(args.workspace.id, !hasRuntimeState);
  const loadedShell: WorkspaceShellSummary | null | undefined =
    shellEntry?.status === "loaded" ? shellEntry.shell : undefined;
  const didShellLoadFail = shellEntry?.status === "failed";

  const taskState = useMemo(() => {
    if (isActiveWorkspace) {
      return {
        hasRuntimeState: true,
        tasks: activeTasks,
        messagesByTask: activeMessagesByTask,
        messageCountByTask: activeMessageCountByTask,
        activeTurnIdsByTask,
        openTaskTabIds: activeOpenTaskTabIds,
      };
    }
    if (runtimeState) {
      return {
        hasRuntimeState: true,
        tasks: runtimeState.tasks,
        messagesByTask: runtimeState.messagesByTask,
        messageCountByTask: runtimeState.messageCountByTask,
        activeTurnIdsByTask: runtimeState.activeTurnIdsByTask,
        openTaskTabIds: runtimeState.openTaskTabIds,
      };
    }
    return {
      hasRuntimeState: false,
      tasks: loadedShell?.tasks ?? EMPTY_TASKS,
      messagesByTask: EMPTY_MESSAGES_BY_TASK,
      messageCountByTask:
        loadedShell?.messageCountByTask ?? EMPTY_MESSAGE_COUNT_BY_TASK,
      activeTurnIdsByTask: EMPTY_ACTIVE_TURN_IDS_BY_TASK,
      // Absent on summaries that predate the field: unknown pane state, not
      // "nothing open".
      openTaskTabIds: loadedShell?.openTaskTabIds ?? null,
    };
  }, [
    activeMessageCountByTask,
    activeMessagesByTask,
    activeOpenTaskTabIds,
    activeTasks,
    activeTurnIdsByTask,
    isActiveWorkspace,
    loadedShell,
    runtimeState, i18n.resolvedLanguage]);

  const openTasks = useMemo(
    () =>
      selectBridgeOpenTasks(taskState.tasks, {
        openTaskTabIds: taskState.openTaskTabIds,
        activeTurnIdsByTask: taskState.activeTurnIdsByTask,
      }),
    [taskState, i18n.resolvedLanguage],
  );

  // Task rows follow the shared Work queue rule (`work-attention-order.ts`),
  // with each task's own most urgent attention item as its reason.
  const rows = useMemo(() => {
    const attentionKindByTaskId = new Map<string, BridgeAttentionKind>();
    for (const item of args.attentionItems) {
      if (item.taskId && !attentionKindByTaskId.has(item.taskId)) attentionKindByTaskId.set(item.taskId, item.kind);
    }
    const views = openTasks.map((task) => {
      const activeTurnId = taskState.activeTurnIdsByTask[task.id] ?? null;
      const rawStatus = taskState.hasRuntimeState
        ? classifyTaskStatus({
            task,
            messages: taskState.messagesByTask[task.id] ?? EMPTY_MESSAGES,
            activeTurnId,
            activity: providerTurnActivityByTask[task.id] ?? null,
          })
        : ("unknown" as const);
      return {
        task,
        status: resolveBridgeTaskSurfaceStatus({ status: rawStatus,
          hasCurrentFailure: args.attentionItems.some((item) => item.taskId === task.id && item.kind === "run-failed"), activeTurnId }),
        updatedLabel: formatTimeAgo(task.updatedAt),
      };
    }) satisfies BridgeCardTaskView[];
    return orderByWorkAttention(views, (row) =>
      rankWorkAttention({
        attentionKind: attentionKindByTaskId.get(row.task.id),
        status: row.status === "unknown" ? undefined : row.status,
        activityAt: row.task.updatedAt,
      }),
    );
  }, [args.attentionItems, openTasks, providerTurnActivityByTask, taskState, i18n.resolvedLanguage]);

  // Counted across every task, archived included. This is evidence that real
  // work happened here, and a workspace whose tasks were all archived still has
  // a history worth keeping on the board. Summing only open tasks would make
  // this strictly weaker than the open-task count and therefore dead weight.
  const messageCount = useMemo(
    () =>
      Object.values(taskState.messageCountByTask).reduce(
        (total, count) => total + count,
        0,
      ),
    [taskState.messageCountByTask, i18n.resolvedLanguage],
  );

  const hasLiveTask = hasBridgeLiveTask({
    rows: rows.map((row) => ({ taskId: row.task.id, status: row.status })),
    activeTurnIdsByTask: taskState.activeTurnIdsByTask,
  });
  const hasBlockingAttention = args.attentionItems.some(
    (attentionItem) => getBridgeAttentionTier(attentionItem.kind) === "blocking",
  );

  const activityAt = useMemo(
    () => resolveBridgeWorkspaceActivityAt({ lastActiveAt, openTasks }),
    [lastActiveAt, openTasks, i18n.resolvedLanguage],
  );
  const activity = classifyBridgeWorkspaceActivity({
    activityAt,
    nowMs: args.nowMs,
    hasLiveTask,
    hasAttentionItems: args.attentionItems.length > 0,
    isActiveWorkspace,
  });

  const displayName = formatBridgeWorkspaceName(
    args.workspace.name,
    args.workspace.branch,
  );

  const isPhantom = isPhantomDefaultWorkspace({
    isDefault: args.workspace.isDefault,
    isCurrentRepository: args.isCurrentRepository,
    isActiveWorkspace,
    openTaskCount: openTasks.length,
    messageCount,
    hasAttentionItems: args.attentionItems.length > 0,
    lastActiveAt,
    // `loadedShell === null` is a resolved answer ("no stored workspace"), which
    // is exactly the fabricated-row case. `undefined` (still loading) and a
    // failed read are not.
    hasResolvedState:
      taskState.hasRuntimeState ||
      (loadedShell !== undefined && !didShellLoadFail),
  });

  // A stored reference: the card re-renders only when an assignment changes.
  const taskAgents = useAgentAssignmentsStore((state) => state.byTaskId);
  // An agent run's strip names the agent and the badge for its lead task, so
  // that row shows neither: never twice, and never "Needs your answer" over "Idle".
  const activeAgentRun = useBridgeActiveAgentRun(args.workspace.id);
  const runLeadTaskId = activeAgentRun && hasAgentOrigin(activeAgentRun.agentRun) ? activeAgentRun.agentRun.leadTaskId : null;
  // A question or an approval the lead task's messages hold unanswered: the
  // run needs your answer. The same derivation as the run's own surfaces.
  const runLeadDecision = activeAgentRun && taskState.hasRuntimeState
    ? agentRunDecisionOfMessages(taskState.messagesByTask[activeAgentRun.agentRun.leadTaskId])
    : null;
  const runLeadLabel =
    activeAgentRun && runLeadTaskId
      ? formatAgentRunBadge(describeAgentRunStatus(activeAgentRun, runLeadDecision))
      : null;
  const matchesFilter = matchesBridgeBoardFilter({
    filter: args.filter,
    activity,
    hasBlockingAttention,
    query: args.searchQuery,
    searchableText: [
      displayName,
      args.repositoryName,
      args.workspace.branch ?? "",
      ...rows.map((row) => row.task.title),
      // Typing an agent's name finds the tasks it runs.
      ...rows.flatMap((row) => (taskAgents[row.task.id] ? [taskAgents[row.task.id]!.agentName] : [])),
    ],
  });
  const visible = matchesFilter && !isPhantom;

  // While searching, matching rows lead and all of them show without
  // expanding the card.
  const normalizedQuery = normalizeBridgeSearchQuery(args.searchQuery);
  const taskRowOrder = orderBridgeCardTaskRows({
    rows,
    limit: BRIDGE_CARD_TASK_LIMIT,
    query: args.searchQuery,
    searchableTextOf: (row) => [
      row.task.title,
      ...(taskAgents[row.task.id] ? [taskAgents[row.task.id]!.agentName] : []),
    ],
  });
  const visibleRows = showAllTasks
    ? taskRowOrder.orderedRows
    : taskRowOrder.orderedRows.slice(0, taskRowOrder.collapsedCount);
  const unreadTaskIds = useUnreadTaskIds(args.workspace.id, visibleRows.map((row) => row.task.id));
  const selectionRows = useMemo(() => visible && !args.repositoryCollapsed ? visibleRows.map((row) => ({
    key: getBridgeTaskKey(args.repositoryPath, args.workspace.id, row.task.id),
    repositoryPath: args.repositoryPath, workspaceId: args.workspace.id, taskId: row.task.id, task: row.task,
    activeTurnId: taskState.activeTurnIdsByTask[row.task.id] ?? null,
  })) : [], [visible, args.repositoryCollapsed, visibleRows, args.repositoryPath, args.workspace.id, taskState.activeTurnIdsByTask]);
  useBridgeSelectionRows(`cards:${args.cardKey}`, selectionRows);
  const hiddenTaskCount = rows.length - visibleRows.length;
  const showSearchMatchNote =
    Boolean(normalizedQuery) && rows.length > 0 && taskRowOrder.noTaskMatched;
  const expandedRow = rows.find(
    (row) => taskKeyFor(row.task.id) === args.expandedTaskKey,
  );
  // The turn's own snapshot, only while that turn is the task's active one.
  const liveActivity = (row: BridgeCardTaskView) => {
    const activeTurnId = taskState.activeTurnIdsByTask[row.task.id];
    const activity = activeTurnId ? providerTurnActivityByTask[row.task.id] : undefined;
    return activity?.turnId === activeTurnId && row.status !== "idle" && row.status !== "unknown"
      ? activity
      : undefined;
  };

  const toggleTaskDisclosure = () => {
    if (
      showAllTasks &&
      expandedRow &&
      taskRowOrder.orderedRows.indexOf(expandedRow) >= taskRowOrder.collapsedCount
    ) {
      args.onToggleTaskControl({
        repositoryPath: args.repositoryPath,
        workspaceId: args.workspace.id,
        taskId: expandedRow.task.id,
        taskTitle: expandedRow.task.title || tI18n("bridge:bridgeWorkspaceCard.untitledTask"),
      });
    }
    setShowAllTasks((current) => !current);
  };

  const taskKeys = useMemo(
    () =>
      visible
        ? rows.map((row) =>
            getBridgeTaskKey(args.repositoryPath, args.workspace.id, row.task.id),
          )
        : [],
    [args.repositoryPath, args.workspace.id, rows, visible, i18n.resolvedLanguage],
  );

  const leadingStatus = rows.reduce<BridgeTaskStatus | null>(
    (best, row) =>
      row.status !== "unknown" && (best === null || compareBridgeTaskStatus(row.status, best) < 0)
        ? row.status
        : best,
    null,
  );

  const { onVisibilityChange, cardKey } = args;
  useEffect(() => {
    onVisibilityChange(cardKey, {
      visible,
      isPhantom,
      activity,
      activityAt,
      leadingStatus,
      taskKeys,
    });
  }, [
    activity,
    activityAt,
    cardKey,
    isPhantom,
    leadingStatus,
    onVisibilityChange,
    taskKeys,
    visible,
  ]);

  const todoProgress = useMemo(() => {
    const total = activeTodos.length;
    const completed = activeTodos.filter(
      (todo) => resolveWorkspaceTodoStatus(todo) === "completed",
    ).length;
    return { completed, total };
  }, [activeTodos, i18n.resolvedLanguage]);

  // The disclosure is the list's last item, so it counts in every row's set size.
  const hasTaskDisclosure = hiddenTaskCount > 0 || showAllTasks;
  const taskListSize = visibleRows.length + (hasTaskDisclosure ? 1 : 0);
  const renderTaskRow = (row: (typeof visibleRows)[number], index: number, measure?: BridgeVirtualRowProps) => {
    const queued = liveActivity(row)?.admission;
    const state = queued?.state === "queued" ? "queued" : bridgeStatusToWorkState(row.status);
    // A quiet turn keeps the working glyph, but its word is
    // the attention kind's: it has stopped reporting, not halted.
    const statusLabel =
      queued?.state === "queued"
        ? tI18n("bridge:taskActivity.waitingSlot", { count: queued.ahead })
        : row.status === "stalled"
        ? BRIDGE_ATTENTION_KIND_LABEL["turn-stalled"]
        : WORK_STATE[state].label;
    const taskKey = taskKeyFor(row.task.id);
    const isExpanded = args.expandedTaskKey === taskKey;
    const taskTitle = row.task.title || tI18n("bridge:bridgeWorkspaceCard.untitledTask");
    const runLead = row.task.id === runLeadTaskId;
    const taskAgent = runLead ? undefined : taskAgents[row.task.id];
    return (
      <div {...measure} role="listitem" aria-setsize={taskListSize} aria-posinset={index + 1} key={row.task.id} className={sx(styles.selectionRow, bridgeSelectionRowMarker)} data-bridge-select-key={taskKey}>
        <BridgeSelectionCheckbox itemKey={taskKey} title={taskTitle} />
        <span className={sx(styles.taskRowSlot)}>
        <AuiButton
          layout="host"
          id={`bridge-task-trigger-${taskKey}`}
          type="button"
          data-bridge-task-row="true"
          data-task-key={taskKey}
          xstyle={[
            styles.taskRow,
            focusRing.ringInset,
            isExpanded && styles.taskRowExpanded,
          ]}
          aria-expanded={isExpanded}
          aria-label={withUnreadName(
            isExpanded
              ? tI18n("bridge:bridgeWorkspaceCard.hideControlsForTask", { taskTitle, status: runLead ? runLeadLabel : statusLabel })
              : tI18n("bridge:bridgeWorkspaceCard.showControlsForTask", { taskTitle, status: runLead ? runLeadLabel : statusLabel }),
            unreadTaskIds.has(row.task.id),
          )}
          onClick={() =>
            args.onToggleTaskControl({
              repositoryPath: args.repositoryPath,
              workspaceId: args.workspace.id,
              taskId: row.task.id,
              taskTitle,
              turnId:
                taskState.activeTurnIdsByTask[row.task.id] ?? null,
            })
          }
        >
          <BridgeProviderIcon provider={row.task.provider} />
          <span className={sx(styles.taskDetails)}>
            <span className={sx(styles.taskTitle)}>
              <SearchHighlight text={taskTitle} query={normalizedQuery} />
            </span>
            {/* A task in a live turn says what it last did and for how
                long; any other task keeps its last update. */}
            {liveActivity(row) ? (
              <BridgeTaskActivityLine
                activity={liveActivity(row)}
                status={row.status}
              />
            ) : (
              <ActivityTimestamp value={row.task.updatedAt} kind="updated" compact />
            )}
          </span>
          {taskAgent ? (
            <Badge xstyle={styles.chip} title={tI18n("bridge:bridgeWorkspaceCard.runsAsTheValueAgent", { value1: taskAgent.agentName })}>
              <AgentAvatar
                agent={{ id: taskAgent.agentConfigId, name: taskAgent.agentName, appearance: taskAgent.agentAppearance }}
                size="xs"
                aria-label={null}
              />
              {taskAgent.agentName}
            </Badge>
          ) : null}
          <BridgeTarsOwnerLabel workspaceId={args.workspace.id} taskId={row.task.id} xstyle={styles.chip} />
          {runLead ? null : (
            <StateMark
              state={state}
              size="xs"
              showLabel
              xstyle={styles.taskStatus}
              labelXstyle={styles.statusLabel}
              title={tI18n("bridge:bridgeWorkspaceCard.statusUpdated", { status: statusLabel, time: row.updatedLabel })}
              label={statusLabel}
            />
          )}
        </AuiButton>
        {/* Outside the row button, over its leading padding, so the row keeps its alignment. */}
        <TaskUnreadDot workspaceId={args.workspace.id} taskId={row.task.id} decorative xstyle={styles.unreadDot} />
        </span>
        <TaskReadMenu workspaceId={args.workspace.id} taskId={row.task.id} title={taskTitle} />
      </div>
    );
  };

  if (!visible || args.mountTarget === null) {
    return null;
  }

  const branchLabel = formatBranchLabel(args.workspace.branch);

  const card = (
    <article
      data-bridge-workspace-card={args.cardKey}
      className={sx(
        styles.card,
        transition.colors,
        activity === "dormant" && styles.cardDormant,
        expandedRow && styles.cardExpanded,
      )}
      aria-label={tI18n("bridge:bridgeWorkspaceCard.valueWorkspaceInValue", { displayName: displayName, value1: args.repositoryName })}
    >
      <div className={sx(styles.header)}>
        <div className={sx(styles.headerMain)}>
          <div className={sx(styles.titleRow)}>
            <span className={sx(styles.name)}>{displayName}</span>
            {args.workspace.isDefault ? (
              <Badge xstyle={styles.chip}>{tI18n("bridge:bridgeWorkspaceCard.default")}</Badge>
            ) : null}
            {activity === "dormant" ? (
              <span
                className={sx(styles.dormantMark)}
                title={tI18n("bridge:bridgeWorkspaceCard.dormantNoRecordedActivityRecently")}
              >
                <Moon className={sx(styles.dormantIcon)} aria-hidden="true" />
                <VisuallyHidden>{tI18n("bridge:bridgeWorkspaceCard.dormantWorkspace")}</VisuallyHidden>
              </span>
            ) : null}
          </div>
          <div className={sx(styles.metaRow)}>
            <span className={sx(styles.metaPart)}>{args.repositoryName}</span>
            {branchLabel ? (
              <>
                <span aria-hidden="true">·</span>
                <GitBranch className={sx(styles.metaIcon)} aria-hidden="true" />
                <span className={sx(styles.metaPart)}>{branchLabel}</span>
              </>
            ) : null}
          </div>
        </div>
        <BridgeCardPrBadge status={prStatus} />
      </div>

      <PullRequestStackSlot cwd={workspacePath ?? args.repositoryPath} branch={args.workspace.branch} prUrl={prUrl} enabled={Boolean(prStatus && prStatus !== "no_pr")} revision={prRevision} />
      <BridgeAgentRunStrip
        workspaceId={args.workspace.id}
        leadTaskDecision={runLeadDecision}
        onOpen={(taskId) =>
          args.onOpenTask({
            repositoryPath: args.repositoryPath,
            workspaceId: args.workspace.id,
            taskId,
          })
        }
      />

      <div className={sx(styles.tasks)}>
        {showSearchMatchNote ? (
          <p className={sx(styles.searchNote)}>
            {tI18n("bridge:bridgeWorkspaceCard.searchMatchedWorkspaceNotTasks")}
          </p>
        ) : null}
        {rows.length === 0 ? (
          <p className={sx(styles.tasksEmpty)}>
            {taskState.hasRuntimeState || loadedShell !== undefined
              ? tI18n("bridge:bridgeWorkspaceCard.noOpenTasks")
              : didShellLoadFail
                ? tI18n("bridge:bridgeWorkspaceCard.tasksUnavailable")
                : tI18n("bridge:bridgeWorkspaceCard.loadingTasks")}
          </p>
        ) : (
          <div role="list" className={sx(styles.list)}>
            {visibleRows.length > BRIDGE_CARD_TASK_WINDOW_THRESHOLD
              ? <BridgeVirtualCardTasks rows={visibleRows} keyOf={taskRowKey} render={renderTaskRow} />
              : visibleRows.map((row, index) => renderTaskRow(row, index))}
            {hasTaskDisclosure ? (
              <div role="listitem" aria-setsize={taskListSize} aria-posinset={taskListSize}>
                <AuiButton
                  layout="host"
                  type="button"
                  xstyle={[styles.disclosure, focusRing.ringInset]}
                  aria-expanded={showAllTasks}
                  onClick={toggleTaskDisclosure}
                >
                  {showAllTasks
                    ? tI18n("bridge:bridgeWorkspaceCard.showFewer")
                    : tI18n("bridge:bridgeWorkspaceCard.valueMoreTaskvalue", { count: hiddenTaskCount })}
                </AuiButton>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {expandedRow ? (
        <div
          id={`bridge-task-controls-${taskKeyFor(expandedRow.task.id)}`}
          className={sx(styles.controls)}
        >
          <BridgeTaskControlPanel
            target={{
              repositoryPath: args.repositoryPath,
              workspaceId: args.workspace.id,
              taskId: expandedRow.task.id,
              taskTitle: expandedRow.task.title || tI18n("bridge:bridgeWorkspaceCard.untitledTask"),
              turnId:
                taskState.activeTurnIdsByTask[expandedRow.task.id] ?? null,
            }}
            returnFocusElementId={`bridge-task-trigger-${taskKeyFor(expandedRow.task.id)}`}
            onOpenTask={args.onOpenTask}
            onClose={() =>
              args.onToggleTaskControl({
                repositoryPath: args.repositoryPath,
                workspaceId: args.workspace.id,
                taskId: expandedRow.task.id,
                taskTitle: expandedRow.task.title || tI18n("bridge:bridgeWorkspaceCard.untitledTask"),
              })
            }
          />
        </div>
      ) : null}

      <div className={sx(styles.footer)}>
        {todoProgress.total > 0 ? (
          <span
            className={sx(styles.todo)}
            title={tI18n("bridge:bridgeWorkspaceCard.valueOfValueTodosDone", { value1: todoProgress.completed, value2: todoProgress.total })}
          >
            <span className={sx(styles.todoTrack)}>
              <span
                className={sx(styles.todoFill)}
                style={{
                  width: `${Math.round(
                    (todoProgress.completed / todoProgress.total) * 100,
                  )}%`,
                }}
              />
            </span>
            <span className={sx(styles.todoCount)}>
              {todoProgress.completed}/{todoProgress.total}
            </span>
          </span>
        ) : null}
        <span className={sx(styles.activity)}>
          {activityAt
            ? formatTimeAgo(activityAt)
            : tI18n("bridge:bridgeWorkspaceCard.noRecordedActivity")}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          xstyle={styles.openAction}
          aria-label={tI18n("bridge:bridgeWorkspaceCard.openValueWorkspace", { displayName: displayName })}
          onClick={() =>
            args.onOpenWorkspace({
              repositoryPath: args.repositoryPath,
              workspaceId: args.workspace.id,
            })
          }
        >
          {tI18n("bridge:bridgeWorkspaceCard.open")}<ArrowRight className={sx(styles.openIcon)} aria-hidden="true" />
        </Button>
      </div>
    </article>
  );
  return args.mountTarget ? createPortal(card, args.mountTarget) : card;
}

export const MemoizedBridgeWorkspaceCard = memo(BridgeWorkspaceCard);
