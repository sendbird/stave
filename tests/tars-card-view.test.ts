import { describe, expect, test } from "bun:test";
import { applyAppLocale } from "@/i18n";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { collectBridgeTarsAttentionItems, BRIDGE_ATTENTION_TIER } from "@/lib/bridge/attention-projection";
import { buildTarsSideViewFixtures } from "../src/dev/tars-preview/tars-side-fixtures";
import { buildTarsTrayFixtures } from "../src/dev/tars-preview/tars-fixtures";
import { collectTarsAttention, tarsStateSignalId } from "../src/lib/tars/attention";
import { tarsCardShortcuts, tarsNextAction, tarsTaskOpens } from "../src/lib/tars/card-view";
import { tarsRecordedChangeCount } from "../src/lib/tars/outputs-model";
import { buildTarsTray, type TarsTrayAttentionInput } from "../src/lib/tars/tray-model";
import type { TarsPendingDecision, TarsResponsibility } from "../src/lib/tars/types";

const start = new Date("2026-11-05T00:00:00.000Z");
const can = { answer: true, report: true };

/** One piece of work as its tray card, with the Bridge rows and decisions given. */
function cardOf(row: TarsResponsibility, extra: { attention?: TarsTrayAttentionInput[]; decisions?: TarsPendingDecision[]; runs?: Parameters<typeof buildTarsTray>[0]["runs"] } = {}) {
  const model = buildTarsTray({ responsibilities: [row], attentionItems: extra.attention ?? [], runs: extra.runs ?? {}, pendingDecisions: extra.decisions ?? [] });
  return Object.values(model.lanes).flat()[0]!;
}

function read(row: TarsResponsibility, extra: Parameters<typeof cardOf>[1] = {}, openers: Parameters<typeof tarsNextAction>[1] = can) {
  const card = cardOf(row, extra);
  const next = tarsNextAction(card, openers);
  return { lane: card.lane, code: next.code, actor: next.actor, line: next.line, primary: next.primary };
}

