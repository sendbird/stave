import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildClaudeQueryOptions } from "../electron/providers/claude-sdk-runtime";
import { buildClaudeMcpSessionConfig } from "../electron/providers/claude-mcp-config";
import { buildCodexSharedMcpSessionConfig } from "../electron/providers/codex-runtime-config";
import { buildCodexThreadResumeParams, buildCodexThreadStartParams } from "../electron/providers/codex-app-server-params";
import { buildAcpMcpSessionConfig } from "../electron/providers/acp/acp-shared-mcp";
import { selectSharedMcpServers } from "../electron/providers/shared-mcp-runtime";
import type { SharedMcpRuntimeEntry } from "../electron/main/browser/shared-mcp-vault";

const entries: SharedMcpRuntimeEntry[] = [{
  id: "stdio", name: "tools.stdio", config: { type: "stdio", command: "node", args: ["server.js"], env: { TEST_VALUE: "fixture" } },
}, {
  id: "http", name: "tools-http", config: { type: "http", url: "https://example.invalid/mcp", headers: { Authorization: "Bearer fixture" } },
}];
let root: string;
let cwd: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "stave-shared-mcp-runtime-"));
  cwd = path.join(root, "project");
  await mkdir(path.join(cwd, ".git"), { recursive: true });
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });

describe("one shared definition enters every provider session-config builder", () => {
  test("Claude Agent SDK options preserve native servers and both shared transports", async () => {
    await writeFile(path.join(cwd, ".mcp.json"), JSON.stringify({ mcpServers: { native: { command: "native" } } }));
    const { mcpServers, selection } = await buildClaudeMcpSessionConfig({ cwd, claudeConfigDir: root, sharedEntries: entries });
    const options = buildClaudeQueryOptions({ cwd, claudeExecutablePath: process.execPath, permissionMode: "default", mcpServers });
    // The SDK serializes `options.mcpServers` into the `--mcp-config` argument;
    // the CLI expands each reference from `options.env`.
    const expand = (value: unknown) => JSON.parse(JSON.stringify(value).replace(
      /\$\{(STAVE_MCP_SECRET_\d+)\}/g,
      (_, name: string) => options.env?.[name] ?? "<missing>",
    )) as unknown;
    expect(JSON.stringify({ mcpServers: options.mcpServers })).not.toContain("fixture");
    expect(expand(options.mcpServers)).toMatchObject(Object.fromEntries(entries.map(({ name, config }) => [name, config])));
    expect(options.mcpServers?.["tools-http"]).toMatchObject({ headers: { Authorization: expect.stringMatching(/^\$\{STAVE_MCP_SECRET_\d+\}$/) } });
    expect(Object.values(options.env ?? {})).toEqual(expect.arrayContaining(["Bearer fixture", "fixture"]));
    expect(options.mcpServers?.native).toEqual({ type: "stdio", command: "native" });
    expect(selection?.outcomes.get("stdio")).toBe("included");
  }, 20_000);

  test("Claude Agent SDK options keep MCP values a bound secret or inherited variable names", () => {
    const options = buildClaudeQueryOptions({
      cwd, claudeExecutablePath: process.execPath, permissionMode: "default",
      mcpServers: { remote: { type: "http", url: "https://example.invalid/mcp", headers: { Authorization: "Bearer fixture" } } },
      secretEnv: { STAVE_MCP_SECRET_1: "bound-override" },
    });
    expect(options.mcpServers?.remote).toEqual({ type: "http", url: "${STAVE_MCP_SECRET_0}", headers: { Authorization: "${STAVE_MCP_SECRET_1}" } });
    expect(options.env?.STAVE_MCP_SECRET_1).toBe("Bearer fixture");
  });

  test("a tool-less Claude turn carries neither MCP servers nor their values", () => {
    const options = buildClaudeQueryOptions({
      cwd, claudeExecutablePath: process.execPath, permissionMode: "default",
      runtimeOptions: { toolsDisabled: true },
      mcpServers: { remote: { type: "http", url: "https://example.invalid/mcp", headers: { Authorization: "Bearer fixture" } } },
    });
    expect(options.mcpServers).toEqual({});
    expect(Object.keys(options.env ?? {}).some((name) => name.startsWith("STAVE_MCP_SECRET_"))).toBe(false);
  });

  test("Codex thread/start and thread/resume overrides preserve the exact server names", async () => {
    const { overrides, selection } = await buildCodexSharedMcpSessionConfig({
      entries, cwd, client: {
        request: async <T>(method: string, params: unknown) => {
          expect(method).toBe("config/read");
          expect(params).toMatchObject({ cwd });
          return { config: { mcp_servers: { native: { command: "native" } } } } as T;
        },
      },
    });
    for (const params of [
      buildCodexThreadStartParams({ cwd, configOverrides: overrides }),
      buildCodexThreadResumeParams({ cwd, threadId: "resume-id", configOverrides: overrides }),
    ]) {
      expect(params.config?.mcp_servers).toEqual({
        "tools.stdio": { command: "node", args: ["server.js"], env: { TEST_VALUE: "fixture" } },
        "tools-http": { url: "https://example.invalid/mcp", http_headers: { Authorization: "Bearer fixture" } },
      });
    }
    expect(selection.outcomes.get("http")).toBe("included");
  });

  for (const targetProvider of ["cursor", "kiro", "opencode"] as const) {
    test(`${targetProvider} receives ACP stdio and HTTP descriptors on session open`, async () => {
      const { mcpServers, selection } = await buildAcpMcpSessionConfig({
        targetProvider, cwd, homeDirectory: root, claudeConfigDir: root, codexHome: root, sharedEntries: entries, env: {},
      });
      expect(mcpServers).toContainEqual({
        name: "tools.stdio", command: "node", args: ["server.js"], env: [{ name: "TEST_VALUE", value: "fixture" }],
      });
      expect(mcpServers).toContainEqual({
        name: "tools-http", type: "http", url: "https://example.invalid/mcp",
        headers: [{ name: "Authorization", value: "Bearer fixture" }],
      });
      expect(selection.outcomes.get("http")).toBe("included");
    });
  }
});

