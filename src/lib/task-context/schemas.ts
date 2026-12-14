import { ProviderSessionHistoryCursorsSchema } from "@/lib/providers/provider-session-history-schema";
import { PASTED_TEXT_PREVIEW_MAX_LENGTH } from "@/lib/fs/pasted-text";
import { QuestionReplySchema } from "@/lib/question-reply";
import { APPROVAL_RISKS, ApprovalResolutionSchema } from "@/lib/approvals/approval-resolution";
import { WorkspaceMcpAppTabSchema } from "@/lib/panes/mcp-app-tab";
import { McpAppViewReferenceSchema } from "@/lib/mcp-app/mcp-app-schemas";
import { TurnTerminalReceiptSchema } from "@/lib/providers/turn-terminal-receipt";
import { ProviderAccountProfileIdSchema } from "../providers/provider-accounts";
import { AgentTurnProvenanceSchema } from "@/lib/agents/turn-provenance";
import { ModelExecutionSchema, TurnModelInfoSchema } from "@/lib/providers/model-execution";
import {
  PersistedLensAnnotationSchema,
  LENS_CAPTURE_LIMITS,
} from "../lens/lens-annotation-schema";
import { InlineRenderCommentAttachmentSchema } from "../inline-render/inline-render-comment";
import { LensLogAttachmentSchema } from "../lens/lens-log-attachment";
import { z } from "zod";
import { AutoRoutingModelResolutionSchema } from "@/lib/providers/model-resolution";
import { WorkspaceResumeBriefSchema } from "@/lib/workspace-resume-brief";
import type {
  WorkspaceShell,
  WorkspaceShellLite,
  WorkspaceSnapshot,
} from "@/lib/db/workspaces.db";

const ProviderIdSchema = z.union([
  z.literal("claude-code"),
  z.literal("codex"),
  z.literal("cursor"),
  z.literal("kiro"),
  z.literal("opencode"),
]);
const ManagedExecutionProviderIdSchema = z.union([
  z.literal("claude-code"),
  z.literal("codex"),
]);

const LensFeedbackReferenceSchema = z.object({
  workspaceId: z.string(),
  lensSessionId: z.string().optional(),
  annotation: PersistedLensAnnotationSchema,
}).optional().catch(undefined);

const TextPartSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
  segmentId: z.string().optional(),
  lensFeedback: LensFeedbackReferenceSchema,
});

const ThinkingPartSchema = z.object({
  type: z.literal("thinking"),
  text: z.string(),
  isStreaming: z.boolean(),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
});

const ToolUsePartSchema = z.object({
  type: z.literal("tool_use"),
  agentId: z.string().optional(),
  ownerAgentId: z.string().optional(),
  parentToolUseId: z.string().optional(),
  toolUseId: z.string().optional(),
  toolName: z.string(),
  input: z.string(),
  output: z.string().optional(),
  exitCode: z.number().int().nullable().optional(),
  mcpAppView: McpAppViewReferenceSchema.optional(),
  elapsedSeconds: z.number().optional(),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  progressMessages: z.array(z.string()).optional(),
  reportedModel: z.string().optional(),
  state: z.union([
    z.literal("input-streaming"),
    z.literal("input-available"),
    z.literal("output-available"),
    z.literal("output-error"),
  ]),
});

const CodeDiffPartSchema = z.object({
  type: z.literal("code_diff"),
  filePath: z.string(),
  oldContent: z.string(),
  newContent: z.string(),
  status: z
    .union([z.literal("pending"), z.literal("accepted"), z.literal("rejected")])
    .optional()
    .default("pending"),
});

const FileContextPartSchema = z.object({
  type: z.literal("file_context"),
  filePath: z.string(),
  content: z.string(),
  language: z.string(),
  instruction: z.string().optional(),
});

const ApprovalPartSchema = z.object({
  type: z.literal("approval"),
  toolName: z.string(),
  description: z.string(),
  input: z.string().optional(),
  supportsAllowAlways: z.boolean().optional(),
  trustedToolEntry: z.string().optional(),
  risk: z.enum(APPROVAL_RISKS).optional().catch(undefined),
  ownerAgentId: z.string().optional(),
  expiresAt: z.string().datetime().optional().catch(undefined),
  requestId: z.string(),
  state: z.union([
    z.literal("approval-requested"),
    z.literal("approval-responded"),
    z.literal("approval-interrupted"),
    z.literal("output-denied"),
  ]),
  // Parts saved before the record existed have neither; a malformed record reads as absent.
  resolution: ApprovalResolutionSchema.optional().catch(undefined),
  prompted: z.literal(false).optional().catch(undefined),
});

