import { z } from "zod";
import { TarsAllowRulesSchema, TarsAutonomyLevelSchema, type TarsAllowRule, type TarsAutonomyLevel } from "./autonomy";
import { TARS_DEFAULT_PROFILE_ID, TARS_DEFAULT_PROFILE_NAME_MAX_CHARS, TarsProfileIdSchema, tarsProfileIdOf } from "./profile-id";

export { TARS_DEFAULT_PROFILE_ID, TarsProfileIdSchema, tarsProfileIdOf };

/**
 * A Tars profile: a named assistant with its own purpose, standing
 * instructions, repositories and limits. It adds no engine: its conversation
 * is the messages that carry its id and its portfolio the responsibilities
 * that do. Every profile's work keeps running whichever one is on screen.
 */
export const TARS_PROFILE_NAME_MAX_CHARS = 40;
export const TARS_PROFILE_PURPOSE_MAX_CHARS = 200;
/** As long as the global standing instructions (`UpdateTarsIdentityInputSchema`). */
export const TARS_PROFILE_INSTRUCTIONS_MAX_CHARS = 8_000;
export const TARS_PROFILE_SCOPE_MAX_REPOSITORIES = 50;
export const TARS_PROFILE_MAX_CONCURRENT_WORK = 8;
/** What a new profile starts with: one work at a time. */
export const TARS_PROFILE_DEFAULT_CONCURRENT_WORK = 1;
/** Active and archived together; archived ones keep their history, so they count. */
export const TARS_PROFILES_MAX = 50;

export const TARS_PROFILE_IPC = Object.freeze({
  list: "tars:profiles:list",
  create: "tars:profiles:create",
  update: "tars:profiles:update",
  archive: "tars:profiles:archive",
  restore: "tars:profiles:restore",
  reorder: "tars:profiles:reorder",
});

const NameSchema = z.string().trim().min(1).max(TARS_PROFILE_NAME_MAX_CHARS);
const DefaultNameSchema = z.string().trim().min(1).max(TARS_DEFAULT_PROFILE_NAME_MAX_CHARS);
const validProfileName = ({ id, name }: { id: string; name?: string }) =>
  id === TARS_DEFAULT_PROFILE_ID || name === undefined || name.length <= TARS_PROFILE_NAME_MAX_CHARS;
const nameLengthIssue = { path: ["name"] };
/** One line: a line break in a purpose is a space. */
const PurposeSchema = z.preprocess((value) => typeof value === "string" ? value.replace(/\s*[\r\n]+\s*/g, " ") : value,
  z.string().trim().max(TARS_PROFILE_PURPOSE_MAX_CHARS));
const InstructionsSchema = z.string().trim().max(TARS_PROFILE_INSTRUCTIONS_MAX_CHARS);
const RepositoryPathSchema = z.string().trim().min(1).max(4_096);

/** The same repository however its path was written: separators and a trailing slash do not matter. */
export function normalizeTarsRepositoryPath(repositoryPath: string): string {
  const normalized = repositoryPath.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized || "/";
}

/** Registered repository paths; empty means every repository. Each is listed once. */
const RepositoryScopeSchema = z.array(RepositoryPathSchema).max(TARS_PROFILE_SCOPE_MAX_REPOSITORIES)
  .transform((paths) => [...new Map(paths.map((entry) => [normalizeTarsRepositoryPath(entry), entry])).values()]);

/** The planner's provider and model for this profile, as the conversation settings name them. */
export const TarsProfileModelSchema = z.object({
  providerId: z.enum(["claude-code", "codex"]),
  model: z.string().trim().min(1).max(200),
}).strict();
export type TarsProfileModel = z.infer<typeof TarsProfileModelSchema>;

const ConcurrentWorkSchema = z.number().int().min(1).max(TARS_PROFILE_MAX_CONCURRENT_WORK);

/**
 * - `repositoryScope`: the registered repositories the profile works in; empty is every repository.
 * - `autonomy`, `model`: null inherits the global Tars setting.
 * - `maxConcurrentWork`: how many of the profile's works run at once. Null
 *   sets no limit of its own, so only the global limit applies; the default
 *   profile starts that way so nothing changes for work saved before profiles.
 * - `allowRules`: the standing permissions saved in this profile. The default
 *   profile's stay in the global settings, where they were saved before profiles.
 * - `position`: the order in the switcher, pinned profiles first.
 */
