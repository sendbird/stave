import { TaskControlGate } from "../electron/host-service/task-control-gate";
import { TarsOwnershipLostError, TarsRunHeldError } from "../electron/host-service/tars-ownership";
import { AGENT_RUN_REPLY_LANGUAGE_REMINDER } from "../src/lib/supervision/reply-language";
import { resolveScriptsForWorkspace } from "../electron/main/workspace-scripts/config-loader";
import { workspaceScriptDefinitionHash } from "../electron/host-service/supervision/workspace-script-definition";
import { currentProviderAccountId, withProviderAccountScope } from "../electron/provider-accounts/runtime-scope";
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { AgentRunListArgsSchema, AgentRunStartArgsSchema } from "../electron/main/ipc/agent-run-schemas";
import { rememberAdaptiveCatalog, rememberAdaptiveQuota } from "../electron/providers/adaptive-observations";
import type { AgentRunReplyComposer } from "../src/lib/agent-runs/adaptive-route";
import { emptyRateLimitsSnapshot } from "../src/lib/providers/account-usage-block";
import {
  createAgentRunRuntime,
  invokeAgentRunRuntime,
  type AgentRunRuntimeDependencies,
  type AgentRunTurnRow,
} from "../electron/host-service/supervision/agent-run-runtime";
import type { TaskSupervisionSnapshot } from "../electron/host-service/local-mcp-runtime";
import { AgentRunStore } from "../electron/persistence/agent-run-store";
import type { AgentRunStageGrant } from "../electron/providers/agent-run-grants";
import type { AgentRunChangedEvent } from "../src/lib/agent-runs/api";
import { AGENT_RUN_CONTEXT_SOURCE_ID } from "../src/lib/agent-runs/briefing";
import {
  AGENT_RUN_LIMITS,
  createAgentRun,
  currentStageRecord,
  EMPTY_STAGE_FACTS,
  AgentRunCommandError,
  type AgentRunStartInput,
  type StageFacts,
} from "../src/lib/agent-runs/domain";
import { classifyStageEvidence } from "../src/lib/agent-runs/evidence";
import type { ActionOutcome } from "../src/lib/agent-runs/policy";
import { computeAgentRunMetrics } from "../src/lib/agent-runs/report";
import { WorkflowSchema, type Workflow, type WorkflowStage } from "../src/lib/workflows/schema";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { readReviewBaseline, readWorkspaceRevision } from "../electron/host-service/supervision/workspace-revision";
import { collectStageFacts, readHeadSha } from "../electron/host-service/supervision/stage-facts";
import { observeWorkspaceScript } from "../electron/host-service/supervision/workspace-script-verification";
import { createAgentRunActionExecutor, type AgentRunScmPort } from "../electron/host-service/supervision/agent-run-actions";
import { runCommandArgs } from "../electron/main/utils/command";
import { createAgentRunRouter } from "../electron/host-service/supervision/agent-run-route-host";
import { createTurnAdmission } from "../electron/host-service/turn-admission";
import type { AgentConfig } from "../src/lib/agents/schema";
import { buildAgentRunStartInput, buildAgentRunWorkflow } from "../src/lib/agent-runs/agent-run";
import { agentRunWorkQueueLane } from "../src/lib/agent-runs/lanes";
import { resolveTurnPolicy } from "../src/lib/policy/turn-policy";
import { buildStarterProfile, DEFAULT_AUTO_ROUTING_PROFILE_ID } from "../src/lib/providers/auto-routing-profile";
import { AgentRouteSettingsSchema, routeAgentRunTurn } from "../src/lib/routing/agent-run-route";
import type { PromptDraftRuntimeOverrides } from "../src/types/chat";
import type { AgentRunRouteSelection } from "../src/lib/agent-runs/route-observation";
import { buildAgentRunTurnDividers } from "../src/lib/agent-runs/agent-run-view";
import { countRunEvents } from "../src/lib/agent-runs/insights";
import type { WorkspaceRevision } from "../src/lib/agent-runs/verification-contract";
import { describeAgentRunNotification } from "../src/lib/agent-runs/notifications";
import { describeDoneWhen } from "../src/lib/agent-runs/agent-run-status";
import { createConstrainedHostRouter } from "../electron/host-service/supervision/constrained-route-host";
import { getBuiltinAgent } from "../src/lib/agents/starters";
import type { AgentAssignment } from "../src/lib/agents/assign";
import { freezeAdaptivePolicy } from "../electron/host-service/supervision/adaptive-policy";
import { createRoutingHostHarness } from "./fixtures/agent-run-routing-host";
import { buildAgentRouteSettings } from "../src/store/agent-route-settings-sync";
import { defaultSettings } from "../src/store/app-settings";

import { describeTarsModelSelection } from "../src/lib/tars/model-selection";

const START = "2026-09-26T10:00:00.000Z";

function workflow(stages: WorkflowStage[], overrides: Partial<Workflow> = {}): Workflow {
  return WorkflowSchema.parse({
    version: 1,
    id: "workflow_runtime",
    name: "Runtime workflow",
    purpose: "Carry the assignment to a verified change.",
    checkIns: "when-stuck",
    team: "solo",
    stages,
    createdAt: START,
    updatedAt: START,
    ...overrides,
  });
}

const DRAFT: WorkflowStage = {
  id: "draft",
  title: "Draft",
  kind: "ai",
  instruction: "Draft the change.",
  doneWhen: "The change is drafted.",
};
const POLISH: WorkflowStage = {
  id: "polish",
  title: "Polish",
  kind: "ai",
  instruction: "Polish the change.",
  doneWhen: "The change is polished.",
};
const OPEN_PR: WorkflowStage = {
  id: "open-pr",
  title: "Open draft PR",
  kind: "action",
  action: { type: "open-draft-pr" },
};

function startInput(overrides: Partial<AgentRunStartInput> = {}): AgentRunStartInput {
  return {
    workspaceId: "ws-1",
    leadTaskId: "task-1",
    workflow: workflow([DRAFT, POLISH]),
    assignment: "Add CSV export to the billing page.",
    consent: { checkIns: "when-stuck", permissionMode: "guided", authorizedEffectStageIds: [] },
    ...overrides,
  };
}

const COMPLETE = {
  summary: "Drafted the export.",
  decisions: [{ decision: "Reuse the table model", reason: "It already has the rows." }],
  evidence: [{ label: "Tests pass", kind: "check" as const, command: "bun test" }],
  artifacts: [],
};

function createHarness(options: {
  store?: AgentRunStore;
  /** The turns table, shared with a harness that ran before a restart. */
  turns?: AgentRunTurnRow[];
  /** Prefix of the ids this harness gives its turns. */
  turnPrefix?: string;
  hangTurnStarts?: boolean;
  performAction?: AgentRunRuntimeDependencies["performAction"];
  updatePullRequestBody?: AgentRunRuntimeDependencies["updatePullRequestBody"];
  userPermissionOptions?: AgentRunRuntimeDependencies["userPermissionOptions"];
  workspacePath?: string;
  /** More dependencies, such as an agent run's router. */
  extra?: Partial<AgentRunRuntimeDependencies>;
} = {}) {
  const store = options.store ?? new AgentRunStore(new Database(":memory:"));
  const turnPrefix = options.turnPrefix ?? "turn";
  /** Closes and notifications, in the order they happened. */
  const log: string[] = [];
  /** The newest event kind at each announcement. */
  const announcedKinds: string[] = [];
  let clock = new Date(START);
  let snapshot: TaskSupervisionSnapshot = {
    workspaceId: "ws-1",
    taskId: "task-1",
    repositoryPath: "/tmp/repo",
    exists: true,
    archived: false,
    providerId: "claude-code",
    model: "sonnet",
    activeTurnId: null,
    pendingApprovalCount: 0,
    pendingUserInputCount: 0,
  };
  const turns: AgentRunTurnRow[] = options.turns ?? [];
  const grants = new Map<string, AgentRunStageGrant>();
  const runCalls: Array<Parameters<AgentRunRuntimeDependencies["runSupervisedTurn"]>[0]> = [];
  const factCalls: Array<Parameters<AgentRunRuntimeDependencies["collectStageFacts"]>[0]> = [];
  const notificationKeys: string[] = [];
  const notifications: string[] = [];
  const changes: AgentRunChangedEvent[] = [];
  const closedTurns: string[] = [];
  let reportingAvailable = true;
  let runError: Error | null = null;
  let activeDelegated = 0;
  let facts: StageFacts = EMPTY_STAGE_FACTS;
  let turnCounter = 0;

  const advance = (ms = 1_000) => {
    clock = new Date(clock.getTime() + ms);
  };

  const runtime = createAgentRunRuntime({
    store,
    getTaskSupervisionSnapshot: async () => snapshot,
    listRecentTurns: () => turns.slice(0, 20),
    runSupervisedTurn: async (args) => {
      runCalls.push(args);
      if (options.hangTurnStarts) return await new Promise<never>(() => {});
      if (runError) throw runError;
      args.beforePromptPersist?.();
      turnCounter += 1;
      const turnId = `${turnPrefix}-${turnCounter}`;
      advance();
      turns.unshift({ id: turnId, createdAt: clock.toISOString(), completedAt: null });
      // What the provider runtime does: a grant for this turn's stage attempt.
      if (args.agentRunStage) {
        grants.set(`key-${turnId}`, { ...args.agentRunStage, turnId, taskId: args.taskId });
      }
      return { turnId };
    },
    completeInterruptedTurn: (turnId) => {
      closedTurns.push(turnId);
      log.push(`close:${turnId}`);
      const row = turns.find((candidate) => candidate.id === turnId);
      if (!row) return true;
      if (row.completedAt) return false;
      row.completedAt = clock.toISOString();
      return true;
    },
    countActiveDelegatedTasks: () => activeDelegated,
    isReportingAvailable: async () => reportingAvailable,
    resolveAgentRunGrant: (key) => grants.get(key) ?? null,
    resolveWorkspacePath: async () => options.workspacePath ?? "/tmp/repo-ws",
    ...(options.workspacePath ? { readWorkspaceRevision, readReviewBaseline } : {}),
    readHeadSha: async () => "abc1234",
    collectStageFacts: async (args) => {
      factCalls.push(args);
      return facts;
    },
    readWorkspaceState: async () => ({
      branch: "feature/csv",
      branchPushed: true,
      openPullRequest: { url: "https://github.com/acme/app/pull/7", number: 7, isDraft: true },
    }),
    ...(options.performAction ? { performAction: options.performAction } : {}),
    ...(options.updatePullRequestBody ? { updatePullRequestBody: options.updatePullRequestBody } : {}),
    ...(options.userPermissionOptions ? { userPermissionOptions: options.userPermissionOptions } : {}),
    notifyAgentRunProblem: ({ agentRun, detail, dedupeKey }) => {
      notificationKeys.push(dedupeKey);
      notifications.push(detail);
      log.push(`notify:${agentRun.leadTaskId}`);
    },
    emitChanged: (event) => {
      changes.push(event);
      announcedKinds.push(store.listRecentEvents(event.agentRunId, 1).at(-1)?.kind ?? "none");
    },
    now: () => clock,
    setInterval: (() => 0) as unknown as typeof globalThis.setInterval,
    clearInterval: () => {},
    ...options.extra,
  });

  return {
    store,
    grants,
    runtime,
    runCalls,
    factCalls,
    notificationKeys, notifications,
    changes,
    closedTurns,
    log,
    announcedKinds,
    turns,
    advance,
    setSnapshot: (patch: Partial<TaskSupervisionSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
    },
    setReporting: (available: boolean) => {
      reportingAvailable = available;
    },
    setRunError: (error: Error | null) => {
      runError = error;
    },
    setActiveDelegated: (count: number) => {
      activeDelegated = count;
    },
    setFacts: (next: StageFacts) => {
      facts = next;
    },
    /** A turn the user started from the composer. */
    userTurn: (id: string) => {
      advance();
      turns.unshift({ id, createdAt: clock.toISOString(), completedAt: null });
    },
    /** Ends a turn; `receipt` is how the provider runtime saw it end. */
    endTurn: (id: string, receipt?: AgentRunTurnRow["terminalReceipt"]) => {
      advance();
      const row = turns.find((candidate) => candidate.id === id)!;
      row.completedAt = clock.toISOString();
      if (receipt !== undefined) row.terminalReceipt = receipt;
      grants.delete(`key-${id}`);
    },
    tick: () => runtime.requestTick(),
    aggregate: (agentRunId: string) => store.getAggregate(agentRunId)!,
    current: (agentRunId: string) => currentStageRecord(store.getAggregate(agentRunId)!),
  };
}

async function startedAgentRun(
  harness: ReturnType<typeof createHarness>,
  input: AgentRunStartInput = startInput(),
) {
  const detail = await harness.runtime.startAgentRun(input);
  await harness.tick();
  return detail.agentRun.id;
}

test("daily usage refuses new Runs, pauses at the next stage boundary and resumes after a limit change", async () => {
  let limited = true;
  const reason = "Daily limit reached. Change it in Settings > Providers, then resume.";
  const harness = createHarness({ extra: { dailyUsageLimit: () => limited ? reason : null } });
  await expect(harness.runtime.startAgentRun(startInput())).rejects.toThrow(reason);
  expect(harness.store.listActiveAgentRuns()).toHaveLength(0);
  expect(harness.runCalls).toHaveLength(0);
  limited = false;
  const id = await startedAgentRun(harness);
  expect(harness.runCalls).toHaveLength(1);
  limited = true;
  // Spending in this turn does not interrupt it or start another one.
  await harness.tick();
  expect(harness.aggregate(id).agentRun.state).toBe("running");
  expect(harness.runCalls).toHaveLength(1);
  await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  harness.endTurn("turn-1");
  await harness.tick();
  expect(harness.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit", dailyUsageLimit: true, reasonDetail: reason, turnCount: 1 });
  expect(harness.aggregate(id).agentRun.usageLimit).toBeUndefined();
  expect(harness.runCalls).toHaveLength(1);
  const restored = createHarness({ store: harness.store, turns: harness.turns, extra: { dailyUsageLimit: () => limited ? reason : null } });
  await restored.tick();
  expect(restored.aggregate(id).agentRun.state).toBe("paused");
  expect(restored.runCalls).toHaveLength(0);
  limited = false;
  await restored.tick();
  expect(restored.aggregate(id).agentRun.state).toBe("running");
  expect(restored.aggregate(id).agentRun.dailyUsageLimit).toBeUndefined();
  expect(restored.runCalls).toHaveLength(1);
  await restored.runtime.pause({ agentRunId: id });
  await restored.tick();
  expect(restored.aggregate(id).agentRun.pauseReason).toBe("paused-by-user");
  expect(restored.runCalls).toHaveLength(1);
});

test("a report that paraphrases a required criterion is refused in the turn instead of halting the run", async () => {
  // A Tars Work stage reported every criterion met but rewrote each text with its evidence, so none matched and the run halted.
  const readable = "Tars text keeps a readable size and hierarchy without clipping.";
  const focus = "The composer focus ring is not clipped.";
  const h = createHarness();
  const id = await startedAgentRun(h, startInput({ workflow: workflow([{ ...DRAFT, acceptanceCriteria: [{ text: readable }, { text: focus }] }, POLISH]) }));
  const paraphrased = { ...COMPLETE, acceptanceCriteria: [
    { text: "Readable size: AUI tokens, wide/narrow regressions pass.", status: "met" as const },
    { text: focus, status: "met" as const },
  ] };
  const refusal = h.runtime.reportStage({ agentRunKey: "key-turn-1", report: paraphrased });
  await expect(refusal).rejects.toThrow(JSON.stringify(readable));
  await expect(h.runtime.reportStage({ agentRunKey: "key-turn-1", report: paraphrased })).rejects.not.toThrow(JSON.stringify(focus));
  expect(h.current(id).report).toBeNull();
  // The tool error reaches the model, which restates the criterion verbatim in the same turn.
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { ...paraphrased, acceptanceCriteria: [{ text: readable, status: "met" }, { text: focus, status: "met" }] } });
  h.endTurn("turn-1");
  await h.tick();
  expect(h.aggregate(id).agentRun.state).toBe("running");
  expect(h.current(id).stageId).toBe("polish");
});

test("an honest unverified criterion is recorded, does not halt the stage, and stays visible as not verified", async () => {
  const readable = "Tars text keeps a readable size and hierarchy without clipping.";
  const h = createHarness();
  const id = await startedAgentRun(h, startInput({ workflow: workflow([{ ...DRAFT, acceptanceCriteria: [{ text: readable }] }, POLISH]) }));
  const receipt = await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { ...COMPLETE, acceptanceCriteria: [{ text: readable, status: "unverified" }] } });
  // The agent is told at once that the criterion is recorded as not verified and must be named to the user.
  expect(receipt.note).toContain(`Reported unverified: ${JSON.stringify([readable])}. This does not hold the stage.`);
  h.endTurn("turn-1");
  await h.tick();
  expect(h.aggregate(id).agentRun.state).toBe("running");
  expect(h.current(id)).toMatchObject({ stageId: "polish", status: "running" });
  // The next stage's prompt carries it with its status, and the run's Done when reads "Not verified".
  expect(h.runCalls.at(-1)!.prompt).toContain(`- [unverified] ${readable}`);
  expect(describeDoneWhen(await h.runtime.get({ agentRunId: id }))).toContainEqual({ text: readable, status: "unverified", label: "Not verified" });
});

test("a criterion reported unmet still halts with what the report said", async () => {
  const readable = "Tars text keeps a readable size and hierarchy without clipping.";
  const h = createHarness();
  const id = await startedAgentRun(h, startInput({ workflow: workflow([{ ...DRAFT, acceptanceCriteria: [{ text: readable }] }, POLISH]) }));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { ...COMPLETE, acceptanceCriteria: [{ text: readable, status: "unmet" }] } });
  h.endTurn("turn-1");
  await h.tick();
  expect(h.current(id)).toMatchObject({ stageId: "draft", status: "blocked", blockReason: "acceptance-unmet", detail: `The stage report marked this criterion unmet: ${readable}` });
});

test.each(["valid", "changed-after-report", "changed-before-report", "missing-delegation", "different-verdict"] as const)("independent review completion binds its receipt and skip to the completed review (%s)", async (variant) => {
  let revision = "reviewed";
  const reviewedCommit = "a".repeat(40);
  const workspaceRevision = () => ({ status: "known" as const, revision, cleanCommit: revision === "reviewed" ? reviewedCommit : "b".repeat(40) });
  const extra = {
    readWorkspaceRevision: async () => workspaceRevision(),
    readIndependentReview: () => variant === "missing-delegation" ? undefined : ({
      delegationId: "delegation-1",
      executionId: "execution-1",
      revision: { status: "known" as const, revision: "reviewed", cleanCommit: reviewedCommit },
      verdict: variant === "different-verdict" ? "changes-requested" as const : "passed" as const,
    }),
  };
  const h = createHarness({ extra });
  const workflow = buildAgentRunWorkflow({ agent: { name: "Writer", permission: "auto", reviewBeforeDone: "always" }, now: new Date(START) });
  const id = await startedAgentRun(h, startInput({ workflow }));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  h.endTurn("turn-1");
  await h.tick();
  expect(h.current(id).stageId).toBe("review");
  expect(h.runCalls[1]!.prompt).toContain('agentConfigId: "reviewer"');
  if (variant === "changed-before-report") revision = "changed-before-report";
  const receipt = await h.runtime.reportStage({ agentRunKey: "key-turn-2", report: { ...COMPLETE, reviewVerdict: "passed" } });
  const proven = variant === "valid" || variant === "changed-after-report";
  expect(h.current(id).report).toMatchObject({ workspaceRevision: workspaceRevision() });
  if (variant === "changed-after-report") revision = "changed-after-report";
  h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: workspaceRevision() });
  h.endTurn("turn-2");
  await h.tick();
  expect(h.aggregate(id).agentRun.state).toBe(variant === "valid" ? "completed" : "running");
  expect(h.current(id)).toMatchObject({ stageId: "review", status: variant === "valid" ? "completed" : "blocked" });
  await h.tick();
  expect(h.runCalls).toHaveLength(2);
  if (proven) expect(receipt.note).toContain(`passed; pinned commit: ${reviewedCommit}`);
  else expect(receipt.note).not.toContain("Latest independent review report");
});

test.each(["skip", "review", "missing", "edited-after-report"] as const)("unchanged work uses the assessment and the report revision (%s)", async (variant) => {
  // The real report path: the host reads the revision at the report, the facts after the turn.
  let revision = "answered";
  const h = createHarness({ extra: { readWorkspaceRevision: async () => ({ status: "known", revision }) } });
  const workflow = buildAgentRunWorkflow({ agent: { name: "Supervisor", permission: "auto" }, now: new Date(START) });
  expect(workflow.stages[1]).toMatchObject({ useWorkReviewAssessment: true });
  const id = await startedAgentRun(h, startInput({ workflow }));
  const reviewAssessment = variant === "missing" ? undefined : {
    recommendation: variant === "review" ? "review" : "skip",
    reason: variant === "review" ? "The conclusions need independent scrutiny." : "Verified the answer against the source.",
  };
  const receipt = await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { ...COMPLETE, reviewAssessment } });
  if (!reviewAssessment) expect(receipt.note).toContain("Resubmit this report");
  expect(h.current(id).report).toMatchObject({ workspaceRevision: { status: "known", revision: "answered" } });
  if (reviewAssessment) expect(h.current(id).report).toMatchObject({ reviewAssessment });
  if (variant === "edited-after-report") revision = "edited-after-report";
  h.setFacts({ ...EMPTY_STAGE_FACTS, changedPaths: [], workspaceRevision: { status: "known", revision } });
  h.endTurn("turn-1");
  await h.tick();
  const skipped = variant === "skip";
  const event = h.store.listEventsByKind(id, ["stage-completed"])[0]!;
  expect(event.detail.reviewReason).toBe(skipped ? undefined : variant === "review" ? "requested" : variant === "missing" ? "missing" : "revision");
  expect(h.aggregate(id).agentRun.state).toBe(skipped ? "completed" : "running");
  // The store lists records in its own order; the set is what matters.
  expect(h.aggregate(id).stages.map(({ stageId, status }) => `${stageId}:${status}`).sort()).toEqual(skipped
    ? ["fix-review:skipped", "review:skipped", "work:completed"]
    : ["review:running", "work:completed"]);
  expect(h.runCalls).toHaveLength(skipped ? 1 : 2);
});

test.each([
  ["existing changes", "skip", true],
  ["existing changes edited", "skip", false],
  ["existing changes staged", "skip", false],
  ["existing changes removed", "skip", false],
  ["existing changes committed", "skip", false],
  ["many documents", "skip", true],
  ["many documents plus code", "skip", false],
  ["unreadable baseline", "skip", false],
  ["documentation", "skip", true],
  ["uncommitted proposal", "skip", true],
  ["plan and preview", "skip", true],
  ["source comment only", "skip", false],
  ["source behavior change", "review", false],
  ["source behavior change", "skip", false],
  ["standalone HTML", "skip", true],
  ["mixed change", "skip", false],
  ["product HTML", "skip", false],
  ["agent instructions", "skip", false],
  ["rename out of code", "skip", false],
  ["code staged with original worktree bytes", "skip", false],
  ["documentation edited after report", "skip", false],
] as const)("automatic review applies the assessment to the verified workspace (%s)", async (variant, recommendation, shouldSkip) => {
  const cwd = mkdtempSync(join(tmpdir(), "stave-review-scope-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  const write = (name: string, content: string) => writeFileSync(join(cwd, name), content);
  const h = createHarness({ workspacePath: cwd, extra: {
    readHeadSha: () => readHeadSha({ cwd, run: runCommandArgs }),
    collectStageFacts: (args) => collectStageFacts({ ...args, messages: [], run: runCommandArgs }),
  } });
  try {
    git("init", "-q", "-b", "main");
    mkdirSync(join(cwd, "docs"));
    write("app.ts", "export const count = 1;\n");
    write(".gitignore", ".stave/\n");
    git("add", ".");
    git("commit", "-qm", "seed");
    if (variant === "unreadable baseline") write("large.ts", "x".repeat(9 * 1024 * 1024));
    if (variant.startsWith("existing changes")) {
      for (let i = 0; i < 205; i++) write(`old-${i}.ts`, "old");
      write("app.ts", "staged");
      git("add", "app.ts");
      write("app.ts", "dirty");
    }
    const workflow = buildAgentRunWorkflow({ agent: { name: "Lead", permission: "auto" }, now: new Date(START) });
    const id = await startedAgentRun(h, startInput({ workflow }));
    if (variant === "unreadable baseline") rmSync(join(cwd, "large.ts"));
    if (variant === "plan and preview") {
      mkdirSync(join(cwd, ".stave/context/plans"), { recursive: true });
      mkdirSync(join(cwd, ".stave/scratch"), { recursive: true });
      write(".stave/context/plans/proposal.md", "# Proposal");
      write(".stave/scratch/preview.html", "<h1>Prototype</h1>");
    } else if (variant === "rename out of code") {
      git("mv", "app.ts", "docs/proposal.md");
      git("commit", "-qm", "move source");
    } else if (variant === "source comment only") {
      write("app.ts", "// Number of completed items.\nexport const count = 1;\n");
      git("commit", "-qam", "clarify count comment");
    } else if (variant === "source behavior change") {
      write("app.ts", "export const count = 2;\n");
      git("commit", "-qam", "change count");
    } else if (variant === "standalone HTML") {
      write("docs/preview.html", "<h1>Prototype</h1>");
    } else {
      write("docs/proposal.md", "# Proposal");
      if (variant === "many documents plus code") write("zzz.ts", "changed");
      if (variant.startsWith("many documents")) for (let i = 0; i < 201; i++) write(`docs/${i}.md`, "doc");
      if (variant === "existing changes edited") write("old-99.ts", "new");
      if (variant === "existing changes removed") rmSync(join(cwd, "old-99.ts"));
      if (variant === "existing changes committed") git("commit", "-qm", "commit staged work");
      if (variant === "existing changes staged") {
        write("app.ts", "different");
        git("add", "app.ts");
        write("app.ts", "dirty");
      }
      if (variant === "documentation") {
        git("add", "docs/proposal.md");
        git("commit", "-qm", "write proposal");
      }
      if (variant === "product HTML") write("index.html", "<script src='app.ts'></script>");
      if (variant === "agent instructions") write("docs/AGENTS.md", "# Agent instructions");
      if (variant === "mixed change" || variant === "code staged with original worktree bytes") write("app.ts", "export const count = 2;\n");
      if (variant === "code staged with original worktree bytes") {
        git("add", "app.ts");
        write("app.ts", "export const count = 1;\n");
      }
    }
    const reason = recommendation === "skip" ? "Verified the bounded result in Work." : "The result needs an independent check.";
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "Verified deliverable", reviewAssessment: { recommendation, reason } } });
    if (variant === "documentation edited after report") write("docs/proposal.md", "# Edited after report");
    h.endTurn("turn-1");
    await h.tick();
    const aggregate = h.aggregate(id);
    expect(aggregate.agentRun.state).toBe(shouldSkip ? "completed" : "running");
    expect(h.runCalls).toHaveLength(shouldSkip ? 1 : 2);
    if (!shouldSkip) expect(h.current(id).stageId).toBe("review");
    if (variant === "rename out of code" || variant === "code staged with original worktree bytes") {
      expect(aggregate.stages.find((stage) => stage.stageId === "work")?.facts?.changedPaths).toEqual(["app.ts", "docs/proposal.md"]);
    }
    if (shouldSkip) expect(aggregate.stages.find((stage) => stage.stageId === "review")?.detail).toContain(reason);
    const skipped = h.store.listEventsByKind(id, ["stage-skipped"]);
    expect(skipped.map((event) => event.detail.reason)).toEqual(shouldSkip ? ["work-assessment", "work-assessment"] : []);
  } finally {
    h.runtime.stop();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test.each(["merged", "squashed", "later commit", "dirty", "edited after report", "open", "other base", "fork", "unavailable", "review requested"] as const)(
  "automatic review of published work (%s)", async (variant) => {
    const cwd = mkdtempSync(join(tmpdir(), "stave-merged-work-"));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
    const write = (value: number) => writeFileSync(join(cwd, "app.ts"), `export const count = ${value};\n`);
    let head = "";
    let lookups = 0;
    const h = createHarness({ workspacePath: cwd, extra: {
      readHeadSha: () => readHeadSha({ cwd, run: runCommandArgs }),
      collectStageFacts: (args) => collectStageFacts({ ...args, messages: [], run: async (command) => {
        if (command.command !== "gh") return runCommandArgs(command);
        lookups++;
        if (variant === "unavailable") throw new Error("offline");
        const pr = { state: variant === "open" ? "OPEN" : "MERGED", headRefOid: head, headRefName: "feature",
          baseRefName: variant === "other base" ? "release" : "trunk", isCrossRepository: variant === "fork" };
        return { ok: true, code: 0, stdout: JSON.stringify([pr]), stderr: "" };
      } }),
    } });
    try {
      git("init", "-q", "-b", "trunk");
      git("remote", "add", "origin", "https://github.com/example/project.git");
      write(1);
      git("add", ".");
      git("commit", "-qm", "seed");
      git("update-ref", "refs/remotes/origin/trunk", "HEAD");
      git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
      git("switch", "-qc", "feature");
      const workflow = buildAgentRunWorkflow({ agent: { name: "Lead", permission: "auto" }, now: new Date(START) });
      const id = await startedAgentRun(h, startInput({ workflow }));
      write(2);
      git("commit", "-qam", "change count");
      head = git("rev-parse", "HEAD");
      if (variant === "merged" || variant === "review requested") {
        git("switch", "-q", "trunk");
        git("merge", "-q", "--no-ff", "-m", "merge feature", "feature");
        git("update-ref", "refs/remotes/origin/trunk", "HEAD");
        git("switch", "-q", "feature");
      }
      if (variant === "dirty" || variant === "later commit") write(3);
      if (variant === "later commit") git("commit", "-qam", "follow-up");
      const receipt = await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "Verified work",
        reviewAssessment: { recommendation: variant === "review requested" ? "review" : "skip", reason: "Checked delivery." } } });
      if (variant !== "dirty" && variant !== "review requested") {
        expect(receipt.note).toContain("review decision is pending");
        expect(receipt.note).not.toContain("Write a final reply");
      }
      if (variant === "edited after report") write(4);
      h.endTurn("turn-1");
      await h.tick();
      const skipped = variant === "merged" || variant === "squashed";
      expect(h.aggregate(id).agentRun.state).toBe(skipped ? "completed" : "running");
      expect(h.runCalls).toHaveLength(skipped ? 1 : 2);
      if (!skipped) expect(h.current(id).stageId).toBe("review");
      else expect(h.aggregate(id).stages.find(stage => stage.stageId === "review")?.detail).toContain(head.slice(0, 8));
      expect(h.store.listEventsByKind(id, ["stage-skipped"]).map(event => event.detail.reason))
        .toEqual(skipped ? ["work-merged", "work-merged"] : []);
      expect(lookups).toBe(["merged", "dirty", "review requested"].includes(variant) ? 0 : 1);
    } finally {
      h.runtime.stop();
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);

test.each(["changes-requested", "passed"] as const)("results classify a run by its review stage's verdict (%s) with no re-review event", async (verdict) => {
  const revision = { status: "known" as const, revision: "reviewed", cleanCommit: "a".repeat(40) };
  const h = createHarness({ extra: {
    readWorkspaceRevision: async () => revision,
    readIndependentReview: () => ({ delegationId: "review", executionId: "attempt", revision, verdict }),
  } });
  const workflow = buildAgentRunWorkflow({ agent: { name: "Supervisor", permission: "auto" }, now: new Date(START) });
  const id = await startedAgentRun(h, startInput({ workflow }));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  h.endTurn("turn-1"); await h.tick();
  await h.runtime.reportStage({ agentRunKey: "key-turn-2", report: { ...COMPLETE, reviewVerdict: verdict } });
  h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
  h.endTurn("turn-2"); await h.tick();
  if (verdict === "changes-requested") {
    await h.runtime.reportStage({ agentRunKey: "key-turn-3", report: COMPLETE });
    h.endTurn("turn-3"); await h.tick();
  }
  expect(h.aggregate(id).agentRun.state).toBe("completed");
  expect(h.store.listEventsByKind(id, ["changes-requested"])).toHaveLength(0);
  const { summary, runs } = await h.runtime.getInsights({ days: 3650 });
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ outcome: verdict === "changes-requested" ? "rework" : "ready", corrections: 0 });
  expect(summary.readyRate).toBe(verdict === "changes-requested" ? 0 : 1);
});

