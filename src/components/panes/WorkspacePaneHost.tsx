import { WorkspaceCreationPanel } from "@/components/layout/WorkspaceCreationProgress";
import { isWorkspacePreparing, useWorkspaceCreationStore } from "@/store/workspace-creation-progress";
import { changeTaskReadState, taskReadAction } from "@/components/session/TaskReadIndicator";
import { readLoadedTaskUnread } from "@/lib/task-read-state-client";
import { i18n, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { sx } from "@/components/aui/utils/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { transition } from "@/components/aui/recipes/transition";
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type BuiltInContextMenuItem,
  type GetTabContextMenuItemsParams,
  type IContextMenuItemComponentProps,
  type IDockviewPanel,
  type IDockviewPanelProps,
  type ReactContextMenuItemConfig,
  type SerializedDockview,
} from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openTaskInspection } from "@/components/session/task-inspection-navigation";
import { useShallow } from "zustand/react/shallow";
import { ConfirmDialog } from "@/components/layout/ConfirmDialog";
import { PaneHeaderActions } from "@/components/panes/PaneHeaderActions";
import { PaneTabChip } from "@/components/panes/PaneTabChip";
import { PaneWatermark } from "@/components/panes/PaneWatermark";
import { useDockviewSyncLayout } from "@/components/panes/use-dockview-sync-layout";
import { TaskHistoryDrawer } from "@/components/panes/TaskHistoryDrawer";
import { recordClosedPaneTab } from "@/components/panes/closed-tab-history";
import { shouldPreventPaneDropAboveTaskBar } from "@/components/panes/pane-drop-guard";
import {
  OPEN_TASK_HISTORY_EVENT,
  REQUEST_CLOSE_CLI_SESSION_EVENT,
  REQUEST_CLOSE_EDITOR_TABS_EVENT,
  closePaneSurface,
  copyTaskDebugInfo,
  dispatchPaneRenameRequest,
  requestCliSessionClose,
  requestEditorBulkClose,
  type CliSessionCloseRequest,
  type EditorTabsCloseRequest,
} from "@/components/panes/pane-surface-actions";
import {
  registerPaneHostController,
  shouldDeferSurfaceOpenToStore,
} from "@/components/panes/pane-host-controller";
import { resolveFallbackActivePanelId } from "@/components/panes/pane-active-fallback";
import {
  resolveTerminalGroupHeight,
  resolveTerminalPanelPosition,
} from "@/components/panes/terminal-pane-group";
import { CliSessionSurfacePanel } from "@/components/panes/surfaces/CliSessionSurfacePanel";
import { CompareRunSurfacePanel } from "@/components/panes/surfaces/CompareRunSurfacePanel";
import { EditorSurfacePanel } from "@/components/panes/surfaces/EditorSurfacePanel";
import { McpAppSurfacePanel } from "@/components/panes/surfaces/McpAppSurfacePanel";
import { LensSurfacePanel } from "@/components/panes/surfaces/LensSurfacePanel";
import { TaskSurfacePanel } from "@/components/panes/surfaces/TaskSurfacePanel";
import { TerminalSurfacePanel } from "@/components/panes/surfaces/TerminalSurfacePanel";
import {
  buildPanePanelId,
  parsePanePanelId,
  type PaneDockLayout,
  type PaneSurfaceDescriptor,
  type PaneSurfaceKind,
} from "@/lib/panes/types";
import { toPersistedDockLayout } from "@/lib/panes/dock-layout-persistence";
import { canTakeOverTask, isTaskManaged } from "@/lib/tasks";
import { closeTerminalSessionForTab } from "@/lib/terminal/terminal-session-cleanup";
import { useScheduleRequestStore } from "@/store/schedule-request-store";
import { useAppStore } from "@/store/app.store";
import {
  buildEditorBulkClosePlan,
  closeEditorTabs,
  copyEditorTabBreadcrumbsPath,
  copyEditorTabPath,
  copyEditorTabRelativePath,
} from "@/components/panes/editor-tab-actions";
import { shouldShowEditorFileActions } from "@/components/panes/editor-tab-presentation";
import { clearLensTabState, getLensTabState } from "@/components/panes/lens-tab-state";
import { describePaneAnnouncement } from "@/components/panes/pane-tab-accessibility";
import {
  PANE_CUSTOM_ICON_OPTIONS,
  resolvePaneCustomIcon,
} from "@/components/panes/pane-tab-icon-options";
import { splitPanelInDirection } from "@/components/panes/pane-split";

const LAYOUT_PERSIST_DEBOUNCE_MS = 300;

/** Open and close are spoken with the tab's title, not its panel id. */
const announcePaneChange = (event: { kind: string; panel: { id: string } }) =>
  describePaneAnnouncement(event, useAppStore.getState(), (lensSessionId) =>
    getLensTabState(useAppStore.getState().activeWorkspaceId, lensSessionId),
  );

const STAVE_DOCKVIEW_THEME: DockviewTheme = {
  name: "stave",
  className: "dockview-theme-stave",
  // Keep the divider outside panel bounds so Lens guests cannot paint over it.
  gap: 1,
  edgeGroupCollapsedSize: 46,
  tabGroupIndicator: "none",
};

