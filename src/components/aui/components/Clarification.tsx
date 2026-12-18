import { i18n, useTranslation, Trans } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import * as React from "react";

import { agentStatusWord, agentSurface } from "../recipes/agent-surface";
import { focusRing } from "../recipes/focus-ring";
import { transition } from "../recipes/transition";
import { themeProps, themeSlotProps } from "../theming/theme-props";
import { vars } from "../tokens/tokens.stylex";
import { cx, sx, type XstyleProp } from "../utils/stylex";
import { Button } from "./Button";

/**
 * How a question stopped being open.
 *
 * `lapsed` is the third value for the same reason `Approval` has one: a run
 * that is interrupted leaves its question unanswered, and neither of the other
 * two is true of it. `skipped` is a reader's choice — they saw the question and
 * declined it — so reusing it for a withdrawn question credits the reader with
 * a decision they never made, and leaving the outcome `null` leaves live
 * fields and a Continue button on a form the host can no longer submit.
 */
export type ClarificationResult = "answered" | "skipped" | "lapsed";

export type ClarificationOutcome = {
  at?: React.ReactNode;
  by?: React.ReactNode;
  /** Durable submitted answer summary. Omit when skipped or lapsed. */
  content?: React.ReactNode;
  result: ClarificationResult;
};

export type ClarificationProps = Omit<
  React.ComponentProps<"section">,
  "title"
> & {
  /** AUI form controls for the current question or step. */
  children?: React.ReactNode;
  /** Current 1-based step. Shown only when `totalSteps` is also provided. */
  currentStep?: number;
  description?: React.ReactNode;
  /** A submission is being recorded. */
  loading?: boolean;
  continueLabel?: React.ReactNode;
  onContinue?: () => void;
  onSkip?: () => void;
  /** Preserved answer; its presence resolves the question. */
  outcome?: ClarificationOutcome | null;
  skipLabel?: React.ReactNode;
  title: React.ReactNode;
  totalSteps?: number;
} & XstyleProp;

const resultWord: Record<ClarificationResult, string> = {
  get answered() { return i18n.t("ui:resultWord.answered"); },
  // Same word as `Approval`'s lapsed resolution, deliberately: one vocabulary
  // for "the run ended before the reader answered" across both decision
  // surfaces, so a transcript holding one of each cannot name it two ways.
  get lapsed() { return i18n.t("ui:resultWord.withdrawn"); },
  get skipped() { return i18n.t("ui:resultWord.skipped"); },
};

const resultTone = {
  answered: agentStatusWord.success,
  lapsed: agentStatusWord.neutral,
  skipped: agentStatusWord.neutral,
} as const satisfies Record<ClarificationResult, stylex.StyleXStyles>;

/**
 * Structured clarification or review inside an agent transcript.
 *
 * This is intentionally separate from `Approval`: permission answers “may the
 * tool perform this risky action?”, while a questionnaire gathers information
 * the run needs. Callers compose the actual fields from AUI `RadioGroup`,
 * `CheckboxGroup`, `TextField`, and other form controls. The shared component
 * owns step truth, submit/skip intent, focus recovery, and the durable answer.
 */
