import type { SharedMcpRuntimeEntry } from "../main/browser/shared-mcp-vault";
import { selectSharedMcpServers } from "./shared-mcp-runtime";
import { hasBrowseServer } from "./browse-browser";
import { chmodSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { McpServerConfig, Options } from "@anthropic-ai/claude-agent-sdk";
import { getClaudeStateFilePath } from "./mcp-config-refresh";
import { NEVER_SHARED_MCP_SERVER_NAMES } from "../provider-accounts/shared-mcp";

/**
 * `shared-user` and `shared-local` come from System default's `.claude.json`
 * for a managed account that shares System default's setup.
 */
export type ClaudeMcpConfigSource = "shared-user" | "user" | "project" | "shared-local" | "local";


export type ClaudeMcpConfigDiagnostic = {
  kind: "invalid-json" | "unreadable" | "invalid-server";
  source: ClaudeMcpConfigSource;
  serverName?: string;
};

type ConfigDocument = Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
  const record = asRecord(value);
  if (!record) {
    return undefined;
  }
  const strings: Record<string, string> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry !== "string") return undefined;
    strings[key] = entry;
  }
  return strings;
}

function asStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) &&
    value.every((entry) => typeof entry === "string")
    ? value
    : undefined;
}

function toClaudeMcpServerConfig(value: unknown): McpServerConfig | null {
  const record = asRecord(value);
  const config = asRecord(record?.transport) ?? record;
  if (!config) {
    return null;
  }

  const timeout =
    typeof config.timeout === "number" &&
    Number.isFinite(config.timeout) &&
    config.timeout > 0
      ? config.timeout
      : undefined;
  const alwaysLoad =
    typeof config.alwaysLoad === "boolean" ? config.alwaysLoad : undefined;
  const type = typeof config.type === "string" ? config.type : undefined;

  if (
    (type === "http" || type === "sse" || type === undefined) &&
    typeof config.url === "string" &&
    config.url.trim()
  ) {
    const headers = asStringRecord(config.headers);
    if (config.headers !== undefined && !headers) {
      return null;
    }
    return {
      type: type === "sse" ? "sse" : "http",
      url: config.url,
      ...(headers ? { headers } : {}),
      ...(timeout ? { timeout } : {}),
      ...(alwaysLoad !== undefined ? { alwaysLoad } : {}),
    };
  }

  if (
    (type === "stdio" || type === undefined) &&
    typeof config.command === "string" &&
    config.command.trim()
  ) {
    const args = asStringArray(config.args);
    const env = asStringRecord(config.env);
    if (
      (config.args !== undefined && !args) ||
      (config.env !== undefined && !env)
    ) {
      return null;
    }
    return {
      type: "stdio",
      command: config.command,
      ...(args ? { args } : {}),
      ...(env ? { env } : {}),
      ...(timeout ? { timeout } : {}),
      ...(alwaysLoad !== undefined ? { alwaysLoad } : {}),
    };
  }

  return null;
}

type ReadConfigArgs = {
  filePath: string;
  source: ClaudeMcpConfigSource;
  onDiagnostic?: (diagnostic: ClaudeMcpConfigDiagnostic) => void;
};

function parseOptionalConfig(
  args: ReadConfigArgs,
  read: () => string,
): ConfigDocument | null {
  try {
    const parsed = JSON.parse(read()) as unknown;
    if (!asRecord(parsed)) {
      args.onDiagnostic?.({
        kind: "invalid-json",
        source: args.source,
      });
      return null;
    }
    return parsed as ConfigDocument;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    args.onDiagnostic?.({
      kind: error instanceof SyntaxError ? "invalid-json" : "unreadable",
      source: args.source,
    });
    return null;
  }
}

async function readOptionalConfig(
  args: ReadConfigArgs,
): Promise<ConfigDocument | null> {
  let raw: string;
  try {
    raw = await readFile(args.filePath, "utf8");
  } catch (error) {
    return parseOptionalConfig(args, () => {
      throw error;
    });
  }
  return parseOptionalConfig(args, () => raw);
}

