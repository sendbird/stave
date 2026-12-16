import { formatTime } from "@/i18n/format";
import { setCompletionPause, useCompletionPause } from "@/lib/notifications/completion-pause";
import { toast } from "@/lib/notifications/toast";
import { MoreHorizontal, MoreVertical } from "lucide-react";
import { createContext, useContext, useState, type ReactElement, type ReactNode } from "react";
import { i18n, useTranslation } from "@/i18n";
import { transition } from "@/components/aui/recipes/transition";
import { sx } from "@/components/aui/utils/stylex";
import { repositorySidebarStyles } from "@/components/layout/repository-workspace-sidebar.styles";
import { getWorkspaceHoverActionVisibilityStyle } from "@/components/layout/RepositoryWorkspaceSidebar.utils";
import { dispatchOpenTaskHistory } from "@/components/panes/pane-surface-actions";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Loader,
} from "@/components/ui";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { WorkspaceSettingsDialog } from "./WorkspaceSettingsDialog";

/**
 * One action of a sidebar row. The row's `⋯` menu and its right-click menu are
 * built from the same list, so both offer the same actions in the same order.
 */
export type SidebarRowMenuEntry =
  | { key: string; label: string; onSelect: () => void; disabled?: boolean; destructive?: boolean }
  | { key: string; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void }
  | "separator";

export function renderSidebarRowMenuEntries(entries: readonly SidebarRowMenuEntry[], kind: "dropdown" | "context") {
  const Item = kind === "dropdown" ? DropdownMenuItem : ContextMenuItem;
  const CheckboxItem = kind === "dropdown" ? DropdownMenuCheckboxItem : ContextMenuCheckboxItem;
  const Separator = kind === "dropdown" ? DropdownMenuSeparator : ContextMenuSeparator;
  return entries.map((entry, index) => {
    if (entry === "separator") return <Separator key={`separator-${index}`} />;
    if ("checked" in entry) {
      return (
        <CheckboxItem key={entry.key} checked={entry.checked} onCheckedChange={entry.onCheckedChange}>
          {entry.label}
        </CheckboxItem>
      );
    }
    return (
      <Item
        key={entry.key}
        disabled={entry.disabled}
        variant={entry.destructive ? "destructive" : "default"}
        onSelect={entry.onSelect}
      >
        {entry.label}
      </Item>
    );
  });
}

/**
 * Opens `entries` on right-click anywhere in the row. `row` is the row's own element,
 * rendered as the trigger with `children` inside, so the DOM and layout stay as they were.
 */
export function SidebarRowContextMenu(args: {
  entries: readonly SidebarRowMenuEntry[];
  row: ReactElement;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <ContextMenu disabled={args.disabled} onOpenChange={args.onOpenChange}>
      <ContextMenuTrigger render={args.row}>{args.children}</ContextMenuTrigger>
      <ContextMenuContent>{renderSidebarRowMenuEntries(args.entries, "context")}</ContextMenuContent>
    </ContextMenu>
  );
}

/** A project row's `⋯` menu: every project action except Kickoff and New workspace. */
export function ProjectRowMoreMenu(args: {
  repositoryPath: string;
  repositoryName: string;
  entries: readonly SidebarRowMenuEntry[];
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <DropdownMenu onOpenChange={args.onOpenChange}>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            xstyle={repositorySidebarStyles.repositoryActionButton}
            data-testid={`project-actions-${args.repositoryPath}`}
            aria-label={i18n.t("workspace:repositoryWorkspaceSidebar.accessibility.projectActions", { value1: args.repositoryName })}
          />
        }
      >
        <MoreHorizontal className={sx(repositorySidebarStyles.iconSm)} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{renderSidebarRowMenuEntries(args.entries, "dropdown")}</DropdownMenuContent>
    </DropdownMenu>
  );
}

type WorkspaceRowMenuState = {
  entries: readonly SidebarRowMenuEntry[];
  /** A menu or the settings dialog is open, so the row keeps its actions shown. */
  pinned: boolean;
  setDropdownOpen: (open: boolean) => void;
};

const WorkspaceRowMenuContext = createContext<WorkspaceRowMenuState | null>(null);

/**
 * A workspace row's actions: Pin, Task history, Settings and Archive. The right-click
 * menu on the whole row and the row's `⋮` button (`WorkspaceRowActions`) open the
 * same list and share the one settings dialog.
 */
