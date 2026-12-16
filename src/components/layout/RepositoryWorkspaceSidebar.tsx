import { MAC_WINDOW_CONTROLS } from "@/lib/window-controls";
import { cleanupStyles } from "./workspace-cleanup-center.styles";
import { SidebarVirtualList } from "./SidebarVirtualList";
import { WorkspaceArchiveRecovery } from "./WorkspaceArchiveRecovery";
import { ArchivedWorkspaceShelf } from "./ArchivedWorkspaceShelf";
import { openWorkspaceCleanup } from "./workspace-cleanup-events";
import { setAutomaticTidy, tidyFinishedWorkspaces, useAutomaticTidyRepositories } from "./workspace-tidy";
import { workspaceCleanupReasonText } from "./workspace-cleanup-reasons";
import { ArchiveNestedWorkspacesOption, delegationWorkState, nestedWorkspaceIndent, topLevelReorderSteps, useDelegatedWorkspaceNesting, WorkspaceChildrenToggle } from "./workspace-sidebar-nesting";
import { SegmentedControl } from "@/components/system/SegmentedControl";
import { i18n, useTranslation } from "@/i18n";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Tooltip as AuiTooltip } from "@/components/aui/components/Tooltip";
import { getReorderDestinationIndex } from "@atlaskit/pragmatic-drag-and-drop-hitbox/util/get-reorder-destination-index";
import {
  ChevronRight,
  FolderOpen,
  FolderTree,
  Radar,
  Archive,
  PanelLeft,
  Pin,
  Plus,
  Rocket,
  Rows2,
  Rows3,
  Search,
  Settings,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ConfirmDialog } from "@/components/layout/ConfirmDialog";
import { useArchiveRetention, WorkspaceArchiveRetention } from "@/components/layout/workspace-archive-retention";
import { panelBarStyles } from "@/components/layout/panel-bar.constants";
import { setWorkspaceSidebarCollapsed } from "@/store/workspace-sidebar-fold-store";
import { repositorySidebarStyles } from "@/components/layout/repository-workspace-sidebar.styles";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { transition } from "@/components/aui/recipes/transition";
import { cx, sx } from "@/components/aui/utils/stylex";
import {
  buildCollapsedWorkspaceEntries,
  buildRepositorySidebarAttentionAlert,
  buildSidebarWorkQueueEntries,
  buildWorkspaceArchiveDialogCopy,
  filterRepositorySidebarRepositories,
  buildVisibleWorkspaceShortcutTargets,
  getWorkspaceShortcutLabel,
  orderSidebarRepositoriesByPins,
  WORKSPACE_SHORTCUT_COUNT,
  type RepositorySidebarAttentionAlert,
  type RepositorySidebarCollapsedRepositoryView,
  workspaceRowLabelProps,
} from "@/components/layout/RepositoryWorkspaceSidebar.utils";
import { isEditableShortcutTarget } from "@/components/layout/app-shell.shortcuts";
import { CreateWorkspaceDialog } from "@/components/layout/CreateWorkspaceDialog";
import { OpenPathDialog } from "@/components/layout/OpenPathDialog";
import { StaveAppMenuButton } from "@/components/layout/StaveAppMenuButton";
import { useBridgeAttention } from "@/store/bridge-attention-store";
import type { SectionId } from "@/components/layout/settings-dialog.schema";
import { WorkspaceIdentityMark } from "@/components/layout/workspace-accent";
import { WorkspaceAccountLimitIcon } from "@/components/layout/WorkspaceAccountLimitIcon";
import { WorkspaceProgressTaskTree } from "@/components/layout/WorkspaceProgressTaskTree";
import { RepositoryIdentityMark } from "@/components/layout/repository-appearance";
import { useSortableListMonitor } from "@/hooks/use-sortable-list";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  Loader,
  Input,
} from "@/components/ui";
import {
  classifyTaskStatus,
  resolveBridgeTaskSurfaceStatus,
  compareBridgeTaskStatus,
  type BridgeTaskStatus,
} from "@/lib/bridge/task-status";
import { workQueueAttentionPriority } from "@/lib/bridge/work-attention-order";
import { WorkQueueExpandButton } from "./WorkQueueExpandButton";
import { WorkQueueLaneList } from "./WorkQueueLaneList";
import { isDelegatedTask, isTaskArchived } from "@/lib/tasks";
import { useSidebarWorkQueueGroups } from "./useSidebarWorkQueueGroups";
import { SidebarEmptyState } from "@/components/layout/SidebarEmptyState";
import { SidebarPrimaryNav, SidebarPrimaryNavCollapsed } from "./SidebarPrimaryNav";
import { useAppStore } from "@/store/app.store";
import { moveWorkspacePinGroup } from "@/store/workspace-sidebar-pins";
import type { SidebarNavView } from "@/store/app-settings";
import type { WorkspaceSidebarItemDisplayMode } from "@/store/layout.utils";
import { archiveCheckout, type WorkspaceArchiveConfirmation } from "@/store/workspace-archive-cleanup";
import {
  isWorkspaceActivationKey,
  moveWorkspaceRowFocus,
  WORKSPACE_ROW_FOCUS_ATTRIBUTE,
  WorkspaceHoverPreviewTooltip,
  WorkspaceLeadingStatusIcon,
  RepositoryAttentionAlertIcon,
  WorkspaceRespondingCountBadge,
  InlineWorkspaceLabel,
  WorkspaceRowSecondary,
  IS_MAC,
  SortableSidebarItem,
} from "./workspace-sidebar-rows";
import {
  ProjectRowMoreMenu,
  SidebarRowContextMenu,
  WorkspaceRowActions,
  WorkspaceRowMenuScope,
  type SidebarRowMenuEntry,
} from "./sidebar-row-menus";

function toggleWorkspacePin(workspaceId: string) {
  const { settings, updateSettings } = useAppStore.getState();
  const ids = settings.sidebarPinnedWorkspaceIds;
  updateSettings({
    patch: {
      sidebarPinnedWorkspaceIds: ids.includes(workspaceId)
        ? ids.filter((id) => id !== workspaceId)
        : [...ids, workspaceId],
    },
  });
}

function updatePinOrder(groups: (readonly string[])[], fromIndex: number, toIndex: number) {
  const { settings, updateSettings } = useAppStore.getState();
  const pins = moveWorkspacePinGroup(settings.sidebarPinnedWorkspaceIds, groups, fromIndex, toIndex);
  if (pins !== settings.sidebarPinnedWorkspaceIds) {
    updateSettings({ patch: { sidebarPinnedWorkspaceIds: pins } });
  }
}

type RepositorySidebarView = RepositorySidebarCollapsedRepositoryView;
type ArchiveTarget = { id: string; name: string; confirmedArchive: WorkspaceArchiveConfirmation };
/**
 * The two sidebar views, in toggle order. Both list the same workspaces, so
 * either is a complete way to navigate — `repositories` sorts by where a workspace
 * lives, `work-queue` sorts by what it wants from you.
 */
const SIDEBAR_NAV_VIEW_OPTIONS: readonly {
  value: SidebarNavView;
  label: string;
  Icon: typeof FolderTree;
}[] = [
  { value: "projects", get label() { return i18n.t("workspace:repositoryWorkspaceSidebar.repositories"); }, Icon: FolderTree },
  { value: "work-queue", get label() { return i18n.t("workspace:repositoryWorkspaceSidebar.workQueue"); }, Icon: Radar },
] as const;
const DEFAULT_COLLAPSED_REPOSITORY_SIDEBAR_WIDTH = 64;
export const COLLAPSED_REPOSITORY_SIDEBAR_WIDTH = IS_MAC
  ? Math.max(DEFAULT_COLLAPSED_REPOSITORY_SIDEBAR_WIDTH, MAC_WINDOW_CONTROLS.width)
  : DEFAULT_COLLAPSED_REPOSITORY_SIDEBAR_WIDTH;
