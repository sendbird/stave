import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildTarsSideViewFixtures } from "../src/dev/tars-preview/tars-side-fixtures";
import { applyAppLocale, i18n } from "@/i18n";
import { TARS_TRAY_LANES, TarsCardActions, TarsOutputsButton, TarsTray, TarsTrayCard, TarsTrayStatusNote, TarsTrayToggle, describeTarsTrayCounts, type TarsTrayActions } from "../src/components/tars/TarsTray";
import { buildTarsOutputs } from "../src/lib/tars/outputs-model";
import { TarsRunStages, TarsWorkViews } from "../src/components/tars/TarsRunMonitor";
import type { TarsSideViewTarget } from "../src/lib/tars/side-view";
import { TarsFlowBlock, TarsFlowNodes, TarsFlowStageNode } from "../src/components/tars/TarsFlowBlock";
import { TarsConversation, TarsConversationMessage, type TarsFlowContext } from "../src/components/tars/TarsConversation";
import type { TarsConversationState } from "../src/components/tars/use-tars-conversation";
import { buildTarsFlow } from "../src/lib/tars/flow-model";
import { buildTarsTray, TARS_CONVERSATION_MIN_WIDTH, TARS_TRAY_WIDTH, type TarsTrayDecision, type TarsTrayModel } from "../src/lib/tars/tray-model";
import { buildTarsTrayFixtures } from "../src/dev/tars-preview/tars-fixtures";
import { projectTarsDecisions } from "../src/lib/tars/decisions";
import type { FleetFocusTarget } from "../src/store/fleet-focus-store";

const start = new Date("2026-11-05T00:00:00.000Z");
const fixtures = () => buildTarsTrayFixtures(start);
const trayOf = (f: ReturnType<typeof fixtures>) =>
  buildTarsTray({ responsibilities: f.responsibilities, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
const noActions: TarsTrayActions = { busy: false, onAct() {}, onConfirm() {}, onOpenTask() {}, onShowInFleet() {} };

/** Renders through a capture component and returns the element tree, so a test can press real handlers without a DOM. */
function capture(render: () => ReactNode) {
  const sink: { tree: ReactNode } = { tree: null };
  function Capture() { sink.tree = render(); return sink.tree; }
  const html = renderToStaticMarkup(createElement(Capture));
  const handlers: Array<{ label: string; onClick: () => void }> = [];
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!isValidElement(node)) return;
    const props = node.props as { children?: ReactNode; actions?: ReactNode; trailingActions?: ReactNode; onClick?: () => void; title?: string; "aria-label"?: string; groups?: Array<{ items: Array<{ label: string; onSelect: () => void }> }> };
    // A button's accessible name: its aria-label when it has one (a short visible word such as "Open"), else its text or title.
    if (props.onClick) handlers.push({ label: props["aria-label"] ?? (typeof props.children === "string" ? props.children : props.title ?? ""), onClick: props.onClick });
    // A "More actions" menu's items act like buttons once it is open.
    for (const item of props.groups?.flatMap((group) => group.items) ?? []) handlers.push({ label: item.label, onClick: item.onSelect });
    visit(props.children);
    // The run objects (AUI RunMonitor card) take their controls through slots.
    visit(props.actions);
    visit(props.trailingActions);
  };
  visit(sink.tree);
  return { html, labels: handlers.map((handler) => handler.label), press: (label: string) => handlers.find((handler) => handler.label === label)!.onClick() };
}

async function inKorean(run: () => void) {
  applyAppLocale("ko"); await i18n.changeLanguage("ko");
  try { run(); } finally { applyAppLocale("en"); await i18n.changeLanguage("en"); }
}

