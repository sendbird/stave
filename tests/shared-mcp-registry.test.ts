import { afterEach, describe, expect, test } from "bun:test";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SharedMcpActionSchema, type SharedMcpDraft } from "../src/lib/providers/shared-mcp";
import { SharedMcpVault } from "../electron/main/browser/shared-mcp-vault";
import { createSharedMcpHostBroker } from "../electron/host-service/shared-mcp-transport";
import { getSharedMcpImportMap, parseSharedMcpImport, readSharedMcpImportFiles } from "../electron/providers/shared-mcp-import";

const scratch: string[] = [];
async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), "stave-shared-mcp-"));
  scratch.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const fixtureSecret = "fixture-secret-shared-mcp-value";
const stdio: SharedMcpDraft = { name: "build-tools", config: { type: "stdio", command: "node", args: ["server.js"], env: { EXAMPLE_KEY: fixtureSecret } } };
const http: SharedMcpDraft = { name: "http-tools", config: { type: "http", url: "https://example.invalid/mcp", headers: { Authorization: `Bearer ${fixtureSecret}` } } };

function cryptoFixture() {
  const key = randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    isInsecureBackend: () => false,
    encryptString(value: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    },
    decryptString(blob: Buffer) {
      const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
      decipher.setAuthTag(blob.subarray(12, 28));
      return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString();
    },
  };
}

describe("Stave shared MCP registry", () => {
  test("persists only metadata and ciphertext, and reopens against the same keychain", async () => {
    const file = path.join(await fixture(), "shared-mcp.v1.json");
    const crypto = cryptoFixture();
    const vault = new SharedMcpVault(file, crypto);
    expect(await vault.add([stdio, http])).toBeNull();
    const persisted = await readFile(file, "utf8");
    expect(persisted).not.toContain(fixtureSecret);
    expect(persisted).not.toContain("EXAMPLE_KEY");
    expect(persisted).not.toContain("Authorization");
    const reopened = new SharedMcpVault(file, crypto);
    const rows = await reopened.list();
    expect(JSON.stringify(rows)).not.toContain(fixtureSecret);
    expect(rows.map(({ name, type }) => [name, type])).toEqual([["build-tools", "stdio"], ["http-tools", "http"]]);
    expect((await reopened.resolve()).map(({ config }) => config)).toEqual([stdio.config, http.config]);
    expect(await reopened.change(rows[0]!.id, false)).toBeNull();
    expect((await reopened.resolve()).map(({ name }) => name)).toEqual([http.name]);
    const disabled = (await reopened.list())[0]!;
    expect(disabled.enabled).toBe(false);
    expect(disabled.id).not.toBe(rows[0]!.id);
    expect(await reopened.change(disabled.id)).toBeNull();
    expect((await reopened.list()).map(({ name }) => name)).toEqual([http.name]);
  });

  test("serializes concurrent adds, rejects duplicates atomically and refuses plaintext fallback", async () => {
    const file = path.join(await fixture(), "shared-mcp.v1.json");
    const crypto = cryptoFixture();
    const vault = new SharedMcpVault(file, crypto);
    const results = await Promise.all([vault.add([stdio]), vault.add([{ ...stdio, name: "BUILD-TOOLS" }])]);
    expect(results).toEqual([null, "duplicate"]);
    expect(await vault.add([http, stdio])).toBe("duplicate");
    expect(await vault.list()).toHaveLength(1);
    const insecure = new SharedMcpVault(file, { ...crypto, isInsecureBackend: () => true });
    await expect(insecure.add([http])).rejects.toThrow("basic_text");
    const [resolved] = await insecure.resolve();
    expect(resolved?.config).toBeNull();
    expect(SharedMcpActionSchema.safeParse({ action: "add", draft: { ...stdio, name: "stave-local-mcp" } }).success).toBe(false);
    expect(SharedMcpActionSchema.safeParse({ action: "enable", id: "wrong", enabled: true }).success).toBe(false);
  });

  test("matches the private host reply to the requesting session", async () => {
    const ids: string[] = [];
    const broker = createSharedMcpHostBroker(async ({ id }) => { ids.push(id); });
    const first = broker.request();
    const second = broker.request();
    broker.receive({ type: "shared-mcp-response", id: ids[1]!, servers: [{ id: "id", ...http }] });
    expect(await second).toEqual([{ id: "id", ...http }]);
    broker.close();
    expect(await first).toEqual([]);
  });
});

