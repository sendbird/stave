import { z } from "zod";

const Id = z.string().min(1).max(4096);
const TidyDelayHours = z.union([z.literal(0), z.literal(24), z.literal(168)]);
export const CleanupRuleSchema = z.object({ enabled: z.boolean(), value: z.number().int().min(1).max(3650) }).strict();
export const WorkspaceCleanupPolicySchema = z.object({
  merged: CleanupRuleSchema,
  inactive: CleanupRuleSchema,
  archived: CleanupRuleSchema,
  maximum: CleanupRuleSchema,
}).strict();
export type WorkspaceCleanupPolicy = z.infer<typeof WorkspaceCleanupPolicySchema>;
export const DEFAULT_WORKSPACE_CLEANUP_POLICY: WorkspaceCleanupPolicy = {
  merged: { enabled: false, value: 1 }, inactive: { enabled: false, value: 30 },
  archived: { enabled: false, value: 30 }, maximum: { enabled: false, value: 10 },
};
export const WorkspaceCleanupPreviewArgsSchema = z.object({ repositoryPath: Id.optional(), includeArchived: z.boolean().optional() }).strict();
export type WorkspaceCleanupPreviewArgs = z.infer<typeof WorkspaceCleanupPreviewArgsSchema>;
export const WorkspaceCleanupRequestIdSchema = z.uuid();
export const WorkspaceCleanupListArgsSchema = z.object({
  scanDisk: z.boolean().optional(), requestId: WorkspaceCleanupRequestIdSchema.optional(),
  repositoryPath: Id.optional(), registryOnly: z.boolean().optional(), taskId: Id.optional(),
}).strict();
export const WorkspaceCleanupTargetSchema = z.object({ workspaceId: Id, repositoryPath: Id }).strict();
export type WorkspaceCleanupTarget = z.infer<typeof WorkspaceCleanupTargetSchema>;
export const WorkspaceCleanupTrashArgsSchema = WorkspaceCleanupTargetSchema;
export const WorkspaceCleanupTrashResultSchema = z.object({ ok: z.boolean(), reason: z.string().nullable() }).strict();
export type WorkspaceCleanupTrashArgs = z.infer<typeof WorkspaceCleanupTrashArgsSchema>;
const TaskHead = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i);
export const WorkspaceCleanupActArgsSchema = z.object({
  /** A wrap-up approval is bound to this task, checkout and commit. */
  taskId: Id.optional(),
  confirmedTaskHead: TaskHead.optional(),
  action: z.enum(["archive", "delete", "restore", "deleteBranch", "removeWorktree"]),
  /** The checkout shown in a manual confirmation must still be the one being archived. */
  confirmedCheckout: z.object({ path: z.string().max(4096), branch: z.string().max(4096), linked: z.boolean(), tip: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i).optional() }).strict().optional(),
  /** Refuse if a concurrent Restore made the workspace active before execution. */
  archivedOnly: z.boolean().optional(),
  /** For confirmed manual archives: keep local-only commits on the retained branch. */
  preserveLocalWork: z.boolean().optional(),
  /** Archive the history without modifying the existing checkout. */
  keepWorktree: z.boolean().optional(),
  saveChanges: z.boolean().optional(),
  /** For a manual archive the user confirmed again after a refusal: see `WORKSPACE_ARCHIVE_FORCEABLE_REASONS`. */
  force: z.boolean().optional(),
  workspaceId: Id, repositoryPath: Id, deleteBranch: z.boolean().optional(), forceDeleteBranch: z.boolean().optional(),
}).strict();
export type WorkspaceCleanupActArgs = z.infer<typeof WorkspaceCleanupActArgsSchema>;
/** Internal main-to-host request for a checkout returned by delegated workspace creation. */
export const UnclaimedDelegationArchiveArgsSchema = WorkspaceCleanupActArgsSchema
  .pick({ workspaceId: true, repositoryPath: true, confirmedCheckout: true }).required();
export type UnclaimedDelegationArchiveArgs = z.infer<typeof UnclaimedDelegationArchiveArgsSchema>;
/**
 * The archive refusals a person may overrule with "Archive anyway": work that
 * waits for them, is paused, or whose pull request is open or unreadable.
 * Nothing is lost by overruling one: an archive keeps the branch and the
 * history, the waiting work keeps its record, and Restore brings the checkout
 * back. Work that is executing, uncommitted or unpushed changes, an open
 * terminal and failed safety checks are never overruled here.
 */
