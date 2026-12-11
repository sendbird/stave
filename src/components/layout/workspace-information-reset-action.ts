import type { WorkspacePlanFileMove } from "../../../electron/shared/workspace-plan-archive";
import type { WorkspaceInformationState } from "@/lib/workspace-information";
import {
  resetWorkspaceInformationState,
  restoreWorkspaceInformationReset,
  type WorkspaceInformationResetSection,
  type WorkspaceInformationResetSnapshot,
} from "@/lib/workspace-information-reset";
import type {
  ArchiveWorkspacePlansResult,
  RestoreWorkspacePlansResult,
} from "@/lib/workspace-plan-archive-client";
import type { WorkspaceResumeBriefDraft } from "@/lib/workspace-resume-brief";

/** Everything the reset touches outside this module; tests swap in fakes. */
export interface WorkspaceInformationResetDeps {
  getActiveWorkspaceId: () => string;
  updateWorkspaceInformation: (
    updater: (current: WorkspaceInformationState) => WorkspaceInformationState,
  ) => void;
  clearWorkspaceIntentCompliance: (workspaceId: string) => void;
  notifyWorkspacePlansChanged: () => void;
  archiveWorkspacePlans: (rootPath: string) => Promise<ArchiveWorkspacePlansResult>;
  restoreWorkspacePlans: (
    rootPath: string,
    moves: WorkspacePlanFileMove[],
  ) => Promise<RestoreWorkspacePlansResult>;
  loadDirectionDraft: (workspaceId: string) => Promise<WorkspaceResumeBriefDraft | null>;
  saveDirectionDraft: (
    workspaceId: string,
    draft: WorkspaceResumeBriefDraft | null,
  ) => Promise<void>;
  /** The stored draft changed outside the editor; the editor must reload it. */
  notifyDirectionDraftChanged: (workspaceId: string) => void;
}

export interface WorkspaceInformationResetOutcome {
  snapshot: WorkspaceInformationResetSnapshot;
  planMoves: WorkspacePlanFileMove[];
  directionDraft: WorkspaceResumeBriefDraft | null;
  planArchiveFailed: boolean;
  /** The stored shared-instructions draft could not be read or cleared, so it may reappear. */
  directionDraftClearFailed: boolean;
}

/**
 * The reset stopped before changing the panel state. `rollbackFailed` is true
 * when plan files or the draft could not be put back.
 */
export class WorkspaceInformationResetAbortedError extends Error {
  constructor(
    readonly reason: "workspaceChanged" | "failed",
    readonly rollbackFailed: boolean,
    options?: { cause?: unknown },
  ) {
    super(
      reason === "workspaceChanged"
        ? "The active workspace changed before the reset finished."
        : "The Information panel reset failed.",
      options,
    );
    this.name = "WorkspaceInformationResetAbortedError";
  }
}

function emptySnapshot(): WorkspaceInformationResetSnapshot {
  return { sections: [], previous: {}, removedAnchorIds: [], turnSummary: undefined };
}

async function archivePlans(deps: WorkspaceInformationResetDeps, workspacePath: string) {
  try {
    const result = await deps.archiveWorkspacePlans(workspacePath);
    return result.ok ? { moves: result.moves, failed: false } : { moves: [], failed: true };
  } catch {
    return { moves: [], failed: true };
  }
}

/** Puts archived plans and a cleared draft back; returns false when any part failed. */
async function rollBack(args: {
  deps: WorkspaceInformationResetDeps;
  workspaceId: string;
  workspacePath: string;
  planMoves: WorkspacePlanFileMove[];
  clearedDraft: WorkspaceResumeBriefDraft | null;
}): Promise<boolean> {
  const { deps, workspaceId, workspacePath, planMoves, clearedDraft } = args;
  let ok = true;
  if (planMoves.length > 0) {
    const result = await deps
      .restoreWorkspacePlans(workspacePath, planMoves)
      .catch(() => null);
    if (!result?.ok || result.skipped.length > 0) ok = false;
    deps.notifyWorkspacePlansChanged();
  }
  if (clearedDraft) {
    const saved = await deps.saveDirectionDraft(workspaceId, clearedDraft).then(
      () => true,
      () => false,
    );
    if (!saved) ok = false;
    deps.notifyDirectionDraftChanged(workspaceId);
  }
  return ok;
}

/**
 * Archives plan files, clears the shared-instructions draft and resets the
 * chosen sections of the active workspace's Information panel. A failed plan
 * archive or draft clear does not stop the state reset; both are reported in
 * the outcome. If the state cannot be reset, the files and draft are put back
 * and `WorkspaceInformationResetAbortedError` is thrown.
 */