function readOptionalConfigSync(args: ReadConfigArgs): ConfigDocument | null {
  return parseOptionalConfig(args, () => readFileSync(args.filePath, "utf8"));
}

function getServerEntries(document: ConfigDocument | null) {
  return Object.entries(
    asRecord(document?.mcpServers) ?? asRecord(document?.mcp_servers) ?? {},
  );
}

function pathsMatch(left: string, right: string) {
  return path.resolve(left) === path.resolve(right);
}

function getLocalProjectDocument(args: {
  stateDocument: ConfigDocument | null;
  cwd: string;
}) {
  const projects = asRecord(args.stateDocument?.projects);
  if (!projects) {
    return null;
  }
  for (const [projectPath, projectConfig] of Object.entries(projects)) {
    if (pathsMatch(projectPath, args.cwd)) {
      return asRecord(projectConfig);
    }
  }
  return null;
}

function mergeSource(args: {
  target: Record<string, McpServerConfig>;
  sourcesByName: Map<string, ClaudeMcpConfigSource>;
  document: ConfigDocument | null;
  source: ClaudeMcpConfigSource;
  onDiagnostic?: (diagnostic: ClaudeMcpConfigDiagnostic) => void;
}) {
  const shared = args.source === "shared-user" || args.source === "shared-local";
  for (const [name, value] of getServerEntries(args.document)) {
    if (shared && NEVER_SHARED_MCP_SERVER_NAMES.has(name)) continue;
    const config = toClaudeMcpServerConfig(value);
    if (!config) {
      args.onDiagnostic?.({
        kind: "invalid-server",
        source: args.source,
        serverName: name,
      });
      continue;
    }
    args.target[name] = config;
    args.sourcesByName.set(name, args.source);
  }
}

type NativeClaudeMcpArgs = {
  cwd: string;
  claudeConfigDir?: string;
  sharedStateFilePath?: string | null;
  onDiagnostic?: (diagnostic: ClaudeMcpConfigDiagnostic) => void;
};

type NativeClaudeMcpServers = {
  servers: Record<string, McpServerConfig>;
  sourcesByName: Map<string, ClaudeMcpConfigSource>;
  configuredNames: string[];
};

function nativeClaudeMcpConfigReads(args: NativeClaudeMcpArgs) {
  return {
    state: {
      filePath: getClaudeStateFilePath({
        claudeConfigDir: args.claudeConfigDir,
      }),
      source: "user",
      onDiagnostic: args.onDiagnostic,
    },
    project: {
      filePath: path.join(args.cwd, ".mcp.json"),
      source: "project",
      onDiagnostic: args.onDiagnostic,
    },
    shared: args.sharedStateFilePath
      ? {
          filePath: args.sharedStateFilePath,
          source: "shared-user",
          onDiagnostic: args.onDiagnostic,
        }
      : null,
  } satisfies Record<string, ReadConfigArgs | null>;
}

function mergeNativeClaudeMcpDocuments(args: {
  cwd: string;
  stateDocument: ConfigDocument | null;
  projectDocument: ConfigDocument | null;
  sharedStateDocument: ConfigDocument | null;
  onDiagnostic?: (diagnostic: ClaudeMcpConfigDiagnostic) => void;
}): NativeClaudeMcpServers {
  const { stateDocument, projectDocument, sharedStateDocument } = args;
  const localDocument = getLocalProjectDocument({
    stateDocument,
    cwd: args.cwd,
  });
  const sharedLocalDocument = getLocalProjectDocument({
    stateDocument: sharedStateDocument,
    cwd: args.cwd,
  });

  const servers: Record<string, McpServerConfig> = {};
  const sourcesByName = new Map<string, ClaudeMcpConfigSource>();
  mergeSource({
    target: servers,
    sourcesByName,
    document: sharedStateDocument,
    source: "shared-user",
    onDiagnostic: args.onDiagnostic,
  });
  mergeSource({
    target: servers,
    sourcesByName,
    document: stateDocument,
    source: "user",
    onDiagnostic: args.onDiagnostic,
  });
  mergeSource({
    target: servers,
    sourcesByName,
    document: projectDocument,
    source: "project",
    onDiagnostic: args.onDiagnostic,
  });
  mergeSource({
    target: servers,
    sourcesByName,
    document: sharedLocalDocument,
    source: "shared-local",
    onDiagnostic: args.onDiagnostic,
  });
  mergeSource({
    target: servers,
    sourcesByName,
    document: localDocument,
    source: "local",
    onDiagnostic: args.onDiagnostic,
  });
  return {
    servers,
    sourcesByName,
    configuredNames: [sharedStateDocument, stateDocument, projectDocument, sharedLocalDocument, localDocument]
      .flatMap((document) => getServerEntries(document).map(([name]) => name)),
  };
}

