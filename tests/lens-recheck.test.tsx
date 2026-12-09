import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { registerPaneHostController } from "@/components/panes/pane-host-controller";
import { recheckLensRecordPage } from "@/components/panes/surfaces/lens/lens-recheck";
import { LensRecordRecheck } from "@/components/panes/surfaces/lens/LensRecordRecheck";
import { lensRecheckGate } from "@/lib/lens/lens-recheck";
import type { LensReviewRecord } from "@/lib/lens/lens-review-record";
import type { WorkspaceListeningPort, WorkspaceListeningPortsResult } from "@/lib/workspace-scripts/listening-ports";
import { useAppStore } from "@/store/app.store";

const WS = "ws-recheck";
const record: LensReviewRecord = {
  id: "record-1",
  taskId: "task-1",
  workspaceId: WS,
  lensSessionId: "lens-a",
  annotationId: "capture-a",
  pageUrl: "http://localhost:5173/settings",
  viewport: { width: 1280, height: 800, devicePixelRatio: 2 },
  before: { imageId: "image-a" },
  afterImagePath: "lens-review/record-1.png",
  documentId: "document-a",
  verdict: "confirmed",
  confirmedAt: "2026-12-01T00:00:00.000Z",
  capturedAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
const port = (overrides: Partial<WorkspaceListeningPort> = {}): WorkspaceListeningPort => ({
  pid: 41, processName: "node", host: "127.0.0.1", port: 5173, attribution: "owned", ...overrides,
});
const available = (...ports: WorkspaceListeningPort[]): WorkspaceListeningPortsResult => ({ status: "available", ports });
const gate = (result: WorkspaceListeningPortsResult | null, overrides: { currentWorkspaceId?: string; pageUrl?: string; lensAvailable?: boolean; readFor?: string } = {}) => lensRecheckGate({
  record: { workspaceId: WS, pageUrl: overrides.pageUrl ?? record.pageUrl },
  currentWorkspaceId: overrides.currentWorkspaceId ?? WS,
  read: result ? { workspaceId: overrides.readFor ?? WS, result } : null,
  lensAvailable: overrides.lensAvailable ?? true,
});

describe("when a kept Lens record's page can be checked again", () => {
  test("only while this workspace's own process serves the address", () => {
    expect(gate(available(port()))).toEqual({ status: "ready", url: record.pageUrl });
    // localhost may resolve to either loopback family, so a wildcard or IPv6 loopback listener serves it too.
    expect(gate(available(port({ host: "::" })))).toMatchObject({ status: "ready" });
    expect(gate(available(port({ host: "::1" })))).toMatchObject({ status: "ready" });
    // A literal address is served only by a listener of its own family.
    expect(gate(available(port({ host: "0.0.0.0" })), { pageUrl: "http://127.0.0.1:5173/" })).toMatchObject({ status: "ready" });
    expect(gate(available(port({ host: "::" })), { pageUrl: "http://[::1]:5173/" })).toMatchObject({ status: "ready" });
  });

  test("a port of the other loopback family is not the record's server", () => {
    // This workspace owns only IPv6 5173: whatever answers on IPv4 5173 is not confirmed as its process.
    expect(gate(available(port({ host: "::1" })), { pageUrl: "http://127.0.0.1:5173/form" })).toEqual({ status: "blocked", reason: "notRunning" });
    expect(gate(available(port({ host: "::" })), { pageUrl: "http://127.0.0.1:5173/form" })).toEqual({ status: "blocked", reason: "notRunning" });
    expect(gate(available(port({ host: "127.0.0.1" })), { pageUrl: "http://[::1]:5173/" })).toEqual({ status: "blocked", reason: "notRunning" });
    expect(gate(available(port({ host: "0.0.0.0" })), { pageUrl: "http://[::1]:5173/" })).toEqual({ status: "blocked", reason: "notRunning" });
    // An owned listener of the right family still counts when another family's is only inferred.
    expect(gate(available(port({ host: "::1", attribution: "inferred" }), port({ host: "127.0.0.1" })), { pageUrl: "http://127.0.0.1:5173/" }))
      .toMatchObject({ status: "ready" });
    expect(gate(available(port({ host: "::1" }), port({ host: "127.0.0.1", attribution: "inferred" })), { pageUrl: "http://127.0.0.1:5173/" }))
      .toEqual({ status: "blocked", reason: "notOwned" });
  });

  test("a stopped server, another project's port and a denied read leave only the earlier record", () => {
    // Stopped: nothing listens on the port any more.
    expect(gate(available())).toEqual({ status: "blocked", reason: "notRunning" });
    // Another project's server is never in this workspace's read; another port of this workspace does not count.
    expect(gate(available(port({ port: 3000 })))).toEqual({ status: "blocked", reason: "notRunning" });
    // A process Stave only guesses belongs here is not confirmed.
    expect(gate(available(port({ attribution: "inferred" })))).toEqual({ status: "blocked", reason: "notOwned" });
    // Port discovery failed or was refused.
    expect(gate({ status: "unavailable" })).toEqual({ status: "blocked", reason: "portsUnavailable" });
  });

  test("another workspace, a remote address, no read yet or no Lens never enable it", () => {
    expect(gate(available(port()), { currentWorkspaceId: "ws-other" })).toEqual({ status: "blocked", reason: "otherWorkspace" });
    expect(gate(available(port()), { pageUrl: "https://example.com/settings" })).toEqual({ status: "blocked", reason: "notLocal" });
    expect(gate(available(port()), { pageUrl: "file:///tmp/index.html" })).toEqual({ status: "blocked", reason: "notLocal" });
    expect(gate(null)).toEqual({ status: "blocked", reason: "checking" });
    // A read that answered for the workspace shown before is not this workspace's.
    expect(gate(available(port()), { readFor: "ws-before" })).toEqual({ status: "blocked", reason: "checking" });
    expect(gate(available(port()), { lensAvailable: false })).toEqual({ status: "blocked", reason: "lensUnavailable" });
  });
});

const calls: string[] = [];
let ports: WorkspaceListeningPortsResult = available(port());
let onOpen: (() => void) | null = null;
// A mounted pane host takes the Lens tab opens; without one they would queue
// and spill into whichever later test registers a host in this process.
let unregisterPaneHost: (() => void) | null = null;
const originalWindow = (globalThis as { window?: unknown }).window;

beforeEach(() => {
  calls.length = 0;
  ports = available(port());
  onOpen = null;
  unregisterPaneHost = registerPaneHostController({
    openSurface: (surface) => { calls.push(`pane ${surface.kind}`); return true; },
    closeSurface: () => {},
    focusSurface: () => {},
    splitActivePanel: () => {},
    toggleTerminalGroup: () => {},
  });
  (globalThis as { window?: unknown }).window = {
    ...(originalWindow as object ?? {}),
    api: {
      scripts: { listListeningPorts: async ({ workspaceId }: { workspaceId: string }) => { calls.push(`ports ${workspaceId}`); return ports; } },
      lens: {
        openSession: async ({ lensSessionId }: { lensSessionId: string }) => { calls.push(`open ${lensSessionId}`); onOpen?.(); return { ok: true }; },
        navigate: async ({ lensSessionId, url }: { lensSessionId: string; url: string }) => { calls.push(`navigate ${lensSessionId} ${url}`); return { ok: true }; },
      },
    },
  };
  useAppStore.setState({ activeWorkspaceId: WS, lensTabs: [{ id: "lens-a" }, { id: "lens-b" }] as never });
});
afterEach(async () => {
  unregisterPaneHost?.();
  unregisterPaneHost = null;
  (globalThis as { window?: unknown }).window = originalWindow;
  applyAppLocale("en");
  await i18n.changeLanguage("en");
});

describe("checking the current screen again", () => {
  test("reads the ports again and moves the record's own Lens tab to its address", async () => {
    expect(await recheckLensRecordPage(record)).toEqual({ status: "opened", lensSessionId: "lens-a" });
    expect(calls).toEqual([`ports ${WS}`, "pane lens", "open lens-a", `navigate lens-a ${record.pageUrl}`]);
  });

  test("a server that stopped since the list was shown opens nothing", async () => {
    ports = available();
    expect(await recheckLensRecordPage(record)).toEqual({ status: "blocked", reason: "notRunning" });
    expect(calls).toEqual([`ports ${WS}`]);
  });

  test("a denied port read opens nothing", async () => {
    ports = { status: "unavailable" };
    expect(await recheckLensRecordPage(record)).toEqual({ status: "blocked", reason: "portsUnavailable" });
    expect(calls).toEqual([`ports ${WS}`]);
  });

  test("a record of another workspace does not read its ports or open anything", async () => {
    useAppStore.setState({ activeWorkspaceId: "ws-other" });
    expect(await recheckLensRecordPage(record)).toEqual({ status: "blocked", reason: "otherWorkspace" });
    expect(calls).toEqual([]);
  });

  test("moving to another workspace while the session opens stops before navigating", async () => {
    onOpen = () => useAppStore.setState({ activeWorkspaceId: "ws-other" });
    expect(await recheckLensRecordPage(record)).toEqual({ status: "blocked", reason: "otherWorkspace" });
    expect(calls).toEqual([`ports ${WS}`, "pane lens", "open lens-a"]);
  });

  test("with the record's tab closed, the newest Lens tab is reused", async () => {
    useAppStore.setState({ lensTabs: [{ id: "lens-b" }] as never });
    expect(await recheckLensRecordPage(record)).toEqual({ status: "opened", lensSessionId: "lens-b" });
  });
});

describe("the record's two actions", () => {
  const render = (recheckGate: ReturnType<typeof gate>) => renderToStaticMarkup(createElement(LensRecordRecheck, { record, gate: recheckGate },
    createElement("button", { "data-show": "" }, "Show comparison")));

  test("opening the earlier record stays available while checking the screen again is disabled with its reason", async () => {
    const blocked = render(gate(available()));
    expect(blocked).toContain("data-show");
    expect(blocked).toContain('data-lens-record-recheck="notRunning"');
    expect(blocked).toMatch(/<button[^>]*disabled=""[^>]*data-lens-record-recheck="notRunning"|<button[^>]*data-lens-record-recheck="notRunning"[^>]*disabled=""/);
    expect(blocked).toContain("port 5173");
    const ready = render(gate(available(port())));
    expect(ready).toContain('data-lens-record-recheck="ready"');
    expect(ready).toContain("Check the current screen again");
    expect(ready).not.toContain("data-lens-record-recheck-note");
    applyAppLocale("ko");
    await i18n.changeLanguage("ko");
    const ko = render(gate({ status: "unavailable" }));
    expect(ko).toContain("현재 화면 다시 확인");
    expect(ko).toContain("포트를 읽지 못해 이전 기록만 열 수 있습니다");
  });
});
