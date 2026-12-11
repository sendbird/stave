import {
  CreateTarsProfileInputSchema, ListTarsProfilesInputSchema, ReorderTarsProfilesInputSchema, TARS_DEFAULT_PROFILE_ID, TarsProfileRefSchema, TarsProfileRejection,
  UpdateTarsProfileInputSchema, normalizeTarsRepositoryPath, tarsProfileIdOf,
  type TarsProfile, type TarsProfileResult, type TarsProfileUnfinished,
} from "../../src/lib/tars/profiles";
import { isTarsResponsibilityTerminal } from "../../src/lib/tars/attention";
import { isTarsPublicationUnfinished } from "../../src/lib/tars/publication";
import type { TarsResponsibility } from "../../src/lib/tars/types";
import type { TarsConversationStore } from "../persistence/tars-conversation-store";
import type { TarsProfileStore } from "../persistence/tars-profile-store";
import type { TarsStore } from "../persistence/tars-store";

const UNFINISHED_LISTED = 20;

/**
 * Whether Tars may still act for this work by itself: it has not ended, its
 * publication is between steps, or its open pull request is still watched
 * (a failed check or a review there starts a follow-up).
 */
export function isTarsWorkUnfinished(row: Pick<TarsResponsibility, "state" | "publication">): boolean {
  return !isTarsResponsibilityTerminal(row) || isTarsPublicationUnfinished(row.publication)
    || (row.publication?.state === "opened" && Boolean(row.publication.watch) && !row.publication.watch?.stopped);
}

export interface TarsProfileServicePorts {
  profiles: TarsProfileStore;
  responsibilities: Pick<TarsStore, "snapshot" | "updateIdentity">;
  conversations: Pick<TarsConversationStore, "countOutstanding">;
  /** The registered repositories, read on every call: a scope names only these. */
  readRegistry: () => ReadonlyArray<{ repositoryPath: string }>;
  now?: () => string;
}

/**
 * Creates and changes profiles. Every request is the user's own (a click in
 * the profile dialog or the manage list): nothing here is reachable from a
 * planner action, so Tars never creates, changes or archives a profile.
 */
export function createTarsProfileService(ports: TarsProfileServicePorts) {
  const now = ports.now ?? (() => new Date().toISOString());

  /** A refusal the interface explains comes back as its code; anything else is an error. */
  function answer(work: () => Omit<TarsProfileResult, "refusal">): TarsProfileResult {
    try { return { ...work(), refusal: null }; }
    catch (error) {
      if (error instanceof TarsProfileRejection) return { profile: null, refusal: error.refusal };
      throw error;
    }
  }

  /** A scope lists registered repositories only, saved as the registry writes their paths. */
  function registeredScope(scope: readonly string[] | undefined): string[] | undefined {
    if (scope === undefined) return undefined;
    const registered = new Map(ports.readRegistry().map((entry) => [normalizeTarsRepositoryPath(entry.repositoryPath), entry.repositoryPath]));
    return scope.map((entry) => {
      const known = registered.get(normalizeTarsRepositoryPath(entry));
      if (!known) throw new TarsProfileRejection("unknownRepository", "A profile's scope lists registered repositories only.");
      return known;
    });
  }

  function unfinished(profile: TarsProfile): TarsProfileUnfinished | null {
    const work = ports.responsibilities.snapshot().responsibilities.filter((row) => tarsProfileIdOf(row) === profile.id && isTarsWorkUnfinished(row));
    const messages = ports.conversations.countOutstanding(profile.id);
    if (!work.length && !messages) return null;
    return { work: work.slice(0, UNFINISHED_LISTED).map((row) => ({ responsibilityId: row.id, title: row.title, state: row.state })),
      omittedWork: Math.max(0, work.length - UNFINISHED_LISTED), messages };
  }

  return {
    list(raw: unknown): TarsProfile[] {
      return ports.profiles.list(ListTarsProfilesInputSchema.parse(raw ?? {}));
    },
    create(raw: unknown): TarsProfileResult {
      const input = CreateTarsProfileInputSchema.parse(raw);
      return answer(() => ({ profile: ports.profiles.create({ ...input, repositoryScope: registeredScope(input.repositoryScope) }, now()) }));
    },
    update(raw: unknown): TarsProfileResult {
      const input = UpdateTarsProfileInputSchema.parse(raw);
      return answer(() => {
        const scope = registeredScope(input.repositoryScope);
        const profile = ports.profiles.update({ ...input, ...(scope ? { repositoryScope: scope } : {}) }, now());
        // The default profile's name is the name Tars has everywhere else.
        if (profile.id === TARS_DEFAULT_PROFILE_ID) {
          const identity = ports.responsibilities.snapshot().identity;
          if (identity.name !== profile.name) ports.responsibilities.updateIdentity({ name: profile.name, instructions: identity.instructions }, now());
        }
        return { profile };
      });
    },
    /** Hides the profile and keeps its history. Refused, with what is unfinished, while Tars may still act for its work. */
    archive(raw: unknown): TarsProfileResult {
      const { id } = TarsProfileRefSchema.parse(raw);
      try {
        const result = ports.profiles.archive(id, now(), unfinished);
        return result.unfinished ? { profile: result.profile, refusal: "unfinishedWork", unfinished: result.unfinished } : { profile: result.profile, refusal: null };
      } catch (error) {
        if (error instanceof TarsProfileRejection) return { profile: null, refusal: error.refusal };
        throw error;
      }
    },
    restore(raw: unknown): TarsProfileResult {
      const { id } = TarsProfileRefSchema.parse(raw);
      return answer(() => ({ profile: ports.profiles.restore(id, now()) }));
    },
    reorder(raw: unknown): TarsProfile[] {
      return ports.profiles.reorder(ReorderTarsProfilesInputSchema.parse(raw), now());
    },
  };
}
export type TarsProfileService = ReturnType<typeof createTarsProfileService>;
