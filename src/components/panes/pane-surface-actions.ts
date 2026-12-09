import { i18n } from "@/i18n";
import { recordClosedPaneTab } from "@/components/panes/closed-tab-history";
import { clearLensTabState } from "@/components/panes/lens-tab-state";
import {
  closeEditorTabs,
  getEditorTabCloseRequest,
  type EditorBulkClosePlan,
} from "@/components/panes/editor-tab-actions";
import { buildTaskDebugInfo } from "@/components/panes/task-debug-info";
import { toast } from "@/components/ui";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { PaneSurfaceDescriptor } from "@/lib/panes/types";
import { useAppStore } from "@/store/app.store";

/**
 * Renderer-wide events used by the pane host chrome. CustomEvents keep the
 * tab chip, context menu, and host dialogs decoupled from each other.
 */
export const PANE_RENAME_REQUEST_EVENT = "stave:pane-rename-request";
export const OPEN_TASK_HISTORY_EVENT = "stave:open-task-history";
export const REQUEST_CLOSE_CLI_SESSION_EVENT =
  "stave:request-close-cli-session";
export const REQUEST_CLOSE_EDITOR_TABS_EVENT =
  "stave:request-close-editor-tabs";

export type CliSessionCloseRequest = readonly { id: string; title: string }[];

export function requestCliSessionClose(tabIds: readonly string[]) {
  const tabs = useAppStore.getState().cliSessionTabs
    .filter((tab) => tabIds.includes(tab.id))
    .map(({ id, title }) => ({ id, title }));
  if (tabs.length > 0) {
    window.dispatchEvent(
      new CustomEvent<CliSessionCloseRequest>(REQUEST_CLOSE_CLI_SESSION_EVENT, {
        detail: tabs,
      }),
    );
  }
}

export interface EditorTabsCloseRequest {
  tabIds: string[];
  title: string;
  description: string;
}

export function dispatchPaneRenameRequest(args: { panelId: string }) {
  window.dispatchEvent(
    new CustomEvent(PANE_RENAME_REQUEST_EVENT, {
      detail: { panelId: args.panelId },
    }),
  );
}

export interface OpenTaskHistoryRequest {
  /** Workspace whose history to show. Omit to follow the active workspace. */
  workspaceId?: string;
  /** Project the workspace belongs to (needed to restore a task across projects). */
  repositoryPath?: string;
}

export function dispatchOpenTaskHistory(args?: OpenTaskHistoryRequest) {
  window.dispatchEvent(
    new CustomEvent(OPEN_TASK_HISTORY_EVENT, {
      detail: {
        workspaceId: args?.workspaceId,
        repositoryPath: args?.repositoryPath,
      },
    }),
  );
}

/**
 * Copy a compact, prompt-ready identification block for a task (ids, model,
 * provider sessions, workspace, app version) to the clipboard.
 */
export async function copyTaskDebugInfo(args: { taskId: string }) {
  let appVersion: string | null = null;
  try {
    appVersion =
      (await window.api?.tooling?.getAppUpdateStatus?.())?.currentVersion ??
      null;
  } catch {
    appVersion = null;
  }
  const text = buildTaskDebugInfo({
    state: useAppStore.getState(),
    taskId: args.taskId,
    appVersion,
  });
  if (!text) {
    return;
  }
  try {
    await copyTextToClipboard(text);
    toast.success(i18n.t("panes:workspacePaneHost.debugInfoCopied"));
  } catch {
    toast.error(i18n.t("panes:workspacePaneHost.couldNotCopyDebugInfo"));
  }
}

export function dispatchEditorTabsCloseRequest(
  request: EditorTabsCloseRequest,
) {
  window.dispatchEvent(
    new CustomEvent(REQUEST_CLOSE_EDITOR_TABS_EVENT, { detail: request }),
  );
}

export function requestEditorBulkClose(plan: EditorBulkClosePlan) {
  if (plan.dirtyTabIds.length > 0) {
    dispatchEditorTabsCloseRequest({
      tabIds: plan.tabIds,
      title: plan.title,
      description: plan.description,
    });
    return;
  }
  closeEditorTabs({ tabIds: plan.tabIds });
}

/**
 * Closes a surface honoring per-kind semantics:
 * - task: closes the tab WITHOUT archiving,
 * - cli-session: raises the confirm dialog (process termination is destructive),
 * - lens: tears down the main-process browser session, then the store tab
 *   (hidden panes keep their session alive; only a tab close destroys it),
 * - terminal / editor / compare-run: direct store close.
 */
export function closePaneSurface(surface: PaneSurfaceDescriptor) {
  const store = useAppStore.getState();
  switch (surface.kind) {
    case "task":
      recordClosedPaneTab(surface);
      store.closeTaskTab({ taskId: surface.taskId });
      return;
    case "cli-session":
      requestCliSessionClose([surface.cliSessionTabId]);
      return;
    case "terminal":
      store.closeTerminalTab({ tabId: surface.terminalTabId });
      return;
    case "lens": {
      const workspaceId = store.activeWorkspaceId;
      recordClosedPaneTab(surface);
      if (workspaceId) {
        void window.api?.lens
          ?.closeSession?.({
            workspaceId,
            lensSessionId: surface.lensSessionId,
          })
          .catch(() => {
            // Session teardown is best-effort; the tab closes regardless.
          });
      }
      clearLensTabState(workspaceId, surface.lensSessionId);
      store.closeLensTab({ lensSessionId: surface.lensSessionId });
      return;
    }
    case "mcp-app":
      store.closeMcpAppTab(surface.viewId);
      return;
    case "editor": {
      const closeRequest = getEditorTabCloseRequest({
        editorTabs: store.editorTabs,
        tabId: surface.editorTabId,
      });
      if (!closeRequest) {
        return;
      }
      if (closeRequest.isDirty) {
        dispatchEditorTabsCloseRequest({
          tabIds: [closeRequest.tabId],
          title: i18n.t("panes:paneSurfaceActions.closeUnsavedFile"),
          description: i18n.t("panes:paneSurfaceActions.closeWithoutSavingYourUnsavedChanges", { value1: closeRequest.fileName }),
        });
        return;
      }
      recordClosedPaneTab(surface);
      store.closeEditorTab({ tabId: surface.editorTabId });
      return;
    }
    case "compare-run":
      store.closeCompareRun({ compareRunId: surface.compareRunId });
      return;
  }
}
