import { forgetWorkspacePins } from "@/store/workspace-sidebar-pins";
import { runWorkspaceCleanupAction } from "@/lib/workspace-cleanup-activity";
import { i18n } from "@/i18n/runtime";
import type { StoreApi } from "zustand";
import { workspaceCleanupBlocker } from "@/lib/workspace-cleanup";
import { loadWorkspaceShell } from "@/lib/db/workspaces.db";
import { stampWorkspaceActive } from "@/lib/bridge/workspace-activity";
import { workspaceFsAdapter } from "@/lib/fs";
import { normalizeComparablePath } from "@/lib/source-control-worktrees";
import {
  getWorkspaceSwitchMetricNow,
  recordWorkspaceSwitchPhase,
  registerWorkspaceSwitchMetric,
} from "@/lib/performance/workspace-switch-metrics";
import { WORKSPACE_APP_SURFACE } from "@/store/app-surface";
import type { AppState } from "@/store/app-store.types";
import type {
  HydrateWorkspaceMessagesInBackground,
  LoadTaskMessagesIntoSession,
  LoadWorkspaceShellStateFromPersistence,
  RefreshWorkspaceFilesInBackground,
  ReloadRefreshedWorkspaceTasks,
} from "@/store/app-store-workspace-action-types";
import { resolveEditorDiffMode } from "@/store/layout.utils";
import {
  areStringArraysEqual,
  captureCurrentRepositoryState,
  cloneRecentRepositoryState,
  isDefaultWorkspaceName,
  moveArrayItem,
  registerTaskWorkspaceOwnership,
  removeWorkspaceRuntimeCacheEntries,
  resolveRecentRepositoryPreferences,
  retainTaskWorkspaceOwnership,
  upsertRecentRepositoryState,
  type RecentRepositoryState,
} from "@/store/repository.utils";
import { archiveCheckout } from "@/store/workspace-archive-cleanup";
import {
  getCachedWorkspaceFiles,
  isWorkspaceTargetCurrent,
  rememberCachedWorkspaceFiles,
  removeCachedWorkspaceFiles,
  resolveWorkspacePathForId,
} from "@/store/workspace-file-cache";
import {
  listTaskIdsForWorkspaces,
  removeRecordEntries,
  removeTaskTurnRuntimeEntries,
} from "@/store/task-turn-runtime-cleanup";
import {
  saveActiveWorkspaceRuntimeCacheWithLensCleanup,
} from "@/store/workspace-runtime-state";
import {
  buildWorkspaceSessionState,
  persistWorkspaceSnapshot,
  starterWorkspaceId,
} from "@/store/workspace-session-state";
import {
  shouldPreferLoadedWorkspaceState,
  shouldReloadWorkspaceShellFromPersistence,
} from "@/store/workspace-shell-summary";
import {
  clearEndedTurnActivity,
  refreshStaleCachedWorkspace,
  resolveLatestCachedWorkspace,
} from "@/store/workspace-cache-freshness";

let workspaceSwitchMetricTokenCounter = 0;
let workspaceIdentityRequestTokenCounter = 0;
let activeWorkspaceIdentityRequestToken = 0;
let pendingWorkspaceHydration: { repositoryPath: string | null; promise: Promise<void> } | null = null;

export function runWorkspaceHydration(
  repositoryPath: string | null,
  hydrate: (repositoryPath: string | null) => Promise<void>,
) {
  const promise = hydrate(repositoryPath).finally(() => {
    if (pendingWorkspaceHydration?.promise === promise) pendingWorkspaceHydration = null;
  });
  pendingWorkspaceHydration = { repositoryPath, promise };
  return promise;
}

export function beginWorkspaceIdentityRequest() {
  workspaceIdentityRequestTokenCounter += 1;
  activeWorkspaceIdentityRequestToken = workspaceIdentityRequestTokenCounter;
  return activeWorkspaceIdentityRequestToken;
}

export function isCurrentWorkspaceIdentityRequest(token: number) {
  return token === activeWorkspaceIdentityRequestToken;
}

export function logWorkspaceSwitchMetric(args: {
  workspaceId: string;
  token?: number;
  phase: "active" | "files" | "messages";
  extra?: Record<string, unknown>;
}) {
  recordWorkspaceSwitchPhase(args);
}

type StoreSet = StoreApi<AppState>["setState"];
type StoreGet = StoreApi<AppState>["getState"];

