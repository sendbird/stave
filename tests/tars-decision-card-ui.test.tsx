import { afterEach, describe, expect, test } from "bun:test";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { describeTarsDecisionTarget, handleTarsDecisionKey, handleTarsQuestionKey, isTarsDecisionDismissKey, TarsDecisionCard, type TarsDecisionCardContext } from "../src/components/tars/TarsDecisionCard";
import type { TarsResponsibility } from "../src/lib/tars/types";
import { tarsDecisionKeyChoice, tarsQuestionKeyAction, tarsUnverifiedOptions, type TarsDecisionView } from "../src/lib/tars/decisions";
import { tarsRecordText } from "./tars-record-text";
import type { TarsDecisionAnswer } from "../src/lib/tars/conversation";

const NOW = "2026-11-05T00:00:00.000Z";
afterEach(async () => { applyAppLocale("en"); await i18n.changeLanguage("en"); });

const ask = (patch: Partial<TarsDecisionView> = {}): TarsDecisionView => ({ id: "ask:message:0", kind: "ask", messageId: "message", actionIndex: 0,
  question: "Should I pause the release check?", targets: [{ responsibilityId: "goal", expectedRevision: 2 }],
  options: [{ kind: "control", control: { responsibilityId: "goal", expectedRevision: 2, operation: "pause" }, label: "Pause it now", rationale: "Staging first." },
    { kind: "reply", label: "Keep it running", rationale: "It does not depend on staging." }],
  recommended: 1, state: "waiting", why: null, checked: true, answer: null, failure: null, latest: true, record: null, since: NOW, reask: false, reasked: false, ...patch });
const unverified = (patch: Partial<TarsDecisionView> = {}): TarsDecisionView => ({ id: "unverified:goal:4", kind: "unverifiedCompletion", messageId: null,
  actionIndex: null, question: null, targets: [{ responsibilityId: "goal", expectedRevision: 4 }], options: tarsUnverifiedOptions("goal", 4),
  recommended: null, state: "waiting", why: null, checked: true, answer: null, failure: null, latest: true, record: null, since: NOW, reask: false, reasked: false, ...patch });
const titleOf = () => "Release check";

/** Renders the card and returns its root element's props, so a test presses the real key handler without a DOM. */
function rendered(decision: TarsDecisionView, onAnswer: (index: number, source: string) => void = () => {}, context: TarsDecisionCardContext = {}) {
  const sink: { tree: ReactNode } = { tree: null };
  function Capture() { sink.tree = TarsDecisionCard({ decision, titleOf, ...context, onAnswer: (_view, index, source) => onAnswer(index, source) }); return sink.tree; }
  const html = renderToStaticMarkup(createElement(Capture));
  return { html, tree: sink.tree, root: isValidElement(sink.tree) ? sink.tree.props as { onKeyDown?: (event: unknown) => void; tabIndex?: number; role?: string } : null };
}
/** The props of the first element in a rendered tree that carries `attribute`, so a test presses its real handler. */
function findProp(tree: ReactNode, attribute: string): Record<string, unknown> | null {
  if (Array.isArray(tree)) { for (const child of tree) { const found = findProp(child, attribute); if (found) return found; } return null; }
  if (!isValidElement(tree)) return null;
  const props = tree.props as Record<string, unknown>;
  return attribute in props ? props : findProp(props.children as ReactNode, attribute);
}
const key = (value: string, patch: Record<string, unknown> = {}) => {
  let prevented = false;
  return { event: { key: value, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: null, nativeEvent: { isComposing: false },
    preventDefault: () => { prevented = true; }, ...patch }, prevented: () => prevented };
};
/** The opening tag of the first button carrying `attribute`, so a test reads its attributes in any order. */
const buttonTag = (html: string, attribute: string) => html.match(new RegExp(`<button[^>]*${attribute}[^>]*>`))?.[0] ?? "";
const focusedOption = (index: number) => ({ closest: () => ({ getAttribute: () => String(index) }) });
/** A key pressed on one of the card's own buttons (Answer, Not now). */
const onButton = { closest: (selector: string) => selector.includes("button") ? {} : null };

