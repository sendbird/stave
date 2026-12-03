/**
 * What "Tidy finished workspaces" does with one cleanup row. A row is tidied
 * only when both hold:
 *
 * A. Nothing stands in the way: the row has no cleanup blocker
 *    (`workspace-cleanup-runtime.ts`) and no delegation still holds it.
 * B. There is positive evidence that its own work shipped: its pull request
 *    merged into the default branch while the local branch is on that head or
 *    behind it, its changes are already in the default branch, or the default
 *    branch reaches the branch and contains the last commit made on it.
 *
 * A branch that was created and never committed to is also reached by the
 * default branch, and so is one whose commits were discarded by a reset, so
 * ancestry alone proves nothing. When the branch's latest work (its last
 * commit, or the result of a rebase after it) was reset away and is merged
 * nowhere, no evidence counts: the pull request and the default branch are
 * about the commits before it. For such a branch a pull request counts only
 * when it merged this very commit: an older pull request of a branch with the
 * same name is ahead of it too. A pull request merged into another branch,
 * inactivity, an open pull request and a pushed branch are not evidence
 * either. Without evidence the row is left, whatever its age.
 *
 * An active workspace that qualifies is archived with its branch deleted; a
 * leftover branch that qualifies is deleted. Archived workspaces, the default
 * workspace and external worktrees are not tidy's business and are not
 * reported.
 *
 * Pure: `workspace-tidy-runtime.ts` reads Git and pull requests and acts.
 */
import type { WorkspaceCleanupRow, WorkspaceTidyEvidence, WorkspaceTidyLeftReason } from "../../src/lib/workspace-cleanup-contract";
import { isDetachedHead } from "../../src/lib/detached-head";

/** Cleanup blocker, delegation hold and action failure codes by the reason the report counts them under. */
const LEFT_REASON_BY_CODE: Record<string, WorkspaceTidyLeftReason> = {
  currentWorkspace: "inUse", runningTurn: "inUse", runningRun: "inUse", terminalOpen: "inUse", scriptRunning: "inUse", branchCheckedOut: "inUse",
  responsibilityRunning: "inUse", subagentActive: "inUse", subagentResultPending: "inUse", subagentHasNested: "inUse",
  attention: "needsYou", publicationPending: "needsYou", subagentRetryable: "needsYou", subagentRestored: "needsYou",
  changedFiles: "uncommittedChanges", hiddenChanges: "uncommittedChanges", gitOperationInProgress: "uncommittedChanges", subagentChangedFiles: "uncommittedChanges",
  ignoredFilesNotSaved: "uncommittedChanges",
  unpushedCommits: "notMerged", unmergedBranch: "notMerged", unreachableCommits: "notMerged", notMerged: "notMerged", discardedCommits: "notMerged",
  noWorkOfItsOwn: "noWorkOfItsOwn",
};
/** One reason per row, so the counts add up to the rows left: the first of these that any of its codes maps to. */
const LEFT_REASON_ORDER: readonly WorkspaceTidyLeftReason[] = ["inUse", "needsYou", "uncommittedChanges", "notMerged", "noWorkOfItsOwn", "checkFailed"];

/** The counted reason for a set of host codes. A code this table does not know is a failed check, never a pass. */
export function tidyLeftReason(codes: readonly string[]): WorkspaceTidyLeftReason {
  const reasons = new Set(codes.map(code => LEFT_REASON_BY_CODE[code] ?? "checkFailed"));
  return LEFT_REASON_ORDER.find(reason => reasons.has(reason)) ?? "checkFailed";
}

/** Splits a comma-separated reason (`WorkspaceCleanupResult.reason`, `delegated.held`) into its codes. */
export const tidyReasonCodes = (reason: string | null | undefined) => (reason ?? "").split(",").map(code => code.trim()).filter(Boolean);

/**
 * The commits a branch's reflog shows were made on it, newest first. `reflog`
 * is `git reflog show --format=%H%x09%gs` output: the commit each entry moved
 * the branch to, a tab, and what moved it. Moving a branch along history that
 * already exists (creating it, a fast-forward, a reset, a rebase onto newer
 * history) is not work of its own; only an entry that wrote a new commit is.
 * An expired or disabled reflog yields none, which reads as no evidence.
 */
export function reflogOwnCommits(reflog: string): string[] {
  const commits: string[] = [];
  for (const line of reflog.split("\n")) {
    const tab = line.indexOf("\t");
    const commit = tab < 0 ? "" : line.slice(0, tab).trim();
    const action = tab < 0 ? "" : line.slice(tab + 1).trim();
    const wroteCommit = /^(commit|cherry-pick|revert|am)\b/.test(action) || /^(merge|pull)\b.*: Merge made by /.test(action);
    if (wroteCommit && /^[0-9a-f]{40,64}$/i.test(commit) && !commits.includes(commit)) commits.push(commit);
  }
  return commits;
}

