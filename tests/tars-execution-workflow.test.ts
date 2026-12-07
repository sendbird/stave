import { describe, expect, test } from "bun:test";
import {
  hasStaveVerifiedOutcome, TARS_OWNER_EXECUTION_POLICY, TARS_OWNER_RULES, TARS_REVIEW_CHECK_SCOPE, tarsExecutionAgentInstructions, tarsFinalStageRecord, tarsObservation,
  tarsRunOwner, tarsWorkflow,
} from "../electron/host-service/tars-execution";
import { TARS_OWNER_CALLABLE_AGENT_IDS, tarsOwnerAgent } from "../src/lib/tars/agents";
import { createAgentRun, createStageRecord, type AgentRunStageRecord } from "../src/lib/agent-runs/domain";
import type { AgentRunDetail } from "../src/lib/agent-runs/api";
import { skippableWorkReviewStage } from "../src/lib/agent-runs/review-finalization";
import { FIX_REVIEW_STAGE_ID, REVIEW_STAGE_ID } from "../src/lib/agents/review-before-done";
import { getBuiltinAgent } from "../src/lib/agents/starters";
import { AGENT_CONFIG_LIMITS } from "../src/lib/agents/schema";
import { WorkflowSchema, workflowTextLength, MAX_WORKFLOW_TEXT_LENGTH, WORKFLOW_LIMITS, type Workflow } from "../src/lib/workflows/schema";
import type { TarsResponsibility } from "../src/lib/tars/types";

const NOW = "2026-11-12T00:00:00.000Z";
const row = (patch: Partial<TarsResponsibility> = {}) => ({ id: "goal", model: null, agentId: null,
  acceptanceCriteria: ["Search works"], ...patch }) as unknown as TarsResponsibility;
const instructionOf = (workflow: Workflow, index: number) => {
  const stage = workflow.stages[index];
  return stage?.kind === "ai" ? stage.instruction : "";
};

