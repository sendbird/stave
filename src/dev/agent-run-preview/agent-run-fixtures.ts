import { LEGACY_DEBUGGER_STAGES } from "@/dev/fixtures/legacy-workflow-starters";
import { buildAgentRunStartInput, buildAgentRunWorkflow } from "@/lib/agent-runs/agent-run";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { createAgentRun, createStageRecord, EMPTY_STAGE_FACTS, type AgentRunStageRecord, type CompleteStageReport } from "@/lib/agent-runs/domain";
import { buildAgentRunReport } from "@/lib/agent-runs/report";

/**
 * Agent runs for the agent run preview and the render tests, one or more per
 * badge: Running (working, waiting for an event or a usage reset), Needs your
 * answer (a sign-off; a question or an approval is the turn's, so a surface
 * passes it), Paused (by the user, taken over), Halted (blocked, stuck, an
 * unknown usage reset, a wait that expired, a recovery), Completed (with a
 * pull request) and Stopped (by the user, or by Stave at its turn limit), and
 * a run of an agent with a workflow at its second stage. Times count from
 * `start`, so tests are exact and the preview looks recent.
 */
export const AGENT_RUN_ASSIGNMENT = "Fix the billing table overflow on narrow screens.";

export function buildAgentRunFixtures(start: Date) {
  const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000).toISOString();
  const created = createAgentRun({
    id: "agent-run-preview",
    input: buildAgentRunStartInput({
      workspaceId: "preview-workspace",
      taskId: "preview-task",
      agent: { name: "Implementer" },
      assignment: AGENT_RUN_ASSIGNMENT,
      doneWhen: "The table scrolls below 640px and the checks pass.",
      now: start,
    }),
    repositoryPath: "/tmp/preview-project",
    fingerprint: { providerId: "claude-code", model: "sonnet" },
    now: start,
  });
  const base = created.upserts[0]!;
  const record = (patch: Partial<AgentRunStageRecord>): AgentRunStageRecord => ({ ...base, startedAt: at(0), ...patch });
  const detail = (
    agentRun: Partial<AgentRunDetail["agentRun"]>,
    stage: Partial<AgentRunStageRecord>,
    extra: Partial<AgentRunDetail> = {},
  ): AgentRunDetail => ({
    agentRun: { ...created.agentRun, turnCount: 6, updatedAt: at(0), ...agentRun },
    stages: [record(stage)],
    events: [],
    report: null,
    usage: { turns: 6, measuredTurns: 6, inputTokens: 148_000, outputTokens: 21_400, costUsd: 1.84 },
    ...extra,
  });

  const working = detail({}, { status: "running" });
  const waiting = detail({ state: "paused", pauseReason: "usage-limit", usageLimit: {
    turnId: "turn-6", resetsAt: at(60), resumeAt: at(61), accountProfileId: "system",
    fingerprint: created.agentRun.fingerprint,
  } }, { status: "running" });
  // The usage read worked but named no reset: the run halts until the user resumes.
  const usageUnknown = detail({ state: "paused", pauseReason: "usage-limit", usageLimit: {
    turnId: "turn-6", resetsAt: null, resumeAt: null, accountProfileId: "system",
    fingerprint: created.agentRun.fingerprint,
  } }, { status: "running" });
  const eventWait = detail({ eventWait: {
    id: "wait-preview", kind: "pull_request_checks", target: "612", at: null,
    stageId: base.stageId, attempt: base.attempt, turnId: "turn-6",
    registeredAt: at(2), since: at(2), expiresAt: at(24 * 60), maxWakes: 5, wakes: 0,
    status: "waiting", waitingSince: at(3), consumedKeys: [],
  } }, { status: "running" });
  const waitExpired = detail(
    { state: "paused", pauseReason: "wait-expired", reasonDetail: "The event it waited for did not come: no PR checks by Oct 2, 9:00 AM." },
    { status: "running" },
  );
  const recovery = detail(
    { state: "paused", pauseReason: "task-identity-changed", reasonDetail: "The task's provider changed, so the run stopped before its next turn." },
    { status: "running" },
  );
  const paused = detail({ state: "paused", pauseReason: "paused-by-user", reasonDetail: "Paused by you." }, { status: "running" });
  const takenOver = detail({ state: "paused", pauseReason: "taken-over", reasonDetail: "You took over." }, { status: "running" });
  const blocked = detail(
    {},
    { status: "blocked", blockReason: "agent-blocked", detail: "Which breakpoint should the table switch at: 640px or 768px?" },
  );
  const stuck = detail({}, { status: "stuck", detail: "The tests have been pending for 20 minutes." });

  const revision = { status: "known" as const, revision: "rev-1", cleanCommit: "a".repeat(40) };
  const readyRecord: Partial<AgentRunStageRecord> = {
    status: "completed",
    endedAt: at(23),
    reportRevision: 1,
    report: {
      outcome: "complete",
      summary: "Replaced the fixed minimum width with a scroll container and added a 600px test. Typecheck and the billing tests pass.",
      decisions: [{ decision: "Scroll the table, not the page", reason: "The amount column must stay readable." }],
      evidence: [{ label: "Typecheck", kind: "check", command: "bun run typecheck", toolCallId: "call-typecheck" }],
      artifacts: [{ label: "Draft PR #612", url: "https://github.com/acme/app/pull/612" }],
      acceptanceCriteria: [
        { text: "The table scrolls below 640px", status: "met" },
        { text: "bun run typecheck passes", status: "met" },
        { text: "The invoice table has the same fix", status: "unverified" },
      ],
      reportedAt: at(23),
      turnId: "turn-3",
    },
    facts: {
      diff: { filesChanged: 7, insertions: 184, deletions: 32 },
      commands: [
        {
          command: "bun run typecheck",
          exitCode: 0,
          toolCallId: "call-typecheck",
          turnId: "turn-3",
          outcome: "succeeded",
          provenance: "stave-runner",
          sourceRevision: revision,
        },
      ],
      toolCalls: [],
      action: null,
      currentTurnId: "turn-3",
      workspaceRevision: revision,
    },
  };
  const ended = (value: AgentRunDetail, endedAt: string): AgentRunDetail => ({
    ...value,
    report: {
      ...buildAgentRunReport({
        aggregate: value,
        workspace: { branch: "fix/billing-overflow", branchPushed: true, openPullRequest: null },
        endedAt: new Date(endedAt),
      }),
      usage: value.usage,
    },
  });
  const ready = ended(detail({ state: "completed", updatedAt: at(23) }, readyRecord), at(23));
  const reviewedWorkflow = buildAgentRunWorkflow({
    agent: { name: "Supervisor", permission: "auto", reviewBeforeDone: "always" },
    now: start,
  });
  const reviewRecord: AgentRunStageRecord & { report: CompleteStageReport } = {
    ...createStageRecord({ agentRunId: ready.agentRun.id, stageId: "review", attempt: 1 }),
    status: "completed",
    startHeadSha: revision.cleanCommit,
    startedAt: at(24),
    endedAt: at(25),
    reportRevision: 1,
    report: {
      outcome: "complete",
      summary: "The layout and keyboard navigation hold on the reviewed commit.",
      reviewVerdict: "passed",
      independentReview: { delegationId: "layout-review", executionId: "layout-review-attempt-1", revision, verdict: "passed" },
      decisions: [],
      evidence: [],
      artifacts: [],
      reportedAt: at(25),
      turnId: "review-turn",
      workspaceRevision: revision,
    },
    facts: { ...EMPTY_STAGE_FACTS, workspaceRevision: revision },
  };
  const reviewed = ended({
    ...ready,
    agentRun: { ...ready.agentRun, workflow: reviewedWorkflow, currentStageIndex: 2, updatedAt: at(25) },
    stages: [
      ready.stages[0]!,
      reviewRecord,
      { ...createStageRecord({ agentRunId: ready.agentRun.id, stageId: "fix-review", attempt: 1 }), status: "skipped", endedAt: at(25) },
    ],
  }, at(25));
  const finalRevision = { status: "known" as const, revision: "rev-2", cleanCommit: "b".repeat(40) };
  const repairedAfterReview = ended({
    ...reviewed,
    agentRun: { ...reviewed.agentRun, updatedAt: at(28) },
    stages: [
      ready.stages[0]!,
      {
        ...reviewRecord,
        attempt: 2,
        report: {
          ...reviewRecord.report,
          summary: "Keyboard focus can still escape the scroll container.",
          reviewVerdict: "changes-requested",
          independentReview: { delegationId: "layout-review-2", executionId: "layout-review-attempt-2", revision, verdict: "changes-requested" },
        },
      },
      {
        ...createStageRecord({ agentRunId: ready.agentRun.id, stageId: "fix-review", attempt: 2 }),
        status: "completed",
        startedAt: at(25),
        endedAt: at(28),
        facts: { ...EMPTY_STAGE_FACTS, workspaceRevision: finalRevision },
        report: {
          outcome: "complete",
          summary: "Fixed keyboard focus after the last review.",
          decisions: [],
          evidence: [],
          artifacts: [],
          reportedAt: at(28),
          turnId: "repair-turn",
        },
      },
    ],
  }, at(28));
  const failed = detail(
    {
      state: "stopped",
      stopReason: "turn-cap-reached",
      reasonDetail: "This run took 200 turns without finishing, so Stave stopped it as a likely loop.",
      turnCount: 200,
      updatedAt: at(41),
    },
    { status: "cancelled", endedAt: at(41), detail: "The run stopped as a likely loop." },
  );
  const stopped = detail({ state: "cancelled", updatedAt: at(9) }, { status: "cancelled", endedAt: at(9) });
  const staged = createAgentRun({
    id: "agent-run-workflow-preview",
    input: buildAgentRunStartInput({
      workspaceId: "preview-workspace",
      taskId: "preview-task",
      agent: { name: "Debugger", permission: "auto", workflow: LEGACY_DEBUGGER_STAGES },
      assignment: "The export button throws on an empty invoice list.",
      now: start,
    }),
    repositoryPath: "/tmp/preview-project",
    fingerprint: { providerId: "claude-code", model: "sonnet" },
    now: start,
  });
  const reproduced: AgentRunStageRecord = {
    ...staged.upserts[0]!,
    status: "completed",
    startedAt: at(0),
    endedAt: at(3),
    reportRevision: 1,
    report: {
      outcome: "complete",
      summary: "An empty list makes the export read the first row of nothing.",
      decisions: [],
      evidence: [],
      artifacts: [],
      reportedAt: at(3),
      turnId: "turn-1",
    },
  };
  const workflow: AgentRunDetail = {
    agentRun: { ...staged.agentRun, currentStageIndex: 1, turnCount: 2, updatedAt: at(4) },
    stages: [reproduced, { ...reproduced, stageId: "cause", status: "running", startedAt: at(4), endedAt: null, report: null, reportRevision: 0 }],
    events: [],
    report: null,
    usage: { turns: 2, measuredTurns: 2, inputTokens: 41_000, outputTokens: 6_200, costUsd: 0.42 },
  };
  // The workflow's second stage asks first: the run waits for your sign-off.
  const signOff: AgentRunDetail = {
    ...workflow,
    stages: [reproduced, { ...workflow.stages[1]!, status: "awaiting-sign-off", startedAt: null }],
  };
  return {
    working,
    waiting,
    eventWait,
    usageUnknown,
    waitExpired,
    recovery,
    paused,
    takenOver,
    blocked,
    stuck,
    ready,
    reviewed,
    repairedAfterReview,
    failed: ended(failed, at(41)),
    stopped,
    workflow,
    signOff,
  };
}
