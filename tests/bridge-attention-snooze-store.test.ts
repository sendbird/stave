import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { BridgeAttentionSnoozeStore } from "../electron/persistence/bridge-attention-snooze-store";
import { applyBridgeBulkPlan, revertBridgeBulkOutcome, type BridgeBulkOperations } from "../src/lib/bridge/attention-bulk";
import { ClearBridgeAttentionSnoozesArgsSchema } from "../src/lib/bridge/attention-snooze";

let db: Database;
let store: BridgeAttentionSnoozeStore;

const PAST = "2026-09-05T00:00:00.000Z";
const SOON = "2026-09-07T01:00:00.000Z";
const LATER = "2026-09-07T09:00:00.000Z";
const NOW = "2026-09-07T00:00:00.000Z";

beforeEach(() => {
  db = new Database(":memory:");
  store = new BridgeAttentionSnoozeStore(db);
});
afterEach(() => db.close());

describe("bridge attention snooze store", () => {
  test("bulk Undo preserves a replacement snooze and atomically removes only its own deadline", async () => {
    const unavailable = async () => { throw new Error("Unexpected non-snooze operation"); };
    const operations: BridgeBulkOperations = {
      listPendingResults: unavailable,
      setResultsReviewed: unavailable,
      markNotificationRead: unavailable,
      snoozeBridgeAttention: async (args) => store.snooze(args),
      clearBridgeAttentionSnoozes: async (args) => store.clear(args),
    };
    const outcome = await applyBridgeBulkPlan({
      plan: { results: [], notificationIds: [], snoozes: [
        { attentionId: "unchanged", workspaceId: "workspace-1" },
        { attentionId: "replaced", workspaceId: "workspace-1" },
      ] }, operations, resolvedAt: NOW, snoozedUntil: SOON,
    });
    expect(outcome.snoozedUntil).toBe(SOON);
    // Another surface replaces one deadline after the bulk action finishes.
    store.snooze({ attentionId: "replaced", workspaceId: "workspace-1", snoozedUntil: LATER });
    expect(await revertBridgeBulkOutcome(outcome, operations)).toBe(true);
    expect(store.list({ now: NOW })).toMatchObject([{ attentionId: "replaced", snoozedUntil: LATER }]);
    expect(store.clear({ attentionIds: ["replaced"], expectedSnoozedUntil: SOON })).toBe(0);
    expect(store.clear({ attentionIds: ["replaced"], expectedSnoozedUntil: LATER })).toBe(1);
  });

  test("guarded clear also respects workspace scope and validates its deadline", () => {
    store.snooze({ attentionId: "a", workspaceId: "workspace-1", snoozedUntil: SOON });
    expect(store.clear({ attentionIds: ["a"], workspaceIds: ["workspace-2"], expectedSnoozedUntil: SOON })).toBe(0);
    expect(store.list({ now: NOW })).toHaveLength(1);
    expect(ClearBridgeAttentionSnoozesArgsSchema.safeParse({ attentionIds: ["a"], expectedSnoozedUntil: "invalid" }).success).toBe(false);
    expect(ClearBridgeAttentionSnoozesArgsSchema.parse({ expectedSnoozedUntil: SOON }).expectedSnoozedUntil).toBe(SOON);
    // Existing explicit restore callers keep their unconditional behavior.
    expect(store.clear({ attentionIds: ["a"] })).toBe(1);
  });

  test("keeps an unexpired snooze and retires an expired one on read", () => {
    store.snooze({
      attentionId: "turn:result-ready:workspace-1:task-1:turn-1",
      workspaceId: "workspace-1",
      snoozedUntil: SOON,
    });
    store.snooze({
      attentionId: "pr:pr-ready-to-merge:workspace-2",
      workspaceId: "workspace-2",
      snoozedUntil: PAST,
    });

    expect(store.list({ now: NOW }).map((row) => row.attentionId)).toEqual([
      "turn:result-ready:workspace-1:task-1:turn-1",
    ]);
    // The expired row is gone for good, not merely filtered out of one read.
    expect(
      (
        db
          .prepare("SELECT count(*) AS count FROM bridge_attention_snoozes")
          .get() as { count: number }
      ).count,
    ).toBe(1);
  });

  test("re-snoozing replaces the deadline instead of extending it", () => {
    store.snooze({
      attentionId: "pr:pr-behind-base:workspace-1",
      workspaceId: "workspace-1",
      snoozedUntil: LATER,
    });
    store.snooze({
      attentionId: "pr:pr-behind-base:workspace-1",
      workspaceId: "workspace-1",
      snoozedUntil: SOON,
    });

    const rows = store.list({ now: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.snoozedUntil).toBe(SOON);
  });

  test("clears by attention id, by workspace, and wholesale", () => {
    const seed = () => {
      store.clear();
      store.snooze({
        attentionId: "a",
        workspaceId: "workspace-1",
        snoozedUntil: LATER,
      });
      store.snooze({
        attentionId: "b",
        workspaceId: "workspace-1",
        snoozedUntil: LATER,
      });
      store.snooze({
        attentionId: "c",
        workspaceId: "workspace-2",
        snoozedUntil: LATER,
      });
    };

    seed();
    expect(store.clear({ attentionIds: ["a", "missing"] })).toBe(1);
    expect(store.list({ now: NOW }).map((row) => row.attentionId)).toEqual([
      "b",
      "c",
    ]);

    seed();
    expect(store.clear({ workspaceIds: ["workspace-1"] })).toBe(2);
    expect(store.list({ now: NOW }).map((row) => row.attentionId)).toEqual([
      "c",
    ]);

    seed();
    expect(store.clear()).toBe(3);
    expect(store.list({ now: NOW })).toEqual([]);
  });

  test("an empty id list clears nothing rather than everything", () => {
    store.snooze({
      attentionId: "a",
      workspaceId: "workspace-1",
      snoozedUntil: LATER,
    });
    expect(store.clear({ attentionIds: [] })).toBe(0);
    expect(store.list({ now: NOW })).toHaveLength(1);
  });
});