function PaneIconPicker(props: IContextMenuItemComponentProps) {
  useTranslation();
  const options = props.componentProps as
    { panelId?: string; selectedIcon?: string | null } | undefined;
  const panelId = options?.panelId;
  if (!panelId) {
    return null;
  }

  const setIcon = (customIcon?: string) => {
    useAppStore.getState().setPaneTabMeta({
      panelId,
      meta: { customIcon },
    });
    props.close();
  };

  return (
    <div className={sx(styles.picker)}>
      <span className={sx(styles.label)}>{i18n.t("panes:workspacePaneHost.icon")}</span>
      <Tooltip content={i18n.t("panes:workspacePaneHost.default")}>
        <AuiButton layout="host"
          type="button"
          xstyle={[styles.reset, transition.colors]}
          aria-label={i18n.t("panes:workspacePaneHost.useDefaultTabIcon")}
          onClick={() => setIcon(undefined)}
        >
          ×
        </AuiButton>
      </Tooltip>
      {PANE_CUSTOM_ICON_OPTIONS.map((option) => {
        const Icon = option.icon;
        const selected = options?.selectedIcon === option.id;
        return (
          <Tooltip key={option.id} content={option.label}>
            <AuiButton layout="host"
              type="button"
              xstyle={[styles.choice, selected && styles.selected, transition.colors]}
              aria-label={i18n.t("panes:workspacePaneHost.useTabIcon", { value1: option.label })}
              onClick={() => setIcon(option.id)}
            >
              <Icon className={sx(styles.icon)} />
            </AuiButton>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Panel `component` name == surface kind (see impl contract). */
const PANEL_COMPONENTS: Record<
  PaneSurfaceKind,
  React.FunctionComponent<IDockviewPanelProps>
> = {
  task: TaskSurfacePanel,
  "cli-session": CliSessionSurfacePanel,
  "compare-run": CompareRunSurfacePanel,
  lens: LensSurfacePanel,
  "mcp-app": McpAppSurfacePanel,
  terminal: TerminalSurfacePanel,
  editor: EditorSurfacePanel,
};

/** Kinds whose DOM must survive being hidden (terminal buffers, webviews). */
const KEEP_ALIVE_KINDS: ReadonlySet<PaneSurfaceKind> = new Set([
  "terminal",
  "cli-session",
  "lens",
  "mcp-app",
]);

type StoreState = ReturnType<typeof useAppStore.getState>;

/**
 * Store collections → the set of surfaces that must have a Dockview panel.
 * Order matters for the synthesized default layout.
 */
function buildDesiredSurfaces(
  state: StoreState,
): Map<string, PaneSurfaceDescriptor> {
  const desired = new Map<string, PaneSurfaceDescriptor>();
  const add = (surface: PaneSurfaceDescriptor) => {
    desired.set(buildPanePanelId(surface), surface);
  };
  const openableTaskIds = new Set(
    state.tasks.map((task) => task.id),
  );
  for (const taskId of state.openTaskTabIds) {
    if (openableTaskIds.has(taskId)) {
      add({ kind: "task", taskId });
    }
  }
  for (const tab of state.cliSessionTabs) {
    add({ kind: "cli-session", cliSessionTabId: tab.id });
  }
  if (
    state.activeCompareRunId &&
    state.compareRunsById[state.activeCompareRunId]
  ) {
    add({ kind: "compare-run", compareRunId: state.activeCompareRunId });
  }
  for (const tab of state.lensTabs) {
    add({ kind: "lens", lensSessionId: tab.id });
  }
  for (const tab of state.mcpAppTabs) {
    if (openableTaskIds.has(tab.taskId)) add({ kind: "mcp-app", viewId: tab.reference.viewId });
  }
  for (const tab of state.terminalTabs) {
    add({ kind: "terminal", terminalTabId: tab.id });
  }
  for (const tab of state.editorTabs) {
    add({ kind: "editor", editorTabId: tab.id });
  }
  return desired;
}

function surfaceExistsInStore(
  surface: PaneSurfaceDescriptor,
  state: StoreState,
): boolean {
  switch (surface.kind) {
    case "task":
      return state.tasks.some(
        (task) => task.id === surface.taskId,
      );
    case "cli-session":
      return state.cliSessionTabs.some(
        (tab) => tab.id === surface.cliSessionTabId,
      );
    case "compare-run":
      return Boolean(state.compareRunsById[surface.compareRunId]);
    case "lens":
      return state.lensTabs.some((tab) => tab.id === surface.lensSessionId);
    case "mcp-app":
      return state.mcpAppTabs.some((tab) => tab.reference.viewId === surface.viewId);
    case "terminal":
      return state.terminalTabs.some((tab) => tab.id === surface.terminalTabId);
    case "editor":
      return state.editorTabs.some((tab) => tab.id === surface.editorTabId);
  }
}

/**
 * A persisted layout is restorable only when every serialized panel id still
 * parses AND maps onto a surface the store currently knows about; otherwise
 * the host falls back to a synthesized single-group layout.
 */
function isRestorableLayout(
  layout: PaneDockLayout,
  desiredIds: ReadonlySet<string>,
): boolean {
  const panels = (layout as { panels?: unknown }).panels;
  const grid = (layout as { grid?: unknown }).grid;
  if (!panels || typeof panels !== "object" || Array.isArray(panels)) {
    return false;
  }
  if (!grid || typeof grid !== "object" || Array.isArray(grid)) {
    return false;
  }
  return Object.keys(panels as Record<string, unknown>).every(
    (panelId) => parsePanePanelId(panelId) !== null && desiredIds.has(panelId),
  );
}

function addSurfacePanel(
  api: DockviewApi,
  surface: PaneSurfaceDescriptor,
  options?: {
    inactive?: boolean;
    position?: {
      referencePanelId?: string;
      referenceGroupId?: string;
      direction?: string;
    };
  },
) {
  const panelId = buildPanePanelId(surface);
  const panel = api.addPanel({
    id: panelId,
    component: surface.kind,
    title: panelId,
    inactive: options?.inactive ?? true,
    ...(KEEP_ALIVE_KINDS.has(surface.kind)
      ? { renderer: "always" as const }
      : {}),
    ...(options?.position
      ? {
          position: options.position.referencePanelId
            ? {
                referencePanel: options.position.referencePanelId,
                direction: options.position.direction as never,
              }
            : options.position.referenceGroupId
              ? {
                  referenceGroup: options.position.referenceGroupId,
                  direction: options.position.direction as never,
                }
              : {
                  direction: (options.position.direction ?? "within") as never,
                },
        }
      : {}),
  });
  const opensInactiveSplit =
    options?.inactive === true &&
    options.position?.direction !== undefined &&
    options.position.direction !== "within";
  if (opensInactiveSplit && panel.group.activePanel !== panel) {
    // `inactive` preserves the current group globally, but Dockview also
    // leaves a brand-new split with no selected panel. Select within the new
    // group without activating that group so both panes render while the task
    // remains the active workspace surface.
    panel.group.model.openPanel(panel, { skipSetGroupActive: true });
  }
  return panel;
}

/**
 * Kind-aware default placement: terminals live in a dedicated bottom group.
 * A new terminal joins the existing terminal group when one exists; otherwise
 * it splits a ~30%-tall group below the active group. Other kinds open in the
 * active group as before.
 */
function addSurfacePanelWithDefaultPlacement(
  api: DockviewApi,
  surface: PaneSurfaceDescriptor,
  options?: { inactive?: boolean },
) {
  if (surface.kind === "mcp-app") {
    const tab = useAppStore.getState().mcpAppTabs.find((item) => item.reference.viewId === surface.viewId);
    const taskPanel = tab && api.getPanel(buildPanePanelId({ kind: "task", taskId: tab.taskId }));
    return addSurfacePanel(api, surface, {
      ...options,
      position: { direction: "right", referencePanelId: taskPanel?.id },
    });
  }
  if (surface.kind !== "terminal") {
    const referenceGroupId = api.activeGroup?.id;
    const referencePanelId = referenceGroupId
      ? undefined
      : (api.activePanel?.id ?? api.panels[0]?.id);
    return addSurfacePanel(api, surface, {
      ...options,
      ...(referenceGroupId
        ? {
            position: {
              referenceGroupId,
              direction: "within",
            },
          }
        : referencePanelId
          ? {
              position: {
                referencePanelId,
                direction: "within",
              },
            }
          : {}),
    });
  }
  const position = resolveTerminalPanelPosition(
    api.panels.map((panel) => panel.id),
  );
  const createsTerminalGroup = !("referencePanelId" in position);
  const panel = addSurfacePanel(api, surface, {
    // A new group needs a selected panel of its own. The host restores the
    // globally active surface after reconciliation, so this does not steal
    // the user's final focus from another group.
    inactive: createsTerminalGroup ? false : (options?.inactive ?? true),
    position,
  });
  if (createsTerminalGroup) {
    const height = resolveTerminalGroupHeight(api.height);
    if (height !== null) {
      panel.api.setSize({ height });
    }
  }
  return panel;
}

function closeSurfaceInStoreDirect(surface: PaneSurfaceDescriptor) {
  const store = useAppStore.getState();
  recordClosedPaneTab(surface);
  switch (surface.kind) {
    case "task":
      store.closeTaskTab({ taskId: surface.taskId });
      return;
    case "cli-session":
      store.closeCliSessionTab({ tabId: surface.cliSessionTabId });
      return;
    case "terminal": {
      // Dockview removed the panel before the store knew, so the surface has
      // already unmounted (detach only) — close the backend PTY by slot key.
      const workspaceId = store.activeWorkspaceId;
      store.closeTerminalTab({ tabId: surface.terminalTabId });
      if (workspaceId) {
        void closeTerminalSessionForTab({
          workspaceId,
          terminalTabId: surface.terminalTabId,
        });
      }
      return;
    }
    case "lens": {
      const workspaceId = store.activeWorkspaceId;
      if (workspaceId) {
        void window.api?.lens
          ?.closeSession?.({
            workspaceId,
            lensSessionId: surface.lensSessionId,
          })
          .catch(() => {
            // Best-effort teardown; the main process reaps on workspace dispose.
          });
      }
      clearLensTabState(workspaceId, surface.lensSessionId);
      store.closeLensTab({ lensSessionId: surface.lensSessionId });
      return;
    }
    case "mcp-app":
      store.closeMcpAppTab(surface.viewId);
      return;
    case "editor":
      store.closeEditorTab({ tabId: surface.editorTabId });
      return;
    case "compare-run":
      store.closeCompareRun({ compareRunId: surface.compareRunId });
      return;
  }
}

/** Tab right-click menu, shared across kinds with per-kind extras. */
function buildTabContextMenuItems(
  params: GetTabContextMenuItemsParams,
): (BuiltInContextMenuItem | ReactContextMenuItemConfig)[] {
  const surface = parsePanePanelId(params.panel.id);
  if (!surface) {
    return [];
  }
  const panelId = params.panel.id;
  const store = useAppStore.getState();
  const pinned = Boolean(store.paneTabMeta[panelId]?.pinned);
  const task =
    surface.kind === "task"
      ? (store.tasks.find((item) => item.id === surface.taskId) ?? null)
      : null;
  const isManagedTask = isTaskManaged(task);

  const groupPanels = params.group.panels;
  const panelIndex = groupPanels.findIndex((panel) => panel.id === panelId);
  const closeSurfaces = (panels: IDockviewPanel[]) => {
    const editorTabIds: string[] = [];
    const cliSessionTabIds: string[] = [];
    for (const panel of panels) {
      const panelSurface = parsePanePanelId(panel.id);
      if (!panelSurface) {
        continue;
      }
      if (useAppStore.getState().paneTabMeta[panel.id]?.pinned) {
        continue;
      }
      if (panelSurface.kind === "editor") {
        editorTabIds.push(panelSurface.editorTabId);
        continue;
      }
      if (panelSurface.kind === "cli-session") {
        cliSessionTabIds.push(panelSurface.cliSessionTabId);
        continue;
      }
      closePaneSurface(panelSurface);
    }
    requestCliSessionClose(cliSessionTabIds);
    if (editorTabIds.length > 0) {
      const current = useAppStore.getState();
      const targetTabs = current.editorTabs.filter((tab) =>
        editorTabIds.includes(tab.id),
      );
      const dirtyTabIds = targetTabs
        .filter((tab) => tab.isDirty)
        .map((tab) => tab.id);
      requestEditorBulkClose({
        kind: "all",
        tabIds: targetTabs.map((tab) => tab.id),
        dirtyTabIds,
        title: i18n.t("panes:workspacePaneHost.closeEditorTabs"),
        description:
          dirtyTabIds.length > 0
            ? i18n.t("panes:workspacePaneHost.closeTheSelectedTabsUnsavedTabSWill", { value1: dirtyTabIds.length })
            : i18n.t("panes:workspacePaneHost.closeTheSelectedEditorTabs"),
      });
    }
  };

  const items: (BuiltInContextMenuItem | ReactContextMenuItemConfig)[] = [
    {
      label: surface.kind === "task" ? i18n.t("panes:workspacePaneHost.renameTask") : i18n.t("panes:workspacePaneHost.rename"),
      disabled: isManagedTask,
      action: () => dispatchPaneRenameRequest({ panelId }),
    },
    {
      label: pinned ? i18n.t("panes:workspacePaneHost.unpin") : i18n.t("panes:workspacePaneHost.pin"),
      action: () =>
        useAppStore.getState().setPaneTabMeta({
          panelId,
          meta: { pinned: !pinned },
        }),
    },
    {
      component: PaneIconPicker,
      componentProps: {
        panelId,
        selectedIcon: resolvePaneCustomIcon(
          store.paneTabMeta[panelId]?.customIcon,
        )
          ? store.paneTabMeta[panelId]?.customIcon
          : null,
      },
    },
    "separator",
    {
      label: i18n.t("panes:workspacePaneHost.splitRight"),
      action: () => splitPanelInDirection(params.api, params.panel, "right"),
    },
    {
      label: i18n.t("panes:workspacePaneHost.splitDown"),
      action: () => splitPanelInDirection(params.api, params.panel, "below"),
    },
  ];

  if (surface.kind === "task") {
    items.push("separator");
    const readAction = taskReadAction(readLoadedTaskUnread({ workspaceId: store.activeWorkspaceId, taskId: surface.taskId }));
    items.push({ label: readAction.label, action: () => { void changeTaskReadState(store.activeWorkspaceId, surface.taskId, readAction.read); } });
    items.push({
      label: i18n.t("panes:workspacePaneHost.openTaskPanel"),
      action: () => openTaskInspection(store.activeWorkspaceId, surface.taskId),
    });
    if (!isManagedTask) {
      items.push({
        label: i18n.t("panes:workspacePaneHost.checkBack"),
        disabled: task?.provider !== "claude-code" && task?.provider !== "codex",
        action: () => {
          useScheduleRequestStore
            .getState()
            .requestCheckBack({ workspaceId: store.activeWorkspaceId, taskId: surface.taskId });
          store.openAutomationCenter();
        },
      });
    }
    if (isManagedTask) {
      items.push({
        label: i18n.t("panes:workspacePaneHost.takeOver"),
        disabled: !canTakeOverTask({
          task,
        }),
        action: () => {
          void useAppStore.getState().takeOverTask({ taskId: surface.taskId });
        },
      });
    }
    items.push(
      {
        label: i18n.t("panes:workspacePaneHost.copyDebugInfo"),
        action: () => void copyTaskDebugInfo({ taskId: surface.taskId }),
      },
      {
        label: i18n.t("panes:workspacePaneHost.archive"),
        disabled: isManagedTask,
        action: () =>
          useAppStore.getState().archiveTask({ taskId: surface.taskId }),
      },
      {
        label: i18n.t("panes:workspacePaneHost.export"),
        action: () =>
          void useAppStore.getState().exportTask({ taskId: surface.taskId }),
      },
    );
  }

  if (surface.kind === "editor") {
    const editorTab = store.editorTabs.find(
      (tab) => tab.id === surface.editorTabId,
    );
    const workspaceRootPath =
      store.workspacePathById[store.activeWorkspaceId] ??
      store.repositoryPath ??
      "";
    const runBulkClose = (kind: "others" | "right" | "saved") => {
      const current = useAppStore.getState();
      const pinnedTabIds = current.editorTabs
        .filter((tab) =>
          Boolean(
            current.paneTabMeta[
              buildPanePanelId({ kind: "editor", editorTabId: tab.id })
            ]?.pinned,
          ),
        )
        .map((tab) => tab.id);
      const plan = buildEditorBulkClosePlan({
        editorTabs: current.editorTabs,
        anchorTabId: surface.editorTabId,
        kind,
        pinnedTabIds,
      });
      if (plan) {
        requestEditorBulkClose(plan);
      }
    };

    if (shouldShowEditorFileActions(editorTab)) {
      items.push(
        "separator",
        {
          label: i18n.t("panes:workspacePaneHost.copyPath"),
          action: () =>
            void copyEditorTabPath({
              filePath: editorTab.filePath,
              workspaceRootPath,
            }),
        },
        {
          label: i18n.t("panes:workspacePaneHost.copyRelativePath"),
          action: () =>
            void copyEditorTabRelativePath({ filePath: editorTab.filePath }),
        },
        {
          label: i18n.t("panes:workspacePaneHost.copyBreadcrumbs"),
          action: () =>
            void copyEditorTabBreadcrumbsPath({
              filePath: editorTab.filePath,
            }),
        },
      );
    }
    items.push(
      "separator",
      {
        label: i18n.t("panes:workspacePaneHost.close"),
        disabled: pinned,
        action: () => closePaneSurface(surface),
      },
      {
        label: i18n.t("panes:workspacePaneHost.closeOthers"),
        action: () => runBulkClose("others"),
      },
      {
        label: i18n.t("panes:workspacePaneHost.closeToTheRight"),
        action: () => runBulkClose("right"),
      },
      {
        label: i18n.t("panes:workspacePaneHost.closeSaved"),
        action: () => runBulkClose("saved"),
      },
    );
    return items;
  }

  items.push(
    "separator",
    {
      label: i18n.t("panes:workspacePaneHost.close"),
      disabled: pinned,
      action: () => closePaneSurface(surface),
    },
    {
      label: i18n.t("panes:workspacePaneHost.closeOthers"),
      action: () =>
        closeSurfaces(groupPanels.filter((panel) => panel.id !== panelId)),
    },
    {
      label: i18n.t("panes:workspacePaneHost.closeToTheRight"),
      disabled: panelIndex < 0 || panelIndex >= groupPanels.length - 1,
      action: () => closeSurfaces(groupPanels.slice(panelIndex + 1)),
    },
    {
      // Pinned tabs stay, as with Close Others; editor tabs ask before losing edits.
      label: i18n.t("panes:workspacePaneHost.closeAll"),
      action: () => closeSurfaces([...groupPanels]),
    },
  );

  return items;
}

export function WorkspacePaneHost() {
  const workspaceId = useAppStore((state) => state.activeWorkspaceId);
  const progress = useWorkspaceCreationStore((state) => state.byId[workspaceId]);
  if (progress && isWorkspacePreparing(progress)) return <WorkspaceCreationPanel key={workspaceId} progress={progress} />;
  return <WorkspacePaneDock />;
}

function WorkspacePaneDock() {
  useTranslation();
  const apiRef = useRef<DockviewApi | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useDockviewSyncLayout(rootRef, apiRef);
  /** True while this host mutates panels itself (reconcile / restore). */
  const reconcilingRef = useRef(false);
  const restoringRef = useRef(false);
  const lastLoadedWorkspaceIdRef = useRef<string | null>(null);
  /** Layout object last written by our own debounce (identity check). */
  const lastWrittenLayoutRef = useRef<PaneDockLayout | null>(null);
  const lastAppliedLayoutRef = useRef<PaneDockLayout | null>(null);
  const layoutPersistTimerRef = useRef<number | null>(null);
  /** Focus history for the terminal toggle (⌘J-style focus round-trip). */
  const lastTerminalPanelIdRef = useRef<string | null>(null);
  const lastNonTerminalPanelIdRef = useRef<string | null>(null);
  const [cliSessionsToClose, setCliSessionsToClose] = useState<CliSessionCloseRequest>([]);
  const [taskHistoryOpen, setTaskHistoryOpen] = useState(false);
  const [taskHistoryWorkspaceId, setTaskHistoryWorkspaceId] = useState<
    string | null
  >(null);
  const [taskHistoryRepositoryPath, setTaskHistoryRepositoryPath] = useState<
    string | null
  >(null);
  const [editorTabsToClose, setEditorTabsToClose] =
    useState<EditorTabsCloseRequest | null>(null);

  const [
    activeWorkspaceId,
    openTaskTabIds,
    tasks,
    cliSessionTabs,
    terminalTabs,
    lensTabs,
    mcpAppTabs,
    editorTabs,
    activeCompareRunId,
    activeSurface,
    dockLayout,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.activeWorkspaceId,
          state.openTaskTabIds,
          state.tasks,
          state.cliSessionTabs,
          state.terminalTabs,
          state.lensTabs,
          state.mcpAppTabs,
          state.editorTabs,
          state.activeCompareRunId,
          state.activeSurface,
          state.dockLayout,
        ] as const,
    ),
  );

  // Derived outside the selector per the Zustand guardrails (no fresh
  // containers from selectors).
  const desiredPanelKey = useMemo(
    () =>
      Array.from(buildDesiredSurfaces(useAppStore.getState()).keys()).join(
        "\n",
      ),
    // Collections are the actual inputs of buildDesiredSurfaces.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openTaskTabIds, tasks, cliSessionTabs, terminalTabs, lensTabs, mcpAppTabs, editorTabs, activeCompareRunId],
  );

  const focusActiveSurface = useCallback((api: DockviewApi) => {
    const state = useAppStore.getState();
    const panelId = buildPanePanelId(state.activeSurface);
    const panel = api.getPanel(panelId);
    if (panel) {
      if (api.activePanel?.id !== panelId) {
        panel.api.setActive();
      }
      return;
    }
    // The active surface references a panel that no longer exists (e.g. legacy
    // state restored without that tab). Without an active panel the pane area
    // renders blank, and a stale store.activeSurface keeps store-driven
    // surfaces (the CLI session pane reads its visibility from activeSurface)
    // hidden even when Dockview shows another tab.
    const fallbackId = resolveFallbackActivePanelId({
      activePanelId: api.activePanel?.id ?? null,
      panelIds: api.panels.map((candidate) => candidate.id),
    });
    const fallback = fallbackId ? api.getPanel(fallbackId) : undefined;
    if (!fallback) {
      return;
    }
    if (api.activePanel?.id !== fallback.id) {
      fallback.api.setActive();
    }
    // Converge the store too. The activation mirror is suppressed while
    // restoring or reconciling, so this write-back has to be explicit.
    const fallbackSurface = parsePanePanelId(fallback.id);
    if (fallbackSurface) {
      console.warn(
        "[pane-host] active surface panel missing, converging to",
        fallback.id,
      );
      useAppStore.getState().setActiveSurfaceFromPane(fallbackSurface);
    }
  }, []);

  /** Store collections → panels (add missing, drop orphans). */
  const reconcilePanels = useCallback((api: DockviewApi) => {
    const desired = buildDesiredSurfaces(useAppStore.getState());
    reconcilingRef.current = true;
    try {
      for (const panel of [...api.panels]) {
        if (!desired.has(panel.id)) {
          api.removePanel(panel);
        }
      }
      for (const [panelId, surface] of desired) {
        if (!api.getPanel(panelId)) {
          addSurfacePanelWithDefaultPlacement(api, surface, {
            inactive: true,
          });
        }
      }
    } finally {
      reconcilingRef.current = false;
    }
  }, []);

  const loadLayoutForActiveWorkspace = useCallback(
    (api: DockviewApi) => {
      const state = useAppStore.getState();
      const desired = buildDesiredSurfaces(state);
      restoringRef.current = true;
      try {
        const layout = state.dockLayout;
        let restored = false;
        if (layout && isRestorableLayout(layout, new Set(desired.keys()))) {
          try {
            api.fromJSON(layout as unknown as SerializedDockview);
            restored = true;
          } catch (error) {
            console.warn(
              "[pane-host] failed to restore dock layout, synthesizing default",
              error,
            );
          }
        }
        if (!restored) {
          api.clear();
          for (const surface of desired.values()) {
            addSurfacePanelWithDefaultPlacement(api, surface, {
              inactive: true,
            });
          }
        }
      } finally {
        restoringRef.current = false;
      }
      // Surfaces missing from the restored layout still need panels.
      reconcilePanels(api);
      focusActiveSurface(api);
      // Dockview can restore an active tab before its only-when-visible
      // renderer is attached. Re-activating the selected panel invokes
      // Dockview's idempotent repair path and restores the missing content.
      api.activePanel?.api.setActive();
    },
    [focusActiveSurface, reconcilePanels],
  );

  const scheduleLayoutPersist = useCallback(() => {
    const workspaceId = useAppStore.getState().activeWorkspaceId;
    if (layoutPersistTimerRef.current !== null) {
      window.clearTimeout(layoutPersistTimerRef.current);
    }
    layoutPersistTimerRef.current = window.setTimeout(() => {
      layoutPersistTimerRef.current = null;
      const api = apiRef.current;
      const state = useAppStore.getState();
      if (
        !api ||
        state.activeWorkspaceId !== workspaceId ||
        lastLoadedWorkspaceIdRef.current !== workspaceId
      ) {
        return;
      }
      const layout = toPersistedDockLayout(api.toJSON() as unknown as PaneDockLayout);
      lastWrittenLayoutRef.current = layout;
      lastAppliedLayoutRef.current = layout;
      state.setDockLayout({ layout });
    }, LAYOUT_PERSIST_DEBOUNCE_MS);
  }, []);

  const handleReady = useCallback(
    (event: DockviewReadyEvent) => {
      const api = event.api;
      apiRef.current = api;

      api.onWillShowOverlay((dropEvent) => {
        if (shouldPreventPaneDropAboveTaskBar(dropEvent)) {
          dropEvent.preventDefault();
        }
      });
      api.onWillDrop((dropEvent) => {
        if (shouldPreventPaneDropAboveTaskBar(dropEvent)) {
          dropEvent.preventDefault();
        }
      });

      api.onDidActivePanelChange(({ panel }) => {
        if (!panel) {
          return;
        }
        const surface = parsePanePanelId(panel.id);
        if (!surface) {
          return;
        }
        // Track focus history (also during restore) for the terminal toggle.
        if (surface.kind === "terminal") {
          lastTerminalPanelIdRef.current = panel.id;
        } else {
          lastNonTerminalPanelIdRef.current = panel.id;
        }
        // Skip the store mirror while restoring OR reconciling: removing an
        // orphan panel makes Dockview auto-activate a neighbor, and mirroring
        // that transient focus would clobber the store's activeSurface before
        // focusActiveSurface() re-asserts it.
        if (restoringRef.current || reconcilingRef.current) {
          return;
        }
        useAppStore.getState().setActiveSurfaceFromPane(surface);
      });

      api.onDidRemovePanel((panel) => {
        if (restoringRef.current || reconcilingRef.current) {
          return;
        }
        const surface = parsePanePanelId(panel.id);
        if (!surface) {
          return;
        }
        // Removal initiated inside Dockview (not via our chrome): mirror it
        // into the store with kind-specific close semantics, skipping the
        // CLI-session confirm because the panel is already gone.
        closeSurfaceInStoreDirect(surface);
      });


      api.onDidLayoutChange(() => {
        if (restoringRef.current) {
          return;
        }
        scheduleLayoutPersist();
      });

      const state = useAppStore.getState();
      lastLoadedWorkspaceIdRef.current = state.activeWorkspaceId;
      lastAppliedLayoutRef.current = state.dockLayout;
      loadLayoutForActiveWorkspace(api);
    },
    [loadLayoutForActiveWorkspace, scheduleLayoutPersist],
  );

  // Workspace switch (or an externally hydrated layout) → restore layout.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) {
      return;
    }
    const workspaceChanged =
      lastLoadedWorkspaceIdRef.current !== activeWorkspaceId;
    const layoutHydratedExternally =
      dockLayout !== null &&
      dockLayout !== lastWrittenLayoutRef.current &&
      dockLayout !== lastAppliedLayoutRef.current;
    if (!workspaceChanged && !layoutHydratedExternally) {
      return;
    }
    if (layoutPersistTimerRef.current !== null) {
      window.clearTimeout(layoutPersistTimerRef.current);
      layoutPersistTimerRef.current = null;
    }
    lastLoadedWorkspaceIdRef.current = activeWorkspaceId;
    lastAppliedLayoutRef.current = dockLayout;
    loadLayoutForActiveWorkspace(api);
  }, [activeWorkspaceId, dockLayout, loadLayoutForActiveWorkspace]);

  // Store collections → panels.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || lastLoadedWorkspaceIdRef.current !== activeWorkspaceId) {
      return;
    }
    reconcilePanels(api);
    focusActiveSurface(api);
    // desiredPanelKey encodes the collection state feeding the reconciler.
  }, [desiredPanelKey, activeWorkspaceId, reconcilePanels, focusActiveSurface]);

  // Store activeSurface → active panel.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || lastLoadedWorkspaceIdRef.current !== activeWorkspaceId) {
      return;
    }
    focusActiveSurface(api);
  }, [activeSurface, activeWorkspaceId, focusActiveSurface]);

  // Imperative bridge for shortcuts / non-pane UI.
  useEffect(() => {
    const unregister = registerPaneHostController({
      openSurface: (surface, options) => {
        const api = apiRef.current;
        const store = useAppStore.getState();
        if (surface.kind === "task") {
          // selectTask both ensures tab membership and focuses the surface;
          // an inactive task open is not part of wave-1 semantics.
          store.selectTask({ taskId: surface.taskId, allowArchived: store.openTaskTabIds.includes(surface.taskId) });
          if (shouldDeferSurfaceOpenToStore(surface, options)) {
            return true;
          }
        }
        if (surface.kind === "compare-run") {
          store.openCompareRun({ compareRunId: surface.compareRunId });
          if (shouldDeferSurfaceOpenToStore(surface, options)) {
            return true;
          }
        }
        if (!api) {
          return false;
        }
        const panelId = buildPanePanelId(surface);
        let panel = api.getPanel(panelId);
        if (!panel) {
          if (!surfaceExistsInStore(surface, store)) {
            return false;
          }
          const showBeside = options?.position?.direction === "right" && options.activate === false;
          const lensPanels = surface.kind === "lens" && options?.reuseLensGroup
            ? api.panels.filter((candidate) =>
                parsePanePanelId(candidate.id)?.kind === "lens" &&
                (!showBeside || candidate.group !== api.activeGroup),
              )
            : [];
          const lensReference = lensPanels.find((candidate) => candidate.api.isVisible && candidate.group === api.activeGroup) ??
            lensPanels.find((candidate) => candidate.api.isVisible) ??
            lensPanels.find((candidate) => candidate.group === api.activeGroup) ?? lensPanels[0];
          const position = lensReference
            ? { referencePanelId: lensReference.id, direction: "within" }
            : options?.position;
          panel = position
            ? addSurfacePanel(api, surface, {
                inactive: options?.activate === false,
                position,
              })
            : addSurfacePanelWithDefaultPlacement(api, surface, {
                inactive: options?.activate === false,
              });
          if (lensReference && showBeside) {
            // Show the new preview alongside the task without activating its group.
            panel.group.model.openPanel(panel, { skipSetGroupActive: true });
          }
        }
        if (!panel) {
          return false;
        }
        if (options?.activate !== false) {
          panel.api.setActive();
        }
        return true;
      },
      closeSurface: (surface) => {
        closePaneSurface(surface);
      },
      focusSurface: (surface) => {
        apiRef.current?.getPanel(buildPanePanelId(surface))?.api.setActive();
      },
      splitActivePanel: (direction) => {
        const api = apiRef.current;
        const panel = api?.activePanel;
        if (api && panel) {
          splitPanelInDirection(
            api,
            panel,
            direction === "right" ? "right" : "below",
          );
        }
      },
      toggleTerminalGroup: () => {
        const api = apiRef.current;
        const store = useAppStore.getState();
        const createAndFocusTerminalTab = () => {
          // The reconciler places the new panel in the bottom terminal
          // group; createTerminalTab also marks the pane as active so the
          // host focuses it right after reconciliation.
          store.createTerminalTab();
        };
        if (!api) {
          createAndFocusTerminalTab();
          return;
        }
        const terminalPanels = api.panels.filter(
          (panel) => parsePanePanelId(panel.id)?.kind === "terminal",
        );
        if (terminalPanels.length === 0) {
          createAndFocusTerminalTab();
          return;
        }
        const activePanel = api.activePanel;
        const activeIsTerminal = activePanel
          ? parsePanePanelId(activePanel.id)?.kind === "terminal"
          : false;
        if (!activeIsTerminal) {
          // Focus the most recently focused terminal, falling back to the
          // newest terminal panel.
          const remembered = lastTerminalPanelIdRef.current
            ? api.getPanel(lastTerminalPanelIdRef.current)
            : undefined;
          const target =
            remembered ?? terminalPanels[terminalPanels.length - 1];
          target?.api.setActive();
          return;
        }
        // A terminal is focused — return to the previously focused
        // non-terminal panel (or any non-terminal panel as a fallback).
        const rememberedOther = lastNonTerminalPanelIdRef.current
          ? api.getPanel(lastNonTerminalPanelIdRef.current)
          : undefined;
        const target =
          rememberedOther ??
          api.panels.find(
            (panel) => parsePanePanelId(panel.id)?.kind !== "terminal",
          );
        target?.api.setActive();
      },
    });
    return unregister;
  }, []);

  // Chrome events: destructive close confirmations + task history drawer.
  useEffect(() => {
    function handleRequestCloseCliSession(event: Event) {
      const detail = (event as CustomEvent<CliSessionCloseRequest>).detail;
      if (detail?.length) {
        setCliSessionsToClose(detail);
      }
    }
    function handleOpenTaskHistory(event: Event) {
      const detail = (
        event as CustomEvent<{ workspaceId?: string; repositoryPath?: string }>
      ).detail;
      setTaskHistoryWorkspaceId(detail?.workspaceId ?? null);
      setTaskHistoryRepositoryPath(detail?.repositoryPath ?? null);
      setTaskHistoryOpen(true);
    }
    function handleRequestCloseEditorTabs(event: Event) {
      const detail = (event as CustomEvent<EditorTabsCloseRequest>).detail;
      if (detail?.tabIds.length) {
        setEditorTabsToClose(detail);
      }
    }
    window.addEventListener(
      REQUEST_CLOSE_CLI_SESSION_EVENT,
      handleRequestCloseCliSession,
    );
    window.addEventListener(OPEN_TASK_HISTORY_EVENT, handleOpenTaskHistory);
    window.addEventListener(
      REQUEST_CLOSE_EDITOR_TABS_EVENT,
      handleRequestCloseEditorTabs,
    );
    return () => {
      window.removeEventListener(
        REQUEST_CLOSE_CLI_SESSION_EVENT,
        handleRequestCloseCliSession,
      );
      window.removeEventListener(
        OPEN_TASK_HISTORY_EVENT,
        handleOpenTaskHistory,
      );
      window.removeEventListener(
        REQUEST_CLOSE_EDITOR_TABS_EVENT,
        handleRequestCloseEditorTabs,
      );
    };
  }, []);

  useEffect(
    () => () => {
      if (layoutPersistTimerRef.current !== null) {
        window.clearTimeout(layoutPersistTimerRef.current);
      }
      apiRef.current = null;
    },
    [],
  );

  return (
    <div
      ref={rootRef}
      className={sx(styles.root)}
      data-testid="workspace-pane-host"
    >
      <DockviewReact
        theme={STAVE_DOCKVIEW_THEME}
        components={PANEL_COMPONENTS}
        defaultTabComponent={PaneTabChip}
        rightHeaderActionsComponent={PaneHeaderActions}
        watermarkComponent={PaneWatermark}
        getTabContextMenuItems={buildTabContextMenuItems}
        getAnnouncement={announcePaneChange}
        onReady={handleReady}
      />
      <ConfirmDialog tone="danger"
        open={cliSessionsToClose.length > 0}
        title={
          cliSessionsToClose.length > 1
            ? i18n.t("panes:workspacePaneHost.closeCLISessions")
            : i18n.t("panes:workspacePaneHost.closeCLISession")
        }
        description={
          cliSessionsToClose.length > 1
            ? i18n.t("panes:workspacePaneHost.closeCLISessionsTheUnderlyingProcesses", { value1: cliSessionsToClose.length })
            : i18n.t("panes:workspacePaneHost.closeCLISessionTheUnderlyingProcess", { value1: cliSessionsToClose[0]?.title ?? "" })
        }
        confirmLabel={i18n.t("panes:workspacePaneHost.close")}
        onCancel={() => setCliSessionsToClose([])}
        onConfirm={() => {
          const { closeCliSessionTab } = useAppStore.getState();
          for (const { id } of cliSessionsToClose) {
            closeCliSessionTab({ tabId: id });
          }
          setCliSessionsToClose([]);
        }}
      />
      <ConfirmDialog tone="danger"
        open={Boolean(editorTabsToClose) && cliSessionsToClose.length === 0}
        title={editorTabsToClose?.title ?? i18n.t("panes:workspacePaneHost.closeEditorTabs")}
        description={editorTabsToClose?.description ?? ""}
        confirmLabel={i18n.t("panes:workspacePaneHost.close")}
        onCancel={() => setEditorTabsToClose(null)}
        onConfirm={() => {
          if (!editorTabsToClose) {
            return;
          }
          closeEditorTabs({ tabIds: editorTabsToClose.tabIds });
          setEditorTabsToClose(null);
        }}
      />
      <TaskHistoryDrawer
        open={taskHistoryOpen}
        onOpenChange={(open) => {
          setTaskHistoryOpen(open);
          if (!open) {
            setTaskHistoryWorkspaceId(null);
            setTaskHistoryRepositoryPath(null);
          }
        }}
        workspaceId={taskHistoryWorkspaceId}
        repositoryPath={taskHistoryRepositoryPath}
      />
    </div>
  );
}