describe("decision card keys", () => {
  test("1–4 choose that option, Enter the focused option or else the recommended one; other keys choose nothing", () => {
    const decision = ask();
    expect(tarsDecisionKeyChoice("1", decision, null)).toBe(0);
    expect(tarsDecisionKeyChoice("2", decision, null)).toBe(1);
    expect(tarsDecisionKeyChoice("3", decision, null)).toBeNull();
    expect(tarsDecisionKeyChoice("Enter", decision, null)).toBe(1);
    expect(tarsDecisionKeyChoice("Enter", decision, 0)).toBe(0);
    expect(tarsDecisionKeyChoice("Enter", unverified(), null)).toBeNull();
    expect(tarsDecisionKeyChoice("a", decision, null)).toBeNull();
  });

  test("a question's options are a radio group: 1–4 choose without answering, Enter answers the chosen option", () => {
    const decision = ask();
    expect(tarsQuestionKeyAction("1", decision, 1)).toEqual({ kind: "select", index: 0 });
    expect(tarsQuestionKeyAction("2", decision, null)).toEqual({ kind: "select", index: 1 });
    expect(tarsQuestionKeyAction("3", decision, 1)).toBeNull();
    expect(tarsQuestionKeyAction("Enter", decision, 0)).toEqual({ kind: "answer", index: 0 });
    // Nothing chosen (no recommendation): Enter answers nothing.
    expect(tarsQuestionKeyAction("Enter", unverified(), null)).toBeNull();
    expect(tarsQuestionKeyAction("a", decision, 0)).toBeNull();
    const calls: Array<[string, number]> = [];
    const handlers = { select: (index: number) => calls.push(["select", index]), answer: (index: number) => calls.push(["answer", index]) };
    const press = (value: string, patch: Record<string, unknown> = {}) => { const entry = key(value, patch); handleTarsQuestionKey(entry.event as never, decision, 0, handlers); return entry.prevented(); };
    expect(press("2")).toBe(true);
    expect(press("Enter")).toBe(true);
    // Enter on Answer or Not now stays that button's own press; modifiers and composition are ignored.
    expect(press("Enter", { target: onButton })).toBe(false);
    expect(press("1", { metaKey: true })).toBe(false);
    expect(press("1", { nativeEvent: { isComposing: true } })).toBe(false);
    expect(calls).toEqual([["select", 1], ["answer", 0]]);
  });

  test("the key handler sits on the focusable card, so only keys pressed while it has focus act; the recommended option starts chosen", () => {
    const answers: Array<[number, string]> = [];
    const { root } = rendered(ask(), (index, source) => answers.push([index, source]));
    // The card is the focus scope: a focusable group with its own handler, never a window listener.
    expect(root).toMatchObject({ role: "group", tabIndex: 0 });
    const press = (value: string, patch: Record<string, unknown> = {}) => { const entry = key(value, patch); root!.onKeyDown!(entry.event); return entry.prevented(); };
    // 1 only chooses; Enter answers the chosen option, which starts as the recommended one.
    expect(press("1")).toBe(true);
    expect(answers).toEqual([]);
    expect(press("Enter")).toBe(true);
    expect(press("Enter", { target: onButton })).toBe(false);
    expect(press("1", { metaKey: true })).toBe(false);
    expect(press("2", { nativeEvent: { isComposing: true } })).toBe(false);
    expect(press("9")).toBe(false);
    expect(answers).toEqual([[1, "key"]]);
    // A confirmation's one control is the choice itself, so its key answers at once.
    const confirmed: Array<[number, string]> = [];
    const confirm = rendered(proposal("pause"), (index, source) => confirmed.push([index, source]));
    const entry = key("1");
    confirm.root!.onKeyDown!(entry.event);
    expect(confirmed).toEqual([[0, "key"]]);
    const direct: number[] = [];
    handleTarsDecisionKey(key("Enter", { target: focusedOption(0) }).event as never, proposal("cancel"), (index) => direct.push(index));
    expect(direct).toEqual([0]);
    // Enter on another control in the card (Details, the work chip, Open task, Not now) presses that control and confirms nothing.
    const onControl = key("Enter", { target: { closest: (selector: string) => selector.includes("button") ? {} : null } });
    handleTarsDecisionKey(onControl.event as never, proposal("pause"), (index) => direct.push(index));
    expect(onControl.prevented()).toBe(false);
    expect(direct).toEqual([0]);
  });
});

