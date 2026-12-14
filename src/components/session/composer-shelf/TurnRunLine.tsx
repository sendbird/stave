import { i18n, useTranslation } from "@/i18n";
import { memo, useMemo } from "react";
import { Button } from "@/components/aui/components/Button";
import { TextShimmer } from "@/components/aui/components/TextShimmer";
import { sx } from "@/components/aui/utils/stylex";
import { usePrefersReducedMotion } from "@/components/agent-runs/useAgentRun";
import {
  TurnRestMark,
  useTurnClock,
  type TurnActivitySurfaceProps,
} from "@/components/session/TurnActivity";
import {
  buildTurnActivityItems,
  countTurnActivityItems,
  formatTurnActivityCountsLabel,
  mergeTurnActivityCounts,
  resolveTurnActivityFeaturedItem,
  resolveTurnActivityRunKind,
  resolveTurnActivityRestMark,
} from "@/components/session/turn-activity.utils";
import { AgentRunMark } from "@/components/system/AgentRunMark";
import { useScopedTaskId } from "@/components/session/task-scope-context";
import { useAppStore } from "@/store/app.store";
import { selectLatestTurnThought } from "./turn-thought";
import {
  formatProviderTurnElapsedDuration,
  formatProviderTurnIdleDuration,
} from "@/lib/providers/turn-status";
import { summarizeWorkGraph } from "@/lib/work-graph/work-graph-tree";
import { describeRunWaitLabel, resolveTurnWaitTarget } from "@/lib/bridge/run-progress";
import {
  describeTurnRunLabel,
  resolveTurnRunHeadline,
  resolveTurnRunState,
} from "./composer-shelf.utils";
import { shelfStyles as styles } from "./composer-shelf.styles";
import {
  SHELF_RUN_STATE_INK,
  ShelfRunLine,
  ShelfRunText,
  type ShelfRunDetailToggle,
  type ShelfRunPanelButton,
} from "./ShelfRunLine";

const NO_TODOS: TurnActivitySurfaceProps["todos"] = [];

/**
 * The run line for a plain turn: `Working · Edit file · ChatInput.tsx`,
 * elapsed time, Stop, and the way to the details. Stalled, steering, a
 * provider retry and a failure are tones of this one line.
 *
 * The plan is not on it: the shelf gives the plan its own row, which names the
 * step and the count once. The line says what the turn is doing right now,
 * from the same throttled rows the list draws, minus the to-dos.
 */
