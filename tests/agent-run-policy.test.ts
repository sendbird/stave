import { describe, expect, test } from "bun:test";
import {
  createStageRecord,
  currentStageRecord,
  AGENT_RUN_LIMITS,
  type AgentRunAggregate,
} from "../src/lib/agent-runs/domain";
import {
  applyAgentRunDecision,
  decideAgentRunAction,
  resolveAgentRunStageSignOff,
  type AgentRunObservation,
} from "../src/lib/agent-runs/policy";
import { isDelegatedTaskWorking } from "../src/lib/runs/delegated-task";
import type { Workflow } from "../src/lib/workflows/schema";
import {
  COMPLETE_REPORT,
  AGENT_RUN_NOW,
  applyChange,
  agentRunFixture,
  observe,
  patchCurrent,
  starterWorkflow,
  turn,
} from "./fixtures/agent-run-fixtures";

function decide(aggregate: AgentRunAggregate, observation: AgentRunObservation = observe(), now = AGENT_RUN_NOW) {
  return decideAgentRunAction({ aggregate, observation, now });
}

function step(aggregate: AgentRunAggregate, observation: AgentRunObservation = observe()) {
  const decision = decide(aggregate, observation);
  return { decision, next: applyChange(aggregate, applyAgentRunDecision({ aggregate, decision, now: AGENT_RUN_NOW })) };
}

/** An agent run whose first stage turn ran and ended. */
function afterFirstTurn(report?: typeof COMPLETE_REPORT | Record<string, unknown>) {
  const started = step(agentRunFixture()).next;
  return patchCurrent(started, report ? { report: report as never, reportRevision: 1 } : {});
}

describe("run decision order", () => {
  test("an ended run is idle", () => {
    const aggregate = agentRunFixture();
    for (const state of ["completed", "cancelled"] as const) {
      expect(decide({ ...aggregate, agentRun: { ...aggregate.agentRun, state } })).toEqual({ action: "idle" });
    }
  });

  test("1. stop: the lead task is gone, archived, or the run expired", () => {
    const aggregate = agentRunFixture({ expiresAt: "2026-09-26T09:00:00.000Z" });
    expect(decide(aggregate, observe({ leadTask: { taskExists: false } }))).toMatchObject({
      action: "stop",
      reason: "task-unavailable",
    });
    expect(decide(aggregate, observe({ leadTask: { taskArchived: true } }))).toMatchObject({
      action: "stop",
      reason: "task-unavailable",
    });
    expect(decide(aggregate)).toMatchObject({ action: "stop", reason: "expired" });
  });

  test("an unreadable workspace pauses instead of stopping, once rather than every tick", () => {
    // A failed read and an archived workspace look the same here: neither says the workspace is gone.
    const unreadable = observe({ leadTask: { workspaceAvailable: false, taskExists: false } });
    const paused = step(agentRunFixture(), unreadable);
    expect(paused.decision).toMatchObject({ action: "pause", reason: "task-identity-changed" });
    expect(currentStageRecord(paused.next).status).toBe("pending");
    expect(decide(paused.next, unreadable)).toEqual({ action: "idle" });
    expect(decide(paused.next, observe({ leadTask: { workspaceAvailable: false, taskExists: false, workspaceGone: false } }))).toEqual({ action: "idle" });
    // The workspace is readable again (a restore): the pause clears on its own.
    expect(decide(paused.next)).toEqual({ action: "resume" });
    expect(
      decide(paused.next, observe({ leadTask: { identity: { ok: false, reason: "The task moved." } } })),
    ).toEqual({ action: "idle" });
    expect(
      decide(paused.next, observe({ leadTask: { fingerprint: { providerId: "codex", model: "gpt-5" } } })),
    ).toMatchObject({ action: "pause", reason: "runtime-changed" });
  });

  test("a workspace the host knows was deleted stops the run and closes its stage, from any pause", () => {
    const deleted = observe({ leadTask: { workspaceAvailable: false, taskExists: false, workspaceGone: true } });
    const stopped = step(afterFirstTurn(), deleted);
    expect(stopped.decision).toEqual({ action: "stop", reason: "task-unavailable", detail: "The lead task's workspace was deleted." });
    expect(stopped.next.agentRun).toMatchObject({ state: "stopped", stopReason: "task-unavailable", pauseReason: null });
    expect(currentStageRecord(stopped.next)).toMatchObject({ status: "cancelled", endedAt: AGENT_RUN_NOW.toISOString() });
    expect(decide(stopped.next, deleted)).toEqual({ action: "idle" });

    // A run already paused for the unreadable workspace ends on the next look, as do a wait
    // that ran out, a usage wait and a pause the user chose: nothing can resume them there.
    const unreadable = observe({ leadTask: { workspaceAvailable: false, taskExists: false } });
    const orphaned = step(afterFirstTurn(), unreadable).next;
    expect(orphaned.agentRun).toMatchObject({ state: "paused", pauseReason: "task-identity-changed" });
    const pausedFor = (pauseReason: "wait-expired" | "usage-limit" | "paused-by-user" | "taken-over") =>
      ({ ...orphaned, agentRun: { ...orphaned.agentRun, pauseReason } });
    for (const aggregate of [orphaned, pausedFor("wait-expired"), pausedFor("usage-limit"), pausedFor("paused-by-user"), pausedFor("taken-over")]) {
      const ended = step(aggregate, deleted);
      expect(ended.decision).toMatchObject({ action: "stop", reason: "task-unavailable" });
      expect(ended.next.agentRun.state).toBe("stopped");
      expect(currentStageRecord(ended.next).status).toBe("cancelled");
    }
  });

  test("2. pause: identity or runtime changed, and it resumes on its own once cleared", () => {
    const aggregate = agentRunFixture();
    const identity = step(aggregate, observe({ leadTask: { identity: { ok: false, reason: "The task moved." } } }));
    expect(identity.decision).toEqual({ action: "pause", reason: "task-identity-changed", detail: "The task moved." });
    expect(identity.next.agentRun.state).toBe("paused");
    expect(decide(identity.next)).toEqual({ action: "resume" });

    const runtime = decide(aggregate, observe({ leadTask: { fingerprint: { providerId: "codex", model: "gpt-5" } } }));
    expect(runtime).toMatchObject({ action: "pause", reason: "runtime-changed" });
    expect(runtime.action === "pause" && runtime.detail).toContain("codex:gpt-5");
  });

  test("a user turn with take-over pauses until Resume, and a manual pause outranks automatic ones", () => {
    const aggregate = agentRunFixture();
    const takeOver = step(
      aggregate,
      observe({ leadTask: { activeTurn: turn({ startedBy: "user" }) }, userTurnIntent: "take-over" }),
    );
    expect(takeOver.decision).toMatchObject({ action: "pause", reason: "taken-over" });
    expect(decide(takeOver.next)).toEqual({ action: "idle" });
    expect(
      decide(takeOver.next, observe({ leadTask: { fingerprint: { providerId: "codex", model: "gpt-5" } } })),
    ).toEqual({ action: "idle" });
    // Stop still beats a manual pause.
    expect(decide(takeOver.next, observe({ leadTask: { taskArchived: true } }))).toMatchObject({ action: "stop" });
  });

  test("4. wait on an approval or a question, 5. idle while a turn runs", () => {
    const aggregate = agentRunFixture();
    expect(decide(aggregate, observe({ leadTask: { pendingApprovalCount: 1 } }))).toEqual({
      action: "wait",
      reason: "awaiting-approval",
    });
    expect(decide(aggregate, observe({ leadTask: { pendingUserInputCount: 1 } }))).toEqual({
      action: "wait",
      reason: "awaiting-user-input",
    });
    expect(decide(aggregate, observe({ leadTask: { activeTurn: turn() } }))).toEqual({ action: "idle" });
    expect(
      decide(aggregate, observe({ leadTask: { activeTurn: turn({ startedBy: "user" }) }, userTurnIntent: "continue" })),
    ).toEqual({ action: "idle" });
  });
});

