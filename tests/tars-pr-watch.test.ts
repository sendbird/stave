import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { describeTarsNotifications, readTarsNotificationTarget } from "../src/lib/tars/notifications";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TarsStore } from "../electron/persistence/tars-store";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { createTarsPrWatcher, TARS_PR_EXPIRED_RECHECK_MS, TARS_PR_WATCH_MS } from "../electron/host-service/tars-pr-watch";
import { admitTarsFollowUps } from "../electron/main/tars-follow-up";
import { tarsGoalReached } from "../src/lib/tars/completion";
import { parseTarsPrChecks } from "../src/lib/tars/pr-checks";
import { projectTarsDecisions, bindTarsShortAnswer } from "../src/lib/tars/decisions";
import { tarsActionMode } from "../src/lib/tars/autonomy";
import { tarsFollowUpRefusal } from "../electron/host-service/tars-follow-up-admission";
import { applyTarsDecision } from "../electron/host-service/tars-decisions";
import { createTarsConversationService } from "../electron/main/tars-conversation-service";
import { createTarsInspectionReader } from "../electron/main/tars-inspection-readers";
import { createTarsRuntime } from "../electron/host-service/tars-runtime";
import { tarsMergeArchivesCompletedWork } from "../src/lib/tars/merge-archive";
import { applyAppLocale } from "../src/i18n";
import { SETTINGS, REGISTRY } from "./tars-test-context";
import type { TarsResponsibility } from "../src/lib/tars/types";

const START = "2026-11-12T00:00:00.000Z", SHA = "a".repeat(40), SHA2 = "b".repeat(40), SHA3 = "c".repeat(40);
const cleanup: Array<() => void> = [];
afterEach(() => { for (const clean of cleanup.splice(0)) clean(); });
const checks = (conclusion = "SUCCESS", name = "unit") => [{ name, status: "COMPLETED", conclusion }];
function fixture(filename = ":memory:", completionGoal: "pullRequest" | "merge" = "pullRequest") {
  let at = Date.parse(START);
  const now = () => new Date(at).toISOString();
  const db = new Database(filename); cleanup.push(() => { if (!db.closed) db.close(); });
  const conversations = new TarsConversationStore(db); conversations.configure(SETTINGS);
  const responsibilities = new TarsStore(db, { now });
  const created = responsibilities.create({ requestId: "work", title: "Repair checks", instruction: "Repair and verify.",
    acceptanceCriteria: ["Checks pass"], completionGoal, workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex" }, now());
  let row = responsibilities.get(created.id)!;
  if (!row.publication) row = responsibilities.patch(row.id, row.revision, { state: "completed", agentRunId: "run", taskId: "task",
    executionWorkspaceId: "execution", publication: { agentRunId: "run", state: "opened", failedStep: null, commit: SHA, branch: "tars/work", base: "main",
      commitMessage: "fix: checks", title: "fix: checks", url: "https://github.com/example/repo/pull/7", number: 7, error: null, reason: null, updatedAt: now() } }, now());
  const live = { state: "OPEN", number: 7, url: row.publication!.url, baseRefName: "main", isCrossRepository: false, isDraft: true, headRefName: "tars/work", headRefOid: SHA, statusCheckRollup: checks() };
  let unavailable = false;
  const calls: string[][] = [];
  const ports = { responsibilities, conversations, now, resolveWorkspace: async () => ({ path: "/tmp/execution", base: "main", repositoryName: "repo" }),
    run: async (command: "gh" | "git", args: readonly string[]) => {
      expect(command).toBe("gh");
      if (args[0] === "auth") return { ok: true, code: 0, stdout: "", stderr: "" };
      if (args[0] === "api") return { ok: true, code: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: {
        headRefOid: live.headRefOid, reviewThreads: { nodes: [], totalCount: 0 }, reviews: { nodes: [] },
      } } } }), stderr: "" };
      calls.push([...args]);
      if (unavailable) return { ok: false, code: 1, stdout: "", stderr: "gh auth login" };
      if (args[1] === "ready") live.isDraft = false;
      return { ok: true, code: 0, stdout: JSON.stringify(live), stderr: "" };
    } };
  const watcher = createTarsPrWatcher(ports);
  const get = () => responsibilities.get(row.id)!;
  const patch = (value: Partial<TarsResponsibility>) => { const current = get(); return responsibilities.patch(row.id, current.revision, value, now()); };
  const admit = () => admitTarsFollowUps({ events: responsibilities.events, conversations, responsibilities, now, reaskable: () => new Map() });
  const view = () => projectTarsDecisions({ messages: conversations.list(200), receipts: conversations.list(200).flatMap((m) => conversations.listReceipts(m.id)),
    answers: conversations.listAnswers(200), records: [], activity: responsibilities.listActivity(), responsibilities: [get()] });
  const answer = (optionIndex = 0, source: "click" | "words" = "click") => {
    const question = view().find((v) => v.state === "waiting")!;
    const option = question.options[optionIndex]!;
    if (option.kind !== "prReview") throw new Error("Expected PR review option");
    return conversations.recordAnswer({ decisionId: question.id, optionIndex, source, effect: option.effect, label: option.label, actRequestId: null }, now()).answer;
  };
  return { db, ports, row, get, patch, live, calls, watcher, responsibilities, conversations, now, admit, view, answer,
    advance: (ms = 300_000) => { at += ms; }, unavailable: (value = true) => { unavailable = value; } };
}

