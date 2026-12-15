import { TERMINAL_SEARCH_HIGHLIGHT_LIMIT } from "@/lib/terminal/defaults";
import type { ISearchResultChangeEvent } from "@xterm/addon-search";
import { useTranslation } from "@/i18n";
import { TranscriptFind } from "@/components/system/TranscriptFind";
import { useEffect, useRef, useState } from "react";
import {
  TERMINAL_SURFACE_FRAME_CLASS_NAME,
  terminalSurfaceStyles,
} from "@/components/layout/terminal-surface-styles";
import { sx } from "@/components/aui/utils/stylex";
import { useTerminalInstance } from "@/components/layout/useTerminalInstance";
import type { UseTerminalTabManagerReturn } from "@/components/layout/useTerminalTabManager";
import { getTerminalSessionRouter } from "@/lib/terminal/terminal-session-router";

const decorations = {
  matchBorder: "var(--terminal-foreground)",
  activeMatchBorder: "var(--primary)",
  matchOverviewRuler: "var(--terminal-foreground)",
  activeMatchColorOverviewRuler: "var(--primary)",
};

export function TerminalTabSurface(args: {
  tabKey: string;
  sessionId: string | null;
  surface: "terminal-pane" | "cli-session";
  isActive: boolean;
  isVisible: boolean;
  fontFamily: string;
  fontSize: number;
  lineHeight?: number;
  cursorStyle?: "block" | "bar" | "underline";
  isDarkMode: boolean;
  dimmed?: boolean;
  tabManager: UseTerminalTabManagerReturn;
  onData: (tabKey: string, input: string) => void;
  onResize: (
    tabKey: string,
    cols: number,
    rows: number,
  ) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ISearchResultChangeEvent | null>(null);
  const [findFocusRequest, setFindFocusRequest] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalInstance = useTerminalInstance({
    containerRef,
    diagnosticContext: {
      surface: args.surface,
      tabKey: args.tabKey,
      sessionId: args.sessionId,
    },
    enabled: args.tabManager.shouldMountTerminal(args.tabKey),
    fontFamily: args.fontFamily,
    fontSize: args.fontSize,
    lineHeight: args.lineHeight,
    cursorStyle: args.cursorStyle,
    isDarkMode: args.isDarkMode,
    visible: args.isVisible && args.isActive,
    restartToken: args.tabManager.getRestartToken(args.tabKey),
    onData: (input) => args.onData(args.tabKey, input),
    onResize: (cols, rows) => args.onResize(args.tabKey, cols, rows),
  });

  const { controller, revision } = terminalInstance;
  const closeFind = () => {
    setFinding(false);
    controller.focus();
  };
  const search = (backward: boolean) => {
    const addon = controller.searchAddon;
    if (backward) addon?.findPrevious(query, { decorations });
    else addon?.findNext(query, { decorations });
  };
  useEffect(() => {
    const addon = controller.searchAddon;
    setResults(null);
    if (!finding || !addon || !query) return;
    const listener = addon.onDidChangeResults(setResults);
    addon.findNext(query, { decorations, incremental: true });
    return () => {
      listener.dispose();
      addon.clearDecorations();
    };
  }, [controller, revision, finding, query]);
  const result = !query || !results ? ""
    : !results.resultCount ? t("transcriptFind.none")
    : results.resultCount >= TERMINAL_SEARCH_HIGHLIGHT_LIMIT
      ? t("transcriptFind.atLeast", { total: results.resultCount })
    : results.resultIndex < 0
      ? t("transcriptFind.count", { count: results.resultCount })
      : t("transcriptFind.matches", { current: results.resultIndex + 1, total: results.resultCount });
  useEffect(() => {
    if (!args.isVisible || !args.isActive) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f" &&
          target instanceof Node && containerRef.current?.parentElement?.contains(target)) {
        event.preventDefault(); event.stopPropagation(); setFinding(true);
        setFindFocusRequest((request) => request + 1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [args.isVisible, args.isActive]);

  useEffect(
    () =>
      args.tabManager.registerInstance(
        args.tabKey,
        terminalInstance.controller,
      ),
    [args.tabKey, args.tabManager, terminalInstance.controller],
  );

  useEffect(() => {
    if (
      !args.sessionId ||
      !args.isActive ||
      !args.isVisible ||
      !terminalInstance.ready
    ) {
      return;
    }

    const router = getTerminalSessionRouter();
    return router.subscribe(args.sessionId, {
      onScreenState: (screenState) => {
        terminalInstance.controller.restoreScreenState(screenState);
      },
      onOutput: (output, onParsed) => {
        terminalInstance.controller.write(output, onParsed);
      },
    });
  }, [
    args.isActive,
    args.isVisible,
    args.sessionId,
    terminalInstance.controller,
    terminalInstance.ready,
  ]);

  useEffect(() => {
    args.tabManager.updateInstanceStatus(args.tabKey, {
      ready: terminalInstance.ready,
      error: terminalInstance.error,
      writeErrorCount: terminalInstance.writeErrorCount,
      revision: terminalInstance.revision,
    });
  }, [
    args.tabKey,
    args.tabManager,
    terminalInstance.error,
    terminalInstance.ready,
    terminalInstance.revision,
    terminalInstance.writeErrorCount,
  ]);

  return (
    <>

    <div
      className={TERMINAL_SURFACE_FRAME_CLASS_NAME}
      style={{ display: args.isActive ? "flex" : "none" }}
      aria-hidden={!args.isActive}
    >
    {finding ? (
      <TranscriptFind
        query={query}
        onQuery={setQuery}
        onStep={search}
        onClose={closeFind}
        canStep={Boolean(query)}
        focusRequest={findFocusRequest}
        result={result}
        label={t("transcriptFind.terminal")}
      />
    ) : null}
      <div
        ref={containerRef}
        data-terminal-surface
        className={sx(
          terminalSurfaceStyles.surface,
          args.dimmed && terminalSurfaceStyles.dimmed,
        )}
      />
    </div>
    </>
  );
}
