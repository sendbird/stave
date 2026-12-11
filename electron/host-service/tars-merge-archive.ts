/**
 * Archives a work's execution workspace once its pull request merged.
 *
 * It acts only on the record the completion by merge saved on the work
 * (`src/lib/tars/merge-archive.ts`), so work that ended any other way is never
 * touched. Every try is the cleanup runtime's ordinary automatic archive: it
 * reads the workspace's blockers again with execution stopped, never forces
 * past one, deletes no branch and no workspace, and Restore brings the
 * checkout back. This module adds what only Tars knows: the workspace must be
 * the one Tars created for this work and nobody else's, and the setting must
 * be on.
 *
 * The record is saved before each archive is dispatched and after it settles,
 * so a host restart at any point archives at most once: an archive made just
 * before the restart is recognized by its time and only recorded. A refusal
 * that can pass by itself is tried again on `TARS_MERGE_ARCHIVE_RETRY_MS`;
 * then, or at once for any other refusal, the workspace is kept and the
 * work's card says why. The applied archive is saved as a cleanup record in
 * the conversation, which carries the existing Restore.
 */
import { tarsProfileIdOf } from "../../src/lib/tars/profile-id";
import type { TarsBatchRecord } from "../../src/lib/tars/batch";
import {
  TARS_MERGE_ARCHIVE_MAX_ATTEMPTS, TARS_MERGE_ARCHIVE_RETRY_MS, isTarsMergeArchiveTransient, tarsArchivesMergedWorkspaces, tarsMergeArchiveHolds,
  tarsMergeArchiveStands, type TarsMergeArchive,
} from "../../src/lib/tars/merge-archive";
import type { TarsResponsibility } from "../../src/lib/tars/types";
import type { WorkspaceCleanupRow } from "../../src/lib/workspace-cleanup-contract";
import type { SqliteStore } from "../persistence/sqlite-store";
import type { TarsConversationStore } from "../persistence/tars-conversation-store";
import type { TarsStore } from "../persistence/tars-store";
import type { createWorkspaceCleanupRuntime } from "./workspace-cleanup-runtime";

/** How often saved records are read; a record that is not due costs one snapshot read. */
const SWEEP_MS = 15_000;

export interface TarsMergeArchivePorts {
  responsibilities: () => Pick<TarsStore, "get" | "patch" | "snapshot">;
  conversations: () => Pick<TarsConversationStore, "getSettings" | "readBatchRecords" | "writeBatchRecord">;
  cleanup: Pick<ReturnType<typeof createWorkspaceCleanupRuntime>, "list" | "act">;
  /** Open tasks in the workspace that are neither the work's own task nor one its runs delegated to (`countOtherOpenTasks`). */
  otherOpenTasks: (workspaceId: string, taskId: string | null) => number;
  /** Workspaces that are archived now, so a note about a workspace the user archived since is withdrawn. */
  archivedWorkspaceIds: () => ReadonlySet<string>;
  now?: () => string;
  onError?: (error: unknown) => void;
}

/**
 * Unarchived tasks of a workspace other than `taskId` and the tasks delegated
 * from it at any depth. A delegated task's run names its parent task as its
 * origin, in whichever workspace the child lives.
 */
export function countOtherOpenTasks(store: Pick<SqliteStore, "listWorkspaceTasks" | "listRunAggregatesByOrigin">, workspaceId: string, taskId: string | null): number {
  const own = new Set<string>(taskId ? [taskId] : []);
  const queue = [...own];
  while (queue.length && own.size < 2_000) {
    const parent = queue.pop()!;
    for (const { run } of store.listRunAggregatesByOrigin({ originKind: "task", originId: parent, limit: 500 })) {
      const child = run.ownership.taskId;
      if (child && !own.has(child)) { own.add(child); queue.push(child); }
    }
  }
  return store.listWorkspaceTasks({ workspaceId }).filter((task) => !task.archivedAt && !own.has(task.id)).length;
}

