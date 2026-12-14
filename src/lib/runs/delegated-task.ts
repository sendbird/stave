import { i18n } from "@/i18n/runtime";
import { z } from "zod";
import {
  RUN_QUEUED_CODE,
  RUN_RESPONSE_TEXT_MAX_CHARS,
  RunIdSchema,
  RunRecordSchema,
  RunStatusSchema,
  RunStepRecordSchema,
  type RunPolicy,
  type RunReceiptRecord,
  type RunRecord,
  type RunStepRecord,
} from "./run-domain";
import { DelegationAccessSchema, type DelegationAccess } from "./delegation-policy";
import { ProviderAccountSelectionSchema } from "../providers/provider-accounts";

/**
 * Delegated tasks are the run ledger's second client. A delegation is one durable
 * Stave task created on the parent's behalf, possibly on the other provider,
 * with the ledger holding the bookkeeping the parent can trust: one run per
 * delegation, one step per child turn, receipts for every phase change.
 *
 * Everything in this module is pure so both the Electron main coordinator and
 * the renderer can share the vocabulary. Hashing and process access stay in
 * `electron/main/runs/delegated-task-coordinator.ts`.
 */

export const DELEGATED_TASK_RUN_KIND = "delegated-task" as const;
export const DELEGATED_TASK_STEP_KIND = "delegated-task-turn" as const;
export const DELEGATED_TASK_RUN_ID_PREFIX = "child-task";

export const DELEGATED_TASK_DEFAULT_CONCURRENCY_LIMIT = 3;
export const DELEGATED_TASK_MAX_CONCURRENCY_LIMIT = 16;
export const DELEGATED_TASK_LIST_LIMIT = 50;
/** How long `stave_delegate_task` may hold the caller for an answer. */
export const DELEGATED_TASK_WAIT_DEFAULT_SECONDS = 120;
export const DELEGATED_TASK_WAIT_MAX_SECONDS = 180;
const MCP_DELEGATION_WAIT_DEFAULT_SECONDS = 30;

/** Seconds a delegate call waits, with defaults for account and read-only delegations. */
export function resolveDelegatedTaskWaitSeconds(
  wait: boolean | number | undefined,
  access: DelegationAccess | undefined,
  hasTargetAccount = false,
): number {
  if (typeof wait === "number") return Math.min(Math.max(1, Math.floor(wait)), DELEGATED_TASK_WAIT_MAX_SECONDS);
  if (wait === undefined && hasTargetAccount) return MCP_DELEGATION_WAIT_DEFAULT_SECONDS;
  return (wait ?? access === "read-only") ? DELEGATED_TASK_WAIT_DEFAULT_SECONDS : 0;
}

/**
 * Omission inherits host-resolved user permissions. Explicit profiles only
 * restrict that policy; they cannot grant authority beyond the user settings.
 */
export const DelegatedTaskPermissionProfileSchema = z.enum([
  "inherit",
  "auto",
  "guided",
  "manual",
]);
export type DelegatedTaskPermissionProfile = z.infer<
  typeof DelegatedTaskPermissionProfileSchema
>;

/**
 * The access a delegation asks for. `inherit` is the parent's own policy for
 * the same provider (otherwise the target provider's user settings);
 * `read-only` never writes and never asks, so it may run beside other work in
 * the same workspace. Resolved per provider in `delegation-policy.ts`.
 */
export const DelegatedTaskAccessSchema = DelegationAccessSchema;
export type DelegatedTaskAccess = DelegationAccess;

/**
 * `one-turn` closes the run when the child's first turn ends. `detached` parks
 * the run in `waiting` so the delegated task stays open for follow-up turns until
 * the parent stops it.
 */
export const DelegatedTaskLifecycleSchema = z.enum(["one-turn", "detached", "supervised"]);
export type DelegatedTaskLifecycle = z.infer<typeof DelegatedTaskLifecycleSchema>;

export const DelegatedTaskWorkspaceStrategySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("same-workspace") }).strict(),
  z
    .object({
      mode: z.literal("new-worktree"),
      name: z.string().trim().min(1).max(120),
      fromBranch: z.string().trim().min(1).max(240).optional(),
    })
    .strict(),
]);
export type DelegatedTaskWorkspaceStrategy = z.infer<
  typeof DelegatedTaskWorkspaceStrategySchema
>;

/**
 * The reasoning-effort tier a delegation may ask its child to run at. The
 * vocabulary is the shared provider union — `ultra` is Codex-only and Claude
 * has no such tier — and `buildDelegatedTaskRuntimeOptions` clamps a requested
 * tier to what the child's provider and model actually accept, stepping down
 * rather than rejecting, exactly as the Advisor's `resolveAdvisorEffort` does.
 */
export const DelegatedTaskEffortSchema = z.enum([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
]);
export type DelegatedTaskEffort = z.infer<typeof DelegatedTaskEffortSchema>;

/**
 * Keys of the reviews the composer starts as delegations. Reserved: the
 * subagent receipts hold back a review's answer until the user attaches it,
 * so an agent's own delegation must never carry this prefix.
 */
export const REVIEW_DELEGATION_KEY_PREFIX = "stave-review-";

export function isReservedDelegationKey(key: string) {
  return key.trim().startsWith(REVIEW_DELEGATION_KEY_PREFIX);
}

export const DelegatedTaskDelegationKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(
    /^[A-Za-z0-9._-]+$/,
    "A delegation key may only contain letters, digits, dot, underscore and hyphen.",
  );

