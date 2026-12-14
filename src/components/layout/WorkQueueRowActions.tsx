import { useState, type ReactElement, type ReactNode } from "react";
import { MoreVertical } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { sx } from "@/components/aui/utils/stylex";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { layoutShellStyles } from "@/components/layout/layout-shell.styles";
import { repositorySidebarStyles } from "@/components/layout/repository-workspace-sidebar.styles";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui";
import { transition } from "@/components/aui/recipes/transition";
import {
  resolveWorkspaceSnoozeUntil,
  WORKSPACE_SNOOZE_PRESETS,
  type WorkspaceSettlementRecord,
  type WorkspaceSettlementView,
  type WorkspaceSnoozePreset,
} from "@/lib/bridge/workspace-settlement";
import { offerUndoToast } from "@/lib/notifications/pending-undo";
import { useAppStore } from "@/store/app.store";
import { renderSidebarRowMenuEntries, SidebarRowContextMenu, type SidebarRowMenuEntry } from "./sidebar-row-menus";

const SNOOZE_LABEL_KEYS = {
  hour: "workspace:workQueueSettlement.snoozeHour",
  tomorrow: "workspace:workQueueSettlement.snoozeTomorrow",
  "next-week": "workspace:workQueueSettlement.snoozeNextWeek",
} as const satisfies Record<WorkspaceSnoozePreset, string>;

/**
 * A Work queue row's menu: settle, snooze, bring back, and opt the workspace
 * out of automatic settling. Every change offers an undo, so none of them asks
 * for confirmation.
 */
export function WorkQueueRowMenu(props: {
  workspaceId: string;
  workspaceName: string;
  view: WorkspaceSettlementView;
  row: ReactElement;
  children: ReactNode;
}) {
  useTranslation();
  const [open, setOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const autoSettleDisabled = useAppStore(
    (state) => state.workspaceSettlementById[props.workspaceId]?.autoSettleDisabled === true,
  );
  const settleWorkspaces = useAppStore((state) => state.settleWorkspaces);
  const snoozeWorkspace = useAppStore((state) => state.snoozeWorkspace);
  const unsettleWorkspace = useAppStore((state) => state.unsettleWorkspace);
  const setWorkspaceAutoSettle = useAppStore((state) => state.setWorkspaceAutoSettle);
  const restoreWorkspaceSettlements = useAppStore((state) => state.restoreWorkspaceSettlements);

  // Cmd/Ctrl+Z outside a text field runs the newest of these while it shows.
  const offerUndo = (message: string, previous: WorkspaceSettlementRecord | undefined) => {
    offerUndoToast(message, {
      undoLabel: i18n.t("workspace:workQueueSettlement.undo"),
      onUndo: () =>
        restoreWorkspaceSettlements({ records: { [props.workspaceId]: previous } }),
    });
  };

  const settle = () => {
    const previous = settleWorkspaces({
      settlements: [{ workspaceId: props.workspaceId, reason: "manual" }],
    });
    offerUndo(
      i18n.t("workspace:workQueueSettlement.settled", { name: props.workspaceName }),
      previous[props.workspaceId],
    );
  };
  const snooze = (preset: WorkspaceSnoozePreset) => {
    const until = resolveWorkspaceSnoozeUntil(preset, new Date()).toISOString();
    const previous = snoozeWorkspace({ workspaceId: props.workspaceId, until });
    offerUndo(
      i18n.t("workspace:workQueueSettlement.snoozed", { name: props.workspaceName }),
      previous,
    );
  };
  const bringBack = () => {
    unsettleWorkspace({ workspaceId: props.workspaceId });
  };
  const pinned = open || contextOpen;
  const entries: SidebarRowMenuEntry[] = [
    ...(props.view.state === "active"
      ? [
          { key: "settle", label: i18n.t("workspace:workQueueSettlement.settle"), onSelect: settle },
          ...WORKSPACE_SNOOZE_PRESETS.map((preset) => ({
            key: preset,
            label: i18n.t(SNOOZE_LABEL_KEYS[preset]),
            onSelect: () => snooze(preset),
          })),
        ]
      : [{ key: "bring-back", label: i18n.t("workspace:workQueueSettlement.bringBack"), onSelect: bringBack }]),
    "separator",
    {
      key: "never-auto",
      label: i18n.t("workspace:workQueueSettlement.neverAuto"),
      checked: autoSettleDisabled,
      onCheckedChange: (checked) => setWorkspaceAutoSettle({ workspaceId: props.workspaceId, enabled: !checked }),
    },
  ];

  return (
    <SidebarRowContextMenu entries={entries} row={props.row} onOpenChange={setContextOpen}>
      {props.children}
      <div
        data-row-actions-pinned={pinned ? "" : undefined}
        className={sx(
          repositorySidebarStyles.rowActions,
          repositorySidebarStyles.rowActionsInline,
          transition.fade,
          pinned ? repositorySidebarStyles.rowActionsPinned : repositorySidebarStyles.rowActionsReveal,
        )}
      >
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <Tooltip content={i18n.t("workspace:workQueueSettlement.actions", { name: props.workspaceName })}>
            <span className={sx(layoutShellStyles.inlineFlex)}>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    xstyle={repositorySidebarStyles.rowActionsTrigger}
                    data-testid={`work-queue-actions-${props.workspaceId}`}
                    aria-label={i18n.t("workspace:workQueueSettlement.actions", { name: props.workspaceName })}
                  />
                }
              >
                <MoreVertical className={sx(repositorySidebarStyles.rowActionsIcon)} />
              </DropdownMenuTrigger>
            </span>
          </Tooltip>
          <DropdownMenuContent align="end">
            {renderSidebarRowMenuEntries(entries, "dropdown")}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </SidebarRowContextMenu>
  );
}
