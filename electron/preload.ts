import { SHARED_MCP_IPC, type SharedMcpAction } from "../src/lib/providers/shared-mcp";
import type { PrPublishSource, ScmCommitArgs, ScmStatusArgs } from "../src/lib/scm-pr-source";
import type { TaskMessagePageQuery } from "../src/lib/db/task-message-page";
import type { FilesystemSearchRequest, FilesystemSearchResponse, FilesystemSearchScope } from "../src/lib/fs/content-search";
import type { BackgroundTaskRequest, BackgroundTaskResponse } from "../src/lib/providers/background-tasks";
import { ListTaskReadStatesArgsSchema, SetTaskReadStatesArgsSchema, SetTaskReadStatesResponseSchema, TaskReadStatesResponseSchema, type ListTaskReadStatesArgs, type SetTaskReadStatesArgs } from "../src/lib/task-read-state";
import { GetPrStackArgsSchema, GetPrStackResultSchema, RetargetPrStackArgsSchema, RetargetPrStackResultSchema, type GetPrStackArgs, type RetargetPrStackArgs } from "../src/lib/pull-request-stack";
import type { GitHubPrActivityRequest } from "../src/lib/github-pr-activity";
import type { GitHubPrManageRequest } from "../src/lib/github-pr-manage";
import type { ProviderLiveTurnsResult } from "../src/lib/providers/live-turns";
import { NativeNotificationResolvedSchema, type NativeNotificationResolved } from "../src/lib/notifications/native-notification-contract";
import { TruncateTaskMessagesAfterArgsSchema, TruncateTaskMessagesResultSchema } from "../src/lib/task-context/conversation-truncation";
import { TurnSnapshotOwnerSchema, TurnSnapshotRestoreSchema, TurnSnapshotListSchema, TurnSnapshotResultSchema, type TurnSnapshotOwner, type TurnSnapshotRestore } from "../src/lib/turn-snapshots";
import { BridgeArchiveArgsSchema, BridgeArchiveResultSchema, type BridgeArchiveArgs } from "../src/lib/bridge/host-control";
import { BridgeStopPreviewArgsSchema, BridgeStopPreviewResultSchema, type BridgeStopPreviewArgs } from "../src/lib/bridge/host-control";
import { BridgeTaskControlArgsSchema, BridgeTaskControlResultSchema, BridgeStopChildrenResultSchema, type BridgeTaskControlArgs } from "../src/lib/bridge/host-control";
import { contentSearchPreload } from "./persistence/content-search-preload";
import { TarsBatchInputSchema, TarsBatchRecordSchema, TarsBatchRecordsSchema } from "../src/lib/tars/batch";
import { SubAgentWorktreeRemoveArgsSchema, SubAgentWorktreeRemoveResultSchema, WorkspaceCleanupRowSchema, WorkspaceCleanupListArgsSchema, WorkspaceCleanupRequestIdSchema, WorkspaceCleanupActArgsSchema, WorkspaceCleanupPolicySchema, WorkspaceCleanupListResultSchema, WorkspaceCleanupResultSchema, WorkspaceCleanupRunResultSchema, WorkspaceCleanupChangedSchema, WorkspaceCleanupTrashArgsSchema, WorkspaceCleanupTrashResultSchema, WorkspaceDiskUsageArgsSchema, WorkspaceDiskUsageReportSchema, WorkspaceTidyArgsSchema, WorkspaceTidyReportSchema, WorkspaceAutomaticTidyArgsSchema, WorkspaceAutomaticTidyResultSchema, type WorkspaceCleanupTrashArgs } from "../src/lib/workspace-cleanup-contract";
import { TarsUndoActionInputSchema } from "../src/lib/tars/action-undo";
import { TarsUndoActionResultSchema } from "../src/lib/tars/conversation";
import { BrowseConnectionStatusSchema } from "../src/lib/browse-status";
import type { McpAppViewDescribeResponse, McpAppViewRequestArgs, McpAppViewRequestResponse } from "../src/lib/mcp-app/mcp-app-bridge";
import type { ScmReviewDiffArgs, ScmReviewFileDiffArgs } from "../src/lib/review/review-diff-contract";
import type { ApprovalRuleDecider } from "../src/lib/approvals/approval-resolution";
import { usageStatisticsPreload } from "./persistence/usage-statistics-preload";
import { createExternalSessionsBridge } from "../src/lib/external-sessions/external-sessions-bridge";
import { createWorkspaceScratchBridge } from "../src/lib/workspace-scratch-bridge";
import { turnHistoryPreload } from "./persistence/turn-history-preload";
import { taskHandoffPreload } from "./persistence/task-handoff-preload";
import { taskSearchPreload } from "./persistence/task-search-preload";
import {
  SIDE_QUESTION_IPC,
  type AskSideQuestionArgs,
  type AskSideQuestionResponse,
} from "../src/lib/side-chat/side-chat-ipc";
import { AGENT_IPC, type AgentsBridgeApi } from "../src/lib/agents/api";
import { lensReviewApi } from "./lens-review-preload";
import { providerAccountsApi } from "./provider-accounts/preload";
import { apiConnectionsApi } from "./provider-accounts/api-connections-preload";
import type { AgentHistoryRequest, AgentHistoryResponse } from "../src/lib/providers/agent-history";
import type { WorkspaceExecutionArgs, WorkspaceExecutionResult, WorkspaceExecutionState } from "../src/lib/performance/workspace-execution";
import type { PromptEnhancementContext } from "../src/lib/providers/prompt-enhancement-context";
import type { RepositoryMemoryControlsApi } from "../src/lib/repository-memory-settings";
import type { LensFindShortcutPayload } from "../src/lib/lens/lens-find-shortcut";
import type {
  LensGuestViewportRequest,
  LensGuestViewportResult,
  LensViewport,
  LensViewportArgs,
} from "../src/lib/lens/lens-viewport";
import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron";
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
} from "../src/lib/providers/provider.types";
import type {
  RouteClassification,
  RouteClassificationRequest,
  UtilityInferenceContext,
  UtilityInferenceMetadata,
} from "../src/lib/providers/utility-inference";
import type {
  McpServerConfigListRequest,
  McpServerConfigListResponse,
  McpServerConfigMutationApplyRequest,
  McpServerConfigMutationPreviewResponse,
  McpServerConfigMutationRequest,
  McpServerConfigMutationResponse,
} from "../src/lib/providers/mcp-config.types";
import type {
  ConnectedToolId,
  ConnectedToolStatusResponse,
} from "../src/lib/providers/connected-tool-status";
import type {
  StaveLocalMcpRequestLog,
  StaveLocalMcpRequestLogPage,
  StaveLocalMcpRequestLogQuery,
  StaveLocalMcpStatus,
} from "../src/lib/local-mcp";
import type { LocalMcpTaskTurnUpdate } from "../src/lib/local-mcp/task-turn-update";
import { parseLocalMcpWorkspaceChange, type LocalMcpWorkspaceChange } from "../src/lib/local-mcp/workspace-change";
import type { PrCheckLogExcerpt, PrContextIndex } from "../src/lib/pr-context";
import type {
  GitHubPrInboxKind,
  GitHubPrInboxResult,
  GitHubPrReviewDetailResult,
  GitHubPrReviewEvent,
  GitHubPrReviewSubmitResult,
} from "../src/lib/github-pr-review";
import type {
  CraneConnectorConfigInput,
  CraneConnectorPairInput,
  CraneConnectorPublicStatus,
  CraneDispatchApprovalRequest,
  CraneDispatchApprovalResponse,
  CraneDispatchJobUpdate,
} from "../src/lib/crane-connector/types";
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
} from "../src/lib/tracker-issues/types";
import type { TrackerIssuesSettings } from "../src/lib/tracker-issues/settings";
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
} from "../src/lib/repository-memory";
import type {
  JiraConnectorPublicStatus,
  JiraConnectorSetCredentialArgs,
  JiraConnectorSettings,
} from "../src/lib/jira-connector/types";
import type { WorkspaceInformationState } from "../src/lib/workspace-information";
import type {
  AutomationInformationResourceCreateInput,
  AutomationRun,
  AutomationSnapshot,
  AutomationSpec,
  AutomationUpsertInput,
} from "../src/lib/automations";
import type { WorkspaceInformationReferenceOption } from "../src/lib/workspace-information-references";
import { TARS_IPC, CreateTarsResponsibilityInputSchema, TarsChangedEventSchema, TarsSnapshotSchema, UpdateTarsIdentityInputSchema,
  type TarsBridgeApi, type TarsChangedEvent } from "../src/lib/tars/types";
import { TarsConversationSettingsSchema, TarsMessageInputSchema, GetTarsConversationInputSchema, CancelTarsMessageInputSchema,
  TarsMessageViewSchema, TarsConversationSchema, TarsActInputSchema, TarsActResultSchema, TarsAnswerInputSchema,
  TarsAnswerResultSchema, TarsReprioritizeInputSchema, TarsDismissInputSchema } from "../src/lib/tars/conversation";
import { TarsPublishInputSchema, TarsPublishPreviewInputSchema, TarsPublishPreviewSchema, TarsPublishResultSchema } from "../src/lib/tars/publication";
import { TarsBriefInputSchema, TarsBriefSchema } from "../src/lib/tars/brief";
import { TarsAttachmentFileSchema, TarsAttachmentInputSchema, TarsAttachmentImageSchema } from "../src/lib/tars/attachment-image";
import { TarsUsageInputSchema, TarsUsageReportSchema } from "../src/lib/tars/usage";
import { SaveTarsComposerDraftInputSchema, TarsComposerDraftSchema } from "../src/lib/tars/composer-draft";
import { TarsClearInputSchema, TarsClearRecordSchema, TarsUndoClearInputSchema, TarsViewSettingsSchema } from "../src/lib/tars/clearing";
import { TarsAwayStateSchema } from "../src/lib/tars/away-state";
import { TarsSuggestInputSchema, TarsSuggestResultSchema } from "../src/lib/tars/suggestion-generation";
import { TarsProfileScopeSchema, type TarsProfileScope } from "../src/lib/tars/profile-id";
import { CreateTarsProfileInputSchema, ListTarsProfilesInputSchema, ReorderTarsProfilesInputSchema, TARS_PROFILE_IPC, TarsProfileListSchema,
  TarsProfileRefSchema, TarsProfileResultSchema, UpdateTarsProfileInputSchema } from "../src/lib/tars/profiles";
import {
  AGENT_RUN_IPC,
  type AgentRunChangedEvent,
  type AgentRunsBridgeApi,
} from "../src/lib/agent-runs/api";
import {
  WAKE_UP_IPC,
  type WakeUpChangedEvent,
  type WakeUpsBridgeApi,
} from "../src/lib/supervision/wake-up-bridge";
import type {
  AppNotification,
  AppNotificationCreateInput,
} from "../src/lib/notifications/notification.types";
import type {
  PrePrReviewFinding,
  PrePrReviewProviderId,
} from "../src/lib/source-control-review";
import type { SkillCatalogResponse } from "../src/lib/skills/types";
import type {
  AppUpdateInstallResult,
  AppUpdateStatusSnapshot,
} from "../src/lib/app-update";
import type {
  SyncOriginMainResult,
  ToolingStatusRequest,
  ToolingStatusSnapshot,
} from "../src/lib/tooling-status";
import type {
  CliSessionCreateSessionArgs,
  TerminalCreateSessionArgs,
  TerminalSessionOutputPayload,
} from "../src/lib/terminal/types";
import type {
  ScriptKind,
  ScriptTrigger,
  ResolvedWorkspaceScriptsConfig,
  WorkspaceScriptEventEnvelope,
  WorkspaceScriptHookRunSummary,
  WorkspaceScriptStatusEntry,
} from "../src/lib/workspace-scripts/types";
import type {
  BrowserConsoleEntry,
  BrowserConsoleEntryDetail,
  BrowserConsoleEventPayload,
  BrowserConsoleObjectProperties,
  BrowserNetworkBody,
  BrowserNetworkEntry,
  BrowserNetworkEntryDetail,
  BrowserNetworkEventPayload,
  ElementPickerResult,
  LensAnnotation,
  LensAnnotationEventPayload,
  LensCdpApprovalRequestPayload,
  LensCdpApprovalResponse,
  LensDownloadEntry,
  LensDownloadEventPayload,
  LensCapturePaintRequest,
  LensCapturePaintResult,
  LensGuestFocusRequestPayload,
  LensGuestFocusRestoreRequestPayload,
  LensGuestFocusRestoreResultPayload,
  LensGuestFocusResultPayload,
  LensGuestRequiredPayload,
  BrowserNavigationEventPayload,
  LensSecurityConfig,
  LensDiagnosticsCaptureState,
  LensSessionDescriptor,
  LensSessionClosedPayload,
  LensSessionPresentationRequestPayload,
  LensSessionProfileArgs,
  LensStateChangedPayload,
  LensStyleEdit,
} from "../src/lib/lens/lens.types";
import { selectPendingLensPresentationRequest } from "../src/lib/lens/lens-agent-presentation";
import type {
  LensCredentialMetadata,
  LensCredentialUpsertInput,
} from "../src/lib/lens/lens-credentials";
import type {
  SecretMetadata,
  SecretUpsertInput,
} from "../src/lib/secrets/secrets";
import {
  SECRET_REQUEST_IPC,
  type SecretRequestsBridgeApi,
  type SecretRequestsChangedEvent,
} from "../src/lib/secrets/secret-request";
import type { PersistenceBootstrapStatus } from "../src/lib/persistence/bootstrap-status";
import type { WorkspaceListeningPortsResult } from "../src/lib/workspace-scripts/listening-ports";
import { WORKSPACE_SCRIPTS_IPC } from "../src/lib/workspace-scripts/constants";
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
} from "../src/lib/runs/secondary-run";
import type {
  DelegatedTaskActionResponse,
  DelegateTaskInput,
  DelegatedTaskDetachArgs,
  DelegatedTaskFollowUpArgs,
  DelegatedTaskLinkArgs,
  DelegatedTaskList,
  DelegatedTaskListArgs,
  DelegatedTaskRetryArgs,
  DelegatedTaskStopArgs,
  DelegatedTaskSummary,
} from "../src/lib/runs/delegated-task";

interface ProviderSlashCommand {
  name: string;
  command: string;
  description: string;
  argumentHint?: string;
}

interface StreamTurnArgs {
  turnId?: string;
  providerId: ProviderId;
  prompt: string;
  conversation?: CanonicalConversationRequest;
  taskId?: string;
  workspaceId?: string;
  cwd?: string;
  runtimeOptions?: ProviderRuntimeOptions;
}

