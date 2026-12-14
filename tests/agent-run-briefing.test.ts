import { describe, expect, test } from "bun:test";
import { describeChecks } from "../src/lib/agent-runs/briefing-evidence";
import { createLocalMcpReachabilityProbe } from "../electron/host-service/supervision/local-mcp-reachability";
import {
  AGENT_RUN_REPLY_LANGUAGE_RULE,
  AGENT_RUN_TURN_REASONS,
  buildAgentRunBriefing,
  describeAgentRunExecutionContext,
  buildAgentRunTurnContextPart,
  collectAcceptanceCriteria,
  compileAgentRunStagePrompt,
  agentRunPermissionRuntimeOptions,
} from "../src/lib/agent-runs/briefing";
import { REPLY_LANGUAGE_LABEL, REPLY_LANGUAGE_RULE, STAGE_REPORT_LANGUAGE_NOTE, withUserLanguage } from "../src/lib/supervision/reply-language";
import { extractStageFacts, parseDiffShortStat } from "../src/lib/agent-runs/facts";
import { AGENT_RUN_LIMITS, AgentRunStageRecordSchema, createStageRecord, enterStage, replaceStageRecord } from "../src/lib/agent-runs/domain";
import { buildAgentRunWorkflow } from "../src/lib/agent-runs/agent-run";
import { AgentRunInitialContextSchema } from "../src/lib/agent-runs/initial-context";
import { MAX_PROVIDER_TEXT_FIELD_CHARS } from "../src/lib/file-context-sanitization";
import { requestStageChanges } from "../src/lib/agent-runs/commands";
import { AGENT_RUN_NOW, applyChange, COMPLETE_REPORT, agentRunFixture } from "./fixtures/agent-run-fixtures";

/** The Request → PR fixture with Understand completed and Build current. */
function atBuild() {
  const aggregate = agentRunFixture();
  const understand = aggregate.stages[0]!;
  return {
    agentRun: { ...aggregate.agentRun, currentStageIndex: 1 },
    stages: [
      { ...understand, status: "completed" as const, report: COMPLETE_REPORT, reportRevision: 1 },
      {
        ...understand,
        stageId: "build",
        status: "running" as const,
        report: null,
        reportRevision: 0,
      },
    ],
  };
}

