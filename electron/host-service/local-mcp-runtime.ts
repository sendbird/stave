import { ProviderDecisionDeliveryError } from "../providers/provider-decision-delivery-error";
import { archiveWorkspacePlanFiles } from "../shared/workspace-plan-archive";
import { createGitWorktree, runWorkspaceGit } from "../shared/git-worktree-create";
import { WorktreeCreationError, type WorktreeCreationFailure } from "../../src/lib/git-worktree-creation";
import { NotificationTaskStatusArgsSchema } from "../../src/lib/notifications/native-notification-contract";
import { delegatedTaskRulesFor } from "../../src/lib/runs/delegated-task";
import { buildQuestionReply, type QuestionReply } from "../../src/lib/question-reply";
import { parseGitWorktrees } from "../../src/lib/source-control-worktrees";
import { runWorkspacePreparation, WorkspacePreparationError } from "./workspace-preparation";
import { seedWorktreeDependencies } from "./worktree-dependencies";
import { i18n } from "../../src/i18n/runtime";
import { respondHostUserInput, type HostUserInputArgs } from "./host-user-input";
import type { RunQuestionAnswer } from "./run-question-answer";
import type { AgentRunInitialContext } from "../../src/lib/agent-runs/initial-context";
import { currentProviderAccountId } from "../provider-accounts/runtime-scope";
import { capSpawnedTurnOptions } from "../../src/lib/policy/turn-policy";
import { taskControlGate } from "./task-control-gate";
import { attachTurnReceiptToSession } from "./local-mcp-turn-receipt-projection";
import { displayTurnReceipt } from "../../src/lib/providers/turn-terminal-receipt";
import { ChatMessageSchema } from "../../src/lib/task-context/schemas";
import { mergeDurableSourceContexts, withoutTurnScopedContexts } from "../../src/lib/task-context/turn-scoped-context";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { buildCanonicalConversationRequest } from "../../src/lib/providers/canonical-request";
import { loadResumeHistory } from "../../src/lib/providers/resume-history";
import { getDefaultModelForProvider } from "../../src/lib/providers/model-catalog";
import { addIdleTask, resolveTaskModel } from "./idle-task";
import { resolveTurnModelInfo } from "../../src/lib/providers/turn-model-info";
import { getTurnProviderSessionCursor } from "../../src/lib/providers/provider-sessions";
import type {
  CanonicalRetrievedContextPart,
  NormalizedProviderEvent,
  ProviderId,
  ProviderRuntimeOptions,
} from "../../src/lib/providers/provider.types";
import { collectDelegatedTaskAnswersForTurn, listDelegatedTaskSummaries } from "./delegated-task-signals";
import { resolveReviewTurnNotification } from "./review-turn-notification";
import {
  describeInteractionAttribution,
  publishesInteractionNotifications,
} from "./delegated-attention";
import { buildDelegatedTaskReceiptsRetrievedContext, latestTurnStartedAt } from "../../src/lib/task-context/delegated-task-receipts";
import { buildCurrentTaskAwarenessRetrievedContextParts } from "../../src/lib/task-context/current-task-awareness";
import { carryRendererOwnedShellFields } from "../persistence/task-turn-delta";
import { toPersistenceTurnUsage } from "../persistence/turn-usage";
import type { PersistenceTurnUsage } from "../persistence/types";
import type { AppNotificationCreateInput } from "../../src/lib/notifications/notification.types";
import {
  repositoryLocalMcpTaskTurnActivityEvent,
  type LocalMcpTaskTurnUpdate,
} from "../../src/lib/local-mcp/task-turn-update";
import type { LocalMcpWorkspaceChange } from "../../src/lib/local-mcp/workspace-change";
import {
  applyDetectedWorkspaceResources,
  detectWorkspaceResourcesInText,
  shouldAutoFillWorkspaceInformation,
  type WorkspaceInformationState,
} from "../../src/lib/workspace-information";
import {
  createLocalMcpWorkspaceInformation,
  type WorkspaceInformationMutationResult,
} from "./local-mcp-workspace-information";
export type { WorkspaceInformationMutationResult } from "./local-mcp-workspace-information";
import {
  formatWorkspaceInformationReferencesContext,
  type WorkspaceInformationReference,
} from "../../src/lib/workspace-information-references";
import {
  buildPendingProviderTurnState,
  buildRecentTimestamp,
} from "../../src/store/chat-state-helpers";
import {
  applyApprovalState,
  applyUserInputState,
  normalizeProviderTimeoutMs,
} from "../../src/store/editor.utils";
import { buildApprovalResolution } from "../../src/lib/approvals/approval-resolution";
import {
  buildRepositoryDefaultWorkspaceId,
  buildImportedWorktreeWorkspaceId,
  buildWorkspaceCreationNotice,
  buildWorkspaceRootNodeModulesSymlinkCommand,
  normalizeRepositoryDisplayName,
  normalizeRepositoryWorkspaceRootNodeModulesSymlinkPreference,
  normalizeRecentRepositoryStates,
  normalizeWorkspaceInitCommand,
  resolveCurrentRepositoryDefaultWorkspaceId,
  resolveRepositoryNameFromPath,
  resolveRepositoryWorkspaceInitCommand,
  resolveRepositoryWorkspaceRootNodeModulesSymlinkPreference,
  resolveWorkspaceRemoteBaseBranchTarget,
  sanitizeBranchName,
  summarizeTerminalCommandDetail,
  summarizeWorkspaceInitCommand,
  toWorkspaceFolderName,
  withWorkspaceBranchSuffix,
  type RecentRepositoryState,
} from "../../src/store/repository.utils";
import {
  buildWorkspaceSessionState,
  buildWorkspaceSessionStateFromShell,
  createEmptyWorkspaceState,
  createWorkspaceSnapshot,
  defaultWorkspaceName,
  interruptActiveTaskTurns,
  type WorkspaceSessionState,
} from "../../src/store/workspace-session-state";
import {
  MAX_LOADED_TASK_MESSAGES,
  trimLoadedTaskMessages,
} from "../../src/store/task-message-loading";
import { trimPersistedMessageWindow } from "../../src/store/resident-message-budget";
import { captureResultEvidence } from "../../src/lib/reviews/result-evidence";
import { applyProviderEventsToWorkspaceSession } from "../../src/store/workspace-turn-replay";
import { collectChangedMessages, createHostTaskSteerCoordinator } from "./host-task-steer";
import { savePromptOrRevert } from "./unsaved-turn-rollback";
import {
  findPendingApprovalMessageByRequestId,
  findPendingUserInputMessageByRequestId,
} from "../../src/store/provider-message.utils";
import { describePendingRequests, findPendingApprovals, findPendingUserInputs, type HostApprovalArgs } from "./local-mcp-pending";
import { managedTaskStopRefusal, summarizeWorkspaceTasks, WORKSPACE_TASK_LIST_PENDING_SCAN, type ManagedTaskStopRefusal, type WorkspaceTaskListArgs } from "./local-mcp-task-list";
import type {
  ChatMessage,
  Task,
  TaskControlMode,
  TaskControlOwner,
} from "../../src/types/chat";
import {
  findWorkspaceTaskOrThrow,
  isExternallyManagedTask,
  isTaskManaged,
  MANAGED_TASK_STOP_NOTICE,
  reconcileTasksWithPersistedArchival,
  reconcileTasksWithPersistedTitles,
} from "../../src/lib/tasks";
import {
  hostTurnResponseStyle,
  MANAGED_TASK_APPROVAL_TIMEOUT_MS,
  resolveManagedTaskRuntimeOptions,
  userSettingsPermissionOptions,
} from "../../src/lib/providers/managed-task-runtime";
import { REPLY_LANGUAGE_CONTEXT_SOURCE_ID, REPLY_LANGUAGE_RULE, statesReplyLanguage } from "../../src/lib/supervision/reply-language";
import { withManagedApprovalDeadline } from "./managed-approval-deadline";
import { ensureHostServicePersistenceReady } from "./persistence";
import { findWorkspaceRegistration, upsertRegisteredRepository, withCreatedWorkspace, withDefaultWorkspace } from "./repository-registry-update";
import { recordTurnWorkspaceDocuments } from "./turn-workspace-documents";
import {
  RepositoryMemoryContentSchema,
  RepositoryMemoryKindSchema,
  resolveRepositoryMemoryConfidence,
  type RepositoryMemory,
  type RepositoryMemoryKind,
} from "../../src/lib/repository-memory";
import { buildRepositoryMemoryPartForTurn } from "./local-mcp-repository-memory";
import { createKeyedAsyncQueue } from "./keyed-async-queue";
import {
  createLocalMcpTurnJournal,
  projectTurnStatus,
} from "./local-mcp-turn-journal";
import { providerRuntime } from "../providers/runtime";
import type { BridgeEvent } from "../providers/types";
import { turnPullRequestEvidence } from "./turn-pr-evidence";
import { runCommand } from "../main/utils/command";
import { buildTurnHandoffContextPart } from "../../src/lib/task-context/handoff-delivery";

export interface RegisteredWorkspaceInfo {
  id: string;
  name: string;
  updatedAt: string;
  path: string;
  branch: string;
  isDefault: boolean;
}

export interface RegisteredRepositoryInfo {
  repositoryPath: string;
  repositoryName: string;
  defaultBranch: string;
  activeWorkspaceId: string;
  defaultWorkspaceId: string;
  workspaces: RegisteredWorkspaceInfo[];
}

export interface CreatedWorkspaceInfo {
  workspaceId: string;
  workspaceName: string;
  workspacePath: string;
  branch: string;
  repositoryPath: string;
  repositoryName: string;
  noticeLevel?: "success" | "warning";
  message?: string;
}

export interface TaskRunResult {
  workspaceId: string;
  taskId: string;
  taskTitle: string;
  turnId: string;
  provider: ProviderId;
  model: string;
}

export interface TaskStatusResult {
  workspaceId: string;
  taskId: string;
  title: string;
  provider: ProviderId;
  updatedAt: string;
  activeTurnId: string | null;
  latestTurnId: string | null;
  latestTurnCompletedAt: string | null;
  latestTurnError: string | null;
  latestTurnOutcome?:
    import("../persistence/turn-terminal-receipt").TurnTerminalOutcome | null;
  messageCount: number;
  latestAssistantText: string | null;
  pendingApprovals: Array<{
    messageId: string;
    requestId: string;
    toolName: string;
    description: string;
  }>;
  pendingUserInputs: Array<{
    messageId: string;
    requestId: string;
    toolName: string;
    questionCount: number;
  }>;
}

/** The supervisor's read of one task. See `getTaskSupervisionSnapshot`. */
export interface TaskSupervisionSnapshot {
  managed?: boolean;
  workspaceId: string;
  taskId: string;
  repositoryPath: string | null;
  /** True only when the workspace is gone for good: unregistered, not archived, and deleted or without history. */
  workspaceGone?: boolean;
  exists: boolean;
  archived: boolean;
  providerId: ProviderId | null;
  model: string | null;
  activeTurnId: string | null;
  pendingApprovalCount: number;
  pendingUserInputCount: number;
  pendingRequests?: ReturnType<typeof describePendingRequests>; // the first six, bounded copies (Tars)
}

const workspaceSessionCacheById = new Map<string, WorkspaceSessionState>();
const workspacePersistChainById = new Map<string, Promise<void>>();
const workspaceProviderEventQueue = createKeyedAsyncQueue<string>();
const hostTaskSteers = createHostTaskSteerCoordinator({
  send: (request) => providerRuntime.steerTurn(request),
  serialize: (workspaceId, operation) => workspaceProviderEventQueue.enqueue(workspaceId, operation),
  loadSession: async ({ workspaceId, taskId }) => ensureResidentTaskMessages({
    workspaceId, taskId, session: await loadWorkspaceSession(workspaceId),
  }),
  persist: ({ workspaceId, workspaceName, taskId }, session, changed) => queueWorkspaceSessionPersist({
    workspaceId, workspaceName, taskId, session: cacheWorkspaceSession(workspaceId, session),
    changedMessagesByTask: { [taskId]: changed }, rejectOnError: true,
  }),
});
export const steerTaskTurn = hostTaskSteers.steer;
const terminalTurnErrorById = new Map<string, string>();
/**
 * Last `usage` event seen per turn. The agent-driven path handles events one at
 * a time, so the total has to be carried here to reach `completeTurn`, which
 * writes it to the turn row.
 */
const latestTurnUsageById = new Map<string, PersistenceTurnUsage>();
const WORKSPACE_SESSION_CACHE_LIMIT = 32;
const TERMINAL_TURN_ERROR_LIMIT = 500;
const TURN_USAGE_LIMIT = 500;

function takeTurnUsage(turnId: string) {
  const usage = latestTurnUsageById.get(turnId) ?? null;
  latestTurnUsageById.delete(turnId);
  return usage;
}
const localMcpTurnJournal = createLocalMcpTurnJournal({
  persistEvents: ({ turnId, events }) => {
    ensureHostServicePersistenceReady().saveStreamEvents({
      turnId,
      events,
    });
  },
  onPersistError: (error, context) => {
    console.warn(
      "[stave-mcp] failed to persist provider events",
      error,
      context,
    );
  },
});
let localMcpEventListener:
  | ((
      event:
        | {
            type: "workspace-information-updated";
            payload: WorkspaceInformationMutationResult;
          }
        | {
            type: "task-turn-updated";
            payload: LocalMcpTaskTurnUpdate;
          }
        | {
            type: "workspace-changed";
            payload: LocalMcpWorkspaceChange;
          },
    ) => void)
  | null = null;

