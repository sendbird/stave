import { useState } from "react";
import { ArrowDown, ArrowUp, Pin, PinOff } from "lucide-react";
import { useTranslation } from "@/i18n";
import { Badge } from "@/components/aui/components/Badge";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TARS_DEFAULT_PROFILE_ID } from "@/lib/tars/profile-id";
import type { TarsProfileCounts } from "@/lib/tars/profile-view";
import type { TarsProfile, TarsProfileResult, TarsProfileUnfinished } from "@/lib/tars/profiles";
import { describeTarsNavStatus } from "./TarsNavStatus";
import { tarsProfileStyles as styles } from "./tars-profiles.styles";

/**
 * The order after moving one profile a place among the profiles that share
 * its pinned state (pinned profiles always come first), or null when it is
 * already at that end.
 */
export function moveTarsProfile(active: readonly Pick<TarsProfile, "id" | "pinned">[], id: string, direction: -1 | 1): string[] | null {
  const index = active.findIndex((profile) => profile.id === id);
  const other = index + direction;
  if (index < 0 || other < 0 || other >= active.length || active[other]!.pinned !== active[index]!.pinned) return null;
  const ids = active.map((profile) => profile.id);
  [ids[index], ids[other]] = [ids[other]!, ids[index]!];
  return ids;
}

export interface TarsProfileManagerActions {
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  /** Null when the request did not reach the host. */
  onArchive: (id: string) => Promise<TarsProfileResult | null>;
  onRestore: (id: string) => Promise<TarsProfileResult | null>;
  onReorder: (ids: string[]) => Promise<boolean>;
  onPin: (id: string, pinned: boolean) => Promise<TarsProfileResult | null>;
}

type Notice = { kind: "archived"; profile: TarsProfile } | { kind: "unfinished"; profile: TarsProfile; unfinished: TarsProfileUnfinished } | { kind: "failed"; refusal?: string };

/** What keeps a profile from being archived, listed so the user can finish or stop it. */
export function TarsProfileUnfinishedNotice({ profile, unfinished }: { profile: Pick<TarsProfile, "name">; unfinished: TarsProfileUnfinished }) {
  const { t } = useTranslation(["shell"]);
  return <div className={sx(styles.notice)} role="alert" data-tars-profile-unfinished={unfinished.work.length + unfinished.omittedWork}>
    <p className={sx(styles.noticeTitle)}>{t("shell:tars.profiles.manage.unfinishedTitle", { name: profile.name })}</p>
    {unfinished.work.length ? <>
      <p className={sx(styles.hint)}>{t("shell:tars.profiles.manage.unfinishedWork", { count: unfinished.work.length + unfinished.omittedWork })}</p>
      <ul className={sx(styles.noticeList)}>
        {/* i18n-ignore: the work's own title */}
        {unfinished.work.map((work) => <li key={work.responsibilityId}>{work.title}</li>)}
        {unfinished.omittedWork ? <li>{t("shell:tars.profiles.manage.unfinishedMore", { count: unfinished.omittedWork })}</li> : null}
      </ul>
    </> : null}
    {unfinished.messages ? <p className={sx(styles.hint)}>{t("shell:tars.profiles.manage.unfinishedMessages", { count: unfinished.messages })}</p> : null}
    <p className={sx(styles.hint)}>{t("shell:tars.profiles.manage.unfinishedHint")}</p>
  </div>;
}

/**
 * Every profile, active then archived: open, edit, order, pin, archive and
 * restore. Archiving is refused while the profile has unfinished work, which
 * is then listed; an archive that went through offers Undo.
 */