/**
 * Supplying any SDK `mcpServers` serializes them into `--mcp-config`. In SDK
 * mode that programmatic config can replace Claude Code's file-backed MCP
 * catalog, so merge the native scopes before adding Stave's own server.
 *
 * Native precedence is preserved: local > project > user. Stave wins last so
 * task-awareness always targets the current authenticated loopback manifest.
 *
 * `sharedStateFilePath` is System default's `.claude.json` for an account that
 * shares System default's setup. Its servers sit just below the account's own
 * entry at the same scope, so the account can still override one by name.
 */
export async function resolveNativeClaudeMcpServers(
  args: NativeClaudeMcpArgs,
): Promise<NativeClaudeMcpServers> {
  const reads = nativeClaudeMcpConfigReads(args);
  const [stateDocument, projectDocument, sharedStateDocument] =
    await Promise.all([
      readOptionalConfig(reads.state),
      readOptionalConfig(reads.project),
      reads.shared ? readOptionalConfig(reads.shared) : null,
    ]);
  return mergeNativeClaudeMcpDocuments({
    cwd: args.cwd,
    stateDocument,
    projectDocument,
    sharedStateDocument,
    onDiagnostic: args.onDiagnostic,
  });
}

/**
 * The servers a managed account takes from System default and does not define
 * itself, for launches that cannot wait on async reads (CLI terminal tabs).
 * Empty when the account does not share System default's setup.
 */
export function resolveSharedOnlyClaudeMcpServersSync(
  args: NativeClaudeMcpArgs,
): Record<string, McpServerConfig> {
  const reads = nativeClaudeMcpConfigReads(args);
  if (!reads.shared) return {};
  const { servers, sourcesByName } = mergeNativeClaudeMcpDocuments({
    cwd: args.cwd,
    stateDocument: readOptionalConfigSync(reads.state),
    projectDocument: readOptionalConfigSync(reads.project),
    sharedStateDocument: readOptionalConfigSync(reads.shared),
    onDiagnostic: args.onDiagnostic,
  });
  return Object.fromEntries(
    Object.entries(servers).filter(([name]) => {
      const source = sourcesByName.get(name);
      return source === "shared-user" || source === "shared-local";
    }),
  );
}