describe("AI stages", () => {
  test("the first stage starts without a sign-off and counts a turn", () => {
    const { decision, next } = step(agentRunFixture());
    expect(decision).toEqual({ action: "start-stage-turn", stageIndex: 0, attempt: 1, reason: "stage-start" });
    expect(next.agentRun.turnCount).toBe(1);
    expect(currentStageRecord(next).status).toBe("running");
  });

  test("6. a complete report completes the stage; the next one waits for sign-off after a plan stage", () => {
    const { decision, next } = step(afterFirstTurn(COMPLETE_REPORT), observe({ lastEndedTurn: turn() }));
    expect(decision).toEqual({ action: "complete-stage", next: "sign-off" });
    expect(next.agentRun.currentStageIndex).toBe(1);
    expect(next.stages.find((record) => record.stageId === "understand")?.status).toBe("completed");
    expect(currentStageRecord(next)).toMatchObject({ stageId: "build", attempt: 1, status: "awaiting-sign-off" });
    expect(decide(next)).toEqual({ action: "idle" });
  });

  test("a user turn that continues the stage and reports in that turn completes it", () => {
    const aggregate = afterFirstTurn({ ...COMPLETE_REPORT, turnId: "turn-user", reportedAt: "2026-09-26T10:05:30.000Z" });
    const userTurn = turn({ turnId: "turn-user", startedBy: "user", startedAt: "2026-09-26T10:05:00.000Z" });
    expect(decide(aggregate, observe({ lastEndedTurn: userTurn }))).toEqual({ action: "complete-stage", next: "sign-off" });
  });

  test("a stage cannot complete while delegated work still runs; a detached helper whose turn ended does not hold it", () => {
    const aggregate = afterFirstTurn(COMPLETE_REPORT);
    expect(
      decide(aggregate, observe({ lastEndedTurn: turn(), leadTask: { activeDelegatedTaskCount: 2 } })),
    ).toEqual({ action: "idle" });
    const user = turn({ turnId: "turn-user", startedBy: "user", startedAt: "2026-09-26T10:05:00.000Z" });
    const waiting = afterFirstTurn({ ...COMPLETE_REPORT, turnId: "prior-turn" });
    expect(decide(waiting, observe({ lastEndedTurn: user, leadTask: { activeDelegatedTaskCount: 1 } })))
      .toEqual({ action: "idle" });
    expect(decide(waiting, observe({ lastEndedTurn: user, leadTask: { activeDelegatedTaskCount: 0 } })))
      .toMatchObject({ action: "start-stage-turn", reason: "continue-after-user" });
    // The count the host observes (`countActiveDelegatedTasks`) is of working children.
    const working = (children: Parameters<typeof isDelegatedTaskWorking>[0][]) => children.filter(isDelegatedTaskWorking).length;
    const turnRunning = { phase: "waiting" as const };
    const turnEnded = { phase: "waiting" as const, turnEndedAt: "2026-09-26T10:04:00.000Z" };
    expect(decide(aggregate, observe({ lastEndedTurn: turn(), leadTask: { activeDelegatedTaskCount: working([turnRunning, turnEnded]) } })))
      .toEqual({ action: "idle" });
    expect(decide(aggregate, observe({ lastEndedTurn: turn(), leadTask: { activeDelegatedTaskCount: working([turnEnded]) } })))
      .toEqual({ action: "complete-stage", next: "sign-off" });
  });

  test("7. a blocked report blocks the stage, and a reply in the task resumes it", () => {
    const blockedReport = {
      outcome: "blocked",
      missing: "Which billing plan should the export cover?",
      kind: "input",
      reportedAt: "2026-09-26T10:02:00.000Z",
      turnId: "turn-1",
    };
    const blocked = step(afterFirstTurn(blockedReport), observe({ lastEndedTurn: turn() }));
    expect(blocked.decision).toEqual({
      action: "block",
      reason: "agent-blocked",
      detail: "Which billing plan should the export cover?",
    });
    expect(currentStageRecord(blocked.next)).toMatchObject({ status: "blocked", blockReason: "agent-blocked" });
    expect(decide(blocked.next, observe({ lastEndedTurn: turn() }))).toEqual({ action: "idle" });

    const reply = turn({ turnId: "turn-2", startedBy: "user", startedAt: "2026-09-26T10:10:00.000Z" });
    expect(decide(blocked.next, observe({ lastEndedTurn: reply }))).toEqual({
      action: "start-stage-turn",
      stageIndex: 0,
      attempt: 1,
      reason: "continue-after-user",
    });
  });

  test("8. a turn that ends without a report is nudged once, then marked stuck", () => {
    const first = step(afterFirstTurn(), observe({ lastEndedTurn: turn() }));
    expect(first.decision).toEqual({ action: "nudge" });
    expect(currentStageRecord(first.next).nudged).toBe(true);
    expect(first.next.agentRun.turnCount).toBe(2);

    const second = step(first.next, observe({ lastEndedTurn: turn({ turnId: "turn-2" }) }));
    expect(second.decision).toMatchObject({ action: "mark-stuck" });
    expect(currentStageRecord(second.next).status).toBe("stuck");
    expect(decide(second.next, observe({ lastEndedTurn: turn({ turnId: "turn-2" }) }))).toEqual({ action: "idle" });
  });

  test("a stage stuck before any turn ended waits instead of replaying its start", () => {
    const stuck = patchCurrent(afterFirstTurn(), {
      status: "stuck",
      detail: "Stave stopped before this stage's turn started.",
    });
    expect(decide(stuck)).toEqual({ action: "idle" });
    // A reply in the task still resumes it.
    expect(
      decide(stuck, observe({ lastEndedTurn: turn({ turnId: "user-1", startedBy: "user" }) })),
    ).toMatchObject({ action: "start-stage-turn", reason: "continue-after-user" });
  });

  test("a stuck stage continues only for a reply that ended after it got stuck", () => {
    const stuck = patchCurrent(afterFirstTurn(), { status: "stuck", detail: "The stage's turn could not start." });
    const stuckAt = "2026-09-26T10:20:00.000Z";
    const reply = (endedAt: string) =>
      turn({ turnId: "user-1", startedBy: "user", startedAt: "2026-09-26T10:10:00.000Z", endedAt });
    // The reply that led to the failed start does not start another turn.
    expect(decide(stuck, observe({ lastEndedTurn: reply("2026-09-26T10:15:00.000Z"), stageStuckAt: stuckAt }))).toEqual({
      action: "idle",
    });
    expect(decide(stuck, observe({ lastEndedTurn: reply(stuckAt), stageStuckAt: stuckAt }))).toEqual({ action: "idle" });
    expect(
      decide(stuck, observe({ lastEndedTurn: reply("2026-09-26T10:25:00.000Z"), stageStuckAt: stuckAt })),
    ).toMatchObject({ action: "start-stage-turn", reason: "continue-after-user" });
  });

  test("a run turn Stave interrupted resumes the stage without spending the reminder", () => {
    const interrupted = turn({ interrupted: true, endedAt: "2026-09-26T10:03:00.000Z" });
    const resumed = step(afterFirstTurn(), observe({ lastEndedTurn: interrupted }));
    expect(resumed.decision).toEqual({
      action: "start-stage-turn",
      stageIndex: 0,
      attempt: 1,
      reason: "resume-after-restart",
    });
    expect(currentStageRecord(resumed.next).nudged).toBe(false);
    // It still counts as a turn: past its saved max turns it continues; only the loop guard stops it.
    expect(resumed.next.agentRun.turnCount).toBe(2);
    const capped = patchCurrent(afterFirstTurn(), {});
    expect(
      decide({ ...capped, agentRun: { ...capped.agentRun, turnCount: capped.agentRun.maxTurns } }, observe({ lastEndedTurn: interrupted })),
    ).toMatchObject({ action: "start-stage-turn", reason: "resume-after-restart" });
    expect(
      decide({ ...capped, agentRun: { ...capped.agentRun, turnCount: AGENT_RUN_LIMITS.safetyTurnCeiling } }, observe({ lastEndedTurn: interrupted })),
    ).toMatchObject({ action: "stop", reason: "turn-cap-reached" });
  });

  test("a passing provider failure retries after 30s, 2m and 5m without the reminder, then halts", () => {
    const endedAt = "2026-09-26T10:03:00.000Z";
    const failed = turn({ endedAt, providerFailure: { message: "workspace routing discovery timed out" } });
    const at = (ms: number) => new Date(Date.parse(endedAt) + ms);
    const aggregate = afterFirstTurn();
    for (const [retries, delay] of [[0, 30_000], [1, 120_000], [2, 300_000]] as const) {
      const observation = observe({ lastEndedTurn: failed, providerRetries: retries });
      expect(decide(aggregate, observation, at(delay - 1_000))).toEqual({ action: "idle" });
      expect(decide(aggregate, observation, at(delay))).toEqual({
        action: "start-stage-turn", stageIndex: 0, attempt: 1, reason: "retry-after-provider-error" });
    }
    const retried = applyChange(aggregate, applyAgentRunDecision({ aggregate, now: at(30_000),
      decision: decide(aggregate, observe({ lastEndedTurn: failed, providerRetries: 0 }), at(30_000)) }));
    expect(currentStageRecord(retried).nudged).toBe(false);
    const spent = decide(aggregate, observe({ lastEndedTurn: failed, providerRetries: 3 }), at(3_600_000));
    expect(spent).toMatchObject({ action: "mark-stuck" });
    expect(spent.action === "mark-stuck" ? spent.detail : "").toContain("workspace routing discovery timed out");
    // An ordinary turn without a report still spends the reminder; a report still wins.
    expect(decide(aggregate, observe({ lastEndedTurn: turn({ endedAt }) }), at(30_000))).toEqual({ action: "nudge" });
    expect(decide(afterFirstTurn(COMPLETE_REPORT), observe({ lastEndedTurn: failed, providerRetries: 0 }), at(0)).action).not.toBe("idle");
  });

  test("a stage whose next stage has no attempts left is marked stuck once instead of failing every tick", () => {
    const done = afterFirstTurn(COMPLETE_REPORT);
    const exhausted: AgentRunAggregate = {
      ...done,
      stages: [
        ...done.stages,
        {
          ...createStageRecord({ agentRunId: done.agentRun.id, stageId: "build", attempt: AGENT_RUN_LIMITS.maxStageAttempts }),
          status: "completed",
        },
      ],
    };
    const observation = observe({ lastEndedTurn: turn() });
    const stuck = step(exhausted, observation);
    expect(stuck.decision).toEqual({
      action: "mark-stuck",
      detail: `This stage is done, but "Build" reached its limit of ${AGENT_RUN_LIMITS.maxStageAttempts} attempts. Cancel the run and finish the rest by hand.`,
    });
    expect(currentStageRecord(stuck.next)).toMatchObject({ stageId: "understand", status: "stuck" });
    expect(decide(stuck.next, observation)).toEqual({ action: "idle" });

    // A completion decided elsewhere lands on the same stuck stage.
    const applied = applyAgentRunDecision({
      aggregate: exhausted,
      decision: { action: "complete-stage", next: "sign-off" },
      now: AGENT_RUN_NOW,
    });
    expect(applied.upserts).toHaveLength(1);
    expect(applied.upserts[0]).toMatchObject({ stageId: "understand", status: "stuck" });
  });

  test("3. unreachable reporting blocks instead of nudging, and the stage resumes when it returns", () => {
    const aggregate = agentRunFixture();
    const down = step(aggregate, observe({ reportingAvailable: false }));
    expect(down.decision).toMatchObject({ action: "block", reason: "reporting-unavailable" });
    expect(decide(down.next, observe({ reportingAvailable: false }))).toEqual({ action: "idle" });
    expect(decide(down.next)).toEqual({
      action: "start-stage-turn",
      stageIndex: 0,
      attempt: 1,
      reason: "reporting-restored",
    });

    // An agent run turn that ended while reporting was down is not nudged.
    expect(
      decide(afterFirstTurn(), observe({ lastEndedTurn: turn(), reportingAvailable: false })),
    ).toMatchObject({ action: "block", reason: "reporting-unavailable" });
  });

  test("the loop guard stops before another turn, never before a completion, and a saved max turns pauses nothing", () => {
    const capped = agentRunFixture({ maxTurns: 1 });
    const started = step(capped).next;
    expect(started.agentRun.turnCount).toBe(1);
    expect(decide(patchCurrent(started, {}), observe({ lastEndedTurn: turn() }))).toMatchObject({ action: "nudge" });
    const looping = { ...started, agentRun: { ...started.agentRun, turnCount: AGENT_RUN_LIMITS.safetyTurnCeiling } };
    expect(decide(patchCurrent(looping, {}), observe({ lastEndedTurn: turn() }))).toMatchObject({
      action: "stop",
      reason: "turn-cap-reached",
    });
    expect(
      decide(patchCurrent(started, { report: COMPLETE_REPORT, reportRevision: 1 }), observe({ lastEndedTurn: turn() })),
    ).toMatchObject({ action: "complete-stage" });
  });

  test("an ended turn alone never completes a stage", () => {
    const observations = [
      observe({ lastEndedTurn: turn() }),
      observe({ lastEndedTurn: turn({ startedBy: "user" }) }),
      observe({ lastEndedTurn: turn(), reportingAvailable: false }),
    ];
    for (const aggregate of [afterFirstTurn(), patchCurrent(afterFirstTurn(), { nudged: true })]) {
      for (const observation of observations) {
        expect(decide(aggregate, observation).action).not.toBe("complete-stage");
      }
    }
    // A report from before the last turn does not count for it.
    const stale = afterFirstTurn({ ...COMPLETE_REPORT, reportedAt: "2026-09-26T10:00:30.000Z", turnId: "turn-0" });
    expect(decide(stale, observe({ lastEndedTurn: turn() })).action).toBe("nudge");
  });
});