export function createRefreshWorkspaceFilesInBackground(args: {
  set: StoreSet;
  get: StoreGet;
}): RefreshWorkspaceFilesInBackground {
  const { set, get } = args;
  const refreshWorkspaceFilesInBackground = (args: {
    workspaceId: string;
    workspacePath: string;
    switchMetricToken?: number;
  }) => {
    const stateBeforeRefresh = get();
    const activeWorkspacePath = resolveWorkspacePathForId({
      activeWorkspaceId: stateBeforeRefresh.activeWorkspaceId,
      workspacePathById: stateBeforeRefresh.workspacePathById,
      workspaceDefaultById: stateBeforeRefresh.workspaceDefaultById,
      repositoryPath: stateBeforeRefresh.repositoryPath,
    });
    if (
      stateBeforeRefresh.activeWorkspaceId !== args.workspaceId ||
      normalizeComparablePath(activeWorkspacePath) !==
        normalizeComparablePath(args.workspacePath) ||
      normalizeComparablePath(workspaceFsAdapter.getRootPath?.()) !==
        normalizeComparablePath(args.workspacePath)
    ) {
      return;
    }
    void workspaceFsAdapter
      .listFiles()
      .then((files) => {
        set((state) => {
          if (
            state.activeWorkspaceId !== args.workspaceId ||
            normalizeComparablePath(workspaceFsAdapter.getRootPath?.()) !==
              normalizeComparablePath(args.workspacePath)
          ) {
            return state;
          }
          const nextWorkspaceFileCacheByPath = rememberCachedWorkspaceFiles({
            workspaceFileCacheByPath: state.workspaceFileCacheByPath,
            workspacePath: args.workspacePath,
            files,
            retainPaths: [state.repositoryPath],
          });
          const activeWorkspacePath = resolveWorkspacePathForId({
            activeWorkspaceId: state.activeWorkspaceId,
            workspacePathById: state.workspacePathById,
            workspaceDefaultById: state.workspaceDefaultById,
            repositoryPath: state.repositoryPath,
          });
          const shouldUpdateActiveFiles =
            state.activeWorkspaceId === args.workspaceId &&
            activeWorkspacePath === args.workspacePath &&
            !areStringArraysEqual(state.repositoryFiles, files);
          if (
            !shouldUpdateActiveFiles &&
            nextWorkspaceFileCacheByPath === state.workspaceFileCacheByPath
          ) {
            return state;
          }
          return {
            workspaceFileCacheByPath: nextWorkspaceFileCacheByPath,
            ...(shouldUpdateActiveFiles ? { repositoryFiles: files } : {}),
          };
        });
        logWorkspaceSwitchMetric({
          workspaceId: args.workspaceId,
          token: args.switchMetricToken,
          phase: "files",
          extra: {
            fileCount: files.length,
          },
        });
      })
      .catch((error) => {
        console.warn("[workspace] failed to refresh workspace files", {
          workspaceId: args.workspaceId,
          workspacePath: args.workspacePath,
          error: String(error),
        });
      });
  };
  return refreshWorkspaceFilesInBackground;
}

type WorkspaceManagementActionKey =
  | "closeWorkspace"
  | "switchWorkspace"
  | "moveWorkspaceInRepositoryList"
  | "renameWorkspace";

type WorkspaceManagementActions = Pick<AppState, WorkspaceManagementActionKey>;

