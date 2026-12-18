import type { PrPublishSource, ScmCommitArgs, ScmPrSource, ScmStatusArgs } from "../../src/lib/scm-pr-source";
import type { WorkspacePrPushReason } from "../../src/lib/workspace-pr-checkout";
import type { ProviderDecisionFailureReason, ProviderDecisionResponse } from "../../src/lib/providers/provider.types";
import type { BackgroundTaskRequest, BackgroundTaskResponse } from "../../src/lib/providers/background-tasks";
import type { GitHubPrActivityArgs, GitHubPrActivityResult } from "../../src/lib/github-pr-activity";
import type { GitHubPrManageArgs, GitHubPrManageResult } from "../../src/lib/github-pr-manage";
import type { GetPrStackArgs, GetPrStackResult, RetargetPrStackArgs, RetargetPrStackResult } from "../../src/lib/pull-request-stack";
import type { ProviderLiveTurns } from "../../src/lib/providers/live-turns";
import type { TurnSnapshotList, TurnSnapshotOwner, TurnSnapshotRestore, TurnSnapshotResult } from "../../src/lib/turn-snapshots";
import type { SubAgentWorktreeRemoveArgs, SubAgentWorktreeRemoveResult, WorkspaceCleanupActArgs, WorkspaceCleanupApi, WorkspaceCleanupPolicy } from "../../src/lib/workspace-cleanup-contract";
import type { McpAppViewRequestArgs, McpAppViewRequestResponse } from "../../src/lib/mcp-app/mcp-app-bridge";
import type { ProviderAccountLoginArgs } from "../../src/lib/providers/provider-accounts";
import type { DelegatedAgentRunStart, DelegatedAgentRunRead } from "../../src/lib/agent-runs/delegated-run";
import type { AgentRunDetail } from "../../src/lib/agent-runs/api";
import type { AgentInvokeResult, HostAgentAction } from "../../src/lib/agents/api";
import type { AgentHistoryRequest, AgentHistoryResponse } from "../../src/lib/providers/agent-history";
import type { WorkspaceExecutionArgs, WorkspaceExecutionResult, WorkspaceExecutionState } from "../../src/lib/performance/workspace-execution";
import type {
  CliSessionCreateSessionArgs,
  TerminalCreateSessionArgs,
  TerminalSessionOutputPayload,
} from "../../src/lib/terminal/types";
import type { HostServiceResourceMetrics } from "./resource-metrics";
import type { ScmReviewDiffArgs, ScmReviewDiffResult, ScmReviewFileDiffArgs, ScmReviewFileDiffResult } from "../../src/lib/review/review-diff-contract";
export type { HostServiceResourceMetrics } from "./resource-metrics";
import type { PromptEnhancementContext } from "../../src/lib/providers/prompt-enhancement-context";
import type { AskSideQuestionArgs, AskSideQuestionResponse } from "../../src/lib/side-chat/side-chat-ipc";
import type {
  PrCheckLogExcerpt,
  PrContextIndex,
} from "../../src/lib/pr-context";
import type {
  GitHubPrInboxKind,
  GitHubPrInboxResult,
  GitHubPrReviewDetailResult,
  GitHubPrReviewEvent,
  GitHubPrReviewSubmitResult,
} from "../../src/lib/github-pr-review";
import type {
  AgentRunChangedEvent,
  AgentRunInvokeResult,
} from "../../src/lib/agent-runs/api";
import type {
  CanonicalRetrievedContextPart,
  CodexAppServerSnapshotResponse,
  CodexModelCatalogResponse,
  CodexMcpOauthLoginResponse,
  CursorMcpOauthLoginResponse,
  CodexMcpResourceReadResponse,
  CodexThreadForkResponse,
  CodexThreadReadResponse,
  ClaudeContextUsageResponse,
  ClaudeFileRewindResponse,
  ClaudeInstalledPluginsResponse,
  ClaudeMcpOauthLoginResponse,
  ClaudeMcpStatusResponse,
  ClaudePluginReloadResponse,
  ClaudeSessionForkResponse,
  ProviderMutationResponse,
  CodexMcpStatusResponse,
  CodexMutationResponse,
  CodexPluginDetailResponse,
  CodexPluginInstallResponse,
  CodexReviewStartResponse,
  ProviderRuntimeOptions,
  ProviderModelCatalogResponse,
  ProviderAvailabilityResponse,
  ProviderSteerTurnResponse,
  RateLimitsSnapshotResponse,
} from "../../src/lib/providers/provider.types";
import type {
  RouteClassification,
  RouteClassificationRequest,
  UtilityInferenceContext,
  UtilityInferenceMetadata,
} from "../../src/lib/providers/utility-inference";
import type {
  ConnectedToolStatusRequest,
  ConnectedToolStatusResponse,
} from "../../src/lib/providers/connected-tool-status";
import type {
  ResolvedWorkspaceScript,
  ResolvedWorkspaceScriptsConfig,
  ScriptHookContext,
  ScriptTrigger,
  WorkspaceScriptEventEnvelope,
  WorkspaceScriptRunSource,
  WorkspaceScriptStatusEntry,
  WorkspaceScriptHookRunSummary,
} from "../../src/lib/workspace-scripts/types";
import type { WorkspaceListeningPortsResult } from "../../src/lib/workspace-scripts/listening-ports";
import type {
  BridgeEvent,
  ProviderCommandCatalogResult,
  StreamTurnArgs,
} from "../providers/types";
import type {
  SyncOriginMainRequest,
  SyncOriginMainResult,
  ToolingStatusRequest,
  ToolingStatusSnapshot,
} from "../../src/lib/tooling-status";
import type {
  PrePrReviewFinding,
  PrePrReviewProviderId,
} from "../../src/lib/source-control-review";
import type {
  CommandResult,
  DetachedCheckoutResult,
  SourceControlStatusItem,
} from "../main/types";
import type { WorkspaceInformationState } from "../../src/lib/workspace-information";
import type {
  SecondaryProviderCancelRequest,
  SecondaryProviderExecutionRequest,
  SecondaryProviderExecutionResult,
} from "../../src/lib/runs/secondary-run";
import type { LocalMcpTaskTurnUpdate } from "../../src/lib/local-mcp/task-turn-update";
import type {
  GraphCommitDetailsResult,
  GraphFileChange,
  GraphResult,
} from "../../src/lib/git-graph/types";
import type {
  McpServerConfigListRequest,
  McpServerConfigListResponse,
  McpServerConfigMutationApplyRequest,
  McpServerConfigMutationPreviewResponse,
  McpServerConfigMutationRequest,
  McpServerConfigMutationResponse,
} from "../../src/lib/providers/mcp-config.types";

