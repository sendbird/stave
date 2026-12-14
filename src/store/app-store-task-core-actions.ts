import { saveDirectionDraft } from "@/lib/workspace-direction-draft-client";
import { focusTaskAttentionTarget } from "./task-attention-focus";
import { openArchivedSearchView, restoreArchivedSearchView, useArchivedSearchView } from "./archived-search-view";
import { i18n } from "@/i18n/runtime";
import type { LoadTaskMessagesIntoSession } from "@/store/app-store-workspace-action-types";
import { selectedProviderAccount } from "@/lib/providers/provider-account-selection";
import type { StoreApi } from "zustand";
import {
  loadAllTaskMessages,
  loadWorkspaceShellForRestore,
} from "@/lib/db/workspaces.db";
import { getProviderSessionId, removeProviderSessionEntry } from "@/lib/providers/provider-sessions";
import { createTaskRenameAction } from "@/store/task-title-actions";
import type { WorkspaceSessionState } from "@/store/workspace-session-state";
import {
  isTaskArchived,
  keepRendererOwnedTaskFields,
  placeTaskInHistory,
  reorderTasksWithinFilter,
  resetTaskHistoryOrder,
} from "@/lib/tasks";
import type { ScriptTrigger } from "@/lib/workspace-scripts";
import { WORKSPACE_APP_SURFACE } from "@/store/app-surface";
import { withSurfaceTransition } from "@/lib/panes/surface-transition";
import type { AppState } from "@/store/app-store.types";
import { buildRecentTimestamp } from "@/store/chat-state-helpers";
import type { NotificationAttentionSync } from "@/store/notification-attention-sync";
import { arePromptDraftRuntimeOverridesEqual } from "@/store/prompt-draft-runtime";
import {
  arePromptDraftBatchItemsEqual,
  arePromptDraftQueuedTurnsEqual,
  buildClearedPromptDraft,
  hasPromptDraftPayload,
  normalizePromptDraftForStorage,
} from "@/store/prompt-draft-state";
import { reduceTaskScrollToLatestRequest } from "@/store/task-scroll.utils";
import { trimPersistedMessageWindow } from "@/store/resident-message-budget";
import type { PromptDraft, Task } from "@/types/chat";

type TaskCoreActionKey =
  | "focusTaskAttention"
  | "requestTaskScrollToLatest"
  | "focusTranscriptTool"
  | "focusTranscriptDecision"
  | "focusTranscriptMessage"
  | "selectTask"
  | "loadTaskMessages"
  | "clearTaskSelection"
  | "updatePromptDraft"
  | "clearTaskProviderSession"
  | "updateWorkspaceInformation"
  | "applyExternalWorkspaceInformationUpdate"
  | "bumpDirectionDraftEpoch"
  | "clearPromptDraft"
  | "createTask"
  | "renameTask"
  | "attachTaskSourceContext"
  | "removeTaskSourceContext"
  | "clearTaskSourceContexts"
  | "restoreTask"
  | "duplicateTask"
  | "rewindClaudeFilesFromMessage"
  | "pinTask"
  | "reorderTaskHistory"
  | "resetTaskHistoryOrder"
  | "reorderTasks";

type TaskCoreActions = Pick<AppState, TaskCoreActionKey>;
type StoreSet = StoreApi<AppState>["setState"];
type StoreGet = StoreApi<AppState>["getState"];