test("results still load when one run's stage records cannot be read", async () => {
  const database = new Database(":memory:");
  const h = createHarness({ store: new AgentRunStore(database) });
  const workflow = buildAgentRunWorkflow({ agent: { name: "Supervisor", permission: "auto" }, now: new Date(START) });
  const readable = await startedAgentRun(h, startInput({ workflow }));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  h.endTurn("turn-1"); await h.tick();
  await h.runtime.reportStage({ agentRunKey: "key-turn-2", report: { ...COMPLETE, reviewVerdict: "changes-requested" } });
  h.setFacts({ ...EMPTY_STAGE_FACTS });
  h.endTurn("turn-2"); await h.tick();
  await h.runtime.reportStage({ agentRunKey: "key-turn-3", report: COMPLETE });
  h.endTurn("turn-3"); await h.tick();
  expect(h.aggregate(readable).agentRun.state).toBe("completed");
  expect((await h.runtime.getInsights({ days: 3650 })).runs[0]).toMatchObject({ outcome: "rework" });

  // One stored report no longer parses, as after damage or a row written by another version.
  database.prepare("UPDATE agent_run_stages SET report_json = '{' WHERE agent_run_id = ? AND stage_id = 'review'").run(readable);
  expect(() => h.store.getAggregate(readable)).toThrow();
  const { runs } = await h.runtime.getInsights({ days: 3650 });
  expect(runs).toHaveLength(1);
  // Its review verdict is unknown now, so it falls back to what its events say.
  expect(runs[0]).toMatchObject({ agentRunId: readable, outcome: "ready" });
});

test("a work report with no review to skip reads no revision", async () => {
  let reads = 0;
  const h = createHarness({ extra: { readWorkspaceRevision: async () => { reads++; return { status: "known", revision: "tree" }; } } });
  const workflow = buildAgentRunWorkflow({ agent: { name: "Writer", permission: "auto", reviewBeforeDone: "always" }, now: new Date(START) });
  const id = await startedAgentRun(h, startInput({ workflow }));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  expect(reads).toBe(0);
  expect(h.current(id).report).not.toHaveProperty("workspaceRevision");
});

test("failed fact collection cannot reuse an earlier workspace snapshot to skip repair", async () => {
  let fail = false;
  const revision = { status: "known" as const, revision: "earlier-observation" };
  const h = createHarness({ extra: {
    readWorkspaceRevision: async () => revision,
    collectStageFacts: async () => { if (fail) throw new Error("workspace unavailable"); return { ...EMPTY_STAGE_FACTS, workspaceRevision: revision }; },
  } });
  const workflow = buildAgentRunWorkflow({ agent: { name: "Writer", permission: "auto", reviewBeforeDone: "always" }, now: new Date(START) });
  const id = await startedAgentRun(h, startInput({ workflow }));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  h.endTurn("turn-1"); await h.tick();
  h.store.apply({ agentRun: h.aggregate(id).agentRun, upserts: [{ ...h.current(id), facts: { ...EMPTY_STAGE_FACTS, workspaceRevision: revision } }], events: [] }, new Date(START));
  await h.runtime.reportStage({ agentRunKey: "key-turn-2", report: { ...COMPLETE, reviewVerdict: "passed" } });
  fail = true;
  h.endTurn("turn-2"); await h.tick();
  expect(h.aggregate(id).agentRun.state).toBe("running");
  expect(h.current(id)).toMatchObject({ stageId: "review", status: "blocked" });
  expect(h.aggregate(id).stages.find((stage) => stage.stageId === "review")?.facts?.workspaceRevision).toMatchObject({ status: "unknown" });
});

describe("run runtime: accounts a turn runs on", () => {
  const PERSONAL = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
  const WORK = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

  test("primary turns and host routing keep captured accounts across continuation and restart", async () => {
    const seen: string[][] = [];
    const routeAgentTurn = async () => {
      await Promise.resolve();
      seen.push([currentProviderAccountId("claude-code"), currentProviderAccountId("codex")]);
      return null;
    };
    const harness = createHarness({ extra: { routeAgentTurn } });
    const id = await withProviderAccountScope({ claudeAccountProfileId: WORK, codexAccountProfileId: WORK }, () =>
      startedAgentRun(harness, startInput({ origin: "agent", accounts: { claudeAccountProfileId: PERSONAL, codexAccountProfileId: "system-default" } })));
    expect(harness.runCalls[0]?.runtimeOptions).toMatchObject({ claudeAccountProfileId: PERSONAL, codexAccountProfileId: "system-default" });
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.current(id).stageId).toBe(POLISH.id);
    expect(harness.runCalls[1]?.runtimeOptions).toMatchObject({ claudeAccountProfileId: PERSONAL, codexAccountProfileId: "system-default" });
    harness.endTurn("turn-2");
    const restored = createHarness({ store: harness.store, turns: harness.turns, turnPrefix: "restored", extra: { routeAgentTurn } });
    await restored.tick();
    expect(seen).toEqual(Array.from({ length: 3 }, () => [PERSONAL, "system-default"]));
    expect(currentProviderAccountId("claude-code")).toBe("system-default");
  });

  test("a run preserves API connection account ids for main-owned per-turn credential resolution", async () => {
    const harness = createHarness();
    await startedAgentRun(harness, startInput({ accounts: { claudeAccountProfileId: WORK, codexAccountProfileId: "system-default" } }));
    expect(harness.runCalls[0]?.runtimeOptions).toMatchObject({ claudeAccountProfileId: WORK });
  });

  test("an adaptive policy's frozen account wins for its provider; the other provider keeps the selection", async () => {
    const frozen = { version: 1 as const, profile: "balanced" as const, providerId: "claude-code" as const, allowedModels: ["sonnet"],
      modelLocked: true, effortLocked: false, initialEffort: null, accountProfileId: WORK, teamTurns: 30,
      concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
    const seen: unknown[] = [];
    const harness = createHarness({ extra: { freezeResources: (args) => { seen.push(args.accounts); return frozen; } } });
    const accounts = { claudeAccountProfileId: PERSONAL, codexAccountProfileId: PERSONAL };
    await startedAgentRun(harness, startInput({ origin: "agent", accounts }));
    expect(seen).toEqual([accounts]);
    expect(harness.runCalls[0]?.runtimeOptions).toMatchObject({ claudeAccountProfileId: WORK, codexAccountProfileId: PERSONAL });
  });
});

describe("run runtime: permissions a turn runs with", () => {
  const USER_SETTINGS = {
    "claude-code": { claudePermissionMode: "auto" as const, claudeSandboxEnabled: false, claudeDisallowedTools: ["WebFetch"],
      claudeSandboxCredentialFiles: ["~/.netrc"] },
    codex: { codexApprovalPolicy: "never" as const, codexFileAccess: "danger-full-access" as const, codexNetworkAccess: true },
  };
  const userPermissionOptions = (providerId: string) =>
    USER_SETTINGS[providerId as keyof typeof USER_SETTINGS];
  const manual = { checkIns: "when-stuck" as const, permissionMode: "manual" as const, authorizedEffectStageIds: [] };

  test("a Your settings (manual) run turn uses the user's Claude settings", async () => {
    const harness = createHarness({ userPermissionOptions });
    await startedAgentRun(harness, startInput({ consent: manual }));
    expect(harness.runCalls[0]?.runtimeOptions).toEqual(USER_SETTINGS["claude-code"]);
  });

  test("a Your settings (manual) run turn uses the user's Codex settings", async () => {
    const harness = createHarness({ userPermissionOptions });
    harness.setSnapshot({ providerId: "codex", model: "gpt-5" });
    await startedAgentRun(harness, startInput({ consent: manual }));
    expect(harness.runCalls[0]?.fingerprint.providerId).toBe("codex");
    expect(harness.runCalls[0]?.runtimeOptions).toEqual(USER_SETTINGS.codex);
  });

  test("Auto and Guided replace only the approval method; the user's protection settings survive", async () => {
    const guided = createHarness({ userPermissionOptions });
    await startedAgentRun(guided);
    expect(guided.runCalls[0]?.runtimeOptions).toEqual({
      ...USER_SETTINGS["claude-code"],
      claudePermissionMode: "default",
      claudeAllowDangerouslySkipPermissions: false,
    });
    const claudeAuto = createHarness({ userPermissionOptions });
    const id = await startedAgentRun(claudeAuto, startInput({ consent: { ...manual, permissionMode: "auto" } }));
    // The deny list, sandbox and credential protection from the user's settings stay on an Auto run.
    expect(claudeAuto.runCalls[0]?.runtimeOptions).toEqual({
      ...USER_SETTINGS["claude-code"], claudePermissionMode: "auto", claudeAllowDangerouslySkipPermissions: false,
    });
    claudeAuto.setSnapshot({ pendingApprovalCount: 1 });
    await claudeAuto.tick();
    expect(claudeAuto.runCalls).toHaveLength(1);
    expect(claudeAuto.aggregate(id).agentRun.state).toBe("running");
    expect(claudeAuto.current(id).nudged).toBe(false);
    const auto = createHarness({ userPermissionOptions });
    auto.setSnapshot({ providerId: "codex", model: "gpt-5" });
    await startedAgentRun(auto, startInput({ consent: { ...manual, permissionMode: "auto" } }));
    expect(auto.runCalls[0]?.runtimeOptions).toEqual({
      ...USER_SETTINGS.codex, codexApprovalPolicy: "on-request", codexApprovalsReviewer: "auto_review",
    });
  });

  test("the user's reply in a stage carries the run's permission, on both providers", async () => {
    const auto = { ...manual, permissionMode: "auto" as const };
    for (const providerId of ["claude-code", "codex"] as const) {
      const h = createHarness({ userPermissionOptions, extra: { taskRunsAsAgent: () => true } });
      h.setSnapshot({ providerId, model: providerId === "codex" ? "gpt-5" : "sonnet" });
      const id = await startedAgentRun(h, startInput({ origin: "agent", consent: auto }));
      await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Choose a storage policy", kind: "input" } });
      h.endTurn("turn-1");
      await h.tick();
      h.userTurn("reply-1");
      const reply = h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", turnId: "reply-1", providerId });
      expect(reply?.agentRunStage).toMatchObject({ agentRunId: id, stageId: "draft", attempt: 1 });
      expect(reply?.runtimeOptionsMode).toBe("routing");
      expect(reply?.runtimeOptions).toEqual(providerId === "codex"
        ? { ...USER_SETTINGS.codex, codexApprovalPolicy: "on-request", codexApprovalsReviewer: "auto_review" }
        : { ...USER_SETTINGS["claude-code"], claudePermissionMode: "auto", claudeAllowDangerouslySkipPermissions: false });
    }
  });
});

describe("run runtime: starting", () => {
  test("refuses unsupported runtimes, archived tasks, missing Local MCP and a second run", async () => {
    const harness = createHarness();
    harness.setSnapshot({ providerId: "cursor" });
    await expect(harness.runtime.startAgentRun(startInput())).rejects.toThrow("Claude and Codex");
    harness.setSnapshot({ providerId: "claude-code", archived: true });
    await expect(harness.runtime.startAgentRun(startInput())).rejects.toThrow("archived");
    harness.setSnapshot({ archived: false });
    harness.setReporting(false);
    await expect(harness.runtime.startAgentRun(startInput())).rejects.toThrow("Local MCP");
    harness.setReporting(true);
    await harness.runtime.startAgentRun(startInput());
    await expect(harness.runtime.startAgentRun(startInput())).rejects.toThrow(
      "already has an active run",
    );
    expect(harness.store.listRecentAgentRuns()).toHaveLength(1);
  });

  test("starts the first stage turn with its prompt, run context, stage identity and consent", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    expect(harness.runCalls).toHaveLength(1);
    const call = harness.runCalls[0]!;
    expect(call.agentRunStage).toEqual({ agentRunId, stageId: "draft", attempt: 1 });
    expect(call.fingerprint).toEqual({ providerId: "claude-code", model: "sonnet" });
    expect(call.runtimeOptions).toEqual({
      claudePermissionMode: "default",
      claudeAllowDangerouslySkipPermissions: false,
    });
    expect(call.prompt).toContain("Stage 1 of 2: Draft");
    expect(call.prompt).not.toContain(agentRunId);
    expect(call.retrievedContextParts[0]?.sourceId).toBe(AGENT_RUN_CONTEXT_SOURCE_ID);
    expect(call.retrievedContextParts[0]?.content).toContain("This turn starts the stage.");

    const record = harness.current(agentRunId);
    expect(record).toMatchObject({ status: "running", startHeadSha: "abc1234" });
    expect(harness.aggregate(agentRunId).agentRun.turnCount).toBe(1);
    const keys = harness.store
      .listEventsByKind(agentRunId, ["turn-started", "turn-linked"])
      .map((event) => event.idempotencyKey);
    expect(keys).toEqual([`${agentRunId}:draft:1:turn:1`, `${agentRunId}:draft:1:turn:1:linked`]);
    expect(harness.changes.at(-1)).toMatchObject({ agentRunId, state: "running" });
  });

  test("a run owns its lead task's automatic turns while it is active", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    expect(harness.runtime.getActiveAgentRunForTask("task-1")?.id).toBe(agentRunId);
    await harness.runtime.cancel({ agentRunId });
    expect(harness.runtime.getActiveAgentRunForTask("task-1")).toBeNull();
  });
});

describe("run runtime: stage reports", () => {
  test("a report through the turn's grant completes the stage only after the turn ends", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    const receipt = await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    expect(receipt).toMatchObject({ recorded: true, stage: "Draft", revision: 1 });
    expect(receipt.note).not.toContain("Write a final reply");

    await harness.tick();
    expect(harness.current(agentRunId).stageId).toBe("draft");
    expect(harness.runCalls).toHaveLength(1);

    harness.endTurn("turn-1");
    await harness.tick();
    const aggregate = harness.aggregate(agentRunId);
    expect(aggregate.stages.find((record) => record.stageId === "draft")?.status).toBe("completed");
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.runCalls[1]!.agentRunStage.stageId).toBe("polish");
    expect(harness.runCalls[1]!.prompt).toContain("**Draft:** Drafted the export.");

    const finalReceipt = await harness.runtime.reportStage({ agentRunKey: "key-turn-2", report: COMPLETE });
    expect(finalReceipt.note).toContain("Write a final reply to the user about the whole assignment");
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("running");
    harness.endTurn("turn-2");
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("completed");
  });

  test("an ended turn without a report is nudged once, then the stage is stuck", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.runCalls[1]!.prompt).toContain("without reporting the stage \"Draft\"");
    expect(harness.runCalls[1]!.retrievedContextParts[0]?.content).toContain(
      "ended without a stage report",
    );
    expect(harness.current(agentRunId)).toMatchObject({ status: "running", nudged: true });

    harness.endTurn("turn-2");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.current(agentRunId).status).toBe("stuck");
  });

  test("the reporting tools refuse a turn whose grant ended or whose stage moved on", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await expect(
      harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE }),
    ).rejects.toThrow("No run stage is active");
    await expect(harness.runtime.getForGrant({ agentRunKey: "key-unknown" })).rejects.toBeInstanceOf(
      AgentRunCommandError,
    );
    await harness.tick();
    expect(harness.current(agentRunId).stageId).toBe("polish");

    const briefing = await harness.runtime.getForGrant({ agentRunKey: "key-turn-2" });
    expect(briefing.currentStage).toMatchObject({ title: "Polish", attempt: 1 });
    expect(JSON.stringify(briefing)).not.toContain(agentRunId);
  });

  test("a blocked report blocks the stage, and a reply in the task resumes it", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    await harness.runtime.blockStage({
      agentRunKey: "key-turn-1",
      block: { missing: "Which billing plan gets the export?", kind: "input" },
    });
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.current(agentRunId)).toMatchObject({
      status: "blocked",
      blockReason: "agent-blocked",
    });
    expect(harness.runCalls).toHaveLength(1);

    harness.userTurn("user-turn-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(1);
    harness.endTurn("user-turn-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.runCalls[1]!.retrievedContextParts[0]?.content).toContain("The user replied");
    expect(harness.current(agentRunId).status).toBe("running");
  });

  test("an unsupported environment block leaves unfinished work eligible for the supervisor reminder", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    await expect(harness.runtime.blockStage({
      agentRunKey: "key-turn-1",
      block: {
        kind: "environment",
        missing: "Implementation and verification are unfinished. Check the remaining workflow paths.",
        suggestedAction: "Continue the implementation and run the regression tests.",
      },
    })).rejects.toThrow("observed blocker");
    expect(harness.current(agentRunId)).toMatchObject({ status: "running", report: null });

    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.current(agentRunId)).toMatchObject({ status: "running", nudged: true });

    const evidence = "Running the required integration check failed because its service socket is missing.";
    await harness.runtime.blockStage({
      agentRunKey: "key-turn-2",
      block: { kind: "environment", missing: "Restore the integration service socket.", evidence },
    });
    harness.endTurn("turn-2");
    await harness.tick();
    expect(harness.current(agentRunId)).toMatchObject({
      status: "blocked",
      blockReason: "agent-blocked",
      report: { outcome: "blocked", evidence },
    });
  });

  test("a stage cannot complete while work it delegated is still running", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.setActiveDelegated(1);
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.current(agentRunId).stageId).toBe("draft");
    harness.setActiveDelegated(0);
    await harness.tick();
    expect(harness.current(agentRunId).stageId).toBe("polish");
  });

  test("legacy command facts without real execution provenance do not verify a report", async () => {
    const harness = createHarness();
    harness.setFacts({
      ...EMPTY_STAGE_FACTS,
      commands: [{ command: "bun test", exitCode: 0, toolCallId: "call-1" }],
    });
    const agentRunId = await startedAgentRun(harness);
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.factCalls[0]).toMatchObject({
      cwd: "/tmp/repo-ws",
      startHeadSha: "abc1234",
    });
    expect([...harness.factCalls[0]!.turnIds]).toEqual(["turn-1"]);
    const draft = harness.aggregate(agentRunId).stages.find((record) => record.stageId === "draft")!;
    expect(draft.report?.outcome).toBe("complete");
    if (draft.report?.outcome !== "complete") throw new Error("expected a complete report");
    expect(classifyStageEvidence(draft.report, draft.facts)[0]?.source).toBe("agent");
  });
});

describe("run runtime: the user and the reporting channel", () => {
  test("take over pauses the run until Resume", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    harness.endTurn("turn-1");
    await harness.runtime.noteUserTurn({ agentRunId, intent: "take-over" });
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun).toMatchObject({
      state: "paused",
      pauseReason: "taken-over",
    });
    expect(harness.runCalls).toHaveLength(1);

    await harness.runtime.resume({ agentRunId });
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("running");
    expect(harness.runCalls).toHaveLength(2);
  });

  test("each user turn that ends during the run counts once as a reply", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const harness = createHarness({ store, turns });
    // A turn from before the agent run is not a reply to it.
    harness.userTurn("before");
    harness.endTurn("before");
    harness.advance();
    const agentRunId = await startedAgentRun(harness);
    await harness.runtime.blockStage({
      agentRunKey: "key-turn-1",
      block: { missing: "Which billing plan gets the export?", kind: "input" },
    });
    harness.endTurn("turn-1");
    await harness.tick();
    harness.userTurn("reply-1");
    harness.endTurn("reply-1");
    await harness.tick();
    await harness.tick();
    const replies = () =>
      store.listEventsByKind(agentRunId, ["user-turn"]).map((event) => [event.idempotencyKey, event.detail.turnId]);
    expect(replies()).toEqual([[`${agentRunId}:user-turn:reply-1`, "reply-1"]]);
    expect(harness.announcedKinds).toContain("user-turn");

    // A restart does not count it again, and a composer choice adds nothing.
    const restarted = createHarness({ store, turns, turnPrefix: "after" });
    await restarted.tick();
    await restarted.runtime.noteUserTurn({ agentRunId, intent: "continue" });
    expect(replies()).toHaveLength(1);
    const events = store.listRecentEvents(agentRunId, 200);
    expect(computeAgentRunMetrics({ providerId: "claude-code", events }).userReplies).toBe(1);
  });

  test("Skip works on a running stage between turns, not while a turn runs", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    const draft = { agentRunId, stageId: "draft", attempt: 1 };
    expect(await invokeAgentRunRuntime(harness.runtime, "skip-stage", draft)).toMatchObject({
      ok: false,
      code: "invalid-state",
    });
    // The turn ended and the next tick has not run yet.
    harness.endTurn("turn-1");
    await harness.runtime.skipStage(draft);
    const aggregate = harness.aggregate(agentRunId);
    expect(aggregate.stages.find((record) => record.stageId === "draft")?.status).toBe("skipped");
    expect(currentStageRecord(aggregate).stageId).toBe("polish");
  });

  test("an unreachable Local MCP blocks the stage instead of spending the nudge", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    harness.setReporting(false);
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.current(agentRunId)).toMatchObject({
      status: "blocked",
      blockReason: "reporting-unavailable",
      nudged: false,
    });
    expect(harness.runCalls).toHaveLength(1);

    harness.setReporting(true);
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.runCalls[1]!.retrievedContextParts[0]?.content).toContain("reachable again");
  });

  test("a sign-off waits for the user and refuses a card for another attempt", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(
      harness,
      startInput({ workflow: workflow([DRAFT, { ...POLISH, signOff: "ask" }]) }),
    );
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.current(agentRunId)).toMatchObject({ stageId: "polish", status: "awaiting-sign-off" });
    expect(harness.runCalls).toHaveLength(1);

    const stale = await invokeAgentRunRuntime(harness.runtime, "sign-off", {
      agentRunId,
      stageId: "polish",
      attempt: 2,
    });
    expect(stale).toMatchObject({ ok: false, code: "stale-identity" });

    await harness.runtime.signOff({ agentRunId, stageId: "polish", attempt: 1 });
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.runCalls[1]!.agentRunStage).toEqual({ agentRunId, stageId: "polish", attempt: 1 });
  });
});

describe("run runtime: failures and restarts", () => {
  test("a turn that cannot start marks the stage stuck and tells the user", async () => {
    const harness = createHarness();
    harness.setRunError(new Error("provider unavailable"));
    const agentRunId = await startedAgentRun(harness);
    expect(harness.current(agentRunId)).toMatchObject({ status: "stuck" });
    expect(harness.current(agentRunId).detail).toContain("provider unavailable");
    expect(harness.notifications).toEqual(["A run turn could not start: provider unavailable"]);
    expect(
      harness.store.listEventsByKind(agentRunId, ["turn-failed"]).map((event) => event.idempotencyKey),
    ).toEqual([`${agentRunId}:draft:1:turn:1:failed`]);
    harness.setRunError(null);
    await harness.tick();
    expect(harness.runCalls).toHaveLength(1);
  });

  test("a retry with the same failure gets a distinct notification without using provider prose as its key", async () => {
    const harness = createHarness();
    harness.setRunError(new Error("provider unavailable"));
    const agentRunId = await startedAgentRun(harness);
    await harness.runtime.retryStage({ agentRunId, stageId: "draft", attempt: 1 });
    await harness.tick();
    expect(harness.notifications).toHaveLength(2);
    expect(harness.notifications[0]).toBe(harness.notifications[1]);
    expect(new Set(harness.notificationKeys).size).toBe(2);
    for (const key of harness.notificationKeys) expect(key).not.toContain("provider unavailable");
  });

  test("a restart reports a start it interrupted and never replays it", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const crashed = createHarness({ store, hangTurnStarts: true });
    const { agentRun } = await crashed.runtime.startAgentRun(startInput());
    void crashed.runtime.requestTick();
    await Bun.sleep(5);
    expect(crashed.runCalls).toHaveLength(1);

    const restarted = createHarness({ store });
    restarted.runtime.start();
    await restarted.tick();
    expect(restarted.runCalls).toHaveLength(0);
    expect(restarted.current(agentRun.id)).toMatchObject({ status: "stuck" });
    expect(restarted.notifications).toHaveLength(1);
    expect(restarted.notifications[0]).toContain("interrupted");

    restarted.runtime.stop();
    const again = createHarness({ store });
    again.runtime.start();
    await again.tick();
    expect(again.notifications).toEqual([]);
    expect(again.runCalls).toHaveLength(0);
  });

  test("the first supervised turn receives the full request while Run history keeps a bounded assignment", async () => {
    const h = createHarness({ extra: { taskRunsAsAgent: () => true } });
    const assignment = `${"x".repeat(AGENT_RUN_LIMITS.maxAssignmentChars)} Do not lose the final instruction.`;
    const start = buildAgentRunStartInput({
      workspaceId: "ws-1", taskId: "task-1", agent: { name: "Implementer", checkIns: "when-stuck" }, assignment, now: new Date(START),
    });
    const id = await startedAgentRun(h, AgentRunStartArgsSchema.parse(start));
    expect(h.aggregate(id).agentRun.assignment).toBe(assignment.slice(0, AGENT_RUN_LIMITS.maxAssignmentChars));
    expect(h.runCalls[0]?.prompt).toContain(`## Assignment\n\n${assignment}`);
    expect(h.runCalls[0]?.agentRunPrompt?.assignment).toBe(assignment);
  });

  test("a reply starting a Run keeps question provenance on its first turn only", async () => {
    const h = createHarness();
    const questionReply = { requestId: "question-1", questions: [{ header: "Scope", question: "Which scope?", answer: "This task" }] };
    await startedAgentRun(h, startInput({ initialContext: { questionReply } }));
    expect(h.runCalls[0]?.initialContext?.questionReply).toEqual(questionReply);
    h.endTurn("turn-1");
    await h.tick();
    expect(h.runCalls).toHaveLength(2);
    expect(h.runCalls[1]?.initialContext?.questionReply).toBeUndefined();
  });

  describe("attachments another store keeps", () => {
    const image = { dataUrl: "data:image/png;base64,c2NyZWVu", label: "screen.png", mimeType: "image/png" };
    const file = { filePath: "notes.txt", content: "The button overlaps the header.", language: "txt" };
    const mandate = { type: "retrieved_context" as const, sourceId: "tars:mandate", content: "Fix the header." };
    const reader = (reads: string[]) => ({ resolveAttachmentSource: ({ source, agentRun }: { source: string; agentRun: { leadTaskId: string } }) => {
      reads.push(`${source}@${agentRun.leadTaskId}`);
      return { fileContexts: [file], imageContexts: [image] };
    } });

    test("are read for the run's first turn only and never stored in the run", async () => {
      const reads: string[] = [];
      const h = createHarness({ extra: reader(reads) });
      const id = await startedAgentRun(h, startInput({ initialContext: { attachmentSource: "tars-work:work-1", retrievedContextParts: [mandate] } }));
      expect(h.runCalls[0]?.initialContext).toEqual({ retrievedContextParts: [mandate], fileContexts: [file], imageContexts: [image] });
      // The run keeps the reference; the content stays where it was.
      expect(h.aggregate(id).agentRun.initialContext).toEqual({ attachmentSource: "tars-work:work-1", retrievedContextParts: [mandate] });
      h.endTurn("turn-1");
      await h.tick();
      expect(h.runCalls).toHaveLength(2);
      // Later turns keep the replayed context and send the attachments no more.
      expect(h.runCalls[1]?.initialContext).toEqual({ retrievedContextParts: [mandate] });
      expect(reads).toEqual(["tars-work:work-1@task-1"]);
    });

    test("survive a restart before the run's first turn", async () => {
      const store = new AgentRunStore(new Database(":memory:"));
      const reads: string[] = [];
      const first = createHarness({ store, extra: reader(reads) });
      // The task is busy, so the stopped host never starts the run's first turn.
      first.setSnapshot({ activeTurnId: "user-turn" });
      const id = await startedAgentRun(first, startInput({ initialContext: { attachmentSource: "tars-work:work-1" } }));
      expect(first.runCalls).toHaveLength(0);
      const restarted = createHarness({ store, extra: reader(reads) });
      restarted.runtime.start();
      await restarted.tick();
      expect(restarted.runCalls[0]?.initialContext).toEqual({ fileContexts: [file], imageContexts: [image] });
      expect(restarted.aggregate(id).agentRun.initialContext).toEqual({ attachmentSource: "tars-work:work-1" });
    });

    test("that cannot be read stop the first turn's start instead of running without them", async () => {
      const h = createHarness({ extra: { resolveAttachmentSource: () => { throw new Error("The message is gone."); } } });
      const id = await startedAgentRun(h, startInput({ initialContext: { attachmentSource: "tars-work:work-1" } }));
      expect(h.runCalls).toHaveLength(0);
      expect(h.current(id).status).toBe("stuck");
      expect(h.notifications.join("\n")).toContain("The message is gone.");
    });
  });

  test("a restart closes the run turn the stopped host left open", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const first = createHarness({ store });
    await startedAgentRun(first);
    const restarted = createHarness({ store });
    restarted.runtime.start();
    await restarted.tick();
    expect(restarted.closedTurns).toEqual(["turn-1"]);
  });

  test("a stage turn the admission queue recovered at boot is not also closed as interrupted", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const first = createHarness({ store, turns });
    const agentRunId = await startedAgentRun(first, startInput());
    // The real admission gate after a restart: one slot, held, so the recovered stage turn waits in the queue.
    const gate = createTurnAdmission({ limit: () => 1, save: () => {} });
    await gate.acquire({ turnId: "blocker", priority: "user" });
    void gate.acquire({ turnId: "turn-1", taskId: "task-1", priority: "automatic" }).catch(() => {});
    const restarted = createHarness({ store, turns, turnPrefix: "resumed", extra: { isQueuedTurn: (turnId) => gate.isQueued(turnId) } });
    restarted.runtime.start();
    await restarted.tick();
    expect(gate.isQueued("turn-1")).toBe(true);
    expect(restarted.closedTurns).toEqual([]);
    expect(store.listEventsByKind(agentRunId, ["turn-interrupted"])).toEqual([]);
    expect(restarted.runCalls).toHaveLength(0);
    gate.release("blocker");
    gate.release("turn-1");
  });

  test("a stage whose turn a restart interrupted resumes without spending its reminder", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const first = createHarness({ store, turns });
    const initialContext = {
      imageContexts: [{ dataUrl: "data:image/png;base64,AA==", label: "mock", mimeType: "image/png" }],
      retrievedContextParts: [{ type: "retrieved_context" as const, sourceId: "task:source", content: "Frozen reply" }],
    };
    const original = structuredClone(initialContext);
    const agentRunId = await startedAgentRun(first, startInput({ initialContext }));
    expect(first.runCalls[0]?.initialContext).toEqual(original);
    initialContext.retrievedContextParts[0]!.content = "Later reply";

    const restarted = createHarness({ store, turns, turnPrefix: "resumed" });
    restarted.runtime.start();
    await restarted.tick();
    expect(restarted.closedTurns).toEqual(["turn-1"]);
    expect(
      store.listEventsByKind(agentRunId, ["turn-interrupted"]).map((event) => [event.idempotencyKey, event.detail.turnId]),
    ).toEqual([[`${agentRunId}:draft:1:turn:1:interrupted`, "turn-1"]]);
    expect(restarted.runCalls).toHaveLength(1);
    expect(restarted.runCalls[0]!.agentRunStage).toEqual({ agentRunId, stageId: "draft", attempt: 1 });
    expect(restarted.runCalls[0]!.retrievedContextParts[0]?.content).toContain(
      "Stave stopped while the previous turn of this stage ran",
    );
    expect(restarted.current(agentRunId)).toMatchObject({ status: "running", nudged: false });

    // The resumed turn ends without a report: the one reminder is still there.
    restarted.endTurn("resumed-1");
    await restarted.tick();
    expect(restarted.runCalls).toHaveLength(2);
    expect(restarted.runCalls[1]!.prompt).toContain('without reporting the stage "Draft"');
    expect(restarted.runCalls.map((call) => call.initialContext)).toEqual([original, original]);
    expect(restarted.current(agentRunId)).toMatchObject({ status: "running", nudged: true });
  });

  test("a stuck stage continues once per reply, not on every tick after its turn failed to start", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    harness.endTurn("turn-1");
    await harness.tick();
    harness.endTurn("turn-2");
    await harness.tick();
    expect(harness.current(agentRunId).status).toBe("stuck");

    harness.userTurn("reply-1");
    harness.endTurn("reply-1");
    harness.setRunError(new Error("provider unavailable"));
    await harness.tick();
    expect(harness.current(agentRunId).status).toBe("stuck");
    const turnCount = harness.aggregate(agentRunId).agentRun.turnCount;
    const starts = harness.runCalls.length;
    for (let tick = 0; tick < 3; tick += 1) {
      harness.advance(5_000);
      await harness.tick();
    }
    expect(harness.aggregate(agentRunId).agentRun.turnCount).toBe(turnCount);
    expect(harness.runCalls).toHaveLength(starts);

    // A new reply continues the stage.
    harness.setRunError(null);
    harness.userTurn("reply-2");
    harness.endTurn("reply-2");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(starts + 1);
    expect(harness.runCalls.at(-1)!.retrievedContextParts[0]?.content).toContain("The user replied");
    expect(harness.current(agentRunId).status).toBe("running");
  });

  test("a restart closes every run's open turn before it notifies anyone", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const seed = (id: string, leadTaskId: string, at: Date, linkedTurnId?: string) => {
      const change = createAgentRun({
        id,
        input: startInput({ leadTaskId }),
        repositoryPath: "/tmp/repo",
        fingerprint: { providerId: "claude-code", model: "sonnet" },
        now: at,
      });
      store.create(change, at);
      const turnKey = `${id}:draft:1:turn:1`;
      store.apply(
        {
          agentRun: { ...change.agentRun, turnCount: 1 },
          upserts: [{ ...change.upserts[0]!, status: "running", startedAt: at.toISOString() }],
          events: [{ kind: "turn-started", idempotencyKey: turnKey, detail: { stageId: "draft", attempt: 1, reason: "stage-start" } }],
        },
        at,
      );
      if (linkedTurnId) {
        store.recordEvent(
          id,
          { kind: "turn-linked", idempotencyKey: `${turnKey}:linked`, detail: { agentRunId: id, stageId: "draft", attempt: 1, turnId: linkedTurnId } },
          at,
        );
      }
    };
    // The first agent run's start was interrupted; the second one's turn was left open.
    seed("agent-run-a", "task-1", new Date(START));
    seed("agent-run-b", "task-2", new Date(Date.parse(START) + 1_000), "turn-b");
    const turns: AgentRunTurnRow[] = [{ id: "turn-b", createdAt: START, completedAt: null }];
    const restarted = createHarness({ store, turns });
    restarted.runtime.start();
    await restarted.tick();
    expect(restarted.log.indexOf("close:turn-b")).toBeGreaterThanOrEqual(0);
    expect(restarted.log.indexOf("close:turn-b")).toBeLessThan(restarted.log.indexOf("notify:task-1"));
  });

  test("an archived lead task stops the run, and its report lists what was left behind", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    harness.setSnapshot({ archived: true });
    await harness.tick();
    const detail = await harness.runtime.get({ agentRunId });
    expect(detail.agentRun).toMatchObject({ state: "stopped", stopReason: "task-unavailable" });
    expect(detail.report?.outcome).toBe("stopped");
    expect(detail.report?.leftBehind).toEqual([
      "Branch feature/csv is pushed.",
      "Draft PR #7 is still open: https://github.com/acme/app/pull/7",
    ]);
  });
});