export const DelegateTaskArgsSchema = z
  .object({
    repositoryPath: z.string().trim().min(1).max(4096),
    parentWorkspaceId: RunIdSchema,
    parentTaskId: z.string().trim().min(1).max(150),
    delegationKey: DelegatedTaskDelegationKeySchema,
    prompt: z.string().trim().min(1).max(100_000),
    title: z.string().trim().min(1).max(200).optional(),
    providerId: z.enum(["claude-code", "codex"]),
    model: z.string().trim().min(1).max(200).optional(),
    effort: DelegatedTaskEffortSchema.optional(),
    permissionProfile: DelegatedTaskPermissionProfileSchema.optional(),
    /** Omitted means `inherit`. */
    access: DelegatedTaskAccessSchema.optional(),
    /**
     * Provenance only: a profile an older caller named that is no longer
     * applied. Recorded on the resolved policy; it never restricts or grants.
     */
    requestedPermissionProfile: DelegatedTaskPermissionProfileSchema.optional(),
    lifecycle: DelegatedTaskLifecycleSchema.optional(),
    /**
     * Retired: a turn count no longer bounds supervised work. Still accepted,
     * from stored requests and older tool calls, so the request hash and the
     * run's duplicate check see the caller's original input.
     */
    maxTurns: z.number().int().min(1).max(30).optional(),
    workspace: DelegatedTaskWorkspaceStrategySchema,
    /**
     * Run the child as this saved agent: its instructions go ahead of the
     * prompt and the narrower permission of the request and the agent wins.
     * Refused when the agent is not a delegated task, not on the project's
     * Agents, or would run wider than the delegating task's own agent.
     */
    agentConfigId: z.string().trim().min(1).max(80).optional(),
    /**
     * The commit the child must find checked out, for work that is only
     * meaningful against one commit (a review). Same-workspace only; the child
     * does not start when the workspace HEAD is anything else.
     */
    expectedHead: z
      .string()
      .trim()
      .regex(/^[0-9a-f]{7,64}$/i, "expectedHead must be a hex commit id")
      .optional(),
    /**
     * Start a fresh attempt on a delegation that already ended without
     * succeeding. Without this a repeat call is a pure duplicate, which is what
     * makes the idempotency key safe to retry blindly.
     */
    retry: z.boolean().default(false),
  })
  .strict()
  .transform((args) => ({ ...args, lifecycle: args.lifecycle ?? (args.agentConfigId ? "supervised" as const : "one-turn" as const) }))
  .superRefine((args, context) => {
    if (args.lifecycle === "supervised" && (!args.agentConfigId || args.prompt.length > 8_000))
      context.addIssue({ code: "custom", message: i18n.t("workspace:delegatedTask.supervisionRequiresAgent") });
    if (args.maxTurns !== undefined && args.lifecycle !== "supervised")
      context.addIssue({ code: "custom", path: ["maxTurns"], message: i18n.t("workspace:delegatedTask.supervisionOnlyTurnLimit") });
  });
export type DelegateTaskArgs = z.infer<typeof DelegateTaskArgsSchema>;
export type DelegateTaskInput = z.input<typeof DelegateTaskArgsSchema>;

/**
 * What `stave_delegate_task` accepts from a model. Everything a delegation can
 * infer is optional and filled by the coordinator's `delegateFromTool`: the
 * provider and effort from the parent's turn, supervised saved-Agent work or
 * a one-turn model-only child in the same
 * workspace, and a key derived from the request. The permission choice is
 * `access` alone, so a model cannot pick a posture that prompts on every tool.
 * The coordinator validates the result again as `DelegateTaskArgs`.
 */
