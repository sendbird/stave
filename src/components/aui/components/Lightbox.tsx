import { i18n, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import * as React from "react";

import {
  DialogBackdrop,
  DialogClose,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from "../headless/dialog";
import { vars } from "../tokens/tokens.stylex";
import { cx, sx } from "../utils/stylex";
import { Button } from "./Button";
import { VisuallyHidden } from "./VisuallyHidden";

export type LightboxMediaType = "image" | "video";

export type LightboxMedia = {
  /** Accessible alternative text and the lightbox title. */
  alt: string;
  caption?: React.ReactNode;
  /** Media source URL. */
  src: string;
  /** @default "image" */
  type?: LightboxMediaType;
};

export type LightboxProps = {
  /** Space occupied by host controls in the upper left, in CSS pixels. */
  protectedCorner?: { width: number; height: number; below?: boolean };
  className?: string;
  title?: string;
  closeLabel?: string;
  testId?: string;
  actions?: React.ReactNode;
  emptyLabel?: string;
  /** Enable image zoom controls, double-click zoom, and drag-to-pan. */
  hasZoom?: boolean;
  /** Controlled gallery index. Omit for internally managed navigation. */
  index?: number;
  /** One item, or a gallery with previous/next navigation. */
  media: LightboxMedia | readonly LightboxMedia[];
  /** Called when gallery navigation changes the active item. */
  onIndexChange?: (index: number) => void;
  /** Called when the overlay opens or closes. */
  onOpenChange: (open: boolean) => void;
  /** Controlled open state. */
  open: boolean;
};

type ViewState = { scale: number; x: number; y: number };

const DEFAULT_VIEW: ViewState = { scale: 1, x: 0, y: 0 };
const MIN_SCALE = 1;
const MAX_SCALE = 4;
const SCALE_STEP = 0.5;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Full-viewport media viewer for images and video. The Base UI Dialog layer
 * owns focus trapping, Escape/outside dismissal, scroll lock, and focus
 * restoration; Lightbox adds gallery navigation and optional image zoom/pan.
 */
export function Lightbox({
  className, title, closeLabel = i18n.t("ui:lightbox.closeLightbox"), testId,
  protectedCorner, actions, emptyLabel,
  hasZoom = false,
  index,
  media,
  onIndexChange,
  onOpenChange,
  open,
}: LightboxProps) {
  useTranslation();
  const items: readonly LightboxMedia[] = Array.isArray(media)
    ? media
    : [media as LightboxMedia];
  const [internalIndex, setInternalIndex] = React.useState(0);
  const lastIndex = Math.max(0, items.length - 1);
  const activeIndex = clamp(index ?? internalIndex, 0, lastIndex);
  const current = items[activeIndex];
  const [view, setView] = React.useState<ViewState>(DEFAULT_VIEW);
  const [dragging, setDragging] = React.useState(false);
  const mediaRef = React.useRef<HTMLImageElement | null>(null);
  const dragRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    viewX: number;
    viewY: number;
  } | null>(null);

  const setActiveIndex = React.useCallback(
    (nextIndex: number) => {
      if (items.length === 0) return;
      const next = clamp(nextIndex, 0, items.length - 1);
      if (index === undefined) setInternalIndex(next);
      onIndexChange?.(next);
    },
    [index, items.length, onIndexChange],
  );

  React.useEffect(() => {
    setView(DEFAULT_VIEW);
    setDragging(false);
    dragRef.current = null;
  }, [activeIndex, open]);

  const clampPan = React.useCallback((x: number, y: number, scale: number) => {
    const element = mediaRef.current;
    if (!element || scale <= MIN_SCALE) return { x: 0, y: 0 };
    const maxX = (element.offsetWidth * (scale - 1)) / 2;
    const maxY = (element.offsetHeight * (scale - 1)) / 2;
    return {
      x: clamp(x, -maxX, maxX),
      y: clamp(y, -maxY, maxY),
    };
  }, []);

  const setScale = React.useCallback(
    (nextScale: number) => {
      setView((currentView) => {
        const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
        const pan = clampPan(currentView.x, currentView.y, scale);
        return { scale, ...pan };
      });
    },
    [clampPan],
  );

  const resetView = React.useCallback(() => setView(DEFAULT_VIEW), []);
  const canZoom = hasZoom && Boolean(current?.src) && current?.type !== "video";
  const gallery = items.length > 1;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLVideoElement) return;
    if (gallery && event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIndex(activeIndex - 1);
    } else if (gallery && event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIndex(activeIndex + 1);
    } else if (gallery && event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (gallery && event.key === "End") {
      event.preventDefault();
      setActiveIndex(lastIndex);
    } else if (canZoom && (event.key === "+" || event.key === "=")) {
      event.preventDefault();
      setScale(view.scale + SCALE_STEP);
    } else if (canZoom && event.key === "-") {
      event.preventDefault();
      setScale(view.scale - SCALE_STEP);
    } else if (canZoom && event.key === "0") {
      event.preventDefault();
      resetView();
    }
  };

  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!canZoom || view.scale <= MIN_SCALE) return;
    event.preventDefault();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      viewX: view.x,
      viewY: view.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const movePan = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const pan = clampPan(
      drag.viewX + event.clientX - drag.startX,
      drag.viewY + event.clientY - drag.startY,
      view.scale,
    );
    setView((currentView) => ({ ...currentView, ...pan }));
  };

  const endPan = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  };

  return (
    <DialogRoot onOpenChange={onOpenChange} open={open}>
      <DialogPortal>
        <DialogBackdrop
          className={cx(sx(styles.backdrop), "atelier-motion-backdrop", className)}
        />
        <DialogPopup
          className={cx(sx(styles.popup), "atelier-motion-fullscreen", className)}
          data-testid={testId}
          onKeyDown={handleKeyDown}
        >
          <header {...stylex.props(styles.header, protectedCorner && (protectedCorner.below
            ? styles.belowCorner(protectedCorner.height)
            : styles.clearCorner(protectedCorner.width, protectedCorner.height)))}>
            <div className={sx(styles.headingGroup)}>
              <DialogTitle className={sx(styles.title)}>
                {title || current?.alt || i18n.t("ui:lightbox.mediaViewer")}
              </DialogTitle>
              {gallery ? (
                <span className={sx(styles.counter)}>
                  {activeIndex + 1} / {items.length}
                </span>
              ) : null}
            </div>
            <div className={sx(styles.headerActions)}>
              {canZoom ? (
                <div aria-label={i18n.t("ui:lightbox.zoomControls")} className={sx(styles.toolbar)}>
                  <Button
                    aria-label={i18n.t("ui:lightbox.zoomOut")}
                    disabled={view.scale <= MIN_SCALE}
                    onClick={() => setScale(view.scale - SCALE_STEP)}
                    iconOnly
                    size="sm"
                    variant="quiet"
                  >
                    <ZoomOut aria-hidden />
                  </Button>
                  <Button
                    aria-label={i18n.t("ui:lightbox.resetZoom")}
                    className={sx(styles.zoomReadout)}
                    disabled={view.scale === MIN_SCALE}
                    onClick={resetView}
                    size="sm"
                    variant="quiet"
                  >
                    {Math.round(view.scale * 100)}%
                  </Button>
                  <Button
                    aria-label={i18n.t("ui:lightbox.zoomIn")}
                    disabled={view.scale >= MAX_SCALE}
                    onClick={() => setScale(view.scale + SCALE_STEP)}
                    iconOnly
                    size="sm"
                    variant="quiet"
                  >
                    <ZoomIn aria-hidden />
                  </Button>
                </div>
              ) : null}
              {actions}
              <DialogClose
                render={
                  <Button
                    aria-label={closeLabel}
                    xstyle={canZoom ? styles.zoomClose : undefined}
                    iconOnly
                    size="sm"
                    variant="secondary"
                  />
                }
              >
                <X aria-hidden />
              </DialogClose>
            </div>
          </header>

          <div className={sx(styles.stage)}>
            {current?.src ? (
              <div
                className={sx(
                  styles.mediaSurface,
                  canZoom && view.scale > MIN_SCALE && styles.mediaZoomed,
                  dragging && styles.mediaDragging,
                )}
                onClick={(event) => {
                  if (
                    event.target === event.currentTarget &&
                    view.scale === MIN_SCALE
                  ) {
                    onOpenChange(false);
                  }
                }}
                onDoubleClick={() => {
                  if (canZoom) {
                    if (view.scale > MIN_SCALE) resetView();
                    else {
                      const image = mediaRef.current;
                      const nativeScale = image instanceof HTMLImageElement && image.clientWidth > 0
                        ? image.naturalWidth / image.clientWidth
                        : 1;
                      setScale(nativeScale > 1 ? nativeScale : 2);
                    }
                  }
                }}
                onPointerCancel={endPan}
                onPointerDown={startPan}
                onPointerMove={movePan}
                onPointerUp={endPan}
              >
                {current.type === "video" ? (
                  <video
                    aria-label={current.alt}
                    className={sx(styles.media)}
                    controls
                    src={current.src}
                  />
                ) : (
                  <img key={activeIndex}
                    alt={current.alt}
                    className={sx(styles.media, styles.mediaMotion)}
                    draggable={false}
                    ref={mediaRef}
                    src={current.src}
                    style={{
                      transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
                    }}
                  />
                )}
              </div>
            ) : (
              <p role="status" className={sx(styles.empty)}>{emptyLabel ?? i18n.t("ui:lightbox.noMediaToDisplay")}</p>
            )}

            {gallery ? (
              <>
                <span className={sx(styles.previous)}>
                  <Button
                    aria-label={i18n.t("ui:lightbox.previousMedia")}
                    disabled={activeIndex === 0}
                    onClick={() => setActiveIndex(activeIndex - 1)}
                    iconOnly
                    size="lg"
                    variant="secondary"
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                </span>
                <span className={sx(styles.next)}>
                  <Button
                    aria-label={i18n.t("ui:lightbox.nextMedia")}
                    disabled={activeIndex === lastIndex}
                    onClick={() => setActiveIndex(activeIndex + 1)}
                    iconOnly
                    size="lg"
                    variant="secondary"
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </span>
              </>
            ) : null}
          </div>

          {current?.caption ? (
            <DialogDescription className={sx(styles.caption)}>
              {current.caption}
            </DialogDescription>
          ) : null}
          <VisuallyHidden aria-live="polite">
            {current
              ? i18n.t("ui:lightbox.showingMedia", { alt: current.alt, position: gallery ? i18n.t("ui:lightbox.galleryPosition", { current: activeIndex + 1, total: items.length }) : "" })
              : i18n.t("ui:lightbox.noMediaToDisplay")}
          </VisuallyHidden>
        </DialogPopup>
      </DialogPortal>
    </DialogRoot>
  );
}