export interface HostWorkspaceScriptRunEntryArgs {
  workspaceId: string;
  scriptEntry: ResolvedWorkspaceScript;
  repositoryPath: string;
  workspacePath: string;
  workspaceName: string;
  branch: string;
  source?: WorkspaceScriptRunSource;
  hookContext?: ScriptHookContext;
}

export interface HostWorkspaceScriptRunHookArgs {
  workspaceId: string;
  trigger: ScriptTrigger;
  config: ResolvedWorkspaceScriptsConfig;
  repositoryPath: string;
  workspacePath: string;
  workspaceName: string;
  branch: string;
  hookContext?: ScriptHookContext;
}

export type HostWorkspaceScriptRunEntryResult =
  | {
      ok: true;
      runId: string;
      sessionId?: string;
      alreadyRunning?: boolean;
      exitCode?: number;
    }
  | {
      ok: false;
      runId: string;
      exitCode?: number;
      error?: string;
    };

export type HostWorkspaceScriptRunHookResult = {
  ok: boolean;
  summary: WorkspaceScriptHookRunSummary;
};

export interface HostTerminalCreateSessionResult {
  ok: boolean;
  sessionId?: string;
  nativeSessionId?: string;
  stderr?: string;
}

export interface HostTerminalReadSessionResult {
  ok: boolean;
  output: string;
  stderr?: string;
}

export interface HostTerminalMutationResult {
  ok: boolean;
  stderr?: string;
}

export interface HostTerminalAttachSessionResult {
  ok: boolean;
  attachmentId?: string;
  backlog?: string;
  screenState?: string;
  snapshotSequence?: number;
  stderr?: string;
}

export interface HostTerminalStatusEvent {
  sessionId: string;
  status: "prompt-start" | "command-start" | "command-finished" | "prompt-end";
  exitCode?: number;
}

export interface HostTerminalSlotStateResult {
  state: "idle" | "running" | "background" | "exited";
  sessionId?: string;
  exitCode?: number;
  signal?: number;
}

export interface HostTerminalSessionResumeInfoResult {
  ok: boolean;
  nativeSessionId?: string;
  stderr?: string;
}

export interface HostProviderStartStreamResult {
  ok: boolean;
  streamId: string;
  message?: string;
}

export interface HostProviderStartPushTurnResult extends HostProviderStartStreamResult {
  turnId: string | null;
}

export interface HostCraneRunTaskArgs {
  workspaceId: string;
  prompt: string;
  taskId?: string;
  title?: string;
  provider?: "claude-code" | "codex";
  runtimeOptions?: ProviderRuntimeOptions;
  retrievedContextParts: CanonicalRetrievedContextPart[];
}

export interface HostCraneRunTaskResult {
  workspaceId: string;
  taskId: string;
  taskTitle: string;
  turnId: string;
  provider: "claude-code" | "codex";
  model: string;
}

export interface HostCraneReleaseTaskControlArgs {
  workspaceId: string;
  taskId: string;
  sourceContexts?: CanonicalRetrievedContextPart[];
}

export interface HostCraneReleaseTaskControlResult {
  workspaceId: string;
  taskId: string;
  released: boolean;
}

export interface HostTaskTakeOverArgs {
  workspaceId: string;
  taskId: string;
  sourceContexts?: CanonicalRetrievedContextPart[];
}

export interface HostTaskTakeOverResult {
  workspaceId: string;
  taskId: string;
  released: boolean;
}

export interface HostTaskStopArgs {
  expectedTurnId?: string;
  workspaceId: string;
  taskId: string;
}

export interface HostTaskStopResult {
  workspaceId: string;
  taskId: string;
  stopped: boolean;
  turnId?: string;
  /** Set only for an external-only stop that left the task running. */
  reason?: import("./local-mcp-task-list").ManagedTaskStopRefusal;
}

export interface HostProviderReadStreamResult {
  ok: boolean;
  events: BridgeEvent[];
  cursor: number;
  done: boolean;
  message?: string;
}

export interface HostProviderMutationResult {
  ok: boolean;
  message?: string;
}

export interface HostProviderSuggestTaskNameArgs extends UtilityInferenceContext {
  prompt: string;
  history?: Array<{ role: string; content: string }>;
}

export interface HostProviderSuggestTaskNameResult {
  ok: boolean;
  title?: string;
  utility: UtilityInferenceMetadata;
}

export type HostProviderClassifyRouteArgs = RouteClassificationRequest;

export interface HostProviderClassifyRouteResult {
  ok: boolean;
  classification?: RouteClassification;
  utility: UtilityInferenceMetadata;
}

export interface HostProviderEnhancePromptArgs
  extends
    UtilityInferenceContext,
    Omit<PromptEnhancementContext, "repoGuidance"> {
  prompt: string;
}

export interface HostProviderEnhancePromptResult {
  ok: boolean;
  prompt?: string;
  utility: UtilityInferenceMetadata;
}

export interface HostProviderSuggestCommitMessageArgs extends UtilityInferenceContext {}

export interface HostProviderSuggestCommitMessageResult {
  ok: boolean;
  message?: string;
  utility: UtilityInferenceMetadata;
}

export interface HostProviderSuggestPRDescriptionArgs {
  cwd?: string;
  baseBranch?: string;
  headBranch?: string;
  providerId?: StreamTurnArgs["providerId"];
  promptTemplate?: string;
  workspaceContext?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}

export interface HostProviderSuggestPRDescriptionResult {
  ok: boolean;
  title?: string;
  body?: string;
  headBranch?: string;
}

export interface HostProviderReviewDiffArgs {
  cwd?: string;
  baseBranch?: string;
  headBranch?: string;
  providerId?: PrePrReviewProviderId;
  model?: string;
  /** "review" (default) checks for bugs; "intent" checks the change against
   *  the pinned product intent in `intentContext`. */
  mode?: "review" | "intent";
  /** Pinned product intent (PRD / spec / design) text for `mode: "intent"`. */
  intentContext?: string;
  /** Reuse the previous verdict when the intent, diff, provider and model are
   *  all byte-identical. Only the recurring per-turn guard opts in; an explicit
   *  user-triggered review always re-runs. */
  intentFingerprintGate?: boolean;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}

export interface HostProviderReviewDiffResult {
  ok: boolean;
  findings: PrePrReviewFinding[];
  headBranch?: string;
  providerId?: PrePrReviewProviderId;
  truncated?: boolean;
  /** The cached verdict was reused; no model call was made. */
  unchanged?: boolean;
}

