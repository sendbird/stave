import { forgetWorkspacePins } from "@/store/workspace-sidebar-pins";
import { runWorkspaceCleanupAction } from "@/lib/workspace-cleanup-activity";
import { continueWorkspaceOnNewBranch } from "@/store/workspace-continue-here";
import { i18n } from "@/i18n/runtime";
import type { StoreApi } from "zustand";
import { stampWorkspaceActive } from "@/lib/bridge/workspace-activity";
import { describeWorktreeCreationFailure } from "@/lib/git-worktree-creation";
import { describeWorkspacePrCheckoutError, isSafeGitBranchName, parseWorkspacePrReference } from "@/lib/workspace-pr-checkout";
import { createEmptyWorkspaceInformation, upsertWorkspaceResourceInState } from "@/lib/workspace-information";
import { workspaceFsAdapter } from "@/lib/fs";
import {
  findListedWorktree,
  listRepositoryWorktrees,
  normalizeComparablePath,
  worktreeComparablePaths,
} from "@/lib/source-control-worktrees";
import {
  buildWorkspaceContinueSummaryFilePath,
  buildWorkspaceContinueSummaryMarkdown,
} from "@/lib/workspace-continue";
import { WORKSPACE_APP_SURFACE } from "@/store/app-surface";
import type { AppState } from "@/store/app-store.types";
import type { RunScriptHookInBackground } from "@/store/app-store-workspace-action-types";
import { buildRecentTimestamp } from "@/store/chat-state-helpers";
import {
  buildImportedWorktreeWorkspaceId,
  buildLinkedWorktreeSymlinkPath,
  buildWorkspaceCreationNotice,
  buildWorkspaceRootNodeModulesSymlinkCommand,
  captureCurrentRepositoryState,
  normalizeRepositoryWorkspaceRootNodeModulesSymlinkPreference,
  normalizeWorkspaceInitCommand,
  registerTaskWorkspaceOwnership,
  resolveImportedWorktreeName,
  resolveRepositoryWorkspaceInitCommand,
  resolveRepositoryWorkspaceRootNodeModulesSymlinkPreference,
  resolveWorkspaceRemoteBaseBranchTarget,
  sanitizeBranchName,
  summarizeTerminalCommandDetail,
  summarizeWorkspaceInitCommand,
  toShellPathArgument,
  toWorkspaceFolderName,
  withWorkspaceBranchSuffix,
} from "@/store/repository.utils";
import { archivedWorktreePaths } from "@/store/workspace-archive-cleanup";
import { rememberCachedWorkspaceFiles } from "@/store/workspace-file-cache";
import {
  beginWorkspaceCreation,
  isWorkspaceCreationActive,
  runWorkspaceCreationSteps,
  WorkspaceCreationStepError,
  WorkspaceFirstTaskHeldError,
  useWorkspaceCreationStore,
} from "@/store/workspace-creation-progress";
import { runWorkspaceKickoff, type KickoffWorkspaceResult } from "@/store/workspace-kickoff-actions";
import {
  getWorkspaceSessionForState,
  saveActiveWorkspaceRuntimeCacheWithLensCleanup,
} from "@/store/workspace-runtime-state";
import { usePendingAutoRoutingStore } from "@/store/pending-auto-routing-store";
import {
  buildWorkspaceSessionState,
  createEmptyWorkspaceState,
  createWorkspaceSnapshot,
  persistWorkspaceSnapshot,
} from "@/store/workspace-session-state";
import type { Task } from "@/types/chat";

type WorkspaceCreateActionKey =
  | "resolveKickoffProposal"
  | "cancelKickoffResolution"
  | "createWorkspace"
  | "kickoffWorkspace"
  | "importWorkspaceFromWorktree"
  | "continueWorkspaceFromSummary";

type WorkspaceCreateActions = Pick<AppState, WorkspaceCreateActionKey>;
type StoreSet = StoreApi<AppState>["setState"];
type StoreGet = StoreApi<AppState>["getState"];

/**
 * Saves the repository registry with a just-created workspace before creation
 * resolves. App's registry autosave is debounced, and the host finds a
 * workspace only through the saved registry (an agent run's lead-task check,
 * Local MCP tools), so a first task started right away would not be found.
 */
async function registerCreatedWorkspace(get: StoreGet, workspaceId: string) {
  try {
    await get().flushRepositoryRegistry();
    return true;
  } catch (error) {
    // The worktree and its snapshot exist; App's debounced autosave tries again.
    console.error("[workspace-create] repository registry save failed", { workspaceId }, error);
    return false;
  }
}

/** The task already has a turn or a run on its way, so a held first send must not go. */
function firstTaskMayHaveStarted(get: StoreGet, target: { workspaceId: string; taskId: string }) {
  const session = getWorkspaceSessionForState({ state: get(), workspaceId: target.workspaceId });
  return Boolean(
    usePendingAutoRoutingStore.getState().byTaskId[target.taskId] ||
      session?.activeTurnIdsByTask[target.taskId] ||
      (session?.messagesByTask[target.taskId]?.length ?? 0) > 0 ||
      (session?.messageCountByTask[target.taskId] ?? 0) > 0,
  );
}