describe("Stave action stages", () => {
  function atOpenDraftPr() {
    let aggregate = agentRunFixture();
    const index = aggregate.agentRun.workflow.stages.findIndex((stage) => stage.id === "open-draft-pr");
    aggregate = { ...aggregate, agentRun: { ...aggregate.agentRun, currentStageIndex: index } };
    return {
      ...aggregate,
      stages: [
        ...aggregate.stages,
        { ...aggregate.stages[0]!, stageId: "open-draft-pr", status: "pending" as const },
      ],
    };
  }

  test("an action executes, completes on its result, and blocks with Stave's own reason on failure", () => {
    const aggregate = atOpenDraftPr();
    const executing = step(aggregate);
    expect(executing.decision).toEqual({ action: "execute-action", stageIndex: 3 });
    expect(currentStageRecord(executing.next).status).toBe("running");
    expect(decide(executing.next, observe({ actionOutcome: { status: "in-progress" } }))).toEqual({
      action: "execute-action",
      stageIndex: 3,
    });
    expect(
      decide(executing.next, observe({
        actionOutcome: {
          status: "succeeded",
          result: { type: "open-draft-pr", prUrl: "https://github.com/o/r/pull/12", prNumber: 12, created: true },
        },
      })),
    ).toEqual({ action: "complete-stage", next: "start" });

    const failed = step(
      executing.next,
      observe({ actionOutcome: { status: "failed", detail: "gh is not authenticated." } }),
    );
    expect(failed.decision).toEqual({ action: "block", reason: "action-failed", detail: "gh is not authenticated." });
    expect(decide(failed.next, observe({ actionOutcome: { status: "failed", detail: "x" } }))).toEqual({ action: "idle" });
    expect(
      decide(executing.next, observe({ actionOutcome: { status: "stuck", detail: "ci/build pending for 45 minutes" } })),
    ).toMatchObject({ action: "mark-stuck" });
  });

  test("an action that needs a turn gets one, counted toward the loop guard", () => {
    const executing = step(atOpenDraftPr()).next;
    const needsTurn = {
      actionOutcome: {
        status: "needs-turn" as const,
        reason: "repair-checks" as const,
        prompt: "Fix unit tests.",
        detail: "Checks failed: unit tests.",
      },
    };
    const repair = step(executing, observe(needsTurn));
    expect(repair.decision).toEqual({ action: "start-action-turn", stageIndex: 3, attempt: 1 });
    expect(repair.next.agentRun.turnCount).toBe(executing.agentRun.turnCount + 1);
    expect(currentStageRecord(repair.next).status).toBe("running");

    // Past its saved max turns the repair still runs.
    const past = { ...executing, agentRun: { ...executing.agentRun, turnCount: executing.agentRun.maxTurns } };
    expect(decide(past, observe(needsTurn))).toMatchObject({ action: "start-action-turn" });
    // At the loop guard a primary run and a delegated run both end, never pause for more turns.
    const capped = { ...executing, agentRun: { ...executing.agentRun, turnCount: AGENT_RUN_LIMITS.safetyTurnCeiling } };
    expect(decide(capped, observe(needsTurn))).toMatchObject({ action: "stop", reason: "turn-cap-reached" });
    expect(decide(capped, { ...observe(needsTurn), delegated: true })).toMatchObject({ action: "stop", reason: "turn-cap-reached" });
    // A running repair turn keeps the action idle.
    expect(
      decide(executing, observe({ ...needsTurn, leadTask: { activeTurn: turn({ turnId: "repair-1" }) } })),
    ).toEqual({ action: "idle" });
  });

  test("completing the last stage completes the run", () => {
    const workflow = starterWorkflow("fix-failing-checks");
    let aggregate = agentRunFixture({ workflow });
    aggregate = {
      agentRun: { ...aggregate.agentRun, currentStageIndex: 2 },
      stages: [...aggregate.stages, { ...aggregate.stages[0]!, stageId: "watch-checks", status: "running" as const }],
    };
    const done = step(
      aggregate,
      observe({ actionOutcome: { status: "succeeded", result: { type: "watch-checks", outcome: "passed", checks: [] } } }),
    );
    expect(done.decision).toEqual({ action: "complete-stage", next: "finish" });
    expect(done.next.agentRun.state).toBe("completed");
  });
});

