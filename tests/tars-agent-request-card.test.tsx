import { afterEach, describe, expect, test } from "bun:test";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { tarsAgentRequestKeyAction, TarsAgentRequestCard, type TarsAgentRequestCardProps } from "../src/components/tars/TarsAgentRequestCard";
import { TarsActionRecordLine } from "../src/components/tars/TarsActionRecordLine";
import { TarsDecisionDock } from "../src/components/tars/TarsDecisionDock";
import { addTarsAgentRequestFixtures, type TarsAgentRequestPreview } from "../src/dev/tars-preview/tars-agent-request-fixtures";
import { collectTarsAgentRequests, type TarsAgentRequestItem, type TarsAgentRequestResponse } from "../src/lib/tars/agent-requests";
import type { TarsActionRecord } from "../src/lib/tars/conversation";
import type { TarsSnapshot } from "../src/lib/tars/types";
import { tarsRecordText } from "./tars-record-text";

const NOW = "2026-11-09T00:00:00.000Z";
afterEach(async () => { applyAppLocale("en"); await i18n.changeLanguage("en"); });

const EMPTY: TarsSnapshot = { runtime: "desktop", identity: { id: "personal", name: "Tars", instructions: "", updatedAt: NOW }, pendingDecisions: [], followUps: [], responsibilities: [] };
const itemsOf = (mode: TarsAgentRequestPreview, korean = false) => collectTarsAgentRequests(addTarsAgentRequestFixtures(EMPTY, mode, { start: new Date(NOW), korean }).responsibilities);
const IDLE = { sending: false, error: null, last: null };

/** The props of every element in a rendered tree that carries `attribute`, so a test presses the real handler without a DOM. */
function findProps(tree: ReactNode, attribute: string, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(tree)) { for (const child of tree) findProps(child, attribute, found); return found; }
  if (!isValidElement(tree)) return found;
  const props = tree.props as Record<string, unknown>;
  if (attribute in props) found.push(props);
  findProps(props.children as ReactNode, attribute, found);
  // An alert's action (Retry) is passed as a prop, not a child.
  findProps(props.action as ReactNode, attribute, found);
  return found;
}
function rendered(item: TarsAgentRequestItem, patch: Partial<TarsAgentRequestCardProps> = {}) {
  const sink: { tree: ReactNode } = { tree: null };
  const sent: Array<{ response: TarsAgentRequestResponse; source: string }> = [];
  const opened: unknown[] = [];
  function Capture() {
    sink.tree = TarsAgentRequestCard({ item, state: IDLE, onRespond: (response, source) => sent.push({ response, source }), onDismiss() {},
      onOpenTask: (target) => opened.push(target), ...patch });
    return sink.tree;
  }
  const html = renderToStaticMarkup(createElement(Capture));
  const press = (attribute: string) => (findProps(sink.tree, attribute)[0]?.onClick as (() => void) | undefined)?.();
  return { html, text: tarsRecordText(html), sent, opened, press, root: isValidElement(sink.tree) ? sink.tree.props as Record<string, unknown> : {} };
}
const key = (value: string, patch: Record<string, unknown> = {}, within: string[] = []) => ({ key: value, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false,
  nativeEvent: { isComposing: false }, target: { closest: (selector: string) => within.some((name) => selector.includes(name)) ? {} : null }, ...patch });

