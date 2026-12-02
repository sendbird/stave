import type { ProviderHistoryReplay } from "../../src/lib/providers/canonical-request";
import type { TurnRequestMeasurement } from "../../src/lib/providers/provider.types";
import type { BridgeEvent } from "./types";

/**
 * Describe the request a runtime is about to send. `resumed` is the runtime's
 * own decision: it asked the provider to continue a stored native session or
 * thread instead of starting a new one.
 */
export function measureTurnRequest(args: {
  resumed: boolean;
  historyReplay: ProviderHistoryReplay;
}): TurnRequestMeasurement {
  return {
    nativeSession: args.resumed ? "resumed" : "new",
    replayedHistoryChars: args.historyReplay.replayedHistoryChars,
    omittedHistoryMessages: args.historyReplay.omittedHistoryMessages,
  };
}

/**
 * Carry the measurement on the turn's `usage` events, the record the host
 * stores per turn. Every other event, and a turn whose request was never
 * measured, passes through unchanged.
 */
export function withTurnRequestMeasurement(
  event: BridgeEvent,
  turnRequest: TurnRequestMeasurement | undefined,
): BridgeEvent {
  return event.type === "usage" && turnRequest ? { ...event, turnRequest } : event;
}
