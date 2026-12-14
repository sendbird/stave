import type { AgentRunDetail } from "./api";
import { currentStageRecord, type AgentRunEvent } from "./domain";

/** The event that left the current stage waiting on the user, if loaded. */
function findStageWaitEvent(detail: AgentRunDetail): AgentRunEvent | null {
  const record = currentStageRecord(detail);
  return detail.events.findLast((event) => {
    if (record.status === "awaiting-sign-off") {
      return event.kind === "stage-completed" || event.kind === "stage-skipped" || event.kind === "resumed";
    }
    const stopsThisAttempt =
      (record.status === "blocked" && event.kind === "stage-blocked") ||
      (record.status === "stuck" && event.kind === "stage-stuck");
    return stopsThisAttempt && event.detail.stageId === record.stageId && event.detail.attempt === record.attempt;
  }) ?? null;
}

/**
 * When the user's part in an agent run's current stage began.
 *
 * A sign-off waits from the moment the stage before it ended, or the agent run
 * resumed. A blocked or stuck stage waits from the event that stopped this
 * attempt. Without such an event (it scrolled out of the loaded tail) the run's
 * last update is the closest recorded time.
 *
 * used by: `listWaitingSignOffs` (`src/store/bridge-agent-runs-store.ts`) and
 * Bridge's attention projection (`src/lib/bridge/attention-projection.ts`).
 */
export function resolveAgentRunAttentionSince(detail: AgentRunDetail): string {
  return findStageWaitEvent(detail)?.createdAt ?? detail.agentRun.updatedAt;
}

/**
 * The event that began the stop an agent run's notification describes
 * (`describeAgentRunNotification`): the pause of a paused run, the end of an
 * ended one, otherwise what left its current stage waiting. A run Stave
 * paused or expired in a stage that was already blocked stops from the pause
 * or the expiry, not from the older block. Null when the loaded events do not
 * hold it.
 *
 * used by: `planAgentRunNotificationWrite` (`src/store/bridge-agent-runs-store.ts`).
 */
export function findAgentRunStopEvent(detail: AgentRunDetail): AgentRunEvent | null {
  const { state } = detail.agentRun;
  if (state === "paused") return detail.events.findLast((event) => event.kind === "paused") ?? null;
  if (state === "stopped") return detail.events.findLast((event) => event.kind === "agent-run-ended") ?? null;
  return findStageWaitEvent(detail);
}
