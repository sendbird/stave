import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { TarsStore } from "../electron/persistence/tars-store";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { createTarsRuntime, type TarsExecutionObservation } from "../electron/host-service/tars-runtime";
import { actTars, type TarsControlRequest } from "../electron/host-service/tars-control";
import { describePendingRequests } from "../electron/host-service/local-mcp-pending";
import { addTarsAgentRequestFixtures } from "../src/dev/tars-preview/tars-agent-request-fixtures";
import {
  collectTarsAgentRequests, orderTarsDock, tarsAgentAnswers, tarsAgentRequestForm, tarsAgentRequestId, tarsAgentRequestInput, TARS_AGENT_REQUEST_OPTION_MAX,
} from "../src/lib/tars/agent-requests";
import { BELL_SHORT_QUESTION_OPTIONS } from "../src/lib/bridge/inline-interaction";
import type { TarsActInput, TarsActResult, TarsActionRecord } from "../src/lib/tars/conversation";
import type { TarsDecisionView } from "../src/lib/tars/decisions";
import { stampTarsPendingRequests, TarsPendingRequestSchema, type TarsBridgeApi, type TarsPendingRequest, type TarsResponsibility, type TarsSnapshot } from "../src/lib/tars/types";
import { answerTarsOwnedRequest } from "../src/store/tars-owned-control";
import type { ChatMessage } from "../src/types/chat";

const NOW = "2026-11-09T00:00:00.000Z";
const at = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
const EMPTY: TarsSnapshot = { runtime: "desktop", identity: { id: "personal", name: "Tars", instructions: "", updatedAt: NOW }, pendingDecisions: [], followUps: [], responsibilities: [] };
const queue = () => addTarsAgentRequestFixtures(EMPTY, "queue", { start: new Date(NOW), korean: false });
const rowOf = (snapshot: TarsSnapshot, id: string) => snapshot.responsibilities.find((row) => row.id === id)!;

const APPROVAL: TarsPendingRequest = { kind: "approval", ref: "ref-approval-1", requestId: "approval-1", messageId: "m1", taskId: "exec-task", workspaceId: "execution",
  toolName: "Bash", summary: "Run the test suite — bun test" };
const QUESTION: TarsPendingRequest = { kind: "question", ref: "ref-question-1", requestId: "question-1", messageId: "m2", taskId: "exec-task", workspaceId: "execution",
  toolName: "AskUserQuestion", summary: "Which index?", questions: [{ key: "index", question: "Which index?", options: ["existing", "new"], allowCustom: true }] };

