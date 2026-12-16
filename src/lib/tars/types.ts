import { TarsSavedMarkdownListSchema } from "./saved-markdown";
import type { TarsUndoActionInput } from "./action-undo";
import type { TarsUndoActionResult } from "./conversation";
import { z } from "zod";
import { TarsCompletionGoalSchema } from "./completion";
import type { TarsPublishInput, TarsPublishPreview, TarsPublishPreviewInput, TarsPublishResult } from "./publication";
import type { TarsBrief, TarsBriefInput } from "./brief";
import type { TarsAttachmentFile, TarsAttachmentImage, TarsAttachmentInput } from "./attachment-image";
import type { TarsUsageInput, TarsUsageReport } from "./usage";
import type { SaveTarsComposerDraftInput, TarsComposerDraft } from "./composer-draft";
import type {
  CancelTarsMessageInput, GetTarsConversationInput, TarsActInput, TarsActResult, TarsAnswerInput, TarsAnswerResult, TarsConversation, TarsMessageView, TarsDismissInput,
  TarsMessageInput, TarsConversationSettings, TarsReprioritizeInput,
} from "./conversation";
import { SecondaryRunRuntimeHintsSchema } from "../runs/secondary-run";
import { AGENT_RUN_LIMITS, STAGE_BLOCK_KINDS } from "../agent-runs/domain";
import { TARS_BRANCH_NAME_MAX_CHARS, TARS_BRANCH_SUFFIX_CHARS } from "./branch-name";
import { TarsPublicationSchema } from "./publication";
import { TarsMergeArchiveSchema } from "./merge-archive";
import type { TarsAwayState } from "./away-state";
import { TARS_DEFAULT_PROFILE_NAME_MAX_CHARS, TarsProfileIdSchema, type TarsProfileScope } from "./profile-id";
import { TarsTrayClearedSchema, type TarsClearInput, type TarsClearRecord, type TarsUndoClearInput, type TarsViewSettings } from "./clearing";

/** The longest message the user can send Tars. */
export const TARS_MESSAGE_MAX_CHARS = 32_000;
/** A responsibility's instruction becomes its run's assignment, so it shares that limit. */
export const TARS_ASSIGNMENT_MAX_CHARS = AGENT_RUN_LIMITS.maxAssignmentChars;

/** The durable personal identity is independent of any worker or provider session. */
export const TARS_IPC = Object.freeze({
  get: "tars:get",
  create: "tars:create",
  act: "tars:act",
  undoAction: "tars:undo-action",
  updateIdentity: "tars:update-identity",
  sendMessage: "tars:send-message",
  configureConversation: "tars:configure-conversation",
  getConversation: "tars:get-conversation",
  cancelMessage: "tars:cancel-message",
  /** Answers one decision card option (click, key or a bound short answer); controls take `tars:act`'s host path. */
  answer: "tars:answer",
  /** Closes one waiting decision card without an option (the user's Dismiss); nothing applies. */
  dismissDecision: "tars:dismiss-decision",
  /** Confirms one publish card: the host commits, pushes and opens a draft pull request. */
  publish: "tars:publish",
  /** Reads what a publish card shows (repository, branches, changed files, body); changes nothing. */
  publishPreview: "tars:publish-preview",
  /** Moves queued work earlier or later in the queue (a menu item or a drag), on a `reprioritize` decision's host rules. */
  reprioritize: "tars:reprioritize",
  /** Reads one responsibility's saved message and Tars's instruction (`TarsBrief`); changes nothing. */
  getBrief: "tars:get-brief",
  /** Reads one image a saved message carries (`TarsAttachmentImage`) for its preview; changes nothing. */
  getAttachmentImage: "tars:get-attachment-image",
  getAttachmentFile: "tars:get-attachment-file",
  /** Reads the saved composer draft; `null` when there is none. */
  getDraft: "tars:get-draft",
  /** Saves or (with `null`) deletes the composer draft. Never announced through `changed`. */
  saveDraft: "tars:save-draft",
  /** Previews, confirms, declines or restores one bulk control or cleanup (`TarsBatchInput`). */
  batch: "tars:batch",
  /** Reads the saved batch records with their per-item outcomes. */
  batches: "tars:batches",
  /** Clears the conversation view, the tray's Done cards or its outputs (`TarsClearInput`); hides, never deletes. */
  clear: "tars:clear",
  /** Restores what one clear hid. */
  undoClear: "tars:undo-clear",
  /** Saves the view settings (`TarsViewSettings`: how long ended work stays in the tray). */
  configureView: "tars:configure-view",
  /** Reads when the user last saw the conversation and the "while you were away" summary on screen (`TarsAwayState`). */
  getAway: "tars:get-away",
  /** Saves that state. Idempotent, and never announced through `changed`. */
  saveAway: "tars:save-away",
  /** Reads what Tars's work spent in a period (`TarsUsageReport`); changes nothing. */
  getUsage: "tars:get-usage",
  /** Asks Tars's saved reasoning model for suggested requests about the facts the window observed (`TarsSuggestInput`); changes no work. */
  suggest: "tars:suggest",
  /** Main → renderer: a `TarsChangedEvent`; surfaces read the named part again instead of polling. */
  changed: "tars:changed",
});

/**
 * What changed: `snapshot` (identity, responsibilities, pending decisions),
 * `conversation` (messages, settings, receipts, click records, activity) or
 * `profiles` (a profile was created, changed, archived, restored or moved).
 */
export const TarsChangeScopeSchema = z.enum(["snapshot", "conversation", "profiles"]);
export type TarsChangeScope = z.infer<typeof TarsChangeScopeSchema>;
export const TarsChangedEventSchema = z.object({ scope: TarsChangeScopeSchema }).strict();
export type TarsChangedEvent = z.infer<typeof TarsChangedEventSchema>;

