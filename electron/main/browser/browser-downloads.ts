import type { Session } from "electron";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import type {
  LensDownloadEntry,
  LensDownloadEventPayload,
  LensDownloadState,
} from "../../../src/lib/lens/lens.types";

import { attributeLensDownload, isLensAgentToolActive } from "./browser-automation-control";
import { LENS_DOWNLOAD_APPROVAL_TIMEOUT_MS, requestLensDownloadApproval } from "./browser-download-approval";

const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_PAGE_ASSETS = 50;

const requireElectron = createRequire(import.meta.url);
let downloadSequence = 0;
const reservedPaths = new Set<string>();

const pendingDownloadRequestsByWebContentsId = new Map<
  number,
  Array<{
    url: string;
    filename?: string;
    resolve: (entry: LensDownloadEntry) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
  }>
>();

function getElectron() {
  return requireElectron("electron") as typeof import("electron");
}

function sanitizePathSegment(value: string): string {
  return encodeURIComponent(value).replace(/%/g, "_");
}

function sanitizeFilename(value: string): string {
  const sanitized = value
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+$/, "");
  return sanitized || "download";
}

function filenameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/")) {
      return "download";
    }
    const pathname = decodeURIComponent(parsed.pathname);
    const basename = path.basename(pathname);
    return sanitizeFilename(basename || "download");
  } catch {
    return "download";
  }
}

function dedupeFilename(filename: string, existingNames: ReadonlySet<string>) {
  if (!existingNames.has(filename)) {
    return filename;
  }

  const ext = path.extname(filename);
  const stem = ext ? filename.slice(0, -ext.length) : filename;
  let index = 1;
  let next = `${stem} (${index})${ext}`;
  while (existingNames.has(next)) {
    index += 1;
    next = `${stem} (${index})${ext}`;
  }
  return next;
}

function existingNamesForDirectory(directory: string): Set<string> {
  try {
    return new Set(fs.readdirSync(directory));
  } catch {
    return new Set();
  }
}

function normalizeDownloadState(value: string): LensDownloadState {
  if (
    value === "progressing" ||
    value === "completed" ||
    value === "cancelled" ||
    value === "interrupted"
  ) {
    return value;
  }
  return "interrupted";
}

function takePendingDownloadRequest(webContentsId: number, urls: readonly string[]) {
  const queue = pendingDownloadRequestsByWebContentsId.get(webContentsId);
  const index = queue?.findIndex((request) => urls.includes(request.url)) ?? -1;
  if (!queue || index < 0) return undefined;
  const [request] = queue.splice(index, 1);
  if (queue.length === 0) pendingDownloadRequestsByWebContentsId.delete(webContentsId);
  return request;
}

export function sendDownloadEvent(
  workspaceId: string,
  entry: LensDownloadEntry,
  lensSessionId?: string,
): void {
  const snapshot = { ...entry };
  void import("../window").then(({ getMainWindow }) => {
    const renderer = getMainWindow()?.webContents;
    if (!renderer || renderer.isDestroyed()) {
      return;
    }

    renderer.send("lens:download-event", {
      workspaceId,
      lensSessionId,
      entry: snapshot,
    } satisfies LensDownloadEventPayload);
  }).catch(() => {});
}

function updateEntryFromItem(
  entry: LensDownloadEntry,
  item: Electron.DownloadItem,
  state: LensDownloadState,
): LensDownloadEntry {
  entry.receivedBytes = item.getReceivedBytes();
  entry.totalBytes = item.getTotalBytes();
  entry.state = state;
  if (state === "completed" || state === "cancelled" || state === "interrupted") {
    entry.completedAt = new Date().toISOString();
  }
  return entry;
}

export function getDownloadsDir(workspaceId: string): string {
  const { app } = getElectron();
  return path.join(
    app.getPath("userData"),
    "lens-downloads",
    sanitizePathSegment(workspaceId),
  );
}

