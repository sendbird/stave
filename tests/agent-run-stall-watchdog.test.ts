import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  createAgentRunRuntime,
  type AgentRunRuntimeDependencies,
  type AgentRunTurnRow,
} from "../electron/host-service/supervision/agent-run-runtime";
import { createTurnStallWatchdog } from "../electron/host-service/supervision/turn-stall-watchdog";
import { createTurnLivenessTracker } from "../electron/host-service/turn-liveness";
import { createLocalMcpTurnJournal } from "../electron/host-service/local-mcp-turn-journal";
import type { TaskSupervisionSnapshot } from "../electron/host-service/local-mcp-runtime";
import { AgentRunStore } from "../electron/persistence/agent-run-store";
import { buildAgentRunTurnDividers } from "../src/lib/agent-runs/agent-run-view";
import { readDelegatedAgentCompletion } from "../src/lib/agent-runs/delegated-completion";
import { currentStageRecord, EMPTY_STAGE_FACTS, type AgentRunEventDraft, type AgentRunStartInput } from "../src/lib/agent-runs/domain";
import { resolveEventWaitRequest } from "../src/lib/agent-runs/event-wait";
import { observeEventWait } from "../src/lib/agent-runs/event-wait-observe";
import { describeAgentRunNotification } from "../src/lib/agent-runs/notifications";
import {
  AGENT_RUN_STALL_LIMITS,
  decideTurnStall,
  readTurnStallLadder,
  TURN_STALL_EVENT_KIND,
  type TurnLiveness,
} from "../src/lib/agent-runs/stall-watchdog";
import { WorkflowSchema, type WorkflowStage } from "../src/lib/workflows/schema";
import { agentRunFixture, applyChange, observe as observation } from "./fixtures/agent-run-fixtures";
import { applyAgentRunDecision } from "../src/lib/agent-runs/policy";

const START = "2026-09-26T10:00:00.000Z";
const T0 = Date.parse(START);
const MINUTE = 60_000;

const DRAFT: WorkflowStage = { id: "draft", title: "Draft", kind: "ai", instruction: "Draft the change.", doneWhen: "The change is drafted." };

function startInput(overrides: Partial<AgentRunStartInput> = {}): AgentRunStartInput {
  return {
    workspaceId: "ws-1",
    leadTaskId: "task-1",
    workflow: WorkflowSchema.parse({
      version: 1, id: "workflow_stall", name: "Stall workflow", purpose: "Carry the assignment to a verified change.",
      checkIns: "when-stuck", team: "solo", stages: [DRAFT], createdAt: START, updatedAt: START,
    }),
    assignment: "Add CSV export to the billing page.",
    consent: { checkIns: "when-stuck", permissionMode: "guided", authorizedEffectStageIds: [] },
    ...overrides,
  };
}

/**
 * The runtime on a fake clock, with the host's three stall ports faked: what
 * the turn's provider last did, the nudge, and the stop (which closes the turn
 * row, as the host's does).
 */
