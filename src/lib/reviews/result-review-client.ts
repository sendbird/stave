import type { AppNotification } from "@/lib/notifications/notification.types";
import { ResultEvidenceSchema } from "./result-evidence";
import {
  ListResultReviewsArgsSchema,
  SetResultMarkedReviewedArgsSchema,
  SetResultReviewedArgsSchema,
  SetResultsReviewedArgsSchema,
  ResultReviewSchema,
  resultReviewKey,
  type ListResultReviewsArgs,
  type ResultReview,
  type ResultReviewPage,
  type SetResultMarkedReviewedArgs,
  type SetResultReviewedArgs,
  type SetResultsReviewedArgs,
} from "./result-review";

const STORAGE_KEY = "stave:result-reviews:v1";
const listeners = new Set<() => void>();
const reads = new Map<string, Promise<ResultReviewPage>>();
let revision = 0;

export const subscribeResultReviews = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const getResultReviewRevision = () => revision;
export function invalidateResultReviews() {
  revision += 1;
  reads.clear();
  for (const listener of listeners) listener();
}

function fallbackRows(): ResultReview[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed))
    throw new Error("Saved result reviews could not be read.");
  return parsed.map((row) => ResultReviewSchema.parse(row));
}

/** Browser-only persistence. Desktop failures must never fall back to another writer. */
export function captureBrowserResult(notification: AppNotification) {
  if (
    notification.kind !== "task.turn_completed" &&
    notification.kind !== "task.turn_failed"
  )
    return;
  const { repositoryPath, workspaceId, taskId, turnId } = notification;
  if (!repositoryPath || !workspaceId || !taskId || !turnId) return;
  const rows = fallbackRows();
  const scope = { repositoryPath, workspaceId, taskId, turnId };
  if (rows.some((row) => resultReviewKey(row) === resultReviewKey(scope)))
    return;
  const evidence = ResultEvidenceSchema.safeParse(notification.payload?.resultEvidence);
  const result: ResultReview = {
    ...scope,
    id: notification.id,
    repositoryName: notification.repositoryName ?? "Repository",
    workspaceName: notification.workspaceName ?? "Workspace",
    taskTitle: notification.taskTitle ?? notification.title,
    summary: notification.body.slice(0, 2000),
    outcome: notification.kind === "task.turn_failed" ? "failed" : "completed",
    createdAt: notification.createdAt,
    reviewedAt: null,
    ...(evidence.success ? { evidence: evidence.data } : {}),
  };
  // Persist before acknowledging; quota failure must stay observable.
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...rows, result]));
  invalidateResultReviews();
}

/**
 * Whether a durable result store is wired up behind `listResultReviews`. Only
 * the desktop bridge is durable: without it the reads below fall back to the
 * best-effort localStorage mirror, which is written at notification ingestion
 * and is not the record of a finished turn. Attention projection uses this to
 * decide whether durable results may take terminal attention over the
 * notification list.
 */
export function hasDurableResultReviewStore() {
  return typeof window.api?.persistence?.listResultReviews === "function";
}

/**
 * The browser store's read (localStorage), as `listResultReviews` answers it
 * without a desktop bridge; the dev previews serve their bridge stub from it.
 */
export function listBrowserResultReviews(input: ListResultReviewsArgs = {}): ResultReviewPage {
  const args = ListResultReviewsArgsSchema.parse(input);
  // Sort the complete history first: filtering unread rows before choosing a
  // task's latest result would resurrect a failure after its successor is read.
  let rows = fallbackRows().sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
    return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
  });
  if (args.latestPerTask) {
    const seenTasks = new Set<string>();
    rows = rows.filter((row) => {
      const taskKey = JSON.stringify([row.repositoryPath, row.workspaceId, row.taskId]);
      if (seenTasks.has(taskKey)) return false;
      seenTasks.add(taskKey);
      return true;
    });
  }
  if (args.latestForAssignments) {
    const selected = new Set(args.latestForAssignments.map((assignment) => rows.find((row) =>
      row.repositoryPath === assignment.repositoryPath && row.workspaceId === assignment.workspaceId &&
      row.taskId === assignment.taskId && row.createdAt >= assignment.start &&
      (assignment.end === null || row.createdAt < assignment.end),
    )?.id));
    rows = rows.filter((row) => selected.has(row.id));
  }
  rows = rows.filter(
    (row) =>
      (!args.workspaceIds || args.workspaceIds.includes(row.workspaceId)) &&
      (!args.workspaceId || row.workspaceId === args.workspaceId) &&
      (!args.taskId || row.taskId === args.taskId) &&
      (!args.turnId || row.turnId === args.turnId) &&
      (!args.pendingOnly || !row.reviewedAt),
  );
  const offset = args.offset ?? 0;
  const results = rows.slice(offset, offset + (args.limit ?? 100)).map((row) => {
    if (args.includeEvidence !== false) return row;
    const { evidence: _evidence, ...summary } = row;
    return summary;
  });
  return {
    results,
    total: rows.length,
    hasMore: offset + results.length < rows.length,
  };
}

