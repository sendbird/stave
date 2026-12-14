import { TaskUnreadDot, TaskReadMenu, withUnreadName } from "@/components/session/TaskReadIndicator";
import { useTaskUnread } from "@/lib/task-read-state-client";
import { revealBridgeVirtualRow, useBridgeRevealListener } from "./bridge-virtual-focus";
import { useWindowedList } from "@/hooks/use-windowed-list";
import { themeProps } from "@/components/aui/theming/theme-props";
import { densityPad } from "@/components/aui/tokens/density.stylex";
import { bridgeSelectionColumn, bridgeSelectionRowMarker } from "./bridge-selection.stylex";
import { BridgeSelectionCheckbox, useBridgeSelectionRows } from "./BridgeSelection";
import { BridgeGroupHeader } from "./BridgeGrouping";
import { groupBridgeTaskRows, type BridgeStatusGroup } from "@/lib/bridge/status-groups";
import { useBridgeGroupingStore } from "@/store/bridge-grouping-store";
import { useTranslation } from "@/i18n";
import { formatDuration } from "@/i18n/format";
import * as stylex from "@stylexjs/stylex";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { StateMark } from "@/components/aui/components/StateMark";
import { WORK_STATE } from "@/components/aui/components/state-vocabulary";
import {
  tableStyles,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/aui/components/Table";
import { Skeleton } from "@/components/aui/components/Skeleton";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { transition } from "@/components/aui/recipes/transition";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { cx, sx } from "@/components/aui/utils/stylex";
import { bridgeStatusToWorkState } from "@/lib/bridge/task-status";
import { BridgeTaskActivityLine } from "@/components/layout/BridgeTaskActivityLine";
import {
  BridgeProviderIcon,
  formatBridgeWorkspaceName,
} from "@/components/layout/BridgeWorkspaceCard";
import { ActivityTimestamp } from "@/components/system/ActivityTimestamp";
import { AsyncBoundary } from "@/components/system/AsyncBoundary";
import { BRIDGE_ATTENTION_KIND_LABEL } from "@/lib/bridge/bridge-vocabulary";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import {
  buildBridgeTaskRows,
  bridgeTaskRowSearchText,
  matchesBridgeTaskTableFilter,
  shareBridgeTaskRows,
  type BridgeTaskRow,
  type BridgeTaskTableFilter,
  type BridgeTaskTableWorkspace,
} from "@/lib/bridge/task-rows";
import {
  bridgeSearchMatches,
  normalizeBridgeSearchQuery,
} from "@/lib/bridge/card-task-rows";
import {
  nextBridgeTaskSort,
  sortBridgeTaskRows,
  type BridgeTaskSort,
  type BridgeTaskSortKey,
} from "@/lib/bridge/task-table-sort";
import { useAppStore } from "@/store/app.store";
import { useBridgeAttention } from "@/store/bridge-attention-store";
import { TarsOwnerBadge } from "@/components/tars/TarsOwnerBadge";
import { BridgeTaskControlPanel } from "@/components/layout/BridgeTaskControlPanel";
import {
  BRIDGE_TASK_OWNER_LABEL,
  matchesBridgeOwnerFilter,
  resolveBridgeTaskOwner,
  type BridgeOwnerFilter,
  type BridgeTaskOwner,
} from "@/lib/bridge/task-owner";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { tarsBridge, useTarsResponsibilities, useTarsSnapshotStore } from "@/store/tars-snapshot-store";
import {
  retryBridgeWorkspaceShells,
  useBridgeWorkspaceShells,
  type BridgeWorkspaceShellEntry,
} from "@/store/bridge-workspace-shells-store";

export interface BridgeTaskTableRepository {
  repositoryPath: string;
  repositoryName: string;
  workspaces: Array<{ id: string; name: string; branch?: string }>;
}

/** Unopened workspaces whose task lists are still being read, or failed. */
export interface BridgeTaskTableLoad {
  pending: string[];
  failed: string[];
}

/** Which unopened workspaces the table is still reading, and which failed. */
export function summarizeBridgeTaskTableLoad(args: {
  coldWorkspaces: ReadonlyArray<{ workspaceId: string; workspaceName: string }>;
  shells: Readonly<Record<string, BridgeWorkspaceShellEntry | undefined>>;
}): BridgeTaskTableLoad & { failedWorkspaceIds: string[] } {
  const load = { pending: [] as string[], failed: [] as string[], failedWorkspaceIds: [] as string[] };
  for (const workspace of args.coldWorkspaces) {
    const status = args.shells[workspace.workspaceId]?.status;
    if (status === "failed") {
      load.failed.push(workspace.workspaceName);
      load.failedWorkspaceIds.push(workspace.workspaceId);
    } else if (status !== "loaded") {
      load.pending.push(workspace.workspaceName);
    }
  }
  return load;
}

export interface BridgeTaskTableSummary {
  /** Shown workspaces with a turn in flight, as the cards count them. */
  liveWorkspaceCount: number;
  shownRowCount: number;
}

/** The store fields the table's rows are built from. */
type BridgeTaskTableState = Pick<
  ReturnType<typeof useAppStore.getState>,
  | "repositoryPath"
  | "activeWorkspaceId"
  | "tasks"
  | "messagesByTask"
  | "activeTurnIdsByTask"
  | "openTaskTabIds"
  | "workspaceRuntimeCacheById"
  | "providerTurnActivityByTask"
  | "workspaceLastActiveAtById"
>;

const EMPTY_ROWS: BridgeTaskRow[] = [];

/** Each row's owner by row key; null while a deciding source has not answered. */
export type BridgeTaskOwnerByKey = ReadonlyMap<string, BridgeTaskOwner | null>;

/**
 * Who owns each row, from the Tars snapshot and Bridge's run mirror. Derived
 * outside the selectors from their stable references, so a streamed chunk
 * that keeps the rows keeps this map.
 */
export function useBridgeTaskOwners(rows: readonly BridgeTaskRow[]): BridgeTaskOwnerByKey {
  const responsibilities = useTarsResponsibilities();
  const tarsRead = useTarsSnapshotStore((state) => state.snapshot !== null);
  const runs = useBridgeAgentRunsStore((state) => state.details);
  const runsLoaded = useBridgeAgentRunsStore((state) => state.loaded);
  const tarsKnown = tarsRead || !tarsBridge();
  return useMemo(
    () => new Map(rows.map((row) => [row.key, resolveBridgeTaskOwner(
      { workspaceId: row.workspaceId, taskId: row.task.id },
      { responsibilities, tarsKnown, runs, runsLoaded },
    )])),
    [responsibilities, rows, runs, runsLoaded, tarsKnown],
  );
}

/**
 * Workspaces of `repositories` that have no live session in this window. A
 * session cached for a workspace of another repository counts: host-run turns
 * keep it current whichever repository is open.
 */
function listColdWorkspaceIds(
  state: Pick<BridgeTaskTableState, "repositoryPath" | "activeWorkspaceId" | "workspaceRuntimeCacheById">,
  repositories: readonly BridgeTaskTableRepository[],
) {
  return repositories.flatMap((repository) =>
    repository.workspaces
      .filter(
        (workspace) =>
          !(
            (repository.repositoryPath === state.repositoryPath &&
              workspace.id === state.activeWorkspaceId) ||
            state.workspaceRuntimeCacheById[workspace.id]
          ),
      )
      .map((workspace) => workspace.id),
  );
}

/**
 * A store selector for the table's rows. It runs on every store change,
 * including every streamed chunk, so it reuses what it can: statuses are
 * cached per messages array, and rows equal to the last ones keep their
 * references, so a chunk that changes no row re-renders nothing.
 */
export function createBridgeTaskRowsSelector(args: {
  repositories: readonly BridgeTaskTableRepository[];
  nowMs: number;
  attentionItems: readonly BridgeAttentionItem[];
  attentionItemsByWorkspaceId: Readonly<Record<string, readonly BridgeAttentionItem[] | undefined>>;
  shells: Readonly<Record<string, BridgeWorkspaceShellEntry | undefined>>;
  /** The last rows returned, kept across selectors so a new one shares them too. */
  previous?: { current: BridgeTaskRow[] };
}) {
  const previous = args.previous ?? { current: EMPTY_ROWS };
  return (state: BridgeTaskTableState): BridgeTaskRow[] => {
    const workspaces: BridgeTaskTableWorkspace[] = args.repositories.flatMap((repository) =>
      repository.workspaces.map((workspace) => {
        const isCurrent = repository.repositoryPath === state.repositoryPath;
        const isActive = isCurrent && workspace.id === state.activeWorkspaceId;
        const cached = state.workspaceRuntimeCacheById[workspace.id];
        const session = isActive
          ? {
              tasks: state.tasks,
              messagesByTask: state.messagesByTask,
              activeTurnIdsByTask: state.activeTurnIdsByTask,
              openTaskTabIds: state.openTaskTabIds,
            }
          : cached
            ? {
                tasks: cached.tasks,
                messagesByTask: cached.messagesByTask,
                activeTurnIdsByTask: cached.activeTurnIdsByTask,
                openTaskTabIds: cached.openTaskTabIds,
              }
            : null;
        const entry = args.shells[workspace.id];
        const stored = entry?.status === "loaded" ? entry.shell : null;
        return {
          repositoryPath: repository.repositoryPath,
          repositoryName: repository.repositoryName,
          workspaceId: workspace.id,
          workspaceName: formatBridgeWorkspaceName(workspace.name, workspace.branch),
          workspaceBranch: workspace.branch ?? null,
          isActive,
          lastActiveAt: state.workspaceLastActiveAtById[workspace.id] ?? null,
          hasAttentionItems: (args.attentionItemsByWorkspaceId[workspace.id]?.length ?? 0) > 0,
          session,
          storedTasks: stored?.tasks ?? null,
          storedOpenTaskTabIds: stored?.openTaskTabIds,
        };
      }),
    );
    const rows = buildBridgeTaskRows({
      workspaces,
      attentionItems: args.attentionItems,
      providerTurnActivityByTask: state.providerTurnActivityByTask,
      nowMs: args.nowMs,
    });
    previous.current = shareBridgeTaskRows(previous.current, rows);
    return previous.current;
  };
}

/**
 * The rows Bridge's task layouts (the table and the tree) draw, with their
 * whole data path: unopened workspaces read their stored task lists once,
 * from the cache the workspace cards share; rows are built and shared across
 * streamed chunks; the filter and search narrow them. `load` says which
 * unopened workspaces are still being read or failed, and `retry` reads the
 * failed ones again.
 */
export function useBridgeTaskRows(args: {
  repositories: readonly BridgeTaskTableRepository[];
  filter: BridgeTaskTableFilter;
  /** Narrows the rows to one owner; every owner by default. */
  owner?: BridgeOwnerFilter;
  searchQuery: string;
  nowMs: number;
}) {
  // References that hold while a turn streams (the snapshot shares them).
  const attentionItems = useBridgeAttention((snapshot) => snapshot.items);
  const attentionItemsByWorkspaceId = useBridgeAttention(
    (snapshot) => snapshot.attentionItemsByWorkspaceId,
  );

  // Workspaces with no live session read their stored task lists once, from
  // the cache the workspace cards share. A string, so streaming leaves it be.
  const coldKey = useAppStore((state) =>
    listColdWorkspaceIds(state, args.repositories).join("\u0000"),
  );
  const coldWorkspaces = useMemo(() => {
    const cold = new Set(coldKey ? coldKey.split("\u0000") : []);
    return args.repositories.flatMap((repository) =>
      repository.workspaces
        .filter((workspace) => cold.has(workspace.id))
        .map((workspace) => ({
          workspaceId: workspace.id,
          workspaceName: formatBridgeWorkspaceName(workspace.name, workspace.branch),
        })),
    );
  }, [coldKey, args.repositories]);
  const coldWorkspaceIds = useMemo(
    () => coldWorkspaces.map((workspace) => workspace.workspaceId),
    [coldWorkspaces],
  );
  const shells = useBridgeWorkspaceShells(coldWorkspaceIds);
  const load = summarizeBridgeTaskTableLoad({ coldWorkspaces, shells });

  const previousRows = useRef<BridgeTaskRow[]>(EMPTY_ROWS);
  const selectRows = useMemo(
    () =>
      createBridgeTaskRowsSelector({
        repositories: args.repositories,
        nowMs: args.nowMs,
        attentionItems,
        attentionItemsByWorkspaceId,
        shells,
        previous: previousRows,
      }),
    [attentionItems, attentionItemsByWorkspaceId, args.nowMs, args.repositories, shells],
  );
  const rows = useAppStore(selectRows);
  const ownerByKey = useBridgeTaskOwners(rows);

  const query = normalizeBridgeSearchQuery(args.searchQuery);
  const owner = args.owner ?? "all";
  const shownRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          matchesBridgeTaskTableFilter(row, args.filter) &&
          matchesBridgeOwnerFilter(ownerByKey.get(row.key), owner) &&
          bridgeSearchMatches(bridgeTaskRowSearchText(row), query),
      ),
    [args.filter, owner, ownerByKey, query, rows],
  );
  const retry = () => retryBridgeWorkspaceShells(load.failedWorkspaceIds);
  return { rows, shownRows, load, retry, ownerByKey };
}

