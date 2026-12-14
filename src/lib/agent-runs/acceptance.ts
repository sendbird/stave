import { i18n } from "@/i18n/runtime";
import type { AiStage, WorkflowStage } from "@/lib/workflows/schema";
import { stageCarriesCriteriaForward, type AcceptanceCriterion } from "@/lib/workflows/stage-prompt";
import { type AgentRunAggregate, type AgentRunStageRecord, type CompleteStageReport } from "./domain";
import { collectAcceptanceCriteria, inheritedWorkspaceCheckCriteria } from "./briefing";
import { revisionsMatch } from "./verification-contract";
import { inheritedWorkspaceChecks, inheritedWorkspaceCheckRevision, workspaceCheckBlock, workspaceCheckMet, workspaceCheckMode } from "./workspace-check";
export { inheritedWorkspaceCheckCriteria } from "./briefing";

/** The final AI report also needs a revision when its host checks came from an earlier stage. */
export function hasInheritedWorkspaceChecks(aggregate: AgentRunAggregate): boolean {
  return inheritedWorkspaceCheckCriteria(aggregate).length > 0;
}

/** Also guards completion paths that safely omit a final stage. */
export function unmetInheritedWorkspaceChecks(aggregate: AgentRunAggregate, record: AgentRunStageRecord): string | null {
  const checks = inheritedWorkspaceChecks(aggregate);
  for (const criterion of collectAcceptanceCriteria(aggregate).filter((entry) => entry.required !== false)) {
    const check = checks.get(criterion.text.trim());
    if (check && !inheritedWorkspaceCheckRevision(aggregate, record, check, { requireCurrentReport: true })) return check.actionScriptId
      ? i18n.t("agentRuns:acceptance.extraCopy211") : workspaceCheckBlock(record, check.criterion);
  }
  return null;
}

type RequiredReportCriterion = NonNullable<WorkflowStage["acceptanceCriteria"]>[number] | { text: string; verification?: undefined };

/**
 * The criteria an AI stage's complete report must mark met, keyed by trimmed
 * text: this stage's required criteria, the goal criteria the final stage
 * must settle, and the report's own required additions. Host checks among
 * them (`verification: "stave-check"`) are settled by Stave, not the report.
 *
 * Only an AI stage followed by another AI stage is gated by its own criteria
 * alone, and leaves the rest to later stages. Every other stage is judged
 * exactly as before carry-forward, so each stage before an action gates it as
 * it did.
 */