export function Clarification({
  loading: busy = false,
  children,
  className,
  continueLabel = i18n.t("ui:clarification.continue"),
  currentStep,
  description,
  onContinue,
  onSkip,
  outcome,
  skipLabel = i18n.t("ui:clarification.skip"),
  title,
  totalSteps,
  xstyle,
  ...props
}: ClarificationProps) {
  useTranslation();
  const titleId = React.useId();
  const auditId = React.useId();
  const interactionRef = React.useRef<HTMLDivElement>(null);
  const statusRef = React.useRef<HTMLSpanElement>(null);
  const reclaimRef = React.useRef(false);
  const hadInteractionFocusRef = React.useRef(false);
  const previousBusyRef = React.useRef(busy);
  const resolved = outcome != null;
  const status = resolved
    ? resultWord[outcome.result]
    : busy
      ? i18n.t("ui:clarification.recordinganswer")
      : i18n.t("ui:clarification.needsyourinput");
  const step =
    !resolved && currentStep != null && totalSteps != null && totalSteps > 0
      ? `${Math.min(Math.max(1, currentStep), totalSteps)} / ${totalSteps}`
      : null;
  const audit =
    resolved &&
    (outcome.by != null || outcome.at != null || outcome.content != null);

  React.useLayoutEffect(() => {
    const busyEndedWithoutOutcome =
      previousBusyRef.current && !busy && !resolved;
    previousBusyRef.current = busy;
    if (busyEndedWithoutOutcome) {
      reclaimRef.current = false;
      hadInteractionFocusRef.current = false;
      return;
    }
    if (
      (!busy && !resolved) ||
      (!reclaimRef.current && !hadInteractionFocusRef.current)
    ) {
      return;
    }
    statusRef.current?.focus();
    hadInteractionFocusRef.current = false;
    if (resolved) reclaimRef.current = false;
  }, [busy, resolved]);

  const invoke = (action: (() => void) | undefined) => {
    if (action == null) return;
    reclaimRef.current = true;
    action();
  };

  const theme = themeProps("clarification");

  return (
    <section
      {...props}
      {...theme}
      aria-busy={busy || undefined}
      aria-labelledby={titleId}
      className={cx(sx(agentSurface.decision, xstyle), theme.className, className)}
      role="group"
    >
      <div className={sx(agentSurface.metaRow)}>
        <span
          {...themeSlotProps("clarification", "title")}
          className={sx(agentSurface.metaRowLabel, styles.title)}
          id={titleId}
        >
          {title}
        </span>
        <span className={sx(styles.headerMeta)}>
          {step == null ? null : (
            <span
              aria-label={i18n.t("ui:clarification.stepProgress", { current: Math.min(Math.max(1, currentStep ?? 1), totalSteps ?? 1), total: totalSteps })}
              className={sx(agentSurface.meta)}
            >
              {step}
            </span>
          )}
          <span
            aria-describedby={audit ? auditId : undefined}
            {...themeSlotProps("clarification", "status")}
            className={sx(
              styles.status,
              resolved ? resultTone[outcome.result] : agentStatusWord.warning,
              focusRing.ring,
              transition.colors,
            )}
            onBlur={() => {
              reclaimRef.current = false;
            }}
            ref={statusRef}
            tabIndex={-1}
          >
            {status}
          </span>
        </span>
      </div>
      {description == null ? null : (
        <p
          {...themeSlotProps("clarification", "description")}
          className={sx(styles.description)}
        >
          {description}
        </p>
      )}
      {resolved ? (
        audit ? (
          <ClarificationAudit id={auditId} outcome={outcome} />
        ) : null
      ) : (
        <div
          aria-disabled={busy || undefined}
          className={sx(styles.interaction)}
          inert={busy || undefined}
          onBlurCapture={(event) => {
            if (event.relatedTarget == null) {
              queueMicrotask(() => {
                if (!interactionRef.current?.contains(document.activeElement)) {
                  hadInteractionFocusRef.current = false;
                }
              });
            } else if (
              !event.currentTarget.contains(event.relatedTarget as Node)
            ) {
              hadInteractionFocusRef.current = false;
            }
          }}
          onFocusCapture={() => {
            hadInteractionFocusRef.current = true;
          }}
          ref={interactionRef}
        >
          {children == null ? null : (
            <div className={sx(styles.fields)}>{children}</div>
          )}
          <div className={sx(styles.actions)}>
            <Button
              disabled={busy || onContinue == null}
              onClick={() => invoke(onContinue)}
              size="sm"
              variant="primary"
            >
              {continueLabel}
            </Button>
            {onSkip == null ? null : (
              <Button
                disabled={busy}
                onClick={() => invoke(onSkip)}
                size="sm"
                variant="quiet"
              >
                {skipLabel}
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function ClarificationAudit({
  id,
  outcome,
}: {
  id: string;
  outcome: ClarificationOutcome;
}) {
  useTranslation();
  return (
    <div className={sx(styles.audit)} id={id}>
      {outcome.content == null ? null : (
        <div className={sx(agentSurface.well, styles.answer)}>
          <span className={sx(styles.answerLabel)}>{i18n.t("ui:clarification.recordedAnswer")}</span>
          <span className={sx(styles.answerCopy)}>{outcome.content}</span>
        </div>
      )}
      {outcome.by == null && outcome.at == null ? null : (
        <div className={sx(agentSurface.metaRow)}>
          <span className={sx(agentSurface.metaRowLabel, styles.by)}>
            {outcome.by == null ? null : <Trans i18n={i18n} ns="ui" i18nKey="clarification.byAuthor" components={{ author: <span>{outcome.by}</span> }} />}
          </span>
          {outcome.at == null ? null : (
            <span className={sx(agentSurface.meta)}>{outcome.at}</span>
          )}
        </div>
      )}
    </div>
  );
}

const styles = stylex.create({
  title: {
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"],
    fontWeight: vars["--aui-font-weight-medium"],
    lineHeight: vars["--aui-line-height-tight"],
  },
  headerMeta: {
    alignItems: "center",
    display: "inline-flex",
    flexShrink: 0,
    gap: vars["--aui-space-8"],
  },
  status: {
    borderRadius: vars["--aui-radius-mark"],
    fontSize: vars["--aui-font-size-caption"],
    fontWeight: vars["--aui-font-weight-medium"],
    lineHeight: vars["--aui-line-height-tight"],
    whiteSpace: "nowrap",
  },
  description: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
    margin: 0,
    overflowWrap: "anywhere",
  },
  fields: {
    display: "grid",
    gap: vars["--aui-space-12"],
    minInlineSize: 0,
    overflowWrap: "anywhere",
  },
  interaction: {
    display: "grid",
    gap: vars["--aui-space-12"],
    minInlineSize: 0,
  },
  actions: {
    alignItems: "center",
    display: "flex",
    flexWrap: "wrap",
    gap: vars["--aui-space-8"],
  },
  audit: { display: "grid", gap: vars["--aui-space-8"], minInlineSize: 0 },
  answer: { gap: vars["--aui-space-4"] },
  answerLabel: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-tight"],
  },
  answerCopy: {
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
    overflowWrap: "anywhere",
  },
  by: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-tight"],
  },
});