/** Reports the header's counts for the shown rows, as the cards count them. */
export function useBridgeTaskRowsSummary(
  shownRows: readonly BridgeTaskRow[],
  onSummaryChange: ((summary: BridgeTaskTableSummary) => void) | undefined,
) {
  // Shown workspaces with a turn in flight.
  const liveWorkspaceCount = new Set(
    shownRows
      .filter((row) => row.workspaceActivity === "live")
      .map((row) => JSON.stringify([row.repositoryPath, row.workspaceId])),
  ).size;
  useEffect(() => {
    onSummaryChange?.({ liveWorkspaceCount, shownRowCount: shownRows.length });
  }, [liveWorkspaceCount, onSummaryChange, shownRows.length]);
}

/**
 * Every open task of every workspace in one table: the task, its workspace,
 * its state, what it needs from you, how long that has waited, and what its
 * running turn last did. Rows come in the Work queue's lanes with the longest
 * wait first, so the oldest approval and the quiet turns are on top without
 * expanding a card. The task name opens the task (Enter on the focused name).
 */
export function BridgeTaskTable(props: {
  suppressEmptyMessage?: boolean;
  repositories: readonly BridgeTaskTableRepository[];
  filter: BridgeTaskTableFilter;
  owner?: BridgeOwnerFilter;
  searchQuery: string;
  nowMs: number;
  /** The row whose control panel is open under it (`getBridgeTaskRowKey`). */
  expandedTaskKey?: string | null;
  onCloseTaskControl?: () => void;
  onOpenTask: (target: { repositoryPath: string; workspaceId: string; taskId: string }) => void;
  onSummaryChange?: (summary: BridgeTaskTableSummary) => void;
}) {
  const { rows, shownRows, load, retry } = useBridgeTaskRows(props);
  useBridgeTaskRowsSummary(shownRows, props.onSummaryChange);

  return (
    <BridgeTaskTableView
      rows={shownRows}
      suppressEmptyMessage={props.suppressEmptyMessage}
      hasRows={rows.length > 0}
      load={load}
      onRetry={retry}
      nowMs={props.nowMs}
      expandedTaskKey={props.expandedTaskKey}
      onCloseTaskControl={props.onCloseTaskControl}
      onOpenTask={props.onOpenTask}
    />
  );
}