describe("Tars execution workflow", () => {
  test("all stages keep short user summaries and technical evidence separate", () => {
    for (const agentId of [null, "implementer"]) {
      const workflow = tarsWorkflow(row({ agentId }), NOW);
      for (const index of [0, 2]) {
        const instruction = instructionOf(workflow, index);
        expect(instruction).toContain("at most two plain sentences");
        expect(instruction).toContain("what changed for the user and what is left");
        expect(instruction).toContain("commit ranges, commands and file lists in evidence, not the summary");
      }
      expect(instructionOf(workflow, 1)).toContain("verdict plus at most one plain sentence");
    }
  });
  test("is one Supervisor work stage followed by the conditional review and fix stages", () => {
    for (const patch of [{}, { agentId: "implementer" }, { model: "gpt-6.1-sol" }]) {
      const workflow = WorkflowSchema.parse(tarsWorkflow(row(patch), NOW));
      expect(workflow.stages.map((stage) => stage.id)).toEqual(["work", REVIEW_STAGE_ID, FIX_REVIEW_STAGE_ID]);
      expect(workflowTextLength(workflow)).toBeLessThan(MAX_WORKFLOW_TEXT_LENGTH);
      const [work, review, fix] = workflow.stages;
      expect(instructionOf(workflow, 1).length).toBeLessThanOrEqual(WORKFLOW_LIMITS.instruction);
      expect(work).toMatchObject({ kind: "ai", acceptanceCriteria: [{ text: "Search works", required: true }] });
      // Review runs only when files changed, and the fix stage only when the review asked for changes.
      expect(review).toMatchObject({ kind: "ai", agentConfigId: "reviewer", pinCommit: true, skipIfWorkUnchanged: true });
      expect(review).not.toHaveProperty("skipIfDocumentationOnly");
      expect(fix).toMatchObject({ kind: "ai", skipIfReviewPassed: true });
      expect(fix && "agentConfigId" in fix ? fix.agentConfigId : undefined).toBeUndefined();
      // The run engine recognizes the shape it may finish early.
      expect(skippableWorkReviewStage({ workflow, currentStageIndex: 0 })).toBeTruthy();
    }
  });

  test("the work stage keeps the Supervisor's do-it-yourself guidance and commits for review", () => {
    const work = instructionOf(tarsWorkflow(row(), NOW), 0);
    expect(work).toContain("Do small or tightly coupled work yourself");
    expect(work).toContain("commit only its changes, then run the final checks on that commit");
    expect(work).toContain("do not create an empty commit");
    // An agent that cannot own the run (read only) still receives the work stage from the lead.
    const assigned = tarsWorkflow(row({ agentId: "researcher" }), NOW);
    expect(assigned.stages[0]).toMatchObject({ agentConfigId: "researcher" });
    expect(instructionOf(assigned, 0)).toContain("same-workspace");
    expect(assigned.team).toBe("workers");
  });

  test("a built-in work agent owns the run: it does the work stage itself and only the review is delegated", () => {
    for (const agentId of ["implementer", "debugger", "ui-polisher"]) {
      const workflow = WorkflowSchema.parse(tarsWorkflow(row({ agentId }), NOW));
      const [work, review, fix] = workflow.stages;
      expect(work && "agentConfigId" in work ? work.agentConfigId : undefined).toBeUndefined();
      expect(workflow.team).toBe("solo");
      expect(instructionOf(workflow, 0)).toContain("yourself in this execution workspace; do not delegate the work");
      expect(instructionOf(workflow, 0)).toContain("commit only your changes, then run the final checks on that commit");
      expect(instructionOf(workflow, 0)).not.toContain("Have the assigned agent");
      expect(instructionOf(workflow, 0)).not.toContain("helper");
      expect(review).toMatchObject({ agentConfigId: "reviewer", pinCommit: true, skipIfWorkUnchanged: true });
      expect(fix && "agentConfigId" in fix ? fix.agentConfigId : undefined).toBeUndefined();
      expect(instructionOf(workflow, 2)).toContain("Fix them yourself in this task");
      expect(instructionOf(workflow, 2)).not.toContain("helper");
      expect(skippableWorkReviewStage({ workflow, currentStageIndex: 0 })).toBeTruthy();
    }
  });

  test("the lead recorded for a run decides whether it owns the work", () => {
    // New lead: it may call only read-only agents, so the named agent is the lead itself.
    expect(tarsRunOwner(row({ agentId: "implementer" }), [...TARS_OWNER_CALLABLE_AGENT_IDS])?.id).toBe("implementer");
    expect(tarsRunOwner(row({ agentId: "implementer" }), null)?.id).toBe("implementer");
    // A Supervisor lead recorded before the owner rule can call the agent and keeps delegating to it.
    expect(tarsRunOwner(row({ agentId: "implementer" }), ["implementer", "reviewer"])).toBeNull();
    const legacy = tarsWorkflow(row({ agentId: "implementer" }), NOW, false);
    expect(legacy.stages[0]).toMatchObject({ agentConfigId: "implementer" });
    expect(legacy.team).toBe("workers");
    // No agent, a read-only agent, a saved agent and agents that only lead or publish never own a run.
    for (const agentId of [null, "researcher", "reviewer", "my-saved-agent", "lead", "supervisor", "shipper"])
      expect(tarsOwnerAgent(agentId)).toBeNull();
  });

  test("an owner's instructions are its own agent's, with no advice to delegate the work", () => {
    const supervisor = getBuiltinAgent("supervisor")!.instructions;
    const owner = getBuiltinAgent("debugger")!;
    const text = tarsExecutionAgentInstructions(supervisor, row({ agentId: "debugger" }), owner);
    expect(text.startsWith("You find why something is broken and fix it at the cause.")).toBe(true);
    expect(text).toContain(TARS_OWNER_RULES);
    expect(text).toContain(TARS_OWNER_EXECUTION_POLICY);
    expect(text).toContain("The workflow's Review stage after Work is the only delegation");
    expect(text).toContain("Tell the reviewer: do not push or open pull requests");
    for (const gone of ["Delegate that stage to it", "Delegate a unit only when", "Delegate with `stave_delegate_task`", "Create isolated workspaces/tasks", "Tell every helper"])
      expect(text).not.toContain(gone);
    expect(text.length).toBeLessThanOrEqual(AGENT_CONFIG_LIMITS.instructions);
    // The Supervisor lead, for a unit no agent owns, is unchanged.
    expect(tarsExecutionAgentInstructions(supervisor, row())).toContain("Do small or tightly coupled work yourself");
    expect(tarsExecutionAgentInstructions(supervisor, row({ agentId: "researcher" }))).toContain("Delegate that stage to it");
  });

  test("names the full checks once per revision, never in the review", () => {
    const workflow = tarsWorkflow(row(), NOW);
    const [work, review, fix] = [0, 1, 2].map((index) => instructionOf(workflow, index));
    expect(work).toContain("narrowest checks that cover what changed");
    expect(work).toContain("skip only checks you ran on this revision in this reporting turn that Stave recorded");
    expect(fix).toContain("Commit your fix first, then run the full checks once on that final commit");
    expect(work).toContain("After committing, run final checks yourself in the reporting turn");
    expect(review).toContain(TARS_REVIEW_CHECK_SCOPE);
    expect(review).not.toMatch(/full (checks|suite)/);
    // The old blanket permission to rerun every script is gone.
    expect(review).not.toContain("test, lint and typecheck scripts");
    expect(review).not.toContain("provider that did not write the change");
    expect(instructionOf(tarsWorkflow(row({ model: "gpt-6.1-sol" }), NOW), 1)).not.toContain("stays on this provider and model");
  });

  test("the lead runs the Supervisor's own instructions with the Tars rules after them, within the agent limit", () => {
    const supervisor = getBuiltinAgent("supervisor")!.instructions;
    const composed = tarsExecutionAgentInstructions(supervisor, { model: null, agentId: "implementer",
      workingChanges: { kind: "snapshot", commit: "0123456789abcdef", ref: "refs/stave/x" } as never,
      attachments: { items: Array.from({ length: 8 }, (_, index) => ({ name: `attachment-${index}-with-a-long-file-name.png` })) } as never });
    expect(composed).not.toContain("Starting points:");
    expect(composed).not.toContain("visual findings go to Claude");
    expect(composed).not.toContain("open or update a draft pull request through Shipper");
    expect(composed).toContain("Do small or tightly coupled work yourself");
    expect(composed).not.toContain("these Tars rules win");
    expect(composed).toContain("a publication goal grants no publishing authority, including through another agent");
    expect(composed).toContain("Commit verified work here for review");
    expect(composed.length).toBeLessThanOrEqual(AGENT_CONFIG_LIMITS.instructions);
  });
});

