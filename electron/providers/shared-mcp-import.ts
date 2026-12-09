import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  SharedMcpDraftSchema,
  type SharedMcpAction,
  type SharedMcpDraft,
  type SharedMcpImportRow,
} from "../../src/lib/providers/shared-mcp";
import { getClaudeStateFilePath } from "./mcp-config-refresh";
import { asMcpRecord, isProtectedMcpServerName } from "./mcp-config-management-shared";
import { parseOpenCodeConfigContent } from "./opencode/opencode-turn-config";

export type SharedMcpImportRequest = Extract<SharedMcpAction, { action: "preview" }>;
export type SharedMcpImportCandidate = Omit<SharedMcpImportRow, "id"> & {
  draft?: SharedMcpDraft & { enabled: boolean };
};

export async function readOptionalMcpJson(file: string, jsonc = false) {
  try {
    const text = await readFile(file, "utf8");
    const document = jsonc ? parseOpenCodeConfigContent(text) : asMcpRecord(JSON.parse(text));
    if (!document) throw new Error("Invalid MCP configuration.");
    return document;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error("Could not read MCP configuration.");
  }
}

function mapOf(document: Record<string, unknown>, key: string) {
  if (document[key] === undefined) return {};
  const result = asMcpRecord(document[key]);
  if (!result) throw new Error("Invalid MCP server map.");
  return result;
}

export function getSharedMcpImportMap(source: SharedMcpImportRequest["source"], document: Record<string, unknown>, cwd?: string) {
  switch (source) {
    case "vscode": return mapOf(document, "servers");
    case "codex": return mapOf(mapOf(document, "config"), "mcp_servers");
    case "cursor": return mapOf(document, "mcpServers");
    case "claude": {
      const local = cwd ? asMcpRecord(mapOf(document, "projects")[cwd]) ?? {} : {};
      return { ...mapOf(document, "mcpServers"), ...mapOf(local, "mcpServers") };
    }
  }
}

// Keep references portable across runtime formats. Only ordinary environment
// references are supported; editor inputs, workspace substitutions and OAuth
// sessions have no portable meaning.
function normalizeReference(value: unknown) {
  return typeof value === "string" ? value.replace(/\$\{env:([a-zA-Z_][a-zA-Z0-9_]*)\}/g, "${$1}") : value;
}

function normalizeValues(value: unknown) {
  const record = asMcpRecord(value);
  if (!record) return value;
  return Object.fromEntries(Object.entries(record).map(([key, entry]) => [
    key,
    normalizeReference(entry),
  ]));
}

function envReferences(value: unknown) {
  return Object.fromEntries(Object.entries(asMcpRecord(value) ?? {}).map(([key, env]) => [
    key, typeof env === "string" ? "${" + env + "}" : env,
  ]));
}

export function parseSharedMcpImport(source: SharedMcpImportRequest["source"], servers: Record<string, unknown>): SharedMcpImportCandidate[] {
  return Object.entries(servers).slice(0, 128).flatMap<SharedMcpImportCandidate>(([name, value]) => {
    if (isProtectedMcpServerName(name)) return [];
    const raw = asMcpRecord(value) ?? {};
    const config = asMcpRecord(raw.transport) ?? raw;
    if (raw.auth || raw.oauth || raw.oauth_client_id || raw.oauth_scopes || raw.oauth_resource ||
      config.auth || config.oauth || config.oauth_client_id || config.oauth_scopes || config.oauth_resource) {
      return [{ name, issue: "oauth" as const }];
    }
    const type = config.type ?? (config.url ? "http" : "stdio");
    const codex = source === "codex";
    const references = Array.isArray(config.env_vars)
      ? Object.fromEntries(config.env_vars.filter((key): key is string => typeof key === "string").map((key) => [key, "${" + key + "}"]))
      : {};
    const draft = SharedMcpDraftSchema.safeParse({
      name,
      config: type === "http"
        ? {
            type, url: codex ? config.url : normalizeReference(config.url),
            headers: codex ? {
              ...(typeof config.bearer_token_env_var === "string" ? { Authorization: "Bearer ${" + config.bearer_token_env_var + "}" } : {}),
              ...asMcpRecord(config.http_headers),
              ...envReferences(config.env_http_headers),
            } : normalizeValues(config.headers ?? {}),
          }
        : {
            type,
            command: codex ? config.command : normalizeReference(config.command),
            args: !codex && Array.isArray(config.args) ? config.args.map(normalizeReference) : config.args ?? [],
            env: codex ? { ...references, ...asMcpRecord(config.env) } : normalizeValues(config.env ?? {}),
          },
    });
    const text = draft.success ? JSON.stringify(draft.data.config) : "";
    if (!draft.success || /\$\{(?![a-zA-Z_][a-zA-Z0-9_]*\})/.test(text) ||
      config.cwd !== undefined || config.envFile !== undefined || config.dev !== undefined ||
      config.sandboxEnabled === true || config.sandbox !== undefined ||
      config.enabled_tools !== undefined || config.disabled_tools !== undefined || config.tools !== undefined) {
      return [{ name, issue: "unsupported" as const }];
    }
    return [{ name: draft.data.name, type: draft.data.config.type, draft: { ...draft.data, enabled: raw.enabled !== false && raw.disabled !== true } }];
  });
}

export async function readSharedMcpImportFiles(
  args: SharedMcpImportRequest,
  options: { home?: string; claudeConfigDir?: string; vscodeUserDir?: string } = {},
) {
  const home = options.home ?? homedir();
  const cwd = args.cwd && path.isAbsolute(args.cwd) ? args.cwd : undefined;
  if (args.source === "claude") {
    const statePath = options.home && !options.claudeConfigDir
      ? path.join(home, ".claude.json")
      : getClaudeStateFilePath({ claudeConfigDir: options.claudeConfigDir });
    const [state, project] = await Promise.all([
      readOptionalMcpJson(statePath),
      cwd ? readOptionalMcpJson(path.join(cwd, ".mcp.json")) : {},
    ]);
    return {
      ...getSharedMcpImportMap("claude", state),
      ...getSharedMcpImportMap("claude", project),
      ...getSharedMcpImportMap("claude", { projects: state.projects }, cwd),
    };
  }
  const vscodeHome = process.platform === "darwin" ? path.join(home, "Library", "Application Support") :
    process.platform === "win32" ? process.env.APPDATA ?? home : process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  const vscode = args.source === "vscode";
  const paths = vscode
    ? [path.join(options.vscodeUserDir ?? path.join(vscodeHome, "Code", "User"), "mcp.json"), ...(cwd ? [path.join(cwd, ".vscode", "mcp.json")] : [])]
    : [path.join(home, ".cursor", "mcp.json"), ...(cwd ? [path.join(cwd, ".cursor", "mcp.json")] : [])];
  const documents = await Promise.all(paths.map((file) => readOptionalMcpJson(file, vscode)));
  return Object.fromEntries(documents.flatMap((document) => Object.entries(getSharedMcpImportMap(args.source, document))));
}