test("gh rollup parsing distinguishes pending, absent, failed, unknown and bounded names", () => {
  const base = { state: "OPEN", isDraft: true, headRefName: "work", headRefOid: SHA };
  for (const [rollup, state] of [[[], "none"], [checks(), "passed"], [checks("", "pending"), "pending"],
    [[{ context: "legacy", state: "ERROR" }], "failed"], [checks("NEW_STATUS"), "pending"],
    [checks("CANCELLED"), "failed"], [[{ context: "legacy", state: "SUCCESS" }], "passed"]] as const) {
    expect(parseTarsPrChecks({ ...base, statusCheckRollup: rollup }, START).checks.state).toBe(state);
  }
  const bounded = parseTarsPrChecks({ ...base, statusCheckRollup: Array.from({ length: 15 }, (_, i) => checks("FAILURE", `${i}\n${"x".repeat(300)}`)[0]) }, START).checks;
  expect(bounded.failing).toHaveLength(10);
  expect(bounded.failing.every((name) => name.length <= 120 && !name.includes("\n"))).toBe(true);
  expect(() => parseTarsPrChecks({}, START)).toThrow();
});

test("polling is read-only, backs off, records one event per head, and stops after three hours", async () => {
  const f = fixture(); f.live.statusCheckRollup = checks("FAILURE");
  await f.watcher.tick();
  expect(f.get().publication?.checks).toMatchObject({ state: "failed", headSha: SHA, failing: ["unit"] });
  expect(f.get().publication?.watch?.nextAt).toBe("2026-11-12T00:01:00.000Z");
  await f.watcher.tick(); expect(f.calls).toHaveLength(1);
  f.advance(60_000); await f.watcher.tick();
  expect(f.get().publication?.watch?.nextAt).toBe("2026-11-12T00:03:00.000Z");
  f.live.statusCheckRollup = checks(); f.advance(); await f.watcher.tick();
  f.live.statusCheckRollup = checks("FAILURE"); f.advance(); await f.watcher.tick();
  const failed = f.responsibilities.events.listPending().filter((event) => event.kind === "ciFailed");
  expect(failed).toHaveLength(1);
  expect(f.responsibilities.listActivity().some((event) => event.prChecks?.state === "failed")).toBe(true);
  expect(f.calls.every((args) => args[1] === "view")).toBe(true);
  f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  expect(f.get().publication?.watch?.stopped).toBe("expired");
  const count = f.calls.length; f.advance(); await f.watcher.tick(); expect(f.calls).toHaveLength(count);
});

test("file-backed restart preserves the schedule, failure episode and round reservation", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tars-pr-watch-")); cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "tars.sqlite");
  const first = fixture(filename); first.live.statusCheckRollup = checks("FAILURE");
  await first.watcher.tick(); first.admit(); first.db.close();
  const next = fixture(filename); await next.watcher.tick();
  expect(next.calls).toHaveLength(0);
  expect(next.get().publication?.watch?.fixRounds).toBe(1);
  expect(next.admit().created).toBe(0);
  expect(next.conversations.list(200).filter((m) => m.origin?.kind === "followUp")).toHaveLength(1);
});

test("CI continuation uses the existing run-control ledger once and retains the PR", async () => {
  const f = fixture(); f.live.statusCheckRollup = checks("FAILURE"); await f.watcher.tick(); f.admit();
  const followup = f.conversations.list(100).find((m) => m.origin?.kind === "followUp")!;
  expect(followup.text).toContain('CI failed: ["unit"]');
  const requests: string[] = [];
  const runtime = createTarsRuntime({ store: f.responsibilities, now: f.now, validateScope: async () => {},
    prepareWorkspace: async () => "execution", prepareTask: async () => {}, findRun: async () => null, startRun: async () => "run",
    observe: async () => ({ state: "running", detail: null }), controlRun: async () => {}, respondTask: async () => {},
    messages: f.conversations, hasUserTurn: () => false, deliverMessage: async () => "sent",
    continueWork: async (row, continuation) => { requests.push(`${row.executionWorkspaceId}:${continuation.text}`); return "ci-run"; } });
  cleanup.push(() => runtime.stop());
  const row = f.get();
  const action = { kind: "control" as const, responsibilityId: row.id, expectedRevision: row.revision, operation: "message" as const,
    input: { text: "CI failed: unit. Fix and keep the branch." } };
  expect(tarsFollowUpRefusal(action, followup.origin as never, f.responsibilities)).toBeNull();
  const claimed = f.conversations.claim(followup.id, followup.revision, f.now());
  const message = f.conversations.answer(claimed.id, claimed.revision, { reply: "Fixing CI.", actions: [action, action] }, f.now());
  const ports = { conversations: f.conversations, responsibilities: f.responsibilities, now: f.now, readRegistry: () => REGISTRY,
    requestTick: () => {}, control: runtime.act };
  const receipts = await applyTarsDecision({ messageId: message.id, expectedRevision: message.revision }, ports);
  expect(receipts.map((r) => r.status)).toEqual(["applied", "rejected"]);
  await applyTarsDecision({ messageId: message.id, expectedRevision: message.revision }, ports);
  await runtime.drain();
  expect(requests).toHaveLength(1);
  expect(f.get()).toMatchObject({ agentRunId: "ci-run", executionWorkspaceId: "execution", taskId: "task",
    publication: { number: 7, branch: "tars/work", watch: { fixRounds: 1 } } });
  expect(tarsActionMode("publish", "balanced", "automatic", { responsibility: f.get() })).toBe("confirm");
  const verified = f.patch({ state: "resultReady", resultVerifiedRunId: "ci-run" });
  expect(tarsActionMode("publish", "balanced", "automatic", { responsibility: verified })).toBe("auto");
  expect(tarsActionMode("publish", "careful", "automatic", { responsibility: verified })).toBe("confirm");
});

