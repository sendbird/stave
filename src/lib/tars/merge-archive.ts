/**
 * Archiving a work's execution workspace once its pull request merged.
 *
 * The record is written `pending` by the same save that completes the work
 * because its pull request was observed merged at the published commit
 * (`tarsPublicationSettledByMerge`, the pull request watch), or by the save
 * that records that merge for work whose goal was the pull request and which
 * therefore completed when the pull request opened
 * (`tarsMergeArchivesCompletedWork`). Work that ends any other way (accepted
 * or finished by the user, no pull request) never gets one, so it is never
 * archived automatically.
 *
 * `electron/host-service/tars-merge-archive.ts` then archives the workspace
 * through the cleanup runtime's automatic archive, which never forces past a
 * blocker and deletes nothing. A blocker that can pass by itself is tried
 * again a bounded number of times; any other, or one that outlasts the
 * tries, leaves the record `kept` with its reasons, which the work's card
 * shows. `closed` says nothing: the setting was off, the work moved on, or
 * the workspace was archived another way.
 *
 * Pure: imported by the renderer and the host.
 */
import { z } from "zod";
import type { TarsConversationSettings } from "./conversation";
import type { TarsPublication } from "./publication";

/** How long after a refused try the next one runs; one more try than entries, then the workspace is kept. */
export const TARS_MERGE_ARCHIVE_RETRY_MS = [30_000, 120_000, 300_000, 900_000] as const;
export const TARS_MERGE_ARCHIVE_MAX_ATTEMPTS = TARS_MERGE_ARCHIVE_RETRY_MS.length + 1;

export const TarsMergeArchiveSchema = z.object({
  state: z.enum(["pending", "archived", "kept", "closed"]),
  /** The published commit whose merge completed the work. */
  commit: z.string().min(1).max(64),
  /** Tries made so far, including one that is under way. */
  attempts: z.number().int().min(0).max(TARS_MERGE_ARCHIVE_MAX_ATTEMPTS),
  /** While `pending`: the earliest time of the next try. */
  nextAt: z.iso.datetime().optional(),
  /** Saved before each archive is dispatched, so an archive made just before a restart is recognized as this one. */
  dispatchedAt: z.iso.datetime().optional(),
  /** Why the last try was refused, comma separated: cleanup blocker codes and the codes of `tarsMergeArchiveHolds`. */
  reason: z.string().max(500).nullable(),
  updatedAt: z.iso.datetime(),
}).strict();
export type TarsMergeArchive = z.infer<typeof TarsMergeArchiveSchema>;

/** The record a completion by merge starts with. */
export function tarsMergeArchivePending(commit: string, at: string): TarsMergeArchive {
  return { state: "pending", commit, attempts: 0, nextAt: at, reason: null, updatedAt: at };
}

/** Endings the user made themselves; their workspace is theirs to keep or archive. */
const USER_ENDED = new Set(["finishedByUser", "acceptedWithoutVerification", "userRunAfterPublication"]);

type CompletedPrWork = Pick<ArchiveRow, "state" | "agentRunId" | "publication" | "mergeArchive">
  & { completionGoal?: string | null; executionPending?: boolean; detailCode?: string | null };

/** After the CI watch ends, only work that can still request an archive needs a merge read. */
export function tarsAwaitsMergeForArchive(row: CompletedPrWork): boolean {
  return Boolean(row.state === "completed" && row.completionGoal === "pullRequest" && !row.executionPending && !row.mergeArchive
    && !USER_ENDED.has(row.detailCode ?? "") && row.agentRunId && row.publication?.agentRunId === row.agentRunId
    && row.publication.state === "opened" && row.publication.commit && row.publication.watch?.stopped !== "merged");
}

/** A newly observed merge must still be the one this run published. */
export function tarsMergeArchivesCompletedWork(row: CompletedPrWork, next: TarsPublication): boolean {
  return tarsAwaitsMergeForArchive(row) && next.agentRunId === row.agentRunId && next.state === "opened"
    && next.commit !== null && next.commit === row.publication?.commit && next.watch?.stopped === "merged"
    && next.checks?.headSha?.toLowerCase() === next.commit.toLowerCase();
}

