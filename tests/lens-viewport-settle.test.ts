import { expect, mock, test } from "bun:test";
import { setTimeout as delay } from "node:timers/promises";
import type { LensGuestViewportRequest, LensViewport } from "../src/lib/lens/lens-viewport";

let acknowledge: (request: LensGuestViewportRequest) => void;
let hostZoom = 1;
mock.module("../electron/main/window", () => ({
  getMainWindow: () => ({
    webContents: {
      getZoomFactor: () => hostZoom,
      isDestroyed: () => false,
      send: (_channel: string, request: LensGuestViewportRequest) => acknowledge(request),
    },
  }),
}));

const { resolveLensGuestViewport, setLensViewportSize } = await import("../electron/main/browser/browser-viewport");
const { lensCaptureLane } = await import("../electron/main/browser/browser-capture-lane");

test("Fit returns the new pane size when the host acknowledgment predates a resize", async () => {
  const oldSize = { innerWidth: 800, innerHeight: 600 };
  const newSize = { innerWidth: 816, innerHeight: 620 };
  acknowledge = ({ requestId, measureOnly }) => {
    resolveLensGuestViewport({ requestId, viewport: measureOnly ? newSize : oldSize });
  };
  const webContents = {
    isDestroyed: () => false,
    getZoomFactor: () => 1,
    executeJavaScriptInIsolatedWorld: mock(async (): Promise<LensViewport> => newSize),
  };
  const session = {
    workspaceId: "workspace", lensSessionId: "fit", webContentsId: 1, webContents, closing: false,
  } as unknown as Parameters<typeof setLensViewportSize>[0];
  await expect(setLensViewportSize(session, "fit")).resolves.toEqual(newSize);
  expect(webContents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(2);
});

test("Fit waits when the guest still reports the previous fixed size", async () => {
  const oldSize = { innerWidth: 390, innerHeight: 844 };
  const newSize = { innerWidth: 900, innerHeight: 650 };
  acknowledge = ({ requestId }) => resolveLensGuestViewport({ requestId, viewport: newSize });
  const executeJavaScriptInIsolatedWorld = mock(async () => newSize)
    .mockResolvedValueOnce(oldSize)
    .mockResolvedValueOnce(oldSize)
    .mockResolvedValueOnce(oldSize);
  const webContents = {
    isDestroyed: () => false,
    getZoomFactor: () => 1,
    executeJavaScriptInIsolatedWorld,
  };
  const session = {
    workspaceId: "workspace", lensSessionId: "delayed-fit", webContentsId: 2, webContents, closing: false,
  } as unknown as Parameters<typeof setLensViewportSize>[0];
  await expect(setLensViewportSize(session, "fit")).resolves.toEqual(newSize);
  expect(executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(4);
});

test.each([
  { innerWidth: 390, innerHeight: 844 },
  { innerWidth: 391, innerHeight: 843 },
])("Fit waits for a one-pixel difference at default zoom (%j)", async (previous) => {
  const expected = { innerWidth: 391, innerHeight: 844 };
  acknowledge = ({ requestId }) => resolveLensGuestViewport({ requestId, viewport: expected });
  const read = mock(async () => expected).mockResolvedValueOnce(previous);
  const session = {
    workspaceId: "workspace", lensSessionId: "one-pixel", webContentsId: 3, closing: false,
    webContents: { isDestroyed: () => false, getZoomFactor: () => 1, executeJavaScriptInIsolatedWorld: read },
  } as unknown as Parameters<typeof setLensViewportSize>[0];
  await expect(setLensViewportSize(session, "fit")).resolves.toEqual(expected);
  expect(read).toHaveBeenCalledTimes(2);
});

test.each([
  { hostZoom: 1.25, guestZoom: 1 },
  { hostZoom: 1, guestZoom: 0.5 },
])("Fit returns the measured size with zoom rounding (%j)", async (zoom) => {
  const expected = { innerWidth: 391, innerHeight: 844 };
  const rounded = { innerWidth: 390, innerHeight: 845 };
  acknowledge = ({ requestId }) => resolveLensGuestViewport({ requestId, viewport: expected });
  const read = mock(async () => rounded);
  const session = {
    workspaceId: "workspace", lensSessionId: "zoomed-fit", webContentsId: 5, closing: false,
    webContents: { isDestroyed: () => false, getZoomFactor: () => zoom.guestZoom, executeJavaScriptInIsolatedWorld: read },
  } as unknown as Parameters<typeof setLensViewportSize>[0];
  hostZoom = zoom.hostZoom;
  try {
    await expect(setLensViewportSize(session, "fit")).resolves.toEqual(rounded);
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    hostZoom = 1;
  }
});

test.each(["host", "guest", "retry"] as const)("navigation stops Fit during %s wait", async (phase) => {
  const expected = { innerWidth: 900, innerHeight: 650 };
  const previous = { innerWidth: 390, innerHeight: 844 };
  const started = Promise.withResolvers<void>();
  const guestReply = Promise.withResolvers<LensViewport>();
  const host = mock(({ requestId }: LensGuestViewportRequest) => {
    if (phase === "host") {
      started.resolve();
      return;
    }
    resolveLensGuestViewport({ requestId, viewport: expected });
  });
  acknowledge = host;
  const read = mock(async () => {
    started.resolve();
    return phase === "guest" ? guestReply.promise : previous;
  });
  const session = {
    workspaceId: "workspace", lensSessionId: "cancelled-fit", webContentsId: 4, closing: false,
    webContents: { isDestroyed: () => false, getZoomFactor: () => 1, executeJavaScriptInIsolatedWorld: read },
  } as unknown as Parameters<typeof setLensViewportSize>[0];
  const result = setLensViewportSize(session, "fit").catch((error: unknown) => error);
  await started.promise;
  const reason = new Error("Fixture navigation started");
  lensCaptureLane.cancel(session.webContentsId, reason);
  expect(await result).toBe(reason);
  const next = mock(async () => {});
  void lensCaptureLane.after(session.webContentsId, next);
  try {
    await delay(60);
    expect(next).toHaveBeenCalledTimes(1);
    expect(host).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(phase === "host" ? 0 : 1);
  } finally {
    // A late response from the cancelled document must not block later work.
    const requestId = host.mock.calls[0]?.[0].requestId;
    resolveLensGuestViewport({ requestId, viewport: expected });
    guestReply.resolve(expected);
  }
});