describe("Tars tray UI", () => {
  test("the header indicator names only the lanes that count, by the lanes' own names, in both languages", async () => {
    const counts = (patch: Partial<TarsTrayModel["counts"]>) => ({ needsYou: 0, inProgress: 0, done: 0, running: 0, ...patch });
    expect(describeTarsTrayCounts(counts({ inProgress: 2, needsYou: 1, done: 3 }))).toBe("1 needs you · 2 in progress · 3 done");
    // Running work that needs the user is counted in Needs you, where its card is, never as a second "running" number.
    // What the work produced is not a group of work: its count is on the Outputs button, not here.
    expect(describeTarsTrayCounts(counts({ running: 3, needsYou: 16, done: 4 }), "ready")).toBe("16 need you · 4 done");
    expect(describeTarsTrayCounts(counts({}))).toBe("Work");
    await inKorean(() => expect(describeTarsTrayCounts(counts({ inProgress: 2, needsYou: 1, done: 3 }), "ready")).toBe("확인 필요 1 · 진행 중 2 · 끝남 3"));
  });

  test("the indicator and every lane header say the same number for the same lane, under the lane's own name", async () => {
    const f = fixtures();
    const model = trayOf(f);
    const html = renderToStaticMarkup(createElement(TarsTray, { grouped: false, model, actions: noActions }));
    const header = (lane: string) => Number(new RegExp(`data-tars-lane-head="${lane}"(?:(?!data-tars-lane-head=).)*?data-tars-lane-count="(\\d+)"`).exec(html)?.[1]);
    const chip = describeTarsTrayCounts(model.counts);
    for (const [lane, word] of [["needsYou", "need"], ["running", "in progress"], ["done", "done"]] as const) {
      const shown = header(lane);
      if (shown > 0) expect(chip).toMatch(new RegExp(`\\b${shown} ${word}`));
      else expect(chip).not.toContain(word);
    }
    await inKorean(() => {
      const ko = describeTarsTrayCounts(model.counts);
      for (const lane of ["needsYou", "running", "done"] as const) {
        const name = i18n.t(`shell:tars.tray.lanes.${lane}`);
        if (header(lane) > 0) expect(ko).toContain(`${name} ${header(lane)}`);
      }
    });
  });

  test("before a successful read the indicator and body say checking or unavailable, never no work", async () => {
    const none = { running: 0, waiting: 0, yours: 0, needsYou: 0, done: 0 };
    expect(describeTarsTrayCounts(none, "checking")).toBe("Checking work…");
    expect(describeTarsTrayCounts(none, "unavailable")).toBe("Work unavailable");
    expect(renderToStaticMarkup(createElement(TarsTrayStatusNote, { status: "unavailable" }))).toContain("could not be read");
    const indicator = renderToStaticMarkup(createElement(TarsTrayToggle, { pinned: true, counts: none, status: "checking", open: true, onOpenChange() {}, panelId: "tray", children: null }));
    expect(indicator).toContain("Checking work…");
    expect(indicator).not.toContain(">Work<");
    await inKorean(() => expect(describeTarsTrayCounts(none, "checking")).toBe("맡긴 일 확인 중…"));
  });

  test("the pinned indicator points at the tray only while it is there", () => {
    const toggle = (open: boolean) => renderToStaticMarkup(createElement(TarsTrayToggle, { pinned: true, counts: { running: 1, needsYou: 0, done: 0 }, open, onOpenChange() {}, panelId: "tray-panel", children: null }));
    expect(toggle(true)).toContain('aria-controls="tray-panel"');
    expect(toggle(false)).not.toContain("aria-controls");
  });

  test("the needs-you header counts the cards under it, the indicator's number, even when one card holds several rows", () => {
    const f = fixtures();
    const signOff = { id: "agent-run-sign-off:release", kind: "agent-run-sign-off", taskId: "task-release" };
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [...f.attentionItems, signOff], runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(model.lanes.needsYou).toHaveLength(1);
    expect(model.lanes.needsYou[0]!.attention).toHaveLength(2);
    expect(model.counts.needsYou).toBe(1);
    const html = renderToStaticMarkup(createElement(TarsTray, { grouped: false, model, actions: noActions }));
    expect(html).toContain('data-tars-lane-count="1"');
    expect(describeTarsTrayCounts(model.counts)).toContain("1 needs you");
    // Both rows are in the one card's detail.
    expect(html).toContain('data-tars-attention-list="2"');
  });

  test("Needs you and In progress are open, Done is folded, and every lane says its count", () => {
    const html = renderToStaticMarkup(createElement(TarsTray, { grouped: false, model: trayOf(fixtures()), actions: noActions }));
    for (const label of ["Needs you", "In progress", "Done"]) expect(html).toContain(label);
    expect(html).toContain('data-tars-card="release"');
    expect(html).toContain('data-tars-card="billing"');
    expect(html).toContain('data-tars-card="migration"');
    // Of the lanes, only folded Done hides its panel, so its card stays out of the reading order until opened;
    // every other hidden part is a card's own folded detail.
    const hidden = [...html.matchAll(/<[^>]* hidden=""[^>]*>/g)].filter(([tag]) => !tag.includes("data-tars-card-detail"));
    expect(hidden).toHaveLength(1);
    expect(hidden[0]!.index!).toBeGreaterThan(html.indexOf('data-tars-tray-lane="done"'));
    expect(html.indexOf('data-tars-card="docs"')).toBeGreaterThan(hidden[0]!.index!);
  });

  test("a running card's detail shows stage, progress and helpers from its run, never turns left", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.running.find((value) => value.row.id === f.ids.billing)!;
    const html = renderToStaticMarkup(createElement(TarsTrayCard, { card, actions: noActions }));
    // The run's stages (AUI RunMonitor's well and strip): the stage it is on, one labelled segment per stage and the step count.
    expect(html).toContain("Now: Cause, attempt 2");
    expect(html).toContain('data-run-segments="done,now,pending"');
    expect(html).toContain('data-tars-monitor="billing"');
    expect(html).toContain('data-tars-monitor-count="2/3"');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('data-tars-progress="1/3"');
    expect(html).toContain("Owner: Tars · 2 helpers working");
    expect(html).not.toContain("turns left");
    expect(html).toContain('data-tars-state="running"');
    expect(html).toContain('data-state="working"');
    // The fixture's stage start is a fixed past time: the clock shows a duration, never a zero placeholder.
    expect(html).toMatch(/data-tars-monitor-elapsed="">\d/);
    // The timeline link only where a side view exists.
    expect(html).not.toContain("data-tars-monitor-timeline");
  });

  test("work without a read run shows no progress and never a zero budget", () => {
    const f = fixtures();
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [], runs: {} });
    const docs = renderToStaticMarkup(createElement(TarsTrayCard, { card: model.lanes.done[0]!, actions: noActions }));
    const billing = renderToStaticMarkup(createElement(TarsTrayCard, { card: model.lanes.running.find((value) => value.row.id === f.ids.billing)!, actions: noActions }));
    for (const html of [docs, billing]) {
      expect(html).not.toContain("turns left");
      expect(html).not.toContain("helpers working");
      expect(html).not.toContain("stages done");
    }
    // Running work whose run this window has not read says so once, as an observation that is missing, never as progress.
    expect(billing).toContain('data-tars-live-freshness="none"');
    expect(billing).toContain("No progress information yet");
    expect(billing).not.toContain("Run details are not loaded yet.");
    expect(docs).not.toContain("data-tars-live-line");
    expect(docs).not.toContain("Run details are not loaded yet.");
  });

  test("a Tars decision row confirms the proposal through the host path; Show in Fleet targets the task row", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.needsYou[0]!;
    const confirmed: TarsTrayDecision[] = [];
    const fleet: FleetFocusTarget[] = [];
    const props = { card, actions: { ...noActions, onConfirm: (value: TarsTrayDecision) => confirmed.push(value), onShowInFleet: (target: FleetFocusTarget) => fleet.push(target) } };
    const html = renderToStaticMarkup(createElement(TarsTrayCard, props));
    expect(html).toContain("Tars decision waiting");
    expect(html).toContain("Tars proposes to resume this work.");
    const view = capture(() => TarsCardActions(props));
    // In the detail's controls Confirm takes Resume's place: the same control never shows twice, and the rest sits in the menu.
    // The task opens from the card's title, so no control here repeats it.
    expect(view.labels).toEqual(["Confirm resume", "Take over", "Show in Fleet", "Cancel work"]);
    expect(view.html).not.toContain(">Resume<");
    expect(view.html).toContain('aria-label="More actions for Verify the release candidate"');
    view.press("Confirm resume");
    expect(confirmed).toEqual([{ messageId: "message-plan", actionIndex: 1, responsibilityId: f.ids.release, operation: "resume", expectedRevision: 3 }]);
    view.press("Show in Fleet");
    expect(fleet).toEqual([{ workspaceId: "exec-release", taskId: "task-release" }]);
  });

  test("the pinned layout restates the tray width and the conversation floor the model defines", () => {
    const source = readFileSync(path.join(import.meta.dir, "../src/components/tars/tars-tray.styles.ts"), "utf8");
    expect(source).toContain(`const CONVERSATION_FLOOR = "${TARS_CONVERSATION_MIN_WIDTH}px";`);
    expect(source).toContain(`const TRAY_WIDTH = "${TARS_TRAY_WIDTH / 16}rem";`);
  });
});