describe("an agent's approval in the Tars dock", () => {
  test("shows the tool and the command, who asks for which work, and Deny / Approve once", () => {
    const [item] = itemsOf("approval");
    const view = rendered(item!);
    expect(view.html).toContain('data-tars-agent-request-kind="approval"');
    expect(view.text).toContain("Allow this request?");
    expect(view.text).toContain("A helper task asks for approval · Migrate the invoices table");
    expect(view.text).toContain("Request from Bash");
    expect(view.text).toContain("Run the invoices migration — bun run db:migrate --target invoices");
    expect(view.text).toContain("Approves this request only. Nothing is allowed for later requests.");
    expect(view.text).toContain("Open source task");
    expect(view.text).toContain("Deny");
    expect(view.text).toContain("Approve once");
    // Single use by contract: no standing "always allow" is offered here.
    expect(view.html).not.toContain("data-tars-always-allow");
    expect(view.text.toLowerCase()).not.toContain("always");
  });

  test("its buttons send the user's choice; the link opens the task that asked", () => {
    const [item] = itemsOf("approval");
    const view = rendered(item!);
    view.press("data-tars-agent-request-approve");
    view.press("data-tars-agent-request-deny");
    expect(view.sent).toEqual([{ response: { operation: "approve" }, source: "click" }, { response: { operation: "deny" }, source: "click" }]);
    view.press("data-tars-agent-request-open-task");
    expect(view.opened).toEqual([{ responsibilityId: "requests-migration", taskId: "task-requests-migration-helper", workspaceId: "exec-requests-migration" }]);
  });

  test("no key approves: Enter and the number keys do nothing on the card, and Esc only leaves it waiting", () => {
    const args = { questions: [], dismissible: true };
    for (const pressed of ["Enter", "1", "2", " "]) expect(tarsAgentRequestKeyAction(key(pressed), args)).toBeNull();
    expect(tarsAgentRequestKeyAction(key("Enter", { metaKey: true }), args)).toBeNull();
    expect(tarsAgentRequestKeyAction(key("Escape"), args)).toEqual({ kind: "dismiss" });
    expect(tarsAgentRequestKeyAction(key("Escape"), { questions: [], dismissible: false })).toBeNull();
    // The card itself takes focus in the dock (tabIndex 0), never the Approve button.
    const view = rendered(itemsOf("approval")[0]!);
    expect(view.root).toMatchObject({ role: "group", tabIndex: 0 });
    expect(view.html).not.toContain("autofocus");
    expect(view.html).not.toMatch(/data-tars-agent-request-approve[^>]*aria-keyshortcuts/);
  });

  test("a request cut to fit says so and still links to the task that shows it whole", () => {
    const cut = itemsOf("queue").find((item) => item.request.truncated)!;
    const view = rendered(cut, { agentName: "Debugger" });
    expect(view.html).toContain("data-tars-agent-request-truncated");
    expect(view.text).toContain("Only the start is shown; open its task to read the whole request.");
    expect(view.text).toContain("Debugger asks for approval · Fix the billing export on empty invoice lists");
  });
});

describe("an agent's question in the Tars dock", () => {
  test("an options question shows each option with its note and an Other answer field; nothing is preselected", () => {
    const [item] = itemsOf("options");
    const view = rendered(item!, { agentName: "Debugger" });
    expect(view.html).toContain('data-tars-agent-request-kind="options"');
    expect(view.text).toContain("Which base branch should the fix target?");
    expect(view.text).toContain("Asked by Debugger · Fix the billing export on empty invoice lists");
    expect(view.html).toContain('role="radiogroup"');
    expect(view.text).toContain("main");
    expect(view.text).toContain("Ships with the next regular release.");
    expect(view.text).toContain("release/2.4");
    expect(view.html).toContain('placeholder="Other answer"');
    expect(view.html.match(/type="radio"/g)).toHaveLength(2);
    expect(view.html).not.toMatch(/type="radio"[^>]*checked/);
    // Answer waits for a choice.
    expect(view.html).toMatch(/<button[^>]*disabled[^>]*data-tars-agent-request-submit|data-tars-agent-request-submit[^>]*disabled/);
    view.press("data-tars-agent-request-submit");
    expect(view.sent).toEqual([]);
  });

  test("a free-text question shows a text field and answers with the modifier and Enter", () => {
    const [item] = itemsOf("text");
    const view = rendered(item!, { agentName: "Debugger" });
    expect(view.html).toContain('data-tars-agent-request-kind="text"');
    expect(view.text).toContain("What should an export with no invoices contain?");
    expect(view.html).toContain("<textarea");
    expect(view.html).toContain('placeholder="Type your answer…"');
    expect(view.html).toContain('maxLength="2000"');
    expect(view.html).not.toContain('role="radiogroup"');
    expect(view.text).toContain("Answer");
    const questions = item!.form.kind === "text" ? item!.form.questions : [];
    // Enter in the field adds a line; with Command or Control it answers.
    expect(tarsAgentRequestKeyAction(key("Enter", {}, ["textarea"]), { questions, dismissible: true })).toBeNull();
    expect(tarsAgentRequestKeyAction(key("Enter", { metaKey: true }, ["textarea"]), { questions, dismissible: true })).toEqual({ kind: "submit" });
    expect(tarsAgentRequestKeyAction(key("Enter", { ctrlKey: true }, ["textarea"]), { questions, dismissible: true })).toEqual({ kind: "submit" });
    // Typing a digit in the field is typing, never a choice; an IME composition is left alone.
    expect(tarsAgentRequestKeyAction(key("1", {}, ["textarea"]), { questions, dismissible: true })).toBeNull();
    expect(tarsAgentRequestKeyAction(key("Enter", { metaKey: true, nativeEvent: { isComposing: true } }, ["textarea"]), { questions, dismissible: true })).toBeNull();
  });

  test("number keys pick an option of a single question; Enter answers from the card, not from one of its buttons", () => {
    const [item] = itemsOf("options");
    const questions = item!.form.kind === "options" ? item!.form.questions : [];
    const args = { questions, dismissible: true };
    expect(tarsAgentRequestKeyAction(key("2"), args)).toEqual({ kind: "select", index: 1 });
    expect(tarsAgentRequestKeyAction(key("3"), args)).toBeNull();
    expect(tarsAgentRequestKeyAction(key("Enter"), args)).toEqual({ kind: "submit" });
    expect(tarsAgentRequestKeyAction(key("Enter", {}, ["button"]), args)).toBeNull();
    expect(tarsAgentRequestKeyAction(key("1"), { questions: [...questions, ...questions], dismissible: true })).toBeNull();
  });

  test("a question only its task can answer says so and offers the task instead of a form", () => {
    const [item] = itemsOf("task");
    const view = rendered(item!, { agentName: "Debugger" });
    expect(view.html).toContain('data-tars-agent-request-kind="task"');
    expect(view.text).toContain("This question can only be answered in its task.");
    expect(view.html).not.toContain("data-tars-agent-request-submit");
    expect(view.html).not.toContain('role="radiogroup"');
    view.press("data-tars-agent-request-open-task-primary");
    expect(view.opened).toEqual([{ responsibilityId: "requests-billing", taskId: "task-requests-billing", workspaceId: "exec-requests-billing" }]);
  });
});