const UserInputPartSchema = z.object({
  type: z.literal("user_input"),
  delivery: z.literal("async").optional(),
  requestId: z.string(),
  toolName: z.string(),
  questions: z.array(
    z.object({
      key: z.string().optional(),
      question: z.string(),
      header: z.string(),
      options: z.array(
        z.object({
          label: z.string(),
          description: z.string(),
          value: z.string().optional(),
          recommended: z.boolean().optional(),
          preview: z.string().optional(),
        }),
      ),
      multiSelect: z.boolean().optional(),
      inputType: z
        .union([
          z.literal("text"),
          z.literal("number"),
          z.literal("integer"),
          z.literal("boolean"),
          z.literal("url_notice"),
        ])
        .optional(),
      required: z.boolean().optional(),
      placeholder: z.string().optional(),
      allowCustom: z.boolean().optional(),
      defaultValue: z.string().optional(),
      linkUrl: z.string().optional(),
    }),
  ),
  answers: z.record(z.string(), z.string()).optional(),
  state: z.union([
    z.literal("input-requested"),
    z.literal("input-responded"),
    z.literal("input-interrupted"),
    z.literal("input-denied"),
  ]),
});

const ImageContextPartSchema = z.object({
  lensFeedback: LensFeedbackReferenceSchema,
  type: z.literal("image_context"),
  dataUrl: z.string(),
  label: z.string(),
  mimeType: z.string(),
});

const WorkspaceInformationReferenceSchema = z.object({
  section: z.union([
    z.literal("turn-summary"),
    z.literal("lens"),
    z.literal("web"),
    z.literal("notes"),
    z.literal("todo"),
    z.literal("pr"),
    z.literal("jira"),
    z.literal("crane"),
    z.literal("confluence"),
    z.literal("storybook"),
    z.literal("amplify"),
    z.literal("slack"),
    z.literal("figma"),
    z.literal("custom"),
  ]),
  scope: z.union([z.literal("section"), z.literal("item")]),
  itemId: z.string().optional(),
  label: z.string(),
  token: z.string(),
});

const WorkspaceInformationContextPartSchema = z.object({
  type: z.literal("workspace_information_context"),
  reference: WorkspaceInformationReferenceSchema,
});

const TaskContextScopeSchema = z
  .union([z.literal("latest-reply"), z.literal("conversation")])
  .catch("latest-reply");

const TaskFindingIdsSchema = z
  .array(z.string().max(48))
  .max(50)
  .optional()
  .catch(undefined);

const TaskContextPartSchema = z.object({
  type: z.literal("task_context"),
  taskId: z.string(),
  workspaceId: z.string(),
  title: z.string(),
  scope: TaskContextScopeSchema,
  findingIds: TaskFindingIdsSchema,
});

const DocumentContextPartSchema = z.object({
  type: z.literal("document_context"),
  workspaceId: z.string(),
  workspaceName: z.string(),
  filePath: z.string(),
  revision: z.number().int().min(1),
  title: z.string(),
});

const SystemEventPartSchema = z.object({
  type: z.literal("system_event"),
  startedAt: z.string().optional(),
  content: z.string(),
  compactBoundary: z
    .object({
      trigger: z.string().optional(),
      gitRef: z.string().optional(),
    })
    .optional(),
});

const MessagePartSchema = z.discriminatedUnion("type", [
  TextPartSchema,
  ThinkingPartSchema,
  ToolUsePartSchema,
  CodeDiffPartSchema,
  FileContextPartSchema,
  ImageContextPartSchema,
  WorkspaceInformationContextPartSchema,
  TaskContextPartSchema,
  DocumentContextPartSchema,
  ApprovalPartSchema,
  UserInputPartSchema,
  SystemEventPartSchema,
]);

