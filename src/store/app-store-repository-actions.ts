import { forgetWorkspacePins } from "@/store/workspace-sidebar-pins";
import type { StoreApi } from "zustand";
import type { PersistedTurnSummary } from "@/lib/db/turns.db";
import { loadWorkspaceShellSummary } from "@/lib/db/workspaces.db";
import { stampWorkspaceActive } from "@/lib/bridge/workspace-activity";
import { workspaceFsAdapter } from "@/lib/fs";
import { WORKSPACE_APP_SURFACE } from "@/store/app-surface";
import type { AppState } from "@/store/app-store.types";
import type {
  HydrateWorkspaceMessagesInBackground,
  LoadTaskMessagesIntoSession,
  LoadWorkspaceShellStateFromPersistence,
  RefreshWorkspaceFilesInBackground,
} from "@/store/app-store-workspace-action-types";
import { resolveEditorDiffMode } from "@/store/layout.utils";
import {
  buildRepositoryDefaultWorkspaceId,
  captureCurrentRepositoryState,
  cloneRecentRepositoryState,
  moveArrayItem,
  registerTaskWorkspaceOwnership,
  removeWorkspaceRuntimeCacheEntries,
  resolveRepositoryNameFromPath,
  resolveRecentRepositoryPreferences,
  retainTaskWorkspaceOwnership,
  upsertRecentRepositoryState,
  type RecentRepositoryState,
} from "@/store/repository.utils";
import {
  rememberCachedWorkspaceFiles,
  removeCachedWorkspaceFiles,
  resolveInitialWorkspaceFiles,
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
  buildWorkspaceSessionStateFromShell,
  createEmptyWorkspaceState,
  createWorkspaceSnapshot,
  defaultWorkspaceName,
  persistWorkspaceSnapshot,
} from "@/store/workspace-session-state";
import { closeTerminalSessionsForWorkspaces } from "@/store/workspace-terminal-cleanup";
import { forgetWorkspaceDocumentActivity } from "@/store/workspace-documents-store";

type RepositoryActionKey =
  | "createRepository"
  | "openRepositoryFromPath"
  | "openRepository"
  | "removeRepositoryFromList"
  | "moveRepositoryInList";

type RepositoryActions = Pick<AppState, RepositoryActionKey>;
type StoreSet = StoreApi<AppState>["setState"];
type StoreGet = StoreApi<AppState>["getState"];

