import { execFileSync } from "node:child_process";
import { chmod, mkdir, writeFile, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createInlineRenderStore } from "../../electron/main/inline-render/inline-render-store";
import { createMcpAppViewStore } from "../../electron/main/mcp-app/mcp-app-view-store";
import { buildInlineRenderToolResult, INLINE_RENDER_FRAME_SANDBOX } from "../../src/lib/inline-render/inline-render";
import { EMPTY_MCP_APP_CSP } from "../../src/lib/mcp-app/mcp-app-csp";
import type { ToolUsePart } from "../../src/types/chat";
import { launchStave, seedRepository } from "./harness/stave-app";

const TURN_ID = "turn-rendered-views";
const AT = "2026-12-01T00:00:00.000Z";
const require = createRequire(import.meta.url);

async function openFixtureTask(page: Page, directory: string, themeMode: "light" | "dark") {
  const repositoryPath = path.join(directory, "repository");
  await mkdir(repositoryPath, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repositoryPath]);
  await seedRepository(page, { repositoryPath, settings: { themeMode, language: "en" } });
  await page.getByRole("button", { name: "New Task", exact: true }).click();
  const readOwner = () => page.evaluate(async () => {
    const persistence = window.api.persistence!;
    const { rows } = await persistence.listWorkspaces!();
    for (const row of rows) {
      const { shell } = await persistence.loadWorkspaceShell!({ workspaceId: row.id });
      if (shell?.activeTaskId) return { workspaceId: row.id, taskId: shell.activeTaskId };
    }
    return null;
  });
  await expect.poll(readOwner).not.toBeNull();
  const owner = await readOwner();
  if (!owner) throw new Error("Fixture task unavailable");
  return owner;
}

async function seedToolResult(page: Page, owner: { workspaceId: string; taskId: string }, part: ToolUsePart) {
  const result = await page.evaluate(async ({ workspaceId, taskId, turnId, at, part }) => {
    const persistence = window.api.persistence!;
    const { shell } = await persistence.loadWorkspaceShell!({ workspaceId });
    if (!shell) throw new Error("Fixture workspace unavailable");
    return persistence.upsertWorkspace!({
      id: workspaceId,
      name: "e2e",
      snapshot: {
        ...shell,
        messagesByTask: {
          [taskId]: [{
            id: "assistant-fixture",
            turnId,
            role: "assistant",
            model: "fixture",
            providerId: "codex",
            content: "Here is the view.",
            parts: [part, { type: "text", text: "Here is the view." }],
            startedAt: at,
            completedAt: at,
          }],
        },
      },
    });
  }, { ...owner, turnId: TURN_ID, at: AT, part });
  expect(result.ok).toBe(true);
  await reloadWithTaskTab(page, owner.taskId);
}

/**
 * Reload, then wait for the task's tab to be restored: the transcript can
 * render before the pane state hydrates, and a view opened beside a task
 * whose tab is not open yet is ignored.
 */
async function reloadWithTaskTab(page: Page, taskId: string) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(`[data-pane-tab-chip="task:${taskId}"]`)).toBeVisible({ timeout: 30_000 });
}

const APP_HTML = `<!doctype html>
<button id="refresh">Refresh fixture</button>
<button id="hidden">Call hidden tool</button>
<button id="change">Change fixture</button>
<button id="share">Share context</button>
<button id="message">Ask the agent</button>
<p id="status"></p>
<p id="result"></p>
<script>
let id = 0;
const pending = new Map();
function request(method, params) {
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  });
}
window.addEventListener("message", ({ source, data }) => {
  if (source !== parent || data?.jsonrpc !== "2.0") return;
  if (data.method === "ui/resource-teardown") {
    parent.postMessage({ jsonrpc: "2.0", id: data.id, result: {} }, "*");
  }
  const entry = pending.get(data.id);
  if (!entry || data.method) return;
  pending.delete(data.id);
  if (data.error) entry.reject(data.error.message);
  else entry.resolve(data.result);
});
request("ui/initialize", {
  protocolVersion: "2026-01-26",
  appInfo: { name: "fixture", version: "1.0.0" },
  appCapabilities: {},
}).then(() => {
  parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} }, "*");
  document.querySelector("#status").textContent = "Connected";
});
function call(name) {
  document.querySelector("#result").textContent = "Calling " + name;
  return request("tools/call", { name, arguments: { marker: "pane" } })
    .then((result) => result.content[0].text, (error) => error)
    .then((text) => { document.querySelector("#result").textContent = text; });
}
document.querySelector("#refresh").onclick = () => call("refresh");
document.querySelector("#hidden").onclick = () => call("hidden");
document.querySelector("#change").onclick = () => call("change");
document.querySelector("#share").onclick = () => {
  request("ui/update-model-context", { structuredContent: { selected: "fixture" } })
    .then(() => { document.querySelector("#result").textContent = "Context shared"; });
};
document.querySelector("#message").onclick = () => {
  request("ui/message", { role: "user", content: [{ type: "text", text: "Review fixture" }] })
    .catch((error) => { document.querySelector("#result").textContent = error; });
};
</script>`;

