import { AttachmentContextsSchema } from "../providers/attachment-context";
import { TarsSavedMarkdownListSchema } from "./saved-markdown";
import { TarsWorkTargetSchema } from "./selected-work";
import { z } from "zod";
import { TARS_MESSAGE_MAX_CHARS } from "./types";

/**
 * The most a saved draft holds. Above the send limit on purpose: a draft over
 * the limit is still the user's words and is kept while they shorten it. A
 * longer draft is held in memory only and never written.
 */
export const TARS_DRAFT_MAX_CHARS = TARS_MESSAGE_MAX_CHARS * 4;

/**
 * The message being written to Tars: its words, its per-message
 * working-changes choice and, after a send that did not come back, the request
 * ID that send used. An unchanged retry reuses that ID, so a send whose
 * acknowledgement was lost cannot become a second message; any edit clears it.
 * The host deletes the draft in the same transaction that saves the message
 * carrying its request ID.
 *
 * Only pinned Markdown files are part of the saved copy. Other attachments are byte snapshots of up
 * to several megabytes, kept with the draft in memory for this window only.
 * `requestHadAttachments` marks a request ID that was minted for a send that
 * also carried files, so a draft restored without them never reuses it for
 * what is now a different message.
 *
 * `intake` is a Task message imported into the draft (see below).
 */
const draftFields = {
  text: z.string().max(TARS_DRAFT_MAX_CHARS),
  includeWorkingChanges: z.boolean(),
  target: TarsWorkTargetSchema.optional(),
  requestId: z.string().trim().min(1).max(256).nullable(),
  requestHadAttachments: z.literal(true).optional(),
  savedMarkdown: TarsSavedMarkdownListSchema.optional(),
  pinnedFiles: AttachmentContextsSchema.optional(),
};
type DraftPins = { pinnedFiles?: z.infer<typeof AttachmentContextsSchema>; savedMarkdown?: z.infer<typeof TarsSavedMarkdownListSchema> };
const pinsNameSavedMarkdown = ({ pinnedFiles, savedMarkdown }: DraftPins) =>
  (pinnedFiles?.length ?? 0) === (savedMarkdown?.length ?? 0) &&
  (!pinnedFiles || pinnedFiles.every((part) => part.type === "file_context" &&
    savedMarkdown?.some((ref) => ref.name === part.filePath)));

/** The longest Task title or project name an import keeps; the source line never needs more. */
export const TARS_INTAKE_LABEL_MAX_CHARS = 500;

/** Where an imported Task message came from: context only. The work a follow-up is sent to is the draft's own selection, never this source. */
export const TarsIntakeSourceSchema = z.object({
  kind: z.literal("task"),
  taskId: z.string().min(1).max(256),
  taskTitle: z.string().max(TARS_INTAKE_LABEL_MAX_CHARS),
  workspaceId: z.string().max(256),
  project: z.string().max(TARS_INTAKE_LABEL_MAX_CHARS).nullable(),
}).strict();
export type TarsIntakeSource = z.infer<typeof TarsIntakeSourceSchema>;

/**
 * A Task message imported into the draft, saved with it so a restart keeps
 * the question the import raised. `targetAtImport` is the work the draft was
 * set to send to; `choice` is the user's answer when that work and the source
 * differ (`keep` it, or `choose` another); `before` is the draft from before
 * the import, saved like the draft itself, which cancelling puts back.
 */
export const TarsDraftIntakeSnapshotSchema = z.object({
  source: TarsIntakeSourceSchema,
  targetAtImport: TarsWorkTargetSchema.optional(),
  choice: z.enum(["keep", "choose"]).nullable(),
  before: z.object(draftFields).strict().refine(pinsNameSavedMarkdown),
}).strict();
export type TarsDraftIntakeSnapshot = z.infer<typeof TarsDraftIntakeSnapshotSchema>;

export const TarsComposerDraftSchema = z.object({ ...draftFields, intake: TarsDraftIntakeSnapshotSchema.optional() })
  .strict().refine(pinsNameSavedMarkdown);
export type TarsComposerDraft = z.infer<typeof TarsComposerDraftSchema>;

/** `null` deletes the saved draft. */
export const SaveTarsComposerDraftInputSchema = z.object({
  draft: TarsComposerDraftSchema.nullable(),
}).strict();
export type SaveTarsComposerDraftInput = z.infer<typeof SaveTarsComposerDraftInputSchema>;

/** Nothing worth saving: no words and no choice. A pending request ID alone is not a draft. */
export function isEmptyTarsComposerDraft(draft: Pick<TarsComposerDraft, "text" | "includeWorkingChanges" | "target" | "savedMarkdown">): boolean {
  return draft.text.length === 0 && !draft.includeWorkingChanges && !draft.target && !draft.savedMarkdown?.length;
}
