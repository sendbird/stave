import { randomUUID } from "node:crypto";
import type { LensCdpApprovalRequestPayload, LensCdpApprovalResponse } from "../../../src/lib/lens/lens.types";

export const LENS_DOWNLOAD_APPROVAL_TIMEOUT_MS = 60_000;

type DownloadApproval = {
  kind: "download";
  filename: string;
  workspaceId: string;
  lensSessionId?: string;
  url: string;
  pageUrl: string;
};

const approvals = new Map<string, (approved: boolean) => void>();

export function respondLensDownloadApproval(response: LensCdpApprovalResponse): boolean {
  const resolve = approvals.get(response.requestId);
  if (!resolve) return false;
  resolve(response.approved === true && response.remember !== true);
  return true;
}

export async function requestLensDownloadApproval({ pageUrl, filename, ...request }: DownloadApproval): Promise<boolean> {
  const { getMainWindow } = await import("../window");
  const renderer = getMainWindow()?.webContents;
  if (!renderer || renderer.isDestroyed()) return false;

  const requestId = `lens-download-${randomUUID()}`;
  const expiresAt = Date.now() + LENS_DOWNLOAD_APPROVAL_TIMEOUT_MS;
  return new Promise((resolve) => {
    const finish = (approved: boolean) => {
      clearTimeout(timeout);
      renderer.off("destroyed", deny);
      approvals.delete(requestId);
      resolve(approved && Date.now() < expiresAt);
    };
    const deny = () => finish(false);
    const timeout = setTimeout(deny, LENS_DOWNLOAD_APPROVAL_TIMEOUT_MS);
    approvals.set(requestId, finish);
    renderer.once("destroyed", deny);
    try {
      const payload: LensCdpApprovalRequestPayload = {
        ...request,
        requestId,
        expiresAt,
        host: new URL(request.url).host || new URL(pageUrl).host,
        reason: filename,
      };
      renderer.send("lens:cdp-approval-request", payload);
    } catch {
      deny();
    }
  });
}
