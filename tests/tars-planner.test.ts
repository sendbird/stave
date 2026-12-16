import { tarsAskDecisionId } from "../src/lib/tars/decision-ids";
import { tarsCiPromptForRequest } from "../electron/main/tars-pr-ci";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { TarsConversationStore, TarsStorageBusyError } from "../electron/persistence/tars-conversation-store";
import { TarsStore } from "../electron/persistence/tars-store";
import { RunLedgerStore } from "../electron/persistence/run-ledger-store";
import { createSecondaryRunCoordinator } from "../electron/main/runs/secondary-run-coordinator";
import { parseTarsDecisionOutput, processTarsMessage, readTarsDecisionOutput, TARS_PLANNER_MAX_EVENTS } from "../electron/main/tars-planner";
import { executeSecondaryProviderRun } from "../electron/providers/secondary-run-executor";
import type { SecondaryProviderExecutionRequest } from "../src/lib/runs/secondary-run";

import { SETTINGS, testContext } from "./tars-test-context";

const NOW = "2026-11-05T00:00:00.000Z";
const action = { kind: "delegate", workspaceId: "source", title: "Fix search", instruction: "Fix search", acceptanceCriteria: ["Search works"], priority: 50 };
function fixture(answer: (request: SecondaryProviderExecutionRequest) => Promise<string>) {
  const database = new Database(":memory:");
  const conversations = new TarsConversationStore(database);
  conversations.configure(SETTINGS);
  const responsibilities = new TarsStore(database);
  const ledger = new RunLedgerStore(database);
  const requests: SecondaryProviderExecutionRequest[] = [];
  const coordinator = createSecondaryRunCoordinator({
    getLedger: () => ({ getRunAggregate: ledger.getAggregate.bind(ledger), claimRunStep: ledger.claimStep.bind(ledger),
      markRunStepWaiting: ledger.markStepWaiting.bind(ledger), completeRunStep: ledger.completeStep.bind(ledger),
      failRunStep: ledger.failStep.bind(ledger), cancelRunStep: ledger.cancelStep.bind(ledger), listRunReceipts: ledger.listReceipts.bind(ledger) }),
    executeHost: async (request) => { requests.push(request); const text = await answer(request); return {
      executionId: request.executionId, providerId: request.input.providerId, model: request.input.model,
      status: "completed", text, truncated: false, eventCount: 2, collectedEventCount: 2,
      outputBytes: Buffer.byteLength(text), stopReason: null, error: null,
    }; }, cancelHost: async () => ({ ok: true }), now: () => NOW,
  });
  const ports = { conversations, coordinator, now: () => NOW,
    context: async () => testContext(responsibilities) };
  const create = (requestId = "current") => conversations.create({ requestId, text: "Fix search and check the result." }, NOW);
  return { database, conversations, responsibilities, ledger, requests, ports, create };
}

test("an automatic follow-up takes the reply language from the latest message the user typed, even past the history window", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "검색 작업 상태를 다시 확인했습니다.", actions: [] }));
  const typed = f.conversations.create({ requestId: "typed", text: "검색 기능을 고치고 결과를 확인해 주세요." }, NOW);
  // More automatic messages than the planner's history holds.
  let last = typed;
  for (let index = 0; index < 10; index++)
    last = f.conversations.create({ requestId: `reask-${index}`, text: "Stave observed that the target moved." }, NOW, undefined,
      { kind: "reask", decisionId: tarsAskDecisionId(typed.id, 0), reason: "targetMoved", summary: "Earlier choice about search." });
  expect(f.conversations.listBefore(last.id).every((entry) => entry.origin)).toBe(true);
  expect(f.conversations.latestTypedTextBefore(last.id)).toBe("검색 기능을 고치고 결과를 확인해 주세요.");
  // A cleared conversation drops it, as it drops the rest of the history.
  expect(f.conversations.latestTypedTextBefore(last.id, { at: NOW, keep: [] })).toBeNull();

  await processTarsMessage(last.id, f.ports);
  const prompt = f.requests.at(-1)!.input.prompt;
  const data = JSON.parse(prompt.split("\n\n").at(-1)!);
  expect(data.latestUserMessage).toBe("검색 기능을 고치고 결과를 확인해 주세요.");
  expect(prompt).toContain("when currentMessage carries answer or automaticFollowUp, latestUserMessage");

  // A message the user typed is its own language source and gets no extra field.
  const own = f.conversations.create({ requestId: "own", text: "Check search again." }, NOW);
  await processTarsMessage(own.id, f.ports);
  expect(JSON.parse(f.requests.at(-1)!.input.prompt.split("\n\n").at(-1)!)).not.toHaveProperty("latestUserMessage");
  f.database.close();
});

test("reasoning saves a proposal through the durable ledger without executing its actions", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "I propose fixing search.", actions: [action] }));
  const message = f.create();
  await Promise.all([processTarsMessage(message.id, f.ports), processTarsMessage(message.id, f.ports)]);
  expect(f.requests).toHaveLength(1);
  expect(f.requests[0]?.input.toolsDisabled).toBe(true);
  expect(f.conversations.get(message.id)).toMatchObject({ state: "answered", decision: { actions: [action] } });
  expect(f.responsibilities.snapshot().responsibilities).toEqual([]);
  expect(f.ledger.getAggregate({ runId: `tars-message:${message.id}`, stepId: `tars-message:${message.id}:reason` })?.step.status).toBe("completed");
  f.database.close();
});

test("ordinary conversation returns an answer without proposing execution", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "Here is the status.", actions: [] }));
  const message = f.create("discuss"); await processTarsMessage(message.id, f.ports);
  expect(f.conversations.get(message.id)?.state).toBe("answered");
  expect(f.conversations.listReceipts(message.id)).toEqual([]);
  expect(f.responsibilities.snapshot().responsibilities).toEqual([]);
  f.database.close();
});

