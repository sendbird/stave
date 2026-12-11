import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { AgentAssignmentStore } from "../electron/persistence/agent-assignment-store";
import { AgentRunStore } from "../electron/persistence/agent-run-store";
import { TarsStore } from "../electron/persistence/tars-store";
import { createAssignRuntime } from "../electron/host-service/supervision/assign-runtime";
import { assertTarsAssignment, assertTarsControl, assertTarsRun, controlTarsRun, tarsTaskRunToFollow, TarsOwnershipLostError } from "../electron/host-service/tars-ownership";
import { tarsExecutionAgentInstructions, tarsWorkflow } from "../electron/host-service/tars-execution";
import { compileStagePrompt } from "../src/lib/workflows/stage-prompt";
import { createAgentRun } from "../src/lib/agent-runs/domain";
import { getBuiltinAgent } from "../src/lib/agents/starters";
import type { AgentRunDetail } from "../src/lib/agent-runs/api";
import { createTarsRuntime, type TarsRuntimePorts } from "../electron/host-service/tars-runtime";
import { collectTarsAttention, tarsLaneOf } from "../src/lib/tars/attention";
import { tarsControlsFor } from "../src/lib/tars/tray-model";

const NOW = "2026-11-05T00:00:00.000Z";
function fixture() {
  const database = new Database(":memory:");
  const tars = new TarsStore(database);
  const initial = tars.create({ requestId: "one", title: "Fix search", instruction: "Fix and verify search.",
    acceptanceCriteria: ["Search works"], repositoryPath: "/tmp/repository", workspaceId: "source", providerId: "codex" }, NOW);
  const row = tars.patch(initial.id, initial.revision, { taskId: `tars-${initial.id}`,
    executionWorkspaceId: "execution", agentRunId: "owned-run", state: "running" }, NOW);
  const assignments = new AgentAssignmentStore(database);
  const assign = createAssignRuntime({ store: assignments });
  const record = () => assign.recordTaskAgent({ requestId: `tars-${row.id}`, taskId: row.taskId!,
    workspaceId: row.executionWorkspaceId!, repositoryPath: row.repositoryPath,
    agent: getBuiltinAgent("supervisor")!, providerId: "codex", model: null, assignment: row.instruction });
  const receipt = record();
  const runs = new AgentRunStore(database);
  const change = createAgentRun({ id: row.agentRunId!, input: { workspaceId: row.executionWorkspaceId!,
    leadTaskId: row.taskId!, origin: "agent", workflow: tarsWorkflow(row, NOW), assignment: row.instruction,
    consent: { checkIns: "when-stuck", permissionMode: "auto", authorizedEffectStageIds: [] } },
    repositoryPath: row.repositoryPath, fingerprint: { providerId: "codex", model: "test-model" }, now: new Date(NOW) });
  runs.create(change, new Date(NOW));
  const hasAssignment = () => assertTarsAssignment(row, assignments.getByTaskId(row.taskId!), assignments.getByRequestId(receipt.requestId));
  return { database, row, assignments, assign, receipt, record, runs, change, hasAssignment };
}