describe("run runtime: a stopped run and the run that follows it", () => {
  test("a stop closes the stage it was on, and a new run on the same task starts from its first stage", async () => {
    const harness = createHarness();
    const stoppedId = await startedAgentRun(harness);
    harness.endTurn("turn-1");
    harness.setSnapshot({ archived: true });
    await harness.tick();
    expect(harness.aggregate(stoppedId).agentRun).toMatchObject({ state: "stopped", stopReason: "task-unavailable" });
    expect(harness.aggregate(stoppedId).stages).toHaveLength(1);
    expect(harness.current(stoppedId)).toMatchObject({ stageId: "draft", attempt: 1, status: "cancelled",
      detail: "The lead task was archived.", endedAt: harness.aggregate(stoppedId).agentRun.updatedAt });
    // A stopped run has ended: it takes no Resume or Retry, and no tick moves it again.
    await expect(harness.runtime.resume({ agentRunId: stoppedId })).rejects.toMatchObject({ code: "not-active" });
    await expect(harness.runtime.retryStage({ agentRunId: stoppedId, stageId: "draft", attempt: 1 })).rejects.toMatchObject({ code: "not-active" });
    await harness.tick();
    expect(harness.runCalls).toHaveLength(1);

    // Its recovery is a new run on the task: the closed stage holds nothing back.
    harness.setSnapshot({ archived: false });
    const nextId = await startedAgentRun(harness);
    expect(nextId).not.toBe(stoppedId);
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.aggregate(nextId).agentRun).toMatchObject({ state: "running", currentStageIndex: 0, turnCount: 1 });
    expect(harness.current(nextId)).toMatchObject({ stageId: "draft", attempt: 1, status: "running" });
    // The new run completes its stage through its own report; the stopped run's row stays closed.
    await harness.runtime.reportStage({ agentRunKey: "key-turn-2", report: COMPLETE });
    harness.endTurn("turn-2");
    await harness.tick();
    expect(harness.aggregate(nextId).agentRun.currentStageIndex).toBe(1);
    expect(harness.current(stoppedId).status).toBe("cancelled");
    expect(harness.aggregate(stoppedId).agentRun.state).toBe("stopped");
  });
});

describe("run runtime: a workspace that is unreadable, archived or deleted", () => {
  const unlisted = { repositoryPath: null, exists: false, providerId: null, model: null } as const;

  test("an unlisted workspace pauses the run and it resumes when the workspace is back", async () => {
    const harness = createHarness();
    const agentRunId = await startedAgentRun(harness);
    harness.endTurn("turn-1");
    // What a failed read and an archived workspace both look like.
    harness.setSnapshot(unlisted);
    await harness.tick();
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun).toMatchObject({ state: "paused", pauseReason: "task-identity-changed" });
    expect(harness.current(agentRunId)).toMatchObject({ status: "running", endedAt: null });
    expect(harness.store.listEventsByKind(agentRunId, ["paused"])).toHaveLength(1);
    harness.setSnapshot({ repositoryPath: "/tmp/repo", exists: true, providerId: "claude-code", model: "sonnet" });
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("running");
    expect(harness.store.listEventsByKind(agentRunId, ["resumed"])).toHaveLength(1);
  });

  test("a deleted workspace stops the run and closes its stage, on the tick and at the next start", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const harness = createHarness({ store, turns });
    const liveId = await startedAgentRun(harness);
    harness.endTurn("turn-1");
    harness.setSnapshot({ ...unlisted, workspaceGone: true });
    await harness.tick();
    expect(harness.aggregate(liveId).agentRun).toMatchObject({ state: "stopped", stopReason: "task-unavailable",
      reasonDetail: "The lead task's workspace was deleted." });
    expect(harness.current(liveId)).toMatchObject({ status: "cancelled", endedAt: harness.aggregate(liveId).agentRun.updatedAt });
    expect(harness.store.listEventsByKind(liveId, ["agent-run-ended"]).at(-1)?.detail).toEqual({ outcome: "stopped", reason: "task-unavailable" });
    expect(harness.runCalls).toHaveLength(1);

    // A row left paused by an earlier version, whose workspace was deleted since: the next
    // host start ends it through the same evaluation, with no turn and no second ending.
    const orphaned = createHarness({ store: new AgentRunStore(new Database(":memory:")) });
    const orphanId = await startedAgentRun(orphaned, startInput({ leadTaskId: "task-1" }));
    orphaned.endTurn("turn-1");
    orphaned.setSnapshot(unlisted);
    await orphaned.tick();
    expect(orphaned.aggregate(orphanId).agentRun).toMatchObject({ state: "paused", pauseReason: "task-identity-changed" });
    const restarted = createHarness({ store: orphaned.store, turns: orphaned.turns, turnPrefix: "restarted" });
    restarted.setSnapshot({ ...unlisted, workspaceGone: true });
    restarted.runtime.start();
    await restarted.tick();
    await restarted.tick();
    expect(restarted.aggregate(orphanId).agentRun).toMatchObject({ state: "stopped", stopReason: "task-unavailable" });
    expect(restarted.current(orphanId).status).toBe("cancelled");
    expect(restarted.store.listActiveAgentRuns()).toEqual([]);
    expect(restarted.store.listEventsByKind(orphanId, ["agent-run-ended"])).toHaveLength(1);
    expect(restarted.runCalls).toHaveLength(0);
  });
});

describe("run runtime: Stave action stages", () => {
  test("a real nonzero script blocks its stage even when stdout claims success", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    let actionSettled!: () => void;
    const actionFinished = new Promise<void>((resolve) => { actionSettled = resolve; });
    const executeAction = createAgentRunActionExecutor({ store, scm: {} as AgentRunScmPort, resolveWorkspacePath: async () => "/tmp", runScript: async () => {
      const observed = await observeWorkspaceScript({ cwd: "/tmp", readRevision: async () => ({ status: "unknown", reason: "unavailable" }), run: () => runCommandArgs({ cwd: "/tmp", command: process.execPath, commandArgs: ["-e", "console.log('all tests passed; exit 0'); process.exit(7)"] }) });
      return { ok: true, exitCode: observed.result.code!, output: observed.result.stdout, verification: observed.verification };
    } });
    const performAction: typeof executeAction = async (request) => { try { return await executeAction(request); } finally { actionSettled(); } };
    const harness = createHarness({ store, performAction, extra: { listWorkspaceActionScripts: async () => [{ scriptId: "test", definitionHash: "a".repeat(64) }] } });
    const id = await startedAgentRun(harness, startInput({ workflow: workflow([{ id: "check", title: "Check", kind: "action", action: { type: "run-script", scriptId: "test" }, acceptanceCriteria: [{ text: "Tests pass" }] }]), consent: { checkIns: "when-stuck", permissionMode: "guided", authorizedEffectStageIds: ["check"] } }));
    // Wait for the real subprocess, rather than assuming it finishes within 300ms.
    await actionFinished;
    for (let attempt = 0; attempt < 30 && harness.current(id).status !== "blocked"; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10)); await harness.tick();
    }
    expect(harness.current(id)).toMatchObject({ status: "blocked", blockReason: "action-failed" });
    expect(harness.current(id).detail).toContain("exited with 7");
    expect(harness.aggregate(id).agentRun.state).not.toBe("completed");
  });
  test("a real unchanged Run script satisfies required checks; a later edit makes its evidence stale", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "stave-agent-run-check-"));
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
      git("init"); writeFileSync(join(cwd, "tracked.txt"), "original"); git("add", ".");
      git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "test: record workspace");
      const store = new AgentRunStore(new Database(":memory:"));
      let actionSettled!: () => void;
      const actionFinished = new Promise<void>((resolve) => { actionSettled = resolve; });
      const executeAction = createAgentRunActionExecutor({ store, scm: {} as AgentRunScmPort, resolveWorkspacePath: async () => cwd, runScript: async () => {
        const observed = await observeWorkspaceScript({ cwd, run: () => runCommandArgs({ cwd, command: process.execPath, commandArgs: ["-e", "process.exit(0)"] }) });
        return { ok: true, definitionHash: "a".repeat(64), exitCode: observed.result.code!, output: observed.result.stdout, verification: observed.verification };
      } });
      const performAction: typeof executeAction = async (request) => { try { return await executeAction(request); } finally { actionSettled(); } };
      const harness = createHarness({ store, workspacePath: cwd, performAction, extra: { listWorkspaceActionScripts: async () => [{ scriptId: "test", definitionHash: "a".repeat(64) }] } });
      const id = await startedAgentRun(harness, startInput({ workflow: workflow([{ ...DRAFT, role: "plan" }, { id: "check", title: "Check", kind: "action", action: { type: "run-script", scriptId: "test" }, acceptanceCriteria: [{ text: "Tests pass" }] }]), consent: { checkIns: "when-stuck", permissionMode: "guided", authorizedEffectStageIds: ["check"] } }));
      await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: { ...COMPLETE, acceptanceCriteria: [{ text: "Tests pass", status: "unverified" }] } });
      harness.endTurn("turn-1"); await harness.tick();
      await actionFinished;
      for (let attempt = 0; attempt < 30 && harness.aggregate(id).agentRun.state !== "completed"; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 10)); await harness.tick();
      }
      expect(harness.aggregate(id).agentRun.state).toBe("completed");
      const current = await harness.runtime.get({ agentRunId: id });
      expect(current.report?.stages[1]?.evidence[0]).toMatchObject({ outcome: "succeeded", exitCode: 0, freshness: "current" });
      expect(current.report?.acceptanceCriteria).toContainEqual(expect.objectContaining({ text: "Tests pass", status: "met" }));
      writeFileSync(join(cwd, "tracked.txt"), "changed after the check");
      const stale = await harness.runtime.get({ agentRunId: id });
      expect(stale.report?.stages[1]?.evidence[0]).toMatchObject({ freshness: "stale", exitCode: 0 });
      expect(stale.report?.acceptanceCriteria).toContainEqual(expect.objectContaining({ text: "Tests pass", status: "unverified" }));
      // Viewing changed work must not rewrite the check's original source revision.
      expect(harness.aggregate(id).stages[1]?.facts?.action).toEqual(current.stages[1]?.facts?.action);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
  const actionInput = () =>
    startInput({
      workflow: workflow([DRAFT, OPEN_PR]),
      consent: {
        checkIns: "when-stuck",
        permissionMode: "guided",
        authorizedEffectStageIds: ["open-pr"],
      },
    });

  async function reachAction(harness: ReturnType<typeof createHarness>) {
    const agentRunId = await startedAgentRun(harness, actionInput());
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await harness.tick();
    return agentRunId;
  }

  test("blocks with a sentence while this version cannot run the action", async () => {
    const harness = createHarness();
    const agentRunId = await reachAction(harness);
    expect(harness.current(agentRunId)).toMatchObject({
      stageId: "open-pr",
      status: "blocked",
      blockReason: "action-failed",
    });
    expect(harness.current(agentRunId).detail).toContain("cannot run");
  });

  test("records a successful action as verified evidence and completes the run", async () => {
    const outcome: ActionOutcome = {
      status: "succeeded",
      result: {
        type: "open-draft-pr",
        prUrl: "https://github.com/acme/app/pull/9",
        prNumber: 9,
        created: true,
      },
    };
    const harness = createHarness({ performAction: async () => outcome });
    const agentRunId = await reachAction(harness);
    const detail = await harness.runtime.get({ agentRunId });
    expect(detail.agentRun.state).toBe("completed");
    expect(detail.report?.links).toContainEqual({
      label: "Opened draft PR #9",
      url: "https://github.com/acme/app/pull/9",
      source: "stave",
    });
  });
});

describe("run runtime: turns an action asks for", () => {
  test("a repair turn counts against the cap, reports nothing, and hands back to the action", async () => {
    const outcomes: ActionOutcome[] = [
      {
        status: "needs-turn",
        reason: "repair-checks",
        prompt: "These checks fail on the pull request: unit tests.",
        detail: "Checks failed: unit tests.",
      },
      { status: "in-progress" },
      {
        status: "succeeded",
        result: { type: "watch-checks", outcome: "passed", checks: [{ name: "unit tests", state: "SUCCESS" }] },
      },
    ];
    let actionCalls = 0;
    const harness = createHarness({
      performAction: async () => outcomes[Math.min(actionCalls++, outcomes.length - 1)]!,
    });
    const agentRunId = await startedAgentRun(
      harness,
      startInput({
        workflow: workflow([
          DRAFT,
          { id: "watch", title: "Watch checks", kind: "action", action: { type: "watch-checks", repairAttempts: 2, timeoutMinutes: 30 } },
        ]),
        consent: { checkIns: "when-stuck", permissionMode: "guided", authorizedEffectStageIds: ["watch"] },
      }),
    );
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await harness.tick();

    expect(actionCalls).toBe(1);
    expect(harness.runCalls).toHaveLength(2);
    const repair = harness.runCalls[1]!;
    expect(repair.prompt).toContain("These checks fail on the pull request: unit tests.");
    expect(repair.agentRunStage).toMatchObject({ agentRunId, stageId: "watch", attempt: 1 });
    await expect(harness.runtime.reportStage({ agentRunKey: "key-turn-2", report: COMPLETE })).rejects.toThrow("host action result");
    await expect(harness.runtime.blockStage({ agentRunKey: "key-turn-2", block: { missing: "wait", kind: "external" } })).rejects.toThrow("host action result");
    await expect(harness.runtime.waitForEvent({ agentRunKey: "key-turn-2", request: { kind: "delegated_completion", target: "worker" } })).rejects.toThrow("host action");
    expect(repair.retrievedContextParts[0]?.content).toContain("Checks failed on the pull request");
    expect(harness.aggregate(agentRunId).agentRun.turnCount).toBe(2);
    expect(harness.current(agentRunId)).toMatchObject({ stageId: "watch", status: "running" });

    // The action is not called while the repair turn runs.
    await harness.tick();
    expect(actionCalls).toBe(1);

    harness.endTurn("turn-2");
    await harness.tick();
    expect(actionCalls).toBe(2);
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("running");
    await harness.tick();
    expect(actionCalls).toBe(3);
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("completed");
  });
});

describe("run runtime: announcements", () => {
  test("events written outside a transition tell the surface, such as a linked turn and observed checks", async () => {
    const harness = createHarness({
      performAction: async ({ aggregate }) => {
        // What Watch checks does while it waits.
        harness.store.recordEvent(
          aggregate.agentRun.id,
          { kind: "checks-observed", idempotencyKey: null, detail: { stageId: "watch", attempt: 1, kind: "pending" } },
          new Date(START),
        );
        return { status: "in-progress" };
      },
    });
    const agentRunId = await startedAgentRun(
      harness,
      startInput({
        workflow: workflow([
          DRAFT,
          { id: "watch", title: "Watch checks", kind: "action", action: { type: "watch-checks", repairAttempts: 1, timeoutMinutes: 30 } },
        ]),
        consent: { checkIns: "when-stuck", permissionMode: "guided", authorizedEffectStageIds: ["watch"] },
      }),
    );
    expect(harness.announcedKinds).toContain("turn-linked");
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.current(agentRunId).stageId).toBe("watch");
    expect(harness.announcedKinds.at(-1)).toBe("checks-observed");
  });
});

describe("run runtime: report actions", () => {
  test("adds the ended run's report to its pull request, and only then", async () => {
    let body = "## Summary\nAdds export.";
    const harness = createHarness({
      updatePullRequestBody: async ({ merge }) => {
        body = merge(body);
        return { ok: true, url: "https://github.com/acme/app/pull/7" };
      },
    });
    const agentRunId = await startedAgentRun(harness);
    await expect(harness.runtime.addReportToPullRequest({ agentRunId })).rejects.toThrow(
      "once the run ends",
    );
    await harness.runtime.cancel({ agentRunId });
    expect(await harness.runtime.addReportToPullRequest({ agentRunId })).toEqual({
      prUrl: "https://github.com/acme/app/pull/7",
    });
    expect(body).toContain("<!-- stave:mission-report -->");
    expect(body).toContain("Run cancelled");
    await harness.runtime.addReportToPullRequest({ agentRunId });
    expect(body.split("<!-- stave:mission-report -->")).toHaveLength(2);
  });
});

describe("run runtime: host dispatch", () => {
  test("returns refusals and invalid arguments as results rather than errors", async () => {
    const harness = createHarness();
    expect(
      await invokeAgentRunRuntime(harness.runtime, "get", { agentRunId: "missing" }),
    ).toMatchObject({ ok: false, code: "not-active" });
    const detail = await harness.runtime.startAgentRun(startInput());
    await harness.tick();
    expect(
      await invokeAgentRunRuntime(harness.runtime, "report-stage", {
        agentRunKey: "key-turn-1",
        report: { summary: "" },
      }),
    ).toMatchObject({ ok: false, code: "invalid-args" });
    expect(
      await invokeAgentRunRuntime(harness.runtime, "list", { workspaceId: "ws-1" }),
    ).toMatchObject({ ok: true, value: { agentRuns: [{ id: detail.agentRun.id }] } });
  });
});