export const WORKSPACE_ARCHIVE_FORCEABLE_REASONS: ReadonlySet<string> = new Set([
  "attention", "publicationPending", "responsibilityWaiting", "responsibilityPaused", "responsibilityTakenOver",
  "runWaiting", "runPaused", "pullRequestOpen", "prStatusUnavailable",
]);
/** Whether every code of a refusal (`a,b,c`) can be overruled, so "Archive anyway" would succeed. */
export function canForceWorkspaceArchive(reason: string): boolean {
  const codes = reason.split(",").map(code => code.trim()).filter(Boolean);
  return codes.length > 0 && codes.every(code => WORKSPACE_ARCHIVE_FORCEABLE_REASONS.has(code));
}
/** One folder's measured disk use. `partial` means the count stopped early or skipped unreadable folders, so it is a lower bound. */
export const WorkspaceDiskMeasurementSchema = z.object({
  bytes: z.number().nonnegative().nullable(), partial: z.boolean(),
  status: z.enum(["measured", "timeout", "unavailable"]), measuredAt: z.string(),
}).strict();
export type WorkspaceDiskMeasurement = z.infer<typeof WorkspaceDiskMeasurementSchema>;
const WorkspaceCleanupPreviewSchema = z.object({
  disk: WorkspaceDiskMeasurementSchema.nullable(),
  branchMerge: z.enum(["merged", "unmerged", "unknown"]),
  pullRequest: z.enum(["merged", "open", "closed", "none", "unknown"]),
  dirty: z.boolean().nullable(),
}).strict();
export type WorkspaceCleanupPreview = z.infer<typeof WorkspaceCleanupPreviewSchema>;
export const WorkspaceCleanupRowSchema = z.object({
  taskHead: TaskHead.optional(),
  id: Id, repositoryPath: Id, repositoryName: z.string(), name: z.string(), path: z.string(), branch: z.string(),
  linkedWorktree: z.boolean().optional(),
  checkoutTip: WorkspaceCleanupActArgsSchema.shape.confirmedCheckout.unwrap().shape.tip,
  savedChanges: z.boolean().optional(), canSaveChanges: z.boolean().optional(), keptWorktree: z.boolean().optional(), leftoverFiles: z.boolean().optional(),
  archived: z.boolean(), branchOnly: z.boolean(), readOnly: z.boolean(), archivedAt: z.string().nullable(),
  lastActive: z.string().nullable(), blockers: z.array(z.string()), reasons: z.array(z.string()),
  preview: WorkspaceCleanupPreviewSchema.optional(),
  bytes: z.number().nonnegative().nullable(), branchDeletable: z.boolean(),
  /**
   * Set when Stave created this workspace for a delegated child. `kept` lists
   * why automatic cleanup left it (`delegated-workspace-cleanup.ts`); empty
   * when only the row's blockers stand in the way.
   */
  subagent: z.object({ parentWorkspaceId: Id, parentName: z.string(), kept: z.array(z.string()) }).strict().optional(),
}).strict();
export type WorkspaceCleanupRow = z.infer<typeof WorkspaceCleanupRowSchema>;
export const WorkspaceCleanupResultSchema = z.object({
  ok: z.boolean(), workspaceId: Id, action: WorkspaceCleanupActArgsSchema.shape.action,
  workspaceName: z.string().optional(), sensitiveFilesSkipped: z.number().int().positive().optional(), reason: z.string().nullable(), readOnly: z.boolean().optional(),
}).strict();
export type WorkspaceCleanupResult = z.infer<typeof WorkspaceCleanupResultSchema>;
export const WorkspaceCleanupRecentSchema = WorkspaceCleanupResultSchema.extend({ at: z.string(), repositoryPath: Id, automatic: z.boolean() }).strict();
export const WorkspaceCleanupStateSchema = z.object({
  automaticFailureAt: z.record(z.string(), z.number()).optional(),
  /** Workspaces the user restored since their last archive; the delegated-child sweep leaves them alone. */
  userRestoredAt: z.record(z.string(), z.number()).optional(),
  /** Canonical paths of the repositories that tidy finished workspaces automatically. */
  automaticTidy: z.array(Id).max(1000).optional(),
  automaticTidyDelayHours: z.record(Id, TidyDelayHours).optional(),
  automaticTidyObserved: z.record(Id, z.record(Id, z.object({ tip: z.string(), since: z.number() }))).optional(),
  policy: WorkspaceCleanupPolicySchema.strip().extend({ merged: CleanupRuleSchema.strip(), inactive: CleanupRuleSchema.strip(), archived: CleanupRuleSchema.strip(), maximum: CleanupRuleSchema.strip() }), recent: z.array(WorkspaceCleanupRecentSchema.strip()).max(200), lastRun: z.number(),
}).strip();
/**
 * A worktree a Claude Code sub-agent left at `<project>/.claude/worktrees/agent-<id>`.
 * Empty `blockers` means it can be removed now; removal keeps its branch.
 */
