import { i18n, useTranslation } from "@/i18n";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Clarification } from "@/components/aui/components/Clarification";
import type { ClarificationOutcome } from "@/components/aui/components/Clarification";
import { Plan } from "@/components/aui/components/Plan";
import type {
  PlanStepItem,
  PlanStepStatus,
} from "@/components/aui/components/Plan.parts";
import { TextField } from "@/components/aui/components/TextField";
import { sx } from "@/components/aui/utils/stylex";
import { getTodoProgress, type TodoStatus } from "@/lib/todo-progress";
import {
  QuestionOptionRow,
  questionOptionRowStyles,
} from "@/components/ai-elements/question-option-row";
import { buildQuestionOptionRows } from "@/components/ai-elements/question-option-rows";
import { LinkifiedText } from "@/components/ui/linkified-text";
import {
  APPROVAL_DELIVERY_GUARD_MS,
  ToolApprovalCard,
  type ToolApprovalDecision,
} from "@/components/session/ToolApprovalCard";
import {
  encodeUserInputSelection,
  getUserInputAnswerKey,
  isUserInputAnswerRequired,
  readUserInputAnswer,
} from "@/lib/user-input-answers";
import { useAppStore } from "@/store/app.store";
import { selectApprovalAnswersThroughHost } from "@/store/approval-delivery";
import type {
  ApprovalPart,
  ToolUsePart,
  UserInputPart,
  UserInputQuestion,
} from "@/types/chat";

import { AnsweredClarification } from "./answered-clarification";
import { deriveTodoTraceItems } from "./assistant-trace.utils";
import { turnEventDecisionStyles as styles } from "./turn-event-decisions.styles";

/* ─── Plan ───────────────────────────────────────────────────────── */

/**
 * Stave's three todo states are exactly three of AUI `PlanStepStatus`'s five.
 *
 * The two that are missing are missing on purpose. `failed` cannot occur: a
 * TodoWrite call rewrites the whole list and has no vocabulary for a step that
 * went wrong, so a mapping onto it would be inventing a state the provider
 * never reports. `approval` is a *run* fact that lives on the row of the tool
 * call that is gated, not on a plan entry — the gate is rendered by
 * `TraceApproval` below, on its own step.
 */
const PLAN_STATUS: Record<TodoStatus, PlanStepStatus> = {
  completed: "done",
  in_progress: "running",
  pending: "pending",
};

/**
 * The turn's todo list, rendered through AUI `Plan`.
 *
 * `Plan` is the durable half of the reasoning story — the steps the agent
 * committed to, still readable after the thought that produced them closed —
 * and it owns three behaviours the host used to hand-roll: the morphing status
 * mark (one SVG whose ring never unmounts, so a step settles instead of
 * flickering through four swapped icons), the `done / total` count in the
 * machine register, and the delta announcer, which speaks only the steps that
 * moved rather than re-reading the whole list on every tick.
 *
 * The plan is the *payload* of a `ToolRun`, not a step in its own right, which
 * is what keeps §4's disclosure matrix true for this kind: the row settles and
 * collapses like every other tool call, and the collapsed row still carries the
 * progress count, so nothing is hidden by the collapse.
 *
 * `title` is dropped to `null`-adjacent duty: the `ToolRun` row above already
 * says "Update plan", so the plan's own header would state it twice. It keeps
 * only the count, which is the one thing the header adds.
 */
export function TracePlan(args: {
  input: string;
  state?: ToolUsePart["state"];
}) {
  useTranslation();
  const todos = useMemo(
    () => deriveTodoTraceItems({ input: args.input, state: args.state }),
    [args.input, args.state],
  );

  const steps = useMemo<PlanStepItem[]>(
    () =>
      todos.map((todo, index) => ({
        id: `${index}-${todo.content}`,
        status: PLAN_STATUS[todo.status],
        title: todo.content,
      })),
    [todos],
  );

  return <Plan steps={steps} title={i18n.t("session:turnEventDecisions.title")} />;
}

/** `done / total` for the collapsed `ToolRun` row, or `undefined`. */
export function planProgressCount(input: string): string | undefined {
  const progress = getTodoProgress({ input });
  if (progress.totalCount === 0) return undefined;
  return `${progress.completedCount} / ${progress.totalCount}`;
}

/* ─── Approval ───────────────────────────────────────────────────── */

/**
 * A permission gate on its step in the transcript, drawn by the shared
 * `ToolApprovalCard` (AUI `Approval`) at the default density.
 *
 * The decisions call straight into the store action every other surface uses,
 * with the same `scope`, so the IPC round trip is untouched. The card blocks
 * its controls from the moment a decision is sent until the part leaves
 * pending, so a second click cannot send a second answer.
 *
 * There is no disclosure. The approval gate stays open: the payload is a
 * question, and the resolved form is the audit record, so neither state has
 * anything worth collapsing to.
 */