export function createRepositoryActions(args: {
  set: StoreSet;
  get: StoreGet;
  loadWorkspaceShellStateFromPersistence: LoadWorkspaceShellStateFromPersistence;
  loadTaskMessagesIntoSession: LoadTaskMessagesIntoSession;
  hydrateWorkspaceMessagesInBackground: HydrateWorkspaceMessagesInBackground;
  refreshWorkspaceFilesInBackground: RefreshWorkspaceFilesInBackground;
}): RepositoryActions {
  const {
    set,
    get,
    loadWorkspaceShellStateFromPersistence,
    loadTaskMessagesIntoSession,
    hydrateWorkspaceMessagesInBackground,
    refreshWorkspaceFilesInBackground,
  } = args;

  const activateRepository = async (args: {
    repositoryRootPath: string;
    repositoryName: string;
    files: string[];
    defaultBranch: string;
    stayOnSurface?: AbortSignal;
  }) => {
    await get().flushActiveWorkspaceSnapshot();
    args.stayOnSurface?.throwIfAborted();
    const stateBeforeSwitch = get();
    const rememberedRepositories = captureCurrentRepositoryState({
      recentRepositories: stateBeforeSwitch.recentRepositories,
      repositoryPath: stateBeforeSwitch.repositoryPath,
      repositoryName: stateBeforeSwitch.repositoryName,
      defaultBranch: stateBeforeSwitch.defaultBranch,
      workspaces: stateBeforeSwitch.workspaces,
      activeWorkspaceId: stateBeforeSwitch.activeWorkspaceId,
      workspaceBranchById: stateBeforeSwitch.workspaceBranchById,
      workspacePathById: stateBeforeSwitch.workspacePathById,
      workspaceDefaultById: stateBeforeSwitch.workspaceDefaultById,
      workspaceLastActiveAtById: stateBeforeSwitch.workspaceLastActiveAtById,
    });
    const existingRepository =
      rememberedRepositories.find(
        (repository) => repository.repositoryPath === args.repositoryRootPath,
      ) ?? null;
    const nextWorkspaceFileCacheByPath = rememberCachedWorkspaceFiles({
      workspaceFileCacheByPath: stateBeforeSwitch.workspaceFileCacheByPath,
      workspacePath: args.repositoryRootPath,
      files: args.files,
      // Re-activating the current repository keeps its active workspace.
      retainPaths: [
        resolveWorkspacePathForId({
          activeWorkspaceId: stateBeforeSwitch.activeWorkspaceId,
          workspacePathById: stateBeforeSwitch.workspacePathById,
          workspaceDefaultById: stateBeforeSwitch.workspaceDefaultById,
          repositoryPath: stateBeforeSwitch.repositoryPath,
        }),
      ],
    });

    if (stateBeforeSwitch.repositoryPath === args.repositoryRootPath) {
      set((state) => {
        const workspaceLastActiveAtById = stampWorkspaceActive({
          current: state.workspaceLastActiveAtById,
          workspaceId: state.activeWorkspaceId,
        });
        const activeWorkspaceLastActiveAt =
          workspaceLastActiveAtById[state.activeWorkspaceId];
        return {
          workspaceLastActiveAtById,
          recentRepositories: upsertRecentRepositoryState({
            repositories: rememberedRepositories,
            repository: {
              ...(existingRepository ?? {
                repositoryPath: args.repositoryRootPath,
                repositoryName: args.repositoryName,
                lastOpenedAt: new Date().toISOString(),
                defaultBranch: args.defaultBranch,
                workspaces: state.workspaces,
                activeWorkspaceId: state.activeWorkspaceId,
                workspaceBranchById: state.workspaceBranchById,
                workspacePathById: state.workspacePathById,
                workspaceDefaultById: state.workspaceDefaultById,
                ...resolveRecentRepositoryPreferences({
                  repositoryPath: args.repositoryRootPath,
                  recentRepositories: rememberedRepositories,
                }),
              }),
              ...(activeWorkspaceLastActiveAt
                ? {
                    workspaceLastActiveAtById: {
                      ...(existingRepository?.workspaceLastActiveAtById ?? {}),
                      [state.activeWorkspaceId]: activeWorkspaceLastActiveAt,
                    },
                  }
                : {}),
              repositoryName: args.repositoryName,
              defaultBranch: args.defaultBranch,
              lastOpenedAt: new Date().toISOString(),
            },
          }),
          defaultBranch: args.defaultBranch,
          repositoryName: args.repositoryName,
          repositoryFiles: args.files.length > 0 ? args.files : state.repositoryFiles,
          workspaceFileCacheByPath: nextWorkspaceFileCacheByPath,
          workspaceRuntimeCacheById:
            saveActiveWorkspaceRuntimeCacheWithLensCleanup({ state }),
        };
      });
      return;
    }

    await workspaceFsAdapter.setRoot?.({
      rootPath: args.repositoryRootPath,
      rootName: args.repositoryName,
      files: args.files,
    });

    if (args.stayOnSurface?.aborted) {
      // Cancellation can also race the asynchronous root switch itself.
      const current = get();
      const path = resolveWorkspacePathForId({
        activeWorkspaceId: current.activeWorkspaceId, workspacePathById: current.workspacePathById,
        workspaceDefaultById: current.workspaceDefaultById, repositoryPath: current.repositoryPath,
      });
      if (path && workspaceFsAdapter.getRootPath() === args.repositoryRootPath && current.repositoryPath === stateBeforeSwitch.repositoryPath) {
        await workspaceFsAdapter.setRoot({ rootPath: path, rootName: current.repositoryName ?? resolveRepositoryNameFromPath({ repositoryPath: path }),
          files: resolveInitialWorkspaceFiles({ workspacePath: path, activeRepositoryPath: current.repositoryPath,
            activeRepositoryFiles: current.repositoryFiles, workspaceFileCacheByPath: current.workspaceFileCacheByPath }) });
      }
      args.stayOnSurface.throwIfAborted();
    }
    if (existingRepository) {
      const nextRepository = {
        ...cloneRecentRepositoryState(existingRepository),
        repositoryName: args.repositoryName,
        defaultBranch: args.defaultBranch,
        lastOpenedAt: new Date().toISOString(),
      };
      const nextRepositoryWorkspaceIds = nextRepository.workspaces.map(
        (workspace) => workspace.id,
      );
      set((state) => {
        // Saved here, not before `setRoot`: turns in the outgoing workspace
        // and cached ones kept running while the root was switched.
        const savedWorkspaceRuntimeCacheById =
          saveActiveWorkspaceRuntimeCacheWithLensCleanup({ state });
        const initialWorkspaceState =
          (nextRepository.activeWorkspaceId
            ? savedWorkspaceRuntimeCacheById[nextRepository.activeWorkspaceId]
            : undefined) ?? buildWorkspaceSessionState({ snapshot: null });
        const workspaceLastActiveAtById = stampWorkspaceActive({
          current: state.workspaceLastActiveAtById,
          workspaceId: nextRepository.activeWorkspaceId,
        });
        const activeWorkspaceLastActiveAt =
          workspaceLastActiveAtById[nextRepository.activeWorkspaceId];
        const stampedNextRepository = {
          ...nextRepository,
          ...(activeWorkspaceLastActiveAt
            ? {
                workspaceLastActiveAtById: {
                  ...(nextRepository.workspaceLastActiveAtById ?? {}),
                  [nextRepository.activeWorkspaceId]: activeWorkspaceLastActiveAt,
                },
              }
            : {}),
        };
        return {
          hasHydratedWorkspaces: false,
          workspaceSnapshotVersion: 0,
          promptDraftPersistenceVersion: 0,
          taskMessagesLoadingByTask: {},
          workspaces: nextRepository.workspaces,
          activeWorkspaceId: nextRepository.activeWorkspaceId,
          // Opening a repository lands the user in this workspace without going
          // through switchWorkspace, so stamp it here too or the workspace people
          // actually use would look dormant to Bridge.
          workspaceLastActiveAtById,
          ...(args.stayOnSurface ? {} : { activeAppSurface: WORKSPACE_APP_SURFACE }),
          repositoryPath: args.repositoryRootPath,
          recentRepositories: upsertRecentRepositoryState({
            repositories: rememberedRepositories,
            repository: stampedNextRepository,
          }),
          defaultBranch: nextRepository.defaultBranch,
          workspaceBranchById: nextRepository.workspaceBranchById,
          workspacePathById: nextRepository.workspacePathById,
          workspaceDefaultById: nextRepository.workspaceDefaultById,
          repositoryName: args.repositoryName,
          repositoryFiles: args.files,
          workspaceFileCacheByPath: nextWorkspaceFileCacheByPath,
          workspaceRuntimeCacheById: savedWorkspaceRuntimeCacheById,
          taskWorkspaceIdById: registerTaskWorkspaceOwnership({
            taskWorkspaceIdById: retainTaskWorkspaceOwnership({
              taskWorkspaceIdById: stateBeforeSwitch.taskWorkspaceIdById,
              workspaceIds: nextRepositoryWorkspaceIds,
            }),
            workspaceId: nextRepository.activeWorkspaceId,
            tasks: initialWorkspaceState.tasks,
          }),
          ...initialWorkspaceState,
          layout: {
            ...stateBeforeSwitch.layout,
            terminalDocked: initialWorkspaceState.terminalDocked,
            editorDiffMode: resolveEditorDiffMode({
              editorTabs: initialWorkspaceState.editorTabs,
              activeEditorTabId: initialWorkspaceState.activeEditorTabId,
            }),
            editorMarkdownPreviewMode: false,
          },
        };
      });
      await get().hydrateWorkspaces();
      return;
    }

    const defaultWorkspaceId = buildRepositoryDefaultWorkspaceId({
      repositoryPath: args.repositoryRootPath,
    });
    const now = new Date().toISOString();

    // Check if this workspace already has persisted data before overwriting.
    // When localStorage is cleared (e.g. dev-mode port change or origin switch),
    // the repository won't appear in recentRepositories even though the DB still holds
    // its tasks and messages.  Loading the existing snapshot prevents data loss.
    const existingShellSummary = await loadWorkspaceShellSummary({
      workspaceId: defaultWorkspaceId,
    });

    let workspaceState: ReturnType<typeof buildWorkspaceSessionStateFromShell>;
    let deferredWorkspaceMessageHydration: {
      workspaceId: string;
      activeTaskIdForLatestHydration: string | null;
      taskIds: string[];
      latestTurns: PersistedTurnSummary[];
    } | null = null;
    if (existingShellSummary) {
      const loadedWorkspaceShellState =
        await loadWorkspaceShellStateFromPersistence({
          workspaceId: defaultWorkspaceId,
        });
      workspaceState = loadedWorkspaceShellState.workspaceState;
      deferredWorkspaceMessageHydration = {
        workspaceId: defaultWorkspaceId,
        activeTaskIdForLatestHydration:
          loadedWorkspaceShellState.activeTaskIdForLatestHydration,
        taskIds: loadedWorkspaceShellState.initialTaskIds,
        latestTurns: loadedWorkspaceShellState.latestTurns,
      };
    } else {
      const empty = createEmptyWorkspaceState();
      await persistWorkspaceSnapshot({
        workspaceId: defaultWorkspaceId,
        workspaceName: defaultWorkspaceName,
        activeTaskId: empty.activeTaskId,
        tasks: empty.tasks,
        messagesByTask: empty.messagesByTask,
        promptDraftByTask: empty.promptDraftByTask,
        editorTabs: empty.editorTabs,
        activeEditorTabId: empty.activeEditorTabId,
        terminalTabs: empty.terminalTabs,
        activeTerminalTabId: empty.activeTerminalTabId,
        terminalDocked: empty.terminalDocked,
        cliSessionTabs: empty.cliSessionTabs,
        activeCliSessionTabId: empty.activeCliSessionTabId,
        activeSurface: empty.activeSurface,
        providerSessionByTask: empty.providerSessionByTask,
      });
      workspaceState = buildWorkspaceSessionState({
        snapshot: createWorkspaceSnapshot({
          activeTaskId: empty.activeTaskId,
          tasks: empty.tasks,
          messagesByTask: empty.messagesByTask,
          promptDraftByTask: empty.promptDraftByTask,
          editorTabs: empty.editorTabs,
          activeEditorTabId: empty.activeEditorTabId,
          terminalTabs: empty.terminalTabs,
          activeTerminalTabId: empty.activeTerminalTabId,
          terminalDocked: empty.terminalDocked,
          cliSessionTabs: empty.cliSessionTabs,
          activeCliSessionTabId: empty.activeCliSessionTabId,
          activeSurface: empty.activeSurface,
          providerSessionByTask: empty.providerSessionByTask,
        }),
      });
    }
    const nextRepository = {
      repositoryPath: args.repositoryRootPath,
      repositoryName: args.repositoryName,
      lastOpenedAt: now,
      defaultBranch: args.defaultBranch,
      workspaces: [
        {
          id: defaultWorkspaceId,
          name: defaultWorkspaceName,
          updatedAt: now,
        },
      ],
      activeWorkspaceId: defaultWorkspaceId,
      workspaceBranchById: { [defaultWorkspaceId]: args.defaultBranch },
      workspacePathById: { [defaultWorkspaceId]: args.repositoryRootPath },
      workspaceDefaultById: { [defaultWorkspaceId]: true },
      repositoryBasePrompt: "",
      kickoffBranchNamingRule: "",
      newWorkspaceInitCommand: "",
      newWorkspaceUseRootNodeModulesSymlink: false,
    } satisfies RecentRepositoryState;
    const nextRepositoryWorkspaceIds = nextRepository.workspaces.map(
      (workspace) => workspace.id,
    );

    args.stayOnSurface?.throwIfAborted();
    set((state) => {
      const workspaceLastActiveAtById = stampWorkspaceActive({
        current: state.workspaceLastActiveAtById,
        workspaceId: nextRepository.activeWorkspaceId,
      });
      const activeWorkspaceLastActiveAt =
        workspaceLastActiveAtById[nextRepository.activeWorkspaceId];
      const stampedNextRepository = {
        ...nextRepository,
        ...(activeWorkspaceLastActiveAt
          ? {
              workspaceLastActiveAtById: {
                [nextRepository.activeWorkspaceId]: activeWorkspaceLastActiveAt,
              },
            }
          : {}),
      };
      return {
        hasHydratedWorkspaces: true,
        workspaceSnapshotVersion: 0,
        workspaces: nextRepository.workspaces,
        activeWorkspaceId: nextRepository.activeWorkspaceId,
        workspaceLastActiveAtById,
        ...(args.stayOnSurface ? {} : { activeAppSurface: WORKSPACE_APP_SURFACE }),
        repositoryPath: args.repositoryRootPath,
        recentRepositories: upsertRecentRepositoryState({
          repositories: rememberedRepositories,
          repository: stampedNextRepository,
        }),
        defaultBranch: args.defaultBranch,
        workspaceBranchById: nextRepository.workspaceBranchById,
        workspacePathById: nextRepository.workspacePathById,
        workspaceDefaultById: nextRepository.workspaceDefaultById,
        ...workspaceState,
        layout: {
          ...get().layout,
          terminalDocked: workspaceState.terminalDocked,
          editorDiffMode: resolveEditorDiffMode({
            editorTabs: workspaceState.editorTabs,
            activeEditorTabId: workspaceState.activeEditorTabId,
          }),
          editorMarkdownPreviewMode: false,
        },
        repositoryName: args.repositoryName,
        repositoryFiles: args.files,
        workspaceFileCacheByPath: nextWorkspaceFileCacheByPath,
        // Saved here, not before the persistence reads above: outgoing and
        // cached turns kept running meanwhile.
        workspaceRuntimeCacheById:
          saveActiveWorkspaceRuntimeCacheWithLensCleanup({ state }),
        taskWorkspaceIdById: registerTaskWorkspaceOwnership({
          taskWorkspaceIdById: retainTaskWorkspaceOwnership({
            taskWorkspaceIdById: stateBeforeSwitch.taskWorkspaceIdById,
            workspaceIds: nextRepositoryWorkspaceIds,
          }),
          workspaceId: nextRepository.activeWorkspaceId,
          tasks: workspaceState.tasks,
        }),
      };
    });
    if (deferredWorkspaceMessageHydration?.activeTaskIdForLatestHydration) {
      void loadTaskMessagesIntoSession({
        workspaceId: defaultWorkspaceId,
        taskId:
          deferredWorkspaceMessageHydration.activeTaskIdForLatestHydration,
        mode: "latest",
      });
    }
    if (deferredWorkspaceMessageHydration) {
      hydrateWorkspaceMessagesInBackground(deferredWorkspaceMessageHydration);
    }
  };

  return {
    createRepository: async ({ name }) => {
      const root = await workspaceFsAdapter.pickRoot();
      if (!root || !root.rootPath) {
        return;
      }
      const repositoryRootPath = root.rootPath;

      const terminalRun = window.api?.terminal?.runCommand;
      let defaultBranch = "main";
      if (terminalRun) {
        const branchResult = await terminalRun({
          cwd: repositoryRootPath,
          command:
            "git symbolic-ref --short refs/remotes/origin/HEAD || git symbolic-ref --short HEAD || echo main",
        });
        const branchLine = (branchResult.stdout || "")
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line.length > 0);
        if (branchLine) {
          defaultBranch = branchLine.replace(/^origin\//, "");
        }
      }

      const repositoryName =
        name?.trim() ||
        root.rootName ||
        resolveRepositoryNameFromPath({ repositoryPath: repositoryRootPath });
      await activateRepository({
        repositoryRootPath,
        repositoryName,
        files: root.files,
        defaultBranch,
      });
    },
    openRepositoryFromPath: async ({ inputPath }) => {
      const resolvePath = window.api?.fs?.resolvePath;
      if (!resolvePath) {
        return { ok: false, stderr: "Filesystem bridge unavailable." };
      }
      const result = await resolvePath({ inputPath });
      if (!result.ok || !result.rootPath) {
        return { ok: false, stderr: result.stderr || "Invalid path." };
      }

      const repositoryRootPath = result.rootPath;
      const repositoryName =
        result.rootName ||
        resolveRepositoryNameFromPath({ repositoryPath: repositoryRootPath });

      const terminalRun = window.api?.terminal?.runCommand;
      let defaultBranch = "main";
      if (terminalRun) {
        const branchResult = await terminalRun({
          cwd: repositoryRootPath,
          command:
            "git symbolic-ref --short refs/remotes/origin/HEAD || git symbolic-ref --short HEAD || echo main",
        });
        const branchLine = (branchResult.stdout || "")
          .split("\n")
          .map((line: string) => line.trim())
          .find((line: string) => line.length > 0);
        if (branchLine) {
          defaultBranch = branchLine.replace(/^origin\//, "");
        }
      }

      await activateRepository({
        repositoryRootPath,
        repositoryName,
        files: result.files ?? [],
        defaultBranch,
      });
      return { ok: true };
    },
    openRepository: async ({ repositoryPath, stayOnSurface }) => {
      stayOnSurface?.throwIfAborted();
      const normalizedRepositoryPath = repositoryPath.trim();
      if (!normalizedRepositoryPath) {
        return;
      }

      const state = get();
      const rememberedRepository = state.recentRepositories.find(
        (repository) => repository.repositoryPath === normalizedRepositoryPath,
      );
      const repositoryName =
        rememberedRepository?.repositoryName ||
        resolveRepositoryNameFromPath({ repositoryPath: normalizedRepositoryPath });
      const files = resolveInitialWorkspaceFiles({
        workspacePath: normalizedRepositoryPath,
        activeRepositoryPath: state.repositoryPath,
        activeRepositoryFiles:
          rememberedRepository?.repositoryPath === state.repositoryPath
            ? state.repositoryFiles
            : [],
        workspaceFileCacheByPath: state.workspaceFileCacheByPath,
      });

      // Cancellable overlay navigation must finish saving the outgoing
      // workspace before touching the root. activateRepository sets it then.
      if (!stayOnSurface) await workspaceFsAdapter.setRoot?.({
        rootPath: normalizedRepositoryPath,
        rootName: repositoryName,
        files,
      });

      stayOnSurface?.throwIfAborted();
      await activateRepository({
        stayOnSurface,
        repositoryRootPath: normalizedRepositoryPath,
        repositoryName,
        files,
        defaultBranch:
          rememberedRepository?.defaultBranch || state.defaultBranch || "main",
      });

      const nextState = get();
      const nextWorkspacePath = resolveWorkspacePathForId({
        activeWorkspaceId: nextState.activeWorkspaceId,
        workspacePathById: nextState.workspacePathById,
        workspaceDefaultById: nextState.workspaceDefaultById,
        repositoryPath: nextState.repositoryPath,
      });
      if (nextState.activeWorkspaceId && nextWorkspacePath) {
        const nextCachedFiles = resolveInitialWorkspaceFiles({
          workspacePath: nextWorkspacePath,
          activeRepositoryPath: nextState.repositoryPath,
          activeRepositoryFiles: nextState.repositoryFiles,
          workspaceFileCacheByPath: nextState.workspaceFileCacheByPath,
        });
        void Promise.resolve(
          workspaceFsAdapter.setRoot?.({
            rootPath: nextWorkspacePath,
            rootName: nextState.repositoryName ?? repositoryName,
            files: nextCachedFiles,
          }),
        ).then(() => {
          refreshWorkspaceFilesInBackground({
            workspaceId: nextState.activeWorkspaceId,
            workspacePath: nextWorkspacePath,
          });
        });
      }
    },
    removeRepositoryFromList: async ({ repositoryPath }) => {
      const normalizedRepositoryPath = repositoryPath.trim();
      if (!normalizedRepositoryPath) {
        return;
      }

      const stateBefore = get();
      const isCurrentRepository =
        stateBefore.repositoryPath === normalizedRepositoryPath;
      if (isCurrentRepository) {
        await get().flushActiveWorkspaceSnapshot();
      }

      const currentState = get();
      const matchingRepositoryForCleanup = currentState.recentRepositories.find(
        (repository) => repository.repositoryPath === normalizedRepositoryPath,
      );
      const workspaceIdsForCleanup = [
        ...(matchingRepositoryForCleanup?.workspaces.map(
          (workspace) => workspace.id,
        ) ?? []),
        ...(isCurrentRepository
          ? currentState.workspaces.map((workspace) => workspace.id)
          : []),
      ];
      await closeTerminalSessionsForWorkspaces(workspaceIdsForCleanup);
      await get().purgeWorkspaceNotifications({
        workspaceIds: workspaceIdsForCleanup,
      });
      forgetWorkspaceDocumentActivity(workspaceIdsForCleanup);

      set((state) => {
        const matchingRepository = state.recentRepositories.find(
          (repository) => repository.repositoryPath === normalizedRepositoryPath,
        );
        const workspaceIds = new Set<string>([
          ...(matchingRepository?.workspaces.map((workspace) => workspace.id) ??
            []),
          ...(isCurrentRepository
            ? state.workspaces.map((workspace) => workspace.id)
            : []),
        ]);
        const nextRuntimeCacheById = removeWorkspaceRuntimeCacheEntries({
          workspaceRuntimeCacheById: state.workspaceRuntimeCacheById,
          workspaceIds: [...workspaceIds],
        });
        const nextWorkspaceFileCacheByPath = removeCachedWorkspaceFiles({
          workspaceFileCacheByPath: state.workspaceFileCacheByPath,
          workspacePaths: [
            normalizedRepositoryPath,
            ...Object.values(matchingRepository?.workspacePathById ?? {}),
            ...(isCurrentRepository ? Object.values(state.workspacePathById) : []),
          ],
        });
        const nextTaskWorkspaceIdById = Object.fromEntries(
          Object.entries(state.taskWorkspaceIdById).filter(
            ([, workspaceId]) => !workspaceIds.has(workspaceId),
          ),
        );
        const nextRecentRepositories = state.recentRepositories.filter(
          (repository) => repository.repositoryPath !== normalizedRepositoryPath,
        );
        // Tasks removed with the repository would otherwise strand their turn
        // runtime snapshots and persisted checkpoint/verification entries.
        const removedTaskIds = [
          ...new Set([
            ...listTaskIdsForWorkspaces({
              taskWorkspaceIdById: state.taskWorkspaceIdById,
              workspaceIds: [...workspaceIds],
            }),
            ...[...workspaceIds].flatMap((removedWorkspaceId) =>
              (
                state.workspaceRuntimeCacheById[removedWorkspaceId]?.tasks ?? []
              ).map((task) => task.id),
            ),
            ...(isCurrentRepository ? state.tasks.map((task) => task.id) : []),
          ]),
        ];
        const turnRuntimePatch = removeTaskTurnRuntimeEntries({
          state,
          taskIds: removedTaskIds,
        });
        const nextTurnVerificationByWorkspace = removeRecordEntries(
          state.turnVerificationByWorkspace,
          [...workspaceIds],
        );
        const turnVerificationPatch = nextTurnVerificationByWorkspace
          ? { turnVerificationByWorkspace: nextTurnVerificationByWorkspace }
          : {};

        const pinPatch = forgetWorkspacePins(state.settings, workspaceIds);
        if (!isCurrentRepository) {
          return {
            ...pinPatch,
            recentRepositories: nextRecentRepositories,
            workspaceRuntimeCacheById: nextRuntimeCacheById,
            workspaceFileCacheByPath: nextWorkspaceFileCacheByPath,
            taskWorkspaceIdById: nextTaskWorkspaceIdById,
            ...turnRuntimePatch,
            ...turnVerificationPatch,
          };
        }

        const emptyWorkspaceState = buildWorkspaceSessionState({
          snapshot: null,
        });
        return {
          ...pinPatch,
          ...turnRuntimePatch,
          ...turnVerificationPatch,
          hasHydratedWorkspaces: false,
          workspaceSnapshotVersion: 0,
          workspaces: [],
          activeWorkspaceId: "",
          repositoryPath: null,
          recentRepositories: nextRecentRepositories,
          defaultBranch: "main",
          workspaceBranchById: {},
          workspacePathById: {},
          workspaceDefaultById: {},
          repositoryName: null,
          repositoryFiles: [],
          workspaceFileCacheByPath: nextWorkspaceFileCacheByPath,
          workspaceRuntimeCacheById: nextRuntimeCacheById,
          taskWorkspaceIdById: nextTaskWorkspaceIdById,
          layout: {
            ...state.layout,
            sidebarOverlayVisible: false,
            terminalDocked: false,
          },
          ...emptyWorkspaceState,
        };
      });
    },
    moveRepositoryInList: ({ repositoryPath, direction }) => {
      const normalizedRepositoryPath = repositoryPath.trim();
      if (!normalizedRepositoryPath) {
        return;
      }

      set((state) => {
        const currentRepositories = captureCurrentRepositoryState({
          recentRepositories: state.recentRepositories,
          repositoryPath: state.repositoryPath,
          repositoryName: state.repositoryName,
          defaultBranch: state.defaultBranch,
          workspaces: state.workspaces,
          activeWorkspaceId: state.activeWorkspaceId,
          workspaceBranchById: state.workspaceBranchById,
          workspacePathById: state.workspacePathById,
          workspaceDefaultById: state.workspaceDefaultById,
          workspaceLastActiveAtById: state.workspaceLastActiveAtById,
        });
        const fromIndex = currentRepositories.findIndex(
          (repository) => repository.repositoryPath === normalizedRepositoryPath,
        );
        const toIndex = direction === "up" ? fromIndex - 1 : fromIndex + 1;
        const nextRepositories = moveArrayItem(currentRepositories, fromIndex, toIndex);
        return nextRepositories === currentRepositories
          ? state
          : { recentRepositories: nextRepositories };
      });
    },
  };
}
