import { describe, expect, test } from "bun:test";
import {
  DELEGATED_TASK_DETACHED_REASON,
  DELEGATED_TASK_STOPPED_REASON,
  delegatedTaskWaitingReason,
  describeDelegationQueueHold,
  isDelegatedTaskWorking,
  isQueuedDelegatedTask,
  delegatedTaskWaitsForPerson,
  resolveDelegatedTaskControls,
  type DelegatedTaskActionResponse,
  type DelegatedTaskSummary,
} from "@/lib/runs/delegated-task";
import {
  buildDelegatedTaskExpectedIdentity,
  describeDelegatedTaskPhase,
  resolveDelegatedTaskActionError,
  selectDelegatedTaskBlockedKinds,
  sortDelegatedTaskRows,
} from "@/lib/runs/delegated-task-view";

function buildChild(
  overrides: Partial<DelegatedTaskSummary> = {},
): DelegatedTaskSummary {
  return {
    runId: "child-task:task-parent:review",
    stepId: "child-task:task-parent:review:turn",
    parentTaskId: "task-parent",
    delegationKey: "review",
    delegatedTaskId: "task-child",
    delegatedWorkspaceId: "workspace-child",
    delegatedTurnId: null,
    providerId: "claude-code",
    lifecycle: "detached",
    phase: "running",
    reason: null,
    attempt: 0,
    createdAt: "2026-08-10T00:00:00.000Z",
    updatedAt: "2026-08-10T00:00:01.000Z",
    completedAt: null,
    ...overrides,
  };
}

describe("describeDelegatedTaskPhase", () => {
  test("names every live and terminal phase", () => {
    expect(describeDelegatedTaskPhase(buildChild({ phase: "pending" }))).toEqual({
      label: "Queued",
      tone: "waiting",
      blocked: false,
    });
    expect(describeDelegatedTaskPhase(buildChild({ phase: "running" }))).toEqual({
      label: "Working",
      tone: "active",
      blocked: false,
    });
    expect(describeDelegatedTaskPhase(buildChild({ phase: "waiting" }))).toEqual({
      label: "Waiting",
      tone: "waiting",
      blocked: false,
    });
    expect(describeDelegatedTaskPhase(buildChild({ phase: "completed" }))).toEqual({
      label: "Done",
      tone: "done",
      blocked: false,
    });
    expect(describeDelegatedTaskPhase(buildChild({ phase: "failed" }))).toEqual({
      label: "Failed",
      tone: "failed",
      blocked: false,
    });
    expect(
      describeDelegatedTaskPhase(buildChild({ phase: "interrupted" })),
    ).toEqual({ label: "Interrupted", tone: "failed", blocked: false });
  });

  test("a detached helper whose turn ended reads as finished, not as waiting", () => {
    expect(describeDelegatedTaskPhase(buildChild({ phase: "waiting", turnEndedAt: "2026-08-10T00:00:01.000Z" })))
      .toEqual({ label: "Finished, open for follow-up", tone: "done", blocked: false });
  });

  test("a queued helper reads as queued, holds no slot's worth of controls, and its reason says what it waits for", () => {
    const queued = buildChild({ phase: "pending", lifecycle: "one-turn", reason: describeDelegationQueueHold({ kind: "helper-slot" }) });
    expect(describeDelegatedTaskPhase(queued)).toEqual({ label: "Queued", tone: "waiting", blocked: false });
    expect(isQueuedDelegatedTask(queued)).toBe(true);
    expect(isDelegatedTaskWorking(queued)).toBe(true);
    expect(resolveDelegatedTaskControls(queued)).toMatchObject({ canStop: true, canFollowUp: false, canRetry: false });
    const now = new Date("2026-08-10T09:00:00");
    expect(describeDelegationQueueHold({ kind: "usage-limit", resetsAt: new Date("2026-08-10T14:00:00").toISOString() }, now))
      .toMatch(/^Queued: the provider limit resets at 0?2:00\sPM\.$|^Queued: the provider limit resets at 14:00\.$/);
    expect(describeDelegationQueueHold({ kind: "usage-limit", resetsAt: new Date("2026-08-12T14:00:00").toISOString() }, now)).toContain("Aug 12");
    expect(describeDelegationQueueHold({ kind: "usage-limit", resetsAt: null }, now)).toBe("Queued: waiting for the provider limit to reset.");
    expect(describeDelegationQueueHold({ kind: "run-paused" })).toBe("Queued: waiting for the paused run to resume.");
    expect(describeDelegationQueueHold({ kind: "turn-in-progress" })).toBe("Queued: waiting for the turn in progress to end.");
  });

  test("a waiting supervised helper takes a follow-up whether it waits for a person or for a usage reset", () => {
    const waiting = buildChild({ phase: "waiting", lifecycle: "supervised", agentRunId: "run-child" });
    expect(resolveDelegatedTaskControls(waiting).canFollowUp).toBe(true);
    expect(resolveDelegatedTaskControls({ ...waiting, waitsForPerson: true }).canFollowUp).toBe(true);
    expect(resolveDelegatedTaskControls({ ...waiting, phase: "running" }).canFollowUp).toBe(false);
  });

  test("reads a detached delegation apart from a stopped one", () => {
    const detached = describeDelegatedTaskPhase(
      buildChild({ phase: "cancelled", reason: DELEGATED_TASK_DETACHED_REASON }),
    );
    const stopped = describeDelegatedTaskPhase(
      buildChild({ phase: "cancelled", reason: DELEGATED_TASK_STOPPED_REASON }),
    );

    expect(detached).toEqual({ label: "Detached", tone: "released", blocked: false });
    expect(stopped).toEqual({ label: "Stopped", tone: "failed", blocked: false });
    expect(detached.label).not.toBe(stopped.label);
    expect(detached.tone).not.toBe(stopped.tone);
  });

  test("treats a cancelled delegation without a reason as a stop", () => {
    expect(
      describeDelegatedTaskPhase(buildChild({ phase: "cancelled", reason: null })),
    ).toEqual({ label: "Stopped", tone: "failed", blocked: false });
  });

  test("a blocked child reads as needing a person, not as running", () => {
    expect(
      describeDelegatedTaskPhase(buildChild({ phase: "running" }), "approval"),
    ).toEqual({ label: "Needs approval", tone: "waiting", blocked: true });
    expect(
      describeDelegatedTaskPhase(buildChild({ phase: "running" }), "user-input"),
    ).toEqual({ label: "Needs answer", tone: "waiting", blocked: true });
  });

  test("a settled delegation is never reported as blocked", () => {
    // A leftover request on a finished child is history, so the terminal phase
    // still wins and the row keeps reading as completed.
    expect(
      describeDelegatedTaskPhase(buildChild({ phase: "completed" }), "approval"),
    ).toEqual({ label: "Done", tone: "done", blocked: false });
  });
});

