import { useEffect, useMemo, useRef } from "react";
import { suggestTarsProfiles } from "@/lib/tars/profile-suggestions";
import { TarsProfileSuggestions } from "./TarsProfileSuggestions";
import { create } from "zustand";
import { ChevronDown, Pencil, Plus, Settings2 } from "lucide-react";
import { useTranslation } from "@/i18n";
import { DropdownMenu } from "@/components/aui/components/DropdownMenu";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import { CountBadge } from "@/components/system/CountBadge";
import { tarsProfileCreateInput, tarsProfileUpdateInput, type TarsProfileDraft } from "@/lib/tars/profile-form";
import { countTarsProfiles, type TarsProfileCounts } from "@/lib/tars/profile-view";
import type { TarsAutonomyLevel } from "@/lib/tars/autonomy";
import type { TarsProfile, TarsProfileResult } from "@/lib/tars/profiles";
import type { TarsBridgeApi } from "@/lib/tars/types";
import { useAppStore } from "@/store/app.store";
import { useBridgeAttentionStore } from "@/store/bridge-attention-store";
import { dismissTarsProfileSuggestion, publishTarsProfiles, refreshTarsProfiles, setActiveTarsProfile, useTarsProfilesStore } from "@/store/tars-profiles-store";
import { useTarsResponsibilities } from "@/store/tars-snapshot-store";
import { TarsProfileDialog, type TarsProfileRepository, type TarsProfileSaveFailure } from "./TarsProfileDialog";
import { TarsProfileManager, type TarsProfileManagerActions } from "./TarsProfileManager";
import { describeTarsNavStatus } from "./TarsNavStatus";
import { tarsProfileStyles as styles } from "./tars-profiles.styles";

/** Set when the menu switched profiles: the panel mounts anew, and focus must not be left on a button that is gone. */
let refocusSwitcher = false;

const NO_COUNTS: TarsProfileCounts = { running: 0, needsYou: 0 };

/**
 * The menu behind the Tars header's title: every active profile with what
 * runs and what needs the user in it, then New profile, Edit this profile and
 * Manage profiles. The title's button names the profile on screen and counts
 * what needs the user in the others, so nothing waits unseen.
 */
export function TarsProfileMenu({ profiles, active, counts, onSelect, onNew, onEdit, onManage }: {
  /** The active profiles, in the switcher's order. */
  profiles: readonly TarsProfile[];
  active: TarsProfile;
  counts: ReadonlyMap<string, TarsProfileCounts>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onEdit: () => void;
  onManage: () => void;
}) {
  const { t } = useTranslation(["shell"]);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!refocusSwitcher) return;
    refocusSwitcher = false;
    // The new panel's composer normally takes focus, as when Tars opens; where nothing did, the switcher keeps it.
    const frame = requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) trigger.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const elsewhere = profiles.reduce((sum, profile) => sum + (profile.id === active.id ? 0 : counts.get(profile.id)?.needsYou ?? 0), 0);
  const status = elsewhere > 0 ? t("shell:tars.tray.indicator.needsYou", { count: elsewhere }) : null;
  const label = status ? t("shell:tars.profiles.switcher.labelWithStatus", { name: active.name, status }) : t("shell:tars.profiles.switcher.label", { name: active.name });
  return <DropdownMenu placement="bottom-start"
    trigger={<>
      {/* i18n-ignore: the profile's own name */}
      <span className={sx(styles.triggerName)}>{active.name}</span>
      <span className={sx(styles.triggerEnd)}>{elsewhere > 0 ? <span data-tars-profile-elsewhere={elsewhere}><CountBadge count={elsewhere} tone="warning" /></span> : null}<ChevronDown aria-hidden /></span>
    </>}
    triggerProps={{ ref: trigger, render: (props) => <Button {...props} variant="ghost" size="sm" xstyle={styles.trigger} aria-label={label} title={active.name}
      data-tars-profile-switcher={active.id} /> }}
    groups={[
      { label: t("shell:tars.profiles.switcher.group"), items: profiles.map((profile) => {
        const text = describeTarsNavStatus(counts.get(profile.id) ?? NO_COUNTS);
        return { selected: profile.id === active.id, onSelect: () => { if (profile.id !== active.id) { refocusSwitcher = true; onSelect(profile.id); } },
          label: <span className={sx(styles.item)} data-tars-profile-option={profile.id}>
            {/* i18n-ignore: the profile's own name */}
            <span className={sx(styles.itemName)}>{profile.name}</span>
            {text ? <span className={sx(styles.itemStatus)}>{text}</span> : null}
          </span> };
      }) },
      { items: [
        { label: t("shell:tars.profiles.switcher.new"), icon: <Plus aria-hidden />, onSelect: onNew },
        { label: t("shell:tars.profiles.switcher.edit"), icon: <Pencil aria-hidden />, onSelect: onEdit },
        { label: t("shell:tars.profiles.switcher.manage"), icon: <Settings2 aria-hidden />, onSelect: onManage },
      ] },
    ]} />;
}

