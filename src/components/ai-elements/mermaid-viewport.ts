/**
 * Pan and zoom arithmetic for the enlarged Mermaid diagram. A view places the
 * diagram's top-left corner at (`x`, `y`) in the viewport and draws it at
 * `scale`; the functions keep the point under the cursor (or the viewport's
 * center) fixed while the scale changes.
 */

export interface DiagramView {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const DIAGRAM_MIN_SCALE = 0.1;
export const DIAGRAM_MAX_SCALE = 8;
export const DIAGRAM_ZOOM_STEP = 1.25;
/** Space kept around a fitted diagram, in CSS pixels. */
export const DIAGRAM_FIT_PADDING = 24;
/** One arrow key press moves the diagram this far; Shift moves four times as far. */
export const DIAGRAM_PAN_STEP = 48;

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(DIAGRAM_MAX_SCALE, Math.max(DIAGRAM_MIN_SCALE, scale));
}

/** The view with `scale`, keeping the viewport point (`px`, `py`) over the same spot of the diagram. */
export function zoomAt(view: DiagramView, scale: number, px: number, py: number): DiagramView {
  const next = clampScale(scale);
  const ratio = next / view.scale;
  return { scale: next, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
}

/** Zoom by `factor` around the viewport's center. */
export function zoomBy(view: DiagramView, factor: number, viewport: Size): DiagramView {
  return zoomAt(view, view.scale * factor, viewport.width / 2, viewport.height / 2);
}

/** The whole diagram, centered, as large as fits inside the padding (never past the maximum scale). */
export function fitView(content: Size, viewport: Size, padding = DIAGRAM_FIT_PADDING): DiagramView {
  if (content.width <= 0 || content.height <= 0) return { scale: 1, x: 0, y: 0 };
  const width = Math.max(1, viewport.width - padding * 2);
  const height = Math.max(1, viewport.height - padding * 2);
  const scale = clampScale(Math.min(width / content.width, height / content.height));
  return {
    scale,
    x: (viewport.width - content.width * scale) / 2,
    y: (viewport.height - content.height * scale) / 2,
  };
}

/** The diagram at its natural size, its center kept where it is on screen. */
export function actualSizeView(view: DiagramView, viewport: Size): DiagramView {
  return zoomAt(view, 1, viewport.width / 2, viewport.height / 2);
}

/** The view a key press asks for, or null for a key the canvas does not use. */
export function viewForKey(
  view: DiagramView,
  key: string,
  shift: boolean,
  content: Size,
  viewport: Size,
): DiagramView | null {
  const step = DIAGRAM_PAN_STEP * (shift ? 4 : 1);
  switch (key) {
    case "ArrowLeft":
      return { ...view, x: view.x + step };
    case "ArrowRight":
      return { ...view, x: view.x - step };
    case "ArrowUp":
      return { ...view, y: view.y + step };
    case "ArrowDown":
      return { ...view, y: view.y - step };
    case "+":
    case "=":
      return zoomBy(view, DIAGRAM_ZOOM_STEP, viewport);
    case "-":
    case "_":
      return zoomBy(view, 1 / DIAGRAM_ZOOM_STEP, viewport);
    case "0":
      return fitView(content, viewport);
    case "1":
      return actualSizeView(view, viewport);
    default:
      return null;
  }
}

export interface MermaidParseError {
  /** 1-based line of the source the parser stopped on, when it said. */
  line: number | null;
  /** The parser's own words, trimmed. */
  message: string;
}

const MAX_MESSAGE_CHARS = 240;

/** Where and why Mermaid's parser rejected a diagram, from the error it threw. */
export function mermaidParseError(error: unknown): MermaidParseError {
  const record = (typeof error === "object" && error !== null ? error : {}) as {
    message?: unknown;
    hash?: { loc?: { first_line?: unknown }; line?: unknown };
  };
  const raw = typeof record.message === "string" ? record.message : typeof error === "string" ? error : "";
  let line: number | null = null;
  const located = record.hash?.loc?.first_line;
  if (typeof located === "number" && located > 0) line = located;
  else if (typeof record.hash?.line === "number") line = record.hash.line + 1;
  else {
    const match = /\bline:?\s*(\d+)/i.exec(raw);
    if (match) line = Number(match[1]);
  }
  // The parser's report ends with what it expected; the caret drawing in the
  // middle only makes sense in a monospace console.
  const lines = raw.split("\n").map((text) => text.trim()).filter(Boolean);
  const message = (lines.at(-1) ?? "").slice(0, MAX_MESSAGE_CHARS);
  return { line, message };
}

/** The source line a parse error points at, trimmed, or null when it is out of range. */
export function sourceLine(code: string, line: number | null): string | null {
  if (line === null) return null;
  const text = code.split("\n")[line - 1];
  return text === undefined ? null : text.trim().slice(0, MAX_MESSAGE_CHARS) || null;
}
