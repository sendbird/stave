import { ensurePersistenceReady } from "./state";

// A suggestion is ephemeral and never authorizes an archive. Bind it to the
// exact workspace set seen by the calling turn, not future work on the task.
const suggestions = new Map<string, string>();

export async function taskWorkspaceSummary(taskId: string, suggest = false) {
  const store = await ensurePersistenceReady();
  const ids = store.delegatedAnswers.taskWorkspaces(taskId)
    .filter(row => !row.archived).map(row => row.workspaceId).sort();
  const key = JSON.stringify(ids);
  if (suggest && ids.length) {
    if (suggestions.size >= 500) suggestions.delete(suggestions.keys().next().value!);
    suggestions.set(taskId, key);
  }
  return { ids, suggested: suggestions.get(taskId) === key };
}