describe("selectDelegatedTaskBlockedKinds", () => {
  const child = buildChild();

  function buildNotification(overrides: Record<string, unknown> = {}) {
    return {
      kind: "task.approval_requested",
      taskId: "task-child",
      resolvedAt: null,
      ...overrides,
    };
  }

  test("a saved Agent's run waiting for a person needs you; a usage reset or a parked detached child does not", () => {
    const supervised = buildChild({ lifecycle: "supervised", agentRunId: "run-child", phase: "waiting", reason: "Choose a storage policy", waitsForPerson: true });
    expect(selectDelegatedTaskBlockedKinds({ children: [supervised], notifications: [] })).toEqual({ review: "agent-run" });
    expect(describeDelegatedTaskPhase(supervised, "agent-run")).toEqual({ label: "Needs you", tone: "waiting", blocked: true });
    // An open question outranks the run's own waiting state.
    expect(selectDelegatedTaskBlockedKinds({ children: [supervised],
      notifications: [buildNotification({ kind: "task.user_input_requested" })] })).toEqual({ review: "user-input" });
    const { waitsForPerson: _person, ...usageReset } = supervised;
    expect(selectDelegatedTaskBlockedKinds({ children: [usageReset], notifications: [] })).toEqual({});
    expect(selectDelegatedTaskBlockedKinds({ children: [buildChild({ phase: "waiting" })], notifications: [] })).toEqual({});
  });

  test("a supervised child's waiting receipt says whether it waits for a person or a usage reset", () => {
    const step = { executionId: "exec-1", status: "waiting" as const };
    const receipt = (code: string, message: string) => ({ id: code, runId: "run", stepId: "step", type: "waiting" as const, executionId: "exec-1",
      idempotencyKey: code, createdAt: "2026-08-10T00:00:00.000Z", detail: { code, message } });
    const person = [receipt("child-agent-run-waiting", "Choose a storage policy")];
    const reset = [...person, receipt("child-agent-run-usage-reset", "Waiting for the usage reset at 3:00 PM.")];
    expect(delegatedTaskWaitsForPerson(person as never, step)).toBe(true);
    expect(delegatedTaskWaitsForPerson(reset as never, step)).toBe(false);
    expect(delegatedTaskWaitingReason(reset as never, step)).toBe("Waiting for the usage reset at 3:00 PM.");
    expect(delegatedTaskWaitsForPerson(person as never, { ...step, status: "running" })).toBe(false);
  });

  test("maps an open request onto the delegation that raised it", () => {
    expect(
      selectDelegatedTaskBlockedKinds({
        children: [child],
        notifications: [buildNotification()],
      }),
    ).toEqual({ review: "approval" });
  });

  test("prefers an unanswered question over an unanswered approval", () => {
    expect(
      selectDelegatedTaskBlockedKinds({
        children: [child],
        notifications: [
          buildNotification(),
          buildNotification({ kind: "task.user_input_requested" }),
          buildNotification(),
        ],
      }),
    ).toEqual({ review: "user-input" });
  });

  test("ignores resolved requests, other tasks, and unrelated kinds", () => {
    expect(
      selectDelegatedTaskBlockedKinds({
        children: [child],
        notifications: [
          buildNotification({ resolvedAt: "2026-08-10T00:00:02.000Z" }),
          buildNotification({ taskId: "task-other" }),
          buildNotification({ kind: "task.turn_completed" }),
          buildNotification({ taskId: null }),
        ],
      }),
    ).toEqual({});
  });

  test("a settled delegation cannot be blocked", () => {
    expect(
      selectDelegatedTaskBlockedKinds({
        children: [buildChild({ phase: "completed" })],
        notifications: [buildNotification()],
      }),
    ).toEqual({});
  });
});

