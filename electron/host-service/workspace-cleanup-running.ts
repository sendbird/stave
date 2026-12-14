import type { SqliteStore } from "../persistence/sqlite-store";

/**
 * Reuse Bridge's persisted eligibility, including descendants in other workspaces.
 * The workspace's own agent runs are read apart (`workspace-cleanup-work.ts`),
 * which tells a run that is executing from one that waits for the user.
 */
export function workspaceRunningCleanupBlockers(
  store: Pick<SqliteStore, "listWorkspaceTasks" | "previewBridgeStop">,
  workspaceId: string,
): string[] {
  const tasks = store.listWorkspaceTasks({ workspaceId });
  const reasons = new Set<string>();
  for (let offset = 0; offset < tasks.length; offset += 500) {
    const preview = store.previewBridgeStop({
      targets: tasks.slice(offset, offset + 500).map(task => ({ workspaceId, taskId: task.id })),
    });
    if (preview.turns) reasons.add("runningTurn");
    if (preview.children) reasons.add("runningRun");
  }
  return [...reasons];
}
