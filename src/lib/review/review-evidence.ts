import type { AutomationRun } from "@/lib/automations";
import type { TurnVerificationResult } from "@/lib/workspace-scripts/verification";
import type { CompareRunVariant } from "@/lib/compare-runs";

export function scheduleEvidence(runs: readonly AutomationRun[], automationId: string) {
  let failed: AutomationRun | null = null;
  let skipped = 0;
  let completed = 0;
  let failures = 0;
  for (const run of runs) {
    if (run.automationId !== automationId) continue;
    if (run.status === "skipped") skipped++;
    if (run.status === "completed") completed++;
    if (run.status === "failed") {
      failures++;
      if (!failed || Date.parse(run.startedAt) > Date.parse(failed.startedAt)) failed = run;
    }
  }
  return { finished: completed + failures, skipped, failures, failed };
}

/** A worktree's most recent hook result can belong to a different task. */
export function candidateEvidence(variant: CompareRunVariant, result?: TurnVerificationResult) {
  if (!result || !variant.taskId || !variant.workspaceId ||
    variant.taskId !== result.taskId || variant.workspaceId !== result.workspaceId ||
    result.totalEntries < result.executedEntries || result.executedEntries < 0) return null;
  return { ran: result.executedEntries, skipped: result.totalEntries - result.executedEntries, failures: result.failures.length };
}