const IdSchema = z.string().trim().min(1).max(256);
const PrioritySchema = z.number().int().min(0).max(100);
const ModelSchema = z.string().trim().min(1).max(200).nullable();
/** A saved or built-in agent id, in the agent library's id format. */
export const TarsAgentIdSchema = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9._-]+$/);

/** `takenOver`: the user owns the work; Tars never resumes it until an explicit hand-back. */
export const TarsStateSchema = z.enum([
  "queued", "preparing", "running", "waiting", "paused", "resultReady", "completed", "blocked", "cancelled", "takenOver",
]);
export type TarsState = z.infer<typeof TarsStateSchema>;

/**
 * The controls a click, Bridge, a task or an admitted model proposal can apply.
 * - `acceptCompletion`: the user accepts work whose completion Stave could not verify.
 * - `startNow`: the user starts queued work at once, ahead of the queue and outside any configured admission limit.
 * - `extend`, `retryStage`, `skipStage`, `signOff`: what the user can do to the
 *   run in its task (add turns at its turn limit, ask a blocked or stuck stage
 *   again, skip the current stage, approve a stage waiting for sign-off).
 * - `approve`, `deny`, `answer`: answer a tool approval or a question waiting
 *   in the work's task (or a helper's task), once; never an "always allow".
 * - `message`: the user's words to the run as a reply in its task.
 * - `requestChanges`: ask changes on a stage waiting for sign-off.
 * The last five carry `input` (`TarsControlInputSchema`).
 */
export const TarsControlOperationSchema = z.enum([
  "pause", "resume", "cancel", "takeover", "handBack", "acceptCompletion",
  "startNow", "extend", "retryStage", "skipStage", "signOff",
  "approve", "deny", "answer", "message", "requestChanges",
]);
export type TarsControlOperation = z.infer<typeof TarsControlOperationSchema>;
/**
 * Controls that take the work from Tars or end it; a message still open for it
 * (queued, or under way and not confirmed said) is then cancelled with the
 * control. A hand-back ends a takeover: words still kept then were confirmed
 * before it (none are admitted while the user holds the work), so they go too.
 */
export const TARS_ENDS_QUEUED_MESSAGES: ReadonlyMap<string, "takenOver" | "ended"> = new Map([
  ["takeover", "takenOver"], ["handBack", "takenOver"], ["cancel", "ended"], ["acceptCompletion", "ended"]]);
/** Answers to a request waiting in the work's task, and the user's words to its run; each carries `input`. */
export type TarsTaskOperation = "approve" | "deny" | "answer" | "message" | "requestChanges";
export const TARS_TASK_OPERATIONS: ReadonlySet<TarsControlOperation> = new Set(["approve", "deny", "answer", "message", "requestChanges"]);
export function isTarsTaskOperation(operation: TarsControlOperation): operation is TarsTaskOperation {
  return TARS_TASK_OPERATIONS.has(operation);
}
/** The controls that reach the execution run; accepting completion only settles the responsibility, queued work has no run yet, and task operations answer in the task. */
export type TarsRunControlOperation = Exclude<TarsControlOperation, "acceptCompletion" | "startNow" | TarsTaskOperation>;

export const TARS_TASK_TEXT_MAX_CHARS = 8_000;
/** A question's own answer key (its `key`, else its full text) is kept whole; a longer one is answered only in the task. */
export const TARS_QUESTION_KEY_MAX_CHARS = 4_000;
/**
 * What a task operation says: `requestRef` is the `ref` of a request in the
 * responsibility's `pendingRequests` (approve, deny, answer); `answers` maps
 * each question's key to the answer (answer); `text` is the reply or the
 * requested changes (message, requestChanges).
 */
export const TarsControlInputSchema = z.object({
  requestRef: z.string().trim().min(1).max(64).optional(),
  answers: z.record(z.string().min(1).max(TARS_QUESTION_KEY_MAX_CHARS), z.string().trim().min(1).max(2_000))
    // i18n-ignore: schema diagnostic, not user-facing copy
    .refine((answers) => Object.keys(answers).length >= 1 && Object.keys(answers).length <= 12, "Answer 1 to 12 questions.").optional(),
  text: z.string().trim().min(1).max(TARS_TASK_TEXT_MAX_CHARS).optional(),
  savedMarkdown: TarsSavedMarkdownListSchema.optional(),
}).strict();
export type TarsControlInput = z.infer<typeof TarsControlInputSchema>;

/** Which `input` fields an operation needs; operations without `input` must not carry one. Null when the pair fits. */
export function tarsControlInputProblem(operation: TarsControlOperation, input: TarsControlInput | undefined): string | null {
  if (!isTarsTaskOperation(operation)) return input === undefined ? null : "This control takes no input."; // i18n-ignore: schema diagnostic
  if (!input) return "This control needs input."; // i18n-ignore: schema diagnostic
  const needs = operation === "answer" ? ["requestRef", "answers"] : operation === "approve" || operation === "deny" ? ["requestRef"] : ["text"];
  const present = Object.entries(input).filter(([, value]) => value !== undefined).map(([key]) => key);
  return needs.every((key) => present.includes(key)) && present.every((key) => needs.includes(key) || operation === "message" && key === "savedMarkdown")
    ? null : `This control takes exactly: ${needs.join(", ")}.`; // i18n-ignore: schema diagnostic
}

/**
 * A request waiting on the user in the work's task, or in the task of a
 * helper its run delegated to, as the host last observed it. Bounded copies
 * for the conversation and the planner; the host reads the task again before
 * answering. `ref` identifies it by workspace, task, message and provider
 * request id together, since a provider may reuse a request id; a task
 * operation names it by `ref`. `summary` is the tool's own description
 * (untrusted text); `truncated` marks one cut to fit (it ends in "…"), whose
 * task shows it whole.
 */