describe("run sign-off", () => {
  test("uses the check-ins recorded at start, not the saved workflow's", () => {
    const aggregate = agentRunFixture({ consent: { checkIns: "when-stuck" } });
    const buildIndex = 1;
    expect(resolveAgentRunStageSignOff(aggregate.agentRun, buildIndex)).toBe("auto");
    const everyStage = agentRunFixture({ consent: { checkIns: "every-stage" } });
    expect(resolveAgentRunStageSignOff(everyStage.agentRun, 2)).toBe("ask");
  });

  test("a stage with an external effect the user did not authorize always asks", () => {
    const workflow: Workflow = starterWorkflow("request-to-pr");
    const aggregate = agentRunFixture({
      workflow,
      consent: { checkIns: "when-stuck", authorizedEffectStageIds: ["open-draft-pr", "watch-checks"] },
    });
    const readyIndex = workflow.stages.findIndex((stage) => stage.id === "ready-for-review");
    expect(resolveAgentRunStageSignOff(aggregate.agentRun, readyIndex)).toBe("ask");
    expect(resolveAgentRunStageSignOff(aggregate.agentRun, readyIndex - 1)).toBe("auto");
  });
});


describe("usage-limit waiting", () => {
  const resetsAt = "2026-09-26T11:00:00.000Z";
  const limited = observe({ lastEndedTurn: turn({ endedAt: AGENT_RUN_NOW.toISOString(), usageLimited: {
    resetsAt, accountProfileId: "system", fingerprint: { providerId: "claude-code", model: "sonnet" },
  } }) });

  test("pauses without a nudge, stuck stage, new attempt or reset counters", () => {
    const aggregate = afterFirstTurn();
    const { decision, next } = step(aggregate, limited);
    expect(decision).toMatchObject({ action: "pause", reason: "usage-limit" });
    expect(next.agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit", turnCount: aggregate.agentRun.turnCount,
      usageLimit: { resetsAt, resumeAt: "2026-09-26T11:01:00.000Z", turnId: "turn-1" } });
    expect(next.stages).toEqual(aggregate.stages);
    expect(decide(next, limited)).toEqual({ action: "idle" });
    const headroom = { ...limited, usageLimitResume: { status: "headroom" as const } };
    const due = new Date("2026-09-26T11:01:00.000Z");
    expect(decide(next, headroom, due)).toEqual({ action: "resume" });
    const resumed = applyChange(next, applyAgentRunDecision({ aggregate: next, decision: { action: "resume" }, now: due }));
    expect(decide(resumed, limited, due)).toMatchObject({ action: "start-stage-turn", reason: "resume-after-usage-limit" });
    expect(resumed.agentRun.turnCount).toBe(aggregate.agentRun.turnCount);
  });

  test("an unreadable usage window retries after five minutes, not every minute", () => {
    const paused = step(afterFirstTurn(), limited).next;
    const due = new Date("2026-09-26T11:01:00.000Z");
    const decision = decide(paused, { ...limited, usageLimitResume: { status: "unavailable" as const } }, due);
    expect(decision).toMatchObject({ action: "pause", reason: "usage-limit",
      usageLimit: { resetsAt, resumeAt: "2026-09-26T11:06:00.000Z" } });
  });

  test("an unknown reset retries; a past reset gets a full minute; drift preserves the reservation", () => {
    const unknown = step(afterFirstTurn(), observe({ lastEndedTurn: turn({ endedAt: AGENT_RUN_NOW.toISOString(), usageLimited: {
      accountProfileId: "system", fingerprint: { providerId: "claude-code", model: "sonnet" },
    } }) })).next;
    expect(unknown.agentRun.usageLimit?.resumeAt).toBe("2026-09-26T10:05:00.000Z");
    expect(decide(unknown, { ...limited, usageLimitResume: { status: "headroom" } }, new Date("2026-09-27T00:00:00Z"))).toEqual({ action: "resume" });
    const past = step(afterFirstTurn(), observe({ lastEndedTurn: turn({ usageLimited: {
      resetsAt: "2026-09-25T00:00:00.000Z", accountProfileId: "system", fingerprint: { providerId: "claude-code", model: "sonnet" },
    } }) })).next;
    expect(past.agentRun.usageLimit?.resumeAt).toBe("2026-09-26T10:01:00.000Z");
    expect(decide(past, observe({ leadTask: { workspaceAvailable: false } }))).toEqual({ action: "idle" });
    expect(decide(past, observe({ leadTask: { identity: { ok: false, reason: "Moved" } } }))).toEqual({ action: "idle" });
  });

  test("a due reset resumes during the user's turn, and no second turn starts on the task until it ends", () => {
    const paused = step(afterFirstTurn(), limited).next;
    const due = new Date("2026-09-26T11:01:00.000Z");
    const userTurn = turn({ turnId: "user-1", startedBy: "user", startedAt: "2026-09-26T10:40:00.000Z" });
    const during = (leadTask: Partial<AgentRunObservation["leadTask"]> = {}, status: "headroom" | "exhausted" | "unavailable" = "headroom"): AgentRunObservation => ({
      ...limited, leadTask: { ...limited.leadTask, activeTurn: userTurn, ...leadTask }, userTurnIntent: "continue", usageLimitResume: { status } });

    // Before the reset the run keeps waiting, with or without the user's turn.
    expect(decide(paused, during(), new Date("2026-09-26T11:00:59.000Z"))).toEqual({ action: "idle" });
    // At the reset it resumes although the user's turn is still running, a card of that turn included.
    for (const leadTask of [{}, { pendingApprovalCount: 1 }, { pendingUserInputCount: 1 }]) {
      expect(decide(paused, during(leadTask), due)).toEqual({ action: "resume" });
    }
    const resumed = applyChange(paused, applyAgentRunDecision({ aggregate: paused, decision: { action: "resume" }, now: due }));
    expect(resumed.agentRun).toMatchObject({ state: "running", pauseReason: null, turnCount: paused.agentRun.turnCount });
    expect(resumed.stages).toEqual(paused.stages);
    // Running again, the run starts nothing while that turn runs or its card waits.
    expect(decide(resumed, during(), due)).toEqual({ action: "idle" });
    expect(decide(resumed, during({ pendingApprovalCount: 1 }), due)).toEqual({ action: "wait", reason: "awaiting-approval" });
    expect(decide(resumed, during({ pendingUserInputCount: 1 }), due)).toEqual({ action: "wait", reason: "awaiting-user-input" });
    // Once the user's turn ends, the stage continues on one turn.
    const ended = { ...limited, lastEndedTurn: { ...userTurn, endedAt: "2026-09-26T11:30:00.000Z" } };
    expect(decide(resumed, ended, new Date("2026-09-26T11:30:05.000Z"))).toMatchObject({ action: "start-stage-turn", reason: "continue-after-user" });

    // Usage still exhausted or unreadable re-arms the wait instead; a takeover still holds the run.
    expect(decide(paused, during({}, "exhausted"), due)).toMatchObject({ action: "pause", reason: "usage-limit" });
    expect(decide(paused, during({}, "unavailable"), due)).toMatchObject({ action: "pause", reason: "usage-limit",
      usageLimit: { resumeAt: "2026-09-26T11:06:00.000Z" } });
    expect(decide(paused, { ...during(), userTurnIntent: "take-over" }, due)).toMatchObject({ action: "pause", reason: "taken-over" });
  });

  test("no known reset: failed and exhausted reads retry after five minutes", () => {
    const unknownReset = (extra: Partial<AgentRunObservation> = {}) => observe({ lastEndedTurn: turn({ endedAt: AGENT_RUN_NOW.toISOString(), usageLimited: {
      accountProfileId: "system", fingerprint: { providerId: "claude-code", model: "sonnet" } } }), ...extra });
    const unreadable = step(afterFirstTurn(), unknownReset({ usageLimitResume: { status: "unavailable" } })).next;
    expect(unreadable.agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit",
      usageLimit: { resetsAt: null, resumeAt: "2026-09-26T10:05:00.000Z" } });
    // The re-read at that time resumes on usage left.
    expect(decide(unreadable, { ...unknownReset(), usageLimitResume: { status: "headroom" } }, new Date("2026-09-26T10:05:00.000Z")))
      .toEqual({ action: "resume" });
    // A missing reset always keeps a bounded recheck.
    for (const usageLimitResume of [{ status: "exhausted" as const }, { status: "headroom" as const }, undefined]) {
      const next = step(afterFirstTurn(), unknownReset(usageLimitResume ? { usageLimitResume } : {})).next;
      expect(next.agentRun.usageLimit).toMatchObject({ resetsAt: null, resumeAt: "2026-09-26T10:05:00.000Z" });
    }
    // A reset the stop reported wins over a failed read.
    expect(step(afterFirstTurn(), { ...limited, usageLimitResume: { status: "unavailable" } }).next.agentRun.usageLimit)
      .toMatchObject({ resetsAt, resumeAt: "2026-09-26T11:01:00.000Z" });
  });
});