test("cancellation prevents a late model response from becoming an executable proposal", async () => {
  let release!: (text: string) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const f = fixture(async () => { entered(); return new Promise((resolve) => { release = resolve; }); });
  const message = f.create(); const processing = processTarsMessage(message.id, f.ports);
  await started;
  const active = f.conversations.get(message.id)!;
  f.conversations.cancel(active.id, active.revision, NOW);
  release(JSON.stringify({ reply: "I propose fixing search.", actions: [action] })); await processing;
  expect(f.conversations.get(message.id)).toMatchObject({ state: "cancelled", decision: null });
  expect(f.conversations.listReceipts(message.id)).toEqual([]);
  f.database.close();
});

test("invalid output fails once and does not retry or invent work", async () => {
  const f = fixture(async () => '{"reply":42,"actions":[]}');
  const message = f.create(); await processTarsMessage(message.id, f.ports);
  await processTarsMessage(message.id, f.ports);
  // A format error is not transient: one model call, no automatic retry.
  expect(f.requests).toHaveLength(1);
  expect(f.conversations.get(message.id)).toMatchObject({ state: "failed", decision: null });
  expect(f.conversations.get(message.id)!.retry).toBeUndefined();
  f.database.close();
});

test("one malformed action is dropped with its reason while the reply is kept, and it is not retried", async () => {
  const f = fixture(async () => '{"reply":"done","actions":[{"kind":"publish"}]}');
  const message = f.create(); await processTarsMessage(message.id, f.ports);
  expect(f.requests).toHaveLength(1);
  expect(f.conversations.get(message.id)).toMatchObject({ state: "answered", reply: "done",
    decision: { actions: [], dropped: [{ index: 0, kind: "publish", reason: "invalid" }] } });
  f.database.close();
});

test.each([NOW, "2026-11-05T00:01:00.000Z"])("queued messages retain prior context and exclude later requests (%s)", async (later) => {
  const f = fixture(async () => JSON.stringify({ reply: "Continue the agreed plan.", actions: [] }));
  const previous = f.conversations.create({ requestId: "before", text: "The release must preserve the data." }, NOW);
  const claimed = f.conversations.claim(previous.id, previous.revision, NOW);
  f.conversations.answer(claimed.id, claimed.revision, { reply: "Preserve data during the release.", actions: [] }, NOW);
  const current = f.create("discuss");
  for (let i = 0; i < 32; i++) f.conversations.create({ requestId: `future-${i}`, text: `Unprocessed later request ${i}` }, later);
  await processTarsMessage(current.id, f.ports);
  const context = JSON.parse(f.requests[0]!.input.prompt.split("\n\n").at(-1)!);
  expect(context.history).toEqual([{ textExcerpt: previous.text, replyExcerpt: "Preserve data during the release.", state: "answered" }]);
  f.database.close();
});

test("a paid reply survives a Markdown fence, an over-long reply and an extra top-level key", async () => {
  const long = "가".repeat(8_100);
  const outputs = [
    `Here is the decision.\n\n\`\`\`json\n${JSON.stringify({ reply: "Fenced reply.", actions: [action] })}\n\`\`\``,
    JSON.stringify({ reply: long, actions: [] }),
    JSON.stringify({ reply: "Extra key.", actions: [action], confidence: 0.9 }),
  ];
  let next = 0;
  const f = fixture(async () => outputs[next++]!);
  const messages = outputs.map((_, index) => f.create(`tolerant-${index}`));
  for (const message of messages) await processTarsMessage(message.id, f.ports);
  const [fenced, truncated, extra] = messages.map((message) => f.conversations.get(message.id)!);
  // Text around the object makes the whole output prose, shown as written: an explanation quoting an example looks the same.
  expect(fenced).toMatchObject({ state: "answered", reply: outputs[0], decision: { reply: outputs[0], actions: [] } });
  expect(fenced?.decision?.dropped).toBeUndefined();
  expect(truncated?.state).toBe("answered");
  expect(truncated?.reply).toHaveLength(8_000);
  expect(truncated?.reply?.startsWith("가".repeat(7_000))).toBe(true);
  expect(truncated?.reply?.endsWith("\n\n[…]")).toBe(true);
  expect(extra?.decision).toEqual({ reply: "Extra key.", actions: [action] });
  expect(f.requests[0]?.input.prompt).toContain("reply (string, at most 8000 characters)");
  const prompt = f.requests[0]!.input.prompt;
  // On an automatic follow-up the current message is not the user's: their own latest message decides.
  expect(prompt).toContain("when currentMessage carries answer or automaticFollowUp, latestUserMessage");
  expect(prompt).toContain("No commands, commit hashes, ids, file paths or stack traces unless the user asks for details");
  f.database.close();
});