async function writeAppServerFixture(directory: string) {
  await mkdir(directory, { recursive: true });
  const executable = path.join(directory, "codex-fixture.cjs");
  const requests = path.join(directory, "tool-requests.ndjson");
  const protocol = path.join(directory, "fixture-protocol.log");
  // Real MCP client/server transport inside the fixture. The shim implements
  // only the App Server methods that the product's existing relay needs.
  await writeFile(executable, `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const log = (message) => appendFileSync(${JSON.stringify(protocol)}, message + "\\n");
log("started");
const { Client } = require(${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/client/index.js"))});
const { McpServer } = require(${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/server/mcp.js"))});
const { InMemoryTransport } = require(${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/inMemory.js"))});
const { z } = require(${JSON.stringify(require.resolve("zod"))});
const server = new McpServer({ name: "fixture", version: "1.0.0" });
server.registerTool("refresh", { inputSchema: { marker: z.string() } }, ({ marker }) => ({
  content: [{ type: "text", text: "MCP result: " + marker }],
}));
const client = new Client({ name: "fixture-relay", version: "1.0.0" });
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const connected = server.connect(serverTransport).then(() => client.connect(clientTransport));
createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  log(message.method);
  if (message.id == null) return;
  const reply = (payload) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...payload }) + "\\n");
  if (message.method !== "mcpServer/tool/call") return reply({ result: {} });
  appendFileSync(${JSON.stringify(requests)}, JSON.stringify(message.params) + "\\n");
  const params = message.params;
  if (params.threadId !== "fixture-thread" || params.server !== "fixture") return reply({ error: { code: -32602, message: "Wrong route" } });
  await connected;
  reply({ result: await client.callTool({ name: params.tool, arguments: params.arguments }) });
});
`);
  await chmod(executable, 0o755);
  return { executable, requests };
}

test("an MCP App runs in one beside-task pane, restores, and returns inline when closed", async ({}, info) => {
  test.setTimeout(120_000);
  const stave = await launchStave();
  try {
    await stave.page.setViewportSize({ width: 1440, height: 900 });
    const owner = await openFixtureTask(stave.page, info.outputDir, "dark");
    const { executable, requests } = await writeAppServerFixture(info.outputDir);
    const store = createMcpAppViewStore({ rootDir: () => path.join(stave.userDataDir, "mcp-app-views") });
    const reference = await store.publish({
      ...owner, provider: "codex", server: "fixture", tool: "show",
      resourceUri: "ui://fixture/show", toolUseId: "show-fixture", threadId: "fixture-thread",
      executablePath: executable, accountProfileId: null, csp: EMPTY_MCP_APP_CSP, permissions: {},
      prefersBorder: null, html: APP_HTML, toolInput: {}, toolResult: { content: [{ type: "text", text: "Fixture loaded" }] },
      appTools: [
        { name: "refresh", readOnlyHint: true, visibility: ["app"] },
        { name: "change", readOnlyHint: false, visibility: ["app"] },
        { name: "hidden", readOnlyHint: true, visibility: ["model"] },
      ],
    });
    await seedToolResult(stave.page, owner, {
      type: "tool_use", state: "output-available", toolUseId: "show-fixture", toolName: "fixture:show",
      input: "{}", output: "Fixture loaded", mcpAppView: reference,
    });

    const { page } = stave;
    await expect(page.locator("html")).toHaveClass(/dark/);
    const openTrace = async () => {
      const trace = page.getByRole("button", { name: /^Worked for/ });
      if (await trace.getAttribute("aria-expanded") === "false") await trace.click();
    };
    await openTrace();
    const figure = page.locator(`[data-mcp-app-view="${reference.viewId}"]`);
    const frame = figure.locator("iframe");
    const app = frame.contentFrame();
    await expect(app.locator("#status")).toHaveText("Connected");
    await figure.getByRole("button", { name: "Open beside task" }).click();
    await expect(page.getByText("Opened beside task", { exact: true })).toBeVisible();
    await expect(frame).toHaveCount(1);
    await expect(frame).toHaveAttribute("sandbox", INLINE_RENDER_FRAME_SANDBOX);
    const pane = page.getByTestId(`close-pane-mcp-app:${reference.viewId}`);
    await expect(pane).toBeVisible();
    const placeholder = page.getByText("Opened beside task", { exact: true });
    const taskBox = await placeholder.boundingBox();
    const appBox = await frame.boundingBox();
    expect(appBox!.x).toBeGreaterThan(taskBox!.x + taskBox!.width);
    expect(appBox!.height).toBeGreaterThan(360);
    await expect(app.locator("#status")).toHaveText("Connected");
    // The new pane is still being laid out; click once the frame stops moving.
    await expect.poll(async () => {
      const before = JSON.stringify(await frame.boundingBox());
      await page.waitForTimeout(150);
      return before === JSON.stringify(await frame.boundingBox());
    }).toBe(true);
    await app.getByRole("button", { name: "Refresh fixture" }).click();
    await expect(app.locator("#result")).toHaveText("MCP result: pane", { timeout: 20_000 });
    await app.getByRole("button", { name: "Call hidden tool" }).click();
    await expect(app.locator("#result")).toContainText("not available");
    await app.getByRole("button", { name: "Change fixture" }).click();
    await expect(page.getByRole("heading", { name: "Let the view run change?" })).toBeVisible();
    // Escape belongs to the dialog only once it has taken focus from the frame.
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    // The closing dialog's overlay still takes clicks until it leaves the DOM.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(app.locator("#result")).toContainText("denied");
    await app.getByRole("button", { name: "Share context" }).click();
    await expect(app.locator("#result")).toHaveText("Context shared");
    await app.getByRole("button", { name: "Ask the agent" }).click();
    await expect(page.getByRole("heading", { name: "Send this message from the view?" })).toBeVisible();
    // Escape belongs to the dialog only once it has taken focus from the frame.
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    // The closing dialog's overlay still takes clicks until it leaves the DOM.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await readFile(requests, "utf8")).trim().split("\n").map((line) => JSON.parse(line))).toEqual([
      { threadId: "fixture-thread", server: "fixture", tool: "refresh", arguments: { marker: "pane" } },
    ]);

    await expect.poll(() => page.evaluate(async (workspaceId) => {
      const { shell } = await window.api.persistence!.loadWorkspaceShell!({ workspaceId });
      return Object.keys(shell?.dockLayout?.panels ?? {});
    }, owner.workspaceId)).toContain(`mcp-app:${reference.viewId}`);
    await reloadWithTaskTab(page, owner.taskId);
    await expect(pane).toBeVisible();
    await openTrace();
    await expect(placeholder).toBeVisible();
    await expect(app.locator("#status")).toHaveText("Connected");
    await pane.click();
    await expect(pane).toHaveCount(0);
    await expect(placeholder).toHaveCount(0);
    await expect(app.locator("#status")).toHaveText("Connected");
    const openBeside = figure.getByRole("button", { name: "Open beside task" });
    await expect(openBeside).toBeVisible();
    await openBeside.click();
    await page.getByRole("button", { name: "Show here", exact: true }).click();
    await expect(pane).toHaveCount(0);
    await expect(app.locator("#status")).toHaveText("Connected");
  } finally {
    await stave.close();
  }
});

