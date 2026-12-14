import { useMemo } from "react";
import { create } from "zustand";
import { TARS_DEFAULT_PROFILE_ID, tarsProfileIdOf } from "@/lib/tars/profile-id";
import { resolveActiveTarsProfile, scopedTarsBridge } from "@/lib/tars/profile-view";
import type { TarsProfile } from "@/lib/tars/profiles";
import type { TarsBridgeApi } from "@/lib/tars/types";
import { useTarsSnapshotStore } from "./tars-snapshot-store";

const ACTIVE_KEY = "stave:tars:active-profile";
const DISMISSED_KEY = "stave:tars:profile-suggestions-dismissed";
/** More than anyone dismisses; the oldest are dropped first. */
const DISMISSED_MAX = 200;

function readDismissed(): string[] {
  try {
    const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === "string").slice(-DISMISSED_MAX) : [];
  } catch { return []; }
}

function readSavedActive(): string {
  try { return globalThis.localStorage?.getItem(ACTIVE_KEY) || TARS_DEFAULT_PROFILE_ID; }
  catch { return TARS_DEFAULT_PROFILE_ID; }
}

/**
 * The profiles as last read (active first, then archived) and the one the
 * Tars panel shows. `profiles` is null before the first read and on a bridge
 * without profiles; the panel then shows the one Tars as before.
 * `dismissedSuggestions` are the profile suggestions the user put away.
 */
export const useTarsProfilesStore = create<{ profiles: TarsProfile[] | null; activeId: string; dismissedSuggestions: string[] }>(() => ({
  profiles: null, activeId: readSavedActive(), dismissedSuggestions: readDismissed() }));

/**
 * Puts a profile suggestion away for good on this device: it was dismissed,
 * or the profile it suggested was created.
 */
export function dismissTarsProfileSuggestion(id: string) {
  const current = useTarsProfilesStore.getState().dismissedSuggestions;
  if (current.includes(id)) return;
  const next = [...current, id].slice(-DISMISSED_MAX);
  useTarsProfilesStore.setState({ dismissedSuggestions: next });
  try { globalThis.localStorage?.setItem(DISMISSED_KEY, JSON.stringify(next)); } catch { /* Remembered for this window only. */ }
}

/** Shows this profile in the Tars panel and remembers the choice on this device. */
export function setActiveTarsProfile(id: string) {
  if (useTarsProfilesStore.getState().activeId === id) return;
  useTarsProfilesStore.setState({ activeId: id });
  try { globalThis.localStorage?.setItem(ACTIVE_KEY, id); } catch { /* The choice then lasts for this window only. */ }
}

/** Publishes a read or a command's list; a later read never brings back an older list. */
let tickets = 0;
let published = 0;
export function publishTarsProfiles(profiles: TarsProfile[]) {
  published = ++tickets;
  useTarsProfilesStore.setState({ profiles });
}

export async function refreshTarsProfiles(bridge: TarsBridgeApi | undefined): Promise<void> {
  if (!bridge?.profiles) return;
  const ticket = ++tickets;
  const profiles = await bridge.profiles.list({ includeArchived: true });
  if (ticket > published) { published = ticket; useTarsProfilesStore.setState({ profiles }); }
}

/** Reads once now and again on every `profiles` change. Returns the unsubscribe. */
export function subscribeTarsProfiles(bridge: TarsBridgeApi): () => void {
  if (!bridge.profiles) return () => {};
  const read = () => { void refreshTarsProfiles(bridge).catch(() => undefined); };
  const unsubscribe = bridge.onChanged?.((event) => { if (event.scope === "profiles") read(); });
  read();
  return () => { unsubscribe?.(); };
}

/** The profile the panel shows now; null while there are no profiles to choose from. */
export function useActiveTarsProfile(): TarsProfile | null {
  const profiles = useTarsProfilesStore((state) => state.profiles);
  const activeId = useTarsProfilesStore((state) => state.activeId);
  return useMemo(() => resolveActiveTarsProfile(profiles, activeId), [activeId, profiles]);
}

/**
 * The bridge as the profile on screen uses it, and that profile: for a caller
 * outside the panel that fills its draft before opening it.
 */
export function shownTarsProfileBridge(bridge: TarsBridgeApi | undefined): { bridge: TarsBridgeApi | undefined; profileId: string } {
  const { profiles, activeId } = useTarsProfilesStore.getState();
  const active = resolveActiveTarsProfile(profiles, activeId);
  return bridge && active ? { bridge: scopedTarsBridge(bridge, active.id), profileId: active.id } : { bridge, profileId: TARS_DEFAULT_PROFILE_ID };
}

/**
 * The window's Tars bridge as the profile on screen uses it. Parts of the
 * panel that reach the bridge themselves read it here, so what they load and
 * save is that profile's; without profiles it is the bridge as it is.
 */
export function shownTarsBridge(): TarsBridgeApi | undefined {
  return typeof window === "undefined" ? undefined : shownTarsProfileBridge(window.api?.tars).bridge;
}

/** `shownTarsBridge` for a component: it follows the profile on screen. */
export function useShownTarsBridge(): TarsBridgeApi | undefined {
  const active = useActiveTarsProfile();
  const bridge = typeof window === "undefined" ? undefined : window.api?.tars;
  return useMemo(() => bridge && active ? scopedTarsBridge(bridge, active.id) : bridge, [active, bridge]);
}

/**
 * Shows the profile a work belongs to, for a notification or a Bridge row that
 * opens it. `known` is the profile the caller already has for it (a
 * notification carries one), used when the work is not in the last snapshot;
 * with neither, the panel stays where it is.
 */
export function showTarsProfileOfWork(responsibilityId: string, known?: string) {
  const { profiles } = useTarsProfilesStore.getState();
  const row = useTarsSnapshotStore.getState().snapshot?.responsibilities.find((item) => item.id === responsibilityId);
  const profileId = row ? tarsProfileIdOf(row) : known;
  if (!profiles || !profileId) return;
  if (profiles.some((profile) => profile.id === profileId && !profile.archivedAt)) setActiveTarsProfile(profileId);
}
