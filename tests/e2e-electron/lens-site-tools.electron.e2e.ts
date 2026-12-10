import { createServer, type RequestListener } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_WORKSPACE_ID, launchStave, seedRepository, type StaveApp } from "./harness/stave-app";
import { callStaveMcpTool, waitForStaveMcpEndpoint, type StaveMcpEndpoint } from "./harness/stave-mcp";

const fixture = `<!doctype html>
<title>Site tools fixture</title>
<body data-native="unchecked" data-registered="false">
<script>
  const modelContext = document.modelContext ?? navigator.modelContext;
  document.body.dataset.native = JSON.stringify({
    document: typeof document.modelContext,
    navigator: typeof navigator.modelContext,
    secure: isSecureContext,
  });
  if (modelContext) {
    const tool = {
      name: "greet",
      description: "Greet a visitor",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
        additionalProperties: false,
      },
      execute: async ({ name }, { signal }) => {
        if (name === "large") return "é".repeat(40000);
        if (name === "wait") {
          await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
          document.body.dataset.aborted = "true";
          return null;
        }
        document.body.dataset.greeted = name;
        return { greeting: "Hello " + name };
      },
    };
    const registered = location.pathname === "/legacy"
      ? navigator.modelContext.provideContext({ tools: [tool] })
      : document.modelContext.registerTool(tool);
    registered.then(() => { document.body.dataset.registered = "true"; });
  }
</script>`;

let stave: StaveApp;
let endpoint: StaveMcpEndpoint;
let repositoryDir: string;
let origin: string;
let otherOrigin: string;
const serveFixture: RequestListener = (_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(fixture);
};
const server = createServer(serveFixture);
const otherServer = createServer(serveFixture);

async function listen(target: typeof server) {
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  const address = target.address();
  if (!address || typeof address === "string") throw new Error("Fixture server has no port");
  return `http://127.0.0.1:${address.port}`;
}

function callTool(name: string, args: Record<string, unknown> = {}) {
  return callStaveMcpTool(endpoint, name, { workspaceId: E2E_WORKSPACE_ID, ...args });
}

async function navigate(url: string) {
  const result = await callTool("stave_lens_navigate", { url });
  expect(result.isError, result.text).toBe(false);
}

test.beforeAll(async () => {
  repositoryDir = await mkdtemp(path.join(tmpdir(), "stave-e2e-site-tools-"));
  [origin, otherOrigin] = await Promise.all([listen(server), listen(otherServer)]);
  stave = await launchStave();
  await expect(stave.page.getByTestId("workspace-pane-host")).toBeVisible();
  await seedRepository(stave.page, {
    repositoryPath: repositoryDir,
    settings: { lensAgentPresentationMode: "agent-decides" },
  });
  endpoint = await waitForStaveMcpEndpoint(stave.userDataDir);
});

test.afterAll(async () => {
  await stave?.close();
  await Promise.all([server, otherServer].map((target) => new Promise<void>((resolve) => target.close(() => resolve()))));
  if (repositoryDir) await rm(repositoryDir, { recursive: true, force: true });
});

test("probes native WebMCP in a secure Lens guest with the prototype off", async () => {
  await navigate(origin);
  const result = await callTool("stave_lens_evaluate", {
    expression: `({ ...JSON.parse(document.body.dataset.native), userAgent: navigator.userAgent })`,
  });
  expect(result.isError, result.text).toBe(false);
  console.log("Lens native WebMCP probe:", result.structuredContent);
  expect(result.structuredContent).toMatchObject({
    result: { document: "undefined", navigator: "undefined", secure: true },
  });
});

async function listTools() {
  const result = await callTool("stave_lens_list_site_tools");
  expect(result.isError, result.text).toBe(false);
  return result.structuredContent as {
    lensSessionId: string;
    tools: Array<{ name: string; description: string; origin: string; registrationId: string; inputSchema: unknown }>;
  };
}

async function openSettings(section: "theme" | "lens") {
  await stave.page.evaluate((id) =>
    window.dispatchEvent(new CustomEvent("stave:open-settings", { detail: { section: id } })), section);
  return stave.page.getByRole("dialog", { name: "Settings" });
}