describe("Tars flow block", () => {
  const flowOf = (f: ReturnType<typeof fixtures>) => buildTarsFlow({ receipt: f.receipt,
    row: f.responsibilities.find((value) => value.id === f.ids.billing), run: f.runs["run-billing"] })!;

  test("folded, it is the work's title alone: where the work stands is its card's to say", async () => {
    const flow = flowOf(fixtures());
    const html = renderToStaticMarkup(createElement(TarsFlowBlock, { flow }));
    expect(html).toContain("Fix the billing export on empty invoice lists");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("data-tars-flow-nodes");
    // No stage count, state word, state mark or live line: the transcript does not repeat the card.
    for (const repeated of ["stages done", "Running", "data-state=", "data-tars-flow-summary", "data-tars-flow-live", "data-tars-live-line"]) expect(html).not.toContain(repeated);
    await inKorean(() => {
      const ko = renderToStaticMarkup(createElement(TarsFlowBlock, { flow }));
      for (const repeated of ["단계 완료", "실행 중"]) expect(ko).not.toContain(repeated);
    });
  });

  test("nodes run request → decision → stages → completion, and a stage opens its task in Fleet", () => {
    const flow = flowOf(fixtures());
    const targets: FleetFocusTarget[] = [];
    const view = capture(() => TarsFlowNodes({ flow, agentNameOf: (id) => id === "debugger" ? "Debugger" : undefined, onShowInFleet: (target) => targets.push(target) }));
    const order = ["Request", "2 completion criteria", "Tars decision", "Assigned to Debugger", "Reproduce", "Cause", "Attempt 2", "Fix", "Completion", "Not finished yet"];
    let cursor = 0;
    for (const text of order) {
      const at = view.html.indexOf(text, cursor);
      expect(at, text).toBeGreaterThanOrEqual(cursor);
      cursor = at + text.length;
    }
    expect(view.html).toContain('aria-current="step"');
    // Stage nodes are buttons, so Tab reaches them and Enter or a click opens Fleet.
    expect((view.html.match(/<button[^>]*data-tars-flow-stage=/g) ?? []).length).toBe(3);
    const cause = flow.progress!.stages[1]!;
    capture(() => TarsFlowStageNode({ stage: cause, target: flow.fleetTarget, onShowInFleet: (target) => targets.push(target) })).press("Show Cause in Fleet");
    expect(targets).toEqual([{ workspaceId: "exec-billing", taskId: "task-billing" }]);
    // Without a task there is no Fleet row, so the stage stays text.
    expect(renderToStaticMarkup(createElement(TarsFlowStageNode, { stage: cause, target: null, onShowInFleet() {} }))).not.toContain("<button");
  });

  test("an applied delegation reads as its flow, not as a second receipt line; other receipts keep theirs", () => {
    const f = fixtures();
    const flows: TarsFlowContext = { flowFor: () => flowOf(f), onShowInFleet() {} };
    const props = { message: f.message, receipts: [f.receipt], name: "Tars", busy: false, onCancel() {} };
    const plain = renderToStaticMarkup(createElement(TarsConversationMessage, props));
    expect(plain).toContain("Work added");
    expect(plain).not.toContain("data-tars-flow=");
    const flowed = renderToStaticMarkup(createElement(TarsConversationMessage, { ...props, flows }));
    expect(flowed).toContain('data-tars-flow="billing"');
    expect(flowed).not.toContain("Accepted for execution");
  });

  test("the transcript keeps a completion notice and leaves live progress to the tray", () => {
    const f = fixtures();
    const conversation = { settings: null, messages: [f.message], receipts: [f.receipt], activity: f.activity, records: [] };
    const state = { conversation, error: null, busy: false, available: true, refresh: async () => {}, send: async () => null, configure: async () => null, cancel: async () => null } as unknown as TarsConversationState;
    const html = renderToStaticMarkup(createElement(TarsConversation, { state, name: "Tars", initialSettings: { providerId: "codex", model: "test-model", maxTurns: 30 } }));
    expect(html).toContain('data-tars-activity="completed"');
    expect(html).toContain("Update the setup guide");
    expect((html.match(/data-tars-activity=/g) ?? []).length).toBe(1);
  });

  test("Confirm is offered only for a proposal the snapshot still holds; a superseded one says so", async () => {
    const at = "2026-11-05T00:00:00.000Z";
    const action = { kind: "control" as const, responsibilityId: "release", expectedRevision: 3, operation: "resume" as const };
    const message = { id: "message", requestId: "request", text: "Resume it", providerId: "codex" as const, model: "test-model", maxTurns: 30, revision: 2,
      state: "answered" as const, reply: "Confirm to resume.", decision: { reply: "Confirm to resume.", actions: [action] }, error: null, createdAt: at, updatedAt: at };
    const receipt = { messageId: "message", actionIndex: 0, requestHash: "a".repeat(64), action, status: "proposed" as const, responsibilityId: null,
      error: null, reason: null, revision: 2, createdAt: at, updatedAt: at };
    const release = { ...fixtures().responsibilities[0]!, id: "release", state: "paused" as const, revision: 3 };
    // A newer message proposing a control for the same work supersedes this one.
    const newer = { ...message, id: "newer", requestId: "newer", createdAt: "2026-11-05T00:01:00.000Z" };
    const newerReceipt = { ...receipt, messageId: "newer", action: { ...action, operation: "cancel" as const } };
    const render = (responsibilities: typeof release[] | null, superseded = false) => {
      const decisions = projectTarsDecisions({ messages: superseded ? [message, newer] : [message], receipts: superseded ? [receipt, newerReceipt] : [receipt],
        records: [], answers: [], activity: [], responsibilities });
      return renderToStaticMarkup(createElement(TarsConversationMessage, { message, receipts: [receipt], name: "Tars", busy: false, onCancel() {}, decisions, onAnswer() {} }));
    };
    expect(render([release])).toMatch(/<button[^>]*data-tars-decision-option="0"(?![^>]*disabled)/);
    const superseded = render([release], true);
    expect(superseded).toContain("No longer pending");
    expect(superseded).not.toContain("data-tars-decision-option");
    // Without a snapshot nothing is offered on a guess: the card shows, its option is disabled.
    const unknown = render(null);
    // The one tag a waiting card keeps: the work is still being checked.
    expect(unknown).toContain("Checking the work");
    expect(unknown).not.toContain("Awaiting your confirmation");
    expect(unknown).toMatch(/<button[^>]*disabled=""[^>]*data-tars-decision-option="0"|<button[^>]*data-tars-decision-option="0"[^>]*disabled=""/);
    await inKorean(() => expect(render([release], true)).toContain("더 이상 대기하지 않음"));
  });
});

