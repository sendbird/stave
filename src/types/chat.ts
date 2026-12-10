import type { QuestionReply } from "@/lib/question-reply";
import type { McpAppViewReference } from "@/lib/mcp-app/mcp-app-view";
import type { AgentTurnProvenance } from "../lib/agents/turn-provenance";
import type { ModelExecution } from "@/lib/providers/model-execution";
import type { InlineRenderCommentAttachment } from "@/lib/inline-render/inline-render-comment";
import type { LensLogAttachment } from "@/lib/lens/lens-log-attachment";
import type { LensAnnotation } from "@/lib/lens/lens.types";
// Type-only, and `provider.types` imports this module the same way, so the
// cycle is erased at compile time rather than existing at runtime.
import type {
  AutoRoutingModelResolution,
  DelegatedExecutionUsage,
  ProviderId,
} from "@/lib/providers/provider.types";
import type { WorkspaceInformationReference } from "@/lib/workspace-information-references";

export type MessageRole = "user" | "assistant";

export type MessagePartType =
  | "text"
  | "thinking"
  | "tool_use"
  | "code_diff"
  | "file_context"
  | "image_context"
  | "workspace_information_context"
  | "task_context"
  | "document_context"
  | "approval"
  | "user_input"
  | "system_event";

export type Attachment =
  | LensLogAttachment
  | InlineRenderCommentAttachment
  | { kind: "file"; filePath: string; pastedText?: { preview: string; sizeBytes: number } }
  | {
      kind: "image";
      id: string;
      dataUrl: string;
      label: string;
      mimeType?: string;
    }
  | {
      kind: "workspace-information";
      id: string;
      reference: WorkspaceInformationReference;
    }
  | {
      /** Another task's conversation, sent as context with this prompt. */
      kind: "task-context";
      id: string;
      taskId: string;
      workspaceId: string;
      /** The task's title when attached, so the chip reads even if it is renamed or archived. */
      title: string;
      scope: TaskContextScope;
      /**
       * For a review task: the structured findings the user chose to send.
       * The provider receives those findings instead of the whole reply.
       */
      findingIds?: string[];
      /** The review reply `findingIds` were read from. */
      findingsReplyId?: string;
    }
  | {
      /**
       * A recorded revision of another workspace's document, sent as context
       * with this prompt. The workspace may have been deleted since.
       */
      kind: "document-context";
      id: string;
      workspaceId: string;
      /** The workspace's name when attached, so the chip reads after it is deleted. */
      workspaceName: string;
      filePath: string;
      revision: number;
      title: string;
    }
  | {
      kind: "lens-annotations";
      id: string;
      workspaceId?: string;
      lensSessionId?: string;
      label: string;
      count: number;
      summary: string;
      content: string;
      displayContent?: string;
      annotations?: LensAnnotation[];
    };

export type PastedTextAttachment = Extract<Attachment, { kind: "file" }> & {
  pastedText: { preview: string; sizeBytes: number };
};

export function isPastedTextAttachment(attachment: Attachment): attachment is PastedTextAttachment {
  return attachment.kind === "file" && Boolean(attachment.pastedText);
}

/**
 * How much of an attached task travels with the prompt: its latest reply (the
 * conclusion), or its recent exchanges (the asks and answers that led there).
 */
export type TaskContextScope = "latest-reply" | "conversation";

export type ClaudePermissionMode =
  "default" | "acceptEdits" | "bypassPermissions" | "dontAsk" | "auto";

