import { z } from "zod";

const Identity = z.string().trim().min(1).max(1000);
const Timestamp = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)), {
    // i18n-ignore: protocol schema validation detail; callers provide localized UI summaries
    message: "Expected an ISO timestamp.",
  });

/**
 * A snooze hides one Bridge attention row until its deadline passes. It is
 * deliberately time-bounded rather than a delete: Bridge only projects state that
 * lives elsewhere (a durable result, a notification, a pull request), so a
 * permanent Bridge-local dismissal would claim authority the surface does not
 * have. When the deadline passes the row comes back on its own.
 *
 * Rows are keyed by the deterministic attention id built in
 * `attention-projection.ts`, so the same request keeps the same key across
 * restarts and across the live/notification/result/pr source it happens to be
 * resolved from.
 */
export const BridgeAttentionSnoozeSchema = z
  .object({
    attentionId: Identity,
    workspaceId: Identity,
    snoozedUntil: Timestamp,
    createdAt: Timestamp,
  })
  .strict();
export type BridgeAttentionSnooze = z.infer<typeof BridgeAttentionSnoozeSchema>;

export const SnoozeBridgeAttentionArgsSchema = z
  .object({
    attentionId: Identity,
    workspaceId: Identity,
    snoozedUntil: Timestamp,
  })
  .strict();
export type SnoozeBridgeAttentionArgs = z.infer<
  typeof SnoozeBridgeAttentionArgsSchema
>;

export const ListBridgeAttentionSnoozesArgsSchema = z
  .object({
    /** Evaluation instant. Defaults to now in the store when omitted. */
    now: Timestamp.optional(),
  })
  .strict();
export type ListBridgeAttentionSnoozesArgs = z.infer<
  typeof ListBridgeAttentionSnoozesArgsSchema
>;

export const ClearBridgeAttentionSnoozesArgsSchema = z
  .object({
    /** Omit to clear every snooze; the caller decides the scope. */
    attentionIds: z.array(Identity).max(1000).optional(),
    workspaceIds: z.array(Identity).max(1000).optional(),
    /** Undo only the snooze this caller wrote; preserve a later replacement. */
    expectedSnoozedUntil: Timestamp.optional(),
  })
  .strict();
export type ClearBridgeAttentionSnoozesArgs = z.infer<
  typeof ClearBridgeAttentionSnoozesArgsSchema
>;

export type BridgeAttentionSnoozeDurationId = "1h" | "4h" | "1d" | "1w";

/** A snooze length. Its words live in `BRIDGE_SNOOZE_DURATION_LABEL_KEY`. */
export interface BridgeAttentionSnoozeDuration {
  id: BridgeAttentionSnoozeDurationId;
  ms: number;
}

/**
 * Plain durations rather than calendar anchors. A "tomorrow morning" preset has
 * to guess a working day and a timezone, and guessing wrong hides a blocked
 * agent for longer than the user agreed to.
 */
export const BRIDGE_ATTENTION_SNOOZE_DURATIONS: readonly BridgeAttentionSnoozeDuration[] =
  [
    { id: "1h", ms: 60 * 60 * 1000 },
    { id: "4h", ms: 4 * 60 * 60 * 1000 },
    { id: "1d", ms: 24 * 60 * 60 * 1000 },
    { id: "1w", ms: 7 * 24 * 60 * 60 * 1000 },
  ];

/** The duration a bulk `Clear` applies to rows that cannot be marked reviewed. */
export const BRIDGE_ATTENTION_CLEAR_SNOOZE_MS = 24 * 60 * 60 * 1000;

export function resolveSnoozeDeadline(args: {
  durationMs: number;
  nowMs?: number;
}) {
  const nowMs = args.nowMs ?? Date.now();
  return new Date(nowMs + Math.max(0, args.durationMs)).toISOString();
}

export function isBridgeAttentionSnoozeActive(args: {
  snooze: Pick<BridgeAttentionSnooze, "snoozedUntil">;
  nowMs: number;
}) {
  const deadline = Date.parse(args.snooze.snoozedUntil);
  return Number.isFinite(deadline) && deadline > args.nowMs;
}

/**
 * Ids whose snooze has not expired yet. Expired rows are ignored rather than
 * treated as an error: the store prunes them lazily, so a stale row read
 * between prunes must still let its item back into the projection.
 */
export function selectActiveBridgeAttentionSnoozeIds(args: {
  snoozes: readonly BridgeAttentionSnooze[];
  nowMs: number;
}): ReadonlySet<string> {
  const active = new Set<string>();
  for (const snooze of args.snoozes) {
    if (isBridgeAttentionSnoozeActive({ snooze, nowMs: args.nowMs })) {
      active.add(snooze.attentionId);
    }
  }
  return active;
}