const styles = stylex.create({
  backdrop: {
    backgroundColor: vars["--aui-color-overlay"],
    inset: 0,
    position: "fixed",
    zIndex: vars["--aui-z-index-overlay"],
  },
  popup: {
    backgroundColor: vars["--aui-color-canvas"],
    boxShadow: vars["--aui-elevation-flat"],
    color: vars["--aui-color-text"],
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto minmax(0, 1fr) auto",
    inset: 0,
    minBlockSize: 0,
    minInlineSize: 0,
    outline: "none",
    position: "fixed",
    zIndex: vars["--aui-z-index-modal"],
  },
  header: {
    alignItems: { default: "center", "@media (max-width: 32rem)": "stretch" },
    flexDirection: { default: "row", "@media (max-width: 32rem)": "column" },
    minInlineSize: 0,
    display: "flex",
    gap: vars["--aui-space-16"],
    justifyContent: "space-between",
    paddingBlock: vars["--aui-space-12"],
    paddingInline: vars["--aui-space-20"],
  },
  // Share a center line with native controls. Narrow windows reserve a separate row.
  clearCorner: (width: number, height: number) => ({
    minBlockSize: height,
    paddingLeft: { default: width, "@media (max-width: 32rem)": vars["--aui-space-20"] },
    paddingTop: { default: 0, "@media (max-width: 32rem)": height },
    paddingBottom: { default: 0, "@media (max-width: 32rem)": vars["--aui-space-12"] },
  }),
  belowCorner: (height: number) => ({ paddingTop: height }),
  headingGroup: {
    alignItems: "baseline",
    display: "flex",
    gap: vars["--aui-space-8"],
    minInlineSize: 0,
  },
  title: {
    minInlineSize: 0,
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"],
    fontWeight: vars["--aui-font-weight-medium"],
    lineHeight: vars["--aui-line-height-tight"],
    margin: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  counter: {
    color: vars["--aui-color-text-muted"],
    flexShrink: 0,
    fontSize: vars["--aui-font-size-caption"],
  },
  headerActions: {
    justifyContent: "flex-end",
    alignItems: "center",
    display: "flex",
    flexShrink: 0,
    gap: vars["--aui-space-8"],
  },
  toolbar: {
    alignItems: "center",
    backgroundColor: vars["--aui-color-surface-raised"],
    borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-control"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    boxShadow: vars["--aui-elevation-lift"],
    display: "flex",
    gap: vars["--aui-space-4"],
    padding: vars["--aui-space-4"],
  },
  // Match the zoom group's outer box while keeping all three glyphs at sm.
  zoomClose: {
    aspectRatio: "1",
    inlineSize: {
      default: `calc(${vars["--aui-control-height-sm"]} + 2 * (${vars["--aui-space-4"]} + ${vars["--aui-border-width-hairline"]}))`,
      "@media (pointer: coarse)": `calc(${vars["--aui-control-height-xl"]} + 2 * (${vars["--aui-space-4"]} + ${vars["--aui-border-width-hairline"]}))`,
    },
  },
  zoomReadout: {
    minInlineSize: vars["--aui-control-height-lg"],
  },
  stage: {
    alignItems: "center",
    backgroundColor: vars["--aui-color-canvas-subtle"],
    display: "flex",
    justifyContent: "center",
    minBlockSize: 0,
    minInlineSize: 0,
    overflow: "hidden",
    paddingBlock: vars["--aui-space-16"],
    paddingInline: {
      default: vars["--aui-space-64"],
      "@media (max-width: 640px)": vars["--aui-space-16"],
    },
    position: "relative",
  },
  mediaSurface: {
    alignItems: "center",
    blockSize: "100%",
    display: "flex",
    inlineSize: "100%",
    justifyContent: "center",
    minBlockSize: 0,
    minInlineSize: 0,
    overflow: "hidden",
    touchAction: "auto",
  },
  mediaZoomed: {
    cursor: "grab",
    touchAction: "none",
  },
  mediaDragging: {
    cursor: "grabbing",
  },
  media: {
    blockSize: "auto",
    maxBlockSize: "100%",
    maxInlineSize: "100%",
    objectFit: "contain",
    transformOrigin: "center",
  },
  mediaMotion: {
    transitionDuration: {
      default: vars["--aui-motion-duration-quick"],
      "@media (prefers-reduced-motion: reduce)": "0ms",
    },
    transitionProperty: "transform",
    transitionTimingFunction: vars["--aui-motion-ease-standard"],
  },
  previous: {
    insetBlockStart: "50%",
    insetInlineStart: vars["--aui-space-16"],
    position: "absolute",
    transform: "translateY(-50%)",
  },
  next: {
    insetBlockStart: "50%",
    insetInlineEnd: vars["--aui-space-16"],
    position: "absolute",
    transform: "translateY(-50%)",
  },
  caption: {
    backgroundColor: vars["--aui-color-surface-raised"],
    borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-control"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    boxShadow: vars["--aui-elevation-lift"],
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
    marginBlockEnd: vars["--aui-space-16"],
    marginBlockStart: 0,
    marginInline: "auto",
    maxInlineSize: `min(640px, calc(100dvw - ${vars["--aui-space-32"]}))`,
    paddingBlock: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
    textAlign: "center",
  },
  empty: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-body"],
  },
});