describe("run runtime: agent runs", () => {
  const USER = {
    "claude-code": { claudePermissionMode: "default" as const },
    codex: { codexApprovalPolicy: "on-request" as const },
  };
  const ROUTE_SETTINGS = AgentRouteSettingsSchema.parse({
    routing: {
      autoRoutingEnabled: true,
      autoRoutingProfile: buildStarterProfile(DEFAULT_AUTO_ROUTING_PROFILE_ID),
    },
    classifier: null,
  });
  const AGENT = { model: { mode: "auto", taskClass: "implement" } } as AgentConfig;
  const runInput = () =>
    buildAgentRunStartInput({
      workspaceId: "ws-1",
      taskId: "task-1",
      agent: { name: "Implementer" },
      assignment: "Add CSV export to the billing page.",
      now: new Date(START),
    });

  test("persists route evidence and projects the exact linked turn's usage without accepting its stage", async () => {
    const turns: AgentRunTurnRow[] = [];
    const usage = { inputTokens: 12, outputTokens: 8, totalCostUsd: 0.2 };
    const harness = createHarness({ turns, extra: {
      routeAgentTurn: async () => {
        const route = await routeAgentRunTurn({ agent: AGENT, draft: { model: "opus", modelProviderId: "claude-code", claudeEffort: "high" },
          current: { providerId: "claude-code", model: "sonnet" }, settings: ROUTE_SETTINGS, prompt: "Implement the export.", history: [] });
        return { fingerprint: { providerId: "claude-code", model: route.model }, runtimeOptions: route.runtimeOptions,
          route: route.route, rationale: route.rationale, selection: route.selection };
      },
      readTurnUsage: ({ turnId }) => {
        const turn = turns.find((candidate) => candidate.id === turnId);
        return turn ? { completed: Boolean(turn.completedAt), usage: turn.completedAt ? usage : null } : null;
      },
      readObservedTurnEnding: () => "completed",
    } });
    const agentRunId = await startedAgentRun(harness, runInput());
    expect(harness.store.listEventsByKind(agentRunId, ["turn-started"])[0]?.detail.routeSelection)
      .toMatchObject({ source: "pinned", requestedEffort: "high", effortSource: "draft" });
    expect((await harness.runtime.get({ agentRunId })).routing?.[0])
      .toMatchObject({ turnId: "turn-1", turnOutcome: "running", usage: null, attemptStatus: "running" });
    harness.endTurn("turn-1");
    const detail = await harness.runtime.get({ agentRunId });
    expect(detail.routing?.[0]).toMatchObject({
      turnId: "turn-1", turnOutcome: "completed", attemptStatus: "running", usage, reportedCostUsd: 0.2,
      effectiveModel: null, effectiveEffort: null,
    });
    expect(detail.usage).toMatchObject({ turns: 1, measuredTurns: 1, inputTokens: 12, outputTokens: 8, costUsd: 0.2 });
    expect(detail.report).toBeNull();
    // A new runtime reads the persisted keyed evidence, not the old runtime's route object.
    const restored = createHarness({ store: harness.store, turns, extra: {
      readTurnUsage: () => ({ completed: true, usage }), readObservedTurnEnding: () => "completed",
    } });
    expect((await restored.runtime.get({ agentRunId })).routing?.[0])
      .toMatchObject({ turnId: "turn-1", selection: { source: "pinned", requestedEffort: "high" }, usage });
  });

  test("usage and Insights do not read terminal events, and missing evidence can arrive later", async () => {
    let reads = 0;
    let ending: "completed" | null = null;
    const harness = createHarness({ extra: {
      readTurnUsage: () => ({ completed: true, usage: { inputTokens: 10 } }),
      readTurnEnding: () => "stopped",
      readObservedTurnEnding: () => { reads += 1; return ending; },
    } });
    const agentRunId = await startedAgentRun(harness, runInput());
    // Startup returns detail; only compare reads after that return.
    const initialReads = reads;
    harness.runtime.readUsage({ agentRunId });
    await harness.runtime.getInsights();
    expect(reads).toBe(initialReads);
    expect((await harness.runtime.get({ agentRunId })).routing?.[0]?.turnOutcome).toBe("unknown");
    ending = "completed";
    expect((await harness.runtime.get({ agentRunId })).routing?.[0]?.turnOutcome).toBe("completed");
    const confirmedReads = reads;
    await harness.runtime.get({ agentRunId });
    expect(reads).toBe(confirmedReads);
  });

  test("invalid route evidence is omitted while the supervised dispatch is preserved", async () => {
    const harness = createHarness({ extra: {
      routeAgentTurn: async () => ({
        fingerprint: { providerId: "codex", model: "gpt-5.5" },
        runtimeOptions: { codexReasoningEffort: "high" }, route: "auto", rationale: "Existing route decision.",
        selection: { version: 999 } as unknown as AgentRunRouteSelection,
      }),
    } });
    const agentRunId = await startedAgentRun(harness, runInput());
    expect(harness.runCalls[0]).toMatchObject({ fingerprint: { providerId: "codex", model: "gpt-5.5" },
      runtimeOptions: { codexReasoningEffort: "high" } });
    expect(harness.store.listEventsByKind(agentRunId, ["turn-started"])[0]?.detail.routeSelection).toBeUndefined();
    expect((await harness.runtime.get({ agentRunId })).routing?.[0]?.selection).toBeNull();
  });

  function agentRunHarness(
    options: { store?: AgentRunStore; turns?: AgentRunTurnRow[]; turnPrefix?: string; releaseWhileRouting?: boolean } = {},
  ) {
    let draft: PromptDraftRuntimeOverrides = { autoRouting: true };
    let runsAsAgent = true;
    const endings = new Map<string, "completed" | "stopped" | "failed">();
    const router = createAgentRunRouter({
      readTask: async () => ({ providerId: "claude-code", model: "sonnet" }),
      readDraft: () => draft,
      readMessages: () => [],
      readSettings: () => ROUTE_SETTINGS,
      resolveWorkspacePath: async () => "/tmp/repo-ws",
      classify: async () => ({ ok: false }),
    });
    const harness = createHarness({
      ...options,
      userPermissionOptions: (providerId) => USER[providerId as keyof typeof USER],
      extra: {
        routeAgentTurn: (args) => {
          // The user picks a model while the turn is still being routed.
          if (options.releaseWhileRouting) runsAsAgent = false;
          return router({ ...args, agent: AGENT });
        },
        taskRunsAsAgent: () => runsAsAgent,
        readTurnEnding: (turnId) => endings.get(turnId) ?? "completed",
      },
    });
    return {
      ...harness,
      setDraft: (next: PromptDraftRuntimeOverrides) => {
        draft = next;
      },
      release: () => {
        runsAsAgent = false;
      },
      stopTurn: (turnId: string) => {
        endings.set(turnId, "stopped");
        harness.endTurn(turnId);
      },
    };
  }

  for (const restarted of [false, true]) test(`Retry keeps the original input after an unlinked first start (restart: ${restarted})`, async () => {
    const first = agentRunHarness();
    first.setRunError(new Error("provider unavailable before saving the prompt"));
    const questionReply = { requestId: "question-start", questions: [{ header: "Scope", question: "Which scope?", answer: "This task" }] };
    const id = await startedAgentRun(first, { ...runInput(), initialContext: { questionReply } });
    expect(first.current(id).status).toBe("stuck");
    expect(first.aggregate(id).agentRun.turnCount).toBe(1);
    expect(first.store.listEventsByKind(id, ["turn-linked"])).toHaveLength(0);
    const h = restarted ? agentRunHarness({ store: first.store, turns: first.turns }) : first;
    h.setRunError(null);
    if (restarted) { h.runtime.start(); await h.tick(); }
    await h.runtime.retryStage({ agentRunId: id, stageId: "work", attempt: 1 });
    await h.tick();
    expect(h.aggregate(id).agentRun.turnCount).toBe(2);
    expect(h.runCalls.at(-1)?.agentRunPrompt).toMatchObject({
      assignment: "Add CSV export to the billing page.", stageIndex: 0, isContinuation: false,
    });
    expect(h.store.listEventsByKind(id, ["turn-linked"])).toHaveLength(1);
    expect(h.runCalls.at(-1)?.initialContext?.questionReply).toEqual(questionReply);
    // Once a turn has landed, another Retry is a continuation, including after restart.
    await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { kind: "environment", missing: "Restore access", evidence: "The required service rejected the connection." } });
    h.endTurn("turn-1"); await h.tick();
    await h.runtime.retryStage({ agentRunId: id, stageId: "work", attempt: 2 });
    await h.tick();
    expect(h.runCalls.at(-1)?.agentRunPrompt?.isContinuation).toBe(true);
    expect(h.runCalls.at(-1)?.initialContext?.questionReply).toBeUndefined();
  });

  for (const status of ["blocked", "stuck"] as const) test(`Retry after ${status} marks the first-stage turn as a continuation`, async () => {
    const h = agentRunHarness();
    const id = await startedAgentRun(h, runInput());
    if (status === "blocked") {
      await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { kind: "environment", missing: "Restore access", evidence: "The required service rejected the connection." } });
      h.endTurn("turn-1"); await h.tick();
    } else {
      h.endTurn("turn-1"); await h.tick();
      h.endTurn("turn-2"); await h.tick();
    }
    expect(h.current(id).status).toBe(status);
    await h.runtime.retryStage({ agentRunId: id, stageId: "work", attempt: 1 });
    await h.tick();
    expect(h.runCalls.at(-1)?.agentRunStage?.attempt).toBe(2);
    expect(h.runCalls.at(-1)?.agentRunPrompt).toMatchObject({ stageIndex: 0, isContinuation: true });
    expect(h.runCalls.at(-1)?.prompt).toContain("Add CSV export to the billing page.");
  });

  test("the first turn starts on the routed model and resolves autonomous as the agent", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness, runInput());
    const expected = await routeAgentRunTurn({
      agent: AGENT,
      draft: { autoRouting: true },
      current: { providerId: "claude-code", model: "sonnet" },
      settings: ROUTE_SETTINGS,
      prompt: "Add CSV export to the billing page.",
      history: [],
    });
    expect(harness.runCalls).toHaveLength(1);
    const call = harness.runCalls[0]!;
    expect(call.fingerprint).toEqual({ providerId: expected.providerId, model: expected.model });
    expect(call.agentRunStage).toEqual({ agentRunId, stageId: "work", attempt: 1 });
    expect(call.prompt).toContain("Add CSV export to the billing page.");
    // The user row is marked as the run's prompt (and its stage), so it renders as the assignment from its first frame.
    expect(call.agentRunPrompt).toEqual({ agentRunId, assignment: "Add CSV export to the billing page.", stageIndex: 0, stageId: "work", isContinuation: false });
    // The run passes the user's settings; the agent actor makes them prompt-free.
    const root = "/tmp/repo-ws";
    expect(resolveTurnPolicy({ providerId: expected.providerId, actor: { kind: "chat" }, options: call.runtimeOptions, root }).autonomy).toBe("ask");
    expect(
      resolveTurnPolicy({ providerId: expected.providerId, actor: { kind: "agent", access: "full" }, options: call.runtimeOptions, root }).autonomy,
    ).toBe("autonomous");
    expect(harness.store.listEventsByKind(agentRunId, ["turn-started"])[0]?.detail).toMatchObject({
      route: "auto",
      model: `${expected.providerId}:${expected.model}`,
    });
  });

  test("a turn without a report gets the nudge, routed again, then the run is stuck and needs the user", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness, runInput());
    // The pin the user picked mid-run applies to the next host turn, and the
    // model it moves the task to is the route at work, not drift.
    harness.setDraft({ model: "opus", modelProviderId: "claude-code" });
    harness.setSnapshot({ model: "opus" });
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.runCalls[1]!.prompt).toContain('without reporting the stage "Work"');
    expect(harness.runCalls[1]!.agentRunPrompt).toEqual({ agentRunId, assignment: null, stageIndex: 0, stageId: "work", isContinuation: true });
    expect(harness.runCalls[1]!.fingerprint).toEqual({ providerId: "claude-code", model: "opus" });
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("running");

    harness.endTurn("turn-2");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    expect(harness.current(agentRunId).status).toBe("stuck");
    expect(
      agentRunWorkQueueLane({
        state: "running",
        pauseReason: null,
        currentStageStatus: harness.current(agentRunId).status,
        hasOpenPullRequestAwaitingReview: false,
      }),
    ).toBe("action-required");
  });

  test("a user turn steers the run, which continues after it on a routed turn", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness, runInput());
    harness.endTurn("turn-1");
    await harness.tick();
    harness.endTurn("turn-2");
    await harness.tick();
    expect(harness.current(agentRunId).status).toBe("stuck");

    harness.userTurn("user-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(2);
    harness.endTurn("user-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(3);
    expect(harness.runCalls[2]!.retrievedContextParts[0]?.content).toContain("The user replied during this stage");
    expect(harness.store.listEventsByKind(agentRunId, ["turn-started"]).at(-1)?.detail).toMatchObject({
      reason: "continue-after-user",
      route: "auto",
    });
  });

  test("completes only through the stage report", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness, runInput());
    await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    harness.endTurn("turn-1");
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("completed");
    expect(harness.runCalls).toHaveLength(1);
  });

  test("stopping the run's turn cancels the run instead of nudging", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness, runInput());
    harness.stopTurn("turn-1");
    await harness.tick();
    expect(harness.runCalls).toHaveLength(1);
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("cancelled");
    expect(harness.current(agentRunId)).toMatchObject({ status: "cancelled", detail: "You stopped the run." });
    expect(harness.store.listEventsByKind(agentRunId, ["agent-run-ended"])[0]?.detail).toMatchObject({ endedBy: "stopped" });
  });

  // Tars's takeover and pause stop the run's in-flight turn after holding the run.
  for (const [control, reason] of [["takeOver", "taken-over"], ["pause", "paused-by-user"]] as const) {
    test(`a ${control} that then stops the run's turn holds the run instead of ending it`, async () => {
      const harness = agentRunHarness();
      const agentRunId = await startedAgentRun(harness, runInput());
      await harness.runtime[control]({ agentRunId });
      harness.stopTurn("turn-1");
      await harness.tick();
      expect(harness.aggregate(agentRunId).agentRun).toMatchObject({ state: "paused", pauseReason: reason });
      expect(harness.store.listEventsByKind(agentRunId, ["agent-run-ended"])).toEqual([]);
      expect(harness.store.listEventsByKind(agentRunId, ["turn-interrupted"]).map((event) => event.detail.turnId)).toEqual(["turn-1"]);
      await harness.tick();
      expect(harness.aggregate(agentRunId).agentRun).toMatchObject({ state: "paused", pauseReason: reason });
      expect(harness.runCalls).toHaveLength(1);
    });

    test(`a resume right after a ${control} stopped the run's turn continues the stage`, async () => {
      const harness = agentRunHarness();
      const agentRunId = await startedAgentRun(harness, runInput());
      await harness.runtime[control]({ agentRunId });
      harness.stopTurn("turn-1");
      // Resumed before any tick saw the stopped turn.
      await harness.runtime.resume({ agentRunId });
      await harness.tick();
      expect(harness.aggregate(agentRunId).agentRun).toMatchObject({ state: "running", pauseReason: null });
      expect(harness.store.listEventsByKind(agentRunId, ["agent-run-ended"])).toEqual([]);
      expect(harness.runCalls).toHaveLength(2);
      expect(harness.store.listEventsByKind(agentRunId, ["turn-started"]).at(-1)?.detail).toMatchObject({ reason: "resume-after-restart" });
    });

    // The abort does not wait for the turn, so a quick resume can be recorded before it ends.
    test(`a ${control} whose stopped turn ends only after a resume still continues the stage`, async () => {
      const harness = agentRunHarness();
      const agentRunId = await startedAgentRun(harness, runInput());
      await harness.runtime[control]({ agentRunId });
      harness.advance();
      await harness.runtime.resume({ agentRunId });
      harness.stopTurn("turn-1");
      await harness.tick();
      expect(harness.aggregate(agentRunId).agentRun).toMatchObject({ state: "running", pauseReason: null });
      expect(harness.store.listEventsByKind(agentRunId, ["agent-run-ended"])).toEqual([]);
      expect(harness.store.listEventsByKind(agentRunId, ["turn-interrupted"]).map((event) => event.detail))
        .toEqual([expect.objectContaining({ turnId: "turn-1", reason: reason })]);
      expect(harness.runCalls).toHaveLength(2);
      // The continuation says why it continued, not that Stave restarted.
      const divider = buildAgentRunTurnDividers(await harness.runtime.get({ agentRunId }), (iso) => iso).get("turn-2");
      expect(divider).toContain(control === "takeOver" ? "continued after you handed it back" : "continued after the pause");
      // A run that ends after it was held reads as stopped, not as a failed turn.
      expect(countRunEvents(harness.store.listEventsByKind(agentRunId, ["turn-interrupted"])).turnFailures).toBe(0);
    });
  }

  test("moving the task to a model (Chat) cancels the run", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness, runInput());
    harness.release();
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("cancelled");
    expect(harness.current(agentRunId).detail).toBe("The task no longer runs as an agent.");
  });

  test("ending the task's agent ends its active agent run at once, and leaves legacy runs alone", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness, runInput());
    // The agent was replaced, so the task still runs as an agent: only the explicit end stops the run.
    expect(await harness.runtime.endAgentRunForTask({ taskId: "task-1" })).toBe(true);
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("cancelled");
    expect(await harness.runtime.endAgentRunForTask({ taskId: "task-1" })).toBe(false);

    const workflow = agentRunHarness();
    const workflowId = await startedAgentRun(workflow);
    expect(await workflow.runtime.endAgentRunForTask({ taskId: "task-1" })).toBe(false);
    expect(workflow.aggregate(workflowId).agentRun.state).toBe("running");
  });

  test("a release while the next turn is routed ends the run instead of starting that turn", async () => {
    const harness = agentRunHarness({ releaseWhileRouting: true });
    const agentRunId = await startedAgentRun(harness, runInput());
    expect(harness.runCalls).toHaveLength(0);
    expect(harness.aggregate(agentRunId).agentRun.state).toBe("cancelled");
  });

  test("a legacy run ignores the agent-run endings and pauses on drift as before", async () => {
    const harness = agentRunHarness();
    const agentRunId = await startedAgentRun(harness);
    harness.release();
    harness.setSnapshot({ model: "opus" });
    harness.stopTurn("turn-1");
    await harness.tick();
    expect(harness.aggregate(agentRunId).agentRun).toMatchObject({ state: "paused", pauseReason: "runtime-changed" });
    expect(harness.runCalls[0]!.fingerprint).toEqual({ providerId: "claude-code", model: "sonnet" });
  });

  test("an active run resumes after a restart on a routed turn", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const first = agentRunHarness({ store, turns });
    const agentRunId = await startedAgentRun(first, runInput());
    const restarted = agentRunHarness({ store, turns, turnPrefix: "resumed" });
    restarted.runtime.start();
    await restarted.tick();
    expect(restarted.aggregate(agentRunId).agentRun.origin).toBe("agent");
    expect(restarted.runCalls).toHaveLength(1);
    expect(restarted.runCalls[0]!.retrievedContextParts[0]?.content).toContain("Stave stopped while the previous turn");
    expect(store.listEventsByKind(agentRunId, ["turn-started"]).at(-1)?.detail).toMatchObject({
      reason: "resume-after-restart",
      route: "auto",
    });
  });
});

test("separate question rounds do not consume another turn's report allowance", async () => {
  const h = createHarness();
  const id = await startedAgentRun(h, startInput({ workflow: workflow([DRAFT]) }));
  for (let round = 1; round <= 5; round++) {
    await h.runtime.blockStage({ agentRunKey: `key-turn-${round}`, block: { missing: `Question ${round}`, kind: "input" } });
    h.endTurn(`turn-${round}`);
    await h.tick();
    h.userTurn(`reply-${round}`);
    h.endTurn(`reply-${round}`);
    await h.tick();
  }
  expect(h.current(id).reportRevision).toBe(5);
  await h.runtime.reportStage({ agentRunKey: "key-turn-6", report: COMPLETE });
  expect(h.current(id).reportRevision).toBe(6);
});

test("cancelling a run aborts its owned script", async () => {
  const store = new AgentRunStore(new Database(":memory:"));
  let scriptSignal: AbortSignal | undefined;
  const performAction = createAgentRunActionExecutor({
    store, scm: {} as never, resolveWorkspacePath: async () => "/tmp/workspace",
    runScript: async ({ signal }) => {
      scriptSignal = signal;
      await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
      return { ok: false, exitCode: -1 };
    },
  });
  const h = createHarness({ store, performAction });
  const id = await startedAgentRun(h, startInput({
    workflow: workflow([{ id: "script", title: "Script", kind: "action", action: { type: "run-script", scriptId: "check" } }]),
    consent: { checkIns: "when-stuck", permissionMode: "guided", authorizedEffectStageIds: ["script"] },
  }));
  expect(scriptSignal?.aborted).toBe(false);
  await h.runtime.cancel({ agentRunId: id });
  expect(scriptSignal?.aborted).toBe(true);
  expect(h.aggregate(id).agentRun.state).toBe("cancelled");
});

test("an ended run drops its cached turn ids and rebuilds them from events when read", async () => {
  const store = new AgentRunStore(new Database(":memory:"));
  const turnLinkedReads: string[] = [];
  const listEventsByKind = store.listEventsByKind.bind(store);
  store.listEventsByKind = ((agentRunId, kinds) => {
    if (kinds.length === 1 && kinds[0] === "turn-linked") turnLinkedReads.push(agentRunId);
    return listEventsByKind(agentRunId, kinds);
  }) as typeof store.listEventsByKind;
  const h = createHarness({ store, extra: { readTurnUsage: () => ({ completed: true, usage: { inputTokens: 10 } }) } });
  const id = await startedAgentRun(h);

  // While the run is active its turn ids stay cached across reads.
  await h.runtime.get({ agentRunId: id });
  const activeReads = turnLinkedReads.length;
  await h.runtime.get({ agentRunId: id });
  expect(turnLinkedReads).toHaveLength(activeReads);

  // Ending the run forgets them; the next detail read rebuilds them from events.
  await h.runtime.cancel({ agentRunId: id });
  const detail = await h.runtime.get({ agentRunId: id });
  expect(turnLinkedReads.length).toBeGreaterThan(activeReads);
  expect(detail.usage).toMatchObject({ turns: 1, inputTokens: 10 });
});

test("user replies attach to the active agent stage without repeating the assignment", async () => {
  const h = createHarness({ extra: { taskRunsAsAgent: () => true } });
  const id = await startedAgentRun(h, startInput({ origin: "agent", workflow: workflow([DRAFT]) }));
  await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Choose a storage policy", kind: "input" } });
  h.endTurn("turn-1");
  await h.tick();
  h.userTurn("reply-1");
  const reply = h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", turnId: "reply-1" });
  expect(reply?.agentRunStage).toMatchObject({ agentRunId: id, stageId: "draft", attempt: 1 });
  expect(reply?.context.content).toContain("Choose a storage policy");
  expect(reply?.context.content).toContain("Do not restart or repeat");
  // A reply inside a stage is still followed by English run instructions.
  expect(reply?.context.content).toContain(AGENT_RUN_REPLY_LANGUAGE_REMINDER);
  h.grants.set("reply-key", { ...reply!.agentRunStage, taskId: "task-1", turnId: "reply-1" });
  await h.runtime.blockStage({ agentRunKey: "reply-key", block: { missing: "Clarified choices; still awaiting selection", kind: "input" } });
  h.endTurn("reply-1");
  await h.tick();
  expect(h.runCalls).toHaveLength(1);
  expect(h.current(id).report?.turnId).toBe("reply-1");
});

test("active runs remain in bounded history responses", async () => {
  const h = createHarness();
  const id = await startedAgentRun(h);
  for (let index = 0; index < 3; index++) {
    const now = new Date(Date.parse(START) + (index + 1) * 60_000);
    const change = createAgentRun({ id: `finished-${index}`, input: startInput({ leadTaskId: `other-${index}` }),
      repositoryPath: "/tmp/repo", fingerprint: { providerId: "claude-code", model: "sonnet" }, now });
    change.agentRun.state = "completed";
    h.store.create(change, now);
  }
  expect((await h.runtime.list({ limit: 1, includeActive: true })).agentRuns.some((run) => run.id === id)).toBe(true);
});

test("Bridge loads pending expired runs outside the history limit and within the requested workspace", async () => {
  expect(AgentRunListArgsSchema.safeParse({ workspaceId: "ws", leadTaskId: "task", offset: 200 }).success).toBe(true);
  expect(AgentRunListArgsSchema.safeParse({ leadTaskId: "task" }).success).toBe(false);
  expect(AgentRunListArgsSchema.safeParse({ workspaceId: "ws", offset: 100 }).success).toBe(false);
  expect(AgentRunListArgsSchema.safeParse({ includeAttention: true }).success).toBe(true);
  expect(AgentRunListArgsSchema.safeParse({ includeAttention: "true" }).success).toBe(false);
  const h = createHarness();
  for (const [id, workspaceId, offset] of [["pending", "ws-1", 0], ["elsewhere", "ws-2", 1], ["recent", "ws-1", 2]] as const) {
    const now = new Date(Date.parse(START) + offset * 60_000);
    const change = createAgentRun({ id, input: startInput({ workspaceId, leadTaskId: id }), repositoryPath: "/tmp/repo",
      fingerprint: { providerId: "claude-code", model: "sonnet" }, now });
    change.agentRun.state = id === "recent" ? "completed" : "stopped";
    change.agentRun.stopReason = id === "recent" ? null : "expired";
    h.store.create(change, now);
  }
  expect((await h.runtime.list({ limit: 1 })).agentRuns.map((run) => run.id)).toEqual(["recent"]);
  expect((await h.runtime.list({ limit: 1, includeAttention: true })).agentRuns.map((run) => run.id)).toEqual(["recent", "elsewhere", "pending"]);
  expect((await h.runtime.list({ limit: 1, includeAttention: true, workspaceId: "ws-1" })).agentRuns.map((run) => run.id)).toEqual(["recent", "pending"]);
});

test("Stop bypasses a slow router and discards its late result before any dispatch", async () => {
  let enter!: () => void, finish!: (value: null) => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const routed = new Promise<null>((resolve) => { finish = resolve; });
  let signal: AbortSignal | undefined;
  const h = createHarness({ extra: { routeAgentTurn: (args) => { signal = args.signal; enter(); return routed; } } });
  const detail = await h.runtime.startAgentRun(startInput({ origin: "agent" }));
  await entered;
  try {
    await h.runtime.cancel({ agentRunId: detail.agentRun.id });
    expect(signal?.aborted).toBe(true);
    expect(h.aggregate(detail.agentRun.id).agentRun.state).toBe("cancelled");
    expect(h.aggregate(detail.agentRun.id).agentRun.turnCount).toBe(0);
  } finally { finish(null); }
  await h.tick();
  expect(h.runCalls).toHaveLength(0);
  expect(h.store.listEventsByKind(detail.agentRun.id, ["turn-started", "turn-linked"])).toHaveLength(0);
});

test("release bypasses a slow revision read without dispatch or provider failure", async () => {
  let enter!: () => void, finish!: (value: string) => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const revision = new Promise<string>((resolve) => { finish = resolve; });
  const h = createHarness({ extra: { readHeadSha: () => { enter(); return revision; } } });
  const detail = await h.runtime.startAgentRun(startInput({ origin: "agent" }));
  await entered;
  try {
    expect(await h.runtime.endAgentRunForTask({ taskId: "task-1" })).toBe(true);
    expect(h.aggregate(detail.agentRun.id).agentRun.state).toBe("cancelled");
  } finally { finish("abcdef0"); }
  await h.tick();
  expect(h.runCalls).toHaveLength(0);
  expect(h.store.listEventsByKind(detail.agentRun.id, ["turn-failed"])).toHaveLength(0);
});


test("pause cancels preparation and only a new resume can dispatch", async () => {
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  let signal: AbortSignal | undefined, reads = 0;
  const h = createHarness({ extra: { routeAgentTurn: (args) => {
    if (++reads > 1) return Promise.resolve(null);
    signal = args.signal; enter(); return new Promise<null>(() => {});
  } } });
  const detail = await h.runtime.startAgentRun(startInput({ origin: "agent" }));
  await entered;
  await h.runtime.pause({ agentRunId: detail.agentRun.id });
  expect(signal?.aborted).toBe(true);
  expect(h.aggregate(detail.agentRun.id).agentRun.state).toBe("paused");
  expect(h.runCalls).toHaveLength(0);
  await h.runtime.resume({ agentRunId: detail.agentRun.id });
  await h.tick();
  expect(h.runCalls).toHaveLength(1);
});

test("pause during Gateway key preparation prevents a late credential from dispatching or entering events", async () => {
  let reached!: () => void;
  const ready = new Promise<void>((resolve) => { reached = resolve; });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let signal: AbortSignal | undefined;
  const harness = createHarness({ extra: {
    prepareGatewayCredentials: async (args) => {
      signal = args.signal; reached(); await held;
      return { codex: { profileId: WORK, token: "late-fixture-key" } };
    },
  } });
  const created = await harness.runtime.startAgentRun(startInput());
  await ready;
  await harness.runtime.pause({ agentRunId: created.agentRun.id });
  expect(signal?.aborted).toBe(true);
  release(); await harness.tick();
  expect(harness.runCalls).toHaveLength(0);
  expect(harness.aggregate(created.agentRun.id).agentRun.turnCount).toBe(0);
  expect(JSON.stringify(harness.store.listRecentEvents(created.agentRun.id, 30))).not.toContain("late-fixture-key");
});

for (const conflict of [
  { activeTurnId: "user-turn" }, { pendingApprovalCount: 1 }, { pendingUserInputCount: 1 },
]) test(`preparation defers without charging a turn when attention changes: ${Object.keys(conflict)[0]}`, async () => {
  let enter!: () => void, finish!: (value: null) => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const route = new Promise<null>((resolve) => { finish = resolve; });
  const h = createHarness({ extra: { routeAgentTurn: () => { enter(); return route; } } });
  const detail = await h.runtime.startAgentRun(startInput({ origin: "agent" }));
  await entered;
  const tick = h.tick();
  h.setSnapshot(conflict);
  finish(null);
  await tick;
  expect(h.runCalls).toHaveLength(0);
  expect(h.aggregate(detail.agentRun.id).agentRun.turnCount).toBe(0);
  h.setSnapshot({ activeTurnId: null, pendingApprovalCount: 0, pendingUserInputCount: 0 });
  await h.tick();
  expect(h.runCalls).toHaveLength(1);
});

test("a new persisted Run event invalidates an old route before dispatch", async () => {
  let enter!: () => void, enterFresh!: () => void, finish!: (value: null) => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const fresh = new Promise<void>((resolve) => { enterFresh = resolve; });
  const route = new Promise<null>((resolve) => { finish = resolve; });
  let reads = 0;
  const h = createHarness({ extra: { routeAgentTurn: () => {
    if (++reads > 1) { enterFresh(); return new Promise<null>(() => {}); }
    enter(); return route;
  } } });
  const detail = await h.runtime.startAgentRun(startInput({ origin: "agent" }));
  await entered;
  const tick = h.tick();
  h.store.recordEvent(detail.agentRun.id, { kind: "user-turn", idempotencyKey: "new-intent", detail: { turnId: "user-1" } }, new Date(START));
  finish(null);
  await fresh;
  expect(h.runCalls).toHaveLength(0);
  expect(h.aggregate(detail.agentRun.id).agentRun.turnCount).toBe(0);
  await h.runtime.cancel({ agentRunId: detail.agentRun.id });
  await tick;
});