describe("Tars persisted ownership", () => {
  test("released assignment stays released across a retry and store reconstruction", () => {
    const f = fixture();
    f.assign.releaseTaskAgent(f.row.taskId!);
    expect(f.assign.assignmentForTask(f.row.taskId!)).toBeNull();
    expect(f.record().endedAt).toBeTruthy();
    const restored = new AgentAssignmentStore(f.database);
    expect(() => assertTarsAssignment(f.row, restored.getByTaskId(f.row.taskId!), restored.getByRequestId(f.receipt.requestId)))
      .toThrow("ownership changed");
    f.database.close();
  });
  test("an unreadable assignment receipt is not confirmed transfer", () => {
    const f = fixture();
    let failure: unknown;
    try { assertTarsAssignment(f.row, f.receipt, null); } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(TarsOwnershipLostError);
    f.database.close();
  });
  test("another active assignment cannot be mistaken for the recorded assignment", () => {
    const f = fixture();
    f.assign.recordTaskAgent({ requestId: "human-reassignment", taskId: f.row.taskId!, workspaceId: f.row.executionWorkspaceId!,
      repositoryPath: f.row.repositoryPath, agent: getBuiltinAgent("reviewer")!, providerId: "codex", model: null, assignment: "Review" });
    expect(f.hasAssignment).toThrow("ownership changed");
    f.database.close();
  });
  test("restart can reconcile its own terminal run; a run anywhere else is never Tars's", () => {
    const f = fixture();
    f.runs.apply({ agentRun: { ...f.change.agentRun, state: "completed" }, upserts: [], events: [] }, new Date(NOW));
    const restored = new AgentRunStore(f.database);
    expect(restored.getActiveAgentRunForTask(f.row.taskId!)).toBeNull();
    expect(restored.getLatestAgentRunForTask(f.row.taskId!)?.state).toBe("completed");
    expect(() => assertTarsRun(f.row, restored.getLatestAgentRunForTask(f.row.taskId!)!)).not.toThrow();
    const owned = f.change.agentRun;
    // The supervised run is bound to the delegated task, its execution workspace and repository, and its saved id.
    for (const patch of [{ leadTaskId: "another-task" }, { workspaceId: "other" }, { repositoryPath: "/tmp/other-repository" }, { id: "another-run" }]) {
      expect(() => assertTarsRun(f.row, { ...owned, ...patch })).toThrow("identity changed");
    }
    // Before Tars saved its start (a lost acknowledgement), only its own start binding names the run.
    for (const patch of [{ origin: "workflow" as const }, { workflow: { ...owned.workflow, id: "other" } }, { assignment: "Different goal" }]) {
      expect(() => assertTarsRun({ ...f.row, agentRunId: null }, { ...owned, ...patch })).toThrow("identity changed");
    }
    expect(() => assertTarsRun({ ...f.row, agentRunId: null }, owned)).not.toThrow();
    f.database.close();
  });
  test("a run the user starts in the delegated task is the one Tars supervises next", () => {
    const f = fixture();
    f.runs.apply({ agentRun: { ...f.change.agentRun, state: "completed" }, upserts: [], events: [] }, new Date(NOW));
    const owned = f.change.agentRun;
    const later = new Date(Date.parse(NOW) + 1000);
    // The user continues in the task: a new run as the task's agent, with the user's own words and permission.
    const userRun = createAgentRun({ id: "user-run", input: {
      workspaceId: f.row.executionWorkspaceId!, leadTaskId: f.row.taskId!, origin: "agent",
      workflow: { ...owned.workflow, id: "user-workflow" }, assignment: "Implement it and open the PR.",
      consent: { checkIns: "when-stuck", permissionMode: "manual", authorizedEffectStageIds: [] },
    }, repositoryPath: f.row.repositoryPath, fingerprint: owned.fingerprint, now: later });
    f.runs.create(userRun, later);
    const latest = new AgentRunStore(f.database).getLatestAgentRunForTask(f.row.taskId!)!;
    expect(latest.id).toBe("user-run");
    // Lost acknowledgements have no saved run id, so the durable workflow binding still rejects it as Tars's own start.
    expect(() => assertTarsRun({ ...f.row, agentRunId: null }, latest)).toThrow("identity changed");
    // But it does not end Tars's responsibility: Tars follows it and supervises it from then on.
    expect(tarsTaskRunToFollow(f.row, latest, f.hasAssignment)).toBe("user-run");
    const following = { ...f.row, agentRunId: "user-run", previousRunIds: [owned.id] };
    expect(() => assertTarsControl(following, latest)).not.toThrow();
    // The run keeps the permission the user started it with; following it changes nothing on the run.
    expect(new AgentRunStore(f.database).getAgentRun("user-run")?.consent.permissionMode).toBe("manual");
    // Once followed, the run is not followed again, and earlier runs are history, never followed back.
    expect(tarsTaskRunToFollow(following, latest, f.hasAssignment)).toBeNull();
    expect(tarsTaskRunToFollow(following, { ...owned, state: "completed" }, f.hasAssignment)).toBeNull();
    f.database.close();
  });
  test("Tars never follows a run outside its delegated task, workspace or repository, or one it started itself", () => {
    const f = fixture();
    const owned = f.change.agentRun;
    const userRun = { ...owned, id: "user-run", workflow: { ...owned.workflow, id: "user-workflow" }, assignment: "Mine" };
    // The same task id in another workspace (another worktree's task) is never this work.
    for (const elsewhere of [{ workspaceId: "other-workspace" }, { leadTaskId: "another-task" }, { repositoryPath: "/tmp/other-repository" }]) {
      expect(tarsTaskRunToFollow(f.row, { ...userRun, ...elsewhere }, f.hasAssignment)).toBeNull();
      expect(() => assertTarsRun({ ...f.row, agentRunId: "user-run" }, { ...userRun, ...elsewhere })).toThrow("identity changed");
    }
    // A run Tars started is reconciled by its own saved identity (start or continuation), never followed as the user's.
    expect(tarsTaskRunToFollow(f.row, { ...userRun, workflow: owned.workflow }, f.hasAssignment)).toBeNull();
    f.database.close();
  });
  test("a released or reassigned task is the user's: its run is not followed", () => {
    const released = fixture();
    const run = (f: ReturnType<typeof fixture>) => ({ ...f.change.agentRun, id: "user-run", workflow: { ...f.change.agentRun.workflow, id: "user-workflow" } });
    released.assign.releaseTaskAgent(released.row.taskId!);
    expect(tarsTaskRunToFollow(released.row, run(released), released.hasAssignment)).toBeNull();
    const reassigned = fixture();
    reassigned.assign.recordTaskAgent({ requestId: "human-reassignment", taskId: reassigned.row.taskId!, workspaceId: reassigned.row.executionWorkspaceId!,
      repositoryPath: reassigned.row.repositoryPath, agent: getBuiltinAgent("reviewer")!, providerId: "codex", model: null, assignment: "Mine now" });
    expect(tarsTaskRunToFollow(reassigned.row, run(reassigned), reassigned.hasAssignment)).toBeNull();
    released.database.close(); reassigned.database.close();
  });
  test("review prompt reviews the committed work in the same workspace at a pinned commit", () => {
    const f = fixture();
    const prompt = compileStagePrompt({ workflow: tarsWorkflow(f.row, NOW), stageIndex: 1, assignment: f.row.instruction,
      priorStages: [], acceptanceCriteria: [], attempt: 1 });
    // The work is committed on the execution branch so the review has a commit range; nothing is published.
    expect(prompt).toContain("commit only that work first");
    expect(prompt).toContain("Do not create an empty commit");
    expect(prompt).toContain("same-workspace");
    expect(prompt).toContain("expectedHead");
    // Authority is in the frozen lead instructions, not repeated in each workflow prompt.
    const leadInput = `${tarsExecutionAgentInstructions(getBuiltinAgent("supervisor")!.instructions, f.row)}\n\n${prompt}`;
    expect(leadInput).toContain("No push, PR creation/update, publication");
    f.database.close();
  });
});

