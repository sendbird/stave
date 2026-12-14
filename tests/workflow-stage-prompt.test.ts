import { describe, expect, test } from "bun:test";
import {
  compileStagePrompt,
  type StagePromptInput,
} from "../src/lib/workflows/stage-prompt";
import {
  createWorkflowFromStarter,
  findWorkflowStarter,
} from "../src/dev/fixtures/legacy-workflow-starters";

const NOW = new Date("2026-09-26T09:00:00.000Z");
const slack = createWorkflowFromStarter(findWorkflowStarter("slack-request-to-pr")!, {
  now: NOW,
  id: "workflow_slack",
});

function input(overrides: Partial<StagePromptInput> = {}): StagePromptInput {
  return {
    workflow: slack,
    stageIndex: 2,
    assignment: "Add CSV export to the billing page. Thread: https://example.slack.com/archives/C1/p1",
    priorStages: [
      { title: "Understand", summary: "Export the visible rows as CSV." },
      { title: "Create issue", summary: "Created BILL-42." },
    ],
    acceptanceCriteria: [
      { text: "The billing page has an Export CSV button.", status: "unverified" },
      { text: "The file contains the visible rows.", status: "met" },
    ],
    attempt: 1,
    ...overrides,
  };
}

describe("stage prompt", () => {
  test("keeps reporting and permissions before changing stage context", () => {
    const prompt = compileStagePrompt(input());
    const markers = [
      "# Slack request → PR — Stage 3 of 8: Build",
      "## Purpose",
      "## Reporting",
      "## Working rules",
      "## Constraints",
      "Saved workflows grant no permissions.",
      "## Assignment",
      "## This stage: Build",
      "**Done when:**",
      "## Acceptance criteria",
      "- [unverified] The billing page has an Export CSV button.",
      "## Earlier stages",
      "- **Create issue:** Created BILL-42.",
    ];
    const positions = markers.map((marker) => prompt.indexOf(marker));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  test("tells only the last stage which criteria it must still report, and that unverified does not block", () => {
    const rule = "This is the last stage. The run finishes only when your report names, each in its exact text, every required criterion this stage defines";
    const unverified = "Report a criterion you could not check as unverified, never as met: it does not block, stays in the report and is shown to the user as not verified.";
    expect(compileStagePrompt(input())).not.toContain(rule);
    expect(compileStagePrompt(input())).not.toContain(unverified);
    expect(compileStagePrompt(input({ stageIndex: 0, acceptanceCriteria: [] }))).toContain("assignment criteria at the end");
    const lastAi = slack.stages.findLastIndex((stage) => stage.kind === "ai");
    const twoStage = { ...slack, stages: [slack.stages[0]!, slack.stages[lastAi]!] };
    expect(compileStagePrompt(input({ workflow: twoStage, stageIndex: 1 }))).toContain(rule);
    expect(compileStagePrompt(input({ workflow: twoStage, stageIndex: 1 }))).toContain(unverified);
    // A criterion an earlier stage left unverified reaches the later stage with that status.
    expect(compileStagePrompt(input({ workflow: twoStage, stageIndex: 1, acceptanceCriteria: [{ text: "Export works offline", status: "unverified" }] })))
      .toContain("- [unverified] Export works offline");
    // The AI stage before a Stave action must settle the open criteria too.
    const beforeAction = slack.stages.findIndex((stage, index) => stage.kind === "ai" && slack.stages[index + 1]?.kind === "action");
    expect(beforeAction).toBeGreaterThanOrEqual(0);
    expect(compileStagePrompt(input({ stageIndex: beforeAction }))).toContain("The next stage is a Stave action. It starts only when your report names every required criterion this stage defines or adds and marks none of them unmet.");
    expect(compileStagePrompt(input({ stageIndex: beforeAction }))).toContain(unverified);
    expect(compileStagePrompt(input())).not.toContain("The next stage is a Stave action");
    // Any action counts, including watching checks without repairs.
    const watchOnly = { ...slack, stages: [slack.stages[beforeAction]!, { id: "watch", title: "Watch", kind: "action" as const, action: { type: "watch-checks" as const, repairAttempts: 0 as const, timeoutMinutes: 30 } }] };
    expect(compileStagePrompt(input({ workflow: watchOnly, stageIndex: 0 }))).toContain("The next stage is a Stave action");
    // A one-stage run can still report its own criteria and needs the same completion contract.
    expect(compileStagePrompt(input({ workflow: { ...slack, stages: [slack.stages[lastAi]!] }, stageIndex: 0, acceptanceCriteria: [] }))).toContain(rule);
  });

  test("states the reporting contract", () => {
    const prompt = compileStagePrompt(input());
    expect(prompt).toContain("`stave_report_stage`");
    expect(prompt).toContain("`stave_block_stage`");
    expect(prompt).toContain("Never report unverified work as complete.");
    expect(prompt).toContain("do not begin later stages in this turn");
  });

  test("keeps optional verification distinct from required completion", () => {
    const lastAi = slack.stages.findLastIndex((stage) => stage.kind === "ai");
    const prompt = compileStagePrompt(input({ workflow: { ...slack, stages: [slack.stages[0]!, slack.stages[lastAi]!] }, stageIndex: 1,
      acceptanceCriteria: [{ text: "Live browser check", status: "unverified", required: false }] }));
    expect(prompt).toContain("- [unverified] Live browser check (optional)");
    expect(prompt).toContain("Optional criteria do not block completion");
    expect(prompt).toContain("required: false");
  });

  test("never names the run, workflow or stage ids", () => {
    const prompt = compileStagePrompt(input());
    expect(prompt).not.toContain("workflow_slack");
    for (const stage of slack.stages) {
      expect(prompt).not.toContain(`"${stage.id}"`);
    }
    expect(prompt.toLowerCase()).not.toContain("run id");
  });

  test("adds the plan and publish rules to those stages only", () => {
    const plan = compileStagePrompt(input({ stageIndex: 0, priorStages: [], acceptanceCriteria: [] }));
    expect(plan).toContain("This is a planning stage. Do not change files");
    expect(plan).toContain("something other than the agent's own judgment can check it");
    expect(plan).toContain("list product or preference choices for the user");
    expect(plan).not.toContain("## Earlier stages");
    expect(plan).not.toContain("## Acceptance criteria");
    const publish = compileStagePrompt(input({ stageIndex: 7 }));
    expect(publish).toContain("This stage has an external effect. Do it once");
    expect(compileStagePrompt(input())).not.toContain("external effect");
  });

  test("carries the user's feedback on a later attempt", () => {
    const prompt = compileStagePrompt(
      input({ attempt: 2, feedback: "  Use the existing download helper.  " }),
    );
    expect(prompt).toContain("## Attempt 2");
    expect(prompt).toContain("The user asked for changes to the previous attempt:\n\nUse the existing download helper.");
    expect(prompt.indexOf("## Attempt 2")).toBeGreaterThan(prompt.indexOf("## This stage: Build"));
    expect(prompt.indexOf("## Attempt 2")).toBeLessThan(prompt.indexOf("## Earlier stages"));
    expect(compileStagePrompt(input())).not.toContain("## Attempt");
  });

  test("follows the team setting", () => {
    expect(compileStagePrompt(input())).toContain("Do not start workers or delegated tasks.");
    expect(
      compileStagePrompt(input({ workflow: { ...slack, team: "workers" } })),
    ).toContain("You may hand bounded parts of this stage to workers.");
  });

  test("omits empty constraints", () => {
    const prompt = compileStagePrompt(input({ workflow: { ...slack, constraints: "" } }));
    expect(prompt).not.toContain("## Constraints");
  });

  test("refuses Stave action stages and out-of-range indexes", () => {
    expect(() => compileStagePrompt(input({ stageIndex: 4 }))).toThrow(TypeError);
    expect(() => compileStagePrompt(input({ stageIndex: 8 }))).toThrow(RangeError);
  });
});

test("a delegated stage carries the task boundaries and evidence even without a pinned commit", () => {
  const args = input();
  const stages = args.workflow.stages.map((stage, index) => index === args.stageIndex && stage.kind === "ai"
    ? { ...stage, agentConfigId: "builder", pinCommit: false } : stage);
  const prompt = compileStagePrompt({ ...args, workflow: { ...args.workflow, stages } });
  expect(prompt).toContain("assignment goal, scope and exclusions");
  expect(prompt).toContain("applicable acceptance criteria");
  expect(prompt).toContain("prior-stage results and unresolved checks");
  expect(prompt).toContain("take precedence over any agent-specific report format");
});
