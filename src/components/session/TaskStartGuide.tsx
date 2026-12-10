import { i18n, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { vars } from "../aui/tokens/tokens.stylex";
import { sx } from "../aui/utils/stylex";
import { MessageSquareIcon } from "lucide-react";
import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui";
import { getWorkspaceInstructions } from "@/lib/workspace-resume-brief";
import { useAppStore } from "@/store/app.store";

/**
 * Orientation for an empty task; no setup wizard or runtime changes required.
 * The starters themselves sit under it in the task's start panel.
 */
export function TaskStartGuide() {
  useTranslation();
  const brief = useAppStore((state) => state.workspaceInformation.resumeBrief);
  const openInformation = () =>
    useAppStore.getState().setLayout({
      patch: { sidebarOverlayVisible: true, sidebarOverlayTab: "information" },
    });
  const hasInstructions = Boolean(getWorkspaceInstructions(brief).trim());
  return (
    <div className={sx(styles.shell)} data-testid="task-start-guide">
      <Empty xstyle={styles.root}>
        <EmptyHeader xstyle={styles.introduction}>
          <EmptyMedia variant="icon">
            <MessageSquareIcon />
          </EmptyMedia>
          <EmptyTitle role="heading" aria-level={2}>
            {i18n.t("session:taskStartGuide.taskStartGuide")}</EmptyTitle>
          <EmptyDescription>
            {i18n.t("session:taskStartGuide.taskStartGuide2")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
      <div className={sx(styles.actions, styles.footerActions)}>
        <Button variant="outline" onClick={openInformation}>
          {hasInstructions
            ? i18n.t("session:taskStartGuide.taskStartGuide3")
            : i18n.t("session:taskStartGuide.taskStartGuide4")}
        </Button>
      </div>
    </div>
  );
}

const styles = stylex.create({
  shell: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: vars["--aui-space-16"],
    inlineSize: "100%",
    minInlineSize: 0,
  },
  root: {
    gap: vars["--aui-space-16"],
    // Same `padding` shorthand AUI Empty uses, so this replaces it instead of
    // racing `paddingBlockEnd` against it. Bottom is 0: the shell gap owns
    // the space to the footer action.
    padding: `${vars["--aui-space-20"]} ${vars["--aui-space-20"]} 0`,
  },
  introduction: {
    // Cross-axis centering now lives in the `EmptyHeader` shim, so every empty
    // state gets it rather than the surfaces that noticed the medallion drift.
    // AUI constrains the header with `maxInlineSize`, so override that same
    // logical property rather than racing `maxWidth` against it.
    maxInlineSize: "32rem",
  },
  actions: { display: "flex", flexWrap: "wrap", gap: vars["--aui-space-8"] },
  footerActions: {
    inlineSize: "100%",
    maxInlineSize: "32rem",
    justifyContent: "center",
  },
});