describe("delivery and the record", () => {
  test("an answer that was not delivered keeps the item with why and a retry of the same answer", () => {
    const [item] = itemsOf("approval");
    const view = rendered(item!, { state: { sending: false, error: "Stave could not confirm this change. Check the work, then try again.", last: { operation: "approve" } } });
    expect(view.html).toContain('data-tars-agent-request-state="failed"');
    expect(view.html).toContain('role="alert"');
    expect(view.text).toContain("Check your response");
    expect(view.text).toContain("Stave could not confirm this change. Check the work, then try again.");
    view.press("data-tars-agent-request-retry");
    expect(view.sent).toEqual([{ response: { operation: "approve" }, source: "click" }]);
    // The request itself is still there to answer differently.
    expect(view.text).toContain("Deny");
  });

  test("while an answer is on its way nothing else can be sent", () => {
    const [item] = itemsOf("approval");
    const view = rendered(item!, { state: { sending: true, error: null, last: { operation: "approve" } } });
    expect(view.html).toContain('data-tars-agent-request-state="sending"');
    expect(view.html).toContain('aria-busy="true"');
    view.press("data-tars-agent-request-deny");
    expect(view.sent).toEqual([]);
  });

  test("after an answer the conversation keeps one line: who did it, what, and for which work", () => {
    const record: TarsActionRecord = { requestId: "request:1", source: "click", requestHash: "a".repeat(64), status: "applied", error: null, reason: null, revision: 2, createdAt: NOW, updatedAt: NOW,
      action: { kind: "control", responsibilityId: "requests-migration", expectedRevision: 2, operation: "approve", input: { requestRef: "preview-request-approval" } } };
    const html = renderToStaticMarkup(createElement(TarsActionRecordLine, { record, title: "Migrate the invoices table" }));
    expect(html).toContain('data-tars-action-record="applied"');
    expect(html).toContain('data-tars-record-source="click"');
    const text = tarsRecordText(html);
    expect(text).toContain("Approve request");
    expect(text).toContain("Migrate the invoices table");
    expect(text).toContain("Applied");
  });

  test("Korean reads the same card in Korean", async () => {
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    const approval = rendered(itemsOf("approval", true)[0]!);
    expect(approval.text).toContain("이 요청을 허용할까요?");
    expect(approval.text).toContain("보조 Task의 승인 요청 · Migrate the invoices table");
    expect(approval.text).toContain("이번만 승인");
    expect(approval.text).toContain("거절");
    expect(approval.text).toContain("요청한 작업 열기");
    const question = rendered(itemsOf("options", true)[0]!, { agentName: "Debugger" });
    expect(question.text).toContain("Debugger의 질문 · Fix the billing export on empty invoice lists");
    expect(question.html).toContain('placeholder="다른 답변"');
  });
});

describe("the dock with agents' requests", () => {
  test("four waiting items use the existing pager, one form at a time", () => {
    const items = itemsOf("queue").map((item) => ({ id: item.id, label: item.request.summary, node: createElement(TarsAgentRequestCard, { item, state: IDLE }) }));
    const html = renderToStaticMarkup(createElement(TarsDecisionDock, { items, busy: false, onEmptyFocus() {}, onDismiss() {} }));
    expect(tarsRecordText(html)).toContain("Waiting · 1 of 4");
    expect(html.match(/data-tars-dock-item=/g)).toHaveLength(4);
    expect(html.match(/data-tars-dock-item="[^"]+" hidden|hidden="" data-tars-dock-item/g)).toHaveLength(3);
    expect(html).toContain("data-tars-dock-previous");
    expect(html).toContain("data-tars-dock-next");
  });
});
