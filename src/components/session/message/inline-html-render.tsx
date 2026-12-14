import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { Check, Code2, Copy, Download, Maximize2, MessageSquarePlus, Minimize2, RotateCw, X } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { overlaySurface } from "@/components/aui/recipes/overlay-surface";
import { sx } from "@/components/aui/utils/stylex";
import { useConversationFrameHost } from "@/components/ai-elements/conversation";
import { toast } from "@/components/ui";
import {
  buildInlineRenderHostContextMessage,
  buildInlineRenderSrcdoc,
  buildInlineRenderThemeFragment,
  buildInlineRenderUrl,
  INLINE_RENDER_FRAME_SANDBOX,
  normalizeInlineRenderNetworkPolicy,
  readInlineRenderInputHtml,
  type InlineRenderReference,
} from "@/lib/inline-render/inline-render";
import { inlineRenderViewMemory } from "@/lib/inline-render/inline-render-frame-pool";
import {
  buildInlineRenderCommentMode,
  InlineRenderCommentAttachmentSchema,
  type InlineRenderCommentTarget,
} from "@/lib/inline-render/inline-render-comment";
import { InlineRenderCommentEditor } from "./inline-render-comment-editor";
import { layers } from "@/lib/ui-layers.stylex";
import { useAppStore } from "@/store/app.store";
import { inlineRenderContextRuntime } from "@/store/inline-render-context-runtime";
import { expandedNoDragStyle, inlineHtmlRenderStyles as styles } from "./inline-html-render.styles";
import { ClipboardCopyAnnouncement } from "@/components/system/ClipboardCopyAnnouncement";
import { useClipboardCopy } from "@/hooks/use-clipboard-copy";
import { InlineRenderMessageConfirmDialog } from "./inline-render-message-confirm";
import { useInlineRenderTheme } from "./inline-render-theme";
import { useInlineRenderFrameBridge, useInlineRenderFrameSlot } from "./use-inline-render-frame";

const COPIED_MS = 1_500;

const dynamic = stylex.create({
  frameHeight: (height: number) => ({ blockSize: `${height}px` }),
  colorScheme: (scheme: "light" | "dark") => ({ colorScheme: scheme }),
  slotHeld: (height: number) => ({ minBlockSize: `${height}px` }),
});

type Availability = "checking" | "ready" | "missing" | "unavailable";

/**
 * One page an agent published with `stave_render_html`, shown in the
 * conversation. The page is served by the main process from its own scheme
 * and runs in a sandboxed frame; this component sizes it, keeps its theme
 * current, and answers what a page may ask (`useInlineRenderFrameBridge`):
 * report its height, open a link the reader clicked, send a message the
 * reader confirms, and report state for the agent's next turn.
 *
 * The frame is mounted only near the viewport and within the window's live
 * frame cap (`useInlineRenderFrameSlot`); otherwise the block keeps the
 * page's last height with no frame in it.
 *
 * Without the desktop bridge (the browser-only preview) the page is built
 * from the tool call's input instead, with the same bootstrap and a `<meta>`
 * CSP.
 */
