// temporary-migration: bridge-names
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { ZodError } from "zod";
import { BridgeAttentionSnoozeStore } from "../electron/persistence/bridge-attention-snooze-store";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { moveBridgeStorage } from "@/lib/bridge/move-storage";
import { createAppStorePersistenceOptions } from "@/store/app-store-persistence";
import { useAppStore } from "@/store/app.store";
import type { AppState } from "@/store/app-store.types";
import { SETTINGS } from "./tars-test-context";

const now = "2026-12-14T00:00:00.000Z";

test("restore keeps the sidebar preference, board, custom shortcut and active page", () => {
  const original = globalThis.window;
  try {
    globalThis.window = { api: {} } as Window & typeof globalThis;
    const state = { ...useAppStore.getInitialState(), activeAppSurface: { kind: "fleet-view" },
      settings: { sidebarShowFleetView: false, fleetBoardLayout: "cards", appShortcutKeys: { "navigation.fleet-view": "z" } },
    } as unknown as AppState;
    const restore = createAppStorePersistenceOptions().onRehydrateStorage();
    restore(state);
    restore(state);
    expect(state.activeAppSurface.kind).toBe("bridge-view");
    expect(state.settings).toMatchObject({ sidebarShowBridgeView: false, bridgeBoardLayout: "cards" });
    expect(state.settings.appShortcutKeys["navigation.bridge-view"]).toBe("z");
    expect(JSON.stringify(state.settings)).not.toMatch(/fleet/i);
  } finally {
    globalThis.window = original;
  }
});

test("local preferences move once and never overwrite a newer choice", () => {
  const values = new Map([["old", "first"]]);
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k) } as unknown as Storage;
  moveBridgeStorage(storage, "old", "new");
  expect([...values]).toEqual([["new", "first"]]);
  values.set("old", "stale");
  moveBridgeStorage(storage, "old", "new");
  expect([...values]).toEqual([["new", "first"]]);
});

test("a saved snooze survives two opens and a subsequent clear", () => {
  const db = new Database(":memory:");
  try {
    db.exec(`CREATE TABLE fleet_attention_snoozes(attention_id TEXT PRIMARY KEY, workspace_id TEXT, snoozed_until TEXT, created_at TEXT);
      INSERT INTO fleet_attention_snoozes VALUES ('a', 'w', '2026-12-15T00:00:00.000Z', '2026-12-13T00:00:00.000Z')`);
    expect(new BridgeAttentionSnoozeStore(db).list({ now })).toMatchObject([{ attentionId: "a" }]);
    expect(new BridgeAttentionSnoozeStore(db).clear({ attentionIds: ["a"] })).toBe(1);
    expect(new BridgeAttentionSnoozeStore(db).list({ now })).toEqual([]);
  } finally {
    db.close();
  }
});

test("saved navigation and controls remain readable and deduplicated after upgrading", () => {
  const db = new Database(":memory:");
  try {
    const store = new TarsConversationStore(db);
    store.configure(SETTINGS);
    const message = store.create({ requestId: "ask", text: "fleet" }, now);
    const claimed = store.claim(message.id, message.revision, now);
    const action = { kind: "open", target: "bridge" } as const;
    const saved = store.answer(message.id, claimed.revision, { reply: "fleet", actions: [action] }, now);
    const receipt = store.recordReceipt(saved.id, saved.revision, 0, action, now);
    const control = { requestId: "act", source: "bridge", responsibilityId: "r", expectedRevision: 1, operation: "pause" } as const;
    const record = store.recordAction(control, now);
    db.exec(`DROP TABLE bridge_actions_migrated;
      UPDATE tars_messages SET body_json=json_set(body_json,'$.decision.actions[0].target','fleet');
      UPDATE tars_action_receipts SET body_json=json_set(body_json,'$.action.target','fleet','$.requestHash','old'),request_hash='old';
      UPDATE tars_action_records SET body_json=json_set(body_json,'$.source','fleet','$.requestHash','old'),request_hash='old';`);
    // Simulate reading an unmigrated profile before the next open runs the conversion.
    expect(() => store.list()).toThrow(ZodError);
    expect(() => store.listViews()).toThrow(ZodError);
    expect(() => store.listActions()).toThrow(ZodError);
    for (let i = 0; i < 2; i++) {
      const reopened = new TarsConversationStore(db);
      expect(reopened.list()).toEqual([saved]);
      expect(reopened.listViews().map((view) => view.id)).toEqual([saved.id]);
      expect(reopened.listActions()).toEqual([record]);
      expect(reopened.get(saved.id)).toEqual(saved);
      expect(reopened.recordReceipt(saved.id, saved.revision, 0, action, now)).toEqual(receipt);
      expect(reopened.recordAction(control, now)).toEqual(record);
      expect(() => reopened.recordAction({ ...control, operation: "resume" }, now)).toThrow();
    }
  } finally {
    db.close();
  }
});
// end temporary-migration: bridge-names