export interface HostProviderStreamEventPayload {
  streamId: string;
  event: BridgeEvent;
  sequence: number;
  done: boolean;
  taskId: string | null;
  workspaceId: string | null;
  providerId: StreamTurnArgs["providerId"];
  turnId: string | null;
}

export interface HostScmStatusResult {
  source?: ScmPrSource;
  ok: boolean;
  branch: string;
  items: SourceControlStatusItem[];
  hasConflicts: boolean;
  stderr: string;
}

export interface HostScmDiffResult {
  ok: boolean;
  content: string;
  oldContent: string;
  newContent: string;
  stderr: string;
}

export interface HostScmHistoryResult {
  ok: boolean;
  items: Array<{
    hash: string;
    relativeDate: string;
    subject: string;
  }>;
  stderr: string;
}

export type HostScmGraphResult = GraphResult;
export type HostScmCommitDetailsResult = GraphCommitDetailsResult;

export interface HostScmListBranchesResult {
  ok: boolean;
  current: string;
  branches: string[];
  remoteBranches: string[];
  worktreePathByBranch: Record<string, string>;
  stderr: string;
}

export interface HostScmCreatePrResult {
  ok: boolean;
  existingPrUrl?: string;
  sourceChanged?: boolean;
  prUrl?: string;
  autoMergeEnabled?: boolean;
  autoMergeUnsupported?: boolean;
  merged?: boolean;
  stderr?: string;
}

export interface HostScmRepoMergeSettingsResult {
  ok: boolean;
  squashMergeAllowed?: boolean;
  mergeCommitAllowed?: boolean;
  rebaseMergeAllowed?: boolean;
  autoMergeAllowed?: boolean;
  stderr: string;
}

export interface HostScmPrStatusResult {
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
}

export type HostLocalMcpAction =
  | "list-known-repositories"
  | "register-repository"
  | "create-workspace"
  | "run-task"
  | "resolve-delegation-policy"
  | "resolve-delegation-defaults"
  | "resolve-delegation-strengths"
  | "list-unrecordable-subagent-answers"
  | "read-provider-usage"
  | "resolve-caller-grant"
  | "sync-delegation-permission-settings"
  | "get-task-status"
  | "list-workspace-tasks"
  | "stop-external-task"
  | "release-task-parent"
  | "respond-approval"
  | "respond-user-input"
  | "get-workspace-information"
  | "replace-workspace-notes"
  | "append-workspace-notes"
  | "write-workspace-plan-file"
  | "clear-workspace-notes"
  | "reset-workspace-information"
  | "add-workspace-todo"
  | "update-workspace-todo"
  | "remove-workspace-todo"
  | "add-workspace-resource"
  | "remove-workspace-resource"
  | "add-workspace-custom-field"
  | "set-workspace-custom-field"
  | "remove-workspace-custom-field"
  | "add-workspace-jira-issue"
  | "add-workspace-crane-issue"
  | "update-workspace-storybook-resource-access"
  | "remember-repository-memory"
  | "forget-repository-memory"
  | "list-repository-memories";

export type HostWakeUpAction =
  "list" | "get" | "create" | "create-automatic" | "update" | "pause" | "resume" | "remove" | "sync-settings";

/**
 * Agent run actions. The last three serve the stage-reporting tools and carry an
 * agent run grant key instead of an agent run id.
 */
export type HostAgentRunAction =
  | "start"
  | "list"
  | "insights"
  | "get"
  | "sign-off"
  | "request-changes"
  | "reply"
  | "skip-stage"
  | "retry-stage"
  | "pause"
  | "resume"
  | "take-over"
  | "accept-runtime"
  | "note-user-turn"
  | "cancel"
  | "add-report-to-pr"
  | "share-report"
  | "get-for-grant"
  | "report-stage"
  | "block-stage"
  | "request-resources"
  | "wait-for-event"
  | "run-workspace-script"
  | "resources-for-task";

export type HostAutomationAction =
  | "list"
  | "create"
  | "update"
  | "remove"
  | "set-enabled"
  | "set-provider-timeout"
  | "run-now"
  | "list-information-references";

