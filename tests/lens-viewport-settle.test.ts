import { expect, mock, test } from "bun:test";
import type { LensGuestViewportRequest, LensViewport } from "../src/lib/lens/lens-viewport";

let acknowledge: (request: LensGuestViewportRequest) => void;
mock.module("../electron/main/window", () => ({
  getMainWindow: () => ({
    webContents: { isDestroyed: () => false, send: (_channel: string, request: LensGuestViewportRequest) => acknowledge(request) },
  }),
}));

const { resolveLensGuestViewport, setLensViewportSize } = await import("../electron/main/browser/browser-viewport");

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