describe("Agent run team limits", () => {
  for (const providerId of ["codex", "claude-code"] as const) {
    test(`${providerId}: trusted Tars Automatic uses host admission, persisted policy and restart routing with global Auto off`, async () => {
      const host = createRoutingHostHarness();
      const light = providerId === "codex" ? "gpt-6-luna" : "claude-haiku-5-5";
      const strong = providerId === "codex" ? "gpt-6.2-sol" : "claude-opus-5-5";
      const extra = { freezeResources: host.freezeResources, routeConstrainedTurn: host.router };
      const h = createHarness({ store: host.runs, extra });
      h.setSnapshot({ providerId, model: light });
      const admitted = host.admitTars(startInput({ origin: "agent" }), providerId);
      const detail = await h.runtime.startAgentRun(admitted.input, undefined, admitted.admission);
      const id = detail.agentRun.id;
      await h.tick();
      expect(host.runs.resourceConfig(id)?.policy.autoRouting).toBe(true);
      expect(host.classified).toBe(1);
      expect(h.runCalls[0]!.fingerprint).toEqual({ providerId, model: strong });
      h.endTurn("turn-1"); h.runtime.stop();
      // A new store/runtime reads the recorded admission; no host identity is resubmitted.
      const restarted = createHarness({ store: new AgentRunStore(host.db), turns: h.turns, turnPrefix: "restarted", extra });
      restarted.setSnapshot({ providerId, model: light });
      await restarted.tick();
      expect(host.classified).toBe(2);
      expect(restarted.runCalls[0]!.fingerprint).toEqual({ providerId, model: strong });
      // Helper admission uses the production parent-policy wiring with no explicit override.
      expect(await host.router({ workspaceId: "ws-1", taskId: "child", parentTaskId: "task-1", providerId,
        model: light, prompt: "Implement a small change" })).toMatchObject({ route: "auto", fingerprint: { model: strong } });
      await restarted.runtime.cancel({ agentRunId: id }); host.db.close();
    });
    test(`${providerId}: ordinary composer Auto follows live global-off on continuation and restart`, async () => {
      const host = createRoutingHostHarness(); host.saveSettings(true);
      const model = providerId === "codex" ? "gpt-6-luna" : "claude-haiku-5-5";
      const extra = { freezeResources: host.freezeResources, routeConstrainedTurn: host.router };
      const h = createHarness({ store: host.runs, extra }); h.setSnapshot({ providerId, model });
      const id = await startedAgentRun(h, startInput({ origin: "agent", maxTurns: 10, routingIntent: { autoRouting: true } }));
      expect(host.runs.resourceConfig(id)?.policy).not.toHaveProperty("autoRouting");
      expect(host.classified).toBe(1);
      host.saveSettings(false);
      await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
      h.endTurn("turn-1"); await h.tick();
      expect(h.runCalls).toHaveLength(2); expect(host.classified).toBe(1);
      h.endTurn("turn-2"); h.runtime.stop();
      const restarted = createHarness({ store: new AgentRunStore(host.db), turns: h.turns, turnPrefix: "restarted", extra });
      restarted.setSnapshot({ providerId, model }); await restarted.tick();
      expect(restarted.runCalls).toHaveLength(1); expect(host.classified).toBe(1);
      expect(await host.router({ workspaceId: "ws-1", taskId: "child", parentTaskId: "task-1", providerId, model,
        prompt: "Implement a small change" })).toMatchObject({ route: "task-model" });
      await restarted.runtime.cancel({ agentRunId: id }); host.db.close();
    });
  }
  test("host admission with another responsibility's identity refuses before persisting resources or dispatch", async () => {
    const host = createRoutingHostHarness();
    const h = createHarness({ store: host.runs, extra: { freezeResources: host.freezeResources, routeConstrainedTurn: host.router } });
    const admitted = host.admitTars(startInput({ origin: "agent" }), "claude-code");
    await expect(h.runtime.startAgentRun({ ...admitted.input, workflow: { ...admitted.input.workflow, id: "unrelated-workflow" } },
      undefined, admitted.admission)).rejects.toThrow("owned run identity changed");
    expect(host.runs.listActiveAgentRuns()).toHaveLength(0); expect(h.runCalls).toHaveLength(0);
    host.db.close();
  });
  test("renderer routing intent and Tars-looking metadata cannot grant durable Auto admission", async () => {
    const host = createRoutingHostHarness();
    const h = createHarness({ store: host.runs, extra: { freezeResources: host.freezeResources, routeConstrainedTurn: host.router } });
    const admitted = host.admitTars(startInput({ origin: "agent" }), "claude-code");
    const detail = await h.runtime.startAgentRun(admitted.input); await h.tick();
    expect(host.runs.resourceConfig(detail.agentRun.id)?.policy).not.toHaveProperty("autoRouting");
    expect(host.classified).toBe(0);
    await h.runtime.cancel({ agentRunId: detail.agentRun.id }); host.db.close();
  });
  const policy = (providerId: "claude-code" | "codex", patch = {}) => ({
    version: 1 as const, profile: "balanced" as const, providerId,
    allowedModels: providerId === "codex" ? ["gpt-6.2-sol", "gpt-6-luna"] : ["claude-sonnet-5-5", "claude-opus-5-5"],
    modelLocked: false, effortLocked: false, initialEffort: "medium", teamTurns: 30,
    concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const,
    maxChanges: 2 as const, cooldownTurns: 2 as const, ...patch,
  });
  for (const providerId of ["codex", "claude-code"] as const) for (const taskClass of ["implement", "review"] as const) {
    test(`${providerId} ${taskClass}: primary host turns and stage replies enforce the Auto floor after a resource request`, async () => {
      const [strong, light] = providerId === "codex" ? ["gpt-6.2-sol", "gpt-6-luna"] : ["claude-opus-5-5", "claude-haiku-5-5"];
      const p = policy(providerId, { allowedModels: [strong, light] });
      const router = createConstrainedHostRouter({ assignment: () => ({ workspaceId: "ws-1", role: "primary", agent: { ...getBuiltinAgent("implementer")!, model: { mode: "auto", taskClass } } }) as AgentAssignment,
        settings: () => AgentRouteSettingsSchema.parse({ routing: { autoRoutingEnabled: true, autoRoutingProfile: buildStarterProfile("starter-quality-first") }, classifier: null }),
        profiles: () => [], cwd: async () => "/tmp/workspace", history: () => [], classify: async () => ({ ok: false }) });
      const setup = async () => {
        const h = createHarness({ extra: { freezeResources: () => p, routeConstrainedTurn: router } });
        h.setSnapshot({ providerId, model: strong! });
        const id = await startedAgentRun(h, startInput({ origin: "agent" }));
        await h.runtime.requestResources({ agentRunKey: "key-turn-1", request: { model: light!, effort: "medium", reason: "mechanical-step", rationale: "Small remaining step", evidenceRefs: ["turn-1"] } });
        return { h, id };
      };
      const automatic = await setup();
      automatic.h.endTurn("turn-1"); await automatic.h.tick();
      expect(automatic.h.runCalls.at(-1)?.fingerprint.model).toBe(strong!);
      expect(automatic.h.store.listEventsByKind(automatic.id, ["resource-decision"]).at(-1)?.detail).toMatchObject({ accepted: false, model: strong });
      const reply = await setup();
      await reply.h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { kind: "input", missing: "Confirm scope" } });
      reply.h.endTurn("turn-1"); await reply.h.tick(); reply.h.userTurn("reply-1");
      const prepared = reply.h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", providerId, turnId: "reply-1",
        composer: { model: "auto", effortPinned: false, requestedModel: strong!, requestedEffort: "medium", minimumTier: "balanced" } });
      expect(prepared?.runtimeOptions?.model).toBe(strong!);
      expect(prepared?.agentRunStage).toMatchObject({ agentRunId: reply.id, stageId: "draft", attempt: 1 });
      expect(reply.h.store.listEventsByKind(reply.id, ["resource-decision"]).at(-1)?.detail).toMatchObject({ accepted: false, model: strong });
      const hostReply = await setup();
      hostReply.h.endTurn("turn-1"); hostReply.h.userTurn("host-reply");
      expect(hostReply.h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", providerId, turnId: "host-reply" })?.runtimeOptions?.model).toBe(strong!);
      await automatic.h.runtime.cancel({ agentRunId: automatic.id }); await reply.h.runtime.cancel({ agentRunId: reply.id }); await hostReply.h.runtime.cancel({ agentRunId: hostReply.id });
    });
  }
  test("Adaptive Decision recommendations use frozen limits and are cancelled before spending a turn", async () => {
    const p = policy("codex");
    let calls = 0;
    const h = createHarness({ extra: { freezeResources: () => p, routeConstrainedTurn: async (input) => {
      calls++; expect(input.allowedModels).toEqual(p.allowedModels);
      return { fingerprint: { providerId: "codex", model: "gpt-6-luna" }, runtimeOptions: { codexReasoningEffort: "low" }, route: "auto", rationale: "Low complexity" };
    } } });
    h.setSnapshot({ providerId: "codex", model: p.allowedModels[0]! });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    expect(calls).toBe(1);
    expect(h.runCalls[0]!.fingerprint.model).toBe("gpt-6-luna");
    expect(h.store.listEventsByKind(id, ["resource-decision"])[0]?.detail).toMatchObject({ automatic: true, accepted: true });
    await h.runtime.cancel({ agentRunId: id });
    let entered!: () => void, finish!: () => void, observed: AbortSignal | undefined;
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const held = new Promise<void>((resolve) => { finish = resolve; });
    const stopped = createHarness({ extra: { freezeResources: () => p, routeConstrainedTurn: async (_, signal) => {
      observed = signal; entered(); await held; return { fingerprint: { providerId: "codex", model: "gpt-6-luna" }, runtimeOptions: {}, route: "auto", rationale: "Late" };
    } } });
    stopped.setSnapshot({ providerId: "codex", model: p.allowedModels[0]! });
    const start = await stopped.runtime.startAgentRun(startInput({ origin: "agent" }));
    await ready; await stopped.runtime.pause({ agentRunId: start.agentRun.id });
    expect(observed?.aborted).toBe(true); finish(); await stopped.tick();
    expect(stopped.runCalls).toHaveLength(0);
    expect(stopped.store.readResources(start.agentRun.id)?.spent).toBe(0);
  });
  for (const providerId of ["claude-code", "codex"] as const) test(`${providerId}: a grant proposal changes only the next turn and keeps provider/permissions`, async () => {
    const p = policy(providerId);
    const h = createHarness({ extra: { freezeResources: () => p, routeAgentTurn: async () => { throw new Error("Adaptive turns must not run the utility classifier"); } } });
    h.setSnapshot({ providerId, model: p.allowedModels[0]! });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    expect((await h.runtime.get({ agentRunId: id })).resources).toMatchObject({ spent: 1, remaining: 199 });
    await h.runtime.requestResources({ agentRunKey: "key-turn-1", request: { model: p.allowedModels[1], reason: "capability-mismatch", rationale: "The linked turn diagnosed a capability gap", evidenceRefs: ["turn-1"] } });
    expect(h.runCalls).toHaveLength(1);
    expect(h.runCalls[0]!.fingerprint.model).toBe(p.allowedModels[0]!);
    h.endTurn("turn-1"); await h.tick();
    expect(h.runCalls[1]!.fingerprint).toEqual({ providerId, model: p.allowedModels[1]! });
    expect(h.store.listEventsByKind(id, ["resource-decision"])[0]?.detail.accepted).toBe(true);
    expect((await h.runtime.get({ agentRunId: id })).resources?.spent).toBe(2);
    expect(h.runCalls[1]?.runtimeOptions).toMatchObject(providerId === "codex" ? { codexApprovalPolicy: "untrusted" } : { claudePermissionMode: "default" });
  });
  for (const providerId of ["claude-code", "codex"] as const) test(`${providerId}: a proposal made in a reply to a blocked stage escalates the stage's next turn`, async () => {
    // The light placement at stage start, then a block, then the user asks for the strongest model.
    const [strong, light] = providerId === "codex" ? ["gpt-6.2-sol", "gpt-6-luna"] : ["claude-opus-5-5", "claude-haiku-5-5"];
    const p = policy(providerId, { allowedModels: [strong, light] });
    const setup = () => {
      const h = createHarness({ extra: { freezeResources: () => p, routeConstrainedTurn: async () => ({
        fingerprint: { providerId, model: light }, runtimeOptions: {}, route: "auto", rationale: "low complexity → bounded" }) } });
      h.setSnapshot({ providerId, model: strong });
      return h;
    };
    const reply = (h: ReturnType<typeof createHarness>, turnId: string) => {
      h.userTurn(turnId);
      const admitted = h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", turnId, providerId })!;
      // What the provider runtime does for a stage reply: a grant for this turn.
      h.grants.set(`key-${turnId}`, { ...admitted.agentRunStage, turnId, taskId: "task-1" });
      return admitted;
    };
    const ask = { model: strong, reason: "capability-mismatch" as const, rationale: "The user asked for the strongest model for a full review", evidenceRefs: ["reply-1"] };
    const blocked = async () => {
      const h = setup();
      const id = await startedAgentRun(h, startInput({ origin: "agent" }));
      expect(h.runCalls[0]!.fingerprint.model).toBe(light);
      await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Scope of the review", kind: "input" } });
      h.endTurn("turn-1"); await h.tick();
      expect(h.current(id).status).toBe("blocked");
      expect(reply(h, "reply-1").runtimeOptions?.model).toBe(light);
      await expect(h.runtime.requestResources({ agentRunKey: "key-reply-1", request: ask })).resolves.toEqual({ recorded: true });
      return { h, id };
    };

    // The reply ends without a report: the continuation turn decides the proposal.
    const continued = await blocked();
    continued.h.endTurn("reply-1"); await continued.h.tick();
    expect(continued.h.runCalls[1]!.fingerprint).toEqual({ providerId, model: strong });
    expect(continued.h.store.listEventsByKind(continued.id, ["resource-decision"]).at(-1)?.detail)
      .toMatchObject({ accepted: true, model: strong, reason: "capability-mismatch" });

    // The reply blocks again: the user's next reply runs on the new route.
    const reblocked = await blocked();
    await reblocked.h.runtime.blockStage({ agentRunKey: "key-reply-1", block: { missing: "Run the review on the strongest model", kind: "input" } });
    reblocked.h.endTurn("reply-1"); await reblocked.h.tick();
    expect(reblocked.h.runCalls).toHaveLength(1);
    expect(reply(reblocked.h, "reply-2").runtimeOptions?.model).toBe(strong);
    expect(reblocked.h.store.listEventsByKind(reblocked.id, ["resource-decision"]).at(-1)?.detail)
      .toMatchObject({ accepted: true, model: strong, linkedTurnCount: 2 });
    // The decision is recorded once, however often the reply is admitted.
    reblocked.h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", turnId: "reply-2", providerId });
    expect(reblocked.h.store.listEventsByKind(reblocked.id, ["resource-decision"])).toHaveLength(2);
  });
  test("a linked user reply records its admitted effort on the Tars work card", async () => {
    const model = "gpt-6.2-sol";
    const turns: AgentRunTurnRow[] = [];
    const h = createHarness({ turns, extra: {
      freezeResources: () => policy("codex"),
      routeConstrainedTurn: async () => ({
        route: "auto", rationale: "standard", fingerprint: { providerId: "codex", model },
        runtimeOptions: { codexReasoningEffort: "medium" },
        selection: { version: 1, source: "heuristic", previous: { providerId: "codex", model },
          selected: { providerId: "codex", model }, requestedEffort: "medium", effortSource: "auto",
          inputs: { quota: "not-provided", catalog: "frozen", availability: "not-provided" } },
      }),
      readTurnUsage: ({ turnId }) => {
        const turn = turns.find((candidate) => candidate.id === turnId);
        return turn ? { completed: Boolean(turn.completedAt), usage: null } : null;
      },
      readObservedTurnEnding: () => "completed",
    } });
    h.setSnapshot({ providerId: "codex", model });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    const card = { state: "running" as const, agentRunId: id };
    expect(describeTarsModelSelection(card, await h.runtime.get({ agentRunId: id }))).toBe("GPT-6.2 Sol · Medium");
    await h.runtime.requestResources({ agentRunKey: "key-turn-1", request: {
      effort: "high", reason: "capability-mismatch", rationale: "Review requires more reasoning", evidenceRefs: ["turn-1"],
    } });
    h.endTurn("turn-1");
    const turnId = "reply-1";
    h.userTurn(turnId);
    const args = { taskId: "task-1", workspaceId: "ws-1", turnId, providerId: "codex",
      composer: { model: "auto", effortPinned: false, requestedModel: model, requestedEffort: "medium" } satisfies AgentRunReplyComposer };
    const reply = h.runtime.prepareUserTurn(args);
    expect(reply?.runtimeOptions).toMatchObject({ model, codexReasoningEffort: "high" });
    expect(reply?.routeNote).toEqual({ model });
    h.runtime.prepareUserTurn(args);
    const detail = await h.runtime.get({ agentRunId: id });
    expect(detail.routing?.map((route) => [route.turnId, route.latestInAttempt])).toEqual([
      ["turn-1", false], [turnId, true],
    ]);
    expect(describeTarsModelSelection(card, detail)).toBe("GPT-6.2 Sol · High");
    await h.runtime.cancel({ agentRunId: id });
  });

  for (const providerId of ["claude-code", "codex"] as const) test(`${providerId}: a reply follows a composer pin and weighs the composer's Auto pick`, async () => {
    const [strong, light] = providerId === "codex" ? ["gpt-6.2-sol", "gpt-6-luna"] : ["claude-opus-5-5", "claude-haiku-5-5"];
    const p = policy(providerId, { allowedModels: [strong, light] });
    let classified = 0;
    const setup = async () => {
      const h = createHarness({ extra: { freezeResources: () => p, routeConstrainedTurn: async () => {
        classified++;
        return { fingerprint: { providerId, model: light }, runtimeOptions: {}, route: "auto", rationale: "low complexity → bounded" };
      } } });
      h.setSnapshot({ providerId, model: strong });
      const id = await startedAgentRun(h, startInput({ origin: "agent" }));
      await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Scope", kind: "input" } });
      h.endTurn("turn-1"); await h.tick();
      return { h, id };
    };
    const reply = (h: ReturnType<typeof createHarness>, turnId: string, composer: AgentRunReplyComposer) => {
      h.userTurn(turnId);
      return h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", turnId, providerId, composer });
    };

    // Auto picked the stronger model for the reply (the classifier saw a harder task): the step-up runs at once.
    const auto = await setup();
    const stepped = reply(auto.h, "reply-1", { model: "auto", effortPinned: false, requestedModel: strong, rationale: "implement, medium complexity → standard" });
    expect(stepped?.runtimeOptions?.model).toBe(strong);
    expect(stepped?.routeNote).toEqual({ model: strong });
    expect(auto.h.store.listEventsByKind(auto.id, ["resource-decision"]).at(-1)?.detail).toMatchObject({ automatic: true, accepted: true, model: strong });
    // Auto steps back down on the next reply: the placement and the step-up spent both changes, so the
    // stronger model stays, and the route line says why.
    auto.h.endTurn("reply-1");
    const held = reply(auto.h, "reply-2", { model: "auto", effortPinned: false, requestedModel: light });
    expect(held?.runtimeOptions?.model).toBe(strong);
    expect(held?.routeNote).toEqual({ model: strong, cause: "change-limit" });
    // With only the effort pinned, Auto still picks the model, so a declined pick still says why.
    auto.h.endTurn("reply-2");
    const effortOnly = reply(auto.h, "reply-3", { model: "auto", effortPinned: true, requestedModel: light, requestedEffort: "high" });
    expect(effortOnly?.runtimeOptions).toMatchObject({ model: strong, ...(providerId === "codex" ? { codexReasoningEffort: "high" } : { claudeEffort: "high" }) });
    expect(effortOnly?.routeNote).toEqual({ model: strong, cause: "change-limit" });

    // A composer pin wins at once and holds for the supervised turns after it, without classifying them.
    const pin = await setup();
    const pinned = reply(pin.h, "reply-1", { model: "pinned", effortPinned: false, requestedModel: strong });
    expect(pinned?.runtimeOptions?.model).toBe(strong);
    expect(pin.h.store.listEventsByKind(pin.id, ["resource-decision"]).at(-1)?.detail).toMatchObject({ source: "composer", modelPinned: true, model: strong });
    const before = classified;
    pin.h.endTurn("reply-1"); await pin.h.tick();
    expect(pin.h.runCalls.at(-1)!.fingerprint.model).toBe(strong);
    expect(classified).toBe(before);
    // Back on Auto, the run adapts again from the pinned model.
    pin.h.endTurn(`turn-${pin.h.runCalls.length}`);
    reply(pin.h, "reply-2", { model: "auto", effortPinned: false, requestedModel: strong });
    expect(pin.h.store.listEventsByKind(pin.id, ["resource-decision"]).some((row) => row.detail.source === "composer" && row.detail.modelPinned === false)).toBe(true);

    // A pin this run's provider cannot run refuses the reply with a sentence the user can act on.
    const foreign = await setup();
    expect(() => reply(foreign.h, "reply-1", { model: "pinned", effortPinned: false, requestedModel: providerId === "codex" ? "claude-opus-5-5" : "gpt-6.2-sol" }))
      .toThrow("not available");
    expect(foreign.h.store.readResources(foreign.id)?.spent).toBe(1);
  });
  test("a reply admitted twice keeps the route decided the first time", async () => {
    // The start places the run on another model of the same rung, which starts the cooldown.
    const p = policy("codex", { allowedModels: ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-luna"] });
    const h = createHarness({ extra: { freezeResources: () => p, routeConstrainedTurn: async () => ({
      fingerprint: { providerId: "codex", model: "gpt-6.2-sol" }, runtimeOptions: {}, route: "auto", rationale: "standard" }) } });
    h.setSnapshot({ providerId: "codex", model: "gpt-6.2-astra" });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Scope", kind: "input" } });
    h.endTurn("turn-1"); await h.tick();
    // Only one turn ran since the start, so a step-down to the light model waits for the cooldown.
    const args = { taskId: "task-1", workspaceId: "ws-1", turnId: "reply-1", providerId: "codex" as const,
      composer: { model: "auto" as const, effortPinned: false, requestedModel: "gpt-6-luna" } };
    h.userTurn("reply-1");
    expect(h.runtime.prepareUserTurn(args)?.runtimeOptions?.model).toBe("gpt-6.2-sol");
    // Admitted again, the reply now counts as a linked turn, yet the refusal recorded for it stands.
    expect(h.runtime.prepareUserTurn(args)?.runtimeOptions?.model).toBe("gpt-6.2-sol");
    expect(h.store.listEventsByKind(id, ["resource-decision"]).filter((row) => row.idempotencyKey?.includes("reply-1"))).toHaveLength(1);
  });
  test("a resource proposal is refused once its stage attempt moved on, not while the stage waits", async () => {
    const p = policy("claude-code");
    const h = createHarness({ extra: { freezeResources: () => p } });
    h.setSnapshot({ model: p.allowedModels[0]! });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    const request = { model: p.allowedModels[1], reason: "capability-mismatch" as const, rationale: "gap", evidenceRefs: ["turn-1"] };
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    h.endTurn("turn-1"); await h.tick();
    expect(h.current(id).stageId).toBe(POLISH.id);
    h.grants.set("key-turn-1", { agentRunId: id, stageId: "draft", attempt: 1, turnId: "turn-1", taskId: "task-1" });
    await expect(h.runtime.requestResources({ agentRunKey: "key-turn-1", request })).rejects.toThrow("stale");
  });
  test("pins and foreign-stage evidence refuse escalation, and refusal is recorded once", async () => {
    const p = policy("claude-code", { modelLocked: true });
    const h = createHarness({ extra: { freezeResources: () => p } });
    h.setSnapshot({ model: p.allowedModels[0]! });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    await h.runtime.requestResources({ agentRunKey: "key-turn-1", request: { model: p.allowedModels[1], reason: "capability-mismatch", rationale: "gap", evidenceRefs: ["other-stage-turn"] } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.runCalls[1]!.fingerprint.model).toBe(p.allowedModels[0]!);
    expect(h.store.listEventsByKind(id, ["resource-decision"])).toHaveLength(1);
    expect(h.store.listEventsByKind(id, ["resource-decision"])[0]?.detail).toMatchObject({ accepted: false, reason: "Evidence must name turns linked to this stage attempt." });
    h.endTurn("turn-2"); await h.tick();
    await h.runtime.retryStage({ agentRunId: id, stageId: "draft", attempt: 1 }); await h.tick();
    expect(h.store.listEventsByKind(id, ["resource-decision"])).toHaveLength(1);
  });
  test("a team that froze a one-turn budget keeps working past it, and a person's reply spends no shared turn", async () => {
    const h = createHarness({ extra: { freezeResources: () => policy("claude-code", { teamTurns: 1 }) } });
    const id = await startedAgentRun(h, startInput({ origin: "agent", maxTurns: 1 }));
    h.endTurn("turn-1"); await h.tick();
    // The saved budget no longer refuses the reminder turn: only the shared guard against loops would.
    expect(h.runCalls).toHaveLength(2);
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "running", pauseReason: null, turnCount: 2 });
    expect(h.store.readResources(id)).toMatchObject({ teamTurns: AGENT_RUN_LIMITS.safetyTurnCeiling, spent: 2 });
    h.endTurn("turn-2"); await h.tick();
    expect(h.runtime.prepareUserTurn({ taskId: "task-1", turnId: "reply" })).not.toBeNull();
    expect(h.store.readResources(id)?.spent).toBe(2);
  });
  test("a reply the run refused never continues the stage, counts as a reply or replays the stage prompt", async () => {
    const turns: AgentRunTurnRow[] = [];
    const store = new AgentRunStore(new Database(":memory:"));
    const extra = { freezeResources: () => policy("claude-code") };
    const h = createHarness({ store, turns, extra });
    h.setSnapshot({ model: "claude-sonnet-5-5" });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Confirm the panel button renders", kind: "input" } });
    h.endTurn("turn-1");
    await h.tick();
    expect(h.current(id).status).toBe("blocked");
    expect(h.runCalls).toHaveLength(1);

    // A macro pinned to Codex is sent into the Claude run: the run refuses the
    // reply, and the provider runtime ends that turn failed before any output.
    h.userTurn("macro-reply");
    expect(() => h.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", turnId: "macro-reply", providerId: "codex" }))
      .toThrow("keeps the provider it started on");
    h.endTurn("macro-reply", { outcome: "failed", outputObserved: false });
    await h.tick();
    expect(h.runCalls).toHaveLength(1);
    expect(store.listEventsByKind(id, ["user-turn"])).toHaveLength(0);
    expect(h.current(id).status).toBe("blocked");
    // The refused turn is read from the turns table, so a restart skips it too.
    const restarted = createHarness({ store, turns, turnPrefix: "after", extra });
    await restarted.tick();
    expect(restarted.runCalls).toHaveLength(0);
    expect(store.listEventsByKind(id, ["user-turn"])).toHaveLength(0);

    // A user turn that ran outside the run, even one that failed after its
    // output, is still the guidance the run continues after.
    restarted.userTurn("chat-reply");
    restarted.endTurn("chat-reply", { outcome: "failed", outputObserved: true });
    await restarted.tick();
    expect(restarted.runCalls).toHaveLength(1);
    expect(store.listEventsByKind(id, ["turn-started"]).at(-1)?.detail.reason).toBe("continue-after-user");
    expect(store.listEventsByKind(id, ["user-turn"]).map((event) => event.detail.turnId)).toEqual(["chat-reply"]);
  });
  test("a person's reply in a primary run spends no shared turn", async () => {
    const h = createHarness({ extra: { freezeResources: () => policy("claude-code") } });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    h.endTurn("turn-1");
    const reply = { taskId: "task-1", turnId: "user-reply" };
    expect(h.runtime.prepareUserTurn(reply)).not.toBeNull(); h.runtime.prepareUserTurn(reply);
    expect(h.store.readResources(id)?.spent).toBe(1);
    expect(h.store.listEventsByKind(id, ["turn-linked"]).filter((event) => event.detail.turnId === "user-reply")).toHaveLength(1);
    await h.runtime.pause({ agentRunId: id });
    // A paused run takes no reply: the user's message is a plain turn outside the run.
    expect(h.runtime.prepareUserTurn({ ...reply, turnId: "new-reply" })).toBeNull();
    expect(h.store.readResources(id)?.spent).toBe(1);
  });
  const rememberCodexEfforts = (account: string, efforts: string[]) => rememberAdaptiveCatalog(account, {
    providerId: "codex", ok: true, detail: "Observed model support",
    models: [{ model: "gpt-6.2-sol", displayName: "Sol", description: "", hidden: false, isDefault: true,
      defaultEffort: "medium", supportedEfforts: efforts }],
  }, Date.parse(START));
  test("initial pins respect the fresh account catalog, but not another account or expired facts", async () => {
    const account = "initial-catalog-account";
    const p = policy("codex", { initialEffort: "ultra", effortLocked: true, accountProfileId: account });
    const h = createHarness({ extra: { freezeResources: () => p } });
    h.setSnapshot({ providerId: "codex", model: p.allowedModels[0]! });
    rememberCodexEfforts(account, ["medium"]);
    await expect(h.runtime.startAgentRun(startInput({ origin: "agent" }))).rejects.toThrow("does not support");
    expect(h.store.listActiveAgentRuns()).toHaveLength(0);
    expect(h.runCalls).toHaveLength(0);
    h.advance(300_001);
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    expect(h.runCalls[0]?.runtimeOptions.codexReasoningEffort).toBe("ultra");
    await h.runtime.cancel({ agentRunId: id });
    const other = createHarness({ extra: { freezeResources: () => ({ ...p, accountProfileId: "different-catalog-account" }) } });
    other.setSnapshot({ providerId: "codex", model: p.allowedModels[0]! });
    await startedAgentRun(other, startInput({ origin: "agent" }));
    expect(other.runCalls[0]?.runtimeOptions.codexReasoningEffort).toBe("ultra");
  });
  test("a proposal cannot accept statically supported effort excluded by the account catalog", async () => {
    const account = "proposal-catalog-account";
    const p = policy("codex", { accountProfileId: account });
    const h = createHarness({ extra: { freezeResources: () => p } });
    h.setSnapshot({ providerId: "codex", model: p.allowedModels[0]! });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    await h.runtime.requestResources({ agentRunKey: "key-turn-1", request: { effort: "ultra", reason: "capability-mismatch",
      rationale: "Deeper reasoning requested", evidenceRefs: ["turn-1"] } });
    rememberCodexEfforts(account, ["medium", "high"]);
    h.endTurn("turn-1"); await h.tick();
    expect(h.runCalls[1]?.runtimeOptions.codexReasoningEffort).toBe("medium");
    expect(h.store.listEventsByKind(id, ["resource-decision"])[0]?.detail)
      .toMatchObject({ accepted: false, reason: "The model does not support that effort." });
  });
  test("newly unsupported current effort blocks supervised turns and replies before charging", async () => {
    const account = "current-catalog-account";
    const p = policy("codex", { initialEffort: "ultra", effortLocked: true, accountProfileId: account });
    const h = createHarness({ extra: { freezeResources: () => p } });
    h.setSnapshot({ providerId: "codex", model: p.allowedModels[0]! });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    rememberCodexEfforts(account, ["medium", "high"]);
    h.endTurn("turn-1"); await h.tick();
    expect(h.runCalls).toHaveLength(1);
    expect(h.current(id).status).toBe("stuck");
    expect(h.store.readResources(id)?.spent).toBe(1);
    expect(() => h.runtime.prepareUserTurn({ taskId: "task-1", providerId: "codex", turnId: "unsupported-reply" })).toThrow("does not support");
    expect(h.store.readResources(id)?.spent).toBe(1);
    expect(h.store.listEventsByKind(id, ["turn-linked"])).toHaveLength(1);
    rememberCodexEfforts(account, ["medium", "ultra"]);
    expect(h.runtime.prepareUserTurn({ taskId: "task-1", providerId: "codex", turnId: "restored-reply" })?.runtimeOptions)
      .toMatchObject({ codexReasoningEffort: "ultra", codexAccountProfileId: account });
    // The admitted reply is a person's turn: it spends no shared turn.
    expect(h.store.readResources(id)?.spent).toBe(1);
  });
});

