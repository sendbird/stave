// A quit snapshot must observe the editor even before its idle save runs.
const pending = new Set<() => void>();

export function registerComposerFlush(flush: () => void) {
  pending.add(flush);
  return () => { pending.delete(flush); };
}

export function flushComposers() {
  for (const flush of pending) flush();
}