const REPOSITORY_SORTABLE_LIST_ID = "sidebar-projects";
const PINNED_REPOSITORY_SORTABLE_LIST_ID = "sidebar-pinned-projects";
const WORKSPACE_SORTABLE_LIST_PREFIX = "sidebar-workspaces:";
const PINNED_WORKSPACE_SORTABLE_LIST_PREFIX = "sidebar-pinned-workspaces:";
export function RepositoryWorkspaceSidebar(args: {
  width: number;
  collapsed: boolean;
  onOpenCommandPalette: () => void;
  onOpenKeyboardShortcuts: () => void;
  onOpenSettings: (options?: {
    repositoryPath?: string | null;
    section?: SectionId;
  }) => void;
  onPreloadSettings: () => void;
  onKickoffWorkspace: (repositoryPath: string) => Promise<void> | void;
}) {
  const { t: tI18n } = useTranslation(["workspace", "common"]);
  const [collapsedByRepositoryPath, setCollapsedByRepositoryPath] = useState<
    Record<string, boolean>
  >({});
  // Lane collapse is deliberately session-local, matching `collapsedByRepositoryPath`:
  // both answer "what am I ignoring right now", not "how do I like my sidebar".
  const [busyRepositoryPath, setBusyRepositoryPath] = useState<string | null>(null);
  const automaticTidyRepositories = useAutomaticTidyRepositories();
  const [busyWorkspaceKey, setBusyWorkspaceKey] = useState<string | null>(null);
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [openPathDialogOpen, setOpenPathDialogOpen] = useState(false);
  const [workspaceSearchQuery, setWorkspaceSearchQuery] = useState("");
  const [reorderAnnouncement, setReorderAnnouncement] = useState("");
  const [workspaceToClose, setWorkspaceToClose] = useState<ArchiveTarget & {
    /** Delegated children nested under it, deepest first. */
    nested: ArchiveTarget[];
  } | null>(null);
  const [nestedArchive, setNestedArchive] = useState<{ include: boolean; failure: { name: string; reason: string } | null }>({ include: false, failure: null });
  const [closingWorkspaceId, setClosingWorkspaceId] = useState<string | null>(
    null,
  );
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [
    currentRepositoryPath,
    currentRepositoryName,
    workspaces,
    activeWorkspaceId,
    recentRepositories,
    workspaceDefaultById,
    workspaceBranchById,
    workspacePathById,
    activeWorkspaceBranch,
    activeWorkspaceCwd,
    workspaceSidebarItemDisplayMode,
    sidebarShowBridgeView,
    sidebarNavView,
    sidebarPinnedWorkspaceIds,
    defaultBranch,
    repositoryWorkspaceInitCommand,
    repositoryUseRootNodeModulesSymlink,
    createRepository,
    openRepositoryFromPath,
    openRepository,
    moveRepositoryInList,
    switchWorkspace,
    moveWorkspaceInRepositoryList,
    createWorkspace,
    importWorkspaceFromWorktree,
    closeWorkspace,
    renameWorkspace,
    setLayout,
    updateSettings,
    fetchAllWorkspacePrStatuses,
    hydrateWorkspaces,
    activeTasks,
    messagesByTask,
    activeTurnIdsByTask,
    providerTurnActivityByTask,
    workspaceRuntimeCacheById,
  ] = useAppStore(
    useShallow((state) => {
      return [
        state.repositoryPath,
        state.repositoryName,
        state.workspaces,
        state.activeWorkspaceId,
        state.recentRepositories,
        state.workspaceDefaultById,
        state.workspaceBranchById,
        state.workspacePathById,
        state.workspaceBranchById[state.activeWorkspaceId] ?? "main",
        state.workspacePathById[state.activeWorkspaceId] ??
          state.repositoryPath ??
          undefined,
        state.layout.workspaceSidebarItemDisplayMode,
        state.settings.sidebarShowBridgeView,
        state.settings.sidebarNavView,
        state.settings.sidebarPinnedWorkspaceIds,
        state.defaultBranch,
        (state.repositoryPath
          ? state.recentRepositories.find(
              (repository) => repository.repositoryPath === state.repositoryPath,
            )?.newWorkspaceInitCommand
          : "") ?? "",
        state.repositoryPath
          ? state.recentRepositories.find(
              (repository) => repository.repositoryPath === state.repositoryPath,
            )?.newWorkspaceUseRootNodeModulesSymlink === true
          : false,
        state.createRepository,
        state.openRepositoryFromPath,
        state.openRepository,
        state.moveRepositoryInList,
        state.switchWorkspace,
        state.moveWorkspaceInRepositoryList,
        state.createWorkspace,
        state.importWorkspaceFromWorktree,
        state.closeWorkspace,
        state.renameWorkspace,
        state.setLayout,
        state.updateSettings,
        state.fetchAllWorkspacePrStatuses,
        state.hydrateWorkspaces,
        state.tasks,
        state.messagesByTask,
        state.activeTurnIdsByTask,
        state.providerTurnActivityByTask,
        state.workspaceRuntimeCacheById,
      ] as const;
    }),
  );
  // While a global view owns the main column, the active workspace is only
  // the last place opened: no selected fill and no `aria-current`.
  const showingWorkspace = useAppStore(
    (state) => state.activeAppSurface.kind === "workspace",
  );
  const highestAttentionByWorkspaceId = useBridgeAttention((snapshot) => snapshot.highestAttentionByWorkspaceId);
  const attentionItemsByWorkspaceId = useBridgeAttention((snapshot) => snapshot.attentionItemsByWorkspaceId);
  const isWorkQueueView = sidebarNavView === "work-queue";
  const registryOrder = useMemo<RepositorySidebarView[]>(() => {
    const rememberedCurrentRepository = currentRepositoryPath
      ? recentRepositories.find(
          (repository) => repository.repositoryPath === currentRepositoryPath,
        )
      : null;
    const currentRepository = currentRepositoryPath
      ? ({
          repositoryPath: currentRepositoryPath,
          repositoryName: currentRepositoryName ?? "project",
          appearanceIcon: rememberedCurrentRepository?.appearanceIcon,
          appearanceColor: rememberedCurrentRepository?.appearanceColor,
          workspaces: workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            isDefault: Boolean(workspaceDefaultById[workspace.id]),
            branch: workspaceBranchById[workspace.id],
          })),
          workspacePathById,
          activeWorkspaceId,
          isCurrent: true,
        } satisfies RepositorySidebarView)
      : null;

    const rememberedRepositories = recentRepositories.map(
      (repository) =>
        ({
          repositoryPath: repository.repositoryPath,
          repositoryName: repository.repositoryName,
          appearanceIcon: repository.appearanceIcon,
          appearanceColor: repository.appearanceColor,
          workspaces: repository.workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            isDefault: Boolean(repository.workspaceDefaultById[workspace.id]),
            branch: repository.workspaceBranchById[workspace.id],
          })),
          workspacePathById: repository.workspacePathById,
          activeWorkspaceId: repository.activeWorkspaceId,
          isCurrent: repository.repositoryPath === currentRepositoryPath,
        }) satisfies RepositorySidebarView,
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
    activeWorkspaceId,
    currentRepositoryName,
    currentRepositoryPath,
    recentRepositories,
    workspaceBranchById,
    workspaceDefaultById,
    workspacePathById,
    workspaces, i18n.resolvedLanguage]);
  const repositories = useMemo(
    () => orderSidebarRepositoriesByPins(registryOrder, sidebarPinnedWorkspaceIds),
    [registryOrder, sidebarPinnedWorkspaceIds],
  );
  const pinnedRepositoryGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const repository of repositories) {
      const pins = repository.workspaces.filter((workspace) => workspace.pinned).map((workspace) => workspace.id);
      if (pins.length) groups.set(repository.repositoryPath, pins);
    }
    return groups;
  }, [repositories]);
  const visibleRepositories = useMemo(
    () =>
      filterRepositorySidebarRepositories({
        repositories,
        query: workspaceSearchQuery,
      }),
    [repositories, workspaceSearchQuery, i18n.resolvedLanguage],
  );
  const nesting = useDelegatedWorkspaceNesting({ repositories, visibleRepositories });
  // Archive treats linked worktrees as externally owned, so the confirmation
  // must not promise a branch deletion that `performWorkspaceArchiveCleanup`
  // will never perform.
  const archiveDialogCopy = useMemo(() => {
    if (!workspaceToClose) {
      return null;
    }
    const isLinkedWorktree = workspaceToClose.confirmedArchive.checkout.linked;
    const targets = [workspaceToClose, ...(nestedArchive.include ? workspaceToClose.nested : [])];
    const folderCount = targets.filter(target => !target.confirmedArchive.checkout.linked).length;
    return {
      ...buildWorkspaceArchiveDialogCopy({ workspaceName: workspaceToClose.name, isLinkedWorktree }),
      folderCount,
    };
  }, [workspaceToClose, nestedArchive.include, i18n.resolvedLanguage]);
  const removesFolder = Boolean(archiveDialogCopy?.folderCount) && archiveError !== "worktreeLeftoverFiles";
  const archiveRetention = useArchiveRetention(
    workspaceToClose
      ? [workspaceToClose.id, ...(nestedArchive.include ? workspaceToClose.nested.map((child) => child.id) : [])]
      : null,
  );
  const collapsedWorkspaceEntries = useMemo(
    () =>
      buildCollapsedWorkspaceEntries({
        // Tree order, without rows under a collapsed parent.
        repositories: nesting.displayRepositories,
        activeWorkspaceId,
      }),
    [activeWorkspaceId, nesting.displayRepositories, i18n.resolvedLanguage],
  );
  const recentRepositoryLastOpenedAtByPath = useMemo(() => {
    const map: Record<string, string> = {};
    for (const repository of recentRepositories) {
      map[repository.repositoryPath] = repository.lastOpenedAt;
    }
    return map;
  }, [recentRepositories, i18n.resolvedLanguage]);
  const workspaceBridgeStatusById = useMemo(() => {
    const statusById: Record<string, BridgeTaskStatus> = {};
    if (!isWorkQueueView) {
      // Only the Work queue view reads this — skip the per-task classification
      // pass entirely while the Projects tree is showing.
      return statusById;
    }
    for (const repository of repositories) {
      for (const workspace of repository.workspaces) {
        const isActiveWorkspace =
          repository.isCurrent && workspace.id === activeWorkspaceId;
        const runtimeState = isActiveWorkspace
          ? { tasks: activeTasks, messagesByTask, activeTurnIdsByTask }
          : workspaceRuntimeCacheById[workspace.id];
        if (!runtimeState) {
          continue;
        }

        let bestStatus: BridgeTaskStatus = "idle";
        for (const task of runtimeState.tasks) {
          // A delegated child is surfaced under its parent, so its status must
          // not drive the workspace roll-up on its own.
          if (isTaskArchived(task) || isDelegatedTask(task)) {
            continue;
          }
          const status = resolveBridgeTaskSurfaceStatus({
            hasCurrentFailure: attentionItemsByWorkspaceId[workspace.id]?.some((item) => item.taskId === task.id && item.kind === "run-failed") ?? false,
            activeTurnId: runtimeState.activeTurnIdsByTask[task.id],
            status: classifyTaskStatus({
            task,
            messages: runtimeState.messagesByTask[task.id],
            activeTurnId: runtimeState.activeTurnIdsByTask[task.id] ?? null,
            activity: providerTurnActivityByTask[task.id] ?? null,
            }),
          });
          if (compareBridgeTaskStatus(status, bestStatus) < 0) {
            bestStatus = status;
          }
        }
        statusById[workspace.id] = bestStatus;
      }
    }
    return statusById;
  }, [
    attentionItemsByWorkspaceId,
    activeTasks,
    activeTurnIdsByTask,
    activeWorkspaceId,
    messagesByTask,
    repositories,
    providerTurnActivityByTask,
    isWorkQueueView,
    workspaceRuntimeCacheById, i18n.resolvedLanguage]);
  const workQueueEntries = useMemo(
    () =>
      isWorkQueueView
        ? buildSidebarWorkQueueEntries({
            // `visibleRepositories`, not `repositories`: the search box filters both
            // views through the same predicate, so a query narrows the queue
            // exactly the way it narrows the tree.
            repositories: visibleRepositories,
            recentRepositoryLastOpenedAtByPath,
            statusByWorkspaceId: workspaceBridgeStatusById,
            // Only needs that show a leading icon may pull a workspace up the
            // order (`workQueueAttentionPriority`, the shared rule).
            attentionPriorityByWorkspaceId: Object.fromEntries(
              Object.entries(highestAttentionByWorkspaceId).map(
                ([workspaceId, item]) => [workspaceId, workQueueAttentionPriority(item?.kind)],
              ),
            ),
            activeWorkspaceId,
          })
        : [],
    [
      activeWorkspaceId,
      isWorkQueueView,
      visibleRepositories,
      recentRepositoryLastOpenedAtByPath,
      highestAttentionByWorkspaceId,
      workspaceBridgeStatusById, i18n.resolvedLanguage],
  );
  const workQueueGroups = useSidebarWorkQueueGroups({
    entries: workQueueEntries,
    highestAttentionByWorkspaceId,
  });
  // Collapsing a repository hides its workspace rows, so the repository row carries
  // the rolled-up alert for anything blocking inside it.
  const attentionAlertByRepositoryPath = useMemo(() => {
    const alertByPath: Record<string, RepositorySidebarAttentionAlert> = {};
    for (const repository of repositories) {
      const alert = buildRepositorySidebarAttentionAlert({
        workspaces: repository.workspaces,
        attentionItemsByWorkspaceId,
      });
      if (alert) {
        alertByPath[repository.repositoryPath] = alert;
      }
    }
    return alertByPath;
  }, [attentionItemsByWorkspaceId, repositories, i18n.resolvedLanguage]);
  const workspaceShortcutTargets = useMemo(
    () =>
      buildVisibleWorkspaceShortcutTargets({
        collapsed: args.collapsed,
        collapsedByRepositoryPath,
        repositories: nesting.displayRepositories,
      }),
    [args.collapsed, collapsedByRepositoryPath, nesting.displayRepositories, i18n.resolvedLanguage],
  );
  // Each tree row's box, so its hover preview opens past the row's counts and menu.
  const workspaceRowElementsRef = useRef(new Map<string, HTMLDivElement>());
  const workspaceShortcutLabels = useMemo(
    () =>
      new Map(
        workspaceShortcutTargets.map((target, index) => [
          `${target.repositoryPath}:${target.workspaceId}`,
          getWorkspaceShortcutLabel(index) ?? "",
        ]),
      ),
    [workspaceShortcutTargets, i18n.resolvedLanguage],
  );
  const suppressRowClickRef = useRef(false);

  const suppressNextRowClick = useCallback(() => {
    suppressRowClickRef.current = true;
    window.setTimeout(() => {
      suppressRowClickRef.current = false;
    }, 0);
  }, []);

  function reorderRepository(sourcePath: string, targetPath: string) {
    if (pinnedRepositoryGroups.has(sourcePath)) {
      const projectPaths = [...pinnedRepositoryGroups.keys()];
      return updatePinOrder([...pinnedRepositoryGroups.values()], projectPaths.indexOf(sourcePath), projectPaths.indexOf(targetPath));
    }
    const from = registryOrder.findIndex((repository) => repository.repositoryPath === sourcePath);
    const to = registryOrder.findIndex((repository) => repository.repositoryPath === targetPath);
    if (from < 0 || to < 0) return;
    for (let step = 0; step < Math.abs(to - from); step += 1) {
      moveRepositoryInList({ repositoryPath: sourcePath, direction: to > from ? "down" : "up" });
    }
  }

  function reorderPinnedWorkspace(repositoryPath: string, sourceId: string, targetId: string) {
    const pins = pinnedRepositoryGroups.get(repositoryPath);
    if (!pins) return;
    updatePinOrder(pins.map((id) => [id]), pins.indexOf(sourceId), pins.indexOf(targetId));
  }

  useSortableListMonitor({
    isListMatch: (listId) => listId === REPOSITORY_SORTABLE_LIST_ID || listId === PINNED_REPOSITORY_SORTABLE_LIST_ID,
    onReorder: ({ sourceId, targetId, closestEdge }) => {
      const fromIndex = repositories.findIndex((repository) => repository.repositoryPath === sourceId);
      const targetIndex = repositories.findIndex((repository) => repository.repositoryPath === targetId);
      const source = repositories[fromIndex];
      const target = repositories[targetIndex];
      if (!source || !target || pinnedRepositoryGroups.has(sourceId) !== pinnedRepositoryGroups.has(targetId)) {
        return;
      }
      const destinationIndex = getReorderDestinationIndex({
        startIndex: fromIndex,
        indexOfTarget: targetIndex,
        closestEdgeOfTarget: closestEdge,
        axis: "vertical",
      });
      if (destinationIndex === fromIndex) {
        return;
      }
      const destination = repositories[destinationIndex];
      if (!destination) return;
      reorderRepository(sourceId, destination.repositoryPath);
      setReorderAnnouncement(
        i18n.t("workspace:repositoryWorkspaceSidebar.movedToPosition", {
          name: source.repositoryName || i18n.t("workspace:repositoryWorkspaceSidebar.repositoryFallbackName"),
          position: destinationIndex + 1,
          total: repositories.length,
        }),
      );
      suppressNextRowClick();
    },
  });

  useSortableListMonitor({
    isListMatch: (listId) => listId.startsWith(WORKSPACE_SORTABLE_LIST_PREFIX) || listId.startsWith(PINNED_WORKSPACE_SORTABLE_LIST_PREFIX),
    onReorder: ({ listId, sourceId, targetId, closestEdge }) => {
      const prefix = listId.startsWith(PINNED_WORKSPACE_SORTABLE_LIST_PREFIX) ? PINNED_WORKSPACE_SORTABLE_LIST_PREFIX : WORKSPACE_SORTABLE_LIST_PREFIX;
      const repositoryPath = listId.slice(prefix.length);
      const repository = registryOrder.find((item) => item.repositoryPath === repositoryPath);
      if (!repository) {
        return;
      }
      const topLevel = (nesting.entriesByRepositoryPath.get(repositoryPath) ?? []).filter((entry) => entry.depth === 0);
      const fromIndex = topLevel.findIndex((entry) => entry.item.id === sourceId);
      const targetIndex = topLevel.findIndex((entry) => entry.item.id === targetId);
      const source = topLevel[fromIndex]?.item;
      const target = topLevel[targetIndex]?.item;
      if (!source || !target || source.pinned !== target.pinned) {
        return;
      }
      const destinationIndex = getReorderDestinationIndex({
        startIndex: fromIndex,
        indexOfTarget: targetIndex,
        closestEdgeOfTarget: closestEdge,
        axis: "vertical",
      });
      if (destinationIndex === fromIndex) {
        return;
      }
      const destination = topLevel[destinationIndex]?.item;
      if (!destination) return;
      if (source.pinned) {
        reorderPinnedWorkspace(repositoryPath, sourceId, destination.id);
      } else {
        const direction = destinationIndex > fromIndex ? "down" : "up";
        const sourceRegistryIndex = repository.workspaces.findIndex((workspace) => workspace.id === sourceId);
        const destinationRegistryIndex = repository.workspaces.findIndex((workspace) => workspace.id === destination.id);
        const steps = Math.abs(destinationRegistryIndex - sourceRegistryIndex);
        for (let step = 0; step < steps; step += 1) {
          moveWorkspaceInRepositoryList({ repositoryPath, workspaceId: sourceId, direction });
        }
      }
      setReorderAnnouncement(
        i18n.t("workspace:repositoryWorkspaceSidebar.movedToPosition", {
          name: source.isDefault
            ? i18n.t("workspace:repositoryWorkspaceSidebar.default")
            : source.name || i18n.t("workspace:repositoryWorkspaceSidebar.workspaceFallbackName"),
          position: destinationIndex + 1,
          total: topLevel.length,
        }),
      );
      suppressNextRowClick();
    },
  });

  useEffect(() => {
    setCollapsedByRepositoryPath((current) => {
      let changed = false;
      const next = { ...current };
      for (const repository of repositories) {
        if (!(repository.repositoryPath in next)) {
          next[repository.repositoryPath] = false;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [repositories]);

  // Fetch PR status for all non-default workspaces on mount and every 5 min.
  useEffect(() => {
    void fetchAllWorkspacePrStatuses();
    const interval = setInterval(
      () => {
        void fetchAllWorkspacePrStatuses();
      },
      5 * 60 * 1000,
    );
    return () => clearInterval(interval);
  }, [fetchAllWorkspacePrStatuses]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const hasMod = event.ctrlKey || event.metaKey;
      if (!hasMod || event.altKey || !event.shiftKey) {
        return;
      }

      if (isEditableShortcutTarget(event.target)) {
        return;
      }

      const digitMatch = event.code.match(/^Digit([1-9])$/);
      const shortcutIndex = digitMatch
        ? Number.parseInt(digitMatch[1] ?? "", 10) - 1
        : Number.parseInt(event.key, 10) - 1;
      if (
        Number.isNaN(shortcutIndex) ||
        shortcutIndex < 0 ||
        shortcutIndex >= WORKSPACE_SHORTCUT_COUNT
      ) {
        return;
      }

      const nextWorkspace = workspaceShortcutTargets[shortcutIndex];
      if (!nextWorkspace) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      void handleRepositoryWorkspaceOpen({
        repositoryPath: nextWorkspace.repositoryPath,
        workspaceId: nextWorkspace.workspaceId,
      });
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRepositoryWorkspaceOpen, workspaceShortcutTargets]);
  async function handleRepositoryWorkspaceOpen(args: {
    repositoryPath: string;
    workspaceId?: string;
  }) {
    const workspaceKey = args.workspaceId
      ? `${args.repositoryPath}:${args.workspaceId}`
      : null;
    setBusyRepositoryPath(args.repositoryPath);
    setBusyWorkspaceKey(workspaceKey);
    try {
      if (args.repositoryPath !== useAppStore.getState().repositoryPath) {
        await openRepository({ repositoryPath: args.repositoryPath });
      }
      if (args.workspaceId) {
        const stateNow = useAppStore.getState();
        if (
          stateNow.activeWorkspaceId !== args.workspaceId ||
          stateNow.activeAppSurface.kind !== "workspace"
        ) {
          await switchWorkspace({ workspaceId: args.workspaceId });
        }
      }
    } finally {
      setBusyRepositoryPath(null);
      setBusyWorkspaceKey(null);
    }
  }

  async function handleCreateWorkspaceRequest(repositoryPath: string) {
    setBusyRepositoryPath(repositoryPath);
    try {
      if (repositoryPath !== useAppStore.getState().repositoryPath) {
        await openRepository({ repositoryPath });
      }
      setCreateWorkspaceOpen(true);
    } finally {
      setBusyRepositoryPath(null);
    }
  }

  function handleWorkspaceItemDisplayModeChange(value: string) {
    if (value !== "expanded" && value !== "compact") {
      return;
    }
    setLayout({
      patch: {
        workspaceSidebarItemDisplayMode:
          value as WorkspaceSidebarItemDisplayMode,
      },
    });
  }

  const archiveSelectedWorkspace = (keepWorktree = false, force = false) => {
    if (!workspaceToClose) return;
    const target = workspaceToClose;
    setClosingWorkspaceId(target.id);
    setNestedArchive((current) => ({ ...current, failure: null }));
    void (async () => {
      // Nested subagent workspaces first, deepest first, through the same archive and its checks.
      // The first one refused stops before the parent, so nothing is left nested under an archived row.
      for (const child of nestedArchive.include && !keepWorktree ? target.nested : []) {
        if (!useAppStore.getState().workspaces.some((workspace) => workspace.id === child.id)) continue;
        try { await closeWorkspace({ workspaceId: child.id, confirmedArchive: child.confirmedArchive, preserveLocalWork: true }); }
        catch (error) {
          setNestedArchive((current) => ({ ...current, failure: { name: child.name, reason: workspaceCleanupReasonText(error instanceof Error ? error.message : "cleanupFailed") } }));
          return;
        }
      }
      const outcome = await closeWorkspace({ workspaceId: target.id, confirmedArchive: target.confirmedArchive, preserveLocalWork: true, keepWorktree, force });
      // Archived either way; a leftover folder keeps the dialog open to say so.
      if (outcome?.leftoverFiles) setArchiveError("worktreeLeftoverFiles"); else setWorkspaceToClose(null);
    })().catch((error: unknown) => {
      setArchiveError(error instanceof Error ? error.message : "cleanupFailed");
    }).finally(() => setClosingWorkspaceId(null));
  };

  return (
    <>
      <aside
        data-testid="project-workspace-sidebar"
        data-focus-region="sidebar"
        aria-label={tI18n("workspace:repositoryWorkspaceSidebar.accessibility.sidebar")}
        className={cx(
          "stave-project-sidebar",
          // Folding is an instant width change: animating `width` would
          // re-lay out the whole shell every frame.
          sx(repositorySidebarStyles.aside),
        )}
        style={{
          width: `${args.collapsed ? COLLAPSED_REPOSITORY_SIDEBAR_WIDTH : args.width}px`,
          minWidth: `${args.collapsed ? COLLAPSED_REPOSITORY_SIDEBAR_WIDTH : args.width}px`,
        }}
      >
        <VisuallyHidden aria-live="polite" aria-atomic="true">
          {reorderAnnouncement}
        </VisuallyHidden>
        {/* Expanded height and hairline match TopBar so the chrome border continues. */}
        <div
          data-testid="project-workspace-sidebar-chrome"
          className={sx(
            repositorySidebarStyles.chrome,
            args.collapsed
              ? repositorySidebarStyles.chromeCollapsed
              : repositorySidebarStyles.chromeExpanded,
          )}
          style={
            args.collapsed && IS_MAC
              ? { paddingTop: MAC_WINDOW_CONTROLS.height }
              : args.collapsed
                ? { paddingTop: 12 }
                : undefined
          }
        >
          <TooltipProvider>
            {args.collapsed ? (
              <div className={sx(repositorySidebarStyles.columnCenter)}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="outline"
                        size="sm"
                        xstyle={repositorySidebarStyles.collapsedPrimaryButton}
                        onClick={() => setOpenPathDialogOpen(true)}
                        data-testid="open-project"
                        aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.openProject")}
                      />
                    }
                  >
                    <FolderOpen className={sx(repositorySidebarStyles.iconMd)} />
                  </TooltipTrigger>
                  <TooltipContent side="right">{tI18n("workspace:repositoryWorkspaceSidebar.openRepository")}</TooltipContent>
                </Tooltip>
                <nav
                  aria-label={i18n.t("shell:sidebarPrimaryNav.globalViews")}
                  className={sx(repositorySidebarStyles.columnCenter)}
                >
                  <SidebarPrimaryNavCollapsed showBridgeView={sidebarShowBridgeView && repositories.length > 0} />
                </nav>
              </div>
            ) : (
              <div className={sx(repositorySidebarStyles.chromeTrailing)}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        xstyle={[
                          repositorySidebarStyles.chromeButton,
                          repositorySidebarStyles.chromeButtonPressed,
                        ]}
                        onClick={() => setWorkspaceSidebarCollapsed(true)}
                        data-testid="collapse-project-list"
                        aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.collapseProjectList")}
                      />
                    }
                  >
                    <PanelLeft className={sx(repositorySidebarStyles.iconMd)} />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {tI18n("workspace:repositoryWorkspaceSidebar.collapseRepositoryList")}</TooltipContent>
                </Tooltip>
              </div>
            )}
          </TooltipProvider>
        </div>
        {args.collapsed ? (
          <div data-sidebar-scroll="" className={sx(repositorySidebarStyles.scrollArea)}>
            <TooltipProvider>
              <div className={sx(repositorySidebarStyles.columnCenterGap)}>
                <SidebarVirtualList gap={8} items={collapsedWorkspaceEntries} itemKey={(entry) => `${entry.repositoryPath}:${entry.workspaceId}`} renderItem={(entry) => {
                  const entryKey = `${entry.repositoryPath}:${entry.workspaceId}`;
                  const shortcutLabel = workspaceShortcutLabels.get(entryKey);
                  const workspaceBusy = busyWorkspaceKey === entryKey;
                  const rowId = `sidebar-rail-${encodeURIComponent(entryKey)}`;

                  return (
                    <div
                      key={entryKey}
                      className={sx(repositorySidebarStyles.collapsedEntry)}
                    >
                      {entry.startsRepositoryGroup ? (
                        <div
                          aria-hidden="true"
                          className={sx(
                            repositorySidebarStyles.collapsedGroupRule,
                          )}
                        />
                      ) : null}
                      <WorkspaceHoverPreviewTooltip
                        workspaceId={entry.workspaceId}
                        workspaceName={entry.workspaceName}
                        branch={entry.branch}
                        repositoryName={entry.repositoryName}
                        shortcutLabel={shortcutLabel}
                        side="right"
                      >
                        <AuiButton
                          layout="host"
                          type="button"
                          xstyle={[
                            repositorySidebarStyles.collapsedWorkspaceButton,
                            transition.colors,
                            entry.isActive && showingWorkspace
                              ? repositorySidebarStyles.collapsedWorkspaceActive
                              : entry.isActive
                                ? repositorySidebarStyles.collapsedWorkspaceLastOpened
                                : repositorySidebarStyles.collapsedWorkspaceIdle,
                          ]}
                          aria-current={
                            entry.isActive && showingWorkspace ? "page" : undefined
                          }
                          {...{ [WORKSPACE_ROW_FOCUS_ATTRIBUTE]: "" }}
                          onKeyDown={moveWorkspaceRowFocus}
                          onClick={() =>
                            void handleRepositoryWorkspaceOpen({
                              repositoryPath: entry.repositoryPath,
                              workspaceId: entry.workspaceId,
                            })
                          }
                          data-testid={`collapsed-workspace-${entry.workspaceId}`}
                          aria-description={entry.pinned ? tI18n("workspace:workspaceSidebarRows.pinned") : undefined}
                          {...workspaceRowLabelProps(rowId, i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.openWorkspace", { value1: entry.workspaceName }))}
                        >
                          <WorkspaceLeadingStatusIcon
                            workspaceId={entry.workspaceId}
                            workspaceName={entry.workspaceName}
                            isDefault={entry.isDefault}
                            busy={workspaceBusy ? "opening" : undefined}
                            rowId={rowId}
                            attentionKind={
                              highestAttentionByWorkspaceId[entry.workspaceId]
                                ?.kind
                            }
                          />
                        </AuiButton>
                      </WorkspaceHoverPreviewTooltip>
                    </div>
                  );
                }} />
              </div>
            </TooltipProvider>
          </div>
        ) : null}
        {!args.collapsed ? (
          <div data-sidebar-scroll="" className={sx(repositorySidebarStyles.scrollAreaExpanded)}>
            <TooltipProvider>
              <nav
                aria-label={i18n.t("shell:sidebarPrimaryNav.globalViews")}
                className={sx(
                  repositorySidebarStyles.navStack,
                  repositorySidebarStyles.navStackSpaced,
                )}
              >
                <SidebarPrimaryNav showBridgeView={sidebarShowBridgeView && repositories.length > 0} />
              </nav>
              <div
                className={sx(repositorySidebarStyles.viewBar, panelBarStyles.bar)}
              >
                {/* The toggle replaces the old static "Projects" heading: it
                    marks the view you are in *and* is the control that leaves
                    it. Two distinct icons tell the views apart; each names its
                    view in a tooltip and as its accessible name. */}
                <SegmentedControl value={sidebarNavView} onValueChange={(value) => updateSettings({ patch: { sidebarNavView: value } })} aria-label={tI18n("workspace:repositoryWorkspaceSidebar.view")}
                  iconOnly
                  options={SIDEBAR_NAV_VIEW_OPTIONS.map((option) => ({ value: option.value, label: option.label, icon: <option.Icon />, testId: `sidebar-view-${option.value}` }))} />
                <div className={sx(repositorySidebarStyles.viewBarActions)}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          xstyle={repositorySidebarStyles.chromeButtonSidebar}
                          onClick={() => setOpenPathDialogOpen(true)}
                          data-testid="open-project"
                          aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.openProject")}
                        />
                      }
                    >
                      <FolderOpen className={sx(repositorySidebarStyles.iconMd)} />
                    </TooltipTrigger>
                    <TooltipContent side="top">{tI18n("workspace:repositoryWorkspaceSidebar.openRepository")}</TooltipContent>
                  </Tooltip>
                  {/* Row density is a tree-only concern; the queue instead opens its full view, the Bridge board. */}
                  {isWorkQueueView ? <WorkQueueExpandButton /> : (
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span
                              className={sx(repositorySidebarStyles.triggerHost)}
                            />
                          }
                        >
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                xstyle={
                                  repositorySidebarStyles.chromeButtonSidebar
                                }
                                data-testid="workspace-item-display-mode"
                                aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.workspaceDisplayMode")}
                              />
                            }
                          >
                            {workspaceSidebarItemDisplayMode === "expanded" ? (
                              <Rows3
                                className={sx(repositorySidebarStyles.iconMd)}
                              />
                            ) : (
                              <Rows2
                                className={sx(repositorySidebarStyles.iconMd)}
                              />
                            )}
                          </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <TooltipContent side="top">
                          {tI18n("workspace:repositoryWorkspaceSidebar.workspaceRowDisplay")}</TooltipContent>
                      </Tooltip>
                      <DropdownMenuContent
                        align="end"
                        xstyle={repositorySidebarStyles.displayModeMenu}
                      >
                        <DropdownMenuItem onSelect={openWorkspaceCleanup}>{tI18n("workspace:cleanupCenter.title")}</DropdownMenuItem>
                        {/* This menu belongs to no project row, so it tidies the open project. */}
                        <DropdownMenuItem disabled={!currentRepositoryPath} onSelect={() => { if (currentRepositoryPath) void tidyFinishedWorkspaces(currentRepositoryPath); }}>{tI18n("workspace:cleanupCenter.tidy.action")}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>{tI18n("workspace:repositoryWorkspaceSidebar.workspaceRows")}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuRadioGroup
                          value={workspaceSidebarItemDisplayMode}
                          onValueChange={handleWorkspaceItemDisplayModeChange}
                        >
                          <DropdownMenuRadioItem value="expanded">
                            <Rows3
                              className={sx(repositorySidebarStyles.iconMd)}
                            />
                            {tI18n("workspace:repositoryWorkspaceSidebar.expanded")}</DropdownMenuRadioItem>
                          <DropdownMenuRadioItem value="compact">
                            <Rows2
                              className={sx(repositorySidebarStyles.iconMd)}
                            />
                            {tI18n("workspace:repositoryWorkspaceSidebar.compact")}</DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>
              <div className={sx(repositorySidebarStyles.searchRow)}>
                <Search className={sx(repositorySidebarStyles.searchIcon)} />
                <Input
                  value={workspaceSearchQuery}
                  onChange={(event) =>
                    setWorkspaceSearchQuery(event.target.value)
                  }
                  placeholder={tI18n("workspace:repositoryWorkspaceSidebar.searchReposLabelsOrBranches")}
                  xstyle={repositorySidebarStyles.searchInput}
                  data-testid="search-workspaces"
                  aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.searchWorkspaces")}
                />
                {workspaceSearchQuery.trim() ? (
                  <AuiTooltip content={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.clearWorkspaceSearch")}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      xstyle={repositorySidebarStyles.searchClear}
                      onClick={() => setWorkspaceSearchQuery("")}
                      data-testid="clear-workspace-search"
                      aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.clearWorkspaceSearch")}
                    >
                      <X className={sx(repositorySidebarStyles.iconSm)} />
                    </Button>
                  </AuiTooltip>
                ) : null}
              </div>
              {repositories.length === 0 ? (
                <SidebarEmptyState kind="no-repositories" onOpenRepository={() => setOpenPathDialogOpen(true)} hideAction={!currentRepositoryPath} />
              ) : visibleRepositories.length === 0 ? (
                <SidebarEmptyState kind="no-matches" query={workspaceSearchQuery} onClearSearch={() => setWorkspaceSearchQuery("")} />
              ) : isWorkQueueView ? (
                <WorkQueueLaneList
                  onNewWorkspace={() => { if (currentRepositoryPath) void handleCreateWorkspaceRequest(currentRepositoryPath); else setOpenPathDialogOpen(true); }}
                  groups={workQueueGroups}
                  highestAttentionByWorkspaceId={highestAttentionByWorkspaceId}
                  attentionItemsByWorkspaceId={attentionItemsByWorkspaceId}
                  onOpen={(target) => void handleRepositoryWorkspaceOpen(target)}
                />
              ) : (
                <>
                  <div className={sx(repositorySidebarStyles.repositoryStack)}>
                    {visibleRepositories.map((repository) => {
                      const collapsed =
                        collapsedByRepositoryPath[repository.repositoryPath] ?? false;
                      const repositoryBusy =
                        busyRepositoryPath === repository.repositoryPath;
                      const rawRepository = registryOrder.find((item) => item.repositoryPath === repository.repositoryPath) ?? repository;
                      const repositoryPinned = pinnedRepositoryGroups.has(repository.repositoryPath);
                      const reorderGroupSize = repositoryPinned ? pinnedRepositoryGroups.size : repositories.length - pinnedRepositoryGroups.size;
                      const repositoryReorderingDisabled = repositoryBusy || reorderGroupSize < 2;
                      // Kickoff and New workspace stay as hover buttons; the `⋯` menu holds the
                      // rest, and a right-click on the row offers all of them.
                      const projectMoreEntries: SidebarRowMenuEntry[] = [
                        {
                          key: "refresh",
                          label: tI18n("workspace:repositoryWorkspaceSidebar.refreshWorkspaces"),
                          disabled: repositoryBusy,
                          onSelect: () => void hydrateWorkspaces(),
                        },
                        { key: "cleanup", label: tI18n("workspace:cleanupCenter.title"), onSelect: () => openWorkspaceCleanup({ repositoryPath: repository.repositoryPath }) },
                        { key: "tidy", label: tI18n("workspace:cleanupCenter.tidy.action"), onSelect: () => void tidyFinishedWorkspaces(repository.repositoryPath) },
                        {
                          key: "tidy-automatic",
                          label: tI18n("workspace:cleanupCenter.tidy.automatic"),
                          checked: automaticTidyRepositories.includes(repository.repositoryPath),
                          onCheckedChange: (checked) => void setAutomaticTidy(repository.repositoryPath, checked),
                        },
                        "separator",
                        {
                          key: "settings",
                          label: tI18n("workspace:repositoryWorkspaceSidebar.repositorySettings"),
                          disabled: repositoryBusy,
                          onSelect: () => args.onOpenSettings({ section: "projects", repositoryPath: repository.repositoryPath }),
                        },
                      ];
                      const projectContextEntries: SidebarRowMenuEntry[] = [
                        {
                          key: "kickoff",
                          label: tI18n("workspace:repositoryWorkspaceSidebar.kickOffWorkspace"),
                          disabled: repositoryBusy,
                          onSelect: () => void args.onKickoffWorkspace(repository.repositoryPath),
                        },
                        {
                          key: "new-workspace",
                          label: tI18n("workspace:repositoryWorkspaceSidebar.newWorkspace"),
                          disabled: repositoryBusy,
                          onSelect: () => void handleCreateWorkspaceRequest(repository.repositoryPath),
                        },
                        "separator",
                        ...projectMoreEntries,
                      ];
                      const repositoryAttentionAlert =
                        attentionAlertByRepositoryPath[repository.repositoryPath];
                      // Only a blocking alert earns a reserved slot through
                      // hover. A review dot is a passive marker, so it yields to
                      // the row actions the way the workspace count does.
                      const repositoryAlertPinnedOnHover =
                        repositoryAttentionAlert?.tier === "blocking";
                      // Delegated children nest under their parent (`workspace-sidebar-nesting.tsx`).
                      const nestedEntries = nesting.entriesByRepositoryPath.get(repository.repositoryPath) ?? [];
                      const topLevelCount = nestedEntries.reduce((count, entry) => count + (entry.depth === 0 ? 1 : 0), 0);
                      const pinnedTopLevelCount = nestedEntries.reduce((count, entry) => count + (entry.depth === 0 && entry.item.pinned ? 1 : 0), 0);

                      return (
                        <SortableSidebarItem
                          key={repository.repositoryPath}
                          listId={repositoryPinned ? PINNED_REPOSITORY_SORTABLE_LIST_ID : REPOSITORY_SORTABLE_LIST_ID}
                          id={repository.repositoryPath}
                          disabled={repositoryReorderingDisabled}
                          previewTitle={repository.repositoryName}
                          previewIcon={
                            <RepositoryIdentityMark
                              icon={repository.appearanceIcon}
                              color={repository.appearanceColor}
                              className={sx(
                                repositorySidebarStyles.repositoryDragPreviewMark,
                              )}
                              iconClassName={sx(
                                repositorySidebarStyles.repositoryDragPreviewIcon,
                              )}
                            />
                          }
                          indicatorGap="0.75rem"
                        >
                          {({ handleRef, isDragging }) => (
                            <section
                              className={sx(
                                isDragging &&
                                  repositorySidebarStyles.repositorySectionDragging,
                              )}
                            >
                              <SidebarRowContextMenu
                                entries={projectContextEntries}
                                row={<div className={sx(repositorySidebarStyles.repositoryHeaderRow)} />}
                                onOpenChange={(open) => {
                                  if (open) args.onPreloadSettings();
                                }}
                              >
                                <div
                                  ref={handleRef ?? undefined}
                                  role={handleRef ? "group" : undefined}
                                  tabIndex={handleRef ? 0 : undefined}
                                  aria-label={
                                    handleRef
                                      ? tI18n("workspace:repositoryWorkspaceSidebar.reorderRepositoryValue", { value1: repository.repositoryName })
                                      : undefined
                                  }
                                  aria-keyshortcuts={
                                    handleRef && !repositoryReorderingDisabled
                                      ? "Alt+ArrowUp Alt+ArrowDown"
                                      : undefined
                                  }
                                  aria-description={
                                    handleRef && !repositoryReorderingDisabled
                                      ? tI18n("workspace:repositoryWorkspaceSidebar.useAltPlusArrowUpOrArrow")
                                      : undefined
                                  }
                                  onKeyDown={
                                    handleRef
                                      ? (event) => {
                                          if (
                                            !event.altKey ||
                                            (event.key !== "ArrowUp" &&
                                              event.key !== "ArrowDown")
                                          ) {
                                            return;
                                          }
                                          event.preventDefault();
                                          event.stopPropagation();
                                          const currentIndex =
                                            repositories.findIndex(
                                              (candidate) =>
                                                candidate.repositoryPath ===
                                                repository.repositoryPath,
                                            );
                                          const direction =
                                            event.key === "ArrowUp"
                                              ? "up"
                                              : "down";
                                          const nextIndex =
                                            direction === "up"
                                              ? currentIndex - 1
                                              : currentIndex + 1;
                                          if (
                                            currentIndex < 0 ||
                                            nextIndex < 0 ||
                                            nextIndex >= repositories.length ||
                                            pinnedRepositoryGroups.has(repositories[nextIndex]!.repositoryPath) !== repositoryPinned
                                          ) {
                                            return;
                                          }
                                          reorderRepository(repository.repositoryPath, repositories[nextIndex]!.repositoryPath);
                                          setReorderAnnouncement(
                                            i18n.t("workspace:repositoryWorkspaceSidebar.movedToPosition", {
                                              name: repository.repositoryName,
                                              position: nextIndex + 1,
                                              total: repositories.length,
                                            }),
                                          );
                                        }
                                      : undefined
                                  }
                                  className={sx(
                                    repositorySidebarStyles.repositoryRow,
                                    transition.colors,
                                    handleRef &&
                                      repositorySidebarStyles.repositoryRowDraggable,
                                    isDragging &&
                                      repositorySidebarStyles.repositoryRowDragging,
                                  )}
                                >
                                  <Tooltip>
                                    <TooltipTrigger
                                      render={
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          xstyle={
                                            repositorySidebarStyles.repositoryToggle
                                          }
                                          onClick={() => {
                                            setCollapsedByRepositoryPath(
                                              (current) => ({
                                                ...current,
                                                [repository.repositoryPath]:
                                                  !collapsed,
                                              }),
                                            );
                                          }}
                                          data-testid={`toggle-project-${repository.repositoryPath}`}
                                          aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.toggleProject", { value1: repository.repositoryName })}
                                          aria-expanded={!collapsed}
                                        />
                                      }
                                    >
                                      {repositoryBusy ? (
                                        <Loader
                                          aria-hidden
                                          className={sx(
                                            repositorySidebarStyles.statusMuted,
                                          )}
                                          size="xs"
                                          variant="spinner"
                                        />
                                      ) : (
                                        <>
                                          <RepositoryIdentityMark
                                            icon={repository.appearanceIcon}
                                            color={repository.appearanceColor}
                                            className={sx(
                                              repositorySidebarStyles.repositoryMark,
                                            )}
                                            iconClassName={sx(
                                              repositorySidebarStyles.repositoryMarkIcon,
                                            )}
                                          />
                                          <span
                                            className={sx(
                                              repositorySidebarStyles.repositoryChevronSlot,
                                            )}
                                          >
                                            <ChevronRight
                                              className={sx(
                                                repositorySidebarStyles.repositoryChevron,
                                                !collapsed &&
                                                  repositorySidebarStyles.repositoryChevronOpen,
                                              )}
                                            />
                                          </span>
                                        </>
                                      )}
                                    </TooltipTrigger>
                                    <TooltipContent side="right">
                                      {collapsed
                                        ? tI18n("workspace:repositoryWorkspaceSidebar.expandRepository")
                                        : tI18n("workspace:repositoryWorkspaceSidebar.collapseRepository")}
                                    </TooltipContent>
                                  </Tooltip>
                                  <span className={sx(repositorySidebarStyles.repositoryName)}>
                                    {repository.repositoryName}
                                  </span>
                                  <div className={sx(repositorySidebarStyles.repositoryTrailing)}>
                                    <div
                                      className={sx(
                                        repositorySidebarStyles.repositoryCountSlot,
                                        !repositoryAlertPinnedOnHover &&
                                          repositorySidebarStyles.repositoryCountSlotYields,
                                      )}
                                    >
                                      {repositoryAttentionAlert ? (
                                        <RepositoryAttentionAlertIcon
                                          alert={repositoryAttentionAlert}
                                          collapsed={collapsed}
                                          repositoryPath={repository.repositoryPath}
                                          repositoryName={repository.repositoryName}
                                        />
                                      ) : (
                                        <span
                                          className={sx(
                                            repositorySidebarStyles.repositoryCount,
                                          )}
                                          aria-label={tI18n("workspace:repositoryWorkspaceSidebar.valueWorkspaces", { repositoryworkspacesCount: repository.workspaces.length })}
                                        >
                                          {repository.workspaces.length}
                                        </span>
                                      )}
                                    </div>
                                    <div
                                      className={sx(
                                        repositorySidebarStyles.repositoryActions,
                                      )}
                                    >
                                      <Tooltip>
                                        <TooltipTrigger
                                          render={
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              size="sm"
                                              xstyle={
                                                repositorySidebarStyles.repositoryActionButton
                                              }
                                              disabled={repositoryBusy}
                                              onClick={() =>
                                                void args.onKickoffWorkspace(
                                                  repository.repositoryPath,
                                                )
                                              }
                                              aria-label={tI18n("workspace:repositoryWorkspaceSidebar.kickOffWorkspaceForValue", { value1: repository.repositoryName })}
                                            />
                                          }
                                        >
                                          <Rocket
                                            className={sx(
                                              repositorySidebarStyles.iconSm,
                                            )}
                                          />
                                        </TooltipTrigger>
                                        <TooltipContent side="top">
                                          {tI18n("workspace:repositoryWorkspaceSidebar.kickOffWorkspace")}</TooltipContent>
                                      </Tooltip>
                                      <Tooltip>
                                        <TooltipTrigger
                                          render={
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              size="sm"
                                              xstyle={
                                                repositorySidebarStyles.repositoryActionButton
                                              }
                                              disabled={repositoryBusy}
                                              onClick={() =>
                                                void handleCreateWorkspaceRequest(
                                                  repository.repositoryPath,
                                                )
                                              }
                                              data-testid={`new-workspace-${repository.repositoryPath}`}
                                              aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.newProjectWorkspace", { value1: repository.repositoryName })}
                                            />
                                          }
                                        >
                                          <Plus
                                            className={sx(
                                              repositorySidebarStyles.iconSm,
                                            )}
                                          />
                                        </TooltipTrigger>
                                        <TooltipContent side="top">
                                          {tI18n("workspace:repositoryWorkspaceSidebar.newWorkspace")}</TooltipContent>
                                      </Tooltip>
                                      <ProjectRowMoreMenu
                                        repositoryPath={repository.repositoryPath}
                                        repositoryName={repository.repositoryName}
                                        entries={projectMoreEntries}
                                        onOpenChange={(open) => {
                                          if (open) args.onPreloadSettings();
                                        }}
                                      />
                                    </div>
                                  </div>
                                </div>
                              </SidebarRowContextMenu>
                              {!collapsed ? (
                                <div
                                  className={sx(
                                    repositorySidebarStyles.workspaceList,
                                  )}
                                >
                                  <div
                                    className={sx(
                                      repositorySidebarStyles.workspaceListInner,
                                    )}
                                  >
                                    <SidebarVirtualList gap={4} items={nestedEntries} itemKey={(entry) => entry.item.id} renderItem={(entry) => {
                                      const workspace = entry.item;
                                      const workspaceShortcutLabel =
                                        workspaceShortcutLabels.get(
                                          `${repository.repositoryPath}:${workspace.id}`,
                                        );
                                      const workspaceBusy =
                                        busyWorkspaceKey ===
                                        `${repository.repositoryPath}:${workspace.id}`;
                                      const rowId = `sidebar-workspace-${encodeURIComponent(`${repository.repositoryPath}:${workspace.id}`)}`;
                                      const isActive =
                                        repository.isCurrent &&
                                        workspace.id === activeWorkspaceId;
                                      const isCurrentPlace =
                                        isActive && showingWorkspace;
                                      // A nested row follows its parent; only top-level rows reorder.
                                      const workspaceReorderingDisabled =
                                        repositoryBusy ||
                                        workspaceBusy ||
                                        entry.depth > 0 ||
                                        (workspace.pinned ? pinnedTopLevelCount : topLevelCount - pinnedTopLevelCount) < 2;
                                      const canArchiveWorkspace =
                                        repository.isCurrent &&
                                        !workspace.isDefault;
                                      const isExpandedWorkspaceItem =
                                        workspaceSidebarItemDisplayMode ===
                                        "expanded";
                                      const isClosingWorkspace =
                                        closingWorkspaceId === workspace.id;
                                      // The ⋮ row-actions menu is always shown, so hover
                                      // actions (shortcut chip + ⋮) are always present.
                                      const hasHoverActions = true;

                                      return (
                                        <SortableSidebarItem
                                          key={workspace.id}
                                          listId={`${workspace.pinned ? PINNED_WORKSPACE_SORTABLE_LIST_PREFIX : WORKSPACE_SORTABLE_LIST_PREFIX}${repository.repositoryPath}`}
                                          id={workspace.id}
                                          disabled={workspaceReorderingDisabled}
                                          previewTitle={
                                            workspace.isDefault
                                              ? tI18n("workspace:repositoryWorkspaceSidebar.default")
                                              : workspace.name
                                          }
                                          previewIcon={
                                            <WorkspaceIdentityMark
                                              workspaceName={workspace.name}
                                              isDefault={workspace.isDefault}
                                              className={sx(
                                                repositorySidebarStyles.identityMark,
                                              )}
                                              iconClassName={sx(
                                                repositorySidebarStyles.identityMarkIcon,
                                              )}
                                            />
                                          }
                                          indicatorGap="0.25rem"
                                        >
                                          {({ handleRef, isDragging }) => (
                                            <div
                                              data-workspace-item={workspace.id}
                                              data-active={isActive ? "" : undefined}
                                              data-workspace-pinned={workspace.pinned ? "" : undefined}
                                              data-workspace-depth={entry.depth}
                                              data-workspace-parent={entry.parentId ?? undefined}
                                              className={sx(
                                                repositorySidebarStyles.workspaceItem,
                                                nestedWorkspaceIndent[entry.indent as 0 | 1 | 2],
                                                // The row and its open tasks are one selected item.
                                                isCurrentPlace &&
                                                  repositorySidebarStyles.workspaceGroupActive,
                                              )}
                                            >
                                                <WorkspaceRowMenuScope
                                                  workspaceId={workspace.id}
                                                  workspaceName={workspace.name}
                                                  pinned={Boolean(workspace.pinned)}
                                                  onTogglePin={() => toggleWorkspacePin(workspace.id)}
                                                  isDefault={workspace.isDefault}
                                                  branch={workspaceBranchById[workspace.id]}
                                                  repositoryPath={repository.repositoryPath}
                                                  workspacePath={
                                                    repository.workspacePathById[workspace.id] ??
                                                    repository.repositoryPath
                                                  }
                                                  canArchiveWorkspace={canArchiveWorkspace}
                                                  isClosing={isClosingWorkspace}
                                                  onArchive={() => {
                                                    setArchiveError(null);
                                                    setNestedArchive({ include: false, failure: null });
                                                    const repositoryPath = repository.repositoryPath;
                                                    const source = { repositoryPath, recentRepositories, workspacePathById, workspaceBranchById };
                                                    const capture = ({ id, name }: { id: string; name: string }): ArchiveTarget => ({
                                                      id, name, confirmedArchive: { repositoryPath, checkout: archiveCheckout(source, id) },
                                                    });
                                                    setWorkspaceToClose({
                                                      ...capture(workspace),
                                                      nested: nesting.descendantsOf(repository, workspace.id).map(capture),
                                                    });
                                                  }}
                                                  onRename={renameWorkspace}
                                                  row={
                                                    <div
                                                      ref={(element) => {
                                                        if (element) {
                                                          workspaceRowElementsRef.current.set(workspace.id, element);
                                                        } else {
                                                          workspaceRowElementsRef.current.delete(workspace.id);
                                                        }
                                                      }}
                                                      className={sx(
                                                        repositorySidebarStyles.workspaceRow,
                                                        repositorySidebarStyles.row,
                                                        isCurrentPlace
                                                          ? repositorySidebarStyles.workspaceRowActive
                                                          : isActive
                                                            ? repositorySidebarStyles.workspaceRowLastOpened
                                                            : repositorySidebarStyles.workspaceRowIdle,
                                                        isDragging &&
                                                          repositorySidebarStyles.workspaceRowDragging,
                                                      )}
                                                    />
                                                  }
                                                >
                                                  <WorkspaceHoverPreviewTooltip
                                                    workspaceId={workspace.id}
                                                    workspaceName={
                                                      workspace.name
                                                    }
                                                    branch={workspace.branch}
                                                    shortcutLabel={
                                                      workspaceShortcutLabel
                                                    }
                                                    anchor={() =>
                                                      workspaceRowElementsRef.current.get(workspace.id) ?? null
                                                    }
                                                    side="right"
                                                  >
                                                    <div
                                                      ref={
                                                        handleRef ?? undefined
                                                      }
                                                      role="button"
                                                      tabIndex={0}
                                                      aria-current={isCurrentPlace ? "page" : undefined}
                                                      {...{ [WORKSPACE_ROW_FOCUS_ATTRIBUTE]: "" }}
                                                      {...workspaceRowLabelProps(rowId, tI18n("workspace:repositoryWorkspaceSidebar.openWorkspaceValue", { value1: workspace.isDefault ? tI18n("workspace:repositoryWorkspaceSidebar.default") : workspace.name }))}
                                                      aria-keyshortcuts={
                                                        !workspaceReorderingDisabled
                                                          ? "Alt+ArrowUp Alt+ArrowDown"
                                                          : undefined
                                                      }
                                                      aria-description={
                                                        [
                                                          workspace.pinned && tI18n("workspace:workspaceSidebarRows.pinned"),
                                                          !workspaceReorderingDisabled
                                                            ? tI18n("workspace:repositoryWorkspaceSidebar.useAltPlusArrowUpOrArrow")
                                                            : entry.parentId && tI18n("workspace:repositoryWorkspaceSidebar.nesting.childOf", { parent: repository.workspaces.find((candidate) => candidate.id === entry.parentId)?.name ?? "" }),
                                                        ].filter(Boolean).join(" ") || undefined
                                                      }
                                                      className={sx(
                                                        repositorySidebarStyles.workspaceOpen,
                                                        repositorySidebarStyles.rowHit,
                                                        handleRef &&
                                                          repositorySidebarStyles.workspaceOpenDraggable,
                                                        isDragging &&
                                                          repositorySidebarStyles.workspaceOpenDragging,
                                                      )}
                                                      onClick={() => {
                                                        if (
                                                          suppressRowClickRef.current
                                                        ) {
                                                          return;
                                                        }
                                                        void handleRepositoryWorkspaceOpen(
                                                          {
                                                            repositoryPath:
                                                              repository.repositoryPath,
                                                            workspaceId:
                                                              workspace.id,
                                                          },
                                                        );
                                                      }}
                                                      onKeyDown={(event) => {
                                                        if (
                                                          event.altKey &&
                                                          (event.key ===
                                                            "ArrowUp" ||
                                                            event.key ===
                                                              "ArrowDown")
                                                        ) {
                                                          if (
                                                            workspaceReorderingDisabled
                                                          ) {
                                                            return;
                                                          }
                                                          event.preventDefault();
                                                          event.stopPropagation();
                                                          const direction = event.key === "ArrowUp" ? "up" : "down";
                                                          // Past the neighbouring top-level row, skipping rows nested elsewhere.
                                                          const move = topLevelReorderSteps({ entries: nestedEntries, workspaces: rawRepository.workspaces, workspaceId: workspace.id, direction });
                                                          if (!move) return;
                                                          if (workspace.pinned) {
                                                            reorderPinnedWorkspace(repository.repositoryPath, workspace.id, move.targetId);
                                                          } else {
                                                            for (let step = 0; step < move.steps; step += 1) {
                                                              moveWorkspaceInRepositoryList({ repositoryPath: repository.repositoryPath, workspaceId: workspace.id, direction });
                                                            }
                                                          }
                                                          setReorderAnnouncement(
                                                            i18n.t("workspace:repositoryWorkspaceSidebar.movedToPosition", {
                                                              name: workspace.isDefault ? i18n.t("workspace:repositoryWorkspaceSidebar.default") : workspace.name,
                                                              position: move.position,
                                                              total: move.total,
                                                            }),
                                                          );
                                                          return;
                                                        }
                                                        if (
                                                          moveWorkspaceRowFocus(
                                                            event,
                                                          )
                                                        ) {
                                                          return;
                                                        }
                                                        if (
                                                          !isWorkspaceActivationKey(
                                                            event,
                                                          )
                                                        ) {
                                                          return;
                                                        }
                                                        event.preventDefault();
                                                        void handleRepositoryWorkspaceOpen(
                                                          {
                                                            repositoryPath:
                                                              repository.repositoryPath,
                                                            workspaceId:
                                                              workspace.id,
                                                          },
                                                        );
                                                      }}
                                                    >
                                                      <span
                                                        className={sx(
                                                          repositorySidebarStyles.workspaceLeadSlot,
                                                        )}
                                                      >
                                                        <WorkspaceLeadingStatusIcon
                                                          workspaceId={
                                                            workspace.id
                                                          }
                                                          workspaceName={
                                                            workspace.name
                                                          }
                                                          isDefault={
                                                            workspace.isDefault
                                                          }
                                                          busy={workspaceBusy ? "opening" : undefined}
                                                          rowId={rowId}
                                                          attentionKind={
                                                            highestAttentionByWorkspaceId[
                                                              workspace.id
                                                            ]?.kind
                                                          }
                                                          delegationState={delegationWorkState(entry.link?.phase)}
                                                        />
                                                      </span>
                                                      {(() => {
                                                        const title = (
                                                          <InlineWorkspaceLabel
                                                            workspaceId={workspace.id}
                                                            workspaceName={workspace.name}
                                                            branch={workspace.branch}
                                                            isDefault={workspace.isDefault}
                                                            isActive={isActive}
                                                            compact={!isExpandedWorkspaceItem}
                                                            showBranchContext={false}
                                                            onRename={({ workspaceId, name }) =>
                                                              renameWorkspace({
                                                                repositoryPath: repository.repositoryPath,
                                                                workspaceId,
                                                                name,
                                                              })
                                                            }
                                                          />
                                                        );
                                                        const secondary = (
                                                          <WorkspaceRowSecondary
                                                            workspaceName={workspace.name}
                                                            branch={workspace.branch}
                                                            isDefault={workspace.isDefault}
                                                          />
                                                        );
                                                        return (
                                                          <span className={sx(repositorySidebarStyles.rowIdentity)}>
                                                            {title}
                                                            {secondary}
                                                          </span>
                                                        );
                                                      })()}
                                                      {workspace.pinned ? (
                                                        <Pin className={sx(repositorySidebarStyles.workspacePinIcon)} aria-hidden="true" />
                                                      ) : null}
                                                    </div>
                                                  </WorkspaceHoverPreviewTooltip>
                                                  {entry.descendantCount > 0 ? (
                                                    <WorkspaceChildrenToggle workspaceId={workspace.id} workspaceName={workspace.isDefault ? tI18n("workspace:repositoryWorkspaceSidebar.default") : workspace.name}
                                                      count={entry.descendantCount} collapsed={entry.collapsed} onToggle={nesting.toggle} />
                                                  ) : null}
                                                  <WorkspaceAccountLimitIcon
                                                    workspaceId={workspace.id}
                                                  />
                                                  <div className={sx(repositorySidebarStyles.workspaceCountHost)}>
                                                    <WorkspaceRespondingCountBadge
                                                      workspaceId={workspace.id}
                                                      hasHoverActions={hasHoverActions}
                                                      isClosing={isClosingWorkspace}
                                                    />
                                                  </div>
                                                  <WorkspaceRowActions
                                                    workspaceId={workspace.id}
                                                    workspaceName={workspace.name}
                                                    isClosing={isClosingWorkspace}
                                                  />
                                                </WorkspaceRowMenuScope>
                                              <WorkspaceProgressTaskTree
                                                workspaceId={workspace.id}
                                                repositoryPath={
                                                  repository.repositoryPath
                                                }
                                                // The expanded rows carried the progress line before; it moves to the task it describes.
                                                showProgress={isExpandedWorkspaceItem}
                                              />
                                            </div>
                                          )}
                                        </SortableSidebarItem>
                                      );
                                    }} />
                                  </div>
                                </div>
                              ) : null}
                            </section>
                          )}
                        </SortableSidebarItem>
                      );
                    })}
                  </div>
                </>
              )}
            </TooltipProvider>
          </div>
        ) : null}
        <div
          className={sx(
            repositorySidebarStyles.footer,
            args.collapsed
              ? repositorySidebarStyles.footerCollapsed
              : repositorySidebarStyles.footerExpanded,
          )}
        >
          <TooltipProvider>
            {args.collapsed ? (
              <div className={sx(repositorySidebarStyles.columnCenterGap)}>
                <StaveAppMenuButton
                  compact
                  onOpenCommandPalette={args.onOpenCommandPalette}
                  onOpenKeyboardShortcuts={args.onOpenKeyboardShortcuts}
                  onOpenSettings={() => args.onOpenSettings()}
                />
                <ArchivedWorkspaceShelf compact />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        xstyle={repositorySidebarStyles.collapsedButton}
                        data-testid="open-settings"
                        aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.openSettings")}
                        onMouseEnter={args.onPreloadSettings}
                        onFocus={args.onPreloadSettings}
                        onClick={() => args.onOpenSettings()}
                      />
                    }
                  >
                    <Settings className={sx(repositorySidebarStyles.iconMd)} />
                  </TooltipTrigger>
                  <TooltipContent side="right">{tI18n("workspace:repositoryWorkspaceSidebar.settings")}</TooltipContent>
                </Tooltip>
              </div>
            ) : (
              <div className={sx(repositorySidebarStyles.footerRow)}>
                <div className={sx(repositorySidebarStyles.footerGroup)}>
                  <StaveAppMenuButton
                    compact
                    onOpenCommandPalette={args.onOpenCommandPalette}
                    onOpenKeyboardShortcuts={args.onOpenKeyboardShortcuts}
                    onOpenSettings={() => args.onOpenSettings()}
                  />
                </div>
                <div className={sx(repositorySidebarStyles.footerGroup)}>
                <ArchivedWorkspaceShelf />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        xstyle={repositorySidebarStyles.chromeButton}
                        data-testid="open-settings"
                        aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.openSettings")}
                        onMouseEnter={args.onPreloadSettings}
                        onFocus={args.onPreloadSettings}
                        onClick={() => args.onOpenSettings()}
                      />
                    }
                  >
                    <Settings className={sx(repositorySidebarStyles.iconSm)} />
                  </TooltipTrigger>
                  <TooltipContent side="top">{tI18n("workspace:repositoryWorkspaceSidebar.settings")}</TooltipContent>
                </Tooltip>
                </div>
              </div>
            )}
          </TooltipProvider>
        </div>
      </aside>
      <ConfirmDialog tone={removesFolder ? "danger" : "neutral"}
        confirmIcon={archiveError !== "worktreeLeftoverFiles" && <Archive aria-hidden />}
        confirmStyle={removesFolder && cleanupStyles.removeFolder}
        open={Boolean(workspaceToClose)}
        title={tI18n("workspace:repositoryWorkspaceSidebar.archiveWorkspace")}
        description={archiveDialogCopy?.description ?? ""}
        confirmLabel={tI18n(archiveError === "worktreeLeftoverFiles" ? "common:actions.close" : archiveError ? "workspace:cleanupCenter.retryArchive" : removesFolder ? "workspace:cleanupCenter.removeFolders" : "workspace:cleanupCenter.archiveLinks", { count: archiveDialogCopy?.folderCount || 1 })}
        defaultFocus={archiveError ? "cancel" : undefined}
        loading={closingWorkspaceId !== null}
        onCancel={() => {
          setWorkspaceToClose(null);
        }}
        // The workspace is already archived; only its leftover folder remains.
        onConfirm={() => archiveError === "worktreeLeftoverFiles" ? setWorkspaceToClose(null) : archiveSelectedWorkspace()}
      >
        {!archiveError && workspaceToClose ? (
          <ArchiveNestedWorkspacesOption nested={workspaceToClose.nested} checked={nestedArchive.include} failure={nestedArchive.failure}
            onCheckedChange={(include) => setNestedArchive({ include, failure: null })} />
        ) : null}
        {!archiveError && workspaceToClose && <>
          <p className={sx(cleanupStyles.muted)}>{workspaceToClose.confirmedArchive.checkout.path}</p>
          {removesFolder && !nestedArchive.include && <AuiButton type="button" size="sm" variant="outlined" disabled={closingWorkspaceId !== null}
            onClick={() => archiveSelectedWorkspace(true)}>{tI18n("workspace:cleanupCenter.keepWorktree")}</AuiButton>}
        </>}
        {/* What outlives the archive; the protections above and the recovery below come first. */}
        {!archiveError && workspaceToClose ? <WorkspaceArchiveRetention retention={archiveRetention} /> : null}
        {archiveError && workspaceToClose && (
          <WorkspaceArchiveRecovery
            reason={archiveError}
            path={workspaceToClose.confirmedArchive.checkout.path}
            busy={closingWorkspaceId !== null}
            keep={() => archiveSelectedWorkspace(true)}
            force={() => archiveSelectedWorkspace(false, true)}
            trashTarget={{ workspaceId: workspaceToClose.id, repositoryPath: workspaceToClose.confirmedArchive.repositoryPath }}
            onTrashed={() => setWorkspaceToClose(null)}
          />
        )}
      </ConfirmDialog>
      <CreateWorkspaceDialog
        open={createWorkspaceOpen}
        activeBranch={activeWorkspaceBranch}
        defaultBranch={defaultBranch}
        cwd={activeWorkspaceCwd}
        defaultInitCommand={repositoryWorkspaceInitCommand}
        defaultUseRootNodeModulesSymlink={repositoryUseRootNodeModulesSymlink}
        onOpenChange={setCreateWorkspaceOpen}
        onCreateWorkspace={createWorkspace}
        onImportWorkspace={importWorkspaceFromWorktree}
      />
      <OpenPathDialog
        open={openPathDialogOpen}
        onOpenChange={setOpenPathDialogOpen}
        onSubmitPath={(inputPath) => openRepositoryFromPath({ inputPath })}
        onBrowse={async () => {
          await createRepository({});
        }}
      />
    </>
  );
}