export function createTaskCoreActions(args: {
  set: StoreSet;
  get: StoreGet;
  persistWorkspaceSessionInBackground: (args: { workspaceId: string; session: WorkspaceSessionState }) => void;
  runScriptHookInBackground: (args: {
    workspaceId: string;
    trigger: ScriptTrigger;
    taskId?: string;
    taskTitle?: string;
    turnId?: string;
  }) => void;
  attentionSync: NotificationAttentionSync;
  loadTaskMessagesIntoSession: LoadTaskMessagesIntoSession;
  emptyPromptDraft: PromptDraft;
  incrementWorkspaceSnapshotVersion: (
    state: Pick<AppState, "workspaceSnapshotVersion">,
  ) => number;
  incrementPromptDraftPersistenceVersion: (
    state: Pick<AppState, "promptDraftPersistenceVersion">,
  ) => number;
  shouldLoadLatestTaskMessages: (args: {
    taskId: string;
    messagesByTask: AppState["messagesByTask"];
    messageCountByTask: AppState["messageCountByTask"];
  }) => boolean;
}): TaskCoreActions {
  const {
    set,
    get,
    runScriptHookInBackground,
    attentionSync,
    loadTaskMessagesIntoSession,
    emptyPromptDraft: EMPTY_PROMPT_DRAFT,
    incrementWorkspaceSnapshotVersion,
    incrementPromptDraftPersistenceVersion,
    shouldLoadLatestTaskMessages,
  } = args;

  /**
   * Applies a task-list preference (pin, History order) to its own workspace.
   * A background workspace is updated in its runtime cache and saved there, so
   * the change never switches the active workspace.
   */
  const updateWorkspaceTasks = (workspaceId: string | undefined, update: (tasks: Task[]) => Task[]) => {
    const state = get();
    if (!workspaceId || workspaceId === state.activeWorkspaceId) {
      set(current => {
        const tasks = update(current.tasks);
        return tasks === current.tasks ? {} : { tasks, workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(current) };
      });
      return;
    }
    const session = state.workspaceRuntimeCacheById[workspaceId];
    if (!session) return;
    const tasks = update(session.tasks);
    if (tasks === session.tasks) return;
    const nextSession = { ...session, tasks };
    set(current => ({ workspaceRuntimeCacheById: { ...current.workspaceRuntimeCacheById, [workspaceId]: nextSession } }));
    args.persistWorkspaceSessionInBackground({ workspaceId, session: nextSession });
  };

  return {
    // One back/forward step however many repository and workspace switches
    // it takes to show the task.
    focusTaskAttention: withSurfaceTransition(
      async ({
        taskId,
        target,
        workspaceId,
        repositoryPath,
        refreshFromPersistence = false,
        stayOnSurface,
        workspaceArchived = false,
        messageId,
        searchQuery,
        searchSnippet,
      }) => {
        stayOnSurface?.throwIfAborted();
        const stateBefore = get();
        if (repositoryPath && repositoryPath !== stateBefore.repositoryPath) {
          await stateBefore.openRepository({ repositoryPath, ...(stayOnSurface ? { stayOnSurface } : {}) });
          stayOnSurface?.throwIfAborted();
        }

        let stateAfterRepositoryOpen = get();
        const resolvedWorkspaceId =
          workspaceId ??
          stateAfterRepositoryOpen.taskWorkspaceIdById[taskId] ??
          stateAfterRepositoryOpen.activeWorkspaceId;

        if (workspaceArchived && resolvedWorkspaceId && repositoryPath) {
          if (!await openArchivedSearchView({workspaceId:resolvedWorkspaceId,repositoryPath,taskId},set,get)) return;
          get().selectTask({taskId,allowArchived:true});
          if (messageId) set(state=>({focusTranscriptToolRequest:{taskId,messageId,searchQuery,searchSnippet,nonce:(state.focusTranscriptToolRequest?.nonce ?? 0)+1}}));
          return;
        }

        if (
          resolvedWorkspaceId &&
          !stateAfterRepositoryOpen.workspaces.some(
            (workspace) => workspace.id === resolvedWorkspaceId,
          )
        ) {
          // Host-created worktrees appear in git before this renderer list.
          await stateAfterRepositoryOpen.refreshWorkspaces();
          stayOnSurface?.throwIfAborted();
          stateAfterRepositoryOpen = get();
        }

        if (
          resolvedWorkspaceId &&
          resolvedWorkspaceId !== stateAfterRepositoryOpen.activeWorkspaceId
        ) {
          await stateAfterRepositoryOpen.switchWorkspace({
            workspaceId: resolvedWorkspaceId,
            ...(stayOnSurface ? { stayOnSurface } : {}),
          });
          stayOnSurface?.throwIfAborted();
        }

        if (stayOnSurface && get().activeWorkspaceId !== resolvedWorkspaceId) return;
        if (refreshFromPersistence && resolvedWorkspaceId) {
          const shell = await loadWorkspaceShellForRestore({
            workspaceId: resolvedWorkspaceId,
          });
          stayOnSurface?.throwIfAborted();
          const persistedTask =
            shell?.tasks.find((task) => task.id === taskId) ?? null;
          if (persistedTask) {
            set((state) => {
              if (state.activeWorkspaceId !== resolvedWorkspaceId) {
                return {};
              }
              const nextTasks = state.tasks.some((task) => task.id === taskId)
                ? state.tasks.map((task) =>
                    task.id === taskId
                      ? keepRendererOwnedTaskFields(persistedTask, task)
                      : task,
                  )
                : [persistedTask, ...state.tasks];
              const persistedDraft = shell?.promptDraftByTask[taskId];
              const persistedProviderSession =
                shell?.providerSessionByTask[taskId];
              return {
                tasks: nextTasks,
                messagesByTask: {
                  ...state.messagesByTask,
                  [taskId]: [],
                },
                messageCountByTask: {
                  ...state.messageCountByTask,
                  [taskId]: shell?.messageCountByTask[taskId] ?? 0,
                },
                promptDraftByTask: persistedDraft
                  ? {
                      ...state.promptDraftByTask,
                      [taskId]: persistedDraft,
                    }
                  : state.promptDraftByTask,
                providerSessionByTask: persistedProviderSession
                  ? {
                      ...state.providerSessionByTask,
                      [taskId]: persistedProviderSession,
                    }
                  : state.providerSessionByTask,
                taskWorkspaceIdById: {
                  ...state.taskWorkspaceIdById,
                  [taskId]: resolvedWorkspaceId,
                },
              };
            });
          }
        }

        const stateAfterWorkspaceOpen = get();
        stateAfterWorkspaceOpen.selectTask({ taskId, allowArchived: Boolean(messageId || searchQuery), ...(stayOnSurface ? { stayOnSurface } : {}) });
        if (target) {
          const selected = get();
          if (selected.activeTaskId === taskId && selected.activeWorkspaceId === resolvedWorkspaceId) {
            focusTaskAttentionTarget({ taskId, target, get, set });
          }
          return;
        }
        if (messageId) {
          set((state) => ({
            focusTranscriptToolRequest: {
              taskId,
              messageId,
              searchQuery,
              searchSnippet,
              nonce: (state.focusTranscriptToolRequest?.nonce ?? 0) + 1,
            },
          }));
          return;
        }
        set((state) => ({
          focusPendingInteractionRequest: {
            taskId,
            nonce: (state.focusPendingInteractionRequest?.nonce ?? 0) + 1,
          },
        }));
      },
    ),
    requestTaskScrollToLatest: ({ taskId }) =>
      set((state) => reduceTaskScrollToLatestRequest({ state, taskId })),
    focusTranscriptTool: ({ taskId, toolUseId }) => {
      if (!taskId || !toolUseId) {
        return;
      }
      set((state) => ({
        focusTranscriptToolRequest: {
          taskId,
          toolUseId,
          nonce: (state.focusTranscriptToolRequest?.nonce ?? 0) + 1,
        },
      }));
    },
    focusTranscriptDecision: ({ taskId, messageId, requestId }) => {
      if (!taskId || !requestId) {
        return;
      }
      set((state) => ({
        focusTranscriptToolRequest: {
          taskId,
          decision: { messageId, requestId },
          nonce: (state.focusTranscriptToolRequest?.nonce ?? 0) + 1,
        },
      }));
    },
    focusTranscriptMessage: ({ taskId, messageId }) => {
      if (!taskId || !messageId) {
        return;
      }
      set((state) => ({
        focusTranscriptToolRequest: {
          taskId,
          messageId,
          nonce: (state.focusTranscriptToolRequest?.nonce ?? 0) + 1,
        },
      }));
    },
    selectTask: ({ taskId, allowArchived, stayOnSurface }) => {
      stayOnSurface?.throwIfAborted();
      const stateBefore = get();
      const targetTask =
        stateBefore.tasks.find((task) => task.id === taskId) ?? null;
      if (!targetTask || (isTaskArchived(targetTask) && !allowArchived)) {
        return;
      }
      const workspaceId =
        stateBefore.taskWorkspaceIdById[taskId] ??
        stateBefore.activeWorkspaceId;
      const shouldLoadMessages = shouldLoadLatestTaskMessages({
        taskId,
        messagesByTask: stateBefore.messagesByTask,
        messageCountByTask: stateBefore.messageCountByTask,
      });
      // Reviewing a task in the task window is the normal way to clear its
      // turn outcomes; Bridge only mirrors what has not been looked at yet.
      attentionSync.markTaskNotificationsRead(taskId);
      attentionSync.syncTaskInteractions({
        taskId,
        messages: stateBefore.messagesByTask[taskId] ?? [],
      });
      if (
        stateBefore.activeTaskId === taskId &&
        stateBefore.activeAppSurface.kind === "workspace" &&
        stateBefore.activeSurface.kind === "task" &&
        stateBefore.activeSurface.taskId === taskId
      ) {
        if (workspaceId && (shouldLoadMessages || (stateBefore.taskMessageWindowOffsetByTask?.[taskId] ?? 0) > 0)) {
          void loadTaskMessagesIntoSession({
            workspaceId,
            taskId,
            mode: "latest",
          });
        }
        get().requestTaskScrollToLatest({ taskId });
        return;
      }
      set((state) => ({
        activeTaskId: taskId,
        focusAgentRunRequest: state.activeTaskId === taskId ? state.focusAgentRunRequest : null,
        ...(stayOnSurface ? {} : { activeAppSurface: WORKSPACE_APP_SURFACE }),
        activeSurface: { kind: "task", taskId },
        openTaskTabIds: state.openTaskTabIds.includes(taskId)
          ? state.openTaskTabIds
          : [...state.openTaskTabIds, taskId],
        workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
      }));
      if (workspaceId && (shouldLoadMessages || (stateBefore.taskMessageWindowOffsetByTask?.[taskId] ?? 0) > 0)) {
        void loadTaskMessagesIntoSession({
          workspaceId,
          taskId,
          mode: "latest",
        });
      }
    },
    loadTaskMessages: async ({ taskId, mode = "latest", messageId }) => {
      const state = get();
      const workspaceId =
        state.taskWorkspaceIdById[taskId] ?? state.activeWorkspaceId;
      if (!workspaceId || !taskId) {
        return "unchanged";
      }
      return loadTaskMessagesIntoSession({
        workspaceId,
        taskId,
        mode,
        messageId,
      });
    },
    clearTaskSelection: () =>
      set((state) => {
        if (!state.activeTaskId) {
          if (state.activeAppSurface.kind !== "workspace") {
            return {
              activeAppSurface: WORKSPACE_APP_SURFACE,
            };
          }
          return state;
        }
        return {
          activeTaskId: "",
          activeAppSurface: WORKSPACE_APP_SURFACE,
          activeSurface:
            state.activeSurface.kind === "task"
              ? { kind: "task", taskId: "" }
              : state.activeSurface,
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      }),
    updatePromptDraft: ({ taskId, patch }) => {
      set((state) => {
        const workspaceId =
          state.taskWorkspaceIdById[taskId] ?? state.activeWorkspaceId;
        const cachedSession =
          workspaceId && workspaceId !== state.activeWorkspaceId
            ? (state.workspaceRuntimeCacheById[workspaceId] ?? null)
            : null;
        const promptDraftByTask =
          cachedSession?.promptDraftByTask ?? state.promptDraftByTask;
        const currentDraft = promptDraftByTask[taskId] ?? EMPTY_PROMPT_DRAFT;
        const nextDraft = normalizePromptDraftForStorage({
          text: currentDraft.text,
          attachedFilePaths: currentDraft.attachedFilePaths,
          attachments: currentDraft.attachments,
          runtimeOverrides: currentDraft.runtimeOverrides,
          promptBatch: currentDraft.promptBatch,
          queuedTurns: currentDraft.queuedTurns,
          queuedNextTurn: currentDraft.queuedNextTurn,
          ...patch,
        });
        const textChanged = nextDraft.text !== currentDraft.text;
        const attachedFilePathsChanged =
          nextDraft.attachedFilePaths.length !==
            currentDraft.attachedFilePaths.length ||
          nextDraft.attachedFilePaths.some(
            (p, i) => p !== currentDraft.attachedFilePaths[i],
          );
        const attachmentsChanged =
          nextDraft.attachments.length !== currentDraft.attachments.length ||
          nextDraft.attachments.some(
            (a, i) => a !== currentDraft.attachments[i],
          );
        const runtimeOverridesChanged = !arePromptDraftRuntimeOverridesEqual(
          nextDraft.runtimeOverrides,
          currentDraft.runtimeOverrides,
        );
        const promptBatchChanged = !arePromptDraftBatchItemsEqual(
          nextDraft.promptBatch,
          currentDraft.promptBatch,
        );
        const queuedTurnsChanged = !arePromptDraftQueuedTurnsEqual(
          nextDraft.queuedTurns,
          currentDraft.queuedTurns,
        );
        if (
          !textChanged &&
          !attachedFilePathsChanged &&
          !attachmentsChanged &&
          !runtimeOverridesChanged &&
          !promptBatchChanged &&
          !queuedTurnsChanged
        ) {
          return state;
        }
        if (cachedSession) {
          return {
            workspaceRuntimeCacheById: {
              ...state.workspaceRuntimeCacheById,
              [workspaceId]: {
                ...cachedSession,
                promptDraftByTask: {
                  ...cachedSession.promptDraftByTask,
                  [taskId]: nextDraft,
                },
              },
            },
          };
        }
        const onlyTextChanged =
          textChanged &&
          !attachedFilePathsChanged &&
          !attachmentsChanged &&
          !runtimeOverridesChanged &&
          !promptBatchChanged &&
          !queuedTurnsChanged;
        return {
          promptDraftByTask: {
            ...state.promptDraftByTask,
            [taskId]: nextDraft,
          },
          ...(onlyTextChanged
            ? {
                promptDraftPersistenceVersion:
                  incrementPromptDraftPersistenceVersion(state),
              }
            : {
                workspaceSnapshotVersion:
                  incrementWorkspaceSnapshotVersion(state),
              }),
        };
      });
    },
    clearTaskProviderSession: ({ taskId, providerId }) => {
      set((state) => {
        const accountProfileId = selectedProviderAccount(providerId, state.settings);
        const currentSession = state.providerSessionByTask[taskId];
        const existingSessionId = getProviderSessionId({
          accountProfileId,
          sessions: currentSession,
          providerId,
        });
        if (!existingSessionId) {
          return state;
        }

        const nextTaskSession = removeProviderSessionEntry({ sessions: currentSession, providerId, accountProfileId });
        const providerGoalByTask =
          providerId === "codex"
            ? (() => {
                const { [taskId]: _droppedGoal, ...rest } =
                  state.providerGoalByTask;
                return rest;
              })()
            : state.providerGoalByTask;

        const activeProvider = state.tasks.find(
          (task) => task.id === taskId,
        )?.provider;
        const nextNativeSessionReady =
          activeProvider !== undefined &&
          Boolean(
            getProviderSessionId({
              accountProfileId: selectedProviderAccount(activeProvider, state.settings),
              sessions: nextTaskSession,
              providerId: activeProvider,
            }),
          );

        return {
          providerSessionByTask: {
            ...state.providerSessionByTask,
            [taskId]: nextTaskSession,
          },
          providerGoalByTask,
          nativeSessionReadyByTask: {
            ...state.nativeSessionReadyByTask,
            [taskId]: nextNativeSessionReady,
          },
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
    updateWorkspaceInformation: ({ updater }) => {
      set((state) => {
        const nextWorkspaceInformation = updater(state.workspaceInformation);
        if (nextWorkspaceInformation === state.workspaceInformation) {
          return state;
        }
        return {
          workspaceInformation: nextWorkspaceInformation,
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
    bumpDirectionDraftEpoch: ({ workspaceId }) => {
      set((state) => ({
        directionDraftEpochByWorkspace: {
          ...state.directionDraftEpochByWorkspace,
          [workspaceId]: (state.directionDraftEpochByWorkspace[workspaceId] ?? 0) + 1,
        },
      }));
    },
    applyExternalWorkspaceInformationUpdate: ({
      workspaceId,
      workspaceInformation,
    }) => {
      const before = get();
      const previousInformation =
        workspaceId === before.activeWorkspaceId
          ? before.workspaceInformation
          : before.workspaceRuntimeCacheById[workspaceId]?.workspaceInformation;

      set((state) => {
        const cachedSession = state.workspaceRuntimeCacheById[workspaceId];
        const nextRuntimeCacheById = cachedSession
          ? {
              ...state.workspaceRuntimeCacheById,
              [workspaceId]: {
                ...cachedSession,
                workspaceInformation,
              },
            }
          : state.workspaceRuntimeCacheById;

        if (workspaceId === state.activeWorkspaceId) {
          return {
            workspaceInformation,
            workspaceRuntimeCacheById: nextRuntimeCacheById,
            workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
          };
        }

        if (cachedSession) {
          return {
            workspaceRuntimeCacheById: nextRuntimeCacheById,
          };
        }

        return state;
      });

      // A reset arrives here from the MCP path. Without a known previous
      // state we cannot tell a reset from a first load, so leave the verdict
      // and draft alone.
      if (!previousInformation) {
        return;
      }
      if (
        (previousInformation.intentAnchorIds?.length ?? 0) > 0 &&
        (workspaceInformation.intentAnchorIds?.length ?? 0) === 0
      ) {
        get().clearWorkspaceIntentCompliance({ workspaceId });
      }
      if (previousInformation.resumeBrief && !workspaceInformation.resumeBrief) {
        // Remount the open editor once storage is cleared, so it does not keep
        // showing (and re-saving) the old draft from its React state.
        void saveDirectionDraft(workspaceId, null)
          .catch(() => {})
          .then(() => get().bumpDirectionDraftEpoch({ workspaceId }));
      }
    },
    clearPromptDraft: ({ taskId }) => {
      set((state) => {
        const workspaceId =
          state.taskWorkspaceIdById[taskId] ?? state.activeWorkspaceId;
        const cachedSession =
          workspaceId && workspaceId !== state.activeWorkspaceId
            ? (state.workspaceRuntimeCacheById[workspaceId] ?? null)
            : null;
        const promptDraftByTask =
          cachedSession?.promptDraftByTask ?? state.promptDraftByTask;
        const currentDraft = promptDraftByTask[taskId] ?? EMPTY_PROMPT_DRAFT;
        if (
          !hasPromptDraftPayload(currentDraft) &&
          !currentDraft.queuedNextTurn &&
          (currentDraft.queuedTurns?.length ?? 0) === 0
        ) {
          return state;
        }
        const nextDraft = buildClearedPromptDraft(currentDraft);
        if (cachedSession) {
          return {
            workspaceRuntimeCacheById: {
              ...state.workspaceRuntimeCacheById,
              [workspaceId]: {
                ...cachedSession,
                promptDraftByTask: {
                  ...cachedSession.promptDraftByTask,
                  [taskId]: nextDraft,
                },
              },
            },
          };
        }
        return {
          promptDraftByTask: {
            ...state.promptDraftByTask,
            [taskId]: nextDraft,
          },
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
    createTask: ({ title }) => {
      if (useArchivedSearchView.getState().view?.workspaceId === get().activeWorkspaceId) return;
      const trimmed = (title ?? "").trim();
      const stateBefore = get();
      const workspaceId = stateBefore.activeWorkspaceId;
      if (
        !workspaceId ||
        !stateBefore.workspaces.some(
          (workspace) => workspace.id === workspaceId,
        )
      ) {
        return;
      }
      const nextTask: Task = {
        id: crypto.randomUUID(),
        title: trimmed.length > 0 ? trimmed : i18n.t("notifications:appStoreTaskCoreActions.newTask"),
        provider: stateBefore.draftProvider,
        updatedAt: buildRecentTimestamp(),
        unread: false,
        archivedAt: null,
        controlMode: "interactive",
        controlOwner: "stave",
      };
      set((state) => {
        return {
          tasks: [nextTask, ...state.tasks],
          activeTaskId: nextTask.id,
          activeAppSurface: WORKSPACE_APP_SURFACE,
          activeSurface: { kind: "task", taskId: nextTask.id },
          openTaskTabIds: [...state.openTaskTabIds, nextTask.id],
          messagesByTask: {
            ...state.messagesByTask,
            [nextTask.id]: [],
          },
          messageCountByTask: {
            ...state.messageCountByTask,
            [nextTask.id]: 0,
          },
          nativeSessionReadyByTask: {
            ...state.nativeSessionReadyByTask,
            [nextTask.id]: false,
          },
          providerSessionByTask: {
            ...state.providerSessionByTask,
            [nextTask.id]: {},
          },
          taskWorkspaceIdById: {
            ...state.taskWorkspaceIdById,
            [nextTask.id]: workspaceId,
          },
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
      runScriptHookInBackground({
        workspaceId,
        trigger: "task.created",
        taskId: nextTask.id,
        taskTitle: nextTask.title,
      });
    },
    renameTask: createTaskRenameAction({
      set,
      get,
      persistWorkspaceSessionInBackground: args.persistWorkspaceSessionInBackground,
      incrementWorkspaceSnapshotVersion,
    }),
    attachTaskSourceContext: ({ taskId, sourceContext }) => {
      set((state) => {
        const target = state.tasks.find((task) => task.id === taskId);
        if (!target) {
          return state;
        }
        // One part per sourceId: re-attaching the same PR replaces its
        // evidence instead of stacking a second copy against the 20-part cap.
        const existing = target.sourceContexts ?? [];
        const nextContexts = [
          ...existing.filter((part) => part.sourceId !== sourceContext.sourceId),
          sourceContext,
        ];
        return {
          tasks: state.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  sourceContexts: nextContexts,
                  updatedAt: buildRecentTimestamp(),
                }
              : task,
          ),
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
    removeTaskSourceContext: ({ taskId, sourceId }) => {
      set((state) => {
        const target = state.tasks.find((task) => task.id === taskId);
        if (!target?.sourceContexts?.some((part) => part.sourceId === sourceId)) {
          return state;
        }
        const nextContexts = target.sourceContexts.filter(
          (part) => part.sourceId !== sourceId,
        );
        return {
          tasks: state.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  sourceContexts: nextContexts,
                  updatedAt: buildRecentTimestamp(),
                }
              : task,
          ),
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
    clearTaskSourceContexts: ({ taskId }) => {
      set((state) => {
        const target = state.tasks.find((task) => task.id === taskId);
        if (!target?.sourceContexts?.length) {
          return state;
        }
        return {
          tasks: state.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  sourceContexts: [],
                  updatedAt: buildRecentTimestamp(),
                }
              : task,
          ),
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
    restoreTask: ({ taskId }) => {
      if (useArchivedSearchView.getState().view?.workspaceId === get().activeWorkspaceId) {
        void restoreArchivedSearchView(taskId,set,get);
        return;
      }
      const stateBefore = get();
      const targetTask = stateBefore.tasks.find((task) => task.id === taskId);
      if (!targetTask || !isTaskArchived(targetTask)) {
        return;
      }
      const workspaceId =
        stateBefore.taskWorkspaceIdById[taskId] ??
        stateBefore.activeWorkspaceId;
      const shouldLoadMessages = shouldLoadLatestTaskMessages({
        taskId,
        messagesByTask: stateBefore.messagesByTask,
        messageCountByTask: stateBefore.messageCountByTask,
      });
      set((state) => {
        const targetTask = state.tasks.find((task) => task.id === taskId);
        if (!targetTask || !isTaskArchived(targetTask)) {
          return {};
        }
        return {
          tasks: state.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  archivedAt: null,
                  updatedAt: buildRecentTimestamp(),
                }
              : task,
          ),
          activeTaskId: taskId,
          activeAppSurface: WORKSPACE_APP_SURFACE,
          activeSurface: { kind: "task", taskId },
          openTaskTabIds: state.openTaskTabIds.includes(taskId)
            ? state.openTaskTabIds
            : [...state.openTaskTabIds, taskId],
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
      if (workspaceId && (shouldLoadMessages || (stateBefore.taskMessageWindowOffsetByTask?.[taskId] ?? 0) > 0)) {
        void loadTaskMessagesIntoSession({
          workspaceId,
          taskId,
          mode: "latest",
        });
      }
    },
    duplicateTask: async ({ taskId }) => {
      if (useArchivedSearchView.getState().view?.workspaceId === get().activeWorkspaceId) return;
      const stateBefore = get();
      const sourceTask = stateBefore.tasks.find((task) => task.id === taskId);
      if (!sourceTask) {
        return;
      }
      const workspaceId =
        stateBefore.taskWorkspaceIdById[taskId] ??
        stateBefore.activeWorkspaceId;
      const sourceMessages = (() => {
        const loadedMessages = stateBefore.messagesByTask[taskId];
        const totalCount =
          stateBefore.messageCountByTask[taskId] ?? loadedMessages?.length ?? 0;
        if (loadedMessages && loadedMessages.length >= totalCount) {
          return loadedMessages;
        }
        return null;
      })();
      const completeSourceMessages =
        sourceMessages ??
        (await loadAllTaskMessages({ workspaceId, taskId }));

      const nextTaskId = crypto.randomUUID();
      const duplicatedMessages = completeSourceMessages.map((message) => ({
        ...message,
        id: crypto.randomUUID(),
        isStreaming: false,
      }));
      // A copy is a new conversation, not a fork of the source's response.
      const { forkParent: _forkParent, ...copiedTask } = sourceTask;
      set((state) => {
        // Pin and History placement belong to the original, not its copy.
        const { pinned: _pinned, historyOrderKey: _historyOrderKey, ...copySource } = copiedTask;
        const duplicatedTask: Task = {
          ...copySource,
          id: nextTaskId,
          title: i18n.t("app:taskCoreActions.copyTitle", { title: sourceTask.title }),
          updatedAt: buildRecentTimestamp(),
          unread: false,
          archivedAt: null,
          controlMode: "interactive",
          controlOwner: "stave",
        };
        return {
          tasks: [duplicatedTask, ...state.tasks],
          activeTaskId: duplicatedTask.id,
          activeSurface: { kind: "task", taskId: duplicatedTask.id },
          openTaskTabIds: [...state.openTaskTabIds, duplicatedTask.id],
          messagesByTask: {
            ...state.messagesByTask,
            [duplicatedTask.id]: duplicatedMessages,
          },
          messageCountByTask: {
            ...state.messageCountByTask,
            [duplicatedTask.id]: duplicatedMessages.length,
          },
          nativeSessionReadyByTask: {
            ...state.nativeSessionReadyByTask,
            [duplicatedTask.id]: false,
          },
          providerSessionByTask: {
            ...state.providerSessionByTask,
            [duplicatedTask.id]: {},
          },
          taskWorkspaceIdById: {
            ...state.taskWorkspaceIdById,
            [duplicatedTask.id]: workspaceId,
          },
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });

      // Snapshot writes are additive, so the full copy must be written before
      // the resident window is trimmed like every other disk-loaded transcript.
      const stateAfter = get();
      if (
        !stateAfter.hasHydratedWorkspaces ||
        stateAfter.activeWorkspaceId !== workspaceId ||
        !stateAfter.workspaces.some((workspace) => workspace.id === workspaceId)
      ) {
        return;
      }
      try {
        await get().flushActiveWorkspaceSnapshot();
      } catch {
        return;
      }
      set((state) => {
        if (state.messagesByTask[nextTaskId] !== duplicatedMessages) {
          return state;
        }
        const residentMessages = trimPersistedMessageWindow({
          messages: duplicatedMessages,
        });
        if (residentMessages === duplicatedMessages) {
          return state;
        }
        return {
          messagesByTask: {
            ...state.messagesByTask,
            [nextTaskId]: residentMessages,
          },
        };
      });
    },
    rewindClaudeFilesFromMessage: async ({ taskId, messageId, dryRun }) => {
      const state = get();
      if (state.activeTurnIdsByTask[taskId]) {
        return {
          ok: false,
          canRewind: false,
          detail: i18n.t("notifications:appStoreTaskCoreActions.waitForTheActiveTurnToFinishBeforeRewindingFiles"),
        };
      }
      if (
        !state.providerRuntimeCapabilities["claude-code"].history.rewind.files
      ) {
        return {
          ok: false,
          canRewind: false,
          detail: i18n.t("notifications:appStoreTaskCoreActions.theSelectedClaudeRuntimeDoesNotSupportFileRewind"),
        };
      }
      const message = state.messagesByTask[taskId]?.find(
        (candidate) => candidate.id === messageId,
      );
      const boundary = message?.providerBoundary;
      if (
        !message ||
        message.role !== "user" ||
        boundary?.providerId !== "claude-code" ||
        boundary.kind !== "message"
      ) {
        return {
          ok: false,
          canRewind: false,
          detail: i18n.t("notifications:appStoreTaskCoreActions.thisMessageIsNotAClaudeFileRewindCheckpoint"),
        };
      }
      const sessionId = getProviderSessionId({
        accountProfileId: message.nativeAccountProfileId,
        sessions: state.providerSessionByTask[taskId],
        providerId: "claude-code",
      });
      if (!sessionId) {
        return {
          ok: false,
          canRewind: false,
          detail: i18n.t("notifications:appStoreTaskCoreActions.theClaudeSessionIsUnavailable"),
        };
      }
      const rewindClaudeFiles = window.api?.provider?.rewindClaudeFiles;
      if (!rewindClaudeFiles) {
        return {
          ok: false,
          canRewind: false,
          detail: i18n.t("notifications:appStoreTaskCoreActions.claudeFileRewindIsUnavailableInThisBuild"),
        };
      }
      const workspaceId =
        state.taskWorkspaceIdById[taskId] ?? state.activeWorkspaceId;
      const cwd = workspaceId
        ? state.workspacePathById[workspaceId]
        : (state.repositoryPath ?? undefined);
      return rewindClaudeFiles({
        sessionId,
        userMessageId: boundary.nativeId,
        dryRun,
        cwd,
        runtimeOptions: {
          claudeAccountProfileId: message.nativeAccountProfileId ?? "system-default",
          claudeBinaryPath: state.settings.claudeBinaryPath || undefined,
        },
      });
    },
    pinTask: ({ taskId, pinned, workspaceId }) => {
      updateWorkspaceTasks(workspaceId, tasks => tasks.map(task => task.id === taskId ? { ...task, pinned } : task));
    },
    reorderTaskHistory: ({ workspaceId, activeTaskId, overTaskId, visibleTaskIds }) => {
      updateWorkspaceTasks(workspaceId, tasks => placeTaskInHistory({ tasks, activeTaskId, overTaskId, visibleTaskIds }));
    },
    resetTaskHistoryOrder: ({ workspaceId }) => {
      updateWorkspaceTasks(workspaceId, resetTaskHistoryOrder);
    },
    reorderTasks: ({ activeTaskId, overTaskId, filter }) => {
      set((state) => {
        const nextTasks = reorderTasksWithinFilter({
          tasks: state.tasks,
          activeTaskId,
          overTaskId,
          filter,
        });
        if (nextTasks === state.tasks) {
          return {};
        }
        return {
          tasks: nextTasks,
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
    },
  };
}
