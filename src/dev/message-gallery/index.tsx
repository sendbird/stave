import { useLayoutEffect, useMemo, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { Button } from "@/components/aui/components/Button";
import { transition } from "@/components/aui/recipes/transition";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { ChatPanel } from "@/components/session/ChatPanel";
import { Input } from "@/components/ui/input";
import { applyRuntimeLocale, APP_LOCALE_INTL_TAGS, i18n, useTranslation } from "@/i18n";
import { applyCustomTheme, applyThemeClass, applyUiDensity } from "@/lib/themes/apply";
import { useAppStore } from "@/store/app.store";
import { installMcpAppPreviewBridge } from "../turn-event-preview/mcp-app-fixture";
import { galleryCases, type GalleryCase } from "./fixtures";

// This dev-only entry runs instead of App. Keep the synthetic task and
// appearance controls out of the user's persisted workspace.
useAppStore.persist.setOptions({
  storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});

const params = new URLSearchParams(location.search);

function previewLocale(value: unknown) {
  const locale = applyRuntimeLocale(value);
  document.documentElement.lang = APP_LOCALE_INTL_TAGS[locale];
  return locale;
}

function setting(key: string, min: number, max: number, fallback: number) {
  const number = Number(params.get(key));
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

function Transcript({ sample, font }: { sample: GalleryCase; font: number }) {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const { id, message } = sample;
    const state = useAppStore.getState();
    useAppStore.setState({
      activeWorkspaceId: "gallery",
      activeTaskId: id,
      tasks: [{ id, title: sample.title, provider: "codex", updatedAt: "2026-01-01T00:00:00Z", unread: false, controlMode: "interactive", controlOwner: "stave" }],
      messagesByTask: { [id]: [message] },
      messageCountByTask: { [id]: 1 },
      taskWorkspaceIdById: { [id]: "gallery" },
      settings: { ...state.settings, messageFontSize: font, reasoningExpansionMode: "auto" },
      // Synthetic requests must never reach a provider.
      sendUserMessage: async ({ taskId }) => ({ status: "queued", taskId, workspaceId: "gallery" }),
      resolveApproval: async () => ({ status: "delivered" }),
      resolveUserInput: async () => ({ status: "delivered" }),
    });
    setReady(true);
  }, [sample, font]);
  return ready ? <ChatPanel /> : null;
}