export interface HostServiceRequestMap {
  /** `runningAgentWorktrees` is added by main from Activity, never forwarded from the renderer. */
  "workspace.cleanup-preview": import("../../src/lib/workspace-cleanup-contract").WorkspaceCleanupPreviewArgs & { runningAgentWorktrees?: string[] };
  "workspace.cleanup-list": { taskId?: string; scanDisk?: boolean; requestId?: string; runningAgentWorktrees?: string[] };
  "workspace.cleanup-cancel-list": { requestId: string };
  "workspace.cleanup-act": WorkspaceCleanupActArgs;
  "workspace.cleanup-restore-from-mcp": import("../../src/lib/workspace-cleanup-contract").WorkspaceCleanupTarget;
  "workspace.archive-unclaimed-delegation": import("../../src/lib/workspace-cleanup-contract").UnclaimedDelegationArchiveArgs;
  "workspace.subagent-worktree-remove": SubAgentWorktreeRemoveArgs & { runningAgentWorktrees?: string[] };
  "workspace.cleanup-configure": WorkspaceCleanupPolicy;
  "workspace.cleanup-run": Record<string, never>;
  "workspace.cleanup-tidy": import("../../src/lib/workspace-cleanup-contract").WorkspaceTidyArgs;
  /** Empty reads which repositories tidy automatically; a change turns one on or off first. */
  "workspace.cleanup-tidy-automatic": import("../../src/lib/workspace-cleanup-contract").WorkspaceAutomaticTidyArgs | Record<string, never>;
  "workspace.delegated-cleanup-sweep": Record<string, never>;
  "workspace.disk-usage": { refresh?: boolean };
  "workspace.execution": WorkspaceExecutionArgs;
  "workspace.execution-status": undefined;
  "service.shutdown": undefined;
  "service.get-resource-metrics": undefined;
  "terminal.create-session": TerminalCreateSessionArgs;
  "terminal.create-cli-session": CliSessionCreateSessionArgs;
  "terminal.create-provider-login-session": ProviderAccountLoginArgs;
  "terminal.create-cursor-chat-id": { cwd: string; cursorBinaryPath?: string };
  "terminal.write-session": {
    sessionId: string;
    input: string;
  };
  "terminal.ack-session-output": {
    sessionId: string;
    attachmentId: string;
    acknowledgedBytes: number;
  };
  "terminal.read-session": {
    sessionId: string;
  };
  "terminal.set-session-delivery-mode": {
    sessionId: string;
    deliveryMode: "poll" | "push";
  };
  "terminal.resize-session": {
    sessionId: string;
    cols: number;
    rows: number;
  };
  "terminal.close-session": {
    sessionId: string;
  };
  "terminal.buffer-session-output": {
    sessionId: string;
    output: string;
  };
  "terminal.attach-session": {
    sessionId: string;
    deliveryMode: "poll" | "push";
  };
  "terminal.detach-session": {
    sessionId: string;
    attachmentId?: string;
  };
  "terminal.resume-session-stream": {
    sessionId: string;
    attachmentId: string;
  };
  "terminal.get-slot-state": {
    slotKey: string;
  };
  "terminal.get-session-resume-info": {
    sessionId: string;
  };
  "terminal.close-sessions-by-slot-prefix": {
    prefix: string;
  };
  "terminal.cleanup-all": undefined;
  "workspace-scripts.run-entry": HostWorkspaceScriptRunEntryArgs;
  "workspace-scripts.run-hook": HostWorkspaceScriptRunHookArgs;
  "workspace-scripts.stop-entry": {
    workspaceId: string;
    scriptId: string;
    scriptKind: ResolvedWorkspaceScript["kind"];
  };
  "workspace-scripts.stop-all": {
    workspaceId: string;
  };
  "workspace-scripts.get-status": {
    workspaceId: string;
  };
  "workspace-scripts.has-orbit-host": {
    workspaceId: string;
    host: string;
  };
  "workspace-scripts.list-ports": { workspaceId: string };
  "workspace-scripts.cleanup-all": undefined;
  "turn-snapshots.list": TurnSnapshotOwner;
  "turn-snapshots.restore": TurnSnapshotRestore;
  "turn-snapshots.undo": TurnSnapshotOwner;
  "provider.stream-turn": StreamTurnArgs;
  "runs.execute-secondary": SecondaryProviderExecutionRequest;
  "runs.cancel-secondary": SecondaryProviderCancelRequest;
  "provider.start-stream-turn": StreamTurnArgs;
  "provider.start-push-turn": StreamTurnArgs;
  "provider.read-stream-turn": {
    streamId: string;
    cursor: number;
  };
  "provider.ack-stream-turn": {
    streamId: string;
    cursor: number;
  };
  "turn-admission.wait": { taskId: string; waiting: boolean };
  "turn-admission.take-restored": Record<string, never>;
  "provider.abort-turn": {
    turnId: string;
  };
  "provider.list-live-turns": Record<string, never>;
  "provider.cleanup-task": {
    taskId: string;
  };
  "provider.respond-approval": {
    turnId: string;
    requestId: string;
    approved: boolean;
    reason?: string;
    scope?: "once" | "always";
  };
  "provider.respond-user-input": {
    turnId: string;
    requestId: string;
    answers?: Record<string, string>;
    denied?: boolean;
  };
  "provider.background-task": BackgroundTaskRequest;
  "provider.steer-turn": {
    questionReply?: import("../../src/lib/question-reply").QuestionReply;
    turnId: string;
    text: string;
    enabled?: boolean;
    clientMessageId?: string;
  };
  "provider.check-availability": {
    providerId: StreamTurnArgs["providerId"];
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.get-command-catalog": {
    providerId: StreamTurnArgs["providerId"];
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.get-connected-tool-status": ConnectedToolStatusRequest;
  "provider.get-claude-context-usage": {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.fork-claude-session": {
    sessionId: string;
    upToMessageId: string;
    title?: string;
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.rewind-claude-files": {
    sessionId: string;
    userMessageId: string;
    dryRun: boolean;
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.rename-claude-session": {
    sessionId: string;
    title: string;
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.reload-claude-plugins": {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.list-claude-plugins": {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.get-claude-mcp-status": {
    waitForConnections?: boolean;
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.get-codex-mcp-status": {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.list-mcp-server-configs": McpServerConfigListRequest;
  "provider.list-codex-configured-mcp-names": McpServerConfigListRequest;
  "shared-mcp.status": { ids: string[] };
  "shared-mcp.import-preview": import("../providers/shared-mcp-import").SharedMcpImportRequest;
  "provider.preview-mcp-server-config-mutation": McpServerConfigMutationRequest;
  "provider.apply-mcp-server-config-mutation": McpServerConfigMutationApplyRequest;
  "provider.get-codex-model-catalog": {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.get-model-catalog": {
    providerId: StreamTurnArgs["providerId"];
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.get-codex-app-server-snapshot": {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.get-rate-limits-snapshot": {
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
    providers?: StreamTurnArgs["providerId"][];
    force?: boolean;
    /**
     * Who is forcing. `manual` is a refresh button and gets a floor so it
     * cannot be held down; `dispatch-guard` is the pre-send near-limit check,
     * whose whole job is to be correct at the moment of sending, so it is not
     * floored.
     */
    reason?: "manual" | "dispatch-guard";
  };
  "provider.get-codex-plugin-detail": {
    marketplacePath: string;
    pluginName: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.install-codex-plugin": {
    marketplacePath: string;
    pluginName: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.uninstall-codex-plugin": {
    pluginId: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.set-codex-experimental-feature-enablement": {
    enablement: Record<string, boolean>;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.start-codex-mcp-oauth-login": {
    name: string;
    scopes?: string[];
    timeoutSecs?: number;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.start-claude-mcp-oauth-login": {
    name: string;
    cwd?: string;
    timeoutSecs?: number;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.start-cursor-mcp-oauth-login": {
    name: string;
    cwd?: string;
    timeoutSecs?: number;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.mcp-app-request": McpAppViewRequestArgs;
  "provider.read-codex-mcp-resource": {
    threadId: string;
    server: string;
    uri: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.rename-codex-thread": {
    threadId: string;
    name: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.read-agent-history": AgentHistoryRequest;
  "provider.read-codex-thread": {
    includeTurns?: boolean;
    threadId: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.fork-codex-thread": {
    threadId: string;
    lastTurnId?: string;
    beforeTurnId?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.archive-codex-thread": {
    threadId: string;
    archived?: boolean;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.compact-codex-thread": {
    threadId: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.rollback-codex-thread": {
    threadId: string;
    numTurns: number;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.start-codex-review": {
    threadId: string;
    delivery?: "inline" | "detached";
    target:
      | { type: "uncommittedChanges" }
      | { type: "baseBranch"; baseBranch: string }
      | { type: "commit"; sha: string; title?: string }
      | { type: "custom"; instructions: string };
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.import-codex-external-config": {
    migrationItems: Array<{
      itemType: string;
      description: string;
      cwd: string | null;
    }>;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.write-codex-config-value": {
    keyPath: string;
    value: unknown;
    mergeStrategy?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.batch-write-codex-config": {
    edits: Array<{
      keyPath: string;
      value: unknown;
      mergeStrategy?: string;
    }>;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  };
  "provider.suggest-task-name": HostProviderSuggestTaskNameArgs;
  "provider.classify-route": HostProviderClassifyRouteArgs;
  "provider.cancel-route-classification": { requestId: string };
  "provider.enhance-prompt": HostProviderEnhancePromptArgs;
  "provider.ask-side-question": AskSideQuestionArgs;
  "provider.suggest-commit-message": HostProviderSuggestCommitMessageArgs;
  "provider.suggest-pr-description": HostProviderSuggestPRDescriptionArgs;
  "provider.review-diff": HostProviderReviewDiffArgs;
  "tooling.get-status": ToolingStatusRequest;
  "tooling.sync-origin-main": SyncOriginMainRequest;
  "scm.status": ScmStatusArgs;
  "scm.stage-all": {
    cwd?: string;
  };
  "scm.unstage-all": {
    cwd?: string;
  };
  "scm.commit": ScmCommitArgs;
  "scm.try-auto-fix-lint": {
    cwd?: string;
    paths?: string[];
  };
  "scm.stage-file": {
    path: string;
    oldPath?: string;
    cwd?: string;
  };
  "scm.stage-files": {
    paths: string[];
    cwd?: string;
  };
  "scm.unstage-file": {
    path: string;
    oldPath?: string;
    cwd?: string;
  };
  "scm.discard-file": {
    path: string;
    oldPath?: string;
    cwd?: string;
  };
  "scm.diff": {
    path: string;
    oldPath?: string;
    cwd?: string;
  };
  "scm.graph": {
    cwd?: string;
    limit?: number;
    skip?: number;
    scope?: "current" | "all" | string;
    refs?: string[];
    includeRepositoryState?: boolean;
  };
  "scm.commit-details": {
    hash: string;
    cwd?: string;
  };
  "scm.commit-files": {
    hash: string;
    cwd?: string;
  };
  "scm.commit-diff": {
    hash: string;
    path: string;
    oldPath?: string;
    cwd?: string;
  };
  "scm.review-diff": ScmReviewDiffArgs;
  "scm.review-file-diff": ScmReviewFileDiffArgs;
  "scm.history": {
    cwd?: string;
    limit?: number;
  };
  "scm.list-branches": {
    cwd?: string;
    refreshRemote?: boolean;
  };
  "scm.fetch-branch": {
    cwd?: string;
    branch?: string;
  };
  "scm.create-branch": {
    name: string;
    cwd?: string;
    from?: string;
  };
  "scm.checkout-branch": {
    name: string;
    cwd?: string;
  };
  "scm.checkout-default-branch-detached": {
    cwd?: string;
  };
  "scm.pull-branch": {
    cwd?: string;
    branch?: string;
  };
  "scm.merge-branch": {
    branch: string;
    cwd?: string;
  };
  "scm.rebase-branch": {
    branch: string;
    cwd?: string;
  };
  "scm.cherry-pick": {
    commit: string;
    cwd?: string;
  };
  "scm.revert": { commit: string; cwd?: string };
  "scm.reset": {
    commit: string;
    mode: "soft" | "mixed" | "hard";
    cwd?: string;
  };
  "scm.create-tag": {
    name: string;
    commit?: string;
    message?: string;
    cwd?: string;
  };
  "scm.delete-tag": { name: string; cwd?: string };
  "scm.rename-branch": { from: string; to: string; cwd?: string };
  "scm.delete-branch": { name: string; force?: boolean; cwd?: string };
  "scm.push": {
    branch?: string;
    remote?: string;
    force?: boolean;
    cwd?: string;
  };
  "scm.get-pr-stack": GetPrStackArgs;
  "scm.retarget-pr-stack": RetargetPrStackArgs;
  "scm.get-pr-status": {
    cwd?: string;
  };
  "scm.get-repo-merge-settings": {
    cwd?: string;
    prUrl?: string;
  };
  "scm.get-pr-status-for-url": {
    url: string;
    cwd?: string;
  };
  "scm.fetch-pr-context-index": {
    prUrl: string;
    cwd?: string;
  };
  "scm.fetch-pr-check-logs": {
    prUrl: string;
    headSha: string;
    checkIds: number[];
    cwd?: string;
  };
  "scm.list-github-prs": {
    kind: GitHubPrInboxKind;
    limit?: number;
    cwd?: string;
  };
  "scm.get-github-pr-review-detail": {
    prUrl: string;
    cwd?: string;
  };
  "scm.github-pr-activity": GitHubPrActivityArgs;
  "scm.pr-manage": GitHubPrManageArgs;
  "scm.submit-github-pr-review": {
    prUrl: string;
    expectedHeadOid: string;
    event: GitHubPrReviewEvent;
    body?: string;
    cwd?: string;
  };
  "scm.set-pr-ready": {
    cwd?: string;
    prUrl?: string;
  };
  "scm.merge-pr": {
    method?: "default" | "merge" | "squash" | "rebase";
    expectedHeadOid?: string | null;
    prUrl?: string;
    cwd?: string;
  };
  "scm.update-pr-branch": {
    cwd?: string;
    prUrl?: string;
  };
  "scm.create-pr": {
    source?: PrPublishSource;
    title: string;
    body?: string;
    baseBranch?: string;
    draft?: boolean;
    autoMerge?: boolean;
    mergeMethod?: "default" | "merge" | "squash" | "rebase";
    cwd?: string;
  };
  "local-mcp.invoke": {
    action: HostLocalMcpAction;
    args: unknown;
  };
  "crane.run-task": HostCraneRunTaskArgs;
  "crane.release-task-control": HostCraneReleaseTaskControlArgs;
  "task.take-over": HostTaskTakeOverArgs;
  "task.stop": HostTaskStopArgs;
  "automation.invoke": {
    action: HostAutomationAction;
    args: unknown;
  };
  "wake-up.invoke": {
    action: HostWakeUpAction;
    args: unknown;
  };
  "tars.invoke": { action: "get" | "create" | "updateIdentity"; args: unknown };
  /** Main-only admission of a persisted decision; no model-supplied action payload. */
  "tars.apply-decision": import("../../src/lib/tars/conversation").ApplyTarsDecisionInput;
  /** Main-only confirmation of a held work proposal; names the saved receipt, never an action. */
  "tars.confirm-proposal": import("../../src/lib/tars/conversation").ConfirmTarsProposalInput;
  /** A direct control, admitted on the same path as a proposed control. */
  "tars.act": import("../../src/lib/tars/conversation").TarsActInput;
  "tars.undo-action": import("../../src/lib/tars/action-undo").TarsUndoActionInput & import("../../src/lib/tars/profile-id").TarsProfileScope;
  /** Main-only application of a saved, explicit PR review choice. */
  "tars.pr-review": { decisionId: string };
  /** One publish card's confirmation, from a word proposal or a click; the host admits and runs it. */
  "tars.publish": import("../../src/lib/tars/publication").TarsPublishInput;
  /** What a publish card shows; read only. */
  "tars.publish-preview": import("../../src/lib/tars/publication").TarsPublishPreviewInput;
  "tars.remote-branch": import("../../src/lib/tars/publication").TarsPublishPreviewInput;
  "tars.reprioritize": import("../../src/lib/tars/conversation").TarsReprioritizeInput;
  "tars.brief": import("../../src/lib/tars/brief").TarsBriefInput;
  /** One bulk control or cleanup batch: preview, confirm (or Continue), decline or restore. */
  "tars.batch": import("../../src/lib/tars/batch").TarsBatchInput;
  /** The saved batch records; read only. */
  "tars.batches": undefined;
  "agent-run.invoke": {
    action: HostAgentRunAction;
    args: unknown;
  };
  /** Internal coordinator authority; no renderer IPC/preload exposure. */
  "delegated-agent.prepare": DelegatedAgentRunStart;
  "delegated-agent.resolve-route": import("../../src/lib/routing/constrained-route").ConstrainedRouteInput;
  "delegated-agent.activate": { agentRunId: string; executionId: string };
  "delegated-agent.read": { agentRunId: string };
  "agent.invoke": {
    action: HostAgentAction;
    args: unknown;
  };
}

export interface HostServiceResponseMap {
  "workspace.cleanup-preview": Awaited<ReturnType<WorkspaceCleanupApi["list"]>>;
  "workspace.cleanup-list": Awaited<ReturnType<WorkspaceCleanupApi["list"]>>;
  "workspace.cleanup-cancel-list": { ok: true };
  "workspace.cleanup-act": Awaited<ReturnType<WorkspaceCleanupApi["act"]>>;
  "workspace.cleanup-restore-from-mcp": Awaited<ReturnType<WorkspaceCleanupApi["act"]>>;
  "workspace.archive-unclaimed-delegation": Awaited<ReturnType<WorkspaceCleanupApi["act"]>>;
  "workspace.subagent-worktree-remove": SubAgentWorktreeRemoveResult;
  "workspace.cleanup-configure": WorkspaceCleanupPolicy;
  "workspace.cleanup-run": Awaited<ReturnType<WorkspaceCleanupApi["runNow"]>>;
  "workspace.cleanup-tidy": import("../../src/lib/workspace-cleanup-contract").WorkspaceTidyReport;
  "workspace.cleanup-tidy-automatic": import("../../src/lib/workspace-cleanup-contract").WorkspaceAutomaticTidyResult;
  "workspace.delegated-cleanup-sweep": { scheduled: true };
  "workspace.disk-usage": import("../../src/lib/workspace-cleanup-contract").WorkspaceDiskUsageReport;
  "workspace.execution": WorkspaceExecutionResult;
  "workspace.execution-status": WorkspaceExecutionState[];
  "service.shutdown": {
    ok: true;
  };
  "service.get-resource-metrics": HostServiceResourceMetrics;
  "terminal.create-session": HostTerminalCreateSessionResult;
  "terminal.create-cli-session": HostTerminalCreateSessionResult;
  "terminal.create-provider-login-session": HostTerminalCreateSessionResult;
  "terminal.create-cursor-chat-id": {
    ok: boolean;
    chatId?: string;
    stderr?: string;
  };
  "terminal.write-session": HostTerminalMutationResult;
  "terminal.ack-session-output": HostTerminalMutationResult;
  "terminal.read-session": HostTerminalReadSessionResult;
  "terminal.set-session-delivery-mode": HostTerminalMutationResult;
  "terminal.resize-session": HostTerminalMutationResult;
  "terminal.close-session": HostTerminalMutationResult;
  "terminal.buffer-session-output": HostTerminalMutationResult;
  "terminal.attach-session": HostTerminalAttachSessionResult;
  "terminal.detach-session": HostTerminalMutationResult;
  "terminal.resume-session-stream": HostTerminalMutationResult;
  "terminal.get-slot-state": HostTerminalSlotStateResult;
  "terminal.get-session-resume-info": HostTerminalSessionResumeInfoResult;
  "terminal.close-sessions-by-slot-prefix": {
    ok: true;
    closedCount: number;
  };
  "terminal.cleanup-all": {
    ok: true;
  };
  "workspace-scripts.run-entry": HostWorkspaceScriptRunEntryResult;
  "workspace-scripts.run-hook": HostWorkspaceScriptRunHookResult;
  "workspace-scripts.stop-entry": {
    ok: true;
  };
  "workspace-scripts.stop-all": {
    ok: true;
  };
  "workspace-scripts.get-status": {
    statuses: WorkspaceScriptStatusEntry[];
  };
  "workspace-scripts.has-orbit-host": {
    matches: boolean;
  };
  "workspace-scripts.list-ports": WorkspaceListeningPortsResult;
  "workspace-scripts.cleanup-all": {
    ok: true;
  };
  "turn-snapshots.list": TurnSnapshotList;
  "turn-snapshots.restore": TurnSnapshotResult;
  "turn-snapshots.undo": TurnSnapshotResult;
  "provider.stream-turn": BridgeEvent[];
  "runs.execute-secondary": SecondaryProviderExecutionResult;
  "runs.cancel-secondary": HostProviderMutationResult;
  "provider.start-stream-turn": HostProviderStartStreamResult;
  "provider.start-push-turn": HostProviderStartPushTurnResult;
  "provider.read-stream-turn": HostProviderReadStreamResult;
  "provider.ack-stream-turn": HostProviderMutationResult;
  "turn-admission.wait": { ok: true };
  "turn-admission.take-restored": { items: import("../persistence/turn-admission-store").RestoredQueuedTurn[] };
  "provider.abort-turn": HostProviderMutationResult;
  "provider.list-live-turns": ProviderLiveTurns;
  "provider.cleanup-task": HostProviderMutationResult;
  "provider.respond-approval": ProviderDecisionResponse;
  "provider.respond-user-input": ProviderDecisionResponse;
  "provider.background-task": BackgroundTaskResponse;
  "provider.steer-turn": ProviderSteerTurnResponse;
  "provider.check-availability": ProviderAvailabilityResponse;
  "provider.get-command-catalog": ProviderCommandCatalogResult;
  "provider.get-connected-tool-status": ConnectedToolStatusResponse;
  "provider.get-claude-context-usage": ClaudeContextUsageResponse;
  "provider.fork-claude-session": ClaudeSessionForkResponse;
  "provider.rewind-claude-files": ClaudeFileRewindResponse;
  "provider.rename-claude-session": ProviderMutationResponse;
  "provider.reload-claude-plugins": ClaudePluginReloadResponse;
  "provider.list-claude-plugins": ClaudeInstalledPluginsResponse;
  "provider.get-claude-mcp-status": ClaudeMcpStatusResponse;
  "provider.list-codex-configured-mcp-names": string[];
  "shared-mcp.status": Record<string, import("../../src/lib/providers/shared-mcp").SharedMcpStatus>;
  "shared-mcp.import-preview": import("../providers/shared-mcp-import").SharedMcpImportCandidate[];
  "provider.get-codex-mcp-status": CodexMcpStatusResponse;
  "provider.list-mcp-server-configs": McpServerConfigListResponse;
  "provider.preview-mcp-server-config-mutation": McpServerConfigMutationPreviewResponse;
  "provider.apply-mcp-server-config-mutation": McpServerConfigMutationResponse;
  "provider.get-codex-model-catalog": CodexModelCatalogResponse;
  "provider.get-model-catalog": ProviderModelCatalogResponse;
  "provider.get-codex-app-server-snapshot": CodexAppServerSnapshotResponse;
  "provider.get-rate-limits-snapshot": RateLimitsSnapshotResponse;
  "provider.get-codex-plugin-detail": CodexPluginDetailResponse;
  "provider.install-codex-plugin": CodexPluginInstallResponse;
  "provider.uninstall-codex-plugin": CodexMutationResponse;
  "provider.set-codex-experimental-feature-enablement": CodexMutationResponse;
  "provider.start-codex-mcp-oauth-login": CodexMcpOauthLoginResponse;
  "provider.start-claude-mcp-oauth-login": ClaudeMcpOauthLoginResponse;
  "provider.read-codex-mcp-resource": CodexMcpResourceReadResponse;
  "provider.mcp-app-request": McpAppViewRequestResponse;
  "provider.start-cursor-mcp-oauth-login": CursorMcpOauthLoginResponse;
  "provider.rename-codex-thread": CodexMutationResponse;
  "provider.read-agent-history": AgentHistoryResponse;
  "provider.read-codex-thread": CodexThreadReadResponse;
  "provider.fork-codex-thread": CodexThreadForkResponse;
  "provider.archive-codex-thread": CodexMutationResponse;
  "provider.compact-codex-thread": CodexMutationResponse;
  "provider.rollback-codex-thread": CodexMutationResponse;
  "provider.start-codex-review": CodexReviewStartResponse;
  "provider.import-codex-external-config": CodexMutationResponse;
  "provider.write-codex-config-value": CodexMutationResponse;
  "provider.batch-write-codex-config": CodexMutationResponse;
  "provider.suggest-task-name": HostProviderSuggestTaskNameResult;
  "provider.classify-route": HostProviderClassifyRouteResult;
  "provider.cancel-route-classification": void;
  "provider.enhance-prompt": HostProviderEnhancePromptResult;
  "provider.ask-side-question": AskSideQuestionResponse;
  "provider.suggest-commit-message": HostProviderSuggestCommitMessageResult;
  "provider.suggest-pr-description": HostProviderSuggestPRDescriptionResult;
  "provider.review-diff": HostProviderReviewDiffResult;
  "tooling.get-status": ToolingStatusSnapshot;
  "tooling.sync-origin-main": SyncOriginMainResult;
  "scm.status": HostScmStatusResult;
  "scm.stage-all": CommandResult;
  "scm.unstage-all": CommandResult;
  "scm.commit": CommandResult & { commitOid?: string; sourceChanged?: boolean };
  "scm.try-auto-fix-lint": {
    ok: boolean;
    fixAttempted: boolean;
    eslintOk?: boolean;
    prettierOk?: boolean;
    stderr: string;
  };
  "scm.stage-file": CommandResult;
  "scm.stage-files": CommandResult;
  "scm.unstage-file": CommandResult;
  "scm.discard-file": CommandResult;
  "scm.diff": HostScmDiffResult;
  "scm.graph": HostScmGraphResult;
  "scm.commit-details": HostScmCommitDetailsResult;
  "scm.commit-files": {
    ok: boolean;
    files: GraphFileChange[];
    stderr: string;
  };
  "scm.commit-diff": {
    ok: boolean;
    oldContent: string;
    newContent: string;
    stderr: string;
  };
  "scm.review-diff": ScmReviewDiffResult;
  "scm.review-file-diff": ScmReviewFileDiffResult;
  "scm.history": HostScmHistoryResult;
  "scm.list-branches": HostScmListBranchesResult;
  "scm.fetch-branch": CommandResult;
  "scm.create-branch": CommandResult;
  "scm.checkout-branch": CommandResult;
  "scm.checkout-default-branch-detached": DetachedCheckoutResult;
  "scm.pull-branch": CommandResult;
  "scm.merge-branch": CommandResult;
  "scm.rebase-branch": CommandResult;
  "scm.cherry-pick": CommandResult;
  "scm.revert": CommandResult;
  "scm.reset": CommandResult;
  "scm.create-tag": CommandResult;
  "scm.delete-tag": CommandResult;
  "scm.rename-branch": CommandResult;
  "scm.delete-branch": CommandResult;
  "scm.push": CommandResult & { reason?: WorkspacePrPushReason };
  "scm.get-pr-stack": GetPrStackResult;
  "scm.retarget-pr-stack": RetargetPrStackResult;
  "scm.get-pr-status": HostScmPrStatusResult;
  "scm.get-repo-merge-settings": HostScmRepoMergeSettingsResult;
  "scm.get-pr-status-for-url": HostScmPrStatusResult;
  "scm.fetch-pr-context-index": {
    ok: boolean;
    index: PrContextIndex | null;
    stderr: string;
  };
  "scm.fetch-pr-check-logs": {
    ok: boolean;
    excerpts: PrCheckLogExcerpt[];
    stderr: string;
  };
  "scm.list-github-prs": GitHubPrInboxResult;
  "scm.get-github-pr-review-detail": GitHubPrReviewDetailResult;
  "scm.github-pr-activity": GitHubPrActivityResult;
  // Wrapped on purpose: `respond()` checks every call site against the union
  // of all results, and a bare `ok: true | ok: false` union here more than
  // doubled the main typecheck's memory. Main unwraps `outcome`.
  "scm.pr-manage": { outcome: GitHubPrManageResult };
  "scm.submit-github-pr-review": GitHubPrReviewSubmitResult;
  "scm.set-pr-ready":
    | CommandResult
    | {
        ok: false;
        stderr: string;
      };
  "scm.merge-pr":
    | CommandResult
    | {
        ok: false;
        stderr: string;
      };
  "scm.update-pr-branch": CommandResult;
  "scm.create-pr": HostScmCreatePrResult;
  "local-mcp.invoke": unknown;
  "crane.run-task": HostCraneRunTaskResult;
  "crane.release-task-control": HostCraneReleaseTaskControlResult;
  "task.take-over": HostTaskTakeOverResult;
  "task.stop": HostTaskStopResult;
  "automation.invoke": unknown;
  "wake-up.invoke": unknown;
  "tars.invoke": import("../../src/lib/tars/types").TarsSnapshot;
  "tars.apply-decision": import("../../src/lib/tars/conversation").TarsActionReceipt[];
  "tars.confirm-proposal": import("../../src/lib/tars/conversation").TarsActionReceipt;
  "tars.act": import("../../src/lib/tars/conversation").TarsActResult;
  "tars.undo-action": import("../../src/lib/tars/conversation").TarsUndoActionResult;
  "tars.pr-review": { ok: true };
  "tars.publish": import("../../src/lib/tars/publication").TarsPublishResult;
  "tars.publish-preview": import("../../src/lib/tars/publication").TarsPublishPreview;
  "tars.remote-branch": import("../../src/lib/tars/publication").TarsRemoteWorkBranch;
  "tars.reprioritize": import("../../src/lib/tars/conversation").TarsActResult;
  "tars.brief": import("../../src/lib/tars/brief").TarsBrief;
  "tars.batch": import("../../src/lib/tars/batch").TarsBatchRecord;
  "tars.batches": import("../../src/lib/tars/batch").TarsBatchRecord[];
  "agent-run.invoke": AgentRunInvokeResult<unknown>;
  "delegated-agent.prepare": AgentRunDetail;
  "delegated-agent.resolve-route": import("../../src/lib/routing/constrained-route").ConstrainedRouteResult;
  "delegated-agent.activate": AgentRunDetail;
  "delegated-agent.read": DelegatedAgentRunRead;
  "agent.invoke": AgentInvokeResult<unknown>;
}

export interface HostServiceEventMap {
  "workspace.cleanup-changed": { workspaceId: string; repositoryPath: string };
  "terminal.output": TerminalSessionOutputPayload;
  "terminal.exit": {
    sessionId: string;
    exitCode: number;
    signal?: number;
  };
  "terminal.status": HostTerminalStatusEvent;
  "workspace-scripts.event": WorkspaceScriptEventEnvelope;
  "provider.stream-event": HostProviderStreamEventPayload;
  /** A turn started, ended, or started or stopped waiting on a person: read `provider.list-live-turns` again. */
  "provider.live-turns-changed": Record<string, never>;
  "local-mcp.workspace-information-updated": {
    workspaceId: string;
    workspaceInformation: WorkspaceInformationState;
  };
  "local-mcp.task-turn-updated": LocalMcpTaskTurnUpdate;
  "local-mcp.workspace-changed": import("../../src/lib/local-mcp/workspace-change").LocalMcpWorkspaceChange;
  "automation.unattended-authorizations-changed": {
    authorizations: Array<{
      workspaceId: string;
      authorizationToken: string;
    }>;
  };
  "agent-run.changed": AgentRunChangedEvent;
  /** An agent assignment was created or changed state. */
  "agent.changed": { assignmentId: string; state: string };
  "wake-up.changed": { wakeUpId: string; workspaceId: string; taskId: string };
  /** A Tars write committed in the host; main forwards it to every renderer as `tars:changed`. */
  "tars.changed": import("../../src/lib/tars/types").TarsChangedEvent;
}

export type HostServiceMethod = keyof HostServiceRequestMap;
export type HostServiceEventName = keyof HostServiceEventMap;

export interface HostServiceReadyEnvelope {
  type: "ready";
}

export interface HostServiceRequestEnvelope<TMethod extends HostServiceMethod> {
  /** Display-only locale for shared validation and presentation helpers. */
  displayLocale?: import("../../src/i18n/locale").AppLocale;
  /** Internal main-to-host credential; never included in a response or renderer API. */
  gatewayCredential?: import("../provider-accounts/gateway-runtime").GatewayCredentials;
  type: "request";
  id: number;
  method: TMethod;
  params: HostServiceRequestMap[TMethod];
}

export interface HostServiceSuccessResponseEnvelope<
  TMethod extends HostServiceMethod,
> {
  type: "response";
  id: number;
  ok: true;
  result: HostServiceResponseMap[TMethod];
}

export interface HostServiceErrorResponseEnvelope {
  type: "response";
  id: number;
  ok: false;
  error: string;
  decisionFailureReason?: ProviderDecisionFailureReason;
}

export interface HostServiceEventEnvelope<TEvent extends HostServiceEventName> {
  type: "event";
  event: TEvent;
  payload: HostServiceEventMap[TEvent];
}

export type AnyHostServiceRequestEnvelope = {
  [TMethod in HostServiceMethod]: HostServiceRequestEnvelope<TMethod>;
}[HostServiceMethod];

export type AnyHostServiceResponseEnvelope =
  | {
      [
        TMethod in HostServiceMethod
      ]: HostServiceSuccessResponseEnvelope<TMethod>;
    }[HostServiceMethod]
  | HostServiceErrorResponseEnvelope;

export type AnyHostServiceEventEnvelope = {
  [TEvent in HostServiceEventName]: HostServiceEventEnvelope<TEvent>;
}[HostServiceEventName];

export type AnyHostServiceMessage =
  | HostServiceReadyEnvelope
  | import("./shared-mcp-transport").SharedMcpHostRequest
  | import("./shared-mcp-transport").SharedMcpHostResponse
  | import("../provider-accounts/host-gateway-credentials").HostGatewayCredentialRequest
  | import("../provider-accounts/host-gateway-credentials").HostGatewayCredentialResponse
  | import("../shared/host-secret-env").HostSecretEnvRequest
  | import("../shared/host-secret-env").HostSecretEnvResponse
  | AnyHostServiceRequestEnvelope
  | AnyHostServiceResponseEnvelope
  | AnyHostServiceEventEnvelope;
