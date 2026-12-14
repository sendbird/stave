import { i18n, useTranslation } from "@/i18n";
import type { KeyboardEvent } from "react";
import { sx } from "@/components/aui/utils/stylex";
import { Button, Kbd } from "@/components/ui";
import { buildShortQuestionAnswers } from "@/lib/bridge/inline-interaction";
import { resolveKeybindingPlatform } from "@/lib/keybindings/key-chord";
import type { BridgeInteractionResponse } from "@/lib/bridge/interaction-respond";
import { inboxRowStyles as styles } from "./inbox-row.styles";
import type { BridgeRowInteraction } from "./useBridgeRowInteraction";

/** A field that takes typed text; its keys are letters, not answers. */
function isTextEntryTarget(target: EventTarget | null) {
  const element = target as
    | (Partial<Pick<HTMLInputElement, "tagName" | "type" | "isContentEditable">>)
    | null;
  if (!element || typeof element.tagName !== "string") {
    return false;
  }
  const tag = element.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (tag === "INPUT") {
    return element.type !== "radio" && element.type !== "checkbox";
  }
  return element.isContentEditable === true;
}

export type RowAnswerKeyEvent = Pick<
  KeyboardEvent,
  "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "repeat" | "target"
> & { isComposing?: boolean };

/**
 * Modified, composing, repeated and typed keys mean nothing to a row, so a
 * held key never answers twice and a field keeps its letters.
 */
function isRowAnswerKey(event: RowAnswerKeyEvent) {
  return !(
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.repeat ||
    event.isComposing ||
    isTextEntryTarget(event.target)
  );
}

/**
 * Cmd/Ctrl+Enter: "Allow once" on every approval surface (the composer row,
 * the approval card, Bridge's rows and the bell). A held key answers once.
 */
function isAllowOnceChord(event: RowAnswerKeyEvent) {
  return (
    event.key === "Enter" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    !event.repeat &&
    !event.isComposing &&
    !isTextEntryTarget(event.target)
  );
}

/**
 * The decision a key press in a focused row with an approval stands for:
 * Cmd/Ctrl+Enter or `A` allows it once, `D` denies it. Bridge rows and the
 * notification bell read approvals with the same keys.
 */