interface TerminalRunArgs {
  command: string;
  commandArgs?: string[];
  cwd?: string;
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

interface NativeNotificationClickPayload {
  notificationId: string;
}

interface StreamEventPayload {
  streamId: string;
  event: unknown;
  sequence: number;
  done: boolean;
  taskId: string | null;
  workspaceId: string | null;
  providerId: ProviderId;
  turnId: string | null;
}

interface WorkspaceInformationUpdatePayload {
  workspaceId: string;
  workspaceInformation: WorkspaceInformationState;
}

const craneConnectorStatusSubscribers = new Set<
  (payload: CraneConnectorPublicStatus) => void
>();
const craneDispatchApprovalSubscribers = new Set<
  (payload: CraneDispatchApprovalRequest) => void
>();
const craneDispatchJobUpdateSubscribers = new Set<
  (payload: CraneDispatchJobUpdate) => void
>();
const pendingCraneDispatchApprovals = new Map<
  string,
  CraneDispatchApprovalRequest
>();
const trackerIssuesStatusSubscribers = new Set<
  (payload: TrackerIssuesPublicStatus) => void
>();
const trackerIssuesCacheUpdatedSubscribers = new Set<
  (payload: { source: TrackerSourceId }) => void
>();
const trackerIssuesKickoffUpdatedSubscribers = new Set<
  (payload: TrackerIssueStaveLink) => void
>();

ipcRenderer.on(
  "crane-connector:status",
  (_event, payload: CraneConnectorPublicStatus) => {
    for (const subscriber of craneConnectorStatusSubscribers) {
      subscriber(payload);
    }
  },
);
ipcRenderer.on(
  "crane-connector:approval-required",
  (_event, payload: CraneDispatchApprovalRequest) => {
    pendingCraneDispatchApprovals.set(payload.job.id, payload);
    for (const subscriber of craneDispatchApprovalSubscribers) {
      subscriber(payload);
    }
  },
);
ipcRenderer.on(
  "crane-connector:job-updated",
  (_event, payload: CraneDispatchJobUpdate) => {
    if (
      ["declined", "running", "completed", "failed", "cancelled"].includes(
        payload.state,
      )
    ) {
      pendingCraneDispatchApprovals.delete(payload.jobId);
    }
    for (const subscriber of craneDispatchJobUpdateSubscribers) {
      subscriber(payload);
    }
  },
);
ipcRenderer.on(
  "tracker-issues:status",
  (_event, payload: TrackerIssuesPublicStatus) => {
    for (const subscriber of trackerIssuesStatusSubscribers) {
      subscriber(payload);
    }
  },
);
ipcRenderer.on(
  "tracker-issues:cache-updated",
  (_event, payload: { source: TrackerSourceId }) => {
    for (const subscriber of trackerIssuesCacheUpdatedSubscribers) {
      subscriber(payload);
    }
  },
);
ipcRenderer.on(
  "tracker-issues:kickoff-updated",
  (_event, payload: TrackerIssueStaveLink) => {
    for (const subscriber of trackerIssuesKickoffUpdatedSubscribers) {
      subscriber(payload);
    }
  },
);

const delegatedTaskChangeSubscribers = new Set<
  (payload: { parentTaskId: string }) => void
>();

ipcRenderer.on(
  "delegations:changed",
  (_event, payload: { parentTaskId: string }) => {
    for (const subscriber of delegatedTaskChangeSubscribers) {
      subscriber(payload);
    }
  },
);

const streamEventSubscribers = new Set<(payload: StreamEventPayload) => void>();
ipcRenderer.on(
  "provider:stream-event",
  (_event, payload: StreamEventPayload) => {
    for (const subscriber of streamEventSubscribers) {
      subscriber(payload);
    }
  },
);

const lensCdpApprovalRequestSubscribers = new Set<
  (payload: LensCdpApprovalRequestPayload) => void
>();
const pendingLensCdpApprovalRequests = new Map<
  string,
  LensCdpApprovalRequestPayload
>();
const pendingLensCdpApprovalTimers = new Map<
  string,
  ReturnType<typeof setTimeout>
>();

function forgetPendingLensCdpApproval(requestId: string): void {
  pendingLensCdpApprovalRequests.delete(requestId);
  const timer = pendingLensCdpApprovalTimers.get(requestId);
  if (timer) {
    clearTimeout(timer);
    pendingLensCdpApprovalTimers.delete(requestId);
  }
}

function rememberPendingLensCdpApproval(
  payload: LensCdpApprovalRequestPayload,
): LensCdpApprovalRequestPayload | null {
  const request = {
    ...payload,
    expiresAt: payload.expiresAt ?? Date.now() + 60_000,
  };
  if (request.expiresAt <= Date.now()) {
    forgetPendingLensCdpApproval(payload.requestId);
    return null;
  }

  pendingLensCdpApprovalRequests.set(request.requestId, request);
  const existingTimer = pendingLensCdpApprovalTimers.get(payload.requestId);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  pendingLensCdpApprovalTimers.set(
    request.requestId,
    setTimeout(
      () => {
        forgetPendingLensCdpApproval(request.requestId);
      },
      Math.max(0, request.expiresAt - Date.now()),
    ),
  );
  return request;
}

ipcRenderer.on(
  "lens:cdp-approval-request",
  (_event, payload: LensCdpApprovalRequestPayload) => {
    const request = rememberPendingLensCdpApproval(payload);
    if (!request) {
      return;
    }
    for (const subscriber of lensCdpApprovalRequestSubscribers) {
      subscriber(request);
    }
  },
);

const lensDownloadEventSubscribers = new Set<
  (payload: LensDownloadEventPayload) => void
>();
ipcRenderer.on(
  "lens:download-event",
  (_event, payload: LensDownloadEventPayload) => {
    for (const subscriber of lensDownloadEventSubscribers) {
      subscriber(payload);
    }
  },
);

const lensAnnotationEventSubscribers = new Set<
  (payload: LensAnnotationEventPayload) => void
>();
ipcRenderer.on(
  "lens:annotation-event",
  (_event, payload: LensAnnotationEventPayload) => {
    for (const subscriber of lensAnnotationEventSubscribers) {
      subscriber(payload);
    }
  },
);

type LensVisualCommentShortcutPayload = {
  workspaceId: string;
  lensSessionId?: string;
  key: string;
  code?: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
};

const lensVisualCommentShortcutSubscribers = new Set<
  (payload: LensVisualCommentShortcutPayload) => void
>();
ipcRenderer.on(
  "lens:visual-comment-shortcut",
  (_event, payload: LensVisualCommentShortcutPayload) => {
    for (const subscriber of lensVisualCommentShortcutSubscribers) {
      subscriber(payload);
    }
  },
);

const lensConsoleEventSubscribers = new Set<
  (payload: BrowserConsoleEventPayload) => void
>();

const lensNetworkEventSubscribers = new Set<
  (payload: BrowserNetworkEventPayload) => void
>();

const lensStateChangedSubscribers = new Set<
  (payload: LensStateChangedPayload) => void
>();
ipcRenderer.on(
  "lens:state-changed",
  (_event, payload: LensStateChangedPayload) => {
    for (const subscriber of lensStateChangedSubscribers) {
      subscriber(payload);
    }
  },
);

const lensSessionClosedSubscribers = new Set<
  (payload: LensSessionClosedPayload) => void
>();
ipcRenderer.on(
  "lens:session-closed",
  (_event, payload: LensSessionClosedPayload) => {
    for (const subscriber of lensSessionClosedSubscribers) {
      subscriber(payload);
    }
  },
);

const lensSessionPresentationSubscribers = new Set<
  (payload: LensSessionPresentationRequestPayload) => void
>();
const pendingLensSessionPresentationRequests = new Map<
  string,
  LensSessionPresentationRequestPayload
>();
ipcRenderer.on(
  "lens:present-session",
  (_event, payload: LensSessionPresentationRequestPayload) => {
    if (lensSessionPresentationSubscribers.size === 0) {
      const key = `${payload.workspaceId}\u0000${payload.lensSessionId}`;
      pendingLensSessionPresentationRequests.set(
        key,
        selectPendingLensPresentationRequest(
          pendingLensSessionPresentationRequests.get(key),
          payload,
        ),
      );
      return;
    }
    for (const subscriber of lensSessionPresentationSubscribers) {
      subscriber(payload);
    }
  },
);

/*
 * Guest mount requests from main.
 *
 * Queued while nobody is listening, like presentation requests: an agent can
 * open a Lens session during app startup, before the React tree that owns the
 * guest container has mounted, and dropping the request would strand the tool
 * call until its timeout.
 */
const lensGuestRequiredSubscribers = new Set<
  (payload: LensGuestRequiredPayload) => void
>();
const pendingLensGuestRequests = new Map<string, LensGuestRequiredPayload>();
ipcRenderer.on(
  "lens:guest-required",
  (_event, payload: LensGuestRequiredPayload) => {
    if (lensGuestRequiredSubscribers.size === 0) {
      pendingLensGuestRequests.set(
        `${payload.workspaceId}\u0000${payload.lensSessionId}`,
        payload,
      );
      return;
    }
    for (const subscriber of lensGuestRequiredSubscribers) {
      subscriber(payload);
    }
  },
);

/*
 * Focus borrow requests from main.
 *
 * Not queued: main gives up on these in a quarter of a second, so a request
 * that arrives with no listener has already failed by the time one appears.
 * Answering it late would report success for input that never landed.
 */
const lensGuestFocusSubscribers = new Set<
  (payload: LensGuestFocusRequestPayload) => void
>();
ipcRenderer.on(
  "lens:focus-guest",
  (_event, payload: LensGuestFocusRequestPayload) => {
    if (lensGuestFocusSubscribers.size === 0) {
      ipcRenderer.send("lens:guest-focus-result", {
        requestId: payload.requestId,
        ok: false,
        message: "No Lens guest host is mounted in this window",
      } satisfies LensGuestFocusResultPayload);
      return;
    }
    for (const subscriber of lensGuestFocusSubscribers) {
      subscriber(payload);
    }
  },
);

const lensGuestFocusRestoreSubscribers = new Set<
  (payload: LensGuestFocusRestoreRequestPayload) => void
>();
ipcRenderer.on(
  "lens:restore-guest-focus",
  (_event, payload: LensGuestFocusRestoreRequestPayload) => {
    if (lensGuestFocusRestoreSubscribers.size === 0) {
      ipcRenderer.send("lens:guest-focus-restore-result", {
        requestId: payload.requestId,
      } satisfies LensGuestFocusRestoreResultPayload);
      return;
    }
    for (const subscriber of lensGuestFocusRestoreSubscribers) {
      subscriber(payload);
    }
  },
);

const zoomChangeSubscribers = new Set<
  (payload: { factor: number; percent: number }) => void
>();
ipcRenderer.on(
  "window:zoom-changed",
  (_event, payload: { factor: number; percent: number }) => {
    for (const subscriber of zoomChangeSubscribers) {
      subscriber(payload);
    }
  },
);

const terminalSessionOutputSubscribers = new Set<
  (payload: TerminalSessionOutputPayload) => void
>();
ipcRenderer.on(
  "terminal:session-output",
  (_event, payload: TerminalSessionOutputPayload) => {
    for (const subscriber of terminalSessionOutputSubscribers) {
      subscriber(payload);
    }
  },
);

const terminalSessionExitSubscribers = new Set<
  (payload: TerminalSessionExitPayload) => void
>();
ipcRenderer.on(
  "terminal:session-exit",
  (_event, payload: TerminalSessionExitPayload) => {
    for (const subscriber of terminalSessionExitSubscribers) {
      subscriber(payload);
    }
  },
);

const terminalSessionStatusSubscribers = new Set<
  (payload: TerminalSessionStatusPayload) => void
>();
ipcRenderer.on(
  "terminal:session-status",
  (_event, payload: TerminalSessionStatusPayload) => {
    for (const subscriber of terminalSessionStatusSubscribers) {
      subscriber(payload);
    }
  },
);

const nativeNotificationClickSubscribers = new Set<
  (payload: NativeNotificationClickPayload) => void
>();
ipcRenderer.on(
  "notifications:native-click",
  (_event, payload: NativeNotificationClickPayload) => {
    for (const subscriber of nativeNotificationClickSubscribers) {
      subscriber(payload);
    }
  },
);

const workspaceInformationUpdateSubscribers = new Set<
  (payload: WorkspaceInformationUpdatePayload) => void
>();
ipcRenderer.on(
  "local-mcp:workspace-information-updated",
  (_event, payload: WorkspaceInformationUpdatePayload) => {
    for (const subscriber of workspaceInformationUpdateSubscribers) {
      subscriber(payload);
    }
  },
);

const localMcpTaskTurnUpdateSubscribers = new Set<
  (payload: LocalMcpTaskTurnUpdate) => void
>();
ipcRenderer.on(
  "local-mcp:task-turn-updated",
  (_event, payload: LocalMcpTaskTurnUpdate) => {
    for (const subscriber of localMcpTaskTurnUpdateSubscribers) {
      subscriber(payload);
    }
  },
);

const localMcpWorkspaceChangeSubscribers = new Set<
  (payload: LocalMcpWorkspaceChange) => void
>();
ipcRenderer.on("local-mcp:workspace-changed", (_event, payload: unknown) => {
  const change = parseLocalMcpWorkspaceChange(payload);
  if (!change) return;
  for (const subscriber of localMcpWorkspaceChangeSubscribers) {
    subscriber(change);
  }
});

const agentRunChangedSubscribers = new Set<(payload: AgentRunChangedEvent) => void>();
ipcRenderer.on(AGENT_RUN_IPC.changed, (_event, payload: AgentRunChangedEvent) => {
  for (const subscriber of agentRunChangedSubscribers) {
    subscriber(payload);
  }
});

const agentRunsApi: AgentRunsBridgeApi = {
  start: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.start, args),
  list: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.list, args ?? {}),
  insights: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.insights, args ?? {}),
  get: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.get, args),
  signOff: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.signOff, args),
  requestChanges: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.requestChanges, args),
  reply: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.reply, args),
  skipStage: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.skipStage, args),
  retryStage: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.retryStage, args),
  pause: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.pause, args),
  resume: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.resume, args),
  takeOver: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.takeOver, args),
  acceptRuntime: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.acceptRuntime, args),
  noteUserTurn: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.noteUserTurn, args),
  cancel: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.cancel, args),
  addReportToPullRequest: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.addReportToPullRequest, args),
  shareReport: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.shareReport, args),
  openSavedFile: (args) => ipcRenderer.invoke(AGENT_RUN_IPC.openSavedFile, args),
  subscribeChanged: (listener) => {
    agentRunChangedSubscribers.add(listener);
    return () => {
      agentRunChangedSubscribers.delete(listener);
    };
  },
};

const wakeUpChangedSubscribers = new Set<(payload: WakeUpChangedEvent) => void>();
ipcRenderer.on(WAKE_UP_IPC.changed, (_event, payload: WakeUpChangedEvent) => {
  for (const subscriber of wakeUpChangedSubscribers) {
    subscriber(payload);
  }
});

const wakeUpsApi: WakeUpsBridgeApi = {
  list: (args) => ipcRenderer.invoke(WAKE_UP_IPC.list, args ?? {}),
  create: (input) => ipcRenderer.invoke(WAKE_UP_IPC.create, input),
  createAutomatic: (input) => ipcRenderer.invoke(WAKE_UP_IPC.createAutomatic, input),
  syncSettings: (settings) => ipcRenderer.invoke(WAKE_UP_IPC.syncSettings, settings),
  update: (args) => ipcRenderer.invoke(WAKE_UP_IPC.update, args),
  setPaused: (args) => ipcRenderer.invoke(WAKE_UP_IPC.setPaused, args),
  remove: (args) => ipcRenderer.invoke(WAKE_UP_IPC.remove, args),
  subscribeChanged: (listener) => {
    wakeUpChangedSubscribers.add(listener);
    return () => {
      wakeUpChangedSubscribers.delete(listener);
    };
  },
};

const tarsChangedSubscribers = new Set<(event: TarsChangedEvent) => void>();
ipcRenderer.on(TARS_IPC.changed, (_event, payload: unknown) => {
  const parsed = TarsChangedEventSchema.safeParse(payload);
  if (!parsed.success) return;
  for (const subscriber of tarsChangedSubscribers) subscriber(parsed.data);
});

/** The profile a Tars call names, checked here; a call without one sends none. */
const scopeOf = (scope: TarsProfileScope | undefined) => scope === undefined ? undefined : TarsProfileScopeSchema.parse(scope);

