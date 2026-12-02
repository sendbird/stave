import { z } from "zod";

export const MAX_PREVIOUS_PROVIDER_SESSIONS = 8;
export const MAX_RESUME_HISTORY_PREFIX_MESSAGES = 72;

export const ProviderHistoryIdSchema = z.string().min(1).max(200);

export const ProviderSessionHistoryCursorsSchema = z
  .record(ProviderHistoryIdSchema, ProviderHistoryIdSchema)
  .refine((cursors) => Object.keys(cursors).length <= MAX_PREVIOUS_PROVIDER_SESSIONS);

export const CanonicalConversationResumeSchema = z
  .object({
    nativeSessionId: z.string().max(200).optional(),
    syncedThroughMessageId: z.string().max(200).optional(),
    syncedThroughMessageIdBySession: ProviderSessionHistoryCursorsSchema.optional(),
    historyPrefixLength: z.number().int().min(0).max(MAX_RESUME_HISTORY_PREFIX_MESSAGES).optional(),
    historyCappedCursorIds: z.array(ProviderHistoryIdSchema).max(1).optional(),
  })
  .strict();