function createHarness(options: {
  store?: AgentRunStore;
  turns?: AgentRunTurnRow[];
  liveness?: Map<string, TurnLiveness>;
  clock?: Date;
  turnPrefix?: string;
  extra?: Partial<AgentRunRuntimeDependencies>;
} = {}) {
  const store = options.store ?? new AgentRunStore(new Database(":memory:"));
  const turns = options.turns ?? [];
  const liveness = options.liveness ?? new Map<string, TurnLiveness>();
  const turnPrefix = options.turnPrefix ?? "turn";
  let clock = options.clock ?? new Date(START);
  let snapshot: TaskSupervisionSnapshot = {
    workspaceId: "ws-1", taskId: "task-1", repositoryPath: "/tmp/repo", exists: true, archived: false,
    providerId: "claude-code", model: "sonnet", activeTurnId: null, pendingApprovalCount: 0, pendingUserInputCount: 0,
  };
  const runCalls: Array<Parameters<AgentRunRuntimeDependencies["runSupervisedTurn"]>[0]> = [];
  const nudges: Array<{ turnId: string; text: string; at: number }> = [];
  const stops: Array<{ turnId: string; at: number }> = [];
  const queued = new Set<string>();
  let stopWorks = true;
  let turnCounter = 0;

  const runtime = createAgentRunRuntime({
    store,
    getTaskSupervisionSnapshot: async () => snapshot,
    listRecentTurns: () => turns.slice(0, 20),
    runSupervisedTurn: async (args) => {
      runCalls.push(args);
      turnCounter += 1;
      const turnId = `${turnPrefix}-${turnCounter}`;
      turns.unshift({ id: turnId, createdAt: clock.toISOString(), completedAt: null });
      return { turnId };
    },
    completeInterruptedTurn: () => false,
    countActiveDelegatedTasks: () => 0,
    isReportingAvailable: async () => true,
    resolveAgentRunGrant: () => null,
    resolveWorkspacePath: async () => "/tmp/repo-ws",
    readHeadSha: async () => "abc1234",
    collectStageFacts: async () => EMPTY_STAGE_FACTS,
    // A turn the watchdog stopped ended the way a turn the user stopped does.
    readTurnEnding: (turnId) => (stops.some((stop) => stop.turnId === turnId) ? "stopped" : "completed"),
    isQueuedTurn: (turnId) => queued.has(turnId),
    readTurnLiveness: (turnId) => liveness.get(turnId) ?? null,
    nudgeStalledTurn: async ({ turnId, text }) => {
      nudges.push({ turnId, text, at: clock.getTime() - T0 });
      return { delivered: true };
    },
    stopStalledTurn: async ({ turnId }) => {
      stops.push({ turnId, at: clock.getTime() - T0 });
      if (!stopWorks) return { stopped: false };
      turns.find((row) => row.id === turnId)!.completedAt = clock.toISOString();
      return { stopped: true };
    },
    now: () => clock,
    setInterval: (() => 0) as unknown as typeof globalThis.setInterval,
    clearInterval: () => {},
    ...options.extra,
  });

  return {
    store, runtime, turns, liveness, runCalls, nudges, stops, queued,
    now: () => clock,
    /** Minutes since the run started. */
    minute: () => (clock.getTime() - T0) / MINUTE,
    /** Lets the clock run, with the host looking once a minute as its interval would. */
    elapse: async (minutes: number) => {
      for (let step = 0; step < minutes; step += 1) {
        clock = new Date(clock.getTime() + MINUTE);
        await runtime.requestTick();
      }
    },
    /** The clock jumps without the host looking, as when the computer sleeps. */
    sleep: (minutes: number) => {
      clock = new Date(clock.getTime() + minutes * MINUTE);
    },
    tick: () => runtime.requestTick(),
    setSnapshot: (patch: Partial<TaskSupervisionSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
    },
    setStopWorks: (works: boolean) => {
      stopWorks = works;
    },
    /** The provider showed work on this turn now. */
    activity: (turnId: string, working = false) => liveness.set(turnId, { lastActivityAt: clock.getTime(), working }),
    aggregate: (id: string) => store.getAggregate(id)!,
    current: (id: string) => currentStageRecord(store.getAggregate(id)!),
    stallSteps: (id: string) => store.listEventsByKind(id, [TURN_STALL_EVENT_KIND]).map((event) => `${String(event.detail.turnId)}:${String(event.detail.step)}`),
  };
}

async function startedRun(harness: ReturnType<typeof createHarness>, input = startInput()) {
  const detail = await harness.runtime.startAgentRun(input);
  await harness.tick();
  expect(harness.runCalls).toHaveLength(1);
  return detail.agentRun.id;
}

