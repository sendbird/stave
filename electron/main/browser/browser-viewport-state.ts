import type { LensViewportSize } from "../../../src/lib/lens/lens-viewport";

const MAX_REMEMBERED_SIZES = 64;
const sizes = new Map<string, Exclude<LensViewportSize, "fit">>();

function key(workspaceId: string, lensSessionId: string): string {
  return `${workspaceId}\u0000${lensSessionId}`;
}

export function getLensViewportSize(
  workspaceId: string,
  lensSessionId: string,
): LensViewportSize {
  return sizes.get(key(workspaceId, lensSessionId)) ?? "fit";
}

/** Remember only fixed sizes, across guest rebuilds and within this app run. */
export function rememberLensViewportSize(
  workspaceId: string,
  lensSessionId: string,
  size: LensViewportSize,
): void {
  const id = key(workspaceId, lensSessionId);
  sizes.delete(id);
  if (size === "fit") return;
  sizes.set(id, size);
  if (sizes.size > MAX_REMEMBERED_SIZES) {
    const oldest = sizes.keys().next();
    if (!oldest.done) sizes.delete(oldest.value);
  }
}
