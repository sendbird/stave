import { describe, expect, test } from "bun:test";
import { trayRequestInfo, buildTarsTray, tarsCardActions, tarsControlsFor, tarsPendingProposalKeys, tarsStageSegments, tarsStepCount, tarsTrayStatus } from "../src/lib/tars/tray-model";
import { buildTarsTrayFixtures } from "../src/dev/tars-preview/tars-fixtures";
import { addTarsCardCases } from "../src/dev/tars-preview/tars-card-fixtures";
import { collectBridgeTarsAttentionItems } from "@/lib/bridge/attention-projection";
import { collectTarsAttention } from "../src/lib/tars/attention";
import { countTarsWorkNeedingUser } from "../src/lib/tars/next-step";
import type { TarsResponsibility } from "../src/lib/tars/types";

const start = new Date("2026-11-05T00:00:00.000Z");
const fixtures = () => buildTarsTrayFixtures(start);
const card = (model: ReturnType<typeof buildTarsTray>, id: string) =>
  [...model.lanes.needsYou, ...model.lanes.running, ...model.lanes.done].find((value) => value.row.id === id)!;

describe("Tars tray read model", () => {
  test("a stale or foreign request cannot borrow another proposal's confirmation", () => {
    const f = fixtures();
    const proposal = f.attentionItems[0]!;
    const model = buildTarsTray({ ...f, attentionItems: [
      { ...proposal, id: "tars:decision:removed:1" },
      { ...proposal, tarsResponsibilityId: f.ids.billing },
      proposal,
    ] });
    expect(card(model, f.ids.release).attention.map(entry => entry.decision?.messageId ?? null)).toEqual([null, "message-plan"]);
    expect(card(model, f.ids.billing).attention[0]?.decision).toBeNull();
  });

  test("joining many task requests reads each responsibility a bounded number of times", () => {
    const f = fixtures();
    let reads = 0;
    const responsibilities = Array.from({ length: 200 }, (_, i) => ({
      ...f.responsibilities.find(row => row.id === f.ids.billing)!, id: `work-${i}`, get taskId() { reads++; return `task-${i}`; },
    }));
    const attentionItems = responsibilities.map((_, i) => ({ id: `request-${i}`, kind: "approval", taskId: `task-${i}` }));
    const model = buildTarsTray({ responsibilities, attentionItems, runs: {} });
    expect(model.lanes.needsYou).toHaveLength(200);
    expect(reads).toBeLessThan(20 * responsibilities.length);
  });

  test("lanes follow Bridge's attention rows, and each lane's count is the cards it holds", () => {
    const f = buildTarsTrayFixtures(start);
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(model.lanes.needsYou.map((value) => value.row.id)).toEqual([f.ids.release]);
    expect(model.lanes.running.map((value) => value.row.id)).toEqual([f.ids.billing, f.ids.migration]);
    expect(model.lanes.done.map((value) => value.row.id)).toEqual([f.ids.docs]);
    // Each lane's count is the number its header shows; the in-progress lane holds the running fix and the work the user took over,
    // and only the fix counts as running (the navigation status's number).
    expect(model.counts).toEqual({ needsYou: 1, inProgress: 2, done: 1, running: 1 });
    // A Bridge row on the task (not a Tars kind) also lands the work in needs you: one more card, so one more in the count.
    const signOff = { id: "agent-run-sign-off:run-billing", kind: "agent-run-sign-off", taskId: "task-billing", detail: "Stage 2 · Cause" };
    const both = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [...f.attentionItems, signOff], runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(both.counts.needsYou).toBe(2);
    expect(both.lanes.needsYou.map((value) => value.row.id)).toEqual([f.ids.release, f.ids.billing]);
    expect(card(both, f.ids.billing).attention.map((row) => row.item.kind)).toEqual(["agent-run-sign-off"]);
    // A second row for the same work adds no card, so the count stays: the card's detail lists both rows.
    const quiet = { id: "turn:turn-stalled:task-billing", kind: "turn-stalled", taskId: "task-billing" };
    const twoRows = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [...f.attentionItems, signOff, quiet], runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(card(twoRows, f.ids.billing).attention).toHaveLength(2);
    expect(twoRows.counts.needsYou).toBe(2);
    // A row that names work this window does not hold shows no card and is not counted.
    const gone = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [{ id: "tars:decision:gone", kind: "tars-decision", tarsResponsibilityId: "not-here" }], runs: f.runs });
    expect(gone.counts.needsYou).toBe(0);
    // Rows for work Tars does not own are not Tars's.
    const foreign = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [{ id: "x", kind: "approval", taskId: "someone-else" }], runs: f.runs });
    expect(foreign.counts.needsYou).toBe(0);
  });

  test("the needs-you count is the cards the lane shows, in the tray and in the sidebar, however many rows Bridge lists for one piece of work", () => {
    // The preview's state cases: three pieces of work need the user, and Bridge lists four rows for them
    // (a question and the result review for one ready result). Two more rows are review notes for one
    // running task, which stays in progress with both listed in its card's detail.
    const f = buildTarsTrayFixtures(start);
    addTarsCardCases(f, start, false);
    // Bridge's rows as the preview feeds them: the task rows as given, Tars's own from the snapshot.
    const attentionItems = [...f.attentionItems.filter((item) => !item.kind.startsWith("tars-")), ...collectBridgeTarsAttentionItems(collectTarsAttention(f))];
    expect(attentionItems).toHaveLength(6);
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    // The helper's question has no recorded start. Both dated requests come first.
    expect(model.lanes.needsYou.map((value) => value.row.id)).toEqual(["release", "card-question", "card-helper"]);
    expect(trayRequestInfo(card(model, "card-helper"))?.since).toBeNull();
    expect(model.lanes.needsYou.flatMap((value) => value.attention)).toHaveLength(4);
    expect(model.lanes.running.find((value) => value.row.id === "card-signals")!.attention.map((entry) => entry.item.kind)).toEqual(["pr-ready-to-merge", "turn-stalled"]);
    expect(model.counts).toMatchObject({ needsYou: 3, inProgress: model.lanes.running.length, done: model.lanes.done.length });
    expect(countTarsWorkNeedingUser(attentionItems, f.responsibilities)).toBe(3);
    // The tray has exactly three groups, and work the user holds by choice sits in the middle one.
    expect(Object.keys(model.lanes)).toEqual(["needsYou", "running", "done"]);
    expect(model.lanes.running.map((value) => value.row.id)).toContain("migration");
    expect(model.lanes.running.find((value) => value.row.id === "migration")!.row.state).toBe("takenOver");
  });

  test("the oldest request leads, two requests share a card, and a result only affects its own workspace", () => {
    const { responsibilities, runs, attentionItems } = fixtures();
    const older = "2026-11-05T00:03:00.000Z";
    const newer = "2026-11-05T00:09:00.000Z";
    const question = { id: "other", taskId: "task-billing", kind: "user-input", waitingSince: newer };
    const review = { id: "review", kind: "result-ready", workspaceId: "exec-docs", taskId: "task-docs" };
    const attention = [...attentionItems.map((item) => ({ ...item, waitingSince: newer })), question, { ...question, id: "oldest", waitingSince: older }];
    const model = buildTarsTray({ responsibilities, runs, attentionItems: [...attention, review] });
    expect(model.lanes.needsYou.map((item) => item.row.id)).toEqual(["billing", "release"]);
    expect(trayRequestInfo(card(model, "billing"))).toEqual({ count: 2, since: Date.parse(older) });
    expect(card(model, "docs").reviewPending).toBe(true);
    const elsewhere = buildTarsTray({ responsibilities, runs, attentionItems: [{ ...review, workspaceId: "other" }] });
    expect(card(elsewhere, "docs").reviewPending).toBe(false);
    expect(elsewhere.counts.done).toBe(model.counts.done);
  });

  test("a card shows its workspace branch once the workspace exists, and queued work does not infer a blocking responsibility", () => {
    const f = buildTarsTrayFixtures(start);
    const billing = f.responsibilities.find((row) => row.id === f.ids.billing)!;
    const queued: TarsResponsibility = { ...billing, id: "queued-work", requestId: "queued-request", title: "Queued work", state: "queued",
      taskId: null, executionWorkspaceId: null, agentRunId: null };
    const named = { ...billing, branchName: "fix/billing-export-3fa9c1d2" };
    const rows = f.responsibilities.map((row) => row.id === billing.id ? named : row).concat(queued);
    const model = buildTarsTray({ responsibilities: rows, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(card(model, billing.id).branch).toBe("fix/billing-export-3fa9c1d2");
    expect(card(model, "queued-work").branch).toBeNull();
    expect(card(model, "queued-work").row.queueWait).toBeUndefined();
    expect(card(model, billing.id).row.state).toBe("running");
    // Work admitted before branch naming keeps its old branch.
    const legacy = f.responsibilities.map((row) => row.id === billing.id ? { ...row, branchName: undefined } : row);
    expect(card(buildTarsTray({ responsibilities: legacy, attentionItems: [], runs: f.runs }), billing.id).branch).toBe(`tars/${billing.id}`);
    // The run's spend reaches the card; a run the host read no usage for stays unknown.
    const usage = { turns: 3, measuredTurns: 3, inputTokens: 1200, outputTokens: 300, costUsd: 0.42 };
    const spent = buildTarsTray({ responsibilities: rows, attentionItems: [], runs: { ...f.runs, "run-billing": { ...f.runs["run-billing"]!, usage } } });
    expect(card(spent, billing.id).usage).toEqual(usage);
    expect(card(model, billing.id).usage).toBeNull();
    // Nothing active: queued work is next, not waiting behind anything.
    const idle = buildTarsTray({ responsibilities: [queued], attentionItems: [], runs: {} });
    expect(card(idle, "queued-work").row.queueWait).toBeUndefined();
  });

  test("a Bridge decision row carries the live proposal for Confirm; a stale proposal offers none", () => {
    const f = buildTarsTrayFixtures(start);
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(card(model, f.ids.release).attention).toEqual([{ item: f.attentionItems[0]!,
      decision: { messageId: "message-plan", actionIndex: 1, responsibilityId: f.ids.release, operation: "resume", expectedRevision: 3 } }]);
    const moved = f.responsibilities.map((row) => row.id === f.ids.release ? { ...row, revision: 4 } : row);
    const stale = buildTarsTray({ responsibilities: moved, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    expect(card(stale, f.ids.release).attention[0]!.decision).toBeNull();
  });

  test("stage progress and helpers come from the run; unknown values are null, never 0, and no turns-left figure is shown", () => {
    const f = buildTarsTrayFixtures(start);
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    const billing = card(model, f.ids.billing);
    expect(billing.progress).toMatchObject({ finished: 1, total: 3, current: { id: "cause", title: "Cause", status: "running", attempt: 2 } });
    // Turns are not a budget: the card carries no turns-left figure.
    expect(billing).not.toHaveProperty("remainingTurns");
    expect(billing.helpers).toBe(2);
    expect(billing.owner).toBe("tars");
    expect(billing.bridgeTarget).toEqual({ workspaceId: "exec-billing", taskId: "task-billing" });
    // No run read (pruned or not started): no progress, no helpers.
    const docs = card(model, f.ids.docs);
    expect([docs.progress, docs.helpers]).toEqual([null, null]);
    // A host that does not report resources gives no helper count.
    const run = f.runs["run-billing"]!;
    const quiet = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [], runs: { [run.agentRun.id]: { ...run, resources: undefined } } });
    expect(card(quiet, f.ids.billing).helpers).toBeNull();
    const ended = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [], runs: { [run.agentRun.id]: { ...run, agentRun: { ...run.agentRun, state: "completed" } } } });
    expect(card(ended, f.ids.billing).progress?.current).toBeNull();
  });

  test("owner and controls follow the state, as the row controls always did", () => {
    const f = buildTarsTrayFixtures(start);
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: [], runs: {} });
    expect(card(model, f.ids.migration).owner).toBe("you");
    const state = (value: TarsResponsibility["state"]) => tarsControlsFor({ state: value });
    expect(state("running")).toEqual(["pause", "takeover", "cancel"]);
    // Queued work leads with starting it now, ahead of its place in the queue.
    expect(state("queued")).toEqual(["startNow", "pause", "takeover", "cancel"]);
    expect(tarsCardActions({ controls: state("queued"), attention: [], bridgeTarget: null }).primary).toEqual({ kind: "control", operation: "startNow" });
    expect(state("paused")).toEqual(["resume", "takeover", "cancel"]);
    expect(state("blocked")).toEqual(["resume", "takeover", "cancel"]);
    expect(state("takenOver")).toEqual(["handBack", "cancel"]);
    expect(state("completed")).toEqual([]);
    expect(state("cancelled")).toEqual([]);
    // A completion Stave could not verify leaves only the user's decision.
    expect(tarsControlsFor({ state: "blocked", detailCode: "unverifiedCompletion" })).toEqual(["acceptCompletion", "cancel"]);
  });

  test("a card shows one main action; a waiting proposal's Confirm replaces the control it would repeat", () => {
    const f = fixtures();
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    const kinds = (value: ReturnType<typeof tarsCardActions>) => [value.primary, ...value.more].map((action) => action?.kind === "control" ? action.operation : action?.kind);
    expect(kinds(tarsCardActions(card(model, f.ids.release)))).toEqual(["confirm", "takeover", "bridge", "cancel"]);
    expect(kinds(tarsCardActions(card(model, f.ids.billing)))).toEqual(["pause", "takeover", "bridge", "cancel"]);
    expect(kinds(tarsCardActions(card(model, f.ids.docs)))).toEqual([undefined, "bridge"]);
    // A proposal for another control takes the main slot; the state's own control moves into the menu and Cancel is not offered twice.
    const running = card(model, f.ids.billing);
    const cancel = { ...running, attention: [{ item: { id: "d", kind: "tars-decision" }, decision: { messageId: "m", actionIndex: 0, responsibilityId: f.ids.billing, operation: "cancel" as const, expectedRevision: 2 } }] };
    expect(kinds(tarsCardActions(cancel))).toEqual(["confirm", "pause", "takeover", "bridge"]);
  });

  test("status is unknown until a read succeeds, and only live proposals can be confirmed", () => {
    expect(tarsTrayStatus({ bridge: true, snapshot: null, error: null })).toBe("checking");
    expect(tarsTrayStatus({ bridge: true, snapshot: null, error: "Read failed." })).toBe("unavailable");
    expect(tarsTrayStatus({ bridge: false, snapshot: null, error: null })).toBe("unavailable");
    expect(tarsTrayStatus({ bridge: true, snapshot: {}, error: "Later read failed." })).toBe("stale");
    expect(tarsTrayStatus({ bridge: true, snapshot: {}, error: null })).toBe("ready");
    const f = fixtures();
    expect(tarsPendingProposalKeys(null)).toBeNull();
    expect([...tarsPendingProposalKeys({ responsibilities: f.responsibilities, pendingDecisions: f.pendingDecisions })!]).toEqual(["confirm:message-plan:1"]);
    const moved = f.responsibilities.map((row) => row.id === f.ids.release ? { ...row, revision: 4 } : row);
    expect(tarsPendingProposalKeys({ responsibilities: moved, pendingDecisions: f.pendingDecisions })!.size).toBe(0);
  });
});