/**
 * The table itself, for rows already built, filtered and ordered. Unopened
 * workspaces whose task lists are still being read, or failed to read, are
 * said, never shown as no tasks: a failure with nothing else to show is an
 * error with Retry, and rows that did load stay under a notice that the list
 * is incomplete.
 */
export function BridgeTaskTableView(props: {
  suppressEmptyMessage?: boolean;
  rows: readonly BridgeTaskRow[];
  /** Whether any row exists before the filter and search (default: `rows`). */
  hasRows?: boolean;
  load?: BridgeTaskTableLoad;
  onRetry?: () => void;
  nowMs: number;
  expandedTaskKey?: string | null;
  onCloseTaskControl?: () => void;
  onOpenTask: (target: { repositoryPath: string; workspaceId: string; taskId: string }) => void;
  /**
   * Draws the shown rows in place of the table: another layout over the same
   * rows, under the same loading, failure and incomplete-list states.
   */
  renderRows?: (rows: readonly BridgeTaskRow[]) => ReactNode;
}) {
  const { t } = useTranslation(["bridge"]);
  const pending = props.load?.pending ?? [];
  const failed = props.load?.failed ?? [];
  const hasRows = props.hasRows ?? props.rows.length > 0;
  const failure =
    failed.length > 0
      ? t("bridge:taskTable.failedRead", { count: failed.length, names: failed.join(", ") })
      : null;
  if (!hasRows && failure) {
    return (
      <AsyncBoundary
        state={{ status: "error", error: failure }}
        errorTitle={t("bridge:taskTable.incompleteTitle")}
        describeError={() => failure}
        onRetry={props.onRetry}
      >
        {() => null}
      </AsyncBoundary>
    );
  }
  if (!hasRows && pending.length > 0) {
    return (
      <AsyncBoundary
        state={{ status: "pending" }}
        pending={<Skeleton.Surface label={t("bridge:taskTable.readingTasks")} size="sm" />}
      >
        {() => null}
      </AsyncBoundary>
    );
  }
  const reading =
    pending.length > 0 ? (
      <p className={sx(styles.reading)} role="status">
        {t("bridge:taskTable.readingMore", { count: pending.length })}
      </p>
    ) : null;
  const body =
    props.rows.length === 0 && props.suppressEmptyMessage ? null : props.rows.length === 0 ? (
      <p className={sx(styles.empty)} role="status">
        {t("bridge:taskTable.noTasks")}
      </p>
    ) : props.renderRows ? (
      props.renderRows(props.rows)
    ) : (
      <BridgeTaskRowsTable
        rows={props.rows}
        nowMs={props.nowMs}
        expandedTaskKey={props.expandedTaskKey ?? null}
        onCloseTaskControl={props.onCloseTaskControl}
        onOpenTask={props.onOpenTask}
      />
    );
  if (!failure) {
    return (
      <>
        {reading}
        {body}
      </>
    );
  }
  return (
    <AsyncBoundary
      state={{ status: "ready", data: props.rows, stale: true, refreshError: failure }}
      refreshErrorTitle={t("bridge:taskTable.incompleteTitle")}
      staleNotice={t("bridge:taskTable.incompleteNotice")}
      describeError={() => failure}
      onRetry={props.onRetry}
    >
      {() => (
        <>
          {reading}
          {body}
        </>
      )}
    </AsyncBoundary>
  );
}