export function createWorkspaceManagementActions(args: {
  set: StoreSet;
  get: StoreGet;
  loadWorkspaceShellStateFromPersistence: LoadWorkspaceShellStateFromPersistence;
  loadTaskMessagesIntoSession: LoadTaskMessagesIntoSession;
  hydrateWorkspaceMessagesInBackground: HydrateWorkspaceMessagesInBackground;
  refreshWorkspaceFilesInBackground: RefreshWorkspaceFilesInBackground;
  reloadRefreshedWorkspaceTasks: ReloadRefreshedWorkspaceTasks;
}): WorkspaceManagementActions {
  const {
    set,
    get,
    loadWorkspaceShellStateFromPersistence,
    loadTaskMessagesIntoSession,
    hydrateWorkspaceMessagesInBackground,
    refreshWorkspaceFilesInBackground,
    reloadRefreshedWorkspaceTasks,
  } = args;

  return {
    closeWorkspace: async ({ workspaceId, confirmedArchive, onlyIfInactive = false, preserveLocalWork = false, keepWorktree = false, force = false }) => {
      const state = get();
      const assertConfirmedArchive = () => {
        if (!confirmedArchive) return;
        const current = get();
        const expected = confirmedArchive.checkout;
        const actual = archiveCheckout(current, workspaceId);
        if (current.repositoryPath !== confirmedArchive.repositoryPath ||
          !current.workspaces.some((item) => item.id === workspaceId) ||
          actual.path !== expected.path || actual.branch !== expected.branch || actual.linked !== expected.linked) {
          throw new Error("ownershipChanged");
        }
      };
      assertConfirmedArchive();
      const workspace = state.workspaces.find(
        (item) => item.id === workspaceId,
      );
      if (!workspace) return;
      const assertCleanupTarget = () => {
        if (!onlyIfInactive) return;
        const blocker = workspaceCleanupBlocker(
          get(), state.repositoryPath ?? "", workspaceId,
          state.workspacePathById[workspaceId] ?? "",
        );
        if (blocker) throw new Error(blocker);
      };
      assertCleanupTarget();
      const isProtectedDefault =
        state.workspaceDefaultById[workspaceId] ||
        workspaceId === starterWorkspaceId ||
        isDefaultWorkspaceName(workspace?.name);
      if (isProtectedDefault) {
        return;
      }
      const repositoryPath = state.repositoryPath;
      const workspacePath = state.workspacePathById[workspaceId];
      const cleanup = window.api?.workspaceCleanup;
      if (!cleanup || !repositoryPath) throw new Error("Workspace cleanup is unavailable"); // i18n-ignore: diagnostic
      await get().flushActiveWorkspaceSnapshot();
      assertConfirmedArchive();
      assertCleanupTarget();
      if (get().activeWorkspaceId === workspaceId) {
        const replacement = state.workspaces.find((item) => item.id !== workspaceId && state.workspaceDefaultById[item.id]);
        if (!replacement) return;
        await get().switchWorkspace({ workspaceId: replacement.id });
        if (get().activeWorkspaceId === workspaceId) throw new Error("currentWorkspace");
        // The host re-reads the saved registry, whose debounced save would
        // still name this workspace current and refuse the archive.
        await get().flushRepositoryRegistry();
        assertConfirmedArchive();
      }
      const result = await runWorkspaceCleanupAction(cleanup, {
        action: "archive", workspaceId, repositoryPath,
        ...(confirmedArchive ? { confirmedCheckout: confirmedArchive.checkout } : {}),
        ...(preserveLocalWork ? { preserveLocalWork: true, ...(keepWorktree ? { keepWorktree: true } : { saveChanges: true }) } : {}),
        ...(force ? { force: true } : {}),
      });
      if (!result.ok) throw new Error(result.reason ?? "Workspace archive was refused"); // i18n-ignore: diagnostic
      // Archived, but Git left files it could not delete in the worktree folder.
      const leftoverFiles = result.reason === "worktreeLeftoverFiles";
      // Pick the replacement active workspace, ignoring the one being archived.
      const nextWorkspace =
        state.workspaces.find(
          (item) =>
            item.id !== workspaceId && state.workspaceDefaultById[item.id],
        ) ?? state.workspaces.find((item) => item.id !== workspaceId);
      if (!nextWorkspace) {
        const workspaceState = buildWorkspaceSessionState({
          snapshot: null,
        });
        set((nextState) => {
          const nextBranchById = { ...nextState.workspaceBranchById };
          const nextPathById = { ...nextState.workspacePathById };
          const nextDefaultById = { ...nextState.workspaceDefaultById };
          delete nextBranchById[workspaceId];
          delete nextPathById[workspaceId];
          delete nextDefaultById[workspaceId];
          const nextWorkspaces = nextState.workspaces.filter(
            (item) => item.id !== workspaceId,
          );
          const nextRuntimeCacheById = removeWorkspaceRuntimeCacheEntries({
            workspaceRuntimeCacheById: nextState.workspaceRuntimeCacheById,
            workspaceIds: [workspaceId],
          });
          const nextTaskWorkspaceIdById = Object.fromEntries(
            Object.entries(nextState.taskWorkspaceIdById).filter(
              ([, ownerWorkspaceId]) => ownerWorkspaceId !== workspaceId,
            ),
          );
          const removedTaskIds = [
            ...new Set([
              ...listTaskIdsForWorkspaces({
                taskWorkspaceIdById: nextState.taskWorkspaceIdById,
                workspaceIds: [workspaceId],
              }),
              // No replacement workspace exists, so the closed workspace is
              // the active one and its tasks are the live session's tasks.
              ...nextState.tasks.map((task) => task.id),
            ]),
          ];
          const nextTurnVerificationByWorkspace = removeRecordEntries(
            nextState.turnVerificationByWorkspace,
            [workspaceId],
          );
          const nextTurnIntentComplianceByWorkspace = removeRecordEntries(
            nextState.turnIntentComplianceByWorkspace,
            [workspaceId],
          );
          const nextWorkspaceSettlementById = removeRecordEntries(
            nextState.workspaceSettlementById,
            [workspaceId],
          );
          return {
            ...forgetWorkspacePins(nextState.settings, new Set([workspaceId])),
            workspaces: nextWorkspaces,
            workspaceBranchById: nextBranchById,
            workspacePathById: nextPathById,
            workspaceDefaultById: nextDefaultById,
            activeWorkspaceId: "",
            recentRepositories: captureCurrentRepositoryState({
              recentRepositories: nextState.recentRepositories,
              repositoryPath: nextState.repositoryPath,
              repositoryName: nextState.repositoryName,
              defaultBranch: nextState.defaultBranch,
              workspaces: nextWorkspaces,
              activeWorkspaceId: "",
              workspaceBranchById: nextBranchById,
              workspacePathById: nextPathById,
              workspaceDefaultById: nextDefaultById,
              workspaceLastActiveAtById: nextState.workspaceLastActiveAtById,
              archivedWorkspacePathsToAdd: [workspacePath],
              linkedWorkspacePathsToRemove: [workspacePath],
            }),
            workspaceSnapshotVersion: 0,
            workspaceFileCacheByPath: removeCachedWorkspaceFiles({
              workspaceFileCacheByPath: nextState.workspaceFileCacheByPath,
              workspacePaths: [workspacePath],
            }),
            workspaceRuntimeCacheById: nextRuntimeCacheById,
            taskWorkspaceIdById: nextTaskWorkspaceIdById,
            // Shed the closed workspace's per-task turn runtime snapshots and
            // persisted verification entries; nothing else removes
            // them once the tasks are gone.
            ...removeTaskTurnRuntimeEntries({
              state: nextState,
              taskIds: removedTaskIds,
            }),
            ...(nextTurnVerificationByWorkspace
              ? {
                  turnVerificationByWorkspace: nextTurnVerificationByWorkspace,
                }
              : {}),
            ...(nextTurnIntentComplianceByWorkspace
              ? {
                  turnIntentComplianceByWorkspace:
                    nextTurnIntentComplianceByWorkspace,
                }
              : {}),
            ...(nextWorkspaceSettlementById
              ? { workspaceSettlementById: nextWorkspaceSettlementById }
              : {}),
            ...workspaceState,
            layout: {
              ...nextState.layout,
              terminalDocked: workspaceState.terminalDocked,
              editorDiffMode: resolveEditorDiffMode({
                editorTabs: workspaceState.editorTabs,
                activeEditorTabId: workspaceState.activeEditorTabId,
              }),
              editorMarkdownPreviewMode: false,
            },
          };
        });
        try {
          await get().flushRepositoryRegistry();
        } catch (error) {
          console.error(
            "[workspace-archive] flushProjectRegistry failed",
            { workspaceId },
            error,
          );
        }
        return { leftoverFiles };
      }
      // Archiving an inactive workspace must not disturb the current session.
      // Bulk cleanup also avoids the asynchronous switch, so its final guard
      // and removal run together without letting a new turn start between them.
      if (get().activeWorkspaceId === workspaceId) {
        await get().switchWorkspace({ workspaceId: nextWorkspace.id });
      }
      assertCleanupTarget();
      set((nextState) => {
        const nextBranchById = { ...nextState.workspaceBranchById };
        const nextPathById = { ...nextState.workspacePathById };
        const nextDefaultById = { ...nextState.workspaceDefaultById };
        delete nextBranchById[workspaceId];
        delete nextPathById[workspaceId];
        delete nextDefaultById[workspaceId];
        const nextWorkspaces = nextState.workspaces.filter(
          (item) => item.id !== workspaceId,
        );
        const nextRuntimeCacheById = removeWorkspaceRuntimeCacheEntries({
          workspaceRuntimeCacheById: nextState.workspaceRuntimeCacheById,
          workspaceIds: [workspaceId],
        });
        const nextTaskWorkspaceIdById = Object.fromEntries(
          Object.entries(nextState.taskWorkspaceIdById).filter(
            ([, ownerWorkspaceId]) => ownerWorkspaceId !== workspaceId,
          ),
        );
        const removedTaskIds = [
          ...new Set([
            ...listTaskIdsForWorkspaces({
              taskWorkspaceIdById: nextState.taskWorkspaceIdById,
              workspaceIds: [workspaceId],
            }),
            // Inactive workspace sessions are parked in the runtime cache.
            ...(
              nextState.workspaceRuntimeCacheById[workspaceId]?.tasks ?? []
            ).map((task) => task.id),
          ]),
        ];
        const nextTurnVerificationByWorkspace = removeRecordEntries(
          nextState.turnVerificationByWorkspace,
          [workspaceId],
        );
        const nextTurnIntentComplianceByWorkspace = removeRecordEntries(
          nextState.turnIntentComplianceByWorkspace,
          [workspaceId],
        );
        return {
          ...forgetWorkspacePins(nextState.settings, new Set([workspaceId])),
          workspaces: nextWorkspaces,
          workspaceBranchById: nextBranchById,
          workspacePathById: nextPathById,
          workspaceDefaultById: nextDefaultById,
          recentRepositories: captureCurrentRepositoryState({
            recentRepositories: nextState.recentRepositories,
            repositoryPath: nextState.repositoryPath,
            repositoryName: nextState.repositoryName,
            defaultBranch: nextState.defaultBranch,
            workspaces: nextWorkspaces,
            activeWorkspaceId: nextState.activeWorkspaceId,
            workspaceBranchById: nextBranchById,
            workspacePathById: nextPathById,
            workspaceDefaultById: nextDefaultById,
            workspaceLastActiveAtById: nextState.workspaceLastActiveAtById,
            archivedWorkspacePathsToAdd: [workspacePath],
            linkedWorkspacePathsToRemove: [workspacePath],
          }),
          workspaceFileCacheByPath: removeCachedWorkspaceFiles({
            workspaceFileCacheByPath: nextState.workspaceFileCacheByPath,
            workspacePaths: [workspacePath],
          }),
          workspaceRuntimeCacheById: nextRuntimeCacheById,
          taskWorkspaceIdById: nextTaskWorkspaceIdById,
          // Shed the closed workspace's per-task turn runtime snapshots and
          // persisted verification entries; nothing else removes
          // them once the tasks are gone.
          ...removeTaskTurnRuntimeEntries({
            state: nextState,
            taskIds: removedTaskIds,
          }),
          ...(nextTurnVerificationByWorkspace
            ? { turnVerificationByWorkspace: nextTurnVerificationByWorkspace }
            : {}),
          ...(nextTurnIntentComplianceByWorkspace
            ? {
                turnIntentComplianceByWorkspace:
                  nextTurnIntentComplianceByWorkspace,
              }
            : {}),
        };
      });
      try {
        await get().flushRepositoryRegistry();
      } catch (error) {
        console.error(
          "[workspace-archive] flushProjectRegistry failed",
          { workspaceId },
          error,
        );
      }
      return { leftoverFiles };
    },
    switchWorkspace: async ({ workspaceId, stayOnSurface }) => {
      stayOnSurface?.throwIfAborted();
      const repositoryPath = get().repositoryPath;
      const hydration = pendingWorkspaceHydration;
      if (!get().hasHydratedWorkspaces && hydration && (
        hydration.repositoryPath === repositoryPath || hydration.repositoryPath === null
      )) {
        // A workspace switch takes the same identity token as hydration.
        // Wait for this repository's inventory so the switch cannot discard it.
        await hydration.promise;
        stayOnSurface?.throwIfAborted();
        if (!get().hasHydratedWorkspaces || get().repositoryPath !== repositoryPath) return;
      }
      const current = get();
      if (workspaceId === current.activeWorkspaceId) {
        if (!stayOnSurface && current.activeAppSurface.kind !== "workspace") {
          set(() => ({
            activeAppSurface: WORKSPACE_APP_SURFACE,
          }));
        }
        return;
      }
      if (
        !current.workspaces.some((workspace) => workspace.id === workspaceId)
      ) {
        return;
      }

      const workspacePath =
        current.workspacePathById[workspaceId] ??
        (current.workspaceDefaultById[workspaceId]
          ? (current.repositoryPath ?? undefined)
          : undefined);
      if (!workspacePath) {
        return;
      }
      const workspaceIdentityRequestToken = beginWorkspaceIdentityRequest();
      const switchMetricToken = ++workspaceSwitchMetricTokenCounter;
      const switchStartedAt = getWorkspaceSwitchMetricNow();
      let flushResolvedAt: number | undefined;
      // Persist the outgoing workspace before its state is swapped out.
      // Snapshot writes are otherwise driven by a single app-level trailing
      // debounce that always targets whichever workspace is active when it
      // fires, so switching re-targets that timer and silently drops the
      // pending write. The in-memory runtime cache keeps the UI looking
      // correct for the rest of the session, which is why the loss only
      // surfaces after a restart (e.g. an archived task coming back alive).
      // `activateProject` already flushes for the same reason.
      const flushWorkspacePromise = get()
        .flushActiveWorkspaceSnapshot()
        .then(() => {
          flushResolvedAt = getWorkspaceSwitchMetricNow();
        });
      const cachedFiles = getCachedWorkspaceFiles({
        workspacePath,
        workspaceFileCacheByPath: current.workspaceFileCacheByPath,
      });
      const cachedWorkspaceState =
        current.workspaceRuntimeCacheById[workspaceId];
      const shouldLoadWorkspaceShellState =
        !cachedWorkspaceState ||
        shouldReloadWorkspaceShellFromPersistence({ cachedWorkspaceState });
      let shellResolvedAt = !shouldLoadWorkspaceShellState
        ? switchStartedAt
        : undefined;
      let setRootResolvedAt = switchStartedAt;
      const workspaceShellPromise = !shouldLoadWorkspaceShellState
        ? Promise.resolve(null)
        : loadWorkspaceShellStateFromPersistence({ workspaceId }).then(
            (result) => {
              shellResolvedAt = getWorkspaceSwitchMetricNow();
              return result;
            },
          );
      // A non-empty cache is reused without reading the shell; reset the tasks
      // in it that fell behind rows written while it was cached.
      const cacheRefreshPromise = !shouldLoadWorkspaceShellState
        ? refreshStaleCachedWorkspace({ workspaceId, cachedWorkspaceState })
        : Promise.resolve(null);
      const [, resolvedWorkspaceShellState, cacheRefresh] = await Promise.all([
        flushWorkspacePromise,
        workspaceShellPromise,
        cacheRefreshPromise,
      ]);
      stayOnSurface?.throwIfAborted();
      if (
        !isCurrentWorkspaceIdentityRequest(workspaceIdentityRequestToken) ||
        !isWorkspaceTargetCurrent({
          state: get(),
          workspaceId,
          workspacePath,
          repositoryPath: current.repositoryPath,
        })
      ) {
        return;
      }
      await Promise.resolve(
        workspaceFsAdapter.setRoot?.({
          rootPath: workspacePath,
          rootName: current.repositoryName ?? "project",
          files: cachedFiles,
        }),
      ).then(() => {
        setRootResolvedAt = getWorkspaceSwitchMetricNow();
      });
      stayOnSurface?.throwIfAborted();
      if (
        !isCurrentWorkspaceIdentityRequest(workspaceIdentityRequestToken) ||
        !isWorkspaceTargetCurrent({
          state: get(),
          workspaceId,
          workspacePath,
          repositoryPath: current.repositoryPath,
        })
      ) {
        return;
      }
      let workspaceState = buildWorkspaceSessionState({ snapshot: null });
      let appliedCacheRefresh = cacheRefresh;
      let preferLoadedWorkspaceState = false;
      set((state) => {
        if (
          !isCurrentWorkspaceIdentityRequest(workspaceIdentityRequestToken) ||
          !isWorkspaceTargetCurrent({
            state,
            workspaceId,
            workspacePath,
            repositoryPath: current.repositoryPath,
          })
        ) {
          return state;
        }
        // Background turns of this workspace kept writing to its cache while
        // the switch awaited; install that cache, not the copy read before.
        const latestCached = resolveLatestCachedWorkspace({
          readCache: cachedWorkspaceState,
          latestCache: state.workspaceRuntimeCacheById[workspaceId],
          refresh: cacheRefresh,
        });
        appliedCacheRefresh = latestCached.refresh;
        preferLoadedWorkspaceState = shouldPreferLoadedWorkspaceState({
          cachedWorkspaceState: latestCached.session,
          loadedWorkspaceShellState: resolvedWorkspaceShellState,
        });
        workspaceState =
          (preferLoadedWorkspaceState
            ? resolvedWorkspaceShellState?.workspaceState
            : (latestCached.session ??
              resolvedWorkspaceShellState?.workspaceState)) ??
          workspaceState;
        const workspaceIds = state.workspaces.map((workspace) => workspace.id);
        const nextRuntimeCacheById =
          saveActiveWorkspaceRuntimeCacheWithLensCleanup({
            state,
          });
        if (preferLoadedWorkspaceState) {
          delete nextRuntimeCacheById[workspaceId];
        }
        const endedTurns = preferLoadedWorkspaceState ? [] : (appliedCacheRefresh?.endedTurns ?? []);
        return {
          ...(endedTurns.length > 0
            ? {
                providerTurnActivityByTask: clearEndedTurnActivity({
                  activityByTask: state.providerTurnActivityByTask,
                  endedTurns,
                }),
              }
            : {}),
          workspaces: state.workspaces,
          activeWorkspaceId: workspaceId,
          workspaceLastActiveAtById: stampWorkspaceActive({
            current: state.workspaceLastActiveAtById,
            workspaceId,
          }),
          ...(stayOnSurface ? {} : { activeAppSurface: WORKSPACE_APP_SURFACE }),
          workspaceSnapshotVersion: 0,
          promptDraftPersistenceVersion: 0,
          taskMessagesLoadingByTask: {},
          workspaceRuntimeCacheById: nextRuntimeCacheById,
          taskWorkspaceIdById: registerTaskWorkspaceOwnership({
            taskWorkspaceIdById: retainTaskWorkspaceOwnership({
              taskWorkspaceIdById: state.taskWorkspaceIdById,
              workspaceIds,
            }),
            workspaceId,
            tasks: workspaceState.tasks,
          }),
          ...workspaceState,
          layout: {
            ...state.layout,
            terminalDocked: workspaceState.terminalDocked,
            editorDiffMode: resolveEditorDiffMode({
              editorTabs: workspaceState.editorTabs,
              activeEditorTabId: workspaceState.activeEditorTabId,
            }),
            editorMarkdownPreviewMode: false,
          },
          repositoryFiles: cachedFiles,
        };
      });
      if (get().activeWorkspaceId !== workspaceId) {
        return;
      }
      registerWorkspaceSwitchMetric({
        workspaceId,
        token: switchMetricToken,
        startedAt: switchStartedAt,
        cacheHit: Boolean(cachedWorkspaceState) && !preferLoadedWorkspaceState,
        ...(flushResolvedAt !== undefined ? { flushResolvedAt } : {}),
        ...(shellResolvedAt !== undefined ? { shellResolvedAt } : {}),
        setRootResolvedAt,
      });
      logWorkspaceSwitchMetric({
        workspaceId,
        token: switchMetricToken,
        phase: "active",
        extra: {
          taskCount: workspaceState.tasks.length,
          fileCount: cachedFiles.length,
        },
      });
      refreshWorkspaceFilesInBackground({
        workspaceId,
        workspacePath,
        switchMetricToken,
      });
      if (!preferLoadedWorkspaceState && appliedCacheRefresh) {
        reloadRefreshedWorkspaceTasks(workspaceId, appliedCacheRefresh);
      }
      if (resolvedWorkspaceShellState) {
        if (
          preferLoadedWorkspaceState &&
          resolvedWorkspaceShellState.activeTaskIdForLatestHydration
        ) {
          void loadTaskMessagesIntoSession({
            workspaceId,
            taskId: resolvedWorkspaceShellState.activeTaskIdForLatestHydration,
            mode: "latest",
          });
        }
        hydrateWorkspaceMessagesInBackground({
          workspaceId,
          taskIds: resolvedWorkspaceShellState.initialTaskIds,
          latestTurns: resolvedWorkspaceShellState.latestTurns,
          switchMetricToken,
        });
      }
    },
    moveWorkspaceInRepositoryList: ({ repositoryPath, workspaceId, direction }) => {
      const normalizedRepositoryPath = repositoryPath.trim();
      const normalizedWorkspaceId = workspaceId.trim();
      if (!normalizedRepositoryPath || !normalizedWorkspaceId) {
        return;
      }

      set((state) => {
        const indexDelta = direction === "up" ? -1 : 1;

        if (state.repositoryPath === normalizedRepositoryPath) {
          const fromIndex = state.workspaces.findIndex(
            (workspace) => workspace.id === normalizedWorkspaceId,
          );
          const nextWorkspaces = moveArrayItem(
            state.workspaces,
            fromIndex,
            fromIndex + indexDelta,
          );
          if (nextWorkspaces === state.workspaces) {
            return state;
          }

          return {
            workspaces: nextWorkspaces,
            recentRepositories: upsertRecentRepositoryState({
              repositories: state.recentRepositories,
              repository: {
                repositoryPath: normalizedRepositoryPath,
                repositoryName: state.repositoryName ?? "project",
                lastOpenedAt:
                  state.recentRepositories.find(
                    (repository) => repository.repositoryPath === normalizedRepositoryPath,
                  )?.lastOpenedAt ?? new Date().toISOString(),
                defaultBranch: state.defaultBranch,
                workspaces: nextWorkspaces,
                activeWorkspaceId: state.activeWorkspaceId,
                workspaceBranchById: state.workspaceBranchById,
                workspacePathById: state.workspacePathById,
                workspaceDefaultById: state.workspaceDefaultById,
                ...resolveRecentRepositoryPreferences({
                  repositoryPath: normalizedRepositoryPath,
                  recentRepositories: state.recentRepositories,
                }),
              },
            }),
          };
        }

        const repositoryIndex = state.recentRepositories.findIndex(
          (repository) => repository.repositoryPath === normalizedRepositoryPath,
        );
        const repository =
          repositoryIndex >= 0 ? state.recentRepositories[repositoryIndex] : null;
        if (!repository) {
          return state;
        }

        const fromIndex = repository.workspaces.findIndex(
          (workspace) => workspace.id === normalizedWorkspaceId,
        );
        const nextWorkspaces = moveArrayItem(
          repository.workspaces,
          fromIndex,
          fromIndex + indexDelta,
        );
        if (nextWorkspaces === repository.workspaces) {
          return state;
        }

        const nextRepository = {
          ...cloneRecentRepositoryState(repository),
          workspaces: nextWorkspaces,
        } satisfies RecentRepositoryState;

        return {
          recentRepositories: state.recentRepositories.map((item, index) =>
            index === repositoryIndex
              ? nextRepository
              : cloneRecentRepositoryState(item),
          ),
        };
      });
    },
    renameWorkspace: async ({ repositoryPath, workspaceId, name }) => {
      const normalizedWorkspaceId = workspaceId.trim();
      const normalizedName = name.trim();
      if (!normalizedWorkspaceId) {
        return { ok: false, message: i18n.t("workspace:appStoreWorkspaceManagementActions.workspaceIsRequired") };
      }
      if (!normalizedName) {
        return { ok: false, message: i18n.t("workspace:appStoreWorkspaceManagementActions.labelIsRequired") };
      }

      const stateBefore = get();
      const normalizedRepositoryPath =
        repositoryPath?.trim() || stateBefore.repositoryPath?.trim() || "";
      const targetRepository =
        normalizedRepositoryPath &&
        normalizedRepositoryPath !== stateBefore.repositoryPath
          ? (stateBefore.recentRepositories.find(
              (repository) => repository.repositoryPath === normalizedRepositoryPath,
            ) ?? null)
          : null;
      const targetWorkspace =
        stateBefore.workspaces.find(
          (workspace) => workspace.id === normalizedWorkspaceId,
        ) ??
        targetRepository?.workspaces.find(
          (workspace) => workspace.id === normalizedWorkspaceId,
        ) ??
        null;
      const isDefaultWorkspace =
        stateBefore.workspaceDefaultById[normalizedWorkspaceId] === true ||
        targetRepository?.workspaceDefaultById[normalizedWorkspaceId] === true;

      if (!targetWorkspace) {
        return { ok: false, message: i18n.t("workspace:appStoreWorkspaceManagementActions.workspaceNotFound") };
      }
      if (isDefaultWorkspace) {
        return {
          ok: false,
          message: i18n.t("workspace:appStoreWorkspaceManagementActions.defaultWorkspaceLabelsCannotBeChanged"),
        };
      }
      if (targetWorkspace.name === normalizedName) {
        return { ok: true };
      }

      set((state) => {
        const isCurrentRepository =
          !normalizedRepositoryPath || normalizedRepositoryPath === state.repositoryPath;
        const nextWorkspaces = isCurrentRepository
          ? state.workspaces.map((workspace) =>
              workspace.id === normalizedWorkspaceId
                ? { ...workspace, name: normalizedName }
                : workspace,
            )
          : state.workspaces;
        const currentRepositories = captureCurrentRepositoryState({
          recentRepositories: state.recentRepositories,
          repositoryPath: state.repositoryPath,
          repositoryName: state.repositoryName,
          defaultBranch: state.defaultBranch,
          workspaces: nextWorkspaces,
          activeWorkspaceId: state.activeWorkspaceId,
          workspaceBranchById: state.workspaceBranchById,
          workspacePathById: state.workspacePathById,
          workspaceDefaultById: state.workspaceDefaultById,
          workspaceLastActiveAtById: state.workspaceLastActiveAtById,
        });
        const nextRecentRepositories = currentRepositories.map((repository) => {
          if (repository.repositoryPath !== normalizedRepositoryPath) {
            return cloneRecentRepositoryState(repository);
          }
          return {
            ...cloneRecentRepositoryState(repository),
            workspaces: repository.workspaces.map((workspace) =>
              workspace.id === normalizedWorkspaceId
                ? { ...workspace, name: normalizedName }
                : workspace,
            ),
          };
        });

        return {
          workspaces: nextWorkspaces,
          recentRepositories: nextRecentRepositories,
        };
      });

      const shell = await loadWorkspaceShell({
        workspaceId: normalizedWorkspaceId,
      });
      if (shell) {
        await persistWorkspaceSnapshot({
          workspaceId: normalizedWorkspaceId,
          workspaceName: normalizedName,
          activeTaskId: shell.activeTaskId,
          tasks: shell.tasks,
          messagesByTask: {},
          promptDraftByTask: shell.promptDraftByTask,
          workspaceInformation: shell.workspaceInformation,
          editorTabs: shell.editorTabs ?? [],
          activeEditorTabId: shell.activeEditorTabId ?? null,
          terminalTabs: shell.terminalTabs ?? [],
          activeTerminalTabId: shell.activeTerminalTabId ?? null,
          terminalDocked: shell.terminalDocked ?? false,
          cliSessionTabs: shell.cliSessionTabs ?? [],
          activeCliSessionTabId: shell.activeCliSessionTabId ?? null,
          activeSurface: shell.activeSurface ?? {
            kind: "task",
            taskId: shell.activeTaskId,
          },
          openTaskTabIds: shell.openTaskTabIds,
          lensTabs: shell.lensTabs,
          mcpAppTabs: shell.mcpAppTabs,
          paneTabMeta: shell.paneTabMeta,
          dockLayout: shell.dockLayout,
          providerSessionByTask: shell.providerSessionByTask,
        });
      }
      await get().flushRepositoryRegistry();
      return { ok: true };
    },
  };
}