export const InlineHtmlRender = memo(function InlineHtmlRender(props: {
  reference: InlineRenderReference;
  taskId: string;
  turnId?: string;
  readOnly?: boolean;
  toolInput?: string;
  preview?: boolean;
}) {
  useTranslation();
  const { reference, taskId } = props;
  const bridge = typeof window === "undefined" ? undefined : window.api?.inlineRender;
  const networkPolicy = useAppStore((state) =>
    normalizeInlineRenderNetworkPolicy(state.settings.inlineRenderNetworkPolicy),
  );
  const theme = useInlineRenderTheme();
  const themeRef = useRef(theme);
  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  const fallbackHtml = useMemo(
    () => (bridge ? null : readInlineRenderInputHtml(props.toolInput)),
    [bridge, props.toolInput],
  );
  const [attempt, setAttempt] = useState(0);
  const [availability, setAvailability] = useState<Availability>(() =>
    bridge ? "checking" : fallbackHtml ? "ready" : "unavailable",
  );
  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    void bridge
      .describe({ renderId: reference.renderId })
      .then((result) => {
        if (!cancelled) setAvailability(result.ok && result.exists ? "ready" : "missing");
      })
      .catch(() => {
        if (!cancelled) setAvailability("missing");
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, reference.renderId, attempt]);

  // The URL is built once per page and policy: a new theme travels as a
  // message, so a theme change never reloads the page and loses its state.
  const frameSrc = useMemo(
    () =>
      bridge
        ? `${buildInlineRenderUrl({ renderId: reference.renderId, networkPolicy })}${buildInlineRenderThemeFragment(themeRef.current)}`
        : undefined,
    [bridge, reference.renderId, networkPolicy],
  );
  const frameSrcDoc = useMemo(
    () => (!bridge && fallbackHtml ? buildInlineRenderSrcdoc(fallbackHtml, networkPolicy) : undefined),
    [bridge, fallbackHtml, networkPolicy],
  );

  // Height and expansion outlive the block, so a remounted block keeps its
  // place instead of jumping back to the height the agent first guessed.
  const [height, setHeight] = useState(
    () => inlineRenderViewMemory.get(reference.renderId).height ?? reference.height,
  );
  const [expanded, setExpandedState] = useState(
    () => inlineRenderViewMemory.get(reference.renderId).expanded === true,
  );
  const [heldHeight, setHeldHeight] = useState(0);
  const slotRef = useRef<HTMLDivElement>(null);
  const setExpanded = useCallback(
    (next: boolean) => {
      if (next) setHeldHeight(slotRef.current?.getBoundingClientRect().height ?? 0);
      inlineRenderViewMemory.set(reference.renderId, { expanded: next });
      setExpandedState(next);
    },
    [reference.renderId],
  );
  const toggleExpanded = useCallback(() => setExpanded(!expanded), [expanded, setExpanded]);
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [expanded, setExpanded]);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const frameHost = useConversationFrameHost();
  const [pickId, setPickId] = useState<string | null>(null);
  const [target, setTarget] = useState<InlineRenderCommentTarget | null>(null);
  const commentWorkspace = useRef<string | null>(null);
  const resetComment = () => {
    setPickId(null);
    setTarget(null);
    commentWorkspace.current = null;
  };
  const addComment = (comment: string) => {
    const store = useAppStore.getState();
    if (!target || !commentWorkspace.current || store.activeWorkspaceId !== commentWorkspace.current ||
        !store.openTaskTabIds.includes(taskId) || !store.tasks.some((task) => task.id === taskId)) return;
    const attachment = InlineRenderCommentAttachmentSchema.safeParse({
      kind: "inline-render-comment",
      id: crypto.randomUUID(),
      renderId: reference.renderId,
      title: reference.title,
      turnId: props.turnId ?? null,
      target,
      comment,
    });
    if (!attachment.success) return;
    const attachments = store.promptDraftByTask[taskId]?.attachments ?? [];
    store.updatePromptDraft({ taskId, patch: { attachments: [...attachments, attachment.data] } });
    resetComment();
  };
  const onSize = useCallback(
    (next: number) => {
      inlineRenderViewMemory.set(reference.renderId, { height: next });
      setHeight(next);
    },
    [reference.renderId],
  );
  const touchRef = useRef<() => void>(() => {});
  const onUse = useCallback(() => touchRef.current(), []);
  const { messageRequest, confirmMessage, declineMessage } = useInlineRenderFrameBridge({
    frameRef,
    renderId: reference.renderId,
    taskId,
    title: reference.title,
    readOnly: props.readOnly,
    onSize,
    onScrollIntent: frameHost?.markUserScrollIntent,
    onUse,
    onCommentTarget: ({ requestId, selector, snippet }) => {
      if (requestId !== pickId) return;
      setPickId(null);
      setTarget({ selector, snippet });
    },
  });
  // A frame waiting on the reader's answer stays live, so the answer reaches
  // the page that asked.
  const slot = useInlineRenderFrameSlot({
    slotRef,
    scrollContainer: frameHost?.scrollContainer ?? null,
    pinned: expanded || messageRequest !== null || pickId !== null || target !== null,
  });
  useEffect(() => {
    touchRef.current = slot.touch;
  }, [slot.touch]);

  const postHostState = () => {
    frameRef.current?.contentWindow?.postMessage(
      buildInlineRenderHostContextMessage(themeRef.current),
      "*",
    );
    frameRef.current?.contentWindow?.postMessage(buildInlineRenderCommentMode(pickId), "*");
  };
  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage(buildInlineRenderHostContextMessage(theme), "*");
  }, [theme]);
  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage(buildInlineRenderCommentMode(pickId), "*");
  }, [pickId]);

  const modelContext = useSyncExternalStore(
    useCallback(
      (listener: () => void) => inlineRenderContextRuntime.subscribe(reference.renderId, listener),
      [reference.renderId],
    ),
    () => inlineRenderContextRuntime.getSnapshot(reference.renderId),
    () => undefined,
  );
  useEffect(() => {
    void inlineRenderContextRuntime.load({ renderId: reference.renderId, taskId });
  }, [reference.renderId, taskId]);
  const clearModelContext = useCallback(
    () => inlineRenderContextRuntime.clear({ renderId: reference.renderId, taskId }),
    [reference.renderId, taskId],
  );

  const [sourceOpen, setSourceOpen] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const toggleSource = useCallback(() => {
    setSourceOpen((open) => !open);
    if (sourceOpen || source) return;
    setSource(null);
    if (!bridge) {
      setSource(fallbackHtml ?? "");
      return;
    }
    void bridge.readSource({ renderId: reference.renderId }).then((result) => {
      setSource(result.ok ? result.html : "");
    }).catch(() => setSource(""));
  }, [bridge, fallbackHtml, reference.renderId, source, sourceOpen]);

  const { status: copyStatus, copied, copy: copyText } = useClipboardCopy(COPIED_MS);
  const copySource = useCallback(() => {
    if (!source) return;
    void copyText(source);
  }, [copyText, source]);

  const save = useCallback(() => {
    if (!bridge) return;
    void bridge.saveAs({ renderId: reference.renderId }).then((result) => {
      if (result.ok) {
        toast.success(i18n.t("session:inlineRender.saved", { path: result.filePath }));
      } else if (!("canceled" in result)) {
        toast.error(i18n.t("session:inlineRender.saveFailed"));
      }
    });
  }, [bridge, reference.renderId]);

  const sourceLabel = sourceOpen
    ? i18n.t("session:inlineRender.hideSource")
    : i18n.t("session:inlineRender.viewSource");
  const expandLabel = expanded
    ? i18n.t("session:inlineRender.collapse")
    : i18n.t("session:inlineRender.expand");

  const retry = () => {
    setAvailability(bridge ? "checking" : fallbackHtml ? "ready" : "unavailable");
    setAttempt((value) => value + 1);
  };
  let body: ReactNode;
  if (availability !== "ready") {
    body = (
      <div className={sx(styles.notice)} role="status">
        {availability === "checking"
          ? i18n.t("session:inlineRender.loading")
          : availability === "missing"
            ? i18n.t("session:inlineRender.missing")
            : i18n.t("session:inlineRender.unavailable")}
        {availability === "missing" ? (
          <Button size="xs" type="button" variant="quiet" onClick={retry}>
            {i18n.t("session:inlineRender.retry")}
          </Button>
        ) : null}
      </div>
    );
  } else if (slot.live) {
    body = (
      <iframe
        key={`${networkPolicy}-${attempt}`}
        ref={frameRef}
        title={reference.title}
        src={frameSrc}
        srcDoc={frameSrcDoc}
        sandbox={INLINE_RENDER_FRAME_SANDBOX}
        referrerPolicy="no-referrer"
        allow=""
        loading="lazy"
        onLoad={postHostState}
        onError={() => setAvailability("missing")}
        {...stylex.props(
          styles.frame,
          expanded ? styles.frameExpanded : dynamic.frameHeight(height),
          props.preview && !expanded && styles.preview,
          dynamic.colorScheme(theme.appearance),
        )}
      />
    );
  } else {
    // Unmounted to save memory: the block keeps the page's height, and a
    // page held back only by the live cap can be brought back.
    body = (
      <div
        data-inline-render-paused=""
        {...stylex.props(styles.paused, dynamic.frameHeight(height), props.preview && !expanded && styles.preview)}
      >
        {slot.waiting ? (
          <>
            <span>{i18n.t("session:inlineRender.paused")}</span>
            <Button size="xs" type="button" variant="quiet" onClick={slot.touch}>
              {i18n.t("session:inlineRender.resume")}
            </Button>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div
      ref={slotRef}
      onPointerDown={slot.touch}
      {...stylex.props(styles.slot, expanded && dynamic.slotHeld(heldHeight))}
    >
      {expanded ? (
        <div
          aria-hidden
          className={sx(overlaySurface.backdrop, layers.lightbox)}
          style={expandedNoDragStyle}
          onClick={() => setExpanded(false)}
        />
      ) : null}
      <figure
        className={sx(styles.figure, expanded && [styles.figureExpanded, layers.lightbox])}
        style={expanded ? expandedNoDragStyle : undefined}
        aria-label={reference.title}
      >
        <figcaption className={sx(styles.header, expanded && styles.headerExpanded)}>
          <span className={sx(styles.title)} title={reference.title}>
            {reference.title}
          </span>
          <span className={sx(styles.actions)}>
            {modelContext && !props.readOnly ? (
              <Tooltip content={i18n.t("session:inlineRender.contextSharedHint")}>
                <Button
                  aria-label={i18n.t("session:inlineRender.clearContext")}
                  size="xs"
                  type="button"
                  variant="quiet"
                  onClick={clearModelContext}
                >
                  {i18n.t("session:inlineRender.contextShared")}
                  <X aria-hidden />
                </Button>
              </Tooltip>
            ) : null}
            {availability === "ready" && !props.readOnly ? (
              <IconAction
                label={i18n.t("session:inlineRender.comment")}
                pressed={pickId !== null || target !== null}
                onClick={() => {
                  if (pickId !== null || target) {
                    resetComment();
                  } else {
                    commentWorkspace.current = useAppStore.getState().activeWorkspaceId;
                    setPickId(crypto.randomUUID());
                  }
                }}
              >
                <MessageSquarePlus aria-hidden />
              </IconAction>
            ) : null}
            {availability === "ready" && !messageRequest && !pickId && !target ? (
              <IconAction label={i18n.t("session:inlineRender.retry")} onClick={retry}>
                <RotateCw aria-hidden />
              </IconAction>
            ) : null}
            <IconAction label={sourceLabel} pressed={sourceOpen} onClick={toggleSource}>
              <Code2 aria-hidden />
            </IconAction>
            {bridge ? (
              <IconAction label={i18n.t("session:inlineRender.save")} onClick={save}>
                <Download aria-hidden />
              </IconAction>
            ) : null}
            <IconAction label={expandLabel} pressed={expanded} onClick={toggleExpanded}>
              {expanded ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
            </IconAction>
          </span>
        </figcaption>
        <div className={sx(styles.canvas, expanded && styles.canvasExpanded)}>
          {pickId ? <p className={sx(styles.notice)} role="status">{i18n.t("session:inlineRender.pickCommentTarget")}</p> : null}
          {body}
          {target ? <InlineRenderCommentEditor target={target} onAdd={addComment} onCancel={resetComment} /> : null}
          {sourceOpen ? (
            <div className={sx(styles.source, expanded && styles.sourceExpanded)}>
              <pre className={sx(styles.sourceText)}>
                {source === null ? i18n.t("session:inlineRender.loading") : source || i18n.t("session:inlineRender.sourceUnavailable")}
              </pre>
              <Button
                size="xs"
                type="button"
                variant="quiet"
                disabled={!source}
                onClick={copySource}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied ? i18n.t("session:inlineRender.copied") : i18n.t("session:inlineRender.copy")}
              </Button>
              <ClipboardCopyAnnouncement status={copyStatus} />
            </div>
          ) : null}
        </div>
      </figure>
      <InlineRenderMessageConfirmDialog
        request={messageRequest}
        onConfirm={confirmMessage}
        onDecline={declineMessage}
      />
    </div>
  );
}, (previous, next) =>
  previous.reference.renderId === next.reference.renderId &&
  previous.reference.title === next.reference.title &&
  previous.reference.height === next.reference.height &&
  previous.taskId === next.taskId &&
  previous.turnId === next.turnId &&
  previous.readOnly === next.readOnly &&
  previous.preview === next.preview &&
  previous.toolInput === next.toolInput,
);

function IconAction(props: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={props.label}>
      <Button
        aria-label={props.label}
        aria-pressed={props.pressed}
        iconOnly
        size="xs"
        type="button"
        variant="quiet"
        onClick={props.onClick}
      >
        {props.children}
      </Button>
    </Tooltip>
  );
}
