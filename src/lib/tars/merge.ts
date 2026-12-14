import { z } from "zod";
import type { TarsPublication } from "./publication";

/**
 * Merging the pull request of a responsibility Tars published. `merge` merges
 * it now; `autoMerge` asks GitHub to merge it once its required checks pass.
 * The host reads the pull request itself and merges only the commit it
 * published; nothing here bypasses a failing check or a branch protection.
 *
 * This module is imported by the conversation contract, so it does not import it.
 */

const IdSchema = z.string().trim().min(1).max(256);
const RevisionSchema = z.number().int().min(1);

export const TarsMergeModeSchema = z.enum(["merge", "autoMerge"]);
export type TarsMergeMode = z.infer<typeof TarsMergeModeSchema>;

/** The model's proposal to merge one responsibility's published pull request at the revision it saw. */
export const TarsMergeActionSchema = z.object({
  kind: z.literal("merge"),
  responsibilityId: IdSchema,
  expectedRevision: RevisionSchema,
  mode: TarsMergeModeSchema,
}).strict();
export type TarsMergeAction = z.infer<typeof TarsMergeActionSchema>;

/**
 * Why the host refused or could not finish a merge. The interface translates
 * the code; the English `error` beside it is a diagnostic.
 * - `notOwned`: no such responsibility of Tars, or it is the user's own run.
 * - `notCompleted`: the work has no ended result (it runs, waits or was cancelled).
 * - `inProgress`: a continuation, a publication or another merge of the work is under way.
 * - `stale`: the work's published result changed since the merge was asked for.
 * - `noPullRequest`: Tars recorded no open pull request for the work.
 * - `resultNotPublished`: the pull request holds an earlier result than the work's current one.
 * - `pullRequestClosed`: the pull request was closed without merging.
 * - `alreadyMerged`: the pull request is already merged.
 * - `headMoved`: the pull request no longer points at the commit Tars published.
 * - `notMergeable`: GitHub does not report the pull request mergeable (conflicts, a required review, branch protection).
 * - `checksNotPassed`: a check failed or is still running; merging now never bypasses it.
 * - `autoMergeUnavailable`: the repository does not allow auto-merge.
 * - `ghUnavailable`: the GitHub CLI is missing, signed out or could not read the pull request.
 * - `mergeFailed`: GitHub refused the merge; the diagnostic says why.
 * - `notByFollowUp`: a proposal falls outside its automatic follow-up scope.
 */
export const TarsMergeReasonSchema = z.enum([
  "notOwned", "notCompleted", "inProgress", "stale", "noPullRequest", "resultNotPublished", "pullRequestClosed", "alreadyMerged",
  "headMoved", "notMergeable", "checksNotPassed", "autoMergeUnavailable", "ghUnavailable", "mergeFailed", "notByFollowUp", "unknown",
]);
export type TarsMergeReason = z.infer<typeof TarsMergeReasonSchema>;

/** The open pull request Tars published for a work: its URL, number and the commit it was published at. */
export type TarsMergeablePublication = TarsPublication & { url: string; number: number; commit: string };

/** The publication a merge acts on; null when Tars recorded no opened pull request with its commit. */
export function tarsMergePublication(row: { publication?: TarsPublication } | null | undefined): TarsMergeablePublication | null {
  const publication = row?.publication;
  return publication?.state === "opened" && publication.url && publication.number && publication.commit
    ? publication as TarsMergeablePublication : null;
}

/** The policy key of a merge action: merging now and queuing an auto-merge are admitted separately. */
export function tarsMergeActionKey(mode: string | undefined): TarsMergeMode {
  return mode === "autoMerge" ? "autoMerge" : "merge";
}
