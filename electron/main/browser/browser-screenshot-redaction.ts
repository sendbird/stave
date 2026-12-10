import type { NativeImage, WebContents } from "electron";
import {
  isLensCaptureViewport,
  resolveLensViewportCrop,
  type LensCaptureRect,
  type LensCaptureViewport,
} from "../../../src/lib/lens/lens-screenshot-crop";
import { executeInLensAnnotationWorld } from "./browser-annotation-world";
import { assertLensScreenshotRect } from "./browser-screenshot-guard";
import { captureLensSurface } from "./browser-surface-capture";

type RedactionGeometry = {
  viewport: LensCaptureViewport;
  scrollX: number;
  scrollY: number;
  rects: LensCaptureRect[];
};

// Measure visible boxes in root layout-viewport coordinates. Traverse open
// shadows and readable frame documents from the isolated JavaScript world.
// A sensitive element covers its own boxes plus every box its subtree draws:
// descendant elements (including open shadow trees) and text, so positioned or
// overflowing content outside the element's border box is painted too, and
// `::before`/`::after` content (see addGenerated). Boxes
// already inside another box of the same subtree add nothing and are skipped.
// Too many sensitive regions or descendants fail the capture closed.
export const LENS_REDACTION_MAX_REGIONS = 4096;
export const LENS_REDACTION_MAX_SUBTREE_ELEMENTS = 10_000;