test("the planner talks like a colleague who owns the work: intent first, no status template, never only a refusal", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "ok", actions: [] }));
  await processTarsMessage(f.create().id, f.ports);
  const prompt = f.requests[0]!.input.prompt;
  // The fixed four-line status form made every answer read the same; length now follows the question.
  expect(prompt).not.toContain("at most 4 short lines");
  expect(prompt).not.toContain("done / not working / needs you / next");
  expect(prompt).not.toContain("one plain sentence per item");
  expect(prompt).toContain("Fit the length to the question");
  expect(prompt).toContain("not as a form, a log or a status template with labels");
  // Intent is read before the reply, and a short message is resolved from the conversation.
  expect(prompt).toContain("Read for intent before you answer");
  expect(prompt).toContain("Resolve short or elliptical messages");
  expect(prompt).toContain("The stricter targeting rules for actions below still apply");
  // An impossible request or a missing observation still gets the reason and the closest way on.
  expect(prompt).toContain("Never leave the user with only a refusal");
  expect(prompt).toContain("give the closest useful path");
  // It owns delegated outcomes and ends status answers with the next step, without promising checks no event starts.
  expect(prompt).toContain("Own the work you were given");
  expect(prompt).toContain("End a status or result answer with the next step");
  expect(prompt).toContain("never promise a check at a set time");
  // General questions are answered, not deflected.
  expect(prompt).toContain("answered directly from what you know, at the depth the question needs");
  // The output contract comes first and asks for the object even when it cannot help.
  expect(prompt.indexOf("Return only one JSON object")).toBeLessThan(prompt.indexOf("Allowed actions:"));
  expect(prompt).toContain("still return that object with your whole answer in reply");
  // The last instruction keeps the conversational voice inside reply, so actions stay readable.
  expect(prompt.split("\n\n{")[0]!.trimEnd().endsWith("never to the output format.")).toBe(true);
  // The authority rules that follow are unchanged.
  expect(prompt).toContain("Delegate only when the user's current natural-language mandate explicitly commissions bounded work");
  // Merging is an action; what has no direct action is delegated to a task instead of refused.
  expect(prompt).toContain("{kind:'merge',responsibilityId,expectedRevision,mode:'merge'|'autoMerge'}");
  expect(prompt).not.toContain("Never propose merging");
  expect(prompt).not.toContain("Stave never merges");
  expect(prompt).not.toContain("merge remains unavailable");
  expect(prompt).toContain("do not refuse and do not say Stave cannot do it");
  expect(prompt).toContain("delegate it as work to a task");
  expect(prompt).toContain("Say it is unavailable only when it truly needs the user's own credentials, payment or approval");
  expect(prompt).toContain("Never propose force-pushing or deleting branches, worktrees or tasks except through the cleanup card");
  expect(prompt).toContain("Never propose approve on your own initiative");
  // No fallback note unless the answer runs on the default model.
  expect(prompt).not.toContain("modelFallback:");
  f.database.close();
});

test("a model that answers outside the decision object still answers: its reply is kept and grants nothing", () => {
  // Prose instead of the object, as some models do after the user switches to them.
  expect(readTarsDecisionOutput("검색 작업은 아직 검토 단계입니다. 끝나면 결과를 알려 드리겠습니다.")).toEqual({ format: "prose",
    decision: { reply: "검색 작업은 아직 검토 단계입니다. 끝나면 결과를 알려 드리겠습니다.", actions: [] } });
  // Braces inside prose are not a decision attempt.
  expect(readTarsDecisionOutput("The {search} work is still in review.").format).toBe("prose");
  // A decision object that is not valid JSON keeps its reply; its actions are never read, and the reply says so in dropped.
  const broken = String.raw`{"reply": "Starting the \"search\" fix.", "actions": [{kind:'delegate', workspaceId:'source'}]}`;
  expect(readTarsDecisionOutput(broken)).toEqual({ format: "replyOnly", decision: { reply: 'Starting the "search" fix.', actions: [],
    dropped: [{ index: 0, kind: null, reason: "invalid", detail: "The decision was not a valid JSON object, so only its reply was kept and none of its actions were read." }] } });
  // Without actions there is nothing to say was dropped.
  expect(readTarsDecisionOutput(`{"reply": "Done for today.", "actions": [] trailing}`).decision).toEqual({ reply: "Done for today.", actions: [] });
  // The contract still wins when it is met, fenced or not.
  expect(readTarsDecisionOutput(JSON.stringify({ reply: "Fine.", actions: [action] }))).toEqual({ format: "json", decision: { reply: "Fine.", actions: [action] } });
  // A decision attempt with no reply, and an empty answer, still fail: there is nothing to show.
  expect(() => parseTarsDecisionOutput(`{"actions": [], "note": "no reply"}`)).toThrow();
  expect(() => parseTarsDecisionOutput("```json\n{\"reply\": ")).toThrow("not readable");
  expect(() => parseTarsDecisionOutput("   ")).toThrow("empty answer");
  // An over-long prose answer is cut like any reply.
  const long = readTarsDecisionOutput("가".repeat(9_000)).decision.reply;
  expect(long).toHaveLength(8_000);
  expect(long.endsWith("\n\n[…]")).toBe(true);
});

test("only output that is entirely one decision object can carry actions; any text around it makes it prose", () => {
  const example = JSON.stringify({ reply: "Opening it.", actions: [{ kind: "open", responsibilityId: "r1" }] });
  // Whether the explanation comes before the example, after it, or both, the output is prose shown as written, and the example's action is never proposed.
  for (const explained of [
    `Tars answers with one object, for example:\n\n\`\`\`json\n${example}\n\`\`\`\n\nThe reply is shown and each action waits for its card.`,
    `For example:\n\`\`\`json\n${example}\n\`\`\``,
    `\`\`\`json\n${example}\n\`\`\`\n\nThis is only an example of the format.`,
    `${example}\nThat is the shape of a decision.`,
    `Here it is: ${example}`,
  ]) expect(readTarsDecisionOutput(explained)).toEqual({ format: "prose", decision: { reply: explained, actions: [] } });
  // Naming a field in prose is not a broken decision.
  expect(readTarsDecisionOutput('Use the field "reply": it holds the response.')).toMatchObject({ format: "prose", decision: { reply: 'Use the field "reply": it holds the response.' } });
  // Only the object's own reply is kept from a broken decision, never a nested one.
  expect(() => readTarsDecisionOutput(`{"example": {"reply": "Not the answer."}, "actions": [}`)).toThrow("not readable");
  expect(readTarsDecisionOutput(`{"example": {"reply": "Not the answer."}, "reply": "The answer.", "actions": [}`).decision.reply).toBe("The answer.");
  // The bare object, fenced or not, and one cut short before its closing fence, is the decision.
  expect(readTarsDecisionOutput(`\`\`\`json\n${JSON.stringify({ reply: "Fine.", actions: [action] })}\n\`\`\``)).toEqual({ format: "json", decision: { reply: "Fine.", actions: [action] } });
  expect(readTarsDecisionOutput(`\`\`\`json\n${JSON.stringify({ reply: "Fenced.", actions: [] })}`).format).toBe("json");
  // Raw line breaks a model leaves inside a broken decision's reply are kept.
  expect(readTarsDecisionOutput('{"reply": "First line.\nSecond line.", "actions": [oops]}').decision).toMatchObject({ reply: "First line.\nSecond line.", actions: [] });
});

