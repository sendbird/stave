import { FleetBridge } from "./FleetBridge";
import type { BridgeFilter } from "@/lib/fleet/bridge-rows";
import { FleetVirtualCardGrid } from "./FleetVirtualCardGrid";
import { FleetBulkControl, FleetStopAllButton } from "./FleetBulkControl";
import { useFleetSelectionStore } from "@/store/fleet-selection-store";
import { useFleetSelectionKeyboard } from "./FleetSelection";
import { FleetGroupingControl, FleetGroupHeader } from "./FleetGrouping";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { FleetContentSearchResults, useContentSearch } from "./content-search-results";
import { openWorkspaceCleanup } from "./workspace-cleanup-events";
import { GlobalPageHeader } from "@/components/system/GlobalPageHeader";
import { OpenPathDialog } from "@/components/layout/OpenPathDialog";
import { i18n, useTranslation } from "@/i18n";
import { useAgentAssignmentsSync } from "@/store/agent-assignments-store";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { AppliedFilters } from "@/components/aui/components/AppliedFilters";
import { SegmentedControl } from "@/components/system/SegmentedControl";
import { fleetAppliedFilters } from "@/lib/fleet/fleet-applied-filters";
import {
  ArrowRight,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  FolderTree,
  LayoutGrid,
  ListTree,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldEllipsis,
  Table2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { FleetAttentionInbox } from "@/components/layout/FleetAttentionInbox";
import type { FleetTaskControlTarget } from "@/components/layout/FleetTaskControlPanel";
import {
  getFleetTaskKey,
  getFleetWorkspaceKey,
  MemoizedFleetWorkspaceCard,
  type FleetWorkspaceCardView,
  type FleetWorkspaceCardVisibility,
} from "@/components/layout/FleetWorkspaceCard";
import { useFleetAttention } from "@/store/fleet-attention-store";
import { openFleetTarsItem, markInboxEntryRead, openInboxEntry } from "@/components/layout/inbox-actions";
import { useFleetBulkActions } from "@/components/layout/useFleetBulkActions";
import { FleetAgentTree } from "@/components/layout/FleetAgentTree";
import {
  FleetTaskTable,
  useFleetTaskRows,
  type FleetTaskTableSummary,
} from "@/components/layout/FleetTaskTable";
import {
  FLEET_TABLE_FILTER_OPTIONS,
  isTableOnlyFilter,
  type FleetTaskTableFilter,
} from "@/lib/fleet/task-rows";
import { resetFleetWorkspaceShells } from "@/store/fleet-workspace-shells-store";
import type { FleetBoardLayout } from "@/store/app-settings";
import type { FleetBulkPlan } from "@/lib/fleet/attention-bulk";
import {
  Badge,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Kbd,
} from "@/components/ui";
import { type FleetAttentionItem } from "@/lib/fleet/attention-projection";
import { resolveSnoozeDeadline } from "@/lib/fleet/attention-snooze";
import {
  clearFleetAttentionSnoozes,
  snoozeFleetAttention,
} from "@/lib/fleet/attention-snooze-client";
import {
  FLEET_BOARD_FILTER_OPTIONS,
  isFleetBoardFilterActive,
  type FleetBoardFilter,
} from "@/lib/fleet/workspace-activity";
import { type WorkQueueLane } from "@/lib/fleet/work-attention-order";
import { orderFleetBoardWorkspaces } from "@/lib/fleet/fleet-board-order";
import { agentRunLanesByWorkspace } from "@/lib/agent-runs/lanes";
import { useFleetAgentRunsStore } from "@/store/fleet-agent-runs-store";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { sx } from "@/components/aui/utils/stylex";
import { fleetStyles as styles } from "./fleet-view.styles";
import { useAppStore } from "@/store/app.store";
import { setResultReviewed } from "@/lib/reviews/result-review-client";
import { toast } from "@/lib/notifications/toast";
import { useTarsSnapshotRefresh } from "@/store/tars-snapshot-store";
import type { FleetOwnerFilter } from "@/lib/fleet/task-owner";
import { FleetOwnerFilterMenu } from "@/components/layout/FleetOwnerFilterMenu";
import type { FleetFocusView } from "@/lib/fleet/fleet-focus";
import { useFleetFocusRequest } from "@/components/layout/FleetFocusRequest";
import { useFleetViewStore } from "@/store/fleet-view-store";

type FleetRepositoryView = {
  repositoryPath: string;
  repositoryName: string;
  isCurrent: boolean;
  workspaces: FleetWorkspaceCardView[];
};

const EMPTY_NEEDS: FleetAttentionItem[] = [];
/** The layout switch's order: the default first. */
const EMPTY_VISIBILITY: Record<string, FleetWorkspaceCardVisibility> = {};

/** How often dormancy is re-evaluated against the wall clock. */
const FLEET_CLOCK_TICK_MS = 60_000;

function useFleetRepositories() {
  const [
    currentRepositoryPath,
    currentRepositoryName,
    workspaces,
    recentRepositories,
    workspaceDefaultById,
    workspaceBranchById,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.repositoryPath,
          state.repositoryName,
          state.workspaces,
          state.recentRepositories,
          state.workspaceDefaultById,
          state.workspaceBranchById,
        ] as const,
    ),
  );

  return useMemo(() => {
    const currentRepository = currentRepositoryPath
      ? ({
          repositoryPath: currentRepositoryPath,
          repositoryName: currentRepositoryName ?? "project",
          isCurrent: true,
          workspaces: workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            isDefault: Boolean(workspaceDefaultById[workspace.id]),
            branch: workspaceBranchById[workspace.id],
          })),
        } satisfies FleetRepositoryView)
      : null;

    const rememberedRepositories = recentRepositories.map(
      (repository) =>
        ({
          repositoryPath: repository.repositoryPath,
          repositoryName: repository.repositoryName,
          isCurrent: repository.repositoryPath === currentRepositoryPath,
          workspaces: repository.workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            isDefault: Boolean(repository.workspaceDefaultById[workspace.id]),
            branch: repository.workspaceBranchById[workspace.id],
          })),
        }) satisfies FleetRepositoryView,
    );

    if (!currentRepository) {
      return rememberedRepositories;
    }
    const hasCurrentRepository = rememberedRepositories.some(
      (repository) => repository.repositoryPath === currentRepositoryPath,
    );
    if (!hasCurrentRepository) {
      return [...rememberedRepositories, currentRepository];
    }
    return rememberedRepositories.map((repository) =>
      repository.repositoryPath === currentRepositoryPath ? currentRepository : repository,
    );
  }, [
    currentRepositoryName,
    currentRepositoryPath,
    recentRepositories,
    workspaceBranchById,
    workspaceDefaultById,
    workspaces, i18n.resolvedLanguage]);
}

