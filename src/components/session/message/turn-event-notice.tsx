import { i18n, useTranslation } from "@/i18n";
import type { ReactNode } from "react";
import { Info } from "lucide-react";

import { InlineDisclosureIcon } from "@/components/aui/components/inline-disclosure-icon";
import { useSettleDisclosure } from "@/components/aui/components/Thinking.parts";
import {
  CollapsibleRoot,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/aui/headless/collapsible";
import {
  agentStatusWord,
  agentSurface,
} from "@/components/aui/recipes/agent-surface";
import {
  controlHeights,
  controlIconSizes,
} from "@/components/aui/recipes/control-metrics";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { inlineDisclosure } from "@/components/aui/recipes/inline-disclosure";
import { transition } from "@/components/aui/recipes/transition";
import { cx, sx } from "@/components/aui/utils/stylex";

import { turnEventDecisionStyles as styles } from "./turn-event-decisions.styles";

/**
 * A runtime notice on the rail: a compaction boundary, a provider error, a
 * capacity failure, a stop reason.
 *
 * ## Why this is a recipe composition and not a component call
 *
 * AUI has no notice surface for this kind, and the two candidates are both the
 * wrong shape. `ToolRun` would name a runtime event a "tool call", which is
 * exactly the two-names-for-one-state bug the shared `AgentStepState` exists to
 * prevent. `Callout` is authored prose in a reading column — it draws a tint
 * and has no disclosure — and a transcript notice is neither authored nor
 * short: the payload is a stack trace or a recovery action.
 *
 * So the row is assembled from the primitives AUI publishes for exactly this
 * purpose: `agentSurface.row` for the row, the `inlineDisclosure` recipe for
 * the trigger/panel/body rungs, `InlineDisclosureIcon` for the one leading
 * slot that swaps the glyph for the chevron, and `useSettleDisclosure` for the
 * lifecycle. Every token, every rung and every curve therefore comes from AUI,
 * and nothing here re-derives a rule — which is the difference between
 * composing the system and forking it.
 *
 * ## The state matrix, for a kind with no run
 *
 * A notice has no clock and no request to the reader, so it stays closed.
 * The header still names a failure; the payload is behind the disclosure.
 */
export function TraceSystemNotice(args: {
  /** Ignored. Notices stay closed; the header still names a failure. */
  attention?: boolean;
  children?: ReactNode;
  /** The one semantic word, or nothing. A word saying "Notice" says nothing. */
  status?: "failed";
  title: ReactNode;
}) {
  useTranslation();
  const { children, status, title } = args;
  const hasPayload = children != null;

  const { open, setOpen } = useSettleDisclosure({
    live: false,
  });

  const summary = (
    <span className={sx(styles.noticeContent)}>
      <span className={sx(styles.noticeMark)}>
        <InlineDisclosureIcon disclosure={hasPayload} open={open}>
          <Info size={controlIconSizes.md} />
        </InlineDisclosureIcon>
      </span>
      <span className={sx(agentSurface.rowLabel, styles.noticeTitle)}>
        {title}
      </span>
      {status === "failed" ? (
        <span className={sx(styles.noticeStatus, agentStatusWord.danger)}>
          {i18n.t("session:turnEventNotice.summary")}</span>
      ) : null}
    </span>
  );

  /* A notice with nothing behind it is a line, not a disclosure: a chevron
     that opens an empty panel is an affordance that does nothing. */
  if (!hasPayload) {
    return (
      <div className={sx(agentSurface.row, styles.notice)}>
        {summary}
      </div>
    );
  }

  return (
    <CollapsibleRoot
      className={sx(inlineDisclosure.root)}
      onOpenChange={setOpen}
      open={open}
    >
      <CollapsibleTrigger
        className={cx(
          sx(
            inlineDisclosure.trigger,
            inlineDisclosure.triggerIntrinsic,
            open && inlineDisclosure.triggerOpen,
            controlHeights.sm,
            transition.colors,
            focusRing.ring,
            focusRing.ringInset,
          ),
          "atelier-inline-disclosure-trigger",
        )}
      >
        {summary}
      </CollapsibleTrigger>
      <CollapsiblePanel
        className={cx(sx(inlineDisclosure.panel), "atelier-motion-collapse")}
        keepMounted
      >
        <div
          className={cx(
            sx(inlineDisclosure.body, styles.noticeBody),
            "atelier-motion-panel-inner",
          )}
        >
          {children}
        </div>
      </CollapsiblePanel>
    </CollapsibleRoot>
  );
}