describe("Tars run monitor model", () => {
  test("segments follow each stage's latest attempt; the step count is the current stage, or the finished ones once ended", () => {
    const f = fixtures();
    const model = buildTarsTray({ responsibilities: f.responsibilities, attentionItems: f.attentionItems, runs: f.runs, pendingDecisions: f.pendingDecisions });
    const progress = card(model, f.ids.billing).progress!;
    expect(tarsStageSegments(progress)).toEqual(["finished", "current", "pending"]);
    expect(tarsStepCount(progress)).toEqual({ position: 2, total: 3 });
    // The stage start comes from the run's own record, never a guess.
    expect(progress.current?.startedAt).toBe("2026-11-05T00:06:00.000Z");
    expect(progress.stages[2]!.startedAt).toBeNull();
    const ended = { ...progress, current: null, stages: progress.stages.map((stage) => ({ ...stage, current: false, status: stage.id === "cause" ? "blocked" as const : stage.status })) };
    expect(tarsStageSegments(ended)).toEqual(["finished", "stopped", "pending"]);
    expect(tarsStepCount(ended)).toEqual({ position: 1, total: 3 });
    // No stages is an unknown count, not "0/0".
    expect(tarsStepCount({ stages: [], current: null, finished: 0, total: 0 })).toBeNull();
  });
});
