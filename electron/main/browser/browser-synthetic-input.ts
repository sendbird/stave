/** A page input event an agent's CDP command produces. */
export type LensSyntheticInputKind = "mouseDown";

/** Events agents' in-flight CDP commands still owe each guest, by WebContents id. */
const expected = new Map<number, { kind: LensSyntheticInputKind }[]>();

/**
 * Claim one input event of this kind for an agent CDP command in flight.
 * The page cannot tell those events from the user's, so each command owns
 * exactly the events it produces: a second mouse down, or any key press,
 * while the command waits is the user's and still takes over.
 */
export function consumeLensSyntheticInput(webContentsId: number, kind: LensSyntheticInputKind): boolean {
  const pending = expected.get(webContentsId);
  const index = pending?.findIndex((entry) => entry.kind === kind) ?? -1;
  if (!pending || index < 0) return false;
  pending.splice(index, 1);
  if (!pending.length) expected.delete(webContentsId);
  return true;
}

/** Expect `kinds` from `send` until it settles; unclaimed ones lapse then. */
export async function withLensSyntheticInput<T>(
  webContentsId: number,
  kinds: readonly LensSyntheticInputKind[],
  send: () => Promise<T>,
): Promise<T> {
  if (!kinds.length) return send();
  const entries = kinds.map((kind) => ({ kind }));
  const pending = expected.get(webContentsId) ?? [];
  pending.push(...entries);
  expected.set(webContentsId, pending);
  try {
    return await send();
  } finally {
    const current = expected.get(webContentsId);
    if (current) {
      const remaining = current.filter((entry) => !entries.includes(entry));
      if (remaining.length) expected.set(webContentsId, remaining);
      else expected.delete(webContentsId);
    }
  }
}