export function deriveDownloadFilename(
  url: string,
  headerName?: string | null,
  existingNames: ReadonlySet<string> = new Set(),
): string {
  const base = sanitizeFilename(headerName?.trim() || filenameFromUrl(url));
  return dedupeFilename(base, existingNames);
}

export function filterDownloadableAssetUrls(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const value of values) {
    if (typeof value !== "string") {
      continue;
    }
    const url = value.trim();
    if (!url || /^data:/i.test(url) || /^blob:/i.test(url) || seen.has(url)) {
      continue;
    }
    seen.add(url);
    urls.push(url);
  }

  return urls;
}

/** Session-scoped routing target for one download on a shared partition. */
export interface LensDownloadTarget {
  workspaceId: string;
  lensSessionId?: string;
  onEntry: (entry: LensDownloadEntry) => void;
}

/**
 * Attach a single will-download listener for one partition. Each download is
 * routed to the lens session that owns the originating webContents via
 * `resolveTarget`; when no session claims it, Electron's default download
 * behavior applies.
 */
export function attachPartitionDownloadHandler(
  ses: Session,
  resolveTarget: (webContentsId: number) => LensDownloadTarget | undefined,
): () => void {
  const handleWillDownload = (
    event: Electron.Event,
    item: Electron.DownloadItem,
    contents: Electron.WebContents,
  ) => {
    const target = resolveTarget(contents.id);
    if (!target) {
      return;
    }
    const { workspaceId, lensSessionId, onEntry } = target;
    const attribution = attributeLensDownload(target);
    const directory = getDownloadsDir(workspaceId);
    const url = item.getURL();
    const pending = takePendingDownloadRequest(contents.id, [url, ...item.getURLChain()]);
    const existingNames = existingNamesForDirectory(directory);
    for (const reserved of reservedPaths) {
      if (path.dirname(reserved) === directory) existingNames.add(path.basename(reserved));
    }
    const filename = deriveDownloadFilename(url, pending?.filename ?? item.getFilename(), existingNames);
    const savePath = path.join(directory, filename);
    const entry: LensDownloadEntry = {
      id: `lens-download-${Date.now()}-${++downloadSequence}`,
      url,
      filename,
      savePath: attribution ? "" : savePath,
      mimeType: item.getMimeType(),
      totalBytes: item.getTotalBytes(),
      receivedBytes: item.getReceivedBytes(),
      state: attribution ? "awaiting-approval" : normalizeDownloadState(item.getState()),
      startedAt: new Date().toISOString(),
    };
    let stagingDir: string | undefined;
    let stagingPath: string | undefined;
    let settled = false;
    let nativeState: LensDownloadState | undefined;
    let waiting = Boolean(attribution);
    const publish = () => sendDownloadEvent(workspaceId, entry, lensSessionId);
    const finish = (state: LensDownloadState) => {
      if (settled) return;
      settled = true;
      reservedPaths.delete(savePath);
      if (stagingDir) {
        void fs.promises.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      }
      entry.state = state;
      entry.completedAt = new Date().toISOString();
      publish();
      if (pending) {
        clearTimeout(pending.timeout);
        if (state === "completed") pending.resolve({ ...entry });
        else pending.reject(new Error(`Download ${state}: ${entry.filename}`));
      }
    };
    const complete = (state: LensDownloadState) => {
      if (state === "completed" && stagingPath) {
        try {
          // Publish an approved file atomically without overwriting another file.
          fs.linkSync(stagingPath, savePath);
          entry.savePath = savePath;
        } catch {
          finish("interrupted");
          return;
        }
      }
      finish(state);
    };

    onEntry(entry);
    try {
      if (waiting) item.pause();
      fs.mkdirSync(directory, { recursive: true });
      if (waiting) {
        // Chromium resolves the destination before the user can answer.
        // Keep in-flight bytes out of the final path even if pause races completion.
        stagingDir = fs.mkdtempSync(path.join(directory, ".pending-"));
        stagingPath = path.join(stagingDir, filename);
      }
      item.setSavePath(stagingPath ?? savePath);
      reservedPaths.add(savePath);
    } catch {
      event.preventDefault();
      finish(waiting ? "denied" : "interrupted");
      if (waiting) attribution?.track(Promise.resolve({ ...entry }));
      return;
    }
    publish();

    item.on("updated", (_event, state) => {
      if (settled || waiting) return;
      updateEntryFromItem(entry, item, normalizeDownloadState(state));
      publish();
    });
    item.once("done", (_event, state) => {
      if (settled) return;
      nativeState = normalizeDownloadState(state);
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      if (!waiting) complete(nativeState);
    });

    if (attribution) {
      const approval = requestLensDownloadApproval({
        kind: "download", filename, url, workspaceId, lensSessionId,
        pageUrl: contents.getURL(),
      }).catch(() => false);
      attribution.track(approval.then((approved) => {
        if (!approved || contents.isDestroyed() || !resolveTarget(contents.id)) {
          // Keep `waiting` set while cancel emits its terminal event.
          try {
            if (!nativeState) item.cancel();
          } catch {
            // The native item may already have been disposed with the guest.
          }
          finish("denied");
          return { ...entry };
        }
        waiting = false;
        if (nativeState) complete(nativeState);
        else {
          entry.state = "progressing";
          publish();
          try {
            item.resume();
          } catch {
            finish("interrupted");
          }
        }
        return undefined;
      }));
    }
  };

  ses.on("will-download", handleWillDownload);
  return () => {
    ses.off("will-download", handleWillDownload);
  };
}

