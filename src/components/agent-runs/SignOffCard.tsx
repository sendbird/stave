import { i18n, useTranslation } from "@/i18n";
import { useId, useMemo, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { Hand } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { IconTile, iconTileGlyphSizes } from "@/components/aui/components/IconTile";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { describeUsageShort } from "@/lib/agent-runs/usage";
import { sx } from "@/components/aui/utils/stylex";
import { PromptTextarea } from "@/components/ai-elements/PromptTextarea";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { currentStageRecord, AGENT_RUN_LIMITS } from "@/lib/agent-runs/domain";
import {
  describeSignOffAction,
  describeTurnsUsed,
  projectAgentRunStages,
  summarizePreviousStage,
} from "@/lib/agent-runs/agent-run-view";

export { describeSignOffAction, summarizePreviousStage };
import type { WorkflowStage } from "@/lib/workflows/schema";
import { agentRunStageKey, useAgentRunFailure, useAgentRunsStore } from "@/store/agent-runs-store";
import { stageToReview } from "@/lib/review/review-stage";
import { useTaskReviewModeStore } from "@/store/task-review-mode-store";
import { useScopedTaskAgentRun } from "./useAgentRun";
import { agentRunStyles } from "./agent-runs.styles";

/** The card's title: the decision, asked plainly. */
export function describeSignOffQuestion(stage: WorkflowStage): string {
  if (stage.kind === "ai") return i18n.t("agentRuns:signOffCard.describeSignOffQuestion", { value1: stage.title });
  switch (stage.action.type) {
    case "open-draft-pr":
      return i18n.t("agentRuns:signOffCard.describeSignOffQuestion2");
    case "watch-checks":
      return i18n.t("agentRuns:signOffCard.describeSignOffQuestion3");
    case "mark-pr-ready":
      return i18n.t("agentRuns:signOffCard.describeSignOffQuestion4");
    case "run-script":
      return i18n.t("agentRuns:signOffCard.describeSignOffQuestion5", { value1: stage.action.scriptId });
  }
}

/**
 * A sign-off: the agent run waits for the user before the next stage. It sits
 * where tool approvals sit, one card at a time, and says what the last stage
 * produced before asking.
 */
export function SignOffCard(props: {
  detail: AgentRunDetail;
  onSignOff: () => void;
  onAskForChanges: (feedback: string) => void;
  onReviewChanges: () => void;
  busy?: boolean;
  failure?: string | null;
}) {
  useTranslation();
  const { detail } = props;
  const [asking, setAsking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const feedbackId = useId();
  const titleId = useId();
  const rows = useMemo(() => projectAgentRunStages(detail, new Date()), [detail, i18n.language]);
  const current = rows[detail.agentRun.currentStageIndex]!;
  const previous = rows[detail.agentRun.currentStageIndex - 1];
  const summary = summarizePreviousStage(previous);
  const canAskForChanges = rows
    .slice(0, detail.agentRun.currentStageIndex)
    .some((row) => row.stage.kind === "ai");
  const previousReport = previous?.record?.report;
  const turns = describeTurnsUsed(detail.agentRun);
  const spent = describeUsageShort(detail.usage);
  return (
    <section
      className={sx(styles.card)}
      aria-labelledby={titleId}
      data-testid="agent-run-sign-off"
    >
      <div className={sx(styles.header)}>
        <IconTile size="xs" tone="warning" xstyle={styles.tile}>
          <Hand size={iconTileGlyphSizes.xs} />
        </IconTile>
        <div className={sx(styles.body)}>
          <div className={sx(styles.titleRow)}>
            <p id={titleId} className={sx(styles.title)}>
              {describeSignOffQuestion(current.stage)}
            </p>
            <span className={sx(styles.position)} title={i18n.t("agentRuns:signOffCard.title")}>{i18n.t("agentRuns:signOffCard.sentence7", { value1: current.index + 1, value2: rows.length, value3: turns, value4: spent ? ` · ${spent}` : "" })}</span>
          </div>
          {summary ? <p className={sx(styles.summary)}>{summary}</p> : null}
          {previousReport?.outcome === "complete" ? (
            <p className={sx(styles.report)}>{previousReport.summary}</p>
          ) : null}
        </div>
      </div>
      {asking ? (
        <form
          className={sx(styles.form)}
          onSubmit={(event) => {
            event.preventDefault();
            if (feedback.trim()) props.onAskForChanges(feedback.trim());
          }}
        >
          <label htmlFor={feedbackId} className={sx(styles.formLabel)}>
            {i18n.t("agentRuns:signOffCard.signOffCard3")}</label>
          <PromptTextarea controlOnly
            id={feedbackId}
            value={feedback}
            maxLength={AGENT_RUN_LIMITS.maxFeedbackChars}
            onChange={(event) => setFeedback(event.target.value)}
            rows={3}
            autoFocus
          />
          <div className={sx(styles.formActions)}>
            <Button type="submit" size="sm" disabled={props.busy || !feedback.trim()}>
              {i18n.t("agentRuns:signOffCard.signOffCard4")}</Button>
            <Button type="button" size="sm" variant="quiet" onClick={() => setAsking(false)}>
              {i18n.t("agentRuns:signOffCard.signOffCard5")}</Button>
          </div>
        </form>
      ) : (
        <div className={sx(styles.actions)}>
          <Button size="sm" onClick={props.onSignOff} disabled={props.busy} loading={props.busy}>
            {describeSignOffAction(current.stage)}
          </Button>
          <Button size="sm" variant="outlined" onClick={props.onReviewChanges}>
            {i18n.t("agentRuns:signOffCard.signOffCard6")}</Button>
          {canAskForChanges ? (
            <Button size="sm" variant="quiet" onClick={() => setAsking(true)} disabled={props.busy}>
              {i18n.t("agentRuns:signOffCard.signOffCard7")}</Button>
          ) : null}
        </div>
      )}
      {props.failure ? (
        <p className={sx(agentRunStyles.error, styles.indented)} role="alert">
          {props.failure}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The sign-off card for the scoped task's agent run, in the composer's approval
 * slot. Renders nothing unless the current stage waits for the user.
 */
export function AgentRunSignOffSlot() {
  useTranslation();
  const { taskId, detail } = useScopedTaskAgentRun();
  const runCommand = useAgentRunsStore((state) => state.runCommand);
  const agentRunId = detail?.agentRun.id ?? "";
  const busy = useAgentRunsStore((state) => Boolean(state.pendingByAgentRun[agentRunId]));
  const record = detail && detail.agentRun.state === "running" ? currentStageRecord(detail) : null;
  const failure = useAgentRunFailure(agentRunId, record ? agentRunStageKey(record) : null);
  if (!detail || !record || record.status !== "awaiting-sign-off") return null;
  const identity = { agentRunId, stageId: record.stageId, attempt: record.attempt };
  return (
    <SignOffCard
      detail={detail}
      busy={busy}
      failure={failure}
      onSignOff={() => void runCommand("signOff", identity)}
      onAskForChanges={(feedback) => void runCommand("requestChanges", { ...identity, feedback })}
      onReviewChanges={() => {
        // Review on the stage this sign-off is about (D13): the latest stage that ran.
        const stage = stageToReview(detail);
        useTaskReviewModeStore.getState().openReview(taskId, stage ? { kind: "stage", ...stage } : undefined);
      }}
    />
  );
}

/*
 * The same card the composer gives tool approvals — canvas fill, one hairline,
 * raised — so the two read as one kind of thing. The edge leans toward the
 * accent: a sign-off is a planned checkpoint, not a permission warning.
 */
const INDENT = `calc(24px + ${vars["--aui-space-8"]})`;

const styles = stylex.create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-8"],
    marginBottom: vars["--aui-space-12"],
    padding: "0.625rem",
    borderWidth: vars["--aui-border-width-hairline"],
    borderStyle: "solid",
    borderColor: `color-mix(in oklab, ${vars["--aui-color-accent"]} 40%, ${vars["--aui-color-border"]})`,
    borderRadius: vars["--aui-radius-panel"],
    backgroundColor: vars["--aui-color-canvas"],
    boxShadow: vars["--aui-elevation-raised"],
    color: vars["--aui-color-text"],
  },
  header: { display: "flex", alignItems: "flex-start", gap: vars["--aui-space-8"], minWidth: 0 },
  tile: { flex: "0 0 auto", blockSize: vars["--aui-line-height-control"], inlineSize: vars["--aui-line-height-control"] },
  body: { display: "flex", flexDirection: "column", gap: vars["--aui-space-2"], flex: "1 1 auto", minWidth: 0 },
  // The position wraps under the question when the card is narrow.
  titleRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    columnGap: vars["--aui-space-8"],
    rowGap: 0,
    minHeight: 24,
    minWidth: 0,
  },
  title: {
    flex: "1 1 auto",
    margin: 0,
    minWidth: 0,
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-control"],
    fontWeight: vars["--aui-font-weight-medium"],
  },
  position: {
    flex: "0 0 auto",
    marginInlineStart: "auto",
    whiteSpace: "nowrap",
    fontSize: vars["--aui-font-size-caption"],
    color: vars["--aui-color-text-muted"],
    fontVariantNumeric: "tabular-nums",
  },
  summary: {
    margin: 0,
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
    color: vars["--aui-color-text-muted"],
    fontVariantNumeric: "tabular-nums",
  },
  report: {
    margin: 0,
    fontSize: vars["--aui-font-size-section"],
    lineHeight: vars["--aui-line-height-normal"],
    color: vars["--aui-color-text"],
    overflowWrap: "anywhere",
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.375rem",
    paddingInlineStart: INDENT,
  },
  formActions: { display: "flex", alignItems: "center", gap: "0.375rem" },
  form: { display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], paddingInlineStart: INDENT },
  formLabel: { fontSize: vars["--aui-font-size-row"], color: vars["--aui-color-text-muted"] },
  indented: { paddingInlineStart: INDENT },
});
