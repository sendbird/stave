import { i18n, useTranslation } from "@/i18n";
import { Eraser, RotateCcw, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { sx } from "@/components/aui/utils/stylex";
import {
  WORKSPACE_INFORMATION_SECTION_IDS,
  WORKSPACE_INFORMATION_SECTION_LABELS,
  isWorkspaceInformationSectionAvailable,
  resolveVisibleWorkspaceInformationSections,
  workspaceInformationSectionHasContent,
} from "@/lib/workspace-information-sections";
import { useAppStore } from "@/store/app.store";
import { layoutShellStyles } from "./layout-shell.styles";
import { workspaceInformationSectionMenuStyles as styles } from "./workspace-information-section-menu.styles";
import { WorkspaceInformationResetDialog } from "./WorkspaceInformationResetDialog";

export function WorkspaceInformationSectionMenu() {
  const { t: tI18n } = useTranslation(["workspace"]);
  const [information, visibility, craneConnectorEnabled, jiraConnectorEnabled, updateSettings] =
    useAppStore(
      useShallow((state) => [
        state.workspaceInformation,
        state.settings.infoPanelSectionVisibility,
        state.settings.craneConnector.enabled,
        state.settings.jiraConnector.enabled,
        state.updateSettings,
      ]),
    );
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const workspacePath = useAppStore(
    (state) => state.workspacePathById[state.activeWorkspaceId] ?? "",
  );
  const [resetOpen, setResetOpen] = useState(false);
  const visibleSections = useMemo(
    () =>
      new Set(
        resolveVisibleWorkspaceInformationSections({
          visibility,
          information,
          craneConnectorEnabled,
          jiraConnectorEnabled,
        }),
      ),
    [craneConnectorEnabled, jiraConnectorEnabled, information, visibility, i18n.resolvedLanguage],
  );

  return (
    <>
      <DropdownMenu>
        <Tooltip content={tI18n("workspace:workspaceInformationSectionMenu.configureInformationPanelSections")}>
          <span className={sx(layoutShellStyles.inlineFlex)}>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  xstyle={styles.trigger}
                  aria-label={tI18n("workspace:workspaceInformationSectionMenu.configureInformationPanelSections")}
                />
              }
            >
              <Settings2 className={sx(styles.triggerIcon)} />
            </DropdownMenuTrigger>
          </span>
        </Tooltip>
        <DropdownMenuContent align="end" xstyle={styles.content}>
          <DropdownMenuLabel>{tI18n("workspace:workspaceInformationSectionMenu.visibleSections")}</DropdownMenuLabel>
          {WORKSPACE_INFORMATION_SECTION_IDS.filter(
            (id) =>
              id !== "overview" &&
              // Integration-gated sections stay out of the menu entirely while
              // their integration is off and they hold nothing.
              isWorkspaceInformationSectionAvailable({
                id,
                information,
                craneConnectorEnabled,
              }),
          ).map((id) => {
            // Plans live on the filesystem, so the menu cannot cheaply know
            // whether they exist; skip the hint instead of showing a stale one.
            const hasContent =
              id !== "plans" &&
              workspaceInformationSectionHasContent({
                id,
                information,
              });
            return (
              <DropdownMenuCheckboxItem
                key={id}
                checked={visibleSections.has(id)}
                onCheckedChange={(checked) =>
                  updateSettings({
                    patch: {
                      infoPanelSectionVisibility: {
                        ...visibility,
                        [id]: checked === true,
                      },
                    },
                  })
                }
              >
                <span className={sx(styles.itemLabel)}>
                  {WORKSPACE_INFORMATION_SECTION_LABELS[id]}
                </span>
                {hasContent ? (
                  <span className={sx(styles.itemHint)}>{tI18n("workspace:workspaceInformationSectionMenu.filled")}</span>
                ) : null}
              </DropdownMenuCheckboxItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() =>
              updateSettings({ patch: { infoPanelSectionVisibility: {} } })
            }
          >
            <RotateCcw className={sx(styles.resetIcon)} />
            {tI18n("workspace:workspaceInformationSectionMenu.resetToDefaults")}</DropdownMenuItem>
          <DropdownMenuItem
            disabled={!activeWorkspaceId || !workspacePath}
            onSelect={() => setResetOpen(true)}
          >
            <Eraser className={sx(styles.resetIcon)} />
            {tI18n("workspace:workspaceInformationSectionMenu.resetPanel")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {activeWorkspaceId && workspacePath ? (
        <WorkspaceInformationResetDialog
          open={resetOpen}
          onOpenChange={setResetOpen}
          workspaceId={activeWorkspaceId}
          workspacePath={workspacePath}
        />
      ) : null}
    </>
  );
}
