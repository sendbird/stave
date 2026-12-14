export const OPEN_WORKSPACE_CLEANUP_EVENT = "stave:open-workspace-cleanup";
export const WORKSPACE_CLEANUP_CHANGED_EVENT = "stave:workspace-cleanup-changed";
export interface WorkspaceCleanupTarget {
  workspaceId?: string;
  repositoryPath?: string;
  mode?: "finished" | "automatic";
}

/** A direct click opens the center; callers can also supply a project or a workspace target. */
export function openWorkspaceCleanup(target?: unknown) {
  const options = target as WorkspaceCleanupTarget | null | undefined;
  const repositoryPath = typeof options?.repositoryPath === "string" ? options.repositoryPath : undefined;
  const workspaceId = typeof options?.workspaceId === "string" ? options.workspaceId : undefined;
  const mode = repositoryPath && (options?.mode === "finished" || options?.mode === "automatic") ? options.mode : undefined;
  window.dispatchEvent(new CustomEvent<WorkspaceCleanupTarget>(OPEN_WORKSPACE_CLEANUP_EVENT, {
    detail: { workspaceId, repositoryPath, mode },
  }));
}
export function notifyWorkspaceCleanupChanged() {
  window.dispatchEvent(new Event(WORKSPACE_CLEANUP_CHANGED_EVENT));
}
