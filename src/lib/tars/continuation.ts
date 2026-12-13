import { isTarsUserRunCompletionPending } from "./completion";
import { tarsPublishHeadBranch } from "./publication";
import type { TarsResponsibility } from "./types";

/** Original delegation stays immutable; each continued run owns only its new scope. */
export function tarsExecutionCriteria(row: Pick<TarsResponsibility, "acceptanceCriteria" | "agentRunId" | "continuation">): string[] {
  if (!row.continuation) return row.acceptanceCriteria;
  return row.agentRunId === row.continuation.previousRunId ? row.continuation.previousCriteria
    // i18n-ignore: model-facing criterion; exact request is the run assignment
    : ["Implement and verify the complete follow-up request in this task, preserving existing work."];
}

export function tarsExecutionScope(row: TarsResponsibility, pending = false): TarsResponsibility {
  if (!row.continuation) return row;
  if (!pending && row.agentRunId === row.continuation.previousRunId)
    return { ...row, instruction: row.continuation.previousInstruction, acceptanceCriteria: row.continuation.previousCriteria };
  return { ...row, instruction: row.continuation.text,
    // i18n-ignore: model-facing criterion; the exact request is the run assignment
    acceptanceCriteria: ["Implement and verify the complete follow-up request in this task, preserving existing work."],
  };
}

/** Worktree creation can fall back to tars/<id> when Git refuses the chosen branch name. */
export function tarsContinuationBranch(row: Pick<TarsResponsibility, "id" | "branchName" | "publication">, currentBranch?: string | null) {
  const fallback = `tars/${row.id}`;
  return row.publication?.branch ?? (currentBranch === fallback ? fallback : tarsPublishHeadBranch(row));
}

/**
 * An execution can end while the user's delegated goal remains open. A run the
 * user started in the work's task may still need the user to accept its result.
 * Tars still owns the work and can continue it in that task.
 */
export function hasEndedTarsExecution(row: Pick<TarsResponsibility, "state" | "detailCode">): boolean {
  return row.state === "completed" || row.state === "resultReady" || isTarsUserRunCompletionPending(row) || row.state === "blocked" &&
    ["unverifiedCompletion", "incompleteReport", "staleVerification"].includes(row.detailCode ?? "");
}

/**
 * Whether Resume continues this work by starting a new run in its task: the
 * user's own run there ended and Tars cannot tell where the work stands, so
 * no run is left to resume. The new run reads what is there, then finishes
 * and verifies the original request.
 */
export function isTarsResumeByContinuation(row: Pick<TarsResponsibility, "state" | "detailCode">): boolean {
  return isTarsUserRunCompletionPending(row);
}

/** Whether a control continues ended work by starting a new run in its task (`continueWork`). */
export function isTarsContinuationControl(row: Pick<TarsResponsibility, "state" | "detailCode">, operation: string | undefined): boolean {
  return hasEndedTarsExecution(row) && (["message", "requestChanges", "retryStage"].includes(operation ?? "") ||
    operation === "resume" && isTarsResumeByContinuation(row));
}

/** Only the observer's single completion transition can refresh a correction's saved revision. */
export function canContinueTarsControl(row: Pick<TarsResponsibility, "state" | "detailCode" | "revision" | "continuationFromRevision">,
  expectedRevision: number, operation?: string): boolean {
  return hasEndedTarsExecution(row) && ["message", "requestChanges", "retryStage"].includes(operation ?? "") &&
    (row.revision === expectedRevision || row.continuationFromRevision === expectedRevision && row.revision === expectedRevision + 1);
}

/** Stable run identities for reports and artifact navigation, newest first. */
export function tarsRunIds(row: Pick<TarsResponsibility, "agentRunId" | "previousRunIds">): string[] {
  return [...new Set([...(row.agentRunId ? [row.agentRunId] : []), ...[...(row.previousRunIds ?? [])].reverse()])];
}