const AttachmentSchema = z.discriminatedUnion("kind", [
  LensLogAttachmentSchema,
  InlineRenderCommentAttachmentSchema,
  z.object({
    kind: z.literal("file"),
    filePath: z.string(),
    pastedText: z.object({
      preview: z.string().max(PASTED_TEXT_PREVIEW_MAX_LENGTH),
      sizeBytes: z.number().int().positive(),
    }).optional().catch(undefined),
  }),
  z.object({
    kind: z.literal("image"),
    id: z.string(),
    dataUrl: z.string(),
    label: z.string(),
    mimeType: z.string().optional(),
  }),
  z.object({
    kind: z.literal("workspace-information"),
    id: z.string(),
    reference: WorkspaceInformationReferenceSchema,
  }),
  z.object({
    kind: z.literal("task-context"),
    id: z.string(),
    taskId: z.string(),
    workspaceId: z.string(),
    title: z.string(),
    scope: TaskContextScopeSchema,
    findingIds: TaskFindingIdsSchema,
    findingsReplyId: z.string().max(200).optional().catch(undefined),
  }),
  z.object({
    kind: z.literal("document-context"),
    id: z.string(),
    workspaceId: z.string(),
    workspaceName: z.string(),
    filePath: z.string(),
    revision: z.number().int().min(1),
    title: z.string(),
  }),
  z.object({
    kind: z.literal("lens-annotations"),
    id: z.string(),
    workspaceId: z.string().optional(),
    lensSessionId: z.string().optional(),
    label: z.string(),
    count: z.number(),
    summary: z.string(),
    content: z.string(),
    displayContent: z.string().optional(),
    // A broken structured pin must not discard the user's textual feedback or
    // the whole workspace. Keep content/summary while omitting unusable pins.
    annotations: z
      .array(PersistedLensAnnotationSchema)
      .max(LENS_CAPTURE_LIMITS.annotations)
      .optional()
      .catch(undefined),
  }),
]);

const PromptDraftRuntimeOverridesSchema = z.object({
  // A malformed pool preference drops only itself, never the snapshot.
  agentRunAccountPool: z
    .object({
      enabled: z.boolean(),
      excludedAccountIds: z.array(ProviderAccountProfileIdSchema).max(100).optional(),
    })
    .strict()
    .optional()
    .catch(undefined),
  claudeAccountProfileId: ProviderAccountProfileIdSchema.optional(),
  codexAccountProfileId: ProviderAccountProfileIdSchema.optional(),
  model: z.string().optional(),
  modelProviderId: ProviderIdSchema.optional(),
  claudePermissionMode: z
    .union([
      z.literal("default"),
      z.literal("acceptEdits"),
      z.literal("bypassPermissions"),
      z.literal("dontAsk"),
      z.literal("auto"),
    ])
    .optional(),
  claudeEffort: z
    .union([
      z.literal("low"),
      z.literal("medium"),
      z.literal("high"),
      z.literal("xhigh"),
      z.literal("max"),
    ])
    .optional(),
  codexReasoningEffort: z
    .union([
      z.literal("minimal"),
      z.literal("low"),
      z.literal("medium"),
      z.literal("high"),
      z.literal("xhigh"),
      z.literal("max"),
      z.literal("ultra"),
    ])
    .optional(),
  codexFastMode: z.boolean().optional(),
  cursorMode: z
    .union([z.literal("agent"), z.literal("ask")])
    .optional(),
  cursorApprovalMode: z
    .union([z.literal("manual"), z.literal("guided"), z.literal("auto")])
    .optional(),
  cursorEffort: z
    .union([
      z.literal("low"),
      z.literal("medium"),
      z.literal("high"),
      z.literal("xhigh"),
      z.literal("max"),
    ])
    .optional(),
  cursorFastMode: z.boolean().optional(),
  kiroApprovalMode: z
    .union([z.literal("manual"), z.literal("auto")])
    .optional(),
  kiroEffort: z
    .union([
      z.literal("low"),
      z.literal("medium"),
      z.literal("high"),
      z.literal("xhigh"),
      z.literal("max"),
    ])
    .optional(),
  opencodeEffort: z
    .union([
      z.literal("minimal"),
      z.literal("low"),
      z.literal("medium"),
      z.literal("high"),
      z.literal("xhigh"),
      z.literal("max"),
    ])
    .optional(),
  autoRouting: z.boolean().optional(),
  boundSecretIds: z.array(z.string().uuid()).optional(),
});
// NOTE: deliberately NOT `.strict()`. `parseWorkspaceSnapshot` is all-or-nothing,
// so one unrecognized key here rejects the ENTIRE workspace snapshot — every task,
// message, and draft — and the empty hydration then overwrites the stored row.
// Unknown keys must degrade to "silently dropped" (a forgotten setting), never to
// "workspace erased". This also makes downgrades safe: an older build reading a
// snapshot written by a newer one loses the new override, not the workspace.

const PromptDraftQueuedNextTurnSchema = z
  .object({
    queuedAt: z.string(),
    sourceTurnId: z.string().optional(),
    content: z.string().optional(),
  })
  .strict();

