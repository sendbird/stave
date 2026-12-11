/**
 * Stall watchdog for an agent run's own turns: the pure half.
 *
 * A turn the run started can go silent without ending: the provider process
 * hangs, the stream stops, or the turn never produces its first event. Nothing
 * else notices, because the supervisor policy idles while a turn runs. The
 * host looks at the running turn on every tick and climbs one ladder:
 *
 * 1. silence past a threshold: one nudge into the turn's own session
 * 2. still silent after the grace: stop the turn and start the stage's turn
 *    again with the same instruction
 * 3. after `maxRestarts` restarts that brought nothing back: stop retrying and
 *    mark the stage stuck, the surface a person already answers from
 *
 * Every step is a `turn-stalled` run event, so the ladder is read back from
 * the run's own log after a host restart. Nothing here reads a clock or a
 * store.
 *
 * Used by: `electron/host-service/supervision/turn-stall-watchdog.ts` (the
 * host half) and `electron/host-service/turn-liveness.ts` (what counts as
 * provider activity).
 */
import type { NormalizedProviderEvent } from "@/lib/providers/provider.types";
import {
  currentStageRecord,
  type AgentRunAggregate,
  type AgentRunEvent,
  type AgentRunEventDraft,
  type AgentRunStageRecord,
} from "./domain";
import type { LeadTaskObservation } from "./policy";

/** Every threshold of the watchdog. Change them here only. */
export const AGENT_RUN_STALL_LIMITS = Object.freeze({
  /** A turn that was started and has produced no provider event for this long is silent. */
  turnStartSilenceMs: 5 * 60_000,
  /** A turn that has produced events and then none for this long is silent. */
  runningSilenceMs: 10 * 60_000,
  /** How long a nudged turn has to show activity before it is stopped and started again. */
  nudgeGraceMs: 5 * 60_000,
  /** Restarts of one stage attempt that brought no activity back before a person is asked. */
  maxRestarts: 2,
  /**
   * A gap this long between two looks at a run means the host itself stood
   * still (the computer slept), so the silence before it is not counted.
   */
  clockGapMs: 2 * 60_000,
  /** How often a stop is tried again while the stopped turn is still open. */
  stopRetryMs: 60_000,
});

export const TURN_STALL_EVENT_KIND = "turn-stalled" as const;
export type TurnStallStep = "nudged" | "recovered" | "restarted" | "gave-up";

/** What the host knows about a running turn's provider stream. */
export interface TurnLiveness {
  /** When the provider last showed work, in epoch milliseconds; null before its first event. */
  lastActivityAt: number | null;
  /** A tool call or a background task the provider reported is still running. */
  working: boolean;
}

/**
 * Events Stave writes into a turn's stream itself, or that say nothing about
 * the provider being alive. Everything else is provider activity.
 */
const NOT_PROVIDER_ACTIVITY: ReadonlySet<NormalizedProviderEvent["type"]> = new Set([
  "turn_admission",
  "agent_provenance",
  "model_resolved",
  "prompt_suggestions",
  "history_boundary",
  "system",
]);

export function isTurnActivityEvent(event: Pick<NormalizedProviderEvent, "type">): boolean {
  return !NOT_PROVIDER_ACTIVITY.has(event.type);
}

/** Where one stage attempt stands on the ladder, read from its `turn-stalled` events. */
export interface TurnStallLadder {
  /** The nudge that is still waiting for an answer. */
  nudge: { turnId: string; at: number } | null;
  /** Restarts in a row that no provider activity followed. */
  restarts: number;
  /** The turn Stave last stopped for silence. */
  stopped: { turnId: string; at: number } | null;
  /** The ladder ended and the stage was handed to a person. */
  gaveUp: boolean;
  /** How many times each step was recorded per turn, for the next event's key. */
  steps: ReadonlyMap<string, number>;
}

const stepKey = (turnId: string, step: TurnStallStep) => `${turnId}:${step}`;

export function readTurnStallLadder(
  events: readonly Pick<AgentRunEvent, "kind" | "detail" | "createdAt">[],
  record: Pick<AgentRunStageRecord, "stageId" | "attempt">,
): TurnStallLadder {
  let nudge: TurnStallLadder["nudge"] = null;
  let stopped: TurnStallLadder["stopped"] = null;
  let restarts = 0;
  let gaveUp = false;
  const steps = new Map<string, number>();
  for (const event of events) {
    if (event.kind !== TURN_STALL_EVENT_KIND) continue;
    const { stageId, attempt, turnId, step } = event.detail;
    if (stageId !== record.stageId || attempt !== record.attempt || typeof turnId !== "string") continue;
    const at = Date.parse(event.createdAt);
    switch (step) {
      case "nudged":
        nudge = { turnId, at };
        break;
      case "recovered":
        nudge = null;
        restarts = 0;
        break;
      case "restarted":
        nudge = null;
        restarts += 1;
        stopped = { turnId, at };
        break;
      case "gave-up":
        nudge = null;
        gaveUp = true;
        stopped = { turnId, at };
        break;
      default:
        continue;
    }
    steps.set(stepKey(turnId, step), (steps.get(stepKey(turnId, step)) ?? 0) + 1);
  }
  return { nudge, restarts, stopped, gaveUp, steps };
}

