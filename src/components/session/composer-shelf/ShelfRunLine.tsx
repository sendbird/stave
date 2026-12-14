import { AgentLine } from "@/components/aui/components/AgentSummary";
import { i18n, useTranslation } from "@/i18n";
import type { ReactNode } from "react";
import {
  ChevronDown,
  ChevronUp,
  PanelRightOpen,
  PictureInPicture2,
} from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { sx, type StyleXValue } from "@/components/aui/utils/stylex";
import type {
  ShelfRunState,
  ShelfSegment,
  ShelfTodoProgress,
  ShelfTurnAlert,
} from "./composer-shelf.utils";
import { shelfStyles as styles } from "./composer-shelf.styles";
import type { Tone } from "@/components/aui/utils/tone";

export type ShelfLabelTone = Extract<Tone, "neutral" | "warning" | "danger" | "accent">;

const LABEL_TONES: Record<ShelfLabelTone, StyleXValue | null> = {
  neutral: null,
  warning: styles.labelWaiting,
  danger: styles.labelDanger,
  accent: styles.labelAccent,
};

/** The ink each turn state writes its label in. */
export const SHELF_RUN_STATE_INK: Record<ShelfRunState, ShelfLabelTone> = {
  active: "neutral",
  waiting: "warning",
  steering: "accent",
  stalled: "warning",
  retrying: "warning",
  failed: "danger",
  done: "neutral",
  stopped: "neutral",
};

/**
 * `Stalled · No updates for 2m · Esc stops it…` as parts for a run's line,
 * written as the turn's own line writes them: the label in the tone's ink, the
 * headline plain, the hint muted.
 */
export function shelfTurnAlertParts(alert: ShelfTurnAlert): ReactNode[] {
  return [
    <span
      key="label"
      data-testid="shelf-turn-alert"
      data-tone={alert.tone}
      className={sx(styles.label, LABEL_TONES[SHELF_RUN_STATE_INK[alert.tone]])}
    >
      {alert.label}
    </span>,
    alert.text ? <span key="text" className={sx(styles.strong)}>{alert.text}</span> : null,
    alert.detail,
  ];
}

/** The same alert in plain words, for a line's title and announcement. */
export function describeShelfTurnAlert(alert: ShelfTurnAlert): string {
  return [alert.label, alert.text, alert.detail].filter(Boolean).join(" · ");
}

export interface ShelfRunDetailToggle {
  kind: "inline" | "floating";
  open: boolean;
  onToggle: () => void;
  /** The inline details hold only the plan; the activity lives in the Task panel. */
  planOnly?: boolean;
}

export interface ShelfRunPanelButton {
  label: string;
  onOpen: () => void;
  /** `wide` gives the button up when the composer is narrow. */
  keep: "always" | "wide";
}

/**
 * One line of the composer shelf: a mark, the words (which truncate from the
 * end, so the label survives and the step goes first), the progress (only when
 * there is room), a fixed elapsed slot, the actions, and the way to the
 * details. The turn and an agent run both draw through it, so the two never
 * disagree about where anything is.
 */
export function ShelfRunLine(props: {
  testId: string;
  ariaLabel: string;
  mark: ReactNode;
  /** The words; compose them with `ShelfRunText`. */
  text: ReactNode;
  progress?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  panel?: ShelfRunPanelButton | null;
  detail?: ShelfRunDetailToggle | null;
  /** Read once per change by assistive technology; the text itself is not live. */
  announcement?: string;
  /** Hooks for tests and the preview: the line's state, not its look. */
  dataState?: string;
}) {
  useTranslation();
  return (
    <div
      className={sx(styles.line)}
      data-testid={props.testId}
      data-state={props.dataState}
      role="group"
      aria-label={props.ariaLabel}
    >
      <AgentLine
        status={<span className={sx(styles.mark)}>{props.mark}</span>}
        title={props.text}
        facts={props.progress || props.meta ? (
          <span className={sx(styles.runFacts)}>
            {props.progress}
            {props.meta ? <span className={sx(styles.meta)}>{props.meta}</span> : null}
          </span>
        ) : null}
        actions={props.actions || props.panel || props.detail ? (
          <span className={sx(styles.actions)}>
            {props.actions}
            {props.panel ? <ShelfPanelButton {...props.panel} /> : null}
            {props.detail ? <ShelfDetailButton {...props.detail} /> : null}
          </span>
        ) : null}
      />
      {props.announcement ? (
        <span className={sx(styles.visuallyHidden)} aria-live="polite">
          {props.announcement}
        </span>
      ) : null}
    </div>
  );
}

