import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { actTars } from "../electron/host-service/tars-control";
import { tarsEventKey, TARS_FOLLOW_UP_WINDOW_CAP } from "../src/lib/tars/events";
import type { TarsDecisionAction } from "../src/lib/tars/conversation";
import { followUpFixture, minutes, START } from "./tars-follow-up-fixture";

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });
function fixture(options: Parameters<typeof followUpFixture>[0] = {}) {
  const f = followUpFixture(options);
  cleanup.push(f.close);
  return f;
}
const blocked = (detail = "The run stopped: tests fail.") => ({ state: "blocked" as const, detail });
const eventsOf = (f: ReturnType<typeof fixture>, id: string) => f.responsibilities.events.listRecent(100).filter((event) => event.responsibilityId === id);

test("scenario 10: without a new event no model call starts; an expired wait produces exactly one reasoned follow-up", async () => {
  const f = fixture(); f.service.start();
  const row = f.responsibility("running");
  for (let tick = 0; tick < 6; tick++) { await f.settle(); f.advance(minutes(5)); }
  expect(f.planner).toHaveLength(0);
  // Waiting for the user in its task is not by itself something Tars judges.
  f.observations.set(row.id, { state: "waiting", detail: "The execution task is waiting for your input or approval.", detailCode: "waitingForUser", detailParams: null });
  await f.settle();
  expect(f.responsibilities.get(row.id)?.state).toBe("waiting");
  f.advance(minutes(59)); await f.settle();
  expect(f.planner).toHaveLength(0);
  f.advance(minutes(1)); await f.settle();
  expect(f.planner).toHaveLength(1);
  expect(f.automatic().map((message) => message.origin)).toEqual([expect.objectContaining({ kind: "followUp", reason: "waitExpired", responsibilityId: row.id })]);
  expect(f.planner[0]!.input.prompt).toContain('"automaticFollowUp":{"reason":"waitExpired"');
  // The same wait never asks again, however long it lasts.
  for (let tick = 0; tick < 12; tick++) { f.advance(minutes(30)); await f.settle(); }
  expect(f.planner).toHaveLength(1);
  expect(eventsOf(f, row.id).map((event) => [event.kind, event.status])).toEqual([["waitExpired", "followedUp"]]);
  expect(f.errors).toEqual([]);
});

test("one follow-up per episode: repeated observations, new words and duplicate deliveries of one block start one turn", async () => {
  const f = fixture(); f.service.start();
  const row = f.responsibility("running");
  f.observations.set(row.id, blocked());
  await f.settle(); await f.settle();
  f.observations.set(row.id, blocked("The run stopped: tests still fail."));
  await f.settle();
  const [event] = eventsOf(f, row.id);
  expect(event).toMatchObject({ kind: "blocked", status: "followedUp" });
  expect(f.responsibilities.recordEvent({ responsibilityId: row.id, kind: "blocked", episode: event!.episode,
    observedRevision: event!.observedRevision, observedState: "blocked", attempt: event!.attempt }, f.now())).toEqual(event!);
  await f.settle();
  expect(f.planner).toHaveLength(1);
  // A new episode (it ran again, then blocked again) is followed up once more.
  f.observations.set(row.id, { state: "running", detail: null }); await f.settle();
  f.observations.set(row.id, blocked()); await f.settle();
  expect(f.planner).toHaveLength(2);
  expect(eventsOf(f, row.id).map((entry) => entry.status)).toEqual(["followedUp", "followedUp"]);
});

test("global cap: past the window cap events wait, the tray says until when, and the next window takes them", async () => {
  const f = fixture({ maxTurns: 20 }); f.service.start();
  const rows = Array.from({ length: TARS_FOLLOW_UP_WINDOW_CAP + 1 }, () => f.responsibility("blocked", { detail: "Stuck." }));
  await f.settle();
  expect(f.planner).toHaveLength(TARS_FOLLOW_UP_WINDOW_CAP);
  const last = rows.at(-1)!;
  expect(f.responsibilities.snapshot().followUps).toEqual([{ responsibilityId: last.id, kind: "blocked", status: "deferred", at: "2026-11-05T01:00:00.000Z" }]);
  f.advance(minutes(30)); await f.settle();
  expect(f.planner).toHaveLength(TARS_FOLLOW_UP_WINDOW_CAP);
  f.advance(minutes(30)); await f.settle();
  expect(f.planner).toHaveLength(TARS_FOLLOW_UP_WINDOW_CAP + 1);
  expect(f.automatic().at(-1)?.origin).toMatchObject({ kind: "followUp", responsibilityId: last.id });
  expect(f.responsibilities.snapshot().followUps).toEqual([]);
});

