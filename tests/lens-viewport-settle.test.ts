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
  acknowledge = ({ requestId }) => resolveLensGuestViewport({ requestId, viewport: oldSize });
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