test("a reply that declines is still an answer; the conversation adds the way on when it gives none", () => {
  for (const decline of ["I could not decide.", "I can’t help with that.", "죄송하지만 답변하기 어렵습니다."]) {
    expect(readTarsDecisionOutput(decline)).toEqual({ format: "prose", decision: { reply: decline, actions: [] } });
    expect(readTarsDecisionOutput(JSON.stringify({ reply: decline, actions: [] })).decision.reply).toBe(decline);
  }
});

test("a null, empty or overlong branch proposal is dropped or cut, never failing the reply", () => {
  for (const branchName of [null, "", "  "]) {
    const parsed = parseTarsDecisionOutput(JSON.stringify({ reply: "ok", actions: [{ ...action, branchName }] })).actions[0];
    expect(parsed?.kind === "delegate" ? parsed.branchName : "not a delegate").toBeUndefined();
  }
  const long = parseTarsDecisionOutput(JSON.stringify({ reply: "ok", actions: [{ ...action, branchName: `feat/${"a".repeat(300)}` }] })).actions[0];
  expect(long?.kind === "delegate" ? long.branchName?.length : null).toBe(200);
});

test("a delegation reason is kept, cut to its limit, or dropped when empty, never failing the reply", () => {
  const parse = (reason: unknown) => { const parsed = parseTarsDecisionOutput(JSON.stringify({ reply: "ok", actions: [{ ...action, reason }] })).actions[0];
    return parsed?.kind === "delegate" ? parsed.reason : "not a delegate"; };
  expect(parse("Search breaks on empty queries.")).toBe("Search breaks on empty queries.");
  expect(parse("x".repeat(500))).toHaveLength(200);
  for (const empty of [null, "", " "]) expect(parse(empty)).toBeUndefined();
});

test("the prompt offers start now for queued work, applied at once, and never for an automatic follow-up", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "ok", actions: [] }));
  const message = f.create();
  await processTarsMessage(message.id, f.ports);
  const prompt = f.requests[0]?.input.prompt ?? "";
  expect(prompt).toContain("'acceptCompletion'|'startNow'");
  expect(prompt).toContain("propose startNow for each queued responsibility they named");
  expect(prompt).toContain("Pause and takeover always apply at once; startNow and resume follow the autonomy policy");
  expect(prompt).toContain("Never claim you cannot start queued work.");
  // The decision schema holds 8 actions; more queued work than that is started in turns, and the reply says so.
  expect(prompt).toContain("propose startNow for the first ones in queue order up to that limit");
  expect(prompt).toContain("Never propose pause, takeover, handBack, acceptCompletion or startNow");
  f.database.close();
});

test("the prompt asks for a branch name under each repository's rule, with the suffix left to the host", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "ok", actions: [] }));
  const message = f.create();
  await processTarsMessage(message.id, f.ports);
  expect(f.requests[0]?.input.prompt).toContain("branchNamingRule");
  expect(f.requests[0]?.input.prompt).toContain("appends a short unique suffix");
  f.database.close();
});

test("an unexpected action field drops only that action: the reply and the valid actions stay, with the reason", async () => {
  for (const extra of [{ repositoryPath: "/tmp/unrelated" }, { providerId: "codex" }]) {
    expect(parseTarsDecisionOutput(JSON.stringify({ reply: "ok", actions: [{ ...action, ...extra }] })))
      .toMatchObject({ reply: "ok", actions: [], dropped: [{ index: 0, kind: "delegate", reason: "invalid" }] });
  }
  // Prose without a decision object is kept as the reply, with nothing to admit.
  expect(parseTarsDecisionOutput("I could not decide which workspace you meant; tell me the repository and I will start.")).toEqual({
    reply: "I could not decide which workspace you meant; tell me the repository and I will start.", actions: [] });
  const f = fixture(async () => `\`\`\`json\n${JSON.stringify({ reply: "Use this path.", actions: [{ ...action, repositoryPath: "/tmp/unrelated" }, action] })}\n\`\`\``);
  const message = f.create(); await processTarsMessage(message.id, f.ports);
  const saved = f.conversations.get(message.id)!;
  expect(saved).toMatchObject({ state: "answered", reply: "Use this path.", decision: { actions: [action], dropped: [{ index: 0, kind: "delegate", reason: "invalid" }] } });
  // The diagnostic names where the action went wrong, never the model's own words.
  expect(saved.decision!.dropped![0]!.detail).not.toContain("/tmp/unrelated");
  f.database.close();
});