test("a selected HTML element adds a persistent comment chip to the task draft", async ({}, info) => {
  test.setTimeout(120_000);
  const stave = await launchStave();
  try {
    const owner = await openFixtureTask(stave.page, info.outputDir, "light");
    const store = createInlineRenderStore({ rootDir: () => path.join(stave.userDataDir, "inline-renders") });
    const reference = await store.publish({
      ...owner, turnId: TURN_ID, title: "Order summary",
      html: '<!doctype html><button id="subtotal" onclick="this.textContent = \'Activated\'">Order subtotal</button>',
    });
    await seedToolResult(stave.page, owner, {
      type: "tool_use", state: "output-available", toolUseId: "render-fixture", toolName: "stave_render_html",
      input: "{}", output: JSON.stringify(buildInlineRenderToolResult(reference)),
    });

    const { page } = stave;
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    const frame = page.locator('iframe[title="Order summary"]');
    await expect(frame).toHaveAttribute("sandbox", INLINE_RENDER_FRAME_SANDBOX);
    const body = frame.contentFrame();
    const subtotal = body.getByRole("button", { name: "Order subtotal" });
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await expect(body.locator("html")).toHaveAttribute("data-stave-comment-pick", "");
    await subtotal.click();
    await expect(subtotal).toBeVisible();
    await expect(page.getByText("Selected element: Order subtotal")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Comment on the selected element" })).toBeFocused();
    await page.getByRole("textbox", { name: "Comment on the selected element" }).fill("Include tax below this row.");
    await page.getByRole("button", { name: "Add to draft" }).click();

    const chip = page.getByTestId("inline-render-comment-chip");
    await expect(chip).toHaveText("HTML comment · Include tax below this row.");
    await expect.poll(() => page.evaluate(async ({ workspaceId, taskId }) => {
      const { shell } = await window.api.persistence!.loadWorkspaceShell!({ workspaceId });
      return shell?.promptDraftByTask[taskId]?.attachments;
    }, owner)).toMatchObject([{
      kind: "inline-render-comment", renderId: reference.renderId, title: "Order summary", turnId: TURN_ID,
      target: { selector: "#subtotal", snippet: "Order subtotal" }, comment: "Include tax below this row.",
    }]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(chip).toBeVisible();
    await chip.getByRole("button", { name: "Remove HTML comment: Include tax below this row." }).click();
    await expect(chip).toHaveCount(0);
  } finally {
    await stave.close();
  }
});
