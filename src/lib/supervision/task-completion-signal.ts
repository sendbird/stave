/**
 * A delegated task's ledger row as the completion signal a supervisor reads.
 *
 * One mapping for both sides: the host's completion feed
 * (`electron/host-service/delegated-task-signals.ts`) builds its signals with
 * it, and a window that judges whether a wait should already have woken
 * (`src/lib/agent-runs/wait-liveness.ts`) builds the same signals, with the
 * same keys, from the rows it lists. Two copies would drift the first time
 * one learned a new phase.
 */
import { delegatedTaskFinishedAt, isActiveDelegatedTaskPhase, type DelegatedTaskSummary } from "@/lib/runs/delegated-task";
import { TaskCompletionStatusSchema, WAKE_UP_LIMITS, type TaskCompletionSignal } from "./wake-up-policy";

export function taskCompletionSignalOf(summary: DelegatedTaskSummary): TaskCompletionSignal | null {
  // An open child whose turn ended (an answered account delegation, a detached
  // helper between turns) has the same completion signal before and after its
  // follow-up window ends. The window does not delay or repeat a wake.
  const finishedAt = delegatedTaskFinishedAt(summary);
  if (isActiveDelegatedTaskPhase(summary.phase) && !finishedAt) return null;
  const status = TaskCompletionStatusSchema.safeParse(isActiveDelegatedTaskPhase(summary.phase) ? "completed" : summary.phase);
  if (!status.success) return null;
  return {
    runId: summary.runId,
    stepId: summary.stepId,
    delegatedTaskId: summary.delegatedTaskId,
    providerId: summary.providerId,
    status: status.data,
    reason: summary.reason ? summary.reason.slice(0, WAKE_UP_LIMITS.maxReasonChars) : null,
    // A terminal step without a `completedAt` is a reconciled one; its
    // `updatedAt` is the instant it settled.
    completedAt: finishedAt ?? summary.completedAt ?? summary.updatedAt,
    // Part of the signal's identity: a retried attempt that settles
    // again must not be deduped against the first attempt's wake-up.
    attempt: summary.attempt,
  };
}