describe("Tars completion over the conditional stages", () => {
  const workflow = tarsWorkflow(row(), NOW);
  const run = createAgentRun({ id: "run", input: { workspaceId: "execution", leadTaskId: "task", origin: "agent", workflow,
    assignment: "Fix search.", consent: { checkIns: "when-stuck", permissionMode: "auto", authorizedEffectStageIds: [] } },
  repositoryPath: "/tmp/repository", fingerprint: { providerId: "codex", model: "model" }, now: new Date(NOW) }).agentRun;
  const at = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
  const revision = (value: string) => ({ status: "known", revision: value }) as const;
  type Patch = Partial<Omit<AgentRunStageRecord, "report" | "facts">> & { report?: Record<string, unknown> | null; facts?: Record<string, unknown> | null };
  const record = (stageId: string, patch: Patch = {}, attempt = 1) => ({
    ...createStageRecord({ agentRunId: "run", stageId, attempt }), status: "completed", startedAt: at(1), endedAt: at(2), ...patch,
  }) as unknown as AgentRunStageRecord;
  const facts = (rev: string, extra: Record<string, unknown> = {}) => ({ currentTurnId: "turn", workspaceRevision: revision(rev), diff: null,
    commands: [], toolCalls: [], action: null, ...extra });
  const complete = (extra: Record<string, unknown> = {}) => ({ outcome: "complete", summary: "Done.", decisions: [], evidence: [], artifacts: [],
    reportedAt: at(2), turnId: "turn", ...extra });
  const checked = (rev: string, exitCode = 0) => ({
    report: complete({ evidence: [{ label: "Tests pass", kind: "check", command: "bun test tests/search.test.ts" }] }),
    facts: facts(rev, { commands: [{ command: "bun test tests/search.test.ts", exitCode, toolCallId: "call", turnId: "turn",
      outcome: exitCode === 0 ? "succeeded" : "failed", provenance: "provider-structured", sourceRevision: revision(rev) }] }),
  });
  const skipped = (stageId: string) => record(stageId, { status: "skipped", startedAt: null });
  const ended = (stages: AgentRunStageRecord[]): AgentRunDetail => ({ agentRun: { ...run, state: "completed", currentStageIndex: 2 }, stages, events: [],
    report: { outcome: "completed", acceptanceCriteria: [{ text: "Search works", required: true, status: "met" }] } } as unknown as AgentRunDetail);
  const observe = (detail: AgentRunDetail, reverifyAfter: string | null = null) =>
    tarsObservation(detail, ["Search works"], reverifyAfter, { completionGoal: "implementation" });
  const unverified = { state: "blocked", detailCode: "unverifiedCompletion" };
  const stale = { state: "blocked", detailCode: "staleVerification" };

  // An answer: Stave read the workspace after the report and found nothing changed since the stage began.
  const answer = (patch: Patch = {}) => record("work", { startHeadSha: "a".repeat(40),
    report: complete({ workspaceRevision: revision("r1") }), facts: facts("r1", { changedPaths: [] }), ...patch });
  const reviewed = (verdict: "passed" | "changes-requested", rev = "r2", patch: Patch = {}) => {
    const workspaceRevision = { ...revision(rev), cleanCommit: "a".repeat(40) };
    return record(REVIEW_STAGE_ID, {
      report: complete({
        reviewVerdict: verdict, workspaceRevision,
        independentReview: { delegationId: "delegation", executionId: "execution", revision: workspaceRevision, verdict },
      }),
      facts: facts(rev), ...patch,
    });
  };

  test("a turn-limit pause preserves its reason even when the current stage has explanatory words", () => {
    const detail = ended([record("work", { status: "running", detail: "Finishing the checks." })]);
    detail.agentRun = { ...detail.agentRun, state: "paused", pauseReason: "limit-reached", currentStageIndex: 0, turnCount: 30 };
    expect(observe(detail)).toMatchObject({ state: "waiting", detail: "Finishing the checks.", detailCode: "runPaused",
      detailParams: { reason: "limit-reached" }, runTurns: 30, runStage: "work#1" });
  });

  test("unchanged work completes from its report with the review and fix skipped", () => {
    const detail = ended([answer(), skipped(REVIEW_STAGE_ID), skipped(FIX_REVIEW_STAGE_ID)]);
    expect(tarsFinalStageRecord(detail)?.stageId).toBe("work");
    expect(observe(detail)).toMatchObject({ state: "completed", resultVerifiedRunId: "run" });
    // Changed files, or a list Stave could not read in full, still need a check or a review.
    for (const patch of [{ facts: facts("r1", { changedPaths: ["src/search.ts"] }) }, { facts: facts("r1", { changedPaths: [], changedPathsTruncated: true }) },
      { startHeadSha: null }, { facts: facts("r9", { changedPaths: [] }) }])
      expect(observe(ended([answer(patch), skipped(REVIEW_STAGE_ID), skipped(FIX_REVIEW_STAGE_ID)]))).toMatchObject(unverified);
  });

  test("a pull request endpoint is reached when the work's only run changed no files, and still waits for publication otherwise", () => {
    const pullRequest = (detail: AgentRunDetail, goal: Record<string, unknown> = {}) => tarsObservation(detail, ["Search works"], null, { completionGoal: "pullRequest", ...goal });
    const nothingChanged = ended([answer(), skipped(REVIEW_STAGE_ID), skipped(FIX_REVIEW_STAGE_ID)]);
    // Nothing changed: there is no change to publish. The run is recorded so the saved row keeps the completion.
    expect(pullRequest(nothingChanged)).toMatchObject({ state: "completed", resultVerifiedRunId: "run", unchangedRunId: "run" });
    // An earlier run of the same work may have left commits that were never published.
    expect(pullRequest(nothingChanged, { previousRunIds: ["earlier"] })).toMatchObject({ state: "resultReady", unchangedRunId: "run" });
    // Verified changes still wait for the draft pull request.
    const work = record("work", { report: complete(), facts: facts("r2", { changedPaths: ["src/search.ts"] }) });
    expect(pullRequest(ended([work, reviewed("passed"), skipped(FIX_REVIEW_STAGE_ID)]))).toMatchObject({ state: "resultReady", resultVerifiedRunId: "run", unchangedRunId: null });
    // A merge endpoint is never reached by an unchanged run.
    expect(tarsObservation(nothingChanged, ["Search works"], null, { completionGoal: "merge" }).state).toBe("resultReady");
  });

  test("a PR or merge goal Stave could not verify goes on to its draft pull request instead of waiting to be cancelled", () => {
    const work = record("work", { report: complete(), facts: facts("r2", { changedPaths: ["src/search.ts"] }) });
    // The review still has findings on the final revision and no Stave check passed.
    const detail = ended([work, reviewed("changes-requested"), skipped(FIX_REVIEW_STAGE_ID)]);
    for (const completionGoal of ["pullRequest", "merge"] as const)
      expect(tarsObservation(detail, ["Search works"], null, { completionGoal })).toEqual({ state: "resultReady", detail: null,
        resultVerifiedRunId: null, resultUnverifiedRunId: "run", unchangedRunId: null });
    // Work that ends in the workspace has no pull request to check it next: the user still decides.
    for (const completionGoal of ["implementation", "design", "confirmation", undefined] as const)
      expect(tarsObservation(detail, ["Search works"], null, { completionGoal })).toMatchObject(unverified);
    // Verified work records no unverified run, and an incomplete report still blocks a PR goal.
    expect(tarsObservation(ended([work, reviewed("passed"), skipped(FIX_REVIEW_STAGE_ID)]), ["Search works"], null, { completionGoal: "pullRequest" }))
      .toMatchObject({ state: "resultReady", resultVerifiedRunId: "run", resultUnverifiedRunId: null });
    expect(tarsObservation(detail, ["Search works", "Another criterion"], null, { completionGoal: "pullRequest" })).toMatchObject({ state: "blocked", detailCode: "incompleteReport" });
    // After a hand-back, a verification that started before it is still stale.
    expect(tarsObservation(detail, ["Search works"], at(30), { completionGoal: "pullRequest" })).toMatchObject(stale);
  });

  test("changed work skipped past its review by the user still needs a Stave check", () => {
    const work = record("work", { report: complete(), facts: facts("r2", { changedPaths: ["src/search.ts"] }) });
    expect(observe(ended([work, skipped(REVIEW_STAGE_ID), skipped(FIX_REVIEW_STAGE_ID)]))).toMatchObject(unverified);
    expect(observe(ended([record("work", { ...checked("r2") }), skipped(REVIEW_STAGE_ID), skipped(FIX_REVIEW_STAGE_ID)])).state).toBe("completed");
  });

  test("a passed review completes the work with the fix stage skipped, only on the revision it reviewed", () => {
    const work = record("work", { report: complete(), facts: facts("r2", { changedPaths: ["src/search.ts"] }) });
    const detail = ended([work, reviewed("passed"), skipped(FIX_REVIEW_STAGE_ID)]);
    expect(tarsFinalStageRecord(detail)?.stageId).toBe(REVIEW_STAGE_ID);
    expect(observe(detail).state).toBe("completed");
    // The reviewer reported a revision other than the one Stave read at the stage's end.
    expect(observe(ended([work, reviewed("passed", "r1", { facts: facts("r2") }), skipped(FIX_REVIEW_STAGE_ID)]))).toMatchObject(unverified);
    expect(observe(ended([work, reviewed("changes-requested"), skipped(FIX_REVIEW_STAGE_ID)]))).toMatchObject(unverified);
  });

  test("a check the work stage passed on the revision the review left unchanged also verifies it", () => {
    // The reviewer's own verdict was lost, but the work's check ran on the very revision the run ended on.
    const detail = ended([record("work", checked("r2")), reviewed("changes-requested"), skipped(FIX_REVIEW_STAGE_ID)]);
    expect(hasStaveVerifiedOutcome(detail, tarsFinalStageRecord(detail))).toBe(true);
    expect(observe(ended([record("work", checked("r1")), reviewed("changes-requested"), skipped(FIX_REVIEW_STAGE_ID)]))).toMatchObject(unverified);
  });

  test("after requested changes, the fix stage's own check on the final revision completes the work", () => {
    const work = record("work", checked("r2"));
    const fixed = (rev: string, exitCode = 0) => ended([work, reviewed("changes-requested"), record(FIX_REVIEW_STAGE_ID, checked(rev, exitCode))]);
    expect(tarsFinalStageRecord(fixed("r3"))?.stageId).toBe(FIX_REVIEW_STAGE_ID);
    expect(observe(fixed("r3")).state).toBe("completed");
    expect(observe(fixed("r3", 1))).toMatchObject(unverified);
    // A fix without a check rests on the agent's claim: the review saw r2, the run ended on r3.
    expect(observe(ended([work, reviewed("changes-requested"), record(FIX_REVIEW_STAGE_ID, { report: complete(), facts: facts("r3") })])))
      .toMatchObject(unverified);
  });

  test("after requested changes, a re-review that passed the fix on the final revision completes the work", () => {
    // The run returned to the Reviewer after the fix (`reReviewStageIndex`); its second, empty repair is skipped.
    const work = record("work", { report: complete(), facts: facts("r2", { changedPaths: ["src/search.ts"] }) });
    const fix = record(FIX_REVIEW_STAGE_ID, { report: complete(), facts: facts("r3", { changedPaths: ["src/search.ts"] }) });
    const reReviewed = (verdict: "passed" | "changes-requested", rev = "r3") => ({ ...reviewed(verdict, rev, { facts: facts("r3") }), attempt: 2 });
    const detail = ended([work, reviewed("changes-requested"), fix, reReviewed("passed"), { ...skipped(FIX_REVIEW_STAGE_ID), attempt: 2 }]);
    expect(tarsFinalStageRecord(detail)).toMatchObject({ stageId: REVIEW_STAGE_ID, attempt: 2 });
    expect(observe(detail).state).toBe("completed");
    // A re-review that reported an older revision than the fixed one, or still asked changes, does not verify it.
    expect(observe(ended([work, reviewed("changes-requested"), fix, reReviewed("passed", "r2"), { ...skipped(FIX_REVIEW_STAGE_ID), attempt: 2 }])))
      .toMatchObject(unverified);
    expect(observe(ended([work, reviewed("changes-requested"), fix, reReviewed("changes-requested"),
      { ...record(FIX_REVIEW_STAGE_ID, { report: complete(), facts: facts("r4") }), attempt: 2 }]))).toMatchObject(unverified);
  });

  test("a hand-back needs fresh evidence on whichever stage the run ended", () => {
    const handedBack = at(3);
    // The review's attempt started before the hand-back: its pass may predate the user's changes.
    const work = record("work", { report: complete(), facts: facts("r2", { changedPaths: ["src/search.ts"] }) });
    expect(observe(ended([work, reviewed("passed"), skipped(FIX_REVIEW_STAGE_ID)]), handedBack)).toMatchObject(stale);
    expect(observe(ended([work, reviewed("passed", "r2", { startedAt: at(4), endedAt: at(5) }), skipped(FIX_REVIEW_STAGE_ID)]), handedBack).state)
      .toBe("completed");
    // Unchanged work read after the hand-back covers anything the user changed since the stage began.
    expect(observe(ended([answer({ endedAt: at(4) }), skipped(REVIEW_STAGE_ID), skipped(FIX_REVIEW_STAGE_ID)]), handedBack).state).toBe("completed");
    expect(observe(ended([answer(), skipped(REVIEW_STAGE_ID), skipped(FIX_REVIEW_STAGE_ID)]), handedBack)).toMatchObject(stale);
    // The fix stage's check counts only from an attempt that started after it.
    const fixedAt = (startedAt: string) => ended([work, reviewed("changes-requested"),
      record(FIX_REVIEW_STAGE_ID, { ...checked("r3"), startedAt, endedAt: at(6) })]);
    expect(observe(fixedAt(at(2)), handedBack)).toMatchObject(stale);
    expect(observe(fixedAt(at(4)), handedBack).state).toBe("completed");
  });

  test("only the latest attempt of a stage counts", () => {
    const work = record("work", { report: complete(), facts: facts("r2", { changedPaths: ["src/search.ts"] }) });
    const detail = ended([work, reviewed("passed"), reviewed("changes-requested", "r2", {}), skipped(FIX_REVIEW_STAGE_ID)]
      .map((item, index) => index === 2 ? { ...item, attempt: 2 } : item));
    expect(observe(detail)).toMatchObject(unverified);
  });
});
