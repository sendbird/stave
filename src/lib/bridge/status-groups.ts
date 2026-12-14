import { isActiveAgentRunState } from "@/lib/agent-runs/domain";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import type { BridgeTaskRow } from "./task-rows";
export const BRIDGE_STATUS_GROUPS = ["needsYou", "working", "review", "idle", "ended"] as const;
export type BridgeStatusGroup = typeof BRIDGE_STATUS_GROUPS[number];
export type BridgeGrouping = "default" | "repository" | "status";
export function bridgeStatusGroup(row: BridgeTaskRow, runs: Readonly<Record<string, AgentRunDetail>> = {}): BridgeStatusGroup {
  if (row.task.archivedAt) return "ended";
  if (row.rank.lane === "action-required") return "needsYou";
  if (row.activeTurnId || row.rank.lane === "in-progress") return "working";
  if (row.task.unread || row.rank.lane === "in-review") return "review";
  const latest = Object.values(runs).filter((detail) => detail.agentRun.workspaceId === row.workspaceId && detail.agentRun.leadTaskId === row.task.id)
    .sort((left, right) => right.agentRun.createdAt.localeCompare(left.agentRun.createdAt))[0];
  if (latest && !isActiveAgentRunState(latest.agentRun.state)) return "ended";
  return "idle";
}
export function groupBridgeTaskRows(rows: readonly BridgeTaskRow[], grouping: BridgeGrouping, runs: Readonly<Record<string, AgentRunDetail>> = {}) {
  if (grouping === "default") return [{ id: "default", title: null, rows }];
  if (grouping === "status") return BRIDGE_STATUS_GROUPS.map((id) => ({ id, title: id, rows: rows.filter((row) => bridgeStatusGroup(row, runs) === id) })).filter((group) => group.rows.length);
  const groups = new Map<string, { id: string; title: string; rows: BridgeTaskRow[] }>();
  for (const row of rows) {
    const group = groups.get(row.repositoryPath) ?? { id: row.repositoryPath, title: row.repositoryName, rows: [] };
    group.rows.push(row); groups.set(row.repositoryPath, group);
  }
  return [...groups.values()];
}