test("two failure heads wake Tars, the third asks the user without another automatic round", async () => {
  const f = fixture(); f.live.statusCheckRollup = checks("FAILURE");
  for (const [index, head] of [SHA, SHA2, SHA3].entries()) {
    f.live.headRefOid = head;
    f.patch({ publication: { ...f.get().publication!, commit: head } });
    f.advance(); await f.watcher.tick(); expect(f.admit().created).toBe(1);
    expect(f.get().publication?.watch?.fixRounds).toBe(Math.min(index + 1, 2));
  }
  const messages = f.conversations.list(200).filter((m) => m.origin?.kind === "followUp");
  expect(messages.filter((m) => m.state === "queued")).toHaveLength(2);
  expect(messages.at(-1)?.state).toBe("answered");
  expect(messages.at(-1)?.reply).toContain("two automatic CI-fix attempts");
  expect(messages.at(-1)?.decision?.actions[0]?.kind).toBe("ask");
  expect(describeTarsNotifications(f.responsibilities.snapshot())).toMatchObject([{ kind: "tars.decision_requested" }]);
  expect(f.admit().created).toBe(0);
});

test("passing CI for an already ready PR records a notice without a review decision", async () => {
  await applyAppLocale("en");
  const f = fixture(); f.live.isDraft = false;
  await f.watcher.tick(); f.admit();
  expect(f.get().publication?.checks).toMatchObject({ isDraft: false, headSha: SHA });
  expect(f.conversations.list(200).find((message) => message.origin?.kind === "followUp")?.reply).toContain("all checks passed");
  expect(f.view().filter((decision) => decision.state === "waiting")).toEqual([]);
  expect(describeTarsNotifications(f.responsibilities.snapshot())).toEqual([]);
});

for (const choice of ["ready", "keepDraft"] as const) test(`${choice}: only an explicit saved choice can change draft status`, async () => {
  await applyAppLocale("en");
  const f = fixture(); await f.watcher.tick(); f.admit();
  expect(f.get().publication?.checks).toMatchObject({ isDraft: true, headSha: SHA });
  expect(f.calls.every((args) => args[1] === "view")).toBe(true);
  const decision = f.view().find((v) => v.state === "waiting")!;
  expect(decision.question).toContain("Mark it ready for review");
  const notifications = describeTarsNotifications(f.responsibilities.snapshot());
  expect(notifications).toHaveLength(1);
  expect(readTarsNotificationTarget(notifications[0]!)).toEqual({ responsibilityId: f.row.id, decisionId: decision.id });
  expect(bindTarsShortAnswer("yes", [decision])).toBeNull();
  await expect(f.watcher.confirm({ decisionId: decision.id })).rejects.toThrow("explicit saved");
  const answer = f.answer(choice === "ready" ? 0 : 1);
  await Promise.all([f.watcher.confirm({ decisionId: answer.decisionId }), f.watcher.confirm({ decisionId: answer.decisionId })]);
  await f.watcher.confirm({ decisionId: answer.decisionId });
  expect(describeTarsNotifications(f.responsibilities.snapshot())).toEqual([]);
  expect(f.calls.filter((args) => args[1] === "ready")).toHaveLength(choice === "ready" ? 1 : 0);
  f.advance(); await f.watcher.tick(); expect(f.admit().created).toBe(0);
  expect(f.conversations.list(200).filter((m) => m.reply === "PR #7: all checks passed")).toHaveLength(1);
});

test("ready refuses changed or failing heads and a words-only answer", async () => {
  for (const failure of ["head", "checks", "words"]) {
    const f = fixture(); await f.watcher.tick(); f.admit();
    const answer = f.answer(0, failure === "words" ? "words" : "click");
    if (failure === "head") f.live.headRefOid = SHA2;
    if (failure === "checks") f.live.statusCheckRollup = checks("FAILURE");
    await expect(f.watcher.confirm({ decisionId: answer.decisionId })).rejects.toThrow();
    expect(f.calls.filter((args) => args[1] === "ready")).toHaveLength(0);
  }
});

test("PR decision notifications disappear when checks or the published head move on", async () => {
  const f = fixture(); await f.watcher.tick(); f.admit();
  expect(describeTarsNotifications(f.responsibilities.snapshot())).toHaveLength(1);
  f.live.headRefOid = SHA2;
  f.patch({ publication: { ...f.get().publication!, commit: SHA2 } });
  f.advance(); await f.watcher.tick();
  expect(describeTarsNotifications(f.responsibilities.snapshot())).toEqual([]);
});

test("unavailable gh stops checks, persists one notice and does not repeat a read immediately after restart", async () => {
  const f = fixture(); f.unavailable(); await f.watcher.tick(); f.admit();
  expect(f.get().publication?.checks?.state).toBe("unavailable");
  expect(f.get().publication?.watch?.stopped).toBe("unavailable");
  f.advance(); await createTarsPrWatcher(f.ports).tick(); f.admit();
  expect(f.calls).toHaveLength(1);
  expect(f.conversations.list(200).filter((m) => m.reply?.includes("checks are unavailable"))).toHaveLength(1);
});

test("closed PRs, no checks, and an unpublished head never trigger a ready card or CI continuation", async () => {
  for (const mode of ["closed", "none", "otherHead"]) {
    const f = fixture();
    if (mode === "closed") f.live.state = "MERGED";
    if (mode === "none") f.live.statusCheckRollup = [];
    if (mode === "otherHead") { f.live.headRefOid = SHA2; f.live.statusCheckRollup = checks("FAILURE"); }
    await f.watcher.tick(); expect(f.admit().created).toBe(0);
    if (mode === "closed") { f.advance(); await f.watcher.tick(); expect(f.calls).toHaveLength(1); }
  }
});


