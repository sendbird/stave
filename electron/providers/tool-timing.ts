import type { BridgeEvent } from "./types";

/**
 * Record each tool call's start and finish using provider timestamps when
 * available and local observation times otherwise. The renderer may process
 * events much later in a batch or during replay.
 *
 * Both runtimes create one recorder per turn and pass every event they emit
 * through `stamp`:
 *
 * - `tool` events carry the first recorded `startedAt` for this `toolUseId`
 *   on every emission, so a call announced as input-streaming, then
 *   input-available, then output-available keeps one start.
 * - The first terminal observation (`tool` in `output-available` /
 *   `output-error`, or a non-partial `tool_result`) fixes `completedAt`, and
 *   later emissions for the same call (a captured app view arriving in a
 *   second result) repeat it rather than moving it.
 *
 * A time the event already carries is kept. A result for a call whose start
 * was never seen gets an end only; nothing is back-filled.
 */
export interface ToolTimingRecorder {
  observe: (id: string, start: unknown, end?: unknown) => void;
  stamp: (event: BridgeEvent) => BridgeEvent;
}

function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}

const TERMINAL_TOOL_STATES = new Set(["output-available", "output-error"]);

export function createToolTimingRecorder(
  now: () => number = Date.now,
): ToolTimingRecorder {
  const startedAtById = new Map<string, number>();
  const completedAtById = new Map<string, number>();
  const reportedEnds = new Map<string, number>();

  const recordStart = (id: string, provided: number | undefined) => {
    const known = startedAtById.get(id);
    if (known !== undefined) return known;
    const value = provided ?? now();
    startedAtById.set(id, value);
    return value;
  };
  const recordEnd = (id: string, provided: number | undefined) => {
    const known = completedAtById.get(id);
    if (known !== undefined) return known;
    const start = startedAtById.get(id);
    const candidate = provided ?? reportedEnds.get(id);
    reportedEnds.delete(id);
    const value = candidate !== undefined && (start === undefined || candidate >= start)
      ? candidate
      : Math.max(start ?? 0, now());
    completedAtById.set(id, value);
    return value;
  };

  return {
    observe(id, start, end) {
      if (!id || completedAtById.has(id)) return;
      if (validTime(start) && validTime(end) && end < start) return;
      if (validTime(start)) recordStart(id, start);
      // Don't close a row until its terminal event actually arrives.
      if (validTime(end) && !reportedEnds.has(id)) reportedEnds.set(id, end);
    },
    stamp(event) {
      if (event.type === "tool") {
        const id = event.toolUseId;
        if (!id) return event;
        const startedAt = recordStart(id, event.startedAt);
        const completedAt = TERMINAL_TOOL_STATES.has(event.state)
          ? recordEnd(id, event.completedAt)
          : completedAtById.get(id);
        return {
          ...event,
          startedAt,
          ...(completedAt !== undefined ? { completedAt } : {}),
        };
      }
      if (event.type === "tool_result") {
        if (event.isPartial || !event.tool_use_id) return event;
        return { ...event, completedAt: recordEnd(event.tool_use_id, event.completedAt) };
      }
      return event;
    },
  };
}
