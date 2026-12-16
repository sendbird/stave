import { useId, useRef, useState, type KeyboardEvent } from "react";
import { MessageCircleQuestion, ShieldAlert } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { Button } from "@/components/ui";
import { Alert } from "@/components/aui/components/Alert";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { IconTile, iconTileGlyphSizes } from "@/components/aui/components/IconTile";
import { Kbd } from "@/components/aui/components/Kbd";
import { PromptTextarea } from "@/components/ai-elements/PromptTextarea";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { agentSurface } from "@/components/aui/recipes/agent-surface";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { sx } from "@/components/aui/utils/stylex";
import { QuestionOptionInlineTextarea, QuestionOptionRow, QuestionOptionTextRow, questionOptionRowStyles } from "@/components/ai-elements/question-option-row";
import {
  TARS_AGENT_ANSWER_MAX_CHARS, tarsAgentAnswers, type TarsAgentAnswerDraft, type TarsAgentQuestion, type TarsAgentRequestItem, type TarsAgentRequestResponse,
} from "@/lib/tars/agent-requests";
import { isTarsDecisionDismissKey } from "./TarsDecisionCard";
import { tarsDecisionStyles as styles } from "./tars-decision.styles";
import { tarsAgentRequestStyles as requestStyles } from "./tars-agent-request.styles";
import type { TarsAgentRequestState } from "./use-tars-agent-requests";

export function tarsRequestSource(item: TarsAgentRequestItem, agentName?: string) {
  const who = item.asker === "helper" ? "helper" : agentName ? "agent" : "work";
  return i18n.t(`shell:tars.request.source.${item.request.kind}.${who}`, { agent: agentName, title: item.title });
}

export interface TarsAgentRequestCardProps {
  item: TarsAgentRequestItem;
  /** The display name of the work's assigned agent, when the work itself asks. */
  agentName?: string;
  state: TarsAgentRequestState;
  /** Another answer is on its way: nothing is sent meanwhile. */
  busy?: boolean;
  /** Absent: the card shows the request without its answer controls. */
  onRespond?: (response: TarsAgentRequestResponse, source: "click" | "key") => void;
  /** "Not now" and Esc: the request keeps waiting and focus goes elsewhere. */
  onDismiss?: () => void;
  /** Opens the task that asked. */
  onOpenTask?: (target: { responsibilityId: string; taskId: string; workspaceId: string }) => void;
}

type RequestKeyEvent = Pick<KeyboardEvent<HTMLElement>, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "defaultPrevented"> & {
  target: unknown; nativeEvent?: { isComposing?: boolean };
};

/**
 * What a key pressed on the card does, scoped to the card like a decision
 * card's keys. Esc leaves the request waiting. An approval has no other key:
 * Enter and the number keys choose nothing, so only its buttons answer it. A
 * question answers on Enter from the card or an option, and on Command or
 * Control with Enter from a text field, where plain Enter adds a line; 1–4
 * pick an option when the request asks one question. Enter on one of the
 * card's buttons stays that button's own press.
 */
export function tarsAgentRequestKeyAction(event: RequestKeyEvent, args: { questions: readonly Pick<TarsAgentQuestion, "options">[]; dismissible: boolean }):
  { kind: "dismiss" } | { kind: "submit" } | { kind: "select"; index: number } | null {
  if (args.dismissible && isTarsDecisionDismissKey(event)) return { kind: "dismiss" };
  if (!args.questions.length || event.altKey || event.shiftKey || event.nativeEvent?.isComposing) return null;
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  const typing = Boolean(target?.closest?.("textarea, input:not([type='radio'])"));
  const modified = event.metaKey || event.ctrlKey;
  if (event.key === "Enter") return (typing ? !modified : modified || Boolean(target?.closest?.("button, a"))) ? null : { kind: "submit" };
  if (modified || typing || args.questions.length !== 1) return null;
  const index = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
  return index >= 0 && index < args.questions[0]!.options.length ? { kind: "select", index } : null;
}

