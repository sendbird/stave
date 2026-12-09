import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import type { LensFindTarget } from "@/lib/lens/lens-guest-host";

export function LensFindBar({ target, focusRequest, onClose }: {
  target: LensFindTarget;
  focusRequest: number;
  onClose: () => void;
}) {
  const { t } = useTranslation("lens");
  const input = useRef<HTMLInputElement>(null);
  const requestId = useRef<number | null>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<Electron.FoundInPageResult | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  useEffect(() => {
    const onResult = ({ result }: Electron.FoundInPageEvent) => {
      if (result.requestId === requestId.current && result.finalUpdate) setResult(result);
    };
    const onNavigation = ({ isMainFrame, isInPlace }: Electron.DidStartNavigationEvent) => {
      if (isMainFrame && !isInPlace) onClose();
    };
    target.addEventListener("found-in-page", onResult);
    target.addEventListener("did-start-navigation", onNavigation);
    return () => {
      target.removeEventListener("found-in-page", onResult);
      target.removeEventListener("did-start-navigation", onNavigation);
      requestId.current = null;
      stopFind(target);
    };
  }, [target, onClose]);

  function find(text: string, newSearch: boolean, forward = true) {
    if (newSearch) setResult(null);
    if (!text) {
      requestId.current = null;
      stopFind(target);
      return;
    }
    try {
      requestId.current = target.findInPage(text, { findNext: newSearch, forward });
    } catch {
      // The guest can close while the user is entering a search.
      onClose();
    }
  }

  function dismiss() {
    onClose();
    if (target.isConnected) target.focus();
  }

  const matchCount = result?.matches ?? 0;
  return (
    <form
      role="search"
      aria-label={t("lensFind.title")}
      className={sx(styles.bar)}
      onSubmit={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        } else if (event.key === "Enter" && event.target === input.current) {
          event.preventDefault();
          if (matchCount > 0) find(query, false, !event.shiftKey);
        }
      }}
    >
      <Input
        ref={input}
        aria-label={t("lensFind.title")}
        placeholder={t("lensFind.title")}
        xstyle={styles.input}
        value={query}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setQuery(text);
          find(text, true);
        }}
      />
      <span role="status" className={sx(styles.count)}>
        {result && (matchCount > 0
          ? t("lensFind.matchCount", { position: result.activeMatchOrdinal, total: matchCount })
          : t("lensFind.noMatches"))}
      </span>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={t("lensFind.previous")} disabled={matchCount === 0} onClick={() => find(query, false, false)}>
        <ChevronUp aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={t("lensFind.next")} disabled={matchCount === 0} onClick={() => find(query, false)}>
        <ChevronDown aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={t("lensFind.close")} onClick={dismiss}>
        <X aria-hidden />
      </Button>
    </form>
  );
}

function stopFind(target: LensFindTarget) {
  try {
    if (target.isConnected) target.stopFindInPage("clearSelection");
  } catch {
    // A detached or crashed guest no longer has anything to clear.
  }
}

const styles = stylex.create({
  bar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    flexShrink: 0,
    gap: vars["--aui-space-4"],
    paddingInline: vars["--aui-space-8"],
    paddingBlock: vars["--aui-space-4"],
    borderBottomWidth: vars["--aui-border-width-hairline"],
    borderBottomStyle: "solid",
    borderBottomColor: vars["--aui-color-border-subtle"],
  },
  input: { flex: 1, minWidth: 0, maxWidth: "24rem" },
  count: {
    flexShrink: 0,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
  },
});