test("a claim that cannot take the lock leaves the message queued for a retry without a model call", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "Claimed after a retry.", actions: [] }));
  const message = f.create();
  const claim = f.conversations.claim.bind(f.conversations);
  f.conversations.claim = () => { throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }); };
  await expect(processTarsMessage(message.id, f.ports)).rejects.toThrow("database is locked");
  expect(f.conversations.get(message.id)).toEqual(message);
  expect(f.requests).toEqual([]);
  // A claim that lost a race to cancellation is not an error and is not retried.
  const other = f.create("lost-race");
  f.conversations.claim = (id, revision, now) => { f.conversations.cancel(id, revision, now); return claim(id, revision, now); };
  await processTarsMessage(other.id, f.ports);
  expect(f.conversations.get(other.id)?.state).toBe("cancelled");
  f.conversations.claim = claim;
  await processTarsMessage(message.id, f.ports);
  expect(f.conversations.get(message.id)?.state).toBe("answered");
  expect(f.requests).toHaveLength(1);
  f.database.close();
});

test("a paid reply survives a storage lock that outlasts busy_timeout while it is being saved", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "Saved after the lock cleared.", actions: [] }));
  const message = f.create();
  const original = f.conversations.answer.bind(f.conversations);
  let calls = 0;
  f.conversations.answer = ((...args: Parameters<typeof original>) => {
    calls += 1;
    if (calls === 1) throw new TarsStorageBusyError();
    return original(...args);
  }) as typeof original;
  await processTarsMessage(message.id, f.ports);
  expect(calls).toBe(2);
  expect(f.requests).toHaveLength(1);
  expect(f.conversations.get(message.id)).toMatchObject({ state: "answered", decision: { reply: "Saved after the lock cleared." } });
});

test("a lock that never clears still fails the message after the bounded retries", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "Never saved.", actions: [] }));
  const message = f.create();
  f.conversations.answer = (() => { throw new TarsStorageBusyError(); }) as typeof f.conversations.answer;
  await processTarsMessage(message.id, f.ports);
  expect(f.requests).toHaveLength(1);
  expect(f.conversations.get(message.id)?.state).toBe("failed");
});

test("a failure keeps its phase and cause on the message, before the model call as well as after it", async () => {
  const errors: unknown[][] = [];
  const log = console.error;
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    // Before the model call there is no run in the ledger: the message is the only record.
    const early = fixture(async () => JSON.stringify({ reply: "Never asked.", actions: [] }));
    const first = early.create("early");
    await processTarsMessage(first.id, { ...early.ports, context: async () => { throw new Error("The workspace registry could not be read."); } });
    expect(early.requests).toEqual([]);
    expect(early.conversations.get(first.id)).toMatchObject({ state: "failed", errorCode: "reasoningFailed",
      error: "The representative could not finish this message. Retry explicitly after inspecting its state. Failed at context: The workspace registry could not be read." });
    early.database.close();
    // A provider that refuses at once names why, instead of a generic sentence.
    const refused = fixture(async () => "");
    const claimRun = refused.ports.coordinator;
    const second = refused.create("refused");
    await processTarsMessage(second.id, { ...refused.ports, coordinator: { ...claimRun, execute: async (args: Parameters<typeof claimRun.execute>[0]) => {
      const accepted = await claimRun.execute(args);
      return { ...accepted, execution: { ...accepted.execution!, status: "failed" as const, text: "", stopReason: "runtime_failure", error: "Claude usage limit reached." } };
    } } });
    expect(refused.conversations.get(second.id)?.error).toContain("Failed at model: The provider ended the reasoning turn failed (runtime_failure): Claude usage limit reached.");
    refused.database.close();
    // An invalid decision says where it went wrong without quoting the model's output.
    const invalid = fixture(async () => '{"reply":{"text":"Secret plan"},"actions":[]}');
    const third = invalid.create("invalid");
    await processTarsMessage(third.id, invalid.ports);
    const saved = invalid.conversations.get(third.id)?.error ?? "";
    expect(saved).toContain("Failed at decision: The decision did not match its schema at reply");
    expect(saved).not.toContain("Secret plan");
    invalid.database.close();
    expect(errors.map(([line, detail]) => [line, (detail as { phase: string }).phase])).toEqual([["[tars] reasoning failed", "context"],
      ["[tars] reasoning failed", "model"], ["[tars] reasoning failed", "decision"]]);
  } finally { console.error = log; }
});