describe("native routes win and make skipped entries visible", () => {
  test("matches names case-insensitively and fails closed when native routes are unknown", () => {
    expect(selectSharedMcpServers(entries, ["TOOLS.STDIO"], cwd)).toEqual({
      selected: [entries[1]], outcomes: new Map([["stdio", "collision"], ["http", "included"]]),
    });
    expect(selectSharedMcpServers(entries, null, cwd)).toEqual({
      selected: [], outcomes: new Map([["stdio", "unavailable"], ["http", "unavailable"]]),
    });
  });

  test("Claude, Codex and all ACP providers use the same collision rule", async () => {
    const native = { "tools.stdio": { command: "native" } };
    await mkdir(path.join(cwd, ".cursor"), { recursive: true });
    await mkdir(path.join(cwd, ".kiro", "settings"), { recursive: true });
    for (const file of [".mcp.json", ".cursor/mcp.json", ".kiro/settings/mcp.json"]) {
      await writeFile(path.join(cwd, file), JSON.stringify({ mcpServers: native }));
    }
    await writeFile(path.join(cwd, "opencode.jsonc"), '{ "mcp": { "tools.stdio": { "enabled": false } } }');
    const claude = await buildClaudeMcpSessionConfig({ cwd, claudeConfigDir: root, sharedEntries: entries });
    expect(claude.mcpServers?.["tools.stdio"]).toEqual({ type: "stdio", command: "native" });
    expect(claude.selection?.outcomes.get("stdio")).toBe("collision");
    const codex = await buildCodexSharedMcpSessionConfig({
      cwd, entries, client: { request: async <T>() => ({ config: { mcp_servers: native } }) as T },
    });
    expect(codex.overrides.mcp_servers).not.toHaveProperty("tools.stdio");
    expect(codex.selection.outcomes.get("stdio")).toBe("collision");
    for (const targetProvider of ["cursor", "kiro", "opencode"] as const) {
      const config = await buildAcpMcpSessionConfig({ targetProvider, cwd, homeDirectory: root, env: {}, claudeConfigDir: root, codexHome: root, sharedEntries: entries });
      expect(config.mcpServers.map(({ name }) => name)).not.toContain("tools.stdio");
      expect(config.selection.outcomes.get("stdio")).toBe("collision");
    }
  });
});
