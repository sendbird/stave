import { ensurePersistenceReady } from "./state";
import { notifyTarsChanged } from "./tars-events";
import { createTarsProfileService, type TarsProfileService } from "./tars-profile-service";
import { tarsProfileIdOf, type TarsProfileScope } from "../../src/lib/tars/profile-id";

let instance: Promise<TarsProfileService> | null = null;

/** The one profile service of this process, over main's own connection; its writes reach every window as `profiles` changes. */
export function getTarsProfileService(): Promise<TarsProfileService> {
  if (!instance) instance = ensurePersistenceReady().then((store) => {
    store.tarsProfiles.onChange(notifyTarsChanged);
    return createTarsProfileService({ profiles: store.tarsProfiles, responsibilities: store.tars, conversations: store.tarsConversations,
      readRegistry: () => store.loadRepositoryRegistry() });
  }).catch((error: unknown) => {
    // A failed start must not stay cached: the next request tries again.
    instance = null;
    throw error;
  });
  return instance;
}

/**
 * A request that names both a profile and a work acts only when the work is
 * that profile's. A request without a profile (Bridge, a task's own run line)
 * acts on the work wherever it belongs.
 */
export async function assertTarsProfileWork(scope: TarsProfileScope, responsibilityId: string): Promise<void> {
  if (!scope.profileId) return;
  const row = (await ensurePersistenceReady()).tars.get(responsibilityId);
  if (row && tarsProfileIdOf(row) !== scope.profileId) throw new Error("This work belongs to another Tars profile.");
}