export const TarsPendingRequestSchema = z.object({
  kind: z.enum(["approval", "question"]),
  ref: z.string().min(1).max(64),
  requestId: z.string().min(1).max(256),
  messageId: z.string().min(1).max(256),
  taskId: IdSchema,
  workspaceId: IdSchema,
  toolName: z.string().max(120),
  summary: z.string().max(500),
  truncated: z.literal(true).optional(),
  /** When the host first observed it waiting; the dock above the composer orders what waits by it. */
  since: z.iso.datetime().optional(),
  questions: z.array(z.object({
    key: z.string().min(1).max(TARS_QUESTION_KEY_MAX_CHARS),
    question: z.string().max(300),
    options: z.array(z.string().max(120)).max(8),
    /** Each option's own description, in the options' order ("" for none); absent when no option has one. */
    descriptions: z.array(z.string().max(200)).max(8).optional(),
    /** The question takes typed words beside (or instead of) its options. */
    allowCustom: z.literal(true).optional(),
    /**
     * Only its task can answer it as asked: several picks, a number or link
     * form, or an option whose answer value is not the label shown here.
     */
    taskOnly: z.literal(true).optional(),
  }).strict()).max(12).optional(),
  /** Some of the request's questions are not in `questions` (too many, or a key too long to keep): it is answered in its task. */
  partial: z.literal(true).optional(),
}).strict();
export type TarsPendingRequest = z.infer<typeof TarsPendingRequestSchema>;
export const TARS_PENDING_REQUESTS_MAX = 6;
/**
 * Dates each observed request by when it was first seen waiting: a request
 * already listed (same `ref`) keeps its time, a new one takes `at`. An
 * unchanged list therefore stays equal to the one saved.
 */
export function stampTarsPendingRequests(observed: readonly TarsPendingRequest[], known: readonly TarsPendingRequest[] | undefined, at: string): TarsPendingRequest[] {
  const seen = new Map((known ?? []).map((request) => [request.ref, request.since]));
  return observed.map((request) => ({ ...request, since: seen.get(request.ref) ?? request.since ?? at }));
}
/** Run commands the user could give in the task; each acts on the run's current stage or turn limit. */
export const TARS_RUN_COMMAND_OPERATIONS: ReadonlySet<TarsControlOperation> = new Set(["extend", "retryStage", "skipStage", "signOff"]);
export type TarsRunCommandOperation = "extend" | "retryStage" | "skipStage" | "signOff";
export function isTarsRunCommandOperation(operation: TarsControlOperation): operation is TarsRunCommandOperation {
  return TARS_RUN_COMMAND_OPERATIONS.has(operation);
}

/**
 * Stable codes for the status sentences Tars itself writes into a
 * responsibility's detail. Surfaces translate the code
 * (`describeTarsResponsibilityDetail`); `detail` keeps the English sentence
 * for the model's context and diagnostics. A run's stop or cancel reason and a
 * stage turn that could not start carry a code too, with the run's own words
 * kept in `detail` as an expandable diagnostic
 * (`describeTarsResponsibilityDiagnostic`). Other stage details and other
 * subsystems' errors carry no code.
 */
export const TarsDetailCodeSchema = z.enum([
  "preparationFailed", "mergedBaseUnavailable",
  "waitingForUser", "runPaused", "runStopped", "incompleteReport", "staleVerification",
  "scopeUnregistered", "taskIdentityChanged", "taskInUse", "executionAgentUnavailable", "assignmentUnavailable",
  "executionExists", "ownershipUnverified", "ownershipChanged", "taskUnavailable", "takenOverInTask",
  "admissionWithdrawn", "observationFailed", "unverifiedCompletion", "acceptedWithoutVerification", "workingChangesUnavailable",
  "runCancelled", "turnStartFailed", "dailyUsageLimit",
  "followingUserRun", "userRunEnded", "userRunReportedCompletion", "finishedByUser", "userRunAfterPublication",
  // The user's own turn runs in the task (Tars waits for it to end), or the user stopped a turn there
  // (Tars holds the run until their next turn there ends).
  "userTurnInTask", "stoppedInTask",
]);
export type TarsDetailCode = z.infer<typeof TarsDetailCodeSchema>;

/**
 * `reason`: the run's pause or stop reason for `runPaused` / `runStopped`, as
 * the run records it. `pullRequest`: for `finishedByUser`, the number of the
 * pull request Stave read as opened from the user's run.
 */
export const TarsDetailParamsSchema = z.object({
  reason: z.string().trim().min(1).max(80).optional(),
  pullRequest: z.number().int().min(1).optional(),
}).strict();
export type TarsDetailParams = z.infer<typeof TarsDetailParamsSchema>;

/** Optional so rows saved before codes existed still parse; absent means free text. */
const DetailCodeFields = {
  detailCode: TarsDetailCodeSchema.nullable().optional(),
  detailParams: TarsDetailParamsSchema.nullable().optional(),
};

export const TarsActivitySchema = z.object({
  prChecks: TarsPublicationSchema.shape.checks,
  id: IdSchema, responsibilityId: IdSchema, revision: z.number().int().min(1),
  title: z.string().min(1).max(120), state: TarsStateSchema,
  detail: z.string().max(2_000).nullable(), ...DetailCodeFields, createdAt: z.iso.datetime(),
}).strict();
export type TarsActivity = z.infer<typeof TarsActivitySchema>;

export const UpdateTarsIdentityInputSchema = z.object({
  name: z.string().trim().min(1).max(TARS_DEFAULT_PROFILE_NAME_MAX_CHARS),
  instructions: z.string().trim().max(8_000),
}).strict();
export type UpdateTarsIdentityInput = z.infer<typeof UpdateTarsIdentityInputSchema>;

