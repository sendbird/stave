import type { WorkspaceMcpAppTab } from "../../src/lib/panes/mcp-app-tab";
import type { TurnTerminalReceipt } from "./turn-terminal-receipt";
import type { ChatMessage, EditorTabContentState, PromptDraft } from "../../src/types/chat";
import type { AppNotificationKind } from "../../src/lib/notifications/notification.types";
import type { ReviewComment } from "../../src/types/review";
import type { TaskProviderSessionState } from "../../src/lib/db/workspaces.db";
import type { ProviderId, TurnRequestMeasurement } from "../../src/lib/providers/provider.types";
import type {
  PaneDockLayout,
  PaneTabMeta,
  WorkspaceLensTab,
} from "../../src/lib/panes/types";
import type {
  WorkspaceActiveSurface,
  WorkspaceCliSessionTab,
  WorkspaceTerminalTab,
} from "../../src/lib/terminal/types";
import type { WorkspaceInformationState } from "../../src/lib/workspace-information";

export interface PersistenceTaskRow {
  forkParent?: { taskId: string; workspaceId: string; messageId: string };
  id: string;
  title: string;
  titleManuallySet?: boolean;
  provider: ProviderId;
  updatedAt: string;
  unread: boolean;
  pinned?: boolean;
  /**
   * Task History position, set only when the user places the task. It shares a
   * scale with `updatedAt` milliseconds, so unplaced tasks sort by activity
   * among placed ones. Absent keeps activity order; the sidebar ignores it.
   */
  historyOrderKey?: number;
  archivedAt?: string | null;
  controlMode?: "interactive" | "managed";
  controlOwner?: "stave" | "external";
  /**
   * Delegation link, present only on a delegated task row. Carried on the
   * snapshot blob rather than the `tasks` index table, which only indexes the
   * columns archival reconciliation reads.
   */
  parentTaskId?: string | null;
}

export interface PersistenceChatMessageRow {
  id: string;
  role: "user" | "assistant";
  model: string;
  providerId: string;
  modelInfo?: ChatMessage["modelInfo"];
  content: string;
  isStreaming?: boolean;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    totalCostUsd?: number;
  };
  delegatedUsage?: ChatMessage["delegatedUsage"];
  promptSuggestions?: string[];
  parts: unknown[];
}

export interface PersistenceWorkspaceSnapshot {
  activeTaskId: string;
  tasks: PersistenceTaskRow[];
  messagesByTask: Record<string, PersistenceChatMessageRow[]>;
  promptDraftByTask?: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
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
  /**
   * Universal pane/tab model. Optional WITHOUT defaults on purpose: a missing
   * field means "legacy snapshot" (migrated at load time in the renderer),
   * while an explicit empty value means the user closed those tabs.
   */
  openTaskTabIds?: string[];
  lensTabs?: WorkspaceLensTab[];
  mcpAppTabs?: WorkspaceMcpAppTab[];
  paneTabMeta?: Record<string, PaneTabMeta>;
  dockLayout?: PaneDockLayout | null;
  workspaceInformation?: WorkspaceInformationState;
}

export interface PersistenceWorkspaceShell {
  activeTaskId: string;
  tasks: PersistenceTaskRow[];
  promptDraftByTask?: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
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
  /**
   * Universal pane/tab model. Optional WITHOUT defaults on purpose: a missing
   * field means "legacy shell" (migrated at load time in the renderer),
   * while an explicit empty value means the user closed those tabs.
   */
  openTaskTabIds?: string[];
  lensTabs?: WorkspaceLensTab[];
  mcpAppTabs?: WorkspaceMcpAppTab[];
  paneTabMeta?: Record<string, PaneTabMeta>;
  dockLayout?: PaneDockLayout | null;
  workspaceInformation?: WorkspaceInformationState;
  messageCountByTask?: Record<string, number>;
}

/** On-disk shell adds lazy editor artifact pointers; renderer shells omit them. */
export interface PersistedWorkspaceShellPayload extends PersistenceWorkspaceShell {
  editorTabsArtifactId?: string | null;
  editorTabsArtifactRelativePath?: string | null;
}

export interface PersistenceWorkspaceShellLite {
  activeTaskId: string;
  tasks: PersistenceTaskRow[];
  promptDraftByTask?: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
  providerSessionByTask?: Record<string, TaskProviderSessionState>;
  messageCountByTask?: Record<string, number>;
}

