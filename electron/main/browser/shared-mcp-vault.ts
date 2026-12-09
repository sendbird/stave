import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  SharedMcpConfigSchema,
  SharedMcpDraftSchema,
  type SharedMcpConfig,
  type SharedMcpDraft,
  type SharedMcpRow,
} from "../../../src/lib/providers/shared-mcp";
import { OsKeychainVaultFile, type OsKeychainCrypto } from "./os-keychain-vault";

const entrySchema = z.strictObject({
  id: z.uuid(),
  name: SharedMcpDraftSchema.shape.name,
  enabled: z.boolean(),
  type: z.enum(["stdio", "http"]),
  ciphertext: z.string().min(1),
});
const documentSchema = z.strictObject({ version: z.literal(1), servers: z.array(entrySchema).max(128) });
type Document = z.infer<typeof documentSchema>;
type Entry = z.infer<typeof entrySchema>;
export type SharedMcpRuntimeEntry = Pick<Entry, "id" | "name"> & { config: SharedMcpConfig | null };

export class SharedMcpVault {
  private readonly file: OsKeychainVaultFile<Document>;

  constructor(filePath: string, crypto: OsKeychainCrypto) {
    this.file = new OsKeychainVaultFile({
      filePath,
      crypto,
      storageLabel: "Shared MCP",
      documentLabel: "shared MCP vault",
      emptyDocument: () => ({ version: 1, servers: [] }),
      parseDocument: (input) => documentSchema.safeParse(input).data ?? null,
    });
  }

  async list(): Promise<SharedMcpRow[]> {
    const { servers } = await this.file.readDocument();
    return servers.map(({ id, name, enabled, type }) => ({ id, name, enabled, type, status: {} }));
  }

  async resolve(): Promise<SharedMcpRuntimeEntry[]> {
    const { servers } = await this.file.readDocument();
    return servers.filter((entry) => entry.enabled).map(({ id, name, ciphertext }) => {
      try {
        this.file.assertSecureEncryption();
        const config = SharedMcpConfigSchema.parse(JSON.parse(this.file.decryptFromBase64(ciphertext)));
        return { id, name, config };
      } catch {
        return { id, name, config: null };
      }
    });
  }

  add(drafts: readonly (SharedMcpDraft & { enabled?: boolean })[]) {
    return this.file.enqueueMutation(async () => {
      const { servers } = await this.file.readDocument();
      const names = new Set(servers.map((entry) => entry.name.toLowerCase()));
      this.file.assertSecureEncryption();
      if (servers.length + drafts.length > 128) return "invalid";
      for (const draft of drafts) {
        const parsed = SharedMcpDraftSchema.safeParse({ name: draft.name, config: draft.config });
        if (!parsed.success) return "invalid";
        const { name, config } = parsed.data;
        const key = name.toLowerCase();
        if (names.has(key)) return "duplicate";
        names.add(key);
        servers.push({
          id: randomUUID(), name, enabled: draft.enabled ?? true, type: config.type,
          ciphertext: this.file.encryptToBase64(JSON.stringify(config)),
        });
      }
      await this.file.writeDocument({ version: 1, servers });
      return null;
    });
  }

  change(id: string, enabled?: boolean) {
    return this.file.enqueueMutation(async () => {
      const { servers } = await this.file.readDocument();
      const entry = servers.find((row) => row.id === id);
      if (!entry) return "invalid";
      // A new identity invalidates observations from earlier sessions, including in-flight ones.
      if (enabled !== undefined && enabled === entry.enabled) return null;
      const next = enabled === undefined
        ? servers.filter((row) => row.id !== id)
        : servers.map((row) => row.id === id ? { ...row, enabled, id: randomUUID() } : row);
      await this.file.writeDocument({ version: 1, servers: next });
      return null;
    });
  }
}