export const TarsIdentitySchema = UpdateTarsIdentityInputSchema.extend({
  id: z.literal("personal"),
  updatedAt: z.iso.datetime(),
}).strict();
export type TarsIdentity = z.infer<typeof TarsIdentitySchema>;

export const TARS_DEFAULT_MAX_TURNS = 60;

export const CreateTarsResponsibilityInputSchema = z.object({
  requestId: IdSchema.regex(/^[A-Za-z0-9._:-]+$/),
  title: z.string().trim().min(1).max(120),
  instruction: z.string().trim().min(1).max(TARS_ASSIGNMENT_MAX_CHARS),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
  /** Explicit requested endpoint; absent on older or ambiguous delegations. */
  completionGoal: TarsCompletionGoalSchema.optional(),
  workspaceId: IdSchema,
  repositoryPath: z.string().trim().min(1).max(4_096),
  providerId: z.enum(["claude-code", "codex"]),
  model: ModelSchema.optional(),
  /** Captured at admission; later renderer settings cannot change queued execution. */
  runtimeHints: SecondaryRunRuntimeHintsSchema.optional(),
  priority: PrioritySchema.default(50),
  maxTurns: z.number().int().min(1).max(100).default(TARS_DEFAULT_MAX_TURNS),
  /** The profile the work belongs to; absent is the default profile. Set once, never changed. */
  profileId: TarsProfileIdSchema.optional(),
}).strict();
export type CreateTarsResponsibilityInput = z.input<typeof CreateTarsResponsibilityInputSchema>;

/** A full commit id in either of Git's object formats (SHA-1 or SHA-256). */
const TarsCommitIdSchema = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

/**
 * Where work from a message that asked to include the user's working changes
 * starts: `snapshot`, a commit of the target workspace's working tree taken at
 * admission (tracked, modified and untracked files; gitignored files stay out),
 * kept reachable by `ref`; `clean`, the tree had no changes, so the work starts
 * from the branch as usual.
 */
export const TarsWorkingChangesSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("snapshot"),
    commit: TarsCommitIdSchema,
    ref: z.string().max(300).regex(/^refs\/stave\/tars\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/),
  }).strict(),
  z.object({ kind: z.literal("clean") }).strict(),
]);
export type TarsWorkingChanges = z.infer<typeof TarsWorkingChangesSchema>;

/**
 * The conversation message that admitted a work unit, saved with the unit:
 * its `text` exactly as the user sent it, when it was sent, and, when the
 * message was the user's choice on a Tars question, that question.
 */
export const TarsWorkRequestSchema = z.object({
  messageId: IdSchema,
  text: z.string().min(1).max(TARS_MESSAGE_MAX_CHARS),
  sentAt: z.iso.datetime(),
  answeredQuestion: z.string().min(1).max(500).optional(),
}).strict();
export type TarsWorkRequest = z.infer<typeof TarsWorkRequestSchema>;

/** The most attachments one message carries (`AttachmentContextsSchema`), so the most one work can carry. */
export const TARS_MESSAGE_ATTACHMENTS_MAX = 8;

/**
 * What a window shows of one attachment: its name, a file's language or an
 * image's MIME type, and its size in bytes (a file's UTF-8 text, an image's
 * decoded data). The content itself stays in the host for the planner.
 */
export const TarsAttachmentSummarySchema = z.object({
  kind: z.enum(["file", "image"]),
  name: z.string().trim().min(1).max(500),
  type: z.string().max(200),
  size: z.number().int().min(0),
}).strict();
export type TarsAttachmentSummary = z.infer<typeof TarsAttachmentSummarySchema>;

/**
 * The admitting message's attachments a work carries, as a reference: which
 * of them (`index`, the attachment's position in the message) with each one's
 * summary. Their content stays in the message's row in the conversation store
 * and is read only for the first turn of the work's run (`tarsRunAttachmentContext`),
 * so neither this row nor any snapshot copies it.
 */
export const TarsWorkAttachmentsSchema = z.object({
  messageId: IdSchema,
  items: z.array(TarsAttachmentSummarySchema.extend({ index: z.number().int().min(0).max(TARS_MESSAGE_ATTACHMENTS_MAX - 1) }).strict())
    .min(1).max(TARS_MESSAGE_ATTACHMENTS_MAX)
    .refine((items) => new Set(items.map((item) => item.index)).size === items.length),
}).strict();
export type TarsWorkAttachments = z.infer<typeof TarsWorkAttachmentsSchema>;

/**
 * What the run's own waiting stage waits for, saved beside `stageAsksUser`:
 * - `question`: the stage asks the user. Its agent blocked it with
 *   `stave_block_stage` of kind `input` or `permission`; `missing` is its
 *   question and `suggestedAction` its suggestion.
 * - `signOff`: the stage waits for the user's sign-off.
 * - `gate`: one of Stave's own checks stopped it, and it asks the user no
 *   question; it needs verification or a next step. `gate` says which:
 *   `acceptanceUnmet` (a required criterion unmet or unverified), `stuck` (no
 *   report after the reminder, or provider retries spent),
 *   `reportingUnavailable`, `actionFailed`, or `blocker` (the agent blocked on
 *   its environment or an outside service, `blockKind`).
 * `missing`, `evidence` and `suggestedAction` are the run's own words: untrusted.
 */
export const TarsStageWaitSchema = z.object({
  kind: z.enum(["question", "signOff", "gate"]),
  gate: z.enum(["acceptanceUnmet", "stuck", "reportingUnavailable", "actionFailed", "blocker"]).optional(),
  blockKind: z.enum(STAGE_BLOCK_KINDS).optional(),
  missing: z.string().max(AGENT_RUN_LIMITS.report.missing).optional(),
  evidence: z.string().max(AGENT_RUN_LIMITS.report.missing).optional(),
  suggestedAction: z.string().max(AGENT_RUN_LIMITS.report.suggestedAction).optional(),
}).strict();
export type TarsStageWait = z.infer<typeof TarsStageWaitSchema>;

