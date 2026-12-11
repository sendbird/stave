/**
 * Stall watchdog for an agent run's own turns: the host half.
 *
 * Called once per evaluation of an active run, before the supervisor policy.
 * It reads the running turn's liveness, asks the pure ladder
 * (`src/lib/agent-runs/stall-watchdog.ts`) what to do, records the step as a
 * `turn-stalled` run event, and performs it: a nudge steered into the turn, a
 * stop that keeps the provider session so the stage's next turn resumes it, or
 * a stuck stage once the restarts are used up.
 *
 * The ladder's state is the run's own events, so a restarted host continues
 * where it was. Only the "silence does not count before this moment" mark is
 * memory: a restarted host has closed its open turns anyway.
 *
 * Used by: `agent-run-runtime.ts` (one watchdog per runtime).
 */
import { i18n } from "../../../src/i18n/runtime";
import { currentStageRecord, type AgentRun, type AgentRunAggregate, type AgentRunEvent, type AgentRunEventDraft } from "../../../src/lib/agent-runs/domain";
import type { AgentRunObservation } from "../../../src/lib/agent-runs/policy";
import {
  AGENT_RUN_STALL_LIMITS,
  buildTurnStallNudge,
  decideTurnStall,
  readTurnStallLadder,
  turnStallEvent,
  type TurnLiveness,
  type TurnStallStep,
} from "../../../src/lib/agent-runs/stall-watchdog";

export interface StalledTurnRef {
  workspaceId: string;
  taskId: string;
  turnId: string;
}

/** What the host needs to watch turns. Without `readTurnLiveness` and `stopStalledTurn` the watchdog is off. */
export interface TurnStallHostPorts {
  /** The running turn's provider activity; null when the host has seen none of its events. */
  readTurnLiveness?: (turnId: string) => TurnLiveness | null;
  /** Sends one message into the running turn's own session. `delivered` false: the provider could not take it. */
  nudgeStalledTurn?: (args: StalledTurnRef & { text: string; nudgeId: string }) => Promise<{ delivered: boolean }>;
  /**
   * Stops exactly this turn and closes it, keeping the task's saved provider
   * session so the stage's next turn resumes it where the provider can.
   */
  stopStalledTurn?: (args: StalledTurnRef) => Promise<{ stopped: boolean }>;
}

export function createTurnStallWatchdog(deps: TurnStallHostPorts & {
  now: () => Date;
  /** The run's `turn-stalled` events, oldest first. */
  listStallEvents: (agentRunId: string) => AgentRunEvent[];
  isQueuedTurn?: (turnId: string) => boolean;
  recordEvent: (agentRun: AgentRun, draft: AgentRunEventDraft) => boolean;
  /** Records the turn as one Stave stopped, so its end resumes the stage instead of ending or nudging the run. */
  recordInterruption: (agentRun: AgentRun, turnId: string) => void;
  /** Marks the current stage stuck with this sentence. */
  markStuck: (agentRunId: string, detail: string) => void;
}) {
  const enabled = Boolean(deps.readTurnLiveness && deps.stopStalledTurn);
  /** Per run: when it was last looked at, and the moment before which silence is not counted. */
  const clocks = new Map<string, { seenAt: number; countingSince: number | null }>();
  /** When each still-open turn was last asked to stop. */
  const stopAttempts = new Map<string, number>();

  async function stop(ref: StalledTurnRef): Promise<boolean> {
    stopAttempts.set(ref.turnId, deps.now().getTime());
    if (stopAttempts.size > 200) stopAttempts.delete(stopAttempts.keys().next().value!);
    try {
      return (await deps.stopStalledTurn!(ref)).stopped;
    } catch (error) {
      console.warn("[agent-runs] could not stop a silent turn", error, { turnId: ref.turnId });
      return false;
    }
  }

  /**
   * Looks at the run's running turn. True when the watchdog acted, so this
   * evaluation has nothing else to decide.
   */
  async function watch(aggregate: AgentRunAggregate, observation: AgentRunObservation): Promise<boolean> {
    if (!enabled) return false;
    const { agentRun } = aggregate;
    const now = deps.now();
    const at = now.getTime();
    const clock = clocks.get(agentRun.id);
    let countingSince = clock?.countingSince ?? null;
    if (clock && at - clock.seenAt > AGENT_RUN_STALL_LIMITS.clockGapMs) countingSince = at;
    const turn = observation.leadTask.activeTurn;
    const mine = turn?.startedBy === "agentRun" ? turn : null;
    const record = currentStageRecord(aggregate);
    const ladder = readTurnStallLadder(mine ? deps.listStallEvents(agentRun.id) : [], record);
    const decision = decideTurnStall({
      aggregate,
      leadTask: observation.leadTask,
      liveness: mine ? deps.readTurnLiveness!(mine.turnId) : null,
      queued: mine ? deps.isQueuedTurn?.(mine.turnId) ?? false : false,
      ladder,
      countingSince,
      now,
    });
    clocks.set(agentRun.id, { seenAt: at, countingSince: decision.action === "none" && !decision.counted ? at : countingSince });
    if (decision.action === "none" || !mine) return false;

    const ref: StalledTurnRef = { workspaceId: agentRun.workspaceId, taskId: agentRun.leadTaskId, turnId: mine.turnId };
    const note = (step: TurnStallStep, detail: Record<string, unknown>) =>
      deps.recordEvent(agentRun, turnStallEvent({ agentRunId: agentRun.id, record, ladder, turnId: mine.turnId, step, detail }));
    switch (decision.action) {
      case "recovered":
        note("recovered", {});
        return false;
      case "nudge": {
        const draft = turnStallEvent({ agentRunId: agentRun.id, record, ladder, turnId: mine.turnId, step: "nudged" });
        let delivered = false;
        try {
          delivered = (await deps.nudgeStalledTurn?.({ ...ref, text: buildTurnStallNudge(decision.silentMs), nudgeId: draft.idempotencyKey! }))?.delivered ?? false;
        } catch (error) {
          console.warn("[agent-runs] could not nudge a silent turn", error, { turnId: mine.turnId });
        }
        // Recorded either way: a turn that cannot take the nudge still gets its grace, then the restart.
        note("nudged", { phase: decision.phase, silentMs: decision.silentMs, delivered });
        return true;
      }
      case "restart": {
        deps.recordInterruption(agentRun, mine.turnId);
        const stopped = await stop(ref);
        note("restarted", { restart: decision.restart, stopped });
        return true;
      }
      case "give-up": {
        deps.recordInterruption(agentRun, mine.turnId);
        note("gave-up", { restarts: decision.restarts });
        deps.markStuck(agentRun.id, observation.delegated
          ? i18n.t("agentRuns:stall.noResponseHelper", { count: decision.restarts })
          : i18n.t("agentRuns:stall.noResponseAgent", { count: decision.restarts }));
        await stop(ref);
        return true;
      }
      case "stop-again":
        if (at - (stopAttempts.get(mine.turnId) ?? 0) >= AGENT_RUN_STALL_LIMITS.stopRetryMs) await stop(ref);
        return true;
      default:
        decision satisfies never;
        return false;
    }
  }

  return {
    watch,
    /** An ended run is never looked at again. */
    forget(agentRunId: string) {
      clocks.delete(agentRunId);
    },
  };
}