export const DelegateTaskToolInputSchema = z.object({
  repositoryPath: z
    .string()
    .min(1)
    .optional()
    .describe("Omit inside a Stave turn. Project root path that owns the parent workspace."),
  parentWorkspaceId: z
    .string()
    .min(1)
    .optional()
    .describe("Omit inside a Stave turn. Workspace id of the calling task."),
  parentTaskId: z
    .string()
    .min(1)
    .optional()
    .describe("Omit inside a Stave turn: the calling task is used, and any other id is refused."),
  prompt: z.string().min(1).describe("Prompt to run in the delegated task."),
  userLanguage: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .optional()
    .describe(
      "The language the user of this task writes in, named as you would say it. Pass it whenever the user may read the subagent's answer: Stave tells the subagent to answer in it, whatever language your prompt is in. Omitted, a subagent with no other signal answers in the language of your prompt.",
    ),
  access: DelegatedTaskAccessSchema.optional().describe(
    "Use `read-only` for second opinions, reviews and research: the child cannot change files, runs in parallel with other work in this workspace, and needs no approvals. `inherit` (default) runs with this task's own permissions for the same provider, otherwise the target provider's user settings.",
  ),
  provider: z
    .enum(["claude-code", "codex"])
    .optional()
    .describe("Provider the child runs on. Defaults to the agent's fixed or preferred provider, else this task's provider. A provider that contradicts a Fixed agent is refused."),
  model: z.string().optional().describe("Optional model override for the child."),
  account: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "Only for an unavailable MCP step: the id of a Claude account in the turn's MCP delegation instructions. The child runs that step on that account, in this workspace by default. Omit `provider` and `agentConfigId`. `model`, if set, must be a Claude model. Sonnet is the default.",
    ),
  server: z.string().trim().min(1).max(200).optional().describe(
    "The MCP server this step needs. Use its name from the MCP delegation instructions or the user's request. Only use with `account`.",
  ),
  effort: DelegatedTaskEffortSchema.optional().describe(
    "Optional reasoning-effort tier. Defaults to this task's effort when the child runs on the same provider, otherwise the automation default (`medium`). Clamped to what the child's provider and model accept (`ultra` is Codex-only; Claude steps it down to `max`).",
  ),
  lifecycle: DelegatedTaskLifecycleSchema.optional().describe(
    "Omitted: saved-Agent assignments are supervised to accepted completion; model-only work is one-turn. Explicit `one-turn` ends after one turn; `detached` stays open for follow-ups; once its turn ends its work counts as finished and needs no stop. `supervised` requires agentConfigId and an assignment of at most 8000 characters. It can wait for usage resets and stop at its deadline or the loop ceiling.",
  ),
  maxTurns: z.number().int().min(1).max(30).optional().describe("For supervised work only. Can cap the initial team reservation."),
  workspace: z
    .union([
      z.object({ mode: z.literal("same-workspace") }),
      z.object({
        mode: z.literal("new-worktree"),
        name: z.string().min(1).describe("Workspace name for the new worktree."),
        fromBranch: z.string().optional().describe("Base branch."),
      }),
    ])
    .optional()
    .describe(
      "Where the subagent runs. Read-only or pinned work defaults to this workspace. Writers default to the saved agent's workspace setting, otherwise a new worktree. A writer in this workspace is refused while another writing subagent runs here.",
    ),
  title: z.string().optional().describe("Optional delegated task title."),
  delegationKey: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Optional idempotency key, unique within the parent task (letters, digits, dot, underscore and hyphen). Omitted, one is derived from the provider, model and prompt, so sending the same call again returns the same child instead of starting a second one.",
    ),
  expectedHead: z
    .string()
    .optional()
    .describe(
      "Commit the child must find checked out (same-workspace only), for work that is about one commit such as a review. Not started when the workspace HEAD differs.",
    ),
  usageOverride: z
    .literal("user-request")
    .optional()
    .describe(
      "Set only when the user explicitly asked for this provider or model. It bypasses the usage queue for an exhausted account or model, or a critical account while the other provider has room. The daily usage ceiling still applies.",
    ),
  agentConfigId: z
    .string()
    .optional()
    .describe(
      "Run the child as this saved agent. Its instructions go ahead of the prompt and the narrower permission of this request and the agent wins. Refused when the agent is not usable as a delegated task, is not one of the project's agents, or would run wider than this task's own agent.",
    ),
  retry: z
    .boolean()
    .optional()
    .describe(
      "Start a new attempt when this delegation already ended without succeeding. Ignored while it is still running.",
    ),
  permissionProfile: DelegatedTaskPermissionProfileSchema.optional().describe(
    "Deprecated and ignored; use `access`.",
  ),
  wait: z
    .union([z.boolean(), z.number().int().min(1).max(DELEGATED_TASK_WAIT_MAX_SECONDS)])
    .optional()
    .describe(
      `Wait for the subagent's answer and return it as \`child.result\`. Defaults to ${MCP_DELEGATION_WAIT_DEFAULT_SECONDS} s with \`account\`, true for other read-only subagents, and false otherwise. true waits up to ${DELEGATED_TASK_WAIT_DEFAULT_SECONDS} s; a number waits that many seconds (max ${DELEGATED_TASK_WAIT_MAX_SECONDS}). A subagent still working when the wait ends keeps running, and its answer arrives with this task's next turn under Subagent results.`,
    ),
});
export type DelegateTaskToolInput = z.infer<typeof DelegateTaskToolInputSchema>;

export const DelegatedTaskListArgsSchema = z
  .object({
    parentTaskId: z.string().trim().min(1).max(150),
    includeFinished: z.boolean().default(true),
  })
  .strict();
export type DelegatedTaskListArgs = z.infer<typeof DelegatedTaskListArgsSchema>;

/**
 * The identity a control was rendered against. Every delegated-task control the
 * parent surface offers is prepared from a summary the user was looking at, so
 * the action carries that identity back and is refused when the delegation has
 * moved on in between — a stale click never lands on a child it did not mean.
 */
export const DelegatedTaskExpectedIdentitySchema = z
  .object({
    delegatedTaskId: RunIdSchema,
    delegatedWorkspaceId: RunIdSchema,
    attempt: z.number().int().min(0).max(10),
    phase: RunStatusSchema.optional(),
    delegatedTurnId: RunIdSchema.nullable().optional(),
  })
  .strict();
export type DelegatedTaskExpectedIdentity = z.infer<
  typeof DelegatedTaskExpectedIdentitySchema
>;

export const DelegatedTaskStopArgsSchema = z
  .object({
    parentTaskId: z.string().trim().min(1).max(150),
    delegationKey: DelegatedTaskDelegationKeySchema,
    reason: z.string().trim().min(1).max(500).optional(),
    expected: DelegatedTaskExpectedIdentitySchema.optional(),
  })
  .strict();
export type DelegatedTaskStopArgs = z.infer<typeof DelegatedTaskStopArgsSchema>;

/**
 * The calling turn's accounts, supplied by the host beside the arguments.
 * Absent accounts mean System default. An MCP delegation can separately name
 * a Claude account, which the host resolves and pins to the delegation.
 */
export const DelegatedTaskRequestContextSchema = z
  .object({ accounts: ProviderAccountSelectionSchema.optional(), waitForAccountAnswer: z.boolean().optional(), callerProviderId: z.enum(["codex", "claude-code"]).optional() })
  .strict();
export type DelegatedTaskRequestContext = z.infer<typeof DelegatedTaskRequestContextSchema>;

/**
 * One more turn on a child that is still open. Omission reuses its recorded
 * policy; an explicit profile may narrow it.
 */