/**
 * Set only by host decision admission, never by the renderer's create request.
 * - `branchName`: the execution workspace's branch, built by
 *   `buildTarsBranchName` from the planner's proposal for the repository's
 *   naming rule. Absent on work admitted before it existed: `tars/<id>`.
 * - `mandate`: the user's complete message when it and the work unit do not
 *   fit the run assignment (`TARS_ASSIGNMENT_MAX_CHARS`); the run replays it
 *   as context on every lead turn.
 * - `workingChanges`: present only when the user's message asked to include
 *   their working changes; the execution workspace then starts from the
 *   snapshot commit instead of the branch.
 * - `request`: the message that admitted the work (`TarsWorkRequestSchema`).
 * - `delegatedInstruction`: the unit's instruction exactly as Tars proposed
 *   it, before the host combined it with the user's message into the run
 *   assignment (`instruction`).
 * - `attachments`: the admitting message's files and images the work carries
 *   (`TarsWorkAttachmentsSchema`), a reference only; the run's first turn
 *   receives their content. Absent when the message had none or Tars gave
 *   this unit none.
 *
 * `request`, `delegatedInstruction` and `attachments` never change after
 * admission; work admitted before they were saved has none (see `buildTarsBrief`).
 */
const TarsAdmittedWorkFields = {
  /** Immutable ordering edge, resolved by the host from the earlier receipt. */
  afterWorkId: IdSchema.optional(),
  prerequisites: z.array(z.object({ workId: IdSchema, needsFiles: z.literal(true).optional() }).strict()).min(1).max(8).optional(),
  useConversationTools: z.literal(true).optional(),
  branchName: z.string().trim().min(1).max(TARS_BRANCH_NAME_MAX_CHARS + TARS_BRANCH_SUFFIX_CHARS).optional(),
  mandate: z.string().trim().min(1).max(TARS_MESSAGE_MAX_CHARS).optional(),
  workingChanges: TarsWorkingChangesSchema.optional(),
  request: TarsWorkRequestSchema.optional(),
  delegatedInstruction: z.string().min(1).max(TARS_ASSIGNMENT_MAX_CHARS).optional(),
  attachments: TarsWorkAttachmentsSchema.optional(),
};

/**
 * Host-admitted creation only. The renderer's create request cannot name an
 * agent: `agentId` is set solely by a delegate decision the host admitted
 * against the saved allowlist.
 */
export const AdmittedTarsResponsibilityInputSchema = CreateTarsResponsibilityInputSchema.extend({
  agentId: TarsAgentIdSchema.optional(),
  ...TarsAdmittedWorkFields,
}).strict();
export type AdmittedTarsResponsibilityInput = z.input<typeof AdmittedTarsResponsibilityInputSchema>;

const PrerequisiteWaitSchema = z.object({
  workId: IdSchema.optional(),
  title: z.string().nullable(), state: TarsStateSchema.nullable(),
  merge: z.enum(["waiting", "unavailable", "unpublished", "unconfirmed"]).optional(),
  pullRequest: z.string().url().startsWith("https://").optional(),
}).strict();
export type TarsPrerequisiteWait = z.infer<typeof PrerequisiteWaitSchema>;

/** Live scheduler evidence; projected on reads, never persisted as a historical blocker. */
export const TarsQueueWaitSchema = z.discriminatedUnion("code", [
  PrerequisiteWaitSchema.extend({
    code: z.literal("prerequisite"),
    others: z.array(PrerequisiteWaitSchema).max(7).optional(),
    satisfied: z.array(z.object({ workId: IdSchema, title: z.string(), merged: z.boolean() }).strict()).max(7).optional(),
  }),
  z.object({ code: z.literal("capacity"), scope: z.enum(["profile", "global"]), active: z.number().int().min(0), limit: z.number().int().min(1) }).strict(),
  z.object({ code: z.literal("storageBusy") }).strict(),
  z.object({ code: z.literal("unknown") }).strict(),
]);
export type TarsQueueWait = z.infer<typeof TarsQueueWaitSchema>;

/** Host-only identity of a fresh scope on the same execution task; saved before starting it. */
export const TarsContinuationSchema = z.object({
  requestId: IdSchema,
  previousRunId: IdSchema,
  previousInstruction: z.string().min(1).max(TARS_ASSIGNMENT_MAX_CHARS),
  previousCriteria: z.array(z.string().min(1).max(500)).min(1).max(20),
  text: z.string().trim().min(1).max(TARS_TASK_TEXT_MAX_CHARS),
  requestedAt: z.iso.datetime(),
}).strict();
export type TarsContinuation = z.infer<typeof TarsContinuationSchema>;