export const TarsProfileSchema = z.object({
  id: TarsProfileIdSchema,
  name: DefaultNameSchema,
  purpose: PurposeSchema,
  instructions: InstructionsSchema,
  repositoryScope: RepositoryScopeSchema,
  autonomy: TarsAutonomyLevelSchema.nullable(),
  model: TarsProfileModelSchema.nullable(),
  maxConcurrentWork: ConcurrentWorkSchema.nullable(),
  allowRules: TarsAllowRulesSchema.optional(),
  pinned: z.boolean(),
  position: z.number().int().min(0).max(1_000_000),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
}).strict().refine(validProfileName, nameLengthIssue);
export type TarsProfile = z.infer<typeof TarsProfileSchema>;

export const CreateTarsProfileInputSchema = z.object({
  /** The retry identity: the same request creates one profile. */
  requestId: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9._:-]+$/),
  name: NameSchema,
  purpose: PurposeSchema.default(""),
  instructions: InstructionsSchema.default(""),
  repositoryScope: RepositoryScopeSchema.default([]),
  autonomy: TarsAutonomyLevelSchema.nullable().default(null),
  model: TarsProfileModelSchema.nullable().default(null),
  maxConcurrentWork: ConcurrentWorkSchema.nullable().default(TARS_PROFILE_DEFAULT_CONCURRENT_WORK),
  pinned: z.boolean().default(false),
}).strict();
export type CreateTarsProfileInput = z.input<typeof CreateTarsProfileInputSchema>;

/** Only the fields named change. */
export const UpdateTarsProfileInputSchema = z.object({
  id: TarsProfileIdSchema,
  name: DefaultNameSchema.optional(),
  purpose: PurposeSchema.optional(),
  instructions: InstructionsSchema.optional(),
  repositoryScope: RepositoryScopeSchema.optional(),
  autonomy: TarsAutonomyLevelSchema.nullable().optional(),
  model: TarsProfileModelSchema.nullable().optional(),
  maxConcurrentWork: ConcurrentWorkSchema.nullable().optional(),
  allowRules: TarsAllowRulesSchema.optional(),
  pinned: z.boolean().optional(),
}).strict().refine(validProfileName, nameLengthIssue);
export type UpdateTarsProfileInput = z.input<typeof UpdateTarsProfileInputSchema>;

export const TarsProfileRefSchema = z.object({ id: TarsProfileIdSchema }).strict();
export type TarsProfileRef = z.infer<typeof TarsProfileRefSchema>;

/** Every active profile, in the order the switcher shows them. */
export const ReorderTarsProfilesInputSchema = z.object({
  ids: z.array(TarsProfileIdSchema).min(1).max(TARS_PROFILES_MAX)
    // i18n-ignore: schema diagnostic, not user-facing copy
    .refine((ids) => new Set(ids).size === ids.length, "Each profile is listed once."),
}).strict();
export type ReorderTarsProfilesInput = z.infer<typeof ReorderTarsProfilesInputSchema>;

export const ListTarsProfilesInputSchema = z.object({ includeArchived: z.boolean().default(false) }).strict();
export type ListTarsProfilesInput = z.input<typeof ListTarsProfilesInputSchema>;

/** Why a profile request was refused, for the interface to translate. */
export const TarsProfileRefusalSchema = z.enum(["nameTaken", "notFound", "defaultProfile", "unfinishedWork", "archived", "tooMany", "unknownRepository"]);
export type TarsProfileRefusal = z.infer<typeof TarsProfileRefusalSchema>;

/** What keeps a profile from being archived: work that has not ended, and messages Tars has not finished answering. */
export const TarsProfileUnfinishedSchema = z.object({
  work: z.array(z.object({ responsibilityId: z.string().min(1).max(256), title: z.string().max(120), state: z.string().max(40) }).strict()).max(200),
  omittedWork: z.number().int().min(0),
  messages: z.number().int().min(0),
}).strict();
export type TarsProfileUnfinished = z.infer<typeof TarsProfileUnfinishedSchema>;

/** The saved profile, or why nothing changed. `unfinished` lists what keeps an archive from happening. */
export const TarsProfileResultSchema = z.object({
  profile: TarsProfileSchema.nullable(),
  refusal: TarsProfileRefusalSchema.nullable(),
  unfinished: TarsProfileUnfinishedSchema.optional(),
}).strict();
export type TarsProfileResult = z.infer<typeof TarsProfileResultSchema>;

export const TarsProfileListSchema = z.array(TarsProfileSchema).max(TARS_PROFILES_MAX);
export type TarsProfileList = z.infer<typeof TarsProfileListSchema>;

/** Thrown by the store; the caller answers with the code instead of an error. */
export class TarsProfileRejection extends Error {
  constructor(readonly refusal: TarsProfileRefusal, message: string) {
    super(message);
    this.name = "TarsProfileRejection";
  }
}

