import { z } from "zod";

export const TARS_DEFAULT_PROFILE_NAME_MAX_CHARS = 80;

/**
 * The profile every row belongs to when it names none: work, messages and
 * clears saved before profiles existed, and anything a caller sends without a
 * profile. It always exists and is never archived.
 */
export const TARS_DEFAULT_PROFILE_ID = "default";

export const TarsProfileIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,80}$/);

/** The profile a saved row or a request belongs to: the one it names, else the default profile. */
export function tarsProfileIdOf(value: { profileId?: string | null } | null | undefined): string {
  return value?.profileId || TARS_DEFAULT_PROFILE_ID;
}

/**
 * The profile a Tars request acts on, sent beside the request's own input so
 * no saved or hashed input changes shape. Absent: the default profile for
 * requests that read or write a conversation, and no profile check for
 * requests that name work by id.
 */
export const TarsProfileScopeSchema = z.object({ profileId: TarsProfileIdSchema.optional() }).strict();
export type TarsProfileScope = z.infer<typeof TarsProfileScopeSchema>;

/** Reads the optional scope argument of a Tars request; anything but a scope object or nothing is refused. */
export function parseTarsProfileScope(raw: unknown): TarsProfileScope {
  return raw === undefined || raw === null ? {} : TarsProfileScopeSchema.parse(raw);
}