const PromptDraftQueuedTurnSchema = z
  .object({
    questionReply: QuestionReplySchema.optional(),
    claudeAccountProfileId: ProviderAccountProfileIdSchema.optional(),
    codexAccountProfileId: ProviderAccountProfileIdSchema.optional(),
    id: z.string(),
    queuedAt: z.string(),
    sourceTurnId: z.string().optional(),
    content: z.string(),
    attachedFilePaths: z.array(z.string()).optional().default([]),
    attachments: z.array(AttachmentSchema).optional().default([]),
    // Queue-time provider/model pin. `.catch(undefined)` so an unknown
    // provider id from a newer build degrades to "follow the task provider"
    // instead of rejecting the entire workspace snapshot.
    providerId: ProviderIdSchema.optional().catch(undefined),
    model: z.string().optional().catch(undefined),
    effort: PromptDraftRuntimeOverridesSchema.shape.codexReasoningEffort.catch(
      undefined,
    ),
    autoRouting: z.boolean().optional().catch(undefined),
  })
  .strict();

const PromptDraftBatchItemSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    content: z.string(),
    attachedFilePaths: z.array(z.string()).optional().default([]),
    attachments: z.array(AttachmentSchema).optional().default([]),
  })
  .strict();

const DelegatedExecutionUsageSchema = z
  .object({
    executionId: z.string().min(1),
    role: z.union([z.literal("advisor"), z.literal("worker")]),
    providerId: ProviderIdSchema,
    model: z.string(),
    inputTokens: z.number().optional(),
    outputTokens: z.number().optional(),
    cacheReadTokens: z.number().optional(),
    cacheCreationTokens: z.number().optional(),
    thoughtTokens: z.number().optional(),
    contextUsedTokens: z.number().optional(),
    contextWindowTokens: z.number().optional(),
    contextUsedPercent: z.number().optional(),
    contextCostAmount: z.number().optional(),
    contextCostCurrency: z.string().optional(),
    totalCostUsd: z.number().optional(),
    sessionReused: z.boolean().optional(),
  })
  .strict();

export const ChatMessageSchema = z.object({
  id: z.string(),
  role: z.union([z.literal("user"), z.literal("assistant")]),
  model: z.string(),
  providerId: z.union([
    z.literal("claude-code"),
    z.literal("codex"),
    z.literal("cursor"),
    z.literal("kiro"),
    z.literal("opencode"),
    z.literal("user"),
  ]),
  nativeProviderSessionId: z.string().optional(),
  nativeAccountProfileId: ProviderAccountProfileIdSchema.optional(),
  nativeProviderTurnId: z.string().optional(),
  turnId: z.string().optional(),
  modelResolution: AutoRoutingModelResolutionSchema.optional().catch(undefined),
  modelExecution: ModelExecutionSchema.optional().catch(undefined),
  agentProvenance: AgentTurnProvenanceSchema.optional().catch(undefined),
  modelInfo: TurnModelInfoSchema.optional(),
  content: z.string(),
  displayContent: z.string().optional(),
  questionReply: QuestionReplySchema.optional(),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  isStreaming: z.boolean().optional(),
  terminalStopReason: z.string().optional(),
  terminalReceipt: TurnTerminalReceiptSchema.optional().catch(undefined),
  usage: z
    .object({
      inputTokens: z.number(),
      outputTokens: z.number(),
      cacheReadTokens: z.number().optional(),
      cacheCreationTokens: z.number().optional(),
      thoughtTokens: z.number().optional(),
      contextUsedTokens: z.number().optional(),
      contextWindowTokens: z.number().optional(),
      contextUsedPercent: z.number().optional(),
      contextCostAmount: z.number().optional(),
      contextCostCurrency: z.string().optional(),
      totalCostUsd: z.number().optional(),
      ttftMs: z.number().optional(),
    })
    .optional(),
  delegatedUsage: z.array(DelegatedExecutionUsageSchema).optional(),
  promptSuggestions: z.array(z.string()).optional(),
  providerBoundary: z
    .object({
      providerId: ProviderIdSchema,
      kind: z.union([
        z.literal("thread"),
        z.literal("turn"),
        z.literal("message"),
      ]),
      nativeId: z.string().min(1).max(500),
    })
    .strict()
    .optional(),
  parts: z.array(MessagePartSchema),
  displayParts: z.array(MessagePartSchema).optional(),
  steeredIntoTurnId: z.string().optional(),
  steerDeliveryState: z
    .union([
      z.literal("pending"),
      z.literal("accepted"),
      z.literal("unknown"),
      z.literal("rejected"),
    ])
    .optional(),
  dispatchedFromQueue: z.boolean().optional(),
  // A malformed mark drops to undefined: the row still decodes and renders as
  // before provenance, found through the run that started its turn.
  agentRunPrompt: z
    .object({
      agentRunId: z.string().min(1).max(200),
      assignment: z.string().nullable(),
      // The stage the turn ran; absent on rows written before stages were recorded.
      stageIndex: z.number().int().min(0).optional(),
      isContinuation: z.boolean().optional(),
      stageId: z.string().min(1).max(200).optional(),
    })
    .strict()
    .optional()
    .catch(undefined),
  // A malformed record drops to undefined: the row renders without labels.
  attachmentDelivery: z
    .array(
      z
        .object({
          filePath: z.string().min(1),
          delivery: z.enum(["content", "image", "path", "excluded"]),
          reason: z
            .enum(["too-large", "binary", "image", "pasted-preview", "missing"])
            .optional(),
        })
        .strict(),
    )
    .max(500)
    .optional()
    .catch(undefined),
});