export function TraceApproval(args: {
  grouped?: boolean;
  messageId: string;
  part: ApprovalPart;
  /** The subagent that asked, when the trace found its starting call. */
  requestedBy?: string;
  taskId: string;
}) {
  useTranslation();
  const { messageId, part, taskId } = args;
  const resolveApproval = useAppStore((state) => state.resolveApproval);
  // Only a pending request needs to know where its answer goes.
  const answersThroughHost = useAppStore((state) =>
    part.state === "approval-requested" && selectApprovalAnswersThroughHost(state, taskId),
  );

  const decide = useCallback(
    (decision: ToolApprovalDecision) => {
      resolveApproval({
        approved: decision.approved,
        messageId,
        requestId: part.requestId,
        scope: decision.scope,
        taskId,
      });
    },
    [messageId, part.requestId, resolveApproval, taskId],
  );

  return (
    <ToolApprovalCard
      density={args.grouped ? "grouped" : "default"}
      data-pending-interaction={
        part.state === "approval-requested" ? "true" : undefined
      }
      data-pending-interaction-request-id={
        part.state === "approval-requested" ? part.requestId : undefined
      }
      allowAlways={!answersThroughHost}
      onDecide={decide}
      part={part}
      requestedBy={args.requestedBy}
      /* Focusable once answered too: the return summary's link reveals it. */
      tabIndex={-1}
    />
  );
}

/* ─── Clarification ──────────────────────────────────────────────── */

function toClarificationOutcome(
  part: UserInputPart,
): ClarificationOutcome | null {
  switch (part.state) {
    case "input-requested":
      return null;
    case "input-responded": {
      const recorded = part.questions
        .map((question, index) => {
          const value = readUserInputAnswer({
            answers: part.answers,
            question,
            index,
          });
          return value == null || value.length === 0
            ? null
            : `${question.header}: ${value}`;
        })
        .filter((line): line is string => line !== null);
      return {
        content: recorded.length > 0 ? recorded.join("\n") : undefined,
        result: "answered",
      };
    }
    case "input-denied":
      return { result: "skipped" };
    case "input-interrupted":
      return { result: "lapsed" };
  }
}

/**
 * One question's control, chosen by what the provider actually asked for.
 *
 * AUI `Clarification` owns the frame and nothing inside it, which is the right
 * seam: the frame is the same for every question, and the control is not. A
 * question with options draws the same option rows as the answering panel —
 * radios when the options are mutually exclusive, checkboxes when several can
 * be picked; a link notice asks for nothing and shows its link;
 * everything else is a `TextField`, including the numeric types — the
 * provider's `number`/`integer` distinction is a validation rule it enforces
 * itself, and a spinner control would imply a range nobody stated.
 *
 * The draft is the list of picked option values (or the typed text), so an
 * option whose label contains the multi-select separator stays one pick.
 */
function ClarificationField(args: {
  disabled: boolean;
  onChange: (values: readonly string[]) => void;
  question: UserInputQuestion;
  values: readonly string[];
}) {
  useTranslation();
  const { disabled, onChange, question, values } = args;
  const name = useId();

  if (question.inputType === "url_notice") {
    return (
      <LinkifiedText
        as="p"
        className={sx(styles.legend)}
        text={[question.question, question.linkUrl]
          .filter((line): line is string => Boolean(line?.trim()))
          .join("\n")}
      />
    );
  }

  if (question.options.length > 0) {
    const multiSelect = question.multiSelect === true;
    // The transcript has no number-key handling, so its rows carry no keys.
    const rows = buildQuestionOptionRows({
      question,
      selectedValues: values,
      showShortcuts: false,
    });
    return (
      <fieldset className={sx(styles.fieldset)}>
        <legend className={sx(styles.legend)}>{question.question}</legend>
        <div className={sx(questionOptionRowStyles.list)}>
          {rows.map((row, index) => (
            <QuestionOptionRow
              disabled={disabled}
              divided={index > 0}
              key={row.value}
              kind={multiSelect ? "checkbox" : "radio"}
              name={name}
              onChange={() => {
                if (!multiSelect) {
                  onChange([row.value]);
                  return;
                }
                const updated = new Set(values);
                if (updated.has(row.value)) updated.delete(row.value);
                else updated.add(row.value);
                onChange(
                  rows
                    .map((option) => option.value)
                    .filter((value) => updated.has(value)),
                );
              }}
              row={row}
            />
          ))}
        </div>
      </fieldset>
    );
  }

  return (
    <TextField
      disabled={disabled}
      label={question.question}
      onChange={(event) => onChange([event.target.value])}
      value={values[0] ?? ""}
    />
  );
}