describe("run briefing", () => {
  test.each(["any", "all"] as const)("the fix stage briefing and turn context name inherited %s checks", (mode) => {
    const workflow = buildAgentRunWorkflow({ agent: { name: "Writer", permission: "auto", reviewBeforeDone: "always" }, now: AGENT_RUN_NOW });
    const scriptIds = ["test", "lint"];
    workflow.stages[0]!.acceptanceCriteria = [{
      text: "Validate the changes", verification: "stave-check", mode, scriptIds,
      scriptDefinitions: scriptIds.map((scriptId) => ({ scriptId, definitionHash: "a".repeat(64) })),
    }];
    const aggregate = agentRunFixture({ workflow });
    aggregate.agentRun.currentStageIndex = 2;
    aggregate.stages = workflow.stages.map((stage, index) => ({
      ...createStageRecord({ agentRunId: aggregate.agentRun.id, stageId: stage.id, attempt: 1 }),
      status: index === 2 ? "running" : "completed",
      report: index === 2 ? null : COMPLETE_REPORT,
    }));
    const instruction = mode === "all" ? "`test` and `lint` on the final revision (every one must pass)" : "`test` or `lint` on the final revision";
    const lines = buildAgentRunBriefing(aggregate).currentStage.workspaceChecks!;
    expect(lines.find((line) => line.includes("Validate the changes"))).toContain(instruction);
    expect(buildAgentRunTurnContextPart({ aggregate, reason: "stage-start" }).content).toContain(instruction);
  });

  test("the stage and the get tool identify bound checks without guessing a script name", () => {
    const run = atBuild();
    expect(describeAgentRunExecutionContext(run)).toContain("No host workspace scripts are bound");
    const stage = run.agentRun.workflow.stages[1]!;
    const ids = ["setup", "test"];
    stage.acceptanceCriteria = [{
      text: "Validate", required: true, verification: "stave-check", mode: "all",
      scriptIds: ids, scriptDefinitions: ids.map((scriptId) => ({ scriptId, definitionHash: "a".repeat(64) })),
    }];
    for (const line of buildAgentRunBriefing(run).currentStage.workspaceChecks!) {
      expect(describeAgentRunExecutionContext(run)).toContain(line);
    }
    expect(describeAgentRunExecutionContext(run)).toContain("every one must pass");
  });

  test("a stage prompt carries earlier summaries and criteria but no ids", () => {
    const aggregate = atBuild();
    const prompt = compileAgentRunStagePrompt(aggregate);
    expect(prompt).toContain("Stage 2 of 6: Build");
    expect(prompt).toContain("**Understand:** Restated the request and wrote criteria.");
    expect(prompt).toContain("- [unverified] Export button exists");
    expect(prompt).not.toContain(aggregate.agentRun.id);
    expect(collectAcceptanceCriteria(aggregate)).toEqual(COMPLETE_REPORT.acceptanceCriteria);
  });

  test("Ask for changes reruns the earlier stage with the feedback in its prompt", () => {
    const aggregate = atBuild();
    const signOff = {
      ...aggregate,
      stages: aggregate.stages.map((record) =>
        record.stageId === "build" ? { ...record, status: "awaiting-sign-off" as const } : record,
      ),
    };
    const change = requestStageChanges({
      aggregate: signOff,
      expected: { stageId: "build", attempt: 1 },
      feedback: "Export only the visible columns.",
      now: new Date("2026-09-26T11:00:00.000Z"),
    });
    const rerun = applyChange(signOff, change);
    const prompt = compileAgentRunStagePrompt(rerun);
    expect(prompt).toContain("## Attempt 2");
    expect(prompt).toContain("Export only the visible columns.");
    expect(prompt).toContain("The user asked for changes to the previous attempt");
    expect(buildAgentRunBriefing(rerun).currentStage.attemptContext).toContain("The user asked for changes");
  });

  test("re-entering a downstream stage after changes acknowledges its previous completion", () => {
    const aggregate = atBuild();
    aggregate.stages[1] = { ...aggregate.stages[1]!, status: "completed", report: COMPLETE_REPORT };
    const entered = enterStage({ aggregate, index: 1 });
    aggregate.stages = replaceStageRecord(aggregate.stages, entered);
    const prompt = compileAgentRunStagePrompt(aggregate);
    expect(prompt).toContain("The previous attempt completed this stage. Run it again");
    expect(prompt).not.toContain("The previous attempt did not finish");
    expect(buildAgentRunBriefing(aggregate).currentStage.attemptContext).toContain("The previous attempt completed");
  });

  test("entering a stage that was skipped earlier does not claim an attempt ran", () => {
    const aggregate = atBuild();
    aggregate.stages[1] = { ...aggregate.stages[1]!, status: "skipped" };
    const entered = enterStage({ aggregate, index: 1 });
    aggregate.stages = replaceStageRecord(aggregate.stages, entered);
    const prompt = compileAgentRunStagePrompt(aggregate);
    expect(prompt).toContain("This stage was skipped earlier in the run and no attempt ran.");
    expect(prompt).not.toContain("The previous attempt");
  });

  test.each(["Use the existing helper.", null])("a persisted attempt without a source keeps its legacy wording for %s", (feedback) => {
    const aggregate = atBuild();
    aggregate.stages[1] = AgentRunStageRecordSchema.parse({ ...aggregate.stages[1], attempt: 2, feedback });
    expect(compileAgentRunStagePrompt(aggregate)).toContain(feedback
      ? `The user asked for changes to the previous attempt:\n\n${feedback}`
      : "The previous attempt did not finish this stage. Pick up from the current state of the workspace.");
    const context = describeAgentRunExecutionContext(aggregate);
    if (feedback) expect(context).toContain(`Requested changes: ${feedback}`);
    expect(buildAgentRunBriefing(aggregate).currentStage).toEqual({
      position: 2, title: "Build", instruction: expect.any(String), doneWhen: expect.any(String),
      workspaceChecks: expect.any(Array), attempt: 2, feedback,
    });
  });

  test("the briefing an agent re-reads mid-run carries the full request, not the bounded history copy", () => {
    const aggregate = atBuild();
    const full = `${"x".repeat(AGENT_RUN_LIMITS.maxAssignmentChars)} Finally, update the changelog.`;
    const run = { ...aggregate, agentRun: { ...aggregate.agentRun, assignment: full.slice(0, AGENT_RUN_LIMITS.maxAssignmentChars), initialContext: { fullAssignment: full } } };
    expect(buildAgentRunBriefing(run).assignment).toBe(full);
  });

  test("a full request is bounded at the limit a chat message has", () => {
    expect(AgentRunInitialContextSchema.safeParse({ fullAssignment: "x".repeat(MAX_PROVIDER_TEXT_FIELD_CHARS) }).success).toBe(true);
    expect(AgentRunInitialContextSchema.safeParse({ fullAssignment: "x".repeat(MAX_PROVIDER_TEXT_FIELD_CHARS + 1) }).success).toBe(false);
  });

  test("the briefing and the context part name the stage, never the run id", () => {
    const aggregate = atBuild();
    const briefing = buildAgentRunBriefing(aggregate);
    expect(briefing.currentStage).toMatchObject({ position: 2, title: "Build", attempt: 1 });
    expect(briefing.stages.map((stage) => stage.status).slice(0, 2)).toEqual([
      "completed",
      "running",
    ]);
    const part = buildAgentRunTurnContextPart({ aggregate, reason: "continue-after-user" });
    expect(part.content).toContain("Stage 2 of 6: Build, attempt 1.");
    expect(part.content).toContain("The user replied");
    expect(JSON.stringify({ briefing, part })).not.toContain(aggregate.agentRun.id);
  });

  test("every run turn says whose language to answer in, and names no language", () => {
    const aggregate = atBuild();
    // The record behind this list is typed by reason, so a new reason is covered here without an edit.
    expect(AGENT_RUN_TURN_REASONS.length).toBeGreaterThanOrEqual(11);
    for (const reason of AGENT_RUN_TURN_REASONS) {
      const { content } = buildAgentRunTurnContextPart({ aggregate, reason });
      expect(content).toContain(AGENT_RUN_REPLY_LANGUAGE_RULE);
      // The reminder comes before the turn's own English state, not after it.
      expect(content.indexOf(AGENT_RUN_REPLY_LANGUAGE_RULE)).toBeLessThan(content.indexOf("Current stage:"));
      // One form of the rule per turn: the host adds the full rule only where none is present.
      expect(content.split(REPLY_LANGUAGE_LABEL)).toHaveLength(2);
    }
    expect(AGENT_RUN_REPLY_LANGUAGE_RULE).toContain("in the user's language");
    expect(AGENT_RUN_REPLY_LANGUAGE_RULE).toContain("stage reports and blocks");
    // The user's language is whatever they write in: no language is fixed anywhere.
    for (const text of [AGENT_RUN_REPLY_LANGUAGE_RULE, REPLY_LANGUAGE_RULE, STAGE_REPORT_LANGUAGE_NOTE, withUserLanguage("Review the change.", undefined)])
      expect(text).not.toMatch(/Korean|English|한국어/);
  });

  test("the full rule orders its sources and leaves repository text alone", () => {
    // What the user's instructions name wins over the language they last wrote in, and both over another agent's brief.
    const order = ["the user's instructions name", "the user's own latest message", "an assignment another agent wrote"].map((phrase) => REPLY_LANGUAGE_RULE.indexOf(phrase));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(REPLY_LANGUAGE_RULE).toContain("its main language when it mixes several");
    expect(REPLY_LANGUAGE_RULE).toContain("commit messages, pull request text and repository files follow their project's conventions");
    // It never claims who wrote the turn's message: a user's own reply carries it too.
    expect(REPLY_LANGUAGE_RULE).not.toContain("this message");
    expect(AGENT_RUN_REPLY_LANGUAGE_RULE).not.toContain("this message");
  });

  test("a brief carries the user's language only when the delegating agent names it", () => {
    expect(withUserLanguage("Review the change.", undefined)).toBe("Review the change.");
    expect(withUserLanguage("Review the change.", "   ")).toBe("Review the change.");
    const brief = withUserLanguage("Review the change.", " 한국어\n(Korean) ");
    expect(brief.startsWith("Review the change.\n\nUser language: 한국어 (Korean). ")).toBe(true);
    expect(brief).toContain("write your answer and any report text in that language");
  });

  test("the context part names an agent run's agent and a legacy run's workflow", () => {
    const legacy = atBuild();
    const name = legacy.agentRun.workflow.name;
    expect(buildAgentRunTurnContextPart({ aggregate: legacy, reason: "stage-start" }).content).toContain(
      `Workflow: ${name}. Stage 2 of 6: Build, attempt 1.`,
    );
    const agentOrigin = { ...legacy, agentRun: { ...legacy.agentRun, origin: "agent" as const } };
    const content = buildAgentRunTurnContextPart({ aggregate: agentOrigin, reason: "stage-start" }).content;
    expect(content).toContain("A Stave agent run started this turn.");
    expect(content).toContain(`Agent: ${name}. Workflow stage 2 of 6: Build, attempt 1.`);
  });

  test("permission modes map onto each runtime", () => {
    expect(agentRunPermissionRuntimeOptions("codex", "auto")).toEqual({ codexApprovalPolicy: "on-request", codexApprovalsReviewer: "auto_review" });
    expect(agentRunPermissionRuntimeOptions("codex", "guided")).toEqual({
      codexApprovalPolicy: "untrusted",
    });
    expect(agentRunPermissionRuntimeOptions("claude-code", "auto")).toEqual({
      claudePermissionMode: "auto",
      claudeAllowDangerouslySkipPermissions: false,
    });
    expect(agentRunPermissionRuntimeOptions("claude-code", "manual")).toEqual({});
  });

  test("every mode starts from the user's provider settings; Auto and Guided replace only the approval method", () => {
    const claudeSettings = { claudePermissionMode: "bypassPermissions" as const, claudeAllowDangerouslySkipPermissions: true,
      claudeSandboxEnabled: false, claudeDisallowedTools: ["WebFetch"], claudeSandboxCredentialFiles: ["~/.netrc"] };
    expect(agentRunPermissionRuntimeOptions("claude-code", "manual", claudeSettings)).toEqual(claudeSettings);
    const codexSettings = { codexApprovalPolicy: "never" as const, codexApprovalsReviewer: "auto_review" as const,
      codexFileAccess: "danger-full-access" as const, codexNetworkAccess: true };
    expect(agentRunPermissionRuntimeOptions("codex", "manual", codexSettings)).toEqual(codexSettings);
    // The user's protection settings survive; the consent never widens them.
    expect(agentRunPermissionRuntimeOptions("claude-code", "auto", claudeSettings)).toEqual({
      ...claudeSettings, claudePermissionMode: "auto", claudeAllowDangerouslySkipPermissions: false,
    });
    expect(agentRunPermissionRuntimeOptions("claude-code", "guided", claudeSettings)).toEqual({
      ...claudeSettings, claudePermissionMode: "default", claudeAllowDangerouslySkipPermissions: false,
    });
    expect(agentRunPermissionRuntimeOptions("codex", "auto", codexSettings)).toEqual({
      ...codexSettings, codexApprovalPolicy: "on-request", codexApprovalsReviewer: "auto_review",
    });
    expect(agentRunPermissionRuntimeOptions("codex", "guided", codexSettings)).toEqual({
      ...codexSettings, codexApprovalPolicy: "untrusted", codexApprovalsReviewer: "user",
    });
  });
});