describe("a stop closes the stage it ended on", () => {
  const stop = { action: "stop", reason: "expired", detail: "This run expired." } as const;

  test("an open stage row ends as cancelled with the stop's reason, whatever it was waiting on", () => {
    const running = afterFirstTurn();
    const cases = [
      agentRunFixture(),
      running,
      patchCurrent(running, { status: "blocked", blockReason: "agent-blocked", detail: "Which plan?" }),
      patchCurrent(running, { status: "stuck", detail: "No report." }),
      patchCurrent(running, { status: "awaiting-sign-off" }),
    ];
    for (const aggregate of cases) {
      const change = applyAgentRunDecision({ aggregate, decision: stop, now: AGENT_RUN_NOW });
      expect(change.agentRun).toMatchObject({ state: "stopped", stopReason: "expired", pauseReason: null });
      expect(change.upserts).toEqual([{ ...currentStageRecord(aggregate), status: "cancelled", blockReason: null,
        detail: "This run expired.", endedAt: AGENT_RUN_NOW.toISOString() }]);
      // The stopped run is over: no later tick reopens the stage.
      expect(decide(applyChange(aggregate, change))).toEqual({ action: "idle" });
    }
  });

  test("a stage that already ended keeps its record, and what it reported stays on a closed one", () => {
    const done = patchCurrent(afterFirstTurn(COMPLETE_REPORT), { status: "completed", endedAt: "2026-09-26T10:02:00.000Z" });
    expect(applyAgentRunDecision({ aggregate: done, decision: stop, now: AGENT_RUN_NOW }).upserts).toEqual([]);
    const reported = afterFirstTurn(COMPLETE_REPORT);
    const closed = applyAgentRunDecision({ aggregate: reported, now: AGENT_RUN_NOW,
      decision: { action: "stop", reason: "acceptance-unmet", detail: "Export button exists is not verified." } });
    expect(closed.upserts[0]).toMatchObject({ status: "cancelled", report: COMPLETE_REPORT, reportRevision: 1 });
  });

  test("the policy's own stops close the stage: a lead task that is gone, and the loop guard", () => {
    const gone = step(afterFirstTurn(), observe({ leadTask: { taskExists: false } }));
    expect(gone.next.agentRun.state).toBe("stopped");
    expect(currentStageRecord(gone.next)).toMatchObject({ status: "cancelled", endedAt: AGENT_RUN_NOW.toISOString() });
    const started = afterFirstTurn();
    const looping = { ...started, agentRun: { ...started.agentRun, turnCount: AGENT_RUN_LIMITS.safetyTurnCeiling } };
    const capped = step(looping, observe({ lastEndedTurn: turn() }));
    expect(capped.decision).toMatchObject({ action: "stop", reason: "turn-cap-reached" });
    expect(currentStageRecord(capped.next).status).toBe("cancelled");
  });
});