describe("what the agents of Tars-owned work ask, in the dock's model", () => {
  test("an approval of Tars-owned work appears, named by its work and by who asks", () => {
    const [item] = collectTarsAgentRequests(addTarsAgentRequestFixtures(EMPTY, "approval", { start: new Date(NOW), korean: false }).responsibilities);
    expect(item).toMatchObject({ id: tarsAgentRequestId("preview-request-approval"), ref: "preview-request-approval", responsibilityId: "requests-migration",
      title: "Migrate the invoices table", asker: "helper", agentId: null, form: { kind: "approval" } });
    // The task that asked is the helper's own, which the source link opens.
    expect(item!.request).toMatchObject({ taskId: "task-requests-migration-helper", toolName: "Bash" });
  });

  test("a question with options offers them and typed words; a question without options is answered in words", () => {
    const options = collectTarsAgentRequests(addTarsAgentRequestFixtures(EMPTY, "options", { start: new Date(NOW), korean: false }).responsibilities)[0]!;
    expect(options).toMatchObject({ asker: "work", agentId: "debugger" });
    expect(options.form).toEqual({ kind: "options", questions: [{ key: "base-branch", question: "Which base branch should the fix target?", custom: true,
      options: [{ label: "main", description: "Ships with the next regular release." }, { label: "release/2.4", description: "Hotfix for the version customers run now." }] }] });
    const text = collectTarsAgentRequests(addTarsAgentRequestFixtures(EMPTY, "text", { start: new Date(NOW), korean: false }).responsibilities)[0]!;
    expect(text.form).toEqual({ kind: "text", questions: [{ key: "empty-export", question: "What should an export with no invoices contain?", options: [], custom: true }] });
  });

  test("the answers sent are the picked label or the typed words, and only once every question has one", () => {
    const questions = [{ key: "a", question: "A?", options: [{ label: "one", description: null }, { label: "two", description: null }], custom: true },
      { key: "b", question: "B?", options: [], custom: true }];
    expect(tarsAgentAnswers(questions, { a: { option: 1 } })).toBeNull();
    expect(tarsAgentAnswers(questions, { a: { option: 1 }, b: { custom: "   " } })).toBeNull();
    expect(tarsAgentAnswers(questions, { a: { option: 1 }, b: { custom: " header only " } })).toEqual({ a: "two", b: "header only" });
    expect(tarsAgentAnswers(questions, { a: { custom: "three" }, b: { custom: "x".repeat(2_001) } })).toBeNull();
    // Typed words are no answer where the question does not take them.
    expect(tarsAgentAnswers([{ ...questions[0]!, custom: false }], { a: { custom: "three" } })).toBeNull();
    expect(tarsAgentRequestInput({ ref: "r" }, { operation: "answer", answers: { a: "two" } })).toEqual({ requestRef: "r", answers: { a: "two" } });
    expect(tarsAgentRequestInput({ ref: "r" }, { operation: "approve" })).toEqual({ requestRef: "r" });
  });

  test("a question shows at most as many options as the notification bell; anything else is answered in its task", () => {
    expect(TARS_AGENT_REQUEST_OPTION_MAX).toBe(BELL_SHORT_QUESTION_OPTIONS.max);
    const question = (patch: Partial<NonNullable<TarsPendingRequest["questions"]>[number]>, request: Partial<TarsPendingRequest> = {}): TarsPendingRequest =>
      ({ ...QUESTION, questions: [{ key: "k", question: "Q?", options: ["a", "b"], ...patch }], ...request });
    expect(tarsAgentRequestForm(question({ options: ["a", "b", "c", "d"] })).kind).toBe("options");
    expect(tarsAgentRequestForm(question({ options: ["a", "b", "c", "d", "e"] })).kind).toBe("task");
    expect(tarsAgentRequestForm(question({ taskOnly: true })).kind).toBe("task");
    expect(tarsAgentRequestForm(question({}, { partial: true })).kind).toBe("task");
    expect(tarsAgentRequestForm({ ...QUESTION, questions: [] }).kind).toBe("task");
    // Without `allowCustom` the options are the only answers.
    expect(tarsAgentRequestForm(question({}))).toMatchObject({ kind: "options", questions: [{ custom: false }] });
  });

  test("several waiting items are one sequence with Tars's own decisions, oldest first", () => {
    const items = collectTarsAgentRequests(queue().responsibilities);
    expect(items.map((item) => item.ref)).toEqual(["preview-request-approval", "preview-request-options", "preview-request-text", "preview-request-cut"]);
    expect(items.map((item) => item.form.kind)).toEqual(["approval", "options", "text", "approval"]);
    const decisions = [{ id: "ask:m:0", since: at(2.5) }, { id: "unverified:w:1", since: at(0) }];
    expect(orderTarsDock([...decisions, ...items]).map((entry) => entry.id)).toEqual(["unverified:w:1", "request:preview-request-approval", "request:preview-request-options",
      "ask:m:0", "request:preview-request-text", "request:preview-request-cut"]);
    // Equal times keep the order they came in.
    expect(orderTarsDock([{ id: "b", since: NOW }, { id: "a", since: NOW }]).map((entry) => entry.id)).toEqual(["b", "a"]);
  });

  test("a request answered elsewhere, or stale because its work stopped waiting, leaves the list", () => {
    const snapshot = queue();
    const billing = rowOf(snapshot, "requests-billing");
    const without = (rows: TarsResponsibility[]) => collectTarsAgentRequests(rows).map((item) => item.ref);
    // Answered in the task or from the bell: the host's next look no longer lists it.
    expect(without([{ ...billing, pendingRequests: billing.pendingRequests!.slice(1) }])).toEqual(["preview-request-text", "preview-request-cut"]);
    // The turn ended or the run stopped: the host clears the list.
    expect(without([{ ...billing, state: "running", pendingRequests: undefined }])).toEqual([]);
    // Work that ended, paused or was taken over is not answered through Tars even if a list was left behind.
    for (const state of ["paused", "takenOver", "completed", "cancelled", "blocked", "resultReady"] as const) expect(without([{ ...billing, state }])).toEqual([]);
    // The user's own turn in the task: the work reads as running and what the turn asks still shows.
    expect(without([{ ...billing, state: "running", detailCode: "userTurnInTask" }])).toHaveLength(3);
  });

  test("a request Tars already offers to answer on its own card is one dock item, not two", () => {
    const rows = queue().responsibilities;
    const control = (operation: "approve" | "answer", requestRef: string) => ({ kind: "control" as const, label: null, rationale: null,
      control: { responsibilityId: "requests-migration", expectedRevision: 2, operation, input: { requestRef } } });
    const waiting: Pick<TarsDecisionView, "state" | "options"> = { state: "waiting", options: [control("approve", "preview-request-approval")] };
    expect(collectTarsAgentRequests(rows, [waiting]).map((item) => item.ref)).not.toContain("preview-request-approval");
    // Once that card is answered or retired, the raw request is back if it still waits.
    expect(collectTarsAgentRequests(rows, [{ ...waiting, state: "answered" }]).map((item) => item.ref)).toContain("preview-request-approval");
  });

  test("a request of a task Tars does not own never appears: only a responsibility's own list is read", () => {
    const foreign = { ...APPROVAL, ref: "foreign-ref", taskId: "someone-elses-task", workspaceId: "another-workspace" };
    // Nothing links it to Tars's work, so there is no row to carry it.
    expect(collectTarsAgentRequests(queue().responsibilities).some((item) => item.ref === foreign.ref)).toBe(false);
    expect(collectTarsAgentRequests([])).toEqual([]);
  });

  test("a request keeps the time it was first seen waiting, so its place in the queue does not move", () => {
    const first = stampTarsPendingRequests([APPROVAL], undefined, at(1));
    expect(first).toEqual([{ ...APPROVAL, since: at(1) }]);
    const next = stampTarsPendingRequests([APPROVAL, QUESTION], first, at(5));
    expect(next.map((request) => request.since)).toEqual([at(1), at(5)]);
    // An unchanged list is equal to the saved one: no new revision for nothing.
    expect(stampTarsPendingRequests([APPROVAL, QUESTION], next, at(9))).toEqual(next);
    for (const request of next) expect(TarsPendingRequestSchema.safeParse(request).success).toBe(true);
  });

  test("the host's copy of a question says what the dock can answer exactly", () => {
    const part = (questions: unknown[]) => [{ id: "m1", role: "assistant", parts: [{ type: "user_input", requestId: "q", toolName: "AskUserQuestion", state: "input-requested", questions }] }] as unknown as ChatMessage[];
    const [plain] = describePendingRequests(part([{ question: "Which branch?", header: "Branch", options: [{ label: "main", description: "Next release." }, { label: "release/2.4", description: "" }] }]), 6);
    expect(plain!.questions).toEqual([{ key: "Which branch?", question: "Which branch?", options: ["main", "release/2.4"], descriptions: ["Next release.", ""], allowCustom: true }]);
    expect(plain!.partial).toBeUndefined();
    const [exact] = describePendingRequests(part([{ question: "Only these?", header: "", options: [{ label: "yes", description: "" }], allowCustom: false }]), 6);
    expect(exact!.questions![0]).toEqual({ key: "Only these?", question: "Only these?", options: ["yes"] });
    // Several picks, a number, a link, or an option whose value is not its label: only the task answers those as asked.
    for (const question of [{ multiSelect: true }, { inputType: "number" }, { linkUrl: "https://example.com" }, { options: [{ label: "Yes", description: "", value: "y" }] },
      { options: Array.from({ length: 9 }, (_, index) => ({ label: `option ${index}`, description: "" })) }]) {
      const [request] = describePendingRequests(part([{ question: "Q?", header: "", options: [{ label: "a", description: "" }], ...question }]), 6);
      expect(request!.questions![0]!.taskOnly).toBe(true);
    }
    const [cut] = describePendingRequests(part([{ question: "Kept?", header: "", options: [] }, { question: "x".repeat(4_001), header: "", options: [] }]), 6);
    expect(cut).toMatchObject({ partial: true, questions: [{ key: "Kept?" }] });
    expect(TarsPendingRequestSchema.safeParse({ ...QUESTION, ...plain, ref: "r", taskId: "t", workspaceId: "w" }).success).toBe(true);
  });
});

