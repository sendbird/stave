import { Tooltip } from "@/components/aui/components/Tooltip";
import { useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ChevronLeft, ChevronRight, ListFilter } from "lucide-react";
import { SearchablePicker } from "@/components/layout/settings-searchable-picker";
import { useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { sx } from "@/components/aui/utils/stylex";
import { TarsRecordList, TarsRecordRow } from "./TarsRecord";
import { tarsDockStyles as styles } from "./tars-decision-dock.styles";

export interface TarsDockItem { defer?: boolean; id: string; label: string; detail?: string; keywords?: readonly string[]; node: ReactNode }
export interface TarsDecisionDockController { activeId: string | undefined; show: (id: string, focus?: boolean) => boolean; skip: () => void }

/** Keep long command previews short. Search still covers the full text supplied by the host. */
export function requestOption({ id, label, detail, keywords }: Omit<TarsDockItem, "node">) {
  const preview = Array.from(label.replace(/\s+/g, " ").trim());
  return {
    value: id,
    label: preview.length > 80 ? `${preview.slice(0, 80).join("")}…` : preview.join(""),
    detail,
    keywords: [label, ...(keywords ?? [])],
  };
}

/** Removal advances from the same slot, so answering a later question does not jump back to the first. */
export function tarsDockIndex(ids: readonly string[], selected: { id: string; index: number } | null) {
  if (!ids.length) return -1;
  const found = selected ? ids.indexOf(selected.id) : -1;
  return found >= 0 ? found : Math.min(selected?.index ?? 0, ids.length - 1);
}

/** History keeps the question and its entry point, but never a second active answer form. */
export function TarsWaitingRecord({ id, subject, onOpen }: {
  id: string; subject: string; onOpen: () => void;
}) {
  const { t } = useTranslation(["shell"]);
  return <TarsRecordList><TarsRecordRow state="pending" subject={subject} data-tars-waiting-record={id}
    actions={<Button size="xs" variant="quiet" onClick={onOpen}>{t("shell:tars.dock.review")}</Button>} /></TarsRecordList>;
}

/** Defer unvisited forms. Keep visited ones mounted so drafts, choices and errors survive switching. */
function DockSlot({ item, active }: { item: TarsDockItem; active: boolean }) {
  const [visited, setVisited] = useState(active || !item.defer);
  if (active && !visited) setVisited(true);
  return <div hidden={!active} data-tars-dock-item={item.id}>{active || visited ? item.node : null}</div>;
}

export function TarsDecisionDock({ items, controller, busy, preferredId, onEmptyFocus, onDismiss }: {
  items: readonly TarsDockItem[]; controller?: Ref<TarsDecisionDockController>; busy: boolean;
  /** A publish card explicitly opened by the user takes the active slot. */
  preferredId?: string;
  onEmptyFocus: (lastId: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation(["shell"]);
  const labelId = useId();
  const root = useRef<HTMLElement>(null);
  const focused = useRef(false);
  const previous = useRef<string | undefined>(undefined);
  const lastPreferred = useRef<string | undefined>(undefined);
  const [selected, setSelected] = useState<{ id: string; index: number } | null>(null);
  const [focusRequest, requestFocus] = useState(0);
  const lastFocusRequest = useRef(0);
  const ids = items.map((item) => item.id);
  const known = useRef(new Set(ids));
  const [arrivals, setArrivals] = useState<string[]>([]);
  const preferredIndex = preferredId ? ids.indexOf(preferredId) : -1;
  const newPreferred = preferredIndex >= 0 && preferredId !== lastPreferred.current;
  const index = newPreferred ? preferredIndex : tarsDockIndex(ids, selected);
  const activeId = items[index]?.id;
  const arrived = arrivals.filter(id => id !== activeId && ids.includes(id));
  useLayoutEffect(() => {
    const current = items.map(item => item.id);
    const next = new Set(current);
    const added = known.current.size ? current.filter(id => !known.current.has(id) && id !== activeId) : [];
    known.current = next;
    setArrivals(previous => {
      const remaining = previous.filter(id => id !== activeId && next.has(id));
      return added.length || previous.length !== remaining.length ? [...remaining, ...added] : previous;
    });
  }, [items, activeId]);
  const show = (id: string, focus = true) => {
    const next = ids.indexOf(id);
    if (next < 0 || busy) return false;
    setSelected({ id, index: next });
    if (focus) requestFocus((value) => value + 1);
    return true;
  };
  useImperativeHandle(controller, () => ({ activeId, show, skip: () => {
    if (items.length > 1) show(ids[(index + 1) % items.length]!); else onDismiss();
  } }));
  useLayoutEffect(() => {
    const focusCard = () => {
      const active = root.current?.querySelector<HTMLElement>("[data-tars-dock-item]:not([hidden])");
      (active?.querySelector<HTMLElement>("[data-tars-publish-message]:not([readonly]), [data-tars-publish-title]")
        // An agent's request takes focus on its card, never on a button: Enter there approves nothing.
        ?? active?.querySelector<HTMLElement>("[data-tars-decision], [data-tars-publish-card], [data-tars-agent-request]") ?? root.current)?.focus();
    };
    const last = previous.current;
    if (activeId && (newPreferred || focusRequest !== lastFocusRequest.current || (last && last !== activeId && focused.current))) focusCard();
    lastFocusRequest.current = focusRequest;
    if (!activeId && last && focused.current) { focused.current = false; onEmptyFocus(last); }
    previous.current = activeId;
    if (newPreferred || !preferredId) lastPreferred.current = preferredId;
    // Remember the fallback slot after removal, without changing selection on unrelated refreshes.
    if (activeId && (selected?.id !== activeId || selected.index !== index)) setSelected({ id: activeId, index });
    else if (!activeId && selected) setSelected(null);
  }, [activeId, index, focusRequest, newPreferred, preferredId, onEmptyFocus, selected]);
  if (!activeId) return null;
  return <section ref={root} className={sx(styles.root)} aria-labelledby={labelId} data-tars-decision-dock="" aria-busy={busy || undefined}
    onFocusCapture={() => { focused.current = true; }} onBlurCapture={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) focused.current = false;
    }}>
    <div className={sx(styles.header)}>
      <div className={sx(styles.position)}>
        <p id={labelId} className={sx(styles.label)} role="status">{t("shell:tars.dock.position", { position: index + 1, count: items.length })}</p>
        {arrived.length ? <Button size="xs" variant="secondary" disabled={busy} data-tars-new-request=""
          onClick={() => show(arrived[0]!)}>{t("shell:tars.tray.arrived", { count: arrived.length })}</Button> : null}
      </div>
      <div className={sx(styles.navigation)}>
        {items.length > 1 ? <SearchablePicker
          aria-label={t("shell:tars.dock.browse")}
          trigger={<Button size="xs" variant="quiet" data-tars-dock-browse="" />}
          triggerContent={<><ListFilter aria-hidden />{t("shell:tars.dock.browse")}</>}
          placeholder={t("shell:tars.dock.browse")} searchPlaceholder={t("shell:tars.dock.search")}
          emptyText={t("shell:tars.dock.empty")} popupXstyle={styles.picker}
          disabled={busy} value={activeId} onSelect={show}
          options={items.map(requestOption)}
        /> : null}
        <Tooltip content={t("shell:tars.dock.previous")}><Button size="xs" variant="quiet" iconOnly focusableWhenDisabled aria-label={t("shell:tars.dock.previous")} disabled={busy || index === 0} onClick={() => show(ids[index - 1]!)}
          data-tars-dock-previous=""><ChevronLeft aria-hidden="true" /></Button></Tooltip>
        <Tooltip content={t("shell:tars.dock.next")}><Button size="xs" variant="quiet" iconOnly focusableWhenDisabled aria-label={t("shell:tars.dock.next")} disabled={busy || index === items.length - 1} onClick={() => show(ids[index + 1]!)}
          data-tars-dock-next=""><ChevronRight aria-hidden="true" /></Button></Tooltip>
      </div>
    </div>
    <div className={sx(styles.body)} data-tars-dock-body="">
      {items.map((item) => <DockSlot key={item.id} item={item} active={item.id === activeId} />)}
    </div>
  </section>;
}