export const lensRedactionMeasurementScript = `(() => {
  if (!document.documentElement) throw new Error("No document");
  const rects = [];
  const covered = new Set();
  let subtreeElements = 0;
  const sensitive = /^(cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|one-time-code)$/i;
  function clipRect(rect, offsetX, offsetY, bounds) {
    const x = Math.max(bounds.x, rect.left + offsetX);
    const y = Math.max(bounds.y, rect.top + offsetY);
    const right = Math.min(bounds.right, rect.right + offsetX);
    const bottom = Math.min(bounds.bottom, rect.bottom + offsetY);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  }
  function push(rect) {
    if (rects.length >= ${LENS_REDACTION_MAX_REGIONS}) throw new Error("Too many sensitive regions");
    rects.push(rect);
  }
  function addSubtree(element, offsetX, offsetY, bounds) {
    const own = [];
    const add = (rect) => {
      const box = clipRect(rect, offsetX, offsetY, bounds);
      if (!box || own.some((other) => other.x <= box.x && other.y <= box.y &&
          other.x + other.width >= box.x + box.width &&
          other.y + other.height >= box.y + box.height)) return;
      own.push(box);
      push(box);
    };
    // Generated content has no box of its own to measure. Laid out in flow
    // from the element's top-left content edge, it stays inside the element's
    // box grown right and down by its overflow, which is what gets covered.
    // Anything that can draw it left of or above that edge fails closed:
    // leaving flow, offsets, transforms, negative margins or spacing,
    // right-to-left, vertical or end/center alignment, reversed flex lines,
    // and outside list markers.
    const px = (value) => parseFloat(value) || 0;
    const startAligned = (value) => value === undefined || /^(auto|normal|start|flex-start|self-start|left|stretch|legacy|baseline|first baseline)$/.test(value);
    const flowsForward = (style) =>
      style.direction === "ltr" && style.writingMode === "horizontal-tb" &&
      /^(start|left|justify|-webkit-left)$/.test(style.textAlign) && px(style.textIndent) >= 0;
    const lineStartsAtEdge = (style) =>
      flowsForward(style) && !/reverse$/.test(style.flexDirection) &&
      style.flexWrap !== "wrap-reverse" &&
      [style.justifyContent, style.alignContent, style.alignItems, style.justifyItems].every(startAligned);
    const staysInFlow = (style) =>
      (style.position === "static" || (style.position === "relative" &&
        [style.top, style.left, style.right, style.bottom].every((side) => side === "auto" || px(side) === 0))) &&
      style.transform === "none" && style.translate === "none" && style.rotate === "none" &&
      style.scale === "none" && style.float === "none" && !/list-item/.test(style.display) &&
      px(style.marginTop) >= 0 && px(style.marginLeft) >= 0 &&
      px(style.letterSpacing) >= 0 && px(style.wordSpacing) >= 0 &&
      startAligned(style.alignSelf) && startAligned(style.justifySelf) && flowsForward(style);
    const unmeasurable = () => new Error("Sensitive generated content cannot be measured");
    const addGenerated = (node) => {
      const view = (node.ownerDocument ?? document).defaultView ?? window;
      let host;
      const marker = view.getComputedStyle(node, "::marker");
      const hostStyle = () => (host ??= view.getComputedStyle(node));
      if (/list-item/.test(hostStyle().display) && hostStyle().listStylePosition === "outside" &&
          ((marker.content !== "normal" && marker.content !== "none") ||
           /^["']/.test(hostStyle().listStyleType ?? ""))) {
        throw unmeasurable();
      }
      for (const pseudo of ["::before", "::after"]) {
        const style = view.getComputedStyle(node, pseudo);
        if (style.content === "none" || style.content === "normal") continue;
        if (style.display === "none") continue;
        if (!lineStartsAtEdge(hostStyle()) || !staysInFlow(style)) throw unmeasurable();
        for (const rect of node.getClientRects()) {
          add({ left: rect.left, top: rect.top,
            right: Math.max(rect.right, rect.left + node.scrollWidth),
            bottom: Math.max(rect.bottom, rect.top + node.scrollHeight) });
        }
      }
    };
    const walk = (root) => {
      const range = (root.ownerDocument ?? document).createRange();
      range.selectNodeContents(root);
      for (const rect of range.getClientRects()) add(rect);
      for (const node of root.querySelectorAll("*")) {
        if (++subtreeElements > ${LENS_REDACTION_MAX_SUBTREE_ELEMENTS}) {
          throw new Error("Too many sensitive descendants");
        }
        covered.add(node);
        for (const rect of node.getClientRects()) add(rect);
        addGenerated(node);
        if (node.shadowRoot) walk(node.shadowRoot);
      }
    };
    covered.add(element);
    for (const rect of element.getClientRects()) add(rect);
    addGenerated(element);
    if (element.shadowRoot) walk(element.shadowRoot);
    walk(element);
  }
  function scan(root, offsetX, offsetY, bounds) {
    for (const element of root.querySelectorAll("*")) {
      if (!covered.has(element) && (element.hasAttribute("data-stave-redact") ||
          (element.localName === "input" && element.type === "password") ||
          (element.getAttribute("autocomplete") ?? "").trim().split(/\\s+/).some(token => sensitive.test(token)))) {
        addSubtree(element, offsetX, offsetY, bounds);
      }
      if (element.shadowRoot) scan(element.shadowRoot, offsetX, offsetY, bounds);
      if (element.localName !== "iframe" && element.localName !== "frame") continue;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const child = element.contentDocument;
      // A transformed frame cannot be mapped by translation. Mask its box.
      let translated = true;
      for (let ancestor = element; ancestor; ancestor =
        ancestor.assignedSlot ?? ancestor.parentElement ?? ancestor.getRootNode().host) {
        const style = getComputedStyle(ancestor);
        if (style.transform !== "none" || style.rotate !== "none" ||
            style.scale !== "none" || style.translate !== "none" ||
            style.perspective !== "none" || Number(style.zoom) !== 1) {
          translated = false;
          break;
        }
      }
      if (!child?.documentElement || !translated || element.localName === "frame") {
        const box = clipRect(rect, offsetX, offsetY, bounds);
        if (box) push(box);
        continue;
      }
      const style = getComputedStyle(element);
      const x = rect.left + offsetX + element.clientLeft + parseFloat(style.paddingLeft);
      const y = rect.top + offsetY + element.clientTop + parseFloat(style.paddingTop);
      scan(child, x, y, {
        x: Math.max(bounds.x, x), y: Math.max(bounds.y, y),
        right: Math.min(bounds.right, rect.right + offsetX),
        bottom: Math.min(bounds.bottom, rect.bottom + offsetY),
      });
    }
  }
  scan(document, 0, 0, { x: -Infinity, y: -Infinity, right: Infinity, bottom: Infinity });
  const vv = window.visualViewport;
  return {
    viewport: { width: innerWidth, height: innerHeight, offsetX: vv?.offsetLeft ?? 0,
      offsetY: vv?.offsetTop ?? 0, scale: vv?.scale ?? 1 },
    scrollX, scrollY, rects,
  };
})()`;