const TaskSourceContextSchema = z
  .object({
    type: z.literal("retrieved_context"),
    sourceId: z.string().min(1).max(512),
    title: z.string().max(1_024).optional(),
    content: z.string().max(512_000),
  })
  .strict();

const TaskSchema = z.object({
  forkParent: z.object({
    taskId: z.string().min(1).max(200),
    workspaceId: z.string().min(1).max(200),
    messageId: z.string().min(1).max(200),
  }).strict().optional(),
  id: z.string(),
  title: z.string(),
  titleManuallySet: z.boolean().optional(),
  parentTaskId: z.string().nullable().optional(),
  provider: ProviderIdSchema,
  updatedAt: z.string(),
  unread: z.boolean(),
  pinned: z.boolean().optional(),
  historyOrderKey: z.number().finite().optional(),
  archivedAt: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  controlMode: z
    .union([z.literal("interactive"), z.literal("managed")])
    .optional()
    .default("interactive"),
  controlOwner: z
    .union([z.literal("stave"), z.literal("external")])
    .optional()
    .default("stave"),
  sourceContexts: z
    .array(TaskSourceContextSchema)
    .max(20)
    .optional()
    .default([]),
  planFilePaths: z.array(z.string()).optional().default([]),
});

const ProviderSessionCursorSchema = z.object({
  nativeSessionId: z.string(),
  syncedThroughMessageId: z.string().optional(),
  syncedThroughMessageIdBySession: ProviderSessionHistoryCursorsSchema.optional().catch(undefined),
  // Expand-only; a malformed revision is dropped, so the record goes again once.
  handoffRevision: z.number().int().min(0).optional().catch(undefined),
});

const TaskProviderSessionEntrySchema = z.union([
  z.string(),
  ProviderSessionCursorSchema,
]);

const TaskProviderSessionStateSchema = z.object({
  accounts: z.record(z.string(), z.object({ "claude-code": TaskProviderSessionEntrySchema.optional(), codex: TaskProviderSessionEntrySchema.optional() })).optional(),
  "claude-code": TaskProviderSessionEntrySchema.optional(),
  codex: TaskProviderSessionEntrySchema.optional(),
  cursor: TaskProviderSessionEntrySchema.optional(),
  kiro: TaskProviderSessionEntrySchema.optional(),
  opencode: TaskProviderSessionEntrySchema.optional(),
  stave: z.string().optional(),
});

const EditorTabSchema = z.object({
  id: z.string(),
  filePath: z.string(),
  kind: z
    .union([z.literal("text"), z.literal("image"), z.literal("git-graph")])
    .optional(),
  language: z.string(),
  content: z.string().optional().default(""),
  contentState: z
    .union([
      z.literal("ready"),
      z.literal("deferred"),
      z.literal("loading"),
      z.literal("too-large"),
      z.literal("read-only"),
    ])
    .optional()
    .default("ready"),
  originalContent: z.string().optional(),
  savedContent: z.string().optional(),
  baseRevision: z.string().nullable().optional(),
  fileSizeBytes: z.number().optional(),
  fileSizeLimitBytes: z.number().optional(),
  hasConflict: z.boolean(),
  conflictRevision: z.string().nullable().optional(),
  isDirty: z.boolean(),
  // A bad value drops only the mode (the tab then uses the remembered one),
  // never the whole snapshot.
  htmlViewMode: z
    .union([z.literal("preview"), z.literal("source")])
    .optional()
    .catch(undefined),
});

const WorkspaceTerminalTabSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    linkedTaskId: z.string().nullable(),
    // Legacy persisted shells may carry a `backend` tag (`ghostty` from the
    // pre-xterm dock renderer, or `xterm`). Both surfaces now render with
    // xterm, so normalize any persisted value to one canonical tag instead of
    // dropping the workspace shell at parse time.
    backend: z
      .union([z.literal("ghostty"), z.literal("xterm")])
      .optional()
      .default("xterm"),
    cwd: z.string(),
    createdAt: z.number().int().nonnegative(),
  })
  .transform((tab) => ({
    ...tab,
    backend: "xterm" as const,
  }));

const WorkspaceCliSessionTabSchema = z.object({
  accountProfileId: ProviderAccountProfileIdSchema.optional(),
  id: z.string(),
  title: z.string(),
  provider: ManagedExecutionProviderIdSchema,
  contextMode: z.union([z.literal("workspace"), z.literal("active-task")]),
  nativeSessionId: z.string().optional(),
  linkedTaskId: z.string().nullable(),
  linkedTaskTitle: z.string().nullable(),
  handoffSummary: z.string(),
  cwd: z.string(),
  createdAt: z.number().int().nonnegative(),
  lastKnownSlotState: z
    .union([
      z.literal("idle"),
      z.literal("running"),
      z.literal("background"),
      z.literal("exited"),
    ])
    .optional(),
  lastExit: z
    .object({
      exitCode: z.number(),
      signal: z.number().optional(),
      at: z.string(),
    })
    .optional(),
});

const WorkspaceActiveSurfacePayloadSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("task"),
    taskId: z.string(),
  }),
  z.object({
    kind: z.literal("cli-session"),
    cliSessionTabId: z.string(),
  }),
  z.object({
    kind: z.literal("compare-run"),
    compareRunId: z.string(),
  }),
  z.object({
    kind: z.literal("lens"),
    lensSessionId: z.string(),
  }),
  z.object({
    kind: z.literal("mcp-app"),
    viewId: z.string(),
  }),
  z.object({
    kind: z.literal("terminal"),
    terminalTabId: z.string(),
  }),
  z.object({
    kind: z.literal("editor"),
    editorTabId: z.string(),
  }),
]);

const WorkspaceActiveSurfaceSchema = z.preprocess((payload) => {
  if (
    payload &&
    typeof payload === "object" &&
    "kind" in payload &&
    (payload.kind === "bridge-view"
      // temporary-migration: bridge-names
      || payload.kind === "fleet-view"
      // end temporary-migration: bridge-names
    )
  ) {
    return { kind: "task", taskId: "" };
  }
  return payload;
}, WorkspaceActiveSurfacePayloadSchema);

const WorkspaceJiraIssueSchema = z.object({
  id: z.string(),
  issueKey: z.string().optional().default(""),
  title: z.string().optional().default(""),
  url: z.string().optional().default(""),
  status: z.string().optional().default(""),
  note: z.string().optional().default(""),
});

const WorkspaceCraneIssueSchema = z.object({
  id: z.string(),
  issueKey: z.string().optional().default(""),
  title: z.string().optional().default(""),
  url: z.string().optional().default(""),
  status: z.string().optional().default(""),
  note: z.string().optional().default(""),
});

const WorkspaceFigmaResourceSchema = z.object({
  id: z.string(),
  title: z.string().optional().default(""),
  url: z.string().optional().default(""),
  nodeId: z.string().optional().default(""),
  note: z.string().optional().default(""),
});

const WorkspaceStorybookResourceAccessSchema = z.object({
  kind: z
    .union([
      z.literal("unknown"),
      z.literal("public"),
      z.literal("requires_github_auth"),
    ])
    .optional()
    .default("unknown"),
  provider: z
    .union([z.literal("unknown"), z.literal("github-pages"), z.literal("web")])
    .optional()
    .default("unknown"),
  externalRepo: z.string().optional().default(""),
  readableVia: z
    .union([z.literal("unknown"), z.literal("web"), z.literal("github_cli")])
    .optional()
    .default("unknown"),
  sourceHint: z.string().optional().default(""),
});

const WorkspaceStorybookResourceSchema = z.object({
  id: z.string(),
  title: z.string().optional().default(""),
  url: z.string().optional().default(""),
  note: z.string().optional().default(""),
  access: WorkspaceStorybookResourceAccessSchema.optional(),
});

