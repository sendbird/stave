import { i18n } from "@/i18n/runtime";
import type { LensAnnotation } from "./lens.types";
import { LensViewportDimensionSchema } from "./lens-viewport";

/** A page's viewport as a capture measured it: CSS pixels and device pixel ratio. */
export interface LensMeasuredViewport { width: number; height: number; devicePixelRatio: number }

/**
 * How the current viewport differs from the one the feedback was captured at:
 * `size` when only the width or height differ, so matching the size can make
 * the two comparable; `density` when the device pixel ratio differs, which no
 * resize fixes. `none` when they match.
 */
export function lensViewportDifference(original: LensMeasuredViewport, current: LensMeasuredViewport): "none" | "size" | "density" {
  if (original.devicePixelRatio !== current.devicePixelRatio) return "density";
  return original.width !== current.width || original.height !== current.height ? "size" : "none";
}

/**
 * The size that restores a capture's viewport through Lens's own resize
 * action; null when its width or height is outside what Lens can set.
 */
export function lensResizeSizeFor(original: Pick<LensMeasuredViewport, "width" | "height">): { width: number; height: number } | null {
  return LensViewportDimensionSchema.safeParse(original.width).success &&
    LensViewportDimensionSchema.safeParse(original.height).success
    ? { width: original.width, height: original.height }
    : null;
}

/** Whether a measured viewport is exactly the captured one: only then can a comparison run again. */
export function lensViewportMatches(original: LensMeasuredViewport, measured: Pick<LensMeasuredViewport, "width" | "height">) {
  return measured.width === original.width && measured.height === original.height;
}

export function comparisonScript(annotation: LensAnnotation): string {
  const messages = {
    viewportMismatch: i18n.t("lens:comparison.viewportMismatch", { width: annotation.review.page.viewport.width, height: annotation.review.page.viewport.height }),
    targetMissing: i18n.t("lens:comparison.targetMissing"),
    identityChanged: i18n.t("lens:comparison.identityChanged"),
    scrollPosition: i18n.t("lens:comparison.scrollPosition"),
    targetNotVisible: i18n.t("lens:comparison.targetNotVisible"),
  };
  return `(() => {
    const messages = ${JSON.stringify(messages)};
    const original = ${JSON.stringify(annotation.review)};
    const area = ${JSON.stringify(annotation.kind === "area")};
    if (innerWidth !== original.page.viewport.width || innerHeight !== original.page.viewport.height || devicePixelRatio !== original.page.viewport.devicePixelRatio)
      return { error: messages.viewportMismatch, viewport: { width: innerWidth, height: innerHeight, devicePixelRatio } };
    let rect = original.anchor.bounds;
    if (!area) {
      const nodes = document.querySelectorAll(original.anchor.selector || "");
      if (nodes.length !== 1) return { error: messages.targetMissing };
      const element = nodes[0];
      const identity = original.anchor.element;
      if (identity && (element.tagName.toLowerCase() !== identity.tagName.toLowerCase() || (identity.id && element.id !== identity.id)))
        return { error: messages.identityChanged };
      const box = element.getBoundingClientRect();
      rect = { x: box.x, y: box.y, width: box.width, height: box.height };
    } else if (scrollX !== original.page.scroll.x || scrollY !== original.page.scroll.y) {
      return { error: messages.scrollPosition };
    }
    if (rect.width <= 0 || rect.height <= 0 || rect.x < 0 || rect.y < 0 || rect.x + rect.width > innerWidth || rect.y + rect.height > innerHeight)
      return { error: messages.targetNotVisible };
    return { rect };
  })()`;
}
