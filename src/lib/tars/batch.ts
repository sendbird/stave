import { TARS_DEFAULT_PROFILE_ID, TarsProfileIdSchema, tarsProfileIdOf } from "./profile-id";
import { z } from "zod";

const Id = z.string().trim().min(1).max(4096);
export const TarsBatchScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }).strict(),
  z.object({ kind: z.literal("repository"), repositoryPath: Id }).strict(),
  z.object({ kind: z.literal("ids"), ids: z.array(Id).min(1).max(1000) }).strict(),
]);
export const TarsBulkControlActionSchema = z.object({ kind: z.literal("bulkControl"), operation: z.enum(["pause", "resume", "cancel"]), scope: TarsBatchScopeSchema }).strict();
export const TarsCleanupActionSchema = z.object({ kind: z.literal("cleanup"), scope: TarsBatchScopeSchema, deleteBranches: z.boolean().default(false), permanentlyDeleteArchived: z.boolean().default(false) }).strict();
export const TarsBatchActionSchema = z.discriminatedUnion("kind", [TarsBulkControlActionSchema, TarsCleanupActionSchema]);
export type TarsBatchAction = z.infer<typeof TarsBatchActionSchema>;
const Proposal = z.object({ messageId: Id, actionIndex: z.number().int().min(0).max(7) }).strict();
export const TarsBatchInputSchema = z.discriminatedUnion("operation", [
  // Absent profile scope means the default profile.
  z.object({ operation: z.literal("preview"), action: TarsBatchActionSchema, proposal: Proposal.optional(), profileId: TarsProfileIdSchema.optional() }).strict(),
  z.object({ operation: z.literal("confirm"), id: Id, profileId: TarsProfileIdSchema.optional() }).strict(),
  z.object({ operation: z.literal("restore"), id: Id, profileId: TarsProfileIdSchema.optional() }).strict(),
  z.object({ operation: z.literal("decline"), id: Id, profileId: TarsProfileIdSchema.optional() }).strict(),
]);
export type TarsBatchInput = z.infer<typeof TarsBatchInputSchema>;
export const TarsBatchItemSchema = z.object({
  responsibilityId: Id, revision: z.number().int().positive(), workspaceId: Id.nullable(), name: z.string(), repositoryPath: Id,
  bytes: z.number().nonnegative().nullable(), reason: z.string().nullable(),
  action: z.enum(["pause", "resume", "cancel", "archive", "delete"]),
  undoable: z.boolean().optional(),
  /** Restore brought the workspace back without its branch, so it opens read-only. */
  readOnly: z.boolean().optional(),
  status: z.enum(["included", "skipped", "applying", "applied", "restored"]),
}).strict();
/**
 * `interrupted`: the host stopped while executing (quit, crash, storage error);
 * Continue runs the frozen remaining items. `declined` is kept only for a
 * conversation proposal, so its card stays declined.
 */
export const TarsBatchRecordSchema = z.object({ id: Id, action: TarsBatchActionSchema, proposal: Proposal.optional(), profileId: TarsProfileIdSchema.optional(),
  state: z.enum(["proposed", "executing", "interrupted", "applied", "restored", "declined"]), items: z.array(TarsBatchItemSchema).max(1000),
  /** In scope but left out of the list: ended work for a bulk control, unfinished work for a cleanup. */
  omitted: z.number().int().nonnegative().optional(),
  /** Set on the record of an archive nobody confirmed: Tars archived the workspace after the work's pull request merged. */
  origin: z.literal("mergeArchive").optional(),
  createdAt: z.iso.datetime() }).strict();
export type TarsBatchRecord = z.infer<typeof TarsBatchRecordSchema>;
/** Legacy batches inherit their proposal's profile or the one profile their known items share. */
export function tarsBatchProfileId(
  record: { profileId?: string; items: readonly { responsibilityId: string }[] },
  responsibilityOf: (id: string) => { profileId?: string } | null | undefined,
  proposalProfileId?: string | null,
): string {
  const saved = record.profileId ?? proposalProfileId;
  if (saved) return saved;
  let owner: string | undefined;
  for (const { responsibilityId } of record.items) {
    const row = responsibilityOf(responsibilityId);
    if (!row) continue;
    const profileId = tarsProfileIdOf(row);
    if (owner && owner !== profileId) return TARS_DEFAULT_PROFILE_ID;
    owner = profileId;
  }
  return owner ?? TARS_DEFAULT_PROFILE_ID;
}

export const TarsBatchRecordsSchema = z.array(TarsBatchRecordSchema);
export const isTarsBatchAction = (action: { kind: string }): action is TarsBatchAction => action.kind === "bulkControl" || action.kind === "cleanup";
export function tarsBatchContains(scope: TarsBatchAction["scope"], row: { id: string; repositoryPath: string }) {
  return scope.kind === "all" || (scope.kind === "ids" ? scope.ids.includes(row.id) : scope.repositoryPath === row.repositoryPath);
}