describe("stage facts", () => {
  const tool = (patch: Record<string, unknown>) => ({
    type: "tool_use",
    toolUseId: "call-1",
    toolName: "Bash",
    input: JSON.stringify({ command: "bun test", description: "Run tests" }),
    state: "output-available",
    ...patch,
  });

  test("reads commands and tool calls from this stage's turns only", () => {
    const facts = extractStageFacts({
      turnIds: new Set(["turn-1", "turn-2"]),
      diff: { filesChanged: 2, insertions: 10, deletions: 1 },
      messages: [
        { turnId: "turn-0", parts: [tool({ toolUseId: "old" })] },
        {
          turnId: "turn-1",
          parts: [
            tool({}),
            tool({ toolUseId: "call-2", toolName: "bash", input: "bun run lint", state: "output-error" }),
            tool({ toolUseId: "call-3", toolName: "Read", input: "{\"file_path\":\"a.ts\"}" }),
            tool({ toolUseId: "call-4", state: "input-available" }),
            { type: "text", text: "done" },
          ],
        },
        { turnId: "turn-1", parts: [tool({})] },
      ],
    });
    expect(facts.commands).toEqual([
      { command: "bun test", exitCode: null, toolCallId: "call-1", turnId: "turn-1", outcome: "unknown" },
      { command: "bun run lint", exitCode: null, toolCallId: "call-2", turnId: "turn-1", outcome: "failed" },
    ]);
    expect(facts.toolCalls).toEqual([
      { toolCallId: "call-1", name: "Bash", ok: true, turnId: "turn-1" },
      { toolCallId: "call-2", name: "bash", ok: false, turnId: "turn-1" },
      { toolCallId: "call-3", name: "Read", ok: true, turnId: "turn-1" },
    ]);
    expect(facts.diff).toEqual({ filesChanged: 2, insertions: 10, deletions: 1 });
  });

  test("parses git's short diff statistics", () => {
    expect(parseDiffShortStat(" 3 files changed, 12 insertions(+), 4 deletions(-)\n")).toEqual({
      filesChanged: 3,
      insertions: 12,
      deletions: 4,
    });
    expect(parseDiffShortStat(" 1 file changed, 1 deletion(-)")).toEqual({
      filesChanged: 1,
      insertions: 0,
      deletions: 1,
    });
    expect(parseDiffShortStat("")).toEqual({ filesChanged: 0, insertions: 0, deletions: 0 });
    expect(parseDiffShortStat("fatal: bad revision")).toBeNull();
  });
});

