import type { HandoffFollowUpSectionId } from "@/lib/task-context/handoff-follow-up";
import type { TaskAttentionTarget } from "@/lib/bridge/task-attention";
import type { InterruptedTask, RestartRecovery } from "@/store/restart-continuation";
import type {
  TaskProviderSessionState,
  WorkspaceSummary,
} from "@/lib/db/workspaces.db";
import type { LocalMcpTaskTurnUpdate } from "@/lib/local-mcp/task-turn-update";
import type { ApprovalRuleDecider } from "@/lib/approvals/approval-resolution";
import type { UsageLimitPauseByTask } from "@/store/task-work-pause";
import type { TaskMessagesLoadResult } from "@/store/app-store-workspace-action-types";
import type { WorkspaceArchiveConfirmation } from "@/store/workspace-archive-cleanup";
import type {
  AppNotification,
  NotificationsLoad,
} from "@/lib/notifications/notification.types";
import type { PersistenceBootstrapPhase } from "@/lib/persistence/bootstrap-status";
import type {
  ProviderGoalSnapshot,
  ProviderId,
  ProviderRuntimeCapabilities,
  ClaudeFileRewindResponse,
  RateLimitsSnapshotResponse,
} from "@/lib/providers/provider.types";
import type { UpdateModelRuntimePreferenceArgs } from "@/lib/providers/model-runtime-preferences";
import type {
  ProviderTurnActivitySnapshot,
  RetainedTurnActivityByTask,
} from "@/lib/providers/turn-status";
import type { WorkspacePrInfo } from "@/lib/pr-status";
import type {
  WorkspaceSettledReason,
  WorkspaceSettlementRecord,
} from "@/lib/bridge/workspace-settlement";
import type { DelegatedTaskSummary } from "@/lib/runs/delegated-task";
import type { TurnIntentComplianceResult } from "@/lib/source-control-review";
import type { SkillCatalogEntry, SkillCatalogRoot } from "@/lib/skills/types";
import type { Macro, MacroTokenMatch } from "@/lib/macros/types";
import type { TaskPreset } from "@/lib/task-presets";
import type { TaskFilter } from "@/lib/tasks";
import type {
  CliSessionContextMode,
  WorkspaceActiveSurface,
  WorkspaceCliSessionTab,
  WorkspaceTerminalTab,
} from "@/lib/terminal/types";
import type { CustomThemeDefinition } from "@/lib/themes";
import type { WorkspaceInformationState } from "@/lib/workspace-information";
import type { TurnVerificationResult } from "@/lib/workspace-scripts";
import type {
  CompareRun,
  StartCompareRun,
  StartCompareRunResult,
} from "@/lib/compare-runs";
import type { AppSettings } from "@/store/app-settings";
import type { AutoRoutingDecisionRecord } from "@/lib/routing/auto-routing";
import type { AppActiveSurface, AppSurfaceActions } from "@/store/app-surface";
import type {
  FailedOutgoingSend,
  FailedOutgoingSendsByTask,
} from "@/store/failed-send-recovery";
import type { LayoutState } from "@/store/layout.utils";
import type { RecentRepositoryState } from "@/store/repository.utils";
import type {
  ProjectOverridableSettingKey,
  ProjectSettingsOverrides,
} from "@/store/project-settings-overrides";
import type { TaskScrollToLatestRequest } from "@/store/task-scroll.utils";
import type { KickoffWorkspaceResult, WorkspaceKickoffActions } from "@/store/workspace-kickoff-actions";
import type {
  WorkspacePaneStoreActions,
  WorkspacePaneStoreState,
} from "@/store/workspace-pane-state";
import type { WorkspaceSessionState } from "@/store/workspace-session-state";
import type {
  Attachment,
  ChatMessage,
  EditorTab,
  PromptDraft,
  PromptDraftRuntimeOverrides,
  Task,
  TaskSourceContext,
  TaskTakeoverResult,
} from "@/types/chat";
import type { ReviewComment, ReviewCommentSide } from "@/types/review";
import type {
  RepositoryAppearanceColorId,
  RepositoryAppearanceIconId,
} from "@/store/repository.utils";

export type NotificationContextOpenResult =
  | { status: "opened" }
  | { status: "archived-task"; taskId: string; taskTitle: string };

export interface SkillCatalogState {
  status: "idle" | "loading" | "ready" | "error";
  workspacePath: string | null;
  sharedSkillsHome: string | null;
  /** When the last read was attempted, successful or not; retries are spaced from it. */
  fetchedAt: string | null;
  /**
   * When `skills` and `roots` were read for these roots. Unset until a read
   * succeeds; a failed refresh keeps it, and the lists, from the last success.
   */
  loadedAt?: string | null;
  skills: SkillCatalogEntry[];
  roots: SkillCatalogRoot[];
  detail: string;
}

export interface SendBlockedUsageLimit {
  providerId: ProviderId;
  accountProfileId?: string;
  model?: string;
  windowLabel: string;
  /** Epoch ms, or null when the provider did not report a reset. */
  resetsAt: number | null;
}

/**
 * How an approval or question answer ended. `skipped`: the request was no longer pending,
 * or the provider could no longer answer it and the caller asked to close it. `unanswerable`
 * on a failure: nothing can deliver an answer any more, so retrying cannot succeed and the
 * caller may offer to close the request instead.
 */
