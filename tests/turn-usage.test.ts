import { describe, expect, test } from "bun:test";
import {
  parsePersistedTurnUsage,
  toPersistenceTurnUsage,
} from "../electron/persistence/turn-usage";

describe("toPersistenceTurnUsage", () => {
  test("preserves a measured zero cost and rejects invalid costs", () => {
    expect(toPersistenceTurnUsage({ type: "usage", inputTokens: 1, outputTokens: 0, totalCostUsd: 0 }).totalCostUsd).toBe(0);
    expect(toPersistenceTurnUsage({ type: "usage", inputTokens: 1, outputTokens: 0, totalCostUsd: -1 }).totalCostUsd).toBeUndefined();
  });
  test("keeps every reported counter and the cost", () => {
    expect(
      toPersistenceTurnUsage({
        type: "usage",
        inputTokens: 1_000,
        outputTokens: 500,
        cacheReadTokens: 90_000,
        cacheCreationTokens: 9_000,
        thoughtTokens: 320,
        totalCostUsd: 0.12,
        ttftMs: 800,
      }),
    ).toEqual({
      inputTokens: 1_000,
      outputTokens: 500,
      cacheReadTokens: 90_000,
      cacheCreationTokens: 9_000,
      thoughtTokens: 320,
      totalCostUsd: 0.12,
    });
  });

  test("drops zero-valued optional counters so absent stays distinguishable", () => {
    // "This provider reported no cache read" and "the cache read was 0" are
    // the same number but not the same fact; only the latter is worth storing.
    expect(
      toPersistenceTurnUsage({
        type: "usage",
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        thoughtTokens: 0,
      }),
    ).toEqual({ inputTokens: 10, outputTokens: 5 });
  });

  test("does not store latency, which the turn timestamps already carry", () => {
    expect(
      toPersistenceTurnUsage({
        type: "usage",
        inputTokens: 10,
        outputTokens: 5,
        ttftMs: 1_200,
      }),
    ).not.toHaveProperty("ttftMs");
  });
});

describe("parsePersistedTurnUsage", () => {
  test("round-trips what it wrote", () => {
    const usage = toPersistenceTurnUsage({
      type: "usage",
      inputTokens: 1_000,
      outputTokens: 500,
      cacheReadTokens: 90_000,
    });
    expect(parsePersistedTurnUsage(JSON.stringify(usage))).toEqual(usage);
  });

  test("degrades to null rather than throwing on unreadable rows", () => {
    expect(parsePersistedTurnUsage(null)).toBeNull();
    expect(parsePersistedTurnUsage("")).toBeNull();
    expect(parsePersistedTurnUsage("{ not json")).toBeNull();
    expect(parsePersistedTurnUsage("null")).toBeNull();
    expect(parsePersistedTurnUsage('{"inputTokens":"1000"}')).toBeNull();
    expect(parsePersistedTurnUsage('{"inputTokens":1000}')).toBeNull();
  });
});

describe("turn request measurement", () => {
  const turnRequest = { nativeSession: "new", replayedHistoryChars: 0, omittedHistoryMessages: 0 } as const;

  test("is stored with its zeros, because there zero is a measurement", () => {
    expect(toPersistenceTurnUsage({ type: "usage", inputTokens: 10, outputTokens: 5, turnRequest }))
      .toEqual({ inputTokens: 10, outputTokens: 5, turnRequest });
    const stored = toPersistenceTurnUsage({ type: "usage", inputTokens: 10, outputTokens: 5, turnRequest });
    expect(parsePersistedTurnUsage(JSON.stringify(stored))).toEqual(stored);
  });

  test("a row written before the measurement reads as unknown, not zero or new", () => {
    const legacy = parsePersistedTurnUsage('{"inputTokens":1000,"outputTokens":50,"cacheReadTokens":900}');
    expect(legacy).toEqual({ inputTokens: 1000, outputTokens: 50, cacheReadTokens: 900 });
    expect(legacy?.turnRequest).toBeUndefined();
  });

  test("a malformed measurement reads as unknown and keeps the counters", () => {
    for (const malformed of [
      { nativeSession: "fresh", replayedHistoryChars: 0, omittedHistoryMessages: 0 },
      { nativeSession: "resumed", replayedHistoryChars: -1, omittedHistoryMessages: 0 },
      { nativeSession: "resumed", replayedHistoryChars: 10 },
      "resumed",
    ]) {
      expect(parsePersistedTurnUsage(JSON.stringify({ inputTokens: 1, outputTokens: 2, turnRequest: malformed })))
        .toEqual({ inputTokens: 1, outputTokens: 2 });
    }
  });
});
