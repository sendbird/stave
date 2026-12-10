/**
 * Which images a provider sends as native image input. The provider runtimes
 * and the sent message's attachment label both decide with these checks, so
 * the label says what the request carried.
 */

/** Image MIME types accepted by the native provider adapters. */
export type NativeImageMimeType =
  "image/jpeg" | "image/png" | "image/gif" | "image/webp";

/** The native image MIME type of a workspace file, or null for other formats. */
export function nativeImageMimeTypeFromPath(filePath: string): NativeImageMimeType | null {
  const extension = /\.[^./\\]+$/.exec(filePath)?.[0]?.toLowerCase();
  switch (extension) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    default:
      return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Whether the selected Codex model takes image input, read from its
 * `model/list` entry. An entry that lists no modalities takes images.
 */
export function codexModelCatalogSupportsImages(args: {
  model?: string;
  models: readonly unknown[];
}) {
  const selectedModel = args.model?.trim();
  const candidate =
    args.models.find((model) => {
      if (!isRecord(model)) return false;
      if (!selectedModel) return model.isDefault === true;
      return model.id === selectedModel || model.model === selectedModel;
    }) ?? (!selectedModel ? args.models[0] : undefined);

  if (!isRecord(candidate)) {
    return false;
  }
  if (candidate.inputModalities === undefined) {
    return true;
  }
  return (
    Array.isArray(candidate.inputModalities) &&
    candidate.inputModalities.includes("image")
  );
}
