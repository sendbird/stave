import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale } from "@/i18n";
import { ReturnSummaryCard } from "@/components/session/return-summary/ReturnSummaryCard";
import { describeReturnSummary } from "@/components/session/return-summary/return-summary.utils";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { applyHandoffDraft, emptyHandoffRecord, type HandoffDraft } from "@/lib/task-context/handoff-record";
import {
  buildReturnSummary,
  captureReturnBaseline,
  countChangesSince,
  findLastDecision,
  findReturnAnchor,
  hasReturnNews,
  isReturn,
  listTurnsSince,
  resolveLastVisit,
  resolveReturnContext,
  RETURN_AWAY_MS,
} from "@/lib/task-context/return-summary";
import { useAppStore } from "@/store/app.store";
import { useBridgeAttentionStore } from "@/store/bridge-attention-store";
import { taskHandoffKey, useTaskHandoffStore } from "@/store/task-handoff-store";
import { useTaskReturnStore } from "@/store/task-return-store";
import type { ChatMessage } from "@/types/chat";

const T0 = Date.parse("2026-10-22T08:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const EMPTY_DRAFT: HandoffDraft = { goal: "", decisions: "", verified: "", remaining: "", cautions: "" };

function user(id: string, minute: number, content: string): ChatMessage {
  return { id, role: "user", model: "user", providerId: "user", content, startedAt: at(minute), parts: [{ type: "text", text: content }] };
}
function reply(id: string, minute: number, parts: ChatMessage["parts"], extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id, role: "assistant", model: "claude-sonnet-5", providerId: "claude-code", content: "", turnId: `turn-${id}`,
    startedAt: at(minute - 1), completedAt: at(minute), terminalStopReason: "end_turn", parts, ...extra,
  };
}

// Before the visit: an approval you gave. After it: two finished turns with edits.
const MESSAGES: ChatMessage[] = [
  user("u1", 0, "Add CSV export."),
  reply("a1", 5, [
    { type: "approval", toolName: "Bash", requestId: "r1", description: "Run the migration\nmore", state: "approval-responded" },
  ]),
  user("u2", 10, "Keep the column order."),
  reply("a2", 70, [
    { type: "tool_use", toolUseId: "t1", toolName: "Edit", input: "{}", state: "output-available" },
    { type: "code_diff", filePath: "src/export.ts", oldContent: "", newContent: "x", status: "accepted" },
  ]),
  reply("a3", 90, [
    { type: "tool_use", toolUseId: "t2", toolName: "Bash", input: "{}", state: "output-available" },
    { type: "tool_use", toolUseId: "t3", toolName: "Read", input: "{}", state: "output-available", ownerAgentId: "sub" },
    { type: "code_diff", filePath: "src/export.ts", oldContent: "x", newContent: "y", status: "accepted" },
    { type: "code_diff", filePath: "src/csv.ts", oldContent: "", newContent: "z", status: "accepted" },
  ]),
];

/** What you had seen when your last message (u2) went: a1. */
const SEEN_AT_U2 = { partsByMessage: { a1: 1 }, finished: ["a1"] };

const APPROVAL_NEED = {
  id: "need-1", kind: "approval", priority: 1, repositoryPath: "/tmp/p", repositoryName: "p",
  workspaceId: "ws-1", workspaceName: "Default", taskId: "task-1", createdAt: at(95), waitingSince: at(95),
  source: "live", detail: "Run tests",
} as BridgeAttentionItem;

afterEach(() => applyAppLocale("en"));

