/**
 * When each running host turn's provider last showed work, and whether a tool
 * call or background task it reported is still running.
 *
 * Kept in memory as events arrive, not read back from `turn_events`: the turn
 * journal buffers events before it writes them, so a stored row's time is its
 * flush, not its arrival. The evidence is the one the window's quiet-turn
 * monitor folds (`turn-activity-evidence.ts`), so both agree on what a running
 * tool is. A host restart closes its open turns, so nothing here needs to
 * outlive the process.
 *
 * Used by: `local-mcp-turn-journal.ts` (feeds it every host turn event) and
 * the agent-run stall watchdog (`supervision/turn-stall-watchdog.ts`).
 */
import {
  observeProviderActivity,
  resolveTurnStallEvidence,
  type ProviderActivityEvidence,
} from "../../src/lib/providers/turn-activity-evidence";
import { isTurnActivityEvent, type TurnLiveness } from "../../src/lib/agent-runs/stall-watchdog";
import type { BridgeEvent } from "../providers/types";

/** Turns tracked at once; a turn that never reports its end falls out oldest-seen first. */
const TRACKED_TURN_LIMIT = 256;

export function createTurnLivenessTracker(limit = TRACKED_TURN_LIMIT) {
  const turns = new Map<string, { lastActivityAt: number | null; evidence: ProviderActivityEvidence | undefined }>();
  return {
    observe(turnId: string, event: BridgeEvent, at: number) {
      if (event.type === "done") {
        turns.delete(turnId);
        return;
      }
      const previous = turns.get(turnId);
      turns.delete(turnId);
      turns.set(turnId, {
        lastActivityAt: isTurnActivityEvent(event) ? at : previous?.lastActivityAt ?? null,
        evidence: observeProviderActivity(previous?.evidence, event, at),
      });
      if (turns.size > limit) turns.delete(turns.keys().next().value!);
    },
    read(turnId: string, now: number): TurnLiveness | null {
      const turn = turns.get(turnId);
      if (!turn) return null;
      const kind = resolveTurnStallEvidence(turn.evidence, null, now).kind;
      return { lastActivityAt: turn.lastActivityAt, working: kind === "tool" || kind === "background" };
    },
    forget(turnId: string) {
      turns.delete(turnId);
    },
  };
}

/** The host's one tracker: every host turn's events pass the turn journal. */
export const hostTurnLiveness = createTurnLivenessTracker();