const styles = stylex.create({
choice: {display:"flex",width:28,height:28,alignItems:"center",justifyContent:"center",borderRadius:4,color:{default:vars["--aui-color-text-muted"],":hover":vars["--aui-color-text"]},backgroundColor:{default:"transparent",":hover":vars["--aui-color-canvas-subtle"]}},
selected:{backgroundColor:vars["--aui-color-accent-soft"],color:vars["--aui-color-text"]},
picker: {display:"flex",minWidth:192,alignItems:"center",gap:4,paddingInline:8,paddingBlock:6},
label: {marginRight:4,fontSize: vars["--aui-font-size-caption"],color:vars["--aui-color-text-muted"]},
reset: {display:"flex",width:28,height:28,alignItems:"center",justifyContent:"center",borderRadius:4,borderWidth:1,borderStyle:"solid",borderColor:vars["--aui-color-border"],fontSize: vars["--aui-font-size-caption"],color:{default:vars["--aui-color-text-muted"],":hover":vars["--aui-color-text"]},backgroundColor:{default:"transparent",":hover":vars["--aui-color-canvas-subtle"]}},
icon: {width:16,height:16},
root: {
  height: "100%",
  minHeight: 0,
  width: "100%",
  minWidth: 0,
  // Dockview's hidden keep-alive overlays can extend beyond the grid before
  // they have a measured position. Keep that overflow out of the app shell
  // so focusing a pane's contents cannot scroll the entire workspace.
  overflow: "clip",
}
});
