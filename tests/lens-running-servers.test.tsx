import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { lensRunningServers, type WorkspaceListeningPortsResult } from "@/lib/workspace-scripts/listening-ports";
import { LensPreviewSurface } from "@/components/panes/surfaces/lens/LensPreviewSurface";

afterEach(async () => { applyAppLocale("en"); await i18n.changeLanguage("en"); });

const available = (ports: Array<{ port: number; host?: string; attribution?: "owned" | "inferred"; pid?: number }>): WorkspaceListeningPortsResult => ({
  status: "available",
  ports: ports.map(({ port, host = "127.0.0.1", attribution = "owned", pid = port }) => ({ pid, processName: "node", host, port, attribution })),
});

describe("servers an empty Lens offers", () => {
  test("lists only this workspace's own ports, one per address, in port order", () => {
    const servers = lensRunningServers({ workspaceId: "ws-a", result: available([{ port: 5173 }, { port: 4173 }, { port: 6006, attribution: "inferred" },
      { port: 5173, pid: 9 }, { port: 3000, host: "::" }]) }, "ws-a");
    expect(servers?.map((server) => [server.port, server.url])).toEqual([[3000, "http://[::1]:3000"], [4173, "http://127.0.0.1:4173"], [5173, "http://127.0.0.1:5173"]]);
  });

  test("an empty list stays empty; discovery that failed lists nothing", () => {
    expect(lensRunningServers({ workspaceId: "ws-a", result: available([]) }, "ws-a")).toEqual([]);
    expect(lensRunningServers({ workspaceId: "ws-a", result: { status: "unavailable" } }, "ws-a")).toBeNull();
  });

  test("an answer read for another workspace is never shown, however late it arrives", () => {
    expect(lensRunningServers({ workspaceId: "ws-a", result: available([{ port: 4173 }]) }, "ws-b")).toBeNull();
    expect(lensRunningServers({ workspaceId: "ws-a", result: available([{ port: 4173 }]) }, null)).toBeNull();
  });
});

describe("the empty Lens", () => {
  const render = (ports: Parameters<typeof LensPreviewSurface>[0]["runningServers"]) => renderToStaticMarkup(createElement(LensPreviewSurface, {
    placeholderRef: () => {}, chromeLayer: null, hasLensApi: true, isLoading: false, lastLoadError: null, isBlank: true,
    onEnterAddress: () => {}, onOpenTools: () => {}, runningServers: ports }));

  test("shows the workspace's running ports beside the address and tools actions", async () => {
    const servers = lensRunningServers({ workspaceId: "ws-a", result: available([{ port: 4173 }, { port: 5173 }]) }, "ws-a")!;
    const html = render({ ports: servers, onOpen: () => {} });
    expect(html).toContain("Running in this workspace");
    expect(html).toContain('data-lens-running-server="4173"');
    expect(html).toContain('data-lens-running-server="5173"');
    expect(html).toContain('aria-label="Open 127.0.0.1:4173 in Lens"');
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    expect(render({ ports: servers, onOpen: () => {} })).toContain("이 Workspace에서 실행 중");
  });

  test("no ports, or none read yet, adds nothing", () => {
    expect(render({ ports: [], onOpen: () => {} })).not.toContain("data-lens-running-servers");
    expect(render(null)).not.toContain("data-lens-running-servers");
  });
});