export interface PromptDraftRuntimeOverrides {
  /**
   * The next Run's account pool: off unless `enabled`. The user's left-out
   * accounts are kept, so an account added later joins by default.
   */
  agentRunAccountPool?: { enabled: boolean; excludedAccountIds?: string[] };
  claudeAccountProfileId?: string;
  codexAccountProfileId?: string;
  claudePermissionMode?: ClaudePermissionMode;
  claudeEffort?: "low" | "medium" | "high" | "xhigh" | "max";
  codexReasoningEffort?:
    "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
  codexFastMode?: boolean;
  cursorMode?: "agent" | "ask";
  cursorEffort?: "low" | "medium" | "high" | "xhigh" | "max";
  cursorFastMode?: boolean;
  kiroEffort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** OpenCode effort; a model offers the subset its variants support. */
  opencodeEffort?: "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  autoRouting?: boolean;
  model?: string;
  /**
   * Provider identity for `model`. Required for catalogs whose model ids
   * overlap another provider (for example a provider routing GPT or Claude
   * families). Legacy drafts without it still use model-name inference.
   */
  modelProviderId?: ProviderId;
  /**
   * Ids of vault secrets bound to this task for env injection. Persists in the
   * workspace snapshot so a binding survives restart. Ids only — never values.
   */
  boundSecretIds?: string[];
}

export type TurnModelEffort = NonNullable<
  | PromptDraftRuntimeOverrides["claudeEffort"]
  | PromptDraftRuntimeOverrides["codexReasoningEffort"]
  | PromptDraftRuntimeOverrides["cursorEffort"]
  | PromptDraftRuntimeOverrides["kiroEffort"]
  | PromptDraftRuntimeOverrides["opencodeEffort"]
>;

export interface TurnModelInfo {
  effort: TurnModelEffort;
  fastMode?: boolean;
}

export interface PromptDraftQueuedNextTurn {
  queuedAt: string;
  sourceTurnId?: string;
  content?: string;
}

export interface PromptDraftQueuedTurn {
  questionReply?: QuestionReply;
  claudeAccountProfileId?: string;
  codexAccountProfileId?: string;
  id: string;
  queuedAt: string;
  sourceTurnId?: string;
  content: string;
  attachedFilePaths: string[];
  attachments: Attachment[];
  /**
   * Provider selected in the composer at the moment this turn was queued.
   * Manual dispatch runs the turn on this provider, so changing the selector
   * while another turn streams never retargets already-queued turns.
   * Absent on legacy queue items, which keep following the task's provider,
   * and on Stave Auto items which re-route at dispatch instead.
   */
  providerId?: ProviderId;
  /**
   * Model selected at the moment this turn was queued, applied together with
   * {@link providerId} at dispatch. Falls back to the provider's settings
   * model when absent or when it no longer belongs to that provider.
   */
  model?: string;
  /** Effort selected at queue time; absent on legacy queue items. */
  effort?: PromptDraftRuntimeOverrides["codexReasoningEffort"];
  /**
   * Composer was on Stave Auto when this turn was queued. Dispatch re-runs
   * the router instead of pinning the task's current provider/model — that
   * pin would otherwise freeze Cursor's own `auto` model as "Cursor Auto".
   */
  autoRouting?: boolean;
}

export interface PromptDraftBatchItem {
  id: string;
  createdAt: string;
  content: string;
  attachedFilePaths?: string[];
  attachments?: Attachment[];
}

export interface PromptDraft {
  questionReply?: QuestionReply;
  text: string;
  attachedFilePaths: string[];
  attachments: Attachment[];
  runtimeOverrides?: PromptDraftRuntimeOverrides;
  promptBatch?: PromptDraftBatchItem[];
  queuedTurns?: PromptDraftQueuedTurn[];
  /** Legacy single-item queue kept for reading older persisted drafts. */
  queuedNextTurn?: PromptDraftQueuedNextTurn;
}

export interface LensFeedbackReference {
  workspaceId: string;
  lensSessionId?: string;
  annotation: LensAnnotation;
}

export interface MessagePartBase {
  type: MessagePartType;
}

export interface TextPart extends MessagePartBase {
  /** UI-only captured evidence on user display parts; not provider history. */
  lensFeedback?: LensFeedbackReference;
  type: "text";
  text: string;
  /** Preserves provider-side text item boundaries across streamed deltas. */
  segmentId?: string;
}

export interface ThinkingPart extends MessagePartBase {
  type: "thinking";
  text: string;
  isStreaming: boolean;
  startedAt?: string;
  completedAt?: string;
}

