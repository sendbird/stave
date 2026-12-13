import { tarsBatchProfileId } from "./batch";
import { isTarsWorkRunning } from "./live-progress";
import { countTarsWorkNeedingUser } from "./next-step";
import { TARS_DEFAULT_PROFILE_ID, tarsProfileIdOf } from "./profile-id";
import type { TarsProfile } from "./profiles";
import type { TarsBridgeApi, TarsResponsibility, TarsSnapshot } from "./types";

type AttentionRows = Parameters<typeof countTarsWorkNeedingUser>[0];

/**
 * The profile the panel shows: the chosen one while it is active, else the
 * default profile. Null before the profiles were read or on a bridge without
 * them, where the panel shows the one Tars as before.
 */
export function resolveActiveTarsProfile(profiles: readonly TarsProfile[] | null, activeId: string): TarsProfile | null {
  if (!profiles) return null;
  const active = profiles.filter((profile) => !profile.archivedAt);
  return active.find((profile) => profile.id === activeId) ?? active.find((profile) => profile.id === TARS_DEFAULT_PROFILE_ID) ?? active[0] ?? null;
}

/** One profile's part of the shared snapshot: its work, and the decisions and follow-ups of that work. */
export function tarsSnapshotForProfile(snapshot: TarsSnapshot, profileId: string): TarsSnapshot {
  const responsibilities = snapshot.responsibilities.filter((row) => tarsProfileIdOf(row) === profileId);
  if (responsibilities.length === snapshot.responsibilities.length) return snapshot;
  const owned = new Set(responsibilities.map((row) => row.id));
  return { ...snapshot, responsibilities,
    pendingDecisions: (snapshot.pendingDecisions ?? []).filter((decision) => owned.has(decision.responsibilityId)),
    followUps: (snapshot.followUps ?? []).filter((entry) => owned.has(entry.responsibilityId)) };
}

/**
 * Whether a batch confirmed from the tray shows in this profile's
 * conversation: its work is the profile's. A record none of whose work is
 * known any more shows in the default profile, where it was before profiles.
 */
export function tarsBatchBelongsToProfile(record: { profileId?: string; items: readonly { responsibilityId: string }[] }, responsibilities: readonly Pick<TarsResponsibility, "id" | "profileId">[], profileId: string): boolean {
  return tarsBatchProfileId(record, (id) => responsibilities.find((row) => row.id === id)) === profileId;
}

export interface TarsProfileCounts {
  /** Work of the profile that actually runs now. */
  running: number;
  /** Work of the profile that needs the user, as its tray's Needs you lane counts it. */
  needsYou: number;
}

/**
 * What runs and what needs the user in each profile, counted by the rules the
 * sidebar's Tars entry uses, so the profiles' numbers add up to that entry's.
 */
export function countTarsProfiles(profiles: readonly Pick<TarsProfile, "id">[], responsibilities: readonly TarsResponsibility[], attention: AttentionRows): Map<string, TarsProfileCounts> {
  const counts = new Map<string, TarsProfileCounts>();
  for (const profile of profiles) {
    const own = responsibilities.filter((row) => tarsProfileIdOf(row) === profile.id);
    counts.set(profile.id, { running: own.filter(isTarsWorkRunning).length, needsYou: own.length ? countTarsWorkNeedingUser(attention, own) : 0 });
  }
  return counts;
}

/**
 * The bridge as one profile uses it: every call that takes a profile carries
 * this one, so the conversation, draft, seen state and controls are that
 * profile's. `get`, settings, identity and usage stay shared.
 */
export function scopeTarsBridge(bridge: TarsBridgeApi, profileId: string): TarsBridgeApi {
  const scope = { profileId };
  return {
    ...bridge,
    create: (input) => bridge.create(input, scope),
    act: (input) => bridge.act(input, scope),
    ...(bridge.sendMessage ? { sendMessage: (input) => bridge.sendMessage!(input, scope) } : {}),
    ...(bridge.getConversation ? { getConversation: (input) => bridge.getConversation!(input, scope) } : {}),
    ...(bridge.cancelMessage ? { cancelMessage: (input) => bridge.cancelMessage!(input, scope) } : {}),
    ...(bridge.answer ? { answer: (input) => bridge.answer!(input, scope) } : {}),
    ...(bridge.dismissDecision ? { dismissDecision: (input) => bridge.dismissDecision!(input, scope) } : {}),
    ...(bridge.publish ? { publish: (input) => bridge.publish!(input, scope) } : {}),
    ...(bridge.previewPublish ? { previewPublish: (input) => bridge.previewPublish!(input, scope) } : {}),
    ...(bridge.undoAction ? { undoAction: (input) => bridge.undoAction!(input, scope) } : {}),
    ...(bridge.reprioritize ? { reprioritize: (input) => bridge.reprioritize!(input, scope) } : {}),
    ...(bridge.getBrief ? { getBrief: (input) => bridge.getBrief!(input, scope) } : {}),
    ...(bridge.getAttachmentImage ? { getAttachmentImage: (input) => bridge.getAttachmentImage!(input, scope) } : {}),
    ...(bridge.getAttachmentFile ? { getAttachmentFile: (input) => bridge.getAttachmentFile!(input, scope) } : {}),
    ...(bridge.getDraft ? { getDraft: () => bridge.getDraft!(scope) } : {}),
    ...(bridge.saveDraft ? { saveDraft: (input) => bridge.saveDraft!(input, scope) } : {}),
    ...(bridge.batch ? { batch: (input) => bridge.batch!(input, scope) } : {}),
    ...(bridge.clear ? { clear: (input) => bridge.clear!(input, scope) } : {}),
    ...(bridge.undoClear ? { undoClear: (input) => bridge.undoClear!(input, scope) } : {}),
    ...(bridge.getAway ? { getAway: () => bridge.getAway!(scope) } : {}),
    ...(bridge.saveAway ? { saveAway: (input) => bridge.saveAway!(input, scope) } : {}),
  };
}

const scoped = new WeakMap<TarsBridgeApi, Map<string, TarsBridgeApi>>();

/** `scopeTarsBridge`, as one object per bridge and profile, so an effect that depends on it runs once per profile. */
export function scopedTarsBridge(bridge: TarsBridgeApi, profileId: string): TarsBridgeApi {
  let byProfile = scoped.get(bridge);
  if (!byProfile) scoped.set(bridge, byProfile = new Map());
  let own = byProfile.get(profileId);
  if (!own) byProfile.set(profileId, own = scopeTarsBridge(bridge, profileId));
  return own;
}