export const TarsResponsibilitySchema = CreateTarsResponsibilityInputSchema.extend({
  continuationFromRevision: z.number().int().min(1).optional(),
  id: IdSchema,
  /** The execution model pin; null runs the work on automatic routing. */
  model: ModelSchema,
  /** The agent the host admitted for the work stage; null lets the execution lead choose. */
  agentId: TarsAgentIdSchema.nullable().default(null),
  ...TarsAdmittedWorkFields,
  priority: PrioritySchema,
  maxTurns: z.number().int().min(1).max(100),
  revision: z.number().int().min(1),
  state: TarsStateSchema,
  queueWait: TarsQueueWaitSchema.optional(),
  /** Pinned before checkout. Recovery must never substitute a new branch tip. */
  mergedBase: z.object({ branch: TarsPublicationSchema.shape.base, commit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/), inputs: z.string().regex(/^[0-9a-f]{64}$/) }).strict().optional(),
  /** Snapshot only. The current unsuccessful automatic assessment, if still actionable. */
  failedFollowUpId: IdSchema.optional(),
  detail: z.string().max(2_000).nullable(),
  ...DetailCodeFields,
  taskId: IdSchema.nullable(),
  executionWorkspaceId: IdSchema.nullable(),
  agentRunId: IdSchema.nullable(),
  /** The exact run whose result passed completion verification; cleared when execution resumes. */
  resultVerifiedRunId: IdSchema.nullable().optional(),
  /**
   * The exact run that reported a pull request or merge goal's work complete without a check or review Stave
   * could confirm. The result still goes to its draft pull request, which says so; cleared when execution resumes.
   */
  resultUnverifiedRunId: IdSchema.nullable().optional(),
  /** The exact run Stave saw end without changing a file, so it left nothing to publish; cleared when execution resumes. */
  unchangedRunId: IdSchema.nullable().optional(),
  /** Explicit user acceptance, distinct from execution ending. */
  completionConfirmedAt: z.iso.datetime().optional(),
  /** A start may have committed without its acknowledgement; only a receipt read clears this reservation. */
  executionPending: z.boolean().optional(),
  /** Earlier executions remain in the run store, including their reports and verification. */
  previousRunIds: z.array(IdSchema).optional(),
  /**
   * The run the user started in the work's task that the work then followed
   * (`agentRunId` names it while the work observes it). Tars only observes
   * such a run: every authority it holds was granted for the runs it started.
   */
  followedRunId: IdSchema.optional(),
  continuation: TarsContinuationSchema.optional(),
  /** Set by a hand-back: completion needs a final verification started at or after this time. */
  reverifyAfter: z.iso.datetime().nullable(),
  /**
   * Set by observation while `waiting` because the run's own current stage
   * blocked, got stuck or awaits sign-off, so Tars judges it at once.
   * `stageWait` says whether the stage actually asks the user (`question`,
   * `signOff`) or one of Stave's own checks stopped it (`gate`). Absent for
   * plain waits: the user paused the run, a usage-limit or other run pause, or
   * a tool approval or question the user answers in the task.
   */
  stageAsksUser: z.boolean().optional(),
  /** What the waiting stage waits for (`TarsStageWaitSchema`); only with `stageAsksUser`. Absent on rows observed before it existed. */
  stageWait: TarsStageWaitSchema.optional(),
  /**
   * The run's turn count when it was last observed waiting. A turn taken
   * since is activity, so it saves a change that restarts the quiet wait even
   * when the wait looks the same as before.
   */
  observedTurns: z.number().int().min(0).optional(),
  /** The run's current stage attempt (`stageId#attempt`) when last observed waiting; part of an ask's identity. */
  observedStage: z.string().min(1).max(300).optional(),
  /**
   * What the run ended with when last observed ended (`tarsRunResult`): its
   * outcome, final workspace revision, review verdict and unmet required
   * criteria, never its run id. A continuation that ends the same way made no
   * progress, however new its run is.
   */
  observedResult: z.string().min(1).max(128).optional(),
  /**
   * Set by observation while `waiting` because a helper of the run (a task the
   * run delegated to, at any depth) waits on the user rather than the run's
   * own task: that helper's task. Bridge shows the wait as rows on that task, so
   * the tray counts those rows for this responsibility. Absent otherwise.
   */
  waitingTaskId: IdSchema.optional(),
  /**
   * Host-only: the commit, push and draft pull request the user confirmed for
   * completed work, saved after each step so a retry resumes where it stopped.
   * No create request, control or renderer write can set it.
   */
  publication: TarsPublicationSchema.optional(),
  /** Prior execution publications remain visible, never eligible as current completion evidence. */
  publicationHistory: z.array(TarsPublicationSchema).optional(),
  /**
   * Host-only: the automatic archive of the execution workspace after the work's pull request merged
   * (`merge-archive.ts`). Present only on work that completed because that merge was observed.
   */
  mergeArchive: TarsMergeArchiveSchema.optional(),
  /**
   * The run's own current stage attempt (`stageId#attempt`) when last
   * observed, while the run is active. A stage command (retry, skip, sign off)
   * applies only to this attempt, so one confirmed for a stage never acts on
   * a later one; a new attempt saves a change that makes older proposals stale.
   */
  activeStage: z.string().min(1).max(300).optional(),
  /**
   * Tool approvals and questions waiting in the work's task or a helper's
   * task, as last observed while the work waits on them. A new or answered
   * request saves a change, so a proposal made for an older set is stale.
   */
  pendingRequests: z.array(TarsPendingRequestSchema).max(TARS_PENDING_REQUESTS_MAX).optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).strict();
export type TarsResponsibility = z.infer<typeof TarsResponsibilitySchema>;

/** The saved texts a window reads one responsibility at a time (`tars:get-brief`), never with every snapshot. */
const HOST_ONLY_TEXT = ["mandate", "request", "delegatedInstruction", "attachments"] as const satisfies readonly (keyof TarsResponsibility)[];

/**
 * The snapshot a window reads. A responsibility's `mandate` (up to
 * `TARS_MESSAGE_MAX_CHARS`), the user's message that admitted it, Tars's
 * own instruction and the names of the attachments it carries can be long,
 * so they stay in the host instead of crossing IPC on every change; the
 * request view reads them on demand (`buildTarsBrief`).
 */
export function tarsSnapshotForWindow<T extends { responsibilities: readonly TarsResponsibility[] }>(snapshot: T): T {
  if (!snapshot.responsibilities.some((row) => HOST_ONLY_TEXT.some((key) => row[key] !== undefined))) return snapshot;
  return { ...snapshot, responsibilities: snapshot.responsibilities.map((row) => {
    const visible: Partial<TarsResponsibility> = { ...row };
    for (const key of HOST_ONLY_TEXT) delete visible[key];
    return visible as TarsResponsibility;
  }) };
}