describe("read-only MCP imports", () => {
  test("imports Claude user, project and local scopes in native precedence order", async () => {
    const home = await fixture();
    const cwd = await fixture();
    const json = JSON.stringify({
      mcpServers: { user: { command: "user" }, overwritten: { command: "user" } },
      projects: { [cwd]: { mcpServers: { overwritten: { command: "local" } } } },
    });
    const state = path.join(home, ".claude.json");
    await writeFile(state, json);
    await writeFile(path.join(cwd, ".mcp.json"), JSON.stringify({ mcpServers: { project: { command: "project" } } }));
    const map = await readSharedMcpImportFiles({ action: "preview", source: "claude", cwd }, { home });
    expect(parseSharedMcpImport("claude", map).map((row) => row.draft?.config)).toEqual(
      ["user", "local", "project"].map((command) => ({ type: "stdio", command, args: [], env: {} })),
    );
    expect(await readFile(state, "utf8")).toBe(json);
  });

  test("reads App Server's native TOML projection for quoted names, static credentials and env bindings", () => {
    const map = getSharedMcpImportMap("codex", { config: { mcp_servers: {
      [http.name]: { url: "https://example.invalid/mcp", http_headers: { Authorization: `Bearer ${fixtureSecret}` }, env_http_headers: { "X-Test": "HEADER_ENV" } },
      "build.tools": { command: "node", args: ["server.js"], env: { EXAMPLE_KEY: fixtureSecret }, env_vars: ["EXAMPLE"], enabled: false },
      oauth: { url: "https://example.invalid", oauth_client_id: "test-client" },
    } } });
    const [remote, command, oauth] = parseSharedMcpImport("codex", map);
    expect(remote?.draft?.config).toEqual({ ...http.config, headers: { ...http.config.type === "http" && http.config.headers, "X-Test": "${HEADER_ENV}" } });
    expect(command?.draft).toEqual({
      name: "build.tools", enabled: false,
      config: { ...stdio.config, env: { EXAMPLE_KEY: fixtureSecret, EXAMPLE: "${EXAMPLE}" } },
    });
    expect(oauth?.issue).toBe("oauth");
  });

  test("reads Cursor's mcpServers and refuses provider-owned OAuth metadata and SSE", async () => {
    const home = await fixture();
    await mkdir(path.join(home, ".cursor"));
    await writeFile(path.join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: {
      cursor: { url: "https://example.invalid", headers: { Authorization: "Bearer ${env:TOKEN}" } },
      auth: { url: "https://example.invalid", auth: { CLIENT_ID: "id" } },
      sse: { type: "sse", url: "https://example.invalid" },
      "stave-local": { command: "ignored" },
    } }));
    const map = await readSharedMcpImportFiles({ action: "preview", source: "cursor" }, { home });
    const [remote, auth, sse] = parseSharedMcpImport("cursor", map);
    expect(Object.keys(map)).toHaveLength(4);
    expect(remote?.draft?.config).toEqual({ type: "http", url: "https://example.invalid", headers: { Authorization: "Bearer ${TOKEN}" } });
    expect(auth?.issue).toBe("oauth");
    expect(sse?.issue).toBe("unsupported");
    expect(parseSharedMcpImport("cursor", map)).toHaveLength(3);
  });

  test("reads VS Code JSONC and distinguishes unsupported input bindings", async () => {
    const cwd = await fixture();
    await mkdir(path.join(cwd, ".vscode"));
    await writeFile(path.join(cwd, ".vscode", "mcp.json"), `{
      // Workspace servers
      "servers": {
        "vscode": {"command":"node","args":["server.js"],},
        "editor-input": {"type":"http","url":"https://example.invalid","headers":{"X-Key":"\${input:token}"}},
      },
    }`);
    const map = await readSharedMcpImportFiles({ action: "preview", source: "vscode", cwd }, { vscodeUserDir: cwd });
    const [server, input] = parseSharedMcpImport("vscode", map);
    expect(server?.draft?.config).toEqual({ type: "stdio", command: "node", args: ["server.js"], env: {} });
    expect(input?.issue).toBe("unsupported");
  });
});