const WorkspaceLinkedPullRequestSchema = z.object({
  id: z.string(),
  title: z.string().optional().default(""),
  url: z.string().optional().default(""),
  status: z
    .union([
      z.literal("planned"),
      z.literal("open"),
      z.literal("review"),
      z.literal("merged"),
      z.literal("closed"),
    ])
    .optional()
    .default("planned"),
  note: z.string().optional().default(""),
});

const WorkspaceSlackThreadSchema = z.object({
  id: z.string(),
  url: z.string().optional().default(""),
  channelName: z.string().optional().default(""),
  note: z.string().optional().default(""),
});

const WorkspaceAmplifyLinkSchema = z.object({
  id: z.string(),
  url: z.string().optional().default(""),
  label: z.string().optional().default(""),
  note: z.string().optional().default(""),
});

const WorkspaceConfluencePageSchema = z.object({
  id: z.string(),
  title: z.string().optional().default(""),
  url: z.string().optional().default(""),
  spaceKey: z.string().optional().default(""),
  note: z.string().optional().default(""),
});

const WorkspaceTodoItemSchema = z.object({
  id: z.string(),
  text: z.string().optional().default(""),
  completed: z.boolean().optional().default(false),
  status: z.enum(["pending", "in_progress", "completed"]).optional(),
});

const WorkspaceInfoCustomFieldSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    label: z.string().optional().default(""),
    type: z.literal("text"),
    value: z.string().optional().default(""),
  }),
  z.object({
    id: z.string(),
    label: z.string().optional().default(""),
    type: z.literal("textarea"),
    value: z.string().optional().default(""),
  }),
  z.object({
    id: z.string(),
    label: z.string().optional().default(""),
    type: z.literal("number"),
    value: z.number().nullable().optional().default(null),
  }),
  z.object({
    id: z.string(),
    label: z.string().optional().default(""),
    type: z.literal("boolean"),
    value: z.boolean().optional().default(false),
  }),
  z.object({
    id: z.string(),
    label: z.string().optional().default(""),
    type: z.literal("date"),
    value: z.string().optional().default(""),
  }),
  z.object({
    id: z.string(),
    label: z.string().optional().default(""),
    type: z.literal("url"),
    value: z.string().optional().default(""),
  }),
  z.object({
    id: z.string(),
    label: z.string().optional().default(""),
    type: z.literal("single_select"),
    value: z.string().optional().default(""),
    options: z.array(z.string()).optional().default([]),
  }),
]);

const WorkspaceTurnSummarySchema = z.object({
  turnId: z.string(),
  taskId: z.string(),
  taskTitle: z.string().optional().default(""),
  generatedAt: z.string(),
  model: z.string().optional().default(""),
  requestSummary: z.string().optional().default(""),
  workSummary: z.string().optional().default(""),
});

const WorkspaceInformationSchema = z.object({
  resumeBrief: WorkspaceResumeBriefSchema.nullable().optional(),
  intentAnchorIds: z.array(z.string()).optional(),
  jiraIssues: z.array(WorkspaceJiraIssueSchema).optional().default([]),
  craneIssues: z.array(WorkspaceCraneIssueSchema).optional().default([]),
  confluencePages: z
    .array(WorkspaceConfluencePageSchema)
    .optional()
    .default([]),
  figmaResources: z.array(WorkspaceFigmaResourceSchema).optional().default([]),
  storybookResources: z
    .array(WorkspaceStorybookResourceSchema)
    .optional()
    .default([]),
  linkedPullRequests: z
    .array(WorkspaceLinkedPullRequestSchema)
    .optional()
    .default([]),
  amplifyLinks: z.array(WorkspaceAmplifyLinkSchema).optional().default([]),
  slackThreads: z.array(WorkspaceSlackThreadSchema).optional().default([]),
  turnSummary: WorkspaceTurnSummarySchema.nullable().optional(),
  notes: z.string().optional().default(""),
  todos: z.array(WorkspaceTodoItemSchema).optional().default([]),
  customFields: z.array(WorkspaceInfoCustomFieldSchema).optional().default([]),
});

const ReviewCommentSchema = z.object({
  baseRevision: z.string().optional(),
  id: z.string(),
  filePath: z.string(),
  line: z.number().int().positive().optional(),
  side: z.enum(["original", "modified"]).optional(),
  body: z.string(),
  createdAt: z.string(),
});

