import { afterEach, describe, expect, test } from "bun:test";
import { mapCodexModelCatalogEntry } from "../electron/providers/codex-snapshot-mappers";
import { codexModelCatalogSupportsImages as runtimeImageCheck } from "../electron/providers/native-image-input";
import { codexModelCatalogSupportsImages as sharedImageCheck } from "../src/lib/providers/native-image-capability";
import { labelNativeImageAttachments } from "../src/store/attachment-image-delivery";
import type { AttachmentDeliveryRecord } from "../src/types/chat";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

const RECORDS: AttachmentDeliveryRecord[] = [
  { filePath: "notes.md", delivery: "content" },
  { filePath: "shot.png", delivery: "path", reason: "image" },
  { filePath: "diagram.svg", delivery: "path", reason: "image" },
];

// Reading the catalog registers each model's default effort process-wide, so
// these fixtures use model ids no other test resolves.
function serveCodexCatalog(models: unknown[] | Error) {
  let reads = 0;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { api: { provider: {
    getCodexModelCatalog: async () => {
      reads += 1;
      if (models instanceof Error) throw models;
      return { ok: true, detail: "", models: models.map(mapCodexModelCatalogEntry) };
    },
  } } } });
  return { reads: () => reads };
}

const deliveryOf = (records: AttachmentDeliveryRecord[] | undefined, filePath: string) =>
  records?.find((record) => record.filePath === filePath)?.delivery;

describe("a workspace image's label follows how the provider sends it", () => {
  test("Claude sends a supported image as an image block; other formats stay path only", async () => {
    const catalog = serveCodexCatalog([]);
    const labeled = await labelNativeImageAttachments({ records: RECORDS, providerId: "claude-code", model: "claude-opus-5-5" });
    expect(labeled).toEqual([
      { filePath: "notes.md", delivery: "content" },
      { filePath: "shot.png", delivery: "image", reason: "image" },
      { filePath: "diagram.svg", delivery: "path", reason: "image" },
    ]);
    expect(catalog.reads()).toBe(0);
  });

  test("a Codex model with image input sends it as an image", async () => {
    serveCodexCatalog([{ id: "image-test-model", model: "image-test-model", inputModalities: ["text", "image"] }]);
    const labeled = await labelNativeImageAttachments({
      records: RECORDS, providerId: "codex", model: "image-test-model", codexRuntime: { accountProfileId: "image-model" },
    });
    expect(deliveryOf(labeled, "shot.png")).toBe("image");
    expect(deliveryOf(labeled, "diagram.svg")).toBe("path");
  });

  test("a Codex model without image input sends it by path", async () => {
    serveCodexCatalog([{ id: "text-only", model: "text-only", inputModalities: ["text"] }]);
    const labeled = await labelNativeImageAttachments({
      records: RECORDS, providerId: "codex", model: "text-only", codexRuntime: { accountProfileId: "text-model" },
    });
    expect(deliveryOf(labeled, "shot.png")).toBe("path");
  });

  test("a Codex catalog entry that lists no modalities is read as the runtime reads it", async () => {
    const raw = [{ id: "legacy", model: "legacy" }];
    serveCodexCatalog(raw);
    const labeled = await labelNativeImageAttachments({
      records: RECORDS, providerId: "codex", model: "legacy", codexRuntime: { accountProfileId: "legacy-model" },
    });
    expect(runtimeImageCheck({ model: "legacy", models: raw })).toBe(true);
    expect(deliveryOf(labeled, "shot.png")).toBe("image");
  });

  test("an unreadable Codex catalog falls back to path, as the runtime falls back to text", async () => {
    serveCodexCatalog(new Error("app server down"));
    const labeled = await labelNativeImageAttachments({
      records: RECORDS, providerId: "codex", model: "image-test-model", codexRuntime: { accountProfileId: "catalog-down" },
    });
    expect(deliveryOf(labeled, "shot.png")).toBe("path");
  });

  test("providers whose image support is decided by the agent at turn start keep path only", async () => {
    serveCodexCatalog([]);
    const labeled = await labelNativeImageAttachments({ records: RECORDS, providerId: "cursor", model: "auto" });
    expect(labeled).toEqual(RECORDS);
  });

  test("the renderer and the Codex runtime decide image input with one check", () => {
    expect(runtimeImageCheck).toBe(sharedImageCheck);
  });
});