/** One question of a request: its options as a radio group with "Other answer", or a text field when it has none. */
function TarsAgentQuestionField({ question, draft, disabled, name, labelledBy, shortcuts, onDraft }: {
  question: TarsAgentQuestion; draft: TarsAgentAnswerDraft | undefined; disabled: boolean; name: string; labelledBy: string;
  /** Number keys pick an option only when the request asks one question. */
  shortcuts: boolean; onDraft: (draft: TarsAgentAnswerDraft) => void;
}) {
  const { t } = useTranslation(["shell"]);
  const custom = draft && "custom" in draft ? draft.custom : "";
  const fieldLabel = t("shell:tars.request.answerLabel", { question: question.question });
  if (!question.options.length) {
    return <PromptTextarea size="sm" autoResize maxRows={6} rows={2} maxLength={TARS_AGENT_ANSWER_MAX_CHARS} value={custom} disabled={disabled}
      aria-label={fieldLabel} placeholder={t("shell:tars.request.answerPlaceholder")} data-tars-agent-request-text={question.key}
      onChange={(event) => onDraft({ custom: event.target.value })} />;
  }
  return <div role="radiogroup" aria-labelledby={labelledBy} className={sx(questionOptionRowStyles.list, styles.options)} data-tars-agent-request-options={question.key}>
    {question.options.map((option, index) => <QuestionOptionRow key={index} kind="radio" name={name} divided={index > 0} disabled={disabled}
      row={{ value: String(index), label: option.label, description: option.description, recommended: false,
        selected: Boolean(draft && "option" in draft && draft.option === index), shortcut: shortcuts ? index + 1 : null, preview: null }}
      onChange={() => onDraft({ option: index })} />)}
    {question.custom ? <QuestionOptionTextRow filled={Boolean(custom.trim())} disabled={disabled} shortcut={null}>
      <QuestionOptionInlineTextarea xstyle={requestStyles.inlineField}
        maxLength={TARS_AGENT_ANSWER_MAX_CHARS} value={custom} disabled={disabled} aria-label={fieldLabel}
        placeholder={t("shell:tars.request.otherAnswer")} data-tars-agent-request-other={question.key}
        // Typing here is the answer: the picked option gives way to the words.
        onChange={(event) => onDraft({ custom: event.target.value })} />
    </QuestionOptionTextRow> : null}
  </div>;
}

/**
 * An approval or a question an agent of Tars-owned work asks the user, as one
 * dock item: who asks and for which work with the link to their task, the
 * request itself, and its answer. An approval offers Deny and Approve once and
 * no key that chooses for the user: Enter on the card approves nothing. A
 * question answers with Answer (Enter on the card once every question has an
 * answer; Command or Control with Enter from a text field, where Enter adds a
 * line). An answer that was not delivered stays here with why and a retry.
 */