const tarsApi: TarsBridgeApi = {
  profiles: {
    list: async (input = {}) => TarsProfileListSchema.parse(await ipcRenderer.invoke(TARS_PROFILE_IPC.list, ListTarsProfilesInputSchema.parse(input))),
    create: async (input) => TarsProfileResultSchema.parse(await ipcRenderer.invoke(TARS_PROFILE_IPC.create, CreateTarsProfileInputSchema.parse(input))),
    update: async (input) => TarsProfileResultSchema.parse(await ipcRenderer.invoke(TARS_PROFILE_IPC.update, UpdateTarsProfileInputSchema.parse(input))),
    archive: async (input) => TarsProfileResultSchema.parse(await ipcRenderer.invoke(TARS_PROFILE_IPC.archive, TarsProfileRefSchema.parse(input))),
    restore: async (input) => TarsProfileResultSchema.parse(await ipcRenderer.invoke(TARS_PROFILE_IPC.restore, TarsProfileRefSchema.parse(input))),
    reorder: async (input) => TarsProfileListSchema.parse(await ipcRenderer.invoke(TARS_PROFILE_IPC.reorder, ReorderTarsProfilesInputSchema.parse(input))),
  },
  configureConversation: async (input) => TarsConversationSettingsSchema.parse(await ipcRenderer.invoke(TARS_IPC.configureConversation, TarsConversationSettingsSchema.parse(input))),
  sendMessage: async (input, scope) => TarsMessageViewSchema.parse(await ipcRenderer.invoke(TARS_IPC.sendMessage, TarsMessageInputSchema.parse(input), scopeOf(scope))),
  getConversation: async (input = {}, scope) => TarsConversationSchema.parse(await ipcRenderer.invoke(TARS_IPC.getConversation, GetTarsConversationInputSchema.parse(input), scopeOf(scope))),
  cancelMessage: async (input, scope) => TarsMessageViewSchema.parse(await ipcRenderer.invoke(TARS_IPC.cancelMessage, CancelTarsMessageInputSchema.parse(input), scopeOf(scope))),
  get: async () => TarsSnapshotSchema.parse(await ipcRenderer.invoke(TARS_IPC.get)),
  create: async (input, scope) => TarsSnapshotSchema.parse(await ipcRenderer.invoke(TARS_IPC.create, CreateTarsResponsibilityInputSchema.parse(input), scopeOf(scope))),
  // Parses the pinned revision reference on control messages before sending it to main.
  act: async (input, scope) => TarsActResultSchema.parse(await ipcRenderer.invoke(TARS_IPC.act, TarsActInputSchema.parse(input), scopeOf(scope))),
  answer: async (input, scope) => TarsAnswerResultSchema.parse(await ipcRenderer.invoke(TARS_IPC.answer, TarsAnswerInputSchema.parse(input), scopeOf(scope))),
  dismissDecision: async (input, scope) => TarsAnswerResultSchema.parse(await ipcRenderer.invoke(TARS_IPC.dismissDecision, TarsDismissInputSchema.parse(input), scopeOf(scope))),
  publish: async (input, scope) => TarsPublishResultSchema.parse(await ipcRenderer.invoke(TARS_IPC.publish, TarsPublishInputSchema.parse(input), scopeOf(scope))),
  previewPublish: async (input, scope) => TarsPublishPreviewSchema.parse(await ipcRenderer.invoke(TARS_IPC.publishPreview, TarsPublishPreviewInputSchema.parse(input), scopeOf(scope))),
  undoAction: async (input, scope) => TarsUndoActionResultSchema.parse(await ipcRenderer.invoke(TARS_IPC.undoAction, TarsUndoActionInputSchema.parse(input), scopeOf(scope))),
  reprioritize: async (input, scope) => TarsActResultSchema.parse(await ipcRenderer.invoke(TARS_IPC.reprioritize, TarsReprioritizeInputSchema.parse(input), scopeOf(scope))),
  getBrief: async (input, scope) => TarsBriefSchema.parse(await ipcRenderer.invoke(TARS_IPC.getBrief, TarsBriefInputSchema.parse(input), scopeOf(scope))),
  getAttachmentImage: async (input, scope) => TarsAttachmentImageSchema.parse(await ipcRenderer.invoke(TARS_IPC.getAttachmentImage, TarsAttachmentInputSchema.parse(input), scopeOf(scope))),
  getAttachmentFile: async (input, scope) => TarsAttachmentFileSchema.parse(await ipcRenderer.invoke(TARS_IPC.getAttachmentFile, TarsAttachmentInputSchema.parse(input), scopeOf(scope))),
  getUsage: async (input) => TarsUsageReportSchema.parse(await ipcRenderer.invoke(TARS_IPC.getUsage, TarsUsageInputSchema.parse(input))),
  getDraft: async (scope) => TarsComposerDraftSchema.nullable().parse(await ipcRenderer.invoke(TARS_IPC.getDraft, undefined, scopeOf(scope))),
  saveDraft: async (input, scope) => { await ipcRenderer.invoke(TARS_IPC.saveDraft, SaveTarsComposerDraftInputSchema.parse(input), scopeOf(scope)); },
  batch: async (input, scope) => TarsBatchRecordSchema.parse(await ipcRenderer.invoke(TARS_IPC.batch, TarsBatchInputSchema.parse(input), scopeOf(scope))),
  batches: async () => TarsBatchRecordsSchema.parse(await ipcRenderer.invoke(TARS_IPC.batches)),
  clear: async (input, scope) => TarsClearRecordSchema.parse(await ipcRenderer.invoke(TARS_IPC.clear, TarsClearInputSchema.parse(input), scopeOf(scope))),
  undoClear: async (input, scope) => TarsClearRecordSchema.parse(await ipcRenderer.invoke(TARS_IPC.undoClear, TarsUndoClearInputSchema.parse(input), scopeOf(scope))),
  configureView: async (input) => TarsViewSettingsSchema.parse(await ipcRenderer.invoke(TARS_IPC.configureView, TarsViewSettingsSchema.parse(input))),
  getAway: async (scope) => TarsAwayStateSchema.parse(await ipcRenderer.invoke(TARS_IPC.getAway, undefined, scopeOf(scope))),
  suggest: async (input) => TarsSuggestResultSchema.parse(await ipcRenderer.invoke(TARS_IPC.suggest, TarsSuggestInputSchema.parse(input))),
  saveAway: async (input, scope) => TarsAwayStateSchema.parse(await ipcRenderer.invoke(TARS_IPC.saveAway, TarsAwayStateSchema.parse(input), scopeOf(scope))),
  updateIdentity: async (input) => TarsSnapshotSchema.parse(await ipcRenderer.invoke(TARS_IPC.updateIdentity, UpdateTarsIdentityInputSchema.parse(input))),
  onChanged: (listener) => {
    tarsChangedSubscribers.add(listener);
    return () => { tarsChangedSubscribers.delete(listener); };
  },
};

const secretRequestChangedSubscribers = new Set<(payload: SecretRequestsChangedEvent) => void>();
ipcRenderer.on(SECRET_REQUEST_IPC.changed, (_event, payload: SecretRequestsChangedEvent) => {
  for (const subscriber of secretRequestChangedSubscribers) {
    subscriber(payload);
  }
});

// Requests an agent made for a secret. `respond` carries the user's value to
// main; nothing here reads a value back.
const secretRequestsApi: SecretRequestsBridgeApi = {
  list: () => ipcRenderer.invoke(SECRET_REQUEST_IPC.list),
  respond: (args) => ipcRenderer.invoke(SECRET_REQUEST_IPC.respond, args),
  subscribeChanged: (listener) => {
    secretRequestChangedSubscribers.add(listener);
    return () => {
      secretRequestChangedSubscribers.delete(listener);
    };
  },
};

const agentChangedSubscribers = new Set<() => void>();
ipcRenderer.on(AGENT_IPC.changed, () => {
  for (const subscriber of agentChangedSubscribers) {
    subscriber();
  }
});

const agentsApi: AgentsBridgeApi = {
  recordTask: (args) => ipcRenderer.invoke(AGENT_IPC.recordTask, args),
  releaseTask: (args) => ipcRenderer.invoke(AGENT_IPC.releaseTask, args),
  listAssignments: (args) => ipcRenderer.invoke(AGENT_IPC.listAssignments, args ?? {}),
  sync: (args) => ipcRenderer.invoke(AGENT_IPC.sync, args),
  subscribeChanged: (listener) => {
    agentChangedSubscribers.add(listener);
    return () => {
      agentChangedSubscribers.delete(listener);
    };
  },
};

const persistenceBootstrapStatusSubscribers = new Set<
  (payload: PersistenceBootstrapStatus) => void
>();
ipcRenderer.on(
  "persistence:bootstrap-status",
  (_event, payload: PersistenceBootstrapStatus) => {
    for (const subscriber of persistenceBootstrapStatusSubscribers) {
      subscriber(payload);
    }
  },
);

const workspaceScriptEventSubscribersByWorkspaceId = new Map<
  string,
  Set<(payload: WorkspaceScriptEventEnvelope) => void>
>();
ipcRenderer.on(
  WORKSPACE_SCRIPTS_IPC.EVENT,
  (_event, payload: WorkspaceScriptEventEnvelope) => {
    const subscribers = workspaceScriptEventSubscribersByWorkspaceId.get(
      payload.workspaceId,
    );
    if (!subscribers) {
      return;
    }
    for (const subscriber of subscribers) {
      subscriber(payload);
    }
  },
);

type LspEventPayload =
  | {
      type: "status";
      rootPath: string;
      languageId: "python";
      status?: "starting" | "ready" | "error" | "unavailable" | "stopped";
      detail?: string;
    }
  | {
      type: "diagnostics";
      rootPath: string;
      languageId: "python";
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
    };

const closeShortcutSubscribers = new Set<() => void>();
ipcRenderer.on("shortcut:close-tab-or-task", () => {
  for (const subscriber of closeShortcutSubscribers) {
    subscriber();
  }
});

const persistenceFlushSubscribers = new Set<
  (args: { requestId: number }) => void
>();
ipcRenderer.on(
  "persistence:flush-requested",
  (_event, payload: { requestId: number }) => {
    for (const subscriber of persistenceFlushSubscribers) {
      subscriber(payload);
    }
  },
);

const appQuitRequestSubscribers = new Set<() => void>();
ipcRenderer.on("window:app-quit-requested", () => {
  for (const subscriber of appQuitRequestSubscribers) {
    subscriber();
  }
});

const lspEventSubscribers = new Set<(payload: LspEventPayload) => void>();
ipcRenderer.on("lsp:event", (_event, payload: LspEventPayload) => {
  for (const subscriber of lspEventSubscribers) {
    subscriber(payload);
  }
});

const scriptsApi = {
  listListeningPorts: (args: { workspaceId: string }) =>
    ipcRenderer.invoke(WORKSPACE_SCRIPTS_IPC.LIST_PORTS, args) as Promise<WorkspaceListeningPortsResult>,
  getConfig: (args: {
    repositoryPath: string;
    workspacePath: string;
    userOverridePath?: string;
  }) =>
    ipcRenderer.invoke(WORKSPACE_SCRIPTS_IPC.GET_CONFIG, args) as Promise<{
      ok: boolean;
      error?: string;
      config: ResolvedWorkspaceScriptsConfig | null;
    }>,
  getStatus: (args: { workspaceId: string }) =>
    ipcRenderer.invoke(WORKSPACE_SCRIPTS_IPC.GET_STATUS, args) as Promise<{
      ok: boolean;
      error?: string;
      statuses: WorkspaceScriptStatusEntry[];
    }>,
  runEntry: (args: {
    workspaceId: string;
    scriptId: string;
    scriptKind: ScriptKind;
    repositoryPath: string;
    workspacePath: string;
    workspaceName: string;
    branch: string;
  }) =>
    ipcRenderer.invoke(WORKSPACE_SCRIPTS_IPC.RUN_ENTRY, args) as Promise<{
      ok: boolean;
      runId?: string;
      sessionId?: string;
      exitCode?: number;
      alreadyRunning?: boolean;
      error?: string;
    }>,
  stopEntry: (args: {
    workspaceId: string;
    scriptId: string;
    scriptKind: ScriptKind;
  }) =>
    ipcRenderer.invoke(WORKSPACE_SCRIPTS_IPC.STOP_ENTRY, args) as Promise<{
      ok: boolean;
      error?: string;
    }>,
  runHook: (args: {
    workspaceId: string;
    trigger: ScriptTrigger;
    repositoryPath: string;
    workspacePath: string;
    workspaceName: string;
    branch: string;
    taskId?: string;
    taskTitle?: string;
    turnId?: string;
  }) =>
    ipcRenderer.invoke(WORKSPACE_SCRIPTS_IPC.RUN_HOOK, args) as Promise<{
      ok: boolean;
      error?: string;
      summary: WorkspaceScriptHookRunSummary | null;
    }>,
  stopAll: (args: { workspaceId: string }) =>
    ipcRenderer.invoke(WORKSPACE_SCRIPTS_IPC.STOP_ALL, args) as Promise<{
      ok: boolean;
      error?: string;
    }>,
  subscribeEvents: (
    args: { workspaceId: string },
    listener: (payload: WorkspaceScriptEventEnvelope) => void,
  ) => {
    const existing = workspaceScriptEventSubscribersByWorkspaceId.get(
      args.workspaceId,
    );
    if (existing) {
      existing.add(listener);
    } else {
      workspaceScriptEventSubscribersByWorkspaceId.set(
        args.workspaceId,
        new Set([listener]),
      );
      ipcRenderer.send(WORKSPACE_SCRIPTS_IPC.SUBSCRIBE_EVENTS, args);
    }
    return () => {
      const subscribers = workspaceScriptEventSubscribersByWorkspaceId.get(
        args.workspaceId,
      );
      if (!subscribers) {
        return;
      }
      subscribers.delete(listener);
      if (subscribers.size > 0) {
        return;
      }
      workspaceScriptEventSubscribersByWorkspaceId.delete(args.workspaceId);
      ipcRenderer.send(WORKSPACE_SCRIPTS_IPC.UNSUBSCRIBE_EVENTS, args);
    };
  },
};

// BrowserNavigationEventPayload imported from lens.types is the single source
// of truth for the navigation event shape. The local interface is removed.
const lensNavigationEventSubscribers = new Set<
  (payload: BrowserNavigationEventPayload) => void
>();
ipcRenderer.on(
  "lens:navigation-event",
  (_event, payload: BrowserNavigationEventPayload) => {
    for (const subscriber of lensNavigationEventSubscribers) {
      subscriber(payload);
    }
  },
);
ipcRenderer.on(
  "lens:console-entry",
  (_event, payload: BrowserConsoleEventPayload) => {
    if (lensConsoleEventSubscribers.size === 0) {
      return;
    }
    for (const subscriber of lensConsoleEventSubscribers) {
      subscriber(payload);
    }
  },
);
ipcRenderer.on(
  "lens:network-entry",
  (_event, payload: BrowserNetworkEventPayload) => {
    for (const subscriber of lensNetworkEventSubscribers) {
      subscriber(payload);
    }
  },
);