export type InteractionAnswerOutcome =
  /**
   * `earlierAnswer`: an earlier answer to the same question was the one
   * delivered and recorded; this answer was not sent (a delegated child's
   * question answered again while the first answer was unconfirmed).
   */
  | { status: "delivered"; earlierAnswer?: true }
  | { status: "skipped" }
  | { status: "failed"; message: string; unanswerable?: true };

export type SendUserMessageResult =
  | {
      status: "blocked";
      reason?:
        | "account-limit"
        | "approval-pending"
        | "auto-routing-disabled"
        | "workspace-path-missing";
      message?: string;
      /** Set with `reason: "account-limit"`: which limit, and when it resets. */
      usageLimit?: SendBlockedUsageLimit;
    }
  | { status: "queued"; taskId: string; workspaceId: string }
  | { status: "steered"; taskId: string; workspaceId: string; turnId: string }
  | {
      status: "steer-delivery-unknown";
      taskId: string;
      workspaceId: string;
      message: string;
    }
  | {
      status: "steer-unavailable";
      taskId: string;
      workspaceId: string;
      message: string;
    }
  | { status: "started"; taskId: string; workspaceId: string; turnId: string }
  /** An Agent-mode prompt started an agent run; the host starts its turns. */
  | {
      status: "run-started";
      taskId: string;
      workspaceId: string;
      agentRunId: string;
    }
  | {
      /**
       * The message never reached the provider. Its payload is parked as a
       * failed outgoing bubble on the task (see {@link FailedOutgoingSend}),
       * which is also why the composer is left cleared: the text and
       * attachments now live on that bubble, and Dismiss is what drops them.
       */
      status: "send-failed";
      taskId: string;
      workspaceId: string;
      failedSendId: string;
      message: string;
    };

export type ConversationThreadActionResult =
  { ok: true; detail: string; taskId?: string } | { ok: false; detail: string };