/**
 * The branch's latest work, from its reflog: the commit the newest entry that
 * wrote one left the branch on. A commit made on the branch counts, and so
 * does the result of a rebase, which rewrites the commits before it under new
 * ids. `own` says whether the reflog shows a commit made on the branch at
 * all: a branch that was only rebased has none. Null when the reflog shows
 * neither.
 *
 * A latest work that is no longer on the branch was dropped by a reset.
 */
export function reflogLatestWork(reflog: string): { commit: string; own: boolean } | null {
  const own = reflogOwnCommits(reflog).length > 0;
  for (const line of reflog.split("\n")) {
    const tab = line.indexOf("\t");
    const commit = tab < 0 ? "" : line.slice(0, tab).trim();
    const action = tab < 0 ? "" : line.slice(tab + 1).trim();
    if (!/^[0-9a-f]{40,64}$/i.test(commit)) continue;
    // `rebase (finish): refs/heads/x onto ...`, also after `pull --rebase` and `rebase -i`.
    if (reflogOwnCommits(line).length > 0 || /\brebase\b.*\(finish\)/.test(action)) return { commit, own };
  }
  return null;
}

/** What was read for a row that nothing blocks. `reached`: the default branch or its upstream contains the branch tip. */
export interface TidyEvidenceRead {
  evidence: WorkspaceTidyEvidence | null;
  reached: boolean;
  /** The last commit made on the branch was reset away and is not known to be merged: deleting the branch would lose the reflog that still holds it. */
  discarded?: boolean;
  /** The branch tip or the default branch could not be read. */
  unreadable?: boolean;
}

export type TidyDecision =
  /** Not a tidy subject: left out of the report. */
  | { kind: "skip" }
  /** Nothing blocks the row; its evidence has to be read before it can be decided. */
  | { kind: "needsEvidence" }
  | { kind: "left"; reason: WorkspaceTidyLeftReason; detail: string | null }
  | { kind: "tidy"; action: "archive" | "deleteBranch"; evidence: WorkspaceTidyEvidence };

export interface TidyRowFacts {
  row: Pick<WorkspaceCleanupRow, "archived" | "branchOnly" | "blockers" | "branch">;
  /** An external worktree linked into the project: out of tidy's scope. */
  linked?: boolean;
  /** What keeps a delegated child (`delegated.held`), comma separated; null when no delegation holds the row. */
  held?: string | null;
  /** A leftover branch that some worktree has checked out: Git refuses to delete it. */
  checkedOut?: boolean;
  /** Omit until the row is known to be unblocked; evidence is not read for a blocked row. */
  evidence?: TidyEvidenceRead;
}

export function classifyTidyRow(facts: TidyRowFacts): TidyDecision {
  const { row } = facts;
  if (row.archived || facts.linked || row.blockers.includes("defaultWorkspace")) return { kind: "skip" };
  // A plain list does not read squash-merge evidence for a leftover branch, so its
  // `unpushedCommits` only means "not read yet". For a workspace it is final.
  const blocking = [...row.blockers.filter(blocker => !(row.branchOnly && blocker === "unpushedCommits")), ...tidyReasonCodes(facts.held),
    ...(row.branchOnly && facts.checkedOut ? ["branchCheckedOut"] : [])];
  if (blocking.length) return { kind: "left", reason: tidyLeftReason(blocking), detail: blocking.join(",") };
  // A detached checkout has no branch whose work could have shipped.
  if (!row.branchOnly && isDetachedHead(row.branch)) return { kind: "left", reason: "noWorkOfItsOwn", detail: null };
  if (!facts.evidence) return { kind: "needsEvidence" };
  if (facts.evidence.unreadable) return { kind: "left", reason: "checkFailed", detail: "checksUnavailable" };
  if (facts.evidence.discarded) return { kind: "left", reason: "notMerged", detail: "discardedCommits" };
  if (!facts.evidence.evidence) return { kind: "left", reason: facts.evidence.reached ? "noWorkOfItsOwn" : "notMerged", detail: null };
  return { kind: "tidy", action: row.branchOnly ? "deleteBranch" : "archive", evidence: facts.evidence.evidence };
}

/** A merged pull request's head and the branch it merged into, as `gh pr list --json headRefName,headRefOid,baseRefName,number` reports it. */
export interface MergedPullRequestHead { headRefName: string; headRefOid: string; baseRefName: string; number: number }

/** Keeps the entries of a `gh pr list` JSON payload that name a branch, a full head commit and a base branch; null when it is not a list. */
export function parseMergedPullRequests(stdout: string): MergedPullRequestHead[] | null {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout); } catch { return null; }
  if (!Array.isArray(parsed)) return null;
  return parsed.flatMap((item): MergedPullRequestHead[] => {
    const entry = item as Partial<MergedPullRequestHead> | null;
    return entry && typeof entry.headRefName === "string" && entry.headRefName && typeof entry.headRefOid === "string" && /^[0-9a-f]{40,64}$/i.test(entry.headRefOid)
      && typeof entry.baseRefName === "string" && entry.baseRefName && typeof entry.number === "number"
      ? [{ headRefName: entry.headRefName, headRefOid: entry.headRefOid, baseRefName: entry.baseRefName, number: entry.number }] : [];
  });
}