function normalizeRepositoryPath(repositoryPath: string) {
  return path.resolve(repositoryPath.trim());
}

async function assertDirectoryExists(repositoryPath: string) {
  const stat = await fs.stat(repositoryPath);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${repositoryPath}`);
  }
}

async function detectDefaultBranch(repositoryPath: string) {
  const branchResult = await runCommand({
    cwd: repositoryPath,
    command:
      "git symbolic-ref --short refs/remotes/origin/HEAD || git symbolic-ref --short HEAD || echo main",
  });
  const branchLine = (branchResult.stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return branchLine ? branchLine.replace(/^origin\//, "") : "main";
}

function createEmptyWorkspaceSnapshot() {
  return createWorkspaceSnapshot(createEmptyWorkspaceState());
}

function decodeTaskMessages(messages: unknown[]): ChatMessage[] {
  return messages.map((message) => {
    const parsed = ChatMessageSchema.safeParse(message);
    if (!parsed.success) throw new Error("Saved task history could not be decoded. The original data remains on disk.");
    return parsed.data;
  });
}

function toWorkspaceList(
  repository: RecentRepositoryState,
): RegisteredWorkspaceInfo[] {
  return repository.workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    updatedAt: workspace.updatedAt,
    path: repository.workspacePathById[workspace.id] ?? repository.repositoryPath,
    branch: repository.workspaceBranchById[workspace.id] ?? repository.defaultBranch,
    isDefault: Boolean(repository.workspaceDefaultById[workspace.id]),
  }));
}

async function persistWorkspaceSession(args: {
  workspaceId: string;
  workspaceName: string;
  session: WorkspaceSessionState;
  /**
   * The task whose turn produced this write. Present for the streaming path,
   * which then takes the field-scoped `persistTaskTurnDelta` route instead of
   * a whole-workspace snapshot write.
   */
  taskId?: string;
  /**
   * Only these messages are written, instead of the whole resident window.
   * `upsertWorkspace` upserts `messagesByTask` additively (it never deletes
   * rows it omits), so a delta write is equivalent to a full-window write and
   * keeps a streamed event from re-serializing hundreds of untouched messages.
   */
  changedMessagesByTask?: Record<string, ChatMessage[]>;
}) {
  const store = ensureHostServicePersistenceReady();

  // Preferred path: write only this task's turn progress and leave every
  // renderer-owned field (drafts, tabs, layout, information) exactly as the
  // renderer last persisted it. The host's cached session copy of those fields
  // can be minutes stale, so writing them back is how a streamed event used to
  // resurrect state the user had already changed.
  if (args.taskId) {
    const task = args.session.tasks.find((item) => item.id === args.taskId);
    const delta = store.persistTaskTurnDelta({
      workspaceId: args.workspaceId,
      workspaceName: args.workspaceName,
      taskId: args.taskId,
      ...(task ? { task: task as never } : {}),
      messages: (args.changedMessagesByTask?.[args.taskId] ??
        args.session.messagesByTask[args.taskId] ??
        []) as never,
      ...(!task?.parentTaskId && args.session.activeTaskId === args.taskId
        ? { activeTaskId: args.taskId }
        : {}),
      ...(args.session.providerSessionByTask[args.taskId]
        ? {
            providerSession: args.session.providerSessionByTask[
              args.taskId
            ] as never,
          }
        : {}),
    });
    if (delta.ok) {
      return;
    }
    // Legacy inline-message payload (or a workspace row that does not exist
    // yet): fall through to the whole-snapshot write, which migrates it.
  }

  // Re-read renderer-owned metadata before writing the host's cached session.
  const reconciledTasks = reconcileTasksWithPersistedArchival({
    tasks: args.session.tasks,
    persistedTasks: store.listWorkspaceTasks({ workspaceId: args.workspaceId }),
  });
  const persistedShell = store.loadWorkspaceShell({ workspaceId: args.workspaceId });
  const delegatedShell = args.taskId && args.session.tasks.find(task => task.id === args.taskId)?.parentTaskId
    ? persistedShell : null;
  const tasks = reconcileTasksWithPersistedTitles({
    tasks: reconciledTasks,
    persistedTasks: persistedShell?.tasks ?? [],
  });
  // Tab and pane state is renderer-owned and this session has no current copy:
  // omitting it made the next load reopen every live task the user had closed.
  const carried = carryRendererOwnedShellFields({
    persistedShell: persistedShell as never,
    tasks: tasks as never,
  });
  store.upsertWorkspace({
    id: args.workspaceId,
    name: args.workspaceName,
    snapshot: createWorkspaceSnapshot({
      // Delegated progress never owns foreground selection, including legacy fallback writes.
      activeTaskId: delegatedShell ? delegatedShell.activeTaskId : args.session.activeTaskId,
      tasks,
      messagesByTask: args.changedMessagesByTask ?? args.session.messagesByTask,
      promptDraftByTask: args.session.promptDraftByTask,
      ...carried,
      workspaceInformation: args.session.workspaceInformation,
      editorTabs: args.session.editorTabs,
      activeEditorTabId: args.session.activeEditorTabId,
      terminalTabs: args.session.terminalTabs,
      activeTerminalTabId: args.session.activeTerminalTabId,
      terminalDocked: args.session.terminalDocked,
      cliSessionTabs: args.session.cliSessionTabs,
      activeCliSessionTabId: args.session.activeCliSessionTabId,
      activeSurface: args.session.activeSurface,
      providerSessionByTask: args.session.providerSessionByTask,
    }) as never,
  });
}

/** The one message an answer changed, for a field-scoped task write. */
function changedTaskMessages(session: WorkspaceSessionState, taskId: string, messageId: string): ChatMessage[] {
  return (session.messagesByTask[taskId] ?? []).filter((message) => message.id === messageId);
}

function queueWorkspaceSessionPersist(args: {
  workspaceId: string;
  workspaceName: string;
  session: WorkspaceSessionState;
  taskId?: string;
  changedMessagesByTask?: Record<string, ChatMessage[]>;
  rejectOnError?: boolean;
}) {
  const previous =
    workspacePersistChainById.get(args.workspaceId) ?? Promise.resolve();
  let tracked: Promise<void>;
  tracked = previous
    .catch(() => undefined)
    .then(() => persistWorkspaceSession(args))
    .catch((error) => {
      console.error("[stave-mcp] failed to persist workspace session", error, {
        workspaceId: args.workspaceId,
      });
      if (args.rejectOnError) throw error;
    })
    .finally(() => {
      if (workspacePersistChainById.get(args.workspaceId) === tracked) {
        workspacePersistChainById.delete(args.workspaceId);
      }
    });
  workspacePersistChainById.set(args.workspaceId, tracked);
  return tracked;
}

export { findWorkspaceRegistration };

export async function loadNormalizedRepositories() {
  const store = ensureHostServicePersistenceReady();
  return {
    store,
    repositories: normalizeRecentRepositoryStates({
      repositories: store.loadRepositoryRegistry() as RecentRepositoryState[],
    }),
  };
}

function findRepositoryByPath(
  repositories: RecentRepositoryState[],
  repositoryPath: string,
) {
  return (
    repositories.find((repository) => repository.repositoryPath === repositoryPath) ?? null
  );
}

async function ensureRepositoryRegistryEntry(args: {
  repositoryPath: string;
  repositoryName?: string;
  defaultBranch?: string;
}) {
  const repositoryPath = normalizeRepositoryPath(args.repositoryPath);
  await assertDirectoryExists(repositoryPath);
  const resolvedRepositoryName = normalizeRepositoryDisplayName({
    repositoryPath,
    repositoryName:
      args.repositoryName?.trim() || resolveRepositoryNameFromPath({ repositoryPath }),
  });
  const defaultBranch =
    args.defaultBranch?.trim() || (await detectDefaultBranch(repositoryPath));
  const now = new Date().toISOString();

  const store = ensureHostServicePersistenceReady();
  // Read, default workspace row and write share one transaction, so a workspace or repository saved concurrently stays.
  const { repository: nextRepository, defaultWorkspaceId } = upsertRegisteredRepository(store, (repositories) => {
    const existing = findRepositoryByPath(repositories, repositoryPath);
    const defaultWorkspaceId = existing
      ? resolveCurrentRepositoryDefaultWorkspaceId({ repositoryPath, workspaces: existing.workspaces, workspaceDefaultById: existing.workspaceDefaultById })
      : buildRepositoryDefaultWorkspaceId({ repositoryPath });
    if (!store.loadWorkspaceShell({ workspaceId: defaultWorkspaceId })) {
      store.upsertWorkspace({ id: defaultWorkspaceId, name: defaultWorkspaceName, snapshot: createEmptyWorkspaceSnapshot() as never });
    }
    const repository = withDefaultWorkspace({ existing, repositoryPath, repositoryName: resolvedRepositoryName, defaultBranch, defaultWorkspaceId, now });
    return { repository, result: { repository, defaultWorkspaceId } };
  });

  return {
    projectPath: repositoryPath,
    repositoryName: resolvedRepositoryName,
    defaultBranch,
    repository: nextRepository,
    defaultWorkspaceId,
  };
}

function residentMessagesForShellTasks(messagesByTask: Record<string, ChatMessage[]>, tasks: readonly { id: string }[]) {
  const taskIds = new Set(tasks.map((task) => task.id));
  return Object.fromEntries(Object.entries(messagesByTask).filter(([taskId]) => taskIds.has(taskId)));
}

async function loadWorkspaceSession(workspaceId: string, refresh = false) {
  const cached = workspaceSessionCacheById.get(workspaceId);
  if (cached && !refresh) {
    workspaceSessionCacheById.delete(workspaceId);
    workspaceSessionCacheById.set(workspaceId, cached);
    return cached;
  }
  return cacheWorkspaceSession(workspaceId, buildSavedWorkspaceSession(workspaceId, cached));
}

function buildSavedWorkspaceSession(workspaceId: string, cached = workspaceSessionCacheById.get(workspaceId)) {
  const store = ensureHostServicePersistenceReady();
  const shell = store.loadWorkspaceShell({ workspaceId });
  if (!shell) {
    throw new Error(`Workspace not found: ${workspaceId}`);
  }
  const latestTurns = store.listActiveTurnsForWorkspace({
    workspaceId,
    limit: 200,
  });
  return buildWorkspaceSessionStateFromShell({
    shell: shell as never,
    latestTurns: latestTurns as never,
    // Refresh task metadata without dropping bounded resident message windows,
    // except those of tasks the shell no longer lists.
    ...(cached ? { messagesByTask: residentMessagesForShellTasks(cached.messagesByTask, shell.tasks) } : {}),
  });
}

/**
 * A read's refresh from the saved rows. While a writer holds the workspace's
 * session (`holdWorkspaceSession`) the cache is ahead of those rows, a start's
 * pending turn and new task included, so the refresh answers this read without
 * replacing the cache.
 */
async function readSavedWorkspaceSession(workspaceId: string) {
  return heldWorkspaceSessions.has(workspaceId)
    ? buildSavedWorkspaceSession(workspaceId)
    : loadWorkspaceSession(workspaceId, true);
}

/** Workspaces whose cached session a writer is changing ahead of the saved rows. */
const heldWorkspaceSessions = new Set<string>();

/**
 * Holds one workspace's cached session for one writer, from `enter` until
 * `leave`. The hold queues with that workspace's provider events, steers, stops
 * and approval answers, which replace the same cached object, so no writer puts
 * back a copy it read before another wrote. A turn start holds it only while it
 * reads and changes the session and saves its prompt and turn row: other
 * workspaces never wait, and neither does the start's slower work.
 */
function holdWorkspaceSession(workspaceId: string) {
  let leave = () => {};
  let entered: Promise<void> | null = null;
  return {
    enter: () => (entered ??= new Promise<void>((resolve) => {
      void workspaceProviderEventQueue.enqueue(workspaceId, () => new Promise<void>((done) => {
        heldWorkspaceSessions.add(workspaceId);
        leave = () => { leave = () => {}; heldWorkspaceSessions.delete(workspaceId); done(); };
        resolve();
      }));
    })),
    leave: () => leave(),
  };
}

async function withHeldWorkspaceSession<T>(workspaceId: string, write: () => Promise<T>) {
  const hold = holdWorkspaceSession(workspaceId);
  await hold.enter();
  try { return await write(); } finally { hold.leave(); }
}

/**
 * Make sure the task's resident window holds its most-recent
 * `MAX_LOADED_TASK_MESSAGES` messages, reading a bounded tail page rather than
 * the whole transcript.
 *
 * `loadWorkspaceSession` builds the session from the shell only, so
 * `messagesByTask` starts empty for every task while `messageCountByTask`
 * carries the durable total. Before this bounded read the host called
 * `loadAllTaskMessages` here, which meant a 5,000-message task re-materialized
 * its entire history on every turn *and* on every provider event.
 *
 * `messagesByTask` is only a tail window over the durable `messages` table, so
 * capping it loses nothing: older history stays on disk and the renderer pages
 * it back in on demand. Fresh native provider sessions therefore receive the
 * same bounded history the renderer-driven path already sends.
 */
const loadedResidentMessageWindows = new WeakSet<ChatMessage[]>();

function ensureResidentTaskMessages(args: {
  workspaceId: string;
  taskId: string;
  session: WorkspaceSessionState;
}) {
  const loadedMessages = args.session.messagesByTask[args.taskId] ?? [];
  const totalCount =
    args.session.messageCountByTask[args.taskId] ?? loadedMessages.length;
  const residentTarget = Math.min(totalCount, MAX_LOADED_TASK_MESSAGES);
  if (loadedResidentMessageWindows.has(loadedMessages) || loadedMessages.length >= residentTarget) {
    return args.session;
  }
  const page = ensureHostServicePersistenceReady().loadTaskMessagesPage({
    workspaceId: args.workspaceId,
    taskId: args.taskId,
    limit: MAX_LOADED_TASK_MESSAGES,
    offset: 0,
  });
  if (!page) throw new Error("Task history is unavailable. Reopen the task before continuing.");
  const messages = trimPersistedMessageWindow({ messages: decodeTaskMessages(page.messages) });
  loadedResidentMessageWindows.add(messages);
  return cacheWorkspaceSession(args.workspaceId, {
    ...args.session,
    messagesByTask: {
      ...args.session.messagesByTask,
      [args.taskId]: messages,
    },
    messageCountByTask: {
      ...args.session.messageCountByTask,
      // The durable total, not the resident length: the window is a tail view
      // and the count is what tells later reads how much history exists.
      [args.taskId]: Math.max(page.totalCount, page.messages.length),
    },
  });
}

/** Bound a task's resident window after new messages were applied. */
function trimResidentTaskMessages(args: {
  workspaceId: string;
  taskId: string;
  session: WorkspaceSessionState;
  persisted?: boolean;
}) {
  const messages = args.session.messagesByTask[args.taskId] ?? [];
  const trimmed = args.persisted
    ? trimPersistedMessageWindow({ messages })
    : trimLoadedTaskMessages({ messages });
  // A byte-bounded tail is intentionally smaller than the count target.
  // Remember the loaded window so every streamed event does not read it again.
  if (args.persisted) loadedResidentMessageWindows.add(trimmed);
  if (trimmed === messages) {
    return args.session;
  }
  return cacheWorkspaceSession(args.workspaceId, {
    ...args.session,
    messagesByTask: {
      ...args.session.messagesByTask,
      [args.taskId]: trimmed,
    },
  });
}

function cacheWorkspaceSession(
  workspaceId: string,
  session: WorkspaceSessionState,
) {
  workspaceSessionCacheById.delete(workspaceId);
  workspaceSessionCacheById.set(workspaceId, session);
  while (workspaceSessionCacheById.size > WORKSPACE_SESSION_CACHE_LIMIT) {
    const oldestWorkspaceId = workspaceSessionCacheById.keys().next().value;
    if (!oldestWorkspaceId) {
      break;
    }
    workspaceSessionCacheById.delete(oldestWorkspaceId);
  }
  return session;
}

function refreshWorkspaceInformationFromPersistence(args: {
  workspaceId: string;
  session: WorkspaceSessionState;
}) {
  const persistedWorkspaceInformation =
    ensureHostServicePersistenceReady().loadWorkspaceShell({
      workspaceId: args.workspaceId,
    })?.workspaceInformation;
  if (!persistedWorkspaceInformation) {
    return args.session;
  }
  return cacheWorkspaceSession(args.workspaceId, {
    ...args.session,
    workspaceInformation: persistedWorkspaceInformation,
  });
}

export function setLocalMcpEventListener(
  listener: typeof localMcpEventListener,
) {
  localMcpEventListener = listener;
}

export async function cleanupLocalMcpRuntime() {
  localMcpEventListener = null;
  // Drain the provider-event queue first — handlers inside it call
  // store.completeTurn() and queueWorkspaceSessionPersist(), both of which
  // write to SQLite.  If we close persistence before the queue drains,
  // those writes either crash or silently lose data.
  await workspaceProviderEventQueue.drain();
  hostTaskSteers.clear();
  localMcpTurnJournal.flushAll();
  const pendingPersists = [...workspacePersistChainById.values()];
  workspacePersistChainById.clear();
  await Promise.allSettled(pendingPersists);
  workspaceSessionCacheById.clear();
  terminalTurnErrorById.clear();
  latestTurnUsageById.clear();
}

export function emitWorkspaceInformationUpdate(
  payload: WorkspaceInformationMutationResult,
) {
  localMcpEventListener?.({
    type: "workspace-information-updated",
    payload,
  });
}

function emitTaskTurnUpdate(payload: LocalMcpTaskTurnUpdate) {
  localMcpEventListener?.({
    type: "task-turn-updated",
    payload,
  });
}

async function updateWorkspaceInformationState(args: {
  workspaceId: string;
  updater: (current: WorkspaceInformationState) => WorkspaceInformationState;
}) {
  const session = refreshWorkspaceInformationFromPersistence({
    workspaceId: args.workspaceId,
    session: await loadWorkspaceSession(args.workspaceId),
  });
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  const nextWorkspaceInformation = args.updater(session.workspaceInformation);
  const nextSession = cacheWorkspaceSession(args.workspaceId, {
    ...session,
    workspaceInformation: nextWorkspaceInformation,
  });
  await queueWorkspaceSessionPersist({
    workspaceId: args.workspaceId,
    workspaceName: registration?.workspace.name ?? args.workspaceId,
    session: nextSession,
  });
  emitWorkspaceInformationUpdate({
    workspaceId: args.workspaceId,
    workspaceInformation: nextWorkspaceInformation,
  });
  return {
    workspaceId: args.workspaceId,
    workspaceInformation: nextWorkspaceInformation,
  } satisfies WorkspaceInformationMutationResult;
}

export async function getWorkspaceInformation(args: { workspaceId: string }) {
  const session = refreshWorkspaceInformationFromPersistence({
    workspaceId: args.workspaceId,
    session: await loadWorkspaceSession(args.workspaceId),
  });
  return {
    workspaceId: args.workspaceId,
    workspaceInformation: session.workspaceInformation,
  };
}

export const {
  replaceWorkspaceNotes,
  appendWorkspaceNotes,
  clearWorkspaceNotes,
  resetWorkspaceInformation,
  addWorkspaceTodo,
  updateWorkspaceTodo,
  removeWorkspaceTodo,
  addWorkspaceResource,
  removeWorkspaceResource,
  addWorkspaceCustomField,
  setWorkspaceCustomField,
  removeWorkspaceCustomField,
  addWorkspaceCraneIssue,
  addWorkspaceJiraIssue,
  updateWorkspaceStorybookResourceAccess,
} = createLocalMcpWorkspaceInformation({
  getWorkspaceInformation,
  updateWorkspaceInformationState,
  archiveWorkspacePlans: async ({ workspaceId }) => {
    const workspaceRoot = await resolveKnownWorkspacePath(workspaceId);
    if (!workspaceRoot) {
      throw new Error("Workspace root is not known; plan files cannot be archived.");
    }
    return archiveWorkspacePlanFiles({ workspaceRoot });
  },
});

export interface RepositoryMemoryRememberToolResult {
  repositoryPath: string;
  outcome: "inserted" | "confirmed" | "updated" | "rejected";
  memory: RepositoryMemory | null;
}

export interface RepositoryMemoryForgetToolResult {
  repositoryPath: string;
  memoryId: string;
  forgotten: boolean;
}

async function resolveRepositoryPathForWorkspace(workspaceId: string) {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({ repositories, workspaceId });
  if (!registration) {
    throw new Error(`Workspace is not registered to a project: ${workspaceId}`);
  }
  return registration.project.repositoryPath;
}

/**
 * `stave_remember`: store one repository-scoped fact for every future task of the
 * workspace's repository. Scope comes from the workspace registration, never from
 * the caller, so a tool call cannot write into another repository's memory.
 */
export async function rememberRepositoryMemory(args: {
  workspaceId: string;
  kind: RepositoryMemoryKind;
  content: string;
  memoryId?: string;
  recallMode?: "contextual" | "core";
  taskId?: string;
}): Promise<RepositoryMemoryRememberToolResult> {
  const kind = RepositoryMemoryKindSchema.parse(args.kind);
  const content = RepositoryMemoryContentSchema.parse(args.content);
  const repositoryPath = await resolveRepositoryPathForWorkspace(args.workspaceId);
  const store = ensureHostServicePersistenceReady();
  if (args.memoryId) {
    const memory = store.updateRepositoryMemory({
      id: args.memoryId,
      repositoryPath,
      kind,
      content,
      recallMode: args.recallMode ?? "contextual",
    });
    if (!memory) throw new Error("Project memory not found in this project.");
    return { repositoryPath, outcome: "updated", memory };
  }
  const result = store.rememberRepositoryMemory({
    repositoryPath,
    kind,
    content,
    recallMode: args.recallMode,
    confidence: resolveRepositoryMemoryConfidence("explicit"),
    sourceTaskId: args.taskId ?? null,
  });
  if (!result) {
    // Collection is disabled or the user previously removed this fact.
    return { repositoryPath, outcome: "rejected", memory: null };
  }
  return { repositoryPath, outcome: result.outcome, memory: result.memory };
}

/** `stave_list_repository_memories`: ids + content, so `stave_forget` has something to target. */
export async function listRepositoryMemories(args: { workspaceId: string } & import("../../src/lib/repository-memory").RepositoryMemorySearchOptions) {
  const repositoryPath = await resolveRepositoryPathForWorkspace(args.workspaceId);
  const store = ensureHostServicePersistenceReady();
  const { workspaceId: _workspaceId, ...options } = args;
  const result = store.searchRepositoryMemories({ repositoryPath, ...options });
  return {
    projectPath: repositoryPath,
    nextOffset: result.nextOffset,
    memories: result.memories
      .map(({ id, kind, content, recallMode, lastConfirmedAt }) => ({
        id,
        kind,
        content,
        recallMode,
        lastConfirmedAt,
      })),
  };
}

/** `stave_forget`: soft-delete a memory that belongs to the workspace's repository. */
export async function forgetRepositoryMemory(args: {
  workspaceId: string;
  memoryId: string;
}): Promise<RepositoryMemoryForgetToolResult> {
  const repositoryPath = await resolveRepositoryPathForWorkspace(args.workspaceId);
  const store = ensureHostServicePersistenceReady();
  const memory = store.getRepositoryMemory(args.memoryId);
  if (!memory || memory.repositoryPath !== repositoryPath) {
    throw new Error(
      `Project memory not found in this project: ${args.memoryId}`,
    );
  }
  return {
    repositoryPath,
    memoryId: args.memoryId,
    forgotten: store.deleteRepositoryMemory(args.memoryId),
  };
}

function buildTaskTitleFromPrompt(prompt: string) {
  return (
    prompt
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean)
      ?.slice(0, 48) || "New Task"
  );
}

async function persistNotification(notification: AppNotificationCreateInput) {
  try {
    const store = ensureHostServicePersistenceReady();
    store.createNotification({ notification: notification as never });
  } catch (error) {
    console.warn("[stave-mcp] failed to persist notification", error, {
      kind: notification.kind,
      workspaceId: notification.workspaceId,
      taskId: notification.taskId,
      turnId: notification.turnId,
    });
  }
}

async function persistApprovalNotification(args: {
  workspaceId: string;
  taskId: string;
  turnId: string;
  provider: ProviderId;
  event: Extract<NormalizedProviderEvent, { type: "approval" }>;
  session: WorkspaceSessionState;
}) {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  const task =
    args.session.tasks.find((candidate) => candidate.id === args.taskId) ??
    null;
  if (!task || !publishesInteractionNotifications(task)) {
    return;
  }
  const taskTitle = task.title || "Task";
  const location = findPendingApprovalMessageByRequestId({
    messages: args.session.messagesByTask[args.taskId] ?? [],
    requestId: args.event.requestId,
  });
  if (!location) {
    return;
  }
  const attribution = describeInteractionAttribution({
    task, workspaceId: args.workspaceId, sessionTasks: args.session.tasks, repository: registration?.project ?? null,
  });
  await persistNotification({
    id: randomUUID(),
    kind: "task.approval_requested",
    title: attribution.title ?? taskTitle,
    body: `${args.event.toolName}: ${args.event.description}`,
    repositoryPath: registration?.project.repositoryPath ?? null,
    repositoryName: registration?.project.repositoryName ?? null,
    workspaceId: args.workspaceId,
    workspaceName: registration?.workspace.name ?? null,
    taskId: args.taskId,
    taskTitle,
    turnId: args.turnId,
    providerId: args.provider,
    action: {
      type: "approval",
      requestId: args.event.requestId,
      messageId: location.messageId,
    },
    payload: {
      toolName: args.event.toolName,
      description: args.event.description,
      // A risk-flagged request is never allowed from a notification banner.
      ...(args.event.risk ? { risk: args.event.risk } : {}),
      ...attribution.payload,
    },
    dedupeKey: `task.approval_requested:${args.turnId}:${args.event.requestId}`,
  });
}

/** Pending managed approval deadlines, keyed by turn and request identity. */
const managedApprovalAutoDenyTimers = new Map<string, NodeJS.Timeout>();

function managedApprovalAutoDenyKey(args: {
  turnId: string;
  requestId: string;
}) {
  return `${args.turnId}:${args.requestId}`;
}

function clearManagedApprovalAutoDeny(args: {
  turnId: string;
  requestId?: string;
}) {
  if (args.requestId) {
    const key = managedApprovalAutoDenyKey({
      turnId: args.turnId,
      requestId: args.requestId,
    });
    const timer = managedApprovalAutoDenyTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      managedApprovalAutoDenyTimers.delete(key);
    }
    return;
  }
  const prefix = `${args.turnId}:`;
  for (const [key, timer] of managedApprovalAutoDenyTimers) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer);
      managedApprovalAutoDenyTimers.delete(key);
    }
  }
}

/** A managed approval expires if neither the user nor controller answers. */
function scheduleManagedApprovalAutoDeny(args: {
  workspaceId: string;
  taskId: string;
  turnId: string;
  event: Extract<NormalizedProviderEvent, { type: "approval" }>;
  session: WorkspaceSessionState;
}) {
  const task =
    args.session.tasks.find((candidate) => candidate.id === args.taskId) ??
    null;
  if (!task || !isExternallyManagedTask(task)) {
    return;
  }
  const key = managedApprovalAutoDenyKey({
    turnId: args.turnId,
    requestId: args.event.requestId,
  });
  if (managedApprovalAutoDenyTimers.has(key)) {
    return;
  }
  const timer = setTimeout(() => {
    managedApprovalAutoDenyTimers.delete(key);
    console.warn("[stave-mcp] auto-denying unanswered managed approval", {
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      turnId: args.turnId,
      requestId: args.event.requestId,
      toolName: args.event.toolName,
    });
    void respondApproval({
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      requestId: args.event.requestId,
      approved: false,
      decidedBy: { source: "rule", reason: "timeout" },
    }).catch((error) => {
      console.warn("[stave-mcp] managed approval auto-deny failed", error, {
        workspaceId: args.workspaceId,
        taskId: args.taskId,
        requestId: args.event.requestId,
      });
    });
  }, MANAGED_TASK_APPROVAL_TIMEOUT_MS);
  timer.unref?.();
  managedApprovalAutoDenyTimers.set(key, timer);
}

async function persistUserInputNotification(args: {
  workspaceId: string;
  taskId: string;
  turnId: string;
  provider: ProviderId;
  event: Extract<NormalizedProviderEvent, { type: "user_input" }>;
  session: WorkspaceSessionState;
}) {
  const task = args.session.tasks.find((candidate) => candidate.id === args.taskId);
  if (!task || !publishesInteractionNotifications(task)) {
    return;
  }
  const location = findPendingUserInputMessageByRequestId({
    messages: args.session.messagesByTask[args.taskId] ?? [],
    requestId: args.event.requestId,
  });
  if (!location) {
    return;
  }
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  const firstQuestion = args.event.questions[0];
  const question =
    firstQuestion?.header.trim() ||
    firstQuestion?.question.trim() ||
    (args.event.questions.length > 1
      ? `${args.event.questions.length} questions`
      : "User input requested");
  const attribution = describeInteractionAttribution({
    task, workspaceId: args.workspaceId, sessionTasks: args.session.tasks, repository: registration?.project ?? null,
  });
  await persistNotification({
    id: randomUUID(),
    kind: "task.user_input_requested",
    title: attribution.title ?? (task.title || "Task"),
    body: `${args.event.toolName}: ${question}`,
    repositoryPath: registration?.project.repositoryPath ?? null,
    repositoryName: registration?.project.repositoryName ?? null,
    workspaceId: args.workspaceId,
    workspaceName: registration?.workspace.name ?? null,
    taskId: args.taskId,
    taskTitle: task.title || "Task",
    turnId: args.turnId,
    providerId: args.provider,
    action: null,
    payload: {
      toolName: args.event.toolName,
      question,
      questionCount: args.event.questions.length,
      requestId: args.event.requestId,
      messageId: location.messageId,
      ...(location.part.delivery ? { delivery: location.part.delivery } : {}),
      ...attribution.payload,
    },
    dedupeKey: `task.user_input_requested:${args.turnId}:${args.event.requestId}`,
  });
}

async function persistTurnCompletedNotification(args: {
  workspaceId: string;
  taskId: string;
  turnId: string;
  provider: ProviderId;
  event: Extract<NormalizedProviderEvent, { type: "done" }>;
  session: WorkspaceSessionState;
}) {
  if (args.session.activeTurnIdsByTask[args.taskId]) {
    return;
  }
  const receipt = ensureHostServicePersistenceReady().getTurnReceipt(args.turnId);
  const outcome = receipt?.outcome ?? "unknown";
  if (outcome === "unknown") return;
  if (outcome === "cancelled") return;

  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  const taskTitle =
    args.session.tasks.find((task) => task.id === args.taskId)?.title ?? "Task";
  const review = resolveReviewTurnNotification({ tasks: args.session.tasks, taskId: args.taskId, failed: outcome === "failed", messages: args.session.messagesByTask[args.taskId] });

  await persistNotification({
    id: randomUUID(),
    kind: outcome === "failed" ? "task.turn_failed" : "task.turn_completed",
    title: review?.title ?? taskTitle,
    body: review?.body ?? (outcome === "failed" && receipt?.error
      ? receipt.error.slice(0, 2000)
      : `Latest run ${outcome === "failed" ? "failed" : "finished"} in ${registration?.workspace.name ?? args.workspaceId}.`),
    repositoryPath: registration?.project.repositoryPath ?? null,
    repositoryName: registration?.project.repositoryName ?? null,
    workspaceId: args.workspaceId,
    workspaceName: registration?.workspace.name ?? null,
    taskId: args.taskId,
    taskTitle,
    turnId: args.turnId,
    providerId: args.provider,
    action: null,
    payload: {
      stopReason: args.event.stop_reason ?? null,
      ...(outcome === "failed" ? {
        message: receipt?.error ?? null,
        messageId: args.session.messagesByTask[args.taskId]?.findLast((message) => message.role === "assistant" && message.turnId === args.turnId)?.id ?? null,
      } : {}),
      resultEvidence: captureResultEvidence(args.session.messagesByTask[args.taskId] ?? [], args.turnId),
      ...review?.payload,
    },
    dedupeKey: `task.turn_${outcome}:${args.turnId}`,
  });
}

async function handleProviderEvent(args: {
  workspaceId: string;
  workspaceName: string;
  taskId: string;
  provider: ProviderId;
  model: string;
  turnId: string;
  sequence: number;
  event: BridgeEvent;
}) {
  const store = ensureHostServicePersistenceReady();
  let session = await loadWorkspaceSession(args.workspaceId);
  if (session.activeTurnIdsByTask[args.taskId] !== args.turnId) {
    if (args.event.type === "done") {
      store.completeTurn({
        id: args.turnId,
        usage: takeTurnUsage(args.turnId),
      });
    }
    return;
  }
  session = ensureResidentTaskMessages({
    workspaceId: args.workspaceId,
    taskId: args.taskId,
    session,
  });
  const residentMessagesBeforeEvent = session.messagesByTask[args.taskId] ?? [];
  const event = withManagedApprovalDeadline(
    args.event,
    session.tasks.find((candidate) => candidate.id === args.taskId),
  );
  localMcpTurnJournal.append({
    turnId: args.turnId,
    sequence: args.sequence,
    event,
  });
  turnPullRequestEvidence.observe({ turnId: args.turnId, workspaceId: args.workspaceId, taskId: args.taskId, event });
  if (args.event.type === "usage") {
    latestTurnUsageById.delete(args.turnId);
    latestTurnUsageById.set(args.turnId, toPersistenceTurnUsage(args.event));
    while (latestTurnUsageById.size > TURN_USAGE_LIMIT) {
      const oldestTurnId = latestTurnUsageById.keys().next().value;
      if (!oldestTurnId) {
        break;
      }
      latestTurnUsageById.delete(oldestTurnId);
    }
  }
  if (args.event.type === "error" && !args.event.recoverable) {
    terminalTurnErrorById.delete(args.turnId);
    terminalTurnErrorById.set(args.turnId, args.event.message);
    while (terminalTurnErrorById.size > TERMINAL_TURN_ERROR_LIMIT) {
      const oldestTurnId = terminalTurnErrorById.keys().next().value;
      if (!oldestTurnId) {
        break;
      }
      terminalTurnErrorById.delete(oldestTurnId);
    }
  }
  if (args.event.type === "done") {
    store.completeTurn({ id: args.turnId, usage: takeTurnUsage(args.turnId) });
  }
  const applied = applyProviderEventsToWorkspaceSession({
    session,
    taskId: args.taskId,
    events: [event as NormalizedProviderEvent],
    provider: args.provider,
    model: args.model,
    turnId: args.turnId,
  });
  if (args.event.type === "done") {
    applied.session = attachTurnReceiptToSession(
      applied.session, args.taskId, args.turnId, store.getTurnReceipt(args.turnId),
    );
  }
  cacheWorkspaceSession(args.workspaceId, applied.session);
  let appliedSession = trimResidentTaskMessages({
    workspaceId: args.workspaceId,
    taskId: args.taskId,
    session: applied.session,
  });
  // Write only what this event touched. The renderer re-reads the durable page
  // when it sees `local-mcp.task-turn-updated`, so the write still has to land
  // before that event is emitted — it is just far smaller now.
  const persisted = await queueWorkspaceSessionPersist({
    workspaceId: args.workspaceId,
    workspaceName: args.workspaceName,
    session: appliedSession,
    taskId: args.taskId,
    changedMessagesByTask: {
      [args.taskId]: collectChangedMessages({
        before: residentMessagesBeforeEvent,
        after: appliedSession.messagesByTask[args.taskId] ?? [],
      }),
    },
    rejectOnError: true,
  }).then(() => true, () => false);
  appliedSession = trimResidentTaskMessages({
    workspaceId: args.workspaceId,
    taskId: args.taskId,
    session: appliedSession,
    persisted: true,
  });

  if (event.type === "approval") {
    scheduleManagedApprovalAutoDeny({
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      turnId: args.turnId,
      event,
      session: appliedSession,
    });
    await persistApprovalNotification({
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      turnId: args.turnId,
      provider: args.provider,
      event,
      session: appliedSession,
    });
  }
  if (args.event.type === "user_input") {
    await persistUserInputNotification({
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      turnId: args.turnId,
      provider: args.provider,
      event: args.event,
      session: appliedSession,
    });
  }
  if (args.event.type === "done") {
    clearManagedApprovalAutoDeny({ turnId: args.turnId });
    await persistTurnCompletedNotification({
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      turnId: args.turnId,
      provider: args.provider,
      event: args.event,
      session: appliedSession,
    });
    if (persisted) releaseIdleTaskMessages(args.workspaceId, args.taskId);
  }
}

/**
 * Drop a settled task's resident window once its final turn state is durable.
 * Every reader that needs it again goes through `ensureResidentTaskMessages`,
 * which reloads the bounded tail from SQLite.
 */
function releaseIdleTaskMessages(workspaceId: string, taskId: string) {
  // Re-read the cache: a turn may have started on this task while the
  // completion notification was being written.
  const session = workspaceSessionCacheById.get(workspaceId);
  const messages = session?.messagesByTask[taskId];
  if (!session || !messages || session.activeTurnIdsByTask[taskId]) return;
  if (findPendingApprovals(messages).length > 0 || findPendingUserInputs(messages).length > 0) return;
  const { [taskId]: _released, ...messagesByTask } = session.messagesByTask;
  workspaceSessionCacheById.set(workspaceId, { ...session, messagesByTask });
}

export async function registerRepository(args: {
  repositoryPath: string;
  repositoryName?: string;
  defaultBranch?: string;
}) {
  const ensured = await ensureRepositoryRegistryEntry(args);
  return {
    repositoryPath: ensured.projectPath,
    repositoryName: ensured.repository.repositoryName,
    defaultBranch: ensured.repository.defaultBranch,
    activeWorkspaceId: ensured.repository.activeWorkspaceId,
    defaultWorkspaceId: ensured.defaultWorkspaceId,
    workspaces: toWorkspaceList(ensured.repository),
  } satisfies RegisteredRepositoryInfo;
}

export async function createWorkspaceForLocalMcp(
  args: Omit<Parameters<typeof createWorkspace>[0], "recoverExistingWorktree" | "signal">,
): Promise<CreatedWorkspaceInfo | { failure: WorktreeCreationFailure }> {
  try {
    return await createWorkspace({ ...args, recoverExistingWorktree: false, signal: undefined });
  } catch (error) {
    if (error instanceof WorktreeCreationError) return { failure: error.failure };
    throw error;
  }
}

export async function createWorkspace(args: {
  origin?: import("../persistence/task-workspace-origins").WorkspaceOrigin;
  signal?: AbortSignal;
  /** Trusted Tars retry of a previously prepared, deterministic worktree. */
  recoverExistingWorktree?: boolean;
  /** A prepared delegation leaves the user's current workspace selected. */
  selectWorkspace?: boolean;
  repositoryPath: string;
  name: string;
  /** Human-facing sidebar label. Falls back to the derived branch name. */
  label?: string;
  mode: "branch" | "clean";
  uniqueBranch?: boolean;
  fromBranch?: string;
  fromBranchKind?: "local" | "remote";
  fromCommit?: string; // Starts the branch at this commit instead of `fromBranch`, resolving no remote.
  initCommand?: string;
  useRootNodeModulesSymlink?: boolean;
}) {
  args.signal?.throwIfAborted();
  const trimmedName = args.name.trim();
  if (!trimmedName) {
    throw new Error("Workspace name is required.");
  }

  const ensured = await ensureRepositoryRegistryEntry({
    repositoryPath: args.repositoryPath,
  });
  const repositoryPath = ensured.projectPath;
  const repository = ensured.repository;
  const baseName = sanitizeBranchName({ value: trimmedName });
  if (!baseName) {
    throw new Error("Workspace branch name is invalid.");
  }
  const branchName = args.uniqueBranch ? withWorkspaceBranchSuffix(baseName) : baseName;
  const workspaceDisplayName = args.label?.trim() || baseName;

  const workspacePath = `${repositoryPath}/.stave/workspaces/${toWorkspaceFolderName({ branch: branchName, unique: true })}`;
  const workspaceId = buildImportedWorktreeWorkspaceId({ repositoryPath, worktreePath: workspacePath });
  const fromCommit = args.mode === "branch" ? args.fromCommit?.trim() : undefined;
  let baseBranch =
    fromCommit || args.fromBranch?.trim() ||
    repository.defaultBranch || ensured.defaultBranch || "main";
  const initCommand = normalizeWorkspaceInitCommand({
    value:
      args.initCommand ??
      resolveRepositoryWorkspaceInitCommand({
        repositoryPath,
        recentRepositories: [repository],
      }),
  });
  const useRootNodeModulesSymlink =
    args.useRootNodeModulesSymlink === undefined
      ? resolveRepositoryWorkspaceRootNodeModulesSymlinkPreference({
          repositoryPath,
          recentRepositories: [repository],
        })
      : normalizeRepositoryWorkspaceRootNodeModulesSymlinkPreference({
          value: args.useRootNodeModulesSymlink,
        });
  const notices: Array<{ level: "success" | "warning"; message: string }> = [];

  const runGit = runWorkspaceGit({ cwd: repositoryPath, signal: args.signal });
  const remoteTarget =
    args.mode === "branch" && !fromCommit
      ? await resolveWorkspaceRemoteBaseBranchTarget({
          baseBranch,
          fromBranchKind: args.fromBranchKind,
          verifyRef: async (ref) => (await runGit(["show-ref", "--verify", "--quiet", ref])).ok,
        })
      : null;
  if (remoteTarget) {
    const fetchResult = await runGit(["fetch", "--prune", "--", remoteTarget.remoteName]);
    if (!fetchResult.ok) {
      const localBranchProbe = await runGit(["show-ref", "--verify", "--quiet", `refs/heads/${remoteTarget.localBranch}`]);
      baseBranch = localBranchProbe.ok ? remoteTarget.localBranch : baseBranch;
      notices.push({
        level: "warning",
        message: localBranchProbe.ok
          ? `Could not refresh \`${args.fromBranch}\`; created the workspace from local \`${remoteTarget.localBranch}\` instead. ${summarizeTerminalCommandDetail(
              {
                stderr: fetchResult.stderr,
                stdout: fetchResult.stdout,
                fallback: "git fetch failed.",
              },
            )}`
          : `Could not refresh \`${args.fromBranch}\`; created the workspace from the cached remote-tracking ref instead. ${summarizeTerminalCommandDetail(
              {
                stderr: fetchResult.stderr,
                stdout: fetchResult.stdout,
                fallback: "git fetch failed.",
              },
            )}`,
      });
    }
  }

  args.signal?.throwIfAborted();
  const baseRef = args.mode === "branch" ? baseBranch : undefined;
  let recovering = false;
  if (args.recoverExistingWorktree) {
    const worktrees = await runGit(["worktree", "list", "--porcelain", "-z"]);
    args.signal?.throwIfAborted();
    if (!worktrees.ok || worktrees.stdoutTruncated) throw new WorkspacePreparationError("Could not reconcile Git worktrees. Check repository access, then resume to retry.");
    const checkout = parseGitWorktrees({ stdout: worktrees.stdout }).find((entry) => entry.branch === branchName);
    if (checkout) {
      const [expectedPath, actualPath] = await Promise.all([
        fs.realpath(workspacePath).catch(() => null),
        fs.realpath(checkout.path).catch(() => null),
      ]);
      if (expectedPath && expectedPath === actualPath) {
        const [base, head] = await Promise.all([
          runGit(["rev-parse", "--verify", "--end-of-options", `${baseRef ?? "HEAD"}^{commit}`]),
          runGit(["-C", workspacePath, "rev-parse", "--show-prefix", "HEAD"]),
        ]);
        args.signal?.throwIfAborted();
        recovering = base.ok && head.ok && head.stdout.startsWith("\n") && base.stdout.trim() === head.stdout.trim();
      }
    }
    const registered = recovering ? toWorkspaceList(repository).find((workspace) => workspace.id === workspaceId) : undefined;
    if (registered) {
      return {
        workspaceId,
        workspaceName: registered.name,
        workspacePath,
        branch: branchName,
        repositoryPath,
        repositoryName: repository.repositoryName,
        message: "Recovered the prepared workspace.",
      } satisfies CreatedWorkspaceInfo;
    }
  }

  const store = ensureHostServicePersistenceReady();
  const requestId = args.origin && !recovering
    ? store.delegatedAnswers.origins.reserve({ ...args.origin, workspaceId, repositoryPath, path: workspacePath, branch: branchName }) : null;
  if (!recovering) {
    const failure = await createGitWorktree({ cwd: repositoryPath, branch: branchName, path: workspacePath, baseRef }, runGit);
    args.signal?.throwIfAborted();
    if (failure) {
      if (requestId) store.delegatedAnswers.origins.discard(requestId);
      throw new WorktreeCreationError(failure);
    }
    const seed = await seedWorktreeDependencies({ sourcePath: repositoryPath, workspacePath, skipRootNodeModules: useRootNodeModulesSymlink, signal: args.signal });
    if (seed.status === "fallback") notices.push({ level: "warning", message: i18n.t("workspace:dependencyCopyFallback") });
  }
  args.signal?.throwIfAborted();

  if (useRootNodeModulesSymlink) {
    const linkResult = await runCommand({
      cwd: workspacePath,
      command: buildWorkspaceRootNodeModulesSymlinkCommand({ repositoryPath }),
    });
    if (linkResult.ok) {
      notices.push({
        level: "success",
        message:
          "Linked `node_modules` from the repository root into the new workspace.",
      });
    } else {
      notices.push({
        level: "warning",
        message: `Linking the shared root \`node_modules\` failed. ${summarizeTerminalCommandDetail(
          {
            stderr: linkResult.stderr,
            stdout: linkResult.stdout,
            fallback: "Command failed.",
          },
        )}`,
      });
    }
  }

  if (initCommand) {
    const summarizedCommand = summarizeWorkspaceInitCommand({ command: initCommand });
    try {
      await runWorkspacePreparation({ cwd: workspacePath, command: initCommand, signal: args.signal });
      notices.push({ level: "success", message: `Ran the post-create command: ${summarizedCommand}` });
    } catch (error) {
      // Tars must not execute in a workspace whose preparation failed; ordinary creation keeps its warning contract.
      if (args.signal) throw error;
      notices.push({ level: "warning", message: `The post-create command failed: ${summarizedCommand}. ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  args.signal?.throwIfAborted();

  const snapshot = createEmptyWorkspaceSnapshot();
  store.upsertWorkspace({ id: workspaceId, name: workspaceDisplayName, snapshot: snapshot as never });
  cacheWorkspaceSession(
    workspaceId,
    buildWorkspaceSessionState({ snapshot: snapshot as never }),
  );

  // Applied to the entry saved now, not the copy read before the worktree was created.
  upsertRegisteredRepository(store, (repositories) => ({
    repository: withCreatedWorkspace(findRepositoryByPath(repositories, repositoryPath) ?? repository, {
      id: workspaceId, name: workspaceDisplayName, branch: branchName, path: workspacePath, now: new Date().toISOString(),
      select: args.selectWorkspace,
    }),
    result: undefined,
  }));
  if (requestId) store.delegatedAnswers.origins.registered(requestId);
  localMcpEventListener?.({ type: "workspace-changed", payload: { workspaceId, repositoryPath } });

  const notice = buildWorkspaceCreationNotice({ notices });
  return {
    workspaceId,
    workspaceName: workspaceDisplayName,
    workspacePath,
    branch: branchName,
    repositoryPath,
    repositoryName: repository.repositoryName,
    ...(notice ?? {}),
  } satisfies CreatedWorkspaceInfo;
}

export async function runTask(args: Parameters<typeof runTaskImpl>[0]) {
  const release = taskControlGate.acquireStart(args.taskId);
  const session = holdWorkspaceSession(args.workspaceId);
  try { return await runTaskImpl(args, session); } finally { session.leave(); release(); }
}

async function runTaskImpl(args: Pick<import("../providers/types").StreamTurnArgs, "hostPromptInstructions"> & {
  workspaceId: string;
  prompt: string;
  taskId?: string;
  title?: string;
  /**
   * Set only by the delegated-task coordinator. Denormalizes the run-ledger
   * delegation link onto the delegated task row so listing surfaces can tell a
   * child from a peer task. Ignored when continuing an existing task: the link
   * is frozen at creation.
   */
  parentTaskId?: string;
  provider?: ProviderId;
  runtimeOptions?: ProviderRuntimeOptions;
  automaticStart?: boolean;
  /** Overrides the inferred admission class, for a user action that runs through a supervised path. */
  admissionPriority?: "user" | "automatic";
  unattendedAutomation?: {
    authorizationToken: string;
  };
  informationReferences?: WorkspaceInformationReference[];
  controlMode?: TaskControlMode;
  controlOwner?: TaskControlOwner;
  retrievedContextParts?: CanonicalRetrievedContextPart[];
  initialContext?: AgentRunInitialContext;
  beforePromptPersist?: () => void;
  /** Set only by the agent run supervisor; the provider runtime mints the grant. */
  agentRunStage?: import("../../src/lib/agent-runs/domain").AgentRunStageIdentity;
  agentRunPrompt?: import("../../src/types/chat").AgentRunPromptProvenance; // agent run supervisor only: marks the user row
  spawnedBy?: { taskId: string; autonomy: import("../../src/lib/policy/turn-policy").Autonomy | null; agentMode?: boolean }; // the calling turn caps this one
  questionAnswer?: RunQuestionAnswer; // host-owned Run reply only
  freshSession?: boolean; // agent run supervisor only: an account-pool switch starts a new conversation on that account
  turnId?: string; // host-owned run reply only: the turn ID its caller saved first, to find this turn again after a restart
}, sessionHold: ReturnType<typeof holdWorkspaceSession>) {
  const controlGeneration = taskControlGate.capture(args.taskId);
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  if (!registration) {
    throw new Error(`Workspace not found: ${args.workspaceId}`);
  }

  const workspacePath = registration.workspacePath;
  const workspaceName = registration.workspace.name;
  // From this read until the turn row is saved, the cached session holds this
  // start's changes ahead of the saved rows; no other writer may replace it.
  await sessionHold.enter();
  let session = refreshWorkspaceInformationFromPersistence({
    workspaceId: args.workspaceId,
    session: await loadWorkspaceSession(args.workspaceId, true),
  });

  // Auto-fill the Information panel from the prompt: register any Jira/PR/
  // Confluence/Figma/Slack/Storybook/Amplify URLs before the turn context is
  // built so this turn's task-awareness context already includes them.
  if (
    shouldAutoFillWorkspaceInformation({
      workspaceId: args.workspaceId,
      workspaceDefaultById: registration.project.workspaceDefaultById,
    })
  ) {
    const detectedPromptResources = detectWorkspaceResourcesInText(args.prompt);
    if (detectedPromptResources.length > 0) {
      const autofillPreview = applyDetectedWorkspaceResources({
        current: session.workspaceInformation,
        detected: detectedPromptResources,
      });
      if (autofillPreview.state !== session.workspaceInformation) {
        await updateWorkspaceInformationState({
          workspaceId: args.workspaceId,
          updater: (current) =>
            applyDetectedWorkspaceResources({
              current,
              detected: detectedPromptResources,
            }).state,
        });
        session = await loadWorkspaceSession(args.workspaceId);
      }
    }
  }

  // Delegations pre-mint a child id; other task ids must already exist.
  const delegationTaskId =
    args.parentTaskId?.trim() && args.taskId?.trim()
      ? args.taskId.trim()
      : null;
  let task = delegationTaskId
    ? (session.tasks.find((candidate) => candidate.id === delegationTaskId) ??
      null)
    : findWorkspaceTaskOrThrow({
        tasks: session.tasks,
        requestedTaskId: args.taskId,
      });

  // An existing task already has a provider, and adding a turn to it must not
  // silently move it to another one: the same conversation would continue under
  // a runtime that never saw it. Only a brand new task falls back to the
  // product default.
  const provider = args.provider ?? task?.provider ?? "claude-code";
  const model =
    args.runtimeOptions?.model?.trim() ||
    getDefaultModelForProvider({
      providerId: provider,
    });

  if (task && args.parentTaskId && !isTaskManaged(task)) {
    throw new Error("The delegated task was taken over; its controller cannot reclaim it.");
  }
  if (task) taskControlGate.assertCurrent(task.id, controlGeneration);
  // Before any control change: a refused start must not leave a running task marked as the caller's.
  if (task && session.activeTurnIdsByTask[task.id]) throw new Error(`Task already has an active turn: ${task.id}`);
  const requestedControlMode = args.controlMode ?? "managed";
  const requestedControlOwner = args.controlOwner ?? "external";
  // Only durable sources (a ticket, a PR log) stay on the task; a part that
  // describes this one turn (an agent run stage, a wake-up) still reaches this
  // turn below, but must not be re-sent with the user's later turns.
  const requestedSourceContexts = withoutTurnScopedContexts(args.retrievedContextParts ?? []);
  // The task as stored, for taking the turn back out if its prompt is not saved.
  const storedTask = task;
  const activeTaskIdBeforeTurn = session.activeTaskId;

  if (!task) {
    const taskId = delegationTaskId ?? randomUUID();
    if (args.spawnedBy && !delegationTaskId) ensureHostServicePersistenceReady().delegatedAnswers.origins.spawn(args.spawnedBy.taskId, args.workspaceId, taskId);
    task = {
      id: taskId,
      title: args.title?.trim() || buildTaskTitleFromPrompt(args.prompt),
      provider,
      updatedAt: buildRecentTimestamp(),
      unread: false,
      archivedAt: null,
      controlMode: requestedControlMode,
      controlOwner: requestedControlOwner,
      ...(args.parentTaskId?.trim()
        ? { parentTaskId: args.parentTaskId.trim() }
        : {}),
      ...(requestedSourceContexts.length > 0
        ? { sourceContexts: requestedSourceContexts }
        : {}),
    } satisfies Task;
    session = cacheWorkspaceSession(args.workspaceId, {
      ...session,
      activeTaskId: args.parentTaskId?.trim() ? session.activeTaskId : task.id,
      tasks: [task, ...session.tasks],
      messagesByTask: {
        ...session.messagesByTask,
        [task.id]: session.messagesByTask[task.id] ?? [],
      },
      nativeSessionReadyByTask: {
        ...session.nativeSessionReadyByTask,
        [task.id]: false,
      },
    });
  } else {
    const sourceContexts = mergeDurableSourceContexts(task.sourceContexts, requestedSourceContexts);
    const sourceContextsChanged =
      JSON.stringify(sourceContexts) !==
      JSON.stringify(task.sourceContexts ?? []);
    if (
      task.controlMode === requestedControlMode &&
      task.controlOwner === requestedControlOwner &&
      !sourceContextsChanged
    ) {
      // Keep the current task object when no durable metadata changed.
    } else {
      const { sourceContexts: _previous, ...rest } = task;
      task = {
        ...rest,
        controlMode: requestedControlMode,
        controlOwner: requestedControlOwner,
        ...(sourceContexts.length > 0 ? { sourceContexts } : {}),
        updatedAt: buildRecentTimestamp(),
      } satisfies Task;
      session = cacheWorkspaceSession(args.workspaceId, {
        ...session,
        tasks: session.tasks.map((item) =>
          item.id === task!.id ? task! : item,
        ),
      });
    }
  }

  session = ensureResidentTaskMessages({
    workspaceId: args.workspaceId,
    taskId: task.id,
    session,
  });
  const residentMessagesBeforeTurn = session.messagesByTask[task.id] ?? [];
  const messageCountBeforeTurn = session.messageCountByTask[task.id];

  const turnId = args.turnId ?? randomUUID();
  const existingHistory = session.messagesByTask[task.id] ?? [];
  const providerSessionCursor = args.freshSession ? null : getTurnProviderSessionCursor({ // Only the turn's own account's; none when fresh.
    sessions: session.providerSessionByTask[task.id], providerId: provider, runtimeOptions: args.runtimeOptions,
    fallbackAccountId: provider === "claude-code" || provider === "codex" ? currentProviderAccountId(provider) : undefined,
  });
  const informationReferencesContext =
    args.informationReferences && args.informationReferences.length > 0
      ? formatWorkspaceInformationReferencesContext({
          info: session.workspaceInformation,
          references: args.informationReferences,
        })
      : "";
  const informationReferencesPart: CanonicalRetrievedContextPart | null =
    informationReferencesContext
      ? {
          type: "retrieved_context",
          sourceId: "stave:automation-information-references",
          title: "Automation Information References",
          content: [
            "The automation explicitly attached these Information panel entries.",
            "Treat section references as the full current section and item references as the specific current item.",
            "",
            informationReferencesContext,
          ].join("\n"),
        }
      : null;
  // Subagent states and the answers no earlier turn carried; the turn hands the carried ones to its provider start.
  const owedAnswers = collectDelegatedTaskAnswersForTurn({ parentTaskId: task.id, lastTurnStartedAt: latestTurnStartedAt(existingHistory) });
  const delegatedTaskReceiptsPart = buildDelegatedTaskReceiptsRetrievedContext({
    children: listDelegatedTaskSummaries({ parentTaskId: task.id }), ...owedAnswers,
  });
  // Child-only rules: an agent run's stage turns keep delegating their stages.
  const delegationRules = delegatedTaskRulesFor({ parentTaskId: task.parentTaskId, agentRunStage: args.agentRunStage });
  const handoffRecordPart = buildTurnHandoffContextPart({ record: ensureHostServicePersistenceReady().taskHandoffs.read({ workspaceId: args.workspaceId, taskId: task.id }), turnId, session: providerSessionCursor });
  const repositoryMemoryPart = buildRepositoryMemoryPartForTurn({
    repositoryPath: registration.project.repositoryPath,
    history: existingHistory,
    prompt: args.prompt,
  });
  // Whatever starts a turn here (a schedule, a tracker, another agent, the
  // supervisor), its prompt is not text the user just typed. The owner's own
  // part carries the rule when it has one (an agent run stage, a wake-up).
  const callerParts = [...(args.retrievedContextParts ?? []), ...(args.initialContext?.retrievedContextParts ?? [])];
  const replyLanguagePart: CanonicalRetrievedContextPart | null = statesReplyLanguage(callerParts)
    ? null
    : { type: "retrieved_context", sourceId: REPLY_LANGUAGE_CONTEXT_SOURCE_ID, title: "Reply language", content: REPLY_LANGUAGE_RULE }; // i18n-ignore: model-facing turn context
  const historyTaskId = task.id;
  const pendingHistory = loadResumeHistory({
    history: existingHistory, messageCount: messageCountBeforeTurn, session: providerSessionCursor,
    readPage: (query) => {
      const page = ensureHostServicePersistenceReady().loadTaskMessagesPage({ ...query, workspaceId: args.workspaceId, taskId: historyTaskId });
      return page && { ...page, messages: decodeTaskMessages(page.messages.map((message) => ({ ...message, parts: [] }))) };
    },
  });
  const requestHistory = pendingHistory ? await pendingHistory : { history: existingHistory };
  if (pendingHistory) taskControlGate.assertCurrent(task.id, controlGeneration);
  const conversation = buildCanonicalConversationRequest({
    turnId,
    taskId: task.id,
    workspaceId: args.workspaceId,
    providerId: provider,
    model,
    ...requestHistory,
    userInput: args.prompt,
    fileContexts: args.initialContext?.fileContexts,
    imageContexts: args.initialContext?.imageContexts,
    mode: "chat",
    nativeSessionId: providerSessionCursor?.nativeSessionId ?? null,
    syncedThroughMessageId:
      providerSessionCursor?.syncedThroughMessageId ?? null,
    syncedThroughMessageIdBySession: providerSessionCursor?.syncedThroughMessageIdBySession,
    retrievedContextParts: [
      ...buildCurrentTaskAwarenessRetrievedContextParts({
        workspaceId: args.workspaceId,
        workspaceName,
        workspacePath,
        workspaceBranch: registration.branch,
        repositoryName: registration.project.repositoryName,
        repositoryPath: registration.project.repositoryPath,
        taskId: task.id,
        tasks: session.tasks,
        workspaceInformation: session.workspaceInformation,
      }),
      ...(repositoryMemoryPart ? [repositoryMemoryPart] : []),
      ...(handoffRecordPart ? [handoffRecordPart] : []),
      ...(delegationRules ? [{ type: "retrieved_context" as const, sourceId: "stave:delegation-rules", title: "Delegation rules", content: delegationRules }] : []), // i18n-ignore: model-facing rules
      ...(delegatedTaskReceiptsPart ? [delegatedTaskReceiptsPart] : []),
      ...(informationReferencesPart ? [informationReferencesPart] : []),
      ...(replyLanguagePart ? [replyLanguagePart] : []),
      ...(args.retrievedContextParts ?? []),
      ...(args.initialContext?.retrievedContextParts ?? []),
    ],
  });
  let questionReply: QuestionReply | undefined;
  if (args.questionAnswer) {
    const pending = findPendingUserInputMessageByRequestId({ messages: session.messagesByTask[task.id] ?? [], requestId: args.questionAnswer.requestId });
    if (!pending) throw new Error(i18n.t("agentRuns:persistentQuestion.alreadyAnswered"));
    questionReply = buildQuestionReply({ ...args.questionAnswer, sourceMessageId: pending.messageId, questions: pending.part.questions });
    session = { ...session, ...applyUserInputState({ messagesByTask: session.messagesByTask, workspaceSnapshotVersion: 0,
      taskId: task.id, messageId: pending.messageId, ...args.questionAnswer }) };
  }
  if (args.beforePromptPersist) taskControlGate.assertCurrent(task.id, controlGeneration);
  args.beforePromptPersist?.();
  const pendingState = buildPendingProviderTurnState({
    tasks: session.tasks,
    messagesByTask: session.messagesByTask,
    messageCountByTask: session.messageCountByTask,
    activeTurnIdsByTask: session.activeTurnIdsByTask,
    taskWorkspaceIdById: {},
    workspaceSnapshotVersion: 0,
    taskId: task.id,
    taskWorkspaceId: args.workspaceId,
    turnId,
    provider,
    activeModel: model,
    // Persist the same model chip details as a composer turn.
    ...(args.runtimeOptions
      ? { modelInfo: resolveTurnModelInfo({ providerId: provider, runtimeOptions: args.runtimeOptions }) }
      : {}),
    content: args.prompt,
    questionReply: questionReply ?? args.initialContext?.questionReply,
    fileContexts: args.initialContext?.fileContexts,
    imageContexts: args.initialContext?.imageContexts,
    ...(args.agentRunPrompt ? { agentRunPrompt: args.agentRunPrompt } : {}),
  });
  session = cacheWorkspaceSession(args.workspaceId, {
    ...session,
    activeTaskId: args.parentTaskId?.trim() ? session.activeTaskId : task.id,
    tasks: pendingState.tasks,
    messagesByTask: pendingState.messagesByTask,
    messageCountByTask: pendingState.messageCountByTask,
    activeTurnIdsByTask: pendingState.activeTurnIdsByTask,
  });
  session = trimResidentTaskMessages({
    workspaceId: args.workspaceId,
    taskId: task.id,
    session,
  });
  const turnSession = session;
  await savePromptOrRevert({
    turn: { taskId: task.id, turnId, storedTask, activeTaskId: activeTaskIdBeforeTurn, messages: residentMessagesBeforeTurn, messageCount: messageCountBeforeTurn },
    cache: { read: () => workspaceSessionCacheById.get(args.workspaceId), write: (next) => cacheWorkspaceSession(args.workspaceId, next) },
    // Only the prompt's new user message and the pending assistant row.
    save: (turn) => queueWorkspaceSessionPersist({ workspaceId: args.workspaceId, workspaceName, session: turnSession, taskId: turn.taskId, rejectOnError: true,
      changedMessagesByTask: { [turn.taskId]: collectChangedMessages({ before: turn.messages, after: turnSession.messagesByTask[turn.taskId] ?? [] }) } }),
  });

  session = trimResidentTaskMessages({
    workspaceId: args.workspaceId,
    taskId: task.id,
    session,
    persisted: true,
  });

  const store = ensureHostServicePersistenceReady();
  let sequence = 0;
  store.beginTurn({
    id: turnId,
    workspaceId: args.workspaceId,
    taskId: task.id,
    providerId: provider,
    accountProfileId: provider === "claude-code" || provider === "codex"
      ? (provider === "codex" ? args.runtimeOptions?.codexAccountProfileId : args.runtimeOptions?.claudeAccountProfileId) ?? currentProviderAccountId(provider) : "system-default",
    modelId: model,
  });
  // A refresh from the saved rows now keeps this turn; the slower start runs unheld.
  sessionHold.leave();

  taskControlGate.assertCurrent(task.id, controlGeneration);
  await recordTurnWorkspaceDocuments({ workspaceId: args.workspaceId, workspacePath, author: "external" });
  const started = hostTaskSteers.startTurn(
    { turnId, workspaceId: args.workspaceId, workspaceName, taskId: task.id, provider, model },
    () => providerRuntime.startTurnStream(
    {
      turnId,
      providerId: provider,
      admissionOwner: "host-task",
      hostPromptInstructions: provider === "codex" ? args.hostPromptInstructions : undefined,
      admissionPriority: args.admissionPriority ?? (args.automaticStart || args.agentRunStage || args.unattendedAutomation || args.spawnedBy || args.parentTaskId ? "automatic" : "user"),
      prompt: args.prompt,
      conversation,
      taskId: task.id,
      workspaceId: args.workspaceId,
      cwd: workspacePath,
      ...(args.unattendedAutomation
        ? { unattendedAutomation: args.unattendedAutomation }
        : {}),
      ...(args.agentRunStage ? { agentRunStage: args.agentRunStage, managedTask: isExternallyManagedTask(task) } : {}), ...(args.freshSession ? { freshSession: true } : {}),
      // Recorded as delivered only once the provider accepts the prompt.
      ...(owedAnswers.delivered.length > 0 ? { subagentAnswers: owedAnswers.delivered } : {}),
      runtimeOptions: capSpawnedTurnOptions({ providerId: provider, root: workspacePath, spawnedBy: args.spawnedBy, options: {
        ...(isExternallyManagedTask(task)
          ? resolveManagedTaskRuntimeOptions({
              providerId: provider,
              defaultPermissionOptions: userSettingsPermissionOptions(provider, store.delegationPolicies?.loadSettings()),
              ...(args.runtimeOptions
                ? { runtimeOptions: args.runtimeOptions }
                : {}),
              defaultProviderTimeoutMs: normalizeProviderTimeoutMs({
                value: store.loadAutomationProviderTimeoutMs(),
              }),
            })
          // A task the user owns answers them in the style they set; a
          // caller's own value wins. An externally managed task answers its controller.
          : { ...hostTurnResponseStyle(store.delegationPolicies?.loadResponseStyle()), ...args.runtimeOptions }),
        model,
      } }),
    },
    {
      onEvent: (event) => {
        sequence += 1;
        const eventSequence = sequence;
        const activityEvent = repositoryLocalMcpTaskTurnActivityEvent(event);
        void workspaceProviderEventQueue
          .enqueue(args.workspaceId, async () => {
            try {
              await handleProviderEvent({
                workspaceId: args.workspaceId,
                workspaceName,
                taskId: task.id,
                provider,
                model,
                turnId,
                sequence: eventSequence,
                event,
              });
            } finally {
              // A done event that fails to apply still ends the turn's steer route.
              if (event.type === "done") hostTaskSteers.unregister(turnId);
            }
            if (event.type === "done") {
              // Before the done update, so the renderer's refresh sees the revisions.
              await recordTurnWorkspaceDocuments({
                workspaceId: args.workspaceId,
                workspacePath,
                taskId: task.id,
                turnId,
              });
            }
            emitTaskTurnUpdate({
              workspaceId: args.workspaceId,
              taskId: task.id,
              turnId,
              providerId: provider,
              model,
              sequence: eventSequence,
              eventType: event.type,
              done: event.type === "done",
              ...(event.type === "done"
                ? { terminalReceipt: displayTurnReceipt(store.getTurnReceipt(turnId)) }
                : {}),
              ...(activityEvent ? { activityEvents: [activityEvent] } : {}),
            });
          })
          .catch((error) => {
            console.error("[stave-mcp] failed to apply provider event", error, {
              workspaceId: args.workspaceId,
              taskId: task.id,
              turnId,
              eventType: event.type,
            });
          });
      },
    },
  ));

  if (!started.ok) {
    throw new Error("Failed to start provider turn.");
  }

  emitTaskTurnUpdate({
    workspaceId: args.workspaceId,
    taskId: task.id,
    turnId,
    providerId: provider,
    model,
    sequence: 0,
    eventType: "started",
    done: false,
  });

  return {
    workspaceId: args.workspaceId,
    taskId: task.id,
    taskTitle: task.title,
    turnId,
    provider,
    model,
  } satisfies TaskRunResult;
}

/**
 * Trusted Crane dispatch starts as an ordinary Stave task. The connector keeps
 * tracking the returned first turn, while the user retains task-level control
 * for approvals, questions, steering, and follow-up turns from the beginning.
 */
export async function runLocallyApprovedCraneKickoff(
  args: Omit<Parameters<typeof runTask>[0], "controlMode" | "controlOwner">,
) {
  return runTask({
    ...args,
    // Dispatched by the external tracker, not typed by the user: it waits behind user turns.
    automaticStart: true,
    controlMode: "interactive",
    controlOwner: "stave",
  });
}

/** Lists one workspace's tasks for `stave_list_tasks`; the rules live in `local-mcp-task-list.ts`. */
export async function listWorkspaceTasks(args: WorkspaceTaskListArgs) {
  const { repositories } = await loadNormalizedRepositories();
  if (!findWorkspaceRegistration({ repositories, workspaceId: args.workspaceId })) throw new Error(`Workspace not found: ${args.workspaceId}`);
  const session = await loadWorkspaceSession(args.workspaceId);
  const store = ensureHostServicePersistenceReady();
  return summarizeWorkspaceTasks({ ...args, tasks: session.tasks, activeTurnIdsByTask: session.activeTurnIdsByTask,
    readMessages: (taskIds) => {
      const tails = store.loadTaskMessageTails({ workspaceId: args.workspaceId, taskIds, limit: WORKSPACE_TASK_LIST_PENDING_SCAN });
      return (taskId) => { const raw = tails ? tails[taskId] : session.messagesByTask[taskId] ?? []; if (!raw) throw new Error(`Task history is unreadable: ${taskId}`); return decodeTaskMessages(raw); };
    } });
}

export async function getTaskStatus(args: {
  workspaceId: string;
  taskId: string;
  turnId?: string;
  refresh?: boolean;
}) {
  args = NotificationTaskStatusArgsSchema.parse(args);
  const session = args.refresh ? await readSavedWorkspaceSession(args.workspaceId) : await loadWorkspaceSession(args.workspaceId);
  const task = session.tasks.find((item) => item.id === args.taskId);
  if (!task) {
    throw new Error(`Task not found: ${args.taskId}`);
  }

  const store = ensureHostServicePersistenceReady();
  const recentTurns = store.listTurns({
    workspaceId: args.workspaceId,
    taskId: args.taskId,
    limit: 1,
    turnId: args.turnId,
  });
  const latestTurn = recentTurns[0] ?? null;
  const readPage = (offset: number) => store.loadTaskMessagesPage({
    workspaceId: args.workspaceId, taskId: args.taskId, limit: 120, offset,
  });
  const recentPage = readPage(0);
  const messages = decodeTaskMessages(recentPage?.messages ?? session.messagesByTask[task.id] ?? []);

  return {
    workspaceId: args.workspaceId,
    taskId: task.id,
    title: task.title,
    provider: task.provider,
    updatedAt: task.updatedAt,
    activeTurnId: session.activeTurnIdsByTask[task.id] ?? null,
    latestTurnId: latestTurn?.id ?? null,
    latestTurnCompletedAt: latestTurn?.completedAt ?? null,
    messageCount: messages.length,
    ...projectTurnStatus({
      turn: latestTurn, messages, targeted: !!args.turnId,
      readOlderMessages: recentPage?.hasMoreOlder && latestTurn?.completedAt ? (offset) => decodeTaskMessages(readPage(offset)?.messages ?? []) : undefined,
      memoryError: latestTurn ? terminalTurnErrorById.get(latestTurn.id) ?? null : null,
      readEvents: (turnId) => store.getStreamEvents({ turnId }),
    }),
    pendingApprovals: findPendingApprovals(messages),
    pendingUserInputs: findPendingUserInputs(messages),
  } satisfies TaskStatusResult;
}

/**
 * Clears the delegation link on a delegated task so it re-enters ordinary
 * workspace listings. `parentTaskId` is the listing predicate
 * (`isDelegatedTask`), so a detached child that kept it would stay hidden
 * from every workspace-level task listing forever — a possibly still-running
 * session nobody can find once its parent is archived. Detach's contract is
 * "the child carries on as an ordinary task", and this is what makes that
 * true in the task listings, not just in the ledger.
 *
 * Idempotent: releasing a task that has no parent link reports
 * `released: false` and changes nothing.
 */
export async function releaseTaskParent(args: {
  workspaceId: string;
  taskId: string;
}): Promise<{ released: boolean }> {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  if (!registration) {
    throw new Error(`Workspace not found: ${args.workspaceId}`);
  }
  const session = await loadWorkspaceSession(args.workspaceId);
  const task = session.tasks.find((item) => item.id === args.taskId);
  if (!task) {
    throw new Error(`Task not found: ${args.taskId}`);
  }
  if (!task.parentTaskId) {
    return { released: false };
  }
  const updated = cacheWorkspaceSession(args.workspaceId, {
    ...session,
    tasks: session.tasks.map((item) =>
      item.id === args.taskId ? { ...item, parentTaskId: null } : item,
    ),
  });
  await queueWorkspaceSessionPersist({
    workspaceId: args.workspaceId,
    workspaceName: registration.workspace.name,
    session: updated,
  });
  return { released: true };
}

/**
 * Everything the supervisor needs to decide whether a wake-up may fire.
 *
 * Deliberately separate from `getTaskStatus`: that shape is an automation's view of
 * a run it started, while this one answers "is this pre-existing task still the
 * same task, still free, and still on the runtime the wake-up agreed to".
 * Unlike `getTaskStatus` it reports a missing workspace or task as `exists:
 * false` rather than throwing, because a deleted task is a normal terminal
 * outcome for a wake-up, not an error.
 *
 * Used by: `electron/host-service/wake-up-runtime.ts`.
 */
export async function getTaskSupervisionSnapshot(args: {
  workspaceId: string;
  taskId: string;
}): Promise<TaskSupervisionSnapshot> {
  const missing: TaskSupervisionSnapshot = {
    workspaceId: args.workspaceId,
    taskId: args.taskId,
    repositoryPath: null,
    exists: false,
    archived: false,
    providerId: null,
    model: null,
    activeTurnId: null,
    pendingApprovalCount: 0,
    pendingUserInputCount: 0,
  };

  const { repositories, store } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  if (!registration) {
    // An archived workspace can come back with its tasks, a deleted one cannot.
    return store.workspaceArchives.unregisteredFate(args.workspaceId) === "deleted" ? { ...missing, workspaceGone: true } : missing;
  }

  const session = await readSavedWorkspaceSession(args.workspaceId);
  const task = session.tasks.find((item) => item.id === args.taskId);
  if (!task) {
    return { ...missing, repositoryPath: registration.project.repositoryPath };
  }

  const messages = decodeTaskMessages(
    store.loadTaskMessagesPage({
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      limit: 40,
    })?.messages ?? session.messagesByTask[args.taskId] ?? []);

  return {
    workspaceId: args.workspaceId,
    taskId: task.id,
    repositoryPath: registration.project.repositoryPath,
    exists: true,
    managed: isTaskManaged(task),
    archived: Boolean(task.archivedAt),
    providerId: task.provider,
    model: resolveTaskModel({ messages, draft: session.promptDraftByTask[task.id], providerId: task.provider }),
    activeTurnId: session.activeTurnIdsByTask[task.id] ?? null,
    pendingApprovalCount: findPendingApprovals(messages).length,
    pendingUserInputCount: findPendingUserInputs(messages).length, pendingRequests: describePendingRequests(messages, 6),
  };
}

/**
 * A supervisor turn that never reached its task: a wake-up that consumed its
 * receipt, or an agent run turn that could not start.
 *
 * `task.turn_failed` rather than a new kind — from the user's side that is
 * exactly what happened, and inventing a supervisor-only kind would widen the
 * notification surface for no new decision. The dedupe key carries the reason
 * so a repeated failure of the same kind collapses into one row.
 */
/** Adds an idle task; only the existing supervisor starts its turns. */
export async function createIdleTask(args: { workspaceId: string; title: string; provider: ProviderId; model?: string | null; autoRouting?: boolean; taskId?: string; parentTaskId?: string }) {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({ repositories, workspaceId: args.workspaceId });
  if (!registration) throw new Error(`Workspace not found: ${args.workspaceId}`);
  // Held until saved: a refresh before then would drop the new task.
  return withHeldWorkspaceSession(args.workspaceId, async () => {
    const added = addIdleTask(await loadWorkspaceSession(args.workspaceId, true), args);
    const next = cacheWorkspaceSession(args.workspaceId, added.session);
    await queueWorkspaceSessionPersist({ workspaceId: args.workspaceId, workspaceName: registration.workspace.name, session: next });
    localMcpEventListener?.({ type: "workspace-changed", payload: { workspaceId: args.workspaceId, repositoryPath: registration.project.repositoryPath } });
    return { taskId: added.taskId };
  });
}

export async function notifySupervisorProblem(args: {
  workspaceId: string;
  taskId: string;
  body: string;
  payload: Record<string, unknown>;
  dedupeKey: string;
}) {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  const session = await loadWorkspaceSession(args.workspaceId);
  const task =
    session.tasks.find((candidate) => candidate.id === args.taskId) ?? null;
  const taskTitle = task?.title || "Task";
  await persistNotification({
    id: randomUUID(),
    kind: "task.turn_failed",
    title: taskTitle,
    body: args.body,
    repositoryPath: registration?.project.repositoryPath ?? null,
    repositoryName: registration?.project.repositoryName ?? null,
    workspaceId: args.workspaceId,
    workspaceName: registration?.workspace.name ?? null,
    taskId: args.taskId,
    taskTitle,
    turnId: null,
    providerId: task?.provider ?? null,
    action: null,
    payload: args.payload,
    dedupeKey: args.dedupeKey,
  });
}

export async function notifyWakeUpFailed(args: {
  workspaceId: string;
  taskId: string;
  triggerKind: "schedule" | "completion" | "pull_request";
  detail: string;
}) {
  await notifySupervisorProblem({
    workspaceId: args.workspaceId,
    taskId: args.taskId,
    body: args.triggerKind === "completion"
      ? `A wake-up could not report finished delegated work: ${args.detail}`
      : `${args.triggerKind === "pull_request" ? "A pull request watch" : "A scheduled wake-up"} turn could not start: ${args.detail}`,
    payload: { source: "wake-up", triggerKind: args.triggerKind },
    dedupeKey: `wake-up.wake_failed:${args.taskId}:${args.detail}`,
  });
}

async function releaseManagedTaskControl(args: {
  workspaceId: string;
  taskId: string;
  requiredOwner?: TaskControlOwner;
  sourceContexts?: CanonicalRetrievedContextPart[];
}) {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  if (!registration) {
    throw new Error(`Workspace not found: ${args.workspaceId}`);
  }
  let session = await loadWorkspaceSession(args.workspaceId);
  const task =
    session.tasks.find((candidate) => candidate.id === args.taskId) ?? null;
  if (!task) {
    throw new Error(`Task not found: ${args.taskId}`);
  }
  if (session.activeTurnIdsByTask[task.id]) {
    throw new Error(`Task still has an active turn: ${task.id}`);
  }
  const sourceContexts = mergeDurableSourceContexts(task.sourceContexts, args.sourceContexts ?? []);
  const sourceContextsChanged =
    JSON.stringify(sourceContexts) !==
    JSON.stringify(task.sourceContexts ?? []);
  const canRelease =
    task.controlMode === "managed" &&
    (!args.requiredOwner || task.controlOwner === args.requiredOwner);
  if (!canRelease && !sourceContextsChanged) {
    return {
      workspaceId: args.workspaceId,
      taskId: task.id,
      released: false,
    };
  }
  const { sourceContexts: _previous, ...taskWithoutSources } = task;
  const releasedTask: Task = {
    ...taskWithoutSources,
    ...(canRelease
      ? {
          controlMode: "interactive" as const,
          controlOwner: "stave" as const,
        }
      : {}),
    ...(sourceContexts.length > 0 ? { sourceContexts } : {}),
    updatedAt: buildRecentTimestamp(),
  };
  session = cacheWorkspaceSession(args.workspaceId, {
    ...session,
    tasks: session.tasks.map((candidate) =>
      candidate.id === task.id ? releasedTask : candidate,
    ),
  });
  await queueWorkspaceSessionPersist({
    workspaceId: args.workspaceId,
    workspaceName: registration.workspace.name,
    session,
  });
  return {
    workspaceId: args.workspaceId,
    taskId: task.id,
    released: canRelease,
  };
}

export function releaseLocallyManagedTaskControl(args: {
  workspaceId: string;
  taskId: string;
  sourceContexts?: CanonicalRetrievedContextPart[];
}) {
  return releaseManagedTaskControl({
    ...args,
    requiredOwner: "stave",
  });
}

export async function stopManagedTaskTurn(args: {
  expectedTurnId?: string;
  workspaceId: string;
  taskId: string;
  /** Local MCP only: refuse a task no external client drives or a delegation owns; checked in the queue. */
  externalOnly?: boolean;
  stalledTurnId?: string; // stall watchdog only: stop exactly this turn of any task and keep its provider session for the restart
}): Promise<{ workspaceId: string; taskId: string; stopped: boolean; turnId?: string; reason?: ManagedTaskStopRefusal }> {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({
    repositories,
    workspaceId: args.workspaceId,
  });
  if (!registration) {
    throw new Error(`Workspace not found: ${args.workspaceId}`);
  }

  return workspaceProviderEventQueue.enqueue(args.workspaceId, async () => {
    let session = await loadWorkspaceSession(args.workspaceId);
    const task =
      session.tasks.find((candidate) => candidate.id === args.taskId) ?? null;
    if (!task) {
      throw new Error(`Task not found: ${args.taskId}`);
    }
    const activeTurnId = session.activeTurnIdsByTask[task.id];
    if (args.expectedTurnId !== undefined && activeTurnId !== args.expectedTurnId)
      return { workspaceId: args.workspaceId, taskId: task.id, stopped: false };
    const refusal = args.stalledTurnId ? (activeTurnId === args.stalledTurnId ? null : "notRunning") : managedTaskStopRefusal({ task, activeTurnId, externalOnly: args.externalOnly });
    if (refusal || !activeTurnId) return { workspaceId: args.workspaceId, taskId: task.id, stopped: false, ...(args.externalOnly ? { reason: refusal ?? "notRunning" } : {}) };

    providerRuntime.abortTurn({ turnId: activeTurnId });
    providerRuntime.cleanupTask({ taskId: task.id });

    const interrupted = interruptActiveTaskTurns({
      tasks: [task],
      messagesByTask: session.messagesByTask,
      messageCountByTask: session.messageCountByTask,
      activeTurnIdsByTask: session.activeTurnIdsByTask,
      notice: MANAGED_TASK_STOP_NOTICE,
    });
    const providerSessionByTask = { ...session.providerSessionByTask };
    const providerGoalByTask = { ...session.providerGoalByTask };
    if (!args.stalledTurnId) delete providerSessionByTask[task.id];
    delete providerGoalByTask[task.id];
    session = cacheWorkspaceSession(args.workspaceId, {
      ...session,
      messagesByTask: interrupted.messagesByTask,
      activeTurnIdsByTask: interrupted.activeTurnIdsByTask,
      providerSessionByTask,
      providerGoalByTask,
      nativeSessionReadyByTask: {
        ...session.nativeSessionReadyByTask,
        [task.id]: false,
      },
    });
    terminalTurnErrorById.set(activeTurnId, MANAGED_TASK_STOP_NOTICE);
    localMcpTurnJournal.flush(activeTurnId);
    ensureHostServicePersistenceReady().completeTurn({
      id: activeTurnId,
      usage: takeTurnUsage(activeTurnId),
      stopReason: "user_abort",
    });
    await queueWorkspaceSessionPersist({
      workspaceId: args.workspaceId,
      workspaceName: registration.workspace.name,
      session,
    });

    return {
      workspaceId: args.workspaceId,
      taskId: task.id,
      stopped: true,
      turnId: activeTurnId,
    };
  });
}

export async function takeOverManagedTaskControl(args: {
  workspaceId: string;
  taskId: string;
  sourceContexts?: CanonicalRetrievedContextPart[];
}, afterRelease?: () => Promise<unknown>) {
  const finish = taskControlGate.beginTakeover(args.taskId);
  try {
    await taskControlGate.waitForStart(args.taskId);
    await stopManagedTaskTurn(args);
    const result = await releaseManagedTaskControl(args);
    if (result.released) await afterRelease?.();
    return result;
  } finally { finish(); }
}

/** The host session with the task's resident messages; a shell rebuild leaves them empty. */
async function loadTaskInteractionSession(workspaceId: string, taskId: string, refresh = false) {
  const session = refresh ? await readSavedWorkspaceSession(workspaceId) : await loadWorkspaceSession(workspaceId);
  if (refresh) {
    const page = ensureHostServicePersistenceReady().loadTaskMessagesPage({ workspaceId, taskId, limit: MAX_LOADED_TASK_MESSAGES });
    if (!page) throw new Error("Task history is unavailable. Reopen the task before continuing.");
    return cacheWorkspaceSession(workspaceId, { ...session,
      messagesByTask: { ...session.messagesByTask, [taskId]: decodeTaskMessages(page.messages) },
      messageCountByTask: { ...session.messageCountByTask, [taskId]: page.totalCount },
    });
  }
  return ensureResidentTaskMessages({ workspaceId, taskId, session });
}

export async function respondApproval(args: HostApprovalArgs) {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({ repositories, workspaceId: args.workspaceId });
  if (!registration) throw new Error(`Workspace not found: ${args.workspaceId}`);
  return workspaceProviderEventQueue.enqueue(args.workspaceId, async () => {
    const session = await loadTaskInteractionSession(args.workspaceId, args.taskId, args.expectedMessageId != null);
    const activeTurnId = session.activeTurnIdsByTask[args.taskId];
    if (args.expectedTurnId && args.expectedTurnId !== activeTurnId) {
      throw new ProviderDecisionDeliveryError("The turn changed before the response was sent.", "request-interrupted");
    }
    // The reasons let a caller tell an approval that is gone from one that
    // failed to deliver, as the user-input path does.
    if (!activeTurnId) {
      throw new ProviderDecisionDeliveryError(`No active turn found for task ${args.taskId}.`, "request-interrupted");
    }

    const messages = session.messagesByTask[args.taskId] ?? [];
    const approval = findPendingApprovalMessageByRequestId({
      messages,
      requestId: args.requestId,
    });
    if (!approval || (args.expectedMessageId && approval.messageId !== args.expectedMessageId)) {
      const answered = messages.some((message) => message.parts.some((part) => part.type === "approval" &&
        part.requestId === args.requestId && part.state !== "approval-requested"));
      throw new ProviderDecisionDeliveryError(`Pending approval not found: ${args.requestId}`,
        answered ? "already-answered" : "unknown-request");
    }

    const result = await providerRuntime.respondApproval({
      turnId: activeTurnId,
      requestId: args.requestId,
      approved: args.approved,
    });
    if (!result.ok) {
      throw new ProviderDecisionDeliveryError(result.message, result.reason);
    }
    clearManagedApprovalAutoDeny({ turnId: activeTurnId, requestId: args.requestId });

    const nextMessagesState = applyApprovalState({
      messagesByTask: session.messagesByTask,
      workspaceSnapshotVersion: 0,
      taskId: args.taskId,
      messageId: approval.messageId,
      requestId: args.requestId,
      approved: args.approved,
      resolution: buildApprovalResolution({
        approved: args.approved, source: args.decidedBy?.source ?? "user", decidedAt: Date.now(),
        ...(args.decidedBy ? { reason: args.decidedBy.reason } : { scope: "once" }),
      }),
    });
    const nextSession = cacheWorkspaceSession(args.workspaceId, {
      ...session,
      messagesByTask: nextMessagesState.messagesByTask,
    });
    // Write only this task's changed message. The cached session's other
    // tasks can be older than what the renderer saved since.
    await queueWorkspaceSessionPersist({
      workspaceId: args.workspaceId,
      workspaceName: registration.workspace.name,
      session: nextSession,
      taskId: args.taskId,
      changedMessagesByTask: { [args.taskId]: changedTaskMessages(nextSession, args.taskId, approval.messageId) },
    });
    return {
      ok: true,
      workspaceId: args.workspaceId,
      taskId: args.taskId,
      requestId: args.requestId,
      approved: args.approved,
    };
  });
}

export async function respondUserInput(args: HostUserInputArgs) {
  const { repositories } = await loadNormalizedRepositories();
  const registration = findWorkspaceRegistration({ repositories, workspaceId: args.workspaceId });
  if (!registration) throw new Error(`Workspace not found: ${args.workspaceId}`);
  return respondHostUserInput(args, {
    workspaceName: registration.workspace.name,
    enqueue: (key, operation) => workspaceProviderEventQueue.enqueue(key, operation),
    load: (workspaceId, taskId) => loadTaskInteractionSession(workspaceId, taskId, args.expectedMessageId != null), respond: providerRuntime.respondUserInput,
    cache: cacheWorkspaceSession, persist: queueWorkspaceSessionPersist,
  });
}

/** The checkout path of a known workspace, or null when no repository lists it. */
export async function resolveKnownWorkspacePath(workspaceId: string): Promise<string | null> {
  const { repositories } = await loadNormalizedRepositories();
  return findWorkspaceRegistration({ repositories, workspaceId })?.workspacePath ?? null;
}

export async function listKnownRepositories() {
  const { repositories } = await loadNormalizedRepositories();
  return repositories.map((repository) => ({
    repositoryPath: repository.repositoryPath,
    repositoryName: repository.repositoryName,
    defaultBranch: repository.defaultBranch,
    activeWorkspaceId: repository.activeWorkspaceId,
    defaultWorkspaceId: resolveCurrentRepositoryDefaultWorkspaceId({
      repositoryPath: repository.repositoryPath,
      workspaces: repository.workspaces,
      workspaceDefaultById: repository.workspaceDefaultById,
    }),
    workspaces: toWorkspaceList(repository),
  }));
}


/** Reattach a durable queued turn without adding its already-persisted prompt again. */
export async function resumeQueuedProviderTurn(args: import("../providers/types").StreamTurnArgs) {
  if (!args.workspaceId || !args.taskId || !args.turnId) throw new Error("Queued host turn has no task identity.");
  const { workspaceId, taskId, turnId } = args;
  const session = await loadWorkspaceSession(workspaceId);
  const task = session.tasks.find(row => row.id === taskId);
  if (!task || task.archivedAt || session.activeTurnIdsByTask[taskId] !== turnId) throw new Error("Queued host turn no longer belongs to its task.");
  const model = args.runtimeOptions?.model ?? "default";
  const provider = args.providerId;
  const workspaceName = workspaceId;
  let sequence = ensureHostServicePersistenceReady().getStreamEvents({ turnId }).at(-1)?.sequence ?? 0;
  hostTaskSteers.startTurn({ turnId, workspaceId, workspaceName, taskId, provider, model }, () => providerRuntime.startTurnStream(args, {
    onEvent(event) {
      const eventSequence = ++sequence;
      void workspaceProviderEventQueue.enqueue(workspaceId, async () => {
        await handleProviderEvent({ workspaceId, workspaceName, taskId, provider, model, turnId, sequence: eventSequence, event });
        if (event.type === "done") hostTaskSteers.unregister(turnId);
        emitTaskTurnUpdate({ workspaceId, taskId, turnId, providerId: provider, model, sequence: eventSequence, eventType: event.type, done: event.type === "done" });
      });
    },
  }));
}