describe("the return summary's facts", () => {
  test("the last decision is the handoff record's newest approved decision, else your newest approval or answer", () => {
    expect(findLastDecision(MESSAGES, null)).toEqual({
      kind: "approval", toolName: "Bash", description: "Run the migration", approved: true, at: at(5), messageId: "a1", requestId: "r1",
    });
    const record = applyHandoffDraft({
      record: emptyHandoffRecord(),
      draft: { ...EMPTY_DRAFT, decisions: "- Use semicolons\n- Keep the public API stable" },
      at: at(20),
    });
    expect(findLastDecision(MESSAGES, record)).toEqual({ kind: "record", text: "Keep the public API stable", at: at(20) });
    const answered = [reply("q", 3, [{
      type: "user_input", requestId: "q1", toolName: "AskUserQuestion", state: "input-responded",
      questions: [{ question: "Which format?", header: "Format", options: [] }], answers: { "Which format?": "CSV" },
    }])];
    expect(findLastDecision(answered, null)).toEqual({ kind: "answer", question: "Which format?", answer: "CSV", at: at(3), messageId: "q", requestId: "q1" });
    expect(findLastDecision([user("u", 0, "hi")], null)).toBeNull();
  });

  test("an approval a Stave rule or the provider's mode decided is not your decision", () => {
    const automatic = reply("auto", 80, [
      {
        type: "approval", toolName: "Edit", requestId: "r-auto", description: "Edit server/users.ts", state: "approval-responded",
        prompted: false, resolution: { decision: "allowed", source: "provider-auto", reason: "permission-mode", decidedAt: at(80) },
      },
      {
        type: "approval", toolName: "Bash", requestId: "r-rule", description: "Run the linter", state: "approval-responded",
        resolution: { decision: "allowed", source: "rule", reason: "trusted-tool", decidedAt: at(80) },
      },
    ]);
    const messages = [...MESSAGES, automatic];
    // The newest approval you answered is still a1's.
    expect(findLastDecision(messages, null)).toMatchObject({ kind: "approval", requestId: "r1" });
    // One you answered, recorded as yours, counts.
    const yours = reply("yours", 85, [{
      type: "approval", toolName: "Bash", requestId: "r-yours", description: "Deploy", state: "output-denied",
      resolution: { decision: "denied", source: "user", decidedAt: at(85) },
    }]);
    expect(findLastDecision([...messages, yours], null)).toMatchObject({ kind: "approval", requestId: "r-yours", approved: false });
  });

  test("what changed counts finished turns, changed files and top-level steps after the visit", () => {
    expect(countChangesSince(MESSAGES, SEEN_AT_U2)).toEqual({ turns: 2, files: 2, steps: 2 });
    expect(countChangesSince(MESSAGES, captureReturnBaseline(MESSAGES))).toEqual({ turns: 0, files: 0, steps: 0 });
  });

  test("why it stopped comes from Bridge's attention item and its wait, and decides the next action", () => {
    const waiting = buildReturnSummary({ messages: MESSAGES, record: null, need: APPROVAL_NEED, running: true, baseline: SEEN_AT_U2 });
    expect(waiting.stop).toEqual({ kind: "need", need: "approval", since: at(95), detail: "Run tests" });
    expect(waiting.next).toEqual({ kind: "answer" });
    const record = applyHandoffDraft({ record: emptyHandoffRecord(), draft: { ...EMPTY_DRAFT, remaining: "- Add a filename prompt\n- Docs" }, at: at(20) });
    const idle = buildReturnSummary({ messages: MESSAGES, record, need: null, running: false, baseline: SEEN_AT_U2 });
    expect(idle.stop).toEqual({ kind: "finished", at: at(90) });
    expect(idle.next).toEqual({ kind: "remaining", text: "Add a filename prompt" });
    const failed = buildReturnSummary({
      messages: [...MESSAGES, reply("a4", 100, [], { terminalStopReason: "runtime_failure" })],
      record: null, need: null, running: false, baseline: SEEN_AT_U2,
    });
    expect(failed.stop).toMatchObject({ kind: "failed" });
    expect(failed.next).toEqual({ kind: "inspect-failure", messageId: "a4" });
    expect(buildReturnSummary({ messages: MESSAGES, record: null, need: null, running: true, baseline: SEEN_AT_U2 }).next).toEqual({ kind: "wait" });
  });

  test("the last visit is when you left this session, else your last message; a return is fifteen minutes away", () => {
    expect(resolveLastVisit({ messages: MESSAGES, leftAt: at(60), baseline: SEEN_AT_U2 })).toEqual({ at: at(60), kind: "visit", baseline: SEEN_AT_U2 });
    // Without one captured when you left, the replies begun by then count as seen.
    expect(resolveLastVisit({ messages: MESSAGES, leftAt: at(60) })).toEqual({ at: at(60), kind: "visit", baseline: SEEN_AT_U2 });
    expect(resolveLastVisit({ messages: MESSAGES, leftAt: null })).toEqual({ at: at(10), kind: "message", baseline: SEEN_AT_U2 });
    expect(resolveLastVisit({ messages: [], leftAt: null })).toBeNull();
    expect(isReturn({ lastVisitAt: at(0), now: T0 + RETURN_AWAY_MS })).toBe(true);
    expect(isReturn({ lastVisitAt: at(0), now: T0 + RETURN_AWAY_MS - 1 })).toBe(false);
    expect(hasReturnNews(buildReturnSummary({ messages: MESSAGES, record: null, need: null, running: false, baseline: captureReturnBaseline(MESSAGES) }))).toBe(false);
  });

  test("lists what waits on you first, then each turn that finished, then the last decision, in English and Korean", () => {
    const summary = buildReturnSummary({ messages: MESSAGES, record: null, need: APPROVAL_NEED, running: true, baseline: SEEN_AT_U2 });
    const now = Date.parse(at(220));
    const view = describeReturnSummary(summary, now);
    expect(view.needsYou).toBe(true);
    expect(view.turns).toBe(2);
    expect(view.rows.map((row) => [row.id, row.kind, row.state, row.title, row.detail, row.action?.target.kind ?? null, row.primary])).toEqual([
      ["status", "needs-you", "approval", "Waiting for your approval for 2h 5m", "Run tests", "request", true],
      ["turn:turn-a2", "done", "ready", "Keep the column order.", "Finished · 1 file changed", "message", false],
      ["turn:turn-a3", "done", "ready", "Keep the column order.", "Finished · 2 files changed", "message", false],
      ["decision", "info", null, "Last decision", "You allowed Run command: Run the migration", "decision", false],
    ]);
    // A turn's row goes to its reply; an approval or answer to where it was given.
    expect(view.rows[1]?.action).toEqual({ label: "Show", target: { kind: "message", messageId: "a2" } });
    expect(view.rows[3]?.action).toEqual({ label: "Show", target: { kind: "decision", messageId: "a1", requestId: "r1" } });
    applyAppLocale("ko");
    const ko = describeReturnSummary(summary, now);
    expect(ko.rows[0]?.title).toContain("승인 대기 중");
    expect(ko.rows[0]?.action?.label).toBe("요청 보기");
    expect(ko.rows[2]?.detail).toBe("완료 · 파일 2개 변경");
  });

  test("a failed turn comes before finished ones, and a running task says so with a side question", () => {
    const messages = [...MESSAGES, user("u3", 95, "Now the docs."), reply("a4", 100, [], { terminalStopReason: "runtime_failure" })];
    const view = describeReturnSummary(
      buildReturnSummary({ messages, record: null, need: null, running: true, baseline: SEEN_AT_U2 }),
      Date.parse(at(220)),
    );
    expect(view.rows.map((row) => [row.id, row.kind])).toEqual([
      ["turn:turn-a4", "failed"],
      ["running", "working"],
      ["turn:turn-a2", "done"],
      ["turn:turn-a3", "done"],
      ["decision", "info"],
    ]);
    expect(view.rows[0]).toMatchObject({ title: "Now the docs.", detail: "Failed", state: "failed" });
    expect(view.rows[1]).toMatchObject({ title: "Still working", action: { target: { kind: "side-question" } } });
  });

  test("the primary failure action opens the failed reply of the same turn, else the Task panel under that name", () => {
    // An older failure, a later turn that finished, then the failure that stopped the task.
    const messages = [
      ...MESSAGES,
      user("u3", 92, "Try the import."), reply("old", 93, [], { terminalStopReason: "runtime_failure" }),
      user("u4", 94, "Again with logs."), reply("fine", 96, []),
      user("u5", 97, "Ship it."), reply("latest", 100, [], { terminalStopReason: "runtime_failure" }),
    ];
    const now = Date.parse(at(220));
    // Caught up on the turns, the card's one row is the failure and its action.
    const status = (need: BridgeAttentionItem | null) => describeReturnSummary(
      buildReturnSummary({ messages, record: null, need, running: false, baseline: captureReturnBaseline(messages) }), now,
    ).rows.find((row) => row.id === "status");
    expect(status(null)?.action).toEqual({ label: "View failed message", target: { kind: "message", messageId: "latest" } });
    // Bridge's failed run names its turn: the action goes to that turn's reply, not the newest one.
    const runFailed = { ...APPROVAL_NEED, kind: "run-failed", detail: null } as BridgeAttentionItem;
    expect(status({ ...runFailed, turnId: "turn-old" })?.action).toEqual({
      label: "View failed message", target: { kind: "message", messageId: "old" },
    });
    // A named message outside that turn is not taken for it.
    expect(status({ ...runFailed, turnId: "turn-old", messageId: "latest" })?.action?.target).toEqual({ kind: "message", messageId: "old" });
    // No turn, or a turn not loaded: the panel, named for where it goes.
    expect(status(runFailed)?.action).toEqual({ label: "Open task panel", target: { kind: "panel" } });
    expect(status({ ...runFailed, turnId: "turn-unloaded" })?.action).toEqual({ label: "Open task panel", target: { kind: "panel" } });
    applyAppLocale("ko");
    expect(status(null)?.action?.label).toBe("실패한 메시지 보기");
    expect(status(runFailed)?.action?.label).toBe("작업 패널 열기");
  });

  test("with nothing waiting, working or finished, one row says where it stands and offers its next step quietly", () => {
    const record = applyHandoffDraft({ record: emptyHandoffRecord(), draft: { ...EMPTY_DRAFT, remaining: "- Add a filename prompt" }, at: at(20) });
    const caughtUp = captureReturnBaseline(MESSAGES);
    const idle = describeReturnSummary(
      buildReturnSummary({ messages: MESSAGES, record, need: null, running: false, baseline: caughtUp }),
      Date.parse(at(220)),
    );
    expect(idle.rows.map((row) => row.id)).toEqual(["status", "decision"]);
    expect(idle.rows[0]).toMatchObject({
      state: "ready",
      title: "Finished its last turn",
      detail: "Next: Add a filename prompt",
      // The handoff record has no screen of its own, so its next step offers no link.
      action: null,
      primary: false,
    });
    // With turns to list, the next step is a row of its own.
    const withTurns = describeReturnSummary(
      buildReturnSummary({ messages: MESSAGES, record, need: null, running: false, baseline: SEEN_AT_U2 }),
      Date.parse(at(220)),
    );
    expect(withTurns.rows.map((row) => row.id)).toEqual(["turn:turn-a2", "turn:turn-a3", "next", "decision"]);
    expect(withTurns.rows[2]).toMatchObject({ title: "Next", detail: "Add a filename prompt", action: null });
    // A pull request's wait is read in the Task panel, not answered in the composer.
    const prWait = describeReturnSummary(
      buildReturnSummary({
        messages: MESSAGES, record: null, running: false, baseline: caughtUp,
        need: { ...APPROVAL_NEED, kind: "pr-checks-failed", detail: null } as BridgeAttentionItem,
      }),
      Date.parse(at(220)),
    );
    expect(prWait.rows[0]).toMatchObject({ id: "status", action: { target: { kind: "panel" } }, primary: true });
    const fresh = describeReturnSummary(
      buildReturnSummary({ messages: [user("u", 0, "hi")], record: null, need: null, running: true, baseline: caughtUp }),
      Date.parse(at(220)),
    );
    expect(fresh.rows).toEqual([expect.objectContaining({ id: "running", state: "working", title: "Still working" })]);
  });
});

