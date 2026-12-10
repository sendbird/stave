import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { launchStave, seedRepository } from "./harness/stave-app";

async function openMcp(page: Page, title: string) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("stave:open-settings", { detail: { section: "mcp" } })));
  const card = page.getByRole("region", { name: title });
  await expect(card).toBeVisible();
  return card;
}

test("adds a shared server in the light theme and reports a native collision after a Claude session", async ({}, testInfo) => {
  test.setTimeout(120_000);
  const root = await mkdtemp(path.join(tmpdir(), "stave-e2e-shared-mcp-"));
  const repositoryPath = path.join(root, "project");
  const providerHome = path.join(root, "claude-config");
  const profileDir = path.join(root, "profile");
  await mkdir(repositoryPath);
  await mkdir(providerHome);
  await mkdir(profileDir);
  execFileSync("git", ["init", "-b", "main"], { cwd: repositoryPath });
  const native = JSON.stringify({ mcpServers: { "team-docs": { command: "native-server" } } });
  await writeFile(path.join(repositoryPath, ".mcp.json"), native);
  const cli = path.join(root, "claude");
  const fake = path.join(import.meta.dirname, "harness", "fake-claude-cli.cjs");
  await writeFile(cli, `#!/bin/sh\nFAKE_CLAUDE_DIR='${root}' exec '${process.execPath}' '${fake}' "$@"\n`);
  await chmod(cli, 0o755);

  const stave = await launchStave({ userDataDir: profileDir, env: { CLAUDE_CONFIG_DIR: providerHome, STAVE_CLAUDE_CLI_PATH: cli } });
  try {
    await seedRepository(stave.page, { repositoryPath, settings: { language: "en", themeMode: "light", claudeBinaryPath: cli } });
    const card = await openMcp(stave.page, "Shared with all providers");
    await expect(stave.page.locator("html")).not.toHaveClass(/\bdark\b/);
    await card.getByRole("button", { name: "Add shared server" }).click();
    const dialog = stave.page.getByRole("dialog", { name: "Add shared server" });
    await dialog.getByLabel("Server name").fill("team-docs");
    await dialog.getByLabel("Command", { exact: true }).fill("shared-server");
    const secret = "e2e-synthetic-mcp-credential";
    await dialog.getByLabel("Environment variables (optional JSON object)").fill(JSON.stringify({ TOKEN: secret }));
    await dialog.getByRole("button", { name: "Add shared server" }).click();
    const row = card.getByRole("group", { name: "team-docs" });
    await expect(row.getByText("Claude · Next session")).toBeVisible();

    const events = await stave.page.evaluate(async ({ cwd, binaryPath }) => window.api?.provider?.streamTurn?.({
      providerId: "claude-code", cwd, prompt: "Shared MCP test", runtimeOptions: { claudeBinaryPath: binaryPath },
    }), { cwd: repositoryPath, binaryPath: cli });
    expect(events).toContainEqual(expect.objectContaining({ type: "done", stop_reason: "end_turn" }));
    await card.getByRole("button", { name: "Refresh session status" }).click();
    await expect(row.getByText(/Claude · Skipped because/)).toBeVisible();
    expect(await row.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await card.screenshot({ path: testInfo.outputPath("shared-mcp-light.png") });

    const onDisk = await readFile(path.join(stave.userDataDir, "shared-mcp.v1.json"), "utf8");
    expect(onDisk).not.toContain(secret);
    expect(onDisk).not.toContain("TOKEN");
    expect(await readFile(path.join(repositoryPath, ".mcp.json"), "utf8")).toBe(native);

    const toggle = row.getByRole("switch", { name: "Enable team-docs for new sessions" });
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(row.getByText("Disabled for new sessions")).toBeVisible();
    await toggle.click();
    await expect(row.getByText("Claude · Next session")).toBeVisible();
    await row.getByRole("button", { name: "Remove" }).click();
    await stave.page.getByRole("dialog", { name: "Remove" }).getByRole("button", { name: "Remove" }).click();
    await expect(row).toHaveCount(0);
  } finally {
    await stave.close();
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
});

test("imports only selected VS Code servers in Korean and the dark theme", async ({}, testInfo) => {
  test.setTimeout(120_000);
  const repositoryPath = await mkdtemp(path.join(tmpdir(), "stave-e2e-shared-import-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: repositoryPath });
  await mkdir(path.join(repositoryPath, ".vscode"));
  const configFile = path.join(repositoryPath, ".vscode", "mcp.json");
  const original = `{
    // Local test fixture
    "servers": {
      "docs": {"type": "http", "url": "https://example.invalid/mcp", "headers": {"Authorization": "Bearer test-value"}},
      "build": {"command": "build-server"},
      "login": {"url": "https://example.invalid/oauth", "oauth": {"clientId": "test"}},
    },
  }`;
  await writeFile(configFile, original);
  const stave = await launchStave();
  try {
    await seedRepository(stave.page, { repositoryPath, settings: { language: "ko", themeMode: "dark" } });
    const card = await openMcp(stave.page, "모든 프로바이더와 공유");
    await expect(stave.page.locator("html")).toHaveClass(/\bdark\b/);
    await card.getByRole("button", { name: "가져오기…" }).click();
    const dialog = stave.page.getByRole("dialog", { name: "가져오기…" });
    await dialog.getByLabel("설정 소스").click();
    await stave.page.getByRole("option", { name: "VS Code" }).click();
    await dialog.getByRole("button", { name: "서버 읽기" }).click();
    await expect(dialog.getByRole("checkbox", { name: "login" })).toBeDisabled();
    await expect(dialog.getByText(/OAuth 미지원/)).toBeVisible();
    await dialog.getByRole("textbox", { name: "가져올 서버 검색" }).fill("docs");
    await expect(dialog.getByRole("checkbox", { name: "build" })).toHaveCount(0);
    await dialog.getByRole("checkbox", { name: "docs" }).click();
    await dialog.getByRole("button", { name: "서버 1개 가져오기" }).click();
    await expect(card.getByRole("group", { name: "docs", exact: true })).toBeVisible();
    await expect(card.getByRole("group", { name: "build", exact: true })).toHaveCount(0);
    await expect(card.getByText("OpenCode · 다음 세션")).toBeVisible();
    await stave.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(760, 760));
    const row = card.getByRole("group", { name: "docs", exact: true });
    await expect.poll(() => row.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await card.screenshot({ path: testInfo.outputPath("shared-mcp-dark.png") });
    expect(await readFile(configFile, "utf8")).toBe(original);
    const onDisk = await readFile(path.join(stave.userDataDir, "shared-mcp.v1.json"), "utf8");
    expect(onDisk).not.toContain("test-value");
  } finally {
    await stave.close();
    await rm(repositoryPath, { recursive: true, force: true });
  }
});