export function listResultReviews(
  input: ListResultReviewsArgs = {},
): Promise<ResultReviewPage> {
  const args = ListResultReviewsArgsSchema.parse(input);
  const key = JSON.stringify(args);
  const existing = reads.get(key);
  if (existing) return existing;
  const pending = (async () => {
    const persistence = window.api?.persistence;
    if (persistence) {
      if (!persistence.listResultReviews)
        throw new Error(
          "Result review storage is unavailable. Restart Stave to load the updated bridge.",
        );
      const response = await persistence.listResultReviews(args);
      if (!response.ok)
        throw new Error(
          "Could not load result reviews. Retry to refresh saved results.",
        );
      return response;
    }
    return listBrowserResultReviews(args);
  })().finally(() => {
    if (reads.get(key) === pending) reads.delete(key);
  });
  reads.set(key, pending);
  return pending;
}

export async function setResultReviewed(
  input: SetResultReviewedArgs,
): Promise<ResultReview> {
  const args = SetResultReviewedArgsSchema.parse(input);
  const persistence = window.api?.persistence;
  let result: ResultReview;
  if (persistence) {
    if (!persistence.setResultReviewed)
      throw new Error(
        "Result review storage is unavailable. Restart Stave to load the updated bridge.",
      );
    const response = await persistence.setResultReviewed(args);
    if (!response.ok || !response.result)
      throw new Error(
        "Review was not saved. Retry; the result is still pending review.",
      );
    result = response.result;
  } else {
    result = setBrowserResultReviewed(args);
  }
  invalidateResultReviews();
  return result;
}

/**
 * Review's explicit "Mark reviewed" (or taking it back). A reviewed result is
 * also read; the read mark alone never makes a result reviewed.
 */
export async function setResultMarkedReviewed(
  input: SetResultMarkedReviewedArgs,
): Promise<ResultReview> {
  const args = SetResultMarkedReviewedArgsSchema.parse(input);
  const persistence = window.api?.persistence;
  let result: ResultReview;
  if (persistence) {
    if (!persistence.setResultMarkedReviewed)
      throw new Error(
        "Result review storage is unavailable. Restart Stave to load the updated bridge.",
      );
    const response = await persistence.setResultMarkedReviewed(args);
    if (!response.ok || !response.result)
      throw new Error("The review mark was not saved. Retry.");
    result = response.result;
  } else {
    result = setBrowserResultMarkedReviewed(args);
  }
  invalidateResultReviews();
  return result;
}

/**
 * Bulk acknowledgement, used by Bridge's `Clear` action and by dwell-based auto
 * review. Returns how many rows actually changed so the caller can report a
 * count it observed rather than the size of the batch it hoped to write.
 */
export async function setResultsReviewed(
  input: SetResultsReviewedArgs,
): Promise<number> {
  const args = SetResultsReviewedArgsSchema.parse(input);
  const persistence = window.api?.persistence;
  if (persistence) {
    if (!persistence.setResultsReviewed)
      throw new Error(
        "Result review storage is unavailable. Restart Stave to load the updated bridge.",
      );
    const response = await persistence.setResultsReviewed(args);
    if (!response.ok)
      throw new Error(
        "Reviews were not saved. Retry; the results are still pending review.",
      );
    invalidateResultReviews();
    return response.updated;
  }
  const updated = setBrowserResultsReviewed(args);
  invalidateResultReviews();
  return updated;
}

function updateBrowserRow(scope: SetResultReviewedArgs | SetResultMarkedReviewedArgs, change: (row: ResultReview) => ResultReview) {
  const rows = fallbackRows();
  const index = rows.findIndex((row) => resultReviewKey(row) === resultReviewKey(scope));
  const current = rows[index];
  if (!current)
    throw new Error(
      "This result could not be found. Refresh the result list.",
    );
  const result = change(current);
  rows[index] = result;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
  return result;
}

/** The browser store's writes, as the functions above make them without a desktop bridge. */
export function setBrowserResultReviewed(input: SetResultReviewedArgs): ResultReview {
  const args = SetResultReviewedArgsSchema.parse(input);
  return updateBrowserRow(args, (current) => ({
    ...current,
    reviewedAt: args.reviewed
      ? (current.reviewedAt ?? new Date().toISOString())
      : null,
  }));
}

export function setBrowserResultMarkedReviewed(input: SetResultMarkedReviewedArgs): ResultReview {
  const args = SetResultMarkedReviewedArgsSchema.parse(input);
  const now = new Date().toISOString();
  return updateBrowserRow(args, (current) => args.markedReviewed
    ? { ...current, markedReviewedAt: current.markedReviewedAt ?? now, reviewedAt: current.reviewedAt ?? now }
    : { ...current, markedReviewedAt: null });
}

export function setBrowserResultsReviewed(input: SetResultsReviewedArgs): number {
  const args = SetResultsReviewedArgsSchema.parse(input);
  const rows = fallbackRows();
  const wanted = new Set(args.scopes.map((scope) => resultReviewKey(scope)));
  let updated = 0;
  const next = rows.map((row) => {
    if (!wanted.has(resultReviewKey(row))) return row;
    const reviewedAt = args.reviewed
      ? (row.reviewedAt ?? new Date().toISOString())
      : null;
    if (row.reviewedAt === reviewedAt) return row;
    updated += 1;
    return { ...row, reviewedAt };
  });
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return updated;
}
