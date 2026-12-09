import type { StoreApi } from "zustand";
import type { LoadTaskMessagesIntoSession } from "@/store/app-store-workspace-action-types";
import { parsePanePanelId } from "@/lib/panes/types";
import { isTaskArchived } from "@/lib/tasks";
import type { AppState } from "@/store/app-store.types";
import { resolveEditorLayoutForActivatedTab } from "@/store/layout.utils";
import {
  reduceActiveSurfaceFromPane,
  reduceCloseCompareRun,
  reduceCloseLensTab,
  reduceCloseMcpAppTab,
  reduceCloseTaskTab,
  reduceOpenLensTab,
  reducePaneTabMeta,
  resolveCreatedLensSessionId,
} from "@/store/workspace-pane-state";

type PaneActionName =
  | "setActiveSurfaceFromPane"
  | "closeTaskTab"
  | "closeCompareRun"
  | "createLensTab"
  | "openLensTab"
  | "closeLensTab"
  | "openMcpAppTab"
  | "closeMcpAppTab"
  | "setPaneTabMeta"
  | "renamePaneTab"
  | "setDockLayout";

type PaneActions = Pick<AppState, PaneActionName>;
type AppStoreSet = StoreApi<AppState>["setState"];
type AppStoreGet = StoreApi<AppState>["getState"];

function incrementWorkspaceSnapshotVersion(
  state: Pick<AppState, "workspaceSnapshotVersion">,
) {
  return state.workspaceSnapshotVersion + 1;
}

function shouldLoadLatestTaskMessages(args: {
  taskId: string;
  messagesByTask: AppState["messagesByTask"];
  messageCountByTask: AppState["messageCountByTask"];
}) {
  return (
    (args.messagesByTask[args.taskId]?.length ?? 0) === 0 &&
    (args.messageCountByTask[args.taskId] ?? 0) > 0
  );
}

export function createPaneActions(args: {
  set: AppStoreSet;
  get: AppStoreGet;
  loadTaskMessagesIntoSession: LoadTaskMessagesIntoSession;
}): PaneActions {
  const { set, get, loadTaskMessagesIntoSession } = args;

  return {
    setActiveSurfaceFromPane: (surface) => {
      const stateBefore = get();
      const taskId = surface.kind === "task" ? surface.taskId : "";
      const targetTask = taskId
        ? (stateBefore.tasks.find((task) => task.id === taskId) ?? null)
        : null;
      const workspaceId = taskId
        ? (stateBefore.taskWorkspaceIdById[taskId] ??
          stateBefore.activeWorkspaceId)
        : null;
      const shouldLoadMessages =
        targetTask !== null &&
        !isTaskArchived(targetTask) &&
        shouldLoadLatestTaskMessages({
          taskId,
          messagesByTask: stateBefore.messagesByTask,
          messageCountByTask: stateBefore.messageCountByTask,
        });
      set((state) => {
        const next = reduceActiveSurfaceFromPane({
          state,
          surface,
          nextSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        });
        // A tab click in the pane is a tab switch: it gets the same view as
        // `setActiveEditorTab`, not the previous tab's diff or preview flags.
        if (
          next === state ||
          surface.kind !== "editor" ||
          surface.editorTabId === state.activeEditorTabId
        ) {
          return next;
        }
        const tab = state.editorTabs.find(
          (item) => item.id === surface.editorTabId,
        );
        if (!tab) {
          return next;
        }
        return {
          ...next,
          layout: {
            ...state.layout,
            ...resolveEditorLayoutForActivatedTab({ tab, layout: state.layout }),
          },
        };
      });
      if (workspaceId && shouldLoadMessages) {
        void loadTaskMessagesIntoSession({
          workspaceId,
          taskId,
          mode: "latest",
        });
      }
    },
    closeTaskTab: ({ taskId }) =>
      set((state) =>
        reduceCloseTaskTab({
          state,
          taskId,
          nextSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        }),
      ),
    closeCompareRun: ({ compareRunId }) =>
      set((state) =>
        reduceCloseCompareRun({
          state,
          compareRunId,
          nextSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        }),
      ),
    createLensTab: () => {
      const state = get();
      if (!state.activeWorkspaceId) {
        return null;
      }
      return state.openLensTab({
        lensSessionId: resolveCreatedLensSessionId(
          state.lensTabs,
          crypto.randomUUID(),
        ),
      });
    },
    openLensTab: ({ lensSessionId, activate }) => {
      const normalizedLensSessionId = lensSessionId.trim();
      if (!get().activeWorkspaceId || !normalizedLensSessionId) {
        return null;
      }
      set((state) =>
        reduceOpenLensTab({
          state,
          lensSessionId: normalizedLensSessionId,
          activate,
          createdAt: Date.now(),
          nextSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        }),
      );
      return normalizedLensSessionId;
    },
    openMcpAppTab: (tab) => set((state) => {
      if (!state.openTaskTabIds.includes(tab.taskId) ||
          state.mcpAppTabs.some((item) => item.reference.viewId === tab.reference.viewId)) return state;
      return {
        mcpAppTabs: [...state.mcpAppTabs, tab],
        workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
      };
    }),
    closeMcpAppTab: (viewId) => set((state) =>
      reduceCloseMcpAppTab({ state, viewId, nextSnapshotVersion: incrementWorkspaceSnapshotVersion(state) }),
    ),
    closeLensTab: ({ lensSessionId }) =>
      set((state) =>
        reduceCloseLensTab({
          state,
          lensSessionId,
          nextSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        }),
      ),
    setPaneTabMeta: ({ panelId, meta }) =>
      set((state) =>
        reducePaneTabMeta({
          state,
          panelId,
          meta,
          nextSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        }),
      ),
    renamePaneTab: ({ panelId, title }) => {
      const surface = parsePanePanelId(panelId);
      const normalizedTitle = title.trim();
      if (!surface || !normalizedTitle) {
        return;
      }
      switch (surface.kind) {
        case "task":
          get().renameTask({
            taskId: surface.taskId,
            title: normalizedTitle,
          });
          return;
        case "cli-session":
          get().renameCliSessionTab({
            tabId: surface.cliSessionTabId,
            title: normalizedTitle,
          });
          return;
        case "terminal":
          get().renameTerminalTab({
            tabId: surface.terminalTabId,
            title: normalizedTitle,
          });
          return;
        default:
          get().setPaneTabMeta({
            panelId,
            meta: { customTitle: normalizedTitle },
          });
      }
    },
    setDockLayout: ({ layout }) => {
      set((state) => {
        if (state.dockLayout === layout) {
          return state;
        }
        return {
          dockLayout: layout,
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
  };
}
