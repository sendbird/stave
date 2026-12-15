import { useId, useState } from "react";
import { i18n, useTranslation } from "@/i18n";
import { chatTypeScaleVars } from "@/components/ai-elements/message-text-scale";
import { TaskDisclosure } from "@/components/session/TaskDisclosure";
import { ArrowUpRight, ListChecks } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { sx } from "@/components/aui/utils/stylex";
import {
  describeAgentRunResult,
  selectAgentRunCard,
  type AgentRunResult,
} from "@/lib/agent-runs/agent-run-status";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { useAppStore } from "@/store/app.store";
import { useTaskAgentRun } from "@/store/agent-runs-store";
import { AgentRunDoneWhen } from "./AgentRunDoneWhen";
import { StageStatusIcon } from "./StageStatusIcon";
import { useAgentRunActions, type AgentRunActions } from "./useAgentRunActions";
import { useNow } from "./useAgentRun";
import { agentRunResultStyles as styles } from "./agent-run-result.styles";
import { agentRunStyles } from "./agent-runs.styles";

export function ResultChecks({ result, panel }: { panel?: boolean; result: Pick<AgentRunResult, "doneWhen" | "staveChecks"> }) {
  useTranslation();
  const [expanded, setExpanded] = useState(false);
  const met: AgentRunResult["doneWhen"] = [];
  const pending: AgentRunResult["doneWhen"] = [];
  for (const line of result.doneWhen) {
    const passed = line.status === "met-reported" || line.status === "met-verified";
    (passed ? met : pending).push(line);
  }
  if (!result.doneWhen.length && !result.staveChecks.length) return null;
  return (
    <div className={sx(styles.group)}>
      <AgentRunDoneWhen lines={pending} staveChecks={result.staveChecks} />
      {met.length > 0 && panel ? (
        <>
          <TaskDisclosure icon={ListChecks} label={i18n.t("agentRuns:agentRunResultCard.metCriteria", { count: met.length })}
            expanded={expanded} onToggle={() => setExpanded(!expanded)} />
          {expanded ? <AgentRunDoneWhen lines={met} /> : null}
        </>
      ) : met.length > 0 ? (
        <details>
          <summary className={sx(styles.disclosure)}>{i18n.t("agentRuns:agentRunResultCard.metCriteria", { count: met.length })}</summary>
          <AgentRunDoneWhen lines={met} />
        </details>
      ) : null}
    </div>
  );
}

function StageSummary({ summary, multiple, panel }: { panel?: boolean; summary: AgentRunResult["summaries"][number]; multiple: boolean }) {
  useTranslation();
  const summaryId = useId();
  const [expanded, setExpanded] = useState(false);
  const fontSize = useAppStore((state) => panel ? undefined : state.settings.messageFontSize);
  const { title, text, reviewVerdict } = summary;
  const verdict = reviewVerdict
    ? i18n.t(reviewVerdict === "passed" ? "agentRuns:agentRunResultCard.reviewPassed" : "agentRuns:agentRunResultCard.reviewChangesRequested")
    : null;
  const showTitle = (panel || multiple) && (!verdict || title !== i18n.t("agentRuns:builtinStages.review"));
  const long = text.length > 180 || text.split("\n").length > 3;
  const action = long ? (
    <Button
      size={panel ? "xs" : "sm"}
      variant="quiet"
      xstyle={styles.summaryAction}
      aria-controls={summaryId}
      aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}
    >
      {i18n.t(expanded ? "agentRuns:agentRunResultCard.collapseSummary" : "agentRuns:agentRunResultCard.fullSummary")}
    </Button>
  ) : null;
  const labels = (
    <>
      {showTitle ? <strong className={sx(panel ? styles.panelTitle : styles.summaryLabel)}>{title}</strong> : null}
      {verdict ? <strong className={sx(panel ? styles.panelTitle : styles.summaryLabel)}>{verdict}</strong> : null}
    </>
  );
  return (
    <div className={sx(styles.summary, panel && styles.panelSummary)} style={fontSize === undefined ? undefined : chatTypeScaleVars(fontSize)}>
      {panel ? <div className={sx(styles.summaryHeader)}><div>{labels}</div>{action}</div> : labels}
      <span id={summaryId} className={sx(styles.summaryText, long && !expanded && styles.preview)}>{text}</span>
      {!panel && action}
    </div>
  );
}

function pluralFiles(count: number) {
  return i18n.t("agentRuns:counts.files", { count });
}

function reviewCoverageText(review: NonNullable<AgentRunResult["independentReview"]>) {
  const reviewed = review.reviewedCommit.slice(0, 12);
  if (review.coverage === "matches") return i18n.t("agentRuns:agentRunResultCard.reviewedFinalCommit", { reviewed });
  if (review.coverage === "unknown") return i18n.t("agentRuns:agentRunResultCard.finalReviewUnknown", { reviewed });
  return review.finalCommit
    ? i18n.t("agentRuns:agentRunResultCard.finalCommitUnreviewed", { reviewed, final: review.finalCommit.slice(0, 12) })
    : i18n.t("agentRuns:agentRunResultCard.finalChangesUnreviewed", { reviewed });
}

