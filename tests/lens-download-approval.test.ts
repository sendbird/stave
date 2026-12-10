import { expect, mock, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { LensCdpApprovalRequestPayload } from "../src/lib/lens/lens.types";

const requests: LensCdpApprovalRequestPayload[] = [];
const renderer = Object.assign(new EventEmitter(), {
  isDestroyed: () => false,
  send: (_channel: string, request: LensCdpApprovalRequestPayload) => requests.push(request),
});
mock.module("../electron/main/window", () => ({
  getMainWindow: () => ({ webContents: renderer }),
}));
const { requestLensDownloadApproval, respondLensDownloadApproval, LENS_DOWNLOAD_APPROVAL_TIMEOUT_MS } =
  await import("../electron/main/browser/browser-download-approval");

const request = {
  kind: "download" as const,
  filename: "report.txt",
  workspaceId: "workspace",
  lensSessionId: "tab",
  url: "https://example.test/report.txt",
  pageUrl: "https://example.test/",
};

test("ignores a reply after approval times out", async () => {
  const startTimer = globalThis.setTimeout;
  let expire: (() => void) | undefined;
  const timer = spyOn(globalThis, "setTimeout").mockImplementation((handler, delay, ...args) => {
    if (delay === LENS_DOWNLOAD_APPROVAL_TIMEOUT_MS) expire = () => handler(...args);
    return startTimer(handler, delay, ...args);
  });
  try {
    const pending = requestLensDownloadApproval(request);
    await new Promise((resolve) => startTimer(resolve, 0));
    const requestId = requests.at(-1)?.requestId;
    expect(requestId).toBeDefined();
    expect(expire).toBeDefined();
    expire!();
    await expect(pending).resolves.toBe(false);
    expect(respondLensDownloadApproval({ requestId: requestId!, approved: true })).toBe(false);
    expect(renderer.listenerCount("destroyed")).toBe(0);
  } finally {
    timer.mockRestore();
  }
});