export const DelegatedTaskFollowUpArgsSchema = z
  .object({
    parentTaskId: z.string().trim().min(1).max(150),
    delegationKey: DelegatedTaskDelegationKeySchema,
    prompt: z.string().trim().min(1).max(100_000),
    permissionProfile: DelegatedTaskPermissionProfileSchema.optional(),
    expected: DelegatedTaskExpectedIdentitySchema,
  })
  .strict();
export type DelegatedTaskFollowUpArgs = z.infer<typeof DelegatedTaskFollowUpArgsSchema>;

/**
 * Release the delegation while leaving the delegated task alive. Stopping ends the
 * child's work; detaching only ends the parent's claim on it, so the child
 * carries on as an ordinary task nobody is delegating to any more.
 */
export const DelegatedTaskDetachArgsSchema = z
  .object({
    parentTaskId: z.string().trim().min(1).max(150),
    delegationKey: DelegatedTaskDelegationKeySchema,
    expected: DelegatedTaskExpectedIdentitySchema,
  })
  .strict();
export type DelegatedTaskDetachArgs = z.infer<typeof DelegatedTaskDetachArgsSchema>;

/**
 * A fresh attempt on a delegation that ended without succeeding. Provider,
 * lifecycle and workspace are read back from the delegation itself, so a retry
 * cannot quietly become a different delegation wearing the same key.
 *
 * The permission profile is optional on purpose: omitted, the retry keeps the
 * profile the delegation was originally created with. Sending one is an
 * explicit override.
 */
export const DelegatedTaskRetryArgsSchema = z
  .object({
    repositoryPath: z.string().trim().min(1).max(4096),
    parentWorkspaceId: RunIdSchema,
    parentTaskId: z.string().trim().min(1).max(150),
    delegationKey: DelegatedTaskDelegationKeySchema,
    prompt: z.string().trim().min(1).max(100_000),
    permissionProfile: DelegatedTaskPermissionProfileSchema.optional(),
    expected: DelegatedTaskExpectedIdentitySchema,
  })
  .strict();
export type DelegatedTaskRetryArgs = z.infer<typeof DelegatedTaskRetryArgsSchema>;

export const DelegatedTaskLinkArgsSchema = z
  .object({ delegatedTaskId: RunIdSchema })
  .strict();
export type DelegatedTaskLinkArgs = z.infer<typeof DelegatedTaskLinkArgsSchema>;

export const DELEGATED_TASK_DETACHED_REASON =
  ("Detached from the parent task; the delegated task keeps running on its own." /* i18n-ignore: persisted delegation reason identity */);
export const DELEGATED_TASK_STOPPED_REASON = ("Stopped from the parent task." /* i18n-ignore: persisted delegation reason identity */);

/**
 * What the parent is allowed to learn about a child: who it is, what phase it
 * is in, and why it ended. Never the child's transcript.
 */
export const MCP_DELEGATION_FOLLOW_UP_WINDOW_MS = 24 * 60 * 60 * 1_000;
export const MCP_DELEGATION_ANSWERED_CODE = "mcp-delegation-answered";
/** A child turn ended: the receipt that completes a one-turn child and parks a detached one. */
export const DELEGATED_TURN_COMPLETED_CODE = "child-turn-completed";
/**
 * How long a detached child whose turn ended stays open for a follow-up. After
 * it the delegation is recorded completed, as a one-turn child is at once.
 */
export const DETACHED_FOLLOW_UP_WINDOW_MS = MCP_DELEGATION_FOLLOW_UP_WINDOW_MS;

export const DelegatedTaskSummarySchema = z
  .object({
    runId: RunIdSchema,
    stepId: RunIdSchema,
    parentTaskId: z.string().trim().min(1).max(150),
    delegationKey: DelegatedTaskDelegationKeySchema,
    delegatedTaskId: RunIdSchema,
    delegatedWorkspaceId: RunIdSchema,
    delegatedTurnId: RunIdSchema.nullable(),
    providerId: z.enum(["claude-code", "codex"]),
    /** The saved agent the subagent runs as, when it runs as one. */
    agentConfigId: z.string().trim().min(1).max(80).optional(),
    /** Exact supervisor identity; absent for historical/one-turn/detached rows. */
    agentRunId: RunIdSchema.optional(),
    /** The model and effort the delegation asked for at admission time. */
    requestedModel: z.string().trim().min(1).max(200).optional(),
    requestedEffort: DelegatedTaskEffortSchema.optional(),
    mcpAnswerAt: z.string().datetime().optional(),
    /** When a detached child's latest turn ended; absent while a turn runs. Kept once the open row is recorded completed. */
    turnEndedAt: z.string().datetime().optional(),
    accountLabel: z.string().min(1).max(100).optional(),
    lifecycle: DelegatedTaskLifecycleSchema,
    phase: RunStatusSchema,
    reason: z.string().max(1_000).nullable(),
    attempt: z.number().int().min(0).max(10),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    /** The subagent's final answer for its latest turn, bounded; absent until a turn ends. */
    result: z.string().max(RUN_RESPONSE_TEXT_MAX_CHARS).optional(),
    /** When `result` was recorded; with `resultTurnId` it names that answer while the step moves on. */
    resultAt: z.string().datetime().optional(),
    /** Only a recorded delivery to a parent turn confirms this exact answer. */
    resultCarried: z.boolean().optional(),
    /** The child turn that produced `result`; absent on answers recorded before turns were kept. */
    resultTurnId: RunIdSchema.optional(),
    /** A supervised child whose run halted, paused or asked and waits for a person. */
    waitsForPerson: z.literal(true).optional(),
  })
  .strict();
export type DelegatedTaskSummary = z.infer<typeof DelegatedTaskSummarySchema>;