test.each([false, true])("a parent report predating helper settlement requires an integration turn (past its saved max turns: %s)", async (atCap) => {
  const policy = { version: 1 as const, profile: "balanced" as const, providerId: "claude-code" as const,
    allowedModels: ["sonnet"], modelLocked: true, effortLocked: true, initialEffort: "medium", teamTurns: 30,
    concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
  const h = createHarness({ extra: { freezeResources: () => policy } });
  const id = await startedAgentRun(h, startInput({ origin: "agent", workflow: workflow([DRAFT]), ...(atCap ? { maxTurns: 1 } : {}) }));
  const reserved = h.store.reserveChildResources({ parentTaskId: "task-1", expectedRootRunId: id, childRunId: "helper", executionId: "exec", requestedTurns: 4, now: new Date(START) })!;
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  h.endTurn("turn-1"); h.setActiveDelegated(1); await h.tick();
  expect(h.runCalls).toHaveLength(1);
  h.store.releaseResourceReservation(reserved.link, new Date(START)); h.setActiveDelegated(0); await h.tick();
  // A saved max turns of 1 no longer pauses the run for a person before it integrates.
  expect(h.runCalls).toHaveLength(2);
  expect(h.runCalls[1]?.prompt).toContain("Integrate the final helper outcomes");
  expect(h.runCalls[1]?.agentRunStage).toMatchObject({ agentRunId: id, stageId: "draft", attempt: 1 });
  expect(h.aggregate(id).agentRun.state).toBe("running");
  await h.runtime.reportStage({ agentRunKey: "key-turn-2", report: COMPLETE }); h.endTurn("turn-2"); await h.tick();
  expect(h.aggregate(id).agentRun.state).toBe("completed");
});

test.each([false, true])("a parent report after helper settlement completes without another turn (earlier report: %s)", async (earlierReport) => {
  const policy = { version: 2 as const, profile: "balanced" as const, providerId: "claude-code" as const,
    allowedModels: ["sonnet"], modelLocked: true, effortLocked: true, initialEffort: "medium", teamTurns: 30,
    concurrentHelpers: 3, totalHelpers: 8, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
  const h = createHarness({ extra: { freezeResources: () => policy } });
  const id = await startedAgentRun(h, startInput({ origin: "agent", workflow: workflow([DRAFT]) }));
  const reserved = h.store.reserveChildResources({ parentTaskId: "task-1", expectedRootRunId: id, childRunId: "helper", executionId: "exec", requestedTurns: 4, now: new Date(START) })!;
  if (earlierReport) await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  // The lead awaited its helper and incorporated the result in the same turn.
  // Event sequence, not wall-clock timestamps, orders settlement and reporting.
  h.store.releaseResourceReservation(reserved.link, new Date(START));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  h.endTurn("turn-1");
  await h.tick();
  expect(h.aggregate(id).agentRun.state).toBe("completed");
  expect(h.runCalls).toHaveLength(1);
  expect(h.store.readResources(id)?.spent).toBe(1);
});

test("root Stop cancels the exact child and releases unused capacity without refunding spent turns", async () => {
  const stops: string[] = [];
  const p = { version: 1 as const, profile: "balanced" as const, providerId: "claude-code" as const,
    allowedModels: ["sonnet"], modelLocked: true, effortLocked: true, initialEffort: "medium", teamTurns: 30,
    concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
  const h = createHarness({ extra: { freezeResources: () => p, stopResourceTask: async ({ taskId }) => { stops.push(taskId); } } });
  const id = await startedAgentRun(h, startInput({ origin: "agent" }));
  const reservation = h.store.reserveChildResources({ parentTaskId: "task-1", expectedRootRunId: id, childRunId: "child", executionId: "exact", requestedTurns: 4, now: new Date(START) })!;
  const change = createAgentRun({ id: "child", input: startInput({ leadTaskId: "child-task", origin: "agent" }), repositoryPath: "/tmp/repo",
    fingerprint: { providerId: "claude-code", model: "sonnet" }, now: new Date(START) });
  change.events[0]!.detail = { ...change.events[0]!.detail, resources: p, resourceLink: reservation.link };
  change.events[0]!.idempotencyKey = "child:started";
  h.store.create(change, new Date(START)); h.store.consumeResourceTurn("child", "child-1", new Date(START));
  await h.runtime.cancel({ agentRunId: id });
  expect(h.store.getAggregate("child")?.agentRun.state).toBe("cancelled"); expect(stops).toEqual(["child-task"]);
  expect(h.store.readResources(id)).toMatchObject({ spent: 2, reserved: 0, activeHelpers: 0, helpersLaunched: 1 });
  expect(h.store.consumeResourceTurn("child", "child-2", new Date(START))).toBe(false);
});

test("cached quota admits a healthy same-account turn and replies cannot change its provider/account", async () => {
  const p = { version: 1 as const, profile: "balanced" as const, providerId: "claude-code" as const,
    allowedModels: ["sonnet"], modelLocked: true, effortLocked: true, initialEffort: "medium", accountProfileId: "quota-regression-account", teamTurns: 30,
    concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
  const snapshot = emptyRateLimitsSnapshot();
  snapshot.claude = { ...snapshot.claude, source: "oauth", session: { usedPercent: 20, resetsAt: Date.parse(START) / 1000 + 3600 } };
  rememberAdaptiveQuota(snapshot, { observedAt: START, providerId: "claude-code", accountProfileId: p.accountProfileId,
    claudeAccountProfileId: p.accountProfileId, codexAccountProfileId: "system-default", source: "sdk" });
  const h = createHarness({ extra: { freezeResources: () => p } });
  const id = await startedAgentRun(h, startInput({ origin: "agent" }));
  expect(h.runCalls).toHaveLength(1); h.endTurn("turn-1"); await h.tick(); expect(h.runCalls).toHaveLength(2);
  expect(() => h.runtime.prepareUserTurn({ taskId: "task-1", providerId: "codex", turnId: "forged" })).toThrow("provider");
  expect(h.store.readResources(id)?.spent).toBe(2);
  expect(h.runtime.prepareUserTurn({ taskId: "task-1", providerId: "claude-code", turnId: "reply" })?.runtimeOptions)
    .toMatchObject({ claudeAccountProfileId: p.accountProfileId, model: "sonnet" });
  const before = h.store.readResources(id)!.spent;
  snapshot.claude.session = { ...snapshot.claude.session!, usedPercent: 100 };
  rememberAdaptiveQuota(snapshot, { observedAt: START, providerId: "claude-code", accountProfileId: p.accountProfileId,
    claudeAccountProfileId: p.accountProfileId, codexAccountProfileId: "system-default", source: "sdk" });
  expect(() => h.runtime.prepareUserTurn({ taskId: "task-1", providerId: "claude-code", turnId: "quota-blocked" })).toThrow("unavailable");
  expect(h.store.readResources(id)!.spent).toBe(before);
  snapshot.claude.session.usedPercent = 20;
  rememberAdaptiveCatalog(p.accountProfileId, { providerId: "claude-code", ok: false, models: [], detail: "Unavailable" }, Date.parse(START));
  expect(() => h.runtime.prepareUserTurn({ taskId: "task-1", providerId: "claude-code", turnId: "catalog-blocked" })).toThrow("unavailable");
  expect(h.store.readResources(id)!.spent).toBe(before);
});

describe("team limits by default", () => {
  const teamPolicy = (patch = {}) => ({ version: 2 as const, profile: "balanced" as const, providerId: "claude-code" as const,
    allowedModels: ["sonnet"], modelLocked: true, effortLocked: false, initialEffort: null, teamTurns: 30,
    concurrentHelpers: 3, totalHelpers: 8, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const, ...patch });

  test("an Agent run started on a busy task freezes its limits and waits for the task's turn", async () => {
    const h = createHarness({ extra: { freezeResources: () => teamPolicy() } });
    h.setSnapshot({ activeTurnId: "old-native-turn" }); h.setActiveDelegated(1);
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    expect(h.store.readResources(id)).toMatchObject({ teamTurns: AGENT_RUN_LIMITS.safetyTurnCeiling, spent: 0, policy: { version: 2, concurrentHelpers: 3, totalHelpers: 8 } });
    expect(h.runCalls).toHaveLength(0);
    h.setSnapshot({ activeTurnId: null }); await h.tick();
    expect(h.runCalls).toHaveLength(1);
    expect(h.store.readResources(id)?.spent).toBe(1);
  });

  test("a run whose task no longer runs as an Agent has no team limits", async () => {
    const h = createHarness({ extra: { freezeResources: () => teamPolicy(), taskRunsAsAgent: () => false } });
    const start = await h.runtime.startAgentRun(startInput({ origin: "agent" }));
    expect(h.store.readResources(start.agentRun.id)).toBeNull();
  });

  /** A helper of the run that spent `turns` shared turns and finished. */
  function spendHelperTurns(h: ReturnType<typeof createHarness>, rootId: string, turns: number) {
    const reservation = h.store.reserveChildResources({ parentTaskId: "task-1", expectedRootRunId: rootId, childRunId: "helper", executionId: "exec",
      requestedTurns: 30, now: new Date(START) })!;
    const change = createAgentRun({ id: "helper", input: startInput({ leadTaskId: "helper-task", origin: "agent" }), repositoryPath: "/tmp/repo",
      fingerprint: { providerId: "claude-code", model: "sonnet" }, now: new Date(START) });
    change.events[0]!.detail = { ...change.events[0]!.detail, resources: teamPolicy(), resourceLink: reservation.link };
    change.events[0]!.idempotencyKey = "helper:started";
    h.store.create(change, new Date(START));
    for (let turn = 1; turn <= turns; turn++) expect(h.store.consumeResourceTurn("helper", `helper-${turn}`, new Date(START))).toBe(true);
    h.store.releaseResourceReservation(reservation.link, new Date(START));
  }

  test("helpers' turns past the old saved budget do not halt the run; the shared ceiling stops a team that loops", async () => {
    const h = createHarness({ extra: { freezeResources: () => teamPolicy({ teamTurns: 3 }) } });
    const id = await startedAgentRun(h, startInput({ origin: "agent", maxTurns: 3 }));
    // Helpers took every shared turn but the main run's integration turn.
    spendHelperTurns(h, id, AGENT_RUN_LIMITS.safetyTurnCeiling - 2);
    expect(h.store.readResources(id)).toMatchObject({ teamTurns: AGENT_RUN_LIMITS.safetyTurnCeiling, spent: AGENT_RUN_LIMITS.safetyTurnCeiling - 1, remaining: 1 });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    h.endTurn("turn-1"); await h.tick(); await h.tick();
    // The old saved budget of 3 is long gone; the run still takes its last turn instead of pausing.
    expect(h.runCalls).toHaveLength(2);
    h.endTurn("turn-2"); await h.tick();
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "stopped", stopReason: "turn-cap-reached", pauseReason: null });
    expect(h.aggregate(id).agentRun.reasonDetail).toContain(String(AGENT_RUN_LIMITS.safetyTurnCeiling));
    expect(h.runCalls).toHaveLength(2);
  });

  test("a run blocked on a question on a saved one-turn budget takes the person's answer", async () => {
    const h = createHarness({ extra: { freezeResources: () => teamPolicy({ teamTurns: 1 }) } });
    const id = await startedAgentRun(h, startInput({ origin: "agent", maxTurns: 1 }));
    await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Choose a storage policy", kind: "input" } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe("running");
    expect(h.runtime.prepareUserTurn({ taskId: "task-1", turnId: "answer" })).not.toBeNull();
    expect(h.aggregate(id).agentRun.state).toBe("running");
    expect(h.store.readResources(id)).toMatchObject({ teamTurns: AGENT_RUN_LIMITS.safetyTurnCeiling, spent: 1 });
  });

  test("a version 1 run's frozen budget no longer bounds it either", async () => {
    const h = createHarness({ extra: { freezeResources: () => teamPolicy({ version: 1, teamTurns: 2, concurrentHelpers: 2, totalHelpers: 4 }) } });
    const id = await startedAgentRun(h, startInput({ origin: "agent", maxTurns: 5 }));
    expect(h.store.readResources(id)).toMatchObject({ teamTurns: AGENT_RUN_LIMITS.safetyTurnCeiling, remaining: AGENT_RUN_LIMITS.safetyTurnCeiling - 1 });
  });
});


describe("run runtime: persisted usage-limit reservation", () => {
  const account = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
  const reset = "2026-09-26T11:00:00.000Z";
  function quota(usedPercent: number, resetsAt = reset) {
    const snapshot = emptyRateLimitsSnapshot();
    snapshot.claude = { source: "oauth", session: { usedPercent, resetsAt: Date.parse(resetsAt) / 1000 },
      weekly: null, fableWeekly: null, error: null };
    return snapshot;
  }
  function limitedHarness(readAccountUsage?: AgentRunRuntimeDependencies["readAccountUsage"], extra: Partial<AgentRunRuntimeDependencies> = {}) {
    return createHarness({ extra: { readUsageLimitStop: (id) => id === "turn-1" ? { resetsAt: reset } : null,
      readAccountUsage, ...extra } });
  }

  test("a due reset resumes once on the actual routed model and captured account, keeping consumed usage", async () => {
    let current = quota(100);
    const reads: Parameters<NonNullable<AgentRunRuntimeDependencies["readAccountUsage"]>>[0][] = [];
    let routes = 0, gateways = 0;
    const h = limitedHarness(async (args) => { reads.push(args); return current; }, {
      routeAgentTurn: async () => { routes++; return { fingerprint: { providerId: "claude-code", model: "opus" }, runtimeOptions: {}, route: "agent-model", rationale: "Pinned model" }; },
      prepareGatewayCredentials: async () => { gateways++; return undefined; },
      readTurnUsage: () => ({ completed: true, usage: { inputTokens: 10, outputTokens: 5, totalCostUsd: 0.25 } }),
    });
    const id = await startedAgentRun(h, startInput({ origin: "agent", accounts: { claudeAccountProfileId: account } }));
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit", turnCount: 1,
      usageLimit: { fingerprint: { providerId: "claude-code", model: "opus" }, accountProfileId: account, resumeAt: "2026-09-26T11:01:00.000Z" } });
    expect(h.current(id)).toMatchObject({ status: "running", nudged: false, attempt: 1 });
    expect(h.runCalls).toHaveLength(1);
    current = quota(5); h.advance(61 * 60_000); await Promise.all([h.tick(), h.tick()]);
    expect(h.runCalls).toHaveLength(2);
    expect(h.runCalls[1]).toMatchObject({ fingerprint: { providerId: "claude-code", model: "opus" },
      runtimeOptions: { claudeAccountProfileId: account }, gatewayCredentials: {} });
    expect(h.runCalls[1]!.retrievedContextParts[0]!.content).toContain("without repeating completed side effects");
    // Same account: the continuation resumes its own conversation.
    expect(h.runCalls[1]!.freshSession).toBeUndefined();
    expect(reads.every((read) => read.accounts.claudeAccountProfileId === account && read.fingerprint.model === "opus")).toBe(true);
    expect(routes).toBe(1); expect(gateways).toBe(1);
    expect(h.aggregate(id).agentRun.turnCount).toBe(2);
    expect(h.runtime.readUsage({ agentRunId: id })?.costUsd).toBe(0.5);
    expect(h.store.listEventsByKind(id, ["resumed"])).toHaveLength(1);
    await h.tick(); expect(h.runCalls).toHaveLength(2);
  });

  test("a due reset resumes during the user's turn: helpers are admitted, and the next run turn waits for it", async () => {
    const policy = { version: 1 as const, profile: "balanced" as const, providerId: "claude-code" as const,
      allowedModels: ["sonnet"], modelLocked: true, effortLocked: true, initialEffort: "medium", accountProfileId: account, teamTurns: 30,
      concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
    let current = quota(5);
    let reads = 0;
    const h = limitedHarness(async () => { reads += 1; return current; }, { freezeResources: () => policy });
    const id = await startedAgentRun(h, startInput({ origin: "agent" }));
    const reserve = (childRunId: string) => h.store.reserveChildResources({ parentTaskId: "task-1", expectedRootRunId: id,
      childRunId, executionId: `${childRunId}-execution`, requestedTurns: 2, now: new Date(START) });
    current = quota(100);
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit", usageLimit: { resumeAt: "2026-09-26T11:01:00.000Z" } });
    expect(() => reserve("helper-early")).toThrow("Resume the parent Run before starting a helper.");

    // The user talks in the task across the reset, with a card of that turn open.
    h.userTurn("user-1");
    h.setSnapshot({ activeTurnId: "user-1", pendingApprovalCount: 1 });
    await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe("paused");
    current = quota(5); h.advance(61 * 60_000);
    const readsBefore = reads;
    await Promise.all([h.tick(), h.tick()]);
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "running", pauseReason: null, turnCount: 1 });
    expect(h.store.listEventsByKind(id, ["resumed"])).toHaveLength(1);
    expect(reads).toBe(readsBefore + 1);
    // Nothing else starts on the task while the user's turn runs, on this tick or later ones.
    await h.tick(); await h.tick();
    expect(h.runCalls).toHaveLength(1);
    expect(reads).toBe(readsBefore + 1);
    expect(h.current(id)).toMatchObject({ status: "running", attempt: 1, nudged: false });
    // The helpers the pause refused are admitted again and can take a turn.
    const admitted = reserve("helper-1")!;
    expect(admitted.link).toMatchObject({ rootRunId: id });
    expect(h.store.readResources(id)).toMatchObject({ activeHelpers: 1 });

    // When the user's turn ends, the run continues on one turn.
    h.setSnapshot({ activeTurnId: null, pendingApprovalCount: 0 });
    h.endTurn("user-1");
    await Promise.all([h.tick(), h.tick()]);
    expect(h.runCalls).toHaveLength(2);
    expect(h.store.listEventsByKind(id, ["turn-started"]).at(-1)?.detail).toMatchObject({ reason: "continue-after-user" });
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "running", turnCount: 2 });
  });

  test("the resumed turn keeps the limited turn's effort, at the due reset and on manual Resume", async () => {
    let current = quota(100);
    let routes = 0;
    const h = limitedHarness(async () => current, {
      // A second routing would pick another effort; the continuation must not route again.
      routeAgentTurn: async () => ({ fingerprint: { providerId: "claude-code", model: "opus" },
        runtimeOptions: { claudeEffort: routes++ === 0 ? "xhigh" : "low" }, route: "agent-model", rationale: "Pinned model" }),
      // The second limit reports no reset time.
      readUsageLimitStop: (id) => id === "turn-1" ? { resetsAt: reset } : id === "turn-2" ? {} : null,
    });
    const id = await startedAgentRun(h, startInput({ origin: "agent", accounts: { claudeAccountProfileId: account } }));
    expect(h.runCalls[0]!.runtimeOptions.claudeEffort).toBe("xhigh");
    expect(h.store.listEventsByKind(id, ["turn-linked"]).at(-1)?.detail).toMatchObject({ turnId: "turn-1", effort: { claudeEffort: "xhigh" } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit" });
    current = quota(5); h.advance(61 * 60_000); await h.tick();
    expect(h.runCalls).toHaveLength(2);
    expect(h.runCalls[1]).toMatchObject({ fingerprint: { providerId: "claude-code", model: "opus" },
      runtimeOptions: { claudeEffort: "xhigh", claudeAccountProfileId: account } });
    expect(routes).toBe(1);

    // The continuation hits the limit too, with no known reset; Resume keeps the same effort.
    current = quota(100); current.claude.session!.resetsAt = null;
    h.endTurn("turn-2"); await h.tick();
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit", usageLimit: { turnId: "turn-2" } });
    await h.runtime.resume({ agentRunId: id }); await h.tick();
    expect(h.runCalls).toHaveLength(3);
    expect(h.runCalls[2]!.runtimeOptions).toMatchObject({ claudeEffort: "xhigh", claudeAccountProfileId: account });
    expect(routes).toBe(1);
  });

  test("still exhausted re-arms for a later reset; no known reset stays paused and manual Resume works", async () => {
    let current = quota(100);
    const h = limitedHarness(async () => current);
    const id = await startedAgentRun(h, startInput({ accounts: { claudeAccountProfileId: account } }));
    h.endTurn("turn-1"); await h.tick(); h.advance(61 * 60_000);
    current = quota(100, "2026-09-26T14:00:00.000Z"); await h.tick();
    expect(h.aggregate(id).agentRun.usageLimit).toMatchObject({ resetsAt: "2026-09-26T14:00:00.000Z", resumeAt: "2026-09-26T14:01:00.000Z" });
    expect(h.runCalls).toHaveLength(1);
    current = quota(100); current.claude.session!.resetsAt = null;
    h.advance(3 * 60 * 60_000); await h.tick();
    expect(h.aggregate(id).agentRun.usageLimit?.resumeAt).not.toBeNull();
    h.advance(24 * 60 * 60_000); await h.tick(); expect(h.runCalls).toHaveLength(1);
    await h.runtime.resume({ agentRunId: id }); await h.tick();
    expect(h.runCalls).toHaveLength(2);
    expect(h.runCalls[1]!.runtimeOptions.claudeAccountProfileId).toBe(account);
    expect(h.aggregate(id).agentRun.turnCount).toBe(2);
  });

  test("unavailable usage does not authorize resume; cancel wins before the next due tick", async () => {
    let current: ReturnType<typeof quota> | null = quota(100);
    const h = limitedHarness(async () => current);
    const id = await startedAgentRun(h); h.endTurn("turn-1"); await h.tick();
    current = null; h.advance(61 * 60_000); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe("paused"); expect(h.runCalls).toHaveLength(1);
    expect(Date.parse(h.aggregate(id).agentRun.usageLimit!.resumeAt!)).toBeGreaterThan(Date.parse("2026-09-26T11:01:00.000Z"));
    await h.runtime.cancel({ agentRunId: id }); current = quota(5); h.advance(60_000); await h.tick();
    expect(h.runCalls).toHaveLength(1); expect(h.aggregate(id).agentRun.state).toBe("cancelled");
  });

  test("no known reset and an unreadable first read: it reads again in five minutes instead of waiting on the user", async () => {
    let current: ReturnType<typeof quota> | null = null;
    let reads = 0;
    const h = limitedHarness(async () => { reads++; return current; }, { readUsageLimitStop: (id) => id === "turn-1" ? {} : null });
    const id = await startedAgentRun(h, startInput({ accounts: { claudeAccountProfileId: account } }));
    h.endTurn("turn-1"); await h.tick();
    expect(reads).toBe(1);
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit",
      usageLimit: { resetsAt: null, resumeAt: new Date(Date.parse(h.aggregate(id).agentRun.updatedAt) + 5 * 60_000).toISOString() } });
    current = quota(5); h.advance(5 * 60_000); await h.tick();
    expect(reads).toBe(2);
    expect(h.runCalls).toHaveLength(2);
    expect(h.runCalls[1]!.runtimeOptions.claudeAccountProfileId).toBe(account);
  });

  test("no known reset is rechecked and resumes only after confirmed headroom", async () => {
    let exhausted = quota(100); exhausted.claude.session!.resetsAt = null;
    const h = limitedHarness(async () => exhausted, { readUsageLimitStop: (id) => id === "turn-1" ? {} : null });
    const id = await startedAgentRun(h, startInput({ accounts: { claudeAccountProfileId: account } }));
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun.usageLimit?.resumeAt).not.toBeNull();
    h.advance(5 * 60_000); await h.tick(); expect(h.runCalls).toHaveLength(1);
    exhausted = quota(5); h.advance(5 * 60_000); await h.tick();
    expect(h.runCalls).toHaveLength(2);
  });

  test("boot reconstructs the persisted due reservation and dispatches only once", async () => {
    const db = new Database(":memory:"); const store = new AgentRunStore(db);
    const first = createHarness({ store, extra: { readUsageLimitStop: () => ({ resetsAt: reset }), readAccountUsage: async () => quota(100) } });
    const id = await startedAgentRun(first, startInput({ accounts: { claudeAccountProfileId: account } }));
    first.endTurn("turn-1"); await first.tick(); first.runtime.stop();
    const restartedStore = new AgentRunStore(db);
    expect(restartedStore.getAgentRun(id)?.usageLimit).toEqual(first.aggregate(id).agentRun.usageLimit);
    const next = createHarness({ store: restartedStore, turns: first.turns, turnPrefix: "restarted", extra: {
      readUsageLimitStop: (id) => id === "turn-1" ? { resetsAt: reset } : null, readAccountUsage: async () => quota(5),
    } });
    next.advance(61 * 60_000); next.runtime.start(); await next.tick(); await next.tick(); next.runtime.stop();
    expect(next.runCalls).toHaveLength(1);
    expect(next.runCalls[0]).toMatchObject({ fingerprint: { providerId: "claude-code", model: "sonnet" }, runtimeOptions: { claudeAccountProfileId: account } });
    expect(next.aggregate(id).agentRun.turnCount).toBe(2);
    expect(restartedStore.listEventsByKind(id, ["resumed"])).toHaveLength(1);
    db.close();
  });
});


test("cancellation during the due account read wins over automatic dispatch", async () => {
  const reset = "2026-09-26T11:00:00.000Z";
  const snapshot = emptyRateLimitsSnapshot();
  snapshot.claude = { source: "oauth", session: { usedPercent: 100, resetsAt: Date.parse(reset) / 1000 }, weekly: null, fableWeekly: null, error: null };
  let announceRead!: () => void, finishRead!: (value: typeof snapshot) => void;
  const reading = new Promise<void>((resolve) => { announceRead = resolve; });
  let reads = 0;
  const h = createHarness({ extra: {
    readUsageLimitStop: () => ({ resetsAt: reset }),
    readAccountUsage: async () => {
      if (++reads === 1) return snapshot;
      announceRead();
      return await new Promise<typeof snapshot>((resolve) => { finishRead = resolve; });
    },
  } });
  const id = await startedAgentRun(h); h.endTurn("turn-1"); await h.tick(); h.advance(61 * 60_000);
  const tick = h.tick(); await reading;
  const cancelled = h.runtime.cancel({ agentRunId: id });
  const headroom = structuredClone(snapshot); headroom.claude.session!.usedPercent = 0;
  finishRead(headroom); await tick; await cancelled; await h.tick();
  expect(h.runCalls).toHaveLength(1);
  expect(h.aggregate(id).agentRun.state).toBe("cancelled");
});

describe("run runtime: opt-in account pool", () => {
  const WORK = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const PERSONAL = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
  const GATEWAY = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
  const reset = "2026-09-26T11:00:00.000Z";
  function quota(usedPercent: number, resetsAt = reset) {
    const snapshot = emptyRateLimitsSnapshot();
    snapshot.claude = { source: "oauth", session: { usedPercent, resetsAt: Date.parse(resetsAt) / 1000 },
      weekly: null, fableWeekly: null, error: null };
    return snapshot;
  }
  /** Usage per account; the host lists subscription accounts only, so the API connection is never among them. */
  function poolHarness(usage: Record<string, ReturnType<typeof quota> | null>, stop: { resetsAt?: string } = { resetsAt: reset }) {
    const reads: string[] = [];
    const h = createHarness({ extra: {
      readUsageLimitStop: (id) => id === "turn-1" ? stop : null,
      readAccountUsage: async ({ accounts }) => { reads.push(accounts.claudeAccountProfileId!); return usage[accounts.claudeAccountProfileId!] ?? null; },
      listSubscriptionAccounts: (providerId) => providerId === "claude-code"
        ? [{ id: "system-default", label: "System default" }, { id: WORK, label: "Work" }, { id: PERSONAL, label: "Personal" }] : [],
    } });
    return { h, reads };
  }
  const pooledStart = (accountIds: string[]) => startInput({ origin: "agent", accounts: { claudeAccountProfileId: WORK }, accountPool: { accountIds } });

  test("a limit moves the run to the next pool account with usage: a quiet switch, a fresh session and the Run briefing", async () => {
    const usage: Record<string, ReturnType<typeof quota> | null> = { [WORK]: quota(100), [PERSONAL]: quota(10) };
    const { h, reads } = poolHarness(usage);
    const id = await startedAgentRun(h, pooledStart([WORK, GATEWAY, PERSONAL]));
    // The API connection never joins the pool the host freezes.
    expect(h.aggregate(id).agentRun.accountPool).toEqual({ accountIds: [WORK, PERSONAL] });
    expect(h.runCalls[0]!.runtimeOptions.claudeAccountProfileId).toBe(WORK);

    h.endTurn("turn-1"); await h.tick();
    expect(reads).toEqual([WORK, PERSONAL]);
    expect(h.runCalls).toHaveLength(2);
    const resumed = h.runCalls[1]!;
    expect(resumed.runtimeOptions).toMatchObject({ claudeAccountProfileId: PERSONAL });
    // The switch turn starts a new conversation on that account (runTask then skips its stored slot).
    expect(resumed.runtimeOptions.claudeResumeSessionId).toBeUndefined();
    expect(resumed.freshSession).toBe(true);
    expect(h.runCalls[0]!.freshSession).toBeUndefined();
    expect(resumed.prompt).toContain("Add CSV export to the billing page.");
    expect(resumed.retrievedContextParts[0]!.content).toContain("separate provider conversation");
    expect(h.store.listEventsByKind(id, ["account-switched"]).map((event) => event.detail)).toEqual([{ providerId: "claude-code",
      from: WORK, to: PERSONAL, reason: "usage-limit", turnId: "turn-1", fromLabel: "Work", toLabel: "Personal" }]);
    expect(h.store.listEventsByKind(id, ["turn-started"]).at(-1)?.detail).toMatchObject({ accountProfileId: PERSONAL, reason: "resume-after-account-switch" });
    expect(h.store.listEventsByKind(id, ["paused"])).toHaveLength(0);
    const detail = await h.runtime.get({ agentRunId: id });
    expect(detail.agentRun.state).toBe("running");
    expect(describeAgentRunNotification(detail, { repositoryPath: null, repositoryName: null, workspaceName: null, taskTitle: null })).toBeNull();
    expect(buildAgentRunTurnDividers(detail, (iso) => iso).get("turn-2")).toContain("Account switched · Work → Personal · usage limit");

    // The run's later turns stay on the account it switched to and resume its conversation.
    h.endTurn("turn-2"); await h.tick();
    expect(h.runCalls[2]!.runtimeOptions.claudeAccountProfileId).toBe(PERSONAL);
    expect(h.runCalls[2]!.freshSession).toBeUndefined();
    await h.runtime.cancel({ agentRunId: id });
    expect((await h.runtime.get({ agentRunId: id })).report?.accountSwitches).toEqual([
      expect.objectContaining({ from: "Work", to: "Personal", reason: "usage-limit" })]);
  });

  test("with team limits, a reply after a pool switch runs on the account the run moved to", async () => {
    const reads: string[] = [];
    const h = createHarness({ extra: {
      readUsageLimitStop: (turnId) => turnId === "turn-1" ? { resetsAt: reset } : null,
      readAccountUsage: async ({ accounts }) => { reads.push(accounts.claudeAccountProfileId!); return ({ [WORK]: quota(reads.length === 1 ? 10 : 100), [PERSONAL]: quota(10) } as Record<string, ReturnType<typeof quota>>)[accounts.claudeAccountProfileId!] ?? null; },
      listSubscriptionAccounts: (providerId) => providerId === "claude-code" ? [{ id: WORK, label: "Work" }, { id: PERSONAL, label: "Personal" }] : [],
      freezeResources: () => ({ version: 2, profile: "balanced", providerId: "claude-code", allowedModels: ["sonnet"], modelLocked: true,
        effortLocked: false, initialEffort: null, accountProfileId: WORK, teamTurns: 30, concurrentHelpers: 3, totalHelpers: 8,
        parentReserve: 1, maxChanges: 2, cooldownTurns: 2 }),
    } });
    const id = await startedAgentRun(h, pooledStart([WORK, PERSONAL]));
    h.endTurn("turn-1"); await h.tick();
    expect(h.runCalls[1]!.runtimeOptions.claudeAccountProfileId).toBe(PERSONAL);
    h.endTurn("turn-2");
    expect(h.runtime.prepareUserTurn({ taskId: "task-1", turnId: "reply" })?.runtimeOptions).toMatchObject({ claudeAccountProfileId: PERSONAL });
    // The person's reply spends no shared turn.
    expect(h.store.readResources(id)?.spent).toBe(2);
  });

  test("every pool account exhausted: wait for the earliest reset, then check the pool in order", async () => {
    const usage: Record<string, ReturnType<typeof quota> | null> = { [WORK]: quota(100), [PERSONAL]: quota(100, "2026-09-26T10:30:00.000Z") };
    const { h, reads } = poolHarness(usage);
    const id = await startedAgentRun(h, pooledStart([WORK, PERSONAL]));
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit",
      usageLimit: { accountProfileId: WORK, resetsAt: "2026-09-26T10:30:00.000Z", resumeAt: "2026-09-26T10:31:00.000Z" } });
    expect(h.runCalls).toHaveLength(1);
    reads.length = 0;
    usage[PERSONAL] = quota(5); h.advance(31 * 60_000); await h.tick();
    expect(reads).toEqual([WORK, PERSONAL]);
    expect(h.runCalls).toHaveLength(2);
    expect(h.runCalls[1]!.runtimeOptions.claudeAccountProfileId).toBe(PERSONAL);
    expect(h.runCalls[1]!.freshSession).toBe(true);
    expect(h.store.listEventsByKind(id, ["account-switched"]).map((event) => [event.detail.from, event.detail.to])).toEqual([[WORK, PERSONAL]]);
  });

  test("a pool account whose usage read is unavailable is skipped; the next one with usage left takes over", async () => {
    const { h, reads } = poolHarness({ [WORK]: quota(100), [PERSONAL]: null, "system-default": quota(10) });
    const id = await startedAgentRun(h, pooledStart([WORK, PERSONAL, "system-default"]));
    h.endTurn("turn-1"); await h.tick();
    expect(reads).toEqual([WORK, PERSONAL, "system-default"]);
    expect(h.runCalls[1]!.runtimeOptions.claudeAccountProfileId).toBe("system-default");
    expect(h.store.listEventsByKind(id, ["account-switched"]).map((event) => event.detail.to)).toEqual(["system-default"]);
  });

  test("no known reset and every pool read unavailable: the pool is read again in five minutes", async () => {
    const usage: Record<string, ReturnType<typeof quota> | null> = { [WORK]: null, [PERSONAL]: null };
    // This limit's stop reports no reset time.
    const { h, reads } = poolHarness(usage, {});
    const id = await startedAgentRun(h, pooledStart([WORK, PERSONAL]));
    h.endTurn("turn-1"); await h.tick();
    expect(h.runCalls).toHaveLength(1);
    const paused = h.aggregate(id).agentRun;
    expect(paused.usageLimit).toMatchObject({ resetsAt: null, resumeAt: new Date(Date.parse(paused.updatedAt) + 5 * 60_000).toISOString() });
    reads.length = 0;
    usage[PERSONAL] = quota(5); h.advance(5 * 60_000); await h.tick();
    expect(reads).toEqual([WORK, PERSONAL]);
    expect(h.runCalls[1]!.runtimeOptions.claudeAccountProfileId).toBe(PERSONAL);
  });

  test("pool off, or nothing but an API connection to switch to: the run waits on its own account as before", async () => {
    for (const input of [startInput({ origin: "agent", accounts: { claudeAccountProfileId: WORK } }), pooledStart([WORK, GATEWAY])]) {
      const { h, reads } = poolHarness({ [WORK]: quota(100), [GATEWAY]: quota(0), [PERSONAL]: quota(0) });
      const id = await startedAgentRun(h, input);
      expect(h.aggregate(id).agentRun.accountPool).toBeUndefined();
      h.endTurn("turn-1"); await h.tick();
      expect(reads).toEqual([WORK]);
      expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit",
        usageLimit: { accountProfileId: WORK, resumeAt: "2026-09-26T11:01:00.000Z" } });
      expect(h.store.listEventsByKind(id, ["account-switched"])).toHaveLength(0);
      expect(h.runCalls).toHaveLength(1);
    }
  });
});

test("a provider timeout retries the stage after a pause and keeps the reminder for the agent", async () => {
  const failing = new Set(["turn-1", "turn-2"]);
  const h = createHarness({ extra: { readTransientFailure: (turnId) => failing.has(turnId) ? { message: "workspace routing discovery timed out" } : null } });
  const id = await startedAgentRun(h, startInput());
  h.endTurn("turn-1");
  h.advance(20_000); await h.tick();
  expect(h.runCalls).toHaveLength(1);
  h.advance(11_000); await h.tick();
  expect(h.runCalls).toHaveLength(2);
  expect(h.store.listEventsByKind(id, ["turn-started"]).at(-1)?.detail.reason).toBe("retry-after-provider-error");
  expect(h.current(id).nudged).toBe(false);
  // The second failure waits two minutes; a recovered turn without a report then spends the reminder.
  h.endTurn("turn-2");
  h.advance(60_000); await h.tick();
  expect(h.runCalls).toHaveLength(2);
  h.advance(61_000); await h.tick();
  expect(h.runCalls).toHaveLength(3);
  h.endTurn("turn-3"); await h.tick();
  expect(h.store.listEventsByKind(id, ["nudge"])).toHaveLength(1);
});

test("a run halted at the old turn limit before the update resumes with Resume and keeps its session, fingerprint and usage", async () => {
  const harness = createHarness({ extra: { readTurnUsage: () => ({ completed: true, usage: { inputTokens: 12, outputTokens: 8, totalCostUsd: 0.2 } }) } });
  const id = await startedAgentRun(harness, startInput({ origin: "agent", maxTurns: 1 }));
  await harness.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  harness.endTurn("turn-1");
  // What an earlier version saved at its turn limit, before the next stage started.
  const saved = harness.store.getAggregate(id)!;
  harness.store.apply({ agentRun: { ...saved.agentRun, state: "paused", pauseReason: "limit-reached", reasonDetail: "This run reached its limit of 1 turns." }, upserts: [], events: [] }, new Date(START));
  await harness.tick();
  const paused = await harness.runtime.get({ agentRunId: id });
  // The update spends nothing by itself: the run waits for Resume.
  expect(paused.agentRun).toMatchObject({ state: "paused", pauseReason: "limit-reached", turnCount: 1, maxTurns: 1 });
  expect(harness.runCalls).toHaveLength(1);
  const context = { repositoryPath: null, repositoryName: null, workspaceName: null, taskTitle: null };
  expect(describeAgentRunNotification(paused, context)?.title).toBe("Halted · Limit reached · Runtime workflow");
  const resumed = await invokeAgentRunRuntime(harness.runtime, "resume", { agentRunId: id });
  expect(resumed).toMatchObject({ ok: true });
  if (!resumed.ok) throw new Error(resumed.message);
  expect((resumed.value as import("../src/lib/agent-runs/api").AgentRunDetail).usage).toEqual(paused.usage);
  await harness.tick();
  expect(harness.runCalls).toHaveLength(2);
  expect(harness.runCalls[1]?.taskId).toBe(harness.runCalls[0]?.taskId);
  expect(harness.runCalls[1]?.fingerprint).toEqual(harness.runCalls[0]?.fingerprint);
  expect(harness.runCalls[1]?.freshSession).toBeUndefined();
  const continued = await harness.runtime.get({ agentRunId: id });
  // Past its saved max turns of 1, with no new allowance.
  expect(continued.agentRun).toMatchObject({ state: "running", pauseReason: null, turnCount: 2, maxTurns: 1 });
  await harness.runtime.reportStage({ agentRunKey: "key-turn-2", report: COMPLETE });
  harness.endTurn("turn-2");
  await harness.tick();
  expect(harness.aggregate(id).agentRun.state).toBe("completed");
});