test("the conversation service records the chosen review option before calling the host", async () => {
  const f = fixture(); await f.watcher.tick(); f.admit();
  let confirmed = 0;
  const service = createTarsConversationService({ conversations: f.conversations, responsibilities: f.responsibilities, now: f.now,
    coordinator: {} as never, context: async () => { throw new Error("No planner turn expected"); },
    applyDecision: async () => { throw new Error("No model decision expected"); },
    confirmPrReview: async (decisionId) => { confirmed++; await f.watcher.confirm({ decisionId }); } });
  service.start();
  try {
    await service.whenIdle();
    const decision = f.view().find((v) => v.state === "waiting")!;
    expect((await service.answerDecision({ decisionId: decision.id, optionIndex: 0, source: "words" })).refusal).toBe("invalidOption");
    expect(confirmed).toBe(0);
    const result = await service.answerDecision({ decisionId: decision.id, optionIndex: 0, source: "click" });
    expect(result.answer).toMatchObject({ status: "applied", effect: { kind: "prReview", choice: "ready" } });
    expect(f.calls.filter((args) => args[1] === "ready")).toHaveLength(1);
    const repeat = await service.answerDecision({ decisionId: decision.id, optionIndex: 0, source: "click" });
    expect(repeat.answer?.status).toBe("applied"); expect(confirmed).toBe(1);
  } finally { await service.stop(); }
});

test("pullRequest inspection keeps the saved check summary when the live read fails", async () => {
  const f = fixture(); await f.watcher.tick();
  const reader = createTarsInspectionReader({ tars: f.responsibilities, loadRepositoryRegistry: () => REGISTRY,
    loadTaskMessagesPage: () => null } as never, (async () => { throw new Error("offline"); }) as never);
  const result = await reader(f.get(), "pullRequest");
  expect(result).toMatchObject({ checks: { state: "passed", headSha: SHA }, liveChecks: "unavailable" });
});

test("CI observations never wake paused, taken-over, or cancelled responsibilities", async () => {
  for (const state of ["paused", "takenOver", "cancelled"] as const) {
    const f = fixture(); f.patch({ state }); f.live.statusCheckRollup = checks("FAILURE");
    await f.watcher.tick(); expect(f.admit().created).toBe(0);
    expect(f.get().publication?.watch?.fixRounds).toBe(0);
  }
});

test("a read that races a new publication cannot overwrite the new head", async () => {
  const f = fixture();
  const run = f.ports.run;
  const watcher = createTarsPrWatcher({ ...f.ports, run: async (command, args) => {
    const result = await run(command, args);
    f.patch({ publication: { ...f.get().publication!, commit: SHA2 } });
    return result;
  } });
  await watcher.tick();
  expect(f.get().publication?.commit).toBe(SHA2);
  expect(f.get().publication?.checks).toBeUndefined();
});


test("a passing-check notice is still delivered after an unrelated user message", async () => {
  const f = fixture(); await f.watcher.tick(); f.advance(1_000);
  f.conversations.create({ requestId: "unrelated", text: "Show my other work." }, f.now());
  expect(f.admit().created).toBe(1);
  expect(f.conversations.list(200).some((m) => m.reply === "PR #7: all checks passed")).toBe(true);
});


test("expiry stops automatic reads but an explicit review choice still verifies the head", async () => {
  const f = fixture(); await f.watcher.tick(); f.admit();
  f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  expect(f.get().publication?.watch?.stopped).toBe("expired");
  const answer = f.answer();
  await f.watcher.confirm({ decisionId: answer.decisionId });
  expect(f.calls.filter((args) => args[1] === "ready")).toHaveLength(1);
});


test("a closure observed while marking ready is preserved when its outcome is saved", async () => {
  const f = fixture(); await f.watcher.tick(); f.admit(); const answer = f.answer();
  const watcher = createTarsPrWatcher({ ...f.ports, run: async (command, args) => {
    const result = await f.ports.run(command, args);
    if (args[1] === "ready") f.patch({ publication: { ...f.get().publication!, watch: { ...f.get().publication!.watch!, stopped: "closed", polls: 10 } } });
    return result;
  } });
  await watcher.confirm({ decisionId: answer.decisionId });
  expect(f.get().publication?.watch).toMatchObject({ stopped: "closed", polls: 10, reviewChoice: "ready" });
});


test("a transient network failure retries with backoff and recovers across watcher reconstruction", async () => {
  const f = fixture(); let attempts = 0;
  const ports = { ...f.ports, run: async (...args: Parameters<typeof f.ports.run>) => {
    if (attempts++ === 0) return { ok: false, code: 1, stdout: "", stderr: "network timeout" };
    return f.ports.run(...args);
  } };
  await createTarsPrWatcher(ports).tick();
  expect(f.get().publication?.watch).toMatchObject({ stopped: null, polls: 1, nextAt: "2026-11-12T00:01:00.000Z" });
  await createTarsPrWatcher(ports).tick(); expect(attempts).toBe(1);
  f.advance(60_000); await createTarsPrWatcher(ports).tick();
  expect(f.get().publication?.checks?.state).toBe("passed");
});

