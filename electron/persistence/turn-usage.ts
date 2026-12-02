import { readTurnRequestMeasurement } from "../../src/lib/providers/turn-request-measurement";
import type { BridgeEvent } from "../providers/types";
import type { PersistenceTurnUsage } from "./types";

function positive(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

/**
 * Narrow a `usage` bridge event to the fields worth keeping on the turn row.
 *
 * Only the counters, the reported cost and the request measurement are
 * stored: `ttftMs` is a latency measure that already lives in the turn's own
 * timestamps, and zero-valued optional counters are dropped so an absent
 * cache read is distinguishable from a measured zero. The request measurement
 * keeps its zeros: there a zero is a measurement, and absence means unknown.
 */
export function toPersistenceTurnUsage(
  event: Extract<BridgeEvent, { type: "usage" }>,
): PersistenceTurnUsage {
  const cacheReadTokens = positive(event.cacheReadTokens);
  const cacheCreationTokens = positive(event.cacheCreationTokens);
  const thoughtTokens = positive(event.thoughtTokens);
  const totalCostUsd = typeof event.totalCostUsd === "number" && Number.isFinite(event.totalCostUsd) && event.totalCostUsd >= 0
    ? event.totalCostUsd : undefined;
  const turnRequest = readTurnRequestMeasurement(event.turnRequest);
  return {
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheCreationTokens !== undefined ? { cacheCreationTokens } : {}),
    ...(thoughtTokens !== undefined ? { thoughtTokens } : {}),
    ...(totalCostUsd !== undefined ? { totalCostUsd } : {}),
    ...(turnRequest ? { turnRequest } : {}),
  };
}

/**
 * Read a stored `turns.usage_json` value.
 *
 * Tolerant by design: the column is written by a newer build than the one that
 * may read it, and a malformed row must degrade to "no usage recorded" rather
 * than fail the whole turn listing.
 */
export function parsePersistedTurnUsage(
  value: string | null | undefined,
): PersistenceTurnUsage | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as Partial<PersistenceTurnUsage> | null;
    if (
      typeof parsed?.inputTokens !== "number" ||
      typeof parsed?.outputTokens !== "number"
    ) {
      return null;
    }
    // A malformed or missing measurement reads as unknown; the counters stand.
    const { turnRequest: storedTurnRequest, ...counters } = parsed as PersistenceTurnUsage;
    const turnRequest = readTurnRequestMeasurement(storedTurnRequest);
    return turnRequest ? { ...counters, turnRequest } : counters;
  } catch {
    return null;
  }
}