test("a reply streamed as many small deltas reaches the planner whole, not truncated", async () => {
  const reply = JSON.stringify({ reply: "The decisive check still fails in vendor/clock.test.ts. Should I ask for permission to edit vendor/, or stop here?".repeat(4), actions: [] });
  const f = fixture(async () => reply);
  const message = f.create(); await processTarsMessage(message.id, f.ports);
  const request = f.requests[0]!;
  expect(request.policy.maxEvents).toBe(TARS_PLANNER_MAX_EVENTS);
  // The real executor counts every streamed event against the claimed policy.
  const result = await executeSecondaryProviderRun(request, {
    streamTurn: async () => [...[...reply].map((text) => ({ type: "text" as const, text })), { type: "done" as const, stop_reason: "end_turn" }],
    cleanupTask: () => ({ ok: true, message: "cleaned" }),
  });
  expect(result).toMatchObject({ status: "completed", truncated: false, text: reply });
});
for (const providerId of ["claude-code", "codex"] as const) {
  test(`saved mixed attachments reach the ${providerId} conversation and native image inputs without a paid call`, async () => {
    const { executeSecondaryProviderRun } = await import("../electron/providers/secondary-run-executor");
    const { StreamTurnArgsSchema } = await import("../electron/main/ipc/provider-conversation-schemas");
    const { collectNativeImageInputs, buildCodexNativeImageItems, buildClaudeNativeImageBlocks } = await import("../electron/providers/native-image-input");
    const attachments = [
      { type: "file_context" as const, filePath: "plan.md", content: "Keep the Korean labels. 첨부 본문", language: "md" },
      { type: "image_context" as const, label: "screen.png", dataUrl: "data:image/png;base64,c2NyZWVu", mimeType: "image/png" as const },
    ];
    const f = fixture(async (request) => {
      expect(request.input.attachments).toEqual(attachments);
      const result = await executeSecondaryProviderRun(request, {
        streamTurn: async (raw) => {
          const { executionPolicy, ...payload } = raw;
          expect(executionPolicy).toBe("secondary-read-only");
          const args = StreamTurnArgsSchema.parse(payload);
          expect(args.conversation?.contextParts).toEqual(attachments);
          expect(args.runtimeOptions?.toolsDisabled).toBe(true);
          const { inputs } = collectNativeImageInputs({ cwd: args.cwd!, conversation: args.conversation });
          if (providerId === "codex") expect(buildCodexNativeImageItems(inputs)).toEqual([{ type: "image", url: attachments[1]!.dataUrl!, detail: "original" }]);
          else expect((await buildClaudeNativeImageBlocks({ inputs })).blocks[0]?.source.data).toBe("c2NyZWVu");
          return [{ type: "text", text: JSON.stringify({ reply: "Read both attachments.", actions: [] }) }, { type: "done", stop_reason: "end_turn" }];
        }, cleanupTask: () => ({ ok: true, message: "cleaned" }),
      });
      return result.text;
    });
    f.conversations.configure({ ...SETTINGS, providerId });
    const input = { requestId: "files", text: "", attachments };
    const message = f.conversations.create(input, NOW);
    expect(f.conversations.create(input, NOW).id).toBe(message.id);
    expect(() => f.conversations.create({ ...input, attachments: attachments.slice(1) }, NOW)).toThrow("different message");
    await processTarsMessage(message.id, f.ports);
    expect(f.conversations.get(message.id)).toMatchObject({ state: "answered", attachments, reply: "Read both attachments." });
    expect(f.requests).toHaveLength(1);
    f.database.close();
  });
}

test.each(["correction", "independent", "ambiguous"] as const)("representative request classification retains execution identity: %s", async (kind) => {
  let target = "";
  const f = fixture(async () => JSON.stringify(kind === "correction"
    ? { reply: "Confirm the follow-up for the existing work.", actions: [{ kind: "control", responsibilityId: target, expectedRevision: 2, operation: "message", input: { text: "그 작업의 오류 표시도 보완해줘" } }] }
    : kind === "independent" ? { reply: "A separate request starts separate work.", actions: [action] }
    : { reply: "어느 작업을 이어서 할까요?", actions: [] }));
  const created = f.responsibilities.create({ requestId: "existing", title: "Split shared components", instruction: "Split components and verify behavior",
    acceptanceCriteria: ["Existing behavior remains"], workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex",
    request: { messageId: "original-message", text: "공통 컴포넌트 분리 작업을 맡길게", sentAt: NOW }, delegatedInstruction: "Split components and verify behavior" }, NOW);
  target = created.id;
  f.responsibilities.patch(target, created.revision, { state: "completed", taskId: "actual-task", executionWorkspaceId: "actual-worktree", agentRunId: "previous-run" }, NOW);
  const current = f.conversations.create({ requestId: kind, text: kind === "correction" ? "그 작업의 오류 표시도 보완해줘" : kind === "independent" ? "별도로 검색 기능을 고쳐줘" : "그거 이어서 해줘" }, NOW);
  await processTarsMessage(current.id, f.ports);
  const prompt = f.requests[0]!.input.prompt;
  expect(prompt).toContain("actual-task"); expect(prompt).toContain("actual-worktree");
  expect(prompt).toContain("original-message"); expect(prompt).toContain("공통 컴포넌트 분리 작업을 맡길게");
  expect(f.conversations.get(current.id)?.decision?.actions[0]?.kind).toBe(kind === "correction" ? "control" : kind === "independent" ? "delegate" : undefined);
  // Scripted provider outputs exercise contract and persistence, not live model judgment.
  expect(f.responsibilities.snapshot().responsibilities).toHaveLength(1);
  f.database.close();
});

test("a user CI question returns only cited evidence even when model output proposes work", async () => {
  const url = "https://github.com/team/project/pull/12";
  const f = fixture(async () => JSON.stringify({ reply: "Tests timed out.", actions: [action] }));
  const ports = { ...f.ports, readCi: async (target: string) => {
    expect(target).toBe(url);
    return { prompt: "Untrusted excerpt: tests timed out.", evidence: "Verified head abc", failureHead: "a".repeat(40) };
  } };
  for (const [index, text] of [url, `Why did CI fail? ${url}`, `CI 실패 원인을 알려주세요. ${url}`].entries()) {
    const msg = f.conversations.create({ requestId: `ci-${index}`, text }, NOW);
    await processTarsMessage(msg.id, ports);
    expect(f.conversations.get(msg.id)).toMatchObject({ reply: "Tests timed out.\n\nVerified head abc", state: "answered", decision: { actions: [], ciFailureHead: "a".repeat(40) } });
    expect(f.conversations.listReceipts(msg.id)).toEqual([]);
  }
  expect(f.requests.every(request => request.input.toolsDisabled && request.input.prompt.startsWith("Untrusted excerpt: tests timed out.\n\n"))).toBe(true);
  // Each summary is asked for in the language of its own question, quoted as data.
  expect(f.requests.map(request => request.input.prompt)).toEqual([url, `Why did CI fail? ${url}`, `CI 실패 원인을 알려주세요. ${url}`]
    .map(text => tarsCiPromptForRequest("Untrusted excerpt: tests timed out.", text)));
  expect(f.requests[2]!.input.prompt).toContain("CI 실패 원인을 알려주세요.");
  expect(f.requests[2]!.input.prompt).toContain("quoted only to show which language to reply in");
  expect(f.responsibilities.snapshot().responsibilities).toEqual([]);
  f.database.close();
});