export const WorkspaceSnapshotSchema = z.object({
  activeTaskId: z.string(),
  tasks: z.array(TaskSchema),
  messagesByTask: z.record(z.string(), z.array(ChatMessageSchema)),
  promptDraftByTask: z
    .record(
      z.string(),
      z.object({
        text: z.string(),
        questionReply: QuestionReplySchema.optional(),
        attachedFilePaths: z.array(z.string()).optional().default([]),
        attachments: z.array(AttachmentSchema).optional().default([]),
        runtimeOverrides: PromptDraftRuntimeOverridesSchema.optional(),
        promptBatch: z.array(PromptDraftBatchItemSchema).optional(),
        queuedTurns: z.array(PromptDraftQueuedTurnSchema).optional(),
        queuedNextTurn: PromptDraftQueuedNextTurnSchema.optional(),
      }),
    )
    .optional()
    .default({}),
  reviewCommentsByTask: z
    .record(z.string(), z.array(ReviewCommentSchema))
    .optional()
    .default({}),
  providerSessionByTask: z
    .record(z.string(), TaskProviderSessionStateSchema)
    .optional()
    .default({}),
  editorTabs: z.array(EditorTabSchema).optional().default([]),
  activeEditorTabId: z.string().nullable().optional().default(null),
  terminalTabs: z.array(WorkspaceTerminalTabSchema).optional().default([]),
  activeTerminalTabId: z.string().nullable().optional().default(null),
  terminalDocked: z.boolean().optional().default(false),
  cliSessionTabs: z.array(WorkspaceCliSessionTabSchema).optional().default([]),
  activeCliSessionTabId: z.string().nullable().optional().default(null),
  activeSurface: WorkspaceActiveSurfaceSchema.optional().default({
    kind: "task",
    taskId: "",
  }),
  // Universal pane/tab model. Optional WITHOUT defaults on purpose: a missing
  // field means "legacy snapshot" and triggers migration defaults at load time
  // (e.g. openTaskTabIds = all non-archived tasks), while an explicit empty
  // array means the user closed those tabs.
  openTaskTabIds: z.array(z.string()).optional(),
  mcpAppTabs: z.array(WorkspaceMcpAppTabSchema).optional(),
  lensTabs: z
    .array(
      z.object({
        id: z.string(),
        createdAt: z.number().optional().default(0),
      }),
    )
    .optional(),
  paneTabMeta: z
    .record(
      z.string(),
      z.object({
        customTitle: z.string().optional(),
        customIcon: z.string().optional(),
        pinned: z.boolean().optional(),
      }),
    )
    .optional(),
  dockLayout: z.record(z.string(), z.unknown()).nullable().optional(),
  workspaceInformation: WorkspaceInformationSchema.optional().default({
    jiraIssues: [],
    craneIssues: [],
    confluencePages: [],
    figmaResources: [],
    storybookResources: [],
    linkedPullRequests: [],
    amplifyLinks: [],
    slackThreads: [],
    notes: "",
    todos: [],
    customFields: [],
  }),
});

export const WorkspaceShellSchema = WorkspaceSnapshotSchema.omit({
  messagesByTask: true,
}).extend({
  messageCountByTask: z
    .record(z.string(), z.number().int().nonnegative())
    .optional()
    .default({}),
});

export const WorkspaceShellLiteSchema = WorkspaceShellSchema.pick({
  activeTaskId: true,
  tasks: true,
  promptDraftByTask: true,
  reviewCommentsByTask: true,
  providerSessionByTask: true,
  messageCountByTask: true,
});

export function parseWorkspaceSnapshot(args: {
  payload: unknown;
}): WorkspaceSnapshot | null {
  const parsed = WorkspaceSnapshotSchema.safeParse(args.payload);
  if (!parsed.success) {
    console.error(
      "[task-context] invalid workspace snapshot payload",
      parsed.error.flatten(),
    );
    return null;
  }
  return parsed.data as WorkspaceSnapshot;
}

export function parseWorkspaceShell(args: {
  payload: unknown;
}): WorkspaceShell | null {
  const parsed = WorkspaceShellSchema.safeParse(args.payload);
  if (!parsed.success) {
    console.error(
      "[task-context] invalid workspace shell payload",
      parsed.error.flatten(),
    );
    return null;
  }
  return parsed.data as WorkspaceShell;
}

export function parseWorkspaceShellLite(args: {
  payload: unknown;
}): WorkspaceShellLite | null {
  const parsed = WorkspaceShellLiteSchema.safeParse(args.payload);
  if (!parsed.success) {
    console.error(
      "[task-context] invalid workspace shell lite payload",
      parsed.error.flatten(),
    );
    return null;
  }
  return parsed.data as WorkspaceShellLite;
}
