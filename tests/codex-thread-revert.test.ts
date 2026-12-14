import { describe, expect, test } from "bun:test";
import { dropCodexTurn, revertCodexThreadTurns } from "../electron/providers/codex-thread-revert";

// Method names and parameters as codex-cli 0.177.3 answers them; the legacy
// runtime has only `thread/rollback` and `thread/read`.
describe("thread history edits", () => {
  function history(kind: "current" | "legacy", turnIds: string[]) {
    const calls: Array<{ method: string; params: unknown }> = [];
    const request = async <T>(method: string, params: unknown): Promise<T> => {
      calls.push({ method, params });
      const unknown = new Error(`Invalid request: unknown variant \`${method}\`, expected one of \`thread/start\``);
      if (method === "thread/turns/list" || method === "thread/revert") {
        if (kind === "legacy") throw unknown;
        if (method === "thread/turns/list") return { data: [...turnIds].reverse().slice(0, (params as { limit: number }).limit).map((id) => ({ id })) } as T;
        return {} as T;
      }
      if (method === "thread/rollback" && kind === "current") throw unknown;
      if (method === "thread/read") return { thread: { turns: turnIds.map((id) => ({ id })) } } as T;
      return {} as T;
    };
    return { calls, request };
  }

  test("rolls back the last turns with thread/revert, or thread/rollback where that is all the runtime has", async () => {
    const current = history("current", ["turn-1", "turn-2", "turn-3"]);
    await revertCodexThreadTurns({ request: current.request, threadId: "thread-1", numTurns: 2 });
    expect(current.calls.at(-1)).toEqual({ method: "thread/revert", params: { threadId: "thread-1", beforeTurnId: "turn-2" } });
    await expect(revertCodexThreadTurns({ request: current.request, threadId: "thread-1", numTurns: 4 })).rejects.toThrow("fewer than 4");

    const legacy = history("legacy", ["turn-1", "turn-2"]);
    await revertCodexThreadTurns({ request: legacy.request, threadId: "thread-1", numTurns: 1 });
    expect(legacy.calls.at(-1)).toEqual({ method: "thread/rollback", params: { threadId: "thread-1", numTurns: 1 } });
  });

  test("drops a refused turn only when it can be removed safely", async () => {
    const current = history("current", ["turn-1", "turn-2"]);
    expect(await dropCodexTurn({ request: current.request, threadId: "thread-1", turnId: "turn-2" })).toBe(true);
    expect(current.calls).toEqual([{ method: "thread/revert", params: { threadId: "thread-1", beforeTurnId: "turn-2" } }]);

    const legacyLast = history("legacy", ["turn-1", "turn-2"]);
    expect(await dropCodexTurn({ request: legacyLast.request, threadId: "thread-1", turnId: "turn-2" })).toBe(true);
    expect(legacyLast.calls.at(-1)).toEqual({ method: "thread/rollback", params: { threadId: "thread-1", numTurns: 1 } });
    // Not the last turn: rolling back one turn would remove another one.
    const legacyEarlier = history("legacy", ["turn-1", "turn-2"]);
    expect(await dropCodexTurn({ request: legacyEarlier.request, threadId: "thread-1", turnId: "turn-1" })).toBe(false);
    expect(legacyEarlier.calls.some((call) => call.method === "thread/rollback")).toBe(false);
  });
});