contextBridge.exposeInMainWorld("api", {
  sharedMcp: (action: SharedMcpAction) => ipcRenderer.invoke(SHARED_MCP_IPC, action),
  platform: process.platform,
  runs: {
    claimSecondary: (
      args: SecondaryRunClaimArgs,
    ): Promise<SecondaryRunTransitionResponse> =>
      ipcRenderer.invoke("runs:claim-secondary", args),
    executeSecondary: (
      args: SecondaryRunExecuteArgs,
    ): Promise<SecondaryRunExecuteResponse> =>
      ipcRenderer.invoke("runs:execute-secondary", args),
    completeSecondary: (
      args: SecondaryRunCompleteArgs,
    ): Promise<SecondaryRunTransitionResponse> =>
      ipcRenderer.invoke("runs:complete-secondary", args),
    failSecondary: (
      args: SecondaryRunFailArgs,
    ): Promise<SecondaryRunTransitionResponse> =>
      ipcRenderer.invoke("runs:fail-secondary", args),
    cancelSecondary: (
      args: SecondaryRunCancelArgs,
    ): Promise<SecondaryRunTransitionResponse> =>
      ipcRenderer.invoke("runs:cancel-secondary", args),
    getSecondary: (
      args: SecondaryRunLookupArgs,
    ): Promise<SecondaryRunAggregate | null> =>
      ipcRenderer.invoke("runs:get-secondary", args),
    listReceipts: (
      args: SecondaryRunReceiptListArgs,
    ): Promise<SecondaryRunReceiptList> =>
      ipcRenderer.invoke("runs:list-receipts", args),
    syncDelegationPermissionSettings: (args: import("../src/lib/runs/delegation-policy").DelegationSettingsSync): Promise<{ ok: boolean }> => ipcRenderer.invoke("delegations:sync-permission-settings", args),
    delegateTask: (
      args: DelegateTaskInput,
      context?: import("../src/lib/runs/delegated-task").DelegatedTaskRequestContext,
    ): Promise<DelegatedTaskActionResponse> =>
      ipcRenderer.invoke("delegations:create", args, context),
    listDelegatedTasks: (args: DelegatedTaskListArgs): Promise<DelegatedTaskList> =>
      ipcRenderer.invoke("delegations:list", args),
    taskWorkspaceSummary: (parentTaskId: string) => ipcRenderer.invoke("delegations:workspace-summary", { parentTaskId }),
    listDelegatedWorkspaceLinks: (): Promise<import("../src/lib/workspace-delegation-tree").SidebarWorkspaceLink[]> =>
      ipcRenderer.invoke("delegations:list-workspace-links"),
    collectDelegatedTaskAnswers: (args: import("../src/lib/runs/delegated-task-answers").DelegatedTaskAnswersArgs): Promise<import("../src/lib/runs/delegated-task-answers").OwedDelegatedTaskAnswers> =>
      ipcRenderer.invoke("delegations:collect-answers", args),
    getReviewRevision: (args: import("../src/lib/reviews/review-revision").ReviewRevisionArgs): Promise<import("../src/lib/reviews/review-revision").ReviewRevisionState | null> =>
      ipcRenderer.invoke("delegations:review-revision", args),
    followUpDelegatedTask: (
      args: DelegatedTaskFollowUpArgs,
      context?: import("../src/lib/runs/delegated-task").DelegatedTaskRequestContext,
    ): Promise<DelegatedTaskActionResponse> =>
      ipcRenderer.invoke("delegations:follow-up", args, context),
    retryDelegatedTask: (
      args: DelegatedTaskRetryArgs,
      context?: import("../src/lib/runs/delegated-task").DelegatedTaskRequestContext,
    ): Promise<DelegatedTaskActionResponse> =>
      ipcRenderer.invoke("delegations:retry", args, context),
    stopDelegatedTask: (
      args: DelegatedTaskStopArgs,
    ): Promise<DelegatedTaskActionResponse> =>
      ipcRenderer.invoke("delegations:stop", args),
    detachDelegatedTask: (
      args: DelegatedTaskDetachArgs,
    ): Promise<DelegatedTaskActionResponse> =>
      ipcRenderer.invoke("delegations:detach", args),
    getDelegatedTaskLink: (
      args: DelegatedTaskLinkArgs,
    ): Promise<DelegatedTaskSummary | null> =>
      ipcRenderer.invoke("delegations:get-link", args),
    onDelegatedTasksChanged: (
      callback: (payload: { parentTaskId: string }) => void,
    ) => {
      delegatedTaskChangeSubscribers.add(callback);
      return () => {
        delegatedTaskChangeSubscribers.delete(callback);
      };
    },
  },
  turnSnapshots: {
    list: async (args: TurnSnapshotOwner) => TurnSnapshotListSchema.parse(await ipcRenderer.invoke("turn-snapshots:list", TurnSnapshotOwnerSchema.parse(args))),
    restore: async (args: TurnSnapshotRestore) => TurnSnapshotResultSchema.parse(await ipcRenderer.invoke("turn-snapshots:restore", TurnSnapshotRestoreSchema.parse(args))),
    undo: async (args: TurnSnapshotOwner) => TurnSnapshotResultSchema.parse(await ipcRenderer.invoke("turn-snapshots:undo", TurnSnapshotOwnerSchema.parse(args))),
  },
  provider: {
    streamTurn: (args: StreamTurnArgs) =>
      ipcRenderer.invoke("provider:stream-turn", args),
    startStreamTurn: (args: StreamTurnArgs) =>
      ipcRenderer.invoke("provider:start-stream-turn", args),
    startPushTurn: (args: StreamTurnArgs) =>
      ipcRenderer.invoke("provider:start-push-turn", args),
    readStreamTurn: (args: { streamId: string; cursor: number }) =>
      ipcRenderer.invoke("provider:read-stream-turn", args),
    ackStreamTurn: (args: { streamId: string; cursor: number }) =>
      ipcRenderer.invoke("provider:ack-stream-turn", args),
    subscribeStreamEvents: (
      listener: (payload: StreamEventPayload) => void,
    ) => {
      streamEventSubscribers.add(listener);
      return () => {
        streamEventSubscribers.delete(listener);
      };
    },
    abortTurn: (args: { turnId: string }) =>
      ipcRenderer.invoke("provider:abort-turn", args),
    listLiveTurns: (): Promise<ProviderLiveTurnsResult> =>
      ipcRenderer.invoke("provider:list-live-turns"),
    takeRestoredQueuedTurns: () =>
      ipcRenderer.invoke("provider:take-restored-queued-turns"),
    backgroundTask: (args: BackgroundTaskRequest): Promise<BackgroundTaskResponse> =>
      ipcRenderer.invoke("provider:background-task", args),
    steerTurn: (
      args: ProviderSteerTurnRequest,
    ): Promise<ProviderSteerTurnResponse> =>
      ipcRenderer.invoke("provider:steer-turn", args),
    cleanupTask: (args: { taskId: string }) =>
      ipcRenderer.invoke("provider:cleanup-task", args),
    respondApproval: (args: {
      turnId: string;
      requestId: string;
      approved: boolean;
      reason?: string;
      scope?: "once" | "always";
    }) => ipcRenderer.invoke("provider:respond-approval", args),
    respondUserInput: (args: {
      turnId: string;
      requestId: string;
      answers?: Record<string, string>;
      denied?: boolean;
    }) => ipcRenderer.invoke("provider:respond-user-input", args),
    checkAvailability: (args: {
      providerId: ProviderId;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:check-availability",
        args,
      ) as Promise<ProviderAvailabilityResponse>,
    getCommandCatalog: (args: {
      providerId: ProviderId;
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke("provider:get-command-catalog", args) as Promise<{
        ok: boolean;
        supported: boolean;
        commands: ProviderSlashCommand[];
        detail: string;
      }>,
    getConnectedToolStatus: (args: {
      providerId: ProviderId;
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
      toolIds?: ConnectedToolId[];
    }) =>
      ipcRenderer.invoke(
        "provider:get-connected-tool-status",
        args,
      ) as Promise<ConnectedToolStatusResponse>,
    getClaudeContextUsage: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:get-claude-context-usage",
        args,
      ) as Promise<ClaudeContextUsageResponse>,
    forkClaudeSession: (args: {
      sessionId: string;
      upToMessageId: string;
      title?: string;
      cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:fork-claude-session",
        args,
      ) as Promise<ClaudeSessionForkResponse>,
    rewindClaudeFiles: (args: {
      sessionId: string;
      userMessageId: string;
      dryRun: boolean;
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:rewind-claude-files",
        args,
      ) as Promise<ClaudeFileRewindResponse>,
    renameClaudeSession: (args: {
      sessionId: string;
      title: string;
      cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:rename-claude-session",
        args,
      ) as Promise<ProviderMutationResponse>,
    listClaudeInstalledPlugins: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:list-claude-plugins",
        args,
      ) as Promise<ClaudeInstalledPluginsResponse>,
    reloadClaudePlugins: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:reload-claude-plugins",
        args,
      ) as Promise<ClaudePluginReloadResponse>,
    getClaudeMcpStatus: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:get-claude-mcp-status",
        args,
      ) as Promise<ClaudeMcpStatusResponse>,
    getCodexMcpStatus: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:get-codex-mcp-status",
        args,
      ) as Promise<CodexMcpStatusResponse>,
    discoverMcpServers: (args: { cwd?: string }) =>
      ipcRenderer.invoke(
        "provider:discover-mcp-servers",
        args,
      ) as Promise<McpDiscoveryResponse>,
    listMcpServerConfigs: (args: McpServerConfigListRequest) =>
      ipcRenderer.invoke(
        "provider:list-mcp-server-configs",
        args,
      ) as Promise<McpServerConfigListResponse>,
    previewMcpServerConfigMutation: (args: McpServerConfigMutationRequest) =>
      ipcRenderer.invoke(
        "provider:preview-mcp-server-config-mutation",
        args,
      ) as Promise<McpServerConfigMutationPreviewResponse>,
    applyMcpServerConfigMutation: (args: McpServerConfigMutationApplyRequest) =>
      ipcRenderer.invoke(
        "provider:apply-mcp-server-config-mutation",
        args,
      ) as Promise<McpServerConfigMutationResponse>,
    getCodexModelCatalog: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:get-codex-model-catalog",
        args,
      ) as Promise<CodexModelCatalogResponse>,
    getModelCatalog: (args: {
      providerId: ProviderId;
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:get-model-catalog",
        args,
      ) as Promise<ProviderModelCatalogResponse>,
    getCodexAppServerSnapshot: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:get-codex-app-server-snapshot",
        args,
      ) as Promise<CodexAppServerSnapshotResponse>,
    getRateLimitsSnapshot: (args: {
      cwd?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
      providers?: StreamTurnArgs["providerId"][];
      force?: boolean;
      reason?: "manual" | "dispatch-guard";
    }) =>
      ipcRenderer.invoke(
        "provider:get-rate-limits-snapshot",
        args,
      ) as Promise<RateLimitsSnapshotResponse>,
    getCodexPluginDetail: (args: {
      marketplacePath: string;
      pluginName: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:get-codex-plugin-detail",
        args,
      ) as Promise<CodexPluginDetailResponse>,
    installCodexPlugin: (args: {
      marketplacePath: string;
      pluginName: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:install-codex-plugin",
        args,
      ) as Promise<CodexPluginInstallResponse>,
    uninstallCodexPlugin: (args: {
      pluginId: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:uninstall-codex-plugin",
        args,
      ) as Promise<CodexMutationResponse>,
    setCodexExperimentalFeatureEnablement: (args: {
      enablement: Record<string, boolean>;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:set-codex-experimental-feature-enablement",
        args,
      ) as Promise<CodexMutationResponse>,
    startCodexMcpOauthLogin: (args: {
      name: string;
      scopes?: string[];
      timeoutSecs?: number;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:start-codex-mcp-oauth-login",
        args,
      ) as Promise<CodexMcpOauthLoginResponse>,
    startClaudeMcpOauthLogin: (args: {
      name: string;
      cwd?: string;
      timeoutSecs?: number;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:start-claude-mcp-oauth-login",
        args,
      ) as Promise<ClaudeMcpOauthLoginResponse>,
    startCursorMcpOauthLogin: (args: {
      name: string;
      cwd?: string;
      timeoutSecs?: number;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:start-cursor-mcp-oauth-login",
        args,
      ) as Promise<CursorMcpOauthLoginResponse>,
    readCodexMcpResource: (args: {
      threadId: string;
      server: string;
      uri: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:read-codex-mcp-resource",
        args,
      ) as Promise<CodexMcpResourceReadResponse>,
    renameCodexThread: (args: {
      threadId: string;
      name: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:rename-codex-thread",
        args,
      ) as Promise<CodexMutationResponse>,
    readAgentHistory: (args: AgentHistoryRequest) => ipcRenderer.invoke("provider:read-agent-history", args) as Promise<AgentHistoryResponse>,
    readCodexThread: (args: {
    includeTurns?: boolean;
      threadId: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:read-codex-thread",
        args,
      ) as Promise<CodexThreadReadResponse>,
    forkCodexThread: (args: {
      threadId: string;
      lastTurnId?: string;
      beforeTurnId?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:fork-codex-thread",
        args,
      ) as Promise<CodexThreadForkResponse>,
    archiveCodexThread: (args: {
      threadId: string;
      archived?: boolean;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:archive-codex-thread",
        args,
      ) as Promise<CodexMutationResponse>,
    compactCodexThread: (args: {
      threadId: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:compact-codex-thread",
        args,
      ) as Promise<CodexMutationResponse>,
    rollbackCodexThread: (args: {
      threadId: string;
      numTurns: number;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:rollback-codex-thread",
        args,
      ) as Promise<CodexMutationResponse>,
    startCodexReview: (args: {
      threadId: string;
      delivery?: "inline" | "detached";
      target:
        | { type: "uncommittedChanges" }
        | { type: "baseBranch"; baseBranch: string }
        | { type: "commit"; sha: string; title?: string }
        | { type: "custom"; instructions: string };
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:start-codex-review",
        args,
      ) as Promise<CodexReviewStartResponse>,
    importCodexExternalConfig: (args: {
      migrationItems: Array<{
        itemType: string;
        description: string;
        cwd: string | null;
      }>;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:import-codex-external-config",
        args,
      ) as Promise<CodexMutationResponse>,
    writeCodexConfigValue: (args: {
      keyPath: string;
      value: unknown;
      mergeStrategy?: string;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:write-codex-config-value",
        args,
      ) as Promise<CodexMutationResponse>,
    batchWriteCodexConfig: (args: {
      edits: Array<{
        keyPath: string;
        value: unknown;
        mergeStrategy?: string;
      }>;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke(
        "provider:batch-write-codex-config",
        args,
      ) as Promise<CodexMutationResponse>,
    suggestTaskName: (
      args: UtilityInferenceContext & {
        prompt: string;
        history?: Array<{ role: string; content: string }>;
      },
    ) =>
      ipcRenderer.invoke("provider:suggest-task-name", args) as Promise<{
        ok: boolean;
        title?: string;
        utility: UtilityInferenceMetadata;
      }>,
    classifyRoute: (
      args: RouteClassificationRequest,
    ) =>
      ipcRenderer.invoke("provider:classify-route", args) as Promise<{
        ok: boolean;
        classification?: RouteClassification;
        utility: UtilityInferenceMetadata;
      }>,
    cancelRouteClassification: (args: { requestId: string }) => ipcRenderer.invoke("provider:cancel-route-classification", args) as Promise<void>,
    enhancePrompt: (
      args: UtilityInferenceContext &
        Omit<PromptEnhancementContext, "repoGuidance"> & { prompt: string },
    ) =>
      ipcRenderer.invoke("provider:enhance-prompt", args) as Promise<{
        ok: boolean;
        prompt?: string;
        utility: UtilityInferenceMetadata;
      }>,
    askSideQuestion: (args: AskSideQuestionArgs) =>
      ipcRenderer.invoke(SIDE_QUESTION_IPC, args) as Promise<AskSideQuestionResponse>,
    suggestCommitMessage: (args: UtilityInferenceContext) =>
      ipcRenderer.invoke("provider:suggest-commit-message", args) as Promise<{
        ok: boolean;
        message?: string;
        utility: UtilityInferenceMetadata;
      }>,
    suggestPRDescription: (args: {
      cwd?: string;
      baseBranch?: string;
      headBranch?: string;
      providerId?: ProviderId;
      promptTemplate?: string;
      workspaceContext?: string;
      runtimeOptions?: ProviderRuntimeOptions;
    }) =>
      ipcRenderer.invoke("provider:suggest-pr-description", args) as Promise<{
        ok: boolean;
        title?: string;
        body?: string;
        /** Git-detected head branch in the resolved cwd.  The handler
         *  returns `ok: false` when this differs from the provided headBranch,
         *  signalling a cwd mismatch. */
        headBranch?: string;
      }>,
    reviewDiff: (args: {
      cwd?: string;
      baseBranch?: string;
      headBranch?: string;
      providerId?: PrePrReviewProviderId;
      model?: string;
      mode?: "review" | "intent";
      intentContext?: string;
      intentFingerprintGate?: boolean;
      runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    }) =>
      ipcRenderer.invoke("provider:review-diff", args) as Promise<{
        ok: boolean;
        findings: PrePrReviewFinding[];
        headBranch?: string;
        providerId?: PrePrReviewProviderId;
        truncated?: boolean;
        unchanged?: boolean;
      }>,
  },
  persistence: {
    getBootstrapStatus: () =>
      ipcRenderer.invoke(
        "persistence:get-bootstrap-status",
      ) as Promise<PersistenceBootstrapStatus>,
    subscribeBootstrapStatus: (
      listener: (payload: PersistenceBootstrapStatus) => void,
    ) => {
      persistenceBootstrapStatusSubscribers.add(listener);
      return () => {
        persistenceBootstrapStatusSubscribers.delete(listener);
      };
    },
    listWorkspaces: () => ipcRenderer.invoke("persistence:list-workspaces"),
    loadWorkspaceShell: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:load-workspace-shell", args),
    loadWorkspaceShellForRestore: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:load-workspace-shell-for-restore", args),
    loadWorkspaceShellLite: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:load-workspace-shell-lite", args),
    loadWorkspaceShellSummary: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:load-workspace-shell-summary", args),
    loadWorkspace: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:load-workspace", args),
    loadTaskMessages: (args: TaskMessagePageQuery) => ipcRenderer.invoke("persistence:load-task-messages", args),
    truncateTaskMessagesAfter: async (args: {
      expectedTail?: string[];
      before?: true;
      workspaceId: string;
      taskId: string;
      messageId: string;
    }) => TruncateTaskMessagesResultSchema.parse(await ipcRenderer.invoke(
      "persistence:truncate-task-messages-after", TruncateTaskMessagesAfterArgsSchema.parse(args),
    )),
    loadWorkspaceEditorTabBodies: (args: {
      workspaceId: string;
      tabIds: string[];
    }) =>
      ipcRenderer.invoke("persistence:load-workspace-editor-tab-bodies", args),
    loadRepositoryRegistry: () =>
      ipcRenderer.invoke("persistence:load-repository-registry"),
    upsertWorkspace: (args: { id: string; name: string; snapshot: unknown; creationOptions?: { initCommand?: string; useRootNodeModulesSymlink: boolean }; }) =>
      ipcRenderer.invoke("persistence:upsert-workspace", args),
    saveRepositoryRegistry: (args: {
      repositories: unknown[];
      activeRepositoryPath?: string | null;
    }) => ipcRenderer.invoke("persistence:save-repository-registry", args),
    /**
     * Quit-time flush handshake. `onFlushRequested` fires when main is about to
     * tear down persistence; the renderer performs its ordinary async snapshot
     * write and then calls `notifyFlushComplete`. This replaces the former
     * `upsertWorkspaceSync` blocking bridge.
     */
    onFlushRequested: (listener: (args: { requestId: number }) => void) => {
      persistenceFlushSubscribers.add(listener);
      return () => {
        persistenceFlushSubscribers.delete(listener);
      };
    },
    notifyFlushComplete: (args: { requestId: number; success: boolean }) =>
      ipcRenderer.invoke("persistence:flush-complete", args) as Promise<{
        ok: boolean;
      }>,
    closeWorkspace: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:close-workspace", args),
    loadDirectionDraft: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:load-direction-draft", args),
    recordWorkspaceDocuments: (
      args: import("../src/lib/documents/workspace-document-schemas").RecordWorkspaceDocumentsArgs,
    ) => ipcRenderer.invoke("persistence:record-workspace-documents", args),
    workspaceDocumentActivity: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("persistence:workspace-document-activity", args),
    workspaceDocumentCatalog: (
      args: import("../src/lib/documents/workspace-document-schemas").WorkspaceDocumentCatalogArgs,
    ) => ipcRenderer.invoke("persistence:workspace-document-catalog", args),
    workspaceDocumentRevisions: (
      args: import("../src/lib/documents/workspace-document-schemas").WorkspaceDocumentRevisionsArgs,
    ) => ipcRenderer.invoke("persistence:workspace-document-revisions", args),
    workspaceDocumentRevision: (
      args: import("../src/lib/documents/workspace-document-schemas").WorkspaceDocumentRevisionArgs,
    ) => ipcRenderer.invoke("persistence:workspace-document-revision", args),
    saveDirectionDraft: (args: {
      workspaceId: string;
      draft:
        | import("../src/lib/workspace-resume-brief").WorkspaceResumeBriefDraft
        | null;
    }) => ipcRenderer.invoke("persistence:save-direction-draft", args),
    listTaskReadStates: async (args: ListTaskReadStatesArgs) => TaskReadStatesResponseSchema.parse(await ipcRenderer.invoke("persistence:list-task-read-states", ListTaskReadStatesArgsSchema.parse(args))),
    setTaskReadStates: async (args: SetTaskReadStatesArgs) => SetTaskReadStatesResponseSchema.parse(await ipcRenderer.invoke("persistence:set-task-read-states", SetTaskReadStatesArgsSchema.parse(args))),
    listResultReviews: (
      args?: import("../src/lib/reviews/result-review").ListResultReviewsArgs,
    ) => ipcRenderer.invoke("persistence:list-result-reviews", args ?? {}),
    setResultReviewed: (
      args: import("../src/lib/reviews/result-review").SetResultReviewedArgs,
    ) => ipcRenderer.invoke("persistence:set-result-reviewed", args),
    setResultsReviewed: (
      args: import("../src/lib/reviews/result-review").SetResultsReviewedArgs,
    ) => ipcRenderer.invoke("persistence:set-results-reviewed", args),
    setResultMarkedReviewed: (
      args: import("../src/lib/reviews/result-review").SetResultMarkedReviewedArgs,
    ) => ipcRenderer.invoke("persistence:set-result-marked-reviewed", args),
    listBridgeAttentionSnoozes: (
      args?: import("../src/lib/bridge/attention-snooze").ListBridgeAttentionSnoozesArgs,
    ) =>
      ipcRenderer.invoke(
        "persistence:list-bridge-attention-snoozes",
        args ?? {},
      ),
    snoozeBridgeAttention: (
      args: import("../src/lib/bridge/attention-snooze").SnoozeBridgeAttentionArgs,
    ) => ipcRenderer.invoke("persistence:snooze-bridge-attention", args),
    clearBridgeAttentionSnoozes: (
      args?: import("../src/lib/bridge/attention-snooze").ClearBridgeAttentionSnoozesArgs,
    ) =>
      ipcRenderer.invoke(
        "persistence:clear-bridge-attention-snoozes",
        args ?? {},
      ),
    listNotifications: (args?: { limit?: number; unreadOnly?: boolean }) =>
      ipcRenderer.invoke("persistence:list-notifications", args ?? {}),
    createNotification: (args: { notification: AppNotificationCreateInput }) =>
      ipcRenderer.invoke("persistence:create-notification", args) as Promise<{
        ok: boolean;
        inserted: boolean;
        notification: AppNotification | null;
      }>,
    markNotificationRead: (args: {
      id: string;
      readAt?: string;
      resolvedAt?: string;
    }) =>
      ipcRenderer.invoke(
        "persistence:mark-notification-read",
        args,
      ) as Promise<{
        ok: boolean;
        notification: AppNotification | null;
      }>,
    markAllNotificationsRead: (args?: { readAt?: string }) =>
      ipcRenderer.invoke(
        "persistence:mark-all-notifications-read",
        args ?? {},
      ) as Promise<{
        ok: boolean;
        count: number;
      }>,
    pruneNotifications: (args?: { now?: string }) =>
      ipcRenderer.invoke(
        "persistence:prune-notifications",
        args ?? {},
      ) as Promise<{
        ok: boolean;
        count: number;
      }>,
    deleteNotificationsForWorkspaces: (args: { workspaceIds: string[] }) =>
      ipcRenderer.invoke(
        "persistence:delete-notifications-for-workspaces",
        args,
      ) as Promise<{
        ok: boolean;
        count: number;
      }>,
    deleteOrphanedNotifications: () =>
      ipcRenderer.invoke(
        "persistence:delete-orphaned-notifications",
        {},
      ) as Promise<{
        ok: boolean;
        count: number;
        workspaceIds: string[];
      }>,
    clearNotificationHistory: () =>
      ipcRenderer.invoke(
        "persistence:clear-notification-history",
        {},
      ) as Promise<{
        ok: boolean;
        count: number;
      }>,
    hasUsageLimitResume: (id: string) =>
      ipcRenderer.invoke("persistence:has-usage-limit-resume", id) as Promise<boolean>,
    listTaskTurns: (args: {
      workspaceId: string;
      taskId: string;
      limit?: number;
    }) => ipcRenderer.invoke("persistence:list-task-turns", args),
    listActiveWorkspaceTurns: (args: { workspaceId: string; limit?: number }) =>
      ipcRenderer.invoke("persistence:list-active-workspace-turns", args),
    listLatestWorkspaceTurns: (args: { workspaceId: string; limit?: number }) =>
      ipcRenderer.invoke("persistence:list-latest-workspace-turns", args),
    ...usageStatisticsPreload((channel, args) => ipcRenderer.invoke(channel, args)),
    ...turnHistoryPreload((channel, args) => ipcRenderer.invoke(channel, args)),
    ...taskHandoffPreload((channel, args) => ipcRenderer.invoke(channel, args)),
    ...contentSearchPreload((channel, args) => ipcRenderer.invoke(channel, args)),
    ...taskSearchPreload((channel, args) => ipcRenderer.invoke(channel, args)),
    summarizeTurnSpend: (
      args: import("../src/lib/providers/turn-spend").TurnSpendArgs,
    ) => ipcRenderer.invoke("persistence:summarize-turn-spend", args),
  },
  fs: {
    pickRoot: () => ipcRenderer.invoke("fs:pick-root"),
    pickDirectory: () => ipcRenderer.invoke("fs:pick-directory"),
    pickFiles: (args: { rootPath: string }) =>
      ipcRenderer.invoke("fs:pick-files", args),
    importAttachments: (args: {
      rootPath: string;
      entries: Array<{ absolutePath: string } | { name: string; data: Uint8Array }>;
    }) => ipcRenderer.invoke("fs:import-attachments", args),
    // Electron 32+ removed the legacy `File.path` property, so pasted/dropped
    // File objects can only be mapped to a disk path from the preload side.
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
    resolvePath: (args: { inputPath: string }) =>
      ipcRenderer.invoke("fs:resolve-path", args),
    listFiles: (args: { rootPath: string }) =>
      ipcRenderer.invoke("fs:list-files", args),
    listDirectory: (args: { rootPath: string; directoryPath?: string }) =>
      ipcRenderer.invoke("fs:list-directory", args),
    archiveWorkspacePlans: (args: { rootPath: string }) =>
      ipcRenderer.invoke("fs:archive-workspace-plans", args),
    restoreWorkspacePlans: (args: {
      rootPath: string;
      moves: import("./shared/workspace-plan-archive").WorkspacePlanFileMove[];
    }) => ipcRenderer.invoke("fs:restore-workspace-plans", args),
    readFile: (args: { rootPath: string; filePath: string; pastedText?: true }) =>
      ipcRenderer.invoke("fs:read-file", args),
    readPreviewRange: (args: import("../src/lib/fs/file-preview-reader").FilePreviewRangeRequest) =>
      ipcRenderer.invoke("fs:read-preview-range", args),
    readFileDataUrl: (args: { rootPath: string; filePath: string }) =>
      ipcRenderer.invoke("fs:read-file-data-url", args),
    listScratch: (args: { rootPath: string }) =>
      ipcRenderer.invoke("fs:list-scratch", args),
    saveScratchCopy: (args: import("../src/lib/workspace-scratch").ScratchCopyRequest) =>
      ipcRenderer.invoke("fs:save-scratch-copy", args),
    readScratchTail: (args: { rootPath: string; filePath: string; offset?: number; wholeHtml?: boolean; maxBytes?: number }) =>
      ipcRenderer.invoke("fs:read-scratch-tail", args),
    scratchLive: createWorkspaceScratchBridge({
      invoke: (channel, args) => ipcRenderer.invoke(channel, args),
      on: (channel, listener) => {
        ipcRenderer.on(channel, (_event, payload: unknown) => listener(payload));
      },
    }),
    writeFile: (args: {
      rootPath: string;
      filePath: string;
      content: string;
      expectedRevision?: string | null;
    }) => ipcRenderer.invoke("fs:write-file", args),
    createFile: (args: { rootPath: string; filePath: string }) =>
      ipcRenderer.invoke("fs:create-file", args),
    createDirectory: (args: { rootPath: string; directoryPath: string }) =>
      ipcRenderer.invoke("fs:create-directory", args),
    deleteFile: (args: { rootPath: string; filePath: string }) =>
      ipcRenderer.invoke("fs:delete-file", args),
    deleteDirectory: (args: { rootPath: string; directoryPath: string }) =>
      ipcRenderer.invoke("fs:delete-directory", args),
    searchContent: (args: FilesystemSearchRequest) =>
      ipcRenderer.invoke("fs:search-content", args) as Promise<FilesystemSearchResponse>,
    cancelContentSearch: (args: FilesystemSearchScope) =>
      ipcRenderer.invoke("fs:cancel-content-search", args) as Promise<void>,
  },
  skills: {
    getCatalog: (args?: {
      workspacePath?: string;
      sharedSkillsHome?: string;
    }) =>
      ipcRenderer.invoke(
        "skills:get-catalog",
        args ?? {},
      ) as Promise<SkillCatalogResponse>,
  },
  localMcp: {
    getStatus: () =>
      ipcRenderer.invoke("local-mcp:get-status") as Promise<{
        ok: boolean;
        status: StaveLocalMcpStatus | null;
        message?: string;
      }>,
    updateConfig: (args: {
      enabled?: boolean;
      port?: number;
      token?: string;
      claudeCodeAutoRegister?: boolean;
      codexAutoRegister?: boolean;
      browserToolsEnabled?: boolean;
    }) =>
      ipcRenderer.invoke("local-mcp:update-config", args) as Promise<{
        ok: boolean;
        status: StaveLocalMcpStatus | null;
        message?: string;
      }>,
    rotateToken: () =>
      ipcRenderer.invoke("local-mcp:rotate-token") as Promise<{
        ok: boolean;
        status: StaveLocalMcpStatus | null;
        message?: string;
      }>,
    listRequestLogs: (args?: StaveLocalMcpRequestLogQuery) =>
      ipcRenderer.invoke("local-mcp:list-request-logs", args ?? {}) as Promise<{
        ok: boolean;
        logs: StaveLocalMcpRequestLogPage["logs"];
        total: StaveLocalMcpRequestLogPage["total"];
        limit: StaveLocalMcpRequestLogPage["limit"];
        offset: StaveLocalMcpRequestLogPage["offset"];
        hasMore: StaveLocalMcpRequestLogPage["hasMore"];
        message?: string;
      }>,
    getRequestLog: (args: { id: string; includePayload?: boolean }) =>
      ipcRenderer.invoke("local-mcp:get-request-log", args) as Promise<{
        ok: boolean;
        log: StaveLocalMcpRequestLog | null;
        message?: string;
      }>,
    clearRequestLogs: () =>
      ipcRenderer.invoke("local-mcp:clear-request-logs") as Promise<{
        ok: boolean;
        cleared: number;
        message?: string;
      }>,
    respondApproval: (args: {
      workspaceId: string;
      taskId: string;
      requestId: string;
      expectedTurnId?: string;
      expectedMessageId?: string;
      approved: boolean;
      decidedBy?: ApprovalRuleDecider;
    }) =>
      ipcRenderer.invoke("local-mcp:respond-approval", args) as Promise<{
        ok: boolean;
        message?: string;
        reason?: import("../src/lib/providers/provider.types").ProviderDecisionFailureReason;
        result?: {
          ok: boolean;
          workspaceId: string;
          taskId: string;
          requestId: string;
          approved: boolean;
        };
      }>,
    respondUserInput: (args: {
      workspaceId: string;
      taskId: string;
      requestId: string;
      expectedTurnId?: string;
      answers?: Record<string, string>;
      denied?: boolean;
      answerDelivered?: boolean;
      expectedMessageId?: string;
    }) =>
      ipcRenderer.invoke("local-mcp:respond-user-input", args) as Promise<{
        ok: boolean;
        message?: string;
        reason?: import("../src/lib/providers/provider.types").ProviderDecisionFailureReason;
        result?: {
          ok: boolean;
          workspaceId: string;
          taskId: string;
          requestId: string;
          answers?: Record<string, string>;
          denied?: boolean;
        };
      }>,
    subscribeWorkspaceInformationUpdates: (
      listener: (payload: WorkspaceInformationUpdatePayload) => void,
    ) => {
      workspaceInformationUpdateSubscribers.add(listener);
      return () => {
        workspaceInformationUpdateSubscribers.delete(listener);
      };
    },
    subscribeTaskTurnUpdates: (
      listener: (payload: LocalMcpTaskTurnUpdate) => void,
    ) => {
      localMcpTaskTurnUpdateSubscribers.add(listener);
      return () => {
        localMcpTaskTurnUpdateSubscribers.delete(listener);
      };
    },
    subscribeWorkspaceChanges: (
      listener: (payload: LocalMcpWorkspaceChange) => void,
    ) => {
      localMcpWorkspaceChangeSubscribers.add(listener);
      return () => {
        localMcpWorkspaceChangeSubscribers.delete(listener);
      };
    },
  },
  craneConnector: {
    getStatus: () =>
      ipcRenderer.invoke("crane-connector:get-status") as Promise<{
        ok: boolean;
        status: CraneConnectorPublicStatus;
        message?: string;
      }>,
    configure: (args: CraneConnectorConfigInput) =>
      ipcRenderer.invoke("crane-connector:configure", args) as Promise<{
        ok: boolean;
        status: CraneConnectorPublicStatus;
        message?: string;
      }>,
    pair: (args: CraneConnectorPairInput) =>
      ipcRenderer.invoke("crane-connector:pair", args) as Promise<{
        ok: boolean;
        status: CraneConnectorPublicStatus;
        message?: string;
      }>,
    disconnect: () =>
      ipcRenderer.invoke("crane-connector:disconnect") as Promise<{
        ok: boolean;
        status: CraneConnectorPublicStatus;
        message?: string;
      }>,
    approve: (args: CraneDispatchApprovalResponse) =>
      ipcRenderer.invoke("crane-connector:approve", args) as Promise<{
        ok: boolean;
        status: CraneConnectorPublicStatus;
        workspaceId?: string;
        taskId?: string;
        message?: string;
      }>,
    decline: (args: { jobId: string }) =>
      ipcRenderer.invoke("crane-connector:decline", args) as Promise<{
        ok: boolean;
        status: CraneConnectorPublicStatus;
        message?: string;
      }>,
    subscribeStatus: (
      listener: (payload: CraneConnectorPublicStatus) => void,
    ) => {
      craneConnectorStatusSubscribers.add(listener);
      return () => {
        craneConnectorStatusSubscribers.delete(listener);
      };
    },
    subscribeApprovalRequests: (
      listener: (payload: CraneDispatchApprovalRequest) => void,
    ) => {
      craneDispatchApprovalSubscribers.add(listener);
      for (const request of pendingCraneDispatchApprovals.values()) {
        listener(request);
      }
      return () => {
        craneDispatchApprovalSubscribers.delete(listener);
      };
    },
    subscribeJobUpdates: (
      listener: (payload: CraneDispatchJobUpdate) => void,
    ) => {
      craneDispatchJobUpdateSubscribers.add(listener);
      return () => {
        craneDispatchJobUpdateSubscribers.delete(listener);
      };
    },
  },
  repositoryMemory: {
    getSettings: (
      args: Parameters<RepositoryMemoryControlsApi["getSettings"]>[0],
    ) =>
      ipcRenderer.invoke("repository-memory:get-settings", args) as ReturnType<
        RepositoryMemoryControlsApi["getSettings"]
      >,
    saveSettings: (
      args: Parameters<RepositoryMemoryControlsApi["saveSettings"]>[0],
    ) =>
      ipcRenderer.invoke("repository-memory:save-settings", args) as ReturnType<
        RepositoryMemoryControlsApi["saveSettings"]
      >,
    clear: (args: Parameters<RepositoryMemoryControlsApi["clear"]>[0]) =>
      ipcRenderer.invoke("repository-memory:clear", args) as ReturnType<
        RepositoryMemoryControlsApi["clear"]
      >,
    list: (args: RepositoryMemoryListArgs) =>
      ipcRenderer.invoke("repository-memory:list", args) as Promise<{
        ok: boolean;
        items: RepositoryMemory[];
        sourceTasks?: RepositoryMemorySourceTask[];
        message?: string;
      }>,
    recall: (args: RepositoryMemoryRecallArgs) =>
      ipcRenderer.invoke("repository-memory:recall", args) as Promise<{
        ok: boolean;
        items: RepositoryMemory[];
        message?: string;
      }>,
    remember: (args: RepositoryMemoryRememberArgs) =>
      ipcRenderer.invoke("repository-memory:remember", args) as Promise<{
        ok: boolean;
        results: RepositoryMemoryRememberResult[];
        message?: string;
      }>,
    update: (args: RepositoryMemoryUpdateArgs) =>
      ipcRenderer.invoke("repository-memory:update", args) as Promise<{
        ok: boolean;
        memory?: RepositoryMemory | null;
        message?: string;
      }>,
    delete: (args: RepositoryMemoryDeleteArgs) =>
      ipcRenderer.invoke("repository-memory:delete", args) as Promise<{
        ok: boolean;
        deleted?: boolean;
        message?: string;
      }>,
    restore: (args: RepositoryMemoryRestoreArgs) =>
      ipcRenderer.invoke("repository-memory:restore", args) as Promise<{
        ok: boolean;
        memory?: RepositoryMemory | null;
        message?: string;
      }>,
  },
  externalSessions: createExternalSessionsBridge({
    invoke: (channel) => ipcRenderer.invoke(channel),
    send: (channel, args) => ipcRenderer.send(channel, args),
    on: (channel, listener) => {
      ipcRenderer.on(channel, (_event, payload: unknown) => listener(payload));
    },
  }),
  trackerIssues: {
    getStatus: () =>
      ipcRenderer.invoke("tracker-issues:get-status") as Promise<{
        ok: boolean;
        status?: TrackerIssuesPublicStatus;
        message?: string;
      }>,
    list: (args: TrackerIssuesListArgs = {}) =>
      ipcRenderer.invoke("tracker-issues:list", args) as Promise<{
        ok: boolean;
        items: TrackerIssueListItem[];
        message?: string;
      }>,
    refresh: (args: TrackerIssuesRefreshArgs = {}) =>
      ipcRenderer.invoke("tracker-issues:refresh", args) as Promise<{
        ok: boolean;
        status?: TrackerIssuesPublicStatus;
        message?: string;
      }>,
    getDetail: (args: TrackerIssueRefArgs) =>
      ipcRenderer.invoke("tracker-issues:get-detail", args) as Promise<{
        ok: boolean;
        detail?: TrackerIssueDetail;
        message?: string;
      }>,
    kickoff: (args: TrackerIssueKickoffArgs) =>
      ipcRenderer.invoke("tracker-issues:kickoff", args) as Promise<{
        ok: boolean;
        result?: TrackerIssueKickoffResult;
        message?: string;
      }>,
    attachStaveTask: (args: TrackerIssueAttachStaveTaskArgs) =>
      ipcRenderer.invoke("tracker-issues:attach-stave-task", args) as Promise<{
        ok: boolean;
        link?: TrackerIssueStaveLink | null;
        message?: string;
      }>,
    setSurfaceVisible: (args: TrackerIssuesSurfaceVisibleArgs) =>
      ipcRenderer.invoke("tracker-issues:set-surface-visible", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    configure: (args: TrackerIssuesSettings) =>
      ipcRenderer.invoke("tracker-issues:configure", args) as Promise<{
        ok: boolean;
        status?: TrackerIssuesPublicStatus;
        message?: string;
      }>,
    onStatus: (listener: (payload: TrackerIssuesPublicStatus) => void) => {
      trackerIssuesStatusSubscribers.add(listener);
      return () => {
        trackerIssuesStatusSubscribers.delete(listener);
      };
    },
    onCacheUpdated: (
      listener: (payload: { source: TrackerSourceId }) => void,
    ) => {
      trackerIssuesCacheUpdatedSubscribers.add(listener);
      return () => {
        trackerIssuesCacheUpdatedSubscribers.delete(listener);
      };
    },
    onKickoffUpdated: (listener: (payload: TrackerIssueStaveLink) => void) => {
      trackerIssuesKickoffUpdatedSubscribers.add(listener);
      return () => {
        trackerIssuesKickoffUpdatedSubscribers.delete(listener);
      };
    },
  },
  // The email and API token are write-only: `setCredential` sends them and
  // every reply carries a public status, so no reader is exposed here.
  jiraConnector: {
    getStatus: () =>
      ipcRenderer.invoke("jira-connector:get-status") as Promise<{
        ok: boolean;
        status: JiraConnectorPublicStatus;
        message?: string;
      }>,
    configure: (args: JiraConnectorSettings) =>
      ipcRenderer.invoke("jira-connector:configure", args) as Promise<{
        ok: boolean;
        status: JiraConnectorPublicStatus;
        message?: string;
      }>,
    setCredential: (args: JiraConnectorSetCredentialArgs) =>
      ipcRenderer.invoke("jira-connector:set-credential", args) as Promise<{
        ok: boolean;
        status: JiraConnectorPublicStatus;
        message?: string;
      }>,
    clearCredential: () =>
      ipcRenderer.invoke("jira-connector:clear-credential") as Promise<{
        ok: boolean;
        status: JiraConnectorPublicStatus;
        message?: string;
      }>,
    testConnection: () =>
      ipcRenderer.invoke("jira-connector:test-connection", {}) as Promise<{
        ok: boolean;
        status: JiraConnectorPublicStatus;
        message?: string;
      }>,
  },
  taskControl: {
    deletePermanently: async (args: BridgeTaskControlArgs) => BridgeTaskControlResultSchema.parse(await ipcRenderer.invoke("task-control:delete-permanently", BridgeTaskControlArgsSchema.parse(args))),
    archive: async (args: BridgeArchiveArgs) => BridgeArchiveResultSchema.parse(await ipcRenderer.invoke("task-control:archive", BridgeArchiveArgsSchema.parse(args))),
    previewStop: async (args: BridgeStopPreviewArgs) => BridgeStopPreviewResultSchema.parse(await ipcRenderer.invoke("task-control:preview-stop", BridgeStopPreviewArgsSchema.parse(args))),
    stopChildren: async (args: BridgeTaskControlArgs) => BridgeStopChildrenResultSchema.parse(await ipcRenderer.invoke("task-control:stop-children", BridgeTaskControlArgsSchema.parse(args))),
    takeOver: (args: { workspaceId: string; taskId: string }) =>
      ipcRenderer.invoke("task-control:take-over", args) as Promise<{
        ok: boolean;
        workspaceId?: string;
        taskId?: string;
        released?: boolean;
        craneReceiptPending?: boolean;
        message?: string;
      }>,
    stop: (args: { workspaceId: string; taskId: string }) =>
      ipcRenderer.invoke("task-control:stop", args) as Promise<{
        ok: boolean;
        workspaceId?: string;
        taskId?: string;
        stopped?: boolean;
        turnId?: string;
        message?: string;
      }>,
  },
  agentRuns: agentRunsApi,
  wakeUps: wakeUpsApi,
  tars: tarsApi,
  agents: agentsApi,
  automations: {
    setProviderTimeout: (args: { providerTimeoutMs: number }) =>
      ipcRenderer.invoke("automations:set-provider-timeout", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    list: () =>
      ipcRenderer.invoke("automations:list") as Promise<{
        ok: boolean;
        snapshot: AutomationSnapshot;
        message?: string;
      }>,
    create: (input: AutomationUpsertInput) =>
      ipcRenderer.invoke("automations:create", input) as Promise<{
        ok: boolean;
        automation: AutomationSpec | null;
        message?: string;
      }>,
    update: (args: { id: string; input: AutomationUpsertInput }) =>
      ipcRenderer.invoke("automations:update", args) as Promise<{
        ok: boolean;
        automation: AutomationSpec | null;
        message?: string;
      }>,
    remove: (args: { id: string }) =>
      ipcRenderer.invoke("automations:remove", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    setEnabled: (args: { id: string; enabled: boolean }) =>
      ipcRenderer.invoke("automations:set-enabled", args) as Promise<{
        ok: boolean;
        automation: AutomationSpec | null;
        message?: string;
      }>,
    runNow: (args: { id: string }) =>
      ipcRenderer.invoke("automations:run-now", args) as Promise<{
        ok: boolean;
        run: AutomationRun | null;
        message?: string;
      }>,
    createInformationResource: (input: AutomationInformationResourceCreateInput) =>
      ipcRenderer.invoke(
        "automations:create-information-resource",
        input,
      ) as Promise<{
        ok: boolean;
        option: WorkspaceInformationReferenceOption | null;
        deduplicated?: boolean;
        message?: string;
      }>,
    listInformationReferences: (args: { workspaceId: string }) =>
      ipcRenderer.invoke(
        "automations:list-information-references",
        args,
      ) as Promise<{
        ok: boolean;
        options: WorkspaceInformationReferenceOption[];
        message?: string;
      }>,
  },
  lsp: {
    syncDocument: (args: {
      rootPath: string;
      languageId: "python";
      filePath: string;
      documentLanguageId: string;
      text: string;
      version: number;
      commandOverride?: string;
    }) => ipcRenderer.invoke("lsp:sync-document", args),
    closeDocument: (args: {
      rootPath: string;
      languageId: "python";
      filePath: string;
    }) => ipcRenderer.invoke("lsp:close-document", args),
    hover: (args: {
      rootPath: string;
      languageId: "python";
      filePath: string;
      line: number;
      character: number;
      commandOverride?: string;
    }) => ipcRenderer.invoke("lsp:hover", args),
    completion: (args: {
      rootPath: string;
      languageId: "python";
      filePath: string;
      line: number;
      character: number;
      commandOverride?: string;
    }) => ipcRenderer.invoke("lsp:completion", args),
    definition: (args: {
      rootPath: string;
      languageId: "python";
      filePath: string;
      line: number;
      character: number;
      commandOverride?: string;
    }) => ipcRenderer.invoke("lsp:definition", args),
    stopSessions: (args: { rootPath?: string }) =>
      ipcRenderer.invoke("lsp:stop-sessions", args),
    subscribeEvents: (listener: (payload: LspEventPayload) => void) => {
      lspEventSubscribers.add(listener);
      return () => {
        lspEventSubscribers.delete(listener);
      };
    },
  },
  eslint: {
    lint: (args: { rootPath: string; filePath: string; text: string }) =>
      ipcRenderer.invoke("eslint:lint", args),
    fix: (args: { rootPath: string; filePath: string; text: string }) =>
      ipcRenderer.invoke("eslint:fix", args),
  },
  diagnostics: {
    reportRendererIssue: (args: {
      scope: string;
      context: string;
      message: string;
      stack?: string;
      metadata?: Record<string, string>;
    }) => ipcRenderer.invoke("diagnostics:report-renderer-issue", args),
  },
  terminal: {
    runCommand: (args: TerminalRunArgs) =>
      ipcRenderer.invoke("terminal:run-command", args),
    createSession: (args: TerminalCreateSessionArgs) =>
      ipcRenderer.invoke("terminal:create-session", args),
    createCliSession: (args: CliSessionCreateSessionArgs) =>
      ipcRenderer.invoke("terminal:create-cli-session", args),
    createCursorChatId: (args: { cwd: string; cursorBinaryPath?: string }) =>
      ipcRenderer.invoke("terminal:create-cursor-chat-id", args),
    writeSession: (args: { sessionId: string; input: string }) =>
      ipcRenderer.invoke("terminal:write-session", args),
    ackSessionOutput: (args: {
      sessionId: string;
      attachmentId: string;
      acknowledgedBytes: number;
    }) => ipcRenderer.invoke("terminal:ack-session-output", args),
    readSession: (args: { sessionId: string }) =>
      ipcRenderer.invoke("terminal:read-session", args),
    subscribeSessionOutput: (
      listener: (payload: TerminalSessionOutputPayload) => void,
    ) => {
      terminalSessionOutputSubscribers.add(listener);
      return () => {
        terminalSessionOutputSubscribers.delete(listener);
      };
    },
    subscribeSessionExit: (
      listener: (payload: TerminalSessionExitPayload) => void,
    ) => {
      terminalSessionExitSubscribers.add(listener);
      return () => {
        terminalSessionExitSubscribers.delete(listener);
      };
    },
    subscribeSessionStatus: (
      listener: (payload: TerminalSessionStatusPayload) => void,
    ) => {
      terminalSessionStatusSubscribers.add(listener);
      return () => {
        terminalSessionStatusSubscribers.delete(listener);
      };
    },
    setSessionDeliveryMode: (args: {
      sessionId: string;
      deliveryMode: "poll" | "push";
    }) => ipcRenderer.invoke("terminal:set-session-delivery-mode", args),
    resizeSession: (args: { sessionId: string; cols: number; rows: number }) =>
      ipcRenderer.invoke("terminal:resize-session", args),
    closeSession: (args: { sessionId: string }) =>
      ipcRenderer.invoke("terminal:close-session", args),
    attachSession: (args: {
      sessionId: string;
      deliveryMode: "poll" | "push";
    }) => ipcRenderer.invoke("terminal:attach-session", args),
    detachSession: (args: { sessionId: string; attachmentId?: string }) =>
      ipcRenderer.invoke("terminal:detach-session", args),
    resumeSessionStream: (args: { sessionId: string; attachmentId: string }) =>
      ipcRenderer.invoke("terminal:resume-session-stream", args),
    getSlotState: (args: { slotKey: string }) =>
      ipcRenderer.invoke("terminal:get-slot-state", args),
    getSessionResumeInfo: (args: { sessionId: string }) =>
      ipcRenderer.invoke("terminal:get-session-resume-info", args),
    closeSessionsBySlotPrefix: (args: { prefix: string }) =>
      ipcRenderer.invoke("terminal:close-sessions-by-slot-prefix", args),
  },
  notifications: {
    subscribeNativeResolved: (listener: (payload: NativeNotificationResolved) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        const parsed = NativeNotificationResolvedSchema.safeParse(payload);
        if (parsed.success) listener(parsed.data);
      };
      ipcRenderer.on("notifications:native-resolved", handler);
      return () => { ipcRenderer.removeListener("notifications:native-resolved", handler); };
    },
    setActionsEnabled: (args: { enabled: boolean }) => ipcRenderer.invoke("notifications:set-actions-enabled", args),
    showNative: (args: {
      notificationId: string;
      title: string;
      body: string;
      suppress?: boolean;
    }) => ipcRenderer.invoke("notifications:show-native", args),
    setBadge: (args: { count: number }) =>
      ipcRenderer.invoke("notifications:set-badge", args),
    subscribeNativeClick: (
      listener: (payload: NativeNotificationClickPayload) => void,
    ) => {
      nativeNotificationClickSubscribers.add(listener);
      return () => {
        nativeNotificationClickSubscribers.delete(listener);
      };
    },
  },
  tooling: {
    checkBrowseConnection: async () => BrowseConnectionStatusSchema.parse(await ipcRenderer.invoke("tooling:browse-status", {})),
    getStatus: (args: ToolingStatusRequest) =>
      ipcRenderer.invoke(
        "tooling:get-status",
        args,
      ) as Promise<ToolingStatusSnapshot>,
    syncOriginMain: (args: { cwd?: string }) =>
      ipcRenderer.invoke(
        "tooling:sync-origin-main",
        args,
      ) as Promise<SyncOriginMainResult>,
    getAppUpdateStatus: () =>
      ipcRenderer.invoke(
        "tooling:get-app-update-status",
      ) as Promise<AppUpdateStatusSnapshot>,
    installAppUpdateAndRestart: () =>
      ipcRenderer.invoke(
        "tooling:install-app-update-and-restart",
      ) as Promise<AppUpdateInstallResult>,
  },
  scripts: scriptsApi,
  sourceControl: {
    checkoutWorkspacePr: (args: import("../src/lib/workspace-pr-checkout").WorkspacePrCheckoutArgs) =>
      ipcRenderer.invoke("scm:checkout-workspace-pr", args) as Promise<import("../src/lib/workspace-pr-checkout").WorkspacePrCheckoutResult>,
    createWorktree: (args: import("../src/lib/git-worktree-creation").GitWorktreeCreateArgs) =>
      ipcRenderer.invoke("scm:create-worktree", args) as Promise<import("../src/lib/git-worktree-creation").WorktreeCreationFailure | null>,
    seedWorktreeDependencies: (args: import("../src/lib/worktree-dependencies").WorktreeDependenciesArgs) =>
      ipcRenderer.invoke("scm:seed-worktree-dependencies", args) as Promise<import("../src/lib/worktree-dependencies").WorktreeDependenciesResult>,
    getStatus: (args: ScmStatusArgs) =>
      ipcRenderer.invoke("scm:status", args),
    stageAll: (args: { cwd?: string }) =>
      ipcRenderer.invoke("scm:stage-all", args),
    unstageAll: (args: { cwd?: string }) =>
      ipcRenderer.invoke("scm:unstage-all", args),
    commit: (args: ScmCommitArgs) => ipcRenderer.invoke("scm:commit", args),
    tryAutoFixLint: (args: { cwd?: string; paths?: string[] }) =>
      ipcRenderer.invoke("scm:try-auto-fix-lint", args) as Promise<{
        ok: boolean;
        fixAttempted: boolean;
        eslintOk?: boolean;
        prettierOk?: boolean;
        stderr: string;
      }>,
    stageFile: (args: { path: string; oldPath?: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:stage-file", args),
    stageFiles: (args: { paths: string[]; cwd?: string }) =>
      ipcRenderer.invoke("scm:stage-files", args),
    unstageFile: (args: { path: string; oldPath?: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:unstage-file", args),
    discardFile: (args: { path: string; oldPath?: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:discard-file", args),
    getDiff: (args: { path: string; oldPath?: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:diff", args),
    getGraph: (args: {
      cwd?: string;
      limit?: number;
      skip?: number;
      scope?: string;
      refs?: string[];
      includeRepositoryState?: boolean;
    }) => ipcRenderer.invoke("scm:graph", args),
    getCommitDetails: (args: { hash: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:commit-details", args),
    getCommitFiles: (args: { hash: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:commit-files", args),
    getCommitDiff: (args: {
      hash: string;
      path: string;
      oldPath?: string;
      cwd?: string;
    }) => ipcRenderer.invoke("scm:commit-diff", args),
    getReviewDiff: (args: ScmReviewDiffArgs) => ipcRenderer.invoke("scm:review-diff", args),
    getReviewFileDiff: (args: ScmReviewFileDiffArgs) => ipcRenderer.invoke("scm:review-file-diff", args),
    getHistory: (args: { cwd?: string; limit?: number }) =>
      ipcRenderer.invoke("scm:history", args),
    listBranches: (args: { cwd?: string; refreshRemote?: boolean }) =>
      ipcRenderer.invoke("scm:list-branches", args),
    fetchBranch: (args: { cwd?: string; branch?: string }) =>
      ipcRenderer.invoke("scm:fetch-branch", args),
    createBranch: (args: { name: string; cwd?: string; from?: string }) =>
      ipcRenderer.invoke("scm:create-branch", args),
    checkoutBranch: (args: { name: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:checkout-branch", args),
    checkoutDefaultBranchDetached: (args: { cwd?: string }) =>
      ipcRenderer.invoke("scm:checkout-default-branch-detached", args),
    pullBranch: (args: { cwd?: string; branch?: string }) =>
      ipcRenderer.invoke("scm:pull-branch", args),
    mergeBranch: (args: { branch: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:merge-branch", args),
    rebaseBranch: (args: { branch: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:rebase-branch", args),
    cherryPick: (args: { commit: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:cherry-pick", args),
    revert: (args: { commit: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:revert", args),
    reset: (args: {
      commit: string;
      mode: "soft" | "mixed" | "hard";
      cwd?: string;
    }) => ipcRenderer.invoke("scm:reset", args),
    createTag: (args: {
      name: string;
      commit?: string;
      message?: string;
      cwd?: string;
    }) => ipcRenderer.invoke("scm:create-tag", args),
    deleteTag: (args: { name: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:delete-tag", args),
    renameBranch: (args: { from: string; to: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:rename-branch", args),
    deleteBranch: (args: { name: string; force?: boolean; cwd?: string }) =>
      ipcRenderer.invoke("scm:delete-branch", args),
    push: (args: {
      branch?: string;
      remote?: string;
      force?: boolean;
      cwd?: string;
    }) => ipcRenderer.invoke("scm:push", args),
    createPR: (args: {
      source?: PrPublishSource;
      title: string;
      body?: string;
      baseBranch?: string;
      draft?: boolean;
      autoMerge?: boolean;
      mergeMethod?: "default" | "merge" | "squash" | "rebase";
      cwd?: string;
    }) =>
      ipcRenderer.invoke("scm:create-pr", args) as Promise<{
        ok: boolean;
        prUrl?: string;
        autoMergeEnabled?: boolean;
        autoMergeUnsupported?: boolean;
        merged?: boolean;
        existingPrUrl?: string;
        sourceChanged?: boolean;
        stderr?: string;
      }>,
    getRepoMergeSettings: (args: { cwd?: string; prUrl?: string }) =>
      ipcRenderer.invoke("scm:get-repo-merge-settings", args) as Promise<{
        ok: boolean;
        squashMergeAllowed?: boolean;
        mergeCommitAllowed?: boolean;
        rebaseMergeAllowed?: boolean;
        autoMergeAllowed?: boolean;
        stderr: string;
      }>,
    getPrStack: async (args: GetPrStackArgs) =>
      GetPrStackResultSchema.parse(await ipcRenderer.invoke("scm:get-pr-stack", GetPrStackArgsSchema.parse(args))),
    retargetPrStack: async (args: RetargetPrStackArgs) =>
      RetargetPrStackResultSchema.parse(await ipcRenderer.invoke("scm:retarget-pr-stack", RetargetPrStackArgsSchema.parse(args))),
    getPrStatus: (args: { cwd?: string }) =>
      ipcRenderer.invoke("scm:get-pr-status", args) as Promise<{
        ok: boolean;
        pr: {
          number: number;
          title: string;
          state: "OPEN" | "CLOSED" | "MERGED";
          isDraft: boolean;
          url: string;
          reviewDecision: string | null;
          mergeable: string;
          mergeStateStatus: string;
          checksRollup: "SUCCESS" | "FAILURE" | "PENDING" | null;
          checks?: {
            total: number;
            passed: number;
            failed: number;
            pending: number;
            failedNames?: string[];
            pendingNames?: string[];
          };
          mergedAt: string | null;
          baseRefName: string;
          headRefName: string;
          headRefOid?: string | null;
        } | null;
        stderr?: string;
      }>,
    getPrStatusForUrl: (args: { url: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:get-pr-status-for-url", args) as Promise<{
        ok: boolean;
        pr: {
          number: number;
          title: string;
          state: "OPEN" | "CLOSED" | "MERGED";
          isDraft: boolean;
          url: string;
          reviewDecision: string | null;
          mergeable: string;
          mergeStateStatus: string;
          checksRollup: "SUCCESS" | "FAILURE" | "PENDING" | null;
          checks?: {
            total: number;
            passed: number;
            failed: number;
            pending: number;
            failedNames?: string[];
            pendingNames?: string[];
          };
          mergedAt: string | null;
          baseRefName: string;
          headRefName: string;
          headRefOid?: string | null;
        } | null;
        stderr?: string;
      }>,
    fetchPrContextIndex: (args: { prUrl: string; cwd?: string }) =>
      ipcRenderer.invoke("scm:fetch-pr-context-index", args) as Promise<{
        ok: boolean;
        index: PrContextIndex | null;
        stderr: string;
      }>,
    fetchPrCheckLogs: (args: {
      prUrl: string;
      headSha: string;
      checkIds: number[];
      cwd?: string;
    }) =>
      ipcRenderer.invoke("scm:fetch-pr-check-logs", args) as Promise<{
        ok: boolean;
        excerpts: PrCheckLogExcerpt[];
        stderr: string;
      }>,
    listGitHubPrs: (args: {
      kind: GitHubPrInboxKind;
      limit?: number;
      cwd?: string;
    }) =>
      ipcRenderer.invoke(
        "scm:list-github-prs",
        args,
      ) as Promise<GitHubPrInboxResult>,
    getGitHubPrReviewDetail: (args: { prUrl: string; cwd?: string }) =>
      ipcRenderer.invoke(
        "scm:get-github-pr-review-detail",
        args,
      ) as Promise<GitHubPrReviewDetailResult>,
    gitHubPrActivity: ((args) =>
      ipcRenderer.invoke("scm:github-pr-activity", args)) satisfies GitHubPrActivityRequest,
    prManage: ((args) =>
      ipcRenderer.invoke("scm:pr-manage", args)) satisfies GitHubPrManageRequest,
    submitGitHubPrReview: (args: {
      prUrl: string;
      expectedHeadOid: string;
      event: GitHubPrReviewEvent;
      body?: string;
      cwd?: string;
    }) =>
      ipcRenderer.invoke(
        "scm:submit-github-pr-review",
        args,
      ) as Promise<GitHubPrReviewSubmitResult>,
    setPrReady: (args: { cwd?: string; prUrl?: string }) =>
      ipcRenderer.invoke("scm:set-pr-ready", args) as Promise<{
        ok: boolean;
        code?: number;
        stdout?: string;
        stderr?: string;
      }>,
    mergePr: (args: {
      method?: "default" | "merge" | "squash" | "rebase";
      expectedHeadOid?: string | null;
      prUrl?: string;
      cwd?: string;
    }) =>
      ipcRenderer.invoke("scm:merge-pr", args) as Promise<{
        ok: boolean;
        code?: number;
        stdout?: string;
        stderr?: string;
        merged?: boolean;
        mergeMethod?: "merge" | "squash" | "rebase";
        remoteBranchDeleted?: boolean;
        warning?: string;
      }>,
    updatePrBranch: (args: { cwd?: string; prUrl?: string }) =>
      ipcRenderer.invoke("scm:update-pr-branch", args) as Promise<{
        ok: boolean;
        code?: number;
        stdout?: string;
        stderr?: string;
        remoteUpdated?: boolean;
        localSynced?: boolean;
        warning?: string;
      }>,
  },
  window: {
    minimize: () => ipcRenderer.invoke("window:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("window:toggle-maximize"),
    close: () => ipcRenderer.invoke("window:close"),
    confirmAppQuit: () =>
      ipcRenderer.invoke("window:confirm-app-quit") as Promise<{ ok: boolean }>,
    cancelAppQuit: () =>
      ipcRenderer.invoke("window:cancel-app-quit") as Promise<{ ok: boolean }>,
    isMaximized: () => ipcRenderer.invoke("window:is-maximized"),
    subscribeFullScreenChanges: (listener: (fullScreen: boolean) => void) => {
      // A transition or disposal supersedes the initial asynchronous snapshot.
      let pending = true;
      const onChange = (_event: Electron.IpcRendererEvent, fullScreen: boolean) => {
        pending = false;
        listener(fullScreen);
      };
      ipcRenderer.on("window:full-screen-changed", onChange);
      void ipcRenderer.invoke("window:is-full-screen").then(
        (value) => { if (pending) listener(value); },
        () => { /* Keep the native corner reserved if the window has closed. */ },
      );
      return () => {
        pending = false;
        ipcRenderer.removeListener("window:full-screen-changed", onChange);
      };
    },
    setLocale: (args: { locale: "en" | "ko" }) =>
      ipcRenderer.invoke("window:set-locale", args) as Promise<{
        ok: boolean;
        locale?: "en" | "ko";
      }>,
    getGpuStatus: () =>
      ipcRenderer.invoke("window:get-gpu-status") as Promise<{
        hardwareAccelerationEnabled: boolean;
        featureStatus: Record<string, string>;
      }>,
    subscribeZoomChanges: (
      listener: (payload: { factor: number; percent: number }) => void,
    ) => {
      zoomChangeSubscribers.add(listener);
      return () => {
        zoomChangeSubscribers.delete(listener);
      };
    },
    subscribeCloseShortcut: (listener: () => void) => {
      closeShortcutSubscribers.add(listener);
      return () => {
        closeShortcutSubscribers.delete(listener);
      };
    },
    subscribeAppQuitRequested: (listener: () => void) => {
      appQuitRequestSubscribers.add(listener);
      return () => {
        appQuitRequestSubscribers.delete(listener);
      };
    },
  },
  mcpApp: {
    describe: (args: { viewId: string }) =>
      ipcRenderer.invoke("mcp-app:describe", args) as Promise<McpAppViewDescribeResponse>,
    request: (args: McpAppViewRequestArgs) =>
      ipcRenderer.invoke("mcp-app:request", args) as Promise<McpAppViewRequestResponse>,
  },
  inlineRender: {
    describe: (args: { renderId: string }) =>
      ipcRenderer.invoke("inline-render:describe", args),
    readSource: (args: { renderId: string }) =>
      ipcRenderer.invoke("inline-render:read-source", args),
    saveAs: (args: { renderId: string }) =>
      ipcRenderer.invoke("inline-render:save-as", args),
    setModelContext: (args: {
      renderId: string;
      context: { text: string | null; structured: unknown } | null;
    }) => ipcRenderer.invoke("inline-render:set-model-context", args),
    readModelContext: (args: { renderId: string }) =>
      ipcRenderer.invoke("inline-render:read-model-context", args),
    listTaskModelContexts: (args: { workspaceId: string | null; taskId: string }) =>
      ipcRenderer.invoke("inline-render:list-task-model-contexts", args),
    setPreviewContext: (args: {
      networkPolicy: "open" | "cdn" | "blocked";
      theme: { appearance: "light" | "dark"; variables: Record<string, string> } | null;
    }) => ipcRenderer.invoke("inline-render:set-preview-context", args),
  },
  toolImages: {
    read: (args: { imageId: string }) =>
      ipcRenderer.invoke("tool-images:read", args),
  },
  shell: {
    openExternal: (args: { url: string }) =>
      ipcRenderer.invoke("shell:open-external", args),
    showInFinder: (args: { path: string }) =>
      ipcRenderer.invoke("shell:show-in-finder", args),
    openInVSCode: (args: { path: string }) =>
      ipcRenderer.invoke("shell:open-in-vscode", args),
    openInTerminal: (args: { path: string }) =>
      ipcRenderer.invoke("shell:open-in-terminal", args),
    openInGhostty: (args: { path: string }) =>
      ipcRenderer.invoke("shell:open-in-ghostty", args),
  },
  workspaceCleanup: {
    onChanged: (listener: (event: { workspaceId: string; repositoryPath: string }) => void) => {
      const handler = (_event: unknown, payload: unknown) => { const parsed = WorkspaceCleanupChangedSchema.safeParse(payload); if (parsed.success) listener(parsed.data); };
      ipcRenderer.on("workspace:cleanup-changed", handler);
      return () => { ipcRenderer.removeListener("workspace:cleanup-changed", handler); };
    },
    listArchived: async () => WorkspaceCleanupRowSchema.array().parse(await ipcRenderer.invoke("workspace:cleanup-archives")),
    list: async (args = {}) => WorkspaceCleanupListResultSchema.parse(await ipcRenderer.invoke("workspace:cleanup-list", WorkspaceCleanupListArgsSchema.parse(args))),
    cancelList: async (requestId: string) => { await ipcRenderer.invoke("workspace:cleanup-cancel-list", WorkspaceCleanupRequestIdSchema.parse(requestId)); },
    trashLeftover: async (args: WorkspaceCleanupTrashArgs) => WorkspaceCleanupTrashResultSchema.parse(await ipcRenderer.invoke("workspace:cleanup-trash-leftover", WorkspaceCleanupTrashArgsSchema.parse(args))),
    act: async (args: import("../src/lib/workspace-cleanup-contract").WorkspaceCleanupActArgs) => WorkspaceCleanupResultSchema.parse(await ipcRenderer.invoke("workspace:cleanup-act", WorkspaceCleanupActArgsSchema.parse(args))),
    removeSubAgentWorktree: async (args: import("../src/lib/workspace-cleanup-contract").SubAgentWorktreeRemoveArgs) => SubAgentWorktreeRemoveResultSchema.parse(await ipcRenderer.invoke("workspace:subagent-worktree-remove", SubAgentWorktreeRemoveArgsSchema.parse(args))),
    configure: async (policy: import("../src/lib/workspace-cleanup-contract").WorkspaceCleanupPolicy) => WorkspaceCleanupPolicySchema.parse(await ipcRenderer.invoke("workspace:cleanup-configure", WorkspaceCleanupPolicySchema.parse(policy))),
    runNow: async () => WorkspaceCleanupRunResultSchema.parse(await ipcRenderer.invoke("workspace:cleanup-run", {})),
    tidy: async (args: import("../src/lib/workspace-cleanup-contract").WorkspaceTidyArgs) => WorkspaceTidyReportSchema.parse(await ipcRenderer.invoke("workspace:cleanup-tidy", WorkspaceTidyArgsSchema.parse(args))),
    automaticTidy: async (change?: import("../src/lib/workspace-cleanup-contract").WorkspaceAutomaticTidyArgs) => WorkspaceAutomaticTidyResultSchema.parse(await ipcRenderer.invoke("workspace:cleanup-tidy-automatic", change ? WorkspaceAutomaticTidyArgsSchema.parse(change) : null)),
    diskUsage: async (args = {}) => WorkspaceDiskUsageReportSchema.parse(await ipcRenderer.invoke("workspace:disk-usage", WorkspaceDiskUsageArgsSchema.parse(args))),
  },
  workspaceExecution: {
    status: () => ipcRenderer.invoke("workspace:execution-status") as Promise<WorkspaceExecutionState[]>,
    update: (args: WorkspaceExecutionArgs) => ipcRenderer.invoke("workspace:execution", args) as Promise<WorkspaceExecutionResult>,
  },
  metrics: {
    getAppMetrics: () =>
      ipcRenderer.invoke("metrics:get-app-metrics") as Promise<{
        processes: Array<{
          pid: number;
          type: string;
          role:
            | "main"
            | "host-renderer"
            | "lens-guest"
            | "gpu"
            | "utility"
            | "other";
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
        systemMemory: { totalKB: number; freeKB: number } | null;
        uptimeSeconds: number;
      }>,
    getRendererMemory: async () => ({
      heap: process.getHeapStatistics(),
      process: await process.getProcessMemoryInfo(),
      blink: process.getBlinkMemoryInfo(),
    }),
  },
  storage: {
    getCleanupReport: () =>
      ipcRenderer.invoke("storage:get-cleanup-report") as Promise<{
        ok: boolean;
        report:
          | import("../src/lib/storage-cleanup/storage-cleanup-policy").StorageCleanupReport
          | null;
        error?: string;
      }>,
    runCleanup: (
      args: import("../src/lib/storage-cleanup/storage-cleanup-policy").StorageCleanupOptions,
    ) =>
      ipcRenderer.invoke("storage:run-cleanup", args) as Promise<{
        ok: boolean;
        result:
          | import("../src/lib/storage-cleanup/storage-cleanup-policy").StorageCleanupResult
          | null;
        error?: string;
      }>,
  },
  inlineCompletion: {
    request: (args: {
      prefix: string;
      suffix: string;
      filePath: string;
      language: string;
      maxTokens?: number;
      systemPromptOverride?: string;
      model?: string;
    }) =>
      ipcRenderer.invoke("inline-completion:request", args) as Promise<{
        ok: boolean;
        text: string;
        error?: string;
      }>,
    abort: () =>
      ipcRenderer.invoke("inline-completion:abort") as Promise<{ ok: boolean }>,
    available: () =>
      ipcRenderer.invoke("inline-completion:available") as Promise<{
        ok: boolean;
        available: boolean;
      }>,
  },
  lens: {
    ...lensReviewApi,
    listCredentials: () =>
      ipcRenderer.invoke("lens:list-credentials") as Promise<{
        ok: boolean;
        credentials: LensCredentialMetadata[];
        message?: string;
      }>,
    upsertCredential: (args: LensCredentialUpsertInput) =>
      ipcRenderer.invoke("lens:upsert-credential", args) as Promise<{
        ok: boolean;
        credential?: LensCredentialMetadata;
        message?: string;
      }>,
    deleteCredential: (args: { id: string }) =>
      ipcRenderer.invoke("lens:delete-credential", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    setSecurityConfig: (args: LensSecurityConfig) =>
      ipcRenderer.invoke("lens:set-security-config", args) as Promise<{
        ok: boolean;
        config?: LensSecurityConfig;
        message?: string;
      }>,
    respondCdpApproval: async (args: LensCdpApprovalResponse) => {
      const result = (await ipcRenderer.invoke(
        "lens:respond-cdp-approval",
        args,
      )) as {
        ok: boolean;
        message?: string;
      };
      forgetPendingLensCdpApproval(args.requestId);
      return result;
    },
    openSession: (
      args: LensSessionProfileArgs & { lensSessionId: string; url?: string },
    ) =>
      ipcRenderer.invoke("lens:open-session", args) as Promise<{
        ok: boolean;
        /**
         * True when this call is what brought the session into existence.
         *
         * Either way the session is live by the time this resolves: main asks
         * this window for the guest page and waits for the bind before
         * answering.
         */
        created?: boolean;
        session?: LensSessionDescriptor;
        message?: string;
      }>,
    bindGuest: (
      args: LensSessionProfileArgs & {
        lensSessionId: string;
        guestWebContentsId: number;
        managedByMcp?: boolean;
      },
    ) =>
      ipcRenderer.invoke("lens:bind-guest", args) as Promise<{
        ok: boolean;
        created?: boolean;
        message?: string;
      }>,
    closeSession: (args: { workspaceId: string; lensSessionId: string }) =>
      ipcRenderer.invoke("lens:close-session", args) as Promise<{
        ok: boolean;
        closed?: boolean;
      }>,
    listSessions: (args: { workspaceId?: string }) =>
      ipcRenderer.invoke("lens:list-sessions", args) as Promise<{
        ok: boolean;
        sessions?: LensSessionDescriptor[];
      }>,
    setSleeping: (args: { workspaceId: string; lensSessionId: string; sleeping: boolean }) => ipcRenderer.invoke("lens:set-sleeping", args) as Promise<{ ok: boolean; message?: string }>,
    setKeepActive: (args: { workspaceId: string; lensSessionId: string; keepActive: boolean }) =>
      ipcRenderer.invoke("lens:set-keep-active", args) as Promise<{ ok: boolean; message?: string }>,
    releaseWorkspaceGuests: (args: { workspaceId: string }) =>
      ipcRenderer.invoke("lens:release-workspace-guests", args) as Promise<{
        ok: boolean;
        released: number;
        message?: string;
      }>,
    clearSessionData: (args: LensSessionProfileArgs) =>
      ipcRenderer.invoke("lens:clear-session-data", args) as Promise<{
        ok: boolean;
        sessionScope?: LensSessionProfileArgs["sessionScope"];
        message?: string;
      }>,
    setPresented: (args: {
      workspaceId: string;
      lensSessionId?: string;
      presented: boolean;
    }) =>
      ipcRenderer.invoke("lens:set-presented", args) as Promise<{
        ok: boolean;
      }>,
    getHostZoomFactor: () => webFrame.getZoomFactor(),
    setViewportSize: (args: LensViewportArgs) =>
      ipcRenderer.invoke("lens:set-viewport-size", args) as Promise<{ ok: boolean; viewport?: LensViewport }>,
    subscribeFindShortcut: (listener: (payload: LensFindShortcutPayload) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: LensFindShortcutPayload) => listener(payload);
      ipcRenderer.on("lens:find-shortcut", handler);
      return () => { ipcRenderer.removeListener("lens:find-shortcut", handler); };
    },
    subscribeGuestViewport: (listener: (payload: LensGuestViewportRequest) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: LensGuestViewportRequest) => listener(payload);
      ipcRenderer.on("lens:guest-viewport", handler);
      return () => { ipcRenderer.removeListener("lens:guest-viewport", handler); };
    },
    reportGuestViewport: (payload: LensGuestViewportResult) => {
      ipcRenderer.send("lens:guest-viewport-result", payload);
    },
    subscribeCapturePaint: (listener: (payload: LensCapturePaintRequest) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: LensCapturePaintRequest) => listener(payload);
      ipcRenderer.on("lens:capture-paint", handler);
      return () => { ipcRenderer.removeListener("lens:capture-paint", handler); };
    },
    reportCapturePaint: (payload: LensCapturePaintResult) => {
      ipcRenderer.send("lens:capture-paint-result", payload);
    },
    reportGuestFocus: (payload: LensGuestFocusResultPayload) => {
      ipcRenderer.send("lens:guest-focus-result", payload);
    },
    reportGuestFocusRestore: (payload: LensGuestFocusRestoreResultPayload) => {
      ipcRenderer.send("lens:guest-focus-restore-result", payload);
    },
    reportGuestMountFailure: (payload: {
      workspaceId: string;
      lensSessionId: string;
      message?: string;
    }) => {
      ipcRenderer.send("lens:guest-mount-failed", payload);
    },
    navigate: (args: {
      workspaceId: string;
      lensSessionId?: string;
      url: string;
    }) =>
      ipcRenderer.invoke("lens:navigate", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    goBack: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:go-back", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    goForward: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:go-forward", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    stop: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:stop", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    openDevTools: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:open-devtools", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    reload: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:reload", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    getState: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:get-state", args) as Promise<{
        ok: boolean;
        state?: {
          url: string;
          title: string;
          canGoBack: boolean;
          canGoForward: boolean;
          isLoading: boolean;
          faviconUrl?: string;
        };
        annotationModeActive?: boolean;
        boxInspectModeActive?: boolean;
        message?: string;
      }>,
    screenshot: (args: {
      workspaceId: string;
      lensSessionId?: string;
      options?: {
        fullPage?: boolean;
        clip?: { x: number; y: number; width: number; height: number };
        documentId?: string;
      };
    }) =>
      ipcRenderer.invoke("lens:screenshot", args) as Promise<{
        ok: boolean;
        dataUrl?: string;
        redactions?: number;
        documentId?: string;
        message?: string;
      }>,
    saveScreenshot: (args: {
      workspaceId: string;
      lensSessionId?: string;
      options?: {
        fullPage?: boolean;
        clip?: { x: number; y: number; width: number; height: number };
      };
    }) =>
      ipcRenderer.invoke("lens:save-screenshot", args) as Promise<{
        ok: boolean;
        path?: string;
        entry?: LensDownloadEntry;
        message?: string;
      }>,
    downloadUrl: (args: {
      workspaceId: string;
      lensSessionId?: string;
      url: string;
      filename?: string;
    }) =>
      ipcRenderer.invoke("lens:download-url", args) as Promise<{
        ok: boolean;
        entry?: LensDownloadEntry;
        message?: string;
      }>,
    downloadPageAssets: (args: {
      workspaceId: string;
      lensSessionId?: string;
    }) =>
      ipcRenderer.invoke("lens:download-page-assets", args) as Promise<{
        ok: boolean;
        assetUrls?: string[];
        entries?: LensDownloadEntry[];
        errors?: Array<{ url: string; message: string }>;
        message?: string;
      }>,
    listDownloads: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:list-downloads", args) as Promise<{
        ok: boolean;
        entries?: LensDownloadEntry[];
        message?: string;
      }>,
    getDom: (args: {
      workspaceId: string;
      lensSessionId?: string;
      selector?: string;
    }) =>
      ipcRenderer.invoke("lens:get-dom", args) as Promise<{
        ok: boolean;
        html?: string;
        message?: string;
      }>,
    evaluate: (args: {
      workspaceId: string;
      lensSessionId?: string;
      expression: string;
    }) =>
      ipcRenderer.invoke("lens:evaluate", args) as Promise<{
        ok: boolean;
        result?: unknown;
        message?: string;
      }>,
    getConsoleLog: (args: {
      workspaceId: string;
      lensSessionId?: string;
      limit?: number;
    }) =>
      ipcRenderer.invoke("lens:get-console-log", args) as Promise<{
        ok: boolean;
        entries?: BrowserConsoleEntry[];
        message?: string;
      }>,
    clearConsoleLog: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:clear-console-log", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    getConsoleEntryDetail: (args: {
      workspaceId: string;
      lensSessionId?: string;
      entryId: string;
    }) =>
      ipcRenderer.invoke("lens:get-console-entry-detail", args) as Promise<{
        ok: boolean;
        detail?: BrowserConsoleEntryDetail;
        message?: string;
      }>,
    getConsoleObjectProperties: (args: {
      workspaceId: string;
      lensSessionId?: string;
      entryId: string;
      objectHandle: string;
      limit?: number;
    }) =>
      ipcRenderer.invoke(
        "lens:get-console-object-properties",
        args,
      ) as Promise<{
        ok: boolean;
        properties?: BrowserConsoleObjectProperties;
        message?: string;
      }>,
    getNetworkLog: (args: {
      workspaceId: string;
      lensSessionId?: string;
      limit?: number;
    }) =>
      ipcRenderer.invoke("lens:get-network-log", args) as Promise<{
        ok: boolean;
        entries?: BrowserNetworkEntry[];
        message?: string;
      }>,
    clearNetworkLog: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:clear-network-log", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    getNetworkEntryDetail: (args: {
      workspaceId: string;
      lensSessionId?: string;
      entryId: string;
    }) =>
      ipcRenderer.invoke("lens:get-network-entry-detail", args) as Promise<{
        ok: boolean;
        detail?: BrowserNetworkEntryDetail;
        message?: string;
      }>,
    getNetworkBody: (args: {
      workspaceId: string;
      lensSessionId?: string;
      entryId: string;
      kind: "request" | "response";
    }) =>
      ipcRenderer.invoke("lens:get-network-body", args) as Promise<{
        ok: boolean;
        body?: BrowserNetworkBody;
        message?: string;
      }>,
    getDiagnosticsCaptureState: (args: {
      workspaceId: string;
      lensSessionId?: string;
    }) =>
      ipcRenderer.invoke(
        "lens:get-diagnostics-capture-state",
        args,
      ) as Promise<{
        ok: boolean;
        state?: LensDiagnosticsCaptureState;
        message?: string;
      }>,
    setDiagnosticsCapture: (args: {
      workspaceId: string;
      lensSessionId?: string;
      enabled: boolean;
    }) =>
      ipcRenderer.invoke("lens:set-diagnostics-capture", args) as Promise<{
        ok: boolean;
        state?: LensDiagnosticsCaptureState;
        message?: string;
      }>,
    startElementPicker: (args: {
      workspaceId: string;
      lensSessionId?: string;
      options?: { extractDebugSource?: boolean };
    }) =>
      ipcRenderer.invoke("lens:start-element-picker", args) as Promise<{
        ok: boolean;
        result?: ElementPickerResult;
        message?: string;
      }>,
    startAnnotationMode: (args: {
      workspaceId: string;
      lensSessionId?: string;
      options?: { extractDebugSource?: boolean; pinFloor?: number };
    }) =>
      ipcRenderer.invoke("lens:start-annotation-mode", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    stopAnnotationMode: (args: {
      workspaceId: string;
      lensSessionId?: string;
    }) =>
      ipcRenderer.invoke("lens:stop-annotation-mode", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    startBoxInspect: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:start-box-inspect", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    stopBoxInspect: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:stop-box-inspect", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    getAnnotations: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:get-annotations", args) as Promise<{
        ok: boolean;
        annotations?: LensAnnotation[];
        message?: string;
      }>,
    removeAnnotation: (args: {
      workspaceId: string;
      lensSessionId?: string;
      annotationId: string;
      documentId: string;
    }) =>
      ipcRenderer.invoke("lens:remove-annotation", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    clearAnnotations: (args: { workspaceId: string; lensSessionId?: string }) =>
      ipcRenderer.invoke("lens:clear-annotations", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    setElementStyle: (args: {
      workspaceId: string;
      lensSessionId?: string;
      annotationId: string;
      selector: string;
      patch: Record<string, string>;
      documentId: string;
    }) =>
      ipcRenderer.invoke("lens:set-element-style", args) as Promise<{
        ok: boolean;
        edits?: LensStyleEdit[];
        message?: string;
      }>,
    subscribeNavigationEvents: (
      listener: (payload: BrowserNavigationEventPayload) => void,
    ) => {
      lensNavigationEventSubscribers.add(listener);
      return () => {
        lensNavigationEventSubscribers.delete(listener);
      };
    },
    subscribeStateChangedEvents: (
      listener: (payload: LensStateChangedPayload) => void,
    ) => {
      lensStateChangedSubscribers.add(listener);
      return () => {
        lensStateChangedSubscribers.delete(listener);
      };
    },
    subscribeSessionClosed: (
      listener: (payload: LensSessionClosedPayload) => void,
    ) => {
      lensSessionClosedSubscribers.add(listener);
      return () => {
        lensSessionClosedSubscribers.delete(listener);
      };
    },
    subscribeGuestRequests: (
      listener: (payload: LensGuestRequiredPayload) => void,
    ) => {
      lensGuestRequiredSubscribers.add(listener);
      for (const payload of pendingLensGuestRequests.values()) {
        listener(payload);
      }
      pendingLensGuestRequests.clear();
      return () => {
        lensGuestRequiredSubscribers.delete(listener);
      };
    },
    subscribeGuestFocusRequests: (
      listener: (payload: LensGuestFocusRequestPayload) => void,
    ) => {
      lensGuestFocusSubscribers.add(listener);
      return () => {
        lensGuestFocusSubscribers.delete(listener);
      };
    },
    subscribeGuestFocusRestoreRequests: (
      listener: (payload: LensGuestFocusRestoreRequestPayload) => void,
    ) => {
      lensGuestFocusRestoreSubscribers.add(listener);
      return () => {
        lensGuestFocusRestoreSubscribers.delete(listener);
      };
    },
    subscribePresentationRequests: (
      listener: (payload: LensSessionPresentationRequestPayload) => void,
    ) => {
      lensSessionPresentationSubscribers.add(listener);
      for (const payload of pendingLensSessionPresentationRequests.values()) {
        listener(payload);
      }
      pendingLensSessionPresentationRequests.clear();
      return () => {
        lensSessionPresentationSubscribers.delete(listener);
      };
    },
    subscribeCdpApprovalRequests: (
      listener: (payload: LensCdpApprovalRequestPayload) => void,
    ) => {
      lensCdpApprovalRequestSubscribers.add(listener);
      for (const payload of pendingLensCdpApprovalRequests.values()) {
        const request = rememberPendingLensCdpApproval(payload);
        if (request) {
          listener(request);
        }
      }
      return () => {
        lensCdpApprovalRequestSubscribers.delete(listener);
      };
    },
    subscribeDownloadEvents: (
      listener: (payload: LensDownloadEventPayload) => void,
    ) => {
      lensDownloadEventSubscribers.add(listener);
      return () => {
        lensDownloadEventSubscribers.delete(listener);
      };
    },
    subscribeAnnotationEvents: (
      listener: (payload: LensAnnotationEventPayload) => void,
    ) => {
      lensAnnotationEventSubscribers.add(listener);
      return () => {
        lensAnnotationEventSubscribers.delete(listener);
      };
    },
    subscribeVisualCommentShortcutEvents: (
      listener: (payload: LensVisualCommentShortcutPayload) => void,
    ) => {
      lensVisualCommentShortcutSubscribers.add(listener);
      return () => {
        lensVisualCommentShortcutSubscribers.delete(listener);
      };
    },
    subscribeConsoleEvents: (
      listener: (payload: BrowserConsoleEventPayload) => void,
    ) => {
      lensConsoleEventSubscribers.add(listener);
      return () => {
        lensConsoleEventSubscribers.delete(listener);
      };
    },
    subscribeNetworkEvents: (
      listener: (payload: BrowserNetworkEventPayload) => void,
    ) => {
      lensNetworkEventSubscribers.add(listener);
      return () => {
        lensNetworkEventSubscribers.delete(listener);
      };
    },
  },
  secrets: {
    list: () =>
      ipcRenderer.invoke("secrets:list") as Promise<{
        ok: boolean;
        secrets: SecretMetadata[];
        message?: string;
      }>,
    upsert: (args: SecretUpsertInput) =>
      ipcRenderer.invoke("secrets:upsert", args) as Promise<{
        ok: boolean;
        secret?: SecretMetadata;
        message?: string;
      }>,
    delete: (args: { id: string }) =>
      ipcRenderer.invoke("secrets:delete", args) as Promise<{
        ok: boolean;
        message?: string;
      }>,
    reveal: (args: { id: string }) =>
      ipcRenderer.invoke("secrets:reveal", args) as Promise<{
        ok: boolean;
        value?: string;
        message?: string;
      }>,
  },
  secretRequests: secretRequestsApi,
  providerAccounts: providerAccountsApi,
  apiConnections: apiConnectionsApi,
});
