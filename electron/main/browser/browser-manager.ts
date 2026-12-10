import { bindLensAgentDialogs } from "./browser-agent-dialogs";
import { recordLensPopup } from "./browser-action-effects";
import {
  isLensFindDismissShortcut,
  isLensFindShortcut,
  type LensFindShortcutPayload,
} from "../../../src/lib/lens/lens-find-shortcut";
import { lensMemoryBudgetKB, lensReopenCooldownUntil } from "../../../src/lib/lens/lens-memory-policy";
import { isCdpPageSleeping, setCdpPageSleeping } from "./browser-cdp-controller";
import { forgetLensAutomation, noteLensDirectInput } from "./browser-automation-control";
import { consumeLensSyntheticInput, type LensSyntheticInputKind } from "./browser-synthetic-input";
import { LensResourceHistory, type LensResourceEvent } from "../../../src/lib/lens/lens-resource-history";
import { isLensKeptActive, setLensKeptActive } from "./lens-resource-preferences";
import { lensCaptureLane } from "./browser-capture-lane";
// ---------------------------------------------------------------------------
// Browser session manager – singleton per Electron main process
// Tracks Lens sessions keyed by (workspaceId, lensSessionId) so a workspace can
// host multiple lens tabs. Callers that omit lensSessionId transparently target
// the "default" session, preserving the historical one-session-per-workspace
// behavior. Each session wraps a `<webview>` guest the renderer created and
// bound by WebContents id; the guest's geometry and visibility are CSS in the
// renderer, so main holds no positioning state.
// ---------------------------------------------------------------------------

import {
  app,
  BrowserWindow,
  session as electronSession,
  webContents,
} from "electron";
import { randomUUID } from "node:crypto";
import { attachPartitionDownloadHandler } from "./browser-downloads";
import { isDevToolsShortcut } from "../keyboard-shortcuts";
import type { LensGuestViewportRequest } from "../../../src/lib/lens/lens-viewport";
import { getLensViewportSize, rememberLensViewportSize } from "./browser-viewport-state";
import { nextZoomFactor, zoomActionFromInput } from "../zoom-shortcut";
import { getMainWindow, toggleMainWindowDevTools } from "../window";
import { openExternalWithFallback } from "../utils/external-url";
import { assertNavigationAllowed } from "./browser-security";
import { decideLensGuestBind } from "./browser-guest-bind";
import { fillLensCredentialForWebContents } from "./lens-credential-service";
import {
  resolveLensSessionProfile,
  type ResolvedLensSessionProfile,
} from "./browser-session-profile";
import { disposeLensSnapshotState } from "./browser-lens-snapshot";
import {
  selectEvictableAgentLensGuests,
  selectEvictableLensGuests,
  selectIdleLensGuests,
  selectOverBudgetLensGuests,
} from "../../../src/lib/lens/lens-guest-eviction";
import { selectPreferredLensSession } from "../../../src/lib/lens/lens-session-selection";
import {
  DEFAULT_LENS_SESSION_ID,
  type BrowserConsoleEventPayload,
  type BrowserConsoleEntry,
  type LensDownloadEntry,
  type LensAnnotation,
  type BrowserNavigationState,
  type BrowserNetworkEntry,
  type BrowserNetworkEventPayload,
  type LensSessionCloseReason,
  type LensSessionClosedPayload,
  type LensSessionDescriptor,
  type LensSessionProfileArgs,
  type LensSessionScope,
} from "../../../src/lib/lens/lens.types";
import {
  LensNetworkRateLimiter,
  sanitizeLensNetworkHeaders,
  sanitizeLensNetworkUrl,
} from "../../../src/lib/lens/lens-network";
import {
  LensConsoleRateLimiter,
  truncateLensConsoleEntry,
} from "../../../src/lib/lens/lens-console";
import {
  clearLensCdpDiagnostics,
  disposeLensCdpDiagnostics,
  getLensCdpDiagnosticsState,
} from "./browser-cdp-diagnostics";
import {
  getCdpControllerResourceMetrics,
  getCdpInFlightCommandCount,
} from "./browser-cdp-controller";
import { isLiveBrowserSessionForWebContents } from "./browser-session-identity";
import {
  forgetLensSessionUrl,
  rememberLensSessionUrl,
} from "./browser-session-recovery";
import { appendRuntimeDiagnostic } from "../runtime-diagnostic-log";
import { resolveLensGuestPreloadScriptPath } from "../window-paths";
import {
  enableLensPageAudioOutput,
  installLensAudioPermissionHandlers,
} from "./browser-media-permissions";

export { DEFAULT_LENS_SESSION_ID };

const LENS_PINCH_MAX_VISUAL_ZOOM = 3;

function isVisualCommentShortcutCandidate(input: Electron.Input) {
  if (input.type !== "keyDown" || input.isComposing) {
    return false;
  }
  const hasMod = input.control || input.meta;
  if (!hasMod) {
    return false;
  }
  return input.key === "." || input.code === "Period";
}

// ---------------------------------------------------------------------------
// Ring buffer – bounded array with FIFO eviction
// ---------------------------------------------------------------------------

export class RingBuffer<T> {
  private items: T[] = [];
  constructor(private readonly capacity: number) {}

  push(item: T) {
    if (this.items.length >= this.capacity) {
      this.items.shift();
    }
    this.items.push(item);
  }

  upsert(predicate: (item: T) => boolean, item: T) {
    const index = this.items.findIndex(predicate);
    if (index >= 0) {
      this.items[index] = item;
      return;
    }
    this.push(item);
  }

  toArray(): T[] {
    return [...this.items];
  }

  clear() {
    this.items = [];
  }

  get length() {
    return this.items.length;
  }
}

// ---------------------------------------------------------------------------
// Session state
// ---------------------------------------------------------------------------

export interface BrowserSessionState {
  workspaceId: string;
  /** Session id within the workspace ("default" for legacy callers). */
  lensSessionId: string;
  sessionProfile: ResolvedLensSessionProfile;
  /**
   * The guest page itself, which is what every feature actually talks to:
   * navigation, CDP, console/network capture, downloads, annotations.
   *
   * Held directly because every feature reads it and none cares that the guest
   * is a renderer-owned `<webview>`. It stays inspectable via `isDestroyed()`
   * even after the guest is gone.
   */
  webContents: Electron.WebContents;
  /** webContents id of the guest, captured at creation (survives destroy). */
  webContentsId: number;
  authPopups: Set<BrowserWindow>;
  consoleLog: RingBuffer<BrowserConsoleEntry>;
  consoleRateLimiter: LensConsoleRateLimiter;
  networkRateLimiter: LensNetworkRateLimiter;
  networkLog: RingBuffer<BrowserNetworkEntry>;
  downloadLog: RingBuffer<LensDownloadEntry>;
  annotationOverlayActive: boolean;
  annotationNonce: string | null;
  annotationExtractDebugSource: boolean;
  /** Rotated for every top-level document navigation. */
  documentId: string;
  audioInputGrantedDocumentId?: string;
  annotations: LensAnnotation[];
  /** Highest annotation pin issued in this session; never lowered by navigation. */
  annotationPinFloor: number;
  /** True when the box-model inspect overlay is active for this session. */
  boxInspectActive: boolean;
  /** True when the session was opened only for MCP/headless inspection. */
  managedByMcp: boolean;
  /** Whether a renderer Lens tab is currently presenting this session. */
  visible: boolean;
  /** Prevents new work from entering while the session is being torn down. */
  closing: boolean;
  /** Stops guest events before closing the WebContents. */
  detachEventListeners: (() => void) | null;
  /** Monotonic activation order used to prefer the most recently shown tab. */
  lastVisibleAt: number;
  /**
   * Monotonic creation order.
   *
   * Only the hidden-guest cap reads it, and only to break ties between sessions
   * that have never been shown — they all carry `lastVisibleAt: 0`, so without
   * this the eviction victim among them is whatever the Map happens to yield.
   * Kept separate from `lastVisibleAt` on purpose: that field also drives which
   * session an agent call with no id targets, and seeding it at creation would
   * make a brand-new hidden session outrank a tab the user actually used.
   */
  createdSequence: number;
  /** Wall-clock time when this guest most recently became hidden. */
  lastHiddenAtMs: number;
  /** Wall-clock time when an agent most recently addressed this guest. */
  lastAgentTouchedAtMs: number;
  navigationState: BrowserNavigationState;
}