function requiredAiStageCriteria(aggregate: AgentRunAggregate, record: AgentRunStageRecord, stage: AiStage): Map<string, RequiredReportCriterion> {
  const explicit = stage.acceptanceCriteria?.filter((criterion) => criterion.required !== false) ?? [];
  const required = new Map<string, RequiredReportCriterion>(explicit.map((criterion) => [criterion.text.trim(), criterion]));
  // Planning may record criteria for later stages without claiming to have met them.
  if (stage.role === "plan") return required;
  const { workflow, currentStageIndex } = aggregate.agentRun;
  const finalStage = currentStageIndex === workflow.stages.length - 1;
  if (!finalStage && stageCarriesCriteriaForward(workflow, currentStageIndex)) return required;

  const inheritedCriteria = collectAcceptanceCriteria(aggregate);
  const optionalTexts = new Set([...inheritedCriteria, ...(stage.acceptanceCriteria ?? [])].filter((criterion) => criterion.required === false).map((criterion) => criterion.text.trim()));
  const inheritedChecks = inheritedWorkspaceChecks(aggregate);
  const report = record.report?.outcome === "complete" ? record.report : null;
  const currentStatus = (text: string, fallback: AcceptanceCriterion["status"]) => {
    const ownCheck = stage.acceptanceCriteria?.find((entry) => entry.verification === "stave-check" && entry.text.trim() === text);
    const status = ownCheck
      ? (workspaceCheckMet(record, "scriptIds" in ownCheck ? ownCheck.scriptIds : undefined, "scriptDefinitions" in ownCheck ? ownCheck.scriptDefinitions : undefined, workspaceCheckMode(ownCheck)) ? "met" : "unverified")
      : report?.acceptanceCriteria?.find((entry) => entry.text.trim() === text)?.status ?? (inheritedChecks.has(text) ? "met" : fallback);
    return { status, ownCheck };
  };
  if (finalStage) {
    // A goal criterion an earlier stage already met stands, as it does before an
    // action stage, unless this stage says otherwise: its report restates it as
    // anything but met, or its own host check of that criterion has not passed
    // (`collectAcceptanceCriteria` order: report, then check). Marking it
    // optional here does not lift it. The rest must be met here.
    for (const criterion of inheritedCriteria) {
      const text = criterion.text.trim();
      if (criterion.required === false || required.has(text)) continue;
      const { status, ownCheck } = currentStatus(text, criterion.status);
      if (status !== "met") required.set(text, ownCheck ? { ...ownCheck, required: true } : { text: criterion.text });
    }
    for (const criterion of report?.acceptanceCriteria ?? []) {
      const text = criterion.text.trim();
      if (criterion.required !== false && !required.has(text) && !optionalTexts.has(text)) required.set(text, { text: criterion.text });
    }
    return required;
  }

  // Before an action: the report's own required additions, except a criterion
  // an earlier stage recorded or the assignment itself names (the run's goal:
  // a Debugger's reproduction reports it honestly without having to settle
  // it; the final stage still must mark it met).
  const assignment = aggregate.agentRun.assignment;
  const inheritedTexts = new Set(inheritedCriteria.map((criterion) => criterion.text.trim()));
  for (const criterion of report?.acceptanceCriteria ?? []) {
    const text = criterion.text.trim();
    if (criterion.required !== false && !required.has(text) && !optionalTexts.has(text) && !inheritedTexts.has(text) && !assignment.includes(text)) required.set(text, { text: criterion.text });
  }
  return required;
}

/**
 * The required criteria a complete report for the current AI stage does not
 * name by their exact text, in workflow order. Stave matches a report to a
 * criterion only by its trimmed text, so a paraphrased criterion would leave
 * the real one unresolved and halt the run; `stave_report_stage` refuses such
 * a report so the agent can restate it in the same turn. Host checks are left
 * out: Stave settles them itself.
 */
export function unreportedStageCriteria(aggregate: AgentRunAggregate, record: AgentRunStageRecord, report: Pick<CompleteStageReport, "acceptanceCriteria">): string[] {
  const stage = aggregate.agentRun.workflow.stages[aggregate.agentRun.currentStageIndex]!;
  if (stage.kind !== "ai") return [];
  // Recording replaces the whole report, so an earlier report's criteria never carry over.
  const candidate = { ...record, report: { ...COMPLETE_REPORT_SHELL, acceptanceCriteria: report.acceptanceCriteria } };
  const named = new Set((report.acceptanceCriteria ?? []).map((criterion) => criterion.text.trim()));
  return [...requiredAiStageCriteria(aggregate, candidate, stage).entries()]
    .filter(([text, criterion]) => criterion.verification !== "stave-check" && !named.has(text))
    .map(([, criterion]) => criterion.text);
}

/**
 * What the latest report of a non-planning AI stage before the current one says
 * of a criterion, or null when none names it. A planning stage records criteria
 * for later stages without having worked on them, so its word is not a report.
 */
function lastWorkReportStatus(aggregate: AgentRunAggregate, text: string): AcceptanceCriterion["status"] | null {
  const { workflow, currentStageIndex } = aggregate.agentRun;
  for (let index = currentStageIndex - 1; index >= 0; index -= 1) {
    const stage = workflow.stages[index]!;
    if (stage.kind !== "ai" || stage.role === "plan") continue;
    const report = aggregate.stages.filter((record) => record.stageId === stage.id).at(-1)?.report;
    const named = report?.outcome === "complete" ? report.acceptanceCriteria?.find((entry) => entry.text.trim() === text) : undefined;
    if (named) return named.status;
  }
  return null;
}

const COMPLETE_REPORT_SHELL: CompleteStageReport = { outcome: "complete", summary: "-", decisions: [], evidence: [], artifacts: [], reportedAt: new Date(0).toISOString(), turnId: null };

