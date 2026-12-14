import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Expand } from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { i18n, useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { isDarkDocument } from "@/lib/themes/theme-change";
import { useAppStore } from "@/store/app.store";
import { sanitizeMermaidSvg } from "./mermaid-sanitize";
import { MermaidViewer } from "./mermaid-viewer";
import { mermaidParseError, sourceLine, type MermaidParseError } from "./mermaid-viewport";

type DiagramState =
  | { status: "drawing" }
  | { status: "ready"; svg: string }
  | { status: "failed"; error: MermaidParseError | null };

type DrawResult = { svg: string } | { error: MermaidParseError | null };

let mermaidModule: Promise<typeof import("mermaid")["default"]> | null = null;

/** Mermaid is large, so it loads the first time a diagram is drawn. */
function loadMermaid() {
  mermaidModule ??= import("mermaid").then((module) => module.default);
  return mermaidModule;
}

async function drawDiagram(args: { id: string; code: string; dark: boolean }): Promise<DrawResult> {
  const mermaid = await loadMermaid();
  const fontFamily =
    typeof document === "undefined"
      ? undefined
      : getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim() || undefined;
  mermaid.initialize({
    startOnLoad: false,
    // `strict` encodes label text and disables click handlers and links.
    securityLevel: "strict",
    theme: args.dark ? "dark" : "default",
    // SVG text labels instead of HTML in foreignObject, so nothing in a
    // diagram is parsed as markup.
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    ...(fontFamily ? { fontFamily } : {}),
  });
  try {
    await mermaid.parse(args.code);
  } catch (error) {
    // Where the parser stopped, so the reader can find the line in the source.
    return { error: mermaidParseError(error) };
  }
  const { svg } = await mermaid.render(args.id, args.code);
  return { svg: sanitizeMermaidSvg(svg) };
}

/**
 * A ```mermaid block drawn as a diagram once the reply has finished
 * streaming; half a diagram is a parse error, not a picture. The source is one
 * click away, and a diagram that cannot be drawn falls back to it with the
 * line the parser stopped on. A diagram too large for the column opens in a
 * dialog that pans, zooms and fits it.
 */
export function MermaidBlock(props: { code: string; isStreaming: boolean; source: ReactNode }) {
  useTranslation();
  // The store flag only triggers a redraw; the root class decides the theme.
  const darkModeSetting = useAppStore((state) => state.isDarkMode);
  const id = `stave-mermaid-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [showSource, setShowSource] = useState(false);
  const [diagram, setDiagram] = useState<DiagramState>({ status: "drawing" });
  const [viewing, setViewing] = useState(false);
  const expandButton = useRef<HTMLButtonElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  // "Show source" in the dialog hides the Enlarge button, so focus returns to the toggle.
  const sourceRequested = useRef(false);
  const viewerSvg = useMemo(
    () => (diagram.status === "ready" ? diagram.svg.replaceAll(id, `${id}-viewer`) : ""),
    [diagram, id],
  );

  useEffect(() => {
    if (props.isStreaming) return;
    let cancelled = false;
    setDiagram({ status: "drawing" });
    drawDiagram({ id, code: props.code, dark: isDarkDocument(darkModeSetting) })
      .then((result) => {
        if (cancelled) return;
        setDiagram("svg" in result ? { status: "ready", svg: result.svg } : { status: "failed", error: result.error });
      })
      .catch(() => {
        if (!cancelled) setDiagram({ status: "failed", error: null });
      });
    return () => {
      cancelled = true;
    };
  }, [darkModeSetting, id, props.code, props.isStreaming]);

  if (props.isStreaming) return <>{props.source}</>;
  if (diagram.status === "failed") {
    const excerpt = sourceLine(props.code, diagram.error?.line ?? null);
    return (
      <div className={sx(styles.stack)} data-mermaid-error="">
        {props.source}
        <p className={sx(styles.note)}>{i18n.t("composer:mermaid.failed")}</p>
        {excerpt && diagram.error?.line ? (
          <p className={sx(styles.note)} data-mermaid-error-line={diagram.error.line}>
            {i18n.t("composer:richContent.mermaidErrorLine", { line: diagram.error.line, excerpt })}
          </p>
        ) : null}
        {diagram.error?.message ? (
          <p className={sx(styles.note, styles.detail)}>
            {i18n.t("composer:richContent.mermaidErrorMessage", { message: diagram.error.message })}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className={sx(styles.stack)}>
      {showSource ? (
        props.source
      ) : (
        <figure className={sx(styles.frame)} data-testid="mermaid-diagram">
          {diagram.status === "ready" ? (
            // Sanitized SVG from a strict-mode render; see `drawDiagram`.
            <div className={sx(styles.canvas)} dangerouslySetInnerHTML={{ __html: diagram.svg }} />
          ) : (
            <p className={sx(styles.note)}>{i18n.t("composer:mermaid.drawing")}</p>
          )}
        </figure>
      )}
      <div className={sx(styles.toolbar)}>
        {!showSource && diagram.status === "ready" ? (
          <Button ref={expandButton} size="xs" type="button" variant="quiet" onClick={() => setViewing(true)}
            data-mermaid-expand="">
            <Expand aria-hidden />
            {i18n.t("composer:richContent.mermaidExpand")}
          </Button>
        ) : null}
        <Button ref={toggleButton} size="xs" type="button" variant="quiet" onClick={() => setShowSource((value) => !value)}>
          {showSource ? i18n.t("composer:mermaid.showDiagram") : i18n.t("composer:mermaid.showCode")}
        </Button>
      </div>
      {diagram.status === "ready" ? (
        <MermaidViewer
          open={viewing}
          onOpenChange={(open) => {
            if (open) sourceRequested.current = false;
            setViewing(open);
          }}
          svg={viewerSvg}
          onShowSource={() => {
            sourceRequested.current = true;
            setShowSource(true);
            setViewing(false);
          }}
          finalFocus={() => (sourceRequested.current ? toggleButton.current : expandButton.current)}
        />
      ) : null}
    </div>
  );
}

const styles = stylex.create({
  stack: {
    display: "grid",
    gap: vars["--aui-space-4"],
    minInlineSize: 0,
    // The reply's block gap, as the math and code blocks keep it.
    marginBottom: { default: vars["--aui-space-12"], ":last-child": 0 },
  },
  frame: {
    borderColor: vars["--aui-color-border-subtle"],
    borderRadius: vars["--aui-radius-panel"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    margin: 0,
    minInlineSize: 0,
    overflowX: "auto",
    padding: vars["--aui-space-12"],
  },
  canvas: {
    display: "flex",
    justifyContent: "center",
    minInlineSize: "min-content",
  },
  toolbar: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: vars["--aui-space-4"],
  },
  detail: {
    overflowWrap: "anywhere",
  },
  note: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    margin: 0,
  },
});