export const TarsResponsibilityPatchSchema = TarsResponsibilitySchema.pick({
  mergedBase: true, continuationFromRevision: true,
  state: true, detail: true, detailCode: true, detailParams: true, taskId: true, executionWorkspaceId: true, agentRunId: true,
  priority: true, reverifyAfter: true, stageAsksUser: true, stageWait: true, observedTurns: true, observedStage: true, observedResult: true, waitingTaskId: true, publication: true,
  executionPending: true, resultVerifiedRunId: true, resultUnverifiedRunId: true, unchangedRunId: true, completionConfirmedAt: true, previousRunIds: true, followedRunId: true, continuation: true, publicationHistory: true,
  activeStage: true, pendingRequests: true, mergeArchive: true,
}).partial().strict();
export type TarsResponsibilityPatch = z.infer<typeof TarsResponsibilityPatchSchema>;

/**
 * What a decision waiting on the user is: `confirm`, a control the model
 * proposed that waits for the user's Confirm; `unverifiedCompletion`, Stave's
 * own choice for a run whose reported completion it could not verify; `ask`,
 * a question the model asked with 2–4 options.
 */
export const TarsDecisionKindSchema = z.enum(["confirm", "unverifiedCompletion", "ask"]);
export type TarsDecisionKind = z.infer<typeof TarsDecisionKindSchema>;

export const TarsQuestionOptionCopySchema = z.object({
  label: z.string().trim().min(1).max(60),
  rationale: z.string().trim().min(1).max(200),
}).strict();

/** An observation the decision cites. The text itself does not verify an outcome. */
export const TarsDecisionEvidenceSchema = z.string().trim().min(1).max(500);

const TarsQuestionPreviewSchema = z.object({
  question: z.string().trim().min(1).max(500),
  options: z.array(TarsQuestionOptionCopySchema).min(2).max(4),
  recommended: z.number().int().min(0).nullable(),
  priorEvidence: TarsDecisionEvidenceSchema.optional(),
}).strict().refine((preview) => preview.recommended === null || preview.recommended < preview.options.length);
export type TarsQuestionPreview = z.infer<typeof TarsQuestionPreviewSchema>;

/**
 * A decision that waits on the user and is bound to a responsibility. Bridge
 * and the tray show it as "Tars decision waiting". Rows saved before kinds
 * existed carry no `kind` and are proposed controls.
 */
export const TarsPendingDecisionSchema = z.object({
  kind: TarsDecisionKindSchema.optional(),
  responsibilityId: IdSchema,
  /** The message that proposed or asked it; null for Stave's own unverified-completion decision. */
  messageId: IdSchema.nullable(),
  actionIndex: z.number().int().min(0).nullable(),
  /** The one control Confirm applies; null when the decision offers several options. */
  operation: TarsControlOperationSchema.nullable(),
  /** The revision the decision applies to; a later revision makes it stale. */
  expectedRevision: z.number().int().min(1),
  proposedAt: z.iso.datetime(),
  /** An ask's question, as the model wrote it. */
  question: z.string().trim().min(1).max(500).optional(),
  optionCount: z.number().int().min(1).max(4).optional(),
  questionPreview: TarsQuestionPreviewSchema.optional(),
}).strict();
export type TarsPendingDecision = z.infer<typeof TarsPendingDecisionSchema>;

/**
 * What a Tars inbox event observed. `blocked`, `unverifiedCompletion`,
 * `verificationFailed` (the run ended with required criteria unmet or a
 * verification older than a hand-back), `stageAsksUser` (the run's own stage
 * stopped to ask the user; followed up at once, not after the quiet wait),
 * `resultReady`, `waitExpired` and `decisionInvalidated` need Tars's judgment. `completed` and `hostRecovery`
 * the host settles itself; they are recorded, never followed up.
 */
export const TarsEventKindSchema = z.enum([
  "resultReady", "blocked", "unverifiedCompletion", "verificationFailed", "stageAsksUser", "limitReached", "waitExpired", "decisionInvalidated", "completed", "hostRecovery", "ciFailed", "ciPassed", "ciUnavailable", "prChangesRequested", "prReviewNotice",
]);
export type TarsEventKind = z.infer<typeof TarsEventKindSchema>;

/**
 * What the tray shows about Tars's next look at a responsibility:
 * `pending`, an event about to be followed up; `deferred`, one waiting for
 * the next follow-up window (`at`); `following`, a follow-up queued or
 * reasoning; `exhausted`, none started because the work asked again without
 * progress (`TARS_FOLLOW_UPS_WITHOUT_PROGRESS`); `nextCheck`, waiting work's one follow-up at `at` if nothing changes.
 */
export const TarsFollowUpStateSchema = z.object({
  responsibilityId: IdSchema,
  kind: TarsEventKindSchema,
  status: z.enum(["pending", "deferred", "following", "exhausted", "nextCheck"]),
  at: z.iso.datetime().nullable(),
}).strict();
export type TarsFollowUpState = z.infer<typeof TarsFollowUpStateSchema>;

export const TarsSnapshotSchema = z.object({
  identity: TarsIdentitySchema,
  responsibilities: z.array(TarsResponsibilitySchema),
  pendingDecisions: z.array(TarsPendingDecisionSchema).default([]),
  /** Tars's next automatic look at each responsibility, from the event inbox; absent from older hosts. */
  followUps: z.array(TarsFollowUpStateSchema).max(200).default([]),
  /** Ended work the tray leaves out (cleared or past retention); absent from older hosts, which leave out nothing. */
  cleared: TarsTrayClearedSchema.optional(),
  runtime: z.literal("desktop"),
}).strict();
export type TarsSnapshot = z.infer<typeof TarsSnapshotSchema>;