/** Reports and successful children do not satisfy an unresolved explicit requirement. */
export function unmetStageAcceptance(aggregate: AgentRunAggregate, record: AgentRunStageRecord): string | null {
  const stage = aggregate.agentRun.workflow.stages[aggregate.agentRun.currentStageIndex]!;
  const explicit = stage.acceptanceCriteria?.filter((criterion) => criterion.required !== false) ?? [];
  const finalStage = aggregate.agentRun.currentStageIndex === aggregate.agentRun.workflow.stages.length - 1;
  const inheritedCriteria = collectAcceptanceCriteria(aggregate);
  const goalCriteria = finalStage ? inheritedCriteria.filter((criterion) => criterion.required !== false) : [];
  const inheritedChecks = inheritedWorkspaceChecks(aggregate);
  const unmetInherited = finalStage ? unmetInheritedWorkspaceChecks(aggregate, record) : null;
  if (unmetInherited) return unmetInherited;
  const verifiedInherited = new Set(goalCriteria.map((criterion) => criterion.text.trim()).filter((text) => inheritedChecks.has(text)));
  if (stage.kind === "action") {
    // A criterion the working agent reported unverified stays in the report and does not hold the
    // action. One only a plan recorded was never reported on, and one a Stave check has not
    // confirmed is decided by that check: both still do.
    const unresolved = goalCriteria.find((criterion) => criterion.status !== "met" && !verifiedInherited.has(criterion.text.trim()) &&
      !(!inheritedChecks.has(criterion.text.trim()) && lastWorkReportStatus(aggregate, criterion.text.trim()) === "unverified") &&
      !explicit.some((current) => current.text.trim() === criterion.text.trim()));
    if (unresolved) return i18n.t("agentRuns:acceptance.extraCopy212", { value1: unresolved.text });
    if (!explicit.length) return null;
    const action = record.facts?.action;
    return action?.type === "run-script" && action.exitCode === 0 &&
      revisionsMatch(action.verification?.sourceRevision, action.verification?.completedRevision) &&
      revisionsMatch(action.verification?.sourceRevision, record.facts?.workspaceRevision)
      ? null : i18n.t("agentRuns:acceptance.extraCopy211");
  }
  const report = record.report?.outcome === "complete" ? record.report : null;
  for (const [text, criterion] of requiredAiStageCriteria(aggregate, record, stage)) {
    if (criterion.verification === "stave-check") {
      const checkCriterion = { ...criterion, scriptIds: "scriptIds" in criterion ? criterion.scriptIds : undefined, scriptDefinitions: "scriptDefinitions" in criterion ? criterion.scriptDefinitions : undefined };
      if (!workspaceCheckMet(record, checkCriterion.scriptIds, checkCriterion.scriptDefinitions, workspaceCheckMode(checkCriterion))) return workspaceCheckBlock(record, checkCriterion);
      continue;
    }
    const reported = report?.acceptanceCriteria?.find((entry) => entry.text.trim() === text);
    // A criterion the agent could not check does not block: it stays in the
    // report as unverified and reads "Not verified" (`unverifiedStageCriteria`).
    // One reported unmet, or never named, does, and the block says which.
    if (reported?.status === "unverified") continue;
    if (reported?.status !== "met") return i18n.t(reported ? "agentRuns:acceptance.criterionReportedUnmet" : "agentRuns:acceptance.criterionNotReported", { value1: text });
  }
  return null;
}

/**
 * The required criteria the current AI stage's complete report marks
 * unverified, in report order. They do not block the stage; the report receipt
 * and the run's report name them so they are never dropped silently.
 */
export function unverifiedStageCriteria(aggregate: AgentRunAggregate, record: AgentRunStageRecord): string[] {
  const stage = aggregate.agentRun.workflow.stages[aggregate.agentRun.currentStageIndex];
  const report = record.report?.outcome === "complete" ? record.report : null;
  if (!stage || stage.kind !== "ai" || !report) return [];
  const required = requiredAiStageCriteria(aggregate, record, stage);
  return (report.acceptanceCriteria ?? [])
    .filter((criterion) => criterion.status === "unverified" && required.get(criterion.text.trim())?.verification !== "stave-check" && required.has(criterion.text.trim()))
    .map((criterion) => criterion.text);
}
