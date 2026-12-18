import type { SharedMcpApi } from "@/lib/providers/shared-mcp";
import type { ReplayTextMessage, TaskMessagePage, TaskMessagePageQuery } from "../lib/db/task-message-page";
import type { FilesystemSearchRequest, FilesystemSearchResponse, FilesystemSearchScope } from "../lib/fs/content-search";
import type { BackgroundTaskRequest, BackgroundTaskResponse } from "@/lib/providers/background-tasks";
import type { LensFindShortcutPayload } from "@/lib/lens/lens-find-shortcut";
import type {
  LensGuestViewportRequest,
  LensGuestViewportResult,
  LensViewport,
  LensViewportArgs,
} from "@/lib/lens/lens-viewport";
import type { GitHubPrActivityRequest } from "@/lib/github-pr-activity";
import type { GitHubPrManageRequest } from "@/lib/github-pr-manage";
import type { GetPrStackArgs, GetPrStackResult, RetargetPrStackArgs, RetargetPrStackResult } from "../lib/pull-request-stack";
import type { ProviderLiveTurnsResult } from "../lib/providers/live-turns";
import type { NativeNotificationResolved } from "../lib/notifications/native-notification-contract";
import type { TurnSnapshotsApi } from "../lib/turn-snapshots";
import type { BridgeArchiveArgs, BridgeArchiveResult } from "../lib/bridge/host-control";
import type { BridgeStopPreviewArgs, BridgeStopPreviewResult } from "../lib/bridge/host-control";
import type { BridgeTaskControlArgs, BridgeTaskControlResult, BridgeStopChildrenResult } from "../lib/bridge/host-control";
import type { McpAppBridgeApi } from "@/lib/mcp-app/mcp-app-bridge";
import type { AppLocale } from "@/i18n/locale";
import type { LensReviewApi } from "@/lib/lens/lens-review.types";
import type { ProviderAccountsBridgeApi } from "@/lib/providers/provider-accounts";
import type { ApiConnectionsBridgeApi } from "@/lib/providers/api-connections";
import type { AgentHistoryRequest, AgentHistoryResponse } from "../lib/providers/agent-history";
import type { PromptEnhancementContext } from "@/lib/providers/prompt-enhancement-context";
import type { AskSideQuestionArgs, AskSideQuestionResponse } from "@/lib/side-chat/side-chat-ipc";
import type { RepositoryMemoryControlsApi } from "@/lib/repository-memory-settings";
import type { InlineRenderModelContextEntry as InlineRenderModelContextEntryPayload } from "@/lib/inline-render/inline-render-interaction";
import type {
  RepositoryMemory,
  RepositoryMemoryDeleteArgs,
  RepositoryMemoryListArgs,
  RepositoryMemoryRecallArgs,
  RepositoryMemoryRememberArgs,
  RepositoryMemoryRememberResult,
  RepositoryMemoryRestoreArgs,
  RepositoryMemorySourceTask,
  RepositoryMemoryUpdateArgs,
} from "@/lib/repository-memory";
import type {
  CodexAppServerSnapshotResponse,
  CodexModelCatalogResponse,
  CodexMcpOauthLoginResponse,
  CursorMcpOauthLoginResponse,
  CodexMcpResourceReadResponse,
  CodexThreadForkResponse,
  CodexThreadReadResponse,
  CanonicalConversationRequest,
  ClaudeContextUsageResponse,
  ClaudeFileRewindResponse,
  ClaudeMcpOauthLoginResponse,
  ClaudeMcpStatusResponse,
  ClaudeSessionForkResponse,
  DelegatedExecutionUsage,
  ProviderMutationResponse,
  CodexMcpStatusResponse,
  McpDiscoveryResponse,
  ClaudeInstalledPluginsResponse,
  ClaudePluginReloadResponse,
  CodexMutationResponse,
  CodexPluginDetailResponse,
  CodexPluginInstallResponse,
  ProviderId,
  ProviderAvailabilityResponse,
  ProviderModelCatalogResponse,
  ProviderRuntimeOptions,
  ProviderSteerTurnRequest,
  ProviderSteerTurnResponse,
  CodexReviewStartResponse,
  RateLimitsSnapshotResponse,
} from "@/lib/providers/provider.types";
import type {
  RouteClassification,
  RouteClassificationRequest,
  UtilityInferenceContext,
  UtilityInferenceMetadata,
} from "@/lib/providers/utility-inference";
import type {
  McpServerConfigListRequest,
  McpServerConfigListResponse,
  McpServerConfigMutationApplyRequest,
  McpServerConfigMutationPreviewResponse,
  McpServerConfigMutationRequest,
  McpServerConfigMutationResponse,
} from "@/lib/providers/mcp-config.types";
import type {
  ConnectedToolId,
  ConnectedToolStatusResponse,
} from "@/lib/providers/connected-tool-status";
import type {
  StaveLocalMcpRequestLog,
  StaveLocalMcpRequestLogQuery,
  StaveLocalMcpStatus,
} from "@/lib/local-mcp";
import type { LocalMcpTaskTurnUpdate } from "@/lib/local-mcp/task-turn-update";
import type { LocalMcpWorkspaceChange } from "@/lib/local-mcp/workspace-change";
import type {
  CraneConnectorConfigInput,
  CraneConnectorPairInput,
  CraneConnectorPublicStatus,
  CraneDispatchApprovalRequest,
  CraneDispatchApprovalResponse,
  CraneDispatchJobUpdate,
} from "@/lib/crane-connector/types";
import type {
  TrackerSourceId,
  TrackerIssueAttachStaveTaskArgs,
  TrackerIssueDetail,
  TrackerIssueKickoffArgs,
  TrackerIssueKickoffResult,
  TrackerIssueListItem,
  TrackerIssueRefArgs,
  TrackerIssueStaveLink,
  TrackerIssuesListArgs,
  TrackerIssuesPublicStatus,
  TrackerIssuesRefreshArgs,
  TrackerIssuesSurfaceVisibleArgs,
} from "@/lib/tracker-issues/types";
import type { TrackerIssuesSettings } from "@/lib/tracker-issues/settings";
import type {
  JiraConnectorPublicStatus,
  JiraConnectorSetCredentialArgs,
  JiraConnectorSettings,
} from "@/lib/jira-connector/types";
import type {
  AppNotification,
  AppNotificationCreateInput,
} from "@/lib/notifications/notification.types";
import type {
  PrePrReviewFinding,
  PrePrReviewProviderId,
} from "@/lib/source-control-review";
import type { ProviderSlashCommand } from "@/lib/providers/provider-command-catalog";
import type { GitHubPrPayload } from "@/lib/pr-status";
import type { PrPublishSource, ScmCommitArgs, ScmPrSource, ScmStatusArgs } from "@/lib/scm-pr-source";
import type { PrCheckLogExcerpt, PrContextIndex } from "@/lib/pr-context";
import type {
  GitHubPrInboxKind,
  GitHubPrInboxResult,
  GitHubPrReviewDetailResult,
  GitHubPrReviewEvent,
  GitHubPrReviewSubmitResult,
} from "@/lib/github-pr-review";
import type { SkillCatalogResponse } from "@/lib/skills/types";
import type {
  CliSessionCreateSessionArgs,
  WorkspaceActiveSurface,
  WorkspaceCliSessionTab,
  TerminalCreateSessionArgs,
  TerminalSessionOutputPayload,
  WorkspaceTerminalTab,
} from "@/lib/terminal/types";
import type { WorkspaceInformationState } from "@/lib/workspace-information";
import type {
  AutomationInformationResourceCreateInput,
  AutomationRun,
  AutomationSnapshot,
  AutomationSpec,
  AutomationUpsertInput,
} from "@/lib/automations";
import type { WorkspaceInformationReferenceOption } from "@/lib/workspace-information-references";
import type { AgentRunsBridgeApi } from "@/lib/agent-runs/api";
import type { TarsBridgeApi } from "@/lib/tars/types";
import type { WakeUpsBridgeApi } from "@/lib/supervision/wake-up-bridge";
import type { AgentsBridgeApi } from "@/lib/agents/api";
import type { EditorTabContentState, PromptDraft } from "@/types/chat";
import type { TaskProviderSessionState } from "@/lib/db/workspaces.db";
import type {
  AppUpdateInstallResult,
  AppUpdateStatusSnapshot,
} from "@/lib/app-update";
import type {
  LensCredentialMetadata,
  LensCredentialUpsertInput,
} from "@/lib/lens/lens-credentials";
import type { SecretMetadata, SecretUpsertInput } from "@/lib/secrets/secrets";
import type { SecretRequestsBridgeApi } from "@/lib/secrets/secret-request";
import type {
  BrowserConsoleEntry as LensConsoleEntry,
  BrowserConsoleEntryDetail,
  BrowserConsoleEventPayload as LensConsoleEventPayload,
  BrowserConsoleObjectProperties,
  BrowserNetworkBody,
  BrowserNetworkEntry as LensNetworkEntry,
  BrowserNetworkEntryDetail,
  BrowserNetworkEventPayload as LensNetworkEventPayload,
  LensDiagnosticsCaptureState,
} from "@/lib/lens/lens.types";
import type {
  SyncOriginMainResult,
  ToolingStatusRequest,
  ToolingStatusSnapshot,
} from "@/lib/tooling-status";
import type {
  ScriptKind,
  ScriptTrigger,
  ResolvedWorkspaceScriptsConfig,
  WorkspaceScriptEventEnvelope,
  WorkspaceScriptHookRunSummary,
  WorkspaceScriptStatusEntry,
} from "@/lib/workspace-scripts/types";
import type { WorkspaceListeningPortsResult } from "@/lib/workspace-scripts/listening-ports";
import type { PersistenceBootstrapStatus } from "@/lib/persistence/bootstrap-status";
import type {
  GraphCommitDetailsResult,
  GraphFileChange,
  GraphResult,
} from "@/lib/git-graph/types";
import type {
  ScmReviewDiffArgs,
  ScmReviewDiffResult,
  ScmReviewFileDiffArgs,
  ScmReviewFileDiffResult,
} from "@/lib/review/review-diff-contract";
import type {
  LensCapturePaintRequest,
  LensCapturePaintResult,
  LensGuestFocusRequestPayload,
  LensGuestFocusRestoreRequestPayload,
  LensGuestFocusRestoreResultPayload,
  LensGuestFocusResultPayload,
  LensGuestRequiredPayload,
  LensSessionClosedPayload,
  LensSessionPresentationRequestPayload,
} from "@/lib/lens/lens.types";
import type {
  SecondaryRunAggregate,
  SecondaryRunCancelArgs,
  SecondaryRunClaimArgs,
  SecondaryRunCompleteArgs,
  SecondaryRunExecuteArgs,
  SecondaryRunExecuteResponse,
  SecondaryRunFailArgs,
  SecondaryRunLookupArgs,
  SecondaryRunReceiptList,
  SecondaryRunReceiptListArgs,
  SecondaryRunTransitionResponse,
} from "@/lib/runs/secondary-run";
import type {
  DelegatedTaskActionResponse,
  DelegateTaskInput,
  DelegatedTaskDetachArgs,
  DelegatedTaskFollowUpArgs,
  DelegatedTaskList,
  DelegatedTaskListArgs,
  DelegatedTaskLinkArgs,
  DelegatedTaskRetryArgs,
  DelegatedTaskStopArgs,
  DelegatedTaskSummary,
} from "@/lib/runs/delegated-task";

interface WindowRunsApi {
  claimSecondary?: (
    args: SecondaryRunClaimArgs,
  ) => Promise<SecondaryRunTransitionResponse>;
  executeSecondary?: (
    args: SecondaryRunExecuteArgs,
  ) => Promise<SecondaryRunExecuteResponse>;
  completeSecondary?: (
    args: SecondaryRunCompleteArgs,
  ) => Promise<SecondaryRunTransitionResponse>;
  failSecondary?: (
    args: SecondaryRunFailArgs,
  ) => Promise<SecondaryRunTransitionResponse>;
  cancelSecondary?: (
    args: SecondaryRunCancelArgs,
  ) => Promise<SecondaryRunTransitionResponse>;
  getSecondary?: (
    args: SecondaryRunLookupArgs,
  ) => Promise<SecondaryRunAggregate | null>;
  listReceipts?: (
    args: SecondaryRunReceiptListArgs,
  ) => Promise<SecondaryRunReceiptList>;
  syncDelegationPermissionSettings?: (args: import("@/lib/runs/delegation-policy").DelegationSettingsSync) => Promise<{ ok: boolean }>;
  /** `context` carries the accounts selected now; see `DelegatedTaskRequestContext`. */
  delegateTask?: (
    args: DelegateTaskInput,
    context?: import("@/lib/runs/delegated-task").DelegatedTaskRequestContext,
  ) => Promise<DelegatedTaskActionResponse>;
  listDelegatedTasks?: (args: DelegatedTaskListArgs) => Promise<DelegatedTaskList>;
  /** Workspaces created for delegated children and their parents; see `workspace-delegation-tree.ts`. */
  taskWorkspaceSummary?: (parentTaskId: string) => Promise<{ ids: string[]; suggested: boolean }>;
  listDelegatedWorkspaceLinks?: () => Promise<import("@/lib/workspace-delegation-tree").SidebarWorkspaceLink[]>;
  /** Subagent answers no turn of the parent carried yet; see `delegated-task-answers.ts`. */
  collectDelegatedTaskAnswers?: (args: import("@/lib/runs/delegated-task-answers").DelegatedTaskAnswersArgs) => Promise<import("@/lib/runs/delegated-task-answers").OwedDelegatedTaskAnswers>;
  getReviewRevision?: (args: import("@/lib/reviews/review-revision").ReviewRevisionArgs) => Promise<import("@/lib/reviews/review-revision").ReviewRevisionState | null>;
  followUpDelegatedTask?: (
    args: DelegatedTaskFollowUpArgs,
    context?: import("@/lib/runs/delegated-task").DelegatedTaskRequestContext,
  ) => Promise<DelegatedTaskActionResponse>;
  retryDelegatedTask?: (
    args: DelegatedTaskRetryArgs,
    context?: import("@/lib/runs/delegated-task").DelegatedTaskRequestContext,
  ) => Promise<DelegatedTaskActionResponse>;
  stopDelegatedTask?: (args: DelegatedTaskStopArgs) => Promise<DelegatedTaskActionResponse>;
  detachDelegatedTask?: (
    args: DelegatedTaskDetachArgs,
  ) => Promise<DelegatedTaskActionResponse>;
  getDelegatedTaskLink?: (
    args: DelegatedTaskLinkArgs,
  ) => Promise<DelegatedTaskSummary | null>;
  onDelegatedTasksChanged?: (
    callback: (payload: { parentTaskId: string }) => void,
  ) => () => void;
}