/**
 * The child turn that produced an answer: named in the receipt's key for a
 * turn that ended waiting, and in the step's result reference for the turn
 * that completed the current execution. Earlier answers of other shapes have
 * none, and a read without a turn gets the child's latest answer.
 */
export function delegatedTaskAnswerTurnId(
  receipt: Pick<RunReceiptRecord, "type" | "idempotencyKey" | "executionId">,
  step: { executionId: string | null; resultArtifactRef: string | null },
) {
  // The ledger stores the transition's key with the receipt type appended.
  const key = receipt.idempotencyKey.endsWith(`:${receipt.type}`) ? receipt.idempotencyKey.slice(0, -receipt.type.length - 1) : receipt.idempotencyKey;
  const marker = key.lastIndexOf(":turn:");
  if (key.startsWith("child:") && marker >= 0) return key.slice(marker + ":turn:".length) || null;
  if (receipt.type !== "completed" || receipt.executionId !== step.executionId) return null;
  return step.resultArtifactRef?.match(/\/turn\/([^/]+)$/)?.[1] ?? null;
}

/**
 * The receipt carrying the answer the latest settled turn of the current
 * execution recorded, if any; a failed step's answer counts too, such as a
 * stopped child's report.
 */
export function delegatedTaskResultReceipt<Receipt extends Pick<RunReceiptRecord, "type" | "detail" | "executionId">>(
  receipts: ReadonlyArray<Receipt>,
  step: Pick<RunStepRecord, "executionId">,
): Receipt | null {
  for (let index = receipts.length - 1; index >= 0; index -= 1) {
    const receipt = receipts[index]!;
    if ((receipt.type === "completed" || receipt.type === "waiting" || receipt.type === "failed") &&
        receipt.executionId === step.executionId && receipt.detail?.responseText)
      return receipt;
  }
  return null;
}

/** The current child turn has answered, including answers with no text. */
export function delegatedTaskMcpAnswerAt(receipts: readonly RunReceiptRecord[], step: RunStepRecord) {
  if (!step.target?.turnId || (step.status !== "waiting" && step.status !== "completed")) return null;
  return receipts.findLast((receipt) => receipt.type === "waiting" && receipt.executionId === step.executionId &&
    receipt.detail?.code === MCP_DELEGATION_ANSWERED_CODE &&
    delegatedTaskAnswerTurnId(receipt, step) === step.target?.turnId)?.timestamp ?? null;
}

/**
 * When a detached child's latest turn ended, or null while one runs or is
 * starting. A follow-up clears the step's turn id until its turn starts and
 * the step then names the running turn, so only the turn that wrote the
 * latest answer matches.
 */
export function delegatedTaskTurnEndedAt(receipts: readonly RunReceiptRecord[], step: RunStepRecord) {
  if (!step.target?.turnId || (step.status !== "waiting" && step.status !== "completed")) return null;
  return receipts.findLast((receipt) => receipt.type === "waiting" && receipt.executionId === step.executionId &&
    receipt.detail?.code === DELEGATED_TURN_COMPLETED_CODE &&
    delegatedTaskAnswerTurnId(receipt, step) === step.target?.turnId)?.timestamp ?? null;
}

/** When an open child answered its latest turn: its work is finished unless its parent follows up. */
export function delegatedTaskFinishedAt(child: Pick<DelegatedTaskSummary, "mcpAnswerAt" | "turnEndedAt">) {
  return child.mcpAnswerAt ?? child.turnEndedAt ?? null;
}

/**
 * Work its parent still waits for. An open child whose turn ended (a detached
 * helper between turns, an answered account delegation) is not: it neither
 * holds a helper slot nor keeps its parent's stage from completing.
 */
export function isDelegatedTaskWorking(child: Pick<DelegatedTaskSummary, "phase" | "mcpAnswerAt" | "turnEndedAt">) {
  return isActiveDelegatedTaskPhase(child.phase) && !delegatedTaskFinishedAt(child);
}

export { DelegationQueueHoldSchema, type DelegationQueueHold } from "../agent-runs/queue-hold";
import type { DelegationQueueHold } from "../agent-runs/queue-hold";

