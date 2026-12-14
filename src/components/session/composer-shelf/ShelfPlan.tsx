import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { i18n, useTranslation } from "@/i18n";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { Button } from "@/components/aui/components/Button";
import { Plan } from "@/components/aui/components/Plan";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { sx } from "@/components/aui/utils/stylex";
import { toPlanSteps } from "@/components/agent-runs/AgentRunPlan";
import type { StagePlan } from "@/lib/agent-runs/domain";
import { TranscriptEntranceScope } from "../transcript-entrance-scope";
import { shelfStyles } from "./composer-shelf.styles";

/**
 * The plan's own row in the shelf, apart from the run line and its activity
 * list. One header says what it is and how far it got (`Plan 2/3`) and folds
 * the steps; folded, the step it is on follows on the same line. Unfolded, the
 * design system's `Plan` lists every step, finished ones included, under that
 * header: its own title, count and announcer stay off so nothing is said twice.
 */
export function ShelfPlan(props: {
  items: StagePlan["items"];
  live: boolean;
  open: boolean;
  onToggle: () => void;
  /** `Plan`, or the name of a plan the turn left unfinished. */
  title?: ReactNode;
}) {
  useTranslation();
  const { items, live, open } = props;
  const steps = useMemo(() => toPlanSteps(items, live), [items, live]);
  const bodyId = useId();
  if (!items.length) return null;
  const title = props.title ?? i18n.t("ui:plan.plan");
  const done = items.filter((item) => item.status === "completed").length;
  const total = items.length;
  const current =
    items.find((item) => item.status === "in_progress") ??
    items.find((item) => item.status === "pending");
  return (
    <div className={sx(styles.root)} data-testid="shelf-plan-row" data-open={open ? "true" : "false"}>
      <Button
        type="button"
        size="sm"
        variant="quiet"
        xstyle={[shelfStyles.planButton, shelfStyles.planRow]}
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        title={open ? i18n.t("composer:shelfPlan.hidePlan") : i18n.t("composer:shelfPlan.showPlan")}
        onClick={props.onToggle}
        data-testid="shelf-plan-toggle"
      >
        <span className={sx(styles.title)}>{title}</span>
        <span className={sx(shelfStyles.count)} aria-hidden data-testid="shelf-plan-count">
          {done}/{total}
        </span>
        <VisuallyHidden>{i18n.t("ui:plan.progress", { done, total })}</VisuallyHidden>
        {/* Folded, the step it is on keeps the line; unfolded, only the list names it. */}
        <span className={sx(shelfStyles.planStep, styles.step)} data-testid="shelf-plan-step">
          {!open && current ? current.content : null}
        </span>
        {open ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
      </Button>
      {open ? (
        <ShelfPlanBody id={bodyId} label={title} current={current}>
          {/* Remounts on task switches; the entrance would replay every step. */}
          <TranscriptEntranceScope>
            <Plan steps={steps} title={title} titleHidden count={false} announce={false} />
          </TranscriptEntranceScope>
        </ShelfPlanBody>
      ) : null}
    </div>
  );
}

/**
 * A long plan scrolls inside the shelf instead of pushing the composer down.
 * Only a list that actually scrolls takes a tab stop, so the keyboard can
 * reach the steps below the fold without an empty stop on a short plan.
 */
function ShelfPlanBody(props: { id: string; label: ReactNode; current?: StagePlan["items"][number]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const followedTop = useRef<number | null>(0);
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Follow the current step inside this list only. Once the reader moves
    // away, a provider update must not move the list or the conversation.
    const measure = () => {
      setScrolls(element.scrollHeight > element.clientHeight + 1);
      if (followedTop.current == null) return;
      const step = element.querySelector('[aria-current="step"]');
      if (!step) return;
      const bounds = element.getBoundingClientRect();
      const row = step.getBoundingClientRect();
      if (row.top < bounds.top || row.bottom > bounds.bottom) {
        element.scrollTop += row.top - bounds.top - Math.max(0, (bounds.height - row.height) / 2);
      }
      followedTop.current = element.scrollTop;
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [props.current]);
  return (
    <div
      ref={ref}
      onScroll={(event) => {
        if (event.currentTarget.scrollTop !== followedTop.current) followedTop.current = null;
      }}
      id={props.id}
      data-testid="shelf-plan"
      data-scrolls={scrolls ? "true" : undefined}
      className={sx(styles.body, focusRing.ringInset)}
      tabIndex={scrolls ? 0 : undefined}
      role={scrolls ? "group" : undefined}
      aria-label={scrolls && typeof props.label === "string" ? props.label : undefined}
    >
      {props.children}
    </div>
  );
}

const styles = stylex.create({
  root: { minWidth: 0 },
  title: { flex: "0 0 auto", fontWeight: vars["--aui-font-weight-medium"] },
  step: { color: vars["--aui-color-text-muted"] },
  body: {
    minWidth: 0,
    maxHeight: "25vh",
    overflowY: "auto",
    overscrollBehavior: "contain",
    paddingBlockEnd: vars["--aui-space-4"],
    paddingInline: vars["--aui-space-4"],
  },
});
