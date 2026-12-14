import { describe, expect, test } from "bun:test";
import {
  BRIDGE_RESULT_AUTO_REVIEW_DWELL_MS,
  findLatestFinishedTurnId,
  selectAutoReviewableResults,
} from "@/lib/bridge/result-auto-review";
import type { ChatMessage } from "@/types/chat";
import type { ResultReview } from "@/lib/reviews/result-review";

const NOW_MS = Date.parse("2026-09-07T00:00:00.000Z");
const OLD_ENOUGH = new Date(
  NOW_MS - BRIDGE_RESULT_AUTO_REVIEW_DWELL_MS - 1_000,
).toISOString();

function buildResult(overrides: Partial<ResultReview> = {}): ResultReview {
  return {
    id: "result-1",
    repositoryPath: "/workspace/project",
    repositoryName: "Project",
    workspaceId: "workspace-1",
    workspaceName: "checkout",
    taskId: "task-1",
    taskTitle: "Review checkout",
    turnId: "turn-1",
    outcome: "completed",
    summary: "Finished",
    createdAt: OLD_ENOUGH,
    reviewedAt: null,
    ...overrides,
  };
}

const WATCHING = {
  activeWorkspaceId: "workspace-1",
  visibleTaskId: "task-1",
  windowFocused: true,
};

function select(overrides: Partial<Parameters<typeof selectAutoReviewableResults>[0]> = {}) {
  return selectAutoReviewableResults({
    results: [buildResult()],
    surface: WATCHING,
    latestResultTurnId: "turn-1",
    dwellStartedAtMs: NOW_MS - BRIDGE_RESULT_AUTO_REVIEW_DWELL_MS - 500,
    nowMs: NOW_MS,
    ...overrides,
  });
}

describe("bridge result auto review", () => {
  test("acknowledges a finished result the user dwelled on", () => {
    expect(select().map((result) => result.turnId)).toEqual(["turn-1"]);
  });

  test("acknowledges a failed turn on the same evidence", () => {
    expect(
      select({ results: [buildResult({ outcome: "failed" })] }),
    ).toHaveLength(1);
  });

  test("waits for the dwell before acknowledging anything", () => {
    expect(select({ dwellStartedAtMs: NOW_MS - 100 })).toEqual([]);
    expect(select({ dwellStartedAtMs: null })).toEqual([]);
  });

  test("proves nothing while the window is unfocused", () => {
    expect(
      select({ surface: { ...WATCHING, windowFocused: false } }),
    ).toEqual([]);
  });

  test("proves nothing while no task is on screen", () => {
    expect(select({ surface: { ...WATCHING, visibleTaskId: null } })).toEqual(
      [],
    );
  });

  test("leaves results belonging to another task or workspace alone", () => {
    expect(select({ results: [buildResult({ taskId: "task-2" })] })).toEqual(
      [],
    );
    expect(
      select({ results: [buildResult({ workspaceId: "workspace-2" })] }),
    ).toEqual([]);
  });

  test("makes a result that just landed serve its own dwell", () => {
    expect(
      select({
        results: [buildResult({ createdAt: new Date(NOW_MS).toISOString() })],
      }),
    ).toEqual([]);
  });

  test("never acknowledges the turn that is still running", () => {
    expect(select({ activeTurnId: "turn-1" })).toEqual([]);
    expect(select({ activeTurnId: "turn-2" })).toHaveLength(1);
  });

  test("leaves an already reviewed result untouched", () => {
    expect(
      select({
        results: [buildResult({ reviewedAt: "2026-09-06T00:00:00.000Z" })],
      }),
    ).toEqual([]);
  });

  test("keeps an unparseable timestamp on the explicit path", () => {
    expect(select({ results: [buildResult({ createdAt: "not a date" })] })).toEqual(
      [],
    );
  });
  test("acknowledges only the latest finished turn, never older pending ones", () => {
    const results = [
      buildResult({ id: "r-1", turnId: "turn-1" }),
      buildResult({ id: "r-2", turnId: "turn-2" }),
      buildResult({ id: "r-3", turnId: "turn-3" }),
    ];
    expect(
      select({ results, latestResultTurnId: "turn-3" }).map(
        (result) => result.turnId,
      ),
    ).toEqual(["turn-3"]);
  });

  test("does not walk back to older results once the latest is reviewed", () => {
    // The pending list no longer contains turn-3, which the user already
    // reviewed. turn-1 and turn-2 were never on screen and must stay pending.
    const results = [
      buildResult({ id: "r-1", turnId: "turn-1" }),
      buildResult({ id: "r-2", turnId: "turn-2" }),
    ];
    expect(select({ results, latestResultTurnId: "turn-3" })).toEqual([]);
  });

  test("acknowledges nothing when the latest turn is unknown", () => {
    expect(select({ latestResultTurnId: null })).toEqual([]);
  });
});

describe("findLatestFinishedTurnId", () => {
  const message = (patch: Partial<ChatMessage>): ChatMessage =>
    ({ id: patch.turnId ?? "m", role: "assistant", model: "m", providerId: "codex", content: "", ...patch }) as ChatMessage;

  test("is the last assistant turn, skipping the one still running", () => {
    const messages = [
      message({ id: "a1", turnId: "turn-1" }),
      message({ id: "u2", role: "user", turnId: "turn-2" }),
      message({ id: "a2", turnId: "turn-2" }),
      message({ id: "a3", turnId: "turn-3" }),
    ];
    expect(findLatestFinishedTurnId(messages, null)).toBe("turn-3");
    expect(findLatestFinishedTurnId(messages, "turn-3")).toBe("turn-2");
  });

  test("is unknown before messages load or without assistant turns", () => {
    expect(findLatestFinishedTurnId(undefined, null)).toBeNull();
    expect(
      findLatestFinishedTurnId([message({ role: "user", turnId: "turn-1" })], null),
    ).toBeNull();
  });
});