describe("stall watchdog: silence", () => {
  test("a turn that never produces a provider event is nudged once at 5 minutes", async () => {
    const h = createHarness();
    const id = await startedRun(h);
    await h.elapse(4);
    expect(h.nudges).toEqual([]);
    await h.elapse(1);
    expect(h.nudges).toHaveLength(1);
    expect(h.nudges[0]).toMatchObject({ turnId: "turn-1", at: 5 * MINUTE });
    expect(h.nudges[0]!.text).toContain("[Stave] This is an automatic check, not a message from the user.");
    // One nudge per silence, however long the grace still runs.
    await h.elapse(4);
    expect(h.nudges).toHaveLength(1);
    expect(h.stops).toEqual([]);
    expect(h.store.listEventsByKind(id, [TURN_STALL_EVENT_KIND])[0]!.detail).toMatchObject({ step: "nudged", phase: "start", delivered: true, stageId: "draft", attempt: 1 });
  });

  test("a turn that worked and then went quiet is nudged 10 minutes after its last event", async () => {
    const h = createHarness();
    await startedRun(h);
    await h.elapse(3);
    h.activity("turn-1");
    await h.elapse(9);
    expect(h.nudges).toEqual([]);
    await h.elapse(1);
    expect(h.nudges).toMatchObject([{ turnId: "turn-1", at: 13 * MINUTE }]);
  });

  test("silence is not counted while a tool call runs, an approval or a question is open, or the turn waits in the queue", async () => {
    const h = createHarness();
    await startedRun(h);
    // A long build: the tool started and has not returned.
    h.activity("turn-1", true);
    await h.elapse(45);
    expect(h.nudges).toEqual([]);
    // The tool returned; the count starts there.
    h.activity("turn-1");
    h.setSnapshot({ pendingApprovalCount: 1 });
    await h.elapse(45);
    expect(h.nudges).toEqual([]);
    // Answered: the time the approval waited is not silence.
    h.setSnapshot({ pendingApprovalCount: 0, pendingUserInputCount: 1 });
    await h.elapse(45);
    h.setSnapshot({ pendingUserInputCount: 0 });
    h.queued.add("turn-1");
    await h.elapse(45);
    expect(h.nudges).toEqual([]);
    h.queued.delete("turn-1");
    await h.elapse(9);
    expect(h.nudges).toEqual([]);
    await h.elapse(1);
    expect(h.nudges).toHaveLength(1);
  });

  test("the time the host itself stood still is not counted as silence", async () => {
    const h = createHarness();
    await startedRun(h);
    await h.elapse(4);
    h.sleep(120);
    await h.tick();
    expect(h.nudges).toEqual([]);
    await h.elapse(5);
    expect(h.nudges).toHaveLength(1);
  });

  test("activity after the nudge resets the ladder", async () => {
    const h = createHarness();
    const id = await startedRun(h);
    await h.elapse(5);
    expect(h.nudges).toHaveLength(1);
    await h.elapse(1);
    h.activity("turn-1");
    await h.elapse(9);
    expect(h.stops).toEqual([]);
    expect(h.stallSteps(id)).toEqual(["turn-1:nudged", "turn-1:recovered"]);
    // A later silence is a new one, with its own nudge.
    await h.elapse(1);
    expect(h.nudges).toMatchObject([{ at: 5 * MINUTE }, { at: 16 * MINUTE }]);
    expect(h.stops).toEqual([]);
  });
});

