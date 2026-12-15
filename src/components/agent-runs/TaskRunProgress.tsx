import { useState, type ReactNode } from "react";
import { TaskDisclosure } from "@/components/session/TaskDisclosure";
import { ChevronRight, ListTree } from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { disclosureChevron } from "@/components/aui/recipes/disclosure-chevron";
import { Button } from "@/components/aui/components/Button";
import { Meter } from "@/components/aui/components/Meter";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import type { AgentRunStageRow } from "@/lib/agent-runs/agent-run-view";
import type { DoneWhenStatus } from "@/lib/agent-runs/agent-run-status";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { latestStageRecord } from "@/lib/agent-runs/domain";
import { agentRunStyles as runStyles } from "./agent-runs.styles";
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
  return (
    <div className={sx(styles.row)}>
      <div className={sx(styles.track)}>
        <StageTrack rows={props.rows} paused={props.paused} size="md" showPercent={false}
          tone={props.stopped ? "attention" : undefined} />
      </div>
      <Button variant="quiet" size="xs" iconOnly aria-expanded={props.expanded}
        aria-label={t("taskPanel.stageList")} onClick={props.onToggle}>
        <ChevronRight aria-hidden className={sx(disclosureChevron.base, props.expanded && disclosureChevron.openQuarter)} />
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
  return (
    <>
      <div className={sx(styles.row)}>
        <div className={sx(styles.track)}>
          <span className={sx(styles.label)}>{label}</span>
          <Meter label={label} value={met} max={total} size="sm" tone={unmet ? "warning" : "neutral"} showLabel={false} hideValue />
        </div>
        <Button variant="quiet" size="xs" iconOnly aria-expanded={expanded}
          aria-label={t("taskPanel.criteriaList")} onClick={() => setExpanded(!expanded)}>
          <ChevronRight aria-hidden className={sx(disclosureChevron.base, expanded && disclosureChevron.openQuarter)} />
        </Button>
      </div>
      {expanded ? props.children : null}
    </>
  );
}

const styles = stylex.create({
  row: { display: "flex", gap: vars["--aui-space-8"], alignItems: "center", minWidth: 0 },
  track: { flex: "1 1 0", minWidth: 0, display: "grid", gap: vars["--aui-space-4"], gridTemplateColumns: "minmax(0, 1fr)" },
  label: { fontSize: vars["--aui-font-size-body"], color: vars["--aui-color-text-muted"], overflowWrap: "anywhere" },
});

/** The agent's routine and accounting stay available without pushing the result down. */
export function TaskRunDetails({ children, required }: { children: ReactNode; required?: boolean }) {
  const { t } = useTranslation("session");
  const [expanded, setExpanded] = useState(false);
  if (required) return children;
  return (
    <>
      <TaskDisclosure icon={ListTree} label={t("taskPanel.runDetails")} expanded={expanded}
        onToggle={() => setExpanded(!expanded)} />
      {expanded ? children : null}
    </>
  );
}

/** Only the latest attempt of each stage speaks for the current run. */
export function TaskRunDecisions({ detail }: { detail: AgentRunDetail }) {
  const { t } = useTranslation("agentRuns");
  const decisions = new Map<string, Set<string>>();
  for (const stage of detail.agentRun.workflow.stages) {
    const report = latestStageRecord(detail.stages, stage.id)?.report;
    if (report?.outcome !== "complete") continue;
    for (const item of report.decisions) {
      const reasons = decisions.get(item.decision) ?? new Set<string>();
      reasons.add(item.reason);
      decisions.set(item.decision, reasons);
    }
  }
  if (!decisions.size) return null;
  return (
    <section className={sx(runStyles.section, runStyles.sectionRule)}>
      <h3 className={sx(runStyles.sectionTitle)}>{t("stageCard.stageCard10")}</h3>
      <ul className={sx(runStyles.itemList)}>
        {Array.from(decisions, ([decision, reasons]) => (
          <li key={decision} className={sx(runStyles.checkText)}>
            <div className={sx(runStyles.decisionText)}>{decision}</div>
            {Array.from(reasons, reason => <div key={reason} className={sx(runStyles.decisionReason)}>{reason}</div>)}
          </li>
        ))}
      </ul>
    </section>
  );
}