/** The repositories a profile's scope can name: the registered ones, and the open one when the registry does not hold it yet. */
function useTarsProfileRepositories(): TarsProfileRepository[] {
  const registered = useAppStore((state) => state.recentRepositories);
  const repositoryPath = useAppStore((state) => state.repositoryPath);
  const repositoryName = useAppStore((state) => state.repositoryName);
  return useMemo(() => {
    const list = registered.map((entry) => ({ repositoryPath: entry.repositoryPath, repositoryName: entry.repositoryName || entry.repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) || entry.repositoryPath }));
    if (repositoryPath && !list.some((entry) => entry.repositoryPath === repositoryPath)) list.push({ repositoryPath, repositoryName: repositoryName || repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) || repositoryPath });
    return list;
  }, [registered, repositoryName, repositoryPath]);
}

/**
 * Which profile dialog is open. Kept outside the panel because the panel is
 * mounted anew for every profile: a dialog that creates or archives a profile
 * changes the one on screen and must stay open through that.
 */
const useTarsProfilePanels = create<{ dialog: { kind: "create" } | { kind: "edit"; id: string } | null; managing: boolean; globalAutonomy?: TarsAutonomyLevel }>(() => ({ dialog: null, managing: false }));

/** Opens the dialog that edits this profile, from anywhere in the Tars panel. */
export function openTarsProfileEditor(id: string) {
  useTarsProfilePanels.setState({ dialog: { kind: "edit", id }, managing: false });
}

function useTarsProfileCounts(profiles: readonly TarsProfile[]) {
  const responsibilities = useTarsResponsibilities();
  const attention = useBridgeAttentionStore((state) => state.snapshot.items);
  return useMemo(() => countTarsProfiles(profiles, responsibilities, attention), [attention, profiles, responsibilities]);
}

function useShownTarsProfiles() {
  const all = useTarsProfilesStore((state) => state.profiles);
  return useMemo(() => (all ?? []).filter((profile) => !profile.archivedAt), [all]);
}

/**
 * The Tars header's title. With profiles it is the switcher, whose New, Edit
 * and Manage entries open the dialogs of `TarsProfilePanels`; on a bridge
 * without profiles it is the plain name.
 */
export function TarsProfileTitle({ bridge, active, fallbackName, globalAutonomy }: {
  bridge: TarsBridgeApi | undefined;
  active: TarsProfile | null;
  fallbackName: string;
  /** The level a profile inherits, for the dialog's "same as Tars settings" choice. */
  globalAutonomy?: TarsAutonomyLevel;
}) {
  const shown = useShownTarsProfiles();
  const counts = useTarsProfileCounts(shown);
  useEffect(() => { useTarsProfilePanels.setState({ globalAutonomy }); }, [globalAutonomy]);
  if (!bridge?.profiles || !shown.length || !active) return <>{fallbackName}</>;
  return <TarsProfileMenu profiles={shown} active={active} counts={counts} onSelect={setActiveTarsProfile}
    onNew={() => useTarsProfilePanels.setState({ dialog: { kind: "create" } })}
    onEdit={() => openTarsProfileEditor(active.id)} onManage={() => useTarsProfilePanels.setState({ managing: true })} />;
}