describe("a card's run stages and views", () => {
  test("the timeline link opens the run's timeline at the stage it is on; no start time means no clock", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.running.find((value) => value.row.id === f.ids.billing)!;
    const opened: TarsSideViewTarget[] = [];
    const { html, press } = capture(() => TarsWorkViews({ row: card.row, progress: card.progress!, onOpenSide: (target) => opened.push(target) }));
    expect(html).toContain('data-tars-monitor-timeline="billing"');
    expect(html).toContain("Open the timeline for Fix the billing export on empty invoice lists");
    press("Open the timeline for Fix the billing export on empty invoice lists");
    expect(opened).toEqual([{ responsibilityId: "billing", kind: "timeline", focus: { stageId: "cause" } }]);
    // Work without a read run still opens its request, and has no timeline to open.
    const unread = renderToStaticMarkup(createElement(TarsWorkViews, { row: card.row, progress: null, onOpenSide() {} }));
    expect(unread).toContain('data-tars-monitor-brief="billing"');
    expect(unread).not.toContain("data-tars-monitor-timeline");
    const unstarted = { ...card.progress!, current: { ...card.progress!.current!, startedAt: null } };
    const quiet = renderToStaticMarkup(createElement(TarsRunStages, { row: card.row, progress: unstarted }));
    expect(quiet).not.toContain("data-tars-monitor-elapsed");
    expect(quiet).toContain("Now: Cause, attempt 2");
    expect(renderToStaticMarkup(createElement(TarsRunStages, { row: card.row, progress: null }))).toBe("");
  });
});

