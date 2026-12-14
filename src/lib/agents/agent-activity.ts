import type { BridgeAttentionKind } from "@/lib/bridge/attention-projection";
import { i18n } from "@/i18n/runtime";
import type { AgentAssignment, AssignmentState } from "./assign";
import type { BridgeTaskStatus } from "@/lib/bridge/task-status";
import { classifyWorkQueueLane, orderByWorkAttention, rankWorkAttention } from "@/lib/bridge/work-attention-order";

/**
 * The Activity summary of one agent, derived from its assignment rows and the
 * live Bridge status of the tasks those rows started. Pure so the header's
 * counts are decided and tested here, and the component can memoize the result
 * outside any zustand selector — the selector only ever returns the raw store
 * slices, never a fresh object built from them.
 *
 * "Running", "needs you" and "couldn't start" come from two sources that do
 * not overlap: an assignment's own start state carries "couldn't start"
 * (`failed`), while whether a started task is running or waiting is the live
 * Bridge status of its task id, exactly as the sidebar's `collectAgentsWithWork`
 * derives it. An assignment with no live status (a cold workspace) counts only
 * toward the total and "last used".
 */

export interface AgentActivitySummary {
  /** Every recorded assignment for this agent. */
  total: number;
  /** Tasks whose live Bridge status is `running`. */
  running: number;
  /** Tasks that need the user: waiting for input or approval, or failed. */
  needsYou: number;
  /** Assignments whose start failed (`failed`), which never became a task. */
  couldntStart: number;
  /** ISO time of the newest assignment, or null when there are none. */
  lastUsedAt: string | null;
}

/**
 * The Work list's order: the shared Work queue rule (`work-attention-order.ts`)
 * over each row's live task status, newest assignment first among equals. A row
 * with no live status (a cold workspace, or a start that failed) sorts as idle.
 */
export function orderAgentActivityRows<T extends Pick<AgentAssignment, "taskId" | "createdAt">>(
  assignments: readonly T[],
  statusByTaskId: Readonly<Record<string, BridgeTaskStatus | undefined>>,
  attentionKindByTaskId?: Readonly<Record<string, BridgeAttentionKind | undefined>>,
): T[] {
  return orderByWorkAttention(assignments, (row) =>
    rankWorkAttention({
      status: row.taskId ? statusByTaskId[row.taskId] : undefined,
      attentionKind: row.taskId ? attentionKindByTaskId?.[row.taskId] : undefined,
      activityAt: row.createdAt,
    }),
  );
}

export function summarizeAgentActivity(args: {
  assignments: readonly AgentAssignment[];
  /** Live Bridge status by task id, for the tasks the assignments started. */
  statusByTaskId: Readonly<Record<string, BridgeTaskStatus | undefined>>;
  attentionKindByTaskId?: Readonly<Record<string, BridgeAttentionKind | undefined>>;
}): AgentActivitySummary {
  let running = 0;
  let waiting = 0;
  let couldntStart = 0;
  let lastUsedAt: string | null = null;

  for (const assignment of args.assignments) {
    if (!lastUsedAt || assignment.createdAt > lastUsedAt) {
      lastUsedAt = assignment.createdAt;
    }
    if (assignment.state === "failed") {
      couldntStart += 1;
      continue;
    }
    const status = assignment.taskId ? args.statusByTaskId[assignment.taskId] : undefined;
    const attentionKind = assignment.taskId ? args.attentionKindByTaskId?.[assignment.taskId] : undefined;
    const lane = classifyWorkQueueLane({ status, attentionKind });
    if (lane === "in-progress") running += 1;
    else if (lane === "action-required") waiting += 1;
  }

  return {
    total: args.assignments.length,
    running,
    needsYou: waiting,
    couldntStart,
    lastUsedAt,
  };
}

/** Activity filters use live task status for attention and running, otherwise the assignment start state. */
export const AGENT_ACTIVITY_FILTERS = ["all", "attention", "running", "started", "failed", "interrupted"] as const;
export type AgentActivityFilter = (typeof AGENT_ACTIVITY_FILTERS)[number];

export const AGENT_ACTIVITY_FILTER_LABELS: Readonly<Record<AgentActivityFilter, string>> = {
  get all() { return i18n.t("agents:agentActivity.all"); },
  get attention() { return i18n.t("agents:overview.attention"); },
  get running() { return i18n.t("agents:overview.running"); },
  get started() { return i18n.t("agents:agentActivity.started"); },
  get failed() { return i18n.t("agents:agentActivity.failed"); },
  get interrupted() { return i18n.t("agents:agentActivity.interrupted"); },
};

export function matchesAgentActivityFilter(state: AssignmentState, filter: AgentActivityFilter,
  status?: BridgeTaskStatus, attentionKind?: BridgeAttentionKind,
): boolean {
  if (filter === "attention" || filter === "running") {
    return state !== "failed" && classifyWorkQueueLane({ status, attentionKind }) ===
      (filter === "attention" ? "action-required" : "in-progress");
  }
  if (filter === "all") return true;
  if (filter === "started") return state === "started" || state === "preparing";
  return state === filter;
}
