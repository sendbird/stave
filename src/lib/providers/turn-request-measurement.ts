import type { TurnRequestMeasurement } from "./provider.types";

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * Read a stored request measurement. Rows written before Stave recorded it,
 * and malformed values, read as `null`: unknown, never zero or "new".
 */
export function readTurnRequestMeasurement(value: unknown): TurnRequestMeasurement | null {
  if (typeof value === "string") {
    try {
      return readTurnRequestMeasurement(JSON.parse(value));
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.nativeSession !== "new" && record.nativeSession !== "resumed") return null;
  if (!isCount(record.replayedHistoryChars) || !isCount(record.omittedHistoryMessages)) return null;
  return {
    nativeSession: record.nativeSession,
    replayedHistoryChars: record.replayedHistoryChars,
    omittedHistoryMessages: record.omittedHistoryMessages,
  };
}