/** A ladder step as a keyed run event: recorded once, and never pruned. */
export function turnStallEvent(args: {
  agentRunId: string;
  record: Pick<AgentRunStageRecord, "stageId" | "attempt">;
  ladder: TurnStallLadder;
  turnId: string;
  step: TurnStallStep;
  detail?: Record<string, unknown>;
}): AgentRunEventDraft {
  const count = (args.ladder.steps.get(stepKey(args.turnId, args.step)) ?? 0) + 1;
  return {
    kind: TURN_STALL_EVENT_KIND,
    idempotencyKey: `${args.agentRunId}:stall:${args.turnId}:${args.step}:${count}`,
    detail: { stageId: args.record.stageId, attempt: args.record.attempt, turnId: args.turnId, step: args.step, ...args.detail },
  };
}

export type TurnStallDecision =
  /** `counted` false: the turn is not one whose silence counts now, so the clock starts again after it. */
  | { action: "none"; counted: boolean }
  | { action: "nudge"; phase: "start" | "running"; silentMs: number }
  /** Provider activity followed a nudge or a restart: the ladder starts over. */
  | { action: "recovered" }
  | { action: "restart"; restart: number }
  | { action: "give-up"; restarts: number }
  /** The turn Stave stopped is still open: stop it again. */
  | { action: "stop-again" };

/**
 * What the watchdog does about the run's running turn, if anything.
 *
 * Silence is not counted, and nothing is done, while the run is not running
 * (paused, at a usage limit), its workspace or task is not readable (those end
 * or pause the run on their own), the turn is the user's, it waits in the
 * admission queue, an approval or a question is open, or a tool call or
 * background task runs.
 */
export function decideTurnStall(args: {
  aggregate: AgentRunAggregate;
  leadTask: LeadTaskObservation;
  /** Null when the host has seen no event of this turn. */
  liveness: TurnLiveness | null;
  /** The turn waits in the host's admission queue. */
  queued: boolean;
  ladder: TurnStallLadder;
  /** Silence before this moment is not counted (see `clockGapMs`), in epoch milliseconds. */
  countingSince: number | null;
  now: Date;
}): TurnStallDecision {
  const { aggregate, leadTask: lead, ladder } = args;
  const turn = lead.activeTurn;
  const uncounted: TurnStallDecision = { action: "none", counted: false };
  if (aggregate.agentRun.state !== "running" || !turn || turn.startedBy !== "agentRun") return uncounted;
  if (!lead.workspaceAvailable || !lead.taskExists || lead.taskArchived || !lead.identity.ok) return uncounted;
  const now = args.now.getTime();
  const record = currentStageRecord(aggregate);
  const since = args.countingSince ?? 0;

  if (ladder.stopped?.turnId === turn.turnId) {
    // Stopped, and still open. A stage already handed to a person just keeps being stopped.
    if (!ladder.gaveUp && record.status === "running" && now - Math.max(ladder.stopped.at, since) >= AGENT_RUN_STALL_LIMITS.nudgeGraceMs) {
      return { action: "give-up", restarts: ladder.restarts };
    }
    return { action: "stop-again" };
  }
  if (record.status !== "running") return uncounted;

  const lastActivityAt = args.liveness?.lastActivityAt ?? null;
  const nudge = ladder.nudge?.turnId === turn.turnId ? ladder.nudge : null;
  if (nudge && lastActivityAt !== null && lastActivityAt > nudge.at) return { action: "recovered" };
  if (!nudge && ladder.restarts > 0 && lastActivityAt !== null) return { action: "recovered" };

  if (args.queued || lead.pendingApprovalCount > 0 || lead.pendingUserInputCount > 0 || args.liveness?.working) return uncounted;

  if (nudge) {
    if (now - Math.max(nudge.at, since) < AGENT_RUN_STALL_LIMITS.nudgeGraceMs) return { action: "none", counted: true };
    return ladder.restarts >= AGENT_RUN_STALL_LIMITS.maxRestarts
      ? { action: "give-up", restarts: ladder.restarts }
      : { action: "restart", restart: ladder.restarts + 1 };
  }
  const startedAt = Date.parse(turn.startedAt);
  const silentSince = Math.max(lastActivityAt ?? (Number.isFinite(startedAt) ? startedAt : now), since);
  const limit = lastActivityAt === null ? AGENT_RUN_STALL_LIMITS.turnStartSilenceMs : AGENT_RUN_STALL_LIMITS.runningSilenceMs;
  if (now - silentSince < limit) return { action: "none", counted: true };
  return { action: "nudge", phase: lastActivityAt === null ? "start" : "running", silentMs: now - silentSince };
}

/**
 * The one message a silent turn gets, in its own session. Model-facing, so it
 * is not translated; it says who sent it because it arrives as a steer.
 */
export function buildTurnStallNudge(silentMs: number): string {
  const minutes = Math.max(1, Math.round(silentMs / 60_000));
  // i18n-ignore: model-facing supervisor message
  return [
    `[Stave] This is an automatic check, not a message from the user. Stave has seen no activity from this turn for ${minutes} minutes.`,
    "If you are still working, continue. If you are waiting on something or cannot go on, say in one or two sentences where you stand, then report or block the stage as your instructions describe.",
    "If nothing happens in the next few minutes, Stave stops this turn and starts the stage's turn again.",
  ].join(" ");
}