export async function buildClaudeMcpSessionConfig(args: {
  cwd: string;
  claudeConfigDir?: string;
  sharedStateFilePath?: string | null;
  staveServers?: Record<string, McpServerConfig>;
  /** Stave's browse server, added only when no configured server provides browse. */
  browseServer?: McpServerConfig;
  sharedEntries?: readonly SharedMcpRuntimeEntry[];
  strict?: boolean;
  onDiagnostic?: (diagnostic: ClaudeMcpConfigDiagnostic) => void;
  onStaveOverride?: (args: {
    serverName: string;
    replacedSource: ClaudeMcpConfigSource;
  }) => void;
}): Promise<{
  mcpServers?: Record<string, McpServerConfig>;
  selection?: ReturnType<typeof selectSharedMcpServers>;
}> {
  const staveServers = args.staveServers ?? {};
  const hasStaveServers = Object.keys(staveServers).length > 0;
  const sharedEntries = args.sharedEntries ?? [];
  const withBrowse = (servers: Record<string, McpServerConfig>) => {
    const merged = args.browseServer && !hasBrowseServer(servers) ? { ...servers, browse: args.browseServer } : servers;
    return Object.keys(merged).length ? merged : undefined;
  };
  if (!sharedEntries.length && (args.strict || (!hasStaveServers && !args.browseServer && !args.sharedStateFilePath))) {
    return { mcpServers: withBrowse({ ...staveServers }) };
  }

  let readable = true;
  const { servers, sourcesByName, configuredNames } = await resolveNativeClaudeMcpServers({
    ...args,
    onDiagnostic: (diagnostic) => {
      if (diagnostic.kind !== "invalid-server") readable = false;
      args.onDiagnostic?.(diagnostic);
    },
  });
  const selection = selectSharedMcpServers(sharedEntries, readable ? configuredNames : null, args.cwd);
  const sharedServers = Object.fromEntries(selection.selected.map(({ name, config }) => [name, config]));
  if (args.strict) {
    return { selection, mcpServers: withBrowse({ ...sharedServers, ...staveServers }) };
  }
  // An explicit server list replaces the file-backed catalog, so browse is
  // added on top of the merged native servers, never on its own.
  const addBrowse = Boolean(args.browseServer) && !hasBrowseServer({ ...sharedServers, ...servers, ...staveServers });
  if (!hasStaveServers && !selection.selected.length && !addBrowse) {
    const sharesAny = [...sourcesByName.values()].some(
      (source) => source === "shared-user" || source === "shared-local",
    );
    return { selection, mcpServers: sharesAny ? servers : undefined };
  }

  for (const [serverName, config] of Object.entries(staveServers)) {
    const replacedSource = sourcesByName.get(serverName);
    if (replacedSource) {
      args.onStaveOverride?.({ serverName, replacedSource });
    }
    servers[serverName] = config;
  }
  return { selection, mcpServers: withBrowse({ ...sharedServers, ...servers }) };
}

export async function resolveClaudeMcpServers(args: Parameters<typeof buildClaudeMcpSessionConfig>[0]) {
  return (await buildClaudeMcpSessionConfig(args)).mcpServers;
}

/** Name prefix of the private temp directories that hold a Claude MCP config. */
export const CLAUDE_MCP_CONFIG_DIR_PREFIX = "stave-claude-mcp-";

type ClaudeQueryParams = { prompt: unknown; options?: Options };

const liveMcpConfigDirs = new Set<string>();
let exitSweepInstalled = false;
const sweptTempRoots = new Set<string>();

/** `<prefix><owner pid>-<random>`: the owner pid tells a leftover from a live one. */
const OWNED_CONFIG_DIR = new RegExp(`^${CLAUDE_MCP_CONFIG_DIR_PREFIX}(\\d+)-`);

function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Remove config directories whose owning Stave process is gone. A directory
 * of another running process is kept however long its session takes to start.
 * One of this process that is not live came from an earlier process that had
 * the same pid.
 */
export function sweepStaleClaudeMcpConfigDirs(
  tempRoot: string = tmpdir(),
  isRunning: (pid: number) => boolean = isProcessRunning,
): number {
  let removed = 0;
  let entries: string[];
  try {
    entries = readdirSync(tempRoot);
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const owner = OWNED_CONFIG_DIR.exec(entry);
    if (!owner) continue;
    const dir = path.join(tempRoot, entry);
    const pid = Number(owner[1]);
    if (liveMcpConfigDirs.has(dir) || (pid !== process.pid && isRunning(pid))) continue;
    try {
      if (!lstatSync(dir).isDirectory()) continue;
      rmSync(dir, { recursive: true, force: true });
      removed++;
    } catch {
      // Another process may have removed it first.
    }
  }
  return removed;
}

function removeMcpConfigDir(dir: string) {
  liveMcpConfigDirs.delete(dir);
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best effort: the directory is private to this user either way.
  }
}

/**
 * The SDK serializes every non-`sdk` `mcpServers` entry into `--mcp-config
 * <json>`, so any credential in it (header, env value, argument or URL query)
 * would be readable from the process list by any local user. Moving the values
 * into the Claude process environment instead would hand every server's
 * credentials to every stdio server and command the session starts.
 *
 * The process servers therefore go to a `0600` file in a fresh `0700`
 * directory and the CLI receives only its path. The CLI reads the file once at
 * startup and keeps the config in memory (reconnects included), so the file is
 * removed as soon as the CLI reports its first message, and in any case when
 * the query ends or this process exits. A directory whose owning process is
 * gone (it crashed or was killed) is swept when this process first writes one.
 * In-process `sdk` servers stay in `mcpServers`, which the SDK serves over its
 * control channel.
 */