export interface ToolUsePart extends MessagePartBase {
  agentId?: string;
  ownerAgentId?: string;
  parentToolUseId?: string;
  type: "tool_use";
  toolUseId?: string;
  toolName: string;
  input: string;
  output?: string;
  /** A real process exit status; absent when the provider did not supply one. */
  exitCode?: number | null;
  /** The MCP App view the call produced, captured by the runtime at completion. */
  mcpAppView?: McpAppViewReference;
  state:
    "input-streaming" | "input-available" | "output-available" | "output-error";
  elapsedSeconds?: number;
  /**
   * When the runtime first saw the call and first saw it finished (ISO). Absent
   * when the runtime did not observe it, including every call saved before
   * runtimes stamped tool events; nothing fills it in from another clock.
   */
  startedAt?: string;
  completedAt?: string;
  /** Progress messages streamed from a running subagent (Agent tool only). */
  progressMessages?: string[];
  /**
   * The model the spawned subagent's own responses reported (Agent tool only).
   * Absent when the provider did not report one; the spawn input's `model` is
   * only what was asked for.
   */
  reportedModel?: string;
}

export interface CodeDiffPart extends MessagePartBase {
  type: "code_diff";
  filePath: string;
  oldContent: string;
  newContent: string;
  status: "pending" | "accepted" | "rejected";
}

export interface FileContextPart extends MessagePartBase {
  type: "file_context";
  filePath: string;
  content: string;
  language: string;
  instruction?: string;
}

export interface ApprovalPart extends MessagePartBase {
  type: "approval";
  toolName: string;
  description: string;
  input?: string;
  /** See the `approval` provider event: "Always allow" is honored on later calls. */
  supportsAllowAlways?: boolean;
  /**
   * See the `approval` provider event: the trusted-tools entry "Always allow"
   * adds. Its presence is what lets the resolved card name the rule and
   * remove it again.
   */
  trustedToolEntry?: string;
  /** See `ApprovalRisk`: set only when the request itself says so. */
  risk?: import("@/lib/approvals/approval-resolution").ApprovalRisk;
  /** See the `approval` provider event: the subagent that asked; absent for the main loop. */
  ownerAgentId?: string;
  /** See the `approval` provider event: when the runtime denies it if nobody answers. */
  expiresAt?: string;
  requestId: string;
  state:
    | "approval-requested"
    | "approval-responded"
    | "approval-interrupted"
    | "output-denied";
  /**
   * Who decided the request, what and when, once Stave recorded it. Absent on
   * requests decided before the record existed and on those the provider
   * moved past without Stave seeing who decided.
   */
  resolution?: import("@/lib/approvals/approval-resolution").ApprovalResolution;
  /**
   * `false`: nobody was asked. A Stave rule or the provider's permission mode
   * decided the request as it arrived, so it never showed as a card and is
   * kept for the approval record only. Absent: the request was shown.
   */
  prompted?: false;
}

export interface UserInputOption {
  label: string;
  description: string;
  value?: string;
  recommended?: boolean;
  /**
   * What choosing the option would look like (a snippet, a mockup in text),
   * shown while the option has focus or the pointer. Claude's
   * `AskUserQuestion` reports it; Codex and Cursor questions have no such
   * field. Plain text, never rendered as markdown.
   */
  preview?: string;
}

export interface UserInputQuestion {
  key?: string;
  question: string;
  header: string;
  options: UserInputOption[];
  multiSelect?: boolean;
  inputType?: "text" | "number" | "integer" | "boolean" | "url_notice";
  required?: boolean;
  placeholder?: string;
  allowCustom?: boolean;
  defaultValue?: string;
  linkUrl?: string;
}

export interface UserInputPart extends MessagePartBase {
  type: "user_input";
  delivery?: "async";
  requestId: string;
  toolName: string;
  questions: UserInputQuestion[];
  answers?: Record<string, string>;
  state:
    | "input-requested"
    | "input-responded"
    | "input-interrupted"
    | "input-denied";
}