describe("irreversible confirmations in the tray", () => {
  const releaseCard = (operation: "cancel" | "resume") => {
    const f = fixtures();
    const pendingDecisions = f.pendingDecisions.map((decision) => ({ ...decision, operation }));
    return buildTarsTray({ responsibilities: f.responsibilities, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions }).lanes.needsYou[0]!;
  };

  test("a proposed cancel is not a filled primary button and carries the can't-be-undone tag; a resume stays primary", () => {
    const cancel = renderToStaticMarkup(createElement(TarsTrayCard, { card: releaseCard("cancel"), actions: noActions }));
    const confirmCancel = cancel.match(/<button[^>]*data-tars-action="confirm"[^>]*>/)![0];
    expect(confirmCancel).not.toContain('data-variant="primary"');
    expect(confirmCancel).toContain('data-tone="danger"');
    expect(cancel).toContain("Confirm cancel");
    expect(cancel).toContain("data-tars-decision-risk-tag");
    expect(cancel).toContain("Can&#x27;t be undone");
    const resume = renderToStaticMarkup(createElement(TarsTrayCard, { card: releaseCard("resume"), actions: noActions }));
    expect(resume.match(/<button[^>]*data-tars-action="confirm"[^>]*>/)![0]).toContain('data-variant="primary"');
    expect(resume).not.toContain("data-tars-decision-risk-tag");
  });
});