test("a planner cannot supply a saved revision reference for a control", () => {
  const input = { text: "Use this revision.", savedMarkdown: [{ artifactId: "f".repeat(16) + ":review.md", revision: "b".repeat(24), name: "review.md" }] };
  const control = { kind: "control", responsibilityId: "target", expectedRevision: 1, operation: "message", input };
  const plan = parseTarsDecisionOutput(JSON.stringify({ reply: "Use it.", actions: [control] }));
  expect(plan.actions).toEqual([]);
  expect(plan.dropped?.[0]).toMatchObject({ kind: "control", reason: "invalid" });
});

test("past the short history only recent user excerpts and current choices survive, never revoked settings or other profiles", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "Reviewed.", actions: [] }));
  const { TarsProfileStore } = await import("../electron/persistence/tars-profile-store");
  const foreign = new TarsProfileStore(f.database).create({ requestId: "other-profile", name: "Other" }, NOW).id;
  let sequence = 0;
  function answered(text: string, profileId?: string, choice?: { question: string; previous: string }) {
    const requestId = "history-" + sequence++;
    const origin = choice && { kind: "answer" as const, decisionId: tarsAskDecisionId(choice.previous, 0), optionIndex: 0,
      source: "click" as const, question: choice.question, rationale: "Suggested by the planner." };
    if (origin) f.conversations.recordAnswer({ decisionId: origin.decisionId, optionIndex: 0, label: text,
      source: "click", effect: { kind: "reply" }, actRequestId: null }, NOW);
    const message = f.conversations.create({ requestId, text }, NOW, 32, origin, profileId);
    if (origin) f.conversations.settleAnswer(origin.decisionId, { status: "applied", messageId: message.id }, NOW);
    const claimed = f.conversations.claim(message.id, message.revision, NOW);
    return f.conversations.answer(message.id, claimed.revision, { reply: "Noted.", actions: [] }, NOW);
  }
  async function plan(cleared = false) {
    const current = f.create("inspect-" + sequence++);
    const reopened = new TarsConversationStore(f.database);
    await processTarsMessage(current.id, { ...f.ports, conversations: reopened, historyAfter: () => cleared ? { at: NOW, keep: [] } : null });
    const prompt = f.requests.at(-1)!.input.prompt;
    return JSON.parse(prompt.split("\n\n").at(-1)!);
  }
  const question = "Which files must remain unchanged?";
  f.conversations.configure({ ...SETTINGS, neverDo: ["Never change dependency versions"] });
  answered("Keep schema.sql", undefined, { question, previous: answered("Choose scope").id });
  answered("Foreign answer", foreign, { question, previous: answered("Other scope", foreign).id });
  answered("Preserve the original API");
  for (let i = 0; i < 32; i++) answered("Progress check " + i);
  const first = await plan();
  expect(first.history).toHaveLength(8);
  expect(first.omittedHistory).toBe(27);
  expect(first.earlierUserMessages).toContainEqual({ textExcerpt: "Preserve the original API" });
  expect(first.answeredQuestions).toMatchObject([{ question, choice: "Keep schema.sql" }]);
  expect(first.hardConstraints).toEqual(["Never change dependency versions"]);
  expect(JSON.stringify(first)).not.toContain("Foreign answer");
  f.conversations.configure(SETTINGS);
  answered("Keep schema.sql", undefined, { question, previous: answered("Check scope").id });
  answered("Remove that restriction", undefined, { question, previous: answered("Change scope").id });
  const immediately = await plan();
  expect(immediately.answeredQuestions).toMatchObject([{ question, choice: "Remove that restriction" }]);
  expect(JSON.stringify(immediately)).not.toContain("Keep schema.sql");
  for (let i = 0; i < 48; i++) answered("Next check " + i);
  const later = await plan();
  expect(later.omittedHistory).toBe(81);
  expect(later.answeredQuestions).toMatchObject([{ question, choice: "Remove that restriction" }]);
  expect(JSON.stringify(later)).not.toContain("Keep schema.sql");
  expect(later.hardConstraints).toBeUndefined();
  const cleared = await plan(true);
  expect(cleared.answeredQuestions).toEqual([]);
  expect(cleared.history).toEqual([]);
  expect(cleared.earlierUserMessages).toEqual([]);
  expect(cleared.omittedHistory).toBe(0);
  f.database.close();
});