/**
 * `Label · part · part`: the label in the tone's ink, the rest muted. Parts
 * are plain nodes so a caller can shimmer the live step or keep a narrow-only
 * part beside it.
 */
export function ShelfRunText(props: {
  label: ReactNode;
  tone?: ShelfLabelTone;
  /**
   * Shown right after the label only when the composer is too narrow for the
   * progress segment, so the words take over what the track was saying.
   */
  narrow?: string | null;
  parts?: readonly ReactNode[];
  /** The whole line in words, for when it is truncated. */
  title?: string;
}) {
  useTranslation();
  return (
    <span data-testid="shelf-run-text" className={sx(styles.text)} title={props.title}>
      <span className={sx(styles.label, LABEL_TONES[props.tone ?? "neutral"])}>
        {props.label}
      </span>
      {props.narrow ? (
        <span className={sx(styles.narrowOnly)}>{` · ${props.narrow}`}</span>
      ) : null}
      {props.parts?.map((part, index) =>
        part == null || part === false || part === "" ? null : (
          <span key={index}>
            {typeof part === "string" ? ` · ${part}` : <>{" · "}{part}</>}
          </span>
        ),
      )}
    </span>
  );
}

const SEGMENT_STYLES: Record<ShelfSegment, StyleXValue | null> = {
  done: styles.segmentDone,
  active: styles.segmentActive,
  pending: null,
};

/** The count remains visible when there is no room for segments. */
export function ShelfTodoProgressView(props: { progress: ShelfTodoProgress; detail?: ShelfRunDetailToggle | null }) {
  useTranslation();
  const { done, total, segments } = props.progress;
  const indicator = (
    <span
      className={sx(styles.progress)}
      data-testid="composer-shelf-todo-progress"
      role="img"
      aria-label={i18n.t("session:remaining.presentationCopy325", { v1: done, v2: total })}
    >
      <span className={sx(styles.segments)} aria-hidden>
        {segments.map((segment, index) => (
          <span
            key={index}
            className={sx(styles.segment, SEGMENT_STYLES[segment])}
          />
        ))}
      </span>
      <span className={sx(styles.count)} aria-hidden>
        {done}/{total}
      </span>
    </span>
  );
  const detail = props.detail;
  if (!detail) return indicator;
  const label = detail.open ? i18n.t("composer:shelfPlan.hidePlan") : i18n.t("composer:shelfPlan.showPlan");
  return (
    <Button
      type="button"
      variant="quiet"
      size="xs"
      title={label}
      aria-expanded={detail.open}
      aria-label={i18n.t("composer:shelfPlan.toggleProgress", { action: label, done, total })}
      onClick={detail.onToggle}
      xstyle={styles.planButton}
    >
      <span className={sx(styles.wideOnly)}>{i18n.t("ui:plan.plan")}</span>
      {indicator}
    </Button>
  );
}

function ShelfPanelButton(props: ShelfRunPanelButton) {
  useTranslation();
  return (
    <span className={props.keep === "wide" ? sx(styles.wideOnly) : undefined}>
      <Tooltip content={props.label}>
        <Button
          variant="quiet"
          size="xs"
          iconOnly
          aria-label={props.label}
          onClick={props.onOpen}
          xstyle={styles.quiet}
        >
          <PanelRightOpen aria-hidden />
        </Button>
      </Tooltip>
    </span>
  );
}

function ShelfDetailButton(props: ShelfRunDetailToggle) {
  useTranslation();
  if (props.kind === "floating") {
    const label = props.open ? i18n.t("composer:shelfRunLine.label") : i18n.t("composer:shelfRunLine.label2");
    return (
      <Tooltip content={label}>
        <Button
          variant="quiet"
          size="xs"
          iconOnly
          aria-label={label}
          aria-pressed={props.open}
          onClick={props.onToggle}
          xstyle={props.open ? styles.pressed : styles.quiet}
        >
          <PictureInPicture2 aria-hidden />
        </Button>
      </Tooltip>
    );
  }
  const label = props.planOnly
    ? props.open ? i18n.t("composer:shelfPlan.hidePlan") : i18n.t("composer:shelfPlan.showPlan")
    : props.open ? i18n.t("composer:shelfRunLine.label3") : i18n.t("composer:shelfRunLine.label4");
  return (
    <Tooltip content={label}>
      <Button
        variant="quiet"
        size="xs"
        iconOnly
        aria-label={label}
        aria-expanded={props.open}
        onClick={props.onToggle}
        xstyle={styles.quiet}
      >
        {props.open ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
      </Button>
    </Tooltip>
  );
}