/** The reason a queued item shows while it waits, e.g. "Queued: the provider limit resets at 14:00." */
export function describeDelegationQueueHold(hold: DelegationQueueHold, now: Date = new Date()): string {
  switch (hold.kind) {
    case "helper-slot": return i18n.t("workspace:delegatedTask.queuedHelperSlot");
    case "run-paused": return i18n.t("workspace:delegatedTask.queuedRunPaused");
    case "turn-in-progress": return i18n.t("workspace:delegatedTask.queuedTurnInProgress");
    case "usage-limit": {
      const at = hold.resetsAt ? new Date(hold.resetsAt) : null;
      const limit = hold.scope === "account" ? i18n.t("workspace:delegatedTask.accountUsageLimit")
        : hold.scope === "model" ? i18n.t("workspace:delegatedTask.modelUsageLimit")
        : hold.scope === "daily" ? i18n.t("workspace:delegatedTask.dailyUsageLimit")
        : null;
      if (!at || Number.isNaN(at.getTime())) return limit
        ? i18n.t("workspace:delegatedTask.queuedScopedLimitReset", { limit })
        : i18n.t("workspace:delegatedTask.queuedLimitReset");
      // The time alone when it is within a day, the day with it otherwise.
      const time = at.toLocaleString(i18n.language, Math.abs(at.getTime() - now.getTime()) < 86_400_000
        ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      return limit ? i18n.t("workspace:delegatedTask.queuedScopedLimitResetsAt", { limit, time })
        : i18n.t("workspace:delegatedTask.queuedLimitResetsAt", { time });
    }
  }
}

/** A queued delegation's current reason: the latest queue receipt of a step that has not started. */
function latestQueueReceipt(receipts: readonly RunReceiptRecord[], step: Pick<RunStepRecord, "executionId" | "status">) {
  if (step.status !== "pending" || step.executionId) return null;
  return receipts.findLast((receipt) => receipt.type === "waiting" && receipt.detail?.code === RUN_QUEUED_CODE) ?? null;
}

/** Whether a delegation waits in the queue: recorded, not started. */
export function isQueuedDelegatedTask(child: Pick<DelegatedTaskSummary, "phase">) {
  return child.phase === "pending";
}

/** A supervised child's run waits: for a person, or for a usage reset that resumes it on its own. */
const CHILD_RUN_WAITING_CODES = new Set(["child-agent-run-waiting", "child-agent-run-usage-reset"]);

function latestChildRunWait(receipts: readonly RunReceiptRecord[], step: Pick<RunStepRecord, "executionId" | "status">) {
  if (step.status !== "waiting") return null;
  return [...receipts].reverse().find((receipt) => receipt.type === "waiting" && receipt.executionId === step.executionId &&
    CHILD_RUN_WAITING_CODES.has(receipt.detail?.code ?? "")) ?? null;
}

export function delegatedTaskWaitingReason(receipts: readonly RunReceiptRecord[], step: Pick<RunStepRecord, "executionId" | "status">): string | null {
  return (latestChildRunWait(receipts, step) ?? latestQueueReceipt(receipts, step))?.detail?.message ?? null;
}

/** Whether a supervised child's run waits for a person rather than a usage reset. */
export function delegatedTaskWaitsForPerson(receipts: readonly RunReceiptRecord[], step: Pick<RunStepRecord, "executionId" | "status">): boolean {
  return latestChildRunWait(receipts, step)?.detail?.code === "child-agent-run-waiting";
}

export const DelegatedTaskRejectionReasonSchema = z.enum([
  "already-active",
  "already-completed",
  "attempt-limit-reached",
  "cancelled",
  "concurrency-limit-reached",
  "input-mismatch",
  "invalid-ownership",
  "invalid-request",
  "invalid-state",
  "agent-refused",
  "head-mismatch",
  "not-found",
  "run-conflict",
  "stale-execution",
  "stale-identity",
  "step-conflict",
  "workspace-unavailable",
  "workspace-writer-busy",
  "usage-limited",
]);
export type DelegatedTaskRejectionReason = z.infer<
  typeof DelegatedTaskRejectionReasonSchema
>;

/**
 * Every delegated-task action answers in the same shape, and a refusal always
 * carries a sentence the surface can show as-is. A control that fails silently
 * is indistinguishable from one that worked.
 */
export const DelegatedTaskActionResponseSchema = z
  .object({
    accepted: z.boolean(),
    duplicate: z.boolean(),
    reason: DelegatedTaskRejectionReasonSchema.nullable(),
    message: z.string().max(500).nullable().default(null),
    child: DelegatedTaskSummarySchema.nullable(),
  })
  .strict();
export type DelegatedTaskActionResponse = z.infer<
  typeof DelegatedTaskActionResponseSchema
>;

export type DelegatedTaskDelegateResponse = DelegatedTaskActionResponse;

export type DelegatedTaskStopResponse = DelegatedTaskActionResponse;

export const DelegatedTaskListSchema = z.array(DelegatedTaskSummarySchema);
export type DelegatedTaskList = z.infer<typeof DelegatedTaskListSchema>;

const ACTIVE_CHILD_PHASES = new Set(["pending", "running", "waiting"]);

export function isActiveDelegatedTaskPhase(phase: DelegatedTaskSummary["phase"]) {
  return ACTIVE_CHILD_PHASES.has(phase);
}

/**
 * Delegation identity is derived, not allocated: the same
 * `(parentTaskId, delegationKey)` always names the same ledger row, so a
 * duplicate delegate call collides on the ledger's primary key instead of
 * racing to create a second child.
 *
 * The parent task id is known by every caller that reads these rows, so the
 * delegation key is recovered by stripping the prefix rather than by parsing.
 */
export function buildDelegatedTaskRunId(args: {
  parentTaskId: string;
  delegationKey: string;
}) {
  return `${DELEGATED_TASK_RUN_ID_PREFIX}:${args.parentTaskId}:${args.delegationKey}`;
}

export function buildDelegatedTaskStepId(runId: string) {
  return `${runId}:turn`;
}

export function extractDelegatedTaskDelegationKey(args: {
  runId: string;
  parentTaskId: string;
}) {
  const prefix = `${DELEGATED_TASK_RUN_ID_PREFIX}:${args.parentTaskId}:`;
  return args.runId.startsWith(prefix) ? args.runId.slice(prefix.length) : null;
}

/**
 * A completed child step points at the delegated task, never at its output. The
 * parent follows the reference through the normal task surfaces if it wants the
 * conversation.
 */
export function buildDelegatedTaskArtifactRef(args: {
  workspaceId: string;
  taskId: string;
  turnId: string | null;
}) {
  const base = `stave://workspace/${args.workspaceId}/task/${args.taskId}`;
  return args.turnId ? `${base}/turn/${args.turnId}` : base;
}

export function buildDelegatedTaskPolicy(lifecycle: DelegatedTaskLifecycle): RunPolicy {
  return {
    maxAttempts: 3,
    timeoutMs: 86_400_000,
    maxTurns: lifecycle === "detached" ? 200 : 1,
    maxOutputBytes: 1_048_576,
    maxEvents: 4_096,
  };
}

export function resolveDelegatedTaskLifecycle(
  policy: RunPolicy,
): DelegatedTaskLifecycle {
  return policy.maxTurns > 1 ? "detached" : "one-turn";
}

export function resolveDelegatedTaskConcurrencyLimit(
  raw: string | number | undefined | null,
): number {
  const parsed = typeof raw === "string" ? Number.parseInt(raw, 10) : raw;
  if (
    typeof parsed !== "number" ||
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > DELEGATED_TASK_MAX_CONCURRENCY_LIMIT
  ) {
    return DELEGATED_TASK_DEFAULT_CONCURRENCY_LIMIT;
  }
  return parsed;
}

/**
 * Everything the ledger knows about one delegation, projected down to what the
 * parent may see. Returns null for rows that are not delegated-task rows so a
 * widened ledger can never leak a Compare Judge run into a child listing.
 */
export function toDelegatedTaskSummary(args: {
  run: RunRecord;
  step: RunStepRecord;
  acceptedReceipt?: Pick<RunReceiptRecord, "type" | "detail"> | null;
  /** `delegatedTaskResultReceipt`. */
  resultReceipt?: Pick<RunReceiptRecord, "timestamp" | "detail" | "type" | "idempotencyKey" | "executionId"> | null;
  waitingReason?: string | null;
  mcpAnswerAt?: string | null;
  /** `delegatedTaskTurnEndedAt`. */
  turnEndedAt?: string | null;
  /** `delegatedTaskWaitsForPerson`. */
  waitsForPerson?: boolean;
}): DelegatedTaskSummary | null {
  const run = RunRecordSchema.parse(args.run);
  const step = RunStepRecordSchema.parse(args.step);
  if (run.kind !== DELEGATED_TASK_RUN_KIND || step.kind !== DELEGATED_TASK_STEP_KIND) {
    return null;
  }
  if (run.origin.kind !== "task" || !step.target) {
    return null;
  }
  const resultTurnId = args.resultReceipt ? delegatedTaskAnswerTurnId(args.resultReceipt, step) : null;
  const delegationKey = extractDelegatedTaskDelegationKey({
    runId: run.id,
    parentTaskId: run.origin.id,
  });
  if (!delegationKey) {
    return null;
  }
  const acceptedDetail =
    args.acceptedReceipt?.type === "accepted" &&
    args.acceptedReceipt.detail?.attempt === step.attempt
      ? args.acceptedReceipt.detail
      : null;
  const requestedModel = DelegatedTaskSummarySchema.shape.requestedModel.safeParse(
    acceptedDetail?.model,
  );
  const requestedEffort =
    DelegatedTaskSummarySchema.shape.requestedEffort.safeParse(
      acceptedDetail?.effort,
    );
  const requested = {
    ...(acceptedDetail?.agentConfigId ? { agentConfigId: acceptedDetail.agentConfigId } : {}),
    ...(requestedModel.success && requestedModel.data !== undefined
      ? { requestedModel: requestedModel.data }
      : {}),
    ...(requestedEffort.success && requestedEffort.data !== undefined
      ? { requestedEffort: requestedEffort.data }
      : {}),
  };
  const parsed = DelegatedTaskSummarySchema.safeParse({
    runId: run.id,
    stepId: step.id,
    parentTaskId: run.origin.id,
    delegationKey,
    delegatedTaskId: step.target.taskId,
    delegatedWorkspaceId: step.target.workspaceId,
    delegatedTurnId: step.target.turnId,
    providerId: step.target.providerId,
    ...requested,
    ...(args.mcpAnswerAt ? { mcpAnswerAt: args.mcpAnswerAt } : {}),
    ...(args.turnEndedAt ? { turnEndedAt: args.turnEndedAt } : {}),
    ...(acceptedDetail?.targetAccountLabel ? { accountLabel: acceptedDetail.targetAccountLabel } : {}),
    lifecycle: acceptedDetail?.agentRunId ? "supervised" : resolveDelegatedTaskLifecycle(run.policy),
    ...(acceptedDetail?.agentRunId ? { agentRunId: acceptedDetail.agentRunId } : {}),
    phase: step.status,
    reason: step.error ?? run.error ?? args.waitingReason ?? null,
    attempt: step.attempt,
    createdAt: run.createdAt,
    updatedAt: step.updatedAt,
    completedAt: step.completedAt,
    ...(args.resultReceipt?.detail?.responseText ? {
      result: args.resultReceipt.detail.responseText,
      resultAt: args.resultReceipt.timestamp,
      ...(resultTurnId ? { resultTurnId } : {}),
    } : {}),
    ...(args.waitsForPerson && step.status === "waiting" ? { waitsForPerson: true } : {}),
  });
  return parsed.success ? parsed.data : null;
}

export type DelegatedTaskIdentityValidation =
  | { ok: true }
  | { ok: false; reason: DelegatedTaskRejectionReason; message: string };

/**
 * Compare the identity a control was rendered against with the delegation as it
 * stands now. This is the same contract the Bridge control plane applies to
 * remote task actions: an action prepared against an identity that has since
 * moved is refused with a reason, never applied to whatever is there instead.
 */
export function validateDelegatedTaskIdentity(args: {
  expected: DelegatedTaskExpectedIdentity;
  child: DelegatedTaskSummary | null;
}): DelegatedTaskIdentityValidation {
  if (!args.child) {
    return {
      ok: false,
      reason: "not-found",
      message:
        i18n.t("workspace:delegatedTask.thisDelegationIsNoLongerOnThe"),
    };
  }
  if (
    args.child.delegatedTaskId !== args.expected.delegatedTaskId ||
    args.child.delegatedWorkspaceId !== args.expected.delegatedWorkspaceId
  ) {
    return {
      ok: false,
      reason: "stale-identity",
      message:
        i18n.t("workspace:delegatedTask.thisDelegationNowPointsAtADifferent"),
    };
  }
  if (args.child.attempt !== args.expected.attempt) {
    return {
      ok: false,
      reason: "stale-identity",
      message:
        i18n.t("workspace:delegatedTask.theChildWasRetriedAfterThisControl"),
    };
  }
  if (args.expected.phase && args.child.phase !== args.expected.phase) {
    return {
      ok: false,
      reason: "stale-identity",
      message:
        i18n.t("workspace:delegatedTask.theChildChangedStateBeforeThisAction"),
    };
  }
  if (
    args.expected.delegatedTurnId !== undefined &&
    args.child.delegatedTurnId !== args.expected.delegatedTurnId
  ) {
    return {
      ok: false,
      reason: "stale-identity",
      message:
        i18n.t("workspace:delegatedTask.theChildSTurnChangedBeforeThis"),
    };
  }
  return { ok: true };
}

const DELEGATED_TASK_REJECTION_MESSAGES: Record<DelegatedTaskRejectionReason, string> =
  {
    get "agent-refused"() { return i18n.t("workspace:delegatedTask.thatAgentCannotTakeThisDelegation"); },
    get "head-mismatch"() { return i18n.t("workspace:delegatedTask.theWorkspaceIsNoLongerAtThe"); },
    get "already-active"() { return i18n.t("workspace:delegatedTask.thisChildIsAlreadyRunning"); },
    get "already-completed"() { return i18n.t("workspace:delegatedTask.thisDelegationAlreadyFinished"); },
    get "attempt-limit-reached"() { return i18n.t("workspace:delegatedTask.thisDelegationHasUsedEveryAttemptIt"); },
    get cancelled() { return i18n.t("workspace:delegatedTask.aStoppedDelegationCannotBeStartedAgain"); },
    get "concurrency-limit-reached"() { return i18n.t("workspace:delegatedTask.thisTaskAlreadyHasAsManyLive"); },
    get "input-mismatch"() { return i18n.t("workspace:delegatedTask.thisDelegationKeyAlreadyNamesAChild"); },
    get "invalid-ownership"() { return i18n.t("workspace:delegatedTask.thisTaskDoesNotOwnTheDelegation"); },
    get "invalid-request"() { return i18n.t("workspace:delegatedTask.thisActionWasNotUnderstood"); },
    get "invalid-state"() { return i18n.t("workspace:delegatedTask.theChildIsNotInAState"); },
    get "not-found"() { return i18n.t("workspace:delegatedTask.thisDelegationIsNoLongerOnThe"); },
    get "run-conflict"() { return i18n.t("workspace:delegatedTask.theDelegationChangedWhileThisActionWas"); },
    get "stale-execution"() { return i18n.t("workspace:delegatedTask.theChildMovedOnToAnotherExecution"); },
    get "stale-identity"() { return i18n.t("workspace:delegatedTask.theChildSIdentityChangedBeforeThis"); },
    get "step-conflict"() { return i18n.t("workspace:delegatedTask.theDelegationChangedWhileThisActionWas"); },
    get "workspace-unavailable"() { return i18n.t("workspace:delegatedTask.theChildSWorkspaceCouldNotBe"); },
    get "workspace-writer-busy"() { return i18n.t("workspace:delegatedTask.anotherSubagentIsWritingInThisWorkspace"); },
    get "usage-limited"() { return i18n.t("workspace:delegatedTask.thatProviderSAccountUsageIsExhausted"); },
  };

export function describeDelegatedTaskRejection(reason: DelegatedTaskRejectionReason) {
  return DELEGATED_TASK_REJECTION_MESSAGES[reason];
}

/**
 * Which controls a child row may offer, derived from the delegation alone so
 * the parent surface and the coordinator never disagree about what is possible.
 */
export function resolveDelegatedTaskControls(child: DelegatedTaskSummary) {
  const active = isActiveDelegatedTaskPhase(child.phase);
  return {
    // A supervised child's Run that waits takes its manager's reply on that stage: at once when it stopped for a person and
    // can take a turn, otherwise from the queue once its pause, its usage reset or its turn in progress has cleared.
    canFollowUp: child.phase === "waiting" && (child.lifecycle === "detached" || Boolean(child.mcpAnswerAt) ||
      (child.lifecycle === "supervised" && Boolean(child.agentRunId))),
    canStop: active,
    canDetach: active && child.lifecycle !== "supervised",
    canRetry:
      !active &&
      child.phase !== "completed" &&
      child.phase !== "cancelled" &&
      child.attempt < buildDelegatedTaskPolicy(child.lifecycle).maxAttempts,
  };
}

// i18n-ignore: model-facing delegation rules
export const DELEGATED_TASK_INSTRUCTIONS = "Do the work yourself; do not delegate further unless this task explicitly asks for delegation. Never poll a running delegation or wait in loops (sleep or repeated status calls); use the provided wait/wake mechanism. Mention tasks and workspaces by their links, never bare titles or ids. Request user-only secrets, tokens or logins through the existing user-input or secret path, never in chat text.";

/**
 * The child-only delegation rules for a turn, or `null`. A turn the agent run
 * supervisor drives (`agentRunStage`) belongs to a run whose lead delegates its
 * stages, even when the run itself was delegated, so it never receives them.
 */
export function delegatedTaskRulesFor(turn: { parentTaskId?: string | null; agentRunStage?: unknown }): string | null {
  return turn.parentTaskId && !turn.agentRunStage ? DELEGATED_TASK_INSTRUCTIONS : null;
}