export const SubAgentWorktreeRowSchema = z.object({
  repositoryPath: Id, repositoryName: z.string(), path: Id, name: z.string(),
  /** Null while HEAD is detached. */
  branch: z.string().nullable(), head: z.string().nullable(),
  /** Newest change seen in the folder's top level or its Git index; null when unreadable. */
  lastModified: z.string().nullable(),
  preview: WorkspaceCleanupPreviewSchema.optional(),
  blockers: z.array(z.string()), bytes: z.number().nonnegative().nullable(),
}).strict();
export type SubAgentWorktreeRow = z.infer<typeof SubAgentWorktreeRowSchema>;
export const SubAgentWorktreeRemoveArgsSchema = z.object({ repositoryPath: Id, path: Id }).strict();
export type SubAgentWorktreeRemoveArgs = z.infer<typeof SubAgentWorktreeRemoveArgsSchema>;
export const SubAgentWorktreeRemoveResultSchema = z.object({ ok: z.boolean(), path: Id, reason: z.string().nullable() }).strict();
export type SubAgentWorktreeRemoveResult = z.infer<typeof SubAgentWorktreeRemoveResultSchema>;
/** Worktree folders of sub-agents Activity sees unfinished; main adds them to host requests, never the renderer. */
export const RunningAgentWorktreesSchema = z.array(z.string().min(1).max(4096)).max(1000);
/** The disk report's id for a sub-agent worktree folder. */
export const subAgentWorktreeDiskId = (path: string) => `subAgentWorktree:${path}`;
export const WorkspaceCleanupListResultSchema = z.object({
  rows: z.array(WorkspaceCleanupRowSchema), policy: WorkspaceCleanupPolicySchema,
  recent: z.array(WorkspaceCleanupRecentSchema),
  subAgentWorktrees: z.array(SubAgentWorktreeRowSchema).optional(),
}).strict();
/** `refresh` measures again even when a measurement is younger than five minutes. */
export const WorkspaceDiskUsageArgsSchema = z.object({ refresh: z.boolean().optional() }).strict();
export const WorkspaceDiskUsageRowSchema = z.object({
  workspaceId: Id, name: z.string(), repositoryPath: Id, repositoryName: z.string(), archived: z.boolean(),
  /** A worktree a sub-agent left; `workspaceId` is then `subAgentWorktreeDiskId(path)`. */
  subAgentWorktree: z.literal(true).optional(),
  /** Null until the first measurement of this folder finishes. */
  measurement: WorkspaceDiskMeasurementSchema.nullable(),
}).strict();
export type WorkspaceDiskUsageRow = z.infer<typeof WorkspaceDiskUsageRowSchema>;
export const WorkspaceDiskUsageReportSchema = z.object({
  rows: z.array(WorkspaceDiskUsageRowSchema),
  /** True while folders are still being measured; read again to see them fill in. */
  measuring: z.boolean(),
}).strict();
export type WorkspaceDiskUsageReport = z.infer<typeof WorkspaceDiskUsageReportSchema>;
export const WorkspaceCleanupRunResultSchema =z.object({ results: z.array(WorkspaceCleanupResultSchema) }).strict();
/**
 * Tidy finished workspaces: one repository, no confirmation. The host decides
 * what is finished (`electron/host-service/workspace-tidy.ts`); the renderer
 * only counts the report.
 */