export function WorkspaceRowMenuScope(args: {
  workspaceId: string;
  workspaceName: string;
  pinned: boolean;
  onTogglePin: () => void;
  isDefault: boolean;
  branch?: string;
  repositoryPath: string;
  workspacePath: string;
  canArchiveWorkspace: boolean;
  isClosing: boolean;
  onArchive: () => void;
  onRename: (args: {
    repositoryPath: string;
    workspaceId: string;
    name: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  /** The row element; see `SidebarRowContextMenu`. */
  row: ReactElement;
  children: ReactNode;
}) {
  const { t } = useTranslation(["workspace"]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const until = useCompletionPause(args.workspaceId, dropdownOpen || contextOpen);
  const entries: SidebarRowMenuEntry[] = [
    {
      key: "workspace-pin",
      label: t(args.pinned ? "workspace:workspaceSidebarRows.unpin" : "workspace:workspaceSidebarRows.pin"),
      onSelect: args.onTogglePin,
    },
    {
      key: "task-history",
      label: t("workspace:workspaceSidebarRows.taskHistory"),
      onSelect: () => dispatchOpenTaskHistory({ workspaceId: args.workspaceId, repositoryPath: args.repositoryPath }),
    },
    {
      key: "completion-pause",
      label: until
        ? t("workspace:workspaceSidebarRows.resumeCompletions", { time: formatTime(until) })
        : t("workspace:workspaceSidebarRows.pauseCompletions"),
      onSelect: () => {
        try {
          const expiry = setCompletionPause(args.workspaceId, !until);
          if (expiry) {
            toast(t("workspace:workspaceSidebarRows.completionsPaused", { time: formatTime(expiry) }), {
              description: t("workspace:workspaceSidebarRows.pauseExceptions"),
            });
          } else {
            toast(t("workspace:workspaceSidebarRows.completionsResumed"));
          }
        } catch {
          toast.error(t("workspace:workspaceSidebarRows.pauseFailed"));
        }
      },
    },
    "separator",
    { key: "settings", label: t("workspace:workspaceSidebarRows.settings"), onSelect: () => setSettingsOpen(true) },
    ...(args.canArchiveWorkspace
      ? (["separator", { key: "archive", label: t("workspace:workspaceSidebarRows.archive"), onSelect: args.onArchive, destructive: true }] as const)
      : []),
  ];
  return (
    <WorkspaceRowMenuContext.Provider
      value={{ entries, pinned: dropdownOpen || contextOpen || settingsOpen, setDropdownOpen }}
    >
      <SidebarRowContextMenu entries={entries} row={args.row} disabled={args.isClosing} onOpenChange={setContextOpen}>
        {args.children}
      </SidebarRowContextMenu>
      <WorkspaceSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        workspaceId={args.workspaceId}
        workspaceName={args.workspaceName}
        isDefault={args.isDefault}
        branch={args.branch}
        repositoryPath={args.repositoryPath}
        workspacePath={args.workspacePath}
        onRename={({ workspaceId, name }) => args.onRename({ repositoryPath: args.repositoryPath, workspaceId, name })}
      />
    </WorkspaceRowMenuContext.Provider>
  );
}

/** The row's `⋮` button. Rendered inside `WorkspaceRowMenuScope`, whose actions it lists. */
export function WorkspaceRowActions(args: {
  workspaceId: string;
  workspaceName: string;
  isClosing: boolean;
}) {
  const scope = useContext(WorkspaceRowMenuContext);
  if (!scope) throw new Error("WorkspaceRowActions renders inside WorkspaceRowMenuScope.");
  const forceVisible = scope.pinned || args.isClosing;
  // Only the menu trigger: the row's hover preview already names the
  // workspace's shortcut, and a chip here ran over the title.
  return (
    <div
      data-row-actions-pinned={forceVisible ? "" : undefined}
      className={sx(
        repositorySidebarStyles.rowActions,
        transition.fade,
        repositorySidebarStyles.rowActionsInline,
        forceVisible
          ? repositorySidebarStyles.rowActionsPinned
          : getWorkspaceHoverActionVisibilityStyle({ isClosing: args.isClosing }),
      )}
    >
      <DropdownMenu onOpenChange={scope.setDropdownOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              xstyle={repositorySidebarStyles.rowActionsTrigger}
              disabled={args.isClosing}
              data-testid={`workspace-actions-${args.workspaceId}`}
              aria-label={i18n.t("workspace:workspaceSidebarRows.accessibility.workspaceActions", { value1: args.workspaceName })}
            />
          }
        >
          {args.isClosing ? (
            <Loader aria-hidden size="xs" variant="spinner" />
          ) : (
            <MoreVertical className={sx(repositorySidebarStyles.rowActionsIcon)} />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">{renderSidebarRowMenuEntries(scope.entries, "dropdown")}</DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