test("overnight, follow-ups keep coming past the old cap of 20 without a user action, bounded by the hourly window", async () => {
  const f = fixture({ maxTurns: 1 }); f.service.start();
  const OLD_CAP = 20;
  for (let index = 0; index < OLD_CAP + 5; index++) {
    f.responsibility("blocked", { detail: "Stuck." });
    await f.settle();
    f.advance(minutes(61));
  }
  expect(f.planner).toHaveLength(OLD_CAP + 5);
  expect(f.service.getConversation().events?.filter((event) => event.status === "exhausted") ?? []).toHaveLength(0);
  expect(f.responsibilities.snapshot().followUps.filter((state) => state.status === "exhausted")).toEqual([]);
});

test("an event never resumes or reclaims work the user took over or paused", async () => {
  const f = fixture();
  f.conversations.configure({ ...f.conversations.getSettings()!, autonomy: "careful" });
  const taken = f.responsibility("running");
  f.observations.set(taken.id, blocked());
  f.runtime.requestTick(); await f.runtime.drain();
  expect(eventsOf(f, taken.id)).toEqual([expect.objectContaining({ kind: "blocked", status: "pending" })]);
  const current = f.responsibilities.get(taken.id)!;
  await actTars({ requestId: "click-takeover", responsibilityId: taken.id, expectedRevision: current.revision, operation: "takeover", source: "click" },
    { conversations: f.conversations, runtime: f.runtime, now: f.now });
  f.service.start(); await f.settle();
  // The takeover won: the event is superseded and no model call started.
  expect(f.planner).toHaveLength(0);
  expect(eventsOf(f, taken.id).map((event) => event.status)).toEqual(["superseded"]);
  // A follow-up about other work cannot hand back, resume or pause anything by itself.
  const paused = f.responsibility("paused");
  const other = f.responsibility("running");
  const actions: TarsDecisionAction[] = [
    { kind: "control", responsibilityId: taken.id, expectedRevision: f.responsibilities.get(taken.id)!.revision, operation: "handBack" },
    { kind: "control", responsibilityId: paused.id, expectedRevision: paused.revision, operation: "resume" },
    { kind: "ask", question: "Continue the paused check?", options: [
      { label: "Continue", rationale: "It is ready.", effect: { kind: "control", responsibilityId: paused.id, expectedRevision: paused.revision, operation: "resume" } },
      { label: "Wait", rationale: "Keep it paused.", effect: { kind: "reply" } }] },
  ];
  f.replies.push({ reply: "It is blocked.", actions });
  f.observations.set(other.id, blocked());
  await f.settle();
  f.observations.set(other.id, { state: "running", detail: null }); await f.settle();
  // The next block is the revision after this one; the follow-up's reply names it.
  const blockedRevision = f.responsibilities.get(other.id)!.revision + 1;
  f.replies.push({ reply: "Pausing it.", actions: [{ kind: "control", responsibilityId: other.id, expectedRevision: blockedRevision, operation: "pause" },
    { kind: "control", responsibilityId: other.id, expectedRevision: blockedRevision, operation: "resume" }] });
  f.observations.set(other.id, blocked()); await f.settle();
  const [first, second] = f.automatic();
  expect(f.conversations.listReceipts(first!.id).map((receipt) => [receipt.status, receipt.reason])).toEqual([
    ["rejected", "notByFollowUp"], ["rejected", "notByFollowUp"], ["rejected", "notByFollowUp"]]);
  // Pause would apply at once, so it is refused; resume of blocked work only waits for the user's Confirm.
  expect(f.conversations.listReceipts(second!.id).map((receipt) => [receipt.status, receipt.reason])).toEqual([
    ["rejected", "notByFollowUp"], ["proposed", null]]);
  expect(f.responsibilities.get(taken.id)?.state).toBe("takenOver");
  expect(f.responsibilities.get(paused.id)?.state).toBe("paused");
  expect(f.responsibilities.get(other.id)?.state).toBe("blocked");
  expect(f.runControls).toEqual(["takeover"]);
});

test("restart processes unprocessed events once", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "tars-follow-up-"));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, "stave.sqlite");
  const before = followUpFixture({ filename });
  const rows = [before.responsibility("blocked", { detail: "Stuck." }), before.responsibility("blocked", { detail: "Stuck." })];
  // Stave stopped before main processed them.
  await before.close();
  const after = fixture({ filename }); after.service.start(); await after.settle();
  expect(after.planner).toHaveLength(2);
  expect(rows.map((row) => eventsOf(after, row.id).map((event) => event.status))).toEqual([["followedUp"], ["followedUp"]]);
  await after.close();
  const again = fixture({ filename }); again.service.start(); await again.settle();
  expect(again.planner).toHaveLength(0);
  expect(again.automatic()).toHaveLength(2);
});

test("events coalesce per responsibility into the newest change that still stands", async () => {
  const f = fixture();
  const row = f.responsibility("blocked", { detail: "Stuck." });
  const reran = f.responsibilities.patch(row.id, row.revision, { state: "running", detail: null }, f.now());
  f.responsibilities.patch(reran.id, reran.revision, { state: "blocked", detail: "Stuck again." }, f.now());
  f.service.start(); await f.settle();
  expect(eventsOf(f, row.id).map((event) => event.status)).toEqual(["coalesced", "followedUp"]);
  expect(f.planner).toHaveLength(1);
});