describe("where the summary sits and what it reads", () => {
  test("it sits after the last message you had seen, or before the first when none was", () => {
    expect(findReturnAnchor(MESSAGES, { at: at(10), baseline: SEEN_AT_U2 })).toEqual({ messageId: "u2", placement: "after" });
    expect(findReturnAnchor(MESSAGES, { at: at(60), baseline: { partsByMessage: { a1: 1, a2: 2 }, finished: ["a1", "a2"] } }))
      .toEqual({ messageId: "a2", placement: "after" });
    expect(findReturnAnchor(MESSAGES.slice(3), { at: at(10), baseline: SEEN_AT_U2 })).toEqual({ messageId: "a2", placement: "before" });
    expect(findReturnAnchor([], { at: at(10), baseline: SEEN_AT_U2 })).toBeNull();
  });

  test("a return reads the conversation up to your first message after it, and is not one within fifteen minutes", () => {
    const arrival = { at: at(220), leftAt: null, baseline: null };
    expect(resolveReturnContext({ messages: MESSAGES, arrival })).toMatchObject({ wroteSince: false, visit: { at: at(10), kind: "message" } });
    const wrote = resolveReturnContext({ messages: [...MESSAGES, user("u3", 230, "Back now"), reply("a5", 240, [])], arrival });
    expect(wrote?.wroteSince).toBe(true);
    expect(wrote?.messages.map((message) => message.id)).toEqual(MESSAGES.map((message) => message.id));
    expect(resolveReturnContext({ messages: MESSAGES, arrival: { at: at(20), leftAt: at(10), baseline: SEEN_AT_U2 } })).toBeNull();
  });

  test("each finished turn keeps its prompt and only the files it changed after the visit", () => {
    expect(listTurnsSince(MESSAGES, SEEN_AT_U2)).toEqual([
      { id: "turn-a2", messageId: "a2", outcome: "finished", prompt: "Keep the column order.", files: 1 },
      { id: "turn-a3", messageId: "a3", outcome: "finished", prompt: "Keep the column order.", files: 2 },
    ]);
    expect(listTurnsSince(MESSAGES, captureReturnBaseline(MESSAGES))).toEqual([]);
  });
});