describe("Tars run monitor agent motion", () => {
  test("the state word renders once, settled, inside the Tars state tag", async () => {
    await applyAppLocale("en");
    const { TarsStateTag } = await import("../src/components/tars/TarsRunMonitor");
    const markup = renderToStaticMarkup(createElement(TarsStateTag, { state: "paused" }));
    const word = i18n.t("shell:tars.states.paused");
    // A mount shows one copy of the word: the text-swap layer adds no leaving copy.
    expect(markup.split(word).length - 1).toBe(1);
    expect(markup).toContain('data-tars-state="paused"');
    // The word sits in the text-swap layer, so a state change fades it over.
    const { AgentTextSwap } = await import("../src/components/aui/components/agent-motion");
    const rollClass = /class="([^"]+)"/.exec(renderToStaticMarkup(createElement(AgentTextSwap, { swapKey: "probe" }, "probe")))?.[1];
    expect(rollClass).toBeTruthy();
    expect(markup).toContain(`class="${rollClass}"`);
  });
});

// Queued reasons use only the scheduler's read model, with no inferred single-running blocker.
test("queued cards show capacity evidence or an explicitly unknown cause in both locales", async () => {
  const f = buildTarsTrayFixtures(new Date("2026-11-09T00:00:00.000Z"));
  for (const language of ["en", "ko"] as const) {
    applyAppLocale(language); await i18n.changeLanguage(language);
    for (const queueWait of [{ code: "capacity" as const, active: 32, limit: 32 }, { code: "unknown" as const }]) {
      const row = { ...f.responsibilities[0]!, state: "queued" as const, agentRunId: null, queueWait };
      const model = buildTarsTray({ responsibilities: [row], attentionItems: [], runs: {} });
      const html = renderToStaticMarkup(createElement(TarsTrayCard, { card: model.lanes.running[0]!, actions: noActions }));
      // The line says it waits, and the detail keeps the scheduler's own evidence.
      expect(html).toContain(`data-tars-queue-wait="${queueWait.code}"`);
      expect(html).toContain(`data-tars-queue-wait-detail="${queueWait.code}"`);
      expect(html).toContain(queueWait.code === "capacity" ? "32" : language === "ko" ? "확인되지" : "not been confirmed");
      expect(html).not.toContain("data-tars-waiting-behind");
    }
  }
  applyAppLocale("en"); await i18n.changeLanguage("en");
});

describe("Tars tray card hierarchy", () => {
  test("a decision sits in the detail's well as one marked line: its text, no repeated label, after the run's status lines", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.needsYou[0]!;
    const html = renderToStaticMarkup(createElement(TarsTrayCard, { card, actions: noActions }));
    // The proposal says what Tars proposes, so the row keeps one mark named for assistive technology and no visible label.
    expect(html).toMatch(/<li[^>]*data-tars-attention="tars-decision"[^>]*><span[^>]*><span aria-label="Tars decision waiting" data-tars-attention-mark=""[^>]*role="img"[^>]*>(?:(?!<\/li>).)*<span[^>]*>Tars proposes to resume this work\.<\/span><\/li>/);
    expect(html.split(">Tars decision waiting<").length).toBe(1);
    expect(html).toContain('data-tars-attention-list="1"');
    // What the work waits on comes after what it is doing, above the detail's controls.
    expect(html.indexOf("Paused by you")).toBeLessThan(html.indexOf("data-tars-attention-list"));
    expect(html.indexOf("data-tars-attention-list")).toBeLessThan(html.indexOf("data-tars-card-actions"));
  });

  test("the branch leads the detail under the owner and facts, never a body row", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.running.find((value) => value.row.id === f.ids.billing)!;
    const html = renderToStaticMarkup(createElement(TarsTrayCard, { card, actions: noActions }));
    const facts = html.indexOf("data-tars-facts");
    const branch = html.indexOf(`data-tars-branch="${card.branch}"`);
    expect(card.branch).toBeTruthy();
    expect(facts).toBeGreaterThan(-1);
    expect(branch).toBeGreaterThan(facts);
    // With the owner: before the current-step well and the detail's other rows.
    expect(branch).toBeLessThan(html.indexOf("data-tars-monitor-step"));
    expect(html).toContain(`title="${card.branch}"`);
  });

  test("the detail's request and timeline are named icon buttons in one group at its end", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.running.find((value) => value.row.id === f.ids.billing)!;
    const html = renderToStaticMarkup(createElement(TarsTrayCard, { card, actions: { ...noActions, onOpenSide() {} } }));
    const group = html.slice(html.indexOf("data-tars-monitor-views"));
    expect(group).toContain('aria-label="Open task request for Fix the billing export on empty invoice lists"');
    expect(group).toContain('aria-label="Open the timeline for Fix the billing export on empty invoice lists"');
    // Icon-only: the visible words live in the tooltip, not in the button.
    expect(group).not.toMatch(/data-tars-monitor-brief="billing"[^>]*>(?:(?!<\/button>).)*Request/);
  });
});

