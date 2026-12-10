import { z } from "zod";
import type { ProviderId } from "./provider.types";

export const SHARED_MCP_IPC = "shared-mcp:invoke";
export const SHARED_MCP_PROVIDERS = ["claude-code", "codex", "cursor", "kiro", "opencode"] as const satisfies readonly ProviderId[];
export const SHARED_MCP_IMPORT_SOURCES = ["claude", "codex", "cursor", "vscode"] as const;

const text = z.string().max(8192);
const name = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/).refine(
  (value) => !["stave-local", "stave-local-mcp", "__proto__", "constructor", "prototype"].includes(value.toLowerCase()),
);
const fields = (key: RegExp, value: z.ZodType<string>) =>
  z.record(z.string().regex(key).max(128), value).refine((record) => Object.keys(record).length <= 64);

export const SharedMcpConfigSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("stdio"),
    command: text.trim().min(1).refine((value) => !value.includes("\0")),
    args: z.array(text.refine((value) => !value.includes("\0"))).max(128),
    env: fields(/^[a-zA-Z_][a-zA-Z0-9_]*$/, text.refine((value) => !value.includes("\0"))),
  }),
  z.strictObject({
    type: z.literal("http"),
    url: text.trim().refine((value) => {
      try {
        const url = new URL(value);
        return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.hash;
      } catch {
        return false;
      }
    }),
    headers: fields(/^[!#$%&'*+.^_\x60|~0-9a-zA-Z-]+$/, text.refine((value) => !/[\r\n\0]/.test(value))),
  }),
]);

export const SharedMcpDraftSchema = z.strictObject({
  name,
  config: SharedMcpConfigSchema.refine((config) => JSON.stringify(config).length <= 32_768),
});
const source = z.enum(SHARED_MCP_IMPORT_SOURCES);
export const SharedMcpActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({ action: z.literal("add"), draft: SharedMcpDraftSchema }),
  z.strictObject({ action: z.literal("enable"), id: z.uuid(), enabled: z.boolean() }),
  z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
  z.strictObject({
    action: z.literal("preview"),
    source,
    cwd: z.string().max(4096).optional(),
    claudeBinaryPath: z.string().max(4096).optional(),
    codexBinaryPath: z.string().max(4096).optional(),
  }),
  z.strictObject({ action: z.literal("import"), previewId: z.uuid(), ids: z.array(z.uuid()).min(1).max(64) }),
]);

export type SharedMcpAction = z.infer<typeof SharedMcpActionSchema>;
export type SharedMcpConfig = z.infer<typeof SharedMcpConfigSchema>;
export type SharedMcpDraft = z.infer<typeof SharedMcpDraftSchema>;
export type SharedMcpOutcome = "included" | "collision" | "unavailable";
export type SharedMcpStatus = Partial<Record<ProviderId, SharedMcpOutcome>>;
export type SharedMcpRow = {
  id: string;
  name: string;
  enabled: boolean;
  type: SharedMcpConfig["type"];
  status: SharedMcpStatus;
};
export type SharedMcpImportRow = {
  id: string;
  name: string;
  type?: SharedMcpConfig["type"];
  issue?: "oauth" | "unsupported" | "duplicate";
};
export type SharedMcpReply =
  | { ok: true; rows: SharedMcpRow[] }
  | { ok: true; previewId: string; candidates: SharedMcpImportRow[] }
  | { ok: false; error: "invalid" | "duplicate" | "unavailable" | "expired" };

export type SharedMcpApi = (action: SharedMcpAction) => Promise<SharedMcpReply>;