export async function runWorkspaceInformationReset(args: {
  workspaceId: string;
  workspacePath: string;
  sections: WorkspaceInformationResetSection[];
  includePlans: boolean;
  deps: WorkspaceInformationResetDeps;
}): Promise<WorkspaceInformationResetOutcome> {
  const { workspaceId, workspacePath, sections, includePlans, deps } = args;

  const plans = includePlans
    ? await archivePlans(deps, workspacePath)
    : { moves: [] as WorkspacePlanFileMove[], failed: false };

  let directionDraft: WorkspaceResumeBriefDraft | null = null;
  let directionDraftClearFailed = false;
  // Set only once the stored draft is actually gone, so a rollback re-saves it.
  let clearedDraft: WorkspaceResumeBriefDraft | null = null;
  if (sections.includes("direction")) {
    // When the draft cannot be read, leave it in storage: clearing an unread
    // draft would make it unrecoverable by undo.
    const loaded = await deps.loadDirectionDraft(workspaceId).then(
      (draft) => ({ ok: true as const, draft }),
      () => ({ ok: false as const }),
    );
    if (!loaded.ok) {
      directionDraftClearFailed = true;
    } else if (loaded.draft) {
      directionDraft = loaded.draft;
      const cleared = await deps.saveDirectionDraft(workspaceId, null).then(
        () => true,
        () => false,
      );
      if (cleared) {
        clearedDraft = loaded.draft;
        deps.notifyDirectionDraftChanged(workspaceId);
      } else {
        directionDraftClearFailed = true;
      }
    }
  }

  const abort = async (reason: "workspaceChanged" | "failed", cause?: unknown) => {
    const rolledBack = await rollBack({
      deps,
      workspaceId,
      workspacePath,
      planMoves: plans.moves,
      clearedDraft,
    });
    return new WorkspaceInformationResetAbortedError(reason, !rolledBack, { cause });
  };

  // The store only edits the active workspace. If the user switched away while
  // the files were moving, put everything back instead of resetting the wrong one.
  if (deps.getActiveWorkspaceId() !== workspaceId) {
    throw await abort("workspaceChanged");
  }

  let snapshot = emptySnapshot();
  let anchorsCleared = false;
  if (sections.length > 0) {
    try {
      deps.updateWorkspaceInformation((current) => {
        const result = resetWorkspaceInformationState({ state: current, sections });
        snapshot = result.snapshot;
        anchorsCleared = result.anchorsCleared;
        return result.state;
      });
    } catch (error) {
      throw await abort("failed", error);
    }
  }
  if (anchorsCleared) {
    deps.clearWorkspaceIntentCompliance(workspaceId);
  }
  if (plans.moves.length > 0) {
    deps.notifyWorkspacePlansChanged();
  }

  return {
    snapshot,
    planMoves: plans.moves,
    directionDraft,
    planArchiveFailed: plans.failed,
    directionDraftClearFailed,
  };
}

/**
 * Restores what a reset removed, merged into the current state so edits made
 * since the reset survive. The state is only restored while the reset
 * workspace is still active; plan files and the draft are keyed by path and
 * workspace id, so they are restored either way.
 */
export async function undoWorkspaceInformationReset(args: {
  workspaceId: string;
  workspacePath: string;
  outcome: WorkspaceInformationResetOutcome;
  deps: WorkspaceInformationResetDeps;
}): Promise<{ skippedPlans: number; stateRestored: boolean; planRestoreFailed: boolean }> {
  const { workspaceId, workspacePath, outcome, deps } = args;

  const hasState = outcome.snapshot.sections.length > 0;
  const stateRestored = !hasState || deps.getActiveWorkspaceId() === workspaceId;
  if (hasState && stateRestored) {
    deps.updateWorkspaceInformation((current) =>
      restoreWorkspaceInformationReset({ current, snapshot: outcome.snapshot }),
    );
  }

  if (outcome.directionDraft) {
    // A draft started after the reset is newer than the captured one; keep it.
    const current = await deps.loadDirectionDraft(workspaceId).catch(() => undefined);
    if (current === null) {
      await deps.saveDirectionDraft(workspaceId, outcome.directionDraft).catch(() => {});
      deps.notifyDirectionDraftChanged(workspaceId);
    }
  }

  let skippedPlans = 0;
  let planRestoreFailed = false;
  if (outcome.planMoves.length > 0) {
    const result = await deps
      .restoreWorkspacePlans(workspacePath, outcome.planMoves)
      .catch((error: unknown) => ({ ok: false as const, stderr: String(error) }));
    if (result.ok) {
      skippedPlans = result.skipped.length;
    } else {
      planRestoreFailed = true;
    }
    deps.notifyWorkspacePlansChanged();
  }

  return { skippedPlans, stateRestored, planRestoreFailed };
}
