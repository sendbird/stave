import type { ProviderId } from "@/lib/providers/provider.types";
import {
  codexModelCatalogSupportsImages,
  nativeImageMimeTypeFromPath,
} from "@/lib/providers/native-image-capability";
import { readCodexModelCatalogEntries } from "@/lib/providers/use-codex-model-catalog";
import type { AttachmentDeliveryRecord } from "@/types/chat";

/**
 * Relabel attached workspace images the provider sends as native image input.
 *
 * A workspace image always goes into the request by path; Claude also sends a
 * supported format as an image block, and Codex sends it as `localImage` when
 * the selected model takes image input. Both use the checks the runtimes use.
 * Cursor and Kiro decide from what the agent reports at turn start, and
 * OpenCode sends no native images, so their images keep the path label.
 */
export async function labelNativeImageAttachments(args: {
  records: AttachmentDeliveryRecord[] | undefined;
  providerId: ProviderId;
  model?: string;
  codexRuntime?: { binaryPath?: string | null; accountProfileId?: string };
}): Promise<AttachmentDeliveryRecord[] | undefined> {
  const records = args.records;
  const isNativeImageCandidate = (record: AttachmentDeliveryRecord) =>
    record.delivery === "path" &&
    record.reason === "image" &&
    nativeImageMimeTypeFromPath(record.filePath) !== null;
  if (!records?.some(isNativeImageCandidate)) {
    return records;
  }
  let sendsImages = args.providerId === "claude-code";
  if (args.providerId === "codex") {
    const catalog = await readCodexModelCatalogEntries({
      binaryPath: args.codexRuntime?.binaryPath,
      accountProfileId: args.codexRuntime?.accountProfileId,
    }).catch(() => null);
    sendsImages = catalog !== null &&
      codexModelCatalogSupportsImages({ model: args.model, models: catalog });
  }
  if (!sendsImages) {
    return records;
  }
  return records.map((record) =>
    isNativeImageCandidate(record) ? { ...record, delivery: "image" } : record,
  );
}