/** Absent (profiles saved before the setting existed) is on. */
export function tarsArchivesMergedWorkspaces(settings: Pick<TarsConversationSettings, "archiveMergedWorkspaces"> | null | undefined): boolean {
  return settings?.archiveMergedWorkspaces !== false;
}

type ArchiveRow = {
  id: string; state: string; workspaceId: string; executionWorkspaceId: string | null; agentRunId: string | null;
  publication?: TarsPublication | undefined; mergeArchive?: TarsMergeArchive | undefined;
};

/**
 * Whether the record still describes the work: it is completed, by the run
 * that published, and its pull request is recorded merged at the record's
 * commit. A follow-up that resumed the work, or a later publication, ends it.
 */
export function tarsMergeArchiveStands(row: Pick<ArchiveRow, "state" | "executionWorkspaceId" | "agentRunId" | "publication" | "mergeArchive">): boolean {
  const publication = row.publication;
  return Boolean(row.mergeArchive && row.state === "completed" && row.executionWorkspaceId && row.agentRunId
    && publication?.state === "opened" && publication.watch?.stopped === "merged" && publication.agentRunId === row.agentRunId
    && publication.commit?.toLowerCase() === row.mergeArchive.commit.toLowerCase()
    && (!publication.checks || publication.checks.headSha?.toLowerCase() === publication.commit.toLowerCase()));
}

const ENDED = new Set(["completed", "cancelled"]);

/**
 * Why the workspace is not Tars's alone to archive; empty when it is.
 *
 * - `requesterWorkspace`: it is the workspace this or another request was
 *   made from, so the user works in it.
 * - `sharedWithActiveWork`: other work that has not ended runs in it.
 * - `otherOpenTask`: it holds an open task that is not the work's own task or
 *   one its runs delegated to (`otherOpenTasks`, read by the host).
 */
export function tarsMergeArchiveHolds(row: Pick<ArchiveRow, "id" | "workspaceId" | "executionWorkspaceId">,
  responsibilities: readonly Pick<ArchiveRow, "id" | "state" | "workspaceId" | "executionWorkspaceId">[], otherOpenTasks: number): string[] {
  const workspaceId = row.executionWorkspaceId;
  if (!workspaceId) return ["requesterWorkspace"];
  const holds: string[] = [];
  if (row.workspaceId === workspaceId || responsibilities.some((other) => other.workspaceId === workspaceId)) holds.push("requesterWorkspace");
  if (responsibilities.some((other) => other.id !== row.id && other.executionWorkspaceId === workspaceId && !ENDED.has(other.state))) holds.push("sharedWithActiveWork");
  if (otherOpenTasks > 0) holds.push("otherOpenTask");
  return holds;
}

/**
 * Refusals that can pass without the user deciding anything: something is
 * still running or winding down, the workspace is the one on screen, a check
 * could not be read, or other work has yet to end. Every other code, known or
 * not (changed files, unpushed commits, a request waiting for an answer, an
 * open terminal), keeps the workspace at once.
 */
const TRANSIENT = new Set([
  "runningTurn", "runningRun", "scriptRunning", "responsibilityRunning", "publicationPending", "sharedWithActiveWork",
  "currentWorkspace", "checksUnavailable", "prStatusUnavailable", "cleanupFailed",
]);

export function isTarsMergeArchiveTransient(reason: string | null | undefined): boolean {
  const codes = (reason ?? "").split(",").map((code) => code.trim()).filter(Boolean);
  return codes.length > 0 && codes.every((code) => TRANSIENT.has(code));
}

/** The reason codes the work's card shows for a kept workspace; null when there is nothing to say. */
export function tarsMergeArchiveKeptReasons(row: Pick<ArchiveRow, "state" | "executionWorkspaceId" | "agentRunId" | "publication" | "mergeArchive">): string[] | null {
  if (row.mergeArchive?.state !== "kept" || !tarsMergeArchiveStands(row)) return null;
  return (row.mergeArchive.reason ?? "").split(",").map((code) => code.trim()).filter(Boolean);
}
