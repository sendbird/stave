import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  E2E_LENS_SESSION_ID,
  E2E_WORKSPACE_ID,
  launchStave,
  openLensSurface,
  seedRepository,
  type StaveApp,
} from "./harness/stave-app";
import {
  callStaveMcpTool,
  waitForStaveMcpEndpoint,
  type McpToolResult,
  type StaveMcpEndpoint,
} from "./harness/stave-mcp";

/**
 * Native qualification for Lens console and network diagnostics.
 *
 * The fixture is local and deterministic. The test drives the browser through
 * the app's local MCP server, enables the real Lens CDP capture through the
 * renderer-to-main bridge, then causes one console event and one fetch inside
 * the actual Lens guest. No IPC or browser API is mocked.
 *
 * Requires the existing `out/` desktop build (`bun run build:desktop` is owned
 * by the parent qualification when source/build drift needs resolving).
 */

const CONSOLE_MARKER = "lens-native-cdp-console-marker-4de4c81c";
const NETWORK_MARKER = "lens-native-cdp-network-marker-4de4c81c";

const FIXTURE_HTML = `<!doctype html>
<html>
  <head><title>lens diagnostics fixture</title></head>
  <body>
    <h1 id="heading">lens diagnostics fixture</h1>
    <script>
      window.__diagnosticsFixtureReady = true;
    </script>
  </body>
</html>`;

let stave: StaveApp;
let endpoint: StaveMcpEndpoint;
let repositoryDir: string;
let server: Server;
let origin: string;