export function TarsAgentRequestCard({ item, agentName, state, busy = false, onRespond, onDismiss, onOpenTask }: TarsAgentRequestCardProps) {
  const { t } = useTranslation(["shell"]);
  const titleId = useId();
  const sourceId = useId();
  const hintId = useId();
  const groupName = useId();
  const cardRef = useRef<HTMLElement>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, TarsAgentAnswerDraft | undefined>>>({});
  const { request, form } = item;
  const approval = form.kind === "approval";
  const questions = form.kind === "options" || form.kind === "text" ? form.questions : [];
  const answers = questions.length ? tarsAgentAnswers(questions, drafts) : null;
  const enabled = Boolean(onRespond) && !busy && !state.sending;
  const respond = (response: TarsAgentRequestResponse, source: "click" | "key") => { if (enabled) onRespond!(response, source); };
  const submit = (source: "click" | "key") => { if (answers) respond({ operation: "answer", answers }, source); };
  const source = tarsRequestSource(item, agentName);
  const title = approval ? t("shell:tars.request.approvalTitle")
    : questions.length === 1 ? questions[0]!.question
      : questions.length ? t("shell:tars.request.questionsTitle", { count: questions.length }) : request.summary || t("shell:tars.request.taskOnly");
  const openTask = onOpenTask ? () => onOpenTask({ responsibilityId: item.responsibilityId, taskId: request.taskId, workspaceId: request.workspaceId }) : undefined;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const action = tarsAgentRequestKeyAction(event, { questions, dismissible: Boolean(onDismiss) });
    if (!action) return;
    // Also keeps the view's own Esc, and a focused option's own activation, from acting on the same press.
    event.preventDefault();
    if (action.kind === "dismiss") onDismiss?.();
    else if (action.kind === "submit") submit("key");
    else {
      setDrafts((current) => ({ ...current, [questions[0]!.key]: { option: action.index } }));
      cardRef.current?.querySelector<HTMLInputElement>(`input[type="radio"][value="${action.index}"]`)?.focus();
    }
  };
  const Icon = approval ? ShieldAlert : MessageCircleQuestion;
  const cut = request.truncated ? <span className={sx(styles.truncation)} data-tars-agent-request-truncated="">{t("shell:tars.decision.card.truncated")}</span> : null;
  const sourceLink = openTask ? <Button type="button" size="2xs" variant="outline" className={sx(requestStyles.sourceLink)} data-tars-agent-request-open-task=""
    onClick={openTask}>{t("shell:tars.request.openSource")}</Button> : null;
  return <section ref={cardRef} role="group" tabIndex={0} aria-labelledby={titleId} aria-describedby={`${sourceId} ${hintId}`} aria-busy={state.sending || undefined}
    className={sx(styles.card, focusRing.ring)} onKeyDown={onKeyDown} data-tars-agent-request={item.ref} data-tars-agent-request-kind={form.kind}
    data-tars-agent-request-state={state.sending ? "sending" : state.error ? "failed" : "waiting"} data-tars-agent-request-asker={item.asker}>
    <div className={sx(styles.confirmHeader)}>
      <IconTile size="sm" tone="warning" xstyle={styles.icon}><Icon aria-hidden size={iconTileGlyphSizes.sm} /></IconTile>
      <div className={sx(styles.heading)}>
        <p id={titleId} className={sx(styles.title)}>{title}</p>
        <div className={sx(styles.subtitle, requestStyles.source)}>
          <span id={sourceId} className={sx(requestStyles.sourceText)} data-tars-agent-request-source="">{source}</span>
          {sourceLink}
        </div>
      </div>
    </div>
    {approval ? <>
      <div className={sx(styles.payload)}>
        {request.toolName ? <p className={sx(styles.payloadLabel)}>{t("shell:tars.decision.card.requestFrom", { tool: request.toolName })}</p> : null}
        {/* The request as the tool wrote it, in the code register. */}
        <pre className={sx(agentSurface.well, styles.command)} data-tars-agent-request-command=""><code className={sx(styles.commandCode)}>{request.summary}</code></pre>
        {cut}
      </div>
      <p className={sx(styles.detail)} data-tars-agent-request-once="">{t("shell:tars.request.onceHint")}</p>
    </> : null}
    {questions.length === 1 ? <TarsAgentQuestionField question={questions[0]!} draft={drafts[questions[0]!.key]} disabled={!enabled} name={groupName} labelledBy={titleId} shortcuts
      onDraft={(draft) => setDrafts((current) => ({ ...current, [questions[0]!.key]: draft }))} /> : null}
    {questions.length > 1 ? <div className={sx(requestStyles.questions)}>
      {questions.map((question, index) => <div key={question.key} className={sx(requestStyles.question)}>
        <p id={`${groupName}-question-${index}`} className={sx(requestStyles.questionText)}>{question.question}</p>
        <TarsAgentQuestionField question={question} draft={drafts[question.key]} disabled={!enabled} name={`${groupName}-${index}`} labelledBy={`${groupName}-question-${index}`}
          shortcuts={false} onDraft={(draft) => setDrafts((current) => ({ ...current, [question.key]: draft }))} />
      </div>)}
    </div> : null}
    {form.kind === "task" ? <p className={sx(styles.detail)} data-tars-agent-request-task-only="">{t("shell:tars.request.taskOnly")}</p> : null}
    {/* Not delivered: the request still waits, with why and the same answer to send again. */}
    {state.error ? <Alert tone="danger" role="alert" xstyle={styles.attempt} title={t("shell:tars.request.notDelivered")} data-tars-agent-request-error=""
      action={state.last && onRespond ? <AuiButton type="button" size="xs" variant="secondary" disabled={!enabled} data-tars-agent-request-retry=""
        onClick={() => respond(state.last!, "click")}>{t("shell:tars.request.retry")}</AuiButton> : undefined}>{state.error}</Alert> : null}
    <div className={sx(styles.footer)}>
      <VisuallyHidden id={hintId}>{t(approval ? "shell:tars.request.approvalKeysHint" : "shell:tars.request.answerKeysHint")}</VisuallyHidden>
      {state.sending ? <VisuallyHidden role="status">{t("shell:tars.request.sending")}</VisuallyHidden> : null}
      <div className={sx(styles.footerActions)}>
        {onDismiss ? <Button type="button" size="xs" variant="ghost" aria-keyshortcuts="Escape" title={t("shell:tars.decision.card.notNowHint")}
          data-tars-agent-request-dismiss="" onClick={onDismiss}>{t("shell:tars.decision.card.notNow")}
          <span className={sx(styles.keys)} aria-hidden="true"><Kbd size="sm">{t("shell:tars.decision.card.escKey")}</Kbd></span></Button> : null}
        {approval ? <>
          <AuiButton type="button" size="xs" variant="secondary" disabled={!enabled} data-tars-agent-request-deny=""
            onClick={() => respond({ operation: "deny" }, "click")}>{t("shell:tars.request.deny")}</AuiButton>
          <AuiButton type="button" size="xs" variant="primary" disabled={!enabled} loading={state.sending && state.last?.operation === "approve"} data-tars-agent-request-approve=""
            onClick={() => respond({ operation: "approve" }, "click")}>{t("shell:tars.request.approveOnce")}</AuiButton>
        </> : null}
        {questions.length ? <AuiButton type="button" size="xs" variant="primary" disabled={!enabled || !answers} loading={state.sending} aria-keyshortcuts="Enter"
          data-tars-agent-request-submit="" onClick={() => submit("click")}>
          {t("shell:tars.decision.card.answer")}
          <span className={sx(styles.keys)} aria-hidden="true">
            {form.kind === "text" ? <Kbd size="sm">{t("shell:tars.request.modifierKey")}</Kbd> : null}<Kbd size="sm">{t("shell:tars.decision.enterKey")}</Kbd>
          </span>
        </AuiButton> : null}
        {form.kind === "task" && openTask ? <AuiButton type="button" size="xs" variant="primary" data-tars-agent-request-open-task-primary=""
          onClick={openTask}>{t("shell:tars.request.openSource")}</AuiButton> : null}
      </div>
    </div>
  </section>;
}