export function TarsProfileManager({ open, profiles, activeId, counts, onClose, actions }: {
  open: boolean;
  /** Active profiles in the switcher's order, then archived ones. */
  profiles: readonly TarsProfile[];
  activeId: string;
  counts: ReadonlyMap<string, TarsProfileCounts>;
  onClose: () => void;
  actions: TarsProfileManagerActions;
}) {
  const { t } = useTranslation(["shell"]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const active = profiles.filter((profile) => !profile.archivedAt);
  const archived = profiles.filter((profile) => profile.archivedAt);
  const run = async (work: () => Promise<Notice | null>) => {
    if (busy) return;
    setBusy(true);
    try { setNotice(await work().catch(() => ({ kind: "failed" as const }))); }
    finally { setBusy(false); }
  };
  const settled = (result: TarsProfileResult | null, done: (profile: TarsProfile) => Notice | null): Notice | null => {
    if (!result) return { kind: "failed" };
    if (result.refusal === "unfinishedWork" && result.profile && result.unfinished) return { kind: "unfinished", profile: result.profile, unfinished: result.unfinished };
    if (result.refusal || !result.profile) return { kind: "failed", refusal: result.refusal ?? undefined };
    return done(result.profile);
  };
  const close = () => { setNotice(null); onClose(); };
  return <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
    <DialogContent xstyle={styles.dialog} data-tars-profile-manager="">
      <DialogHeader>
        <DialogTitle>{t("shell:tars.profiles.manage.title")}</DialogTitle>
        <DialogDescription>{t("shell:tars.profiles.manage.description")}</DialogDescription>
      </DialogHeader>
      <div className={sx(styles.body)}>
        {notice?.kind === "unfinished" ? <TarsProfileUnfinishedNotice profile={notice.profile} unfinished={notice.unfinished} /> : null}
        {notice?.kind === "archived" ? <div className={sx(styles.notice)} role="status" data-tars-profile-archived={notice.profile.id}><div className={sx(styles.noticeRow)}>
          <p className={sx(styles.hint)}>{t("shell:tars.profiles.manage.archivedNotice", { name: notice.profile.name })}</p>
          <Button type="button" variant="secondary" size="xs" disabled={busy} data-tars-profile-undo=""
            onClick={() => void run(async () => settled(await actions.onRestore(notice.profile.id), () => null))}>{t("shell:tars.profiles.manage.undo")}</Button>
        </div></div> : null}
        {notice?.kind === "failed" ? <p role="alert" className={sx(styles.error)} data-tars-profile-manage-error={notice.refusal ?? "failed"}>
          {notice.refusal === "nameTaken" ? t("shell:tars.profiles.dialog.refusal.nameTaken") : notice.refusal === "defaultProfile" ? t("shell:tars.profiles.dialog.refusal.defaultProfile")
            : t("shell:tars.profiles.manage.failed")}</p> : null}
        <ul className={sx(styles.list)} data-tars-profile-list="active">
          {active.map((profile) => {
            const status = describeTarsNavStatus(counts.get(profile.id) ?? { running: 0, needsYou: 0 });
            const up = moveTarsProfile(active, profile.id, -1);
            const down = moveTarsProfile(active, profile.id, 1);
            const pinLabel = t(profile.pinned ? "shell:tars.profiles.manage.unpin" : "shell:tars.profiles.manage.pin", { name: profile.name });
            return <li key={profile.id} className={sx(styles.row)} data-tars-profile-row={profile.id}>
              <div className={sx(styles.rowCopy)}>
                <div className={sx(styles.rowHead)}>
                  {/* i18n-ignore: the profile's own name */}
                  <p className={sx(styles.rowName)}>{profile.name}</p>
                  {profile.id === TARS_DEFAULT_PROFILE_ID ? <Badge size="sm">{t("shell:tars.profiles.manage.default")}</Badge> : null}
                  {profile.id === activeId ? <Badge size="sm" tone="accent">{t("shell:tars.profiles.manage.current")}</Badge> : null}
                </div>
                {/* i18n-ignore: the profile's own purpose */}
                {profile.purpose ? <p className={sx(styles.hint)}>{profile.purpose}</p> : null}
                <p className={sx(styles.hint)}>{[profile.repositoryScope.length ? t("shell:tars.profiles.manage.scopeCount", { count: profile.repositoryScope.length })
                  : t("shell:tars.profiles.manage.scopeAll"), status].filter(Boolean).join(" · ")}</p>
              </div>
              <div className={sx(styles.rowActions)}>
                {profile.id === activeId ? null : <Button type="button" variant="ghost" size="sm" disabled={busy} data-tars-profile-open={profile.id}
                  onClick={() => { actions.onOpen(profile.id); close(); }}>{t("shell:tars.profiles.manage.open")}</Button>}
                <Button type="button" variant="ghost" size="sm" disabled={busy} data-tars-profile-edit={profile.id} onClick={() => actions.onEdit(profile.id)}>{t("shell:tars.profiles.manage.edit")}</Button>
                <Tooltip content={t("shell:tars.profiles.manage.moveUp", { name: profile.name })}><Button type="button" variant="ghost" size="icon-sm" disabled={busy || !up} focusableWhenDisabled
                  aria-label={t("shell:tars.profiles.manage.moveUp", { name: profile.name })} data-tars-profile-up={profile.id}
                  onClick={() => { if (up) void run(async () => await actions.onReorder(up) ? null : { kind: "failed" }); }}><ArrowUp /></Button></Tooltip>
                <Tooltip content={t("shell:tars.profiles.manage.moveDown", { name: profile.name })}><Button type="button" variant="ghost" size="icon-sm" disabled={busy || !down} focusableWhenDisabled
                  aria-label={t("shell:tars.profiles.manage.moveDown", { name: profile.name })} data-tars-profile-down={profile.id}
                  onClick={() => { if (down) void run(async () => await actions.onReorder(down) ? null : { kind: "failed" }); }}><ArrowDown /></Button></Tooltip>
                <Tooltip content={pinLabel}><Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={pinLabel} aria-pressed={profile.pinned} data-tars-profile-pin={profile.id}
                  onClick={() => void run(async () => settled(await actions.onPin(profile.id, !profile.pinned), () => null))}>{profile.pinned ? <PinOff /> : <Pin />}</Button></Tooltip>
                {profile.id === TARS_DEFAULT_PROFILE_ID ? null : <Button type="button" variant="ghost" size="sm" disabled={busy} data-tars-profile-archive={profile.id}
                  onClick={() => void run(async () => settled(await actions.onArchive(profile.id), (saved) => ({ kind: "archived", profile: saved })))}>{t("shell:tars.profiles.manage.archive")}</Button>}
              </div>
            </li>;
          })}
        </ul>
        {archived.length ? <>
          <h3 className={sx(styles.heading)}>{t("shell:tars.profiles.manage.archivedHeading")}</h3>
          <ul className={sx(styles.list)} data-tars-profile-list="archived">
            {archived.map((profile) => <li key={profile.id} className={sx(styles.row)} data-tars-profile-row={profile.id}>
              <div className={sx(styles.rowCopy)}>
                {/* i18n-ignore: the profile's own name */}
                <p className={sx(styles.rowName)}>{profile.name}</p>
                {/* i18n-ignore: the profile's own purpose */}
                {profile.purpose ? <p className={sx(styles.hint)}>{profile.purpose}</p> : null}
              </div>
              <div className={sx(styles.rowActions)}><Button type="button" variant="secondary" size="xs" disabled={busy} data-tars-profile-restore={profile.id}
                onClick={() => void run(async () => settled(await actions.onRestore(profile.id), () => null))}>{t("shell:tars.profiles.manage.restore")}</Button></div>
            </li>)}
          </ul>
        </> : null}
      </div>
      <DialogFooter><Button type="button" variant="secondary" onClick={close}>{t("shell:tars.profiles.manage.close")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
