import { expect, test } from "bun:test";
import { createStageRecord } from "../src/lib/agent-runs/domain";
import { decideAgentRunAction } from "../src/lib/agent-runs/policy";
import { WorkflowSchema } from "../src/lib/workflows/schema";
import { COMPLETE_REPORT, AGENT_RUN_NOW, agentRunFixture, observe, turn } from "./fixtures/agent-run-fixtures";

// Carry-forward changes acceptance only for an AI stage whose next stage is
// another AI stage: it may leave a criterion it adds unmet for later stages.
// Wherever an action follows, a required criterion reported unmet holds the
// stage. A criterion reported unverified never does, in any shape: it stays in
// the report and reads "Not verified". `BEFORE_ACTION` records the outcomes
// where an action follows; set STAVE_PRINT_OUTCOMES=1 to print the outcomes
// the current code produces.

type Criteria = typeof COMPLETE_REPORT.acceptanceCriteria;
type Outcome = "advance" | "block";
const GOAL = "Pasting one image adds exactly one attachment.";
const CHECKS = "Required checks pass locally";
const ASSIGNMENT = "Fix the duplicate paste.";

const ai = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, kind: "ai" as const, instruction: "Do this stage.", doneWhen: "This stage is done.", ...extra });
const action = (id: string, value: object) => ({ id, title: id, kind: "action" as const, action: value });
const OPEN = action("open", { type: "open-draft-pr" });
const WATCH = action("watch", { type: "watch-checks", repairAttempts: 0, timeoutMinutes: 30 });
const READY = action("ready", { type: "mark-pr-ready" });
const SCRIPT = action("script", { type: "run-script", scriptId: "deploy" });

/** The decided stage, the stages before it (each reported `[]`), and the stages after it. */
const SHAPES: { name: string; role?: "plan"; before?: unknown[]; after: unknown[] }[] = [
  { name: "AI->AI", after: [ai("next")] },
  { name: "AI->open-draft-pr", after: [OPEN] },
  { name: "AI->watch-checks", after: [WATCH] },
  { name: "AI->watch-checks->mark-pr-ready", after: [WATCH, READY] },
  { name: "AI->run-script", after: [SCRIPT] },
  { name: "plan->open-draft-pr", role: "plan", after: [OPEN] },
  { name: "AI->AI->open-draft-pr @first AI", after: [ai("next"), OPEN] },
  { name: "AI->AI->open-draft-pr @second AI", before: [ai("lead-in")], after: [OPEN] },
];

/** Earlier stages with their reports, the decided stage's settings and its report. */
const REPORTS: { name: string; earlier?: [unknown, Criteria][]; stage?: Record<string, unknown>; report: Criteria; assignment?: string }[] = [
  { name: "own required criterion unverified (Shipper Validate)", report: [{ text: CHECKS, status: "unverified" }] },
  { name: "own required criterion met", report: [{ text: CHECKS, status: "met" }] },
  { name: "stage-defined criterion unmet", stage: { acceptanceCriteria: [{ text: CHECKS }] }, report: [{ text: CHECKS, status: "unmet" }] },
  { name: "optional criterion unverified", report: [{ text: CHECKS, status: "unverified", required: false }] },
  { name: "planning stage's criterion restated unverified", earlier: [[ai("plan", { role: "plan" }), [{ text: GOAL, status: "unverified" }]]], report: [{ text: GOAL, status: "unverified" }] },
  { name: "criterion the assignment names unmet", report: [{ text: GOAL, status: "unmet" }], assignment: `${ASSIGNMENT} ${GOAL}` },
  { name: "criterion an earlier stage met restated unmet", earlier: [[ai("review"), [{ text: CHECKS, status: "met" }]]], report: [{ text: CHECKS, status: "unmet" }] },
  { name: "criterion an earlier stage left open, not restated", earlier: [[ai("investigate"), [{ text: CHECKS, status: "unverified" }]]], report: [] },
  { name: "own required criterion unmet", report: [{ text: CHECKS, status: "unmet" }] },
];

function decide(shape: (typeof SHAPES)[number], row: (typeof REPORTS)[number]): Outcome {
  const earlier = [...(row.earlier ?? []), ...(shape.before ?? []).map((stage) => [stage, []] as [unknown, Criteria])];
  const decided = ai("decided", { ...row.stage, ...(shape.role ? { role: shape.role } : {}) });
  const stages = [...earlier.map(([stage]) => stage), decided, ...shape.after];
  const reports = [...earlier.map(([, report]) => report), row.report];
  const base = agentRunFixture();
  const aggregate = agentRunFixture({ workflow: WorkflowSchema.parse({ ...base.agentRun.workflow, checkIns: "when-stuck", stages }) });
  aggregate.agentRun.assignment = row.assignment ?? ASSIGNMENT;
  aggregate.agentRun.currentStageIndex = reports.length - 1;
  aggregate.stages = reports.map((acceptanceCriteria, index) => ({
    ...createStageRecord({ agentRunId: aggregate.agentRun.id, stageId: aggregate.agentRun.workflow.stages[index]!.id, attempt: 1 }),
    status: index === reports.length - 1 ? "running" as const : "completed" as const,
    report: { ...COMPLETE_REPORT, acceptanceCriteria },
  }));
  const decision = decideAgentRunAction({ aggregate, observation: observe({ lastEndedTurn: turn({ turnId: "turn-1" }) }), now: AGENT_RUN_NOW });
  if (decision.action === "complete-stage") return "advance";
  expect(decision).toMatchObject({ action: "block", reason: "acceptance-unmet" });
  return "block";
}

// The outcome per report row where an action follows the decided stage. The
// first row, an own required criterion reported unverified, advances.
const BEFORE_ACTION: Outcome[] = ["advance", "advance", "block", "advance", "advance", "advance", "advance", "advance", "block"];
// A planning stage is judged by its own criteria only.
const PLAN: Outcome[] = ["advance", "advance", "block", "advance", "advance", "advance", "advance", "advance", "advance"];
// The carry-forward difference: an early AI stage before another AI stage (a
// Debugger reproduction) may leave a criterion it adds unmet for later stages.
const BEFORE_AI: Outcome[] = ["advance", "advance", "block", "advance", "advance", "advance", "advance", "advance", "advance"];

test("an unverified criterion never holds a stage; an unmet one a stage adds holds it only before an action", () => {
  const outcomes = Object.fromEntries(SHAPES.map((shape) => [shape.name, REPORTS.map((row) => decide(shape, row))]));
  if (process.env.STAVE_PRINT_OUTCOMES) console.log(JSON.stringify(outcomes, null, 1));
  for (const shape of SHAPES) {
    const beforeAction = shape.role === "plan" ? PLAN : BEFORE_ACTION;
    const carries = shape.after[0] && (shape.after[0] as { kind: string }).kind === "ai";
    expect({ shape: shape.name, outcomes: outcomes[shape.name] }).toEqual({ shape: shape.name, outcomes: carries ? BEFORE_AI : beforeAction });
  }
  // Only the last row differs, and only where an AI stage follows.
  expect(BEFORE_AI.map((outcome, index) => outcome === BEFORE_ACTION[index])).toEqual([true, true, true, true, true, true, true, true, false]);
  // Every row that reports a criterion unverified advances, whatever follows.
  for (const index of REPORTS.flatMap((row, at) => row.report.some((criterion) => criterion.status === "unverified") ? [at] : []))
    expect([BEFORE_ACTION[index], PLAN[index], BEFORE_AI[index]]).toEqual(["advance", "advance", "advance"]);
});
