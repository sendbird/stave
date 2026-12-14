import { i18n, useTranslation } from "@/i18n";
import { ListTodo } from "lucide-react";
import type { CSSProperties } from "react";
import * as stylex from "@stylexjs/stylex";
import { useShallow } from "zustand/react/shallow";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { Button } from "@/components/ui";
import { useTrackerIssuesAttention } from "@/lib/tracker-issues/client-state";
import { CountBadge } from "@/components/system/CountBadge";
import { useShortcutHint } from "@/components/system/ShortcutKeys";
import { layoutShellStyles, topBarActionIconSize } from "./layout-shell.styles";
import { useAppStore } from "@/store/app.store";

export function TopBarIssues(props: { noDragStyle: CSSProperties }) {
  useTranslation();
  const [toggleIssues, isIssuesActive] = useAppStore(
    useShallow(
      (state) =>
        [state.toggleIssues, state.activeAppSurface.kind === "issues"] as const,
    ),
  );
  const attention = useTrackerIssuesAttention();
  const attentionCount = attention.overdue + attention.dueToday;
  const shortcut = useShortcutHint("navigation.issues");

  const dueLabel = i18n.t("shell:topBarIssues.ticketDue", { count: attentionCount });

  return (
    <Tooltip
      content={
        isIssuesActive
          ? i18n.t("shell:topBarIssues.closeIssues")
          : attentionCount > 0
            ? i18n.t("shell:topBarIssues.issues", { value1: dueLabel })
            : i18n.t("shell:topBarIssues.issues2")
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
          attentionCount > 0 && layoutShellStyles.topBarButtonWarning,
          isIssuesActive && layoutShellStyles.topBarButtonActive,
        ]}
        style={props.noDragStyle}
        aria-label={isIssuesActive ? i18n.t("shell:topBarIssues.closeIssues") : i18n.t("shell:topBarIssues.openIssues")}
        aria-pressed={isIssuesActive}
        onClick={toggleIssues}
        indicator={
          attentionCount > 0 ? (
            <CountBadge count={attentionCount} tone="warning" />
          ) : null
        }
      >
        <ListTodo {...stylex.props(layoutShellStyles.icon16)} />
      </Button>
    </Tooltip>
  );
}
