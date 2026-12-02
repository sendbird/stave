import { i18n, useTranslation } from "@/i18n";
import { ArrowUpRight } from "lucide-react";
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
export function AgentRunOutcome(props: { result: AgentRunResult; actions?: AgentRunActions }) {
  useTranslation();
  const { result, actions = {} } = props;
  return (
    <>
      {result.changes || result.pullRequest ? (
        <p className={sx(styles.facts)}>
          {result.changes ? (
            <span>
              {pluralFiles(result.changes.files)}{" "}
              <span className={sx(agentRunStyles.added)}>+{result.changes.insertions}</span>{" "}
              <span className={sx(agentRunStyles.removed)}>−{result.changes.deletions}</span>
            </span>
          ) : null}
          {result.pullRequest ? <span>{i18n.t("agentRuns:agentRunResultCard.agentRunOutcome")}{result.pullRequest.number}</span> : null}
        </p>
      ) : null}
      {result.independentReview ? (
        <p className={sx(styles.facts)} data-testid="agent-run-review-coverage">
          {reviewCoverageText(result.independentReview)}
        </p>
      ) : null}
      {result.summaries.map(({ stageId, title, text, reviewVerdict }) => (
        <p key={stageId} className={sx(styles.summary)}>
          {result.summaries.length > 1 ? <><strong>{title}</strong><br /></> : null}
          {reviewVerdict ? (
            <><span className={sx(styles.headlineMeta)}>{i18n.t(reviewVerdict === "passed"
              ? "agentRuns:agentRunResultCard.reviewPassed"
              : "agentRuns:agentRunResultCard.reviewChangesRequested")}</span><br /></>
          ) : null}
          {text}
        </p>
      ))}
      {result.pullRequest && actions.onOpenPullRequest ? (
        <div className={sx(styles.actions)}>
          <Button size="xs" variant="secondary" onClick={() => actions.onOpenPullRequest!(result.pullRequest!.url)}>
            {i18n.t("agentRuns:agentRunResultCard.agentRunOutcome3")}<ArrowUpRight aria-hidden />
          </Button>
        </div>
      ) : null}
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
          <AgentRunOutcome result={result} actions={actions} />
          <div className={sx(styles.group)}>
            <p className={sx(agentRunStyles.groupLabel)}>{i18n.t("agentRuns:agentRunResultCard.agentRunResultCardView")}</p>
            <AgentRunDoneWhen lines={result.doneWhen} staveChecks={result.staveChecks} />
          </div>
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