describe("Tars control uses exact turn ownership", () => {
  for (const state of ["taken-over", "completed", "paused"] as const) {
    test(`pause/cancel never interrupts a manual turn when execution is ${state}`, async () => {
      const f = fixture();
      const run = { ...f.change.agentRun, state: state === "completed" ? "completed" as const : "paused" as const,
        pauseReason: state === "taken-over" ? "taken-over" as const : "paused-by-user" as const };
      const calls: string[] = [];
      const detail = (): AgentRunDetail => ({ agentRun: run, stages: f.change.upserts, events: [], report: null });
      const ports = { hasAssignment: f.hasAssignment, readTask: async () => ({ activeTurnId: "manual-turn" }),
        readRun: () => run, linkedTurns: () => ["old-owned-turn"], userTurnIds: () => [], abortTurn: (id: string) => { calls.push(`abort:${id}`); },
        agentRuns: { get: async () => detail(),
          pause: async () => { calls.push("pause"); return detail(); },
          resume: async () => { calls.push("resume"); return detail(); },
          cancel: async () => { calls.push("cancel"); return detail(); } } };
      await controlTarsRun(f.row, "pause", ports);
      await controlTarsRun(f.row, "cancel", ports);
      expect(calls.some((call) => call.startsWith("abort"))).toBe(false);
      if (state === "taken-over") {
        expect(calls).toEqual([]);
        await expect(controlTarsRun(f.row, "resume", ports)).rejects.toThrow("taken over");
        expect(run.pauseReason).toBe("taken-over");
      }
      f.database.close();
    });
  }
  test("never interrupts a manual turn replacing the automatic turn", async () => {
    const f = fixture(); const aborted: string[] = [];
    let activeTurnId = "owned-turn";
    const detail: AgentRunDetail = { agentRun: f.change.agentRun, stages: f.change.upserts, events: [], report: null };
    await controlTarsRun(f.row, "pause", { hasAssignment: f.hasAssignment,
      readTask: async () => ({ activeTurnId }), readRun: () => detail.agentRun,
      linkedTurns: () => ["owned-turn"], userTurnIds: () => [], abortTurn: (id) => { aborted.push(id); },
      agentRuns: { get: async () => detail, pause: async () => { activeTurnId = "manual-turn"; return detail; },
        resume: async () => detail, cancel: async () => detail } });
    expect(activeTurnId).toBe("manual-turn"); expect(aborted).toEqual([]);
    f.database.close();
  });
});

