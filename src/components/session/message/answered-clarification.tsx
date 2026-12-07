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
import { getQuestionOptionValue } from "@/components/ai-elements/question-option-rows";
import { readUserInputAnswer } from "@/lib/user-input-answers";
import type { UserInputPart } from "@/types/chat";

import { answeredClarificationStyles as styles } from "./answered-clarification.styles";

/**
 * The stored answer as the reader wrote it, with each picked option swapped
 * for its label. Only a whole piece that is an option value changes: typed
 * text keeps its own punctuation, so `db01,,db03` stays `db01,,db03`. Pieces
 * split the way the read-only record splits them (`parseUserInputAnswer`): on
 * newlines, or on commas for a multi-select answer that is not one option.
 * Lines are joined with ", " because the summary is one line.
 */
function labelAnswer(args: {
  raw: string;
  multiSelect?: boolean;
  labelByValue: ReadonlyMap<string, string>;
}): string {
  const { raw, labelByValue } = args;
  const relabel = (piece: string) => {
    const core = piece.trim();
    const label = labelByValue.get(core);
    return label === undefined || core.length === 0 ? piece : piece.replace(core, label);
  };
  if (labelByValue.has(raw)) return labelByValue.get(raw)!;
  if (raw.includes("\n")) {
    return raw
      .split("\n")
      .map((line) => relabel(line).trim())
      .filter(Boolean)
      .join(", ");
  }
  return args.multiSelect ? raw.split(",").map(relabel).join(",") : raw;
}

/**
 * One line per answered question, `header: answer`. Picked options read as
 * their labels, the way the read-only record marks them, because a provider
 * may send an option id as its value (Cursor does); text typed beside them is
 * kept as written. Questions without an answer are left out.
 */
export function summarizeClarificationAnswers(
  part: Pick<UserInputPart, "questions" | "answers">,
): string[] {
  return part.questions.flatMap((question, index) => {
    if (question.inputType === "url_notice") return [];
    const raw = readUserInputAnswer({ answers: part.answers, question, index })?.trim();
    if (!raw) return [];
    const value = labelAnswer({
      raw,
      multiSelect: question.multiSelect,
      labelByValue: new Map(
        question.options.map((option) => [getQuestionOptionValue(option), option.label]),
      ),
    });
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