/** A bridge whose `act` is the test's: it records what the dock sent. */
function bridgeOf(snapshot: () => TarsSnapshot, act: (input: TarsActInput) => Promise<TarsActResult>) {
  const sent: TarsActInput[] = [];
  let reads = 0;
  const bridge = { get: async () => { reads++; return structuredClone(snapshot()); }, act: async (input: TarsActInput) => { sent.push(input); return act(input); } } as unknown as TarsBridgeApi;
  return { bridge, sent, reads: () => reads };
}
const record = (input: TarsActInput, patch: Partial<TarsActionRecord> = {}): TarsActionRecord => ({ requestId: input.requestId, source: input.source, requestHash: "a".repeat(64),
  action: { kind: "control", responsibilityId: input.responsibilityId, expectedRevision: input.expectedRevision, operation: input.operation, ...(input.input ? { input: input.input } : {}) },
  status: "applied", error: null, reason: null, revision: 2, createdAt: NOW, updatedAt: NOW, ...patch });

describe("answering from the dock", () => {
  const approvalItem = { ref: "preview-request-approval", responsibilityId: "requests-migration" };

  test("an approval is answered through Tars's control path, once, bound to the work's current revision", async () => {
    const snapshot = queue();
    const { bridge, sent } = bridgeOf(() => snapshot, async (input) => ({ record: record(input), snapshot }));
    const outcome = await answerTarsOwnedRequest({ item: approvalItem, response: { operation: "approve" }, source: "click", bridge });
    expect(outcome).toMatchObject({ kind: "delivered", record: { status: "applied", source: "click", action: { operation: "approve", input: { requestRef: "preview-request-approval" } } } });
    expect(sent).toEqual([{ requestId: expect.stringMatching(/^request:/), responsibilityId: "requests-migration", expectedRevision: rowOf(snapshot, "requests-migration").revision,
      operation: "approve", input: { requestRef: "preview-request-approval" }, source: "click" }]);
  });

  test("deny, an option and typed words take the same path with the request's ref", async () => {
    const snapshot = queue();
    const { bridge, sent } = bridgeOf(() => snapshot, async (input) => ({ record: record(input), snapshot }));
    await answerTarsOwnedRequest({ item: approvalItem, response: { operation: "deny" }, source: "click", bridge });
    await answerTarsOwnedRequest({ item: { ref: "preview-request-options", responsibilityId: "requests-billing" }, response: { operation: "answer", answers: { "base-branch": "release/2.4" } }, source: "key", bridge });
    await answerTarsOwnedRequest({ item: { ref: "preview-request-text", responsibilityId: "requests-billing" }, response: { operation: "answer", answers: { "empty-export": "A header row only." } }, source: "click", bridge });
    expect(sent.map(({ operation, input, source }) => ({ operation, input, source }))).toEqual([
      { operation: "deny", input: { requestRef: "preview-request-approval" }, source: "click" },
      { operation: "answer", input: { requestRef: "preview-request-options", answers: { "base-branch": "release/2.4" } }, source: "key" },
      { operation: "answer", input: { requestRef: "preview-request-text", answers: { "empty-export": "A header row only." } }, source: "click" }]);
  });

  test("a request answered elsewhere is closed without an error and without being sent", async () => {
    const snapshot = queue();
    const answered = { ...snapshot, responsibilities: snapshot.responsibilities.map((row) => row.id === "requests-migration" ? { ...row, state: "running" as const, pendingRequests: undefined } : row) };
    const { bridge, sent, reads } = bridgeOf(() => answered, async (input) => ({ record: record(input), snapshot: answered }));
    expect(await answerTarsOwnedRequest({ item: approvalItem, response: { operation: "approve" }, source: "click", bridge })).toEqual({ kind: "gone" });
    expect(reads()).toBe(1);
    expect(sent).toEqual([]);
    // The task answered it between the read and the send: the host says so, and it is still not an error.
    const raced = bridgeOf(() => snapshot, async (input) => ({ record: record(input, { status: "rejected", reason: "requestUnavailable", error: "That request is not waiting." }), snapshot: answered }));
    expect(await answerTarsOwnedRequest({ item: approvalItem, response: { operation: "approve" }, source: "click", bridge: raced.bridge })).toEqual({ kind: "gone" });
  });

  test("a lost approval response rechecks the work without repeating the operation", async () => {
    const snapshot = queue();
    let applied = false;
    const { bridge, sent } = bridgeOf(() => applied ? { ...snapshot, responsibilities: snapshot.responsibilities.map(row =>
      row.id === approvalItem.responsibilityId ? { ...row, pendingRequests: undefined } : row) } : snapshot, async () => {
      applied = true;
      throw new Error("Lost response");
    });
    expect(await answerTarsOwnedRequest({ item: approvalItem, response: { operation: "approve" }, source: "click", bridge })).toEqual({ kind: "gone" });
    expect(sent).toHaveLength(1);
  });

  test("a delivery that failed or was not confirmed keeps the answer retryable under the same request id", async () => {
    const snapshot = queue();
    let attempt = 0;
    const { bridge, sent } = bridgeOf(() => snapshot, async (input) => {
      attempt++;
      if (attempt === 1) throw new Error("The reply was lost.");
      if (attempt === 2) return { record: record(input, { status: "pending" }), snapshot };
      return { record: record(input), snapshot };
    });
    const send = () => answerTarsOwnedRequest({ item: approvalItem, response: { operation: "approve" }, source: "click", bridge });
    expect(await send()).toEqual({ kind: "failed", reasonKey: "shell:tars.controlReasons.unknown" });
    expect(await send()).toEqual({ kind: "failed", reasonKey: "shell:tars.controlReasons.unknown" });
    expect((await send()).kind).toBe("delivered");
    expect(new Set(sent.map((input) => input.requestId)).size).toBe(1);
    // A settled answer ends that request id: a later answer is a new request.
    await send();
    expect(sent.at(-1)!.requestId).not.toBe(sent[0]!.requestId);
  });

  test("a refusal the host recorded keeps the item with its reason; an unreadable snapshot sends nothing", async () => {
    const snapshot = queue();
    const refused = bridgeOf(() => snapshot, async (input) => ({ record: record(input, { status: "rejected", reason: "resumeFirst", error: "Paused." }), snapshot }));
    expect(await answerTarsOwnedRequest({ item: approvalItem, response: { operation: "approve" }, source: "click", bridge: refused.bridge }))
      .toMatchObject({ kind: "rejected", reasonKey: "shell:tars.controlReasons.resumeFirst" });
    const unreadable = bridgeOf(() => { throw new Error("offline"); }, async (input) => ({ record: record(input), snapshot }));
    expect(await answerTarsOwnedRequest({ item: approvalItem, response: { operation: "approve" }, source: "click", bridge: unreadable.bridge })).toMatchObject({ kind: "failed" });
    expect(unreadable.sent).toEqual([]);
  });
});