for (const delivery of ["async", undefined] as const) {
  test(`a persisted ${delivery ?? "native"} Run question survives SQLite reload and answers once`, async () => {
    const { runQuestionRequestId } = await import("../src/lib/agent-runs/persistent-question");
    const { interruptPendingToolInteractionsInMessages, findPendingUserInputMessageByRequestId } = await import("../src/store/provider-message.utils");
    const { buildWorkspaceSessionState } = await import("../src/store/workspace-session-state");
    const { respondHostUserInput } = await import("../electron/host-service/host-user-input");
    const { setRunQuestionAnswerer } = await import("../electron/host-service/run-question-answer");
    const { agentRunDecisionOfMessages, describeAgentRunStatus } = await import("../src/lib/agent-runs/agent-run-status");
    const { applyUserInputState } = await import("../src/store/editor.utils");
    const directory = mkdtempSync(join(tmpdir(), "stave-run-question-restart-"));
    const databasePath = join(directory, "state.sqlite");
    let db = new Database(databasePath);
    try {
      const first = createHarness({ store: new AgentRunStore(db) });
      const id = await startedAgentRun(first, startInput({ origin: "agent", workflow: workflow([DRAFT]) }));
      const stage = { agentRunId: id, stageId: DRAFT.id, attempt: 1 };
      const requestId = runQuestionRequestId(stage, "native-question");
      // This is the persisted message shape; no provider callback survives this close.
      db.exec("CREATE TABLE question_test_snapshot (payload TEXT NOT NULL)");
      db.query("INSERT INTO question_test_snapshot VALUES (?)").run(JSON.stringify({
        tasks: [{ id: "task-1", title: "Task", provider: "claude-code", unread: false, updatedAt: START }],
        activeTaskId: "task-1", messagesByTask: { "task-1": [{ id: "question-message", role: "assistant", model: "sonnet", providerId: "claude-code", turnId: "turn-1", content: "", parts: [{
          type: "user_input", requestId, toolName: "AskUserQuestion", state: "input-requested", ...(delivery ? { delivery } : {}),
          questions: [{ key: "file", question: "Which filename?", header: "File", options: [] }],
        }] }] },
      }));
      first.endTurn("turn-1"); first.runtime.stop(); db.close();
      db = new Database(databasePath);
      const loadSession = () => {
        const row = db.query("SELECT payload FROM question_test_snapshot").get() as { payload: string };
        const session = buildWorkspaceSessionState({ snapshot: JSON.parse(row.payload) });
        session.messagesByTask["task-1"] = interruptPendingToolInteractionsInMessages({ messages: session.messagesByTask["task-1"]! });
        return session;
      };
      let session = loadSession();
      expect(session.messagesByTask["task-1"]![0]!.parts[0]).toMatchObject({ state: "input-requested", delivery: "async" });
      const restored = createHarness({ store: new AgentRunStore(db), turns: first.turns, extra: {
        runSupervisedTurn: async args => {
          // As runTaskImpl does: a card answered by an earlier reply is not answered again.
          if (!findPendingUserInputMessageByRequestId({ messages: session.messagesByTask["task-1"]!, requestId: args.questionAnswer!.requestId })) throw new Error("already answered");
          const pending = session.messagesByTask["task-1"]![0]!;
          session = { ...session, ...applyUserInputState({ messagesByTask: session.messagesByTask, workspaceSnapshotVersion: 0,
            taskId: "task-1", messageId: pending.id, ...args.questionAnswer! }) };
          session.messagesByTask["task-1"]!.push({ id: "reply-message", turnId: "reply-1", role: "user", providerId: "user", model: "user", content: args.prompt, parts: [{ type: "text", text: args.prompt }] });
          db.query("UPDATE question_test_snapshot SET payload = ?").run(JSON.stringify(session));
          restored.runtime.prepareUserTurn({ taskId: "task-1", workspaceId: "ws-1", turnId: "reply-1", providerId: "claude-code" });
          return { turnId: "reply-1" };
        },
      } });
      restored.setSnapshot({ pendingUserInputCount: 1 });
      restored.runtime.start(); await restored.tick(); await restored.tick();
      const detail = await restored.runtime.get({ agentRunId: id });
      expect(describeAgentRunStatus(detail, agentRunDecisionOfMessages(session.messagesByTask["task-1"])).badge).toBe("needs-answer");
      expect(restored.current(id)).toMatchObject({ status: "running", nudged: false });
      expect(restored.runCalls).toHaveLength(0);
      setRunQuestionAnswerer(args => restored.runtime.answerQuestion(args));
      let chain = Promise.resolve();
      const ports = { workspaceName: "Test", load: async () => session,
        enqueue: <T>(_key: string, operation: () => Promise<T>) => { const next = chain.then(operation); chain = next.then(() => {}, () => {}); return next; },
        respond: async () => { throw new Error("The expired native callback must not receive the answer"); },
        cache: (_key: string, value: typeof session) => value, persist: async () => {} };
      const answer = { workspaceId: "ws-1", taskId: "task-1", requestId, answers: { file: "B.md" } };
      const responses = await Promise.allSettled([respondHostUserInput(answer, ports), respondHostUserInput(answer, ports)]);
      expect(responses.map(response => response.status).sort()).toEqual(["fulfilled", "rejected"]);
      session = loadSession();
      expect(session.messagesByTask["task-1"]!.filter(message => message.role === "user").map(message => message.content)).toEqual(["> Which filename?\n\nB.md"]);
      expect(restored.store.listEventsByKind(id, ["user-turn"])).toHaveLength(1);
      expect(restored.store.listEventsByKind(id, ["turn-linked"]).at(-1)?.detail).toMatchObject({ ...stage, turnId: "reply-1", reason: "user-reply" });
      await expect(respondHostUserInput(answer, ports)).rejects.toThrow("Pending user input not found");
      restored.runtime.stop();
    } finally { setRunQuestionAnswerer(null); db.close(); rmSync(directory, { recursive: true, force: true }); }
  });
}

test("a paused Run keeps its saved question answerable until Resume", async () => {
  const { runQuestionRequestId } = await import("../src/lib/agent-runs/persistent-question");
  const replies: string[] = [];
  const priorities: Array<string | undefined> = [];
  const h = createHarness({ extra: { runSupervisedTurn: async args => { if (args.questionAnswer) { replies.push(args.prompt); priorities.push(args.admissionPriority); } return { turnId: `turn-${replies.length}` }; } } });
  const id = await startedAgentRun(h, startInput({ origin: "agent", workflow: workflow([DRAFT]) }));
  const stage = { agentRunId: id, stageId: DRAFT.id, attempt: 1 };
  const requestId = runQuestionRequestId(stage, "native-question");
  h.setSnapshot({ pendingUserInputCount: 1 });
  const answer = { workspaceId: "ws-1", taskId: "task-1", stage, prompt: "> Which filename?\n\nB.md", questionAnswer: { requestId, answers: { file: "B.md" } } };
  await h.runtime.pause({ agentRunId: id });
  // Paused only waits: the card must stay answerable, so this is a transient refusal, not "not-active".
  await expect(h.runtime.answerQuestion(answer)).rejects.toMatchObject({ code: "refused" });
  expect(replies).toHaveLength(0);
  await h.runtime.resume({ agentRunId: id });
  await h.runtime.answerQuestion(answer);
  expect(replies).toEqual(["> Which filename?\n\nB.md"]);
  // The user answered: under the global cap it waits as a user turn, ahead of automatic work.
  expect(priorities).toEqual(["user"]);
  await h.runtime.cancel({ agentRunId: id });
  await expect(h.runtime.answerQuestion(answer)).rejects.toMatchObject({ code: "not-active" });
  h.runtime.stop();
});


test("Tars's reply as the user starts one plain turn on the lead task, and is refused while a turn, a request or a takeover is open", async () => {
  const turns: Array<{ prompt: string; agentRunStage?: unknown; questionAnswer?: unknown; turnId?: string }> = [];
  const h = createHarness({ extra: { runSupervisedTurn: async args => { turns.push(args); return { turnId: args.turnId ?? `turn-${turns.length}` }; } } });
  const id = await startedAgentRun(h, startInput({ origin: "agent", workflow: workflow([DRAFT]) }));
  turns.length = 0;
  h.setSnapshot({ activeTurnId: "running-turn" });
  await expect(h.runtime.replyAsUser({ agentRunId: id, prompt: "Use the existing index." })).rejects.toMatchObject({ code: "refused" });
  h.setSnapshot({ activeTurnId: null, pendingApprovalCount: 1 });
  await expect(h.runtime.replyAsUser({ agentRunId: id, prompt: "Use the existing index." })).rejects.toMatchObject({ code: "refused" });
  h.setSnapshot({ pendingApprovalCount: 0 });
  // The guard runs inside the run's queue: a takeover that applied first refuses the reply.
  await expect(h.runtime.replyAsUser({ agentRunId: id, prompt: "Use the existing index." }, () => { throw new Error("taken over"); })).rejects.toThrow("taken over");
  expect(turns).toHaveLength(0);
  await h.runtime.replyAsUser({ agentRunId: id, prompt: "Use the existing index." });
  // A plain chat turn: provider admission links it to the stage as the user's reply, never as a supervised stage turn.
  // The user's reply is admitted as a user turn.
  expect(turns).toEqual([expect.objectContaining({ prompt: "Use the existing index.", workspaceId: "ws-1", taskId: "task-1", admissionPriority: "user" })]);
  expect(turns[0]!.agentRunStage).toBeUndefined();
  expect(turns[0]!.questionAnswer).toBeUndefined();
  expect(turns[0]).not.toHaveProperty("turnId");
  // A caller that saved the turn's ID first (a Tars delivery) starts the reply as exactly that turn.
  const fileContexts = [{ filePath: "report.md", language: "markdown", content: "# Saved revision" }];
  await h.runtime.replyAsUser({ agentRunId: id, prompt: "Then add a regression test.", turnId: "delivery-turn", fileContexts });
  expect(turns[1]).toMatchObject({ prompt: "Then add a regression test.", turnId: "delivery-turn", initialContext: { fileContexts },
    beforePromptPersist: expect.any(Function) });
  await h.runtime.replyAsUser({ agentRunId: id, prompt: "Continue." });
  expect(turns[2]).not.toHaveProperty("initialContext");
  h.runtime.stop();
});

test("a continuation dispatches the pin on its reserved turn and skips it once that prompt is durable", async () => {
  const fileContexts = [{ filePath: "report.md", language: "markdown", content: "# Saved revision" }];
  let persisted = false;
  const h = createHarness({ extra: {
    hasTaskUserTurn: ({ turnId }) => persisted && turnId === "pinned-continuation",
  } });
  const id = await startedAgentRun(h, {
    ...startInput({ origin: "agent", workflow: workflow([DRAFT]) }),
    initialContext: { firstTurnFiles: { turnId: "pinned-continuation", files: fileContexts } },
  });
  expect(h.runCalls[0]).toMatchObject({ turnId: "pinned-continuation", initialContext: { fileContexts } });
  persisted = true;
  h.endTurn("turn-1");
  await h.tick();
  expect(h.runCalls).toHaveLength(2);
  expect(h.runCalls[1]?.initialContext?.fileContexts).toBeUndefined();
  expect(h.runCalls[1]?.turnId).toBeUndefined();
  h.runtime.stop();
});

describe("primary write run workspace checks", () => {
  const definitionHash = "a".repeat(64);
  const scriptDefinitions = [{ scriptId: "check", definitionHash }];
  const scriptMetadata = { definitionHash, executedCommands: "sh check.sh", commandsTruncated: false };
  // One Work stage: these cases are about the host check on the stage that reports, not the review stages.
  const agent = { id: "implementer", name: "Implementer", permission: "auto", reviewBeforeDone: "off" } as AgentConfig;
  const revision = { status: "known" as const, revision: "final" };
  function checkedHarness(extra: Partial<AgentRunRuntimeDependencies> = {}) {
    return createHarness({ extra: {
      taskAgent: () => agent, listWorkspaceActionScripts: async () => scriptDefinitions,
      readWorkspaceRevision: async () => revision,
      runWorkspaceScript: async () => ({ ...scriptMetadata, exitCode: 0, output: "passed", verification: { sourceRevision: revision, completedRevision: revision } }),
      ...extra,
    } });
  }
  function input() {
    return buildAgentRunStartInput({ workspaceId: "ws-1", taskId: "task-1", agent, assignment: "Make checks pass", now: new Date(START) });
  }
  test.each([[false, false], [true, false], [true, true]])("CI repair can recheck its changed work before publication (checked: %s, action: %s)", async (checked, actionSource) => {
    let currentRevision: WorkspaceRevision = { status: "known", revision: "original", contentRevision: "a".repeat(64) };
    const actions: string[] = [];
    const watch: WorkflowStage = { id: "watch", title: "Watch", kind: "action", action: { type: "watch-checks", repairAttempts: 2, timeoutMinutes: 30 } };
    const ready: WorkflowStage = { id: "ready", title: "Ready", kind: "action", action: { type: "mark-pr-ready" } };
    const custom = { ...agent, id: "custom-checker", workflow: [
      ...(actionSource ? [DRAFT, { id: "test", title: "Test", kind: "action", action: { type: "run-script", scriptId: "check" }, acceptanceCriteria: [{ text: "Tests pass" }] }]
        : [{ ...DRAFT, acceptanceCriteria: [{ text: "Tests pass", verification: "stave-check", scriptIds: ["check"] }] }]), watch, ready,
    ] } as AgentConfig;
    const h = checkedHarness({ taskAgent: () => custom, readWorkspaceRevision: async () => currentRevision,
      runWorkspaceScript: async () => ({ ...scriptMetadata, exitCode: 0, output: "passed", verification: { sourceRevision: currentRevision, completedRevision: currentRevision } }),
      performAction: async ({ aggregate, verifyWorkspace }) => {
        const stage = currentStageRecord(aggregate).stageId;
        // Like the real executor, verify at publication, not while initially
        // polling checks or asking for their repair.
        if (stage !== "test" && (stage !== "watch" || actions.includes("watch"))) {
          const problem = await verifyWorkspace?.();
          if (problem) return { status: "failed", detail: problem };
        }
        actions.push(stage);
        if (stage === "test") return { status: "succeeded", result: { type: "run-script", scriptId: "check", exitCode: 0, outputTail: "passed", verification: { sourceRevision: currentRevision, completedRevision: currentRevision } } };
        if (actions.filter((entry) => entry === "watch").length === 1) return { status: "needs-turn", reason: "repair-checks", prompt: "Fix CI failure.", detail: "CI failed." };
        if (stage === "watch") return { status: "succeeded", result: { type: "watch-checks", outcome: "passed", checks: [{ name: "ci", state: "SUCCESS" }] } };
        return { status: "succeeded", result: { type: "mark-pr-ready", prUrl: "https://github.com/acme/app/pull/1" } };
      },
    });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: currentRevision });
    const id = await startedAgentRun(h, buildAgentRunStartInput({ workspaceId: "ws-1", taskId: "task-1", agent: custom, assignment: "Check and repair CI", now: new Date(START) }));
    if (!actionSource) await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "Checked" } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.current(id).stageId).toBe("watch");
    expect(h.runCalls[1]?.prompt).toContain("stave_run_workspace_script");
    expect(h.runCalls[1]?.hostPromptInstructions).toContain("Do not call `stave_report_stage`");
    expect(h.runCalls[1]?.hostPromptInstructions).not.toContain("Tests pass");
    await expect(h.runtime.reportStage({ agentRunKey: "key-turn-2", report: { summary: "Cannot self-complete an action" } })).rejects.toThrow();
    await expect(h.runtime.blockStage({ agentRunKey: "key-turn-2", block: { missing: "Cannot replace host action state", kind: "environment" } })).rejects.toThrow();
    h.grants.set("fake-repair", { ...h.grants.get("key-turn-2")!, turnId: "unrelated-turn" });
    await expect(h.runtime.runWorkspaceScript({ agentRunKey: "fake-repair", scriptId: "check" })).rejects.toThrow();
    currentRevision = { status: "known", revision: "repaired-commit", contentRevision: "b".repeat(64) };
    if (checked) expect(await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-2", scriptId: "check" })).toMatchObject({ verified: true });
    h.endTurn("turn-2"); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe(checked ? "completed" : "running");
    expect(actions).toEqual([...(actionSource ? ["test"] : []), ...(checked ? ["watch", "watch", "ready"] : ["watch"])]);
    if (checked) {
      const detail = await h.runtime.get({ agentRunId: id });
      expect(detail.report?.acceptanceCriteria).toContainEqual({ text: "Tests pass", status: "met" });
      expect(describeDoneWhen(detail)).toContainEqual(expect.objectContaining({ text: "Tests pass", status: "met-verified" }));
      expect(detail.report?.stages.find((stage) => stage.stageId === "watch")?.evidence).toContainEqual(expect.objectContaining({ scriptId: "check", freshness: "current", source: "stave" }));
    }
    else expect(h.current(id).status).toBe("blocked");
  });
  test.each(["watch-checks", "mark-pr-ready"] as const)("pure polling does not rehash or block on local edits, while completion still verifies: %s", async (type) => {
    let currentRevision: WorkspaceRevision = { status: "known", revision: "checked", contentRevision: "a".repeat(64) };
    let reads = 0, writes = 0, finished = false, clock = Date.parse(START);
    let executor!: ReturnType<typeof createAgentRunActionExecutor>;
    const custom = { ...agent, id: "custom-checker", workflow: [
      { ...DRAFT, acceptanceCriteria: [{ text: "Tests pass", verification: "stave-check", scriptIds: ["check"] }] },
      { id: "poll", title: "Poll", kind: "action", action: type === "watch-checks" ? { type, repairAttempts: 1, timeoutMinutes: 30 } : { type } },
    ] } as AgentConfig;
    const h = checkedHarness({ taskAgent: () => custom, readWorkspaceRevision: async () => { reads++; return currentRevision; },
      runWorkspaceScript: async () => ({ ...scriptMetadata, exitCode: 0, output: "passed", verification: { sourceRevision: currentRevision, completedRevision: currentRevision } }),
      performAction: (args) => executor(args),
    });
    executor = createAgentRunActionExecutor({ store: h.store, resolveWorkspacePath: async () => "/tmp/workspace", now: () => new Date(clock), scm: {
      readPullRequest: async () => ({ ok: true, value: { number: 1, url: "https://github.com/acme/app/pull/1", state: "OPEN", isDraft: true,
        headRefOid: type === "mark-pr-ready" && !finished ? "older-head" : "head", mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" } }),
      headSha: async () => "head", hasUnpushedCommits: async () => false,
      readChecks: async () => ({ ok: true, value: [{ name: "ci", state: finished ? "SUCCESS" : "PENDING" }] }),
      markReady: async () => { writes++; return { ok: true, value: true }; },
    } as AgentRunScmPort });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: currentRevision });
    const id = await startedAgentRun(h, buildAgentRunStartInput({ workspaceId: "ws-1", taskId: "task-1", agent: custom, assignment: "Check and wait", now: new Date(START) }));
    await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "Checked" } });
    h.endTurn("turn-1"); await h.tick();
    const before = reads;
    for (const revision of [{ status: "unknown", reason: "changing" }, { status: "known", revision: "edited", contentRevision: "b".repeat(64) }] as WorkspaceRevision[]) {
      currentRevision = revision;
      await h.tick();
      expect(h.current(id).status).toBe("running");
      expect(reads).toBe(before);
    }
    finished = true; clock += 61_000;
    await h.tick();
    expect(reads).toBeGreaterThan(before);
    expect(h.current(id).status).toBe("blocked");
    expect(writes).toBe(0);
    h.runtime.stop();
  });
  test.each(["commit-only", "changed-before-action", "changed-by-action"])("publication checks its input and preserves content-bound verification: %s", async (mode) => {
    let currentRevision: WorkspaceRevision = { status: "known", revision: "checked", contentRevision: "a".repeat(64) };
    let actions = 0, publications = 0;
    let executor!: ReturnType<typeof createAgentRunActionExecutor>;
    const custom = { ...agent, id: "custom-checker", workflow: [
      { ...DRAFT, acceptanceCriteria: [{ text: "Tests pass", verification: "stave-check", scriptIds: ["check"] }] }, OPEN_PR,
    ] } as AgentConfig;
    const h = checkedHarness({ taskAgent: () => custom, readWorkspaceRevision: async () => currentRevision,
      runWorkspaceScript: async () => ({ ...scriptMetadata, exitCode: 0, output: "passed", verification: { sourceRevision: currentRevision, completedRevision: currentRevision } }),
      performAction: (args) => executor(args),
    });
    executor = createAgentRunActionExecutor({ store: h.store, resolveWorkspacePath: async () => "/tmp/workspace", scm: {
      currentBranch: async () => "feature", readBaseBranch: async () => "main", readPullRequest: async () => ({ ok: true, value: null }),
      hasUncommittedChanges: async () => true,
      commitAll: async () => {
        actions += 1;
        currentRevision = { status: "known", revision: "committed", contentRevision: (mode === "changed-by-action" ? "b" : "a").repeat(64) };
        return { ok: true, value: true };
      },
      push: async () => { publications += 1; return { ok: true, value: true }; },
      readCommitLog: async () => ({ baseBranch: "main", log: "fix: change" }),
      createDraftPullRequest: async () => { publications += 1; return { ok: true, value: { url: "https://github.com/acme/app/pull/1", created: true } }; },
    } as AgentRunScmPort });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: currentRevision });
    const id = await startedAgentRun(h, buildAgentRunStartInput({ workspaceId: "ws-1", taskId: "task-1", agent: custom, assignment: "Check then publish", now: new Date(START) }));
    await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "Checked" } });
    if (mode === "changed-before-action") currentRevision = { status: "known", revision: "unverified-edit", contentRevision: "b".repeat(64) };
    h.endTurn("turn-1"); await h.tick();
    expect(actions).toBe(mode === "changed-before-action" ? 0 : 1);
    expect(publications).toBe(mode === "commit-only" ? 2 : 0);
    expect(h.aggregate(id).agentRun.state).toBe(mode === "commit-only" ? "completed" : "running");
    if (mode !== "commit-only") expect(h.current(id).status).toBe("blocked");
    if (mode === "changed-before-action") expect(h.current(id).detail).toContain("this action has not run");
  });
  test.each(["unchanged", "edited", "rechecked"])("final reports inherit current host checks through the runtime: %s", async (mode) => {
    let currentRevision = revision;
    const custom = { ...agent, id: "custom-checker", workflow: [
      { ...DRAFT, acceptanceCriteria: [{ text: "Tests pass", verification: "stave-check", scriptIds: ["check"] }] }, POLISH,
    ] } as AgentConfig;
    const h = checkedHarness({ taskAgent: () => custom, readWorkspaceRevision: async () => currentRevision,
      runWorkspaceScript: async () => ({ ...scriptMetadata, exitCode: 0, output: "passed", verification: { sourceRevision: currentRevision, completedRevision: currentRevision } }),
    });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
    const id = await startedAgentRun(h, buildAgentRunStartInput({ workspaceId: "ws-1", taskId: "task-1", agent: custom, assignment: "Check then finish", now: new Date(START) }));
    await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "Checked" } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.current(id).stageId).toBe(POLISH.id);
    if (mode !== "unchanged") currentRevision = { status: "known", revision: "polished" };
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: currentRevision });
    if (mode === "rechecked") await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-2", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-2", report: { summary: "Finished" } });
    expect(h.current(id).report).toMatchObject({ workspaceRevision: currentRevision });
    h.endTurn("turn-2"); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe(mode === "edited" ? "running" : "completed");
    if (mode === "edited") expect(h.current(id)).toMatchObject({ status: "blocked", blockReason: "acceptance-unmet" });
  });
  test("report without host check blocks; the next report after the check completes with persisted evidence", async () => {
    const h = checkedHarness();
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
    const id = await startedAgentRun(h, input());
    expect(h.aggregate(id).agentRun.workflow.stages[0]!.acceptanceCriteria).toEqual([{ text: "Workspace checks pass", required: true, verification: "stave-check", scriptIds: ["check"], scriptDefinitions }]);
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { ...COMPLETE, acceptanceCriteria: [{ text: "Workspace checks pass", status: "met" }] } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.current(id)).toMatchObject({ status: "blocked", blockReason: "acceptance-unmet" });
    expect(h.current(id).detail).toContain("Run `stave_run_workspace_script` with script `check` on the final revision, then report again");
    h.userTurn("reply");
    h.grants.set("reply-key", { agentRunId: id, stageId: "work", attempt: 1, taskId: "task-1", turnId: "reply" });
    const receipt = await h.runtime.runWorkspaceScript({ agentRunKey: "reply-key", scriptId: "check" });
    expect(receipt).toMatchObject({ exitCode: 0, verified: true, sourceRevision: revision, completedRevision: revision });
    await h.runtime.reportStage({ agentRunKey: "reply-key", report: { summary: "Checked final work" } });
    h.endTurn("reply"); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe("completed");
    expect(h.current(id).facts?.workspaceScripts?.[0]).toMatchObject({ source: "stave", exitCode: 0, verification: { sourceRevision: revision, completedRevision: revision }, durationMs: expect.any(Number) });
    expect(h.current(id).report).toMatchObject({ workspaceRevision: revision });
    const report = (await h.runtime.get({ agentRunId: id })).report!;
    expect(report.acceptanceCriteria).toContainEqual({ text: "Workspace checks pass", required: true, status: "met" });
    expect(report.stages[0]!.evidence).toContainEqual(expect.objectContaining({ source: "stave", exitCode: 0, freshness: "current" }));
  });
  test("script tool refuses non-run, read-only, unknown-script and action-stage callers", async () => {
    const h = checkedHarness();
    await expect(h.runtime.runWorkspaceScript({ agentRunKey: "missing", scriptId: "check" })).rejects.toThrow();
    const id = await startedAgentRun(h, input());
    await expect(h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "unknown" })).rejects.toThrow("Unknown workspace action");
    const readonly = checkedHarness({ taskAgent: () => ({ ...agent, permission: "read-only" }) });
    await startedAgentRun(readonly, input());
    await expect(readonly.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" })).rejects.toThrow("read-only");
    const aggregate = h.aggregate(id);
    aggregate.agentRun.workflow.stages = [OPEN_PR];
    h.store.apply({ agentRun: aggregate.agentRun, upserts: [{ ...h.current(id), stageId: OPEN_PR.id }], events: [] }, new Date(START));
    h.grants.set("action-key", { agentRunId: id, stageId: OPEN_PR.id, attempt: 1, taskId: "task-1", turnId: "turn-1" });
    await expect(h.runtime.runWorkspaceScript({ agentRunKey: "action-key", scriptId: "check" })).rejects.toThrow("host-issued checks repair");
  });
  test("failure records bounded host evidence; concurrent second invocation is refused", async () => {
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const pending = new Promise<void>(resolve => { release = resolve; });
    const h = checkedHarness({ runWorkspaceScript: async () => {
      entered(); await pending;
      return { ...scriptMetadata, exitCode: 1, output: "x".repeat(4_000), verification: { sourceRevision: revision, completedRevision: revision } };
    } });
    const id = await startedAgentRun(h, input());
    const first = h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await started;
    await expect(h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" })).rejects.toThrow("already running");
    release();
    expect(await first).toMatchObject({ exitCode: 1, verified: false });
    expect(h.current(id).facts?.workspaceScripts?.[0]).toMatchObject({ source: "stave", exitCode: 1, outputTail: "x".repeat(2_000) });
  });
  test("retry dispatches the failed check output and preserves the criterion for a fresh check", async () => {
    const h = checkedHarness({ runWorkspaceScript: async () => ({
      ...scriptMetadata, exitCode: 1, output: "Export fixture failed", verification: { sourceRevision: revision, completedRevision: revision },
    }) });
    const id = await startedAgentRun(h, input());
    await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "done" } });
    h.endTurn("turn-1"); await h.tick();
    await h.runtime.retryStage({ agentRunId: id, stageId: "work", attempt: 1 });
    await h.tick();
    expect(h.aggregate(id).agentRun.workflow.stages[0]!.acceptanceCriteria?.[0]).toMatchObject({ verification: "stave-check" });
    expect(h.current(id).facts?.workspaceScripts).toBeUndefined();
    const briefing = await h.runtime.getForGrant({ agentRunKey: "key-turn-2" });
    for (const text of [h.runCalls.at(-1)!.prompt, briefing.currentStage.attemptContext ?? ""]) {
      expect(text).toContain("acceptance-unmet");
      expect(text).toContain("Export fixture failed");
      expect(text).not.toContain("The user asked for changes");
    }
  });
  test("a changed ignored check definition is refused and cannot satisfy acceptance", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "stave-frozen-check-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd });
      writeFileSync(join(cwd, ".gitignore"), ".stave/\n");
      execFileSync("git", ["add", ".gitignore"], { cwd });
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "test: seed ignored check"], { cwd });
      mkdirSync(join(cwd, ".stave"));
      const configure = (command: string) => writeFileSync(join(cwd, ".stave/scripts.json"), JSON.stringify({ version: 2, actions: { check: { commands: [command], target: "workspace" } } }));
      configure("exit 1");
      const before = await readWorkspaceRevision(cwd);
      let executions = 0;
      const h = checkedHarness({ resolveWorkspacePath: async () => cwd, readWorkspaceRevision,
        listWorkspaceActionScripts: async () => (await resolveScriptsForWorkspace({ repositoryPath: cwd, workspacePath: cwd }))!.actions.map(script => ({ scriptId: script.id,
          definitionHash: workspaceScriptDefinitionHash(script, { repositoryPath: cwd, workspacePath: cwd, workspaceName: "test", branch: "main" }) })),
        runWorkspaceScript: async () => { executions++; return { ...scriptMetadata, exitCode: 0, output: "", verification: { sourceRevision: revision, completedRevision: revision } }; },
      });
      h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: before });
      const id = await startedAgentRun(h, input());
      configure("true");
      expect(await readWorkspaceRevision(cwd)).toEqual(before);
      await expect(h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" })).rejects.toThrow("definition changed");
      expect(executions).toBe(0);
      await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "done", acceptanceCriteria: [{ text: "Workspace checks pass", status: "met" }] } });
      h.endTurn("turn-1"); await h.tick();
      expect(h.current(id)).toMatchObject({ status: "blocked", blockReason: "acceptance-unmet" });
      expect(h.current(id).facts?.workspaceScripts).toBeUndefined();
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
  test("admission reads no revision; an unreadable revision keeps the default check and blocks the report with its reason", async () => {
    let reads = 0;
    const h = checkedHarness({ readWorkspaceRevision: async () => { reads++; return { status: "unknown", reason: "limit" }; } });
    const id = await startedAgentRun(h, input());
    expect(reads).toBe(0);
    expect(h.aggregate(id).agentRun.workflow.stages[0]!.acceptanceCriteria).toEqual([{ text: "Workspace checks pass", required: true, verification: "stave-check", scriptIds: ["check"], scriptDefinitions }]);
    expect(h.store.listEventsByKind(id, ["agent-run-started"])[0]!.detail.workspaceCheckNotice).toBeUndefined();
    await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "done", acceptanceCriteria: [{ text: "Workspace checks pass", status: "met" }] } });
    h.endTurn("turn-1"); await h.tick();
    expect(reads).toBeGreaterThan(0);
    expect(h.current(id)).toMatchObject({ status: "blocked", blockReason: "acceptance-unmet" });
    expect(h.current(id).detail).toContain("200-file");
  });
  test("an existing default criterion is upgraded in place and remains gated by the host check", async () => {
    const h = checkedHarness();
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
    const start = input();
    start.workflow.stages[0]!.acceptanceCriteria = [{ text: "Workspace checks pass", verification: "agent-report" }];
    const id = await startedAgentRun(h, start);
    expect(h.aggregate(id).agentRun.workflow.stages[0]!.acceptanceCriteria).toEqual([{ text: "Workspace checks pass", required: true, verification: "stave-check", scriptIds: ["check"], scriptDefinitions }]);
    expect(h.store.listEventsByKind(id, ["agent-run-started"])[0]!.detail.workspaceCheckNotice).toBeUndefined();
    await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "done" } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe("completed");
  });
  test("reports without stave-check do not read revisions", async () => {
    let reads = 0;
    const h = checkedHarness({ readWorkspaceRevision: async () => { reads++; return revision; } });
    await startedAgentRun(h, startInput({ workflow: workflow([DRAFT]) }));
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "done" } });
    expect(reads).toBe(0);
  });
  test("Run again rebinds the previous workflow after a script edit and completes with the new host check", async () => {
    let definitions = scriptDefinitions;
    const custom = { ...agent, id: "custom-checker", workflow: [{ ...DRAFT, acceptanceCriteria: [{ text: "Custom checks pass", verification: "stave-check" }] }] } as AgentConfig;
    const h = checkedHarness({ taskAgent: () => custom, listWorkspaceActionScripts: async () => definitions,
      runWorkspaceScript: async () => ({ ...scriptMetadata, definitionHash: definitions[0]!.definitionHash, exitCode: 0, output: "passed", verification: { sourceRevision: revision, completedRevision: revision } }),
    });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
    let stages = custom.workflow!;
    for (const turn of [1, 2]) {
      const start = buildAgentRunStartInput({ workspaceId: "ws-1", taskId: "task-1", agent: { ...custom, workflow: stages }, assignment: "Check work", now: new Date(START) });
      const id = await startedAgentRun(h, start);
      stages = h.aggregate(id).agentRun.workflow.stages;
      expect(stages[0]!.acceptanceCriteria?.[0]?.scriptDefinitions).toEqual(definitions);
      expect(await h.runtime.runWorkspaceScript({ agentRunKey: `key-turn-${turn}`, scriptId: "check" })).toMatchObject({ verified: true });
      await h.runtime.reportStage({ agentRunKey: `key-turn-${turn}`, report: { summary: "Checked" } });
      h.endTurn(`turn-${turn}`); await h.tick();
      expect(h.aggregate(id).agentRun.state).toBe("completed");
      expect(h.current(id).facts?.workspaceScripts?.[0]?.definitionHash).toBe(definitions[0]!.definitionHash);
      definitions = [{ scriptId: "check", definitionHash: "b".repeat(64) }];
    }
  });
  test("explicit script subset completes with its selected action and missing actions refuse before persistence", async () => {
    const h = checkedHarness({ listWorkspaceActionScripts: async () => [...scriptDefinitions, { scriptId: "other", definitionHash: "b".repeat(64) }] });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
    const start = input();
    start.workflow.stages[0]!.acceptanceCriteria = [{ text: "Lint passes", verification: "stave-check", scriptIds: ["check"] }];
    const id = await startedAgentRun(h, start);
    expect(h.aggregate(id).agentRun.workflow.stages[0]!.acceptanceCriteria).toEqual([{ text: "Lint passes", verification: "stave-check", scriptIds: ["check"], scriptDefinitions }]);
    await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "Checked" } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe("completed");
    for (const scripts of [[], [{ scriptId: "other", definitionHash }]]) {
      const refused = checkedHarness({ listWorkspaceActionScripts: async () => scripts });
      await expect(refused.runtime.startAgentRun(start)).rejects.toThrow(scripts.length ? "'check'" : "no action script");
      expect(refused.store.listRecentAgentRuns()).toEqual([]);
      expect(refused.runCalls).toEqual([]);
    }
  });
  test("a check that modifies the tree returns its reason and blocks the final report", async () => {
    const changed = { status: "known" as const, revision: "modified-by-check" };
    const h = checkedHarness({ runWorkspaceScript: async () => ({ ...scriptMetadata, exitCode: 0, output: "", verification: { sourceRevision: revision, completedRevision: changed } }) });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
    const id = await startedAgentRun(h, input());
    expect(await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" })).toMatchObject({ verified: false, reason: expect.stringContaining("changed the workspace") });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "done" } });
    h.endTurn("turn-1"); await h.tick();
    expect(h.current(id).detail).toContain("changed the workspace");
  });
  for (const action of ["pause", "cancel", "stop"] as const) test(`${action} aborts a running workspace script and fences its late evidence`, async () => {
    let signal!: AbortSignal;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const h = checkedHarness({ runWorkspaceScript: async args => { signal = args.signal; entered(); return new Promise(() => {}); } });
    const id = await startedAgentRun(h, input());
    const pending = h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" }).catch(error => error);
    await started;
    if (action === "stop") h.runtime.stop(); else await h.runtime[action]({ agentRunId: id });
    expect(signal.aborted).toBe(true);
    expect(await pending).toBeInstanceOf(Error);
    expect(h.current(id).facts?.workspaceScripts).toBeUndefined();
  });

  for (const origin of ["agent", undefined] as const) for (const changed of [false, true]) test(`custom ${origin ?? "saved"} workflow ${changed ? "refuses a changed definition and blocks" : "completes with its own frozen stave-check"}`, async () => {
    const custom = { ...agent, id: "custom-checker", workflow: [{ ...DRAFT, id: "work", acceptanceCriteria: [{ text: "Custom checks pass", verification: "stave-check" }] }] } as AgentConfig;
    let definitions = scriptDefinitions;
    const h = checkedHarness({ taskAgent: () => custom, listWorkspaceActionScripts: async () => definitions });
    h.setFacts({ ...EMPTY_STAGE_FACTS, workspaceRevision: revision });
    const start = buildAgentRunStartInput({ workspaceId: "ws-1", taskId: "task-1", agent: custom, assignment: "Check custom work", now: new Date(START) });
    if (!origin) delete start.origin;
    const id = await startedAgentRun(h, start);
    expect(h.aggregate(id).agentRun.workflow.stages[0]!.acceptanceCriteria).toEqual([{ text: "Custom checks pass", verification: "stave-check", scriptIds: ["check"], scriptDefinitions }]);
    if (changed) {
      definitions = [{ scriptId: "check", definitionHash: "b".repeat(64) }];
      await expect(h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" })).rejects.toThrow("definition changed");
    } else expect(await h.runtime.runWorkspaceScript({ agentRunKey: "key-turn-1", scriptId: "check" })).toMatchObject({ verified: true });
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: { summary: "done", acceptanceCriteria: [{ text: "Custom checks pass", status: "met" }] } });
    h.endTurn("turn-1"); await h.tick();
    if (changed) expect(h.current(id)).toMatchObject({ status: "blocked", blockReason: "acceptance-unmet" });
    else expect(h.aggregate(id).agentRun.state).toBe("completed");
  });
  test("a skipped-default notice survives stage retry and appears once in the final report", async () => {
    const h = checkedHarness();
    const start = input();
    // Twenty optional criteria fill the stage, so the default check cannot be inserted.
    start.workflow.stages[0]!.acceptanceCriteria = Array.from({ length: 20 }, (_, i) => ({ text: `Criterion ${i}`, required: false }));
    const id = await startedAgentRun(h, start);
    const notice = h.current(id).facts!.workspaceCheckNotice;
    expect(notice).toContain("invalid");
    expect(h.store.listEventsByKind(id, ["agent-run-started"])[0]!.detail.workspaceCheckNotice).toBe(notice);
    expect(h.aggregate(id).agentRun.workflow.stages[0]!.acceptanceCriteria).toHaveLength(20);
    await h.runtime.blockStage({ agentRunKey: "key-turn-1", block: { missing: "Retry this stage", kind: "environment", evidence: "The required test service is unavailable." } });
    h.endTurn("turn-1"); await h.tick();
    await h.runtime.retryStage({ agentRunId: id, stageId: "work", attempt: 1 });
    await h.tick();
    expect(h.current(id).attempt).toBe(2);
    expect(h.current(id).facts?.workspaceCheckNotice).toBe(notice);
    expect(h.current(id).facts?.workspaceScripts).toBeUndefined();
    await h.runtime.reportStage({ agentRunKey: "key-turn-2", report: { summary: "done" } });
    h.endTurn("turn-2"); await h.tick();
    expect(h.aggregate(id).agentRun.state).toBe("completed");
    const report = (await h.runtime.get({ agentRunId: id })).report!;
    expect(report.stages[0]!.evidence.filter(entry => entry.label === notice)).toHaveLength(1);
  });

});

