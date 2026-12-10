import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  E2E_LENS_SESSION_ID,
  E2E_WORKSPACE_ID,
  launchStave,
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
 * Native qualification for a Lens page link download.
 *
 * The fixture and its bytes are local and deterministic. The test clicks a
 * real anchor inside the Lens guest, both directly and through the app's MCP
 * server. It checks the native cancellation event and reads approved files
 * from the throwaway launch profile.
 * No IPC or browser API is mocked, and no developer Downloads directory is
 * touched.
 *
 * Requires the existing `out/` desktop build (`bun run build:desktop` is owned
 * by the parent qualification when source/build drift needs resolving).
 */

const DOWNLOAD_URL_PATH = "/assets/report.txt";
const DOWNLOAD_FILENAME = "lens-fixture.txt";
const DOWNLOAD_TEXT = "stave lens native download fixture\n".repeat(64);

const FIXTURE_HTML = `<!doctype html>
<html>
  <head><title>lens download fixture</title></head>
  <body>
    <h1>lens download fixture</h1>
    <a id="download" href="${DOWNLOAD_URL_PATH}" download>Download report</a>
    <a id="deny-download" href="${DOWNLOAD_URL_PATH}?hold=1" download>Download report slowly</a>
  </body>
</html>`;

let stave: StaveApp;
let endpoint: StaveMcpEndpoint;
let repositoryDir: string;
let server: Server;
let origin: string;
let manualDownloadAt: number;

