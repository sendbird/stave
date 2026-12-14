import { i18n, useTranslation } from "@/i18n";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import {
  navigateSurfaceHistory,
  useBackAppSurfaceKind,
} from "@/components/panes/surface-history-runtime";
import { useShortcutHint } from "@/components/system/ShortcutKeys";
import { useAppStore } from "@/store/app.store";

/**
 * Return to the Bridge or Agents surface that opened this task: one step back, the
 * same step Cmd/Ctrl+[ takes. Shown only on the task that is the current
 * place, so a split pane's other task never offers it.
 */
export function TaskBackToBridge(props: { taskId: string; compact?: boolean }) {
  useTranslation();
  const backKind = useBackAppSurfaceKind();
  const isCurrentTask = useAppStore(
    (state) =>
      state.activeSurface.kind === "task" &&
      state.activeSurface.taskId === props.taskId,
  );
  const backShortcut = useShortcutHint("navigation.back");
  if ((backKind !== "bridge-view" && backKind !== "agents") || !isCurrentTask) {
    return null;
  }
  const agents = backKind === "agents";
  const label = agents ? i18n.t("agents:overview.backToAgents") : i18n.t("panes:paneHeaderActions.backToBridgeView");
  const goBack = () => void navigateSurfaceHistory("back");
  return (
    <Tooltip content={label} shortcut={backShortcut}>
      {props.compact ? (
        <Button
          type="button"
          variant="quiet"
          size="xs"
          iconOnly
          aria-label={label}
          onClick={goBack}
          data-testid={agents ? "task-back-to-agents" : "task-back-to-bridge"}
        >
          <ArrowLeft aria-hidden />
        </Button>
      ) : (
        <Button
          type="button"
          variant="quiet"
          size="xs"
          aria-label={label}
          onClick={goBack}
          data-testid={agents ? "task-back-to-agents" : "task-back-to-bridge"}
        >
          <ArrowLeft aria-hidden />
          {agents ? i18n.t("agents:agentsView.agentsView") : i18n.t("panes:paneHeaderActions.bridgeView")}
        </Button>
      )}
    </Tooltip>
  );
}