export interface ImageContextPart extends MessagePartBase {
  lensFeedback?: LensFeedbackReference;
  type: "image_context";
  dataUrl: string;
  label: string;
  mimeType: string;
}

export interface WorkspaceInformationContextPart extends MessagePartBase {
  type: "workspace_information_context";
  reference: WorkspaceInformationReference;
}

/** A task attached as context, shown on the user message that carried it. */
export interface TaskContextPart extends MessagePartBase {
  type: "task_context";
  taskId: string;
  workspaceId: string;
  title: string;
  scope: TaskContextScope;
  findingIds?: string[];
}

/** Another workspace's document attached as context, shown on the user message that carried it. */
export interface DocumentContextPart extends MessagePartBase {
  type: "document_context";
  workspaceId: string;
  workspaceName: string;
  filePath: string;
  revision: number;
  title: string;
}

export interface SystemEventPart extends MessagePartBase {
  /** Renderer observation of compaction start; absent on older saved parts. */
  startedAt?: string;
  type: "system_event";
  content: string;
  compactBoundary?: {
    trigger?: string;
    gitRef?: string;
  };
}

export type MessagePart =
  | TextPart
  | ThinkingPart
  | ToolUsePart
  | CodeDiffPart
  | FileContextPart
  | ImageContextPart
  | WorkspaceInformationContextPart
  | TaskContextPart
  | DocumentContextPart
  | ApprovalPart
  | UserInputPart
  | SystemEventPart;

/**
 * Where a user message an agent run wrote came from, recorded by the host when
 * it writes the row. The transcript shows the assignment with the compiled
 * prompt folded under it from the first frame, without waiting for the run.
 */
export interface AgentRunPromptProvenance {
  /** The run (agent run) whose turn this prompt started. */
  agentRunId: string;
  /** The assignment as the user wrote it; null for a run prompt without one, such as the reminder to report. */
  assignment: string | null;
  /**
   * The workflow stage the turn ran, by index and id. A stage after the first
   * draws as Stave's stage card instead of repeating the assignment as the
   * user's bubble. Absent on rows written before stages were recorded.
   */
  stageIndex?: number;
  stageId?: string;
  /** A later turn in this run, including a retry of its first stage. */
  isContinuation?: boolean;
}

export interface ChatMessage {
  questionReply?: QuestionReply;
  id: string;
  role: MessageRole;
  model: string;
  providerId: ProviderId | "user";
  /** Stave execution that produced this row, independent of native provider IDs. */
  turnId?: string;
  /**
   * Native provider session/thread that produced this assistant response.
   * Kept on the message so point-in-time actions cannot accidentally target a
   * newer session after a task has switched or reset providers.
   */
  nativeProviderSessionId?: string;
  nativeAccountProfileId?: string;
  /**
   * Native provider turn/message identifier used for point-in-time fork and
   * rollback actions. For Claude this is SDKAssistantMessage.uuid; for Codex
   * it is the App Server turn id.
   */
  nativeProviderTurnId?: string;
  modelInfo?: TurnModelInfo;
  /** Explanation captured for an automatic primary-model routing decision. */
  modelResolution?: AutoRoutingModelResolution;
  modelExecution?: ModelExecution;
  agentProvenance?: AgentTurnProvenance;
  content: string;
  displayContent?: string;
  startedAt?: string;
  completedAt?: string;
  isStreaming?: boolean;
  /** Terminal provider reason for this exact turn, persisted with the row. */
  terminalStopReason?: string;
  terminalReceipt?: import("@/lib/providers/turn-terminal-receipt").TurnTerminalReceipt;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    thoughtTokens?: number;
    contextUsedTokens?: number;
    contextWindowTokens?: number;
    /** 0-100, for providers that report a percentage instead of raw tokens. */
    contextUsedPercent?: number;
    contextCostAmount?: number;
    contextCostCurrency?: string;
    totalCostUsd?: number;
    ttftMs?: number;
  };
  /** Per-execution breakdown; already included in the turn-level usage total. */
  delegatedUsage?: DelegatedExecutionUsage[];
  promptSuggestions?: string[];
  /** Provider-native history boundary used for branch and rewind actions. */
  providerBoundary?: {
    providerId: ProviderId;
    kind: "thread" | "turn" | "message";
    nativeId: string;
  };
  parts: MessagePart[];
  displayParts?: MessagePart[];
  /**
   * Set on a user message that was steered (injected) into an already-running
   * turn rather than starting a new one. Records the turnId it was injected
   * into. Absent for normal user messages.
   */
  steeredIntoTurnId?: string;
  /**
   * Delivery state for a mid-turn steer. Accepted steers are persisted so the
   * transcript can distinguish them from new user turns.
   */
  steerDeliveryState?: "pending" | "accepted" | "unknown" | "rejected";
  /**
   * Set on a user message that started a turn because a queued follow-up
   * dispatched, not because the composer sent a new draft. The composer
   * selection can change after the item was queued, so the transcript has
   * to keep this mark.
   */
  dispatchedFromQueue?: boolean;
  /** Set on a user message an agent run wrote: the compiled prompt in `content`, the user's words here. */
  agentRunPrompt?: AgentRunPromptProvenance;
  /**
   * How each attached workspace file went into this message's request, set
   * only by an immediate chat send. Absent on every other path, so a missing
   * record never reads as "excluded".
   */
  attachmentDelivery?: AttachmentDeliveryRecord[];
}