describe("decision card states", () => {
  test("waiting: the question as the title, each option as a radio row with its label, why on its own line and its key, and Answer", () => {
    const { html } = rendered(ask());
    expect(html).toContain('data-tars-decision-state="waiting"');
    expect(html).toContain("Should I pause the release check?");
    expect(html).toContain("About Release check");
    // The buttons already say it waits: no waiting badge.
    expect(html).not.toContain("Waiting for your answer");
    expect(html).toContain('role="radiogroup"');
    expect((html.match(/type="radio"/g) ?? []).length).toBe(2);
    expect(tarsRecordText(html)).toContain("Pause it now Staging first.");
    expect(tarsRecordText(html)).toContain("Keep it running Recommended It does not depend on staging.");
    // The recommended option starts chosen, so Enter or Answer sends it; the other waits for a choice.
    expect(html).toMatch(/checked="" value="1"/);
    expect(html).not.toMatch(/checked="" value="0"/);
    expect(html).toContain('aria-keyshortcuts="1"');
    expect(html).toContain('aria-keyshortcuts="2"');
    expect(html).toMatch(/<button[^>]*aria-keyshortcuts="Enter"[^>]*data-tars-decision-submit=""/);
    // Two option keys and Answer's Enter.
    expect((html.match(/<kbd/g) ?? []).length).toBe(3);
    expect(html).toContain("press 1–2 or the arrow keys to choose, then Enter to answer. The recommended answer is chosen to start.");
  });

  test("answered folds to one record line with the option and how it was given; invalid says why and offers nothing", () => {
    const answer: TarsDecisionAnswer = { decisionId: "ask:message:0", optionIndex: 1, source: "words", effect: { kind: "reply" }, label: "Keep it running",
      status: "applied", reason: null, error: null, actRequestId: null, messageId: "answer", revision: 2, createdAt: NOW, updatedAt: NOW };
    const answered = rendered(ask({ state: "answered", answer })).html;
    // Who answered and how is the person glyph's sentence, not a source word in the line.
    expect(tarsRecordText(answered)).toContain("Keep it running Should I pause the release check? Answered");
    expect(answered).toContain('data-tars-record-actor="you"');
    expect(answered).toContain('aria-label="You answered in the conversation"');
    expect(answered).not.toContain("<button");
    const invalid = rendered(ask({ state: "invalid", why: "targetMoved", reask: true })).html;
    expect(invalid).toContain("No longer valid: the work changed after this was asked.");
    expect(invalid).toContain("Tars will check whether this question is still needed.");
    expect(invalid).not.toContain("<button");
    expect(rendered(ask({ state: "invalid", why: "targetEnded", reasked: true })).html).toContain("Tars asked again below.");
    const rejected = rendered(ask({ state: "answered", answer: { ...answer, optionIndex: 0, label: "Pause it now", source: "click", status: "rejected", reason: "stale", error: "Stale." } })).html;
    expect(tarsRecordText(rejected)).toContain("Pause it now Should I pause the release check? Not applied");
    expect(rejected).toContain("This work changed after you last saw it.");
  });

  test("an unverified completion offers Accept as done, Cancel responsibility and new verification work, none recommended", async () => {
    const { html } = rendered(unverified());
    // A confirmation leads with what it is, then the work it is about, and marks the effects it cannot undo.
    expect(html).toContain("Stave could not verify this completion");
    expect(html).toContain("Release check");
    expect(html).toContain("Can&#x27;t be undone");
    for (const label of ["Accept as done", "Cancel work", "Ask Tars for new verification work"]) expect(html).toContain(label);
    expect(html).toContain("Nothing runs until you send it.");
    // Nothing is recommended, so nothing starts chosen and Answer waits for a choice.
    expect(html).not.toContain('checked=""');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-tars-decision-submit=""/);
    expect(html).toContain("press 1–3 or the arrow keys to choose, then Enter to answer.");
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    const korean = rendered(unverified()).html;
    expect(korean).toContain("완료를 확인하지 못했습니다");
    expect(korean).toContain("Tars에게 새 검증 작업 요청");
  });

  test("a refused attempt is an inline alert under the open options, not a record; a proposed cancel has no Enter hint", () => {
    const failure: TarsDecisionAnswer = { decisionId: "unverified:goal:4", optionIndex: 1, source: "click", effect: { kind: "control", responsibilityId: "goal", expectedRevision: 4, operation: "cancel" },
      label: null, status: "rejected", reason: "unknown", error: "Unreachable.", actRequestId: "answer:unverified:goal:4", messageId: null, revision: 2, createdAt: NOW, updatedAt: NOW };
    const html = rendered(unverified({ failure })).html;
    // One alert: what was not applied and why, after the options and before the footer; no record row inside the card.
    expect(html).toMatch(/<div[^>]*data-tars-decision-attempt="rejected"[^>]*role="status"/);
    expect(html).toContain('data-tars-record-source="click"');
    expect(html).toContain("Not applied: Cancel work");
    expect(html).toContain("Tars could not do this. Check the work’s current state and try again.");
    expect(html).not.toContain("data-tars-record-state");
    expect(html.indexOf("data-tars-decision-options")).toBeLessThan(html.indexOf("data-tars-decision-attempt"));
    expect(html.indexOf("data-tars-decision-attempt")).toBeLessThan(html.indexOf("data-tars-decision-submit"));
    // The options are radios; nothing is known about where this runs, so there is no Details and the only button is Answer.
    expect((html.match(/<button/g) ?? []).length).toBe(1);
    expect((html.match(/type="radio"/g) ?? []).length).toBe(3);
    const cancel = rendered(ask({ id: "confirm:message:0", kind: "confirm", question: null, recommended: null,
      options: [{ kind: "control", control: { responsibilityId: "goal", expectedRevision: 2, operation: "cancel" }, label: null, rationale: null }] })).html;
    expect(cancel).toContain("press 1 to confirm.");
    expect(cancel).not.toContain("Enter</kbd>");
    expect(cancel).toContain('aria-keyshortcuts="1"');
  });

  test("without a snapshot the options are shown but cannot be chosen or answered", () => {
    const { html } = rendered(ask({ checked: false }));
    expect((html.match(/<input[^>]*type="radio"[^>]*\sdisabled=""/g) ?? []).length).toBe(2);
    expect((html.match(/<button[^>]*\sdisabled=""/g) ?? []).length).toBe(1);
  });
});