/** The archiver over the host's own stores and cleanup runtime. */
export function createHostTarsMergeArchiver(store: () => SqliteStore, cleanup: TarsMergeArchivePorts["cleanup"]) {
  return createTarsMergeArchiver({
    responsibilities: () => store().tars, conversations: () => store().tarsConversations, cleanup,
    otherOpenTasks: (workspaceId, taskId) => countOtherOpenTasks(store(), workspaceId, taskId),
    archivedWorkspaceIds: () => new Set(store().listArchivedWorkspacesPersistence().map((record) => record.workspaceId)),
    onError: (error) => console.error("[tars] archiving a merged work's workspace failed", error),
  });
}

export function createTarsMergeArchiver(ports: TarsMergeArchivePorts) {
  const now = ports.now ?? (() => new Date().toISOString());
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<void> | null = null;
  let stopped = false;
  const settingOn = () => tarsArchivesMergedWorkspaces(ports.conversations().getSettings());

  /** Saves the record on the work as it is now; the watch and other writers move its revision, so a lost race reads again. */
  function save(id: string, next: (current: TarsMergeArchive) => TarsMergeArchive): TarsResponsibility | null {
    for (let attempt = 0; ; attempt++) {
      const current = ports.responsibilities().get(id);
      if (!current?.mergeArchive) return null;
      try { return ports.responsibilities().patch(id, current.revision, { mergeArchive: next(current.mergeArchive) }, now()); }
      catch (error) { if (attempt >= 2) throw error; }
    }
  }
  const settle = (id: string, state: "archived" | "kept" | "closed", reason: string | null, attempts?: number) =>
    save(id, (current) => ({ state, commit: current.commit, attempts: attempts ?? current.attempts, reason, updatedAt: now() }));

  /** A refusal that can pass by itself waits for its next try; any other, or the last try, keeps the workspace. */
  function refuse(row: TarsResponsibility, reason: string, attempts: number) {
    const tries = Math.min(attempts, TARS_MERGE_ARCHIVE_MAX_ATTEMPTS);
    if (!isTarsMergeArchiveTransient(reason) || tries >= TARS_MERGE_ARCHIVE_MAX_ATTEMPTS) return void settle(row.id, "kept", reason.slice(0, 500), tries);
    const at = now();
    const nextAt = new Date(Date.parse(at) + TARS_MERGE_ARCHIVE_RETRY_MS[tries - 1]!).toISOString();
    save(row.id, (current) => ({ state: "pending", commit: current.commit, attempts: tries, nextAt, reason: reason.slice(0, 500), updatedAt: at }));
  }

  const holdsOf = (row: TarsResponsibility) => tarsMergeArchiveHolds(row, ports.responsibilities().snapshot().responsibilities,
    ports.otherOpenTasks(row.executionWorkspaceId!, row.taskId));

  /** The conversation's record of the archive, with Restore. Written once: a record that exists may already be restored. */
  function record(row: TarsResponsibility, workspace: WorkspaceCleanupRow, reason: string | null) {
    const id = `merge-archive:${row.id}:${row.mergeArchive!.commit}`;
    if (ports.conversations().readBatchRecords(id).length) return;
    const receipt: TarsBatchRecord = { id, profileId: tarsProfileIdOf(row), origin: "mergeArchive", state: "applied", createdAt: now(),
      action: { kind: "cleanup", scope: { kind: "ids", ids: [row.id] }, deleteBranches: false, permanentlyDeleteArchived: false },
      items: [{ responsibilityId: row.id, revision: row.revision, workspaceId: workspace.id, name: row.title, repositoryPath: row.repositoryPath,
        bytes: workspace.bytes, reason, action: "archive", status: "applied" }] };
    ports.conversations().writeBatchRecord(receipt);
  }
  function finish(row: TarsResponsibility, workspace: WorkspaceCleanupRow, reason: string | null) {
    record(row, workspace, reason);
    settle(row.id, "archived", null);
  }

  async function attempt(row: TarsResponsibility) {
    const pending = row.mergeArchive!;
    if (!tarsMergeArchiveStands(row) || !settingOn()) return void settle(row.id, "closed", null);
    const at = now();
    if (pending.nextAt && Date.parse(pending.nextAt) > Date.parse(at)) return;
    const workspaceId = row.executionWorkspaceId!;
    const target = { id: workspaceId, repositoryPath: row.repositoryPath };
    const workspace = (await ports.cleanup.list(false, false, target)).rows.find((item) => item.id === workspaceId && item.repositoryPath === row.repositoryPath);
    // Nothing is left to archive: the workspace is gone, or only its branch remains.
    if (!workspace || workspace.branchOnly) return void settle(row.id, "closed", null);
    if (workspace.archived) {
      // An archive this record dispatched just before a restart is its own; any other is someone else's.
      const archivedAt = Date.parse(workspace.archivedAt ?? "");
      const own = pending.dispatchedAt !== undefined && Number.isFinite(archivedAt) && archivedAt >= Date.parse(pending.dispatchedAt);
      return own ? finish(row, workspace, null) : void settle(row.id, "closed", null);
    }
    // The merge is evidence about the published branch only; a checkout moved to another branch is not Tars's to judge.
    const moved = (current: WorkspaceCleanupRow) => current.branchOnly || current.branch !== row.publication?.branch;
    const refused = [...holdsOf(row), ...(moved(workspace) ? ["ownershipChanged"] : []), ...workspace.blockers];
    if (refused.length) return refuse(row, [...new Set(refused)].join(","), pending.attempts + 1);
    if (pending.attempts >= TARS_MERGE_ARCHIVE_MAX_ATTEMPTS) return void settle(row.id, "kept", pending.reason ?? "cleanupFailed");
    const dispatched = save(row.id, (current) => ({ ...current, state: "pending", attempts: current.attempts + 1, dispatchedAt: at, updatedAt: at }));
    if (!dispatched) return;
    // Checked again once the workspace's execution is stopped, with the row as the action just read it.
    const guard = async (current: WorkspaceCleanupRow) => {
      if (!settingOn()) return "settingOff";
      const latest = ports.responsibilities().get(row.id);
      if (!latest || !tarsMergeArchiveStands(latest) || latest.executionWorkspaceId !== workspaceId || moved(current)) return "ownershipChanged";
      const holds = holdsOf(latest);
      return holds.length ? holds.join(",") : null;
    };
    // Automatic and unattended: `force` is ignored, hidden changes refuse it, and ignored files that look like someone's own are kept.
    const result = await ports.cleanup.act({ action: "archive", workspaceId, repositoryPath: row.repositoryPath }, true, undefined, guard, true, true)
      .catch((error) => ({ ok: false, reason: error instanceof Error && error.message ? error.message : "cleanupFailed" }));
    if (result.ok) return finish(dispatched, workspace, result.reason ?? null);
    // Turned off while the archive waited, or archived by someone else first: nothing to say.
    if (result.reason === "settingOff" || result.reason === "notActiveWorkspace") return void settle(row.id, "closed", null);
    refuse(dispatched, result.reason ?? "cleanupFailed", dispatched.mergeArchive!.attempts);
  }

  async function sweep() {
    const rows = ports.responsibilities().snapshot().responsibilities.filter((row) => row.mergeArchive?.state === "pending" || row.mergeArchive?.state === "kept");
    if (!rows.length) return;
    let archived: ReadonlySet<string> | null = null;
    for (const row of rows) {
      if (stopped) break;
      try {
        if (row.mergeArchive!.state === "pending") {
          // A check that throws counts as a try, so an unreadable workspace cannot be retried without end.
          try { await attempt(row); }
          catch (error) { ports.onError?.(error); refuse(row, "checksUnavailable", row.mergeArchive!.attempts + 1); }
          continue;
        }
        // A kept workspace's note stands until the work moves on or the workspace is archived another way.
        archived ??= ports.archivedWorkspaceIds();
        if (!tarsMergeArchiveStands(row) || archived.has(row.executionWorkspaceId!)) settle(row.id, "closed", null);
      } catch (error) { ports.onError?.(error); }
    }
  }
  function tick(): Promise<void> {
    if (!running) running = sweep().catch((error) => ports.onError?.(error)).finally(() => { running = null; });
    return running;
  }
  return {
    tick,
    start() { if (timer) return; stopped = false; void tick(); timer = setInterval(() => { void tick(); }, SWEEP_MS); timer.unref?.(); },
    stop() { stopped = true; if (timer) clearInterval(timer); timer = null; },
  };
}