interface ProviderStreamTurnArgs {
  turnId?: string;
  providerId: ProviderId;
  prompt: string;
  conversation?: CanonicalConversationRequest;
  taskId?: string;
  workspaceId?: string;
  cwd?: string;
  runtimeOptions?: ProviderRuntimeOptions;
}

type ProviderStreamTurnResult =
  | unknown[]
  | AsyncIterable<unknown>
  | Promise<unknown[]>
  | Promise<AsyncIterable<unknown>>;

interface WindowProviderApi {
  streamTurn?: (args: ProviderStreamTurnArgs) => ProviderStreamTurnResult;
  startStreamTurn?: (
    args: ProviderStreamTurnArgs,
  ) => Promise<{ ok: boolean; streamId: string; message?: string }>;
  startPushTurn?: (args: ProviderStreamTurnArgs) => Promise<{
    ok: boolean;
    streamId: string;
    turnId: string | null;
    message?: string;
  }>;
  readStreamTurn?: (args: { streamId: string; cursor: number }) => Promise<{
    ok: boolean;
    events: unknown[];
    cursor: number;
    done: boolean;
    message?: string;
  }>;
  ackStreamTurn?: (args: { streamId: string; cursor: number }) => Promise<{
    ok: boolean;
    message?: string;
  }>;
  subscribeStreamEvents?: (
    listener: (payload: {
      streamId: string;
      event: unknown;
      sequence: number;
      done: boolean;
      taskId: string | null;
      workspaceId: string | null;
      providerId: ProviderId;
      turnId: string | null;
    }) => void,
  ) => () => void;
  abortTurn?: (args: {
    turnId: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  /** Turns the host provider runtime still runs, and when the host booted. */
  listLiveTurns?: () => Promise<ProviderLiveTurnsResult>;
  /** Starts that were queued for a slot when Stave quit, put back into their composer queues once. */
  takeRestoredQueuedTurns?: () => Promise<{
    items: Array<{ workspaceId: string; taskId: string; item: import("@/types/chat").PromptDraftQueuedTurn }>;
  }>;
  backgroundTask?: (args: BackgroundTaskRequest) => Promise<BackgroundTaskResponse>;
  steerTurn?: (
    args: ProviderSteerTurnRequest,
  ) => Promise<ProviderSteerTurnResponse>;
  cleanupTask?: (args: {
    taskId: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  respondApproval?: (args: {
    turnId: string;
    requestId: string;
    approved: boolean;
    reason?: string;
    scope?: "once" | "always";
  }) => Promise<import("../lib/providers/provider.types").ProviderDecisionResponse>;
  respondUserInput?: (args: {
    turnId: string;
    requestId: string;
    answers?: Record<string, string>;
    denied?: boolean;
  }) => Promise<import("../lib/providers/provider.types").ProviderDecisionResponse>;
  checkAvailability?: (args: {
    providerId: ProviderId;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ProviderAvailabilityResponse>;
  getCommandCatalog?: (args: {
    providerId: ProviderId;
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<{
    ok: boolean;
    supported: boolean;
    commands: ProviderSlashCommand[];
    detail: string;
  }>;
  getConnectedToolStatus?: (args: {
    providerId: ProviderId;
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
    toolIds?: ConnectedToolId[];
  }) => Promise<ConnectedToolStatusResponse>;
  getClaudeContextUsage?: (args: {
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ClaudeContextUsageResponse>;
  forkClaudeSession?: (args: {
    sessionId: string;
    upToMessageId: string;
    title?: string;
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ClaudeSessionForkResponse>;
  rewindClaudeFiles?: (args: {
    sessionId: string;
    userMessageId: string;
    dryRun: boolean;
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ClaudeFileRewindResponse>;
  renameClaudeSession?: (args: {
    sessionId: string;
    title: string;
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ProviderMutationResponse>;
  listClaudeInstalledPlugins?: (args: {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  }) => Promise<ClaudeInstalledPluginsResponse>;
  reloadClaudePlugins?: (args: {
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ClaudePluginReloadResponse>;
  getClaudeMcpStatus?: (args: {
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ClaudeMcpStatusResponse>;
  getCodexMcpStatus?: (args: {
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMcpStatusResponse>;
  discoverMcpServers?: (args: {
    cwd?: string;
  }) => Promise<McpDiscoveryResponse>;
  listMcpServerConfigs?: (
    args: McpServerConfigListRequest,
  ) => Promise<McpServerConfigListResponse>;
  previewMcpServerConfigMutation?: (
    args: McpServerConfigMutationRequest,
  ) => Promise<McpServerConfigMutationPreviewResponse>;
  applyMcpServerConfigMutation?: (
    args: McpServerConfigMutationApplyRequest,
  ) => Promise<McpServerConfigMutationResponse>;
  getCodexModelCatalog?: (args: {
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexModelCatalogResponse>;
  getModelCatalog?: (args: {
    providerId: ProviderId;
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ProviderModelCatalogResponse>;
  getCodexAppServerSnapshot?: (args: {
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexAppServerSnapshotResponse>;
  getRateLimitsSnapshot?: (args: {
    cwd?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
    providers?: ProviderId[];
    force?: boolean;
    reason?: "manual" | "dispatch-guard";
  }) => Promise<RateLimitsSnapshotResponse>;
  getCodexPluginDetail?: (args: {
    marketplacePath: string;
    pluginName: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexPluginDetailResponse>;
  installCodexPlugin?: (args: {
    marketplacePath: string;
    pluginName: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexPluginInstallResponse>;
  uninstallCodexPlugin?: (args: {
    pluginId: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  setCodexExperimentalFeatureEnablement?: (args: {
    enablement: Record<string, boolean>;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  startCodexMcpOauthLogin?: (args: {
    name: string;
    scopes?: string[];
    timeoutSecs?: number;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMcpOauthLoginResponse>;
  startClaudeMcpOauthLogin?: (args: {
    name: string;
    cwd?: string;
    timeoutSecs?: number;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<ClaudeMcpOauthLoginResponse>;
  startCursorMcpOauthLogin?: (args: {
    name: string;
    cwd?: string;
    timeoutSecs?: number;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CursorMcpOauthLoginResponse>;
  readCodexMcpResource?: (args: {
    threadId: string;
    server: string;
    uri: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMcpResourceReadResponse>;
  renameCodexThread?: (args: {
    threadId: string;
    name: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  readAgentHistory?: (args: AgentHistoryRequest) => Promise<AgentHistoryResponse>;
  readCodexThread?: (args: {
    includeTurns?: boolean;
    threadId: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexThreadReadResponse>;
  forkCodexThread?: (args: {
    threadId: string;
    lastTurnId?: string;
    beforeTurnId?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexThreadForkResponse>;
  archiveCodexThread?: (args: {
    threadId: string;
    archived?: boolean;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  compactCodexThread?: (args: {
    threadId: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  rollbackCodexThread?: (args: {
    threadId: string;
    numTurns: number;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  startCodexReview?: (args: {
    threadId: string;
    delivery?: "inline" | "detached";
    target:
      | { type: "uncommittedChanges" }
      | { type: "baseBranch"; baseBranch: string }
      | { type: "commit"; sha: string; title?: string }
      | { type: "custom"; instructions: string };
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexReviewStartResponse>;
  importCodexExternalConfig?: (args: {
    migrationItems: Array<{
      itemType: string;
      description: string;
      cwd: string | null;
    }>;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  writeCodexConfigValue?: (args: {
    keyPath: string;
    value: unknown;
    mergeStrategy?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  batchWriteCodexConfig?: (args: {
    edits: Array<{
      keyPath: string;
      value: unknown;
      mergeStrategy?: string;
    }>;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<CodexMutationResponse>;
  /** Generates a short task title in an isolated, read-only utility turn. */
  suggestTaskName?: (
    args: UtilityInferenceContext & {
      prompt: string;
      history?: Array<{ role: string; content: string }>;
    },
  ) => Promise<{
    ok: boolean;
    title?: string;
    utility: UtilityInferenceMetadata;
  }>;
  classifyRoute?: (
    args: RouteClassificationRequest,
  ) => Promise<{
    ok: boolean;
    classification?: RouteClassification;
    utility: UtilityInferenceMetadata;
  }>;
  cancelRouteClassification?: (args: { requestId: string }) => Promise<void>;
  /** Rewrites a draft prompt in an isolated, read-only utility turn. */
  enhancePrompt?: (
    args: UtilityInferenceContext &
      Omit<PromptEnhancementContext, "repoGuidance"> & { prompt: string },
  ) => Promise<{
    ok: boolean;
    prompt?: string;
    utility: UtilityInferenceMetadata;
  }>;
  /** Answers a side question about a task in a read-only turn; nothing is saved to the task. */
  askSideQuestion?: (args: AskSideQuestionArgs) => Promise<AskSideQuestionResponse>;
  /** Generates a conventional commit message in a read-only utility turn. */
  suggestCommitMessage?: (args: UtilityInferenceContext) => Promise<{
    ok: boolean;
    message?: string;
    utility: UtilityInferenceMetadata;
  }>;
  /** Generates a PR title and description from the branch diff and commit log
   *  using a read-only single-turn query from the active task provider. */
  suggestPRDescription?: (args: {
    cwd?: string;
    baseBranch?: string;
    /** Workspace branch from the store — used as the authoritative branch
     *  name and for cwd validation on the main-process side. */
    headBranch?: string;
    providerId?: ProviderId;
    promptTemplate?: string;
    workspaceContext?: string;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<{
    ok: boolean;
    title?: string;
    body?: string;
    headBranch?: string;
  }>;
  /** Reviews the branch diff before PR creation using a lightweight
   *  single-turn provider query. Best effort; callers should not block on
   *  `ok: false`. */
  reviewDiff?: (args: {
    cwd?: string;
    baseBranch?: string;
    headBranch?: string;
    providerId?: PrePrReviewProviderId;
    model?: string;
    mode?: "review" | "intent";
    intentContext?: string;
    intentFingerprintGate?: boolean;
    runtimeOptions?: ProviderStreamTurnArgs["runtimeOptions"];
  }) => Promise<{
    ok: boolean;
    findings: PrePrReviewFinding[];
    headBranch?: string;
    providerId?: PrePrReviewProviderId;
    truncated?: boolean;
    unchanged?: boolean;
  }>;
}

interface WindowFsApi {
  pickRoot?: () => Promise<{
    ok: boolean;
    rootPath?: string;
    rootName?: string;
    files: string[];
    stderr?: string;
  }>;
  pickDirectory?: () => Promise<{
    ok: boolean;
    directoryPath?: string;
    stderr?: string;
  }>;
  pickFiles?: (args: { rootPath: string }) => Promise<{
    ok: boolean;
    filePaths: string[];
    failures?: Array<{ name: string; reason: "not-a-file" | "too-large" | "unreadable" }>;
    stderr?: string;
  }>;
  /** Attaches files from anywhere: workspace files keep their path, others are copied into `.stave/attachments/`. */
  importAttachments?: (args: {
    rootPath: string;
    entries: Array<{ absolutePath: string } | { name: string; data: Uint8Array }>;
  }) => Promise<{
    ok: boolean;
    filePaths: string[];
    failures: Array<{ name: string; reason: "not-a-file" | "too-large" | "unreadable" }>;
    stderr?: string;
  }>;
  getPathForFile?: (file: File) => string;
  resolvePath?: (args: { inputPath: string }) => Promise<{
    ok: boolean;
    rootPath?: string;
    rootName?: string;
    files?: string[];
    stderr?: string;
  }>;
  listFiles?: (args: {
    rootPath: string;
  }) => Promise<{ ok: boolean; files: string[]; stderr?: string }>;
  archiveWorkspacePlans?: (args: { rootPath: string }) => Promise<
    | {
        ok: true;
        archiveDirectory: string | null;
        moves: import("../../electron/shared/workspace-plan-archive").WorkspacePlanFileMove[];
      }
    | { ok: false; stderr: string }
  >;
  restoreWorkspacePlans?: (args: {
    rootPath: string;
    moves: import("../../electron/shared/workspace-plan-archive").WorkspacePlanFileMove[];
  }) => Promise<
    | {
        ok: true;
        restored: import("../../electron/shared/workspace-plan-archive").WorkspacePlanFileMove[];
        skipped: import("../../electron/shared/workspace-plan-archive").WorkspacePlanFileMove[];
      }
    | { ok: false; stderr: string }
  >;
  listDirectory?: (args: {
    rootPath: string;
    directoryPath?: string;
  }) => Promise<{
    ok: boolean;
    entries: Array<{
      name: string;
      path: string;
      type: "file" | "folder";
    }>;
    /** With `ok: false`: the directory does not exist, so it holds nothing; any other failure is a read that failed. */
    missing?: boolean;
    /**
     * With `ok: true` and no entries: the directory exists but the OS refused
     * to list it. A tree shows it empty; a caller that needs its contents
     * treats it as a read that failed.
     */
    unreadable?: boolean;
    stderr?: string;
  }>;
  readFile?: (args: { rootPath: string; filePath: string; pastedText?: true }) => Promise<{
    ok: boolean;
    content: string;
    revision: string;
    tooLarge?: boolean;
    sizeBytes?: number;
    maxSizeBytes?: number;
    stderr?: string;
  }>;
  readPreviewRange?: (
    args: import("@/lib/fs/file-preview-reader").FilePreviewRangeRequest,
  ) => Promise<import("@/lib/fs/file-preview-reader").FilePreviewRangeResult>;
  readFileDataUrl?: (args: { rootPath: string; filePath: string }) => Promise<{
    ok: boolean;
    dataUrl: string;
    revision: string;
    tooLarge?: boolean;
    sizeBytes?: number;
    maxSizeBytes?: number;
    stderr?: string;
  }>;
  saveScratchCopy?: (args: import("@/lib/workspace-scratch").ScratchCopyRequest) =>
    Promise<import("@/lib/workspace-scratch").ScratchCopyResult>;
  /** The workspace's `.stave/scratch` files, newest first; refused for a folder Stave has not registered. */
  listScratch?: (args: { rootPath: string }) => Promise<
    | ({ ok: true } & import("@/lib/workspace-scratch").WorkspaceScratchListing)
    | { ok: false; stderr: string }
  >;
  /**
   * The last 256 KB (at most `maxBytes`) of a text file in the workspace's
   * `.stave/scratch` folder; refused outside that folder, through a link, or
   * for a folder Stave has not registered.
   */
  readScratchTail?: (args: { rootPath: string; filePath: string; offset?: number; wholeHtml?: boolean; maxBytes?: number }) => Promise<
    | ({ ok: true } & import("@/lib/workspace-scratch").WorkspaceScratchTail)
    | { ok: false; reason: "invalid" | "missing" | "unreadable"; stderr: string }
  >;
  /** Change notices for a workspace's scratch folder while the Scratch panel is open. */
  scratchLive?: import("@/lib/workspace-scratch-bridge").WorkspaceScratchLiveApi;
  writeFile?: (args: {
    rootPath: string;
    filePath: string;
    content: string;
    expectedRevision?: string | null;
  }) => Promise<{
    ok: boolean;
    revision?: string;
    conflict?: boolean;
    stderr?: string;
  }>;
  createFile?: (args: { rootPath: string; filePath: string }) => Promise<{
    ok: boolean;
    revision?: string;
    alreadyExists?: boolean;
    stderr?: string;
  }>;
  createDirectory?: (args: {
    rootPath: string;
    directoryPath: string;
  }) => Promise<{
    ok: boolean;
    alreadyExists?: boolean;
    stderr?: string;
  }>;
  deleteFile?: (args: { rootPath: string; filePath: string }) => Promise<{
    ok: boolean;
    stderr?: string;
  }>;
  deleteDirectory?: (args: {
    rootPath: string;
    directoryPath: string;
  }) => Promise<{
    ok: boolean;
    stderr?: string;
  }>;
  searchContent?: (args: FilesystemSearchRequest) => Promise<FilesystemSearchResponse>;
  cancelContentSearch?: (args: FilesystemSearchScope) => Promise<void>;
}

interface WindowSkillsApi {
  getCatalog?: (args?: {
    workspacePath?: string;
    sharedSkillsHome?: string;
  }) => Promise<SkillCatalogResponse>;
}

interface WindowLocalMcpApi {
  getStatus?: () => Promise<{
    ok: boolean;
    status: StaveLocalMcpStatus | null;
    message?: string;
  }>;
  updateConfig?: (args: {
    enabled?: boolean;
    port?: number;
    token?: string;
    claudeCodeAutoRegister?: boolean;
    codexAutoRegister?: boolean;
    browserToolsEnabled?: boolean;
  }) => Promise<{
    ok: boolean;
    status: StaveLocalMcpStatus | null;
    message?: string;
  }>;
  rotateToken?: () => Promise<{
    ok: boolean;
    status: StaveLocalMcpStatus | null;
    message?: string;
  }>;
  listRequestLogs?: (args?: StaveLocalMcpRequestLogQuery) => Promise<{
    ok: boolean;
    logs: StaveLocalMcpRequestLog[];
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
    message?: string;
  }>;
  getRequestLog?: (args: { id: string; includePayload?: boolean }) => Promise<{
    ok: boolean;
    log: StaveLocalMcpRequestLog | null;
    message?: string;
  }>;
  clearRequestLogs?: () => Promise<{
    ok: boolean;
    cleared: number;
    message?: string;
  }>;
  respondApproval?: (args: {
    workspaceId: string;
    taskId: string;
    requestId: string;
    expectedTurnId?: string;
    expectedMessageId?: string;
    approved: boolean;
    /** A Stave rule answered (trusted tools); absent: a person did. */
    decidedBy?: import("@/lib/approvals/approval-resolution").ApprovalRuleDecider;
  }) => Promise<{
    ok: boolean;
    message?: string;
    reason?: import("@/lib/providers/provider.types").ProviderDecisionFailureReason;
    result?: {
      ok: boolean;
      workspaceId: string;
      taskId: string;
      requestId: string;
      approved: boolean;
    };
  }>;
  respondUserInput?: (args: {
    workspaceId: string;
    taskId: string;
    requestId: string;
    expectedTurnId?: string;
    answers?: Record<string, string>;
    denied?: boolean;
    /** The answer to an async question was already sent as a user message. */
    answerDelivered?: boolean;
    expectedMessageId?: string;
  }) => Promise<{
    ok: boolean;
    message?: string;
    reason?: import("@/lib/providers/provider.types").ProviderDecisionFailureReason;
    result?: {
      ok: boolean;
      workspaceId: string;
      taskId: string;
      requestId: string;
      answers?: Record<string, string>;
      denied?: boolean;
    };
  }>;
  subscribeWorkspaceInformationUpdates?: (
    listener: (payload: {
      workspaceId: string;
      workspaceInformation: WorkspaceInformationState;
    }) => void,
  ) => () => void;
  subscribeTaskTurnUpdates?: (
    listener: (payload: LocalMcpTaskTurnUpdate) => void,
  ) => () => void;
  /** The host created a workspace, or added a task to one, outside this window. */
  subscribeWorkspaceChanges?: (
    listener: (payload: LocalMcpWorkspaceChange) => void,
  ) => () => void;
}

interface WindowCraneConnectorApi {
  getStatus?: () => Promise<{
    ok: boolean;
    status: CraneConnectorPublicStatus;
    message?: string;
  }>;
  configure?: (args: CraneConnectorConfigInput) => Promise<{
    ok: boolean;
    status: CraneConnectorPublicStatus;
    message?: string;
  }>;
  pair?: (args: CraneConnectorPairInput) => Promise<{
    ok: boolean;
    status: CraneConnectorPublicStatus;
    message?: string;
  }>;
  disconnect?: () => Promise<{
    ok: boolean;
    status: CraneConnectorPublicStatus;
    message?: string;
  }>;
  approve?: (args: CraneDispatchApprovalResponse) => Promise<{
    ok: boolean;
    status: CraneConnectorPublicStatus;
    workspaceId?: string;
    taskId?: string;
    message?: string;
  }>;
  decline?: (args: { jobId: string }) => Promise<{
    ok: boolean;
    status: CraneConnectorPublicStatus;
    message?: string;
  }>;
  subscribeStatus?: (
    listener: (payload: CraneConnectorPublicStatus) => void,
  ) => () => void;
  subscribeApprovalRequests?: (
    listener: (payload: CraneDispatchApprovalRequest) => void,
  ) => () => void;
  subscribeJobUpdates?: (
    listener: (payload: CraneDispatchJobUpdate) => void,
  ) => () => void;
}

interface WindowRepositoryMemoryApi extends Partial<RepositoryMemoryControlsApi> {
  list?: (args: RepositoryMemoryListArgs) => Promise<{
    ok: boolean;
    items: RepositoryMemory[];
    /** The open tasks the listed memories came from; absent from older builds. */
    sourceTasks?: RepositoryMemorySourceTask[];
    message?: string;
  }>;
  recall?: (args: RepositoryMemoryRecallArgs) => Promise<{
    ok: boolean;
    items: RepositoryMemory[];
    message?: string;
  }>;
  remember?: (args: RepositoryMemoryRememberArgs) => Promise<{
    ok: boolean;
    results: RepositoryMemoryRememberResult[];
    message?: string;
  }>;
  update?: (args: RepositoryMemoryUpdateArgs) => Promise<{
    ok: boolean;
    memory?: RepositoryMemory | null;
    message?: string;
  }>;
  delete?: (args: RepositoryMemoryDeleteArgs) => Promise<{
    ok: boolean;
    deleted?: boolean;
    message?: string;
  }>;
  /**
   * Undo a forget within the restore window. `memory` is null when the row is
   * not this repository's, was not forgotten, or can no longer be restored.
   */
  restore?: (args: RepositoryMemoryRestoreArgs) => Promise<{
    ok: boolean;
    memory?: RepositoryMemory | null;
    message?: string;
  }>;
}

interface WindowTrackerIssuesApi {
  getStatus?: () => Promise<{
    ok: boolean;
    status?: TrackerIssuesPublicStatus;
    message?: string;
  }>;
  list?: (args?: TrackerIssuesListArgs) => Promise<{
    ok: boolean;
    items: TrackerIssueListItem[];
    message?: string;
  }>;
  refresh?: (args?: TrackerIssuesRefreshArgs) => Promise<{
    ok: boolean;
    status?: TrackerIssuesPublicStatus;
    message?: string;
  }>;
  getDetail?: (args: TrackerIssueRefArgs) => Promise<{
    ok: boolean;
    detail?: TrackerIssueDetail;
    message?: string;
  }>;
  kickoff?: (args: TrackerIssueKickoffArgs) => Promise<{
    ok: boolean;
    result?: TrackerIssueKickoffResult;
    message?: string;
  }>;
  attachStaveTask?: (args: TrackerIssueAttachStaveTaskArgs) => Promise<{
    ok: boolean;
    link?: TrackerIssueStaveLink | null;
    message?: string;
  }>;
  setSurfaceVisible?: (args: TrackerIssuesSurfaceVisibleArgs) => Promise<{
    ok: boolean;
    message?: string;
  }>;
  configure?: (args: TrackerIssuesSettings) => Promise<{
    ok: boolean;
    status?: TrackerIssuesPublicStatus;
    message?: string;
  }>;
  onStatus?: (
    listener: (payload: TrackerIssuesPublicStatus) => void,
  ) => () => void;
  onCacheUpdated?: (
    listener: (payload: { source: TrackerSourceId }) => void,
  ) => () => void;
  onKickoffUpdated?: (
    listener: (payload: TrackerIssueStaveLink) => void,
  ) => () => void;
}

/**
 * The Jira account email and API token travel renderer -> main only. There is
 * deliberately no getter here: every reply is a public status, so the renderer
 * can never read back the credential it sent.
 */
interface WindowJiraConnectorApi {
  getStatus?: () => Promise<{
    ok: boolean;
    status: JiraConnectorPublicStatus;
    message?: string;
  }>;
  configure?: (args: JiraConnectorSettings) => Promise<{
    ok: boolean;
    status: JiraConnectorPublicStatus;
    message?: string;
  }>;
  setCredential?: (args: JiraConnectorSetCredentialArgs) => Promise<{
    ok: boolean;
    status: JiraConnectorPublicStatus;
    message?: string;
  }>;
  clearCredential?: () => Promise<{
    ok: boolean;
    status: JiraConnectorPublicStatus;
    message?: string;
  }>;
  testConnection?: () => Promise<{
    ok: boolean;
    status: JiraConnectorPublicStatus;
    message?: string;
  }>;
}

interface WindowTaskControlApi {
  deletePermanently?: (args: BridgeTaskControlArgs) => Promise<BridgeTaskControlResult>;
  archive?: (args: BridgeArchiveArgs) => Promise<BridgeArchiveResult>;
  previewStop?: (args: BridgeStopPreviewArgs) => Promise<BridgeStopPreviewResult>;
  stopChildren?: (args: BridgeTaskControlArgs) => Promise<BridgeStopChildrenResult>;
  takeOver?: (args: { workspaceId: string; taskId: string }) => Promise<{
    ok: boolean;
    workspaceId?: string;
    taskId?: string;
    released?: boolean;
    craneReceiptPending?: boolean;
    message?: string;
  }>;
  stop?: (args: { workspaceId: string; taskId: string }) => Promise<{
    ok: boolean;
    workspaceId?: string;
    taskId?: string;
    stopped?: boolean;
    turnId?: string;
    message?: string;
  }>;
}

interface WindowAutomationsApi {
  setProviderTimeout?: (args: { providerTimeoutMs: number }) => Promise<{
    ok: boolean;
    message?: string;
  }>;
  list?: () => Promise<{
    ok: boolean;
    snapshot: AutomationSnapshot;
    message?: string;
  }>;
  create?: (input: AutomationUpsertInput) => Promise<{
    ok: boolean;
    automation: AutomationSpec | null;
    message?: string;
  }>;
  update?: (args: { id: string; input: AutomationUpsertInput }) => Promise<{
    ok: boolean;
    automation: AutomationSpec | null;
    message?: string;
  }>;
  remove?: (args: { id: string }) => Promise<{
    ok: boolean;
    message?: string;
  }>;
  setEnabled?: (args: { id: string; enabled: boolean }) => Promise<{
    ok: boolean;
    automation: AutomationSpec | null;
    message?: string;
  }>;
  runNow?: (args: { id: string }) => Promise<{
    ok: boolean;
    run: AutomationRun | null;
    message?: string;
  }>;
  createInformationResource?: (
    input: AutomationInformationResourceCreateInput,
  ) => Promise<{
    ok: boolean;
    option: WorkspaceInformationReferenceOption | null;
    deduplicated?: boolean;
    message?: string;
  }>;
  listInformationReferences?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    options: WorkspaceInformationReferenceOption[];
    message?: string;
  }>;
}

type LspLanguageId = "python" | "typescript";

interface WindowLspApi {
  syncDocument?: (args: {
    rootPath: string;
    languageId: LspLanguageId;
    filePath: string;
    documentLanguageId: string;
    text: string;
    version: number;
    commandOverride?: string;
  }) => Promise<{
    ok: boolean;
    detail?: string;
    value?: unknown;
  }>;
  closeDocument?: (args: {
    rootPath: string;
    languageId: LspLanguageId;
    filePath: string;
  }) => Promise<{
    ok: boolean;
    detail?: string;
    value?: unknown;
  }>;
  hover?: (args: {
    rootPath: string;
    languageId: LspLanguageId;
    filePath: string;
    line: number;
    character: number;
    commandOverride?: string;
  }) => Promise<{
    ok: boolean;
    detail?: string;
    value?: unknown;
  }>;
  completion?: (args: {
    rootPath: string;
    languageId: LspLanguageId;
    filePath: string;
    line: number;
    character: number;
    commandOverride?: string;
  }) => Promise<{
    ok: boolean;
    detail?: string;
    value?: unknown;
  }>;
  definition?: (args: {
    rootPath: string;
    languageId: LspLanguageId;
    filePath: string;
    line: number;
    character: number;
    commandOverride?: string;
  }) => Promise<{
    ok: boolean;
    detail?: string;
    value?: unknown;
  }>;
  stopSessions?: (args: { rootPath?: string }) => Promise<{ ok: boolean }>;
  subscribeEvents?: (
    listener: (
      payload:
        | {
            type: "status";
            rootPath: string;
            languageId: LspLanguageId;
            status?: "starting" | "ready" | "error" | "unavailable" | "stopped";
            detail?: string;
          }
        | {
            type: "diagnostics";
            rootPath: string;
            languageId: LspLanguageId;
            filePath?: string;
            diagnostics?: Array<{
              severity?: number;
              message: string;
              source?: string;
              code?: string;
              range: {
                start: { line: number; character: number };
                end: { line: number; character: number };
              };
            }>;
          },
    ) => void,
  ) => () => void;
}

interface EslintRequestArgs {
  rootPath: string;
  filePath: string;
  text: string;
}

interface EslintDiagnostic {
  ruleId: string | null;
  severity: number;
  message: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}

interface EslintResult {
  ok: boolean;
  diagnostics?: EslintDiagnostic[];
  output?: string;
  detail?: string;
}

interface WindowEslintApi {
  lint?: (args: EslintRequestArgs) => Promise<EslintResult>;
  fix?: (args: EslintRequestArgs) => Promise<EslintResult>;
}

interface WindowDiagnosticsApi {
  reportRendererIssue?: (args: {
    scope: string;
    context: string;
    message: string;
    stack?: string;
    metadata?: Record<string, string>;
  }) => Promise<{ ok: boolean; stderr?: string }>;
}

interface TerminalRunArgs {
  command: string;
  commandArgs?: string[];
  cwd?: string;
}

interface TerminalRunResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

interface TerminalSessionExitPayload {
  sessionId: string;
  exitCode: number;
  signal?: number;
}

interface TerminalSessionStatusPayload {
  sessionId: string;
  status: "prompt-start" | "command-start" | "command-finished" | "prompt-end";
  exitCode?: number;
}

interface WindowTerminalApi {
  runCommand?: (args: TerminalRunArgs) => Promise<TerminalRunResult>;
  createSession?: (
    args: TerminalCreateSessionArgs,
  ) => Promise<{ ok: boolean; sessionId?: string }>;
  createCliSession?: (args: CliSessionCreateSessionArgs) => Promise<{
    ok: boolean;
    sessionId?: string;
    nativeSessionId?: string;
    stderr?: string;
  }>;
  createCursorChatId?: (args: {
    cwd: string;
    cursorBinaryPath?: string;
  }) => Promise<{ ok: boolean; chatId?: string; stderr?: string }>;
  writeSession?: (args: {
    sessionId: string;
    input: string;
  }) => Promise<{ ok: boolean; stderr?: string }>;
  ackSessionOutput?: (args: {
    sessionId: string;
    attachmentId: string;
    acknowledgedBytes: number;
  }) => Promise<{ ok: boolean; stderr?: string }>;
  readSession?: (args: {
    sessionId: string;
  }) => Promise<{ ok: boolean; output: string; stderr?: string }>;
  subscribeSessionOutput?: (
    listener: (payload: TerminalSessionOutputPayload) => void,
  ) => () => void;
  subscribeSessionExit?: (
    listener: (payload: TerminalSessionExitPayload) => void,
  ) => () => void;
  subscribeSessionStatus?: (
    listener: (payload: TerminalSessionStatusPayload) => void,
  ) => () => void;
  setSessionDeliveryMode?: (args: {
    sessionId: string;
    deliveryMode: "poll" | "push";
  }) => Promise<{ ok: boolean; stderr?: string }>;
  resizeSession?: (args: {
    sessionId: string;
    cols: number;
    rows: number;
  }) => Promise<{ ok: boolean; stderr?: string }>;
  closeSession?: (args: {
    sessionId: string;
  }) => Promise<{ ok: boolean; stderr?: string }>;
  attachSession?: (args: {
    sessionId: string;
    deliveryMode: "poll" | "push";
  }) => Promise<{
    ok: boolean;
    attachmentId?: string;
    backlog?: string;
    screenState?: string;
    snapshotSequence?: number;
    stderr?: string;
  }>;
  detachSession?: (args: {
    sessionId: string;
    attachmentId?: string;
  }) => Promise<{ ok: boolean; stderr?: string }>;
  resumeSessionStream?: (args: {
    sessionId: string;
    attachmentId: string;
  }) => Promise<{ ok: boolean; stderr?: string }>;
  getSlotState?: (args: { slotKey: string }) => Promise<{
    state: "idle" | "running" | "background" | "exited";
    sessionId?: string;
    exitCode?: number;
    signal?: number;
  }>;
  getSessionResumeInfo?: (args: { sessionId: string }) => Promise<{
    ok: boolean;
    nativeSessionId?: string;
    stderr?: string;
  }>;
  closeSessionsBySlotPrefix?: (args: {
    prefix: string;
  }) => Promise<{ ok: boolean; closedCount: number }>;
}

interface WindowToolingApi {
  checkBrowseConnection?: () => Promise<import("@/lib/browse-status").BrowseConnectionStatus>;
  getStatus?: (args: ToolingStatusRequest) => Promise<ToolingStatusSnapshot>;
  syncOriginMain?: (args: { cwd?: string }) => Promise<SyncOriginMainResult>;
  getAppUpdateStatus?: () => Promise<AppUpdateStatusSnapshot>;
  installAppUpdateAndRestart?: () => Promise<AppUpdateInstallResult>;
}

interface WindowScriptsApi {
  listListeningPorts?: (args: { workspaceId: string }) => Promise<WorkspaceListeningPortsResult>;
  getConfig?: (args: {
    repositoryPath: string;
    workspacePath: string;
    userOverridePath?: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    config: ResolvedWorkspaceScriptsConfig | null;
  }>;
  getStatus?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    error?: string;
    statuses: WorkspaceScriptStatusEntry[];
  }>;
  runEntry?: (args: {
    workspaceId: string;
    scriptId: string;
    scriptKind: ScriptKind;
    repositoryPath: string;
    workspacePath: string;
    workspaceName: string;
    branch: string;
  }) => Promise<{
    ok: boolean;
    runId?: string;
    sessionId?: string;
    exitCode?: number;
    alreadyRunning?: boolean;
    error?: string;
  }>;
  stopEntry?: (args: {
    workspaceId: string;
    scriptId: string;
    scriptKind: ScriptKind;
  }) => Promise<{
    ok: boolean;
    error?: string;
  }>;
  runHook?: (args: {
    workspaceId: string;
    trigger: ScriptTrigger;
    repositoryPath: string;
    workspacePath: string;
    workspaceName: string;
    branch: string;
    taskId?: string;
    taskTitle?: string;
    turnId?: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    summary: WorkspaceScriptHookRunSummary | null;
  }>;
  stopAll?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    error?: string;
  }>;
  subscribeEvents?: (
    args: { workspaceId: string },
    listener: (payload: WorkspaceScriptEventEnvelope) => void,
  ) => () => void;
}

interface SourceControlStatusItem {
  code: string;
  path: string;
  oldPath?: string;
  indexStatus?: string;
  workingTreeStatus?: string;
}

interface SourceControlStatusResult {
  source?: ScmPrSource;
  ok: boolean;
  branch: string;
  items: SourceControlStatusItem[];
  hasConflicts: boolean;
  stderr: string;
}

type SourceControlGraphResult = GraphResult;

interface SourceControlCommandResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

interface WindowSourceControlApi {
  checkoutWorkspacePr?: (args: import("@/lib/workspace-pr-checkout").WorkspacePrCheckoutArgs) => Promise<import("@/lib/workspace-pr-checkout").WorkspacePrCheckoutResult>;
  createWorktree?: (args: import("@/lib/git-worktree-creation").GitWorktreeCreateArgs) => Promise<import("@/lib/git-worktree-creation").WorktreeCreationFailure | null>;
  seedWorktreeDependencies?: (args: import("@/lib/worktree-dependencies").WorktreeDependenciesArgs) => Promise<import("@/lib/worktree-dependencies").WorktreeDependenciesResult>;
  getStatus?: (args: ScmStatusArgs) => Promise<SourceControlStatusResult>;
  stageAll?: (args: { cwd?: string }) => Promise<SourceControlCommandResult>;
  unstageAll?: (args: { cwd?: string }) => Promise<SourceControlCommandResult>;
  commit?: (args: ScmCommitArgs) => Promise<SourceControlCommandResult & { commitOid?: string; sourceChanged?: boolean }>;
  tryAutoFixLint?: (args: { cwd?: string; paths?: string[] }) => Promise<{
    ok: boolean;
    fixAttempted: boolean;
    eslintOk?: boolean;
    prettierOk?: boolean;
    stderr: string;
  }>;
  stageFile?: (args: {
    path: string;
    oldPath?: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  stageFiles?: (args: {
    paths: string[];
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  unstageFile?: (args: {
    path: string;
    oldPath?: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  discardFile?: (args: {
    path: string;
    oldPath?: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  getDiff?: (args: { path: string; oldPath?: string; cwd?: string }) => Promise<{
    ok: boolean;
    content: string;
    oldContent?: string;
    newContent?: string;
    stderr: string;
  }>;
  getGraph?: (args: {
    cwd?: string;
    limit?: number;
    skip?: number;
    scope?: "current" | "all" | string;
    refs?: string[];
    includeRepositoryState?: boolean;
  }) => Promise<SourceControlGraphResult>;
  getCommitDetails?: (args: {
    hash: string;
    cwd?: string;
  }) => Promise<GraphCommitDetailsResult>;
  getCommitFiles?: (args: { hash: string; cwd?: string }) => Promise<{
    ok: boolean;
    files: GraphFileChange[];
    stderr: string;
  }>;
  getCommitDiff?: (args: {
    hash: string;
    path: string;
    oldPath?: string;
    cwd?: string;
  }) => Promise<{
    ok: boolean;
    oldContent: string;
    newContent: string;
    stderr: string;
  }>;
  /** Review's file list against a base commit (a stage's start, the default branch's merge-base, or HEAD). */
  getReviewDiff?: (args: ScmReviewDiffArgs) => Promise<ScmReviewDiffResult>;
  /** One file's content at the review base and in the working tree, each side bounded. */
  getReviewFileDiff?: (args: ScmReviewFileDiffArgs) => Promise<ScmReviewFileDiffResult>;
  getHistory?: (args: { cwd?: string; limit?: number }) => Promise<{
    ok: boolean;
    items: Array<{ hash: string; relativeDate: string; subject: string }>;
    stderr: string;
  }>;
  listBranches?: (args: { cwd?: string; refreshRemote?: boolean }) => Promise<{
    ok: boolean;
    current: string;
    branches: string[];
    remoteBranches: string[];
    worktreePathByBranch: Record<string, string>;
    stderr: string;
  }>;
  fetchBranch?: (args: {
    cwd?: string;
    branch?: string;
  }) => Promise<SourceControlCommandResult>;
  createBranch?: (args: {
    name: string;
    cwd?: string;
    from?: string;
  }) => Promise<SourceControlCommandResult>;
  checkoutBranch?: (args: {
    name: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  checkoutDefaultBranchDetached?: (args: { cwd?: string }) => Promise<
    SourceControlCommandResult & {
      /** Resolved remote ref such as `origin/main`, empty when resolution failed. */
      ref: string;
      /** Short commit hash of the detached HEAD, empty when the checkout failed. */
      head: string;
    }
  >;
  pullBranch?: (args: {
    cwd?: string;
    branch?: string;
  }) => Promise<SourceControlCommandResult>;
  mergeBranch?: (args: {
    branch: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  rebaseBranch?: (args: {
    branch: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  cherryPick?: (args: {
    commit: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  revert?: (args: {
    commit: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  reset?: (args: {
    commit: string;
    mode: "soft" | "mixed" | "hard";
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  createTag?: (args: {
    name: string;
    commit?: string;
    message?: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  deleteTag?: (args: {
    name: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  renameBranch?: (args: {
    from: string;
    to: string;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  deleteBranch?: (args: {
    name: string;
    force?: boolean;
    cwd?: string;
  }) => Promise<SourceControlCommandResult>;
  push?: (args: {
    branch?: string;
    remote?: string;
    force?: boolean;
    cwd?: string;
  }) => Promise<SourceControlCommandResult & { reason?: import("@/lib/workspace-pr-checkout").WorkspacePrPushReason }>;
  createPR?: (args: {
    source?: PrPublishSource;
    title: string;
    body?: string;
    baseBranch?: string;
    draft?: boolean;
    autoMerge?: boolean;
    mergeMethod?: "default" | "merge" | "squash" | "rebase";
    cwd?: string;
  }) => Promise<{
    ok: boolean;
    prUrl?: string;
    autoMergeEnabled?: boolean;
    autoMergeUnsupported?: boolean;
    merged?: boolean;
    /** Set when gh refused because this branch already has an open PR. */
    existingPrUrl?: string;
    sourceChanged?: boolean;
    stderr?: string;
  }>;
  getPrStack?: (args: GetPrStackArgs) => Promise<GetPrStackResult>;
  retargetPrStack?: (args: RetargetPrStackArgs) => Promise<RetargetPrStackResult>;
  getRepoMergeSettings?: (args: { cwd?: string; prUrl?: string }) => Promise<{
    ok: boolean;
    squashMergeAllowed?: boolean;
    mergeCommitAllowed?: boolean;
    rebaseMergeAllowed?: boolean;
    autoMergeAllowed?: boolean;
    stderr: string;
  }>;
  getPrStatus?: (args: { cwd?: string }) => Promise<{
    ok: boolean;
    pr: GitHubPrPayload | null;
    stderr?: string;
  }>;
  getPrStatusForUrl?: (args: { url: string; cwd?: string }) => Promise<{
    ok: boolean;
    pr: GitHubPrPayload | null;
    stderr?: string;
  }>;
  /**
   * Metadata only: review threads plus failed checks for a PR. Never fetches a
   * log — see `fetchPrCheckLogs` for explicitly selected failed checks.
   */
  fetchPrContextIndex?: (args: { prUrl: string; cwd?: string }) => Promise<{
    ok: boolean;
    index: PrContextIndex | null;
    stderr: string;
  }>;
  fetchPrCheckLogs?: (args: {
    prUrl: string;
    headSha: string;
    checkIds: number[];
    cwd?: string;
  }) => Promise<{
    ok: boolean;
    excerpts: PrCheckLogExcerpt[];
    stderr: string;
  }>;
  listGitHubPrs?: (args: {
    kind: GitHubPrInboxKind;
    limit?: number;
    cwd?: string;
  }) => Promise<GitHubPrInboxResult>;
  getGitHubPrReviewDetail?: (args: {
    prUrl: string;
    cwd?: string;
  }) => Promise<GitHubPrReviewDetailResult>;
  gitHubPrActivity?: GitHubPrActivityRequest;
  /** Edit, request reviewers, convert to draft, auto-merge, close or reopen one pull request. */
  prManage?: GitHubPrManageRequest;
  submitGitHubPrReview?: (args: {
    prUrl: string;
    expectedHeadOid: string;
    event: GitHubPrReviewEvent;
    body?: string;
    cwd?: string;
  }) => Promise<GitHubPrReviewSubmitResult>;
  setPrReady?: (args: { cwd?: string; prUrl?: string }) => Promise<SourceControlCommandResult>;
  mergePr?: (args: {
    method?: "default" | "merge" | "squash" | "rebase";
    /** Head commit the PR must still point at (`--match-head-commit`). */
    expectedHeadOid?: string | null;
    prUrl?: string;
    cwd?: string;
  }) => Promise<{
    ok: boolean;
    code?: number;
    stdout?: string;
    stderr?: string;
    /** GitHub reports the PR as merged, even if gh exited non-zero afterwards. */
    merged?: boolean;
    mergeMethod?: "merge" | "squash" | "rebase";
    remoteBranchDeleted?: boolean;
    warning?: string;
  }>;
  updatePrBranch?: (args: { cwd?: string; prUrl?: string }) => Promise<{
    ok: boolean;
    code?: number;
    stdout?: string;
    stderr?: string;
    remoteUpdated?: boolean;
    localSynced?: boolean;
    warning?: string;
  }>;
}

interface WindowPersistenceApi {
  getBootstrapStatus?: () => Promise<PersistenceBootstrapStatus>;
  subscribeBootstrapStatus?: (
    listener: (payload: PersistenceBootstrapStatus) => void,
  ) => () => void;
  listWorkspaces?: () => Promise<{
    ok: boolean;
    rows: Array<{ id: string; name: string; updatedAt: string }>;
  }>;
  loadWorkspaceShell?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    shell: {
      activeTaskId: string;
      tasks: Array<{
        id: string;
        title: string;
        titleManuallySet?: boolean;
        provider: ProviderId;
        updatedAt: string;
        unread: boolean;
        archivedAt?: string | null;
        controlMode?: "interactive" | "managed";
        controlOwner?: "stave" | "external";
        /** Delegation link, present only on a delegated task row. */
        parentTaskId?: string | null;
      }>;
      promptDraftByTask?: Record<string, PromptDraft>;
      providerSessionByTask?: Record<string, TaskProviderSessionState>;
      editorTabs?: Array<{
        id: string;
        filePath: string;
        kind?: "text" | "image" | "git-graph";
        language: string;
        content?: string;
        contentState?: EditorTabContentState;
        originalContent?: string;
        savedContent?: string;
        baseRevision?: string | null;
        fileSizeBytes?: number;
        fileSizeLimitBytes?: number;
        hasConflict: boolean;
        isDirty: boolean;
        htmlViewMode?: "preview" | "source";
      }>;
      activeEditorTabId?: string | null;
      terminalTabs?: WorkspaceTerminalTab[];
      activeTerminalTabId?: string | null;
      terminalDocked?: boolean;
      cliSessionTabs?: WorkspaceCliSessionTab[];
      activeCliSessionTabId?: string | null;
      activeSurface?: WorkspaceActiveSurface;
      workspaceInformation?: WorkspaceInformationState;
      messageCountByTask?: Record<string, number>;
    } | null;
  }>;
  loadWorkspaceShellForRestore?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    shell: {
      activeTaskId: string;
      tasks: Array<{
        id: string;
        title: string;
        titleManuallySet?: boolean;
        provider: ProviderId;
        updatedAt: string;
        unread: boolean;
        archivedAt?: string | null;
        controlMode?: "interactive" | "managed";
        controlOwner?: "stave" | "external";
        /** Delegation link, present only on a delegated task row. */
        parentTaskId?: string | null;
      }>;
      promptDraftByTask?: Record<string, PromptDraft>;
      providerSessionByTask?: Record<string, TaskProviderSessionState>;
      editorTabs?: Array<{
        id: string;
        filePath: string;
        kind?: "text" | "image" | "git-graph";
        language: string;
        content?: string;
        contentState?: EditorTabContentState;
        originalContent?: string;
        savedContent?: string;
        baseRevision?: string | null;
        fileSizeBytes?: number;
        fileSizeLimitBytes?: number;
        hasConflict: boolean;
        isDirty: boolean;
        htmlViewMode?: "preview" | "source";
      }>;
      activeEditorTabId?: string | null;
      terminalTabs?: WorkspaceTerminalTab[];
      activeTerminalTabId?: string | null;
      terminalDocked?: boolean;
      cliSessionTabs?: WorkspaceCliSessionTab[];
      activeCliSessionTabId?: string | null;
      activeSurface?: WorkspaceActiveSurface;
      workspaceInformation?: WorkspaceInformationState;
      messageCountByTask?: Record<string, number>;
    } | null;
  }>;
  loadWorkspaceShellLite?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    shellLite: {
      activeTaskId: string;
      tasks: Array<{
        id: string;
        title: string;
        titleManuallySet?: boolean;
        provider: ProviderId;
        updatedAt: string;
        unread: boolean;
        archivedAt?: string | null;
        controlMode?: "interactive" | "managed";
        controlOwner?: "stave" | "external";
        /** Delegation link, present only on a delegated task row. */
        parentTaskId?: string | null;
      }>;
      promptDraftByTask?: Record<string, PromptDraft>;
      providerSessionByTask?: Record<string, TaskProviderSessionState>;
      messageCountByTask?: Record<string, number>;
    } | null;
  }>;
  loadWorkspaceShellSummary?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    summary: {
      activeTaskId: string;
      tasks: Array<{
        id: string;
        title: string;
        titleManuallySet?: boolean;
        provider: ProviderId;
        updatedAt: string;
        unread: boolean;
        archivedAt?: string | null;
        controlMode?: "interactive" | "managed";
        controlOwner?: "stave" | "external";
        /** Delegation link, present only on a delegated task row. */
        parentTaskId?: string | null;
      }>;
      messageCountByTask?: Record<string, number>;
      terminalTabCount?: number;
      cliSessionTabCount?: number;
      openTaskTabIds?: string[];
    } | null;
  }>;
  loadWorkspace?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    snapshot: {
      activeTaskId: string;
      tasks: Array<{
        id: string;
        title: string;
        titleManuallySet?: boolean;
        provider: ProviderId;
        updatedAt: string;
        unread: boolean;
      }>;
      messagesByTask: Record<
        string,
        Array<{
          id: string;
          role: "user" | "assistant";
          model: string;
          providerId: string;
          content: string;
          startedAt?: string;
          completedAt?: string;
          isStreaming?: boolean;
          usage?: {
            inputTokens: number;
            outputTokens: number;
            cacheReadTokens?: number;
            cacheCreationTokens?: number;
            totalCostUsd?: number;
            ttftMs?: number;
          };
          delegatedUsage?: DelegatedExecutionUsage[];
          promptSuggestions?: string[];
          parts: unknown[];
        }>
      >;
      promptDraftByTask?: Record<string, PromptDraft>;
      providerSessionByTask?: Record<string, TaskProviderSessionState>;
      editorTabs?: Array<{
        id: string;
        filePath: string;
        kind?: "text" | "image" | "git-graph";
        language: string;
        content: string;
        contentState?: EditorTabContentState;
        originalContent?: string;
        savedContent?: string;
        baseRevision?: string | null;
        fileSizeBytes?: number;
        fileSizeLimitBytes?: number;
        hasConflict: boolean;
        isDirty: boolean;
        htmlViewMode?: "preview" | "source";
      }>;
      activeEditorTabId?: string | null;
      terminalTabs?: WorkspaceTerminalTab[];
      activeTerminalTabId?: string | null;
      terminalDocked?: boolean;
      cliSessionTabs?: WorkspaceCliSessionTab[];
      activeCliSessionTabId?: string | null;
      activeSurface?: WorkspaceActiveSurface;
      workspaceInformation?: WorkspaceInformationState;
    } | null;
  }>;
  loadTaskMessages?: {
    (args: TaskMessagePageQuery & { projection: "replay-text" }): Promise<{
      ok: boolean;
      page: TaskMessagePage<ReplayTextMessage<string>> | null;
    }>;
    (args: TaskMessagePageQuery & { projection?: undefined }): Promise<{
      ok: boolean;
      page: {
        messages: Array<{
          id: string;
          role: "user" | "assistant";
          model: string;
          providerId: string;
          content: string;
          startedAt?: string;
          completedAt?: string;
          isStreaming?: boolean;
          usage?: {
            inputTokens: number;
            outputTokens: number;
            cacheReadTokens?: number;
            cacheCreationTokens?: number;
            totalCostUsd?: number;
            ttftMs?: number;
          };
          delegatedUsage?: DelegatedExecutionUsage[];
          promptSuggestions?: string[];
          parts: unknown[];
        }>;
        totalCount: number;
        limit: number;
        offset: number;
        hasMoreOlder: boolean;
      } | null;
    }>;
  };
  truncateTaskMessagesAfter?: (args: {
    expectedTail?: string[];
    before?: true;
    workspaceId: string;
    taskId: string;
    messageId: string;
  }) => Promise<{
    ok: boolean;
    removedCount: number;
  }>;
  loadWorkspaceEditorTabBodies?: (args: {
    workspaceId: string;
    tabIds: string[];
  }) => Promise<{
    ok: boolean;
    bodies: Array<{
      id: string;
      content: string;
      originalContent?: string;
      savedContent?: string;
    }>;
  }>;
  loadRepositoryRegistry?: () => Promise<{
    ok: boolean;
    repositories: unknown[];
    activeRepositoryPath?: string | null;
  }>;
  upsertWorkspace?: (args: {
    creationOptions?: { initCommand?: string; useRootNodeModulesSymlink: boolean };
    id: string;
    name: string;
    snapshot: {
      activeTaskId: string;
      tasks: Array<{
        id: string;
        title: string;
        titleManuallySet?: boolean;
        provider: ProviderId;
        updatedAt: string;
        unread: boolean;
      }>;
      messagesByTask: Record<
        string,
        Array<{
          id: string;
          role: "user" | "assistant";
          model: string;
          providerId: string;
          content: string;
          startedAt?: string;
          completedAt?: string;
          isStreaming?: boolean;
          usage?: {
            inputTokens: number;
            outputTokens: number;
            cacheReadTokens?: number;
            cacheCreationTokens?: number;
            totalCostUsd?: number;
            ttftMs?: number;
          };
          delegatedUsage?: DelegatedExecutionUsage[];
          promptSuggestions?: string[];
          parts: unknown[];
        }>
      >;
      promptDraftByTask?: Record<string, PromptDraft>;
      providerSessionByTask?: Record<string, TaskProviderSessionState>;
      editorTabs?: Array<{
        id: string;
        filePath: string;
        kind?: "text" | "image" | "git-graph";
        language: string;
        content: string;
        contentState?: EditorTabContentState;
        originalContent?: string;
        savedContent?: string;
        baseRevision?: string | null;
        fileSizeBytes?: number;
        fileSizeLimitBytes?: number;
        hasConflict: boolean;
        isDirty: boolean;
        htmlViewMode?: "preview" | "source";
      }>;
      activeEditorTabId?: string | null;
      terminalTabs?: WorkspaceTerminalTab[];
      activeTerminalTabId?: string | null;
      terminalDocked?: boolean;
      cliSessionTabs?: WorkspaceCliSessionTab[];
      activeCliSessionTabId?: string | null;
      activeSurface?: WorkspaceActiveSurface;
      workspaceInformation?: WorkspaceInformationState;
    };
  }) => Promise<{ ok: boolean }>;
  saveRepositoryRegistry?: (args: {
    repositories: unknown[];
    activeRepositoryPath?: string | null;
  }) => Promise<{ ok: boolean }>;
  closeWorkspace?: (args: { workspaceId: string }) => Promise<{ ok: boolean }>;
  recordWorkspaceDocuments?: (
    args: import("@/lib/documents/workspace-document-schemas").RecordWorkspaceDocumentsArgs,
  ) => Promise<{
    ok: boolean;
    changes: import("@/lib/documents/workspace-document-schemas").WorkspaceDocumentChange[];
  }>;
  workspaceDocumentActivity?: (args: {
    workspaceId: string;
  }) => Promise<
    { ok: boolean } & import("@/lib/documents/workspace-document-schemas").WorkspaceDocumentActivity
  >;
  workspaceDocumentCatalog?: (
    args: import("@/lib/documents/workspace-document-schemas").WorkspaceDocumentCatalogArgs,
  ) => Promise<{
    ok: boolean;
    entries: import("@/lib/documents/workspace-document-schemas").WorkspaceDocumentCatalogEntry[];
  }>;
  workspaceDocumentRevisions?: (
    args: import("@/lib/documents/workspace-document-schemas").WorkspaceDocumentRevisionsArgs,
  ) => Promise<{
    ok: boolean;
    revisions: import("@/lib/documents/workspace-document-schemas").WorkspaceDocumentRevisionMeta[];
  }>;
  workspaceDocumentRevision?: (
    args: import("@/lib/documents/workspace-document-schemas").WorkspaceDocumentRevisionArgs,
  ) => Promise<{ ok: boolean; content: string | null }>;
  loadDirectionDraft?: (args: {
    workspaceId: string;
  }) => Promise<{
    ok: boolean;
    draft:
      import("@/lib/workspace-resume-brief").WorkspaceResumeBriefDraft | null;
  }>;
  saveDirectionDraft?: (args: {
    workspaceId: string;
    draft:
      import("@/lib/workspace-resume-brief").WorkspaceResumeBriefDraft | null;
  }) => Promise<{ ok: boolean }>;
  listTaskReadStates?: (args: import("@/lib/task-read-state").ListTaskReadStatesArgs) => Promise<{ok:boolean;states:import("@/lib/task-read-state").TaskReadState[]}>;
  setTaskReadStates?: (args: import("@/lib/task-read-state").SetTaskReadStatesArgs) => Promise<{ok:boolean} & import("@/lib/task-read-state").SetTaskReadStatesResult>;
  listResultReviews?: (
    args?: import("@/lib/reviews/result-review").ListResultReviewsArgs,
  ) => Promise<
    { ok: boolean } & import("@/lib/reviews/result-review").ResultReviewPage
  >;
  setResultReviewed?: (
    args: import("@/lib/reviews/result-review").SetResultReviewedArgs,
  ) => Promise<{
    ok: boolean;
    result: import("@/lib/reviews/result-review").ResultReview | null;
  }>;
  setResultsReviewed?: (
    args: import("@/lib/reviews/result-review").SetResultsReviewedArgs,
  ) => Promise<{ ok: boolean; updated: number }>;
  /** Review's explicit "Mark reviewed", apart from the read mark. */
  setResultMarkedReviewed?: (
    args: import("@/lib/reviews/result-review").SetResultMarkedReviewedArgs,
  ) => Promise<{
    ok: boolean;
    result: import("@/lib/reviews/result-review").ResultReview | null;
  }>;
  listBridgeAttentionSnoozes?: (
    args?: import("@/lib/bridge/attention-snooze").ListBridgeAttentionSnoozesArgs,
  ) => Promise<{
    ok: boolean;
    snoozes: import("@/lib/bridge/attention-snooze").BridgeAttentionSnooze[];
  }>;
  snoozeBridgeAttention?: (
    args: import("@/lib/bridge/attention-snooze").SnoozeBridgeAttentionArgs,
  ) => Promise<{
    ok: boolean;
    snooze: import("@/lib/bridge/attention-snooze").BridgeAttentionSnooze | null;
  }>;
  clearBridgeAttentionSnoozes?: (
    args?: import("@/lib/bridge/attention-snooze").ClearBridgeAttentionSnoozesArgs,
  ) => Promise<{ ok: boolean; cleared: number }>;
  listNotifications?: (args?: {
    limit?: number;
    unreadOnly?: boolean;
  }) => Promise<{
    ok: boolean;
    notifications: AppNotification[];
  }>;
  createNotification?: (args: {
    notification: AppNotificationCreateInput;
  }) => Promise<{
    ok: boolean;
    inserted: boolean;
    notification: AppNotification | null;
  }>;
  markNotificationRead?: (args: {
    id: string;
    readAt?: string;
    resolvedAt?: string;
  }) => Promise<{
    ok: boolean;
    notification: AppNotification | null;
  }>;
  markAllNotificationsRead?: (args?: { readAt?: string }) => Promise<{
    ok: boolean;
    count: number;
  }>;
  pruneNotifications?: (args?: { now?: string }) => Promise<{
    ok: boolean;
    count: number;
  }>;
  deleteNotificationsForWorkspaces?: (args: {
    workspaceIds: string[];
  }) => Promise<{
    ok: boolean;
    count: number;
  }>;
  deleteOrphanedNotifications?: () => Promise<{
    ok: boolean;
    count: number;
    workspaceIds: string[];
  }>;
  clearNotificationHistory?: () => Promise<{
    ok: boolean;
    count: number;
  }>;
  hasUsageLimitResume?: (id: string) => Promise<boolean>;
  listTaskTurns?: (args: {
    workspaceId: string;
    taskId: string;
    limit?: number;
  }) => Promise<{
    ok: boolean;
    turns: Array<{
      id: string;
      workspaceId: string;
      taskId: string;
      providerId: ProviderId;
      createdAt: string;
      completedAt: string | null;
      terminalReceipt?: import("@/lib/providers/turn-terminal-receipt").TurnTerminalReceipt | null;
    }>;
  }>;
  listActiveWorkspaceTurns?: (args: {
    workspaceId: string;
    limit?: number;
  }) => Promise<{
    ok: boolean;
    turns: Array<{
      id: string;
      workspaceId: string;
      taskId: string;
      providerId: ProviderId;
      createdAt: string;
      completedAt: string | null;
      terminalReceipt?: import("@/lib/providers/turn-terminal-receipt").TurnTerminalReceipt | null;
    }>;
  }>;
  listLatestWorkspaceTurns?: (args: {
    workspaceId: string;
    limit?: number;
  }) => Promise<{
    ok: boolean;
    turns: Array<{
      id: string;
      workspaceId: string;
      taskId: string;
      providerId: ProviderId;
      createdAt: string;
      completedAt: string | null;
      terminalReceipt?: import("@/lib/providers/turn-terminal-receipt").TurnTerminalReceipt | null;
    }>;
  }>;
  /** Account-scoped completed usage and observed quotas in a bounded, timezone-aware period. */
  usageStatistics?: (
    args: import("@/lib/providers/usage-statistics").UsageStatisticsArgs,
  ) => Promise<import("@/lib/providers/usage-statistics").UsageStatisticsResponse>;
  /** Tokens and reported cost per workspace and calendar day, under the usage report's provider and account filters. */
  workspaceUsage?: (
    args: import("@/lib/providers/workspace-usage").WorkspaceUsageArgs,
  ) => Promise<import("@/lib/providers/workspace-usage").WorkspaceUsageResponse>;
  dailyUsage?: import("@/lib/usage/daily-limit").DailyUsageApi;
  /** Activity's turn picker: a task's turns, newest first. */
  listTaskTurnHistory?: (
    args: import("@/lib/providers/turn-history").ListTaskTurnHistoryArgs,
  ) => Promise<import("@/lib/providers/turn-history").TurnHistoryListResponse>;
  /** One earlier turn's digest, request and saved steps. */
  readTaskTurnRecord?: (
    args: import("@/lib/providers/turn-history").ReadTaskTurnRecordArgs,
  ) => Promise<import("@/lib/providers/turn-history").TurnRecordResponse>;
  recordTurnWatchdog?: (
    args: import("@/lib/providers/turn-history").RecordTurnWatchdogArgs,
  ) => Promise<boolean>;
  /** A task's handoff record; an empty record when none was saved. */
  readTaskHandoff?: (
    args: import("@/lib/task-context/handoff-record-ipc").ReadTaskHandoffArgs,
  ) => Promise<import("@/lib/task-context/handoff-record-ipc").ReadTaskHandoffResponse>;
  /** Save a handoff draft made from a revision; a newer stored revision answers a conflict. */
  saveTaskHandoff?: (
    args: import("@/lib/task-context/handoff-record-ipc").SaveTaskHandoffArgs,
  ) => Promise<import("@/lib/task-context/handoff-record-ipc").SaveTaskHandoffResponse>;
  /** Every registered repository's tasks matching a query, for the palette's All repositories scope. */
  searchTaskContent?: (
    args: import("@/lib/task-search/content-search").SearchTaskContentArgs,
  ) => Promise<import("@/lib/task-search/content-search").SearchTaskContentResponse>;
  searchTasks?: (
    args: import("@/lib/task-search/task-search-ipc").SearchTasksArgs,
  ) => Promise<import("@/lib/task-search/task-search-ipc").SearchTasksResponse>;
  /**
   * Tokens (input plus output, without cache reads) and cost reported on
   * turns run in Stave, per provider, since the given local day and month
   * starts. Providers that reported neither are absent; one that reported
   * tokens only has zero cost and zero cost turns.
   */
  summarizeTurnSpend?: (
    args: import("@/lib/providers/turn-spend").TurnSpendArgs,
  ) => Promise<import("@/lib/providers/turn-spend").TurnSpendResponse>;
  /**
   * Quit-time flush handshake, replacing the former blocking
   * `upsertWorkspaceSync`. Main asks via `onFlushRequested`; the renderer runs
   * its ordinary async snapshot write and then acknowledges.
   */
  onFlushRequested?: (
    listener: (args: { requestId: number }) => void,
  ) => () => void;
  notifyFlushComplete?: (args: {
    requestId: number;
    success: boolean;
  }) => Promise<{
    ok: boolean;
  }>;
}

interface AppMetricsResult {
  processes: Array<{
    pid: number;
    type: string;
    role: "main" | "host-renderer" | "lens-guest" | "gpu" | "utility" | "other";
    memory: {
      workingSetSizeKB: number;
      peakWorkingSetSizeKB: number;
    };
    cpu: {
      percentCPUUsage: number;
    };
  }>;
  mainProcess: {
    rss: number;
    /** Private (non-shared) footprint; excludes pages already released to the OS. */
    privateBytes: number | null;
    sharedBytes: number | null;
    heapSizeLimit: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
    arrayBuffers: number;
  };
  hostRendererMemory: {
    privateBytes: number;
    sharedBytes: number;
  } | null;
  hostRendererPid: number | null;
  hostService: {
    pid: number;
    memory: {
      rss: number;
      heapTotal: number;
      heapUsed: number;
      external: number;
      arrayBuffers: number;
    };
    terminalSessions: number;
    ptyPids: number[];
    childProcesses: Array<{
      pid: number;
      parentPid: number;
      rssBytes: number;
      kind: "provider" | "pty" | "language-server" | "other";
      owners?: Array<{ workspaceId: string; taskId?: string; taskTitle?: string; active: boolean }>;
    }>;
  } | null;
  lens: {
    sessions: number;
    visibleSessions: number;
    managedByMcpSessions: number;
    diagnosticsSessions: number;
    authPopups: number;
    consoleEntries: number;
    networkEntries: number;
    downloadEntries: number;
    cdpControllers: number;
    cdpClosingControllers: number;
    cdpInFlightCommands: number;
    cdpCloseDrainTimeouts: number;
    memoryBudgetKB?: number;
    resourceEvents?: Array<{ workspaceId: string; lensSessionId: string; kind: "released" | "reopened"; at: number }>;
    guests: Array<{
      workspaceId: string;
      lensSessionId: string;
      pid: number | null;
      visible: boolean;
      managedByMcp: boolean;
      url: string;
      sleeping?: boolean;
    keptActive?: boolean;
      protectionReasons?: string[];
    }>;
  };
  renderer: {
    currentlyUnresponsive: boolean;
    unresponsiveEvents: number;
    renderProcessGoneEvents: number;
    lastRenderProcessGoneReason?: string;
  };
  persistence: {
    pageSizeBytes: number;
    pageCount: number;
    freePages: number;
    usedBytes: number;
    fileBytes: number;
    autoVacuum: number;
  } | null;
  /** Device capacity; `null` when the platform cannot report it. */
  systemMemory: { totalKB: number; freeKB: number } | null;
  uptimeSeconds: number;
}

interface WindowStorageApi {
  getCleanupReport?: () => Promise<{
    ok: boolean;
    report:
      | import("../lib/storage-cleanup/storage-cleanup-policy").StorageCleanupReport
      | null;
    error?: string;
  }>;
  runCleanup?: (
    args: import("../lib/storage-cleanup/storage-cleanup-policy").StorageCleanupOptions,
  ) => Promise<{
    ok: boolean;
    result:
      | import("../lib/storage-cleanup/storage-cleanup-policy").StorageCleanupResult
      | null;
    error?: string;
  }>;
}

interface WindowMetricsApi {
  getAppMetrics?: () => Promise<AppMetricsResult>;
  getRendererMemory?: () => Promise<{
    heap: {
      totalHeapSize: number;
      totalHeapSizeExecutable: number;
      totalPhysicalSize: number;
      totalAvailableSize: number;
      usedHeapSize: number;
      heapSizeLimit: number;
      mallocedMemory: number;
      peakMallocedMemory: number;
      doesZapGarbage: boolean;
      externallyAllocatedSize: number;
    };
    process: { residentSet?: number; private: number; shared?: number };
    blink: { allocated: number; marked: number; total: number };
  }>;
}

interface LensNavigationState {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  faviconUrl?: string;
  loadError?: string | null;
}

interface LensNavigationEventPayload {
  workspaceId: string;
  lensSessionId?: string;
  state: LensNavigationState;
}

interface LensStateChangedPayload {
  workspaceId: string;
  lensSessionId: string;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  faviconUrl?: string;
}

interface LensSessionDescriptor {
  workspaceId: string;
  lensSessionId: string;
  url: string;
  title: string;
  isLoading: boolean;
  managedByMcp: boolean;
  sessionScope: LensSessionScope;
}

interface LensSecurityConfig {
  allowedHosts: string[];
  blockedHosts: string[];
  developerModeCdp: boolean;
  cdpLocalHostExemption: boolean;
  cdpApprovedHosts: string[];
  siteToolsEnabled?: boolean;
}

interface LensCdpApprovalRequestPayload {
  workspaceId: string;
  /** Originating lens session; absent means the default session ("default"). */
  lensSessionId?: string;
  requestId: string;
  url: string;
  host: string;
  reason: string;
  kind?: "download";
  /** Epoch milliseconds when main will stop accepting this response. */
  expiresAt?: number;
}

interface LensCdpApprovalResponse {
  requestId: string;
  approved: boolean;
  remember?: boolean;
}

type LensSessionScope = "project" | "workspace";

interface LensSessionProfileArgs {
  workspaceId: string;
  sessionScope?: LensSessionScope;
  repositoryKey?: string | null;
}

type LensDownloadState =
  "awaiting-approval" | "progressing" | "completed" | "cancelled" | "interrupted" | "denied";

interface LensDownloadEntry {
  id: string;
  url: string;
  filename: string;
  savePath: string;
  mimeType?: string;
  totalBytes?: number;
  receivedBytes?: number;
  state: LensDownloadState;
  startedAt: string;
  completedAt?: string;
}

interface LensDownloadEventPayload {
  workspaceId: string;
  lensSessionId?: string;
  entry: LensDownloadEntry;
}

interface LensRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LensStyleEdit {
  property: string;
  before: string;
  after: string;
}

type LensFeedbackIntent = "fix" | "change" | "question" | "approve";
type LensFeedbackPriority = "low" | "medium" | "high";
type LensPageEvidenceTrust = "untrusted-page-evidence";

interface LensPageIdentity {
  url: string;
  title: string;
  viewport: {
    width: number;
    height: number;
    devicePixelRatio: number;
  };
  scroll: { x: number; y: number };
  documentId: string;
}

interface LensElementContextHint {
  selector?: string;
  tagName: string;
  elementId?: string;
  accessibleName?: string;
  role?: string;
  text?: string;
}

interface LensNearbyElementHint extends LensElementContextHint {
  relation: "parent" | "previous" | "next" | "child" | "within";
}

interface LensAnnotationAnchor {
  selector?: string;
  bounds: LensRect;
  element?: {
    tagName: string;
    id?: string;
    classList: string[];
  };
  accessibleName?: string;
  role?: string;
  attributes: Record<string, string>;
  ancestors: LensElementContextHint[];
  nearby: LensNearbyElementHint[];
  computedStyles: Record<string, string>;
  outerHTML?: string;
  textContent?: string;
  debugSource?: {
    fileName: string;
    lineNumber: number;
    columnNumber?: number;
  };
  componentNameChain?: string[];
}

interface LensVisualReviewEnvelope {
  version: 1;
  page: LensPageIdentity;
  anchor: LensAnnotationAnchor;
  evidence: {
    screenshot: {
      kind: "clipped";
      bounds: LensRect;
    };
    styleEdits: LensStyleEdit[];
  };
  feedback: {
    comment: string;
    intent: LensFeedbackIntent;
    priority: LensFeedbackPriority;
  };
  trust: LensPageEvidenceTrust;
}

interface LensAnnotation {
  id: string;
  kind: "element" | "area";
  pin: number;
  rect: LensRect;
  comment: string;
  createdAt: string;
  selector?: string;
  tagName?: string;
  elementId?: string;
  classList?: string[];
  computedStyles?: Record<string, string>;
  outerHTML?: string;
  textContent?: string;
  debugSource?: {
    fileName: string;
    lineNumber: number;
    columnNumber?: number;
  };
  componentNameChain?: string[];
  styleEdits?: LensStyleEdit[];
  review: LensVisualReviewEnvelope;
}

type LensAnnotationEventType = import("@/lib/lens/lens.types").LensAnnotationEventType;

interface LensAnnotationEventPayload {
  workspaceId: string;
  lensSessionId?: string;
  documentId?: string;
  type: LensAnnotationEventType;
  annotation?: LensAnnotation;
  annotations?: LensAnnotation[];
}

interface LensElementPickerResult {
  selector: string;
  tagName: string;
  id: string;
  classList: string[];
  boundingBox: { x: number; y: number; width: number; height: number };
  computedStyles: Record<string, string>;
  outerHTML: string;
  textContent: string;
  debugSource?: {
    fileName: string;
    lineNumber: number;
    columnNumber?: number;
  };
  componentNameChain?: string[];
  page: LensPageIdentity;
  anchor: LensAnnotationAnchor;
  trust: LensPageEvidenceTrust;
}

interface WindowSecretsApi {
  list?: () => Promise<{
    ok: boolean;
    secrets: SecretMetadata[];
    message?: string;
  }>;
  upsert?: (args: SecretUpsertInput) => Promise<{
    ok: boolean;
    secret?: SecretMetadata;
    message?: string;
  }>;
  delete?: (args: { id: string }) => Promise<{ ok: boolean; message?: string }>;
  reveal?: (args: {
    id: string;
  }) => Promise<{ ok: boolean; value?: string; message?: string }>;
}

interface WindowLensApi extends LensReviewApi {
  getHostZoomFactor?: () => number;
  /** `viewport`: the page's measured size once it laid out at the requested size. */
  setViewportSize?: (args: LensViewportArgs) => Promise<{ ok: boolean; viewport?: LensViewport }>;
  subscribeFindShortcut?: (listener: (payload: LensFindShortcutPayload) => void) => () => void;
  subscribeGuestViewport?: (listener: (payload: LensGuestViewportRequest) => void) => () => void;
  reportGuestViewport?: (payload: LensGuestViewportResult) => void;
  listCredentials?: () => Promise<{
    ok: boolean;
    credentials: LensCredentialMetadata[];
    message?: string;
  }>;
  upsertCredential?: (args: LensCredentialUpsertInput) => Promise<{
    ok: boolean;
    credential?: LensCredentialMetadata;
    message?: string;
  }>;
  deleteCredential?: (args: {
    id: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  setSecurityConfig?: (args: LensSecurityConfig) => Promise<{
    ok: boolean;
    config?: LensSecurityConfig;
    message?: string;
  }>;
  respondCdpApproval?: (
    args: LensCdpApprovalResponse,
  ) => Promise<{ ok: boolean; message?: string }>;
  /**
   * Open or adopt a Lens session. Live by the time it resolves: main asks this
   * window for the guest page and waits for the bind before answering.
   */
  openSession?: (
    args: LensSessionProfileArgs & { lensSessionId: string; url?: string },
  ) => Promise<{
    ok: boolean;
    /** True when this call is what brought the session into existence. */
    created?: boolean;
    session?: LensSessionDescriptor;
    message?: string;
  }>;
  /** Hand main the WebContents id of a `<webview>` this window just mounted. */
  bindGuest?: (
    args: LensSessionProfileArgs & {
      lensSessionId: string;
      guestWebContentsId: number;
      managedByMcp?: boolean;
    },
  ) => Promise<{ ok: boolean; created?: boolean; message?: string }>;
  closeSession?: (args: {
    workspaceId: string;
    lensSessionId: string;
  }) => Promise<{ ok: boolean; closed?: boolean }>;
  listSessions?: (args: { workspaceId?: string }) => Promise<{
    ok: boolean;
    sessions?: LensSessionDescriptor[];
  }>;
  setSleeping?: (args: { workspaceId: string; lensSessionId: string; sleeping: boolean }) => Promise<{ ok: boolean; message?: string }>;
  setKeepActive?: (args: { workspaceId: string; lensSessionId: string; keepActive: boolean }) => Promise<{ ok: boolean; message?: string }>;
  releaseWorkspaceGuests?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    released: number;
    message?: string;
  }>;
  clearSessionData?: (args: LensSessionProfileArgs) => Promise<{
    ok: boolean;
    sessionScope?: LensSessionScope;
    message?: string;
  }>;
  /**
   * Report whether a panel is showing this session's page.
   *
   * A report, not a command — the element is already shown or hidden. Main uses
   * it to decide which tab an agent call with no explicit session id targets.
   */
  setPresented?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    presented: boolean;
  }) => Promise<{ ok: boolean }>;
  subscribeCapturePaint?: (listener: (payload: LensCapturePaintRequest) => void) => () => void;
  reportCapturePaint?: (payload: LensCapturePaintResult) => void;
  reportGuestFocus?: (payload: LensGuestFocusResultPayload) => void;
  reportGuestFocusRestore?: (
    payload: LensGuestFocusRestoreResultPayload,
  ) => void;
  reportGuestMountFailure?: (payload: {
    workspaceId: string;
    lensSessionId: string;
    message?: string;
  }) => void;
  navigate?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    url: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  goBack?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean }>;
  goForward?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean }>;
  stop?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  openDevTools?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  reload?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean }>;
  getState?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{
    ok: boolean;
    state?: LensNavigationState;
    annotationModeActive?: boolean;
    boxInspectModeActive?: boolean;
    message?: string;
  }>;
  screenshot?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    options?: {
      fullPage?: boolean;
      clip?: { x: number; y: number; width: number; height: number };
      documentId?: string;
    };
  }) => Promise<{
    ok: boolean;
    dataUrl?: string;
    redactions?: number;
    documentId?: string;
    message?: string;
  }>;
  saveScreenshot?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    options?: {
      fullPage?: boolean;
      clip?: { x: number; y: number; width: number; height: number };
    };
  }) => Promise<{
    ok: boolean;
    path?: string;
    entry?: LensDownloadEntry;
    message?: string;
  }>;
  downloadUrl?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    url: string;
    filename?: string;
  }) => Promise<{ ok: boolean; entry?: LensDownloadEntry; message?: string }>;
  downloadPageAssets?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{
    ok: boolean;
    assetUrls?: string[];
    entries?: LensDownloadEntry[];
    errors?: Array<{ url: string; message: string }>;
    message?: string;
  }>;
  listDownloads?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{
    ok: boolean;
    entries?: LensDownloadEntry[];
    message?: string;
  }>;
  getDom?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    selector?: string;
  }) => Promise<{ ok: boolean; html?: string; message?: string }>;
  evaluate?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    expression: string;
  }) => Promise<{ ok: boolean; result?: unknown; message?: string }>;
  getConsoleLog?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    limit?: number;
  }) => Promise<{
    ok: boolean;
    entries?: LensConsoleEntry[];
    message?: string;
  }>;
  clearConsoleLog?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  getConsoleEntryDetail?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    entryId: string;
  }) => Promise<{
    ok: boolean;
    detail?: BrowserConsoleEntryDetail;
    message?: string;
  }>;
  getConsoleObjectProperties?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    entryId: string;
    objectHandle: string;
    limit?: number;
  }) => Promise<{
    ok: boolean;
    properties?: BrowserConsoleObjectProperties;
    message?: string;
  }>;
  getNetworkLog?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    limit?: number;
  }) => Promise<{
    ok: boolean;
    entries?: LensNetworkEntry[];
    message?: string;
  }>;
  clearNetworkLog?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  getNetworkEntryDetail?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    entryId: string;
  }) => Promise<{
    ok: boolean;
    detail?: BrowserNetworkEntryDetail;
    message?: string;
  }>;
  getNetworkBody?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    entryId: string;
    kind: "request" | "response";
  }) => Promise<{
    ok: boolean;
    body?: BrowserNetworkBody;
    message?: string;
  }>;
  getDiagnosticsCaptureState?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{
    ok: boolean;
    state?: LensDiagnosticsCaptureState;
    message?: string;
  }>;
  setDiagnosticsCapture?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    enabled: boolean;
  }) => Promise<{
    ok: boolean;
    state?: LensDiagnosticsCaptureState;
    message?: string;
  }>;
  startElementPicker?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    options?: { extractDebugSource?: boolean };
  }) => Promise<{
    ok: boolean;
    result?: LensElementPickerResult;
    message?: string;
  }>;
  startAnnotationMode?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    options?: { extractDebugSource?: boolean; pinFloor?: number };
  }) => Promise<{ ok: boolean; message?: string }>;
  stopAnnotationMode?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  startBoxInspect?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  stopBoxInspect?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  getAnnotations?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{
    ok: boolean;
    annotations?: LensAnnotation[];
    message?: string;
  }>;
  removeAnnotation?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    annotationId: string;
    documentId: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  clearAnnotations?: (args: {
    workspaceId: string;
    lensSessionId?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  setElementStyle?: (args: {
    workspaceId: string;
    lensSessionId?: string;
    annotationId: string;
    selector: string;
    patch: Record<string, string>;
    documentId: string;
  }) => Promise<{ ok: boolean; edits?: LensStyleEdit[]; message?: string }>;
  subscribeNavigationEvents?: (
    listener: (payload: LensNavigationEventPayload) => void,
  ) => () => void;
  subscribeStateChangedEvents?: (
    listener: (payload: LensStateChangedPayload) => void,
  ) => () => void;
  subscribeSessionClosed?: (
    listener: (payload: LensSessionClosedPayload) => void,
  ) => () => void;
  subscribeGuestRequests?: (
    listener: (payload: LensGuestRequiredPayload) => void,
  ) => () => void;
  subscribeGuestFocusRequests?: (
    listener: (payload: LensGuestFocusRequestPayload) => void,
  ) => () => void;
  subscribeGuestFocusRestoreRequests?: (
    listener: (payload: LensGuestFocusRestoreRequestPayload) => void,
  ) => () => void;
  subscribePresentationRequests?: (
    listener: (payload: LensSessionPresentationRequestPayload) => void,
  ) => () => void;
  subscribeCdpApprovalRequests?: (
    listener: (payload: LensCdpApprovalRequestPayload) => void,
  ) => () => void;
  subscribeDownloadEvents?: (
    listener: (payload: LensDownloadEventPayload) => void,
  ) => () => void;
  subscribeAnnotationEvents?: (
    listener: (payload: LensAnnotationEventPayload) => void,
  ) => () => void;
  subscribeVisualCommentShortcutEvents?: (
    listener: (payload: {
      workspaceId: string;
      lensSessionId?: string;
      key: string;
      code?: string;
      shiftKey?: boolean;
      altKey?: boolean;
      ctrlKey?: boolean;
      metaKey?: boolean;
      isComposing?: boolean;
    }) => void,
  ) => () => void;
  subscribeConsoleEvents?: (
    listener: (payload: LensConsoleEventPayload) => void,
  ) => () => void;
  subscribeNetworkEvents?: (
    listener: (payload: LensNetworkEventPayload) => void,
  ) => () => void;
}

interface WindowInlineCompletionApi {
  request?: (args: {
    prefix: string;
    suffix: string;
    filePath: string;
    language: string;
    maxTokens?: number;
    systemPromptOverride?: string;
    model?: string;
  }) => Promise<{ ok: boolean; text: string; error?: string }>;
  abort?: () => Promise<{ ok: boolean }>;
  available?: () => Promise<{ ok: boolean; available: boolean }>;
}

interface WindowApi {
  sharedMcp?: SharedMcpApi;
  workspaceCleanup?: import("@/lib/workspace-cleanup-contract").WorkspaceCleanupApi;
  workspaceExecution?: {
    status: () => Promise<import("@/lib/performance/workspace-execution").WorkspaceExecutionState[]>;
    update: (args: import("@/lib/performance/workspace-execution").WorkspaceExecutionArgs) => Promise<import("@/lib/performance/workspace-execution").WorkspaceExecutionResult>;
  };
  platform?: NodeJS.Platform;
  runs?: WindowRunsApi;
  turnSnapshots?: TurnSnapshotsApi;
  provider?: WindowProviderApi;
  providerAccounts?: ProviderAccountsBridgeApi;
  /** App-level API connections shared by Claude Code and Codex. */
  apiConnections?: ApiConnectionsBridgeApi;
  persistence?: WindowPersistenceApi;
  fs?: WindowFsApi;
  skills?: WindowSkillsApi;
  localMcp?: WindowLocalMcpApi;
  craneConnector?: WindowCraneConnectorApi;
  trackerIssues?: WindowTrackerIssuesApi;
  /** Claude Code and Codex sessions running outside Stave; read only while a window subscribes. */
  externalSessions?: import("@/lib/external-sessions/external-sessions-bridge").ExternalSessionsApi;
  repositoryMemory?: WindowRepositoryMemoryApi;
  jiraConnector?: WindowJiraConnectorApi;
  taskControl?: WindowTaskControlApi;
  automations?: WindowAutomationsApi;
  agentRuns?: AgentRunsBridgeApi;
  wakeUps?: WakeUpsBridgeApi;
  /**
   * Desktop-owned durable conversation and local responsibility admission.
   * `answer` (`tars:answer`) answers a decision card option; controls it
   * applies take `act`'s host path. `dismissDecision` (`tars:dismiss-decision`)
   * closes a waiting decision card without an option; nothing applies. `publish` (`tars:publish`) confirms a
   * publish card and `previewPublish` (`tars:publish-preview`) reads what it
   * shows; the host commits, pushes and opens a draft pull request only on
   * that confirmation. `reprioritize` (`tars:reprioritize`) moves queued work
   * in the queue on a `reprioritize` decision's host rules. `getBrief`
   * (`tars:get-brief`) reads one responsibility's saved message and Tars's
   * instruction, which the snapshot leaves out. `getAttachmentImage`
   * (`tars:get-attachment-image`) reads one image a saved message carries for
   * its preview; the conversation itself carries attachment summaries only,
   * and a file's content is never read back. `getDraft` / `saveDraft`
   * (`tars:get-draft` / `tars:save-draft`) keep the composer draft across
   * views and restarts. `clear` / `undoClear` (`tars:clear` /
   * `tars:undo-clear`) hide and restore the conversation view, the tray's
   * Done cards or its outputs, and `configureView` (`tars:configure-view`)
   * saves how long ended work stays in the tray; nothing is deleted. A clear
   * with the `work` scope resolves after the host cancels Tars's unfinished
   * work through `tars.act` (kept work is named in its record); undoing it
   * shows the cards again but never restarts cancelled work.
   * `undoAction` (`tars:undo-action`) restores only host-snapshotted reversible
   * records, rejecting changed work or queue membership. It never resumes a run.
   * `getAway` / `saveAway` (`tars:get-away` / `tars:save-away`) keep when
   * the user last saw the conversation and the "while you were away" summary
   * on screen (`TarsAwayState`); saving is idempotent and never announced.
   * `getUsage` (`tars:get-usage`) reads what Tars's work spent in a period
   * from saved turn rows; it changes nothing.
   * `batch` (`tars:batch`) previews, confirms, declines or restores one bulk
   * control or cleanup, and `batches` (`tars:batches`) reads the saved
   * records with their per-item outcomes.
   * `suggest` (`tars:suggest`) generates read-only requests with saved Tars model settings.
   * `onChanged` pushes `tars:changed`
   * (`{ scope: "snapshot" | "conversation" }`).
   */
  tars?: TarsBridgeApi;
  agents?: AgentsBridgeApi;
  lsp?: WindowLspApi;
  eslint?: WindowEslintApi;
  diagnostics?: WindowDiagnosticsApi;
  terminal?: WindowTerminalApi;
  notifications?: {
    subscribeNativeResolved?: (listener: (payload: NativeNotificationResolved) => void) => () => void;
    setActionsEnabled?: (args: { enabled: boolean }) => Promise<{ ok: boolean }>;
    showNative?: (args: {
      notificationId: string;
      title: string;
      body: string;
      suppress?: boolean;
    }) => Promise<{ ok: boolean; suppressed?: boolean }>;
    setBadge?: (args: { count: number }) => Promise<{ ok: boolean }>;
    subscribeNativeClick?: (
      listener: (payload: { notificationId: string }) => void,
    ) => () => void;
  };
  tooling?: WindowToolingApi;
  scripts?: WindowScriptsApi;
  sourceControl?: WindowSourceControlApi;
  metrics?: WindowMetricsApi;
  storage?: WindowStorageApi;
  inlineCompletion?: WindowInlineCompletionApi;
  lens?: WindowLensApi;
  secrets?: WindowSecretsApi;
  secretRequests?: SecretRequestsBridgeApi;
  window?: {
    minimize?: () => Promise<void>;
    toggleMaximize?: () => Promise<{ isMaximized: boolean }>;
    close?: () => Promise<void>;
    confirmAppQuit?: () => Promise<{ ok: boolean }>;
    cancelAppQuit?: () => Promise<{ ok: boolean }>;
    isMaximized?: () => Promise<{ isMaximized: boolean }>;
    subscribeFullScreenChanges?: (listener: (fullScreen: boolean) => void) => () => void;
    /** Push the display language so native menus and dialogs follow it. */
    setLocale?: (args: {
      locale: AppLocale;
    }) => Promise<{ ok: boolean; locale?: AppLocale }>;
    getGpuStatus?: () => Promise<{
      hardwareAccelerationEnabled: boolean;
      featureStatus: Record<string, string>;
    }>;
    subscribeZoomChanges?: (
      listener: (payload: { factor: number; percent: number }) => void,
    ) => () => void;
    subscribeCloseShortcut?: (listener: () => void) => () => void;
    subscribeAppQuitRequested?: (listener: () => void) => () => void;
  };
  /** Third-party MCP App views captured from tool calls; see `src/lib/mcp-app`. */
  mcpApp?: McpAppBridgeApi;
  /** Pages agents publish with `stave_render_html`; see `src/lib/inline-render`. */
  inlineRender?: {
    describe: (args: { renderId: string }) => Promise<
      | { ok: true; exists: true; title: string; height: number }
      | { ok: true; exists: false }
      | { ok: false; error: string }
    >;
    readSource: (args: { renderId: string }) => Promise<
      { ok: true; html: string; title: string } | { ok: false; error: string }
    >;
    saveAs: (args: { renderId: string }) => Promise<
      | { ok: true; filePath: string }
      | { ok: false; canceled: true }
      | { ok: false; error: string }
    >;
    /**
     * Stores the state a page reported for the agent
     * (`window.stave.updateModelContext`); `context: null` clears it. Main
     * binds it to the page's own task. Optional: older builds lack it.
     */
    setModelContext?: (args: {
      renderId: string;
      context: { text: string | null; structured: unknown } | null;
    }) => Promise<{ ok: true } | { ok: false; error: string }>;
    readModelContext?: (args: { renderId: string }) => Promise<
      | { ok: true; entry: InlineRenderModelContextEntryPayload | null }
      | { ok: false; error: string }
    >;
    /** Every page context a task's pages reported, for the task's next turn. */
    listTaskModelContexts?: (args: { workspaceId: string | null; taskId: string }) => Promise<
      | { ok: true; entries: InlineRenderModelContextEntryPayload[] }
      | { ok: false; error: string }
    >;
    /**
     * Tells main the user's network setting and current theme, which
     * `stave_preview_html` renders with. Sent at startup and on every change.
     */
    setPreviewContext?: (args: {
      networkPolicy: "open" | "cdn" | "blocked";
      theme: { appearance: "light" | "dark"; variables: Record<string, string> } | null;
    }) => Promise<{ ok: true } | { ok: false; error: string }>;
  };
  /** Images Stave's tools returned; see `src/lib/tool-images`. */
  toolImages?: {
    read: (args: { imageId: string }) => Promise<
      { ok: true; dataUrl: string } | { ok: false; error: string }
    >;
  };
  shell?: {
    openExternal?: (args: {
      url: string;
    }) => Promise<{ ok: boolean; stderr?: string }>;
    showInFinder?: (args: {
      path: string;
    }) => Promise<{ ok: boolean; stderr?: string }>;
    openInVSCode?: (args: {
      path: string;
    }) => Promise<{ ok: boolean; stderr?: string }>;
    openInTerminal?: (args: {
      path: string;
    }) => Promise<{ ok: boolean; stderr?: string }>;
    openInGhostty?: (args: {
      path: string;
    }) => Promise<{ ok: boolean; stderr?: string }>;
  };
}

declare global {
  interface Window {
    api?: WindowApi;
  }
}

export {};