const CONSOLE_BUFFER_SIZE = 200;
const NETWORK_BUFFER_SIZE = 200;
const DOWNLOAD_BUFFER_SIZE = 200;
const MAX_LENS_AUTH_POPUPS = 3;
const lensGuestPreloadPath = resolveLensGuestPreloadScriptPath(
  import.meta.dirname,
);
let lensVisibilitySequence = 0;
let lensCreationSequence = 0;

/**
 * How many bound-but-hidden guests are kept alive at once.
 *
 * Every guest is a full renderer process even when its opacity is zero.
 * Capture leases temporarily enable hidden-page frame production; the count
 * cap and idle sleep policy bound the cost of retained workspace sessions.
 * Without a cap, workspace switching accumulates helper processes.
 *
 * Agent-driven sessions use a separate cap and a longer idle deadline so they
 * remain addressable without growing the renderer set without bound.
 */
export const MAX_HIDDEN_LENS_GUESTS = 3;
export const MAX_HIDDEN_AGENT_LENS_GUESTS = 4;
export const LENS_IDLE_TTL_MS = 15 * 60_000;
export const LENS_AGENT_IDLE_TTL_MS = 30 * 60_000;
export const LENS_IDLE_SWEEP_INTERVAL_MS = 60_000;
// A small guest count can still retain gigabytes. Reuse the existing eviction
// and URL restoration path after a grace period; never interrupt a live command.
export const LENS_MEMORY_GRACE_MS = 60_000;
export const LENS_AGENT_MEMORY_GRACE_MS = 5 * 60_000;

/** Registry keyed by sessionKey(workspaceId, lensSessionId). */
const sessions = new Map<string, BrowserSessionState>();
const resourceHistory = new LensResourceHistory();
const closingSessions = new Map<string, Promise<void>>();
let lensIdleSweepTimer: ReturnType<typeof setInterval> | null = null;

/**
 * webContents id → owning session, covering both the lens view itself and
 * any auth popups it spawned. Used to route shared-partition traffic
 * (network log, downloads) to the correct session.
 */
const webContentsSessionIndex = new Map<number, BrowserSessionState>();

/** Partition name → will-download listener cleanup (attached once per partition). */
const partitionDownloadCleanups = new Map<string, () => void>();
const networkRequestMetadata = new Map<
  string,
  {
    capture: boolean;
    startedAt: string;
    startedAtMs: number;
    requestHeaders?: ReturnType<typeof sanitizeLensNetworkHeaders>;
  }
>();
const MAX_NETWORK_REQUEST_METADATA = NETWORK_BUFFER_SIZE * 5;
const NETWORK_IPC_BATCH_INTERVAL_MS = 50;
const NETWORK_IPC_BATCH_SIZE = 64;
const networkIpcBatchBySessionKey = new Map<
  string,
  {
    workspaceId: string;
    lensSessionId: string;
    entries: Map<string, BrowserNetworkEntry>;
    latestEntry: BrowserNetworkEntry;
    timer: ReturnType<typeof setTimeout> | null;
  }
>();

function sessionKey(workspaceId: string, lensSessionId: string): string {
  return `${workspaceId}\u0000${lensSessionId}`;
}

function flushNetworkIpcBatch(key: string) {
  const batch = networkIpcBatchBySessionKey.get(key);
  if (!batch) {
    return;
  }
  if (batch.timer) {
    clearTimeout(batch.timer);
  }
  networkIpcBatchBySessionKey.delete(key);
  const entries = [...batch.entries.values()];
  const entry = batch.latestEntry;
  const renderer = getMainWindow()?.webContents;
  if (!entry || !renderer || renderer.isDestroyed()) {
    return;
  }
  renderer.send("lens:network-entry", {
    workspaceId: batch.workspaceId,
    lensSessionId: batch.lensSessionId,
    entries,
    entry,
  } satisfies BrowserNetworkEventPayload);
}

function clearNetworkIpcBatch(workspaceId: string, lensSessionId: string) {
  const key = sessionKey(workspaceId, lensSessionId);
  const batch = networkIpcBatchBySessionKey.get(key);
  if (batch?.timer) {
    clearTimeout(batch.timer);
  }
  networkIpcBatchBySessionKey.delete(key);
}

function queueNetworkIpcEntry(args: {
  workspaceId: string;
  lensSessionId: string;
  entry: BrowserNetworkEntry;
}) {
  const key = sessionKey(args.workspaceId, args.lensSessionId);
  let batch = networkIpcBatchBySessionKey.get(key);
  if (!batch) {
    batch = {
      workspaceId: args.workspaceId,
      lensSessionId: args.lensSessionId,
      entries: new Map(),
      latestEntry: args.entry,
      timer: null,
    };
    networkIpcBatchBySessionKey.set(key, batch);
  }
  batch.entries.set(args.entry.entryId, args.entry);
  batch.latestEntry = args.entry;
  if (batch.entries.size >= NETWORK_IPC_BATCH_SIZE) {
    flushNetworkIpcBatch(key);
    return;
  }
  if (!batch.timer) {
    batch.timer = setTimeout(
      () => flushNetworkIpcBatch(key),
      NETWORK_IPC_BATCH_INTERVAL_MS,
    );
    batch.timer.unref?.();
  }
}

export function normalizeLensSessionId(lensSessionId?: string | null): string {
  const trimmed = lensSessionId?.trim();
  return trimmed ? trimmed : DEFAULT_LENS_SESSION_ID;
}

function isCurrentBrowserSession(session: BrowserSessionState): boolean {
  return (
    sessions.get(sessionKey(session.workspaceId, session.lensSessionId)) ===
      session &&
    isLiveBrowserSessionForWebContents(session, session.webContentsId)
  );
}

function getSessionForWebContentsId(
  webContentsId: number,
): BrowserSessionState | undefined {
  return webContentsSessionIndex.get(webContentsId);
}

function findFirstSessionForPartition(
  partition: string,
): BrowserSessionState | undefined {
  for (const session of sessions.values()) {
    if (session.sessionProfile.partition === partition) {
      return session;
    }
  }
  return undefined;
}

/**
 * Resolve the session that should receive partition-scoped traffic for the
 * given webContents id. Only unattributed traffic may fall back to the first
 * live session on the partition (for example, service workers); attributed
 * traffic from a destroyed view must never be reassigned to a replacement.
 */
function resolvePartitionTrafficTarget(
  partition: string,
  webContentsId: number | undefined,
): BrowserSessionState | undefined {
  if (webContentsId !== undefined && webContentsId >= 0) {
    const owner = getSessionForWebContentsId(webContentsId);
    return owner && isCurrentBrowserSession(owner) ? owner : undefined;
  }
  return findFirstSessionForPartition(partition);
}

function isHttpOrHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function extractMimeType(
  responseHeaders: Record<string, string | string[]> | undefined,
): string | undefined {
  if (!responseHeaders) {
    return undefined;
  }

  for (const [headerName, headerValue] of Object.entries(responseHeaders)) {
    if (headerName.toLowerCase() !== "content-type") {
      continue;
    }
    const rawValue = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    return rawValue?.split(";")[0]?.trim();
  }

  return undefined;
}

function extractResponseSize(
  responseHeaders: Record<string, string | string[]> | undefined,
): number | undefined {
  if (!responseHeaders) {
    return undefined;
  }

  for (const [headerName, headerValue] of Object.entries(responseHeaders)) {
    if (headerName.toLowerCase() !== "content-length") {
      continue;
    }
    const rawValue = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }

  return undefined;
}

function networkRequestKey(partition: string, requestId: number) {
  return `${partition}:${requestId}`;
}

function formatNetworkTimestamp(timestamp: number) {
  const parsed = new Date(timestamp);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
}

function rememberNetworkRequest(
  key: string,
  metadata: {
    capture: boolean;
    startedAt: string;
    startedAtMs: number;
    requestHeaders?: ReturnType<typeof sanitizeLensNetworkHeaders>;
  },
) {
  if (networkRequestMetadata.size >= MAX_NETWORK_REQUEST_METADATA) {
    const oldestKey = networkRequestMetadata.keys().next().value;
    if (oldestKey) {
      networkRequestMetadata.delete(oldestKey);
    }
  }
  networkRequestMetadata.set(key, metadata);
}

function takeNetworkRequest(partition: string, requestId: number) {
  const key = networkRequestKey(partition, requestId);
  const metadata = networkRequestMetadata.get(key);
  networkRequestMetadata.delete(key);
  return metadata;
}

