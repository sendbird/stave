import type { SqliteStore } from "../persistence/sqlite-store";
import {
  TARS_USAGE_MAX_REPLIES, TARS_USAGE_MAX_TURNS, TARS_USAGE_MAX_WORKS, aggregateTarsUsage, type TarsUsageInput, type TarsUsageReport,
} from "../../src/lib/tars/usage";

interface UsagePorts {
  tars: Pick<SqliteStore["tars"], "snapshot">;
  usageStatistics: Pick<SqliteStore["usageStatistics"], "readTaskTurns"> & Partial<Pick<SqliteStore["usageStatistics"], "delegatedUsageTasks">>;
  tarsConversations: Pick<SqliteStore["tarsConversations"], "answeredTimes">;
}

/**
 * What Tars's work spent in the asked period, read on demand (`tars:get-usage`).
 * Only work that has a task can have turns; the most recently changed
 * `TARS_USAGE_MAX_WORKS` are read and the rest counted. Each work's turns are
 * those of its own task and recorded delegations during their execution windows.
 */
export function readTarsUsageReport(store: UsagePorts, period: TarsUsageInput, generatedAt: string): TarsUsageReport {
  const withTask = store.tars.snapshot().responsibilities.filter((row) => row.taskId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  const works = withTask.slice(0, TARS_USAGE_MAX_WORKS);
  const tasks: Parameters<UsagePorts["usageStatistics"]["readTaskTurns"]>[0]["tasks"][number][] = [];
  // Turns are workspace scoped. Delegation links name only the parent task.
  const roots = new Map<string, Set<string>>();
  for (const row of withTask) {
    const workspaces = roots.get(row.taskId!) ?? new Set<string>();
    workspaces.add(row.executionWorkspaceId ?? row.workspaceId);
    roots.set(row.taskId!, workspaces);
  }
  const identity = (workspaceId: string, taskId: string) => JSON.stringify([workspaceId, taskId]);
  const seen = new Set<string>();
  let incomplete = false;
  for (const row of works) {
    const workspaceId = row.executionWorkspaceId ?? row.workspaceId;
    const id = identity(workspaceId, row.taskId!);
    if (seen.has(id)) { incomplete = true; continue; }
    seen.add(id);
    tasks.push({ key: row.id, workspaceId, taskId: row.taskId! });
  }
  const includesHelpers = Boolean(store.usageStatistics.delegatedUsageTasks);
  if (includesHelpers) {
    // Breadth first. Root tasks retain priority over helpers within the row budget.
    let remaining = 500;
    for (const parent of tasks) {
      if ((roots.get(parent.taskId)?.size ?? 0) > 1) { incomplete = true; continue; }
      const children = store.usageStatistics.delegatedUsageTasks!(parent.taskId, period.thirtyDaysStart, period.until, remaining + 1);
      for (const child of children) {
        if (!remaining) { incomplete = true; break; }
        remaining--;
        const id = identity(child.workspaceId, child.taskId);
        if (seen.has(id) || roots.has(child.taskId)) { incomplete = true; continue; }
        seen.add(id);
        tasks.push({ key: parent.key, ...child, helper: true });
      }
      if (!remaining) { incomplete = true; break; }
    }
  }
  const { turns, truncated } = store.usageStatistics.readTaskTurns({
    tasks,
    from: period.thirtyDaysStart, until: period.until, limit: TARS_USAGE_MAX_TURNS,
  });
  let replies: string[] | null = null;
  // The reply count is a side note: a conversation that cannot be read is reported as unread, never as zero, and does not hide the work's usage.
  try { replies = store.tarsConversations.answeredTimes({ from: period.thirtyDaysStart, until: period.until, limit: TARS_USAGE_MAX_REPLIES }); }
  catch { /* Reported as unread. */ }
  return { includesHelpers, ...aggregateTarsUsage({ period, works, replies, truncated: truncated || incomplete, omittedWorks: withTask.length - works.length, generatedAt,
    turns: turns.map(({ key, ...turn }) => ({ responsibilityId: key, ...turn })) }) };
}
