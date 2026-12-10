import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { Check, Copy, FileText, Maximize2, Minimize2, PanelRightOpen } from "lucide-react";
import { paneHost } from "@/components/panes/pane-host-controller";
import { buildPanePanelId } from "@/lib/panes/types";
import { i18n, useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { overlaySurface } from "@/components/aui/recipes/overlay-surface";
import { sx } from "@/components/aui/utils/stylex";
import { toast } from "@/components/ui";
import { ClipboardCopyAnnouncement } from "@/components/system/ClipboardCopyAnnouncement";
import { useClipboardCopy } from "@/hooks/use-clipboard-copy";
import {
  clampInlineRenderHeight,
  INLINE_RENDER_DEFAULT_HEIGHT,
  INLINE_RENDER_FRAME_SANDBOX,
  INLINE_RENDER_MAX_HEIGHT,
  type InlineRenderTheme,
} from "@/lib/inline-render/inline-render";
import type { McpAppViewDescription } from "@/lib/mcp-app/mcp-app-bridge";
import { buildMcpAppFrameAllow, buildMcpAppSrcdoc } from "@/lib/mcp-app/mcp-app-csp";
import {
  buildMcpAppHostContext,
  buildMcpAppStyleVariables,
} from "@/lib/mcp-app/mcp-app-host-context";
import {
  createMcpAppHostSession,
  type McpAppHostSession,
} from "@/lib/mcp-app/mcp-app-host-protocol";
import { setMcpAppModelContext } from "@/lib/mcp-app/mcp-app-model-context";
import {
  buildMcpAppViewUrl,
  mcpAppViewLacksData,
  type McpAppDisplayMode,
  type McpAppViewReference,
} from "@/lib/mcp-app/mcp-app-view";
import { layers } from "@/lib/ui-layers.stylex";
import { useAppStore } from "@/store/app.store";
import { expandedNoDragStyle, inlineHtmlRenderStyles as styles } from "./inline-html-render.styles";
import { useInlineRenderTheme } from "./inline-render-theme";
import { McpAppViewConfirm, type McpAppConfirmRequest } from "./mcp-app-view-confirm";

const dynamic = stylex.create({
  frameHeight: (height: number) => ({ blockSize: `${height}px` }),
  colorScheme: (scheme: "light" | "dark") => ({ colorScheme: scheme }),
  slotHeld: (height: number) => ({ minBlockSize: `${height}px` }),
});

type Availability = "checking" | "ready" | "missing" | "unavailable";

const COPIED_MS = 1_500;

/** A view the frame host can show: by URL from the desktop app, or as srcdoc in the browser preview. */
function canShow(view: McpAppViewDescription, hasScheme: boolean) {
  return hasScheme || typeof view.html === "string";
}

/**
 * One MCP App view in its tool row. The view is third-party HTML the runtime
 * captured when the call completed; it is served from the inline render
 * scheme under the CSP its resource declared, in a frame without
 * `allow-same-origin`. This component is the host end of the view's
 * JSON-RPC conversation (`mcp-app-host-protocol.ts`): it sizes the frame,
 * keeps the view's theme current, relays requests to the view's own server,
 * and asks the reader before the view sends a message or runs a tool that is
 * not read-only.
 */
interface McpAppViewProps {
  reference: McpAppViewReference;
  taskId: string;
  toolUseId?: string;
  /**
   * The call's text result, which the view replaces in the row. A view can
   * render nothing (it needs data its provider cannot give it, or its own
   * scripts fail), so the reader can always open the text under it.
   */
  textResult?: string;
  inPane?: boolean;
}

export const McpAppView = memo(function McpAppView(props: McpAppViewProps) {
  const { reference, inPane, taskId } = props;
  const { t } = useTranslation("session");
  const beside = useAppStore((state) =>
    state.mcpAppTabs.some((tab) => tab.reference.viewId === reference.viewId),
  );
  // A view opens beside its task's tab. Until that tab is restored (or when
  // the transcript shows outside one), there is nothing to open it beside.
  const taskTabOpen = useAppStore((state) => state.openTaskTabIds.includes(taskId));
  const close = () => useAppStore.getState().closeMcpAppTab(reference.viewId);
  const open = () => {
    useAppStore.getState().openMcpAppTab({ reference, taskId, toolUseId: props.toolUseId });
    paneHost.openSurface({ kind: "mcp-app", viewId: reference.viewId }, {
      activate: false,
      position: { referencePanelId: buildPanePanelId({ kind: "task", taskId }), direction: "right" },
    });
  };

  if (!inPane && beside) {
    return (
      <div className={sx(styles.header, styles.notice)} data-mcp-app-placeholder={reference.viewId}>
        <span className={sx(styles.title)}>{t("mcpAppView.openedBesideTask")}</span>
        <Button type="button" size="xs" variant="quiet" onClick={close}>
          {t("mcpAppView.showHere")}
        </Button>
      </div>
    );
  }

  return <McpAppFrame {...props} onOpenBeside={inPane || !taskTabOpen ? undefined : open} />;
}, (previous, next) =>
  previous.reference.viewId === next.reference.viewId &&
  previous.taskId === next.taskId &&
  previous.toolUseId === next.toolUseId &&
  previous.textResult === next.textResult &&
  previous.inPane === next.inPane,
);

function McpAppFrame(props: McpAppViewProps & { onOpenBeside?: () => void }) {
  useTranslation();
  const { reference, taskId, toolUseId, textResult, inPane } = props;
  const [textOpen, setTextOpen] = useState(false);
  const { status: copyStatus, copied, copy: copyText } = useClipboardCopy(COPIED_MS);
  const bridge = typeof window === "undefined" ? undefined : window.api?.mcpApp;
  // The desktop preload serves the render scheme; the browser preview does not.
  const hasScheme = typeof window !== "undefined" && Boolean(window.api?.inlineRender);
  const [view, setView] = useState<McpAppViewDescription | null>(null);
  const [availability, setAvailability] = useState<Availability>(
    bridge ? "checking" : "unavailable",
  );
  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    void bridge
      .describe({ viewId: reference.viewId })
      .then((result) => {
        if (cancelled) return;
        if (result.ok && result.exists && canShow(result.view, hasScheme)) {
          setView(result.view);
          if (mcpAppViewLacksData(result.view)) setTextOpen(true);
          setAvailability("ready");
        } else {
          setAvailability(result.ok && !result.exists ? "missing" : "unavailable");
        }
      })
      .catch(() => {
        if (!cancelled) setAvailability("missing");
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, hasScheme, reference.viewId]);

  const theme = useInlineRenderTheme();
  const themeRef = useRef<InlineRenderTheme>(theme);
  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);
  const [displayMode, setDisplayMode] = useState<McpAppDisplayMode>("inline");
  const displayModeRef = useRef<McpAppDisplayMode>("inline");
  const [height, setHeight] = useState(INLINE_RENDER_DEFAULT_HEIGHT);

  // One question at a time: a view that asks again while the reader is still
  // deciding is refused rather than stacking prompts.
  const [confirmRequest, setConfirmRequest] = useState<McpAppConfirmRequest | null>(null);
  const confirmResolveRef = useRef<((allowed: boolean) => void) | null>(null);
  const askReader = useCallback((request: McpAppConfirmRequest) => {
    if (confirmResolveRef.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      confirmResolveRef.current = resolve;
      setConfirmRequest(request);
    });
  }, []);
  const resolveConfirm = useCallback((allowed: boolean) => {
    const resolve = confirmResolveRef.current;
    confirmResolveRef.current = null;
    setConfirmRequest(null);
    resolve?.(allowed);
  }, []);
  useEffect(() => () => confirmResolveRef.current?.(false), []);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const sessionRef = useRef<McpAppHostSession | null>(null);

  // One host session per frame document. It is created before the view's
  // scripts can run, so the view's `ui/initialize` is never missed.
  useLayoutEffect(() => {
    if (availability !== "ready" || !view || !bridge) return;
    const frame = frameRef.current;
    if (!frame) return;
    const session = createMcpAppHostSession({
      capabilities: view.capabilities,
      csp: view.csp,
      permissions: view.permissions,
      toolInput: view.toolInput,
      toolResult: view.toolResult,
      appTools: view.appTools,
      hostContext: () =>
        buildMcpAppHostContext({
          theme: themeRef.current,
          displayMode: displayModeRef.current,
          maxHeight: inPane
            ? frame.clientHeight
            : displayModeRef.current === "fullscreen" ? window.innerHeight : INLINE_RENDER_MAX_HEIGHT,
          width: frame.clientWidth,
          locale: i18n.language,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          platform: hasScheme ? "desktop" : "web",
          tool: { name: view.tool, callId: toolUseId },
        }),
      post: (message) => frame.contentWindow?.postMessage(message, "*"),
      handlers: {
        openLink: (url) => {
          // A view may only open a link the reader just clicked in this frame.
          const activation = navigator.userActivation;
          if (document.activeElement !== frame || (activation && !activation.isActive)) {
            return false;
          }
          const openExternal = window.api?.shell?.openExternal;
          if (openExternal) {
            void openExternal({ url });
          } else {
            window.open(url, "_blank", "noopener,noreferrer");
          }
          return true;
        },
        requestDisplayMode: (mode) => {
          if (inPane) return "inline";
          displayModeRef.current = mode;
          setDisplayMode(mode);
          return mode;
        },
        sendMessage: async (text) => {
          if (!(await askReader({ kind: "message", server: view.server, text }))) return false;
          const result = await useAppStore.getState().sendUserMessage({
            taskId,
            content: text,
            // Never steered into a running turn: it waits its turn like any queued message.
            submitIntent: "queue",
            preservePromptDraft: true,
            turnOrigin: "conversation",
          });
          const sent = result.status === "queued" || result.status === "started" || result.status === "run-started";
          if (!sent) toast.error(i18n.t("session:mcpAppView.messageFailed"));
          return sent;
        },
        updateModelContext: (text) =>
          setMcpAppModelContext({
            taskId,
            viewId: reference.viewId,
            server: view.server,
            tool: view.tool,
            text,
          }),
        confirmToolCall: ({ tool, arguments: args }) =>
          askReader({ kind: "tool", server: view.server, tool: tool.title ?? tool.name, arguments: args }),
        callTool: async ({ name, arguments: args }) => {
          const response = await bridge.request({
            viewId: reference.viewId,
            method: "tools/call",
            params: { name, arguments: args },
          });
          if (!response.ok) throw new Error(response.error);
          return response.result;
        },
        readResource: async (uri) => {
          const response = await bridge.request({
            viewId: reference.viewId,
            method: "resources/read",
            params: { uri },
          });
          if (!response.ok) throw new Error(response.error);
          return response.result;
        },
        sizeChanged: ({ height: next }) => setHeight(clampInlineRenderHeight(next)),
      },
    });
    sessionRef.current = session;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      session.receive(event.data);
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      void session.teardown("The view was closed.");
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [askReader, availability, bridge, hasScheme, inPane, reference.viewId, taskId, toolUseId, view]);

  useEffect(() => {
    sessionRef.current?.updateHostContext({
      theme: theme.appearance === "dark" ? "dark" : "light",
      styles: { variables: buildMcpAppStyleVariables(theme) },
    });
  }, [theme]);

  const slotRef = useRef<HTMLDivElement>(null);
  const [heldHeight, setHeldHeight] = useState(0);
  const fullscreen = displayMode === "fullscreen";
  const changeDisplayMode = useCallback((mode: McpAppDisplayMode) => {
    if (mode === displayModeRef.current) return;
    if (mode === "fullscreen") setHeldHeight(slotRef.current?.getBoundingClientRect().height ?? 0);
    displayModeRef.current = mode;
    setDisplayMode(mode);
    sessionRef.current?.updateHostContext({ displayMode: mode });
  }, []);
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") changeDisplayMode("inline");
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [changeDisplayMode, fullscreen]);

  const frameSrc = useMemo(
    () => (hasScheme ? buildMcpAppViewUrl(reference.viewId) : undefined),
    [hasScheme, reference.viewId],
  );
  const frameSrcDoc = useMemo(
    () => (!hasScheme && view?.html ? buildMcpAppSrcdoc(view.html, view.csp) : undefined),
    [hasScheme, view],
  );
  const title = i18n.t("session:mcpAppView.title", { tool: reference.tool, server: reference.server });
  const textLabel = textOpen
    ? i18n.t("session:mcpAppView.hideText")
    : i18n.t("session:mcpAppView.showText");
  const toggleLabel = fullscreen
    ? i18n.t("session:mcpAppView.exitFullscreen")
    : i18n.t("session:mcpAppView.fullscreen");

  return (
    <div ref={slotRef} {...stylex.props(styles.slot, inPane && styles.paneSlot, fullscreen && dynamic.slotHeld(heldHeight))}>
      {fullscreen ? (
        <div
          aria-hidden
          className={sx(overlaySurface.backdrop, layers.lightbox)}
          style={expandedNoDragStyle}
          onClick={() => changeDisplayMode("inline")}
        />
      ) : null}
      <figure
        className={sx(styles.figure, inPane && styles.paneFigure, fullscreen && [styles.figureExpanded, layers.lightbox])}
        style={fullscreen ? expandedNoDragStyle : undefined}
        aria-label={title}
        data-mcp-app-view={reference.viewId}
      >
        <figcaption className={sx(styles.header, fullscreen && styles.headerExpanded)}>
          <span className={sx(styles.title)} title={title}>
            {title}
          </span>
          <span className={sx(styles.actions)}>
            {textResult ? (
              <Tooltip content={textLabel}>
                <Button
                  aria-label={textLabel}
                  aria-pressed={textOpen}
                  iconOnly
                  size="xs"
                  type="button"
                  variant="quiet"
                  onClick={() => setTextOpen((open) => !open)}
                >
                  <FileText aria-hidden />
                </Button>
              </Tooltip>
            ) : null}
            {!inPane && !fullscreen && hasScheme && availability === "ready" && props.onOpenBeside ? (
              <Tooltip content={i18n.t("session:mcpAppView.openBesideTask")}>
                <Button
                  aria-label={i18n.t("session:mcpAppView.openBesideTask")}
                  disabled={confirmRequest !== null}
                  iconOnly
                  size="xs"
                  type="button"
                  variant="quiet"
                  onClick={props.onOpenBeside}
                >
                  <PanelRightOpen aria-hidden />
                </Button>
              </Tooltip>
            ) : null}
            {!inPane ? <Tooltip content={toggleLabel}>
              <Button
                aria-label={toggleLabel}
                aria-pressed={fullscreen}
                iconOnly
                size="xs"
                type="button"
                variant="quiet"
                onClick={() => changeDisplayMode(fullscreen ? "inline" : "fullscreen")}
              >
                {fullscreen ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
              </Button>
            </Tooltip> : null}
          </span>
        </figcaption>
        <div className={sx(styles.canvas, (fullscreen || inPane) && styles.canvasExpanded)}>
          {availability === "ready" && view ? (
            <iframe
              ref={frameRef}
              title={title}
              src={frameSrc}
              srcDoc={frameSrcDoc}
              sandbox={INLINE_RENDER_FRAME_SANDBOX}
              referrerPolicy="no-referrer"
              allow={buildMcpAppFrameAllow(view.permissions)}
              {...stylex.props(
                styles.frame,
                fullscreen || inPane ? styles.frameExpanded : dynamic.frameHeight(height),
                dynamic.colorScheme(theme.appearance),
              )}
            />
          ) : (
            <p className={sx(styles.notice)}>
              {availability === "checking"
                ? i18n.t("session:mcpAppView.loading")
                : availability === "missing"
                  ? i18n.t("session:mcpAppView.missing")
                  : i18n.t("session:mcpAppView.unavailable")}
            </p>
          )}
          {textOpen && textResult ? (
            <div className={sx(styles.source, fullscreen && styles.sourceExpanded)}>
              <pre className={sx(styles.sourceText)}>{textResult}</pre>
              <Button size="xs" type="button" variant="quiet" onClick={() => void copyText(textResult)}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied ? i18n.t("session:inlineRender.copied") : i18n.t("session:inlineRender.copy")}
              </Button>
              <ClipboardCopyAnnouncement status={copyStatus} />
            </div>
          ) : null}
        </div>
      </figure>
      <McpAppViewConfirm request={confirmRequest} onResolve={resolveConfirm} />
    </div>
  );
}