test("expiry posts one persisted notice with an explicit rearm preserving the fix budget", async () => {
  const f = fixture(); f.live.statusCheckRollup = checks("");
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick(); f.admit();
  await createTarsPrWatcher(f.ports).tick(); f.admit();
  expect(f.conversations.list(200).filter(m => m.reply?.includes("monitoring stopped after three hours"))).toHaveLength(1);
  const question = f.view().find(v => v.state === "waiting")!;
  expect(question.options[0]).toMatchObject({ kind: "prReview", effect: { choice: "watch" } });
  const answer = f.answer(); await f.watcher.confirm({ decisionId: answer.decisionId });
  expect(f.get().publication?.watch).toMatchObject({ stopped: null, polls: 0, fixRounds: 0, startedAt: f.now() });
  await f.watcher.confirm({ decisionId: answer.decisionId });
  await f.watcher.tick();
  expect(f.calls.filter(args => args.at(-1)?.includes("statusCheckRollup"))).toHaveLength(2);
  expect(f.calls.filter(args => !args.at(-1)?.includes("statusCheckRollup"))).toHaveLength(1);
  f.advance(TARS_PR_WATCH_MS); await createTarsPrWatcher(f.ports).tick(); f.admit();
  expect(f.conversations.list(200).filter(m => m.reply?.includes("monitoring stopped after three hours"))).toHaveLength(2);
});

test("terminal authentication failure offers rearm and preserves exhausted CI rounds", async () => {
  const f = fixture(); f.unavailable(); await f.watcher.tick(); f.admit();
  const current = f.get(); f.patch({ publication: { ...current.publication!, watch: { ...current.publication!.watch!, fixRounds: 2 } } });
  const answer = f.answer(); await f.watcher.confirm({ decisionId: answer.decisionId });
  expect(f.get().publication?.watch).toMatchObject({ stopped: null, fixRounds: 2 });
});

test("observed merge completes only the verified matching execution's merge goal", async () => {
  for (const merged of [false, true]) {
    const f = fixture(":memory:", "merge"); f.patch({ state: "resultReady", resultVerifiedRunId: "run" });
    f.live.state = merged ? "MERGED" : "CLOSED";
    await f.watcher.tick();
    expect(f.get().publication?.watch?.stopped).toBe(merged ? "merged" : "closed");
    expect(f.get().state).toBe(merged ? "completed" : "resultReady");
    expect(tarsGoalReached(f.get())).toBe(merged);
    expect(f.calls.every(args => args[1] === "view")).toBe(true);
    // Only the completion by merge asks for the execution workspace's archive, for the commit that merged.
    if (merged) expect(f.get().mergeArchive).toEqual({ state: "pending", commit: SHA, attempts: 0, nextAt: f.now(), reason: null, updatedAt: f.now() });
    else expect(f.get().mergeArchive).toBeUndefined();
  }
});

test("a pull request goal that completed when the pull request opened asks for the archive once its merge at the published commit is read", async () => {
  const done = fixture(); done.live.state = "MERGED";
  await done.watcher.tick();
  expect(done.get()).toMatchObject({ state: "completed", publication: { watch: { stopped: "merged" } } });
  expect(done.get().mergeArchive).toEqual({ state: "pending", commit: SHA, attempts: 0, nextAt: done.now(), reason: null, updatedAt: done.now() });
  // An open pull request asks for nothing.
  const open = fixture();
  await open.watcher.tick();
  expect(open.get().publication?.watch?.stopped).toBeNull();
  expect(open.get().mergeArchive).toBeUndefined();
  // A merge of another head is not the merge of what Tars published.
  const moved = fixture(); moved.live.state = "MERGED"; moved.live.headRefOid = SHA2;
  await moved.watcher.tick();
  expect(moved.get().publication?.watch?.stopped).toBe("mergedDifferentHead");
  expect(moved.get().mergeArchive).toBeUndefined();
  // Closed without a merge.
  const closed = fixture(); closed.live.state = "CLOSED";
  await closed.watcher.tick();
  expect(closed.get().mergeArchive).toBeUndefined();
  // Work the user ended themselves keeps its workspace.
  for (const detailCode of ["finishedByUser", "acceptedWithoutVerification", "userRunAfterPublication"] as const) {
    const theirs = fixture(); theirs.patch({ detailCode }); theirs.live.state = "MERGED";
    await theirs.watcher.tick();
    expect(theirs.get().publication?.watch?.stopped).toBe("merged");
    expect(theirs.get().mergeArchive).toBeUndefined();
  }
  // The rule itself: only the publishing run's completed pull request goal, once, and never while a follow-up is queued.
  const row = done.row;
  const merged = { ...row.publication!, checks: { state: "passing" as const, failing: [], checkedAt: START, headSha: SHA }, watch: { startedAt: START, nextAt: START, polls: 1, stopped: "merged" as const, fixRounds: 0 } };
  expect(tarsMergeArchivesCompletedWork(row, merged)).toBe(true);
  expect(tarsMergeArchivesCompletedWork({ ...row, agentRunId: "later-run" }, merged)).toBe(false);
  expect(tarsMergeArchivesCompletedWork({ ...row, executionPending: true }, merged)).toBe(false);
  expect(tarsMergeArchivesCompletedWork({ ...row, completionGoal: "result" }, merged)).toBe(false);
  expect(tarsMergeArchivesCompletedWork({ ...row, state: "resultReady" }, merged)).toBe(false);
  expect(tarsMergeArchivesCompletedWork({ ...row, publication: merged }, merged)).toBe(false);
  expect(tarsMergeArchivesCompletedWork({ ...row, mergeArchive: { state: "closed", commit: SHA, attempts: 0, reason: null, updatedAt: START } }, merged)).toBe(false);
  expect(tarsMergeArchivesCompletedWork(row, { ...merged, watch: { ...merged.watch, stopped: "closed" } })).toBe(false);
});