describe("Tars interrupts automatic work only", () => {
  test("a linked user reply is never aborted", async () => {
    const f = fixture(); const aborted: string[] = [];
    const detail: AgentRunDetail = { agentRun: f.change.agentRun, stages: f.change.upserts, events: [], report: null };
    const ports = { hasAssignment: f.hasAssignment,
      readTask: async () => ({ activeTurnId: "user-reply" }), readRun: () => detail.agentRun,
      linkedTurns: () => ["user-reply"], userTurnIds: () => ["user-reply"], abortTurn: (id: string) => { aborted.push(id); },
      agentRuns: { get: async () => detail, pause: async () => detail, resume: async () => detail, cancel: async () => detail } };
    await controlTarsRun(f.row, "cancel", ports);
    expect(aborted).toEqual([]);
    f.database.close();
  });
  test("an automatic turn started while the control queued is interrupted", async () => {
    const f = fixture(); const aborted: string[] = [];
    let activeTurnId: string | null = null;
    const detail: AgentRunDetail = { agentRun: f.change.agentRun, stages: f.change.upserts, events: [], report: null };
    const ports = { hasAssignment: f.hasAssignment,
      readTask: async () => ({ activeTurnId }), readRun: () => detail.agentRun,
      linkedTurns: () => ["late-automatic-turn"], userTurnIds: () => [], abortTurn: (id: string) => { aborted.push(id); },
      agentRuns: { get: async () => detail, pause: async () => detail, resume: async () => detail,
        cancel: async () => { activeTurnId = "late-automatic-turn"; return detail; } } };
    await controlTarsRun(f.row, "cancel", ports);
    expect(aborted).toEqual(["late-automatic-turn"]);
    f.database.close();
  });
});

describe("Tars takeover and hand-back use the run's own takeover semantics", () => {
  function runPorts(f: ReturnType<typeof fixture>, initial: AgentRunDetail["agentRun"], activeTurnId: string | null = null) {
    let run = initial; const calls: string[] = [];
    const detail = (): AgentRunDetail => ({ agentRun: run, stages: f.change.upserts, events: [], report: null });
    const apply = (name: string, next: Partial<AgentRunDetail["agentRun"]>) => async (_args: unknown, guard?: (value: typeof run) => void) => {
      guard?.(run); calls.push(name); run = { ...run, ...next }; return detail();
    };
    return { calls, current: () => run, ports: { hasAssignment: f.hasAssignment, readTask: async () => ({ activeTurnId }), readRun: () => run,
      linkedTurns: () => ["automatic-turn"], userTurnIds: () => [], abortTurn: (id: string) => { calls.push(`abort:${id}`); },
      agentRuns: { get: async () => detail(), pause: apply("pause", { state: "paused", pauseReason: "paused-by-user" }),
        resume: apply("resume", { state: "running", pauseReason: null }), cancel: apply("cancel", { state: "cancelled" }),
        takeOver: apply("takeOver", { state: "paused", pauseReason: "taken-over" }) } } };
  }
  test("takeover pauses the owned run as taken over and interrupts only its automatic turn", async () => {
    const f = fixture(); const run = runPorts(f, f.change.agentRun, "automatic-turn");
    await controlTarsRun(f.row, "takeover", run.ports);
    expect(run.calls).toEqual(["takeOver", "abort:automatic-turn"]);
    expect(run.current().pauseReason).toBe("taken-over");
    // Resume never reclaims it; an already human-owned run is left untouched by another stop.
    await expect(controlTarsRun(f.row, "resume", run.ports)).rejects.toBeInstanceOf(TarsOwnershipLostError);
    await controlTarsRun(f.row, "takeover", run.ports);
    expect(run.calls).toEqual(["takeOver", "abort:automatic-turn"]);
    f.database.close();
  });
  test("hand-back resumes a taken-over run only while its run and assignment are still Tars's", async () => {
    const f = fixture();
    const run = runPorts(f, { ...f.change.agentRun, state: "paused", pauseReason: "taken-over" });
    await controlTarsRun(f.row, "handBack", run.ports);
    expect(run.calls).toEqual(["resume"]);
    expect(run.current().state).toBe("running");
    const reassigned = fixture();
    reassigned.assign.recordTaskAgent({ requestId: "human-reassignment", taskId: reassigned.row.taskId!, workspaceId: reassigned.row.executionWorkspaceId!,
      repositoryPath: reassigned.row.repositoryPath, agent: getBuiltinAgent("reviewer")!, providerId: "codex", model: null, assignment: "Mine now" });
    const lost = runPorts(reassigned, { ...reassigned.change.agentRun, state: "paused", pauseReason: "taken-over" });
    await expect(controlTarsRun(reassigned.row, "handBack", lost.ports)).rejects.toThrow("ownership changed");
    expect(lost.calls).toEqual([]);
    f.database.close(); reassigned.database.close();
  });
});