test("uses page tools only while enabled and on their original document and origin", async ({}, testInfo) => {
  await navigate(origin);
  expect((await listTools()).tools).toEqual([]);

  for (const scheme of ["Light", "Dark"] as const) {
    const theme = await openSettings("theme");
    await theme.getByRole("button", { name: scheme, exact: true }).click();
    await expect.poll(() => stave.page.locator("html").evaluate((root) => root.classList.contains("dark"))).toBe(scheme === "Dark");
    const lens = await openSettings("lens");
    const toggle = lens.getByRole("switch", { name: "Allow agents to use site tools" });
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();
    await toggle.scrollIntoViewIfNeeded();
    await lens.screenshot({ path: testInfo.outputPath(`site-tools-${scheme.toLowerCase()}.png`) });
    if (scheme === "Dark") {
      await toggle.click();
      await expect(toggle).toBeChecked();
    }
  }
  await stave.page.getByRole("button", { name: "Back to app", exact: true }).click();
  await navigate(`${origin}/enabled`);

  const { lensSessionId, tools } = await listTools();
  expect(tools).toEqual([{
    registrationId: expect.any(String),
    name: "greet",
    description: "Greet a visitor",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
      additionalProperties: false,
    },
    origin,
  }]);
  const { name, registrationId } = tools[0]!;
  const invoke = (input: Record<string, unknown>) => callTool("stave_lens_call_site_tool", {
    lensSessionId, name, origin, registrationId, input,
  });

  const pause = (paused: boolean) => stave.page.evaluate(
    ({ lensSessionId, workspaceId, paused }) =>
      window.api.lens?.setAutomationPaused({ lensSessionId, workspaceId, paused }),
    { lensSessionId, workspaceId: E2E_WORKSPACE_ID, paused },
  );
  expect(await pause(true)).toMatchObject({ ok: true });
  const paused = await invoke({ name: "paused" });
  expect(paused.isError).toBe(true);
  expect(paused.text).toContain("paused");
  expect(await pause(false)).toMatchObject({ ok: true });

  const invalid = await invoke({ name: 42 });
  expect(invalid.isError).toBe(true);
  expect(invalid.text).toContain("does not match");

  await stave.page.evaluate(() => {
    const stop = window.api.lens?.subscribePresentationRequests?.((request) => {
      if (request.toolName === "stave_lens_call_site_tool") {
        document.documentElement.dataset.siteToolActivity = request.activityKind;
        stop?.();
      }
    });
  });
  const result = await invoke({ name: "Lens" });
  expect(result.isError, result.text).toBe(false);
  expect(result.structuredContent).toEqual({ ok: true, result: { greeting: "Hello Lens" } });
  await expect(stave.page.locator("html")).toHaveAttribute("data-site-tool-activity", "interaction");

  const large = await invoke({ name: "large" });
  expect(large.isError).toBe(true);
  expect(large.text).toContain("64 KiB");

  const slow = await invoke({ name: "wait" });
  expect(slow.isError).toBe(true);
  expect(slow.text).toContain("timed out");
  const observedAbort = await callTool("stave_lens_evaluate", { expression: "document.body.dataset.aborted" });
  expect(observedAbort.structuredContent).toMatchObject({ result: "true" });

  await navigate(`${otherOrigin}/legacy`);
  expect((await listTools()).tools[0]?.name).toBe(name);
  const crossOrigin = await invoke({ name: "wrong origin" });
  expect(crossOrigin.isError).toBe(true);
  expect(crossOrigin.text).toContain("origin changed");

  await navigate(origin);
  const expired = await invoke({ name: "stale document" });
  expect(expired.isError).toBe(true);
  expect(expired.text).toContain("registration expired");

  const lens = await openSettings("lens");
  const toggle = lens.getByRole("switch", { name: "Allow agents to use site tools" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  expect((await listTools()).tools).toEqual([]);
  const disabled = await invoke({ name: "disabled" });
  expect(disabled.isError).toBe(true);
  expect(disabled.text).toContain("disabled");
});
