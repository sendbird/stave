import { useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * Below this width the toolbar uses separate navigation and page-tool rows.
 * The picker and comments move to overflow; viewport and view controls use
 * icons so long dimensions and diagnostic counts cannot force another row.
 *
 * Measured against the toolbar, not the window: Lens shares the window with
 * the sidebar and other panes, so only its own width says how much room the
 * tools have.
 */
export const LENS_CHROME_COMPACT_WIDTH = 480;

/** Whether `width` is narrow enough for the compact toolbar. */
export function isLensChromeCompact(width: number): boolean {
  return width > 0 && width < LENS_CHROME_COMPACT_WIDTH;
}

/**
 * Tracks the toolbar's own width and reports when it is narrow enough for the
 * compact layout. Measured in a layout effect so the first paint already has
 * the right layout.
 */
export function useLensChromeCompact(): {
  ref: (node: HTMLElement | null) => void;
  compact: boolean;
} {
  const [compact, setCompact] = useState(false);
  const nodeRef = useRef<HTMLElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  const measure = useCallback((node: HTMLElement | null) => {
    if (!node) {
      return;
    }
    const width = node.getBoundingClientRect().width;
    // A detached or hidden toolbar measures 0. That is no signal, not "narrow".
    if (width <= 0) {
      return;
    }
    setCompact(isLensChromeCompact(width));
  }, []);

  const ref = useCallback(
    (node: HTMLElement | null) => {
      nodeRef.current = node;
      observerRef.current?.disconnect();
      observerRef.current = null;
      if (!node || typeof ResizeObserver === "undefined") {
        return;
      }
      measure(node);
      const observer = new ResizeObserver(() => measure(nodeRef.current));
      observer.observe(node);
      observerRef.current = observer;
    },
    [measure],
  );

  useLayoutEffect(() => {
    measure(nodeRef.current);
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, [measure]);

  return { ref, compact };
}
