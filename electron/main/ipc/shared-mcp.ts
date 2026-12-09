import { SharedMcpActionSchema } from "./schemas";
import { randomUUID } from "node:crypto";
import { ipcMain } from "electron";
import {
  SHARED_MCP_IPC,
  type SharedMcpApi, type SharedMcpReply,
} from "../../../src/lib/providers/shared-mcp";
import type { SharedMcpImportCandidate } from "../../providers/shared-mcp-import";
import { getSharedMcpVault } from "../browser/shared-mcp-service";
import { invokeHostService } from "../host-service-client";

export function registerSharedMcpHandlers() {
  // An import preview belongs to its requesting window and expires. The
  // renderer gets opaque selection ids and never receives config values.
  const previews = new WeakMap<Electron.WebContents, {
    id: string;
    candidates: Map<string, SharedMcpImportCandidate>;
    expiry: ReturnType<typeof setTimeout>;
  }>();

  async function list(): Promise<SharedMcpReply> {
    const rows = await getSharedMcpVault().list();
    const status = rows.length
      ? await invokeHostService("shared-mcp.status", { ids: rows.map(({ id }) => id) }).catch(() => ({} as Record<string, never>))
      : {};
    return { ok: true, rows: rows.map((row) => ({ ...row, status: status[row.id] ?? {} })) };
  }

  ipcMain.handle(SHARED_MCP_IPC, async (event, input: Parameters<SharedMcpApi>[0]): Promise<SharedMcpReply> => {
    const parsed = SharedMcpActionSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid" };
    const request = parsed.data;
    const vault = getSharedMcpVault();
    try {
      switch (request.action) {
        case "list":
          return await list();
        case "add": {
          const error = await vault.add([request.draft]);
          return error ? { ok: false, error } : await list();
        }
        case "enable":
        case "remove": {
          const error = await vault.change(request.id, request.action === "enable" ? request.enabled : undefined);
          return error ? { ok: false, error } : await list();
        }
        case "preview": {
          const previous = previews.get(event.sender);
          if (previous) clearTimeout(previous.expiry);
          previews.delete(event.sender);
          const previewId = randomUUID();
          const candidates = new Map<string, SharedMcpImportCandidate>();
          const rows = await vault.list();
          const names = new Set(rows.map((row) => row.name.toLowerCase()));
          for (const candidate of await invokeHostService("shared-mcp.import-preview", request)) {
            const duplicate = !candidate.issue && names.has(candidate.name.toLowerCase());
            candidates.set(randomUUID(), duplicate ? { name: candidate.name, type: candidate.type, issue: "duplicate" } : candidate);
          }
          const expiry = setTimeout(() => {
            if (previews.get(event.sender)?.id === previewId) previews.delete(event.sender);
          }, 120_000);
          expiry.unref();
          previews.set(event.sender, { id: previewId, candidates, expiry });
          return {
            ok: true, previewId,
            candidates: [...candidates].map(([id, { name, type, issue }]) => ({ id, name, type, issue })),
          };
        }
        case "import": {
          const preview = previews.get(event.sender);
          if (preview?.id !== request.previewId) return { ok: false, error: "expired" };
          const drafts = [...new Set(request.ids)].map((id) => preview.candidates.get(id)?.draft);
          if (drafts.some((draft) => !draft)) return { ok: false, error: "invalid" };
          clearTimeout(preview.expiry);
          previews.delete(event.sender);
          const error = await vault.add(drafts.flatMap((draft) => draft ? [draft] : []));
          return error ? { ok: false, error } : await list();
        }
      }
    } catch {
      return { ok: false, error: "unavailable" };
    }
  });
}