export async function triggerDownloadByUrl(
  webContentsId: number,
  url: string,
  filename?: string,
): Promise<LensDownloadEntry> {
  const { webContents } = getElectron();
  const wc = webContents.fromId(webContentsId);
  if (!wc || wc.isDestroyed()) {
    throw new Error(`WebContents ${webContentsId} not found or destroyed`);
  }

  return new Promise<LensDownloadEntry>((resolve, reject) => {
    const timeout = setTimeout(() => {
      const queue = pendingDownloadRequestsByWebContentsId.get(webContentsId);
      if (queue) {
        const index = queue.findIndex((request) => request.resolve === resolve);
        if (index >= 0) queue.splice(index, 1);
        if (!queue.length) pendingDownloadRequestsByWebContentsId.delete(webContentsId);
      }
      reject(new Error("Lens download timed out."));
    }, DOWNLOAD_TIMEOUT_MS + (isLensAgentToolActive() ? LENS_DOWNLOAD_APPROVAL_TIMEOUT_MS : 0));

    const queue = pendingDownloadRequestsByWebContentsId.get(webContentsId) ?? [];
    queue.push({ url, filename, resolve, reject, timeout });
    pendingDownloadRequestsByWebContentsId.set(webContentsId, queue);

    try {
      wc.downloadURL(url);
    } catch (error) {
      clearTimeout(timeout);
      const index = queue.findIndex((request) => request.resolve === resolve);
      if (index >= 0) queue.splice(index, 1);
      if (!queue.length) pendingDownloadRequestsByWebContentsId.delete(webContentsId);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export async function enumeratePageAssets(
  webContentsId: number,
): Promise<string[]> {
  const { evaluateExpression } = await import("./browser-cdp");
  const result = await evaluateExpression(
    webContentsId,
    `(() => {
      const urls = new Set();
      for (const img of document.querySelectorAll("img[src]")) {
        urls.add(img.getAttribute("src"));
      }
      for (const link of document.querySelectorAll("link[rel~='stylesheet'][href]")) {
        urls.add(link.getAttribute("href"));
      }
      for (const script of document.querySelectorAll("script[src]")) {
        urls.add(script.getAttribute("src"));
      }
      return Array.from(urls).map((value) => {
        try {
          return new URL(String(value), document.baseURI).href;
        } catch {
          return null;
        }
      });
    })()`,
  );

  return filterDownloadableAssetUrls(Array.isArray(result) ? result : []).slice(
    0,
    MAX_PAGE_ASSETS,
  );
}
