import { z } from "zod";

export const CanonicalConversationResumeSchema = z
  .object({
    nativeSessionId: z.string().max(200).optional(),
    syncedThroughMessageId: z.string().max(200).optional(),
    historyPrefixLength: z.number().int().min(0).max(500).optional(),
  })
  .strict();