async function startFixtureServer(): Promise<void> {
  server = createServer((request, response) => {
    if (request.url === DOWNLOAD_URL_PATH || request.url === `${DOWNLOAD_URL_PATH}?hold=1`) {
      const bytes = Buffer.from(DOWNLOAD_TEXT, "utf8");
      response.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": `attachment; filename="${DOWNLOAD_FILENAME}"`,
        "content-length": bytes.length,
        "cache-control": "no-store",
      });
      // Leave a real native transfer in progress while the approval is shown.
      response.write(bytes.subarray(0, 1024));
      const remainingDelay = request.url.endsWith("?hold=1") ? 30_000 : 1_000;
      const remainder = setTimeout(() => response.end(bytes.subarray(1024)), remainingDelay);
      response.once("close", () => clearTimeout(remainder));
      return;
    }

    response.writeHead(request.url === "/fixture" ? 200 : 404, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(request.url === "/fixture" ? FIXTURE_HTML : "not found");
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (typeof address === "string" || address === null) {
    throw new Error("download fixture server did not bind a port");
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

type DownloadEntry = {
  url: string;
  filename: string;
  savePath: string;
  mimeType?: string;
  totalBytes?: number;
  receivedBytes?: number;
  state: string;
  startedAt: string;
  completedAt?: string;
};

type DownloadsPayload = { entries: DownloadEntry[] };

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
      lensAgentPresentationMode: "agent-decides",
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
  manualDownloadAt = Date.now() + 5_000;
});

test.afterAll(async () => {
  await stave?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  if (repositoryDir) {
    await rm(repositoryDir, { recursive: true, force: true });
  }
});

function downloadsDirectory() {
  return path.join(stave.userDataDir, "lens-downloads", E2E_WORKSPACE_ID);
}

async function latestEntry(): Promise<DownloadEntry | undefined> {
  const result = await callTool("stave_lens_list_downloads");
  expect(result.isError, result.text).toBe(false);
  return (result.structuredContent as DownloadsPayload).entries.at(-1);
}

async function expectSaved(filename: string) {
  await expect.poll(latestEntry).toMatchObject({
    url: `${origin}${DOWNLOAD_URL_PATH}`,
    filename,
    mimeType: "text/plain",
    state: "completed",
    totalBytes: Buffer.byteLength(DOWNLOAD_TEXT),
    receivedBytes: Buffer.byteLength(DOWNLOAD_TEXT),
    startedAt: expect.any(String),
    completedAt: expect.any(String),
  });
  const entry = await latestEntry();
  expect(await realpath(entry!.savePath)).toBe(await realpath(path.join(downloadsDirectory(), filename)));
  expect(await readFile(entry!.savePath, "utf8")).toBe(DOWNLOAD_TEXT);
}

function approvalDialog() {
  return stave.page.getByRole("dialog", { name: "Allow Lens download?" });
}

async function waitForApproval(click: Promise<McpToolResult>) {
  await Promise.race([
    expect(approvalDialog()).toBeVisible(),
    click.then((result) => {
      expect(result.isError, result.text).toBe(false);
      return expect(approvalDialog()).toBeVisible();
    }),
  ]);
}

async function savedFiles() {
  return (await readdir(downloadsDirectory()).catch(() => []))
    .filter((name) => !name.startsWith(".pending-")).sort();
}

test("a direct Lens guest click saves bytes without asking for approval", async () => {
  // Setup used MCP navigation. The direct gesture belongs to manual use once
  // that tool's attribution window has elapsed.
  await expect.poll(() => Date.now() >= manualDownloadAt, { timeout: 7_000 }).toBe(true);
  const guest = stave.app.windows().find((window) => window.url() === `${origin}/fixture`);
  expect(guest).toBeDefined();
  await guest!.locator("#download").click();
  await expectSaved(DOWNLOAD_FILENAME);
  await expect(approvalDialog()).toHaveCount(0);
});

test("an agent-triggered download is cancelled and reported when denied", async () => {
  const nativeResult = await stave.app.evaluateHandle(({ webContents }, fixture) => {
    const guest = webContents.getAllWebContents().find((wc) => wc.getURL() === fixture);
    if (!guest) throw new Error("Lens test guest not found");
    const result: { state?: string } = {};
    guest.session.once("will-download", (_event, item) => {
      item.once("done", (_e, state) => { result.state = state; });
    });
    return result;
  }, `${origin}/fixture`);

  const before = await savedFiles();
  let clickReturned = false;
  const clicked = callTool("stave_lens_click", { target: "#deny-download" }).finally(() => {
    clickReturned = true;
  });
  const dialog = approvalDialog();
  await waitForApproval(clicked);
  await expect(dialog.getByRole("button", { name: "Always allow" })).toHaveCount(0);
  await expect.poll(latestEntry).toMatchObject({ state: "awaiting-approval", savePath: "" });
  expect(await savedFiles()).toEqual(before);
  const clickWasRunning = !clickReturned;
  await dialog.getByRole("button", { name: "Deny", exact: true }).click();

  const result = await clicked;
  expect(result.isError, result.text).toBe(false);
  // An attachment response can arrive after the click returns. The log
  // remains available in that case, and a running tool also reports denial.
  if (clickWasRunning) {
    expect(result.structuredContent).toMatchObject({
      downloads: [expect.objectContaining({ state: "denied", savePath: "" })],
    });
  }
  await expect.poll(latestEntry).toMatchObject({ state: "denied", savePath: "" });
  await expect.poll(() => nativeResult.evaluate((value) => value.state)).toBe("cancelled");
  await nativeResult.dispose();
  await expect.poll(async () => (await readdir(downloadsDirectory())).sort()).toEqual(before);
});

test("allow once saves an agent-triggered download in the Lens directory", async () => {
  const before = await savedFiles();
  const clicked = callTool("stave_lens_click", { target: "#download" });
  const dialog = approvalDialog();
  await waitForApproval(clicked);
  await dialog.getByRole("button", { name: "Allow once", exact: true }).click();
  const result = await clicked;
  expect(result.isError, result.text).toBe(false);
  const filename = before.includes(DOWNLOAD_FILENAME) ? "lens-fixture (1).txt" : DOWNLOAD_FILENAME;
  await expectSaved(filename);
  await expect.poll(async () => (await readdir(downloadsDirectory())).sort()).toEqual(
    [...before, filename].sort(),
  );
});