function orderRepositoryWorkspaces(
  repository: FleetRepositoryView,
  visibilityByCardKey: Record<string, FleetWorkspaceCardVisibility>,
  context: {
    activeWorkspaceId: string;
    highestAttentionByWorkspaceId: Record<string, FleetAttentionItem | undefined>;
    agentRunLaneByWorkspaceId: Record<string, WorkQueueLane | undefined>;
  },
) {
  return orderFleetBoardWorkspaces({
    ...context,
    workspaces: repository.workspaces,
    isCurrentRepository: repository.isCurrent,
    reportOf: (workspace) =>
      visibilityByCardKey[getFleetWorkspaceKey(repository.repositoryPath, workspace.id)],
  });
}

/** Re-render on a coarse clock so dormancy thresholds age without a reload. */
function useCoarseClock() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), FLEET_CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}

export function FleetView() {
  const { t: tI18n } = useTranslation(["fleet", "workspace"]);
  useAgentAssignmentsSync();
  // One read when Fleet opens, for its owner labels; controls read ownership again.
  useTarsSnapshotRefresh();
  const repositories = useFleetRepositories();
  const [openPath, setOpenPath] = useState(false);
  const openRepositoryFromPath = useAppStore((state) => state.openRepositoryFromPath);
  const [
    focusTaskAttention,
    closeFleetView,
    openAgentPerformance,
    openRepository,
    switchWorkspace,
    openNotificationContext,
    markNotificationRead,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.focusTaskAttention,
          state.closeFleetView,
          state.openAgentPerformance,
          state.openRepository,
          state.switchWorkspace,
          state.openNotificationContext,
          state.markNotificationRead,
        ] as const,
    ),
  );
  const attentionTargets = useFleetAttention((snapshot) => snapshot.items);
  const blockingItems = useFleetAttention((snapshot) => snapshot.blockingItems);
  const snoozedAttentionIds = useFleetAttention((snapshot) => snapshot.snoozedAttentionIds);
  const snoozedCount = useFleetAttention((snapshot) => snapshot.snoozedCount);
  const attentionItemsByWorkspaceId = useFleetAttention(
    (snapshot) => snapshot.attentionItemsByWorkspaceId,
  );
  const highestAttentionByWorkspaceId = useFleetAttention(
    (snapshot) => snapshot.highestAttentionByWorkspaceId,
  );
  const inboxEntryByItemId = useFleetAttention((snapshot) => snapshot.inbox.entryByItemId);
  const queueStatus = useFleetAttention((snapshot) => snapshot.queueStatus);
  const resultReviewError = useFleetAttention((snapshot) => snapshot.resultReviewError);
  const resultReviewTotal = useFleetAttention((snapshot) => snapshot.resultReviewTotal);
  const resultReviewHasMore = useFleetAttention((snapshot) => snapshot.resultReviewHasMore);
  const refreshResultReviews = useFleetAttention(
    (snapshot) => snapshot.refreshResultReviews,
  );
  const nowMs = useCoarseClock();
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const agentRunDetails = useFleetAgentRunsStore((state) => state.details);
  const boardOrderContext = useMemo(
    () => ({
      activeWorkspaceId,
      highestAttentionByWorkspaceId,
      agentRunLaneByWorkspaceId: agentRunLanesByWorkspace(Object.values(agentRunDetails)),
    }),
    [activeWorkspaceId, agentRunDetails, highestAttentionByWorkspaceId],
  );
  const [visibilityByCardKey, setVisibilityByCardKey] =
    useState<Record<string, FleetWorkspaceCardVisibility>>(EMPTY_VISIBILITY);
  const [collapsedRepositories, setCollapsedRepositories] = useState<
    Record<string, boolean>
  >({});
  const [bridgeFilter, setBridgeFilter] = useState<BridgeFilter | null>(null);
  const [boardFilter, setBoardFilter] = useState<FleetTaskTableFilter>("active");
  // Who owns the work; only the task-row layouts (Tree, Table) narrow by it.
  const [ownerFilter, setOwnerFilter] = useState<FleetOwnerFilter>("all");
  // Agents with their subagents, cards, or one table of every open task,
  // kept as a UI setting.
  const boardLayout = useAppStore((state) => state.settings.fleetBoardLayout);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const [tableSummary, setTableSummary] = useState<FleetTaskTableSummary | null>(null);
  const setBoardLayout = useCallback(
    (layout: FleetBoardLayout) => {
      // The cards have no rows to answer for, so their filters stop at the board's.
      if (layout === "cards") {
        setBoardFilter((current) => (isTableOnlyFilter(current) ? "active" : current));
        setOwnerFilter("all");
      }
      updateSettings({ patch: { fleetBoardLayout: layout } });
    },
    [updateSettings],
  );
  const cardFilter: FleetBoardFilter = isTableOnlyFilter(boardFilter) ? "active" : boardFilter;
  // Each visit reads unopened workspaces' task lists afresh.
  useEffect(() => () => resetFleetWorkspaceShells(), []);
  const [searchQuery, setSearchQuery] = useState("");
  const [includeMessageText, setIncludeMessageText] = useState(false);
  const contentSearch = useContentSearch({ query: searchQuery, enabled: includeMessageText });
  const [expandedTaskKey, setExpandedTaskKey] = useState<string | null>(null);
  const [selectedAttentionId, setSelectedAttentionId] = useState<string | null>(
    null,
  );
  const [busyAttentionId, setBusyAttentionId] = useState<string | null>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  // The Esc handler reads the latest selection without re-subscribing.
  const selectedAttentionIdRef = useRef(selectedAttentionId);
  selectedAttentionIdRef.current = selectedAttentionId;
  const expandedTaskKeyRef = useRef(expandedTaskKey);
  expandedTaskKeyRef.current = expandedTaskKey;

  const allCardKeys = useMemo(
    () =>
      repositories.flatMap((repository) =>
        repository.workspaces.map((workspace) =>
          getFleetWorkspaceKey(repository.repositoryPath, workspace.id),
        ),
      ),
    [repositories, i18n.resolvedLanguage],
  );
  const allCardKeySet = useMemo(() => new Set(allCardKeys), [allCardKeys, i18n.resolvedLanguage]);

  useEffect(() => {
    setVisibilityByCardKey((current) => {
      const next = Object.fromEntries(
        Object.entries(current).filter(([key]) => allCardKeySet.has(key)),
      );
      return Object.keys(next).length === Object.keys(current).length
        ? current
        : next;
    });
  }, [allCardKeySet]);

  useEffect(() => {
    if (
      selectedAttentionId &&
      !attentionTargets.some((target) => target.id === selectedAttentionId)
    ) {
      setSelectedAttentionId(null);
    }
  }, [attentionTargets, selectedAttentionId]);

  const handleVisibilityChange = useCallback(
    (cardKey: string, visibility: FleetWorkspaceCardVisibility) => {
      setVisibilityByCardKey((current) => {
        const existing = current[cardKey];
        const sameTasks =
          existing?.taskKeys.length === visibility.taskKeys.length &&
          existing.taskKeys.every(
            (taskKey, index) => taskKey === visibility.taskKeys[index],
          );
        if (
          existing?.visible === visibility.visible &&
          existing.isPhantom === visibility.isPhantom &&
          existing.activity === visibility.activity &&
          existing.activityAt === visibility.activityAt &&
          existing.leadingStatus === visibility.leadingStatus &&
          sameTasks
        ) {
          return current;
        }
        return { ...current, [cardKey]: visibility };
      });
    },
    [],
  );

  const handleOpenTask = useCallback(
    (target: { repositoryPath: string; workspaceId: string; taskId: string }) => {
      setExpandedTaskKey(null);
      setSelectedAttentionId(null);
      void focusTaskAttention(target);
    },
    [focusTaskAttention],
  );

  const handleOpenWorkspace = useCallback(
    (target: { repositoryPath: string; workspaceId: string }) => {
      void (async () => {
        if (useAppStore.getState().repositoryPath !== target.repositoryPath) {
          await openRepository({ repositoryPath: target.repositoryPath });
        }
        if (useAppStore.getState().activeWorkspaceId !== target.workspaceId) {
          await switchWorkspace({ workspaceId: target.workspaceId });
        }
      })();
    },
    [openRepository, switchWorkspace],
  );

  const handleToggleTaskControl = useCallback(
    (target: FleetTaskControlTarget) => {
      const taskKey = getFleetTaskKey(
        target.repositoryPath,
        target.workspaceId,
        target.taskId,
      );
      setSelectedAttentionId(null);
      setExpandedTaskKey((current) => (current === taskKey ? null : taskKey));
    },
    [],
  );

  const openAttentionItem = useCallback(
    (target: FleetAttentionItem) => {
      if (target.taskId) {
        // Expanding a row shows its controls; it does not open (or read) the
        // entry. A result stays until it is opened, marked read, or read in
        // its task.
        setExpandedTaskKey(null);
        setSelectedAttentionId((current) =>
          current === target.id ? null : target.id,
        );
        return;
      }
      // Tars work without a task yet lives only in Tars.
      if (target.source === "tars") {
        setSelectedAttentionId(null);
        openFleetTarsItem(target);
        return;
      }
      markInboxEntryRead(inboxEntryByItemId.get(target.id));
      // PR-only attention items navigate directly and have no inline control panel. Do
      // not select them: selection widens the rail, which would otherwise stay
      // expanded with no control surface to justify the extra space.
      setSelectedAttentionId(null);
      setBusyAttentionId(target.id);
      void (async () => {
        if (target.notificationId) {
          await openNotificationContext({
            notificationId: target.notificationId,
            targetSurface: "task",
          });
          return;
        }
        if (useAppStore.getState().repositoryPath !== target.repositoryPath) {
          await openRepository({ repositoryPath: target.repositoryPath });
        }
        if (useAppStore.getState().activeWorkspaceId !== target.workspaceId) {
          await switchWorkspace({ workspaceId: target.workspaceId });
        }
      })().finally(() => {
        setBusyAttentionId((current) =>
          current === target.id ? null : current,
        );
      });
    },
    [inboxEntryByItemId, openNotificationContext, openRepository, switchWorkspace],
  );

  // A row's Open: the entry's own target, through its notification when one
  // speaks for it, exactly as the bell opens it.
  const openAttentionEntry = useCallback(
    (target: FleetAttentionItem) => {
      const entry = inboxEntryByItemId.get(target.id);
      if (!entry) {
        if (target.taskId) {
          handleOpenTask({
            repositoryPath: target.repositoryPath,
            workspaceId: target.workspaceId,
            taskId: target.taskId,
          });
        }
        return;
      }
      setExpandedTaskKey(null);
      setSelectedAttentionId(null);
      void openInboxEntry(entry);
    },
    [handleOpenTask, inboxEntryByItemId],
  );

  const markNeedRead = useCallback(
    (target: FleetAttentionItem) => {
      if (!target.notificationId && !target.resultReview) {
        return;
      }
      setBusyAttentionId(target.id);
      const result = target.resultReview;
      const action = result
        ? setResultReviewed({
            repositoryPath: result.repositoryPath,
            workspaceId: result.workspaceId,
            taskId: result.taskId,
            turnId: result.turnId,
            reviewed: true,
          })
        : markNotificationRead({ id: target.notificationId! });
      void action
        .catch((error: unknown) => {
          toast.error(
            error instanceof Error
              ? error.message
              : tI18n("fleet:fleetView.reviewWasNotSavedRetry"),
          );
        })
        .finally(() => {
          setBusyAttentionId((current) =>
            current === target.id ? null : current,
          );
        });
    },
    [markNotificationRead, tI18n],
  );

  const dismissNeed = useCallback(
    (target: FleetAttentionItem) => {
      if (!target.notificationId) {
        return;
      }
      setBusyAttentionId(target.id);
      // Resolving (not just reading) is what makes the notification eligible
      // for expiry-based pruning and removes it from the attention projection.
      void markNotificationRead({
        id: target.notificationId,
        resolvedAt: new Date().toISOString(),
      }).finally(() => {
        setBusyAttentionId((current) =>
          current === target.id ? null : current,
        );
      });
    },
    [markNotificationRead],
  );

  const snoozeNeed = useCallback(
    (target: FleetAttentionItem, durationMs: number) => {
      setBusyAttentionId(target.id);
      void snoozeFleetAttention({
        attentionId: target.id,
        workspaceId: target.workspaceId,
        snoozedUntil: resolveSnoozeDeadline({ durationMs }),
      })
        .catch((error: unknown) => {
          toast.error(
            error instanceof Error
              ? error.message
              : tI18n("fleet:fleetView.snoozeWasNotSavedRetry"),
          );
        })
        .finally(() => {
          setBusyAttentionId((current) =>
            current === target.id ? null : current,
          );
        });
    },
    [tI18n],
  );

  const restoreSnoozedNeeds = useCallback(() => {
    const attentionIds = snoozedAttentionIds;
    if (attentionIds.length === 0) {
      return;
    }
    void Promise.all(Array.from({ length: Math.ceil(attentionIds.length / 1000) }, (_, index) =>
      clearFleetAttentionSnoozes({ attentionIds: attentionIds.slice(index * 1000, (index + 1) * 1000) }))).catch(
      (error: unknown) => {
        toast.error(
          error instanceof Error
            ? error.message
            : tI18n("fleet:fleetView.snoozedItemsWereNotRestoredRetry"),
        );
      },
    );
  }, [snoozedAttentionIds, tI18n]);

  // Bulk clear of `In review`: the menu already said what each effect does;
  // this applies the chosen plan and offers Undo where the data allows it.
  const bulkActions = useFleetBulkActions();
  const { apply: applyBulkPlan } = bulkActions;
  const clearReviewNeeds = useCallback(
    (plan: FleetBulkPlan) => {
      void applyBulkPlan(plan);
    },
    [applyBulkPlan],
  );

  const openAttentionItemPr = useCallback((target: FleetAttentionItem) => {
    if (!target.prUrl) {
      return;
    }
    void window.api?.shell?.openExternal?.({ url: target.prUrl });
  }, []);

  const openNextAttentionItem = useCallback(() => {
    const queue = blockingItems.length > 0 ? blockingItems : attentionTargets;
    if (queue.length === 0) {
      return;
    }
    const selectedIndex = queue.findIndex(
      (target) => target.id === selectedAttentionId,
    );
    const nextTarget =
      queue[selectedIndex >= 0 ? (selectedIndex + 1) % queue.length : 0];
    if (nextTarget) {
      setBridgeFilter(null);
      openAttentionItem(nextTarget);
    }
  }, [attentionTargets, blockingItems, openAttentionItem, selectedAttentionId]);

  const clearFilters = useCallback(() => {
    setBoardFilter("active");
    setOwnerFilter("all");
    setSearchQuery("");
  }, []);

  // "Open Fleet on this row": show the task with only what hid it reset,
  // open its panel (the open agent in Tree), and scroll to it.
  const focusView = useMemo<FleetFocusView>(
    () => ({ filter: boardFilter, owner: ownerFilter, query: searchQuery, collapsedRepositories }),
    [boardFilter, collapsedRepositories, ownerFilter, searchQuery],
  );
  const showFocusedTask = useCallback(
    ({ taskKey, view }: { taskKey: string; view: FleetFocusView }) => {
      setBridgeFilter(null);
      setBoardFilter(view.filter);
      setOwnerFilter(view.owner);
      setSearchQuery(view.query);
      setCollapsedRepositories(view.collapsedRepositories);
      setSelectedAttentionId(null);
      setExpandedTaskKey(taskKey);
      if (boardLayout === "tree") useFleetViewStore.getState().setOpenAgentKey(taskKey);
    },
    [boardLayout],
  );
  useFleetFocusRequest({
    repositories,
    layout: boardLayout,
    nowMs,
    view: focusView,
    attentionItemsByWorkspaceId,
    onShow: showFocusedTask,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      // Esc steps back one level at a time: an open panel, then the row
      // being triaged, then the search, and only then Fleet itself.
      if (event.key === "Escape") {
        if (selectedAttentionIdRef.current || expandedTaskKeyRef.current) {
          event.preventDefault();
          const triggerId = selectedAttentionIdRef.current
            ? `fleet-attention-trigger-${selectedAttentionIdRef.current}`
            : null;
          setSelectedAttentionId(null);
          setExpandedTaskKey(null);
          if (triggerId) {
            window.requestAnimationFrame(() => document.getElementById(triggerId)?.focus());
          }
          return;
        }
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.closest("[data-inbox-entry]")) {
          event.preventDefault();
          active.blur();
          return;
        }
        if (filterInputRef.current?.value.trim()) {
          event.preventDefault();
          setSearchQuery("");
          return;
        }
        closeFleetView();
        return;
      }
      const target = event.target;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (!isTyping && event.key.toLowerCase() === "n") {
        event.preventDefault();
        openNextAttentionItem();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeFleetView, openNextAttentionItem]);

  const isFilterActive = isFleetBoardFilterActive({
    filter: cardFilter,
    query: searchQuery,
  }) || isTableOnlyFilter(boardFilter) || ownerFilter !== "all";
  const settled = allCardKeys.every(
    (cardKey) => cardKey in visibilityByCardKey,
  );
  const reported = allCardKeys
    .map((cardKey) => visibilityByCardKey[cardKey])
    .filter((entry): entry is FleetWorkspaceCardVisibility => Boolean(entry));
  const visibleCount = reported.filter((entry) => entry.visible).length;
  const liveCount = reported.filter(
    (entry) => entry.visible && entry.activity === "live",
  ).length;
  // Only meaningful when nothing else is narrowing the board. With a search
  // query in play a hidden dormant workspace may simply not match the query,
  // and "Show dormant" would not bring it back.
  const hiddenDormantCount = searchQuery.trim()
    ? 0
    : reported.filter(
        (entry) =>
          !entry.visible && !entry.isPhantom && entry.activity === "dormant",
      ).length;
  const suppressedDefaultCount = reported.filter(
    (entry) => entry.isPhantom,
  ).length;
  const isBoardEmpty = settled && visibleCount === 0 && repositories.length > 0;
  // The table and the tree draw the same task rows, filters and counts.
  const showsTaskRows = boardLayout === "table" || boardLayout === "tree";
  const headerLiveCount = showsTaskRows ? (tableSummary?.liveWorkspaceCount ?? 0) : liveCount;

  const toggleRepository = useCallback((repositoryPath: string) => {
    setCollapsedRepositories((current) => ({
      ...current,
      [repositoryPath]: !current[repositoryPath],
    }));
  }, []);

  const selectionHandlers = useFleetSelectionKeyboard();
  const selectionTargets = useFleetSelectionStore((state) => state.visibleTargets);
  const bulkRows = useFleetTaskRows({ repositories, filter: "all", searchQuery: "", nowMs });
  return (
    <div {...selectionHandlers} className={sx(styles.root)}>
      <GlobalPageHeader title={tI18n("fleet:fleetView.fleetView")} description={tI18n("fleet:fleetView.fullWorkQueue")} titleIcon={<LayoutGrid />} meta={headerLiveCount > 0 ? tI18n("fleet:fleetView.valueWorkspacevalueInFlight", { count: headerLiveCount }) : tI18n("fleet:fleetView.noAgentTurnsInFlight")} actions={
        <div className={sx(styles.headerActions)}>
          <FleetStopAllButton rows={bulkRows.rows} loading={bulkRows.load.pending.length > 0} />
          <Button size="sm" variant="ghost" onClick={openWorkspaceCleanup}>{tI18n("workspace:cleanupCenter.title")}</Button>
          <Button
            type="button"
            size="sm"
            variant={queueStatus === "next" ? "default" : "ghost"}
            xstyle={styles.headerAction}
            disabled={attentionTargets.length === 0}
            onClick={openNextAttentionItem}
          >
            {queueStatus === "next" ? (
              <ArrowRight className={sx(styles.actionIcon)} aria-hidden="true" />
            ) : queueStatus === "checking" ? (
              <ShieldEllipsis
                className={sx(styles.actionIcon)}
                aria-hidden="true"
              />
            ) : queueStatus === "incomplete" ? (
              <ShieldAlert
                className={sx(styles.actionIcon)}
                aria-hidden="true"
              />
            ) : (
              <ShieldCheck
                className={sx(styles.actionIcon)}
                aria-hidden="true"
              />
            )}
            {queueStatus === "next"
              ? tI18n("fleet:fleetView.openNextItem")
              : queueStatus === "review"
                ? tI18n("fleet:fleetView.reviewQueue")
                : queueStatus === "checking"
                  ? tI18n("fleet:fleetView.checkingQueue")
                  : queueStatus === "incomplete"
                    ? tI18n("fleet:fleetView.queueNotFullyChecked")
                    : tI18n("fleet:fleetView.allClear")}
            {queueStatus === "next" ? (
              <Kbd>N</Kbd>
            ) : null}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            xstyle={styles.headerAction}
            onClick={openAgentPerformance}
          >
            <ChartNoAxesColumn className={sx(styles.actionIcon)} aria-hidden="true" />
            {tI18n("fleet:fleetView.results")}</Button>
          <Tooltip content={tI18n("fleet:fleetView.closeFleetView")}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              xstyle={styles.headerIconAction}
              data-testid="close-fleet-view"
              aria-label={i18n.t("fleet:fleetView.accessibility.closeFleetView")}
              onClick={closeFleetView}
            >
              <X className={sx(styles.closeIcon)} />
            </Button>
          </Tooltip>
        </div>
      } />

      <OpenPathDialog open={openPath} onOpenChange={setOpenPath} onSubmitPath={(inputPath) => openRepositoryFromPath({ inputPath })} onBrowse={async () => { await useAppStore.getState().createRepository({}); setOpenPath(false); }} />
      <FleetBulkControl rows={bulkRows.rows} loading={bulkRows.load.pending.length > 0} onOpenTask={handleOpenTask} />
      {repositories.length === 0 ? <Empty><EmptyHeader><EmptyMedia variant="icon"><FolderTree /></EmptyMedia><EmptyTitle>{tI18n("fleet:fleetView.noWorkspaces")}</EmptyTitle><EmptyDescription>{tI18n("fleet:fleetView.openARepositoryOrWorkspaceToSee")}</EmptyDescription></EmptyHeader><Button onClick={() => setOpenPath(true)}>{i18n.t("workspace:welcome.openRepository")}</Button></Empty> : <>
      {resultReviewError ? (
        <div
          role="alert"
          className={sx(styles.notice)}
        >
          <span>{resultReviewError}</span>
          <Button size="sm" variant="outline" onClick={refreshResultReviews}>
            {tI18n("fleet:fleetView.retryResultReviews")}</Button>
        </div>
      ) : resultReviewHasMore ? (
        <p
          role="status"
          className={sx(styles.noticeMuted)}
        >
          {tI18n("fleet:fleetView.pendingResultsLimit", { count: resultReviewTotal })}
        </p>
      ) : null}
      <FleetBridge rows={bulkRows.rows} items={attentionTargets} nowMs={nowMs}
        checking={queueStatus === "checking" || queueStatus === "incomplete" ||
          bulkRows.load.pending.length > 0 || bulkRows.load.failed.length > 0}
        filter={bridgeFilter} setFilter={(value) => {
          setSelectedAttentionId(null);
          setExpandedTaskKey(null);
          setBridgeFilter(value);
        }} onOpenTask={handleOpenTask} onOpenPr={openAttentionItemPr}>
      <div
        data-fleet-view-root="true"
        className={sx(styles.body)}
      >
        {/* Waiting decisions on top, bounded and scrolling, then the board.
            The band grows (still bounded) while a row's control panel is open. */}
        <aside
          className={sx(
            styles.inbox,
            Boolean(selectedAttentionId) && styles.inboxExpanded,
          )}
          data-fleet-inbox-band=""
        >
          <FleetAttentionInbox
            items={attentionTargets}
            selectedAttentionId={selectedAttentionId}
            busyAttentionId={busyAttentionId}
            snoozedCount={snoozedCount}
            clearingReview={bulkActions.applying}
            onOpen={openAttentionItem}
            onOpenEntry={openAttentionEntry}
            onOpenTask={handleOpenTask}
            onMarkRead={markNeedRead}
            onDismiss={dismissNeed}
            onSnooze={snoozeNeed}
            onClearReview={clearReviewNeeds}
            onRestoreSnoozed={restoreSnoozedNeeds}
            onOpenPr={openAttentionItemPr}
            onClearSelection={() => setSelectedAttentionId(null)}
          />
        </aside>

        <div className={sx(styles.board)}>
          <div className={sx(styles.toolbar)}>
            {showsTaskRows ? <FleetGroupingControl /> : null}
            <SegmentedControl
              aria-label={tI18n("fleet:fleetView.filterLabel")}
              value={boardFilter}
              onValueChange={setBoardFilter}
              options={(showsTaskRows ? FLEET_TABLE_FILTER_OPTIONS : FLEET_BOARD_FILTER_OPTIONS).map((option) => ({
                value: option.value,
                label: option.label,
                title: option.hint,
              }))}
            />
            {showsTaskRows ? <FleetOwnerFilterMenu value={ownerFilter} onChange={setOwnerFilter} /> : null}
            <div className={sx(styles.searchField)}>
              <Search className={sx(styles.searchIcon)} aria-hidden="true" />
              <Input
                ref={filterInputRef}
                data-fleet-filter-input="true"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={tI18n("fleet:fleetView.findWorkspaceBranchOrTask")}
                aria-label={tI18n("fleet:fleetView.searchWorkspacesBranchesOrTasks")}
                xstyle={styles.searchInput}
              />
              {searchQuery ? (
                <Tooltip content={tI18n("fleet:fleetView.clearSearch")}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    xstyle={styles.searchClear}
                    aria-label={tI18n("fleet:fleetView.clearSearch")}
                    onClick={() => setSearchQuery("")}
                  >
                    <X className={sx(styles.actionIcon)} />
                  </Button>
                </Tooltip>
              ) : null}
            </div>
            <Checkbox checked={includeMessageText} onCheckedChange={(checked) => setIncludeMessageText(Boolean(checked))}
              label={tI18n("fleet:fleetView.includeMessageText")} data-testid="fleet-include-message-text" />
            {/* Last, so it stays put while the applied filters come and go. */}
            <SegmentedControl
              aria-label={tI18n("fleet:fleetView.layoutLabel")}
              value={boardLayout}
              onValueChange={setBoardLayout}
              options={[
                {
                  value: "tree",
                  label: tI18n("fleet:fleetView.tree"),
                  icon: <ListTree aria-hidden="true" />,
                  testId: "fleet-board-layout-tree",
                },
                {
                  value: "cards",
                  label: tI18n("fleet:fleetView.cards"),
                  icon: <LayoutGrid aria-hidden="true" />,
                  testId: "fleet-board-layout-cards",
                },
                {
                  value: "table",
                  label: tI18n("fleet:fleetView.table"),
                  icon: <Table2 aria-hidden="true" />,
                  testId: "fleet-board-layout-table",
                },
              ]}
            />
          </div>
          {isFilterActive ? (
            <AppliedFilters
              xstyle={styles.appliedFilters}
              label={tI18n("fleet:fleetView.appliedFilters")}
              clearAllLabel={tI18n("fleet:fleetView.clearAllFilters")}
              filters={fleetAppliedFilters({ filter: boardFilter, owner: ownerFilter, query: searchQuery })}
              onRemove={(id) => {
                if (id === "query") setSearchQuery("");
                else if (id === "owner") setOwnerFilter("all");
                else setBoardFilter("active");
              }}
              onClearAll={clearFilters}
            />
          ) : null}

          <div
            data-fleet-board-scroll="true"
            className={sx(styles.scroller)}
          >
            {includeMessageText ? <FleetContentSearchResults search={contentSearch} query={searchQuery} /> : null}
            {repositories.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FolderTree />
                  </EmptyMedia>
                  <EmptyTitle>{tI18n("fleet:fleetView.noWorkspaces")}</EmptyTitle>
                  <EmptyDescription>
                    {tI18n("fleet:fleetView.openARepositoryOrWorkspaceToSee")}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : boardLayout === "tree" ? (
              <FleetAgentTree
                suppressEmptyMessage={includeMessageText && contentSearch.results.length > 0}
                repositories={repositories}
                filter={boardFilter}
                owner={ownerFilter}
                searchQuery={searchQuery}
                nowMs={nowMs}
                onOpenTask={handleOpenTask}
                onSummaryChange={setTableSummary}
              />
            ) : boardLayout === "table" ? (
              <FleetTaskTable
                suppressEmptyMessage={includeMessageText && contentSearch.results.length > 0}
                repositories={repositories}
                filter={boardFilter}
                owner={ownerFilter}
                searchQuery={searchQuery}
                nowMs={nowMs}
                expandedTaskKey={expandedTaskKey}
                onCloseTaskControl={() => setExpandedTaskKey(null)}
                onOpenTask={handleOpenTask}
                onSummaryChange={setTableSummary}
              />
            ) : (
              <>
                {isBoardEmpty && !(includeMessageText && contentSearch.results.length > 0) ? (
                  <div className={sx(styles.boardEmpty)}>
                    <p className={sx(styles.boardEmptyTitle)}>{tI18n("fleet:fleetView.nothingActive")}</p>
                    <p className={sx(styles.boardEmptyHint)}>
                      {hiddenDormantCount > 0
                        ? tI18n("fleet:fleetView.valueDormantWorkspacevalueHidden", { count: hiddenDormantCount })
                        : tI18n("fleet:fleetView.noWorkspacesMatchTheCurrentFilter")}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      xstyle={styles.boardEmptyAction}
                      onClick={
                        hiddenDormantCount > 0
                          ? () => setBoardFilter("all")
                          : clearFilters
                      }
                    >
                      {hiddenDormantCount > 0
                        ? tI18n("fleet:fleetView.showDormant")
                        : tI18n("fleet:fleetView.resetFilters")}
                    </Button>
                  </div>
                ) : null}

                {repositories.map((repository) => {
                  const isCollapsed = Boolean(
                    collapsedRepositories[repository.repositoryPath],
                  );
                  const repositoryCardKeys = repository.workspaces.map((workspace) =>
                    getFleetWorkspaceKey(repository.repositoryPath, workspace.id),
                  );
                  const repositoryVisibleCount = repositoryCardKeys.filter(
                    (cardKey) => visibilityByCardKey[cardKey]?.visible,
                  ).length;
                  const hideRepository = settled && repositoryVisibleCount === 0;

                  return (
                    <section
                      key={repository.repositoryPath}
                      className={sx(styles.repositorySection)}
                      hidden={hideRepository}
                    >
                      <div className={sx(styles.repositoryHeading)}>
                      <FleetGroupHeader controlOnly title={repository.repositoryName} keys={(isCollapsed ? [] : selectionTargets).filter((target) => target.repositoryPath === repository.repositoryPath).map((target) => target.key)} />
                      <AuiButton
                        layout="host"
                        type="button"
                        xstyle={[styles.repositoryHeader, focusRing.ringInset]}
                        aria-expanded={!isCollapsed}
                        aria-label={
                          isCollapsed
                            ? tI18n("fleet:fleetView.expandRepository", { name: repository.repositoryName })
                            : tI18n("fleet:fleetView.collapseRepository", { name: repository.repositoryName })
                        }
                        onClick={() => toggleRepository(repository.repositoryPath)}
                      >
                        {isCollapsed ? (
                          <ChevronRight
                            className={sx(styles.repositoryChevron)}
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronDown
                            className={sx(styles.repositoryChevron)}
                            aria-hidden="true"
                          />
                        )}
                        <span className={sx(styles.repositoryName)}>
                          {repository.repositoryName}
                        </span>
                        <span className={sx(styles.repositoryCount)}>
                          {repositoryVisibleCount}
                        </span>
                        {repository.isCurrent ? (
                          // A status chip, so it is the AUI `Badge` rather
                          // than a span wearing a hand-rolled hairline, a
                          // `radiusMark`, and an off-ramp font size.
                          <Badge
                            className={sx(styles.repositoryCurrent)}
                            variant="outline"
                          >
                            {tI18n("fleet:fleetView.current")}</Badge>
                        ) : null}
                      </AuiButton>
                      </div>
                      <div
                        hidden={isCollapsed}
                        // Width-driven rather than breakpoint-driven: the board
                        // sits between two sidebars, so viewport breakpoints
                        // would size cards against space the board never has.
                        //
                        // Capped at three columns per row: past that the cards
                        // are too narrow to read a task list in, and a wide
                        // monitor otherwise fans out to five or six. The track
                        // floor is the larger of the 17rem card minimum and an
                        // exact third of the row (minus the two 0.625rem gaps),
                        // so wide rows land on exactly three and narrow rows
                        // still collapse to two and then one.
                        className={sx(styles.cardGrid, repository.workspaces.length > 20 && styles.virtualCardGrid, isCollapsed && styles.collapsedGrid)}
                      >
                        {(() => { const ordered = orderRepositoryWorkspaces(
                          repository,
                          visibilityByCardKey,
                          boardOrderContext,
                        ); const entries = ordered.map((workspace) => {
                          const cardKey = getFleetWorkspaceKey(
                            repository.repositoryPath,
                            workspace.id,
                          );
                          const card = (
                            <MemoizedFleetWorkspaceCard
                              key={cardKey}
                              cardKey={cardKey}
                              repositoryPath={repository.repositoryPath}
                              repositoryName={repository.repositoryName}
                              workspace={workspace}
                              isCurrentRepository={repository.isCurrent}
                              repositoryCollapsed={isCollapsed}
                              filter={cardFilter}
                              searchQuery={searchQuery}
                              nowMs={nowMs}
                              attentionItems={
                                attentionItemsByWorkspaceId[workspace.id] ??
                                EMPTY_NEEDS
                              }
                              expandedTaskKey={expandedTaskKey}
                              onOpenTask={handleOpenTask}
                              onOpenWorkspace={handleOpenWorkspace}
                              onToggleTaskControl={handleToggleTaskControl}
                              onVisibilityChange={handleVisibilityChange}
                            />
                          );
                          return { key: cardKey, card, visible: visibilityByCardKey[cardKey]?.visible, taskKeys: visibilityByCardKey[cardKey]?.taskKeys ?? [] };
                        }); return ordered.length > 20 ? <FleetVirtualCardGrid entries={entries} /> : entries.map((entry) => entry.card); })()}
                      </div>
                    </section>
                  );
                })}

                {hiddenDormantCount > 0 || suppressedDefaultCount > 0 ? (
                  <div className={sx(styles.footnote)}>
                    <CircleDashed
                      className={sx(styles.footnoteIcon)}
                      aria-hidden="true"
                    />
                    {hiddenDormantCount > 0 ? (
                      <span>
                        {tI18n("fleet:fleetView.valueDormantWorkspacevalueHidden", { count: hiddenDormantCount })}</span>
                    ) : null}
                    {suppressedDefaultCount > 0 ? (
                      <span title={tI18n("fleet:fleetView.rememberedRepositoriesAlwaysCarryADefaultWorkspace")}>
                        {hiddenDormantCount > 0 ? "· " : ""}
                        {tI18n("fleet:fleetView.unusedDefaultsHidden", { count: suppressedDefaultCount })}</span>
                    ) : null}
                    {hiddenDormantCount > 0 && cardFilter !== "all" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        xstyle={styles.footnoteAction}
                        onClick={() => setBoardFilter("all")}
                      >
                        {tI18n("fleet:fleetView.showDormant")}</Button>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
      </FleetBridge>
      </>}
    </div>
  );
}