function getNetworkDurationMs(
  startedAtMs: number | undefined,
  completedAtMs: number,
) {
  if (
    startedAtMs === undefined ||
    !Number.isFinite(startedAtMs) ||
    !Number.isFinite(completedAtMs)
  ) {
    return undefined;
  }
  return Math.max(0, Math.round((completedAtMs - startedAtMs) * 100) / 100);
}

function openLensAuthPopup(args: {
  parent: BrowserWindow;
  session: Electron.Session;
  url: string;
  workspaceId: string;
  lensSessionId: string;
  owner: Electron.WebContents;
}): Electron.WindowOpenHandlerResponse {
  const deny = (outcome: "denied" | "routed-external" = "denied") => {
    recordLensPopup(args.owner, args.url, outcome);
    return { action: "deny" as const };
  };
  const ownerSession = sessions.get(
    sessionKey(args.workspaceId, args.lensSessionId),
  );
  if (
    !ownerSession ||
    ownerSession.webContents !== args.owner ||
    !isCurrentBrowserSession(ownerSession)
  ) {
    return deny();
  }
  if (ownerSession.authPopups.size >= MAX_LENS_AUTH_POPUPS) {
    pushGuestConsoleEntry(
      args.workspaceId,
      {
        level: "warn",
        text: "Lens blocked an excessive page popup request.",
        timestamp: new Date().toISOString(),
        source: args.url,
      },
      args.lensSessionId,
    );
    return deny();
  }

  if (args.url !== "about:blank" && !isHttpOrHttpsUrl(args.url)) {
    void openExternalWithFallback({ url: args.url });
    return deny("routed-external");
  }

  try {
    if (args.url !== "about:blank") assertNavigationAllowed(args.url);
  } catch (err) {
    pushGuestConsoleEntry(
      args.workspaceId,
      {
        level: "warn",
        text: `Lens popup blocked: ${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toISOString(),
        source: args.url,
      },
      args.lensSessionId,
    );
    return deny();
  }

  return {
    action: "allow",
    createWindow: (options) => {
      const popup = new BrowserWindow({
        ...options,
        parent: args.parent,
        modal: false,
        width: 520,
        height: 720,
        title: "Lens Sign-in",
        autoHideMenuBar: true,
        webPreferences: {
          ...options.webPreferences,
          preload: lensGuestPreloadPath,
          session: args.session,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
        },
      });

      const session = ownerSession;
      const popupWebContentsId = popup.webContents.id;
      bindLensAgentDialogs(popup.webContents, args.owner, session);
      recordLensPopup(args.owner, args.url, "opened");
      session.authPopups.add(popup);
      webContentsSessionIndex.set(popupWebContentsId, session);
      popup.on("closed", () => {
        session.authPopups.delete(popup);
        if (webContentsSessionIndex.get(popupWebContentsId) === session) {
          webContentsSessionIndex.delete(popupWebContentsId);
        }
      });

      const guardNavigation = (event: Electron.Event, targetUrl: string) => {
        if (!isCurrentBrowserSession(session)) {
          event.preventDefault();
          return;
        }
        if (targetUrl !== "about:blank" && !isHttpOrHttpsUrl(targetUrl)) {
          event.preventDefault();
          void openExternalWithFallback({ url: targetUrl });
          return;
        }

        try {
          if (targetUrl !== "about:blank") assertNavigationAllowed(targetUrl);
        } catch (err) {
          event.preventDefault();
          pushGuestConsoleEntry(
            args.workspaceId,
            {
              level: "warn",
              text: `Lens popup navigation blocked: ${
                err instanceof Error ? err.message : String(err)
              }`,
              timestamp: new Date().toISOString(),
              source: targetUrl,
            },
            args.lensSessionId,
          );
        }
      };

      popup.webContents.on("will-navigate", guardNavigation);
      popup.webContents.on("will-redirect", guardNavigation);

      popup.webContents.on("did-stop-loading", () => {
        setTimeout(() => {
          if (popup.isDestroyed() || !isCurrentBrowserSession(session)) {
            return;
          }
          void fillLensCredentialForWebContents(popup.webContents, {
            autoFillOnly: true,
          }).catch((error) => {
            if (popup.isDestroyed() || !isCurrentBrowserSession(session)) {
              return;
            }
            pushConsoleEntry(
              args.workspaceId,
              {
                level: "warn",
                text: `Saved Lens account fill failed: ${
                  error instanceof Error ? error.message : String(error)
                }`,
                timestamp: new Date().toISOString(),
                source: popup.webContents.getURL(),
              },
              args.lensSessionId,
            );
          });
        }, 300);
      });

      popup.webContents.setWindowOpenHandler(({ url }) =>
        openLensAuthPopup({ ...args, url }),
      );
      // Electron performs the original navigation, preserving opener, referrer and
      // POST body. Loading the URL ourselves would silently turn it into a GET.
      return popup.webContents;
    },
  };
}

// ---------------------------------------------------------------------------
// Partition-scoped handlers (shared by all sessions on one partition)
// ---------------------------------------------------------------------------

/**
 * (Re-)register the webRequest listeners for a partition. Electron keeps a
 * single webRequest listener per session, so registration is idempotent —
 * the listener routes each event to the owning lens session dynamically.
 */
function registerPartitionNetworkDispatch(
  ses: Electron.Session,
  partition: string,
): void {
  ses.webRequest.onBeforeSendHeaders(
    { urls: ["<all_urls>"] },
    (details, callback) => {
      const target = resolvePartitionTrafficTarget(
        partition,
        details.webContentsId,
      );
      if (target) {
        if (getLensCdpDiagnosticsState(target.webContentsId).enabled) {
          callback({ requestHeaders: details.requestHeaders });
          return;
        }
        const decision = target.networkRateLimiter.accept();
        if (decision.droppedCount > 0) {
          pushConsoleEntry(
            target.workspaceId,
            {
              level: "warn",
              text: `Lens network dropped ${decision.droppedCount} excessive requests.`,
              timestamp: new Date().toISOString(),
              source: "lens",
            },
            target.lensSessionId,
          );
        }
        rememberNetworkRequest(networkRequestKey(partition, details.id), {
          capture: decision.accepted,
          startedAt: formatNetworkTimestamp(details.timestamp),
          startedAtMs: details.timestamp,
          requestHeaders: decision.accepted
            ? sanitizeLensNetworkHeaders(details.requestHeaders)
            : undefined,
        });
      }
      callback({ requestHeaders: details.requestHeaders });
    },
  );

  ses.webRequest.onCompleted({ urls: ["<all_urls>"] }, (details) => {
    const requestMetadata = takeNetworkRequest(partition, details.id);
    if (!requestMetadata?.capture) {
      return;
    }
    const target = resolvePartitionTrafficTarget(
      partition,
      details.webContentsId,
    );
    if (!target) {
      return;
    }
    if (getLensCdpDiagnosticsState(target.webContentsId).enabled) {
      return;
    }
    pushNetworkEntry(
      target.workspaceId,
      {
        requestId: String(details.id),
        url: sanitizeLensNetworkUrl(details.url),
        method: details.method,
        status: details.statusCode,
        statusText: details.statusLine,
        resourceType: details.resourceType,
        mimeType: extractMimeType(details.responseHeaders),
        responseSize: extractResponseSize(details.responseHeaders),
        referrer: details.referrer || undefined,
        startedAt: requestMetadata?.startedAt,
        durationMs: getNetworkDurationMs(
          requestMetadata?.startedAtMs,
          details.timestamp,
        ),
        fromCache: details.fromCache,
        error:
          details.error && details.error !== "net::OK"
            ? details.error
            : undefined,
        requestHeaders: requestMetadata?.requestHeaders,
        responseHeaders: sanitizeLensNetworkHeaders(details.responseHeaders),
        timestamp: formatNetworkTimestamp(details.timestamp),
      },
      target.lensSessionId,
    );
  });

  ses.webRequest.onErrorOccurred({ urls: ["<all_urls>"] }, (details) => {
    const requestMetadata = takeNetworkRequest(partition, details.id);
    if (!requestMetadata?.capture) {
      return;
    }
    const target = resolvePartitionTrafficTarget(
      partition,
      details.webContentsId,
    );
    if (!target) {
      return;
    }
    if (getLensCdpDiagnosticsState(target.webContentsId).enabled) {
      return;
    }
    pushNetworkEntry(
      target.workspaceId,
      {
        requestId: String(details.id),
        url: sanitizeLensNetworkUrl(details.url),
        method: details.method,
        status: 0,
        resourceType: details.resourceType,
        referrer: details.referrer || undefined,
        startedAt: requestMetadata?.startedAt,
        durationMs: getNetworkDurationMs(
          requestMetadata?.startedAtMs,
          details.timestamp,
        ),
        fromCache: details.fromCache,
        error: details.error,
        requestHeaders: requestMetadata?.requestHeaders,
        timestamp: formatNetworkTimestamp(details.timestamp),
      },
      target.lensSessionId,
    );
  });
}

function ensurePartitionDownloadDispatch(
  ses: Electron.Session,
  partition: string,
): void {
  if (partitionDownloadCleanups.has(partition)) {
    return;
  }
  const cleanup = attachPartitionDownloadHandler(ses, (webContentsId) => {
    const target = resolvePartitionTrafficTarget(partition, webContentsId);
    if (!target) {
      return undefined;
    }
    return {
      workspaceId: target.workspaceId,
      lensSessionId: target.lensSessionId,
      onEntry: (entry) => {
        if (isCurrentBrowserSession(target)) {
          target.downloadLog.push(entry);
        }
      },
    };
  });
  partitionDownloadCleanups.set(partition, cleanup);
}

function releasePartitionHandlersIfUnused(partition: string): void {
  if (findFirstSessionForPartition(partition)) {
    return;
  }
  const cleanup = partitionDownloadCleanups.get(partition);
  if (cleanup) {
    try {
      cleanup();
    } catch {
      // Session object may already be gone.
    }
    partitionDownloadCleanups.delete(partition);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Identity and storage profile for a Lens session, resolved without creating
 * anything.
 *
 * This is the first half of opening a session on the DOM-guest surface: the
 * renderer needs the partition before it can mount a `<webview>`, and main
 * needs to have resolved that partition itself rather than accept one the
 * renderer chose. The guest arrives afterwards, through
 * `bindBrowserSessionGuest`.
 */
export function resolveBrowserSessionReservation(
  workspaceId: string,
  options?: Omit<LensSessionProfileArgs, "workspaceId"> & {
    lensSessionId?: string;
  },
): { lensSessionId: string; sessionProfile: ResolvedLensSessionProfile } {
  return {
    lensSessionId: normalizeLensSessionId(options?.lensSessionId),
    sessionProfile: resolveLensSessionProfile({
      workspaceId,
      sessionScope: options?.sessionScope,
      repositoryKey: options?.repositoryKey,
    }),
  };
}

/**
 * Everything a Lens session is, given the `<webview>` guest page the renderer
 * created for it.
 *
 * The permissions, the popup policy, the partition-level traffic dispatch, and
 * the shortcut relay are properties of *a Lens page*, independent of which
 * panel (if any) is showing it.
 */
function wireBrowserSession(args: {
  workspaceId: string;
  lensSessionId: string;
  sessionProfile: ResolvedLensSessionProfile;
  webContents: Electron.WebContents;
}): BrowserSessionState {
  const { workspaceId, lensSessionId, sessionProfile, webContents } = args;
  const ses = webContents.session;

  // Keep app DevTools shortcuts working while the guest page holds focus.
  //
  // A `<webview>` guest is a separate frame tree with its own focus, so keys
  // pressed in the page are delivered to the guest and never reach the host
  // document's listeners — the relay is what carries app shortcuts back.
  // Direct input on the page takes control back from an active agent. Input
  // while visual comments are on drafts feedback instead of driving the page.
  const noteDirectInput = (synthetic?: LensSyntheticInputKind) => {
    if (synthetic && consumeLensSyntheticInput(webContents.id, synthetic)) return;
    const owner = getSessionForWebContentsId(webContents.id);
    if (owner && !owner.annotationOverlayActive) noteLensDirectInput({ workspaceId, lensSessionId });
  };
  webContents.on("before-mouse-event", (_event, mouse) => {
    if (mouse.type === "mouseDown") noteDirectInput("mouseDown");
  });
  webContents.on("before-input-event", (event, input) => {
    const owner = getSessionForWebContentsId(webContents.id);
    if (!owner || !isCurrentBrowserSession(owner)) {
      return;
    }
    const findAction = input.type === "keyDown" && (
      isLensFindShortcut(input, process.platform === "darwin") ? "open" :
        isLensFindDismissShortcut(input) ? "dismiss" : null
    );
    if (findAction) {
      const renderer = getMainWindow()?.webContents;
      if (renderer && !renderer.isDestroyed()) {
        // Escape may also dismiss page UI. Only consume the app's open shortcut.
        if (findAction === "open") event.preventDefault();
        renderer.send("lens:find-shortcut", {
          workspaceId, lensSessionId, action: findAction,
        } satisfies LensFindShortcutPayload);
      }
      return;
    }
    if (isVisualCommentShortcutCandidate(input)) {
      const renderer = getMainWindow()?.webContents;
      if (renderer && !renderer.isDestroyed()) {
        event.preventDefault();
        renderer.send("lens:visual-comment-shortcut", {
          workspaceId,
          lensSessionId,
          key: input.key,
          code: input.code,
          shiftKey: input.shift,
          altKey: input.alt,
          ctrlKey: input.control,
          metaKey: input.meta,
          isComposing: input.isComposing,
        });
      }
      return;
    }
    // Zoom keys pressed in the guest zoom the guest page, not the app shell.
    // The app window's own handler never sees them while the guest has focus.
    const zoomAction = zoomActionFromInput(input);
    if (zoomAction) {
      event.preventDefault();
      if (!webContents.isDestroyed()) {
        webContents.setZoomFactor(
          nextZoomFactor(webContents.getZoomFactor(), zoomAction),
        );
        const size = getLensViewportSize(workspaceId, lensSessionId);
        const renderer = getMainWindow()?.webContents;
        if (size !== "fit" && renderer && !renderer.isDestroyed()) {
          renderer.send("lens:guest-viewport", {
            workspaceId,
            lensSessionId,
            webContentsId: webContents.id,
            size,
          } satisfies LensGuestViewportRequest);
        }
      }
      return;
    }
    if (!isDevToolsShortcut(input)) {
      // Only keys the page receives count; the app shortcuts above do not operate it.
      if (input.type === "keyDown" && !["Shift", "Control", "Alt", "Meta"].includes(input.key)) noteDirectInput();
      return;
    }
    event.preventDefault();
    toggleMainWindowDevTools();
  });

  // Trackpad pinch on the guest page. Electron keeps pinch zoom disabled
  // unless the visual zoom limits allow a range; 1..3 matches a typical
  // mobile-web pinch range. Pages that set user-scalable=no still refuse it.
  void webContents.setVisualZoomLevelLimits(1, LENS_PINCH_MAX_VISUAL_ZOOM).catch(() => undefined);

  /*
   * Silent until someone looks at it.
   *
   * Lens is a browser surface, so a page the user is watching must be able to
   * play through the selected system output device — but a guest is created
   * hidden, and an agent-opened session may never be shown at all. Unmuting at
   * wire time meant a page with an autoplaying video played out of the
   * speakers from a tab that does not exist, with nothing in the app to point
   * at and nothing to pause. Unmuted on first presentation, and left unmuted
   * after that, so switching tabs does not cut audio the user started.
   */
  webContents.setAudioMuted(true);

  // Idle guests remain throttled. A capture lease temporarily disables
  // throttling and restores this value after the native operation settles.
  webContents.setBackgroundThrottling(true);

  /*
   * A guest can die without main doing anything.
   *
   * It is owned by a `<webview>` element in the host renderer, so a host reload,
   * a host crash, a dev-time hot restart, or the guest's own renderer going away
   * all destroy the page while main's registry still points at it. Nothing else
   * observes that: the session would keep reporting itself to `list_sessions`,
   * keep winning `selectPreferredLensSession` on a frozen `visible: true`, and
   * keep answering `get-state` with a pre-death URL, forever for an agent-opened
   * session that has no tab to rebuild it.
   */
  const handleGuestGone = () => {
    lensCaptureLane.cancel(webContents.id, new Error("The Lens guest closed during capture."));
    reapDeadBrowserSession(webContents.id, "guest-gone");
  };
  webContents.once("destroyed", handleGuestGone);
  webContents.on("render-process-gone", handleGuestGone);

  // Grant only microphone and audio-output selection to a live Lens page.
  // Auth popups, stale views, camera, display capture, and every unrelated
  // permission continue to fail closed.
  installLensAudioPermissionHandlers(ses, (permissionWebContents) => {
    if (!permissionWebContents) {
      return false;
    }
    const owner = getSessionForWebContentsId(permissionWebContents.id);
    return (
      owner?.webContentsId === permissionWebContents.id &&
      isCurrentBrowserSession(owner)
    );
  }, (permissionWebContents) => {
    const owner = getSessionForWebContentsId(permissionWebContents.id);
    if (!owner) return;
    owner.audioInputGrantedDocumentId = owner.documentId;
    if (isCdpPageSleeping(owner.webContentsId)) void setCdpPageSleeping(owner.webContentsId, false).catch(() => undefined);
  });

  // Partition-level dispatchers route traffic back to the owning session.
  registerPartitionNetworkDispatch(ses, sessionProfile.partition);
  ensurePartitionDownloadDispatch(ses, sessionProfile.partition);

  bindLensAgentDialogs(webContents, webContents, { workspaceId, lensSessionId });
  webContents.setWindowOpenHandler(({ url }) => {
    const parent = getMainWindow();
    if (!parent) {
      recordLensPopup(webContents, url, "denied");
      return { action: "deny" };
    }
    return openLensAuthPopup({
      parent,
      session: ses,
      url,
      workspaceId,
      lensSessionId,
      owner: webContents,
    });
  });

  const session: BrowserSessionState = {
    workspaceId,
    lensSessionId,
    sessionProfile,
    webContents,
    webContentsId: webContents.id,
    authPopups: new Set(),
    consoleLog: new RingBuffer<BrowserConsoleEntry>(CONSOLE_BUFFER_SIZE),
    consoleRateLimiter: new LensConsoleRateLimiter(),
    networkRateLimiter: new LensNetworkRateLimiter(),
    networkLog: new RingBuffer<BrowserNetworkEntry>(NETWORK_BUFFER_SIZE),
    downloadLog: new RingBuffer<LensDownloadEntry>(DOWNLOAD_BUFFER_SIZE),
    annotationOverlayActive: false,
    annotationNonce: null,
    annotationExtractDebugSource: false,
    documentId: randomUUID(),
    annotations: [],
    annotationPinFloor: 0,
    boxInspectActive: false,
    managedByMcp: false,
    visible: false,
    closing: false,
    detachEventListeners: null,
    lastVisibleAt: 0,
    createdSequence: ++lensCreationSequence,
    lastHiddenAtMs: Date.now(),
    lastAgentTouchedAtMs: 0,
    navigationState: {
      url: "about:blank",
      title: "",
      canGoBack: false,
      canGoForward: false,
      isLoading: false,
    },
  };

  resourceHistory.opened(workspaceId, lensSessionId);
  sessions.set(sessionKey(workspaceId, lensSessionId), session);
  webContentsSessionIndex.set(session.webContentsId, session);
  startLensIdleSweep();
  return session;
}

/**
 * Forget a session whose guest is already gone, without announcing a close.
 *
 * Used only when a dead guest is being replaced by a fresh one for the same
 * session id. `destroyBrowserSession` is the wrong tool there: it tells the
 * renderer the session closed, which would drop the very tab that is in the
 * middle of restoring itself.
 */
function forgetDeadSessionState(session: BrowserSessionState): void {
  sessions.delete(sessionKey(session.workspaceId, session.lensSessionId));
  clearNetworkIpcBatch(session.workspaceId, session.lensSessionId);
  if (webContentsSessionIndex.get(session.webContentsId) === session) {
    webContentsSessionIndex.delete(session.webContentsId);
  }
  try {
    session.detachEventListeners?.();
  } catch {
    // The listeners are attached to a WebContents that is already gone.
  }
  session.detachEventListeners = null;
  session.consoleLog.clear();
  session.networkLog.clear();
  session.downloadLog.clear();
}

export type BindBrowserSessionGuestResult =
  | { ok: true; session: BrowserSessionState; created: boolean }
  | { ok: false; message: string };

/**
 * Adopt a `<webview>` guest the renderer created as the page behind a session.
 *
 * This is the inverted half of session creation. Main still decides the
 * session's identity and storage profile — `resolveBrowserSessionReservation`
 * ran before the renderer mounted anything — and everything the renderer
 * contributes is checked before it can matter: `decideLensGuestBind` establishes
 * that the nominated WebContents is a webview guest, embedded by the Lens host
 * window, running in the Session object main resolved for this partition.
 */
export function bindBrowserSessionGuest(args: {
  workspaceId: string;
  lensSessionId?: string;
  guestWebContentsId: number;
  sessionScope?: LensSessionScope;
  repositoryKey?: string | null;
}): BindBrowserSessionGuestResult {
  const { lensSessionId, sessionProfile } = resolveBrowserSessionReservation(
    args.workspaceId,
    {
      lensSessionId: args.lensSessionId,
      sessionScope: args.sessionScope,
      repositoryKey: args.repositoryKey,
    },
  );

  const host = getMainWindow()?.webContents;
  if (closingSessions.has(sessionKey(args.workspaceId, lensSessionId))) {
    return { ok: false, message: "Lens session is still closing" };
  }
  if (!host || host.isDestroyed()) {
    return { ok: false, message: "No main window available to host a guest" };
  }

  const guest = webContents.fromId(args.guestWebContentsId);
  if (!guest) {
    return {
      ok: false,
      message: `No WebContents with id ${args.guestWebContentsId}`,
    };
  }

  // Refuse a guest that already backs a different live session. Sessions share
  // partitions, so `decideLensGuestBind`'s partition check cannot catch this;
  // without it a renderer could point a second session at a live guest, and the
  // last writer to `webContentsSessionIndex` would silently steal its event
  // routing and traffic dispatch from the first.
  const currentOwner = getSessionForWebContentsId(args.guestWebContentsId);
  if (
    currentOwner &&
    !currentOwner.webContents.isDestroyed() &&
    !(
      currentOwner.workspaceId === args.workspaceId &&
      currentOwner.lensSessionId === lensSessionId
    )
  ) {
    return {
      ok: false,
      message: `Refused Lens guest: webContents ${args.guestWebContentsId} already backs session ${currentOwner.lensSessionId}`,
    };
  }

  const existing = getBrowserSession(args.workspaceId, lensSessionId);
  const decision = decideLensGuestBind({
    candidate: {
      type: guest.getType(),
      hostWebContentsId: guest.hostWebContents?.id ?? null,
      isExpectedPartition:
        guest.session === electronSession.fromPartition(sessionProfile.partition),
      isDestroyed: guest.isDestroyed(),
    },
    candidateWebContentsId: args.guestWebContentsId,
    hostWebContentsId: host.id,
    incumbent: existing
      ? {
          webContentsId: existing.webContentsId,
          isDestroyed: existing.webContents.isDestroyed(),
        }
      : null,
  });

  if (!decision.ok) {
    return { ok: false, message: `Refused Lens guest: ${decision.reason}` };
  }

  if (existing && !decision.replacesIncumbent) {
    return { ok: true, session: existing, created: false };
  }

  if (existing) {
    forgetDeadSessionState(existing);
    // The replacement is a different WebContents with a fresh CDP session, so
    // the outgoing one's refs and emulation overrides describe a page that is
    // gone. Keeping them would let a ref resolve, and would report an override
    // the new page does not have.
    disposeLensSnapshotState(existing.webContentsId);
  }

  const session = wireBrowserSession({
    workspaceId: args.workspaceId,
    lensSessionId,
    sessionProfile,
    webContents: guest,
  });

  // Enforced here rather than at open time because this is the moment a new
  // renderer process actually exists. The session being bound is exempt: it is
  // hidden until a panel reports otherwise, so a cap applied blindly would
  // evict the very tab the user just opened.
  enforceHiddenLensGuestCap(session);

  return { ok: true, session, created: true };
}

export async function clearBrowserSessionData(
  args: LensSessionProfileArgs,
): Promise<ResolvedLensSessionProfile> {
  const sessionProfile = resolveLensSessionProfile(args);
  const matchingSessions = [...sessions.values()].filter(
    (session) => session.sessionProfile.partition === sessionProfile.partition,
  );

  const ses = electronSession.fromPartition(sessionProfile.partition);
  await ses.clearStorageData();
  await ses.clearCache();

  for (const session of matchingSessions) {
    session.consoleLog.clear();
    session.networkLog.clear();
    clearNetworkIpcBatch(session.workspaceId, session.lensSessionId);
    session.downloadLog.clear();
    const wc = session.webContents;
    if (!wc.isDestroyed() && wc.getURL() !== "about:blank") {
      wc.reloadIgnoringCache();
    }
  }

  return sessionProfile;
}

export function getBrowserSession(
  workspaceId: string,
  lensSessionId?: string,
): BrowserSessionState | undefined {
  return sessions.get(
    sessionKey(workspaceId, normalizeLensSessionId(lensSessionId)),
  );
}

export type BrowserSessionLogKind = "console" | "network";

/**
 * Clear one diagnostic log without disturbing the page, downloads, or the
 * sibling log. Returns false when the requested session no longer exists.
 */
export function clearBrowserSessionLog(
  workspaceId: string,
  kind: BrowserSessionLogKind,
  lensSessionId?: string,
): boolean {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session) {
    return false;
  }

  if (kind === "console") {
    session.consoleLog.clear();
  } else {
    session.networkLog.clear();
    clearNetworkIpcBatch(session.workspaceId, session.lensSessionId);
  }
  clearLensCdpDiagnostics(session.webContentsId, kind);
  return true;
}

/** All live sessions belonging to one workspace. */
export function getWorkspaceBrowserSessions(
  workspaceId: string,
): BrowserSessionState[] {
  return [...sessions.values()].filter(
    (session) => session.workspaceId === workspaceId,
  );
}

export function resolvePreferredBrowserSession(
  workspaceId: string,
  lensSessionId?: string,
): BrowserSessionState | undefined {
  return selectPreferredLensSession(
    getWorkspaceBrowserSessions(workspaceId),
    lensSessionId,
  );
}

/**
 * Return a summary of active sessions for discovery. Pass a workspaceId to
 * restrict the listing to that workspace's sessions.
 */
export function listBrowserSessions(
  workspaceId?: string,
): LensSessionDescriptor[] {
  return [...sessions.values()]
    .filter((s) => workspaceId === undefined || s.workspaceId === workspaceId)
    .map((s) => ({
      workspaceId: s.workspaceId,
      lensSessionId: s.lensSessionId,
      url: s.navigationState.url,
      title: s.navigationState.title,
      isLoading: s.navigationState.isLoading,
      managedByMcp: s.managedByMcp,
      sessionScope: s.sessionProfile.scope,
    }));
}

export interface BrowserResourceMetrics {
  memoryBudgetKB?: number;
  resourceEvents?: LensResourceEvent[];
  sessions: number;
  visibleSessions: number;
  managedByMcpSessions: number;
  diagnosticsSessions: number;
  authPopups: number;
  consoleEntries: number;
  networkEntries: number;
  downloadEntries: number;
  cdpControllers: number;
  cdpClosingControllers: number;
  cdpInFlightCommands: number;
  cdpCloseDrainTimeouts: number;
  guests: Array<{
    workspaceId: string;
    lensSessionId: string;
    pid: number | null;
    visible: boolean;
    managedByMcp: boolean;
    url: string;
    sleeping?: boolean;
    keptActive?: boolean;
    protectionReasons?: string[];
  }>;
}

function getBrowserGuestPid(session: BrowserSessionState): number | null {
  try {
    if (session.webContents.isDestroyed()) {
      return null;
    }
    const pid = session.webContents.getOSProcessId();
    return pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/** Bounded lifecycle/log cardinalities used by the in-app resource monitor. */
/** Partition names (`persist:lens-...`) currently backing a live Lens guest. */
export function listActiveLensPartitions(): string[] {
  return [
    ...new Set(
      [...sessions.values()].map((session) => session.sessionProfile.partition),
    ),
  ];
}

export function getBrowserResourceMetrics(): BrowserResourceMetrics {
  const liveSessions = [...sessions.values()].filter(
    (session) => !session.closing,
  );
  const cdp = getCdpControllerResourceMetrics();
  return {
    memoryBudgetKB: lensMemoryBudgetKB(process.getSystemMemoryInfo().total),
    resourceEvents: resourceHistory.snapshot(),
    sessions: liveSessions.length,
    visibleSessions: liveSessions.filter((session) => session.visible).length,
    managedByMcpSessions: liveSessions.filter((session) => session.managedByMcp)
      .length,
    diagnosticsSessions: liveSessions.filter(
      (session) => getLensCdpDiagnosticsState(session.webContentsId).enabled,
    ).length,
    authPopups: liveSessions.reduce(
      (total, session) => total + session.authPopups.size,
      0,
    ),
    consoleEntries: liveSessions.reduce(
      (total, session) => total + session.consoleLog.length,
      0,
    ),
    networkEntries: liveSessions.reduce(
      (total, session) => total + session.networkLog.length,
      0,
    ),
    downloadEntries: liveSessions.reduce(
      (total, session) => total + session.downloadLog.length,
      0,
    ),
    cdpControllers: cdp.controllers,
    cdpClosingControllers: cdp.closingControllers,
    cdpInFlightCommands: cdp.inFlightCommands,
    cdpCloseDrainTimeouts: cdp.closeDrainTimeouts,
    guests: liveSessions.map((session) => ({
      workspaceId: session.workspaceId,
      lensSessionId: session.lensSessionId,
      pid: getBrowserGuestPid(session),
      visible: session.visible,
      managedByMcp: session.managedByMcp,
      url: session.navigationState.url,
      sleeping: isCdpPageSleeping(session.webContentsId),
      keptActive: isLensKeptActive(session.workspaceId, session.lensSessionId),
      protectionReasons: getLensProtectionReasons(session),
    })),
  };
}

export function getWebContentsForSession(
  workspaceId: string,
  lensSessionId?: string,
): Electron.WebContents | undefined {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session) return undefined;
  try {
    const wc = session.webContents;
    if (isCdpPageSleeping(session.webContentsId)) void setCdpPageSleeping(session.webContentsId, false).catch(() => undefined);
    return wc && !wc.isDestroyed() ? wc : undefined;
  } catch {
    return undefined;
  }
}

export function getSessionIdentityForWebContentsId(
  webContentsId: number,
): { workspaceId: string; lensSessionId: string } | undefined {
  for (const session of sessions.values()) {
    if (session.webContentsId === webContentsId) {
      return {
        workspaceId: session.workspaceId,
        lensSessionId: session.lensSessionId,
      };
    }
  }
  return undefined;
}

/** Tell the renderer a session ended, and why. Never throws. */
function notifyLensSessionClosed(
  session: BrowserSessionState,
  reason: LensSessionCloseReason,
): void {
  try {
    const renderer = getMainWindow()?.webContents;
    if (renderer && !renderer.isDestroyed()) {
      renderer.send("lens:session-closed", {
        workspaceId: session.workspaceId,
        lensSessionId: session.lensSessionId,
        reason,
      } satisfies LensSessionClosedPayload);
    }
  } catch {
    // A closing window must not block session teardown.
  }
}

/**
 * Drop a session whose page is already gone.
 *
 * Distinct from `destroyBrowserSession`, which tears a *live* page down: there
 * is nothing to close here, and issuing CDP cleanup at a destroyed target would
 * only throw. Distinct from `forgetDeadSessionState`, which is the rebind path
 * and deliberately stays silent because the tab it belongs to is mid-restore —
 * here the renderer has to hear about it, with a reason that says the tab should
 * survive.
 */
function reapDeadBrowserSession(
  guestWebContentsId: number,
  reason: LensSessionCloseReason,
): void {
  const session = webContentsSessionIndex.get(guestWebContentsId);
  if (!session || session.webContentsId !== guestWebContentsId) {
    return;
  }
  const key = sessionKey(session.workspaceId, session.lensSessionId);
  if (sessions.get(key) !== session || session.closing) {
    // Already being torn down deliberately, or already replaced by a rebind.
    return;
  }
  session.closing = true;
  sessions.delete(key);
  forgetDeadSessionState(session);
  session.visible = false;
  /*
   * The remembered URL is kept, unlike a deliberate close: this session's tab
   * is expected to come back, and landing it on `about:blank` is the one
   * behaviour the guest-hosting model would otherwise take away.
   */
  void disposeLensCdpDiagnostics(guestWebContentsId).catch(() => undefined);
  disposeLensSnapshotState(guestWebContentsId);
  releasePartitionHandlersIfUnused(session.sessionProfile.partition);
  notifyLensSessionClosed(session, reason);
}

/**
 * Keep the number of bound-but-hidden guests under {@link MAX_HIDDEN_LENS_GUESTS}.
 *
 * Eviction is a close, so it goes out as `lens:session-closed` with reason
 * `"evicted"` and the remembered-URL record is deliberately left in place: the
 * tab stays, and the next time a panel presents it the session is rebuilt on the
 * page it was on. Least-recently-presented first; a session that has never been
 * presented ranks by creation order, oldest first.
 */
export function setBrowserSessionKeptActive(workspaceId: string, lensSessionId: string, keepActive: boolean): void {
  if (!getBrowserSession(workspaceId, lensSessionId)) throw new Error("Lens session no longer exists");
  setLensKeptActive(workspaceId, lensSessionId, keepActive);
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (keepActive && session && isCdpPageSleeping(session.webContentsId)) void setCdpPageSleeping(session.webContentsId, false).catch(() => undefined);
}

function getLensProtectionReasons(session: BrowserSessionState): string[] {
  const reasons: string[] = [];
  if (session.visible) reasons.push("Visible");
  if (lensReopenCooldownUntil(resourceHistory.snapshot(), session.workspaceId, session.lensSessionId, Date.now()) > Date.now()) reasons.push("Recently reopened; cooldown");
  if (session.navigationState.isLoading) reasons.push("Page loading");
  if (session.audioInputGrantedDocumentId === session.documentId) reasons.push("Microphone access; retained until navigation");
  if (isLensKeptActive(session.workspaceId, session.lensSessionId)) reasons.push("Always keep active");
  if (getCdpInFlightCommandCount(session.webContentsId) > 0) reasons.push("Command running");
  if (session.authPopups.size > 0) reasons.push("Authentication open");
  if (session.downloadLog.toArray().some((entry) => entry.state === "progressing")) reasons.push("Downloading");
  if (!session.webContents.isDestroyed() && session.webContents.isCurrentlyAudible()) reasons.push("Audio playing");
  return reasons;
}

function getLensGuestEvictionCandidates() {
  return [...sessions.values()].map((session) => ({
    ...session,
    pid: getBrowserGuestPid(session),
    memoryProtected: getLensProtectionReasons(session).length > 0,
    cdpInFlight: getCdpInFlightCommandCount(session.webContentsId),
  }));
}

function enforceHiddenLensGuestCap(exempt?: BrowserSessionState): void {
  const candidates = getLensGuestEvictionCandidates();
  const exemptIdentity = exempt
    ? {
        workspaceId: exempt.workspaceId,
        lensSessionId: exempt.lensSessionId,
      }
    : undefined;
  const victims = selectEvictableLensGuests(candidates, {
    maxHidden: MAX_HIDDEN_LENS_GUESTS,
    exempt: exemptIdentity,
  });
  const agentVictims = selectEvictableAgentLensGuests(candidates, {
    maxHidden: MAX_HIDDEN_AGENT_LENS_GUESTS,
    exempt: exemptIdentity,
  });
  for (const victim of [...victims, ...agentVictims]) {
    void destroyBrowserSession(
      victim.workspaceId,
      victim.lensSessionId,
      "evicted",
    );
  }
}

function sweepIdleLensGuests(): void {
  const candidates = getLensGuestEvictionCandidates();
  if (candidates.length === 0) return;
  const nowMs = Date.now();
  const victims = selectIdleLensGuests(candidates, {
    nowMs,
    idleTtlMs: LENS_IDLE_TTL_MS,
    agentIdleTtlMs: LENS_AGENT_IDLE_TTL_MS,
  });
  const overBudget = selectOverBudgetLensGuests(candidates, {
    workingSetKBByPid: new Map(
      app.getAppMetrics().map((metric) => [metric.pid, metric.memory.workingSetSize]),
    ),
    budgetKB: lensMemoryBudgetKB(process.getSystemMemoryInfo().total),
    nowMs,
    graceMs: LENS_MEMORY_GRACE_MS,
    agentGraceMs: LENS_AGENT_MEMORY_GRACE_MS,
  });
  const uniqueVictims = new Map([...victims, ...overBudget].map((victim) => [
    sessionKey(victim.workspaceId, victim.lensSessionId), victim,
  ]));
  for (const candidate of selectIdleLensGuests(candidates, { nowMs, idleTtlMs: LENS_MEMORY_GRACE_MS, agentIdleTtlMs: LENS_AGENT_MEMORY_GRACE_MS })) {
    if (!uniqueVictims.has(sessionKey(candidate.workspaceId, candidate.lensSessionId)) && !isCdpPageSleeping(candidate.webContentsId)) {
      void setBrowserSessionSleeping(candidate.workspaceId, candidate.lensSessionId, true).catch(() => undefined);
    }
  }
  for (const victim of uniqueVictims.values()) {
    void destroyBrowserSession(
      victim.workspaceId,
      victim.lensSessionId,
      "evicted",
    );
  }
}

function startLensIdleSweep(): void {
  if (lensIdleSweepTimer) {
    return;
  }
  lensIdleSweepTimer = setInterval(
    sweepIdleLensGuests,
    LENS_IDLE_SWEEP_INTERVAL_MS,
  );
  lensIdleSweepTimer.unref?.();
}

function stopLensIdleSweep(): void {
  if (!lensIdleSweepTimer) {
    return;
  }
  clearInterval(lensIdleSweepTimer);
  lensIdleSweepTimer = null;
}

/** Mark an agent-owned guest active and apply the separate agent guest cap. */
export function markBrowserSessionManagedByMcp(
  session: BrowserSessionState,
): void {
  session.managedByMcp = true;
  session.lastAgentTouchedAtMs = Date.now();
  enforceHiddenLensGuestCap(session);
}

/** Refresh the idle deadline when an agent addresses an existing session. */
export function markBrowserSessionAgentTouched(
  session: BrowserSessionState,
): void {
  session.lastAgentTouchedAtMs = Date.now();
}

export async function setBrowserSessionSleeping(workspaceId: string, lensSessionId: string, sleeping: boolean): Promise<void> {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session || session.closing) throw new Error("Lens session no longer exists");
  if (sleeping && getLensProtectionReasons(session).length > 0) throw new Error("This page is protected by current activity.");
  await setCdpPageSleeping(session.webContentsId, sleeping);
  // Presentation or protected activity can arrive while the freeze command is pending.
  if (sleeping && getLensProtectionReasons(session).length > 0) await setCdpPageSleeping(session.webContentsId, false);
}

/** Reclaim hidden panel-owned guests after their workspace cache is dropped. */
export async function releaseHiddenLensGuestsForWorkspace(
  workspaceId: string,
): Promise<number> {
  const victims = getLensGuestEvictionCandidates().filter(
    (session) =>
      session.workspaceId === workspaceId &&
      !session.visible &&
      !session.managedByMcp &&
      !session.memoryProtected &&
      !session.closing &&
      session.cdpInFlight === 0 &&
      session.authPopups.size === 0 &&
      !session.downloadLog.toArray().some((entry) => entry.state === "progressing") &&
      !session.webContents.isDestroyed() &&
      !session.webContents.isCurrentlyAudible(),
  );
  await Promise.all(victims.map((victim) =>
    destroyBrowserSession(
      victim.workspaceId,
      victim.lensSessionId,
      "evicted",
    ),
  ));
  return victims.length;
}

export function destroyBrowserSession(
  workspaceId: string,
  lensSessionId?: string,
  reason: LensSessionCloseReason = "closed",
): Promise<void> {
  const normalizedLensSessionId = normalizeLensSessionId(lensSessionId);
  const closingKey = sessionKey(workspaceId, normalizedLensSessionId);
  /*
   * A deliberate close forgets the tab's state even when the page is already
   * gone or an eviction is still closing it; an evicted tab survives and keeps
   * both. Session ids are reused — the first Lens tab in every workspace is
   * `default` — so a kept pause or remembered URL would leak into the next
   * fresh tab.
   */
  if (reason !== "evicted") {
    forgetLensAutomation({ workspaceId, lensSessionId: normalizedLensSessionId });
    forgetLensSessionUrl(workspaceId, normalizedLensSessionId);
    rememberLensViewportSize(workspaceId, normalizedLensSessionId, "fit");
  }
  const pendingClose = closingSessions.get(closingKey);
  if (pendingClose) return pendingClose;
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session || session.closing) return Promise.resolve();

  session.closing = true;
  if (reason === "evicted") resourceHistory.released(session.workspaceId, session.lensSessionId);

  // Tombstone routing before any teardown work so late console/network events
  // cannot enqueue more renderer IPC while the page is closing.
  const key = sessionKey(session.workspaceId, session.lensSessionId);
  sessions.delete(key);
  clearNetworkIpcBatch(session.workspaceId, session.lensSessionId);
  if (webContentsSessionIndex.get(session.webContentsId) === session) {
    webContentsSessionIndex.delete(session.webContentsId);
  }
  session.detachEventListeners?.();
  session.detachEventListeners = null;

  session.visible = false;

  /*
   * Closing the page.
   *
   * A `<webview>` guest is owned by its element in the renderer, so main holds
   * no wrapper to close: draining the CDP side-channels and then emitting
   * `lens:session-closed` — which tells the renderer to remove the element,
   * and removing the element is what destroys the page — is the whole of it.
   * Calling `webContents.close()` here as well would only race that removal.
   */
  // Publish the close barrier before starting teardown. Reopening the same key
  // must wait until the old guest's removal has been sent to the renderer.
  const closePromise = Promise.resolve()
    .then(async () => {
      // The target owns its remote objects, so dispose local CDP state without
      // issuing cleanup commands that would race with the guest's destruction.
      try {
        disposeLensSnapshotState(session.webContentsId);
        const drainResult = await disposeLensCdpDiagnostics(
          session.webContentsId,
        );
        if (drainResult === "timed-out") {
          await appendRuntimeDiagnostic({
            scope: "lens",
            context: "cdp-close-drain",
            message: "Closing Lens with native CDP commands still in flight",
            metadata: {
              webContentsId: String(session.webContentsId),
            },
          }).catch(() => undefined);
        }
      } catch {
        // Continue with popup teardown even if debugger state is already stale.
      }

      for (const popup of [...session.authPopups]) {
        try {
          if (!popup.isDestroyed()) {
            webContentsSessionIndex.delete(popup.webContents.id);
            popup.destroy();
          }
        } catch {
          // Popup may already be closing.
        }
      }
      session.authPopups.clear();
    })
    .finally(() => {
      session.consoleLog.clear();
      session.networkLog.clear();
      session.downloadLog.clear();
      releasePartitionHandlersIfUnused(session.sessionProfile.partition);
      // This event removes the native guest. It must follow the bounded CDP
      // drain, including its timeout diagnostic, rather than race that drain.
      notifyLensSessionClosed(session, reason);
      closingSessions.delete(key);
    });
  closingSessions.set(key, closePromise);
  return closePromise;
}

export async function waitForBrowserSessionClose(
  workspaceId: string,
  lensSessionId: string,
): Promise<void> {
  await closingSessions.get(
    sessionKey(workspaceId, normalizeLensSessionId(lensSessionId)),
  );
}

export async function destroyAllBrowserSessions(): Promise<void> {
  stopLensIdleSweep();
  await Promise.allSettled([
    ...closingSessions.values(),
    ...[...sessions.values()].map((session) =>
      destroyBrowserSession(session.workspaceId, session.lensSessionId),
    ),
  ]);
}

/**
 * Record whether a renderer panel is currently showing this session's page.
 *
 * Purely a report, not a command: on the DOM-guest surface the renderer has
 * already shown or hidden the element by the time this arrives, and main cannot
 * override it. What main needs the answer for is session *choice* — an agent
 * call with no explicit session id targets the Lens tab the user is looking at,
 * falling back to the most recently shown one
 * (`resolvePreferredBrowserSession`). Without this signal every such call would
 * have to guess.
 */
export function setSessionPresented(
  workspaceId: string,
  presented: boolean,
  lensSessionId?: string,
): void {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session) return;
  const wasVisible = session.visible;
  session.visible = presented;
  if (presented) {
    if (!wasVisible) {
      lensCaptureLane.cancel(
        session.webContentsId,
        new Error("The Lens tab was shown during capture; retry the screenshot."),
      );
    }
    if (isCdpPageSleeping(session.webContentsId)) void setCdpPageSleeping(session.webContentsId, false).catch(() => undefined);
    session.lastHiddenAtMs = 0;
    session.lastVisibleAt = ++lensVisibilitySequence;
    // First sight of the page is what earns it the speakers. See the mute in
    // `wireBrowserSession`.
    try {
      if (!session.webContents.isDestroyed()) {
        enableLensPageAudioOutput(session.webContents);
      }
    } catch {
      // A page that is already gone cannot be unmuted, and need not be.
    }
  } else if (wasVisible) {
    session.lastHiddenAtMs = Date.now();
    enforceHiddenLensGuestCap();
  }
}

// ---------------------------------------------------------------------------
// Navigation state
// ---------------------------------------------------------------------------

export function updateNavigationState(
  workspaceId: string,
  patch: Partial<BrowserNavigationState>,
  lensSessionId?: string,
): BrowserNavigationState | undefined {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session) return undefined;
  Object.assign(session.navigationState, patch);
  /*
   * Kept outside the session object, because the session object is what dies.
   * A guest is a renderer-owned `<webview>`, so a renderer reload or crash
   * destroys the page and everything main holds about it; remembering the URL
   * here is what lets the rebuilt session come back to the same page instead of
   * `about:blank`. Recorded on every navigation rather than at teardown, since
   * a page can die without any teardown running at all.
   */
  if (patch.url !== undefined) {
    rememberLensSessionUrl(
      session.workspaceId,
      session.lensSessionId,
      patch.url,
    );
  }
  return { ...session.navigationState };
}

export function pushConsoleEntry(
  workspaceId: string,
  entry: Omit<BrowserConsoleEntry, "id"> & { id?: string },
  lensSessionId?: string,
): void {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session) {
    return;
  }

  const normalizedEntry = truncateLensConsoleEntry({
    ...entry,
    id: entry.id ?? randomUUID(),
    captureSource: entry.captureSource ?? "electron",
  });
  session.consoleLog.push(normalizedEntry);

  const renderer = getMainWindow()?.webContents;
  if (!renderer || renderer.isDestroyed()) {
    return;
  }

  renderer.send("lens:console-entry", {
    workspaceId,
    lensSessionId: session.lensSessionId,
    entry: normalizedEntry,
  } satisfies BrowserConsoleEventPayload);
}

/**
 * Route untrusted guest-page logs through per-session backpressure before
 * retaining or cloning them across IPC. Internal Lens diagnostics use
 * pushConsoleEntry directly so a noisy page cannot suppress lifecycle errors.
 */
export function pushGuestConsoleEntry(
  workspaceId: string,
  entry: Omit<BrowserConsoleEntry, "id"> & { id?: string },
  lensSessionId?: string,
): void {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session || session.closing) {
    return;
  }

  const decision = session.consoleRateLimiter.accept();
  if (!decision.accepted) {
    return;
  }

  if (decision.droppedCount > 0) {
    pushConsoleEntry(
      workspaceId,
      {
        level: "warn",
        text: `Lens console dropped ${decision.droppedCount} excessive page log entries.`,
        timestamp: new Date().toISOString(),
        source: "lens",
      },
      session.lensSessionId,
    );
  }

  pushConsoleEntry(workspaceId, entry, session.lensSessionId);
}

export function pushNetworkEntry(
  workspaceId: string,
  entry: Omit<BrowserNetworkEntry, "entryId" | "state"> & {
    entryId?: string;
    state?: BrowserNetworkEntry["state"];
  },
  lensSessionId?: string,
): void {
  const session = getBrowserSession(workspaceId, lensSessionId);
  if (!session) {
    return;
  }

  const state =
    entry.state ??
    (entry.error
      ? "failed"
      : entry.status !== undefined
        ? "complete"
        : "pending");
  const normalizedEntry: BrowserNetworkEntry = {
    ...entry,
    entryId:
      entry.entryId ??
      `${entry.captureSource ?? "webRequest"}:${entry.requestId}:${entry.startedAt ?? entry.timestamp}`,
    state,
    captureSource: entry.captureSource ?? "webRequest",
    completedAt:
      entry.completedAt ?? (state === "pending" ? undefined : entry.timestamp),
  };
  session.networkLog.upsert(
    (candidate) => candidate.entryId === normalizedEntry.entryId,
    normalizedEntry,
  );

  queueNetworkIpcEntry({
    workspaceId,
    lensSessionId: session.lensSessionId,
    entry: normalizedEntry,
  });
}
