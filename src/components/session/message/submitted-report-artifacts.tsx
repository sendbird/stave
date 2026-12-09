import { useMemo } from "react";
import * as stylex from "@stylexjs/stylex";
import { useTranslation } from "@/i18n";
import { sx, type StyleXValue } from "@/components/aui/utils/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { ReportArtifactLink } from "@/components/agent-runs/ReportArtifactLink";
import { submittedArtifactsForTurn } from "@/lib/agent-runs/answer-submissions";
import { useTaskAgentRun } from "@/store/agent-runs-store";
import { useAppStore } from "@/store/app.store";

const styles = stylex.create({
  group: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: vars["--aui-space-8"],
  },
  missing: {
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    color: vars["--aui-color-text-muted"],
  },
});

/**
 * Opens the saved pages this answer's accepted stage report submitted, in the
 * same viewer as the run report, even after later reports add more pages.
 */
export function SubmittedReportArtifacts(props: {
  taskId: string;
  turnId: string | undefined;
  inlineRenderIds: ReadonlySet<string>;
  xstyle?: StyleXValue;
}) {
  const { t } = useTranslation(["session"]);
  const workspaceId = useAppStore((state) => state.activeWorkspaceId);
  const detail = useTaskAgentRun(workspaceId, props.taskId);
  const { links, missing } = useMemo(
    () => submittedArtifactsForTurn({ detail, turnId: props.turnId, inlineRenderIds: props.inlineRenderIds }),
    [detail, props.turnId, props.inlineRenderIds],
  );
  if (links.length === 0 && missing === 0) return null;
  return (
    <div
      role="group"
      aria-label={t("session:submittedArtifacts.groupLabel")}
      className={sx(styles.group, props.xstyle)}
      data-testid="submitted-report-artifacts"
    >
      {links.map((link) => (
        <ReportArtifactLink key={link.url} link={link}>
          {t("session:submittedArtifacts.open", { label: link.label })}
        </ReportArtifactLink>
      ))}
      {missing > 0 ? <span className={sx(styles.missing)}>{t("session:submittedArtifacts.missing", { count: missing })}</span> : null}
    </div>
  );
}
