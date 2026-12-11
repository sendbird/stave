import { expect, test } from "bun:test";
import { describeReviewRevision, previousReviewWorkspaceCommit, reviewRevisionLabel, ReviewRevisionArgsSchema } from "../src/lib/reviews/review-revision";
import { sanitizeRunReceiptDetail } from "../src/lib/runs/run-domain";

test("review provenance distinguishes edits during and after review from unavailable state", () => {
  const a = { status: "known" as const, revision: "a" }, b = { status: "known" as const, revision: "b" };
  const unknown = { status: "unknown" as const, reason: "limit" as const };
  expect(describeReviewRevision({ source: a, completed: a, current: a })).toBeNull();
  expect(reviewRevisionLabel({ source: a, completed: a, current: b })).toBe("Code changed since review");
  expect(describeReviewRevision({ source: a, completed: b, current: b })).toContain("while this review");
  expect(reviewRevisionLabel({ source: a, completed: a, current: unknown })).toBe("Current changes not checked");
  expect(reviewRevisionLabel({ source: unknown, completed: a, current: a })).toBe("Review state unavailable");
  expect(sanitizeRunReceiptDetail({ reviewSourceRevision: a, reviewCompletedRevision: b, rawContent: "private" }))
    .toEqual({ reviewSourceRevision: a, reviewCompletedRevision: b });
  expect(ReviewRevisionArgsSchema.safeParse({ parentTaskId: "p", delegationKey: "stave-review-test" }).success).toBe(false);
});

test("only matching clean start and finish snapshots supply a comparison commit", () => {
  const clean = { status: "known" as const, revision: "start", cleanCommit: "a".repeat(40) };
  const dirty = { status: "known" as const, revision: "start" };
  const unknown = { status: "unknown" as const, reason: "unavailable" as const };
  const current = { ...clean, revision: "later", cleanCommit: "b".repeat(40) };
  expect(previousReviewWorkspaceCommit({ source: clean, completed: clean, current })).toBe(clean.cleanCommit);
  for (const completed of [dirty, unknown, current, { ...current, revision: clean.revision }]) {
    expect(previousReviewWorkspaceCommit({ source: clean, completed, current })).toBeUndefined();
  }
});
