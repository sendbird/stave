import { expect, test } from "@playwright/test";

/**
 * The empty Lens's "Running in this workspace" list, driven by the real hook
 * and surface: a slow answer for a workspace the Lens already left is never
 * shown or opened.
 */
test("an empty Lens lists its own workspace's servers and ignores a late answer after a switch", async ({ page }, testInfo) => {
  await page.goto("/?stavePreview=aui-regressions&theme=light");
  await expect(page.locator("main svg").first()).toBeVisible();
  await page.evaluate(async () => {
    const { React, createRoot } = await import("/tests/e2e/segmented-runtime.ts");
    const { LensPreviewSurface } = await import("/src/components/panes/surfaces/lens/LensPreviewSurface.tsx");
    const { useLensWorkspacePorts } = await import("/src/components/panes/surfaces/lens/useLensWorkspacePorts.ts");
    const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.style.cssText = "position:relative;width:720px;height:640px";
    document.body.append(host);
    const opened: string[] = [];
    let releaseA: (() => void) | null = null;
    const owned = (port: number) => ({ pid: port, processName: "node", host: "127.0.0.1", port, attribution: "owned" as const });
    window.api = { scripts: { listListeningPorts: async ({ workspaceId }: { workspaceId: string }) => {
      if (workspaceId === "ws-a") {
        // Workspace A answers only after the Lens moved on to B.
        await new Promise<void>((resolve) => { releaseA = resolve; });
        return { status: "available", ports: [owned(4173), owned(5173)] };
      }
      return { status: "available", ports: [owned(3000), { ...owned(6006), attribution: "inferred" as const }] };
    } } } as never;
    Object.assign(window, { lensServers: { opened, releaseA: () => releaseA?.() } });
    function Harness() {
      const [workspaceId, setWorkspaceId] = React.useState("ws-a");
      Object.assign(window, { switchLensWorkspace: setWorkspaceId });
      const servers = useLensWorkspacePorts({ workspaceId, enabled: true });
      return React.createElement(LensPreviewSurface, { placeholderRef: () => {}, chromeLayer: null, hasLensApi: true, isLoading: false, lastLoadError: null,
        isBlank: true, onEnterAddress: () => {}, runningServers: servers ? { ports: servers, onOpen: (server) => opened.push(server.url) } : null });
    }
    createRoot(host).render(React.createElement(StaveDesignProvider, null, React.createElement(Harness)));
    await document.fonts.ready;
  });
  const list = page.locator("[data-lens-running-servers]");
  // A is still being read: nothing is offered on a guess.
  await expect(list).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { switchLensWorkspace: (id: string) => void }).switchLensWorkspace("ws-b"));
  await expect(list.locator("[data-lens-running-server]")).toHaveCount(1);
  await expect(list).toContainText("Running in this workspace");
  await expect(list.locator('[data-lens-running-server="3000"]')).toBeVisible();
  // A's late answer arrives after the switch and changes nothing.
  await page.evaluate(() => (window as unknown as { lensServers: { releaseA: () => void } }).lensServers.releaseA());
  await page.waitForTimeout(200);
  await expect(list.locator("[data-lens-running-server]")).toHaveCount(1);
  await expect(list.locator('[data-lens-running-server="4173"]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("empty-lens-running-servers.png") });
  await list.getByRole("button", { name: "Open 127.0.0.1:3000 in Lens", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { lensServers: { opened: string[] } }).lensServers.opened)).toEqual(["http://127.0.0.1:3000"]);
});
