import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  LensGuestViewportResultSchema,
  type LensGuestViewportRequest,
  type LensViewport,
  type LensViewportSize,
} from "../../../src/lib/lens/lens-viewport";
import { getMainWindow } from "../window";
import { assertLensAutomationAllowed } from "./browser-automation-control";
import { executeInLensAnnotationWorld } from "./browser-annotation-world";
import { lensCaptureLane } from "./browser-capture-lane";
import type { BrowserSessionState } from "./browser-manager";
import { rememberLensViewportSize } from "./browser-viewport-state";

const RESIZE_TIMEOUT_MS = 2_000;
const pending = new Map<string, (viewport: LensViewport | null) => void>();

export function resolveLensGuestViewport(payload: unknown): void {
  const parsed = LensGuestViewportResultSchema.safeParse(payload);
  if (parsed.success) {
    pending.get(parsed.data.requestId)?.(parsed.data.viewport);
  }
}

export function setLensViewportSize(
  session: BrowserSessionState,
  size: LensViewportSize,
): Promise<LensViewport> {
  // A viewport change cannot interleave with native screenshot work for this guest.
  return lensCaptureLane.run(
    session.webContentsId,
    async (context) => {
      context.assertActive();
      assertLensAutomationAllowed();
      const expected = await requestLensGuestViewport(session, size, context.signal);
      context.assertActive();
      return waitForLensViewport(session, size, expected, context.signal);
    },
    { timeoutMs: 2 * RESIZE_TIMEOUT_MS + 1_000 },
  );
}

async function requestLensGuestViewport(
  session: BrowserSessionState,
  size: LensViewportSize,
  signal: AbortSignal,
  measureOnly?: true,
): Promise<LensViewport> {
  signal.throwIfAborted();
  const renderer = getMainWindow()?.webContents;
  if (
    !renderer ||
    renderer.isDestroyed() ||
    session.closing ||
    session.webContents.isDestroyed()
  ) {
    throw new Error("No Lens host is available to resize this session.");
  }
  const { workspaceId, lensSessionId, webContentsId } = session;
  const requestId = randomUUID();
  const payload: LensGuestViewportRequest = {
    requestId, workspaceId, lensSessionId, webContentsId, size,
    ...(measureOnly && { measureOnly }),
  };
  const expected = await new Promise<LensViewport | null>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      pending.delete(requestId);
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for the Lens host to resize the page."));
    }, RESIZE_TIMEOUT_MS);
    timer.unref();
    pending.set(requestId, (result) => {
      cleanup();
      resolve(result);
    });
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      renderer.send("lens:guest-viewport", payload);
      // IPC is ordered. Remember the latest sent size before awaiting replies,
      // so a concurrent change or a guest rebuild cannot restore an older one.
      if (!measureOnly) rememberLensViewportSize(workspaceId, lensSessionId, size);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
  if (expected === null) throw new Error("The Lens guest changed before it could be resized.");
  return expected;
}

export function readLensViewport(webContents: Electron.WebContents): Promise<LensViewport> {
  return executeInLensAnnotationWorld<LensViewport>(
    webContents,
    "({ innerWidth: window.innerWidth, innerHeight: window.innerHeight })",
  );
}

/** The host can acknowledge the style write before the guest receives its resize. */
async function waitForLensViewport(
  session: BrowserSessionState,
  size: LensViewportSize,
  expected: LensViewport,
  laneSignal: AbortSignal,
): Promise<LensViewport> {
  const timeout = new AbortController();
  const signal = AbortSignal.any([laneSignal, timeout.signal]);
  const timer = setTimeout(() => {
    timeout.abort(new Error("Timed out waiting for Lens to lay out at the requested size."));
  }, RESIZE_TIMEOUT_MS);
  timer.unref();
  let onAbort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const { webContents } = session;
  const fixedWidth = size === "fit" ? undefined : size.width;
  const fixedHeight = size === "fit" ? undefined : size.height;
  try {
    // A suspended or unresponsive guest can leave an individual read pending.
    while (true) {
      signal.throwIfAborted();
      if (session.closing || webContents.isDestroyed()) {
        throw new Error("The Lens guest closed while resizing.");
      }
      const viewport = await Promise.race([readLensViewport(webContents), interrupted]);
      signal.throwIfAborted();
      // Electron rounds the widget to whole DIPs before applying page zoom.
      // Pane-following measurements also convert the host's CSS pixels.
      const fixedTolerance = webContents.getZoomFactor() === 1 ? 0 : 1;
      const hostZoom = getMainWindow()?.webContents.getZoomFactor() ?? 1;
      const paneTolerance = hostZoom === 1 ? fixedTolerance : 1;
      const widthReady = Math.abs(viewport.innerWidth - (fixedWidth ?? expected.innerWidth)) <=
        (fixedWidth === undefined ? paneTolerance : fixedTolerance);
      const heightReady = Math.abs(viewport.innerHeight - (fixedHeight ?? expected.innerHeight)) <=
        (fixedHeight === undefined ? paneTolerance : fixedTolerance);
      if (widthReady && heightReady) return viewport;
      await Promise.race([delay(25, undefined, { signal, ref: false }), interrupted]);
      // Dockview can change a pane-following dimension after the first reply.
      // Read the host again without rewriting its placement or assuming that
      // repeated guest measurements mean Chromium has received the resize.
      if (fixedWidth === undefined || fixedHeight === undefined) {
        expected = await requestLensGuestViewport(session, size, signal, true);
      }
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