export interface AppState
  extends
    AppSurfaceActions,
    WorkspaceKickoffActions,
    WorkspacePaneStoreState,
    WorkspacePaneStoreActions {
  hasHydratedWorkspaces: boolean;
  workspaceSnapshotVersion: number;
  promptDraftPersistenceVersion: number;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  repositoryPath: string | null;
  recentRepositories: RecentRepositoryState[];
  defaultBranch: string;
  workspaceBranchById: Record<string, string>;
  workspacePathById: Record<string, string>;
  workspaceDefaultById: Record<string, boolean>;
  /**
   * When the user last actually worked in each workspace, keyed by workspace
   * id. Persisted, and stamped wherever a workspace deliberately becomes the
   * active one: workspace switch, project open, and workspace creation. Turn
   * activity is covered separately by task `updatedAt`, which Bridge folds in.
   * Distinct from `WorkspaceSummary.updatedAt`, which bumps on any snapshot
   * flush and so cannot tell a live workspace from a merely remembered one.
   */
  workspaceLastActiveAtById: Record<string, string>;
  /** PR info cache per workspace – transient, not persisted across sessions. */
  workspacePrInfoById: Record<string, WorkspacePrInfo>;
  /**
   * Work queue settling per workspace (settled, snoozed, kept active, last
   * message). Persisted; see `src/lib/bridge/workspace-settlement.ts`.
   */
  workspaceSettlementById: Record<string, WorkspaceSettlementRecord>;
  /** Claude/Codex usage for the bottom status bar – transient, not persisted. */
  rateLimitsSnapshot: RateLimitsSnapshotResponse | null;
  /**
   * Latest Auto (model router) decision per task – transient, not persisted.
   * Lets the composer pill and summaries explain what Auto resolved to.
   */
  autoRoutingDecisionByTask: Record<string, AutoRoutingDecisionRecord>;
  rateLimitsUpdatedAtByProvider: Partial<Record<ProviderId, number>>;
  /** Usage reads in flight per provider; absent means none. */
  rateLimitsInFlightByProvider: Partial<Record<ProviderId, number>>;
  rateLimitsLoading: boolean;
  rateLimitsError: string | null;
  isDarkMode: boolean;
  activeTaskId: string;
  draftProvider: ProviderId;
  promptDraftByTask: Record<string, PromptDraft>;
  workspaceInformation: WorkspaceInformationState;
  promptFocusNonce: number;
  providerCommandCatalogRefreshNonce: number;
  workspacePlansRefreshNonce: number;
  tasks: Task[];
  messagesByTask: Record<string, ChatMessage[]>;
  /**
   * Outgoing messages that failed to send, per task, in memory only.
   *
   * Kept out of `messagesByTask` on purpose: nothing was sent, so a failed
   * payload must never enter the persisted transcript, the message count, or
   * the conversation history handed to a provider.
   */
  failedSendsByTask: FailedOutgoingSendsByTask;
  /**
   * Tasks whose work stopped at a provider usage limit, persisted. Their
   * queue holds until the user resumes, or until an armed auto-resume fires.
   */
  usageLimitPauseByTask: UsageLimitPauseByTask;
  restartRecovery: RestartRecovery;
  interruptedTasks: InterruptedTask[];
  restartPendingTasks: InterruptedTask[];
  recoverInterruptedTasks: () => Promise<void>;
  continueInterruptedTask: (args: { taskId: string; automatic?: boolean }) => Promise<void>;
  dismissInterruptedTasks: (args?: { taskId?: string }) => void;
  /**
   * Tasks whose queue, restored from the previous run of the app, the user
   * released. Until then those items wait instead of sending on completion.
   */
  restoredQueueReleasedByTask: Record<string, true | number | undefined>;
  messageCountByTask: Record<string, number>;
  taskMessagesLoadingByTask: Record<string, boolean>;
  /** Newer messages omitted by a bounded history window. */
  taskMessageWindowOffsetByTask: Record<string, number>;
  /** Read-only history windows; live replay and persistence keep their own tail. */
  taskHistoryMessagesByTask: Record<string, ChatMessage[]>;
  taskHistoryMessageCountByTask: Record<string, number>;
  layout: LayoutState;
  settings: AppSettings;
  editorTabs: EditorTab[];
  activeEditorTabId: string | null;
  terminalTabs: WorkspaceTerminalTab[];
  activeTerminalTabId: string | null;
  cliSessionTabs: WorkspaceCliSessionTab[];
  activeCliSessionTabId: string | null;
  activeAppSurface: AppActiveSurface;
  activeSurface: WorkspaceActiveSurface;
  focusAgentRunRequest: { taskId: string; agentRunId: string; notificationId?: string; nonce: number } | null;
  focusPendingInteractionRequest: {
    exact?: Extract<TaskAttentionTarget, { kind: "approval" | "delegated" }>;
    /** The conversation has handled this request, including across pane remounts. */
    handled?: true;
    taskId: string;
    nonce: number;
  } | null;
  /**
   * A Turn Activity row asked the transcript to reveal the tool call behind it,
   * or the return summary an approval or answer you gave (`decision`).
   * The nonce lets the same row be clicked twice in a row and still scroll.
   */
  focusTranscriptToolRequest: {
    taskId: string;
    toolUseId?: string;
    /** A whole message (a turn's reply, or a search hit), scrolled to its start. */
    messageId?: string;
    searchQuery?: string;
    searchSnippet?: string;
    decision?: { messageId?: string; requestId: string };
    nonce: number;
  } | null;
  scrollToLatestMessageRequest: TaskScrollToLatestRequest | null;
  pendingCloseEditorTabId: string | null;
  pendingEditorSelection: {
    tabId: string;
    line: number;
    column?: number;
  } | null;
  repositoryName: string | null;
  repositoryFiles: string[];
  workspaceFileCacheByPath: Record<string, string[]>;
  providerAvailability: Record<ProviderId, boolean>;
  providerRuntimeCapabilities: Record<ProviderId, ProviderRuntimeCapabilities>;
  skillCatalog: SkillCatalogState;
  notifications: AppNotification[];
  notificationsLoad: NotificationsLoad;
  reviewCommentsByTask: Record<string, ReviewComment[] | undefined>;
  compareRunsById: Record<string, CompareRun | undefined>;
  activeCompareRunId: string | null;
  activeTurnIdsByTask: Record<string, string | undefined>;
  hostOwnedTurnIdsByTask: Record<string, string | undefined>;
  providerTurnActivityByTask: Record<
    string,
    ProviderTurnActivitySnapshot | undefined
  >;
  /**
   * The last finished turn per task, so the Activity panel can still be read
   * once the live snapshot above is gone. In memory only and bounded to
   * `RETAINED_TURN_ACTIVITY_LIMIT` tasks.
   */
  retainedTurnActivityByTask: RetainedTurnActivityByTask;
  nativeSessionReadyByTask: Record<string, boolean>;
  providerSessionByTask: Record<string, TaskProviderSessionState>;
  providerGoalByTask: Record<string, ProviderGoalSnapshot | null | undefined>;
  /** Latest turn.completed verification result per workspace (worktree-scoped). */
  turnVerificationByWorkspace: Record<
    string,
    TurnVerificationResult | undefined
  >;
  /** Latest turn.completed intent-guard result per workspace (worktree-scoped). */
  turnIntentComplianceByWorkspace: Record<
    string,
    TurnIntentComplianceResult | undefined
  >;
  /**
   * Bumped whenever a stored shared-instructions draft is cleared or restored
   * outside the editor (panel reset, its undo, an MCP reset). The editor keys
   * on it so it reloads the draft from storage instead of keeping a stale copy.
   */
  directionDraftEpochByWorkspace: Record<string, number>;
  workspaceRuntimeCacheById: Record<string, WorkspaceSessionState>;
  taskWorkspaceIdById: Record<string, string>;
  persistenceBootstrapPhase: PersistenceBootstrapPhase;
  persistenceBootstrapMessage: string;
  hydrateRepositoryRegistry: () => Promise<void>;
  flushRepositoryRegistry: () => Promise<void>;
  hydrateWorkspaces: () => Promise<void>;
  /** Lightweight refresh: discover new/removed git worktrees without full rehydration. */
  refreshWorkspaces: () => Promise<void>;
  hydrateNotifications: () => Promise<void>;
  /** Drops notifications owned by workspaces that no longer exist. */
  reconcileOrphanedNotifications: () => Promise<void>;
  purgeWorkspaceNotifications: (args: {
    workspaceIds: string[];
  }) => Promise<void>;
  flushActiveWorkspaceSnapshot: () => Promise<void>;
  refreshActiveManagedTask: () => Promise<void>;
  syncHostTaskTurn: (update: LocalMcpTaskTurnUpdate) => Promise<void>;
  createRepository: (args: { name?: string }) => Promise<void>;
  openRepositoryFromPath: (args: {
    inputPath: string;
  }) => Promise<{ ok: boolean; stderr?: string }>;
  openRepository: (args: { repositoryPath: string; stayOnSurface?: AbortSignal }) => Promise<void>;
  removeRepositoryFromList: (args: { repositoryPath: string }) => Promise<void>;
  moveRepositoryInList: (args: {
    repositoryPath: string;
    direction: "up" | "down";
  }) => void;
  createWorkspace: (args: {
    name: string;
    label?: string;
    mode: "branch" | "clean" | "pr";
    /** Allocate a fresh Git branch when creating a worktree from a user-entered prefix. */
    uniqueBranch?: boolean;
    /** Publish the workspace without taking focus from the work the user already has open. */
    background?: boolean;
    prReference?: string;
    fromBranch?: string;
    fromBranchKind?: "local" | "remote";
    initCommand?: string;
    useRootNodeModulesSymlink?: boolean;
    initialTaskTitle?: string;
    initialTaskProvider?: ProviderId;
    initialTaskSourceContext?: TaskSourceContext;
    initialPromptDraft?: PromptDraft;
    onWorkspacePreparing?: (workspaceId: string) => void;
    onWorkspaceReady?: (workspaceId: string) => void;
    /**
     * Sends the first task once preparation finishes. `deferSend` when the user has moved to
     * another workspace: the task is not loaded there, so it records the task's agent and
     * leaves the saved prompt to send instead of sending.
     */
    startInitialTask?: (
      target: { workspaceId: string; taskId: string },
      options?: { deferSend?: boolean },
    ) => Promise<KickoffWorkspaceResult>;
    workspaceInformation?: WorkspaceInformationState;
  }) => Promise<KickoffWorkspaceResult>;
  importWorkspaceFromWorktree: (args: {
    worktreePath: string;
    label?: string;
    background?: boolean;
  }) => Promise<{
    ok: boolean;
    message?: string;
    workspaceId?: string;
    taskId?: string;
    noticeLevel?: "success" | "warning";
  }>;
  continueWorkspaceFromSummary: (args: {
    name: string;
    baseBranch?: string;
    /**
     * `here` keeps this workspace and its conversation and moves the worktree
     * to a new branch; `new-workspace` (the default) creates a new one with a
     * continuation brief.
     */
    target?: "here" | "new-workspace";
  }) => Promise<{
    ok: boolean;
    message?: string;
    noticeLevel?: "success" | "warning";
  }>;
  closeWorkspace: (args: {
    workspaceId: string;
    confirmedArchive?: WorkspaceArchiveConfirmation;
    /** The user confirmed a manual archive that preserves local work. */
    preserveLocalWork?: boolean;
    keepWorktree?: boolean;
    /** The user chose "Archive anyway" after a refusal that only named waiting or paused work. */
    force?: boolean;
    /** Bulk cleanup must stop if the workspace becomes active or awaits input. */
    onlyIfInactive?: boolean;
    /** Resolves without a value when nothing was archived. */
  }) => Promise<{ leftoverFiles: boolean } | undefined>;
  switchWorkspace: (args: { workspaceId: string; stayOnSurface?: AbortSignal }) => Promise<void>;
  renameWorkspace: (args: {
    repositoryPath?: string;
    workspaceId: string;
    name: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  moveWorkspaceInRepositoryList: (args: {
    repositoryPath: string;
    workspaceId: string;
    direction: "up" | "down";
  }) => void;
  setRepositoryBasePrompt: (args: {
    repositoryPath?: string;
    prompt: string;
  }) => void;
  setRepositoryKickoffBranchNamingRule: (args: {
    repositoryPath?: string;
    rule: string;
  }) => void;
  setRepositoryWorkspaceInitCommand: (args: {
    repositoryPath?: string;
    command: string;
  }) => void;
  setRepositoryWorkspaceUseRootNodeModulesSymlink: (args: {
    repositoryPath?: string;
    enabled: boolean;
  }) => void;
  setRepositoryAppearance: (args: {
    repositoryPath?: string;
    icon: RepositoryAppearanceIconId;
    color: RepositoryAppearanceColorId;
  }) => void;
  /**
   * Settings scope: writes or clears a project's overrides. Keys outside the
   * allow-list are refused (returned, never stored).
   */
  updateProjectSettingsOverrides: (args: {
    repositoryPath: string;
    patch?: ProjectSettingsOverrides;
    clearKeys?: readonly ProjectOverridableSettingKey[];
  }) => { refusedKeys: string[] };
  setDarkMode: (args: { enabled: boolean }) => void;
  installCustomTheme: (args: { theme: CustomThemeDefinition }) => {
    ok: boolean;
    error?: string;
  };
  removeCustomTheme: (args: { themeId: string }) => void;
  updateSettings: (args: { patch: Partial<AppSettings> }) => void;
  updateModelRuntimePreference: (
    args: UpdateModelRuntimePreferenceArgs,
  ) => void;
  setPersistenceBootstrapStatus: (args: {
    phase: PersistenceBootstrapPhase;
    message?: string;
  }) => void;
  refreshProviderCommandCatalog: () => void;
  notifyWorkspacePlansChanged: () => void;
  openCompareRun: (args: { compareRunId: string }) => void;
  startCompareRun: StartCompareRun;
  startCompareRunFromActiveDraft: () => ReturnType<StartCompareRun>;
  openCompareVariant: (args: {
    compareRunId: string;
    variantId: string;
  }) => Promise<void>;
  keepCompareVariant: (args: {
    compareRunId: string;
    variantId: string;
  }) => Promise<StartCompareRunResult>;
  cancelCompareRun: (args: {
    compareRunId: string;
  }) => Promise<StartCompareRunResult>;
  focusTaskAttention: (args: {
    target?: TaskAttentionTarget;
    workspaceArchived?: boolean;
    taskId: string;
    workspaceId?: string;
    repositoryPath?: string;
    refreshFromPersistence?: boolean;
    /** Preserve the overlay while loading and abort if its owner leaves. */
    stayOnSurface?: AbortSignal;
    messageId?: string;
    searchQuery?: string;
    searchSnippet?: string;
  }) => Promise<void>;
  requestTaskScrollToLatest: (args: { taskId: string }) => void;
  focusTranscriptTool: (args: { taskId: string; toolUseId: string }) => void;
  /** Reveal an approval or answer you gave, in its message, in the transcript. */
  focusTranscriptDecision: (args: {
    taskId: string;
    messageId: string;
    requestId: string;
  }) => void;
  /** Scroll the transcript to a message (a turn's reply), loading older pages as needed. */
  focusTranscriptMessage: (args: { taskId: string; messageId: string }) => void;
  selectTask: (args: { taskId: string; allowArchived?: boolean; stayOnSurface?: AbortSignal }) => void;
  loadTaskMessages: (args: {
    taskId: string;
    mode?: "latest" | "older" | "newer";
    messageId?: string;
  }) => Promise<TaskMessagesLoadResult>;
  clearTaskSelection: () => void;
  updatePromptDraft: (args: {
    taskId: string;
    patch: Partial<PromptDraft>;
  }) => void;
  clearTaskProviderSession: (args: {
    taskId: string;
    providerId: ProviderId;
  }) => void;
  updateWorkspaceInformation: (args: {
    updater: (current: WorkspaceInformationState) => WorkspaceInformationState;
  }) => void;
  /** Drops the intent-guard verdict (live and retained) for one workspace. */
  clearWorkspaceIntentCompliance: (args: { workspaceId: string }) => void;
  /** Makes the shared-instructions editor reload its draft from storage. */
  bumpDirectionDraftEpoch: (args: { workspaceId: string }) => void;
  applyExternalWorkspaceInformationUpdate: (args: {
    workspaceId: string;
    workspaceInformation: WorkspaceInformationState;
  }) => void;
  clearPromptDraft: (args: { taskId: string }) => void;
  createTask: (args: { title?: string }) => void;
  renameTask: (args: {
    taskId: string;
    title: string;
    /**
     * "manual" (default) marks the task as user-named and stops future
     * automatic title suggestions. "auto" comes from the suggestion loop and
     * is ignored once the title has been set manually.
     */
    source?: "manual" | "auto";
  }) => void;
  /**
   * Attach one bounded, untrusted retrieved-context part to a task, replacing
   * any part that already carries the same `sourceId`. Used by the PR context
   * dialog (`src/components/layout/PrContextDialog.tsx`); the same `sourceId`
   * per PR is what makes re-attaching a replacement rather than a leak.
   */
  attachTaskSourceContext: (args: {
    taskId: string;
    sourceContext: TaskSourceContext;
  }) => void;
  removeTaskSourceContext: (args: { taskId: string; sourceId: string }) => void;
  clearTaskSourceContexts: (args: { taskId: string }) => void;
  restoreTask: (args: { taskId: string }) => void;
  duplicateTask: (args: { taskId: string }) => Promise<void>;
  sendForkResultToOriginal: (args: { taskId: string }) => Promise<ConversationThreadActionResult>;
  /**
   * A new task in the source's workspace whose draft holds only the chosen
   * items of the handoff record revision the person reviewed, and a link to
   * the source task. Refused when the saved record moved past that revision.
   */
  createTaskFromHandoffItems: (args: {
    taskId: string;
    workspaceId: string;
    revision: number;
    sections: readonly HandoffFollowUpSectionId[];
  }) => Promise<ConversationThreadActionResult>;
  forkConversationFromMessage: (args: {
    taskId: string;
    messageId: string;
  }) => Promise<ConversationThreadActionResult>;
  rollbackConversationToMessage: (args: {
    taskId: string;
    messageId: string;
  }) => Promise<ConversationThreadActionResult>;
  rewindClaudeFilesFromMessage: (args: {
    taskId: string;
    messageId: string;
    dryRun: boolean;
  }) => Promise<ClaudeFileRewindResponse>;
  pinTask: (args: { taskId: string; pinned: boolean; workspaceId?: string }) => void;
  /** Places a task between its visible Task History neighbours; never switches workspace. */
  reorderTaskHistory: (args: {
    workspaceId?: string;
    activeTaskId: string;
    overTaskId: string;
    visibleTaskIds: readonly string[];
  }) => void;
  /** Returns Task History to activity order. */
  resetTaskHistoryOrder: (args: { workspaceId?: string }) => void;
  reorderTasks: (args: {
    activeTaskId: string;
    overTaskId: string;
    filter: TaskFilter;
  }) => void;
  exportTask: (args: { taskId: string }) => Promise<void>;
  viewTaskChanges: (args: { taskId: string }) => Promise<void>;
  rollbackTask: (args: { taskId: string }) => Promise<void>;
  rollbackToCompactBoundary: (args: {
    taskId: string;
    gitRef: string;
    trigger?: string;
  }) => Promise<void>;
  archiveTask: (args: { taskId: string }) => void;
  setTaskProvider: (args: { taskId: string; provider: ProviderId }) => void;
  createTerminalTab: (args?: {
    cwd?: string;
    linkedTaskId?: string | null;
    title?: string;
  }) => string | null;
  createCliSessionTab: (args: {
    provider: "claude-code" | "codex";
    contextMode: CliSessionContextMode;
  }) => string | null;
  /**
   * Runs a preset from the preset bar. For `task` presets this aligns the
   * provider draft + per-provider model settings and spawns a new task; for
   * `cli-session` presets it opens a new CLI session tab.
   */
  applyTaskPreset: (args: { presetId: string }) => void;
  /** Upserts a preset; creates a new entry if `presetId` is unknown. */
  upsertTaskPreset: (args: { preset: TaskPreset }) => void;
  removeTaskPreset: (args: { presetId: string }) => void;
  reorderTaskPresets: (args: {
    fromPresetId: string;
    toPresetId: string;
  }) => void;
  resetTaskPresetsToDefault: () => void;
  /**
   * Settles workspaces and returns each one's previous record, so the caller
   * can offer an undo through `restoreWorkspaceSettlements`.
   */
  settleWorkspaces: (args: {
    settlements: Array<{ workspaceId: string; reason: WorkspaceSettledReason }>;
  }) => Record<string, WorkspaceSettlementRecord | undefined>;
  unsettleWorkspace: (args: {
    workspaceId: string;
  }) => WorkspaceSettlementRecord | undefined;
  snoozeWorkspace: (args: {
    workspaceId: string;
    until: string;
  }) => WorkspaceSettlementRecord | undefined;
  setWorkspaceAutoSettle: (args: {
    workspaceId: string;
    enabled: boolean;
  }) => void;
  restoreWorkspaceSettlements: (args: {
    records: Record<string, WorkspaceSettlementRecord | undefined>;
  }) => void;
  upsertMacro: (args: { macro: Macro }) => { ok: boolean; error?: string };
  removeMacro: (args: { macroId: string }) => void;
  reorderMacros: (args: { orderedIds: string[] }) => void;
  applyMacroToDraft: (args: {
    taskId: string;
    macroId: string;
    draftText?: string;
    tokenMatch?: Pick<MacroTokenMatch, "start" | "end">;
  }) => {
    ok: boolean;
    text?: string;
    caretIndex?: number;
    instantRun?: boolean;
    providerOverride?: ProviderId;
    runtimeOverrides?: PromptDraftRuntimeOverrides;
    error?: string;
  };
  setActiveCliSessionTab: (args: { tabId: string | null }) => void;
  setCliSessionTabNativeSession: (args: {
    tabId: string;
    nativeSessionId?: string;
  }) => void;
  renameCliSessionTab: (args: { tabId: string; title: string }) => void;
  reorderCliSessionTabs: (args: { fromTabId: string; toTabId: string }) => void;
  closeCliSessionTab: (args: { tabId: string }) => void;
  renameTerminalTab: (args: { tabId: string; title: string }) => void;
  reorderTerminalTabs: (args: { fromTabId: string; toTabId: string }) => void;
  closeTerminalTab: (args: { tabId: string }) => void;
  setWorkspaceBranch: (args: { workspaceId: string; branch: string }) => void;
  /** Fetch PR status for a single workspace from GitHub. */
  fetchWorkspacePrStatus: (args: { workspaceId: string }) => Promise<void>;
  /** Fetch PR status for all non-default workspaces. */
  fetchAllWorkspacePrStatuses: () => Promise<void>;
  setLayout: (args: { patch: Partial<LayoutState> }) => void;
  toggleEditorDiffMode: () => void;
  toggleEditorMarkdownPreviewMode: () => void;
  openWorkspacePicker: () => Promise<void>;
  refreshRepositoryFiles: () => Promise<void>;
  refreshRateLimits: (args?: {
    providers?: ProviderId[];
    /** Bypass host-side caches; only ever set from a user action. */
    force?: boolean;
    /** Which user action is forcing, which decides whether a floor applies. */
    reason?: "manual" | "dispatch-guard";
  }) => Promise<void>;
  refreshProviderAvailability: () => Promise<void>;
  refreshSkillCatalog: (args?: {
    workspacePath?: string | null;
  }) => Promise<void>;
  takeOverTask: (args: { taskId: string }) => Promise<TaskTakeoverResult>;
  /** Resolves to whether the change was saved; a failed write is rolled back. */
  markNotificationRead: (args: {
    id: string;
    resolvedAt?: string;
  }) => Promise<boolean>;
  markAllNotificationsRead: () => Promise<void>;
  clearNotificationHistory: () => Promise<number>;
  openNotificationContext: (args: {
    notificationId: string;
    targetSurface?: "task" | "bridge";
  }) => Promise<NotificationContextOpenResult>;
  resolveNotificationApproval: (args: {
    notificationId: string;
    approved: boolean;
  }) => Promise<void>;
  addReviewComment: (args: {
    baseRevision?: string;
    taskId: string;
    filePath: string;
    line?: number;
    side?: ReviewCommentSide;
    body: string;
  }) => ReviewComment | null;
  removeReviewComment: (args: { taskId: string; commentId: string }) => void;
  clearReviewComments: (args: { taskId: string }) => void;
  submitReviewFeedback: (args: {
    taskId: string;
    /** Send only the comments on this file; the rest stay pending. */
    filePath?: string;
  }) => Promise<SendUserMessageResult>;
  sendUserMessage: (args: {
    questionReply?: ChatMessage["questionReply"];
    taskId: string;
    content: string;
    /** Require an existing task in this workspace instead of falling back to a new task. */
    expectedWorkspaceId?: string;
    /** Run this turn with a provider without changing the task's provider. */
    providerOverride?: ProviderId;
    /** Runtime settings scoped to this turn only. */
    runtimeOverrides?: PromptDraftRuntimeOverrides;
    /** Keep the current composer text and attachments untouched. */
    preservePromptDraft?: boolean;
    idleCompact?: { nativeId: string; isCurrent: () => boolean };
    fileContexts?: Array<{
      filePath: string;
      content: string;
      language: string;
      instruction?: string;
    }>;
    imageContexts?: Array<{
      dataUrl: string;
      label: string;
      mimeType: string;
    }>;
    /**
     * Explicit choice of how to deliver this message when a turn is already
     * running, mirroring Codex CLI's Enter-to-steer / Tab-to-queue split.
     * There is no automatic priority between the two — omitting this (or any
     * caller that doesn't thread a keyboard choice through, e.g. suggestion
     * clicks) always queues, exactly like before mid-turn steering existed.
     * Only an explicit `"steer"` ever attempts to inject into the live turn,
     * and it never silently falls back to queueing on failure — the caller
     * gets `{status: "steer-unavailable"}` and decides what to do (e.g. tell
     * the user to press Tab to queue instead).
     */
    submitIntent?: "steer" | "queue";
    /**
     * Dispatch a specific staged {@link PromptDraft.queuedTurns} item instead
     * of the composer draft. The item's own content/attachments become the
     * turn payload while the composer draft (text, attachments, batch) is left
     * untouched — only the dispatched item is removed from the queue. Blocked
     * while a live (non-stalled) turn is running: queued items already
     * auto-dispatch on turn completion, so manual dispatch only exists for the
     * idle/interrupted case where that trigger never fires.
     */
    queuedTurnId?: string;
    usageLimitResume?: {
      turnId: string;
      isCurrent: () => boolean;
      onAdmitted: () => Promise<void>;
    };
    /**
     * What kind of turn this is. `"conversation"` is the task's own dialogue
     * (typing, a queued follow-up, a plan approval, a Bridge reply);
     * `"utility"` is a purpose-built turn that is not (compare runs, kickoff,
     * a review sent to a chosen reviewer model).
     */
    turnOrigin: "conversation" | "utility";
    /**
     * Attachments for a send that cannot read them off the composer draft,
     * i.e. one with `preservePromptDraft`. Retrying a failed send is the only
     * callers: their payload lives outside the composer.
     */
    attachedFilePaths?: string[];
    attachments?: Attachment[];
    /**
     * With `submitIntent: "steer"` into a running turn, lets the send proceed
     * while approvals are pending. Called once every other steer check has
     * passed and before the message is delivered; it declines the approvals
     * and returns `false` to stop the send (`blocked`, nothing delivered).
     * Such a redirect steers even with Mid-Turn Steering off: the turn is
     * waiting on the user, so the message answers it rather than queueing.
     */
    declinePendingApprovals?: () => Promise<boolean>;
  }) => Promise<SendUserMessageResult>;
  /**
   * Send a parked failed outgoing message again, with the same text and
   * attachments, leaving the composer draft untouched. The bubble is dropped
   * first, so a second failure parks a fresh one instead of duplicating it.
   * Returns `null` when the bubble is already gone.
   */
  retryFailedSend: (args: {
    taskId: string;
    id: string;
  }) => Promise<SendUserMessageResult | null>;
  /**
   * Drop a failed outgoing message. The text is not put back in the composer —
   * dismissing is the user saying they no longer want to send it.
   */
  dismissFailedSend: (args: { taskId: string; id: string }) => void;
  /** Put a dismissed failed message back at `index` (Undo after Dismiss). */
  restoreFailedSend: (args: { send: FailedOutgoingSend; index: number }) => void;
  /**
   * Edit a failed message: move its text and attachments into the task's
   * composer and drop the bubble. Refused with "composer-busy" when the
   * composer already holds something, which is never overwritten.
   */
  moveFailedSendToComposer: (args: {
    taskId: string;
    id: string;
  }) => "moved" | "composer-busy" | null;
  /**
   * Hold a task's work after a usage limit stopped its turn or refused to
   * start one. The queue waits; the composer shelf offers to resume.
   */
  pauseTaskForUsageLimit: (args: {
    taskId: string;
    workspaceId: string;
    providerId: ProviderId;
    accountProfileId?: string;
    model?: string;
    stoppedTurn: boolean;
    origin?: import("@/store/task-work-pause").TaskUsageLimitPause["origin"];
    usageLimit?: SendBlockedUsageLimit;
  }) => void;
  /**
   * Continue paused work: the turn a usage limit stopped, then the queue.
   * `auto` is an armed resume firing; it re-arms instead of sending while the
   * limit still holds.
   */
  resumePausedTaskWork: (args: {
    taskId: string;
    trigger?: "user" | "auto";
  }) => Promise<void>;
  /**
   * Keep a queued message out of automatic sending while the user edits it,
   * so a turn that completes mid-edit cannot send the pre-edit text.
   */
  holdQueuedTurnForEdit: (args: {
    taskId: string;
    queuedTurnId: string;
  }) => void;
  /** End an edit hold and drain the queue if the task is idle. */
  releaseQueuedTurnEditHold: (args: {
    taskId: string;
    queuedTurnId: string;
  }) => void;
  /**
   * A send has taken this queued message: a steer checking usage, waiting for
   * (or unsure of) the provider's answer, or already delivered; an agent run
   * starting from it; or a send reserved across a usage limit. Removing it from
   * the queue cannot stop that send, so Undo never offers it back.
   */
  isQueuedTurnSendClaimed: (args: {
    taskId: string;
    queuedTurnId: string;
  }) => boolean;
  /** Arm or disarm resuming on its own when the usage limit resets. */
  setUsageLimitAutoResume: (args: { taskId: string; enabled: boolean }) => void;
  /** Forget a usage-limit pause without resuming anything. */
  dismissUsageLimitPause: (args: { taskId: string }) => void;
  /**
   * Forward a workspace's failing verification checks back to its agent as the
   * next turn. Builds a prompt from the stored {@link TurnVerificationResult}
   * (optionally limited to one `scriptId`) and submits it via
   * {@link sendUserMessage}. Only ever runs on an explicit user action.
   */
  requestVerificationFix: (args: {
    workspaceId: string;
    scriptId?: string;
  }) => Promise<SendUserMessageResult>;
  /**
   * Stops the task's turn. An active agent run is cancelled first, or paused
   * through Tars when Tars holds it. `keepAgentRun` stops only the turn, for a
   * caller that already settled the run (a Bridge control Tars answered).
   */
  abortTaskTurn: (args: { taskId: string; keepAgentRun?: boolean; cascade?: boolean; expectedTurnId?: string | null }) => void | Promise<boolean | void>;
  /**
   * Publish a parent's delegated-task listing into its active turn's work graph.
   *
   * The listing is read by the surface that shows it, but the graph is where
   * both the Turn Activity tree and Bridge's agent count come from — so it has to
   * land on the shared snapshot rather than being merged per view, or the two
   * would report different fan-outs for the same turn. A no-op when the task has
   * no live turn, and reference-stable when the listing has not changed.
   */
  syncDelegatedTasksIntoTurnGraph: (args: {
    taskId: string;
    children: readonly DelegatedTaskSummary[];
  }) => void;
  resolveApproval: (args: {
    taskId: string;
    messageId: string;
    requestId?: string;
    approved: boolean;
    /** `always` also persists the decision in the provider's own permission store. */
    scope?: "once" | "always";
    /** Recorded as who decided: a person unless a Stave rule (trusted tools) answers. */
    decidedBy?: ApprovalRuleDecider;
    /**
     * What to do when the provider can no longer answer the request (its turn
     * is gone or it no longer knows the id). `report` (default) records a
     * delivery failure; `close` marks the request interrupted and skips it.
     */
    onUnanswerable?: "report" | "close";
  }) => Promise<InteractionAnswerOutcome>;
  resolveUserInput: (args: {
    taskId: string;
    messageId: string;
    requestId?: string;
    answers?: Record<string, string>;
    denied?: boolean;
    onUnanswerable?: "report" | "close";
  }) => Promise<InteractionAnswerOutcome>;
  resolveDiff: (args: {
    taskId: string;
    messageId: string;
    accepted: boolean;
    partIndex?: number;
  }) => void;
  openDiffInEditor: (args: {
    editorTabId: string;
    filePath: string;
    oldContent: string;
    newContent: string;
    /**
     * Called after the action's own disk read, right before it touches the
     * store. Callers that guard against out-of-order responses pass their own
     * staleness check here so this action's read cannot let a superseded
     * selection reopen and activate its tab.
     */
    isStale?: () => boolean;
  }) => Promise<void>;
  openGitGraph: () => void;
  openFileFromTree: (args: {
    filePath: string;
    /** Treat a workspace-relative file name as literal, including # and %. */
    literalPath?: boolean;
    line?: number;
    column?: number;
    fallbackContent?: string;
  }) => Promise<void>;
  setActiveEditorTab: (args: { tabId: string }) => void;
  /**
   * Shows an HTML tab as its rendered page or its source, and remembers the
   * pick as the mode new HTML tabs open in.
   */
  setEditorTabHtmlViewMode: (args: {
    tabId: string;
    mode: "preview" | "source";
  }) => void;
  closeEditorTab: (args: { tabId: string }) => void;
  requestCloseActiveEditorTab: () => void;
  clearPendingCloseEditorTab: () => void;
  clearPendingEditorSelection: () => void;
  updateEditorContent: (args: { tabId: string; content: string }) => void;
  saveActiveEditorTab: () => Promise<{ ok: boolean; conflict?: boolean }>;
  /**
   * Settles a save conflict on one tab. `keep-mine` adopts the disk revision
   * the tab conflicted with and saves the tab's content over it; `reload`
   * drops the local edits and loads the file from disk.
   */
  resolveEditorTabConflict: (args: {
    tabId: string;
    resolution: "keep-mine" | "reload";
  }) => Promise<{ ok: boolean; conflict?: boolean }>;
  checkOpenTabConflicts: () => Promise<void>;
  sendWorkspaceFileToChat: (args: { taskId: string; filePath: string }) => void;
  sendEditorContextToChat: (args: { taskId: string }) => void;
}