/** What a ready run produced: the changes, the pull request, the summary, and what to do next. */
export function AgentRunOutcome(props: { panel?: boolean; result: AgentRunResult; actions?: AgentRunActions }) {
  useTranslation();
  const { result, actions = {}, panel } = props;
  const pullRequest = result.pullRequest && actions.onOpenPullRequest ? (
    <Button size="sm" variant="quiet" xstyle={panel ? styles.panelLink : undefined} onClick={() => actions.onOpenPullRequest!(result.pullRequest!.url)}>
      {i18n.t("agentRuns:agentRunResultCard.openPullRequest", { number: result.pullRequest.number })}<ArrowUpRight aria-hidden />
    </Button>
  ) : result.pullRequest ? <span>{i18n.t("agentRuns:agentRunResultCard.agentRunOutcome")}{result.pullRequest.number}</span> : null;
  return (
    <>
      {panel ? (
        <div className={sx(styles.facts, styles.panelFacts)}>
          <h3 className={sx(agentRunStyles.sectionTitle)}>{i18n.t("agentRuns:agentRunOverview.ariaLabel4")}</h3>
          {pullRequest}
        </div>
      ) : null}
      {result.changes || (!panel && pullRequest) ? (
        <div className={sx(styles.facts, panel && styles.panelFacts)}>
          {result.changes ? (
            <span>
              {pluralFiles(result.changes.files)}{" "}
              <span className={sx(agentRunStyles.added)}>+{result.changes.insertions}</span>{" "}
              <span className={sx(agentRunStyles.removed)}>−{result.changes.deletions}</span>
            </span>
          ) : null}
          {!panel && pullRequest}
        </div>
      ) : null}
      {result.independentReview ? (
        <p className={sx(styles.facts, panel && styles.panelFacts)} data-testid="agent-run-review-coverage">
          {reviewCoverageText(result.independentReview)}
        </p>
      ) : null}
      {result.summaries.map(summary => (
        <StageSummary panel={panel} key={summary.stageId} summary={summary} multiple={result.summaries.length > 1} />
      ))}
    </>
  );
}

/**
 * What an agent run leaves in the conversation once it ended. Ready: Done when
 * with what backs each line, the changes, the summary, and what to do next.
 * Stopped by Stave (a limit, an unavailable task): the reason, with Retry and
 * Take control. Renders nothing while the
 * run is active (the run bar owns its state and actions), for a run the user
 * stopped, for one a later message made history, or for a legacy run
 * (`selectAgentRunCard`).
 */
export function AgentRunResultCardView(props: {
  detail: AgentRunDetail;
  now: number;
  actions?: AgentRunActions;
  /** When the transcript's last message started; a later one makes the card history. */
  lastMessageStartedAt?: string | null;
}) {
  useTranslation();
  const { detail, actions = {} } = props;
  const kind = selectAgentRunCard({ detail, lastMessageStartedAt: props.lastMessageStartedAt });
  if (!kind) return null;
  const result = describeAgentRunResult(detail, props.now);
  const { status } = result;
  const ready = kind === "result";
  const meta = [status.agentName, ready ? result.duration : null].filter(Boolean).join(" · ");
  return (
    <section
      className={sx(styles.card)}
      aria-label={`${status.label}: ${status.agentName}`}
      data-testid={ready ? "agent-run-result" : "agent-run-reason"}
    >
      <div className={sx(styles.header)}>
        <StageStatusIcon tone={status.mark.tone} state={status.mark.state} />
        <p className={sx(styles.headline)}>
          <span className={sx(styles.headlineState)}>{status.label}</span>
          <span className={sx(styles.headlineMeta)}>{` · ${meta}`}</span>
        </p>
      </div>
      {ready ? (
        <>
          <AgentRunOutcome key={detail.agentRun.id} result={result} actions={actions} />
          <ResultChecks result={result} />
        </>
      ) : (
        <>
          {status.reason ? <p className={sx(styles.reason)}>{status.reason}</p> : null}
          <div className={sx(styles.actions)}>
            {actions.onRetry ? (
              <Button size="xs" variant="secondary" disabled={actions.busy} onClick={actions.onRetry}>
                {i18n.t("agentRuns:agentRunResultCard.agentRunResultCardView2")}</Button>
            ) : null}
            {actions.onTakeControl ? (
              <Button size="xs" variant="quiet" disabled={actions.busy} onClick={actions.onTakeControl}>
                {i18n.t("agentRuns:agentRunResultCard.agentRunResultCardView3")}</Button>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

/** The card for the scoped task, at the end of its conversation. */
export function AgentRunResultCard(props: { taskId: string }) {
  useTranslation();
  const workspaceId = useAppStore((state) => state.activeWorkspaceId);
  const detail = useTaskAgentRun(workspaceId, props.taskId);
  const lastStartedAt = useAppStore((state) => {
    const messages = state.messagesByTask[props.taskId];
    return messages?.[messages.length - 1]?.startedAt ?? null;
  });
  const actions = useAgentRunActions(detail);
  // An ended run's card shows a fixed duration: no clock.
  const now = useNow(false);
  if (!detail) return null;
  return <AgentRunResultCardView detail={detail} now={now} actions={actions} lastMessageStartedAt={lastStartedAt} />;
}
