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
      const expected = await requestLensGuestViewport(session, size);
      context.assertActive();
      return waitForLensViewport(session, size, expected);
    },
    { timeoutMs: 2 * RESIZE_TIMEOUT_MS + 1_000 },
  );
}

async function requestLensGuestViewport(
  session: BrowserSessionState,
  size: LensViewportSize,
  measureOnly?: true,
): Promise<LensViewport> {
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
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error("Timed out waiting for the Lens host to resize the page."));
    }, RESIZE_TIMEOUT_MS);
    timer.unref();
    pending.set(requestId, (result) => {
      clearTimeout(timer);
      pending.delete(requestId);
      resolve(result);
    });
    try {
      renderer.send("lens:guest-viewport", payload);
      // IPC is ordered. Remember the latest sent size before awaiting replies,
      // so a concurrent change or a guest rebuild cannot restore an older one.
      if (!measureOnly) rememberLensViewportSize(workspaceId, lensSessionId, size);
    } catch (error) {
      clearTimeout(timer);
      pending.delete(requestId);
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
): Promise<LensViewport> {
  const timeout = new AbortController();
  const { webContents } = session;
  // Electron rounds the widget to whole DIPs before the guest applies page
  // zoom. At supported zoom levels a requested CSS size can differ by 1px.
  const tolerance = webContents.getZoomFactor() === 1 ? 0 : 1;
  const followsPane = size === "fit" || size.height === undefined;
  try {
    const deadline = delay(RESIZE_TIMEOUT_MS, undefined, {
      signal: timeout.signal,
      ref: false,
    }).then(() => {
      throw new Error("Timed out waiting for Lens to lay out at the requested size.");
    });
    // A suspended or unresponsive guest can leave an individual read pending.
    while (true) {
      if (session.closing || webContents.isDestroyed()) {
        throw new Error("The Lens guest closed while resizing.");
      }
      const viewport = await Promise.race([readLensViewport(webContents), deadline]);
      const fixedWidthReady = size === "fit" || Math.abs(viewport.innerWidth - size.width) <= tolerance;
      const fixedHeightReady = size === "fit" || size.height === undefined ||
        Math.abs(viewport.innerHeight - size.height) <= tolerance;
      const widthReady = size !== "fit" || Math.abs(viewport.innerWidth - expected.innerWidth) <= 1;
      const heightReady = (size !== "fit" && size.height !== undefined) ||
        Math.abs(viewport.innerHeight - expected.innerHeight) <= 1;
      if (fixedWidthReady && fixedHeightReady && widthReady && heightReady) return viewport;
      await Promise.race([delay(25, undefined, { ref: false }), deadline]);
      // Dockview can change a pane-following dimension after the first reply.
      // Read the host again without rewriting its placement or assuming that
      // repeated guest measurements mean Chromium has received the resize.
      if (followsPane) {
        expected = await Promise.race([requestLensGuestViewport(session, size, true), deadline]);
      }
    }
  } finally {
    timeout.abort();
  }
}
