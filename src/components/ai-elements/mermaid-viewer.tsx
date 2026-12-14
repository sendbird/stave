import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import * as stylex from "@stylexjs/stylex";
import { Code2, Maximize, Minus, Plus, Scan } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { Dialog } from "@/components/aui/components/Dialog";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import {
  actualSizeView,
  clampScale,
  DIAGRAM_ZOOM_STEP,
  fitView,
  viewForKey,
  zoomAt,
  zoomBy,
  type DiagramView,
  type Size,
} from "./mermaid-viewport";

function sizeOf(element: HTMLElement | null): Size {
  return element ? { width: element.clientWidth, height: element.clientHeight } : { width: 0, height: 0 };
}

/**
 * Draws the SVG at its natural size (the viewBox), so scale 1 is the size
 * Mermaid laid it out at; the inline diagram caps it to the column instead.
 */
function naturalSize(host: HTMLElement | null): Size {
  const svg = host?.querySelector("svg");
  if (!svg) return { width: 0, height: 0 };
  const box = svg.viewBox?.baseVal;
  const width = box && box.width > 0 ? box.width : svg.getBoundingClientRect().width;
  const height = box && box.height > 0 ? box.height : svg.getBoundingClientRect().height;
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.style.maxWidth = "none";
  return { width, height };
}

/**
 * The enlarged diagram: drag, wheel or arrow keys move it, the buttons, +/−
 * and Ctrl/⌘-wheel zoom it, and Fit shows it whole. "Show source" closes the
 * dialog and puts the source in the diagram's place. Closing returns focus to
 * the control that opened it (`finalFocus`).
 */
export function MermaidViewer(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sanitized SVG markup, with ids unique to this copy. */
  svg: string;
  onShowSource: () => void;
  finalFocus: (closeType: unknown) => HTMLElement | null;
}) {
  useTranslation();
  const hintId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const content = useRef<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<DiagramView>({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  const fit = useCallback(() => {
    setView(fitView(content.current, sizeOf(viewport.current)));
  }, []);

  // The popup mounts with the dialog; measure once it has a size.
  useLayoutEffect(() => {
    if (!props.open) return;
    let frame = 0;
    const measure = () => {
      if (!viewport.current || !canvas.current || viewport.current.clientWidth === 0) {
        frame = requestAnimationFrame(measure);
        return;
      }
      content.current = naturalSize(canvas.current);
      fit();
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [fit, props.open, props.svg]);

  // A wheel listener must not be passive to keep the page from scrolling.
  useEffect(() => {
    const element = viewport.current;
    if (!props.open || !element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = viewRef.current;
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect();
        setView(zoomAt(current, current.scale * Math.exp(-event.deltaY * 0.002), event.clientX - rect.left, event.clientY - rect.top));
      } else {
        setView({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY });
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  });

  const zoom = (factor: number) => setView((current) => zoomBy(current, factor, sizeOf(viewport.current)));
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    drag.current = { ...start, x: event.clientX, y: event.clientY };
    setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const percent = Math.round(clampScale(view.scale) * 100);

  return (
    <Dialog.Root open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup width="xl" finalFocus={props.finalFocus as never} data-mermaid-viewer="">
          <Dialog.Header>
            <Dialog.HeaderContent>
              <Dialog.Title>{i18n.t("composer:richContent.mermaidViewerTitle")}</Dialog.Title>
              <Dialog.Description id={hintId}>{i18n.t("composer:richContent.mermaidHint")}</Dialog.Description>
            </Dialog.HeaderContent>
            <Dialog.CloseButton aria-label={i18n.t("ui:dialog.close")} />
          </Dialog.Header>
          <Dialog.Body xstyle={styles.body}>
            <div className={sx(styles.toolbar)} role="toolbar" aria-label={i18n.t("composer:richContent.mermaidViewerTitle")}>
              <Button size="sm" variant="quiet" iconOnly aria-label={i18n.t("composer:richContent.mermaidZoomOut")}
                title={i18n.t("composer:richContent.mermaidZoomOut")} onClick={() => zoom(1 / DIAGRAM_ZOOM_STEP)}>
                <Minus aria-hidden />
              </Button>
              <span className={sx(styles.level)} aria-live="polite" data-mermaid-zoom="">
                {i18n.t("composer:richContent.mermaidZoomLevel", { percent })}
              </span>
              <Button size="sm" variant="quiet" iconOnly aria-label={i18n.t("composer:richContent.mermaidZoomIn")}
                title={i18n.t("composer:richContent.mermaidZoomIn")} onClick={() => zoom(DIAGRAM_ZOOM_STEP)}>
                <Plus aria-hidden />
              </Button>
              <Button size="sm" variant="quiet" onClick={fit}>
                <Scan aria-hidden />
                {i18n.t("composer:richContent.mermaidFit")}
              </Button>
              <Button size="sm" variant="quiet"
                onClick={() => setView((current) => actualSizeView(current, sizeOf(viewport.current)))}>
                <Maximize aria-hidden />
                {i18n.t("composer:richContent.mermaidActualSize")}
              </Button>
              <span className={sx(styles.spacer)} />
              <Button size="sm" variant="quiet" onClick={props.onShowSource}>
                <Code2 aria-hidden />
                {i18n.t("composer:richContent.mermaidShowSource")}
              </Button>
            </div>
            <div
              ref={viewport}
              className={sx(styles.viewport, focusRing.ringInset)}
              role="group"
              aria-label={i18n.t("composer:richContent.mermaidCanvas")}
              aria-describedby={hintId}
              tabIndex={0}
              data-mermaid-canvas=""
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={(event) => {
                if (event.altKey || event.ctrlKey || event.metaKey) return;
                const next = viewForKey(view, event.key, event.shiftKey, content.current, sizeOf(viewport.current));
                if (!next) return;
                event.preventDefault();
                setView(next);
              }}
            >
              <div
                ref={canvas}
                className={sx(styles.canvas)}
                style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
                // Sanitized SVG from a strict-mode render; see `drawDiagram` in mermaid-block.tsx.
                dangerouslySetInnerHTML={{ __html: props.svg }}
              />
            </div>
          </Dialog.Body>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const styles = stylex.create({
  body: {
    display: "grid",
    gap: vars["--aui-space-8"],
    minInlineSize: 0,
  },
  toolbar: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: vars["--aui-space-4"],
    minInlineSize: 0,
  },
  level: {
    minInlineSize: "3.5em",
    textAlign: "center",
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    fontVariantNumeric: "tabular-nums",
  },
  spacer: {
    flexGrow: 1,
  },
  viewport: {
    position: "relative",
    overflow: "hidden",
    blockSize: "min(70vh, 48rem)",
    minBlockSize: "16rem",
    borderColor: vars["--aui-color-border-subtle"],
    borderRadius: vars["--aui-radius-panel"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    backgroundColor: vars["--aui-color-canvas"],
    cursor: { default: "grab", ":active": "grabbing" },
    touchAction: "none",
    userSelect: "none",
  },
  // Physical edges: the pan offsets are screen coordinates in either direction.
  canvas: {
    position: "absolute",
    top: 0,
    left: 0,
    transformOrigin: "0 0",
  },
});
