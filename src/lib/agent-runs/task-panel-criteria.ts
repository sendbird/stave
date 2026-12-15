import { reviewStages } from "../agents/review-before-done";
import { AGENT_RUN_DEFAULT_DONE_WHEN, AGENT_RUN_STAGE_ID, hasAgentOrigin } from "./agent-run";
import type { AgentRunDoneWhenLine } from "./agent-run-status";
import type { AgentRun } from "./domain";

const defaults = new Map([[AGENT_RUN_STAGE_ID, AGENT_RUN_DEFAULT_DONE_WHEN]]);
for (const stage of reviewStages("behavior-changes")) {
  if (stage.kind === "ai") defaults.set(stage.id, stage.doneWhen);
}

/** Presentation only. Keep actual failures, configured checks and custom conditions. */
export function taskPanelCriteria(run: AgentRun, lines: readonly AgentRunDoneWhenLine[]): AgentRunDoneWhenLine[] {
  if (!hasAgentOrigin(run)) return [...lines];
  const automatic = new Set(run.workflow.stages.flatMap(stage =>
    stage.kind === "ai" && stage.doneWhen === defaults.get(stage.id) ? [stage.doneWhen] : []));
  return lines.filter(line =>
    line.status === "unmet" || (line.status === "unverified" && !line.stageFallback) ||
    line.checks || !automatic.has(line.text.trim()) ||
    run.workflow.stages.some(stage => stage.acceptanceCriteria?.some(criterion => criterion.text.trim() === line.text.trim())));
}