async function readRedactions(guest: WebContents): Promise<RedactionGeometry> {
  try {
    const result = await executeInLensAnnotationWorld<RedactionGeometry>(
      guest,
      lensRedactionMeasurementScript,
    );
    if (!result || !isLensCaptureViewport(result.viewport) ||
        !Number.isFinite(result.scrollX) || !Number.isFinite(result.scrollY) ||
        !Array.isArray(result.rects) || result.rects.some((rect) =>
          !rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
          rect.width <= 0 || rect.height <= 0)) {
      throw new Error("Invalid geometry");
    }
    return result;
  } catch {
    throw new Error("Lens could not measure sensitive regions for screenshot redaction.");
  }
}

const opaqueBlack = Buffer.from([0, 0, 0, 255]);

/** Paint in the actual bitmap's pixels before any crop, resize, or tile copy. */
export function paintLensRedactions(
  bitmap: Buffer,
  image: { width: number; height: number },
  geometry: Pick<RedactionGeometry, "viewport" | "rects">,
  outputArea?: LensCaptureRect,
): number {
  if (bitmap.length !== image.width * image.height * 4) {
    throw new Error("Lens could not redact an unsupported screenshot bitmap.");
  }
  let redactions = 0;
  for (const clip of geometry.rects) {
    const rect = resolveLensViewportCrop({ clip, viewport: geometry.viewport, image });
    if (!rect) continue;
    for (let row = rect.y; row < rect.y + rect.height; row++) {
      const start = (row * image.width + rect.x) * 4;
      bitmap.fill(opaqueBlack, start, start + rect.width * 4);
    }
    if (!outputArea ||
        (rect.x < outputArea.x + outputArea.width && rect.x + rect.width > outputArea.x &&
         rect.y < outputArea.y + outputArea.height && rect.y + rect.height > outputArea.y)) {
      redactions++;
    }
  }
  return redactions;
}

export async function captureRedactedLensSurface(
  guest: WebContents,
  assertCurrent: () => void,
  clip?: LensCaptureRect,
): Promise<{ image: NativeImage; redactions: number }> {
  const before = await readRedactions(guest);
  assertCurrent();
  const image = await captureLensSurface(guest);
  assertCurrent();
  const after = await readRedactions(guest);
  assertCurrent();
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error("Lens sensitive regions or viewport moved during capture; retry the screenshot.");
  }

  if (!before.rects.length) return { image, redactions: 0 };
  const scaleFactor = Math.max(...image.getScaleFactors());
  const size = image.getSize(scaleFactor);
  assertLensScreenshotRect({ x: 0, y: 0, ...size }, "redacted image");
  const bitmap = image.toBitmap({ scaleFactor });
  const outputArea = clip ? resolveLensViewportCrop({ clip, viewport: before.viewport, image: size }) : undefined;
  const redactions = paintLensRedactions(bitmap, size, before, outputArea ?? undefined);
  const { nativeImage } = await import("electron");
  assertCurrent();
  return {
    image: nativeImage.createFromBitmap(bitmap, { ...size, scaleFactor: 1 }),
    redactions: clip && !outputArea ? 0 : redactions,
  };
}