export const TurnRunLine = memo(function TurnRunLine(props: {
  surface: TurnActivitySurfaceProps;
  steering: boolean;
  panel: ShelfRunPanelButton | null;
  detail: ShelfRunDetailToggle | null;
  onStop?: () => void;
}) {
  useTranslation();
  const { surface } = props;
  const activity = surface.activity;
  const completedAt = activity?.completedAt ?? null;
  const pendingInteraction = activity?.pendingInteraction ?? null;
  const turnError = activity?.turnError ?? null;
  const turnErrorRecoverable = activity?.turnErrorRecoverable ?? false;
  const now = useTurnClock(completedAt == null ? surface.activeTurnId : null);
  const taskId = useScopedTaskId();
  // A string, so the selector stays stable between provider flushes.
  const latestThought = useAppStore((state) =>
    selectLatestTurnThought(state.messagesByTask[taskId]),
  );
  const reducedMotion = usePrefersReducedMotion();
  const isStalled =
    activity?.stalledAt != null &&
    completedAt == null &&
    pendingInteraction == null;
  const retrying = activity?.activityEvidence?.retrying;
  const stallWarning = activity?.stallWarning;
  const hasActivity = activity != null;
  const turnStartedAt = activity?.startedAt ?? null;
  // Built from primitives: the snapshot gets a fresh identity on every
  // provider flush, and the rows are what the list draws a moment later.
  const items = useMemo(
    () =>
      buildTurnActivityItems({
        activity: hasActivity
          ? {
              stallWarning,
              completedAt: completedAt ?? undefined,
              pendingInteraction,
              turnError: turnError ?? undefined,
              turnErrorRecoverable,
            }
          : null,
        retrying,
        idleLabel: null,
        isStalled,
        todos: NO_TODOS,
        workItems: surface.workItems,
        turnStartedAt,
        hasPendingInteractionCard: surface.hasPendingInteractionCard,
      }),
    [
      completedAt,
      hasActivity,
      isStalled,
      pendingInteraction,
      surface.hasPendingInteractionCard,
      surface.workItems,
      turnError,
      turnErrorRecoverable,
      turnStartedAt,
      retrying,
      stallWarning,
      i18n.language,
    ],
  );
  const graphSummary = useMemo(
    () => (surface.workGraph ? summarizeWorkGraph(surface.workGraph) : null),
    [surface.workGraph],
  );
  const counts = useMemo(
    () => mergeTurnActivityCounts(countTurnActivityItems(items), graphSummary),
    [graphSummary, items],
  );
  const featured = useMemo(
    () => resolveTurnActivityFeaturedItem(items),
    [items],
  );

  const tone = resolveTurnRunState({
    pendingInteraction,
    isStalled,
    steering: props.steering,
    turnError,
    turnErrorRecoverable,
    retrying,
    completed: completedAt != null,
    replayOutcome: surface.replayOutcome,
  });
  const runKind = resolveTurnActivityRunKind({
    activity,
    isStalled,
    workItems: surface.workItems,
  });
  // A main loop blocked on its helpers says so instead of "Working".
  const label =
    activity?.admission?.state === "queued"
      ? i18n.t("bridge:taskActivity.waitingSlot", { count: activity.admission.ahead })
      : runKind === "waiting" && tone === "active" && activity
      ? describeRunWaitLabel(resolveTurnWaitTarget(activity))
      : describeTurnRunLabel(tone, pendingInteraction);
  const headline = resolveTurnRunHeadline({
    tone,
    pendingInteraction,
    hasPendingInteractionCard: Boolean(surface.hasPendingInteractionCard),
    turnError,
    idleLabel: isStalled
      ? formatProviderTurnIdleDuration({ activity, now })
      : null,
    featured,
    countsHeadline:
      counts.hasGraphSubagentCounts && counts.subagentRunningCount >= 2
        ? formatTurnActivityCountsLabel(counts)
        : null,
  });
  const elapsed = formatProviderTurnElapsedDuration({
    activity,
    now: completedAt ?? now,
  });
  const restMark = resolveTurnActivityRestMark({
    replayOutcome: surface.replayOutcome,
    activity,
  });
  const words = [label, headline.text, headline.detail].filter(Boolean).join(" · ");
  // Only while the agent is working on its own: a pending question or a
  // stall already says what the line needs to say.
  const thought = tone === "active" && completedAt == null ? latestThought : null;

  return (
    <>
      <ShelfRunLine
        testId="composer-shelf-run"
        dataState={tone}
        ariaLabel={i18n.t("composer:turnRunLine.ariaLabel")}
        // The task's state changes are spoken once, by `TaskStatusAnnouncer`;
        // a second live region here would repeat them.
        mark={
          <span
            data-testid="turn-activity-loader"
            data-rest-mark={restMark ?? undefined}
            className={sx(styles.markSlot)}
          >
            {restMark ? (
              <TurnRestMark outcome={restMark} />
            ) : (
              <AgentRunMark
                kind={runKind}
                providerId={activity?.providerId}
                cadence="reduced"
                paused={tone !== "active" && tone !== "steering"}
                size="sm"
              />
            )}
          </span>
        }
        text={
          <ShelfRunText
            label={label}
            tone={SHELF_RUN_STATE_INK[tone]}
            title={words}
            parts={[
              headline.text ? (
                <span key="headline" className={sx(styles.strong)}>
                  {headline.live ? (
                    <TextShimmer active={!reducedMotion}>
                      {headline.text}
                    </TextShimmer>
                  ) : (
                    headline.text
                  )}
                </span>
              ) : null,
              headline.detail,
            ]}
          />
        }
        meta={
          elapsed ? (
            <span title={i18n.t("composer:turnRunLine.title", { value1: elapsed })}>
              <span className={sx(styles.visuallyHidden)}>{i18n.t("composer:turnRunLine.meta")}</span>
              {elapsed}
            </span>
          ) : null
        }
        actions={
          props.onStop && completedAt == null ? (
            <Button
              variant="quiet"
              size="xs"
              onClick={props.onStop}
              xstyle={styles.quiet}
            >
              {i18n.t("composer:turnRunLine.actions")}</Button>
          ) : null
        }
        panel={props.panel}
        detail={props.detail}
      />
      {thought ? (
        <p className={sx(styles.thought)} data-testid="composer-shelf-thought" title={thought}>
          {thought}
        </p>
      ) : null}
    </>
  );
});