/**
 * Sent as text, sent to the model as an image (a workspace image the provider
 * passes as native image input), sent as a path the agent reads, or left out.
 */
export type AttachmentDelivery = "content" | "image" | "path" | "excluded";

export type AttachmentDeliveryReason =
  | "too-large"
  | "binary"
  | "image"
  | "pasted-preview"
  | "missing";

export interface AttachmentDeliveryRecord {
  filePath: string;
  delivery: AttachmentDelivery;
  reason?: AttachmentDeliveryReason;
}

export type EditorTabContentState =
  "ready" | "deferred" | "loading" | "too-large" | "read-only";

export type TaskControlMode = "interactive" | "managed";
export type TaskControlOwner = "stave" | "external";

export interface TaskSourceContext {
  type: "retrieved_context";
  sourceId: string;
  title?: string;
  content: string;
}

export interface TaskTakeoverResult {
  ok: boolean;
  message?: string;
  craneReceiptPending?: boolean;
}

export interface Task {
  /** The source response of a conversation fork, separate from delegation. */
  forkParent?: { taskId: string; workspaceId: string; messageId: string };
  id: string;
  title: string;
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
  controlMode: TaskControlMode;
  controlOwner: TaskControlOwner;
  /**
   * Locally persisted source material attached to this task. It remains
   * inspectable in the task UI and is reattached to every later provider turn.
   */
  sourceContexts?: TaskSourceContext[];
  /**
   * Set when the user renames the task by hand. Once set, the automatic
   * task-name suggestion loop stops overwriting the title so a deliberate
   * name is never clobbered (and no further suggestion queries are fired).
   */
  titleManuallySet?: boolean;
  /** Legacy relative paths to persisted plan files kept for snapshot compatibility. */
  planFilePaths?: string[];
  /**
   * Id of the task that delegated this one, denormalized from the run ledger
   * (which stays the source of truth) and frozen when the child row is created.
   */
  parentTaskId?: string | null;
}

export interface EditorTab {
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
  /**
   * The file changed on disk under unsaved edits. Saving is refused until the
   * user picks Keep mine or Reload, so `baseRevision` keeps pointing at the
   * revision the edits started from.
   */
  hasConflict: boolean;
  /** Disk revision the tab last conflicted with; set while `hasConflict`. */
  conflictRevision?: string | null;
  isDirty: boolean;
  /**
   * How this `.html` tab shows: the rendered page or its source. Set when the
   * tab opens (from `settings.editorHtmlViewMode`) and by the preview toggle;
   * absent on other tabs and on HTML tabs restored without it, which then
   * use the setting.
   */
  htmlViewMode?: "preview" | "source";
}