const TidyTarget = z.object({
  workspaceId: Id, path: Id, branch: Id,
  tip: WorkspaceCleanupActArgsSchema.shape.confirmedCheckout.unwrap().shape.tip.unwrap(),
}).strict();
export const WorkspaceTidyArgsSchema = z.object({
  repositoryPath: Id, dryRun: z.boolean().optional(), includeSelection: z.boolean().optional(), confirmed: TidyTarget.array().optional(),
  deleteBranch: z.boolean().optional(),
}).strict();
export type WorkspaceTidyArgs = z.infer<typeof WorkspaceTidyArgsSchema>;
/** What proved the work shipped: a pull request merged into the default branch, the changes in the default branch, or the branch's last own commit reached by it. */
export const WorkspaceTidyEvidenceSchema = z.enum(["pullRequest", "content", "ancestry"]);
export type WorkspaceTidyEvidence = z.infer<typeof WorkspaceTidyEvidenceSchema>;
/** Why a row was left, as the small fixed set the UI counts. */
export const WORKSPACE_TIDY_LEFT_REASONS = ["inUse", "needsYou", "uncommittedChanges", "notMerged", "noWorkOfItsOwn", "checkFailed"] as const;
export const WorkspaceTidyLeftReasonSchema = z.enum(WORKSPACE_TIDY_LEFT_REASONS);
export type WorkspaceTidyLeftReason = z.infer<typeof WorkspaceTidyLeftReasonSchema>;
/**
 * Tidy archives workspaces and deletes no branch: every entry of `archived` keeps its branch and
 * can be restored. A dry run returns the same report with nothing done: `archived` is then what would be.
 */
export const WorkspaceTidyReportSchema = z.object({
  repositoryPath: Id,
  archived: z.array(z.object({
    workspaceId: Id, name: z.string(), branch: z.string(), evidence: WorkspaceTidyEvidenceSchema,
    selection: TidyTarget.optional(), bytes: z.number().nonnegative().nullable().optional(),
    detail: z.string().nullable().optional(),
  }).strict()),
  /** `detail` holds the host's comma-separated blocker or failure codes when there are any. */
  left: z.array(z.object({ id: Id, name: z.string(), branch: z.string(), reason: WorkspaceTidyLeftReasonSchema, detail: z.string().nullable() }).strict()),
}).strict();
export type WorkspaceTidyReport = z.infer<typeof WorkspaceTidyReportSchema>;
export const WorkspaceAutomaticTidyArgsSchema = z.object({ repositoryPath: Id, enabled: z.boolean(), delayHours: TidyDelayHours.optional() }).strict();
export type WorkspaceAutomaticTidyArgs = z.infer<typeof WorkspaceAutomaticTidyArgsSchema>;
/** Registered repository paths, as the registry spells them, that tidy automatically. */
export const WorkspaceAutomaticTidyResultSchema = z.object({ repositories: z.array(Id) }).strict();
export type WorkspaceAutomaticTidyResult = z.infer<typeof WorkspaceAutomaticTidyResultSchema>;
export const WorkspaceCleanupChangedSchema = z.object({ workspaceId: Id, repositoryPath: Id, stage: z.enum(["preparing", "prepared", "preparationFailed"]).optional(), command: z.string().optional() }).strict();
export interface WorkspaceCleanupApi {
  onChanged(listener: (event: z.infer<typeof WorkspaceCleanupChangedSchema>) => void): () => void;
  list(args?: z.infer<typeof WorkspaceCleanupListArgsSchema>): Promise<z.infer<typeof WorkspaceCleanupListResultSchema>>;
  cancelList?(requestId: string): Promise<void>;
  listArchived(): Promise<WorkspaceCleanupRow[]>;
  /** A successful move is broadcast through onChanged before the call returns. */
  trashLeftover?(args: WorkspaceCleanupTrashArgs): Promise<z.infer<typeof WorkspaceCleanupTrashResultSchema>>;
  act(args: WorkspaceCleanupActArgs): Promise<WorkspaceCleanupResult>;
  /** Removes one listed sub-agent worktree after checking it again; never forced, the branch is kept. */
  removeSubAgentWorktree?(args: SubAgentWorktreeRemoveArgs): Promise<SubAgentWorktreeRemoveResult>;
  configure(policy: WorkspaceCleanupPolicy): Promise<WorkspaceCleanupPolicy>;
  runNow(): Promise<z.infer<typeof WorkspaceCleanupRunResultSchema>>;
  /** Archives one repository's finished workspaces, keeping their branches; every other workspace is left and reported. */
  tidy?(args: WorkspaceTidyArgs): Promise<WorkspaceTidyReport>;
  /** Reads which repositories tidy automatically; with a change, turns one on or off first. */
  automaticTidy?(change?: WorkspaceAutomaticTidyArgs): Promise<WorkspaceAutomaticTidyResult>;
  /** Disk used by each workspace folder and sub-agent worktree (not the project's own checkout), measured in the background. */
  diskUsage?(args?: z.infer<typeof WorkspaceDiskUsageArgsSchema>): Promise<WorkspaceDiskUsageReport>;
}