describe("stall watchdog: restart", () => {
  test("a turn still silent 5 minutes after its nudge is stopped and started again with the same instruction", async () => {
    const h = createHarness();
    // An agent run ends when its turn was stopped by the user; this stop is Stave's, and must not end it.
    const id = await startedRun(h, startInput({ origin: "agent" }));
    await h.elapse(9);
    expect(h.stops).toEqual([]);
    await h.elapse(1);
    expect(h.stops).toEqual([{ turnId: "turn-1", at: 10 * MINUTE }]);
    expect(h.store.listEventsByKind(id, ["turn-interrupted"]).map((event) => event.detail)).toMatchObject([{ turnId: "turn-1", reason: "stalled" }]);
    await h.elapse(1);
    expect(h.aggregate(id).agentRun.state).toBe("running");
    expect(h.runCalls).toHaveLength(2);
    expect(h.runCalls[1]!.prompt).toBe(h.runCalls[0]!.prompt);
    // The same provider session: only an account switch asks for a fresh one.
    expect(h.runCalls[1]!.freshSession).toBeUndefined();
    expect(h.runCalls[1]!.retrievedContextParts[0]!.content).toContain("stopped responding, so Stave stopped it and started the stage's turn again with the same instruction");
    expect(h.current(id)).toMatchObject({ status: "running", attempt: 1, nudged: false });
    expect(h.store.listEventsByKind(id, ["turn-started"]).at(-1)!.detail.reason).toBe("restart-after-stall");
    const detail = await h.runtime.get({ agentRunId: id });
    expect([...buildAgentRunTurnDividers({ agentRun: detail.agentRun, events: detail.events, formatTime: (iso) => iso }).values()].at(-1))
      .toContain("started again after no response");
  });

  test("a restarted turn that shows activity is not a failed restart", async () => {
    const h = createHarness();
    const id = await startedRun(h);
    await h.elapse(11);
    expect(h.runCalls).toHaveLength(2);
    h.activity("turn-2");
    await h.tick();
    expect(readTurnStallLadder(h.store.listEventsByKind(id, [TURN_STALL_EVENT_KIND]), h.current(id)).restarts).toBe(0);
  });

  test("two restarts that bring nothing back hand the stage to a person, with Retry and Stop", async () => {
    const h = createHarness();
    const id = await startedRun(h);
    // turn-1: nudge at 5, stop at 10. turn-2 from 11: nudge at 16, stop at 21. turn-3 from 22: nudge at 27.
    await h.elapse(31);
    expect(h.runCalls).toHaveLength(3);
    expect(h.nudges.map((nudge) => nudge.turnId)).toEqual(["turn-1", "turn-2", "turn-3"]);
    expect(h.current(id).status).toBe("running");
    await h.elapse(1);
    expect(h.stallSteps(id)).toEqual([
      "turn-1:nudged", "turn-1:restarted", "turn-2:nudged", "turn-2:restarted", "turn-3:nudged", "turn-3:gave-up",
    ]);
    expect(h.stops.map((stop) => stop.turnId)).toEqual(["turn-1", "turn-2", "turn-3"]);
    const stuck = h.current(id);
    expect(stuck).toMatchObject({ status: "stuck", attempt: 1 });
    expect(stuck.detail).toContain("No response from the agent.");
    expect(stuck.detail).toContain("started its turn again 2 times");
    expect(h.aggregate(id).agentRun.state).toBe("running");
    // The surface and the notification a stuck stage already has.
    const detail = await h.runtime.get({ agentRunId: id });
    expect(describeAgentRunNotification(detail, { repositoryPath: null, repositoryName: null, workspaceName: null, taskTitle: null }))
      .toMatchObject({ kind: "agent_run.stuck", payload: { detail: stuck.detail } });
    // What a parent that delegated this run reads: its helper waits for a person, with the same sentence.
    expect(readDelegatedAgentCompletion({ expected: { agentRunId: id, workspaceId: "ws-1", taskId: "task-1" }, detail }))
      .toEqual({ kind: "waiting", reason: "stuck" });
    // No fourth turn on its own.
    await h.elapse(30);
    expect(h.runCalls).toHaveLength(3);
    expect(h.nudges).toHaveLength(3);

    // Retry starts a fresh attempt with a fresh ladder.
    await h.runtime.retryStage({ agentRunId: id, stageId: "draft", attempt: 1 });
    await h.tick();
    expect(h.runCalls).toHaveLength(4);
    expect(h.current(id)).toMatchObject({ status: "running", attempt: 2 });
    await h.elapse(5);
    expect(h.nudges.at(-1)).toMatchObject({ turnId: "turn-4" });
    // Stop ends the run.
    await h.runtime.cancel({ agentRunId: id });
    expect(h.aggregate(id).agentRun.state).toBe("cancelled");
    await h.elapse(20);
    expect(h.runCalls).toHaveLength(4);
    expect(h.stops).toHaveLength(3);
  });

  test("a silent turn that cannot be stopped is still handed to a person", async () => {
    const h = createHarness();
    const id = await startedRun(h);
    h.setStopWorks(false);
    await h.elapse(10);
    expect(h.stops).toHaveLength(1);
    // Still open: the stop is tried again once a minute, and no second turn starts on top of it.
    await h.elapse(4);
    expect(h.stops.length).toBeGreaterThan(1);
    expect(h.runCalls).toHaveLength(1);
    await h.elapse(1);
    expect(h.current(id)).toMatchObject({ status: "stuck" });
    expect(h.nudges).toHaveLength(1);
  });
});