describe("what changed while you were away, against what you had seen", () => {
  // You left at minute 30, while a turn that began at minute 20 had made two steps.
  const LEFT = at(30);
  const step = (id: string): ChatMessage["parts"][number] => ({ type: "tool_use", toolUseId: id, toolName: "Bash", input: "{}", state: "output-available" });
  const diff: ChatMessage["parts"][number] = { type: "code_diff", filePath: "src/export.ts", oldContent: "", newContent: "x", status: "accepted" };
  const live = (parts: ChatMessage["parts"], extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id: "live", role: "assistant", model: "claude-sonnet-5", providerId: "claude-code", content: "", turnId: "turn-live",
    startedAt: at(20), isStreaming: true, parts, ...extra,
  });
  const atDeparture = [user("u1", 19, "Migrate the export."), live([step("s1"), step("s2")])];
  const seen = { partsByMessage: { live: 2 }, finished: [] };
  const afterward = [step("s1"), step("s2"), step("s3"), diff, step("s4"), step("s5")];

  test("a turn that was running when you left counts the steps it made since, while it still runs", () => {
    const summary = buildReturnSummary({
      messages: [atDeparture[0]!, live(afterward)], record: null, need: null, running: true, baseline: seen,
    });
    expect(summary.changes).toEqual({ turns: 0, files: 1, steps: 3 });
  });

  test("once that turn finishes, it counts as a finished turn and still counts only the steps since you left", () => {
    const finished = live(afterward, { isStreaming: false, completedAt: at(50), terminalStopReason: "end_turn" });
    const summary = buildReturnSummary({
      messages: [atDeparture[0]!, finished], record: null, need: null, running: false, baseline: seen,
    });
    expect(summary.changes).toEqual({ turns: 1, files: 1, steps: 3 });
  });

  test("a page of older messages loaded after you came back is not news", () => {
    const older = reply("older", 5, [step("old-1"), diff]);
    const summary = buildReturnSummary({
      messages: [older, ...atDeparture], record: null, need: null, running: true, baseline: seen,
    });
    expect(summary.changes).toEqual({ turns: 0, files: 0, steps: 0 });
  });

  test("leaving a task keeps what you had seen of it, and coming back carries that", () => {
    const store = useTaskReturnStore.getState();
    store.noteLeft("task-seen", LEFT, atDeparture);
    store.noteArrived("task-seen", at(60));
    expect(useTaskReturnStore.getState().arrivalByTask["task-seen"]).toEqual({ at: at(60), leftAt: LEFT, baseline: seen });
  });
});

