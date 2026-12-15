import { createClipboardReadQueue } from "./prompt-input.clipboard";

type Queue = ReturnType<typeof createClipboardReadQueue>;
const pending = new Map<string, Queue>();
const listeners = new Set<() => void>();

// Keep reads alive only until the original draft's last transfer settles.
// A remounted composer must see pending work before allowing submission.
export function draftTransfers(scope: string) {
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    isPending: () => pending.has(scope),
    enqueue<T>(read: () => Promise<T>, commit: (value: T) => void) {
      let queue = pending.get(scope);
      if (!queue) {
        const created = createClipboardReadQueue();
        created.subscribe(() => {
          if (created.isPending()) pending.set(scope, created);
          else pending.delete(scope);
          for (const listener of listeners) listener();
        });
        queue = created;
      }
      return queue.enqueue(read, commit);
    },
  };
}