/** Names compare without case or surrounding space, so "Docs" and "docs " are one name. */
export function tarsProfileNameKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/** The switcher's order: pinned first, then the saved position, then age. */
export function sortTarsProfiles<T extends Pick<TarsProfile, "pinned" | "position" | "createdAt" | "id">>(profiles: readonly T[]): T[] {
  return [...profiles].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.position - b.position
    || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Whether the profile works in this repository: an empty scope is every repository. */
export function tarsProfileCoversRepository(profile: Pick<TarsProfile, "repositoryScope"> | null | undefined, repositoryPath: string | null | undefined): boolean {
  if (!profile || profile.repositoryScope.length === 0) return true;
  if (!repositoryPath) return false;
  const target = normalizeTarsRepositoryPath(repositoryPath);
  return profile.repositoryScope.some((entry) => normalizeTarsRepositoryPath(entry) === target);
}

/**
 * The other active profiles whose scope names this repository, most specific
 * first: the ones that list it, then the ones that work everywhere.
 */
export function tarsProfilesCovering(profiles: readonly TarsProfile[], repositoryPath: string, except?: string): TarsProfile[] {
  const candidates = sortTarsProfiles(profiles.filter((profile) => !profile.archivedAt && profile.id !== except && tarsProfileCoversRepository(profile, repositoryPath)));
  return [...candidates.filter((profile) => profile.repositoryScope.length > 0), ...candidates.filter((profile) => profile.repositoryScope.length === 0)];
}

/**
 * The refusal the host saves and Tars reads when a delegation names a
 * repository outside its profile: it says so and names the profiles that work there.
 */
export function describeTarsScopeRefusal(profile: Pick<TarsProfile, "name">, repositoryName: string, covering: readonly Pick<TarsProfile, "name">[]): string {
  const names = covering.slice(0, 5).map((entry) => `"${entry.name}"`).join(", ");
  // i18n-ignore: persisted diagnostic and model-facing text; the interface translates the coded reason
  const others = names ? `Profiles whose scope includes it: ${names}.` : "No other profile's scope includes it.";
  // i18n-ignore: persisted diagnostic and model-facing text; the interface translates the coded reason
  return `The repository ${repositoryName} is outside the scope of the profile "${profile.name}". ${others} It starts here only when the user asks for that in their own message and confirms it.`;
}

/** The settings a profile changes; everything else is the global Tars setting. */
export interface TarsProfileSettingsBase {
  providerId: "claude-code" | "codex";
  model: string;
  autonomy?: TarsAutonomyLevel;
  allowRules?: TarsAllowRule[];
}

/**
 * The settings in force for one profile: its own autonomy and reasoning model
 * where it set them, and its own standing permissions. The default profile's
 * permissions are the global ones; another profile never inherits them, so a
 * rule saved in one profile never allows an act in another.
 */
export function tarsProfileSettings<T extends TarsProfileSettingsBase>(settings: T, profile: TarsProfile | null | undefined): T {
  if (!profile) return settings;
  const next: T = { ...settings };
  if (profile.autonomy) next.autonomy = profile.autonomy;
  if (profile.model) { next.providerId = profile.model.providerId; next.model = profile.model.model; }
  if (profile.id !== TARS_DEFAULT_PROFILE_ID) {
    if (profile.allowRules?.length) next.allowRules = profile.allowRules; else delete next.allowRules;
  }
  return next;
}

/**
 * What the planner is told about the profile it answers for, and about the
 * other profiles only what it needs to send the user to the right one.
 */
export function describeTarsProfileForPlanner(profile: TarsProfile, others: readonly TarsProfile[]) {
  const scope = (entry: TarsProfile) => entry.repositoryScope.length ? entry.repositoryScope.map((value) => value.slice(0, 300)) : "all repositories";
  return {
    id: profile.id, name: profile.name, purpose: profile.purpose, instructions: profile.instructions,
    repositoryScope: scope(profile),
    otherProfiles: sortTarsProfiles(others.filter((entry) => entry.id !== profile.id && !entry.archivedAt)).slice(0, 12)
      .map((entry) => ({ name: entry.name, purpose: entry.purpose.slice(0, 200), repositoryScope: scope(entry) })),
  };
}
export type TarsPlannerProfile = ReturnType<typeof describeTarsProfileForPlanner>;

/**
 * The profile block of one planner turn, or nothing: the one default profile
 * without a purpose, instructions or scope says nothing the global Tars does not.
 */
export function tarsPlannerProfileOf(profile: TarsProfile, profiles: readonly TarsProfile[]): TarsPlannerProfile | undefined {
  const described = profile.id !== TARS_DEFAULT_PROFILE_ID || profile.purpose || profile.instructions || profile.repositoryScope.length
    || profiles.some((entry) => entry.id !== profile.id && !entry.archivedAt);
  return described ? describeTarsProfileForPlanner(profile, profiles) : undefined;
}