test("an observed merge also completes a merge goal whose result Stave could not verify, never one recorded for another run", async () => {
  const merge = (patch: Record<string, unknown>) => { const f = fixture(":memory:", "merge"); f.patch({ state: "resultReady", ...patch }); f.live.state = "MERGED"; return f; };
  const unverified = merge({ resultVerifiedRunId: null, resultUnverifiedRunId: "run" });
  await unverified.watcher.tick();
  expect(unverified.get()).toMatchObject({ state: "completed", publication: { watch: { stopped: "merged" } } });
  const other = merge({ resultVerifiedRunId: null, resultUnverifiedRunId: "earlier-run" });
  await other.watcher.tick();
  expect(other.get().state).toBe("resultReady");
});

test("a legacy stopped watch gains one actionable notice after restart", async () => {
  const f = fixture();
  f.patch({ publication: { ...f.get().publication!, checks: { state: "unavailable", failing: [], checkedAt: START, headSha: SHA },
    watch: { startedAt: START, nextAt: START, polls: 1, stopped: "unavailable", fixRounds: 2 } } });
  await createTarsPrWatcher(f.ports).tick(); f.admit();
  await createTarsPrWatcher(f.ports).tick(); f.admit();
  expect(f.view().filter(v => v.state === "waiting" && v.options.some(o => o.kind === "prReview" && o.effect.choice === "watch"))).toHaveLength(1);
  expect(f.calls).toHaveLength(0);
});


test("GitHub rate limiting retries instead of stopping as an authorization failure", async () => {
  const f = fixture();
  await createTarsPrWatcher({ ...f.ports, run: async () => ({ ok: false, code: 1, stdout: "", stderr: "HTTP 403: API rate limit exceeded" }) }).tick();
  expect(f.get().publication?.watch).toMatchObject({ stopped: null, polls: 1 });
  f.advance(60_000); await createTarsPrWatcher(f.ports).tick();
  expect(f.get().publication?.checks?.state).toBe("passed");
});

test("a failed publication whose commit merged through another pull request is recorded as merged", async () => {
  const f = fixture();
  const failed = { agentRunId: "run", state: "failed" as const, failedStep: "pr" as const, commit: SHA, branch: "tars/work", base: "gone",
    commitMessage: "fix: checks", title: "fix: checks", url: null, number: null, error: "pull request create failed", reason: "publishFailed" as const, updatedAt: f.now() };
  f.patch({ state: "resultReady", resultVerifiedRunId: "run", publication: failed });
  const merged = { state: "MERGED", number: 9, url: "https://github.com/example/repo/pull/9", headRefName: "tars/work", headRefOid: SHA2, baseRefName: "main", isCrossRepository: false };
  let listed: unknown[] = [merged];
  const calls: string[][] = [];
  const watcher = createTarsPrWatcher({ ...f.ports, run: async (_command, args) => { calls.push([...args]); return { ok: true, code: 0, stdout: JSON.stringify(listed), stderr: "" }; } });
  // Another commit merged from this branch: the failed publish of this commit still waits for a retry.
  await watcher.tick();
  expect(calls).toEqual([["pr", "list", "--head=tars/work", "--state=merged", "--json=state,number,url,headRefName,headRefOid,baseRefName,isCrossRepository"]]);
  expect(f.get().publication?.state).toBe("failed");
  // Read on the watch's backoff, never on every five-second tick.
  await watcher.tick();
  expect(calls).toHaveLength(1);
  listed = [{ ...merged, headRefOid: SHA }];
  f.advance(60_000);
  await watcher.tick();
  const row = f.get();
  expect(row.state).toBe("completed");
  expect(row.publication).toMatchObject({ state: "opened", number: 9, url: merged.url, base: "main", existing: true, failedStep: null, error: null, reason: null, watch: { stopped: "merged" } });
  expect(tarsGoalReached(row)).toBe(true);
  expect(row.mergeArchive).toMatchObject({ state: "pending", commit: SHA, attempts: 0 });
  // A merged publication is settled: nothing reads it again.
  f.advance(3_600_000);
  await watcher.tick();
  expect(calls).toHaveLength(2);
});

test("a failed publication of cancelled work, or one read long after it failed, costs no repeated reads", async () => {
  const f = fixture();
  const failed = { agentRunId: "run", state: "failed" as const, failedStep: "pr" as const, commit: SHA, branch: "tars/work", base: "main",
    commitMessage: "fix: checks", title: "fix: checks", url: null, number: null, error: "pull request create failed", reason: "publishFailed" as const, updatedAt: f.now() };
  f.patch({ state: "resultReady", resultVerifiedRunId: "run", publication: failed });
  const calls: string[][] = [];
  const watcher = createTarsPrWatcher({ ...f.ports, run: async (_command, args) => { calls.push([...args]); return { ok: true, code: 0, stdout: "[]", stderr: "" }; } });
  f.advance(TARS_PR_WATCH_MS + 60_000);
  await watcher.tick();
  f.advance(3_600_000);
  await watcher.tick();
  expect(calls).toHaveLength(1);
  f.patch({ state: "cancelled" });
  const restarted = createTarsPrWatcher({ ...f.ports, run: async (_command, args) => { calls.push([...args]); return { ok: true, code: 0, stdout: "[]", stderr: "" }; } });
  await restarted.tick();
  expect(calls).toHaveLength(1);
  expect(f.get().publication?.state).toBe("failed");
});