export interface PersistenceWorkspaceShellSummary {
  activeTaskId: string;
  tasks: PersistenceTaskRow[];
  messageCountByTask?: Record<string, number>;
  terminalTabCount?: number;
  cliSessionTabCount?: number;
  /**
   * Same "absent means legacy, empty means closed" contract as the full shell.
   * Summary consumers need it to tell an open task apart from one whose tab the
   * user closed without archiving.
   */
  openTaskTabIds?: string[];
}

export interface PersistenceWorkspaceSummary {
  id: string;
  name: string;
  updatedAt: string;
}

export interface PersistenceTaskMessagesPage {
  messages: PersistenceChatMessageRow[];
  totalCount: number;
  limit: number;
  offset: number;
  hasMoreOlder: boolean;
}

export interface PersistenceRepositoryRegistryEntry {
  repositoryPath: string;
  repositoryName: string;
  lastOpenedAt: string;
  defaultBranch: string;
  workspaces: Array<{
    id: string;
    name: string;
    updatedAt: string;
  }>;
  activeWorkspaceId: string;
  workspaceBranchById: Record<string, string>;
  workspacePathById: Record<string, string>;
  workspaceDefaultById: Record<string, boolean>;
  /** Recorded user/turn activity; shell snapshot writes are not activity. */
  workspaceLastActiveAtById?: Record<string, string>;
  /** Externally owned worktrees must never be removed by workspace cleanup. */
  linkedWorkspacePaths?: string[];
  repositoryBasePrompt?: string;
  /** Free-text branch naming rule saved in repository settings; kickoff and Tars follow it. */
  kickoffBranchNamingRule?: string;
  newWorkspaceInitCommand?: string;
  newWorkspaceUseRootNodeModulesSymlink?: boolean;
  archivedWorkspacePaths?: string[];
}

/**
 * Token usage for one turn, stored on the turn row rather than only inside the
 * assistant message's JSON so spend can be queried per turn over time.
 */
export interface PersistenceTurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  thoughtTokens?: number;
  totalCostUsd?: number;
  /** Absent (unknown) on rows written before Stave measured the request. */
  turnRequest?: TurnRequestMeasurement;
}

export interface PersistenceTurnSummary {
  id: string;
  workspaceId: string;
  taskId: string;
  providerId: ProviderId;
  createdAt: string;
  completedAt: string | null;
  usage: PersistenceTurnUsage | null;
  terminalReceipt?: TurnTerminalReceipt | null;
}

export interface PersistenceLocalMcpRequestLog {
  id: string;
  httpMethod: string;
  path: string;
  rpcMethod: string | null;
  rpcRequestId: string | null;
  toolName: string | null;
  statusCode: number;
  durationMs: number;
  hasRequestPayload: boolean;
  requestPayload: unknown | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface PersistenceLocalMcpRequestLogCreateInput extends Omit<
  PersistenceLocalMcpRequestLog,
  "createdAt" | "hasRequestPayload"
> {
  createdAt?: string;
}

export interface PersistenceLocalMcpRequestLogPage {
  logs: PersistenceLocalMcpRequestLog[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export type PersistenceNotificationKind = AppNotificationKind;

export type PersistenceNotificationAction = {
  type: "approval";
  requestId: string;
  messageId?: string | null;
};

export interface PersistenceNotificationRecord {
  id: string;
  kind: PersistenceNotificationKind;
  title: string;
  body: string;
  repositoryPath: string | null;
  repositoryName: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  taskId: string | null;
  taskTitle: string | null;
  turnId: string | null;
  providerId: ProviderId | null;
  action: PersistenceNotificationAction | null;
  payload: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
  resolvedAt?: string | null;
  expiresAt?: string | null;
}

export interface PersistenceNotificationCreateInput extends Omit<
  PersistenceNotificationRecord,
  "createdAt" | "readAt"
> {
  createdAt?: string;
  readAt?: string | null;
  dedupeKey?: string | null;
}

export interface PersistenceRpcRequest {
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

export interface PersistenceRpcSuccessResponse<TResult = unknown> {
  id: string;
  ok: true;
  result: TResult;
}

export interface PersistenceRpcErrorResponse {
  id: string;
  ok: false;
  error: string;
}

export type PersistenceRpcResponse<TResult = unknown> =
  PersistenceRpcSuccessResponse<TResult> | PersistenceRpcErrorResponse;