/** IPC rejects invalid input in both main and host; renderer state is only a mirror. */
/** The profile management calls; absent on bridges that predate profiles, which show the one default Tars. */
export interface TarsProfilesBridgeApi {
  list(input?: import("./profiles").ListTarsProfilesInput): Promise<import("./profiles").TarsProfileList>;
  create(input: import("./profiles").CreateTarsProfileInput): Promise<import("./profiles").TarsProfileResult>;
  update(input: import("./profiles").UpdateTarsProfileInput): Promise<import("./profiles").TarsProfileResult>;
  archive(input: import("./profiles").TarsProfileRef): Promise<import("./profiles").TarsProfileResult>;
  restore(input: import("./profiles").TarsProfileRef): Promise<import("./profiles").TarsProfileResult>;
  reorder(input: import("./profiles").ReorderTarsProfilesInput): Promise<import("./profiles").TarsProfileList>;
}

/**
 * A call that takes a `scope` acts inside the profile it names; without one it
 * acts as the default profile (a conversation call) or on the work wherever it
 * belongs (a control from Bridge or a task).
 */
export interface TarsBridgeApi {
  profiles?: TarsProfilesBridgeApi;
  /** Available on the desktop bridge; older/browser preview bridges may omit conversation support. */
  configureConversation?(input: TarsConversationSettings): Promise<TarsConversationSettings>;
  /** Returns the saved message as a window reads it: attachment summaries, never their content. */
  sendMessage?(input: TarsMessageInput, scope?: TarsProfileScope): Promise<TarsMessageView>;
  getConversation?(input?: GetTarsConversationInput, scope?: TarsProfileScope): Promise<TarsConversation>;
  cancelMessage?(input: CancelTarsMessageInput, scope?: TarsProfileScope): Promise<TarsMessageView>;
  get(): Promise<TarsSnapshot>;
  create(input: CreateTarsResponsibilityInput, scope?: TarsProfileScope): Promise<TarsSnapshot>;
  /** Pause, resume, cancel, take over or hand back through the host's admitted control path. */
  act(input: TarsActInput, scope?: TarsProfileScope): Promise<TarsActResult>;
  /** Answers a decision card; absent on bridges that predate decision cards. */
  answer?(input: TarsAnswerInput, scope?: TarsProfileScope): Promise<TarsAnswerResult>;
  /** Dismisses a waiting decision card: it stops waiting and nothing applies; absent on bridges that predate dismissal. */
  dismissDecision?(input: TarsDismissInput, scope?: TarsProfileScope): Promise<TarsAnswerResult>;
  /** Confirms a publish card through the host's one publish path; absent on bridges that predate publishing. */
  publish?(input: TarsPublishInput, scope?: TarsProfileScope): Promise<TarsPublishResult>;
  /** What a publish card shows, read by the host; absent on bridges that predate publishing. */
  previewPublish?(input: TarsPublishPreviewInput, scope?: TarsProfileScope): Promise<TarsPublishPreview>;
  /** Restores host-snapshotted local changes only; absent on older bridges. */
  undoAction?(input: TarsUndoActionInput, scope?: TarsProfileScope): Promise<TarsUndoActionResult>;
  /** Moves queued work and records the result; absent on older bridges. */
  reprioritize?(input: TarsReprioritizeInput, scope?: TarsProfileScope): Promise<TarsActResult>;
  /** Reads one responsibility's saved message and instruction; absent on bridges that predate the request view. */
  getBrief?(input: TarsBriefInput, scope?: TarsProfileScope): Promise<TarsBrief>;
  /** Reads one image of a saved message for its preview; absent on bridges that predate previews, which show the image as a file chip. */
  getAttachmentImage?(input: TarsAttachmentInput, scope?: TarsProfileScope): Promise<TarsAttachmentImage | null>;
  getAttachmentFile?(input: TarsAttachmentInput, scope?: TarsProfileScope): Promise<TarsAttachmentFile | null>;
  /** Reads what Tars's work spent in a period; absent on bridges that predate the usage view, which then says so. */
  getUsage?(input: TarsUsageInput): Promise<TarsUsageReport>;
  /** The saved composer draft; absent on bridges that predate saved drafts, which keep it in memory only. */
  getDraft?(scope?: TarsProfileScope): Promise<TarsComposerDraft | null>;
  saveDraft?(input: SaveTarsComposerDraftInput, scope?: TarsProfileScope): Promise<void>;
  /** Bulk control and cleanup batches; absent on bridges without them, which offer no batch card or Done-lane cleanup. */
  batch?(input: import("./batch").TarsBatchInput, scope?: TarsProfileScope): Promise<import("./batch").TarsBatchRecord>;
  batches?(): Promise<import("./batch").TarsBatchRecord[]>;
  /** Clears and restores; absent on bridges that predate clearing, which offer no Clear. */
  clear?(input: TarsClearInput, scope?: TarsProfileScope): Promise<TarsClearRecord>;
  undoClear?(input: TarsUndoClearInput, scope?: TarsProfileScope): Promise<TarsClearRecord>;
  configureView?(input: TarsViewSettings): Promise<TarsViewSettings>;
  /** When the user last saw the conversation and the summary on screen; absent on bridges that predate it, which show no summary. */
  getAway?(scope?: TarsProfileScope): Promise<TarsAwayState>;
  /** Saves it and returns what is saved now: the seen time never moves backward and a dismissed summary stays dismissed. */
  saveAway?(input: TarsAwayState, scope?: TarsProfileScope): Promise<TarsAwayState>;
  updateIdentity(input: UpdateTarsIdentityInput): Promise<TarsSnapshot>;
  /** Suggested requests written by Tars's saved reasoning model; absent on bridges without it, which show no suggestions. */
  suggest?(input: import("./suggestion-generation").TarsSuggestInput): Promise<import("./suggestion-generation").TarsSuggestResult>;
  /** Change notifications; browser previews may omit them and read on focus instead. Returns an unsubscribe. */
  onChanged?(listener: (event: TarsChangedEvent) => void): () => void;
}