describe("going to what a row names", () => {
  test("following an approval or answer, or a turn, asks the conversation to reveal it", async () => {
    const { followReturnLink } = await import("@/components/session/return-summary/ReturnSummaryCard");
    const before = useAppStore.getState().focusTranscriptToolRequest;
    try {
      useTaskReturnStore.getState().noteArrived("task-1", at(220));
      followReturnLink({ kind: "decision", messageId: "a1", requestId: "r1" }, "ws-1", "task-1");
      expect(useAppStore.getState().focusTranscriptToolRequest).toMatchObject({
        taskId: "task-1",
        decision: { messageId: "a1", requestId: "r1" },
      });
      // The card stays open: it sits in the conversation and covers nothing.
      expect(useTaskReturnStore.getState().collapsedByTask["task-1"]).toBeUndefined();
      followReturnLink({ kind: "message", messageId: "a2" }, "ws-1", "task-1");
      expect(useAppStore.getState().focusTranscriptToolRequest).toMatchObject({ taskId: "task-1", messageId: "a2" });
    } finally {
      useAppStore.setState({ focusTranscriptToolRequest: before });
    }
  });

  test("the conversation finds the decision in its own message, else wherever its request is, and opens that trace", async () => {
    const { findMessageIndexByDecision } = await import("@/components/session/chat-panel.utils");
    const { buildAssistantTrace, traceHasDecision } = await import("@/components/session/message/assistant-trace-builder");
    expect(findMessageIndexByDecision({ messages: MESSAGES, messageId: "a1", requestId: "r1" })).toBe(1);
    // A reply split for display keeps the request, not the message id.
    expect(findMessageIndexByDecision({ messages: MESSAGES, messageId: "a1:segment-0", requestId: "r1" })).toBe(1);
    expect(findMessageIndexByDecision({ messages: MESSAGES, messageId: "a1", requestId: "gone" })).toBe(-1);
    const trace = buildAssistantTrace({ message: MESSAGES[1]! });
    expect(traceHasDecision(trace.entries, "r1")).toBe(true);
    expect(traceHasDecision(trace.entries, "t1")).toBe(false);
  });
});

