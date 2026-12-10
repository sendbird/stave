import type { WorkspacePlanFileMove } from "../../electron/shared/workspace-plan-archive";

export type ArchiveWorkspacePlansResult =
  | { ok: true; archiveDirectory: string | null; moves: WorkspacePlanFileMove[] }
  | { ok: false; stderr: string };

export type RestoreWorkspacePlansResult =
  | { ok: true; restored: WorkspacePlanFileMove[]; skipped: WorkspacePlanFileMove[] }
  | { ok: false; stderr: string };

const UNAVAILABLE = "Plan archive is unavailable.";

export async function archiveWorkspacePlans(rootPath: string): Promise<ArchiveWorkspacePlansResult> {
  const archive = window.api?.fs?.archiveWorkspacePlans;
  if (!archive) return { ok: false, stderr: UNAVAILABLE };
  try {
    return await archive({ rootPath });
  } catch (error) {
    return { ok: false, stderr: String(error) };
  }
}

export async function restoreWorkspacePlans(
  rootPath: string,
  moves: WorkspacePlanFileMove[],
): Promise<RestoreWorkspacePlansResult> {
  const restore = window.api?.fs?.restoreWorkspacePlans;
  if (!restore) return { ok: false, stderr: UNAVAILABLE };
  try {
    return await restore({ rootPath, moves });
  } catch (error) {
    return { ok: false, stderr: String(error) };
  }
}