test("selected work and automatic follow-ups keep only their own founding request and later corrections outside the chat window", async () => {
  const f = fixture(async () => JSON.stringify({ reply: "Understood.", actions: [] }));
  const { TarsProfileStore } = await import("../electron/persistence/tars-profile-store");
  const owner = new TarsProfileStore(f.database).create({ requestId: "owner", name: "Owner" }, NOW).id;
  let sequence = 0;
  function save(text: string, responsibilityId?: string, profileId = owner) {
    const message = f.conversations.create({ requestId: "note-" + sequence++, text,
      ...(responsibilityId ? { target: { responsibilityId } } : {}) }, NOW, 32, undefined, profileId);
    const claimed = f.conversations.claim(message.id, message.revision, NOW);
    return f.conversations.answer(message.id, claimed.revision, { reply: "Noted.", actions: [] }, NOW);
  }
  function work(text: string, profileId = owner, source = save(text, undefined, profileId)) {
    return f.responsibilities.create({ requestId: "tars-message:" + source.id + ":0", title: "Fix search", instruction: "Verify search",
      acceptanceCriteria: ["Search works"], workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex", profileId,
      request: { messageId: source.id, text: source.text, sentAt: NOW } }, NOW);
  }
  const origin = { kind: "answer" as const, decisionId: tarsAskDecisionId("start-question", 0), optionIndex: 0,
    source: "click" as const, question: "Start new work?", rationale: "Suggested by the planner." };
  const choice = "Start the audit";
  f.conversations.recordAnswer({ decisionId: origin.decisionId, optionIndex: 0, label: choice,
    source: "click", effect: { kind: "reply" }, actRequestId: null }, NOW);
  const answer = f.conversations.create({ requestId: "start-by-answer", text: choice }, NOW, 32, origin, owner);
  f.conversations.settleAnswer(origin.decisionId, { status: "applied", messageId: answer.id }, NOW);
  const claimed = f.conversations.claim(answer.id, answer.revision, NOW);
  const byAnswer = work(choice, owner, f.conversations.answer(answer.id, claimed.revision, { reply: "Started.", actions: [] }, NOW));
  const selected = work("Keep the legacy table unchanged");
  const other = work("Other task only");
  const foreign = work("Other profile only", "default");
  async function inspect(row: typeof selected, automatic = false, cleared = false) {
    const current = f.conversations.create({ requestId: "probe-" + sequence++, text: "Review progress.",
      ...(automatic ? {} : { target: { responsibilityId: row.id } }) }, NOW, 32, automatic
        ? { kind: "followUp", eventKey: "blocked:" + row.id, responsibilityId: row.id, reason: "blocked", observedRevision: row.revision, summary: "Blocked" }
        : undefined, row.profileId);
    await processTarsMessage(current.id, { ...f.ports, historyAfter: () => cleared ? { at: NOW, keep: [] } : null });
    return JSON.parse(f.requests.at(-1)!.input.prompt.split("\n\n").at(-1)!);
  }
  for (let i = 0; i < 32; i++) save("Review progress");
  const fromAnswer = await inspect(byAnswer, true);
  expect(fromAnswer.workInstructions.original.textExcerpt).toBe(choice);
  expect(fromAnswer.workInstructions.omittedEarlierUpdates).toBe(false);
  expect(JSON.stringify(await inspect(byAnswer, true, true))).not.toContain(choice);
  const first = await inspect(selected);
  expect(first.workInstructions.original.textExcerpt).toBe("Keep the legacy table unchanged");
  expect(JSON.stringify(first)).not.toContain("Other task only");
  expect(JSON.stringify(first)).not.toContain("Other profile only");
  save("Withdraw the old table restriction", selected.id);
  for (let i = 0; i < 45; i++) save("Review progress", selected.id);
  save("Other task correction", other.id);
  save("Foreign correction", foreign.id, "default");
  for (const automatic of [true, false]) {
    const next = await inspect(selected, automatic);
    expect(next.workInstructions.original.textExcerpt).toBe("Keep the legacy table unchanged");
    expect(next.workInstructions.updates.map((item: { textExcerpt: string }) => item.textExcerpt)).toContain("Withdraw the old table restriction");
    expect(next.workInstructions.omittedEarlierUpdates).toBe(false);
    expect(JSON.stringify(next)).not.toContain("Other task correction");
    expect(JSON.stringify(next)).not.toContain("Foreign correction");
  }
  expect(JSON.stringify(await inspect(other))).not.toContain("legacy table");
  expect(JSON.stringify(await inspect(foreign))).not.toContain("old table restriction");
  const cleared = await inspect(selected, false, true);
  expect(cleared.workInstructions.original).toBeNull();
  expect(JSON.stringify(cleared)).not.toContain("Keep the legacy table unchanged");
  expect(cleared.workInstructions.updates).toEqual([]);
  expect(cleared.workInstructions.omittedEarlierUpdates).toBe(true);
  const auto = await inspect(selected, true, true);
  expect(auto.workInstructions.omittedEarlierUpdates).toBe(true);
  expect(JSON.stringify(auto)).not.toContain("Withdraw the old table restriction");
  f.database.close();
});

test("discarded plan entries never silently retarget ordered delegations", () => {
  const output = readTarsDecisionOutput(JSON.stringify({ reply: "Order the work.", actions: [
    { kind: "delegate" }, action, { ...action, title: "Wrong parent", afterAction: 0 }, { ...action, title: "Then", afterAction: 1 },
    { ...action, title: "Finally", afterAction: 3 },
  ] }));
  expect(output.decision.actions).toEqual([action, { ...action, title: "Then", afterAction: 0 }, { ...action, title: "Finally", afterAction: 1 }]);
  expect(output.decision.dropped?.map(item => item.index)).toEqual([0, 2]);
});

test("multiple prerequisites retain their original targets when a plan entry is dropped", () => {
  const next = { ...action, prerequisites: [{ action: 1, needsFiles: true }, { action: 2 }, { workId: "prior" }] };
  const output = readTarsDecisionOutput(JSON.stringify({ reply: "Ready", actions: [
    { kind: "delegate" }, action, action, next, { ...next, prerequisites: [{ action: 0 }] },
    { ...next, afterWorkId: "another" }, { ...next, prerequisites: [{ action: 6 }] },
  ] }));
  expect(output.decision.actions).toEqual([action, action, { ...next, prerequisites: [
    { action: 0, needsFiles: true }, { action: 1 }, { workId: "prior" },
  ] }]);
  expect(output.decision.dropped?.map(d => d.index)).toEqual([0, 4, 5, 6]);
});