/** The same cases as `tests/tars-next-action.test.ts`, read from the preview's own fixtures and their recorded runs. */
describe("a Tars work card's next action, from the preview's work", () => {
  const tray = () => buildTarsTrayFixtures(start);
  const billing = () => tray().responsibilities.find((row) => row.id === "billing")!;

  test("running work is Tars's: the line says it works and the card offers no button, since the title opens the task", async () => {
    await applyAppLocale("en");
    const f = tray();
    expect(read(billing(), { runs: f.runs })).toEqual({ lane: "running", code: "working", actor: "tars", line: "Tars: on stage Cause, attempt 2", primary: null });
  });

  test("work still being prepared has no task to open yet, and its title is plain text until its run exists", async () => {
    await applyAppLocale("en");
    // The host saves the task id, then prepares the workspace and creates the task (`tars-runtime.ts`).
    const preparing: TarsResponsibility = { ...billing(), state: "preparing", taskId: "tars-billing", executionWorkspaceId: null, agentRunId: null };
    expect(read(preparing)).toEqual({ lane: "running", code: "preparing", actor: "tars", line: "Tars: preparing the workspace", primary: null });
    expect(tarsTaskOpens(preparing)).toBe(false);
    expect(tarsTaskOpens({ ...preparing, executionWorkspaceId: "exec-billing", agentRunId: "run-billing" })).toBe(true);
    expect(tarsTaskOpens({ ...billing(), state: "queued", taskId: null })).toBe(false);
  });

  test("work that has not started still shows a request in its task and a stop there", async () => {
    await applyAppLocale("en");
    const waiting: TarsResponsibility = { ...billing(), state: "preparing" };
    const approval: TarsTrayAttentionInput = { id: "approval:task-billing", kind: "approval", taskId: "task-billing", detail: "Run the database migration" };
    expect(read(waiting, { attention: [approval] })).toMatchObject({ lane: "needsYou", code: "approval", line: "You: approve Run the database migration" });
    const failed: TarsTrayAttentionInput = { id: "turn:run-failed:exec-billing:task-billing:turn-1", kind: "run-failed", taskId: "task-billing", detail: "The provider returned an error." };
    expect(read(waiting, { attention: [failed] })).toMatchObject({ lane: "needsYou", code: "stopped", primary: { kind: "openTask" } });
  });

  test("a proposal Tars waits to have confirmed needs the user, whatever the stored state says", async () => {
    await applyAppLocale("en");
    const f = tray();
    const release = f.responsibilities.find((row) => row.id === "release")!;
    expect(release.state).toBe("paused");
    expect(read(release, { attention: f.attentionItems, decisions: f.pendingDecisions })).toEqual({ lane: "needsYou", code: "confirm", actor: "you",
      line: "You: confirm Tars's proposal to resume this work",
      primary: { kind: "confirm", decision: { messageId: "message-plan", actionIndex: 1, responsibilityId: "release", operation: "resume", expectedRevision: 3 } } });
    // Without the proposal the same work is paused by the user's choice: in progress, with Resume.
    expect(read(release)).toMatchObject({ lane: "running", code: "pausedByYou", line: "Waiting: paused by you", primary: { kind: "control", operation: "resume" } });
  });

  test("a question Tars asks quotes the question itself, not Bridge's sentence around it", async () => {
    await applyAppLocale("en");
    const row = billing();
    const decisions: TarsPendingDecision[] = [{ kind: "ask", responsibilityId: row.id, messageId: "message-ask", actionIndex: 0, operation: null,
      expectedRevision: row.revision, proposedAt: start.toISOString(), question: "Which database should the export read?", optionCount: 2 }];
    const attention = collectBridgeTarsAttentionItems(collectTarsAttention({ responsibilities: [row], pendingDecisions: decisions }));
    expect(attention[0]!.detail).toBe("Tars asks: Which database should the export read?");
    expect(read(row, { attention, decisions })).toMatchObject({ lane: "needsYou", code: "ask", line: "You: answer “Which database should the export read?”", primary: { kind: "answer" } });
    // A window that has Bridge's row but not the decision yet says there is a question, without quoting Bridge.
    expect(read(row, { attention })).toMatchObject({ code: "ask", line: "You: answer Tars's question" });
    // A view that cannot show the decision card offers no button; the card's title still opens the task.
    expect(read(row, { attention, decisions }, { answer: false, report: true }).primary).toBeNull();
  });

  test("a request that waits in a helper's task opens that task in its own workspace, not the work's task", async () => {
    await applyAppLocale("en");
    // The lead waits on a helper (`waitingTaskId`); Bridge's row for the approval sits on the helper's task, in the workspace the helper runs in.
    const waiting: TarsResponsibility = { ...billing(), state: "waiting", detail: "A helper task is waiting for your input or approval.", detailCode: "waitingForUser", waitingTaskId: "task-helper" };
    const approval: TarsTrayAttentionInput = { id: "interaction:approval:exec-helper:task-helper:request-1", kind: "approval", taskId: "task-helper", workspaceId: "exec-helper", detail: "Bash: run the database migration" };
    expect(read(waiting, { attention: [approval] })).toMatchObject({ lane: "needsYou", code: "approval", line: "You: approve Bash: run the database migration",
      primary: { kind: "openTask", request: { taskId: "task-helper", workspaceId: "exec-helper" } } });
  });

  test("blocked work says what the user can do and opens its report on what is unmet", async () => {
    await applyAppLocale("en");
    const side = buildTarsSideViewFixtures(start);
    const search = side.responsibilities.find((row) => row.id === "search")!;
    expect(read(search, { runs: side.runs })).toMatchObject({ lane: "needsYou", code: "unmet", line: "You: see which criteria are unmet", primary: { kind: "openReport" } });
    expect(read(search, { runs: side.runs }, { answer: true, report: false }).primary).toBeNull();
  });

  test("Bridge's review-only rows never change the line or the group: only a real request or a real stop does", async () => {
    await applyAppLocale("en");
    const f = tray();
    const row = (kind: string): TarsTrayAttentionInput => ({ id: `${kind}:task-billing`, kind, taskId: "task-billing", workspaceId: "exec-billing", detail: `Bridge says ${kind}` });
    const working = read(billing(), { runs: f.runs });
    const seen: Record<string, string> = {};
    for (const [kind, tier] of Object.entries(BRIDGE_ATTENTION_TIER)) {
      if (kind.startsWith("tars-")) continue;
      const view = read(billing(), { runs: f.runs, attention: [row(kind)] });
      if (tier === "review") expect(view, kind).toEqual(working);
      else seen[kind] = `${view.lane}:${view.code}`;
    }
    expect(seen).toEqual({ "user-input": "needsYou:question", approval: "needsYou:approval", "agent-run-sign-off": "needsYou:signOff",
      "run-failed": "needsYou:stopped", "agent-run-blocked": "needsYou:actionFailed", "agent-run-stuck": "needsYou:noReport" });
    // The review row is still listed in the card's detail.
    expect(cardOf(billing(), { runs: f.runs, attention: [row("pr-ready-to-merge")] }).attention).toHaveLength(1);
  });

  test("work the user took over or paused is in progress with one way back; what Bridge lists for its task changes nothing", async () => {
    await applyAppLocale("en");
    const migration = tray().responsibilities.find((row) => row.id === "migration")!;
    const held = { lane: "running", code: "takenOver", actor: "waiting", line: "Waiting: you took this over", primary: { kind: "control", operation: "handBack" } } as const;
    expect(read(migration)).toEqual(held);
    const taken: TarsResponsibility = { ...migration, taskId: "task-migration" };
    for (const kind of ["approval", "user-input", "run-failed", "agent-run-stuck"])
      expect(read(taken, { attention: [{ id: `${kind}:task-migration`, kind, taskId: "task-migration", detail: `Bridge says ${kind}` }] }), kind).toEqual(held);
    // A decision Tars itself asks about the work still needs the user.
    const ask: TarsTrayAttentionInput = { id: "tars:decision:message-ask:0", kind: "tars-decision", detail: "Tars asks: should I pick this up again?", tarsResponsibilityId: migration.id };
    expect(read(migration, { attention: [ask] })).toMatchObject({ lane: "needsYou", code: "ask", primary: { kind: "answer" } });
    const paused: TarsResponsibility = { ...billing(), state: "paused" };
    const failed: TarsTrayAttentionInput = { id: "turn:run-failed:exec-billing:task-billing:turn-1", kind: "run-failed", taskId: "task-billing", detail: "The provider returned an error." };
    expect(read(paused, { attention: [failed] })).toMatchObject({ lane: "running", code: "pausedByYou", primary: { kind: "control", operation: "resume" } });
    // A pause that found the task controlled elsewhere is not a choice: the user has to continue there.
    expect(read({ ...paused, detail: "ownership changed", detailCode: "ownershipChanged" })).toMatchObject({ lane: "needsYou", code: "controlledElsewhere", primary: { kind: "openTask" } });
  });

  test("a result waiting for the user's check opens its report; a question or proposal about it comes first", async () => {
    await applyAppLocale("en");
    const side = buildTarsSideViewFixtures(start);
    const checkout: TarsResponsibility = { ...side.responsibilities.find((row) => row.id === "checkout")!, state: "resultReady", completionGoal: "confirmation" };
    const decisions: TarsPendingDecision[] = [{ kind: "ask", responsibilityId: checkout.id, messageId: "message-ask", actionIndex: 0, operation: null,
      expectedRevision: checkout.revision, proposedAt: start.toISOString(), question: "Should the saved card stay first on mobile too?", optionCount: 2 }];
    // Bridge's own rows for the snapshot: the question, and the result review Stave adds for every result that is ready.
    const attention = collectBridgeTarsAttentionItems(collectTarsAttention({ responsibilities: [checkout], pendingDecisions: decisions }));
    expect(attention.map((item) => item.id)).toEqual(["tars:decision:message-ask:0", tarsStateSignalId(checkout)]);
    expect(read(checkout, { attention, decisions, runs: side.runs })).toMatchObject({ code: "ask", line: "You: answer “Should the saved card stay first on mobile too?”", primary: { kind: "answer" } });
    // A control Tars proposes for the same result keeps its Confirm, whichever row Bridge lists first.
    const proposal: TarsPendingDecision[] = [{ responsibilityId: checkout.id, messageId: "message-plan", actionIndex: 0, operation: "acceptCompletion",
      expectedRevision: checkout.revision, proposedAt: start.toISOString() }];
    const rows = collectBridgeTarsAttentionItems(collectTarsAttention({ responsibilities: [checkout], pendingDecisions: proposal }));
    for (const order of [rows, [...rows].reverse()]) expect(read(checkout, { attention: order, decisions: proposal, runs: side.runs })).toMatchObject({ code: "confirm",
      primary: { kind: "confirm", decision: { messageId: "message-plan", actionIndex: 0, operation: "acceptCompletion" } } });
    // Once it is answered only the result review is left, which opens the report.
    expect(read(checkout, { attention: attention.slice(1), runs: side.runs })).toMatchObject({ lane: "needsYou", code: "resultConfirm", line: "You: check the result and accept it", primary: { kind: "openReport" } });
  });

  test("finished work says what came out in one sentence and leads to it: its pull request, else its report, else its task", async () => {
    await applyAppLocale("en");
    const side = buildTarsSideViewFixtures(start);
    const checkout = side.responsibilities.find((row) => row.id === "checkout")!;
    expect(read(checkout, { runs: side.runs })).toEqual({ lane: "done", code: "doneVerified", actor: "done",
      line: "Done: Resolved both findings and reran the checks on the final revision.", primary: { kind: "openReport" } });
    const published: TarsResponsibility = { ...checkout, publication: { state: "opened", failedStep: null, commit: "f00ba12", branch: "tars/checkout", base: "main",
      commitMessage: "fix: show the saved card first", title: checkout.title, url: "https://example.com/acme/shop/pull/42", number: 42, error: null, reason: null, updatedAt: start.toISOString() } };
    expect(read(published, { runs: side.runs })).toMatchObject({ code: "donePullRequest", line: "Done: PR #42 open", primary: { kind: "openPullRequest", url: "https://example.com/acme/shop/pull/42", number: 42 } });
    // A run this window has not read has no report to open yet.
    expect(read(checkout)).toMatchObject({ code: "doneVerified", line: "Done: the requested goal is complete", primary: null });
    const cancelled: TarsResponsibility = { ...billing(), state: "cancelled", agentRunId: null, detail: "The run was cancelled.", detailCode: "runCancelled" };
    expect(read(cancelled)).toMatchObject({ lane: "done", code: "doneCancelled", line: "Done: cancelled — changes already made stay", primary: null });
  });

  test("work the user continued in its task says whose turn it is, and what Tars can still do once their run ended", async () => {
    await applyAppLocale("en");
    const f = tray();
    // The host marks the run the work followed (`followedRunId`) and saves the code for what it observed (`tarsUserRunObservation`).
    const observed = (row: TarsResponsibility, code: NonNullable<TarsResponsibility["detailCode"]>): TarsResponsibility =>
      ({ ...row, followedRunId: row.agentRunId!, detailCode: code, detail: "The host's own English words.", detailParams: null, resultVerifiedRunId: null, resultUnverifiedRunId: null });
    expect(read(observed(billing(), "followingUserRun"), { runs: f.runs })).toMatchObject({ lane: "running", code: "yourTurn",
      line: "Waiting: you are working in the task — Tars continues when you finish", primary: null });
    const side = buildTarsSideViewFixtures(start);
    const checkout = observed(side.responsibilities.find((row) => row.id === "checkout")!, "finishedByUser");
    expect(read(checkout, { runs: side.runs })).toMatchObject({ lane: "done", code: "doneFinishedByUser", line: "Done: finished by you in the task — not verified by Tars", primary: null });
    // The user's run ended and Tars cannot tell where the work stands: Resume is the card's button; Accept and Cancel stay in the detail's menu.
    const search = observed(side.responsibilities.find((row) => row.id === "search")!, "userRunEnded");
    expect(cardOf(search, { runs: side.runs })).toMatchObject({ owner: "observed", controls: ["resume", "acceptCompletion", "cancel"] });
    expect(read(search, { runs: side.runs })).toMatchObject({ lane: "needsYou", code: "userRunEnded", line: "You: resume so Tars can check what your run did",
      primary: { kind: "control", operation: "resume" } });
  });
});