/**
 * The answers to send: every question filed under its answer key, in the
 * encoding every other answering surface uses (`user-input-answers.ts`), so
 * the provider matches them however the question was answered.
 */
export function encodeClarificationAnswers(args: {
  questions: readonly UserInputQuestion[];
  drafts: Readonly<Record<string, readonly string[]>>;
}): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const question of args.questions) {
    if (question.inputType === "url_notice") continue;
    const key = getUserInputAnswerKey(question);
    const value = encodeUserInputSelection(args.drafts[key] ?? []);
    if (value) answers[key] = value;
  }
  return answers;
}

/**
 * A clarification request, rendered through AUI `Clarification`.
 *
 * Deliberately one surface for the whole request rather than a wizard: Stave
 * submits every answer in one `resolveUserInput` call, so `currentStep` /
 * `totalSteps` would number pages that do not exist. `totalSteps` is instead
 * spent on the honest count — how many questions this request holds — only
 * when there is more than one, because `1 / 1` is a step readout for something
 * that has no steps.
 *
 * Submit stays disabled until every required question has a value (a question
 * is required unless the provider marked it optional), which is the one piece
 * of truth the host owns and AUI cannot. A sent answer blocks the controls
 * until the request leaves pending or the delivery guard passes, so a lost
 * delivery can be retried.
 */
export function TraceClarification(args: {
  messageId: string;
  part: UserInputPart;
  taskId: string;
  readOnly?: boolean;
}) {
  useTranslation();
  const { messageId, part, taskId } = args;
  const resolveUserInput = useAppStore((state) => state.resolveUserInput);
  const [drafts, setDrafts] = useState<Record<string, readonly string[]>>({});
  const [sentRequestId, setSentRequestId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const focusWithinRef = useRef(false);
  const outcome = toClarificationOutcome(part);
  const open = part.state === "input-requested";
  const busy = open && sentRequestId === part.requestId;

  useEffect(() => {
    if (!busy) return;
    const timer = window.setTimeout(
      () => setSentRequestId(null),
      APPROVAL_DELIVERY_GUARD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [busy]);

  useLayoutEffect(() => {
    if (part.state !== "input-responded" || !focusWithinRef.current) return;
    // Preserve the decision surface's focus handoff when its form is replaced:
    // the folded answer's trigger is what the form turns into.
    containerRef.current
      ?.querySelector<HTMLElement>("[data-answered-question-trigger]")
      ?.focus();
    focusWithinRef.current = false;
  }, [part.state]);

  const answers = encodeClarificationAnswers({
    questions: part.questions,
    drafts,
  });
  const missingRequired = part.questions.some(
    (question) =>
      isUserInputAnswerRequired(question) &&
      !answers[getUserInputAnswerKey(question)],
  );

  return (
    <div
      ref={containerRef}
      /* Anchor for the return summary's link to an answer you gave. */
      data-user-input-request-id={part.requestId}
      tabIndex={-1}
      onFocusCapture={() => {
        focusWithinRef.current = true;
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget == null) {
          queueMicrotask(() => {
            if (!containerRef.current?.contains(document.activeElement)) {
              focusWithinRef.current = false;
            }
          });
        } else if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          focusWithinRef.current = false;
        }
      }}
    >
      {part.state === "input-responded" ? (
        <AnsweredClarification part={part} />
      ) : (
        <Clarification
          loading={busy}
          continueLabel={i18n.t("session:turnEventDecisions.continueLabel")}
          data-pending-interaction={open ? "true" : undefined}
          data-pending-interaction-request-id={
            open ? part.requestId : undefined
          }
          onContinue={
            args.readOnly || missingRequired
              ? undefined
              : () => {
                  setSentRequestId(part.requestId);
                  resolveUserInput({
                    answers,
                    messageId,
                    requestId: part.requestId,
                    taskId,
                  });
                }
          }
          onSkip={args.readOnly ? undefined : () => {
            setSentRequestId(part.requestId);
            resolveUserInput({
              denied: true,
              messageId,
              requestId: part.requestId,
              taskId,
            });
          }}
          outcome={outcome}
          skipLabel={i18n.t("session:turnEventDecisions.skipLabel")}
          tabIndex={open ? -1 : undefined}
          title={i18n.t("session:assistantTrace.questionTitle")}
          totalSteps={
            part.questions.length > 1 ? part.questions.length : undefined
          }
        >
          {part.questions.map((question) => {
            const key = getUserInputAnswerKey(question);
            return (
              <ClarificationField
                disabled={busy || args.readOnly === true}
                key={key}
                onChange={(values) =>
                  setDrafts((previous) => ({ ...previous, [key]: values }))
                }
                question={question}
                values={drafts[key] ?? []}
              />
            );
          })}
        </Clarification>
      )}
    </div>
  );
}