export function moveClaudeMcpServersToConfigFile(
  options: Options,
  tempRoot: string = tmpdir(),
): { options: Options; dispose: () => void } {
  const inProcess: Record<string, McpServerConfig> = {};
  const external: Record<string, McpServerConfig> = {};
  for (const [name, config] of Object.entries(options.mcpServers ?? {})) {
    if (config.type === "sdk") inProcess[name] = config;
    else external[name] = config;
  }
  if (!Object.keys(external).length) return { options, dispose: () => {} };

  if (!sweptTempRoots.has(tempRoot)) {
    sweptTempRoots.add(tempRoot);
    sweepStaleClaudeMcpConfigDirs(tempRoot);
  }

  const dir = mkdtempSync(path.join(tempRoot, `${CLAUDE_MCP_CONFIG_DIR_PREFIX}${process.pid}-`));
  liveMcpConfigDirs.add(dir);
  if (!exitSweepInstalled) {
    exitSweepInstalled = true;
    process.once("exit", () => {
      for (const live of [...liveMcpConfigDirs]) removeMcpConfigDir(live);
    });
  }
  const file = path.join(dir, "mcp-config.json");
  try {
    chmodSync(dir, 0o700);
    writeFileSync(file, JSON.stringify({ mcpServers: external }), { mode: 0o600, flag: "wx" });
  } catch (error) {
    removeMcpConfigDir(dir);
    throw error;
  }
  let disposed = false;
  return {
    options: {
      ...options,
      mcpServers: inProcess,
      extraArgs: { ...options.extraArgs, "mcp-config": file },
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      removeMcpConfigDir(dir);
    },
  };
}

/**
 * Wraps the SDK `query()` so every Claude session started through it receives
 * its MCP servers from a short-lived private file (see
 * {@link moveClaudeMcpServersToConfigFile}).
 */
export function withClaudeMcpConfigFile<Q extends AsyncGenerator<unknown, void>>(
  queryFn: (params: { prompt: never; options?: Options }) => Q,
  tempRoot?: string,
): (params: ClaudeQueryParams) => Q {
  return (params) => {
    const input = params.options ?? {};
    const { options, dispose } = moveClaudeMcpServersToConfigFile(input, tempRoot);
    // Nothing moved to a file, so there is nothing to release.
    if (options === input) return queryFn(params as { prompt: never; options?: Options });
    let stream: Q;
    try {
      stream = queryFn({ ...params, options } as { prompt: never; options?: Options });
    } catch (error) {
      dispose();
      throw error;
    }
    // The SDK `Query` hands `for await` a separate iterator, so both it and
    // the stream's own methods release the file. Only methods an iterator
    // actually has are wrapped.
    const release = (iterator: AsyncIterator<unknown>) => {
      if (typeof iterator.next !== "function") return iterator;
      const next = iterator.next.bind(iterator);
      const finish = iterator.return?.bind(iterator);
      const fail = iterator.throw?.bind(iterator);
      iterator.next = async (...args) => {
        try {
          return await next(...args);
        } finally {
          dispose();
        }
      };
      if (finish) {
        iterator.return = async (...args) => {
          dispose();
          return finish(...args);
        };
      }
      if (fail) {
        iterator.throw = async (...args) => {
          dispose();
          return fail(...args);
        };
      }
      return iterator;
    };
    const iterate = stream[Symbol.asyncIterator];
    if (typeof iterate === "function") {
      stream[Symbol.asyncIterator] = () => {
        const iterator = iterate.call(stream);
        return (iterator === stream ? stream : release(iterator)) as Q;
      };
    }
    release(stream as AsyncIterator<unknown>);
    const close = (stream as { close?: () => void }).close;
    if (typeof close === "function") {
      (stream as { close?: () => void }).close = () => {
        dispose();
        close.call(stream);
      };
    }
    return stream;
  };
}
