import { i18n, useTranslation } from "@/i18n";
import { ListChecks } from "lucide-react";
import type { CSSProperties } from "react";
import * as stylex from "@stylexjs/stylex";
import { useShallow } from "zustand/react/shallow";
import { useBridgeAttention } from "@/store/bridge-attention-store";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { Button } from "@/components/ui";
import { CountBadge } from "@/components/system/CountBadge";
import { useShortcutHint } from "@/components/system/ShortcutKeys";
import { describeBridgeAttentionCounts } from "@/lib/bridge/bridge-vocabulary";
import { layoutShellStyles, topBarActionIconSize } from "./layout-shell.styles";
import { useAppStore } from "@/store/app.store";

export function TopBarBridgeAttention(props: { noDragStyle: CSSProperties }) {
  useTranslation();
  const [repositoryPath, recentRepositories, toggleBridgeView, isBridgeViewActive] =
    useAppStore(
      useShallow(
        (state) =>
          [
            state.repositoryPath,
            state.recentRepositories,
            state.toggleBridgeView,
            state.activeAppSurface.kind === "bridge-view",
          ] as const,
      ),
    );
  // The count is what holds an agent up; results to review are only named in
  // the tooltip, so the badge never asks for action that nothing waits on.
  const blockingCount = useBridgeAttention((snapshot) => snapshot.blockingItems.length);
  const reviewCount = useBridgeAttention((snapshot) => snapshot.reviewItems.length);
  const shortcut = useShortcutHint("navigation.bridge-view");

  if (!repositoryPath && recentRepositories.length === 0) {
    return null;
  }

  return (
    <Tooltip
      content={
        isBridgeViewActive
          ? i18n.t("shell:topBarBridgeAttention.closeBridgeView")
          : describeBridgeAttentionCounts({ blockingCount, reviewCount })
      }
      shortcut={shortcut}
      side="bottom"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        iconSize={topBarActionIconSize}
        xstyle={[
          layoutShellStyles.topBarButton,
          blockingCount > 0 && layoutShellStyles.topBarButtonWarning,
          isBridgeViewActive && layoutShellStyles.topBarButtonActive,
        ]}
        style={props.noDragStyle}
        aria-label={
          isBridgeViewActive ? i18n.t("shell:topBarBridgeAttention.closeBridge") : i18n.t("shell:topBarBridgeAttention.openBridge")
        }
        aria-pressed={isBridgeViewActive}
        onClick={toggleBridgeView}
        indicator={
          blockingCount > 0 ? (
            <CountBadge count={blockingCount} tone="warning" />
          ) : null
        }
      >
        <ListChecks {...stylex.props(layoutShellStyles.icon16)} />
      </Button>
    </Tooltip>
  );
}