describe("Local MCP reachability", () => {
  const manifest = { url: "http://127.0.0.1:39517/mcp", healthUrl: "http://127.0.0.1:39517/health" };

  test("asks the health endpoint and caches the answer briefly", async () => {
    let clock = 0;
    const requested: string[] = [];
    let healthy = true;
    const probe = createLocalMcpReachabilityProbe({
      readManifest: async () => manifest,
      fetch: (async (url: URL) => {
        requested.push(String(url));
        return new Response(null, { status: healthy ? 200 : 503 });
      }) as unknown as typeof fetch,
      now: () => clock,
      cacheMs: 1_000,
    });
    expect(await probe.isReachable()).toBe(true);
    healthy = false;
    expect(await probe.isReachable()).toBe(true);
    clock = 1_000;
    expect(await probe.isReachable()).toBe(false);
    expect(requested).toEqual([manifest.healthUrl, manifest.healthUrl]);
    healthy = true;
    probe.invalidate();
    expect(await probe.isReachable()).toBe(true);
  });

  test("is unreachable without a manifest or when the request fails", async () => {
    const missing = createLocalMcpReachabilityProbe({ readManifest: async () => null });
    expect(await missing.isReachable()).toBe(false);
    const failing = createLocalMcpReachabilityProbe({
      readManifest: async () => manifest,
      fetch: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    expect(await failing.isReachable()).toBe(false);
  });
});

test("execution context includes current feedback without truncating role and budget rules", () => {
  const aggregate = atBuild();
  aggregate.stages[1]!.detail = "Check failed: expected export rows";
  aggregate.stages[1]!.feedback = "Preserve the public API";
  const context = describeAgentRunExecutionContext(aggregate);
  expect(context).toContain("Check failed: expected export rows");
  expect(context).toContain("Preserve the public API");
  // Turns are not a budget the agent rations: time and provider usage bound the run.
  expect(context).not.toContain("Remaining supervised turns");
  aggregate.stages[1]!.detail = "x".repeat(20_000);
  expect(describeAgentRunExecutionContext(aggregate)).toContain("Respect fixed models, role access and spending limits");
});

test("long check histories keep both a failure and the latest check as complete JSON", () => {
  const run = atBuild();
  const parts = Array.from({ length: 100 }, (_, i) => ({
    type: "tool_use", toolUseId: "call-" + i, toolName: "Bash", state: "output-available",
    input: JSON.stringify({ command: i === 99 ? "final " + "\u0001".repeat(990) : "bun test suite-" + i }),
    exitCode: i === 0 ? 1 : 0,
  }));
  const facts = extractStageFacts({ messages: [{ turnId: "turn-1", parts }], turnIds: new Set(["turn-1"]),
    diff: { filesChanged: 0, insertions: 0, deletions: 0 } });
  run.stages[1] = AgentRunStageRecordSchema.parse({ ...run.stages[1], facts });
  const context = describeAgentRunExecutionContext(run);
  const observed = context.split("Observed checks: ")[1]!;
  expect(observed.length).toBeLessThanOrEqual(3000);
  const rows = JSON.parse(observed);
  expect(rows[0]).toMatchObject({ toolCallId: "call-0", outcome: "failed" });
  expect(rows.at(-1)).toMatchObject({ toolCallId: "call-99", outcome: "succeeded", excerpt: true });
  expect(context).toContain(`Checks omitted: ${100 - rows.length}`);
  expect(facts.commands).toHaveLength(100);
});

test("a large report still carries its verdict and criterion status in a readable excerpt", () => {
  const run = atBuild();
  const report = { ...COMPLETE_REPORT, reviewVerdict: "changes-requested" as const, summary: "검토 결과".repeat(800) };
  run.stages[1] = { ...run.stages[1]!, report };
  const text = describeAgentRunExecutionContext(run).split("Latest report: ")[1]!;
  expect(text.length).toBeLessThanOrEqual(3000);
  expect(JSON.parse(text)).toMatchObject({ excerpt: true, reviewVerdict: "changes-requested", criterionCounts: { unverified: 1 } });
});

test("a later successful retry is not lost behind an older failure", () => {
  const retry = { command: "bun test retry", toolCallId: "retry", exitCode: 0 };
  const rows = [
    { ...retry, toolCallId: "failure", exitCode: 1 }, retry,
    ...Array.from({ length: 90 }, (_, i) => ({ command: "bun test suite-" + i, toolCallId: null, exitCode: 0 })),
  ];
  const observed = JSON.parse(describeChecks(rows).split("Observed checks: ")[1]!);
  expect(observed).toContainEqual(retry);
  expect(observed.at(-1)).toEqual(rows.at(-1));
  expect(describeChecks([retry])).toBe(`Observed checks: ${JSON.stringify([retry])}`);
});
