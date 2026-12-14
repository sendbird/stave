import { expect, test } from "bun:test";
import { candidateEvidence, scheduleEvidence } from "@/lib/review/review-evidence";
import { imageRegion } from "@/lib/review/image-region";
import { reviewFilesToConfirm, reviewStops } from "@/lib/review/review-navigation";
import type { AutomationRun } from "@/lib/automations";
import type { CompareRunVariant } from "@/lib/compare-runs";
import type { ReviewComment } from "@/types/review";

const comment = (id: string, filePath: string, line: number, baseRevision?: string): ReviewComment =>
  ({ id, filePath, line, baseRevision, body: "verify", createdAt: "2026-01-01T01:00:00Z" });

test("review stops sort by file then line and retain distinct comments on one line", () => {
  const a = comment("a", "one", 3);
  expect(reviewStops([comment("b", "two", 1), a, comment("d", "one", 2), a, comment("e", "one", 3)])
    .map(stop => stop.id)).toEqual(["d", "a", "e", "b"]);
});

test("closed, edited, moved, deleted, old and mixed revisions require rechecking only when unverifiable", async () => {
  const comments = [comment("1", "same", 1, "a"), comment("2", "changed", 1, "b"),
    comment("3", "moved", 2, "a"), comment("4", "deleted", 1, "a"), comment("5", "unknown", 2),
    comment("6", "mixed", 1, "a"), comment("7", "mixed", 2, "b")];
  expect(await reviewFilesToConfirm(comments, async path => {
    if (path === "deleted") throw Error("not found");
    return path === "moved" ? undefined : "a";
  })).toEqual(["changed", "moved", "deleted", "unknown", "mixed"]);
});

test("finish totals exclude skipped, waiting, running and other schedules", () => {
  const run = (status: AutomationRun["status"], day: number, automationId = "mine") =>
    ({ status, automationId, startedAt: "2026-01-0" + day + "T00:00:00Z" }) as AutomationRun;
  const failed = run("failed", 3);
  const runs = [run("failed", 1), run("completed", 2), failed, run("skipped", 4), run("running", 5), run("waiting", 6), run("failed", 7, "other")];
  expect(scheduleEvidence(runs, "mine")).toEqual({ finished: 3, failures: 2, skipped: 1, failed });
  expect(scheduleEvidence(runs, "absent")).toEqual({ finished: 0, failures: 0, skipped: 0, failed: null });
});

test("verification stays on the candidate's own task and never treats skipped checks as failed", () => {
  const variant = { workspaceId: "workspace", taskId: "task" } as CompareRunVariant;
  const result = { workspaceId: "workspace", taskId: "task", status: "warn" as const, completedAt: 12, totalEntries: 3, executedEntries: 1, failures: [] };
  expect(candidateEvidence(variant, result)).toEqual({ ran: 1, skipped: 2, failures: 0 });
  expect(candidateEvidence(variant, { ...result, taskId: "other" })).toBeNull();
  expect(candidateEvidence(variant, { ...result, workspaceId: "other" })).toBeNull();
  expect(candidateEvidence(variant)).toBeNull();
});

test("image selections use source pixels and clamp a backward drag", () => {
  expect(imageRegion({ x: 130.1, y: 32.5 }, { x: 0, y: -3 }, 100, 200)).toEqual({ x: 0, y: 0, width: 100, height: 33 });
});