async function startFixtureServer(): Promise<void> {
  server = createServer((request, response) => {
    if (request.url?.startsWith("/api/diagnostic")) {
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(JSON.stringify({ ok: true, marker: NETWORK_MARKER }));
      return;
    }

    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(FIXTURE_HTML);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (typeof address === "string" || address === null) {
    throw new Error("diagnostics fixture server did not bind a port");
  }
  origin = `http://127.0.0.1:${address.port}`;
}

function callTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<McpToolResult> {
  return callStaveMcpTool(endpoint, name, {
    workspaceId: E2E_WORKSPACE_ID,
    lensSessionId: E2E_LENS_SESSION_ID,
    ...args,
  });
}

type ConsolePayload = {
  entries: Array<{
    text: string;
    level: string;
    captureSource?: string;
  }>;
};

type NetworkPayload = {
  entries: Array<{
    url: string;
    method: string;
    state: string;
    status?: number;
    resourceType?: string;
    captureSource?: string;
    requestHeaders?: Record<string, string[]>;
  }>;
};

test.beforeAll(async () => {
  repositoryDir = await mkdtemp(path.join(tmpdir(), "stave-e2e-project-"));
  await startFixtureServer();

  stave = await launchStave();
  await expect(stave.page.getByTestId("workspace-pane-host")).toBeVisible({
    timeout: 30_000,
  });
  await seedRepository(stave.page, {
    repositoryPath: repositoryDir,
    settings: {
      lensCdpApprovedHosts: ["127.0.0.1"],
      lensDeveloperModeCdp: true,
    },
  });

  endpoint = await waitForStaveMcpEndpoint(stave.userDataDir);
  await expect
    .poll(
      async () => {
        const result = await callTool("stave_lens_navigate", {
          url: `${origin}/fixture`,
        });
        return result.isError ? result.text : "ok";
      },
      { timeout: 30_000 },
    )
    .toBe("ok");

  const capture = await stave.page.evaluate(
    async (args) => {
      const setCapture = window.api?.lens?.setDiagnosticsCapture;
      if (!setCapture) {
        throw new Error("Lens diagnostics capture API is unavailable");
      }
      return setCapture({ ...args, enabled: true });
    },
    {
      workspaceId: E2E_WORKSPACE_ID,
      lensSessionId: E2E_LENS_SESSION_ID,
    },
  );
  expect(capture.ok, capture.message).toBe(true);
  expect(capture.state?.enabled).toBe(true);
});

test.afterAll(async () => {
  if (stave) {
    await stave.page
      .evaluate(
        async (args) =>
          window.api?.lens?.setDiagnosticsCapture?.({
            ...args,
            enabled: false,
          }),
        {
          workspaceId: E2E_WORKSPACE_ID,
          lensSessionId: E2E_LENS_SESSION_ID,
        },
      )
      .catch(() => undefined);
  }
  await stave?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  if (repositoryDir) {
    await rm(repositoryDir, { recursive: true, force: true });
  }
});

test("real CDP diagnostics capture a console marker and request metadata", async () => {
  const expression = `(() => {
    console.warn(${JSON.stringify(CONSOLE_MARKER)});
    return fetch(${JSON.stringify(`${origin}/api/diagnostic`)}).then((response) => response.json());
  })()`;
  const evaluated = await callTool("stave_lens_evaluate", { expression });
  expect(evaluated.isError, evaluated.text).toBe(false);

  await expect
    .poll(
      async () => {
        const result = await callTool("stave_lens_get_console", { limit: 50 });
        if (result.isError) return null;
        const payload = result.structuredContent as ConsolePayload;
        return (
          payload.entries.find((entry) =>
            entry.text.includes(CONSOLE_MARKER),
          ) ?? null
        );
      },
      { timeout: 20_000 },
    )
    .toMatchObject({
      level: "warn",
      captureSource: "cdp",
      text: expect.stringContaining(CONSOLE_MARKER),
    });

  await expect
    .poll(
      async () => {
        const result = await callTool("stave_lens_get_network", { limit: 50 });
        if (result.isError) return null;
        const payload = result.structuredContent as NetworkPayload;
        return (
          payload.entries.find((entry) =>
            entry.url.endsWith("/api/diagnostic"),
          ) ?? null
        );
      },
      { timeout: 20_000 },
    )
    .toMatchObject({
      url: `${origin}/api/diagnostic`,
      method: "GET",
      state: "complete",
      status: 200,
      resourceType: "xhr",
      captureSource: "cdp",
    });
});

test("console and network details attach to the active task and show removable chips", async ({}, testInfo) => {
  const { page } = stave;
  await openLensSurface(page);
  await page.getByRole("button", { name: "Create new pane tab" }).click();
  await page.getByRole("menuitem", { name: "New Task", exact: true }).click();
  const taskTab = page.locator('[data-pane-tab-chip^="task:"]').last();
  const taskId = (await taskTab.getAttribute("data-pane-tab-chip"))!.slice("task:".length);
  const readLogs = () => page.evaluate(async ({ workspaceId, taskId }) => {
    const shell = (await window.api.persistence?.loadWorkspaceShell?.({ workspaceId }))?.shell;
    return shell?.promptDraftByTask?.[taskId]?.attachments.filter((item) => item.kind === "lens-log") ?? [];
  }, { workspaceId: E2E_WORKSPACE_ID, taskId });

  await page.locator('[data-pane-tab-chip="lens:default"]').click();
  const marker = "Task draft console error";
  const result = await callTool("stave_lens_evaluate", {
    expression: `console.error(${JSON.stringify(marker)}); fetch("/api/diagnostic?attach=1").then((response) => response.text())`,
  });
  expect(result.isError, result.text).toBe(false);

  await page.getByRole("button", { name: /^Show console/ }).click();
  await page.getByTestId("lens-console-entry-list").getByRole("button", { name: new RegExp(marker) }).click();
  const consoleDetail = page.getByTestId("lens-console-entry-detail");
  await consoleDetail.getByRole("button", { name: "Add to chat", exact: true }).click();
  await expect.poll(readLogs).toMatchObject([{ kind: "lens-log", entries: [{ kind: "console" }], content: expect.stringContaining(marker) }]);

  await page.getByRole("button", { name: /^Show network/ }).click();
  await page.getByTestId("lens-network-entry-list").getByRole("button", { name: /diagnostic\?attach=1/ }).click();
  await page.getByTestId("lens-network-entry-detail").getByRole("button", { name: "Add to chat", exact: true }).click();
  await expect.poll(readLogs).toMatchObject([
    { entries: [{ kind: "console" }] },
    { entries: [{ kind: "network" }], content: expect.stringContaining("/api/diagnostic?attach=1") },
  ]);

  await taskTab.click();
  const chips = page.getByTestId("lens-log-chip");
  await expect(chips).toHaveCount(2);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("stave:open-settings", { detail: { section: "theme" } })));
    const settings = page.getByRole("dialog");
    await settings.getByRole("button", { name: colorScheme === "dark" ? "Dark" : "Light", exact: true }).click();
    await settings.getByRole("button", { name: "Back to app", exact: true }).click();
    await expect.poll(() => page.locator("html").evaluate((root) => root.classList.contains("dark"))).toBe(colorScheme === "dark");
    const consoleChip = chips.filter({ hasText: marker });
    await expect(consoleChip).toBeVisible();
    const remove = consoleChip.getByRole("button", { name: /^Remove Lens console entry/ });
    const chipBounds = (await consoleChip.boundingBox())!;
    const buttonBounds = (await remove.boundingBox())!;
    expect(Math.abs(chipBounds.y + chipBounds.height / 2 - buttonBounds.y - buttonBounds.height / 2)).toBeLessThanOrEqual(1);
    await consoleChip.screenshot({ path: testInfo.outputPath(`lens-log-chip-${colorScheme}.png`) });
  }
  await chips.filter({ hasText: marker }).getByRole("button", { name: /^Remove Lens console entry/ }).click();
  await expect(chips).toHaveCount(1);
  await expect.poll(readLogs).toMatchObject([{ entries: [{ kind: "network" }] }]);
});