describe("run runtime: active time", () => {
  const MIN = 60_000;
  const started = Date.parse(START);

  test("the detail counts the run's time without its pause", async () => {
    const h = createHarness();
    const id = await startedAgentRun(h);
    h.advance(10 * MIN);
    await h.runtime.pause({ agentRunId: id });
    const pausedAt = Date.parse(h.aggregate(id).agentRun.updatedAt);
    h.advance(30 * MIN);
    const paused = await h.runtime.get({ agentRunId: id });
    expect(paused.activeTime).toEqual({ activeMs: pausedAt - started, activeSince: null });
    await h.runtime.resume({ agentRunId: id });
    const resumedAt = h.aggregate(id).agentRun.updatedAt;
    const resumed = await h.runtime.get({ agentRunId: id });
    // The 30 paused minutes are left out; the clock goes on from the resume.
    expect(resumed.activeTime).toEqual({ activeMs: pausedAt - started, activeSince: resumedAt });
  });

  test("an approval the lead task holds open stops the clock until it is answered", async () => {
    const h = createHarness();
    const id = await startedAgentRun(h);
    h.advance(4 * MIN);
    h.setSnapshot({ pendingApprovalCount: 1 });
    await h.tick();
    const waits = () => h.store.listEventsByKind(id, ["user-wait-started", "user-wait-ended"]);
    expect(waits().map((event) => [event.kind, event.detail])).toEqual([["user-wait-started", { reason: "approval" }]]);
    const waitingAt = Date.parse(waits()[0]!.createdAt);
    // Further ticks while it waits record nothing new.
    h.advance(20 * MIN);
    await h.tick();
    expect(waits()).toHaveLength(1);
    expect((await h.runtime.get({ agentRunId: id })).activeTime).toEqual({ activeMs: waitingAt - started, activeSince: null });
    h.setSnapshot({ pendingApprovalCount: 0 });
    await h.tick();
    expect(waits().map((event) => event.kind)).toEqual(["user-wait-started", "user-wait-ended"]);
    const answered = await h.runtime.get({ agentRunId: id });
    expect(answered.activeTime).toEqual({ activeMs: waitingAt - started, activeSince: waits()[1]!.createdAt });
  });

  test("a question and a stage's sign-off are waits on the user too", async () => {
    const h = createHarness();
    const id = await startedAgentRun(h, startInput({ workflow: workflow([DRAFT, { ...POLISH, signOff: "ask" }]) }));
    h.setSnapshot({ pendingUserInputCount: 1 });
    await h.tick();
    h.setSnapshot({ pendingUserInputCount: 0 });
    await h.tick();
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    h.endTurn("turn-1");
    await h.tick();
    expect(h.current(id)).toMatchObject({ stageId: "polish", status: "awaiting-sign-off" });
    h.advance(15 * MIN);
    await h.runtime.signOff({ agentRunId: id, stageId: "polish", attempt: 1 });
    await h.tick();
    expect(h.store.listEventsByKind(id, ["user-wait-started", "user-wait-ended"]).map((event) => [event.kind, event.detail])).toEqual([
      ["user-wait-started", { reason: "question" }],
      ["user-wait-ended", {}],
      ["user-wait-started", { reason: "sign-off" }],
      ["user-wait-ended", {}],
    ]);
    // The 15 minutes at the sign-off card are not active time.
    const detail = await h.runtime.get({ agentRunId: id });
    const [, , signOffAsked, signedOff] = h.store.listEventsByKind(id, ["user-wait-started", "user-wait-ended"]);
    expect(Date.parse(signedOff!.createdAt) - Date.parse(signOffAsked!.createdAt)).toBeGreaterThanOrEqual(15 * MIN);
    expect(detail.activeTime!.activeMs).toBeLessThan(15 * MIN);
  });

  test("a completed run keeps its active time, stops counting and reports it", async () => {
    const h = createHarness();
    const id = await startedAgentRun(h, startInput({ workflow: workflow([DRAFT]) }));
    h.advance(6 * MIN);
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    h.endTurn("turn-1");
    await h.tick();
    const detail = await h.runtime.get({ agentRunId: id });
    expect(detail.agentRun.state).toBe("completed");
    const endedAt = Date.parse(h.store.listEventsByKind(id, ["agent-run-ended"])[0]!.createdAt);
    expect(detail.activeTime).toEqual({ activeMs: endedAt - started, activeSince: null });
    expect(detail.report?.activeMs).toBe(endedAt - started);
  });

  test("a clean restart leaves out the time the host was stopped", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const first = createHarness({ store, turns });
    first.runtime.start();
    const id = await startedAgentRun(first);
    first.advance(10 * MIN);
    first.runtime.stop();
    const stoppedAt = Date.parse(store.listEventsByKind(id, ["host-stopped"])[0]!.createdAt);
    expect(stoppedAt - started).toBeGreaterThanOrEqual(10 * MIN);

    const restarted = createHarness({ store, turns, turnPrefix: "after" });
    restarted.advance(2 * 60 * MIN);
    restarted.runtime.start();
    await restarted.tick();
    const back = store.listEventsByKind(id, ["host-started"]).at(-1)!;
    expect(back.detail).toEqual({});
    const detail = await restarted.runtime.get({ agentRunId: id });
    expect(detail.activeTime).toEqual({ activeMs: stoppedAt - started, activeSince: back.createdAt });
    restarted.runtime.stop();
  });

  test("after a crash the clock stops where the host was last seen", async () => {
    const store = new AgentRunStore(new Database(":memory:"));
    const turns: AgentRunTurnRow[] = [];
    const crashed = createHarness({ store, turns });
    const id = await startedAgentRun(crashed);
    const lastSeen = [store.listRecentEvents(id, 1).at(-1)!.createdAt, crashed.aggregate(id).agentRun.updatedAt]
      .reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest));

    const restarted = createHarness({ store, turns, turnPrefix: "after" });
    restarted.advance(3 * 60 * MIN);
    restarted.runtime.start();
    await restarted.tick();
    const back = store.listEventsByKind(id, ["host-started"])[0]!;
    expect(back.detail).toEqual({ lastSeenAt: lastSeen });
    const detail = await restarted.runtime.get({ agentRunId: id });
    expect(detail.activeTime).toEqual({ activeMs: Date.parse(lastSeen) - started, activeSince: back.createdAt });
    restarted.runtime.stop();
  });
});

describe("automatic controller ownership guards", () => {
  for (const action of ["pause", "resume", "cancel"] as const) {
    test(`${action} rechecks ownership after a queued human takeover`, async () => {
      const h = createHarness();
      const detail = await h.runtime.startAgentRun(startInput());
      await h.runtime.whenIdle();
      const id = detail.agentRun.id;
      if (action === "resume") await h.runtime.pause({ agentRunId: id });
      const takeover = h.runtime.takeOver({ agentRunId: id });
      // Takeover has not committed yet: checking only before enqueue would pass.
      const control = h.runtime[action]({ agentRunId: id }, (run) => {
        if (run.pauseReason === "taken-over") throw new Error("Human owns this task");
      });
      await takeover;
      await expect(control).rejects.toThrow("Human owns this task");
      expect((await h.runtime.get({ agentRunId: id })).agentRun).toMatchObject({
        state: "paused", pauseReason: "taken-over",
      });
      h.runtime.stop();
    });
  }
});

test("automatic start rechecks ownership after reporting admission waits", async () => {
  let release!: () => void;
  let began!: () => void;
  const ready = new Promise<void>((resolve) => { began = resolve; });
  let owned = true;
  const h = createHarness({ extra: { isReportingAvailable: async () => {
    began(); await new Promise<void>((resolve) => { release = resolve; }); return true;
  } } });
  const start = h.runtime.startAgentRun(startInput(), () => {
    if (!owned) throw new Error("Assignment was released");
  });
  await ready;
  owned = false; release();
  await expect(start).rejects.toThrow("Assignment was released");
  expect((await h.runtime.list()).agentRuns).toEqual([]);
  h.runtime.stop();
});

describe("run runtime: hand-back restarts the started current stage", () => {
  async function atFinalStage() {
    const h = createHarness();
    const id = await startedAgentRun(h);
    await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
    h.endTurn("turn-1"); await h.tick();
    expect(h.current(id)).toMatchObject({ stageId: "polish", attempt: 1, status: "running" });
    return { h, id };
  }

  test("after restart and resume the tick starts a new turn on the fresh pending attempt of the final stage", async () => {
    const { h, id } = await atFinalStage();
    const earlier = h.current(id).startedAt!;
    await h.runtime.takeOver({ agentRunId: id });
    h.endTurn("turn-2");
    await h.runtime.restartStageAndResume({ agentRunId: id });
    const records = h.aggregate(id).stages.filter((stage) => stage.stageId === "polish");
    expect(records.map(({ attempt, status }) => [attempt, status]).sort()).toEqual([[1, "cancelled"], [2, "pending"]]);
    expect(h.aggregate(id).agentRun).toMatchObject({ state: "running", pauseReason: null });
    await h.tick();
    expect(h.runCalls).toHaveLength(3);
    expect(h.runCalls[2]!.agentRunStage).toMatchObject({ stageId: "polish", attempt: 2 });
    expect(h.current(id)).toMatchObject({ stageId: "polish", attempt: 2, status: "running" });
    expect(Date.parse(h.current(id).startedAt!)).toBeGreaterThan(Date.parse(earlier));
    h.runtime.stop();
  });

  test("ordinary runs are unaffected, and a refused restart changes nothing", async () => {
    const { h, id } = await atFinalStage();
    // A plain takeover and Resume keep the same stage attempt.
    await h.runtime.takeOver({ agentRunId: id });
    h.endTurn("turn-2");
    await h.runtime.resume({ agentRunId: id });
    await h.tick();
    expect(h.current(id)).toMatchObject({ stageId: "polish", attempt: 1 });
    expect(h.store.listEventsByKind(id, ["stage-retried"])).toEqual([]);
    // Restart applies only to a taken-over run; resume and restart are one transition.
    await expect(h.runtime.restartStageAndResume({ agentRunId: id })).rejects.toThrow();
    await h.runtime.takeOver({ agentRunId: id });
    const before = h.aggregate(id);
    await expect(h.runtime.restartStageAndResume({ agentRunId: id }, () => { throw new Error("Ownership changed"); })).rejects.toThrow("Ownership changed");
    expect(h.aggregate(id)).toEqual(before);
    h.runtime.stop();
  });
});


test("archives artifacts before report persistence and leaves a failed archive retryable", async () => {
  let fail = true;
  const h = createHarness({ extra: { archiveReportArtifacts: async (request) => {
    expect(request.taskId).toBeTruthy();
    if (fail) throw new Error("asset missing");
    return { artifacts: request.artifacts.map((artifact) => ({ ...artifact, url: "https://example.com/archived", sourceUrl: artifact.url })), discard: async () => {} };
  } } });
  const id = await startedAgentRun(h);
  const report = { ...COMPLETE, artifacts: [{ label: "Original", url: "file:///tmp/repo-ws/report.html", presentation: "example" }] };
  await expect(h.runtime.reportStage({ agentRunKey: "key-turn-1", report })).rejects.toThrow("asset missing");
  expect(h.current(id).report).toBeNull();
  fail = false;
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report });
  expect(h.current(id).report).toMatchObject({ artifacts: [{ url: "https://example.com/archived", sourceUrl: report.artifacts[0]!.url, presentation: "example" }] });
});

test("refuses a stale report before saving and discards a rejected batch without deleting existing reports", async () => {
  let archives = 0, discards = 0;
  const h = createHarness({ extra: { archiveReportArtifacts: async () => {
    archives++;
    return { artifacts: Array.from({ length: 101 }, (_, index) => ({ label: "Saved", url: `https://example.com/${index}` })), discard: async () => { discards++; } };
  } } });
  const id = await startedAgentRun(h);
  await expect(h.runtime.reportStage({ agentRunKey: "missing", report: COMPLETE })).rejects.toThrow();
  expect(archives).toBe(0);
  await expect(h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE })).rejects.toThrow("100");
  expect(discards).toBe(1);
  expect(h.current(id).report).toBeNull();
});

test("a failure after the report commits never discards its now-referenced saved pages", async () => {
  let discards = 0;
  const h = createHarness({ extra: { archiveReportArtifacts: async () => ({ artifacts: [{ label: "Saved", url: "https://example.com/saved" }], discard: async () => { discards++; } }) } });
  const id = await startedAgentRun(h);
  const apply = h.store.apply.bind(h.store);
  h.store.apply = (...args) => { apply(...args); throw new Error("post-commit delivery failed"); };
  await expect(h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE })).rejects.toThrow("post-commit");
  expect(h.current(id).report).toMatchObject({ artifacts: [{ label: "Saved", url: "https://example.com/saved" }] });
  expect(discards).toBe(0);
});

test("a Run refreshes missing quota on its captured account before dispatch and refuses exhausted usage", async () => {
  const account = "fresh-dispatch-regression";
  const policy = { version: 1 as const, profile: "balanced" as const, providerId: "claude-code" as const,
    allowedModels: ["sonnet"], modelLocked: true, effortLocked: true, initialEffort: "medium", accountProfileId: account, teamTurns: 30,
    concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
  const reads: unknown[] = [];
  const snapshot = emptyRateLimitsSnapshot();
  snapshot.claude = { ...snapshot.claude, source: "oauth", session: { usedPercent: 100, resetsAt: Date.parse(START) / 1000 + 3600 } };
  const h = createHarness({ extra: { freezeResources: () => policy, readAccountUsage: async (args) => { reads.push(args); return snapshot; } } });
  await startedAgentRun(h, startInput({ origin: "agent" }));
  expect(reads).toHaveLength(1);
  expect(reads[0]).toMatchObject({ accounts: { claudeAccountProfileId: account } });
  expect(h.runCalls).toHaveLength(0);
});


test("dispatch exhaustion persists a wake reservation without spending a turn and resumes once", async () => {
  const account = "dispatch-resume-regression";
  const policy = { version: 1 as const, profile: "balanced" as const, providerId: "claude-code" as const,
    allowedModels: ["sonnet"], modelLocked: true, effortLocked: true, initialEffort: "medium", accountProfileId: account, teamTurns: 30,
    concurrentHelpers: 2 as const, totalHelpers: 4 as const, parentReserve: 1 as const, maxChanges: 2 as const, cooldownTurns: 2 as const };
  let percent = 100;
  const h = createHarness({ extra: { freezeResources: () => policy, readAccountUsage: async () => {
    const snapshot = emptyRateLimitsSnapshot();
    snapshot.claude = { ...snapshot.claude, source: "oauth", session: { usedPercent: percent, resetsAt: null } };
    return snapshot;
  } } });
  const id = await startedAgentRun(h, startInput({ origin: "agent" }));
  expect(h.aggregate(id).agentRun).toMatchObject({ state: "paused", pauseReason: "usage-limit", turnCount: 0 });
  expect(h.store.readResources(id)?.spent).toBe(0);
  h.advance(5 * 60_000); await h.tick(); expect(h.runCalls).toHaveLength(0);
  percent = 5; h.advance(5 * 60_000); await Promise.all([h.tick(), h.tick()]);
  expect(h.runCalls).toHaveLength(1);
  expect(h.runCalls[0]?.runtimeOptions.claudeAccountProfileId).toBe(account);
  expect(h.store.readResources(id)?.spent).toBe(1);
});

test("a plain task reply checks ownership again just before saving the prompt", async () => {
  let changed = false;
  let persisted = 0;
  const h = createHarness({ extra: { runSupervisedTurn: async ({ beforePromptPersist }) => {
    changed = true;
    beforePromptPersist?.();
    return { turnId: `turn-${++persisted}` };
  } } });
  const id = await startedAgentRun(h, startInput({ origin: "agent", workflow: workflow([DRAFT]) }));
  changed = false;
  const count = persisted;
  const result = h.runtime.replyAsUser({ agentRunId: id, prompt: "Review this." }, () => {
    if (changed) throw new TarsOwnershipLostError("Changed owner");
  });
  await expect(result).rejects.toThrow("Changed owner");
  expect(persisted).toBe(count);
});

test.each(["hold", "ownership", "task control", "plain"] as const)("a guarded stage reply rejected at prompt admission preserves the run (%s)", async (kind) => {
  const gate = new TaskControlGate();
  const rejection = kind === "hold" ? new TarsRunHeldError("stop pending") : new TarsOwnershipLostError("Changed owner");
  let first = true;
  let atPersist = false;
  let gateError: unknown;
  const h = createHarness({ extra: { runSupervisedTurn: async ({ taskId, beforePromptPersist }) => {
    if (first) { first = false; throw new Error("Provider unavailable"); }
    if (kind === "task control") {
      const generation = gate.capture(taskId);
      gate.beginTakeover(taskId)();
      try { gate.assertCurrent(taskId, generation); } catch (error) { gateError = error; throw error; }
    }
    atPersist = true;
    beforePromptPersist!();
    throw new Error("The guard did not stop the prompt.");
  } } });
  const id = await startedAgentRun(h);
  expect(h.current(id).status).toBe("stuck");
  const before = h.aggregate(id);
  const events = h.store.listEventsByKind(id, ["turn-started", "turn-failed"]);
  const notifications = [...h.notifications];
  const result = h.runtime.replyAsUser({ agentRunId: id, prompt: "Continue.", turnId: "pinned",
    fileContexts: kind === "plain" ? undefined : [{ filePath: "report.md", language: "markdown", content: "# Saved" }] },
  () => { if (atPersist) throw rejection; });
  if (kind === "task control") {
    await expect(result).rejects.toThrow("Task control changed");
    await expect(result).rejects.toBe(gateError);
  } else {
    await expect(result).rejects.toBe(rejection);
  }
  expect(h.aggregate(id)).toEqual(before);
  expect(h.store.listEventsByKind(id, ["turn-started", "turn-failed"])).toEqual(events);
  expect(h.notifications).toEqual(notifications);
});

test("Tars recovery continues a blocked independent review through supervised admission", async () => {
  const h = createHarness({ extra: { routeAgentTurn: async ({ agentRun }) => ({
    fingerprint: agentRun.currentStageIndex === 1 ? { providerId: "codex", model: "gpt-5" } : agentRun.fingerprint,
    runtimeOptions: {}, route: "agent-model", rationale: "Current stage agent" }) } });
  const workflow = buildAgentRunWorkflow({ agent: { name: "Writer", permission: "auto", reviewBeforeDone: "always" }, now: new Date(START) });
  const id = await startedAgentRun(h, startInput({ workflow, origin: "agent" }));
  await h.runtime.reportStage({ agentRunKey: "key-turn-1", report: COMPLETE });
  h.endTurn("turn-1"); h.setFacts({ ...EMPTY_STAGE_FACTS, changedPaths: ["src/example.ts"] });
  h.setRunError(new Error("review provider temporarily unavailable")); await h.tick();
  expect(h.current(id).status).toBe("stuck");
  h.setRunError(null);
  const stage = h.current(id);
  const args = { agentRunId: id, stageId: stage.stageId, attempt: stage.attempt, feedback: "Continue reviewing the committed diff." };
  await expect(h.runtime.reply(args)).rejects.toThrow();
  const fileContexts = [{ filePath: "report.md", language: "markdown", content: "# Saved revision" }];
  await h.runtime.replyAsUser({ agentRunId: id, prompt: args.feedback, turnId: "saved-delivery", fileContexts }, () => {});
  expect(h.runCalls[2]?.initialContext).toEqual({ fileContexts });
  expect(h.runCalls).toHaveLength(3);
  expect(h.runCalls[2]?.agentRunStage?.stageId).toBe("review");
  expect(h.runCalls[2]?.turnId).toBe("saved-delivery");
  expect(h.runCalls[2]?.fingerprint).toEqual({ providerId: "codex", model: "gpt-5" });
  await h.runtime.pause({ agentRunId: id });
  await expect(h.runtime.replyAsUser({ agentRunId: id, prompt: args.feedback }, () => {})).rejects.toThrow("Resume");
  expect(h.runCalls).toHaveLength(3);
  expect(h.runCalls[2]?.prompt).toContain(args.feedback);
});


test("restart rechecks an older quota pause without a resume time, while manual pause stays held", async () => {
  const h = createHarness({ extra: { readUsageLimitStop: () => ({}), readAccountUsage: async () => null } });
  const id = await startedAgentRun(h);
  h.endTurn("turn-1"); await h.tick();
  const aggregate = h.aggregate(id);
  h.store.apply({ agentRun: { ...aggregate.agentRun, usageLimit: { ...aggregate.agentRun.usageLimit!, resumeAt: null } }, upserts: [], events: [] });
  const snapshot = emptyRateLimitsSnapshot();
  snapshot.claude = { ...snapshot.claude, source: "oauth", session: { usedPercent: 5, resetsAt: null } };
  const restarted = createHarness({ store: h.store, turns: h.turns, turnPrefix: "resumed", extra: { readAccountUsage: async () => snapshot } });
  restarted.advance(6 * 60_000); await Promise.all([restarted.tick(), restarted.tick()]);
  expect(restarted.runCalls).toHaveLength(1);
  await restarted.runtime.pause({ agentRunId: id });
  restarted.endTurn("resumed-1"); restarted.advance(10 * 60_000); await restarted.tick();
  expect(restarted.runCalls).toHaveLength(1);
  expect(restarted.aggregate(id).agentRun.pauseReason).toBe("paused-by-user");
});