test("a report on the last allowed turn still completes the whole run", () => {
  const base = agentRunFixture({ maxTurns: 1 });
  const single = { ...base, agentRun: { ...base.agentRun, workflow: { ...base.agentRun.workflow, stages: [base.agentRun.workflow.stages[0]!] } } };
  const started = step(single).next;
  const reported = patchCurrent(started, { report: COMPLETE_REPORT, reportRevision: 1 });
  const done = step(reported, observe({ lastEndedTurn: turn() }));
  expect(done.next.agentRun).toMatchObject({ state: "completed", turnCount: 1, maxTurns: 1, pauseReason: null, stopReason: null });
});

test("an ended stage turn with a pending question waits without nudge or stuck, even after restart", () => {
  for (const nudged of [false, true]) {
    const aggregate = patchCurrent(agentRunFixture(), { status: "running", nudged });
    const observation = observe({ leadTask: { ...observe().leadTask, pendingUserInputCount: 1 },
      lastEndedTurn: { turnId: "question-turn", startedBy: "agentRun", startedAt: AGENT_RUN_NOW.toISOString(), endedAt: AGENT_RUN_NOW.toISOString(), interrupted: true } });
    expect(decide(aggregate, observation)).toEqual({ action: "wait", reason: "awaiting-user-input" });
    expect(applyAgentRunDecision({ aggregate, decision: decide(aggregate, observation), now: AGENT_RUN_NOW }).upserts).toEqual([]);
  }
});