describe("resolveDelegatedTaskControls matrix", () => {
  test("offers follow-up only on a detached child that is waiting", () => {
    expect(
      resolveDelegatedTaskControls(
        buildChild({ lifecycle: "detached", phase: "waiting" }),
      ),
    ).toEqual({
      canFollowUp: true,
      canStop: true,
      canDetach: true,
      canRetry: false,
    });
    expect(
      resolveDelegatedTaskControls(
        buildChild({ lifecycle: "one-turn", phase: "waiting" }),
      ).canFollowUp,
    ).toBe(false);
  });

  test("offers stop and detach while the child is live", () => {
    for (const phase of ["pending", "running", "waiting"] as const) {
      const controls = resolveDelegatedTaskControls(buildChild({ phase }));
      expect(controls.canStop).toBe(true);
      expect(controls.canDetach).toBe(true);
      expect(controls.canRetry).toBe(false);
    }
  });

  test("offers retry only on an unfinished ending with attempts left", () => {
    expect(
      resolveDelegatedTaskControls(buildChild({ phase: "failed", attempt: 0 }))
        .canRetry,
    ).toBe(true);
    expect(
      resolveDelegatedTaskControls(buildChild({ phase: "interrupted", attempt: 2 }))
        .canRetry,
    ).toBe(true);
    expect(
      resolveDelegatedTaskControls(buildChild({ phase: "failed", attempt: 3 }))
        .canRetry,
    ).toBe(false);
    expect(
      resolveDelegatedTaskControls(buildChild({ phase: "completed" })).canRetry,
    ).toBe(false);
    expect(
      resolveDelegatedTaskControls(
        buildChild({ phase: "cancelled", reason: DELEGATED_TASK_DETACHED_REASON }),
      ).canRetry,
    ).toBe(false);
  });

  test("offers nothing but Open on a completed child", () => {
    expect(
      resolveDelegatedTaskControls(buildChild({ phase: "completed" })),
    ).toEqual({
      canFollowUp: false,
      canStop: false,
      canDetach: false,
      canRetry: false,
    });
  });
});

describe("buildDelegatedTaskExpectedIdentity", () => {
  test("carries the identity the row was rendered against", () => {
    expect(
      buildDelegatedTaskExpectedIdentity(
        buildChild({ phase: "waiting", attempt: 1 }),
      ),
    ).toEqual({
      delegatedTaskId: "task-child",
      delegatedWorkspaceId: "workspace-child",
      attempt: 1,
      phase: "waiting",
    });
  });
});

describe("resolveDelegatedTaskActionError", () => {
  function buildResponse(
    overrides: Partial<DelegatedTaskActionResponse> = {},
  ): DelegatedTaskActionResponse {
    return {
      accepted: true,
      duplicate: false,
      reason: null,
      message: null,
      child: null,
      ...overrides,
    };
  }

  test("reports no error for an accepted action", () => {
    expect(resolveDelegatedTaskActionError(buildResponse())).toBeNull();
  });

  test("surfaces the refusal sentence as-is", () => {
    expect(
      resolveDelegatedTaskActionError(
        buildResponse({
          accepted: false,
          reason: "stale-identity",
          message: "The child was retried after this control was shown.",
        }),
      ),
    ).toBe("The child was retried after this control was shown.");
  });

  test("falls back to the reason's sentence when no message is carried", () => {
    expect(
      resolveDelegatedTaskActionError(
        buildResponse({ accepted: false, reason: "already-active" }),
      ),
    ).toBe("This child is already running.");
  });

  test("never lets a refusal pass silently", () => {
    expect(
      resolveDelegatedTaskActionError(buildResponse({ accepted: false })),
    ).toBeTruthy();
  });
});

describe("sortDelegatedTaskRows", () => {
  test("puts the most recently moved delegation first without mutating input", () => {
    const rows = [
      buildChild({
        delegationKey: "older",
        updatedAt: "2026-08-10T00:00:01.000Z",
      }),
      buildChild({
        delegationKey: "newer",
        updatedAt: "2026-08-10T00:00:09.000Z",
      }),
    ];
    const sorted = sortDelegatedTaskRows(rows);

    expect(sorted.map((row) => row.delegationKey)).toEqual(["newer", "older"]);
    expect(rows.map((row) => row.delegationKey)).toEqual(["older", "newer"]);
  });
});
