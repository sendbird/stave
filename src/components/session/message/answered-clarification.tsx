import { Check } from "lucide-react";
import { useState } from "react";

import { UserInputCard } from "@/components/ai-elements/user-input-card";
import { InlineDisclosureIcon } from "@/components/aui/components/inline-disclosure-icon";
import {
  CollapsiblePanel,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "@/components/aui/headless/collapsible";
import { agentStatusWord, agentSurface } from "@/components/aui/recipes/agent-surface";
import { controlHeights, controlIconSizes } from "@/components/aui/recipes/control-metrics";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { inlineDisclosure } from "@/components/aui/recipes/inline-disclosure";
import { transition } from "@/components/aui/recipes/transition";
import { cx, sx } from "@/components/aui/utils/stylex";
import { i18n, useTranslation } from "@/i18n";
import { readUserInputAnswer } from "@/lib/user-input-answers";
import type { UserInputPart } from "@/types/chat";

import { answeredClarificationStyles as styles } from "./answered-clarification.styles";

/**
 * One line per answered question, `header: answer`, with a multi-line answer
 * joined by commas. Questions without an answer are left out.
 */
export function summarizeClarificationAnswers(
  part: Pick<UserInputPart, "questions" | "answers">,
): string[] {
  return part.questions.flatMap((question, index) => {
    if (question.inputType === "url_notice") return [];
    const value = readUserInputAnswer({ answers: part.answers, question, index })
      ?.split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join(", ");
    if (!value) return [];
    const label = question.header?.trim() || question.question.trim();
    return [label ? `${label}: ${value}` : value];
  });
}

/**
 * An answered question, folded to one line under the reply.
 *
 * Once answered there is nothing left to do with it, so it no longer spends a
 * whole card on options nobody can change: the line names the answer, and the
 * disclosure opens the full read-only record with every option and the ones
 * that were picked. A subagent below a reply stays a full card because it is
 * still worth watching; an answer is only a record.
 *
 * Composed like `TraceSystemNotice`: the `inlineDisclosure` rungs and
 * `InlineDisclosureIcon`, so the line starts in the same glyph column as the
 * other transcript rows. The record mounts only while open, so a long history
 * of answers does not keep every option list in the DOM.
 *
 * `TraceClarification` moves focus to the trigger when the form it replaces
 * had it, so a keyboard user lands on the answer they just gave.
 */
export function AnsweredClarification({ part }: { part: UserInputPart }) {
  useTranslation();
  const [open, setOpen] = useState(false);
  const lines = summarizeClarificationAnswers(part);

  return (
    <CollapsibleRoot
      className={sx(inlineDisclosure.root, styles.root)}
      onOpenChange={setOpen}
      open={open}
    >
      <CollapsibleTrigger
        className={cx(
          sx(
            inlineDisclosure.trigger,
            open && inlineDisclosure.triggerOpen,
            controlHeights.sm,
            transition.colors,
            focusRing.ring,
            focusRing.ringInset,
          ),
          "atelier-inline-disclosure-trigger",
        )}
        data-answered-question-trigger=""
        title={lines.join("\n") || undefined}
      >
        <InlineDisclosureIcon open={open}>
          <Check className={sx(styles.glyph)} size={controlIconSizes.md} />
        </InlineDisclosureIcon>
        <span className={sx(agentSurface.rowLabel, styles.label)}>
          {i18n.t("session:assistantTrace.questionTitle")}
        </span>
        {lines.length > 0 ? (
          <span className={sx(styles.summary)}>{lines.join(" · ")}</span>
        ) : null}
        <span className={sx(agentStatusWord.success, styles.status)}>
          {i18n.t("ui:resultWord.answered")}
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel className={cx(sx(inlineDisclosure.panel), "atelier-motion-collapse")}>
        <div className={cx(sx(styles.record), "atelier-motion-panel-inner")}>
          <UserInputCard
            answers={part.answers}
            questions={part.questions}
            state={part.state}
            toolName={part.toolName}
          />
        </div>
      </CollapsiblePanel>
    </CollapsibleRoot>
  );
}