export function MessageGallery() {
  useTranslation();
  const [lang, setLang] = useState(() => previewLocale(params.get("lang")));
  const cases = useMemo(galleryCases, [lang]);
  const [id, setId] = useState(params.get("case"));
  const sample = cases.find((item) => item.id === id) ?? cases[0]!;
  const [query, setQuery] = useState("");
  const [dark, setDark] = useState(params.get("theme") === "dark");
  const [compact, setCompact] = useState(params.get("density") === "compact");
  const [width, setWidth] = useState(setting("width", 320, 1600, 720));
  const [font, setFont] = useState(setting("font", 12, 24, 16));
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, excess: 0 });
  const search = query.trim().toLowerCase();
  const visible = cases.filter((item) =>
    [item.title, item.id, ...item.message.parts.map((part) => part.type)]
      .some((label) => label.toLowerCase().includes(search)),
  );

  useLayoutEffect(() => installMcpAppPreviewBridge(() => {}), []);
  useLayoutEffect(() => {
    document.querySelector('[data-case][aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [sample]);
  useLayoutEffect(() => {
    applyCustomTheme({ theme: null });
    applyThemeClass({ enabled: dark });
    applyUiDensity({ density: compact ? "compact" : "regular" });
  }, [dark, compact]);
  useLayoutEffect(() => {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ case: sample.id, width, font, lang, theme: dark ? "dark" : "light", density: compact ? "compact" : "regular" })) {
      url.searchParams.set(key, String(value));
    }
    // Coalesce slider drags so a long drag stays below browser history limits.
    const timer = window.setTimeout(() => history.replaceState(null, "", url), 100);
    return () => window.clearTimeout(timer);
  }, [sample, width, font, lang, dark, compact]);

  useLayoutEffect(() => {
    const panel = host.current!;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const scroller = panel.querySelector<HTMLElement>("[data-transcript-scroller]");
        const row = panel.querySelector<HTMLElement>("[data-message-id]");
        if (!scroller || !row) return;
        // Table breakouts are intentional. Measure the scroller regardless,
        // plus text and headers that can be cut off inside an outer card.
        let excess = scroller.scrollWidth - scroller.clientWidth;
        for (const box of row.querySelectorAll("article, [data-trace-anchor], [title], p, label")) {
          if (!box.clientWidth || box.querySelector("[data-transcript-wide]")) continue;
          if (getComputedStyle(box).overflowX !== "visible") continue;
          excess = Math.max(excess, box.scrollWidth - box.clientWidth);
        }
        const width = scroller.clientWidth;
        setSize((last) => last.width === width && last.excess === excess ? last : { width, excess });
      });
    };
    setSize({ width: 0, excess: 0 });
    measure();
    const changes = new MutationObserver(measure);
    changes.observe(panel, { childList: true, subtree: true, attributes: true, characterData: true });
    const resize = new ResizeObserver(measure);
    resize.observe(panel);
    panel.addEventListener("load", measure, true);
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      resize.disconnect();
      panel.removeEventListener("load", measure, true);
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [sample, font, compact, dark]);

  return (
    <main className={sx(s.page)}>
      <header className={sx(s.bar)}>
        <strong>{i18n.t("session:messageGallery.title")} · {cases.length}</strong>
        <label className={sx(s.control)}>
          {i18n.t("session:messageGallery.width")}
          <input type="range" min={320} max={1600} step={1} value={width} onChange={(event) => setWidth(event.target.valueAsNumber)} />
          {size.width || width}px
        </label>
        <label className={sx(s.control)}>
          {i18n.t("session:messageGallery.font")}
          <input type="range" min={12} max={24} value={font} onChange={(event) => setFont(event.target.valueAsNumber)} />
          {font}px
        </label>
        <label className={sx(s.control)}><input type="checkbox" checked={dark} onChange={() => setDark(!dark)} />{i18n.t("session:messageGallery.dark")}</label>
        <label className={sx(s.control)}><input type="checkbox" checked={compact} onChange={() => setCompact(!compact)} />{i18n.t("session:messageGallery.compact")}</label>
        <Button size="sm" variant="quiet" onClick={() => setLang(previewLocale(lang === "ko" ? "en" : "ko"))}>{lang === "ko" ? "English" : "한국어"}</Button>
        <output data-overflow={size.width ? size.excess : undefined} className={sx(size.excess > 0 && s.warning)}>
          {!size.width ? i18n.t("session:messageGallery.measuring") : size.excess ? i18n.t("session:messageGallery.overflow", { pixels: size.excess }) : i18n.t("session:messageGallery.fits")}
        </output>
      </header>
      <aside className={sx(s.sidebar)}>
        <Input type="search" placeholder={i18n.t("session:messageGallery.filter")} aria-label={i18n.t("session:messageGallery.filter")} value={query} onChange={(event) => setQuery(event.target.value)} />
        <nav className={sx(s.list)}>
          {!visible.length && i18n.t("session:messageGallery.empty")}
          {visible.map((item) => (
            <button key={item.id} data-case={item.id} aria-current={sample === item} className={sx(s.item, transition.colors, sample === item && s.active)} onClick={() => setId(item.id)}>
              {item.title}
            </button>
          ))}
        </nav>
      </aside>
      <div ref={host} className={sx(s.panel)} style={{ width }} data-gallery-panel="">
        <Transcript key={sample.id} sample={sample} font={font} />
      </div>
    </main>
  );
}

const s = stylex.create({
  page: {
    height: "100vh", display: "grid",
    gridTemplateColumns: { default: "16rem minmax(0, 1fr)", "@media (max-width: 45rem)": "minmax(0, 1fr)" },
    gridTemplateRows: { default: "auto minmax(0, 1fr)", "@media (max-width: 45rem)": "auto 20vh minmax(0, 1fr)" },
    backgroundColor: vars["--aui-color-canvas-subtle"], color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"],
  },
  bar: {
    gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", alignItems: "center",
    gap: vars["--aui-space-16"], padding: vars["--aui-space-12"], backgroundColor: vars["--aui-color-canvas"],
  },
  control: { display: "flex", alignItems: "center", gap: vars["--aui-space-4"], fontVariantNumeric: "tabular-nums" },
  sidebar: { minHeight: 0, display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], padding: vars["--aui-space-12"] },
  list: { overflowY: "auto", minHeight: 0 },
  item: {
    display: "block", width: "100%", textAlign: "start", overflowWrap: "anywhere",
    borderWidth: 0, color: vars["--aui-color-text"], fontSize: "inherit", fontFamily: "inherit",
    borderRadius: vars["--aui-radius-control"], padding: vars["--aui-space-8"],
    backgroundColor: { default: "transparent", ":hover": vars["--aui-color-canvas"] },
  },
  active: { color: vars["--aui-color-accent"], fontWeight: vars["--aui-font-weight-semibold"], backgroundColor: vars["--aui-color-canvas"] },
  panel: { display: "flex", minWidth: 0, maxWidth: "100%", justifySelf: "center", backgroundColor: vars["--aui-color-canvas"] },
  warning: { color: vars["--aui-color-danger"] },
});