test("an expired watch still reads for a merge at a low rate and completes a merge goal at the verified commit", async () => {
  const f = fixture(":memory:", "merge"); f.patch({ state: "resultReady", resultVerifiedRunId: "run" });
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  expect(f.get()).toMatchObject({ state: "resultReady", publication: { watch: { stopped: "expired" } } });
  const expired = f.calls.length;
  // Not on the next ticks: the first merge read waits one slow interval.
  f.advance(); await f.watcher.tick(); await f.watcher.tick();
  expect(f.calls).toHaveLength(expired);
  f.advance(TARS_PR_EXPIRED_RECHECK_MS[0]); await f.watcher.tick(); await f.watcher.tick();
  expect(f.calls).toHaveLength(expired + 1);
  // An open pull request changes nothing, and the next read is further away.
  expect(f.get()).toMatchObject({ state: "resultReady", publication: { watch: { stopped: "expired" } } });
  f.advance(TARS_PR_EXPIRED_RECHECK_MS[0]); await f.watcher.tick();
  expect(f.calls).toHaveLength(expired + 1);
  // A host start reads once, whatever the schedule was.
  const restarted = createTarsPrWatcher(f.ports);
  await restarted.tick(); await restarted.tick();
  expect(f.calls).toHaveLength(expired + 2);
  // Merged at the published commit completes the work.
  f.live.state = "MERGED";
  f.advance(TARS_PR_EXPIRED_RECHECK_MS[0]); await restarted.tick();
  expect(f.get()).toMatchObject({ state: "completed", publication: { commit: SHA, watch: { stopped: "merged" } } });
  expect(tarsGoalReached(f.get())).toBe(true);
  expect(f.calls.every((args) => args[1] === "view")).toBe(true);
  // Settled: no further reads.
  const settled = f.calls.length;
  f.advance(TARS_PR_EXPIRED_RECHECK_MS[3]); await restarted.tick(); await createTarsPrWatcher(f.ports).tick();
  expect(f.calls).toHaveLength(settled);
});

test("an expired watch records a merge at a different head without completing the work", async () => {
  const f = fixture(":memory:", "merge"); f.patch({ state: "resultReady", resultVerifiedRunId: "run" });
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  f.live.state = "MERGED"; f.live.headRefOid = SHA2;
  await createTarsPrWatcher(f.ports).tick();
  expect(f.get()).toMatchObject({ state: "resultReady", publication: { checks: { headSha: SHA2 }, watch: { stopped: "mergedDifferentHead" } } });
  expect(f.get().mergeArchive).toBeUndefined();
});

test("an expired watch records a pull request closed without a merge, and leaves user-finished or unreadable work alone", async () => {
  const f = fixture(":memory:", "merge"); f.patch({ state: "resultReady", resultVerifiedRunId: "run" });
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  f.live.state = "CLOSED";
  await createTarsPrWatcher(f.ports).tick();
  expect(f.get()).toMatchObject({ state: "resultReady", publication: { watch: { stopped: "closed" } } });
  // User-finished work never asks for automatic archiving.
  const done = fixture(); await done.watcher.tick(); done.advance(TARS_PR_WATCH_MS); await done.watcher.tick();
  done.patch({ detailCode: "finishedByUser" });
  const count = done.calls.length;
  done.live.state = "MERGED";
  await createTarsPrWatcher(done.ports).tick();
  expect(done.calls).toHaveLength(count);
  // An access failure pauses even after restart and consumes one recovery attempt.
  const down = fixture(":memory:", "merge"); down.patch({ state: "resultReady", resultVerifiedRunId: "run" });
  await down.watcher.tick(); down.advance(TARS_PR_WATCH_MS); await down.watcher.tick();
  const before = down.get().revision;
  down.unavailable();
  const restarted = createTarsPrWatcher(down.ports);
  await restarted.tick(); await restarted.tick();
  expect(down.get()).toMatchObject({ revision: before + 1, publication: { watch: { stopped: "unavailable", mergeReadFailures: 1 } } });
});

test("an expired completed PR goal checks only merge identity on restart, and only when automatic archiving is on", async () => {
  const f = fixture();
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  f.live.state = "MERGED";
  const count = f.calls.length;
  f.conversations.configure({ ...SETTINGS, archiveMergedWorkspaces: false });
  const restarted = createTarsPrWatcher(f.ports);
  await restarted.tick();
  expect(f.calls).toHaveLength(count);
  f.conversations.configure({ ...SETTINGS, archiveMergedWorkspaces: true });
  await restarted.tick(); await restarted.tick();
  expect(f.calls).toHaveLength(count + 1);
  expect(f.calls.at(-1)?.join(" ")).not.toContain("statusCheckRollup");
  expect(f.get()).toMatchObject({ state: "completed", publication: { watch: { stopped: "merged" } }, mergeArchive: { state: "pending", commit: SHA } });
});

test.each([{ headRefOid: SHA2 }, { headRefName: "other" }, { isCrossRepository: true },
  { url: "https://github.com/example/other/pull/7" }, { number: 8 }])("a late merge with mismatched identity never archives %#", async mismatch => {
  const f = fixture();
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  Object.assign(f.live, { state: "MERGED" }, mismatch);
  await createTarsPrWatcher(f.ports).tick();
  expect(f.get().mergeArchive).toBeUndefined();
  const active = fixture();
  Object.assign(active.live, { state: "MERGED" }, mismatch);
  await active.watcher.tick();
  expect(active.get().mergeArchive).toBeUndefined();
});

test.each([false, true])("the same PR and published head can merge into a retargeted base (expired=%s)", async expired => {
  const f = fixture();
  if (expired) { await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick(); }
  f.live.baseRefName = "new-base";
  f.live.state = "MERGED";
  await createTarsPrWatcher(f.ports).tick();
  expect(f.get()).toMatchObject({ publication: { watch: { stopped: "merged" } }, mergeArchive: { state: "pending", commit: SHA } });
});