test("a stored extend control is refused because the loop ceiling is fixed", async () => {
  const f = fixture();
  try {
    const run = { ...f.change.agentRun, state: "paused" as const, pauseReason: "limit-reached" as const };
    const detail: AgentRunDetail = { agentRun: run, stages: f.change.upserts, events: [], report: null };
    const ports = { hasAssignment: f.hasAssignment,
      readTask: async () => ({ activeTurnId: null }), readRun: () => run, linkedTurns: () => [], userTurnIds: () => [], abortTurn: () => {},
      agentRuns: { get: async () => detail } };
    await expect(controlTarsRun(f.row, "extend", ports as never)).rejects.toThrow("turn limit");
  } finally { f.database.close(); }
});

describe("the host losing a task is not the user taking it over", () => {
  function owned(observe: TarsRuntimePorts["observe"]) {
    const database = new Database(":memory:");
    const store = new TarsStore(database);
    const created = store.create({ requestId: "one", title: "Fix search", instruction: "Fix and verify search.",
      acceptanceCriteria: ["Search works"], repositoryPath: "/tmp/repository", workspaceId: "source", providerId: "codex" }, NOW);
    const row = store.patch(created.id, created.revision, { taskId: `tars-${created.id}`, executionWorkspaceId: "execution", agentRunId: "owned-run", state: "running" }, NOW);
    const runtime = createTarsRuntime({ store, now: () => NOW, concurrencyLimit: () => 1, validateScope: async () => {},
      prepareWorkspace: async () => "execution", prepareTask: async () => {}, findRun: async () => null, startRun: async () => "owned-run",
      observe, controlRun: async () => {} });
    const tick = async () => { runtime.requestTick(); await runtime.drain(); await Promise.resolve(); };
    return { database, store, row, tick };
  }

  test("work whose task the host can no longer use is blocked with its reason and asks the user", async () => {
    let lost = true;
    const f = owned(async () => {
      if (lost) throw new TarsOwnershipLostError("The owned task is unavailable or its repository identity changed.", "taskUnavailable");
      return { state: "running", detail: null };
    });
    await f.tick();
    const blocked = f.store.get(f.row.id)!;
    expect(blocked).toMatchObject({ state: "blocked", detailCode: "taskUnavailable", executionPending: false,
      detail: "The owned task is unavailable or its repository identity changed." });
    // It is in "needs you" with its own row, and offers a way on besides Cancel.
    const signals = collectTarsAttention(f.store.snapshot());
    expect(signals).toMatchObject([{ kind: "tars-blocked", responsibilityId: f.row.id }]);
    expect(tarsLaneOf(blocked, new Set(signals.map((signal) => signal.responsibilityId)))).toBe("needsYou");
    expect(tarsControlsFor(blocked)).toEqual(["resume", "takeover", "cancel"]);
    // The same loss observed again changes nothing: no new revision, no second event.
    await f.tick();
    expect(f.store.get(f.row.id)!.revision).toBe(blocked.revision);
    // A task that is available again continues without the user.
    lost = false;
    await f.tick();
    expect(f.store.get(f.row.id)).toMatchObject({ state: "running", detail: null });
    expect(f.store.get(f.row.id)!.detailCode ?? null).toBeNull();
    f.database.close();
  });

  test("a run the user took over in its task is still the user's", async () => {
    const f = owned(async () => ({ state: "takenOver", detail: "You took over." }));
    await f.tick();
    const taken = f.store.get(f.row.id)!;
    expect(taken.state).toBe("takenOver");
    expect(collectTarsAttention(f.store.snapshot())).toEqual([]);
    expect(tarsControlsFor(taken)).toEqual(["handBack", "cancel"]);
    f.database.close();
  });
});