export function resolveApprovalRowKey(event: RowAnswerKeyEvent): boolean | null {
  if (isAllowOnceChord(event)) {
    return true;
  }
  if (!isRowAnswerKey(event)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (key === "a") return true;
  if (key === "d") return false;
  return null;
}

/**
 * The response a key press in a focused Bridge row stands for: Cmd/Ctrl+Enter
 * or `A` allows an approval once, `D` denies it, `1`–`9` picks an option of a
 * short question.
 */
export function resolveBridgeRowKey(
  event: RowAnswerKeyEvent,
  interaction: Pick<BridgeRowInteraction, "inline" | "busy">,
): BridgeInteractionResponse | null {
  if (interaction.busy) {
    return null;
  }
  const { inline } = interaction;
  if (inline.kind === "approval") {
    const approved = resolveApprovalRowKey(event);
    if (approved === null || (approved && inline.summary === null)) return null;
    return approved
      ? { kind: "approval", approved: true, scope: "once" }
      : { kind: "approval", approved: false };
  }
  if (inline.kind === "short-question" && isRowAnswerKey(event) && /^[1-9]$/.test(event.key)) {
    const option = inline.options[Number(event.key) - 1];
    return option
      ? {
          kind: "user-input",
          answers: buildShortQuestionAnswers(inline.question, option),
        }
      : null;
  }
  return null;
}

/** `aria-keyshortcuts` for an approval row: Allow once only with the whole request shown. */
export function describeApprovalRowKeys(canAllow: boolean) {
  return canAllow ? `${allowOnceChordAria()} A D` : "D";
}

function allowOnceChordAria() {
  return resolveKeybindingPlatform() === "mac" ? "Meta+Enter" : "Control+Enter";
}

/** The keys a row answers to, for `aria-keyshortcuts` on its trigger. */
export function describeBridgeRowKeys(
  interaction: Pick<BridgeRowInteraction, "inline">,
) {
  const { inline } = interaction;
  if (inline.kind === "approval") return describeApprovalRowKeys(inline.summary !== null);
  if (inline.kind === "short-question") {
    return inline.options
      .slice(0, 9)
      .map((_, index) => String(index + 1))
      .join(" ");
  }
  return undefined;
}

/**
 * Allow and Deny with their A / D key hints, the same words and keys on every
 * row that answers an approval: Bridge's rows and the notification bell. Allow
 * also answers Cmd/Ctrl+Enter, the key every approval surface shares.
 */
export function ApprovalRowButtons(props: {
  allowLabel: string;
  denyLabel: string;
  disabled?: boolean;
  compact?: boolean;
  /** False when the row cannot show the whole request: only Deny is offered. */
  canAllow?: boolean;
  onAllow: () => void;
  onDeny: () => void;
}) {
  useTranslation();
  return (
    <>
      {props.canAllow === false ? null : <Button
        aria-keyshortcuts={`${allowOnceChordAria()} A`}
        aria-label={props.allowLabel}
        disabled={props.disabled}
        onClick={props.onAllow}
        size="sm"
        type="button"
        xstyle={props.compact !== false && styles.inlineOptionCompact}
      >
        <Kbd aria-hidden="true">A</Kbd>
        {i18n.t(props.compact === false ? "shell:topBarNotifications.allowOnce" : "bridge:inlineAnswer.allow")}
      </Button>}
      <Button
        aria-keyshortcuts="D"
        aria-label={props.denyLabel}
        disabled={props.disabled}
        onClick={props.onDeny}
        size="sm"
        type="button"
        variant="outline"
        xstyle={props.compact !== false && styles.inlineOptionCompact}
      >
        <Kbd aria-hidden="true">D</Kbd>
        {i18n.t("bridge:inlineAnswer.deny")}
      </Button>
    </>
  );
}

/**
 * The request a Bridge row names, answered on the row's own line: Allow and
 * Deny for an approval (with their A / D keys), the numbered options for a
 * short question. Always allow and the full request stay one Open away, in
 * the task's controls. Long forms, other repositories and requests that are
 * no longer pending say so and leave the row's Open action to take over.
 * There is no Undo: an answer is delivered to the agent the moment it is given.
 */
export function BridgeRowInlineAnswer(props: {
  interaction: BridgeRowInteraction;
  onAnswer: (response: BridgeInteractionResponse) => void;
}) {
  useTranslation();
  const { interaction, onAnswer } = props;
  if (!interaction.identity) {
    return null;
  }
  const { inline } = interaction;
  const note = interaction.error
    ? null
    : interaction.otherRepository
      ? i18n.t("bridge:inlineAnswer.otherRepository")
      : interaction.loading
        ? i18n.t("bridge:inlineAnswer.loading")
        : interaction.settled
          ? i18n.t("bridge:inlineAnswer.answered")
          : interaction.unconfirmed && !interaction.busy
            ? i18n.t("ui:approval.deliveryUnconfirmed")
          : interaction.pending && inline.kind === "open"
            ? i18n.t("bridge:inlineAnswer.openInTask")
            : interaction.pending && inline.kind === "approval" && inline.summary === null && !interaction.busy
              ? i18n.t("bridge:inlineAnswer.reviewToAllow")
            : interaction.busy && inline.kind === "short-question"
              ? i18n.t("bridge:inlineAnswer.sending")
              : null;

  if (inline.kind === "open" && !note && !interaction.error) {
    return null;
  }

  return (
    <div className={sx(styles.inlineAnswerCompact)} data-bridge-inline-answer={inline.kind}>
      {inline.kind === "approval" && !interaction.busy ? (
        <ApprovalRowButtons
          allowLabel={i18n.t("bridge:inlineAnswer.allowOnceLabel", { tool: inline.part.toolName })}
          denyLabel={i18n.t("bridge:inlineAnswer.denyLabel", { tool: inline.part.toolName })}
          canAllow={inline.summary !== null}
          onAllow={() => onAnswer({ kind: "approval", approved: true, scope: "once" })}
          onDeny={() => onAnswer({ kind: "approval", approved: false })}
        />
      ) : null}
      {inline.kind === "short-question" ? (
        <div
          aria-label={i18n.t("bridge:inlineAnswer.optionsLabel", {
            question: inline.question.question,
          })}
          className={sx(styles.inlineOptionsCompact)}
          role="group"
          title={inline.question.question}
        >
          {inline.options.map((option, index) => (
            <Button
              aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
              disabled={interaction.busy}
              key={option.value}
              onClick={() =>
                onAnswer({
                  kind: "user-input",
                  answers: buildShortQuestionAnswers(inline.question, option),
                })
              }
              size="sm"
              title={option.description}
              type="button"
              variant="outline"
              xstyle={styles.inlineOptionCompact}
            >
              <Kbd aria-hidden="true">{index + 1}</Kbd>
              {option.label}
            </Button>
          ))}
        </div>
      ) : null}
      {interaction.error ? (
        <p className={sx(styles.inlineNote, styles.inlineNoteCompact, styles.inlineNoteError)} role="alert" title={interaction.error}>
          {interaction.error}
        </p>
      ) : note || (inline.kind === "approval" && interaction.busy) ? (
        <p aria-live="polite" className={sx(styles.inlineNote, styles.inlineNoteCompact)} role="status">
          {note ?? i18n.t("bridge:inlineAnswer.sending")}
        </p>
      ) : null}
    </div>
  );
}
