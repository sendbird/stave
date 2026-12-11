/**
 * Lists the Markdown documents in a workspace's plan folders through the
 * renderer filesystem bridge. Shared by the Plans list and the Information
 * panel reset dialog, so the reset counts exactly the files the list shows.
 *
 * `listDirectory` follows symlinks and reports a linked file as a plain file,
 * so a symlinked plan is listed and counted here although the plan archive
 * (`electron/shared/workspace-plan-archive.ts`) skips it for safety.
 */
import { LEGACY_WORKSPACE_PLANS_DIRECTORY, WORKSPACE_PLANS_DIRECTORY } from "@/lib/plans";

export interface WorkspaceDocumentFilePaths {
  current: string[];
  legacy: string[];
}

export const EMPTY_FILE_PATHS: WorkspaceDocumentFilePaths = { current: [], legacy: [] };

/** The Markdown files in the workspace's document folders; throws when a folder could not be read. */
export async function listWorkspaceDocumentFilePaths(
  rootPath: string,
): Promise<WorkspaceDocumentFilePaths> {
  const listDirectory = window.api?.fs?.listDirectory;
  if (!listDirectory) {
    return EMPTY_FILE_PATHS;
  }

  const [currentResult, legacyResult] = await Promise.all([
    listDirectory({ rootPath, directoryPath: WORKSPACE_PLANS_DIRECTORY }),
    listDirectory({
      rootPath,
      directoryPath: LEGACY_WORKSPACE_PLANS_DIRECTORY,
    }),
  ]);
  const markdownPaths = (result: typeof currentResult) => {
    // An absent folder holds no plans; any other failed read is a failure, not
    // "no plans", including a folder the OS refused to list.
    if (!result?.ok || result.unreadable) {
      if (!result?.ok && result?.missing) return [];
      throw new Error(result?.stderr || "The plans folder could not be read.");
    }
    return result.entries
      .filter((entry) => entry.type === "file" && entry.path.endsWith(".md"))
      .map((entry) => entry.path);
  };

  return {
    current: markdownPaths(currentResult),
    legacy: markdownPaths(legacyResult),
  };
}
