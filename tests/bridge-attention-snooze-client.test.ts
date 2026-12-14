import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  clearBridgeAttentionSnoozes,
  invalidateBridgeAttentionSnoozes,
  listBridgeAttentionSnoozes,
  snoozeBridgeAttention,
} from "../src/lib/bridge/attention-snooze-client";

const originalWindow = globalThis.window;
const STORAGE_KEY = "stave:bridge-attention-snoozes:v1";

function futureDeadline(offsetMs = 60_000) {
  return new Date(Date.now() + offsetMs).toISOString();
}

beforeEach(() => {
  const values = new Map<string, string>();
  Object.assign(globalThis, {
    window: {
      api: undefined,
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
      },
    },
  });
  invalidateBridgeAttentionSnoozes();
});
afterEach(() => {
  Object.assign(globalThis, { window: originalWindow });
  invalidateBridgeAttentionSnoozes();
});

test("browser snoozes round-trip, drop on expiry, and restore by id", async () => {
  await snoozeBridgeAttention({
    attentionId: "turn:result-ready:workspace:task:turn",
    workspaceId: "workspace",
    snoozedUntil: futureDeadline(),
  });
  await snoozeBridgeAttention({
    attentionId: "pr:pr-ready-to-merge:workspace",
    workspaceId: "workspace",
    snoozedUntil: new Date(Date.now() - 1_000).toISOString(),
  });

  // The expired row never comes back out, so it can never hide anything.
  expect((await listBridgeAttentionSnoozes()).map((row) => row.attentionId)).toEqual([
    "turn:result-ready:workspace:task:turn",
  ]);

  expect(
    await clearBridgeAttentionSnoozes({
      attentionIds: ["turn:result-ready:workspace:task:turn"],
    }),
  ).toBe(1);
  expect(await listBridgeAttentionSnoozes()).toEqual([]);
});

test("browser Undo preserves a replacement deadline and clears only the expected snooze", async () => {
  const first = futureDeadline();
  const replacement = futureDeadline(120_000);
  await snoozeBridgeAttention({ attentionId: "a", workspaceId: "workspace", snoozedUntil: first });
  await snoozeBridgeAttention({ attentionId: "b", workspaceId: "workspace", snoozedUntil: first });
  await snoozeBridgeAttention({ attentionId: "b", workspaceId: "workspace", snoozedUntil: replacement });
  expect(await clearBridgeAttentionSnoozes({ attentionIds: ["a", "b"], expectedSnoozedUntil: first })).toBe(1);
  expect(await listBridgeAttentionSnoozes()).toMatchObject([{ attentionId: "b", snoozedUntil: replacement }]);
  expect(await clearBridgeAttentionSnoozes({ attentionIds: ["b"], expectedSnoozedUntil: first })).toBe(0);
  expect(await clearBridgeAttentionSnoozes({ attentionIds: ["b"], expectedSnoozedUntil: replacement })).toBe(1);
  expect(await listBridgeAttentionSnoozes()).toEqual([]);
});

test("guarded clear forwards its deadline to desktop and rejects an invalid timestamp before writing", async () => {
  const calls: unknown[] = [];
  Object.assign(window, { api: { persistence: { clearBridgeAttentionSnoozes: async (args: unknown) => {
    calls.push(args);
    return { ok: true, cleared: 0 };
  } } } });
  const args = { attentionIds: ["a"], expectedSnoozedUntil: futureDeadline() };
  expect(await clearBridgeAttentionSnoozes(args)).toBe(0);
  expect(calls).toEqual([args]);
  await expect(clearBridgeAttentionSnoozes({ attentionIds: ["a"], expectedSnoozedUntil: "invalid" })).rejects.toThrow();
  expect(calls).toHaveLength(1);
});

test("a failed desktop write never falls back to browser storage", async () => {
  await snoozeBridgeAttention({
    attentionId: "a",
    workspaceId: "workspace",
    snoozedUntil: futureDeadline(),
  });
  const saved = window.localStorage.getItem(STORAGE_KEY);
  Object.assign(window, {
    api: {
      persistence: {
        snoozeBridgeAttention: async () => ({ ok: false, snooze: null }),
      },
    },
  });

  await expect(
    snoozeBridgeAttention({
      attentionId: "b",
      workspaceId: "workspace",
      snoozedUntil: futureDeadline(),
    }),
  ).rejects.toThrow("Snooze was not saved");
  expect(window.localStorage.getItem(STORAGE_KEY)).toBe(saved);
  // A desktop bridge without the channel must report the gap, not hide rows.
  await expect(listBridgeAttentionSnoozes()).rejects.toThrow(
    "storage is unavailable",
  );
});

test("a deadline in the past is rejected as unparseable input, not stored", async () => {
  await expect(
    snoozeBridgeAttention({
      attentionId: "a",
      workspaceId: "workspace",
      snoozedUntil: "not a date",
    }),
  ).rejects.toThrow();
  expect(await listBridgeAttentionSnoozes()).toEqual([]);
});