describe("returning to a task", () => {
  test("arriving remembers when you had left, and folding or reopening applies to that return only", () => {
    const store = useTaskReturnStore.getState();
    store.noteLeft("task-x", at(0));
    store.noteArrived("task-x", at(30));
    expect(useTaskReturnStore.getState().arrivalByTask["task-x"]).toEqual({ at: at(30), leftAt: at(0), baseline: null });
    store.setCollapsed("task-x", true);
    expect(useTaskReturnStore.getState().collapsedByTask["task-x"]).toEqual({ at: at(30), collapsed: true });
    store.setCollapsed("task-x", false);
    expect(useTaskReturnStore.getState().collapsedByTask["task-x"]).toEqual({ at: at(30), collapsed: false });
    // Without an arrival there is nothing to fold.
    store.setCollapsed("task-none", true);
    expect(useTaskReturnStore.getState().collapsedByTask["task-none"]).toBeUndefined();
  });

  test("the card lists its rows with Got it, shows more past four, and folds into a divider after you write", () => {
    // Server rendering reads each store's initial state, so the return is seeded there.
    const app = useAppStore.getInitialState();
    const returns = useTaskReturnStore.getInitialState();
    const attention = useBridgeAttentionStore.getInitialState();
    const handoff = useTaskHandoffStore.getInitialState();
    const original = {
      app: { activeWorkspaceId: app.activeWorkspaceId, messagesByTask: app.messagesByTask, activeTurnIdsByTask: app.activeTurnIdsByTask },
      returns: { arrivalByTask: returns.arrivalByTask, collapsedByTask: returns.collapsedByTask },
      attention: { snapshot: attention.snapshot },
      handoff: { records: handoff.records },
    };
    try {
      Object.assign(app, { activeWorkspaceId: "ws-1", messagesByTask: { "task-1": MESSAGES }, activeTurnIdsByTask: { "task-1": "turn-live" } });
      Object.assign(returns, { arrivalByTask: { "task-1": { at: at(220), leftAt: null, baseline: null } }, collapsedByTask: {} });
      Object.assign(attention, { snapshot: { ...attention.snapshot, items: [APPROVAL_NEED] } });
      Object.assign(handoff, { records: { [taskHandoffKey("ws-1", "task-1")]: emptyHandoffRecord() } });
      const html = renderToStaticMarkup(createElement(ReturnSummaryCard, { taskId: "task-1" }));
      expect(html).toContain("Welcome back");
      expect(html).toContain("3h 30m since your last message at");
      expect(html).toContain('data-collapsed="false"');
      expect(html.match(/data-return-line=/g)).toHaveLength(4);
      expect(html.indexOf('data-return-line="status"')).toBeLessThan(html.indexOf('data-return-line="turn:turn-a2"'));
      expect(html).toContain('data-return-action="request"');
      expect(html).toContain("Got it");
      expect(html).not.toContain("more");
      // You left at minute 10 and three turns finished since: five rows, the
      // fifth behind "Show 1 more". The header tells the visit.
      const five = [...MESSAGES, user("u3", 95, "Now the docs."), reply("a4", 100, [])];
      Object.assign(app, { messagesByTask: { "task-1": five } });
      Object.assign(returns, { arrivalByTask: { "task-1": { at: at(220), leftAt: at(10), baseline: null } } });
      const longer = renderToStaticMarkup(createElement(ReturnSummaryCard, { taskId: "task-1" }));
      expect(longer).toContain("Away 3h 30m · since");
      expect(longer.match(/data-return-line=/g)).toHaveLength(4);
      expect(longer).toContain("Show 1 more");
      Object.assign(returns, { arrivalByTask: { "task-1": { at: at(220), leftAt: null, baseline: null } } });
      // Writing to the task folds the card into its divider, at the same place.
      Object.assign(app, { messagesByTask: { "task-1": [...MESSAGES, user("u3", 230, "Back now")] } });
      const folded = renderToStaticMarkup(createElement(ReturnSummaryCard, { taskId: "task-1" }));
      expect(folded).toContain('data-collapsed="true"');
      expect(folded).toContain('aria-expanded="false"');
      expect(folded).toContain("2 turns finished");
      expect(folded).not.toContain("data-return-line");
      // Reopened, it opens again with what happened up to your reply.
      Object.assign(returns, { collapsedByTask: { "task-1": { at: at(220), collapsed: false } } });
      const reopened = renderToStaticMarkup(createElement(ReturnSummaryCard, { taskId: "task-1" }));
      expect(reopened).toContain('data-collapsed="false"');
      expect(reopened).not.toContain("Waiting for your approval");
      expect(reopened.match(/data-return-line=/g)).toHaveLength(3);
    } finally {
      Object.assign(app, original.app);
      Object.assign(returns, original.returns);
      Object.assign(attention, original.attention);
      Object.assign(handoff, original.handoff);
    }
  });
});