const databases: Database[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

/** The real runtime, stores and control admission; the task's own answer path records what it was asked instead of answering. */
function host() {
  const database = new Database(":memory:"); databases.push(database);
  const store = new TarsStore(database);
  const conversations = new TarsConversationStore(database);
  let observation: TarsExecutionObservation | Error = { state: "running", detail: null, activeStage: "work#1" };
  const responded: TarsControlRequest[] = [];
  let respond: (request: TarsControlRequest) => Promise<void> = async (request) => { responded.push(request); };
  const runtime = createTarsRuntime({
    store, now: () => NOW, validateScope: async () => {},
    prepareWorkspace: async () => "execution", prepareTask: async () => {}, findRun: async () => "owned-run", startRun: async () => "owned-run",
    observe: async () => { if (observation instanceof Error) throw observation; return observation; }, controlRun: async () => {}, respondTask: (_row, request) => respond(request),
  });
  const created = store.create({ requestId: "owned", title: "Fix search", instruction: "Fix and verify search.",
    acceptanceCriteria: ["Search works"], workspaceId: "source", repositoryPath: "/tmp/repository", providerId: "codex" }, NOW);
  const row = store.patch(created.id, created.revision, { state: "running", taskId: "exec-task", executionWorkspaceId: "execution", agentRunId: "owned-run" }, NOW);
  const current = () => store.get(row.id)!;
  let clicks = 0;
  /** The dock's click: a direct control naming the request by `ref`, as `answerTarsOwnedRequest` sends it. */
  const click = async (operation: "approve" | "deny" | "answer", input: TarsActInput["input"], requestId = `request:click-${clicks++}`) =>
    (await actTars({ requestId, responsibilityId: row.id, expectedRevision: current().revision, operation, input, source: "click" }, { conversations, runtime, now: () => NOW })).record;
  return { store, conversations, runtime, responded, current, click,
    tick: async () => { runtime.requestTick(); await runtime.drain(); await runtime.drain(); },
    observe: (value: TarsExecutionObservation | Error) => { observation = value; }, failWith: (error: Error) => { respond = async () => { throw error; }; } };
}
const waitingOn = (...requests: TarsPendingRequest[]): TarsExecutionObservation => ({ state: "waiting", detail: "The execution task is waiting for your input or approval.",
  detailCode: "waitingForUser", detailParams: null, activeStage: "work#1", pendingRequests: requests });

describe("the host's side of an answer from the dock", () => {
  test("the user's click answers the task once and leaves one record in the Tars conversation", async () => {
    const f = host();
    f.observe(waitingOn(APPROVAL, QUESTION));
    await f.tick();
    f.runtime.stop();
    // The request the dock shows is the host's, dated when it was first seen.
    expect(collectTarsAgentRequests([f.current()]).map((item) => [item.ref, item.since, item.form.kind])).toEqual([["ref-approval-1", NOW, "approval"], ["ref-question-1", NOW, "options"]]);
    const approved = await f.click("approve", { requestRef: "ref-approval-1" }, "request:approve-1");
    expect(approved).toMatchObject({ status: "applied", source: "click", action: { kind: "control", operation: "approve", input: { requestRef: "ref-approval-1" } } });
    expect(f.responded).toEqual([expect.objectContaining({ operation: "approve", input: { requestRef: "ref-approval-1" } })]);
    // The conversation's records now hold the answer: its one line reads from this record.
    expect(f.conversations.listActions().filter((entry) => entry.requestId === "request:approve-1")).toEqual([expect.objectContaining({ status: "applied", source: "click" })]);
    expect(collectTarsAgentRequests([f.current()]).map((item) => item.ref)).toEqual(["ref-question-1"]);
    // An option, then nothing waits and the run goes on.
    expect(await f.click("answer", { requestRef: "ref-question-1", answers: { index: "existing" } })).toMatchObject({ status: "applied" });
    expect(f.responded.at(-1)).toMatchObject({ operation: "answer", input: { requestRef: "ref-question-1", answers: { index: "existing" } } });
    expect(f.current()).toMatchObject({ state: "running" });
    expect(collectTarsAgentRequests([f.current()])).toEqual([]);
  });

  test("a request id from a task Tars does not own is refused, and nothing is sent to any task", async () => {
    const f = host();
    f.observe(waitingOn(APPROVAL));
    await f.tick();
    f.runtime.stop();
    expect(await f.click("approve", { requestRef: "ref-of-another-task" })).toMatchObject({ status: "rejected", reason: "requestUnavailable" });
    // A question's ref cannot be approved either, nor an approval answered as a question.
    expect(await f.click("answer", { requestRef: "ref-approval-1", answers: { index: "existing" } })).toMatchObject({ status: "rejected", reason: "requestUnavailable" });
    expect(f.responded).toEqual([]);
    expect(f.current().pendingRequests).toHaveLength(1);
  });

  test("a stale request is removed, and an answer that arrives for it is refused", async () => {
    const f = host();
    f.observe(waitingOn(APPROVAL));
    await f.tick();
    expect(collectTarsAgentRequests([f.current()])).toHaveLength(1);
    // The turn ended: the run goes on without the request.
    f.observe({ state: "running", detail: null, activeStage: "work#1" });
    await f.tick();
    f.runtime.stop();
    expect(f.current().pendingRequests).toBeUndefined();
    expect(collectTarsAgentRequests([f.current()])).toEqual([]);
    expect(await f.click("approve", { requestRef: "ref-approval-1" })).toMatchObject({ status: "rejected", reason: "requestUnavailable" });
    expect(f.responded).toEqual([]);
  });

  test("while the user's own turn runs in the task, what it asks still shows and can be answered", async () => {
    const f = host();
    f.observe({ state: "running", detail: "You are working in this task. Tars continues when your turn ends.", detailCode: "userTurnInTask", detailParams: null,
      activeStage: "work#1", pendingRequests: [APPROVAL] });
    await f.tick();
    f.runtime.stop();
    expect(f.current()).toMatchObject({ state: "running", detailCode: "userTurnInTask", pendingRequests: [{ ref: "ref-approval-1", since: NOW }] });
    // Nothing marks the work as asking Tars: it is the user's question.
    expect(f.current().stageAsksUser).toBeUndefined();
    expect(collectTarsAgentRequests([f.current()]).map((item) => item.ref)).toEqual(["ref-approval-1"]);
    expect(await f.click("deny", { requestRef: "ref-approval-1" })).toMatchObject({ status: "applied" });
    expect(f.responded.map((request) => request.operation)).toEqual(["deny"]);
  });

  test("a delivery the task refused is recorded as not applied and the request keeps waiting", async () => {
    const f = host();
    f.observe(waitingOn(APPROVAL));
    await f.tick();
    f.runtime.stop();
    f.failWith(new Error("The provider did not take the answer."));
    expect(await f.click("approve", { requestRef: "ref-approval-1" })).toMatchObject({ status: "rejected" });
    expect(collectTarsAgentRequests([f.current()]).map((item) => item.ref)).toEqual(["ref-approval-1"]);
  });
});

test("a lost observation retires stale requests until the host sees the current question again", async () => {
  const f = host();
  f.observe(waitingOn(APPROVAL));
  await f.tick();
  expect(f.current().pendingRequests).toHaveLength(1);
  f.observe(new Error("observation unavailable"));
  await f.tick();
  expect(f.current()).toMatchObject({ state: "blocked", executionPending: true });
  expect(f.current().pendingRequests).toBeUndefined();
  expect(f.current().activeStage).toBeUndefined();
  expect(collectTarsAgentRequests([f.current()])).toEqual([]);
  f.observe(waitingOn(QUESTION));
  await f.tick();
  expect(collectTarsAgentRequests([f.current()]).map(item => item.ref)).toEqual([QUESTION.ref]);
  expect(f.responded).toHaveLength(0);
  f.runtime.stop();
});