export function createWorkspaceCreateActions(args: {
  set: StoreSet;
  get: StoreGet;
  runScriptHookInBackground: RunScriptHookInBackground;
  kickoffResolver: {
    resolve: AppState["resolveKickoffProposal"];
    cancel: AppState["cancelKickoffResolution"];
  };
}): WorkspaceCreateActions {
  const { set, get, runScriptHookInBackground, kickoffResolver } = args;

  return {
    resolveKickoffProposal: kickoffResolver.resolve,
    cancelKickoffResolution: kickoffResolver.cancel,
    createWorkspace: async ({
      name,
      label,
      mode,
      uniqueBranch,
      background,
      prReference,
      fromBranch,
      fromBranchKind,
      initCommand,
      useRootNodeModulesSymlink: requestedRootNodeModulesSymlink,
      initialTaskTitle,
      initialTaskProvider,
      initialTaskSourceContext,
      initialPromptDraft,
      onWorkspacePreparing,
      onWorkspaceReady,
      startInitialTask,
      workspaceInformation,
    }) => {
      const trimmed = name.trim();
      if (!trimmed && mode !== "pr") {
        return { ok: false, message: i18n.t("workspace:appStoreWorkspaceCreateActions.workspaceNameIsRequired") };
      }

      const current = get();
      const repositoryPath = current.repositoryPath;
      if (!repositoryPath) {
        return {
          ok: false,
          message: i18n.t("workspace:appStoreWorkspaceCreateActions.openARepositoryBeforeCreatingAWorkspace"),
        };
      }

      const pr = mode === "pr" ? parseWorkspacePrReference(prReference ?? "") : null;
      if (mode === "pr" && !pr) {
        return { ok: false, message: i18n.t("workspace:prCheckout.errors.invalidReference") };
      }
      const baseName = sanitizeBranchName({ value: trimmed });
      if ((!baseName && (!pr || trimmed)) || ((pr || uniqueBranch) && baseName && !isSafeGitBranchName(baseName))) {
        return { ok: false, message: i18n.t("workspace:appStoreWorkspaceCreateActions.workspaceBranchNameIsInvalid") };
      }
      const branchName = uniqueBranch && !pr ? withWorkspaceBranchSuffix(baseName) : baseName;
      const folderBranch = branchName || `pr-${pr?.number}`;
      const workspaceLabel = label?.trim();
      let workspaceDisplayName = workspaceLabel || baseName || folderBranch;
      const repositoryWorkspaceInitCommand = resolveRepositoryWorkspaceInitCommand({
        repositoryPath: current.repositoryPath,
        recentRepositories: current.recentRepositories,
      });
      const repositoryUseRootNodeModulesSymlink =
        resolveRepositoryWorkspaceRootNodeModulesSymlinkPreference({
          repositoryPath: current.repositoryPath,
          recentRepositories: current.recentRepositories,
        });
      const workspaceInitCommand = normalizeWorkspaceInitCommand({
        value: pr ? "" : initCommand ?? repositoryWorkspaceInitCommand,
      });
      const useRootNodeModulesSymlink = pr ? false :
        requestedRootNodeModulesSymlink === undefined
          ? repositoryUseRootNodeModulesSymlink
          : normalizeRepositoryWorkspaceRootNodeModulesSymlinkPreference({
              value: requestedRootNodeModulesSymlink,
            });
      const workspacePath = `${repositoryPath}/.stave/workspaces/${toWorkspaceFolderName({ branch: folderBranch, unique: true })}`;
      const workspaceId = buildImportedWorktreeWorkspaceId({
        repositoryPath,
        worktreePath: workspacePath,
      });
      const requestedBase = fromBranch?.trim() || current.defaultBranch || "main";
      const creationNotices: Array<{
        level: "success" | "warning";
        message: string;
      }> = [];
      const createWorktree = window.api?.sourceControl?.createWorktree;
      if (!pr && !createWorktree) {
        return { ok: false, message: i18n.t("workspace:worktreeCreationErrors.gitFailed") };
      }
      const runner = window.api?.terminal?.runCommand;
      const empty = createEmptyWorkspaceState();
      const seededTask: Task = {
        id: crypto.randomUUID(),
        title: (initialTaskTitle ?? "").trim() || i18n.t("workspace:appStoreWorkspaceCreateActions.newTask"),
        provider: initialTaskProvider ?? current.draftProvider,
        ...(initialTaskSourceContext ? { sourceContexts: [initialTaskSourceContext] } : {}),
        updatedAt: buildRecentTimestamp(),
        unread: false,
        archivedAt: null,
        controlMode: "interactive",
        controlOwner: "stave",
      };
      const snapshot = createWorkspaceSnapshot({
        activeTaskId: seededTask.id,
        tasks: [seededTask],
        messagesByTask: {
          [seededTask.id]: [],
        },
        promptDraftByTask: initialPromptDraft
          ? { ...empty.promptDraftByTask, [seededTask.id]: initialPromptDraft }
          : empty.promptDraftByTask,
        workspaceInformation,
        editorTabs: empty.editorTabs,
        activeEditorTabId: empty.activeEditorTabId,
        terminalTabs: empty.terminalTabs,
        activeTerminalTabId: empty.activeTerminalTabId,
        terminalDocked: empty.terminalDocked,
        cliSessionTabs: empty.cliSessionTabs,
        activeCliSessionTabId: empty.activeCliSessionTabId,
        activeSurface: { kind: "task", taskId: seededTask.id },
        providerSessionByTask: {
          [seededTask.id]: {},
        },
      });
      const persistInitialTask = () => persistWorkspaceSnapshot({
        workspaceId,
        workspaceName: workspaceDisplayName,
        creationOptions: { initCommand: workspaceInitCommand || undefined, useRootNodeModulesSymlink },
        activeTaskId: snapshot.activeTaskId,
        tasks: snapshot.tasks,
        messagesByTask: snapshot.messagesByTask,
        promptDraftByTask: snapshot.promptDraftByTask ?? {},
        workspaceInformation: workspaceInformation ?? snapshot.workspaceInformation,
        editorTabs: snapshot.editorTabs ?? [],
        activeEditorTabId: snapshot.activeEditorTabId ?? null,
        terminalTabs: snapshot.terminalTabs ?? [],
        activeTerminalTabId: snapshot.activeTerminalTabId ?? null,
        terminalDocked: snapshot.terminalDocked ?? false,
        cliSessionTabs: snapshot.cliSessionTabs ?? [],
        activeCliSessionTabId: snapshot.activeCliSessionTabId ?? null,
        activeSurface: snapshot.activeSurface ?? {
          kind: "task",
          taskId: snapshot.activeTaskId,
        },
        providerSessionByTask: snapshot.providerSessionByTask ?? {},
      });
      const publishAfterCheckout = background || onWorkspacePreparing !== undefined;
      let createdBranch = branchName;
      if (!publishAfterCheckout) await current.flushActiveWorkspaceSnapshot();
      if (get().repositoryPath !== repositoryPath) {
        return { ok: false, message: i18n.t("workspace:creationProgress.repositoryChanged") };
      }
      // Exact branch names can still be requested by internal callers and PR checkout.
      // The workspace id follows the branch, so a second creation of a branch still being
      // prepared would take over the first one's progress, retry and failure report.
      if (isWorkspaceCreationActive(useWorkspaceCreationStore.getState().byId[workspaceId])) {
        return { ok: false, message: i18n.t("workspace:creationProgress.alreadyPreparing", { name: workspaceDisplayName }) };
      }
      const progress = beginWorkspaceCreation(workspaceId, {
        taskTitle: seededTask.title,
        prompt: initialPromptDraft?.text,
        branch: branchName || undefined,
        setupCommand: workspaceInitCommand ? summarizeWorkspaceInitCommand({ command: workspaceInitCommand }) : undefined,
      });
      const publishWorkspace = (activate: boolean) => set((state) => {
        if (state.repositoryPath !== current.repositoryPath) {
          const repository = state.recentRepositories.find((entry) => entry.repositoryPath === current.repositoryPath);
          if (!repository) return state;
          return {
            recentRepositories: captureCurrentRepositoryState({
              ...repository,
              recentRepositories: state.recentRepositories,
              workspaces: repository.workspaces.some(({ id }) => id === workspaceId)
                ? repository.workspaces
                : [...repository.workspaces, { id: workspaceId, name: workspaceDisplayName, updatedAt: new Date().toISOString() }],
              workspaceBranchById: { ...repository.workspaceBranchById, [workspaceId]: createdBranch },
              workspacePathById: { ...repository.workspacePathById, [workspaceId]: workspacePath },
              workspaceDefaultById: { ...repository.workspaceDefaultById, [workspaceId]: false },
              archivedWorkspacePathsToRemove: [workspacePath],
            }),
            taskWorkspaceIdById: registerTaskWorkspaceOwnership({
              taskWorkspaceIdById: state.taskWorkspaceIdById,
              workspaceId,
              tasks: snapshot.tasks,
            }),
          };
        }
        const nextWorkspaces = state.workspaces.some(
          (workspace) => workspace.id === workspaceId,
        )
          ? state.workspaces
          : [
              ...state.workspaces,
              {
                id: workspaceId,
                name: workspaceDisplayName,
                updatedAt: new Date().toISOString(),
              },
            ];
        const nextBranchById = {
          ...state.workspaceBranchById,
          [workspaceId]: createdBranch,
        };
        const nextPathById = {
          ...state.workspacePathById,
          [workspaceId]: workspacePath,
        };
        const nextDefaultById = {
          ...state.workspaceDefaultById,
          [workspaceId]: false,
        };
        const activateHere = activate && state.activeWorkspaceId !== workspaceId;
        const activeWorkspaceId = activateHere ? workspaceId : state.activeWorkspaceId;
        const nextWorkspaceLastActiveAtById = activateHere
          ? stampWorkspaceActive({ current: state.workspaceLastActiveAtById, workspaceId })
          : state.workspaceLastActiveAtById;
        return {
          workspaces: nextWorkspaces,
          activeWorkspaceId,
          workspaceLastActiveAtById: nextWorkspaceLastActiveAtById,
          workspaceBranchById: nextBranchById,
          workspacePathById: nextPathById,
          workspaceDefaultById: nextDefaultById,
          recentRepositories: captureCurrentRepositoryState({
            recentRepositories: state.recentRepositories,
            repositoryPath: state.repositoryPath,
            repositoryName: state.repositoryName,
            defaultBranch: state.defaultBranch,
            workspaces: nextWorkspaces,
            activeWorkspaceId,
            workspaceBranchById: nextBranchById,
            workspacePathById: nextPathById,
            workspaceDefaultById: nextDefaultById,
            workspaceLastActiveAtById: nextWorkspaceLastActiveAtById,
            archivedWorkspacePathsToRemove: [workspacePath],
          }),
          taskWorkspaceIdById: registerTaskWorkspaceOwnership({
            taskWorkspaceIdById: state.taskWorkspaceIdById,
            workspaceId,
            tasks: snapshot.tasks,
          }),
          ...(activateHere && {
            workspaceSnapshotVersion: 0,
            workspaceRuntimeCacheById: saveActiveWorkspaceRuntimeCacheWithLensCleanup({ state }),
            activeAppSurface: WORKSPACE_APP_SURFACE,
            ...buildWorkspaceSessionState({ snapshot: { ...snapshot, workspaceInformation: workspaceInformation ?? snapshot.workspaceInformation } }),
            repositoryFiles: [],
          }),
        };
      });
      const activateWorkspace = () => {
        publishWorkspace(true);
        if (get().activeWorkspaceId === workspaceId) {
          void workspaceFsAdapter.setRoot?.({ rootPath: workspacePath, rootName: workspaceDisplayName, files: [] })?.catch(() => {});
        }
      };
      if (!publishAfterCheckout) activateWorkspace();
      onWorkspacePreparing?.(workspaceId);
      let checkoutCreated = false;
      let linkedDependencies = false;
      let registered = false;
      // The task step's one-time work (opening the workspace, its hook) ran;
      // a retry of a held first task only saves the registry and starts it.
      let taskPrepared = false;
      let firstTaskHeld = false;
      const taskStartup: { result?: KickoffWorkspaceResult } = {};
      const target = { workspaceId, taskId: seededTask.id };
      const recordTaskStartup = (startup: KickoffWorkspaceResult) => {
        taskStartup.result = startup;
        return startup;
      };
      // A retry finishes after this request answered with its failure, so the
      // retry returns the first task's warning (blocked, unconfirmed, deferred).
      const retryOutcome = () => {
        const startup = taskStartup.result;
        return startup?.noticeLevel === "warning" && startup.message
          ? { ...target, noticeLevel: "warning" as const, message: startup.message }
          : target;
      };
      try {
        await runWorkspaceCreationSteps(progress, {
          worktree: async () => {
            if (!checkoutCreated) {
              if (pr) {
                const checkout = window.api?.sourceControl?.checkoutWorkspacePr;
                if (!checkout) throw new Error(i18n.t("workspace:prCheckout.errors.lookupFailed"));
                const result = await checkout({
                  cwd: repositoryPath,
                  path: workspacePath,
                  reference: prReference ?? "",
                  branch: branchName || undefined,
                });
                if (!result.ok) throw new Error(describeWorkspacePrCheckoutError(result));

                const name = workspaceLabel || result.branch;
                workspaceDisplayName = name;
                createdBranch = result.branch;
                if (!publishAfterCheckout) set((state) => {
                  const updateRows = (rows: AppState["workspaces"]) => rows.map((row) =>
                    row.id === workspaceId ? { ...row, name } : row,
                  );
                  return {
                    ...(state.repositoryPath === repositoryPath && {
                      workspaces: updateRows(state.workspaces),
                      workspaceBranchById: { ...state.workspaceBranchById, [workspaceId]: result.branch },
                    }),
                    recentRepositories: state.recentRepositories.map((repository) =>
                      repository.repositoryPath === repositoryPath ? {
                        ...repository,
                        workspaces: updateRows(repository.workspaces),
                        workspaceBranchById: { ...repository.workspaceBranchById, [workspaceId]: result.branch },
                      } : repository,
                    ),
                  };
                });

                const latest = get();
                const liveInformation = latest.activeWorkspaceId === workspaceId
                  ? latest.workspaceInformation
                  : latest.workspaceRuntimeCacheById[workspaceId]?.workspaceInformation;
                workspaceInformation = upsertWorkspaceResourceInState({
                  current: liveInformation ?? snapshot.workspaceInformation ?? createEmptyWorkspaceInformation(),
                  input: { kind: "pull_request", title: result.title, url: result.url },
                }).state;
                if (!publishAfterCheckout) latest.applyExternalWorkspaceInformationUpdate({ workspaceId, workspaceInformation });
                if (latest.activeWorkspaceId === workspaceId) {
                  void workspaceFsAdapter.setRoot?.({ rootPath: workspacePath, rootName: name })?.catch(() => {});
                }
                if (result.fork) {
                  creationNotices.push({ level: "warning", message: i18n.t("workspace:prCheckout.forkPolicy") });
                }
                if (result.linkWarning !== undefined) {
                  creationNotices.push({ level: "warning", message: i18n.t("workspace:prCheckout.linkWarning") });
                }
              } else if (createWorktree) {
                let baseBranch = requestedBase;
                if (runner) {
                  const runGit = (commandArgs: string[]) => runner({
                    cwd: repositoryPath,
                    command: "git",
                    commandArgs,
                  });
                  const remoteTarget =
                    mode === "branch"
                      ? await resolveWorkspaceRemoteBaseBranchTarget({
                          baseBranch,
                          fromBranchKind,
                          verifyRef: async (ref) => (await runGit(["show-ref", "--verify", "--quiet", ref])).ok,
                        })
                      : null;
                  if (remoteTarget) {
                    const fetchResult = await runGit(["fetch", "--prune", "--", remoteTarget.remoteName]);
                    if (!fetchResult.ok) {
                      const localBranchProbe = await runGit(["show-ref", "--verify", "--quiet", `refs/heads/${remoteTarget.localBranch}`]);
                      const fallbackBranch = localBranchProbe.ok
                        ? remoteTarget.localBranch
                        : baseBranch;
                      baseBranch = fallbackBranch;
                      creationNotices.push({
                        level: "warning",
                        message: localBranchProbe.ok
                          ? i18n.t("workspace:appStoreWorkspaceCreateActions.couldNotRefreshValueCreatedTheWorkspace", { fromBranch: fromBranch, value1: remoteTarget.localBranch, value2: summarizeTerminalCommandDetail(
                              {
                                stderr: fetchResult.stderr,
                                stdout: fetchResult.stdout,
                                fallback: "git fetch failed.",
                              },
                            ) })
                          : i18n.t("workspace:appStoreWorkspaceCreateActions.couldNotRefreshValueCreatedTheWorkspace2", { fromBranch: fromBranch, value1: summarizeTerminalCommandDetail(
                              {
                                stderr: fetchResult.stderr,
                                stdout: fetchResult.stdout,
                                fallback: "git fetch failed.",
                              },
                            ) }),
                      });
                    }
                  }
                }
                const failure = await createWorktree({
                  cwd: repositoryPath,
                  branch: branchName,
                  path: workspacePath,
                  baseRef: mode === "branch" ? baseBranch : undefined,
                });
                if (failure) throw new Error(describeWorktreeCreationFailure(failure));
              }
              checkoutCreated = true;
            }
            await persistInitialTask();
          },
          copy: async () => {
            if (publishAfterCheckout) publishWorkspace(false);
            // Registration and file copying are independent. Both must settle
            // before setup and the first send can use the new workspace.
            const registration = registerCreatedWorkspace(get, workspaceId);
            if (pr) {
              registered = await registration;
              if (get().repositoryPath === repositoryPath) void get().fetchWorkspacePrStatus({ workspaceId });
              return { status: "skipped" };
            }
            const seed = window.api?.sourceControl?.seedWorktreeDependencies;
            if (!runner || !seed) {
              registered = await registration;
              return { status: "skipped" };
            }
            const [saved, result] = await Promise.all([registration, seed({ sourcePath: repositoryPath, workspacePath, skipRootNodeModules: useRootNodeModulesSymlink })
              .catch(() => ({ status: "fallback" as const }))]);
            registered = saved;
            if (result.status === "fallback") {
              const detail = i18n.t("workspace:dependencyCopyFallback");
              creationNotices.push({ level: "warning", message: detail });
              return { status: "skipped" };
            }
            return { status: result.status === "skipped" ? "skipped" : "complete" };
          },
          setup: async () => {
            if (!workspaceInitCommand && !useRootNodeModulesSymlink) return { status: "skipped" };
            if (!runner) throw new Error(i18n.t("workspace:creationProgress.commandUnavailable"));
            if (useRootNodeModulesSymlink && !linkedDependencies) {
              const result = await runner({
                cwd: workspacePath,
                command: buildWorkspaceRootNodeModulesSymlinkCommand({ repositoryPath }),
              });
              if (!result.ok) throw new Error(i18n.t("workspace:appStoreWorkspaceCreateActions.linkingTheSharedRootNodeModulesFailed", {
                value1: summarizeTerminalCommandDetail({ ...result, fallback: i18n.t("workspace:creationProgress.commandFailed") }),
              }));
              linkedDependencies = true;
              creationNotices.push({
                level: "success",
                message: i18n.t("workspace:appStoreWorkspaceCreateActions.linkedNodeModulesFromTheRepositoryRoot"),
              });
            }
            if (!workspaceInitCommand) return;
            const result = await runner({ cwd: workspacePath, command: workspaceInitCommand });
            const summarizedCommand = summarizeWorkspaceInitCommand({ command: workspaceInitCommand });
            if (!result.ok) {
              const failure = (value1: string | undefined) => i18n.t("workspace:appStoreWorkspaceCreateActions.thePostCreateCommandFailedValueValue", {
                summarizedCommand, value1: value1 || i18n.t("workspace:creationProgress.commandFailed"),
              });
              const firstLine = (output: string) => output.split("\n").find((line) => line.trim())?.trim();
              // The log keeps output in order with the error last, so its kept tail holds the
              // error. The reason names the error itself: stderr's first line, else stdout's last.
              throw new WorkspaceCreationStepError(
                failure([result.stdout, result.stderr].filter(Boolean).join("\n").trim().slice(-16_384)),
                failure(firstLine(result.stderr) ?? result.stdout.split("\n").filter((line) => line.trim()).at(-1)?.trim()),
              );
            }
            creationNotices.push({
              level: "success",
              message: i18n.t("workspace:appStoreWorkspaceCreateActions.ranThePostCreateCommandValue", { summarizedCommand }),
            });
          },
          task: async () => {
            if (!taskPrepared) {
              taskPrepared = true;
              if (background && startInitialTask) {
                set((state) => {
                  if (state.activeWorkspaceId === workspaceId || state.workspaceRuntimeCacheById[workspaceId]) return state;
                  return {
                    workspaceRuntimeCacheById: {
                      ...state.workspaceRuntimeCacheById,
                      [workspaceId]: buildWorkspaceSessionState({
                        snapshot: { ...snapshot, workspaceInformation: workspaceInformation ?? snapshot.workspaceInformation },
                      }),
                    },
                  };
                });
              }
              if (publishAfterCheckout && !background) {
                const stillOnSource = () => get().repositoryPath === repositoryPath &&
                  get().activeWorkspaceId === current.activeWorkspaceId;
                if (stillOnSource()) {
                  await get().flushActiveWorkspaceSnapshot();
                  if (stillOnSource()) activateWorkspace();
                }
                onWorkspaceReady?.(workspaceId);
              }
              if (get().activeWorkspaceId === workspaceId && workspaceFsAdapter.getRootPath?.() === workspacePath) {
                void workspaceFsAdapter.listFiles().then((files) => {
                  set((state) => state.activeWorkspaceId === workspaceId ? {
                    repositoryFiles: files,
                    workspaceFileCacheByPath: rememberCachedWorkspaceFiles({
                      workspaceFileCacheByPath: state.workspaceFileCacheByPath, workspacePath, files, retainPaths: [repositoryPath],
                    }),
                  } : state);
                }).catch(() => {});
              }
              if (!pr) runScriptHookInBackground({
                workspaceId, trigger: "task.created", taskId: seededTask.id, taskTitle: seededTask.title,
              });
            }
            if (!startInitialTask) return { status: "skipped" };
            // The host finds the task only through the saved registry, so an
            // unsaved one would refuse the first run. Hold it, unsent, until a
            // retry saves the registry; a task already started is never sent again.
            if (!registered) registered = await registerCreatedWorkspace(get, workspaceId);
            if (!registered) {
              const reason = i18n.t("workspace:creationProgress.registryHeld");
              firstTaskHeld = true;
              throw new WorkspaceFirstTaskHeldError(reason, reason);
            }
            if (firstTaskHeld && firstTaskMayHaveStarted(get, target)) return { status: "skipped" };
            if (!background && publishAfterCheckout && get().activeWorkspaceId !== workspaceId) {
              // The user moved to another workspace during preparation. This workspace's task is
              // not loaded there, so a send could land in the open workspace instead.
              recordTaskStartup(await startInitialTask(target, { deferSend: true }));
              return { status: "skipped" };
            }
            const startup = recordTaskStartup(await startInitialTask(target));
            // Kickoff surfaces a failed or unconfirmed send through its warning.
            if (startup.startup !== "started" && startup.startup !== "queued") return { status: "skipped" };
          },
        }, retryOutcome);
      } catch (error) {
        return { ok: false, ...target, message: error instanceof Error ? error.message : String(error) };
      }
      const notice = buildWorkspaceCreationNotice({ notices: creationNotices });
      const startup = taskStartup.result;
      if (startup?.noticeLevel === "warning") {
        return { ...startup, ...target, message: [notice?.message, startup.message].filter(Boolean).join("\n") };
      }
      return { ok: true, ...target, ...notice, startup: startup?.startup };
    },
    kickoffWorkspace: (input) => runWorkspaceKickoff({ input, getState: get }),
    importWorkspaceFromWorktree: async ({ worktreePath, label, background }) => {
      const trimmedInput = worktreePath.trim();
      if (!trimmedInput) {
        return { ok: false, message: i18n.t("workspace:appStoreWorkspaceCreateActions.worktreePathIsRequired") };
      }

      const current = get();
      const repositoryPath = current.repositoryPath;
      if (!repositoryPath) {
        return {
          ok: false,
          message: i18n.t("workspace:appStoreWorkspaceCreateActions.openARepositoryBeforeLinkingAWorktree"),
        };
      }
      const runner = window.api?.terminal?.runCommand;
      if (!runner) {
        return {
          ok: false,
          message:
            i18n.t("workspace:appStoreWorkspaceCreateActions.linkingAWorktreeRequiresTheTerminalBridge"),
        };
      }

      const toplevelResult = await runner({
        cwd: repositoryPath,
        command: `git -C ${toShellPathArgument({ path: trimmedInput })} rev-parse --show-toplevel`,
      });
      if (!toplevelResult.ok) {
        return {
          ok: false,
          message: summarizeTerminalCommandDetail({
            stderr: toplevelResult.stderr,
            stdout: toplevelResult.stdout,
            fallback: "The path is not inside a git worktree.",
          }),
        };
      }
      const gitWorktreeRoot = toplevelResult.stdout.trim();
      if (!gitWorktreeRoot) {
        return {
          ok: false,
          message: i18n.t("workspace:appStoreWorkspaceCreateActions.couldNotResolveTheWorktreeRootFor"),
        };
      }
      // Git reports the toplevel with symbolic links resolved; the listed
      // entry carries the repository's registered form of the same path.
      // Worktrees registered in this checkout survive stale cleanup via
      // `git worktree list`; external ones need the linked-path exemption.
      const listedWorktree = findListedWorktree(
        (await listRepositoryWorktrees({ repositoryPath, run: runner })) ?? [],
        gitWorktreeRoot,
      );
      const isExternalWorktree = !listedWorktree;
      const worktreeRoot = listedWorktree?.path ?? gitWorktreeRoot;
      const comparableWorktreeRoot = normalizeComparablePath(worktreeRoot);
      // Both forms of the path: a workspace saved under Git's resolved form is the same checkout.
      const comparableWorktreePaths = listedWorktree ? worktreeComparablePaths(listedWorktree) : [comparableWorktreeRoot];
      if (comparableWorktreePaths.includes(normalizeComparablePath(repositoryPath))) {
        return {
          ok: false,
          message:
            i18n.t("workspace:appStoreWorkspaceCreateActions.thatPathIsTheRepositoryRootWhich"),
        };
      }
      const existingWorkspaceId = Object.entries(
        current.workspacePathById,
      ).find(
        ([workspaceId, registeredPath]) =>
          comparableWorktreePaths.includes(normalizeComparablePath(registeredPath)) &&
          current.workspaces.some((workspace) => workspace.id === workspaceId),
      )?.[0];
      if (existingWorkspaceId) {
        if (!background) await get().switchWorkspace({ workspaceId: existingWorkspaceId });
        return {
          ok: true,
          noticeLevel: "success",
          ...(background ? { workspaceId: existingWorkspaceId } : {}),
          message:
            i18n.t("workspace:appStoreWorkspaceCreateActions.thatWorktreeIsAlreadyRegisteredAsA"),
        };
      }

      const branchResult = await runner({
        cwd: repositoryPath,
        command: `git -C ${JSON.stringify(worktreeRoot)} rev-parse --abbrev-ref HEAD`,
      });
      const branchName = branchResult.ok ? branchResult.stdout.trim() : "";
      if (!branchName || branchName === "HEAD") {
        return {
          ok: false,
          message:
            i18n.t("workspace:appStoreWorkspaceCreateActions.theWorktreeHasNoCheckedOutBranch"),
        };
      }

      const workspaceDisplayName =
        label?.trim() ||
        resolveImportedWorktreeName({
          branch: branchName,
          worktreePath: worktreeRoot,
        });
      const workspaceId = buildImportedWorktreeWorkspaceId({
        repositoryPath,
        worktreePath: worktreeRoot,
      });
      const cleanup = window.api?.workspaceCleanup;
      const archived = (await cleanup?.listArchived?.() ?? []).find(row =>
        row.repositoryPath === repositoryPath && comparableWorktreePaths.includes(normalizeComparablePath(row.path)));
      if (archived && cleanup) {
        const restored = await runWorkspaceCleanupAction(cleanup, { action: "restore", workspaceId: archived.id, repositoryPath });
        if (!restored.ok) return { ok: false, message: i18n.t("workspace:cleanupCenter.unavailable") };
        const { refreshWorkspaceCleanupRegistry } = await import("@/store/workspace-cleanup-sync");
        await refreshWorkspaceCleanupRegistry();
        if (!background) await get().switchWorkspace({ workspaceId: archived.id });
        return { ok: true, ...(background ? { workspaceId: archived.id } : {}) };
      }
      const creationNotices: Array<{
        level: "success" | "warning";
        message: string;
      }> = [];

      const comparableWorkspacesDir = normalizeComparablePath(
        `${repositoryPath}/.stave/workspaces`,
      );
      if (
        comparableWorkspacesDir &&
        !comparableWorktreeRoot.startsWith(`${comparableWorkspacesDir}/`)
      ) {
        await runner({
          cwd: repositoryPath,
          command: "mkdir -p .stave/workspaces",
        });
        const symlinkPath = buildLinkedWorktreeSymlinkPath({
          repositoryPath,
          worktreePath: worktreeRoot,
        });
        const linkResult = await runner({
          cwd: repositoryPath,
          command: `ln -sfn ${JSON.stringify(worktreeRoot)} ${JSON.stringify(symlinkPath)}`,
        });
        if (linkResult.ok) {
          creationNotices.push({
            level: "success",
            message: i18n.t("workspace:appStoreWorkspaceCreateActions.linkedTheWorktreeIntoStaveWorkspacesVia"),
          });
        } else {
          creationNotices.push({
            level: "warning",
            message: i18n.t("workspace:appStoreWorkspaceCreateActions.theWorkspaceWasRegisteredButCreatingThe", { value1: summarizeTerminalCommandDetail(
              {
                stderr: linkResult.stderr,
                stdout: linkResult.stdout,
                fallback: "Command failed.",
              },
            ) }),
          });
        }
      }

      // The user explicitly re-linked this worktree; drop any archive
      // tombstone so discovery and registration stop skipping it.
      for (const path of comparableWorktreePaths) {
        if (path) archivedWorktreePaths.delete(path);
      }

      const empty = createEmptyWorkspaceState();
      const seededTask: Task = {
        id: crypto.randomUUID(),
        title: i18n.t("workspace:appStoreWorkspaceCreateActions.newTask"),
        provider: current.draftProvider,
        updatedAt: buildRecentTimestamp(),
        unread: false,
        archivedAt: null,
        controlMode: "interactive",
        controlOwner: "stave",
      };
      const snapshot = createWorkspaceSnapshot({
        activeTaskId: seededTask.id,
        tasks: [seededTask],
        messagesByTask: {
          [seededTask.id]: [],
        },
        promptDraftByTask: empty.promptDraftByTask,
        editorTabs: empty.editorTabs,
        activeEditorTabId: empty.activeEditorTabId,
        terminalTabs: empty.terminalTabs,
        activeTerminalTabId: empty.activeTerminalTabId,
        terminalDocked: empty.terminalDocked,
        cliSessionTabs: empty.cliSessionTabs,
        activeCliSessionTabId: empty.activeCliSessionTabId,
        activeSurface: { kind: "task", taskId: seededTask.id },
        providerSessionByTask: {
          [seededTask.id]: {},
        },
      });
      await persistWorkspaceSnapshot({
        workspaceId,
        workspaceName: workspaceDisplayName,
        activeTaskId: snapshot.activeTaskId,
        tasks: snapshot.tasks,
        messagesByTask: snapshot.messagesByTask,
        promptDraftByTask: snapshot.promptDraftByTask ?? {},
        editorTabs: snapshot.editorTabs ?? [],
        activeEditorTabId: snapshot.activeEditorTabId ?? null,
        terminalTabs: snapshot.terminalTabs ?? [],
        activeTerminalTabId: snapshot.activeTerminalTabId ?? null,
        terminalDocked: snapshot.terminalDocked ?? false,
        cliSessionTabs: snapshot.cliSessionTabs ?? [],
        activeCliSessionTabId: snapshot.activeCliSessionTabId ?? null,
        activeSurface: snapshot.activeSurface ?? {
          kind: "task",
          taskId: snapshot.activeTaskId,
        },
        providerSessionByTask: snapshot.providerSessionByTask ?? {},
      });
      const workspaceState = buildWorkspaceSessionState({ snapshot });

      let files = current.repositoryFiles;
      if (!background) {
        try {
          await workspaceFsAdapter.setRoot?.({
            rootPath: worktreeRoot,
            rootName: workspaceDisplayName,
          });
          files = await workspaceFsAdapter.listFiles();
        } catch {
          // Keep workspace registration and use the existing file list as fallback.
        }
      }

      set((state) => {
        const project = state.repositoryPath === repositoryPath
          ? state
          : state.recentRepositories.find((entry) => entry.repositoryPath === repositoryPath);
        if (!project) return state;
        const nextWorkspaces = project.workspaces.some(
          (workspace) => workspace.id === workspaceId,
        )
          ? project.workspaces
          : [
              ...project.workspaces,
              {
                id: workspaceId,
                name: workspaceDisplayName,
                updatedAt: new Date().toISOString(),
              },
            ];
        const nextBranchById = {
          ...project.workspaceBranchById,
          [workspaceId]: branchName,
        };
        const nextPathById = {
          ...project.workspacePathById,
          [workspaceId]: worktreeRoot,
        };
        const nextDefaultById = {
          ...project.workspaceDefaultById,
          [workspaceId]: false,
        };
        const activate = !background && state.repositoryPath === repositoryPath;
        const activeWorkspaceId = activate ? workspaceId : project.activeWorkspaceId;
        const workspaceLastActiveAtById = activate
          ? stampWorkspaceActive({ current: state.workspaceLastActiveAtById, workspaceId })
          : project.workspaceLastActiveAtById;
        const projectPatch = {
          workspaces: nextWorkspaces,
          activeWorkspaceId,
          workspaceBranchById: nextBranchById,
          workspacePathById: nextPathById,
          workspaceDefaultById: nextDefaultById,
          workspaceLastActiveAtById,
        };
        const recentRepositories = captureCurrentRepositoryState({
          ...project,
          ...projectPatch,
          recentRepositories: state.recentRepositories,
          archivedWorkspacePathsToRemove: [worktreeRoot, ...(listedWorktree?.gitPath ? [listedWorktree.gitPath] : [])],
          ...(isExternalWorktree ? { linkedWorkspacePathsToAdd: [worktreeRoot] } : {}),
        });
        const registration = {
          ...(project.workspaces === nextWorkspaces ? {} : forgetWorkspacePins(state.settings, new Set([workspaceId]))),
          recentRepositories,
          ...(state.repositoryPath === repositoryPath ? projectPatch : {}),
        };
        if (!activate) return registration;
        return {
          ...registration,
          workspaceSnapshotVersion: 0,
          workspaceFileCacheByPath: rememberCachedWorkspaceFiles({
            workspaceFileCacheByPath: state.workspaceFileCacheByPath,
            workspacePath: worktreeRoot,
            files,
            retainPaths: [state.repositoryPath],
          }),
          // Saved here, not before the awaits above: turns in the outgoing
          // workspace and cached ones kept running while it was created.
          workspaceRuntimeCacheById:
            saveActiveWorkspaceRuntimeCacheWithLensCleanup({ state }),
          activeAppSurface: WORKSPACE_APP_SURFACE,
          taskWorkspaceIdById: registerTaskWorkspaceOwnership({
            taskWorkspaceIdById: state.taskWorkspaceIdById,
            workspaceId,
            tasks: workspaceState.tasks,
          }),
          ...workspaceState,
          repositoryFiles: files,
        };
      });
      await registerCreatedWorkspace(get, workspaceId);
      runScriptHookInBackground({
        workspaceId,
        trigger: "task.created",
        taskId: seededTask.id,
        taskTitle: seededTask.title,
      });
      const creationNotice = buildWorkspaceCreationNotice({
        notices: creationNotices,
      });
      return {
        ok: true,
        ...(background ? { workspaceId, taskId: seededTask.id } : {}),
        ...(creationNotice ?? {
          noticeLevel: "success",
          message: i18n.t("workspace:appStoreWorkspaceCreateActions.linkedWorktreeValueOnBranchValue", { worktreeRoot, branchName }),
        }),
      };
    },
    continueWorkspaceFromSummary: async ({
      name,
      baseBranch: requestedBaseBranch,
      target,
    }) => {
      if (target === "here") {
        return continueWorkspaceOnNewBranch({ get, set, name, baseBranch: requestedBaseBranch });
      }
      const current = get();
      const sourceWorkspaceId = current.activeWorkspaceId;
      if (!sourceWorkspaceId) {
        return {
          ok: false,
          message: i18n.t("workspace:appStoreWorkspaceCreateActions.selectAWorkspaceBeforeContinuing"),
        };
      }
      if (current.workspaceDefaultById[sourceWorkspaceId]) {
        return {
          ok: false,
          message:
            i18n.t("workspace:appStoreWorkspaceCreateActions.theDefaultWorkspaceCannotBeContinuedInto"),
        };
      }

      const sourceWorkspace =
        current.workspaces.find(
          (workspace) => workspace.id === sourceWorkspaceId,
        ) ?? null;
      const sourceWorkspaceName =
        sourceWorkspace?.name ??
        current.workspaceBranchById[sourceWorkspaceId] ??
        "workspace";
      const sourceWorkspacePath =
        current.workspacePathById[sourceWorkspaceId] ??
        current.repositoryPath ??
        "";
      const sourceBranch =
        current.workspaceBranchById[sourceWorkspaceId] ?? sourceWorkspaceName;
      const sourcePrInfo =
        current.workspacePrInfoById[sourceWorkspaceId] ?? null;
      const defaultBaseBranch = current.defaultBranch.trim() || "main";
      const remoteBaseBranch =
        requestedBaseBranch?.trim() || `origin/${defaultBaseBranch}`;
      const remoteSeparatorIndex = remoteBaseBranch.indexOf("/");
      const remoteTarget =
        remoteSeparatorIndex > 0
          ? {
              remoteName: remoteBaseBranch.slice(0, remoteSeparatorIndex),
              localBranch: remoteBaseBranch.slice(remoteSeparatorIndex + 1),
            }
          : null;
      let baseBranch = remoteBaseBranch;
      const activeTask =
        current.tasks.find((task) => task.id === current.activeTaskId) ??
        current.tasks[0] ??
        null;
      const notes = current.workspaceInformation.notes.trim();
      const openTodos = current.workspaceInformation.todos
        .filter((todo) => !todo.completed && todo.text.trim().length > 0)
        .map((todo) => todo.text.trim());

      const runCommand = window.api?.terminal?.runCommand;
      const getHistory = window.api?.sourceControl?.getHistory;
      const setupWarnings: string[] = [];
      let diffStat = "";
      let changedFiles: string[] = [];
      let recentCommitSubjects: string[] = [];

      if (runCommand && sourceWorkspacePath) {
        if (remoteTarget) {
          const fetchBaseResult = await runCommand({
            cwd: sourceWorkspacePath,
            command: `git fetch ${remoteTarget.remoteName} --prune`,
          });
          if (!fetchBaseResult.ok) {
            baseBranch = remoteTarget.localBranch;
            setupWarnings.push(
              `Could not refresh \`${remoteBaseBranch}\`; continued from local \`${remoteTarget.localBranch}\` instead.`,
            );
          }
        }

        const diffStatResult = await runCommand({
          cwd: sourceWorkspacePath,
          command: `git diff --stat ${JSON.stringify(baseBranch)}...HEAD`,
        });
        if (diffStatResult.ok) {
          diffStat = (diffStatResult.stdout || "").trim();
        }

        const changedFilesResult = await runCommand({
          cwd: sourceWorkspacePath,
          command: `git diff --name-only ${JSON.stringify(baseBranch)}...HEAD`,
        });
        if (changedFilesResult.ok) {
          changedFiles = (changedFilesResult.stdout || "")
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean);
        }
      }

      if (getHistory && sourceWorkspacePath) {
        try {
          const historyResult = await getHistory({
            cwd: sourceWorkspacePath,
            limit: 8,
          });
          if (historyResult.ok) {
            recentCommitSubjects = historyResult.items
              .map((item) => item.subject.trim())
              .filter(Boolean);
          }
        } catch {
          // Keep the continuation brief deterministic even when git history is unavailable.
        }
      }

      const summaryFilePath = buildWorkspaceContinueSummaryFilePath({
        sourceBranch,
      });
      const summaryMarkdown = buildWorkspaceContinueSummaryMarkdown({
        generatedAt: new Date().toISOString(),
        sourceWorkspaceName,
        sourceBranch,
        baseBranch,
        pr: sourcePrInfo?.pr
          ? {
              number: sourcePrInfo.pr.number,
              title: sourcePrInfo.pr.title,
              url: sourcePrInfo.pr.url,
              status: sourcePrInfo.derived,
            }
          : undefined,
        activeTaskTitle: activeTask?.title,
        notes,
        openTodos,
        changedFiles,
        recentCommitSubjects,
        diffStat,
      });

      const creationResult = await get().createWorkspace({
        name,
        mode: "branch",
        fromBranch: baseBranch,
        initialTaskTitle: i18n.t("workspace:appStoreWorkspaceCreateActions.continueFromValue", { sourceWorkspaceName: sourceWorkspaceName }),
      });
      if (!creationResult.ok) {
        return creationResult;
      }

      const next = get();
      const targetWorkspaceId = next.activeWorkspaceId;
      const targetWorkspacePath =
        next.workspacePathById[targetWorkspaceId] ?? next.repositoryPath ?? "";
      const warnings: string[] = [...setupWarnings];
      let attachedSummary = false;

      if (targetWorkspacePath) {
        try {
          await workspaceFsAdapter.setRoot?.({
            rootPath: targetWorkspacePath,
            rootName: next.repositoryName ?? sourceWorkspaceName,
            files: next.repositoryFiles,
          });

          const createDirectoryResult =
            await workspaceFsAdapter.createDirectory({
              directoryPath: ".stave/context",
            });
          if (
            !createDirectoryResult.ok &&
            !createDirectoryResult.alreadyExists
          ) {
            warnings.push(
              createDirectoryResult.stderr ||
                "Could not create the continuation brief directory.",
            );
          } else {
            const createFileResult = await workspaceFsAdapter.createFile({
              filePath: summaryFilePath,
            });
            if (!createFileResult.ok && !createFileResult.alreadyExists) {
              warnings.push(
                createFileResult.stderr ||
                  "Could not create the continuation brief file.",
              );
            } else {
              const writeSummaryResult = await workspaceFsAdapter.writeFile({
                filePath: summaryFilePath,
                content: summaryMarkdown,
              });
              if (!writeSummaryResult.ok) {
                warnings.push("Could not write the continuation brief file.");
              } else {
                attachedSummary = true;
                set((state) => ({
                  repositoryFiles:
                    workspaceFsAdapter.getKnownFiles().length > 0
                      ? workspaceFsAdapter.getKnownFiles()
                      : state.repositoryFiles,
                }));
              }
            }
          }
        } catch (error) {
          warnings.push(
            error instanceof Error
              ? error.message
              : "Could not prepare the continuation brief file.",
          );
        }
      } else {
        warnings.push(
          "The new workspace path is unavailable, so the continuation brief could not be created.",
        );
      }

      const continuedTaskId = get().activeTaskId;
      if (continuedTaskId && attachedSummary) {
        get().updatePromptDraft({
          taskId: continuedTaskId,
          patch: {
            attachedFilePaths: [summaryFilePath],
          },
        });
      }

      const resultMessages = [
        creationResult.message?.trim() ?? "",
        attachedSummary
          ? `Attached \`${summaryFilePath}\` to the new task draft.`
          : "",
        warnings.length > 0 ? warnings.join(" ") : "",
      ].filter(Boolean);

      return {
        ok: true,
        noticeLevel:
          warnings.length > 0 || creationResult.noticeLevel === "warning"
            ? "warning"
            : "success",
        message: resultMessages.join(" "),
      };
    },
  };
}
