import { useVisibleClock } from "../use-visible-clock";
import * as stylex from "@stylexjs/stylex";
import { Brain, CirclePause, History } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { InlineDisclosureIcon } from "@/components/aui/components/inline-disclosure-icon";
import { controlHeights, controlIconSizes } from "@/components/aui/recipes/control-metrics";
import { agentSurface } from "@/components/aui/recipes/agent-surface";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { inlineDisclosure } from "@/components/aui/recipes/inline-disclosure";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { textShimmer } from "@/components/aui/recipes/text-shimmer";
import { TraceActivityIcon } from "./TraceActivityIcon";
import type { TraceSignal } from "./trace-activity";
import { useTranslation } from "@/i18n";
import { formatDuration, formatNumber } from "@/i18n/format";
import type { ChatMessage } from "@/types/chat";
import { getTraceElapsedMs } from "./assistant-trace-folding";

/**
 * The chain-of-thought header: the activity mark and the current activity
 * while the turn runs, a Brain mark and a one-line work summary once it ends.
 * Agents retry failed tool calls routinely, so a tool failure does not change
 * the header; it stays marked on its own row inside the history.
 */
export function AssistantTraceHeader({
  approvalPending, activity, isRunning, waiting, runFailed, history, timing,
}: {
  approvalPending?: boolean;
  activity: TraceSignal | null;
  waiting?: string;
  isRunning: boolean;
  runFailed: boolean;
  history?: { id: string; open: boolean; toggle: () => void; stepCount: number };
  timing: Pick<ChatMessage, "startedAt" | "completedAt">;
}) {
  const { t } = useTranslation(["session", "ui"]);
  const elapsed = useElapsed(timing, isRunning);
  const glyph = isRunning
    ? waiting
      ? <CirclePause className={sx(styles.waiting)} aria-hidden size={controlIconSizes.md} />
      : <TraceActivityIcon kind={activity?.kind} />
    : <Brain aria-hidden size={controlIconSizes.md} />;
  const label = isRunning
    ? waiting ?? activity?.label ?? t("ui:thinking.thinking")
    : runFailed
      ? t("session:assistantTrace.completionLabel")
      : elapsed !== undefined
        ? t("session:assistantTrace.workedFor", { time: formatDuration(elapsed) })
        : t("session:assistantTrace.finished");
  const steps = history && history.stepCount > 0
    ? t("session:assistantTrace.foldedSteps", { count: history.stepCount, steps: formatNumber(history.stepCount) })
    : null;
  if (approvalPending && !history) return null;
  const live = isRunning && !waiting && !approvalPending && !runFailed;
  const actionClass = sx(textShimmer.sweep, textShimmer.foregroundTone);
  const labelContent = live
    ? activity
      ? activity.parts.map((part, index) => (
          <span key={index} className={part.kind === "action" ? actionClass : sx(styles.detail)}>
            {part.text}
          </span>
        ))
      : <span className={actionClass}>{label}</span>
    : approvalPending ? (steps ?? t("session:taskPanel.activity")) : label;
  const content = (
    <>
      <InlineDisclosureIcon disclosure={Boolean(history)} open={history?.open ?? false}>
        {approvalPending ? <History aria-hidden size={controlIconSizes.md} /> : glyph}
      </InlineDisclosureIcon>
      <span
        className={sx(styles.label)}
        title={approvalPending ? undefined : label}
        data-trace-streaming-part={isRunning ? "activity" : undefined}
        data-trace-streaming-label={isRunning ? "" : undefined}
      >
        {labelContent}
      </span>
      {steps && !isRunning && !approvalPending ? <span className={sx(styles.meta)}>{steps}</span> : null}
    </>
  );
  if (!history) {
    // The trigger's box without its affordance: the glyph and label do not
    // move when the first steps fold and this header becomes a button.
    return <div className={sx(agentSurface.row, controlHeights.sm, styles.header, styles.static)} data-trace-anchor="header">{content}</div>;
  }
  return (
    <Button
      layout="host"
      type="button"
      className="atelier-inline-disclosure-trigger"
      xstyle={[inlineDisclosure.trigger, controlHeights.sm, focusRing.ringInset, styles.header]}
      aria-controls={history.id}
      aria-expanded={history.open}
      onClick={history.toggle}
      data-trace-anchor="header"
    >
      {content}
    </Button>
  );
}

function useElapsed(timing: Pick<ChatMessage, "startedAt" | "completedAt">, isRunning: boolean) {
  const ticking = isRunning && Boolean(timing.startedAt) && !timing.completedAt;
  const nowMs = useVisibleClock(ticking ? timing.startedAt ?? null : null);
  return getTraceElapsedMs(timing, ticking ? nowMs : undefined);
}

const styles = stylex.create({
  waiting: { color: vars["--aui-color-warning-text"] },
  header: {
    color: vars["--aui-color-text"],
    flexWrap: "nowrap",
    fontSize: `max(0.9375em, ${vars["--aui-font-size-body"]})`,
    minWidth: 0,
  },
  static: {
    alignItems: "center",
    display: "flex",
    gap: vars["--aui-space-8"],
  },
  label: {
    fontWeight: vars["--aui-font-weight-medium"],
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  detail: {
    color: `color-mix(in oklab, ${vars["--aui-color-text-muted"]} 80%, ${vars["--aui-color-text-subtle"]})`,
  },
  meta: {
    color: vars["--aui-color-text-muted"],
    fontSize: `max(0.9em, ${vars["--aui-font-size-body"]})`,
    fontVariantNumeric: "tabular-nums",
    marginInlineStart: "auto",
    whiteSpace: "nowrap",
  },
});
