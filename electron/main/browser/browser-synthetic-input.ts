/** Guests receiving an agent's synthetic CDP input right now, by WebContents id. */
const syntheticInput = new Map<number, number>();

/**
 * Whether an agent's CDP input event is being delivered to this guest now.
 * The page cannot tell those events from the user's, so direct-input
 * detection skips only this delivery, not the whole tool call around it.
 */
export function isLensSyntheticInputActive(webContentsId: number): boolean {
  return (syntheticInput.get(webContentsId) ?? 0) > 0;
}

/** Mark `send` as delivering agent input to the guest until it settles. */
export async function withLensSyntheticInput<T>(webContentsId: number, send: () => Promise<T>): Promise<T> {
  syntheticInput.set(webContentsId, (syntheticInput.get(webContentsId) ?? 0) + 1);
  try {
    return await send();
  } finally {
    const depth = (syntheticInput.get(webContentsId) ?? 1) - 1;
    if (depth > 0) syntheticInput.set(webContentsId, depth);
    else syntheticInput.delete(webContentsId);
  }
}
