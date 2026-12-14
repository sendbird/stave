import {
  ClearBridgeAttentionSnoozesArgsSchema,
  BridgeAttentionSnoozeSchema,
  SnoozeBridgeAttentionArgsSchema,
  isBridgeAttentionSnoozeActive,
  type ClearBridgeAttentionSnoozesArgs,
  type BridgeAttentionSnooze,
  type SnoozeBridgeAttentionArgs,
} from "./attention-snooze";

// temporary-migration: bridge-names
import { moveBridgeStorage } from "./move-storage";
// end temporary-migration: bridge-names
const STORAGE_KEY = "stave:bridge-attention-snoozes:v1";
const listeners = new Set<() => void>();
let revision = 0;
let read: Promise<BridgeAttentionSnooze[]> | null = null;

export const subscribeBridgeAttentionSnoozes = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const getBridgeAttentionSnoozeRevision = () => revision;

export function invalidateBridgeAttentionSnoozes() {
  revision += 1;
  read = null;
  for (const listener of listeners) listener();
}

/** Browser-only persistence. Desktop failures must never fall back to this. */
function fallbackRows(): BridgeAttentionSnooze[] {
  // temporary-migration: bridge-names
  moveBridgeStorage(window.localStorage, "stave:fleet-attention-snoozes:v1", STORAGE_KEY);
  // end temporary-migration: bridge-names
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Saved Bridge snoozes could not be read.");
  }
  return parsed.map((row) => BridgeAttentionSnoozeSchema.parse(row));
}

function writeFallbackRows(rows: BridgeAttentionSnooze[]) {
  const nowMs = Date.now();
  const active = rows.filter((snooze) =>
    isBridgeAttentionSnoozeActive({ snooze, nowMs }),
  );
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(active));
  return active;
}

export function listBridgeAttentionSnoozes(): Promise<BridgeAttentionSnooze[]> {
  const existing = read;
  if (existing) return existing;
  const pending = (async () => {
    const persistence = window.api?.persistence;
    if (persistence?.listBridgeAttentionSnoozes) {
      const response = await persistence.listBridgeAttentionSnoozes({
        now: new Date().toISOString(),
      });
      if (!response.ok) {
        throw new Error(
          "Could not load snoozed Bridge items. Retry to refresh the rail.",
        );
      }
      return response.snoozes;
    }
    if (persistence) {
      throw new Error(
        "Bridge snooze storage is unavailable. Restart Stave to load the updated bridge.",
      );
    }
    return writeFallbackRows(fallbackRows());
  })().finally(() => {
    if (read === pending) read = null;
  });
  read = pending;
  return pending;
}

export async function snoozeBridgeAttention(input: SnoozeBridgeAttentionArgs) {
  const args = SnoozeBridgeAttentionArgsSchema.parse(input);
  const persistence = window.api?.persistence;
  if (persistence) {
    if (!persistence.snoozeBridgeAttention) {
      throw new Error(
        "Bridge snooze storage is unavailable. Restart Stave to load the updated bridge.",
      );
    }
    const response = await persistence.snoozeBridgeAttention(args);
    if (!response.ok || !response.snooze) {
      throw new Error("Snooze was not saved. Retry; the item is still listed.");
    }
    invalidateBridgeAttentionSnoozes();
    return response.snooze;
  }
  const snooze: BridgeAttentionSnooze = {
    ...args,
    createdAt: new Date().toISOString(),
  };
  // Persist before acknowledging; quota failure must stay observable.
  writeFallbackRows([
    ...fallbackRows().filter((row) => row.attentionId !== args.attentionId),
    snooze,
  ]);
  invalidateBridgeAttentionSnoozes();
  return snooze;
}

export async function clearBridgeAttentionSnoozes(
  input: ClearBridgeAttentionSnoozesArgs = {},
) {
  const args = ClearBridgeAttentionSnoozesArgsSchema.parse(input);
  const persistence = window.api?.persistence;
  if (persistence) {
    if (!persistence.clearBridgeAttentionSnoozes) {
      throw new Error(
        "Bridge snooze storage is unavailable. Restart Stave to load the updated bridge.",
      );
    }
    const response = await persistence.clearBridgeAttentionSnoozes(args);
    if (!response.ok) {
      throw new Error("Snoozed items were not restored. Retry.");
    }
    invalidateBridgeAttentionSnoozes();
    return response.cleared;
  }
  const rows = fallbackRows();
  const attentionIds = args.attentionIds ? new Set(args.attentionIds) : null;
  const workspaceIds = args.workspaceIds ? new Set(args.workspaceIds) : null;
  const kept = rows.filter(
    (row) =>
      !(
        (!attentionIds || attentionIds.has(row.attentionId)) &&
        (!workspaceIds || workspaceIds.has(row.workspaceId)) &&
        (args.expectedSnoozedUntil === undefined || row.snoozedUntil === args.expectedSnoozedUntil)
      ),
  );
  writeFallbackRows(kept);
  invalidateBridgeAttentionSnoozes();
  return rows.length - kept.length;
}
