import type { SharedMcpRuntimeEntry } from "../main/browser/shared-mcp-vault";
import type { ProviderId } from "../../src/lib/providers/provider.types";
import { SharedMcpConfigSchema, type SharedMcpConfig, type SharedMcpOutcome } from "../../src/lib/providers/shared-mcp";
import { resolveLoginShellEnvVarValues } from "./executable-path";

type SelectedEntry = Omit<SharedMcpRuntimeEntry, "config"> & { config: SharedMcpConfig };
const referencePattern = /\$\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;

function resolvePortableConfig(config: SharedMcpConfig, cwd: string): SharedMcpConfig | null {
  const values = config.type === "http" ? [config.url, ...Object.values(config.headers)]
    : [config.command, ...config.args, ...Object.values(config.env)];
  const names = [...new Set(values.flatMap((value) => [...value.matchAll(referencePattern)].map((match) => match[1]!)))];
  if (!names.length) return config;
  const missing = names.filter((name) => name !== "CLAUDE_PROJECT_DIR" && !(name in process.env));
  const shell = missing.length ? resolveLoginShellEnvVarValues({ keys: missing }) : {};
  const env = { ...shell, ...process.env, CLAUDE_PROJECT_DIR: cwd } as Record<string, string | undefined>;
  if (names.some((name) => env[name] === undefined)) return null;
  const expand = (value: string) => value.replace(referencePattern, (_, name: string) => env[name] ?? "");
  const expandFields = (record: Record<string, string>) => Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, expand(value)]),
  );
  const expanded = config.type === "stdio"
    ? { ...config, command: expand(config.command), args: config.args.map(expand), env: expandFields(config.env) }
    : { ...config, url: expand(config.url), headers: expandFields(config.headers) };
  return SharedMcpConfigSchema.safeParse(expanded).data ?? null;
}

export function selectSharedMcpServers(
  entries: readonly SharedMcpRuntimeEntry[],
  nativeNames: readonly string[] | null,
  cwd: string,
) {
  const native = new Set(nativeNames?.map((name) => name.trim().toLowerCase()));
  const selected: SelectedEntry[] = [];
  const outcomes = new Map<string, SharedMcpOutcome>();
  for (const entry of entries) {
    if (native.has(entry.name.toLowerCase())) {
      outcomes.set(entry.id, "collision");
      continue;
    }
    const config = nativeNames && entry.config && resolvePortableConfig(entry.config, cwd);
    if (config) selected.push({ ...entry, config });
    outcomes.set(entry.id, config ? "included" : "unavailable");
  }
  return { selected, outcomes };
}

type Selection = ReturnType<typeof selectSharedMcpServers>;

let registry: {
  load: () => Promise<SharedMcpRuntimeEntry[]>;
  record: (provider: ProviderId, outcomes: ReadonlyMap<string, SharedMcpOutcome>) => void;
} | undefined;

export function setSharedMcpRegistryPorts(ports: NonNullable<typeof registry>) {
  registry = ports;
}

export async function loadSharedMcpRegistry() {
  return registry?.load() ?? [];
}

export function recordSharedMcpSession(provider: ProviderId, selection?: Selection) {
  if (selection?.outcomes.size) registry?.record(provider, selection.outcomes);
}