describe("a card's shortcut line", () => {
  const side = () => buildTarsSideViewFixtures(start);
  const opened = (row: TarsResponsibility): TarsResponsibility => ({ ...row, publication: { state: "opened", failedStep: null, commit: "f00ba12", branch: "tars/checkout", base: "main",
    commitMessage: "fix: show the saved card first", title: row.title, url: "https://example.com/acme/shop/pull/42", number: 42, error: null, reason: null, updatedAt: start.toISOString() } });

  test("offers the pull request, the changed files and the work's own workspace, each only while its target exists", () => {
    const f = side();
    const checkout = f.responsibilities.find((row) => row.id === "checkout")!;
    const card = cardOf(opened(checkout), { runs: f.runs });
    const files = tarsRecordedChangeCount(card.run!);
    expect(files).toBeGreaterThan(0);
    expect(tarsCardShortcuts(card)).toEqual({ pullRequest: { url: "https://example.com/acme/shop/pull/42", number: 42 }, changes: { files }, workspace: { workspaceId: checkout.executionWorkspaceId! } });
    // No pull request yet, no run read, no execution workspace: nothing is offered, never a link that leads nowhere.
    expect(tarsCardShortcuts(cardOf(checkout, { runs: f.runs })).pullRequest).toBeNull();
    expect(tarsCardShortcuts(cardOf(checkout)).changes).toBeNull();
    const queued: TarsResponsibility = { ...checkout, state: "queued", taskId: null, agentRunId: null, executionWorkspaceId: null };
    expect(tarsCardShortcuts(cardOf(queued))).toEqual({ pullRequest: null, changes: null, workspace: null });
    // The workspace is the one Tars created for the work, never the one the request came from.
    expect(queued.workspaceId).toBeTruthy();
    // A publication that failed or is underway is not a pull request to open.
    const failed: TarsResponsibility = { ...checkout, publication: { ...opened(checkout).publication!, state: "failed", failedStep: "pr", url: null, number: null, error: "gh pr create failed.", reason: "ghUnavailable" } };
    expect(tarsCardShortcuts(cardOf(failed, { runs: f.runs })).pullRequest).toBeNull();
    // A workspace Tars archived after the merge is no longer there to go to; one it kept still is.
    const archive = (state: "archived" | "kept") => ({ state, commit: "f00ba12", attempts: 1, reason: state === "kept" ? "changedFiles" : null, updatedAt: start.toISOString() });
    expect(tarsCardShortcuts(cardOf({ ...opened(checkout), mergeArchive: archive("archived") }, { runs: f.runs })).workspace).toBeNull();
    expect(tarsCardShortcuts(cardOf({ ...opened(checkout), mergeArchive: archive("kept") }, { runs: f.runs })).workspace).toEqual({ workspaceId: checkout.executionWorkspaceId! });
  });

  test("counts a run's changed files once per run this window read, however often its card renders", () => {
    const f = buildTarsTrayFixtures(start);
    let reads = 0;
    const watched = new Proxy(f.runs["run-billing"]!, { get: (target, key, receiver) => { if (key === "stages") reads += 1; return Reflect.get(target, key, receiver); } }) as AgentRunDetail;
    const billing = f.responsibilities.find((row) => row.id === "billing")!;
    const card = cardOf(billing, { runs: { "run-billing": watched } });
    reads = 0;
    tarsCardShortcuts(card);
    const first = reads;
    for (let index = 0; index < 5; index += 1) { tarsCardShortcuts(card); tarsNextAction(card, can); }
    expect(reads).toBe(first);
  });
});

