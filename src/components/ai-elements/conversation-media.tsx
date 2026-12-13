import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { useTranslation } from "@/i18n";
import { UI_LAYER_CLASS } from "@/lib/ui-layers";
import { WindowLightbox } from "@/components/ui/image-lightbox";
import { downloadSnapshot } from "./download-snapshot";

export type GalleryItem = {
  messageId: string;
  /** Position within a message. An identical image can be attached more than once. */
  key: string | object;
  name: string;
  src?: string;
  read?: () => Promise<string | null>;
};

type Selection = { items: GalleryItem[]; index: number };
type Launch = (item: GalleryItem, fallback: () => GalleryItem[]) => void;
const Launcher = createContext<Launch | null>(null);
export const GalleryMessage = createContext("");

/** One viewer above virtual rows. Freeze loaded history on click, not on each streaming update. */
export function ConversationMedia({ collect, children, testId = "image-lightbox" }: {
  collect: () => GalleryItem[]; children: ReactNode; testId?: string;
}) {
  const latest = useRef(collect);
  useLayoutEffect(() => { latest.current = collect; }, [collect]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const launch = useCallback<Launch>((item, fallback) => {
    const matches = (entry: GalleryItem) => entry.messageId === item.messageId && entry.key === item.key;
    let items = item.messageId ? latest.current() : fallback();
    let index = items.findIndex(matches);
    if (index < 0 && item.messageId) {
      items = fallback();
      index = items.findIndex(matches);
    }
    if (index < 0) return;
    items[index] = item;
    setSelection({ items, index });
  }, []);
  return <Launcher.Provider value={launch}>
    {children}
    <Gallery selection={selection} testId={testId} update={setSelection} />
  </Launcher.Provider>;
}

/** A standalone trace or preview still has its own group to browse. */
export function MediaGroup({ collect, children }: { collect: () => GalleryItem[]; children: ReactNode }) {
  return useContext(Launcher) ? children : <ConversationMedia collect={collect}>{children}</ConversationMedia>;
}

export function useLaunchMedia() {
  return useContext(Launcher);
}

const Gallery = memo(function Gallery({ selection, update, testId }: {
  selection: Selection | null; update: (value: Selection | null) => void; testId: string;
}) {
  const { t } = useTranslation("ui");
  const { items, index } = selection ?? { items: [], index: 0 };
  const active = items[index];
  const [read, setRead] = useState<{ item: GalleryItem; src: string | null }>();
  const src = active?.src ?? (read && read.item === active ? read.src : undefined);
  useEffect(() => {
    if (!active) { setRead(undefined); return; }
    if (active.src || !active.read) return;
    let current = true;
    void active.read().catch(() => null).then(value => {
      if (current) setRead({ item: active, src: value });
    });
    return () => { current = false; };
  }, [active]);
  return <WindowLightbox open={Boolean(selection)} hasZoom index={index} onIndexChange={next => update({ items, index: next })}
    onOpenChange={open => { if (!open) update(null); }} testId={testId} className={UI_LAYER_CLASS.lightbox}
    media={items.map((item, i) => ({ alt: item.name, src: i === index ? src ?? "" : "" }))}
    closeLabel={t("imageLightbox.closePreview")}
    emptyLabel={src === undefined ? t("imageLightbox.loading") : t("imageLightbox.unavailable")}
    actions={<Button variant="quiet" size="sm" iconOnly aria-label={t("imageLightbox.download")}
      title={t("imageLightbox.download")} disabled={!src}
      onClick={() => { if (active && src) downloadSnapshot(active.name, { image: src }); }}>
      <Download aria-hidden />
    </Button>} />;
});
