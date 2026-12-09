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
const measureRedactions = `(() => {
  if (!document.documentElement) throw new Error("No document");
  const rects = [];
  const sensitive = /^(cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|one-time-code)$/i;
  function scan(root, offsetX, offsetY, bounds) {
    for (const element of root.querySelectorAll("*")) {
      const add = (rect) => {
        const x = Math.max(bounds.x, rect.left + offsetX);
        const y = Math.max(bounds.y, rect.top + offsetY);
        const right = Math.min(bounds.right, rect.right + offsetX);
        const bottom = Math.min(bounds.bottom, rect.bottom + offsetY);
        if (right > x && bottom > y) {
          if (rects.length >= 4096) throw new Error("Too many sensitive regions");
          rects.push({ x, y, width: right - x, height: bottom - y });
        }
      };
      if (element.hasAttribute("data-stave-redact") ||
          (element.localName === "input" && element.type === "password") ||
          (element.getAttribute("autocomplete") ?? "").trim().split(/\\s+/).some(token => sensitive.test(token))) {
        for (const rect of element.getClientRects()) add(rect);
        // display: contents has no box of its own.
        if (!element.getClientRects().length && getComputedStyle(element).display === "contents") {
          for (const child of element.querySelectorAll("*")) {
            for (const rect of child.getClientRects()) add(rect);
          }
          const range = document.createRange();
          range.selectNodeContents(element);
          for (const rect of range.getClientRects()) add(rect);
        }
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
        add(rect);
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
    const result = await executeInLensAnnotationWorld<RedactionGeometry>(guest, measureRedactions);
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
