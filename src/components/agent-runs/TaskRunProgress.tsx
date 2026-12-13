import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { Button } from "@/components/aui/components/Button";
import { Meter } from "@/components/aui/components/Meter";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import type { AgentRunStageRow } from "@/lib/agent-runs/agent-run-view";
import type { DoneWhenStatus } from "@/lib/agent-runs/agent-run-status";
import { StageTrack } from "./StageTrack";

/** A stage count is a position in the plan, never an estimate of work remaining. */
export function TaskStageProgress(props: {
  rows: readonly AgentRunStageRow[];
  paused: boolean;
  stopped: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation("session");
  const Mark = props.expanded ? ChevronDown : ChevronRight;
  return (
    <div className={sx(styles.row)}>
      <div className={sx(styles.track)}>
        <StageTrack rows={props.rows} paused={props.paused} size="md" showPercent={false}
          tone={props.stopped ? "attention" : undefined} />
      </div>
      <Button variant="quiet" size="xs" iconOnly aria-expanded={props.expanded}
        aria-label={t("taskPanel.stageList")} onClick={props.onToggle}>
        <Mark aria-hidden />
      </Button>
    </div>
  );
}

/** Keep the original checks and their verification sources available on demand. */
export function TaskCriteria(props: {
  lines: readonly { status: DoneWhenStatus | "met" }[];
  children: ReactNode;
  compact?: boolean;
}) {
  const { t } = useTranslation("session");
  const [expanded, setExpanded] = useState(false);
  const total = props.lines.length;
  if (!props.compact || total < 4) return props.children;
  const unmet = props.lines.filter((line) => line.status === "unmet").length;
  const unverified = props.lines.filter((line) => line.status === "unverified").length;
  const met = total - unmet - unverified;
  const label = t("taskPanel.criteria", { met, unmet, unverified });
  const Mark = expanded ? ChevronDown : ChevronRight;
  return (
    <>
      <div className={sx(styles.row)}>
        <div className={sx(styles.track)}>
          <span className={sx(styles.label)}>{label}</span>
          <Meter label={label} value={met} max={total} size="sm" tone={unmet ? "warning" : "neutral"} showLabel={false} hideValue />
        </div>
        <Button variant="quiet" size="xs" iconOnly aria-expanded={expanded}
          aria-label={t("taskPanel.criteriaList")} onClick={() => setExpanded(!expanded)}>
          <Mark aria-hidden />
        </Button>
      </div>
      {expanded ? props.children : null}
    </>
  );
}

const styles = stylex.create({
  row: { display: "flex", gap: vars["--aui-space-8"], alignItems: "center", minWidth: 0 },
  track: { flex: "1 1 0", minWidth: 0, display: "grid", gap: vars["--aui-space-4"], gridTemplateColumns: "minmax(0, 1fr)" },
  label: { fontSize: vars["--aui-font-size-caption"], color: vars["--aui-color-text-muted"], overflowWrap: "anywhere" },
});