test("a recovered PR read after an access failure checks only for merge, without starting CI again", async () => {
  const f = fixture(); f.unavailable(); await f.watcher.tick();
  f.live.state = "MERGED"; f.unavailable(false);
  f.advance(TARS_PR_EXPIRED_RECHECK_MS[0] - 1); await createTarsPrWatcher(f.ports).tick();
  expect(f.calls).toHaveLength(1);
  f.advance(1); await createTarsPrWatcher(f.ports).tick();
  expect(f.get().mergeArchive).toMatchObject({ state: "pending", commit: SHA });
  expect(f.calls.at(-1)?.join(" ")).not.toContain("statusCheckRollup");
});

test("unavailable merge reads back off durably and stop after four failed attempts", async () => {
  const f = fixture(); f.unavailable(); await f.watcher.tick();
  for (const delay of TARS_PR_EXPIRED_RECHECK_MS) {
    const count = f.calls.length;
    f.advance(delay - 1); await createTarsPrWatcher(f.ports).tick();
    expect(f.calls).toHaveLength(count);
    f.advance(1); await createTarsPrWatcher(f.ports).tick();
    expect(f.calls).toHaveLength(count + 1);
  }
  f.advance(86_400_000); await createTarsPrWatcher(f.ports).tick();
  expect(f.calls).toHaveLength(5);
  expect(f.get().publication?.watch).toMatchObject({ mergeReadFailures: 4, stopped: "unavailable" });
});

test("access returning to an open PR resumes only slow merge reads and posts no extra notice", async () => {
  const f = fixture(); f.unavailable(); await f.watcher.tick(); f.admit();
  f.unavailable(false); f.advance(TARS_PR_EXPIRED_RECHECK_MS[0]);
  await f.watcher.tick(); f.admit();
  expect(f.get().publication?.watch).toMatchObject({ stopped: "expired", mergeReadFailures: 0 });
  expect(f.conversations.list(200).filter(m => m.origin?.kind === "followUp" && m.origin.reason === "ciUnavailable")).toHaveLength(1);
  f.live.state = "MERGED";
  f.advance(TARS_PR_EXPIRED_RECHECK_MS[1]); await f.watcher.tick();
  expect(f.calls.slice(1).every(args => !args.at(-1)?.includes("statusCheckRollup"))).toBe(true);
  expect(f.get().mergeArchive?.state).toBe("pending");
});

test("an interrupted check returns only its reserved round and leaves a current failure across restarts", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tars-check-")); cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "checks.sqlite");
  const first = fixture(file);
  first.live.statusCheckRollup = checks("FAILURE");
  await first.watcher.tick();
  expect(first.admit().created).toBe(1);
  const message = first.conversations.list(50)[0]!;
  first.conversations.claim(message.id, message.revision, first.now());
  first.db.close();

  const f = fixture(file);
  const [failed] = f.conversations.recover(f.now());
  expect(failed?.errorCode).toBe("interrupted");
  expect(f.get().publication?.watch?.fixRounds).toBe(0);
  expect(f.admit().created).toBe(0);
  expect(f.conversations.recover(f.now())).toEqual([]);
  f.db.close();

  const next = fixture(file);
  const snapshot = () => next.responsibilities.snapshot().responsibilities.find(row => row.id === next.row.id);
  expect(snapshot()?.failedFollowUpId).toBe(message.id);
  expect(next.get().publication?.watch?.fixRounds).toBe(0);
  expect(next.admit().created).toBe(0);
  next.advance();
  next.live.statusCheckRollup = checks();
  await next.watcher.tick();
  expect(snapshot()?.failedFollowUpId).toBeUndefined();
});

test("a late failure cannot release a different head's reservation or flag its work", async () => {
  const f = fixture();
  f.live.statusCheckRollup = checks("FAILURE");
  await f.watcher.tick();
  f.admit();
  const old = f.conversations.list(50)[0]!;
  f.live.headRefOid = SHA2;
  f.patch({ publication: { ...f.get().publication!, commit: SHA2 } });
  f.advance(); await f.watcher.tick(); f.admit();
  expect(f.get().publication?.watch?.fixRounds).toBe(2);
  f.conversations.fail(old.id, old.revision, "Unavailable", f.now(), "reasoningFailed");
  expect(f.get().publication?.watch?.fixRounds).toBe(2);
  expect(f.responsibilities.snapshot().responsibilities[0]?.failedFollowUpId).toBeUndefined();
});

test("failure and release roll back together when SQLite refuses the reservation change", async () => {
  const f = fixture();
  f.live.statusCheckRollup = checks("FAILURE");
  await f.watcher.tick();
  f.admit();
  const message = f.conversations.list(50)[0]!;
  f.db.exec("CREATE TRIGGER reject_release BEFORE UPDATE ON tars_responsibilities BEGIN SELECT RAISE(ABORT, 'busy'); END;");
  const fail = () => f.conversations.fail(message.id, message.revision, "Interrupted", f.now(), "interrupted");
  expect(fail).toThrow();
  expect(f.conversations.get(message.id)?.state).toBe("queued");
  expect(f.get().publication?.watch?.fixRounds).toBe(1);
  expect(f.responsibilities.events.listRecent().find(e => e.messageId === message.id)?.status).toBe("followedUp");
  f.db.exec("DROP TRIGGER reject_release");
  fail();
  expect(f.get().publication?.watch?.fixRounds).toBe(0);
});

test("queued file consumers keep merge observation alive after the ordinary PR watch expires", async () => {
  const f = fixture();
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  expect(f.get().publication?.watch?.stopped).toBe("expired");
  f.responsibilities.create({ requestId: "next", title: "Consume changes", instruction: "Use changes", acceptanceCriteria: ["Verified"],
    workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex", prerequisites: [{ workId: f.row.id, needsFiles: true }] }, f.now());
  f.live.state = "MERGED";
  await createTarsPrWatcher(f.ports).tick();
  expect(f.get().publication?.watch?.stopped).toBe("merged");
});