/** The table's columns, in order, each a sort key. */
const BRIDGE_TASK_COLUMNS = [
  { key: "task", label: "bridge:taskTable.task" },
  { key: "owner", label: "bridge:taskTable.owner" },
  { key: "workspace", label: "bridge:taskTable.workspace" },
  { key: "state", label: "bridge:taskTable.state" },
  { key: "needs", label: "bridge:taskTable.needs" },
  { key: "waiting", label: "bridge:taskTable.waiting" },
  { key: "activity", label: "bridge:taskTable.activity" },
] as const satisfies ReadonlyArray<{ key: BridgeTaskSortKey; label: string }>;

function BridgeTaskRowsTable(props: {
  rows: readonly BridgeTaskRow[];
  nowMs: number;
  expandedTaskKey: string | null;
  onCloseTaskControl?: () => void;
  onOpenTask: (target: { repositoryPath: string; workspaceId: string; taskId: string }) => void;
}) {
  const { t } = useTranslation(["bridge"]);
  // Unsorted is the rows' own order (the Work queue's lanes); a header press cycles ascending, descending, unsorted.
  const [sort, setSort] = useState<BridgeTaskSort>(null);
  const untitled = t("bridge:bridgeWorkspaceCard.untitledTask");
  // The same rule as the owner filter, so the column and the filter agree.
  const ownerByKey = useBridgeTaskOwners(props.rows);
  const rows = useMemo(
    () => sortBridgeTaskRows(props.rows, sort, { nowMs: props.nowMs, untitled, ownerOf: (row) => ownerByKey.get(row.key) }),
    [props.rows, sort, props.nowMs, untitled, ownerByKey],
  );
  const grouping = useBridgeGroupingStore((state) => state.grouping);
  const groupRuns = useBridgeAgentRunsStore((state) => state.details);
  const groups = useMemo(() => groupBridgeTaskRows(rows, grouping, groupRuns), [rows, grouping, groupRuns]);
  const targets = useMemo(() => groups.flatMap((group) => group.rows).map((row) => ({ ...row, taskId: row.task.id })), [groups]);
  useBridgeSelectionRows("table", targets);
  const items = useMemo<BridgeTaskTableItem[]>(() => groups.flatMap((group) => [
    ...(group.title ? [{ key: `group:${group.id}`, group, row: null }] : []),
    ...group.rows.flatMap((row) => [
      { key: row.key, group, row },
      ...(row.key === props.expandedTaskKey ? [{ key: `control:${row.key}`, group, row, controls: true }] : []),
    ]),
  ]), [groups, props.expandedTaskKey]);
  const itemKeys = useMemo(() => items.map((item) => item.key), [items]);
  const headRef = useRef<HTMLTableSectionElement>(null);
  const [headSize, setHeadSize] = useState(0);
  useLayoutEffect(() => {
    const head = headRef.current;
    if (!head || typeof ResizeObserver === "undefined") return;
    const measure = () => setHeadSize(head.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    return () => observer.disconnect();
  }, []);
  const grouped = items[0]?.row === null;
  const windowed = useWindowedList({
    keys: itemKeys,
    estimateSize: (index) => (items[index]?.controls ? 240 : 37),
    initialCount: 20,
    overscan: 300,
    // Rows under the sticky header (and the sticky group row) are hidden.
    insetStart: () => (headRef.current?.getBoundingClientRect().height ?? 0)
      + (grouped ? (headRef.current?.closest("table")?.querySelector<HTMLElement>("[data-bridge-task-table-group]")?.getBoundingClientRect().height ?? 0) : 0),
    // The group of the first visible row keeps its header row mounted; that row is the sticky one.
    // The rows just above (under the sticky group row) keep theirs too, so the
    // outgoing header stays in place while the next one slides over it.
    pinnedKeys: (first) => [...new Set(
      [first - 2, first - 1, first].flatMap((index) => {
        const group = items[index]?.group;
        return group?.title ? [`group:${group.id}`] : [];
      }),
    )],
  });
  useBridgeRevealListener((key) => {
    const index = itemKeys.indexOf(key);
    if (index >= 0) windowed.scrollToIndex(index);
  });
  const groupHeader = (group: typeof groups[number]) => <BridgeGroupHeader
    title={grouping === "status" ? t(`bridge:grouping.${group.title as BridgeStatusGroup}`) : group.title!}
    keys={group.rows.map((row) => row.key)} />;
  const columnCount = BRIDGE_TASK_COLUMNS.length + 1;
  const renderItem = (item: BridgeTaskTableItem, index: number) => {
    const shared = { ref: windowed.measureRef, "data-windowed-key": item.key, "aria-rowindex": index + 2 };
    if (!item.row) {
      return <TableRow key={item.key} {...shared} data-bridge-task-table-group={item.group.id}>
        <TableCell colSpan={columnCount} xstyle={styles.groupCell}>{groupHeader(item.group)}</TableCell>
      </TableRow>;
    }
    if (item.controls) {
      const row = item.row;
      return <TableRow key={item.key} {...shared} data-bridge-task-table-controls={row.key}>
        <TableCell colSpan={columnCount} xstyle={styles.controlsCell}>
          <BridgeTaskControlPanel target={{ repositoryPath: row.repositoryPath, workspaceId: row.workspaceId,
            taskId: row.task.id, taskTitle: row.task.title || untitled, turnId: row.activeTurnId }}
            returnFocusElementId={bridgeTaskTableOpenId(row.key)} onOpenTask={props.onOpenTask}
            onClose={() => props.onCloseTaskControl?.()} />
        </TableCell>
      </TableRow>;
    }
    return <TableRow key={item.key} {...shared} xstyle={bridgeSelectionRowMarker}
      data-bridge-task-table-row={item.key} data-bridge-select-key={item.key}>
      <BridgeTaskTableRow nowMs={props.nowMs} onOpenTask={props.onOpenTask} owner={ownerByKey.get(item.row.key) ?? null} row={item.row} />
    </TableRow>;
  };
  const theme = themeProps("table", { density: "compact" });
  return (
    <div
      {...theme}
      className={cx(sx(tableStyles.frame, styles.frame), theme.className)}
      style={{ "--atelier-table-cell-padding-block": densityPad.sm, "--bridge-task-table-head": `${headSize}px` } as CSSProperties}
      data-bridge-task-table="true"
      role="region"
      aria-label={t("bridge:taskTable.label")}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const key = (event.target as HTMLElement).closest<HTMLElement>("[data-bridge-select-key]")?.dataset.bridgeSelectKey;
        const current = targets.findIndex((row) => row.key === key);
        if (current < 0) return;
        const next = event.key === "End" ? targets.length - 1 : event.key === "Home" ? 0
          : ["ArrowDown", "j"].includes(event.key) ? Math.min(current + 1, targets.length - 1)
          : ["ArrowUp", "k"].includes(event.key) ? Math.max(current - 1, 0) : null;
        if (next === null) return;
        event.preventDefault(); event.stopPropagation();
        if (next !== current) revealBridgeVirtualRow(targets[next]!.key, true);
      }}
    >
      <table className={sx(tableStyles.table)} aria-rowcount={items.length + 1}>
        <TableHeader sticky ref={headRef}>
          <TableRow aria-rowindex={1}>
            <TableHead xstyle={bridgeSelectionColumn.cell}><BridgeGroupHeader controlOnly title={t("bridge:selection.selectAll")} keys={targets.map((target) => target.key)} /></TableHead>
            {BRIDGE_TASK_COLUMNS.map((column) => <TableHead key={column.key} data-bridge-task-column={column.key}
              sortDirection={sort?.key === column.key ? sort.direction : null}
              onSort={() => setSort((current) => nextBridgeTaskSort(current, column.key))}>{t(column.label)}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody ref={windowed.listRef}>
          {windowed.slots.map((slot) => slot.kind === "gap"
            ? <tr key={slot.key} aria-hidden="true"><td colSpan={columnCount} className={sx(styles.gapCell)} style={{ blockSize: slot.size }} /></tr>
            : renderItem(items[slot.index]!, slot.index))}
        </TableBody>
      </table>
    </div>
  );
}

interface BridgeTaskTableItem {
  key: string;
  group: ReturnType<typeof groupBridgeTaskRows>[number];
  row: BridgeTaskRow | null;
  controls?: boolean;
}

/** The id of a row's task button, where focus returns when its panel closes. */
function bridgeTaskTableOpenId(rowKey: string) {
  return `bridge-task-table-open-${rowKey}`;
}

/** The owner cell: Tars wears its mark, the others say who drives the task. */
function BridgeTaskOwnerCell(props: { owner: BridgeTaskOwner | null }) {
  const { t } = useTranslation(["bridge"]);
  if (props.owner === "tars") return <TarsOwnerBadge xstyle={styles.owner} />;
  return (
    <span className={sx(styles.secondary, !props.owner && styles.muted)} data-bridge-task-owner={props.owner ?? "unknown"}>
      {props.owner ? BRIDGE_TASK_OWNER_LABEL[props.owner] : t("bridge:owner.unknown")}
    </span>
  );
}

/** One row; rows the parent kept unchanged do not re-render. */
const BridgeTaskTableRow = memo(function BridgeTaskTableRow(props: {
  row: BridgeTaskRow;
  nowMs: number;
  owner: BridgeTaskOwner | null;
  onOpenTask: (target: { repositoryPath: string; workspaceId: string; taskId: string }) => void;
}) {
  const { t } = useTranslation(["bridge"]);
  const unread = useTaskUnread(props.row.workspaceId, props.row.task.id);
  const { row } = props;
  // The running turn's snapshot changes with every streamed event, so only
  // this row reads it, and only while the turn is the task's active one.
  const snapshot = useAppStore((state) =>
    row.activeTurnId ? state.providerTurnActivityByTask[row.task.id] : undefined,
  );
  const activity = snapshot && snapshot.turnId === row.activeTurnId ? snapshot : null;
  const state = activity?.admission?.state === "queued" ? "queued" : bridgeStatusToWorkState(row.status);
  const stateLabel =
    activity?.admission?.state === "queued"
      ? t("bridge:taskActivity.waitingSlot", { count: activity.admission.ahead })
      : row.status === "stalled"
      ? BRIDGE_ATTENTION_KIND_LABEL["turn-stalled"]
      : WORK_STATE[state].label;
  const title = row.task.title || t("bridge:bridgeWorkspaceCard.untitledTask");
  const waitingMs = row.waitingSince ? props.nowMs - Date.parse(row.waitingSince) : null;
  // Bridge's clock ticks once a minute, so the wait is told in whole minutes.
  const waiting =
    waitingMs === null || !Number.isFinite(waitingMs)
      ? ""
      : waitingMs < 60_000
        ? t("bridge:taskTable.underAMinute")
        : formatDuration(Math.floor(waitingMs / 60_000) * 60_000);
  return (
    <>
      <TableCell xstyle={bridgeSelectionColumn.cell}><BridgeSelectionCheckbox itemKey={row.key} title={title} /></TableCell>
      <TableCell xstyle={styles.taskCell}>
        <span className={sx(styles.task)}>
          <TaskReadMenu workspaceId={row.workspaceId} taskId={row.task.id} title={title} /><TaskUnreadDot workspaceId={row.workspaceId} taskId={row.task.id} decorative />
          <BridgeProviderIcon provider={row.task.provider} />
          <AuiButton
            layout="host"
            id={bridgeTaskTableOpenId(row.key)}
            type="button"
            xstyle={[styles.taskButton, focusRing.ring, transition.colors]}
            aria-label={withUnreadName(t("bridge:taskTable.openTask", { title, workspace: row.workspaceName }), unread)}
            onClick={() =>
              props.onOpenTask({
                repositoryPath: row.repositoryPath,
                workspaceId: row.workspaceId,
                taskId: row.task.id,
              })
            }
          >
            {title}
          </AuiButton>
        </span>
      </TableCell>
      <TableCell>
        <BridgeTaskOwnerCell owner={props.owner} />
      </TableCell>
      <TableCell>
        <span className={sx(styles.secondary)}>
          {row.workspaceName}
          <span className={sx(styles.muted)}> · {row.repositoryName}</span>
        </span>
      </TableCell>
      <TableCell>
        <StateMark label={stateLabel} showLabel size="xs" state={state} />
      </TableCell>
      <TableCell>
        <span className={sx(styles.secondary)}>
          {row.need ? BRIDGE_ATTENTION_KIND_LABEL[row.need.kind] : ""}
        </span>
      </TableCell>
      <TableCell>
        <span className={sx(styles.secondary, styles.numeric)}>{waiting}</span>
      </TableCell>
      <TableCell xstyle={styles.activityCell}>
        {activity ? (
          <BridgeTaskActivityLine activity={activity} status={row.status} />
        ) : (
          <ActivityTimestamp kind="updated" value={row.task.updatedAt} />
        )}
      </TableCell>
    </>
  );
});

const styles = stylex.create({
  // Bounded by the board's scroller so the table scrolls itself and its
  // header stays in view.
  frame: {
    borderInlineWidth: 0,
    borderRadius: 0,
    maxBlockSize: "100%",
    minWidth: 0,
  },
  // Every group row sticks under the header; the latest one to reach it (the
  // group of the first visible row) paints over the earlier ones.
  groupCell: {
    backgroundColor: vars["--aui-color-surface-raised"],
    insetBlockStart: "var(--bridge-task-table-head, 0px)",
    position: "sticky",
    zIndex: vars["--aui-z-index-sticky"],
  },
  // Stands in for rows outside the rendered window.
  gapCell: {
    borderWidth: 0,
    padding: 0,
  },
  reading: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    margin: 0,
    paddingBlock: vars["--aui-space-4"],
  },
  empty: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    margin: 0,
    paddingBlock: vars["--aui-space-24"],
    textAlign: "center",
  },
  taskCell: {
    maxWidth: "22rem",
  },
  task: {
    alignItems: "center",
    display: "flex",
    gap: vars["--aui-space-8"],
    minWidth: 0,
  },
  owner: {
    flexShrink: 0,
  },
  taskButton: {
    borderRadius: vars["--aui-radius-mark"],
    color: {
      default: vars["--aui-color-text"],
      ":hover": vars["--aui-color-accent-text"],
    },
    fontSize: vars["--aui-font-size-body"],
    fontWeight: vars["--aui-font-weight-medium"],
    minWidth: 0,
    overflow: "hidden",
    textAlign: "start",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  secondary: {
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-caption"],
    whiteSpace: "nowrap",
  },
  muted: {
    color: vars["--aui-color-text-muted"],
  },
  numeric: {
    fontVariantNumeric: "tabular-nums",
  },
  activityCell: {
    maxWidth: "26rem",
    minWidth: "12rem",
  },
  // The panel spans the row under its task, at the table's own inset.
  controlsCell: {
    whiteSpace: "normal",
  },
});