describe("stall watchdog: state and exits", () => {
  test("the ladder continues after the runtime restarts", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const first = createHarness({ store, turns });
    const id = await startedRun(first);
    await first.elapse(11);
    expect(first.stallSteps(id)).toEqual(["turn-1:nudged", "turn-1:restarted"]);
    await first.elapse(5);
    expect(first.nudges.map((nudge) => nudge.turnId)).toEqual(["turn-1", "turn-2"]);

    // A new runtime on the same records: no second nudge for turn-2, and the restart count is kept.
    const second = createHarness({ store, turns, clock: first.now(), turnPrefix: "after" });
    await second.elapse(4);
    expect(second.nudges).toEqual([]);
    expect(second.stops).toEqual([]);
    await second.elapse(1);
    expect(second.stops.map((stop) => stop.turnId)).toEqual(["turn-2"]);
    await second.elapse(1);
    expect(second.runCalls).toHaveLength(1);
    // The third silent turn is the last: two restarts were already spent across both runtimes.
    await second.elapse(10);
    expect(second.current(id)).toMatchObject({ status: "stuck" });
    expect(second.stallSteps(id).slice(-2)).toEqual(["after-1:nudged", "after-1:gave-up"]);
  });

  test("nothing is done while the run is paused at a usage limit", async () => {
    const h = createHarness();
    const id = await startedRun(h);
    const paused = h.aggregate(id);
    h.store.apply(applyAgentRunDecision({ aggregate: paused, now: h.now(), decision: { action: "pause", reason: "usage-limit", detail: "",
      usageLimit: { turnId: "quota:draft:1:1", fingerprint: paused.agentRun.fingerprint, accountProfileId: "default", resetsAt: null,
        resumeAt: new Date(T0 + 600 * MINUTE).toISOString() } } }), h.now());
    await h.elapse(60);
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit" });
    expect(h.nudges).toEqual([]);
    expect(h.stops).toEqual([]);
    expect(h.stallSteps(id)).toEqual([]);
  });

  test("nothing is done for a run whose workspace is gone, a paused run, or a turn the user started", () => {
    const base = agentRunFixture();
    const running = applyChange(base, applyAgentRunDecision({ aggregate: base, now: new Date(START),
      decision: { action: "start-stage-turn", stageIndex: 0, attempt: 1, reason: "stage-start" } }));
    const ladder = readTurnStallLadder([], currentStageRecord(running));
    const turn = { turnId: "turn-1", startedBy: "agentRun" as const, startedAt: START };
    const decide = (aggregate: typeof running, leadTask: Parameters<typeof observation>[0]) => decideTurnStall({
      aggregate, leadTask: observation({ leadTask }).leadTask, liveness: null, queued: false, ladder, countingSince: null, now: new Date(T0 + 60 * MINUTE) });
    expect(decide(running, { activeTurn: turn })).toMatchObject({ action: "nudge", phase: "start" });
    expect(decide(running, { activeTurn: turn, workspaceAvailable: false, workspaceGone: true })).toEqual({ action: "none", counted: false });
    expect(decide(running, { activeTurn: turn, taskExists: false })).toEqual({ action: "none", counted: false });
    expect(decide(running, { activeTurn: { ...turn, startedBy: "user" } })).toEqual({ action: "none", counted: false });
    expect(decide({ ...running, agentRun: { ...running.agentRun, state: "paused", pauseReason: "paused-by-user" } }, { activeTurn: turn }))
      .toEqual({ action: "none", counted: false });
  });

  test("every threshold is one constant", () => {
    expect(AGENT_RUN_STALL_LIMITS).toMatchObject({ turnStartSilenceMs: 5 * MINUTE, runningSilenceMs: 10 * MINUTE, nudgeGraceMs: 5 * MINUTE, maxRestarts: 2 });
  });
});