describe("a ready result whose publication failed", () => {
  const side = () => buildTarsSideViewFixtures(start);
  const failedOf = (row: TarsResponsibility, reason: "ghUnavailable" | "stale" = "ghUnavailable"): TarsResponsibility => ({ ...row, state: "resultReady", completionGoal: "pullRequest",
    resultVerifiedRunId: row.agentRunId, publication: { agentRunId: row.agentRunId!, state: "failed", failedStep: "pr", commit: "f00ba12f00ba12f00ba12f00ba12f00ba12f00ba",
      branch: "feat/checkout", base: "main", commitMessage: "feat: show the saved card first", title: "feat: show the saved card first", url: null, number: null,
      error: "gh pr create failed.", reason, updatedAt: start.toISOString() } });

  test("needs the user: Bridge and the card say why, and the card offers the retry", async () => {
    await applyAppLocale("en");
    const f = side();
    const failed = failedOf(f.responsibilities.find((row) => row.id === "checkout")!);
    const attention = collectBridgeTarsAttentionItems(collectTarsAttention({ responsibilities: [failed] }));
    expect(attention).toMatchObject([{ id: tarsStateSignalId(failed), kind: "tars-blocked", tarsResponsibilityId: failed.id,
      detail: "Publishing this result failed: Stave could not use the GitHub CLI. Install it, run gh auth login in a terminal, then try again. Retry it in Tars." }]);
    expect(BRIDGE_ATTENTION_TIER[attention[0]!.kind]).toBe("blocking");
    const model = buildTarsTray({ responsibilities: [failed], attentionItems: attention, runs: f.runs });
    expect(model.counts).toMatchObject({ needsYou: 1, done: 0 });
    expect(model.lanes.needsYou[0]!.controls).toEqual(["cancel"]);
    expect(read(failed, { attention, runs: f.runs }, { ...can, publish: true })).toMatchObject({ lane: "needsYou", code: "resultPublishFailed",
      line: "You: retry publishing — the GitHub CLI is not available", primary: { kind: "publish", retry: true } });
    // A view that cannot open the publish card still leads to the report.
    expect(read(failed, { attention, runs: f.runs }).primary).toEqual({ kind: "openReport" });
  });

  test("stops needing the user once it is published, accepted or cancelled; a merge goal's open pull request is theirs to review", async () => {
    await applyAppLocale("en");
    const f = side();
    const failed = failedOf(f.responsibilities.find((row) => row.id === "checkout")!);
    const opened = { ...failed.publication!, state: "opened" as const, failedStep: null, error: null, reason: null, url: "https://github.com/example/web/pull/12", number: 12 };
    const lanes = (row: TarsResponsibility) => {
      const attention = collectBridgeTarsAttentionItems(collectTarsAttention({ responsibilities: [row] }));
      return buildTarsTray({ responsibilities: [row], attentionItems: attention, runs: f.runs }).counts;
    };
    expect(lanes(failed)).toMatchObject({ needsYou: 1, done: 0 });
    // Published, or its commit observed merged: the pull request goal is reached and the work completes.
    expect(lanes({ ...failed, state: "completed", publication: opened })).toMatchObject({ needsYou: 0, done: 1 });
    expect(lanes({ ...failed, state: "completed", publication: { ...opened, existing: true,
      watch: { startedAt: start.toISOString(), nextAt: start.toISOString(), polls: 0, stopped: "merged", fixRounds: 0 } } })).toMatchObject({ needsYou: 0, done: 1 });
    // A merge goal whose pull request opened waits for the user's review and merge.
    expect(lanes({ ...failed, completionGoal: "merge", publication: opened })).toMatchObject({ needsYou: 1, done: 0 });
    expect(read({ ...failed, completionGoal: "merge", publication: opened })).toMatchObject({ code: "resultReview", line: "You: review PR #12", primary: { kind: "openPullRequest", number: 12 } });
    expect(lanes({ ...failed, state: "completed", detailCode: "acceptedWithoutVerification" })).toMatchObject({ needsYou: 0, done: 1 });
    expect(lanes({ ...failed, state: "cancelled" })).toMatchObject({ needsYou: 0, done: 1 });
  });
});