/**
 * The New, Edit and Manage dialogs of the profiles, mounted once beside the
 * panel. Creating and changing a profile happen only here, on the user's own
 * press; every call names its profile itself, so the bridge is the shared one.
 */
export function TarsProfilePanels({ bridge, activeId }: { bridge: TarsBridgeApi | undefined; activeId: string | null }) {
  const all = useTarsProfilesStore((state) => state.profiles);
  const dialog = useTarsProfilePanels((state) => state.dialog);
  const managing = useTarsProfilePanels((state) => state.managing);
  const globalAutonomy = useTarsProfilePanels((state) => state.globalAutonomy);
  const repositories = useTarsProfileRepositories();
  const shown = useShownTarsProfiles();
  const counts = useTarsProfileCounts(shown);
  const responsibilities = useTarsResponsibilities();
  const dismissed = useTarsProfilesStore((state) => state.dismissedSuggestions);
  const creating = dialog?.kind === "create";
  // Counted when the dialog opens, from the work already read; no model is asked.
  const suggested = useMemo(() => creating && all ? suggestTarsProfiles({ responsibilities, profiles: all, now: Date.now(), dismissed }) : [],
    [all, creating, dismissed, responsibilities]);
  /** The suggestion the form was last filled from: creating that profile puts the suggestion away. */
  const used = useRef<string | null>(null);
  useEffect(() => { if (!creating) used.current = null; }, [creating]);
  // Left open, a dialog would come back with the next panel.
  useEffect(() => () => useTarsProfilePanels.setState({ dialog: null, managing: false }), []);
  const api = bridge?.profiles;
  if (!api || !all || !activeId) return null;
  const reread = () => refreshTarsProfiles(bridge).catch(() => undefined);
  const settle = async (request: Promise<TarsProfileResult>): Promise<TarsProfileResult | null> => {
    try { const result = await request; await reread(); return result; }
    catch { return null; }
  };
  const save = async (draft: TarsProfileDraft, requestId: string): Promise<TarsProfileSaveFailure | null> => {
    const editing = dialog?.kind === "edit" ? dialog.id : null;
    const result = await settle(editing ? api.update(tarsProfileUpdateInput(editing, draft)) : api.create(tarsProfileCreateInput(draft, requestId)));
    if (!result) return "failed";
    if (result.refusal || !result.profile) return result.refusal ?? "failed";
    // A new profile is the one the user wants to talk to next.
    if (!editing) {
      if (used.current) dismissTarsProfileSuggestion(used.current);
      setActiveTarsProfile(result.profile.id);
    }
    return null;
  };
  const actions: TarsProfileManagerActions = {
    onOpen: (id) => { refocusSwitcher = true; setActiveTarsProfile(id); },
    onEdit: openTarsProfileEditor,
    onArchive: (id) => settle(api.archive({ id })),
    onRestore: (id) => settle(api.restore({ id })),
    onPin: (id, pinned) => settle(api.update({ id, pinned })),
    onReorder: async (ids) => {
      try { publishTarsProfiles([...await api.reorder({ ids }), ...all.filter((profile) => profile.archivedAt)]); return true; }
      catch { return false; }
    },
  };
  const editing = dialog?.kind === "edit" ? all.find((profile) => profile.id === dialog.id) ?? null : null;
  return <>
    <TarsProfileDialog open={dialog !== null && (dialog.kind === "create" || editing !== null)} profile={editing} profiles={all} repositories={repositories} globalAutonomy={globalAutonomy}
      onClose={() => useTarsProfilePanels.setState({ dialog: null })} onSave={save}
      suggestions={(pick, busy) => <TarsProfileSuggestions suggestions={suggested} repositories={repositories} disabled={busy}
        onUse={(suggestion, choice) => { used.current = suggestion.id; pick(choice); }} onDismiss={(suggestion) => dismissTarsProfileSuggestion(suggestion.id)} />} />
    <TarsProfileManager open={managing} profiles={all} activeId={activeId} counts={counts} onClose={() => useTarsProfilePanels.setState({ managing: false })} actions={actions} />
  </>;
}