describe("Tars tray lanes and card actions", () => {
  const laneHeads = (html: string) => [...html.matchAll(/data-tars-lane-head="(\w+)"(?:(?!data-tars-lane-head=).)*?aria-expanded="(true|false)"(?:(?!data-tars-lane-head=).)*?data-tars-lane-chevron="(open|closed)"/g)]
    .map(([, lane, expanded, chevron]) => ({ lane, expanded, chevron }));

  test("each lane's chevron says open or closed as its trigger's aria-expanded does, leading the label", () => {
    const html = renderToStaticMarkup(createElement(TarsTray, { grouped: false, model: trayOf(fixtures()), actions: noActions }));
    const heads = laneHeads(html);
    // Exactly three groups, in this order; what the work produced is not one of them.
    expect(heads.map((head) => head.lane)).toEqual(["needsYou", "running", "done"]);
    expect([...TARS_TRAY_LANES]).toEqual(["needsYou", "running", "done"]);
    expect([...html.matchAll(/data-tars-tray-lane="(\w+)"/g)].map((match) => match[1])).toEqual(["needsYou", "running", "done"]);
    expect(html).not.toContain("data-tars-outputs");
    for (const head of heads) expect(head.chevron).toBe(head.expanded === "true" ? "open" : "closed");
    expect(heads.find((head) => head.lane === "done")!.expanded).toBe("false");
    // The chevron sits before the lane's name, not across the row from it.
    const needs = html.slice(html.indexOf('data-tars-lane-head="needsYou"'));
    expect(needs.indexOf("data-tars-lane-chevron")).toBeLessThan(needs.indexOf("Needs you"));
  });

  test("what the work produced is one button in the tray's title bar: it says how many outputs there are and opens their list", async () => {
    await applyAppLocale("en");
    const f = buildTarsSideViewFixtures(new Date("2026-07-14T09:00:00.000Z"));
    const outputs = buildTarsOutputs({ responsibilities: f.responsibilities, runs: f.runs });
    expect(outputs.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(createElement(TarsOutputsButton, { outputs, onOpenSide() {} }));
    // A labelled button, not an icon: its words carry the count, and it is the popover's trigger.
    expect(html).toMatch(new RegExp(`<button[^>]*aria-haspopup="dialog"[^>]*>.*Outputs \\(${outputs.length}\\)`, "s"));
    expect(html).toContain(`data-tars-outputs-button="${outputs.length}"`);
    // Nothing to list and nothing cleared to bring back: no button at all.
    expect(renderToStaticMarkup(createElement(TarsOutputsButton, { outputs: [] }))).toBe("");
    await inKorean(() => expect(renderToStaticMarkup(createElement(TarsOutputsButton, { outputs }))).toContain(`산출물 (${outputs.length})`));
  });

  test("an empty lane folds to its muted header with a zero count, its sentence kept in the panel for when it opens", () => {
    const f = fixtures();
    const model = buildTarsTray({ responsibilities: f.responsibilities.filter((row) => row.id !== f.ids.billing && row.id !== f.ids.migration), attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(model.lanes.running).toHaveLength(0);
    const html = renderToStaticMarkup(createElement(TarsTray, { grouped: false, model, actions: noActions }));
    const running = laneHeads(html).find((head) => head.lane === "running")!;
    expect(running).toEqual({ lane: "running", expanded: "false", chevron: "closed" });
    const lane = html.slice(html.indexOf('data-tars-tray-lane="running"'), html.indexOf('data-tars-tray-lane="done"'));
    expect(lane).toContain('data-tars-lane-empty=""');
    expect(lane).toContain('data-tars-lane-count="0"');
    expect(lane).toContain("Nothing is running.");
    // A lane holding work opens as before.
    expect(laneHeads(html).find((head) => head.lane === "needsYou")!.expanded).toBe("true");
  });

  test("a card shows at most one button under its line, the user's own step on the 28px rung; the detail's controls are 24px secondary actions", () => {
    const f = fixtures();
    const model = trayOf(f);
    const primaries: Record<string, string | null> = {};
    for (const card of Object.values(model.lanes).flat()) {
      const whole = renderToStaticMarkup(createElement(TarsTrayCard, { card, actions: noActions }));
      const shown = [...whole.matchAll(/data-tars-card-primary="(\w+)"/g)].map((match) => match[1]!);
      expect(shown.length, card.row.id).toBeLessThanOrEqual(1);
      primaries[card.row.id] = shown[0] ?? null;
      const html = renderToStaticMarkup(createElement(TarsCardActions, { card, actions: noActions }));
      const buttons = [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => tag);
      for (const tag of buttons) expect(tag).toContain(tag.includes('data-tars-action="confirm"') ? 'data-size="sm"' : 'data-size="xs"');
    }
    // Work Tars is doing has no button; work the user holds has the one way back; finished work without a report read has none.
    expect(primaries).toEqual({ [f.ids.release]: "confirm", [f.ids.billing]: null, [f.ids.migration]: "handBack", [f.ids.docs]: null });
    // The paused card's proposal is its one action, filled; what waits on nobody is a quiet secondary control.
    const releaseCard = renderToStaticMarkup(createElement(TarsTrayCard, { card: model.lanes.needsYou[0]!, actions: noActions }));
    expect(releaseCard).toMatch(/data-tars-card-primary="confirm"[^>]*data-size="sm"[^>]*data-variant="primary"/);
    const migrationCard = renderToStaticMarkup(createElement(TarsTrayCard, { card: model.lanes.running.find((value) => value.row.id === f.ids.migration)!, actions: noActions }));
    expect(migrationCard).toMatch(/data-tars-card-primary="handBack"[^>]*data-size="xs"[^>]*data-variant="secondary"/);
    const release = renderToStaticMarkup(createElement(TarsCardActions, { card: model.lanes.needsYou[0]!, actions: noActions }));
    // Running work without a proposal keeps Pause in the detail.
    const billing = renderToStaticMarkup(createElement(TarsCardActions, { card: model.lanes.running.find((value) => value.row.id === f.ids.billing)!, actions: noActions }));
    expect(billing).toMatch(/data-tars-action="pause"[^>]*data-size="xs"[^>]*data-variant="quiet"/);
    // The menu trigger is named and hinted.
    expect(release).toContain('aria-label="More actions for Verify the release candidate"');
    expect(release).toContain("data-base-ui-tooltip-trigger");
  });

  test("a confirmation that cannot be undone is the card's one action in the danger tone, with its tag in the detail's well", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.needsYou[0]!;
    const entry = card.attention.find((value) => value.decision)!;
    const cancel = { ...card, attention: [{ ...entry, decision: { ...entry.decision!, operation: "cancel" as const } }] };
    const cardHtml = renderToStaticMarkup(createElement(TarsTrayCard, { card: cancel, actions: noActions }));
    expect(cardHtml).toMatch(/data-tars-card-primary="confirm"[^>]*data-size="sm"[^>]*data-tone="danger"/);
    expect(cardHtml).toContain("data-tars-decision-risk-tag");
    expect(cardHtml).toContain("Can&#x27;t be undone");
  });

  test("the step count says what it counts in words, not only as a bare fraction", () => {
    const f = fixtures();
    const card = trayOf(f).lanes.running.find((value) => value.row.id === f.ids.billing)!;
    const html = renderToStaticMarkup(createElement(TarsTrayCard, { card, actions: noActions }));
    expect(html).toMatch(/data-tars-monitor-count="2\/3"[^>]*><span aria-hidden="true">2\/3<\/span><span[^>]*>Stage 2 of 3<\/span>/);
  });
});


test("completed work with a pending follow-up displays the scheduler's capacity evidence", async () => {
  const f = fixtures();
  for (const language of ["en", "ko"] as const) {
    applyAppLocale(language); await i18n.changeLanguage(language);
    const row = { ...f.responsibilities[0]!, state: "completed" as const, queueWait: { code: "capacity" as const, active: 2, limit: 2 } };
    const model = buildTarsTray({ responsibilities: [row], attentionItems: [], runs: {} });
    const html = renderToStaticMarkup(createElement(TarsTrayCard, { card: model.lanes.done[0]!, actions: noActions }));
    expect(html).toContain('data-tars-queue-wait-detail="capacity"');
    expect(html).toContain(language === "en" ? "Execution limit reached" : "동시 실행 한도에 도달");
  }
  applyAppLocale("en"); await i18n.changeLanguage("en");
});

test("completed follow-ups without a confirmed wait reason preserve delivery wording and omit the tray wait line", () => {
  const f = fixtures();
  const row = { ...f.responsibilities[0]!, state: "completed" as const, queueWait: { code: "unknown" as const } };
  const model = buildTarsTray({ responsibilities: [row], attentionItems: [], runs: {} });
  const html = renderToStaticMarkup(createElement(TarsTrayCard, { card: model.lanes.done[0]!, actions: noActions }));
  expect(html).not.toContain("data-tars-queue-wait");
});