const proposal = (operation: "cancel" | "pause") => ask({ id: "confirm:message:0", kind: "confirm", question: null, recommended: operation === "pause" ? 0 : null,
  targets: [{ responsibilityId: "goal", expectedRevision: 3 }],
  options: [{ kind: "control", control: { responsibilityId: "goal", expectedRevision: 3, operation }, label: null, rationale: null }] });
const goal = { id: "goal", title: "Release check", repositoryPath: "/tmp/work/stave-app", workspaceId: "home", executionWorkspaceId: "exec-1" } as TarsResponsibility;
const context: TarsDecisionCardContext = { rowOf: (id) => id === "goal" ? goal : undefined, workspaceNameOf: (id) => id === "exec-1" ? "Release branch" : undefined };

describe("confirmation card", () => {
  test("a completed task's follow-up confirmation identifies its repository and execution branch", () => {
    const decision = ask({ id: "confirm:message:1", kind: "confirm", question: null, targets: [{ responsibilityId: "goal", expectedRevision: 3 }],
      options: [{ kind: "control", control: { responsibilityId: "goal", expectedRevision: 3, operation: "requestChanges", input: { text: "Fix checkout" } }, label: null, rationale: null }] });
    const { html } = rendered(decision, () => {}, { ...context, rowOf: () => ({ ...goal, state: "completed", branchName: "fix/checkout" }) });
    expect(html).toContain('data-tars-decision-rows="repository,branch,workspace"');
    expect(html).toContain("fix/checkout");
  });

  test("a proposed cancel leads with what will happen: the title, the work, the effect; where it runs waits behind Details", () => {
    const { html } = rendered(proposal("cancel"), () => {}, context);
    // Effect first: title, then the work, then the effect sentence, before Details and the buttons.
    const order = ["Cancel this work?", "Release check", "data-tars-decision-effect", "data-tars-decision-details", "data-tars-decision-option"].map((text) => html.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toMatch(/data-tars-decision-effect="">Ends Tars&#x27;s supervision. Changes already made stay.</);
    expect(html).toContain('data-tars-decision-risk="irreversible"');
    // "Can't be undone" once, in the header; no waiting badge.
    expect(html.match(/Can&#x27;t be undone/g)?.length).toBe(1);
    expect(html).not.toContain("Awaiting your confirmation");
    // Details is collapsed: its trigger says so and its rows (repository, workspace) sit in the closed panel.
    expect(html).toContain('data-tars-decision-details="closed"');
    expect(buttonTag(html, "data-tars-decision-details-toggle")).toContain('aria-expanded="false"');
    expect(html).toMatch(/data-tars-decision-details-toggle=""[^>]*>(?:(?!<\/button>).)*Details/);
    expect(html).toContain('data-tars-decision-rows="repository,workspace"');
    expect(html).toContain('title="/tmp/work/stave-app"');
    // The revision binds the decision for the host; people never see it as a row.
    expect(html).toContain('data-tars-decision-revision="3"');
    expect(html).not.toContain(">r3<");
    // The main action is the primary button in the danger tone, named by its verb, keyed 1 only: no Enter default for an irreversible effect.
    const confirm = buttonTag(html, 'data-tars-decision-option="0"');
    for (const attribute of ['data-variant="primary"', 'data-tone="danger"', 'aria-keyshortcuts="1"']) expect(confirm).toContain(attribute);
    expect(html).toMatch(/data-tars-decision-option="0"[^>]*>(?:(?!<\/button>).)*Cancel work/);
    expect(html).not.toContain("Enter</kbd>");
    expect(html).not.toContain(">Confirm<");
  });

  test("a reversible confirm's button is the neutral primary with Enter, named by what it does", () => {
    const { html } = rendered(proposal("pause"), () => {}, context);
    const confirm = buttonTag(html, 'data-tars-decision-option="0"');
    for (const attribute of ['data-variant="primary"', 'data-tone="default"', 'aria-keyshortcuts="1 Enter"']) expect(confirm).toContain(attribute);
    expect(html).toMatch(/data-tars-decision-option="0"[^>]*>(?:(?!<\/button>).)*Pause/);
    expect(html).toContain("Enter</kbd>");
    expect(html).not.toContain("data-tars-decision-risk-tag");
  });

  test("a reversible proposal has no risk tag; unknown target rows are left out, never guessed", () => {
    const { html } = rendered(proposal("pause"));
    expect(html).toContain("Pause this work?");
    expect(html).not.toContain("data-tars-decision-risk-tag");
    // Nothing known about where it runs: no Details at all.
    expect(html).not.toContain("data-tars-decision-rows");
    expect(describeTarsDecisionTarget(proposal("pause"), {})).toEqual({ repository: null, repositoryPath: null, workspace: null, revision: 3 });
    // The execution workspace names the place, falling back to the request's own workspace.
    expect(describeTarsDecisionTarget(proposal("pause"), { rowOf: () => ({ ...goal, executionWorkspaceId: null }), workspaceNameOf: (id) => id === "home" ? "Home" : undefined }).workspace).toBe("Home");
  });

  test("Not now and Esc leave the decision waiting and hand focus away; without a place to go there is neither", () => {
    let dismissed = 0;
    const answers: unknown[] = [];
    const withDismiss = rendered(proposal("cancel"), (index, source) => answers.push([index, source]), { ...context, onDismiss: () => { dismissed++; } });
    expect(withDismiss.html).toContain("Not now");
    expect(withDismiss.html).toContain('aria-keyshortcuts="Escape"');
    expect(withDismiss.html).toContain("Esc</kbd>");
    const escape = key("Escape");
    withDismiss.root!.onKeyDown!(escape.event);
    expect(escape.prevented()).toBe(true);
    expect(dismissed).toBe(1);
    expect(answers).toEqual([]);
    // A modified or composing Esc is not the dismiss key.
    expect(isTarsDecisionDismissKey({ key: "Escape", altKey: false, ctrlKey: false, metaKey: true, shiftKey: false, defaultPrevented: false })).toBe(false);
    expect(isTarsDecisionDismissKey({ key: "Escape", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, nativeEvent: { isComposing: true } })).toBe(false);
    expect(isTarsDecisionDismissKey({ key: "Escape", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: true })).toBe(false);
    const without = rendered(proposal("cancel"));
    expect(without.html).not.toContain("Not now");
    const passThrough = key("Escape");
    without.root!.onKeyDown!(passThrough.event);
    expect(passThrough.prevented()).toBe(false);
  });

  test("an approval whose request was cut says so under it and opens the task that shows it whole", async () => {
    const summary = "Run the release script — set -e\necho step-0 && echo step-1…";
    const approve = ask({ id: "confirm:message:0", kind: "confirm", question: null, recommended: null, targets: [{ responsibilityId: "goal", expectedRevision: 3 }],
      options: [{ kind: "control", control: { responsibilityId: "goal", expectedRevision: 3, operation: "approve", input: { requestRef: "ref-cut" } }, label: null, rationale: null }] });
    const row = { ...goal, pendingRequests: [{ kind: "approval", ref: "ref-cut", requestId: "approval-1", messageId: "m1", taskId: "helper-task",
      workspaceId: "exec-1", toolName: "Bash", summary, truncated: true }] } as TarsResponsibility;
    const opened: unknown[] = [];
    const cut = rendered(approve, () => {}, { ...context, rowOf: () => row, onOpenTask: (target) => opened.push(target) });
    expect(cut.html).toContain('data-tars-decision-rows="repository,workspace"');
    // The request is labelled with its tool and shown in a code block (mono, wrapped): it ends in the mark, keeps its line break,
    // and the note says only its start is shown.
    expect(cut.html).toContain("Request from Bash");
    expect(cut.html).toMatch(/<pre[^>]*data-tars-decision-command=""><code[^>]*>Run the release script — set -e\necho step-0 &amp;&amp; echo step-1…<\/code><\/pre>/);
    expect(cut.html.indexOf("data-tars-decision-command")).toBeLessThan(cut.html.indexOf("data-tars-decision-truncated"));
    expect(cut.html).toContain('data-tars-decision-truncated=""');
    expect(cut.html).toContain("Only the start is shown; open its task to read the whole request.");
    expect(cut.html).toContain('data-tars-decision-open-task=""');
    const button = findProp(cut.tree, "data-tars-decision-open-task") as { onClick: () => void };
    button.onClick();
    expect(opened).toEqual([{ responsibilityId: "goal", taskId: "helper-task", workspaceId: "exec-1" }]);
    // Without a way to open the task the card still says it was cut; a whole request says nothing.
    expect(rendered(approve, () => {}, { ...context, rowOf: () => row }).html).not.toContain("data-tars-decision-open-task");
    expect(rendered(approve, () => {}, { ...context, rowOf: () => row }).html).toContain('data-tars-decision-truncated=""');
    const whole = { ...row, pendingRequests: [{ ...row.pendingRequests![0]!, summary: "Run the test suite — bun test", truncated: undefined }] } as TarsResponsibility;
    expect(rendered(approve, () => {}, { ...context, rowOf: () => whole, onOpenTask: () => {} }).html).not.toContain("data-tars-decision-truncated");
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    expect(rendered(approve, () => {}, { ...context, rowOf: () => row, onOpenTask: () => {} }).html).toContain("앞부분만 보이므로 전체 요청은 작업에서 확인하세요.");
  });

  test("Korean confirmation copy", async () => {
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    const { html } = rendered(proposal("cancel"), () => {}, { ...context, onDismiss: () => {} });
    for (const text of ["이 작업을 취소하시겠습니까?", "되돌릴 수 없음", "세부 정보", "저장소", "워크스페이스", "작업 취소", "나중에"]) expect(html).toContain(text);
    expect(html).not.toContain("리비전");
  });
});

describe("dismissing a decision card", () => {
  const closure = (patch: Partial<TarsDecisionAnswer> = {}): TarsDecisionAnswer => ({ decisionId: "ask:message:0", optionIndex: 0, source: "click", effect: { kind: "dismiss" },
    label: null, status: "applied", reason: null, error: null, actRequestId: null, messageId: null, revision: 1, createdAt: NOW, updatedAt: NOW, ...patch });

  test("every waiting card offers Dismiss beside Not now; pressing it closes that decision by click and answers nothing", () => {
    const closed: Array<[string, string]> = [];
    const answers: number[] = [];
    for (const decision of [ask(), unverified()]) {
      const { html, tree } = rendered(decision, (index) => answers.push(index), { onDismiss: () => {}, onDismissDecision: (view, source) => closed.push([view.id, source]) });
      expect(buttonTag(html, "data-tars-decision-close")).toContain(">");
      expect(html).toContain("Dismiss");
      (findProp(tree, "data-tars-decision-close")!.onClick as () => void)();
    }
    expect(closed).toEqual([["ask:message:0", "click"], ["unverified:goal:4", "click"]]);
    expect(answers).toEqual([]);
    // Without the handler, the card offers no Dismiss.
    expect(rendered(ask()).html).not.toContain("data-tars-decision-close");
  });

  test("a dismissed card folds to one record line: what waited, Dismissed and how; Stave's own choice says the work stays blocked", async () => {
    const dismissed = rendered(ask({ state: "dismissed", closure: closure() })).html;
    expect(dismissed).toContain('data-tars-decision-closure="dismissed"');
    expect(dismissed).toContain('data-tars-record-source="click"');
    expect(tarsRecordText(dismissed)).toContain("Dismissed");
    expect(dismissed).not.toContain("data-tars-decision-option");
    const blocked = rendered(unverified({ state: "dismissed", closure: closure({ decisionId: "unverified:goal:4", source: "key" }) })).html;
    expect(blocked).toContain("The work stays blocked. Its controls are in the tray.");
    const withdrawn = rendered(ask({ state: "withdrawn", closure: closure({ source: "tars", effect: { kind: "withdraw", messageId: "later", actionIndex: 0 } }) })).html;
    expect(withdrawn).toContain('data-tars-record-actor="tars"');
    expect(tarsRecordText(withdrawn)).toContain("Withdrawn by Tars");
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    expect(tarsRecordText(rendered(ask({ state: "dismissed", closure: closure() })).html)).toContain("닫음");
    expect(rendered(ask(), () => {}, { onDismissDecision: () => {} }).html).toContain("닫기");
  });
});

describe("Tars question preview", () => {
  test("names the recommended choice with the answer rows' chip and no bold markup", async () => {
    const { TarsQuestionPreview } = await import("../src/components/tars/TarsQuestionPreview");
    const html = renderToStaticMarkup(createElement(TarsQuestionPreview, { question: {
      question: "What should happen to the release?",
      options: [{ label: "Wait for staging", rationale: "The release check queries the deployment." },
        { label: "Keep working", rationale: "Documentation can proceed now." }],
      recommended: 0,
      priorEvidence: "The deployment log shows staging is still running.",
    } }));
    expect(html).not.toContain("<strong");
    expect(html).not.toContain("· Recommended");
    expect(html).toMatch(/data-slot="badge"[^>]*>Recommended<|>Recommended</);
    expect(html.match(/Recommended/g)).toHaveLength(1);
    expect(tarsRecordText(html)).toContain("Prior evidence The deployment log shows staging is still running.");
  });
});

describe("a question about a request waiting in a task", () => {
  // Two works with the same title, each with one ordinary question waiting in its own workspace's task.
  const pending = (ref: string, workspaceId: string, taskId: string) => ({ kind: "question" as const, ref, requestId: "provider-1", messageId: "m1", taskId,
    workspaceId, toolName: "AskUserQuestion", summary: "Which environment?", questions: [{ key: "env", question: "Which environment?", options: ["staging", "prod"] }] });
  const work = (id: string, workspaceId: string, ref: string) => ({ id, title: "Payment flow", taskId: `task-${id}`, workspaceId, executionWorkspaceId: workspaceId,
    revision: 4, state: "waiting", pendingRequests: [pending(ref, workspaceId, `task-${id}`)] }) as unknown as TarsResponsibility;
  const a = work("work-a", "ws-a", "ref-a");
  const b = work("work-b", "ws-b", "ref-b");
  const rows = new Map([[a.id, a], [b.id, b]]);
  const names: Record<string, string> = { "ws-a": "Workspace A", "ws-b": "Workspace B" };
  const question = (target: TarsResponsibility, ref: string, id: string) => ask({ id, question: "Which environment should I verify in?",
    targets: [{ responsibilityId: target.id, expectedRevision: 4 }], recommended: null,
    options: [{ kind: "control", control: { responsibilityId: target.id, expectedRevision: 4, operation: "answer", input: { requestRef: ref, answers: { env: "staging" } } }, label: "Staging", rationale: "Safer." },
      { kind: "reply", label: "Ask me later", rationale: "Not sure yet." }] });
  const base: TarsDecisionCardContext = { rowOf: (id) => rows.get(id), workspaceNameOf: (id) => names[id] };

  test("names the workspace and task the request waits in, and says no reason was recorded when none was", async () => {
    const first = rendered(question(a, "ref-a", "ask:m:0"), () => {}, base);
    const second = rendered(question(b, "ref-b", "ask:m:1"), () => {}, base);
    expect(first.html).toContain('data-tars-decision-request="ref-a"');
    expect(tarsRecordText(first.html)).toContain("Workspace A · Release check");
    expect(tarsRecordText(second.html)).toContain("Workspace B · Release check");
    expect(first.html).toContain('data-tars-decision-hold="none"');
    expect(tarsRecordText(first.html)).toContain("No reason recorded");
    // The "About …" line gives way to the request's place: never both.
    expect(first.html).not.toContain("About Release check");
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    expect(tarsRecordText(rendered(question(a, "ref-a", "ask:m:0"), () => {}, base).html)).toContain("사유 기록 없음");
  });

  test("a hold reason shows only when the host recorded one for the same request", () => {
    const holdReasonOf: TarsDecisionCardContext["holdReasonOf"] = (target) => target.ref === "ref-a" && target.responsibilityId === "work-a"
      ? [{ rule: "never answer for payments", why: "action", value: "answer" }] as never : null;
    const held = rendered(question(a, "ref-a", "ask:m:0"), () => {}, { ...base, holdReasonOf });
    expect(held.html).toContain('data-tars-decision-hold="recorded"');
    expect(tarsRecordText(held.html)).toContain("never answer for payments");
    // The other request with the same title has no record of its own, so it says so.
    expect(rendered(question(b, "ref-b", "ask:m:1"), () => {}, { ...base, holdReasonOf }).html).toContain('data-tars-decision-hold="none"');
  });

  test("a helper's task is named as one; a question with no listed request keeps its About line", () => {
    const helper = { ...a, pendingRequests: [pending("ref-a", "ws-a", "helper-task")] } as TarsResponsibility;
    expect(tarsRecordText(rendered(question(a, "ref-a", "ask:m:0"), () => {}, { ...base, rowOf: () => helper }).html)).toContain("Workspace A · Helper task");
    const closed = { ...a, pendingRequests: [] } as TarsResponsibility;
    const html = rendered(question(a, "ref-a", "ask:m:0"), () => {}, { ...base, rowOf: () => closed }).html;
    expect(html).not.toContain("data-tars-decision-request=");
    expect(html).toContain("About Release check");
  });

  test("answering a card answers only its own request", () => {
    const answered: Array<{ index: number; ref: unknown }> = [];
    const decision = { ...question(b, "ref-b", "ask:m:1"), recommended: 0 };
    const sink: { tree: ReactNode } = { tree: null };
    function Capture() { sink.tree = TarsDecisionCard({ decision, titleOf, ...base,
      onAnswer: (view, index) => { const option = view.options[index]; answered.push({ index, ref: option?.kind === "control" ? option.control.input?.requestRef : null }); } }); return sink.tree; }
    renderToStaticMarkup(createElement(Capture));
    const props = isValidElement(sink.tree) ? sink.tree.props as { onKeyDown: (event: unknown) => void } : null;
    props!.onKeyDown(key("Enter").event);
    expect(answered).toEqual([{ index: 0, ref: "ref-b" }]);
  });
});
