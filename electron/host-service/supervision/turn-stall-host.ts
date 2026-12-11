/**
 * The stall watchdog's ports on the real host: the liveness the turn journal
 * feeds, a nudge steered into the running turn, and a stop that keeps the
 * task's saved provider session.
 *
 * Both calls are bounded. They run in the run's own queue, and a host queue
 * that never answers must not stop the watchdog from looking again.
 *
 * Used by: `agent-run-host.ts`.
 */
import * as localMcpRuntime from "../local-mcp-runtime";
import { hostTurnLiveness } from "../turn-liveness";
import type { TurnStallHostPorts } from "./turn-stall-watchdog";

/** How long a nudge or a stop may take before the watchdog moves on without its answer. */
const STALL_PORT_DEADLINE_MS = 45_000;

function within<T>(work: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), STALL_PORT_DEADLINE_MS);
    timer.unref?.();
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export function createHostTurnStallPorts(): Required<TurnStallHostPorts> {
  return {
    readTurnLiveness: (turnId) => hostTurnLiveness.read(turnId, Date.now()),
    // The steer route of a host turn: the provider takes the text into the
    // running turn, and the message is saved in the task's transcript.
    nudgeStalledTurn: async ({ turnId, text, nudgeId }) => {
      const response = await within(
        localMcpRuntime.steerTaskTurn({ turnId, text, enabled: true, clientMessageId: nudgeId }),
        { ok: false, delivery: "unknown" as const },
      );
      return { delivered: response.ok === true };
    },
    stopStalledTurn: async ({ workspaceId, taskId, turnId }) => {
      const result = await within(
        localMcpRuntime.stopManagedTaskTurn({ workspaceId, taskId, stalledTurnId: turnId }),
        { workspaceId, taskId, stopped: false },
      );
      if (result.stopped) hostTurnLiveness.forget(turnId);
      return { stopped: result.stopped };
    },
  };
}