test("a change the user already spoke about starts no follow-up", async () => {
  const f = fixture();
  const row = f.responsibility("blocked", { detail: "Stuck." });
  const reran = f.responsibilities.patch(row.id, row.revision, { state: "running", detail: null }, f.now());
  f.responsibilities.patch(reran.id, reran.revision, { state: "blocked", detail: "Stuck again." }, f.now());
  const quiet = f.responsibility("blocked", { detail: "Stuck." });
  f.advance(minutes(1));
  const spoken = f.conversations.create({ requestId: "typed", text: "Why is the second check stuck?" }, f.now());
  const claimed = f.conversations.claim(spoken.id, spoken.revision, f.now());
  f.conversations.answer(claimed.id, claimed.revision, { reply: "Here is the check.", actions: [{ kind: "show", responsibilityId: quiet.id, view: "report" }] }, f.now());
  // Only the second responsibility's change predates the user's words; the first one changed again after them.
  f.advance(minutes(1));
  const again = f.responsibilities.get(row.id)!;
  const moved = f.responsibilities.patch(again.id, again.revision, { state: "running", detail: null }, f.now());
  f.responsibilities.patch(moved.id, moved.revision, { state: "blocked", detail: "Stuck a third time." }, f.now());
  f.service.start(); await f.settle();
  // Unrelated conversation never covers this work; its old changes coalesce into the newest one.
  expect(eventsOf(f, row.id).map((event) => event.status)).toEqual(["coalesced", "coalesced", "followedUp"]);
  expect(eventsOf(f, quiet.id).map((event) => event.status)).toEqual(["superseded"]);
  // The addressed message was already answered; only the other work needs a planner turn.
  expect(f.planner).toHaveLength(1);
  expect(f.automatic().map((message) => message.origin)).toEqual([expect.objectContaining({ responsibilityId: row.id,
    eventKey: tarsEventKey(eventsOf(f, row.id).at(-1)!) })]);
  expect(Date.parse(f.now()) - Date.parse(START)).toBe(minutes(2));
});

test("work paused at the old turn limit before the update is never resumed without the user's click, at any level or rule", async () => {
  for (const autonomy of ["balanced", "handsOff"] as const) {
    const f = fixture();
    f.conversations.configure({ ...f.conversations.getSettings()!, autonomy, allowRules: [{ key: "resume", repositoryPath: null }] });
    f.service.start();
    const row = f.responsibility("running");
    const limit = { state: "waiting" as const, detail: "limit-reached", detailCode: "runPaused" as const, detailParams: { reason: "limit-reached" }, runTurns: 30 };
    f.observations.set(row.id, limit);
    f.runtime.requestTick(); await f.runtime.drain();
    const waiting = f.responsibilities.get(row.id)!;
    f.replies.push({ reply: "It still fits the mandate; resuming.", actions: [{ kind: "control", responsibilityId: row.id, expectedRevision: waiting.revision, operation: "resume" }] });
    await f.settle();
    const [followUp] = f.automatic();
    expect(followUp?.origin).toMatchObject({ kind: "followUp", reason: "limitReached" });
    // Tars may only propose it: the card waits for the user's Resume.
    expect(f.conversations.listReceipts(followUp!.id).map((receipt) => receipt.status)).toEqual(["proposed"]);
    expect(f.runControls).toEqual([]);
    expect(f.responsibilities.get(row.id)?.state).toBe("waiting");
  }
});

test("failed assessment stays visible until an answer for this work without issuing another model turn", async () => {
  let fail = true;
  const f = fixture({ duringPlanner: async () => { if (fail) throw new Error("Not logged in."); } });
  f.service.start();
  const row = f.responsibility("blocked", { detail: "Stuck." });
  await f.settle();
  const failed = f.automatic()[0]!;
  expect(failed.state).toBe("failed");
  const current = () => f.responsibilities.snapshot().responsibilities.find(item => item.id === row.id);
  expect(current()?.failedFollowUpId).toBe(failed.id);
  expect(eventsOf(f, row.id).some(event => event.status === "failed" && event.messageId === failed.id)).toBe(true);
  expect(f.responsibilities.events.endedResultsSinceUser(row.id)).toEqual([]);
  await f.settle();
  expect(f.planner).toHaveLength(1);
  fail = false;
  f.advance(minutes(1));
  await f.send("Check the other work.");
  expect(current()?.failedFollowUpId).toBe(failed.id);
  const updates: string[] = [];
  const off = f.conversations.onChange(scopes => updates.push(...scopes));
  f.service.sendMessage({ requestId: "check", text: "Check the status.", target: { responsibilityId: row.id } });
  await f.service.whenIdle();
  off();
  expect(updates).toContain("snapshot");
  expect(eventsOf(f, row.id).find(event => event.messageId === failed.id)?.status).toBe("superseded");
  expect(current()?.failedFollowUpId).toBeUndefined();
});