describe("stall watchdog: what the parent of a helper is told", () => {
  test("a delegated run's stuck sentence names the helper and reaches the waiting parent's wake", async () => {
    const base = agentRunFixture();
    const aggregate = applyChange(base, applyAgentRunDecision({ aggregate: base, now: new Date(START),
      decision: { action: "start-stage-turn", stageIndex: 0, attempt: 1, reason: "stage-start" } }));
    const record = currentStageRecord(aggregate);
    const at = new Date(T0 + 30 * MINUTE);
    const event = (step: string, minute: number, turnId: string) => ({ kind: TURN_STALL_EVENT_KIND, createdAt: new Date(T0 + minute * MINUTE).toISOString(),
      detail: { stageId: record.stageId, attempt: record.attempt, turnId, step } });
    const marked: string[] = [];
    const recorded: AgentRunEventDraft[] = [];
    const watchdog = createTurnStallWatchdog({
      now: () => at,
      listStallEvents: () => [event("restarted", 10, "turn-1"), event("restarted", 20, "turn-2"), event("nudged", 25, "turn-3")] as never,
      readTurnLiveness: () => null,
      stopStalledTurn: async () => ({ stopped: true }),
      recordEvent: (_run, draft) => recorded.push(draft) > 0,
      recordInterruption: () => {},
      markStuck: (_id, detail) => void marked.push(detail),
    });
    const acted = await watchdog.watch(aggregate, { ...observation({ leadTask: { activeTurn: { turnId: "turn-3", startedBy: "agentRun", startedAt: new Date(T0 + 21 * MINUTE).toISOString() } } }), delegated: true });
    expect(acted).toBe(true);
    expect(recorded.map((draft) => draft.detail.step)).toEqual(["gave-up"]);
    expect(marked).toHaveLength(1);
    expect(marked[0]).toContain("No response from the helper.");

    // The coordinator forwards a waiting helper's stage sentence as the stall's reason.
    const wait = resolveEventWaitRequest({ id: "wait-1", stageId: "work", attempt: 1, now: at, since: at, turnId: "parent-turn", input: { kind: "delegated_completion" } });
    if (!wait.ok) throw new Error(wait.message);
    const woke = observeEventWait({ wait: wait.wait, now: at, parentTaskId: "task-1", completions: [],
      stalls: [{ runId: "child-task:task-1:a", stepId: "child-task:task-1:a:turn", delegatedTaskId: "child-1", providerId: "claude-code", reason: marked[0]!, key: "child:e1:waiting:9" }] });
    if (woke.outcome.kind !== "event") throw new Error("Expected a wake");
    expect(woke.outcome.wake.summary).toContain("No response from the helper. Stave nudged it and started its turn again 2 times");
  });
});

describe("turn liveness", () => {
  test("the journal feeds the tracker as events arrive, and a running tool reads as working", () => {
    const tracker = createTurnLivenessTracker();
    let now = 1_000;
    const journal = createLocalMcpTurnJournal({ persistEvents: () => {}, now: () => now, liveness: tracker });
    expect(tracker.read("turn-1", now)).toBeNull();
    // Stave's own admission note is not the provider being alive.
    journal.append({ turnId: "turn-1", sequence: 1, event: { type: "turn_admission", state: "running", ahead: 0 } });
    expect(tracker.read("turn-1", now)).toEqual({ lastActivityAt: null, working: false });
    now = 2_000;
    journal.append({ turnId: "turn-1", sequence: 2, event: { type: "text", text: "Reading the code." } });
    expect(tracker.read("turn-1", now)).toEqual({ lastActivityAt: 2_000, working: false });
    now = 3_000;
    journal.append({ turnId: "turn-1", sequence: 3, event: { type: "tool", toolUseId: "tool-1", toolName: "Bash", input: "bun test", state: "input-available" } });
    expect(tracker.read("turn-1", now)).toEqual({ lastActivityAt: 3_000, working: true });
    now = 9_000;
    journal.append({ turnId: "turn-1", sequence: 4, event: { type: "tool_result", tool_use_id: "tool-1", output: "ok" } });
    expect(tracker.read("turn-1", now)).toEqual({ lastActivityAt: 9_000, working: false });
    journal.append({ turnId: "turn-1", sequence: 5, event: { type: "done" } });
    expect(tracker.read("turn-1", now)).toBeNull();
  });
});
