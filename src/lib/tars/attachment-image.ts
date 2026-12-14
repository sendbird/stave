import { z } from "zod";
import { AttachmentContextSchema, type AttachmentContext } from "../providers/attachment-context";
import { TARS_MESSAGE_ATTACHMENTS_MAX } from "./types";

/**
 * One attachment of a saved message, named by the
 * message and the attachment's position among its attachments. A conversation
 * carries attachment summaries only, so each preview reads its own image on
 * demand instead of every payload riding on every conversation read.
 */
export const TarsAttachmentInputSchema = z.object({
  messageId: z.string().trim().min(1).max(256),
  index: z.number().int().min(0).max(TARS_MESSAGE_ATTACHMENTS_MAX - 1),
}).strict();
export type TarsAttachmentInput = z.infer<typeof TarsAttachmentInputSchema>;

export type TarsAttachmentImage = Extract<AttachmentContext, { type: "image_context" }>;

/**
 * The saved image itself, or null when the message is gone or holds no image
 * at that position. A file attachment's content is never read back this way:
 * the file preview has its own channel and response validation.
 */
export const TarsAttachmentImageSchema = AttachmentContextSchema.nullable()
  .refine((part) => part === null || part.type === "image_context", "Only an image attachment is read back.") as z.ZodType<TarsAttachmentImage | null>;

export type TarsAttachmentFile = Extract<AttachmentContext, { type: "file_context" }>;
export const TarsAttachmentFileSchema = AttachmentContextSchema.nullable()
  .refine((part) => part === null || part.type === "file_context", "Expected a saved file.") as z.ZodType<TarsAttachmentFile | null>;
