// Focus, visibility and network recovery often arrive together. Refresh
// read-only state once, without replaying a prompt or restarting a turn.
export function watchResume(
  page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">,
  host: Pick<Window, "addEventListener" | "removeEventListener">,
  refresh: () => Promise<unknown>,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let running = false;
  let disposed = false;
  function schedule() {
    if (disposed || page.hidden) return;
    pending = true;
    if (timer !== undefined || running) return;
    timer = setTimeout(async () => {
      timer = undefined;
      if (page.hidden || disposed) return;
      running = true;
      pending = false;
      try {
        await refresh();
      } finally {
        running = false;
        if (pending) schedule();
      }
    }, 200);
  }
  page.addEventListener("visibilitychange", schedule);
  host.addEventListener("online", schedule);
  host.addEventListener("focus", schedule);
  return () => {
    disposed = true;
    clearTimeout(timer);
    page.removeEventListener("visibilitychange", schedule);
    host.removeEventListener("online", schedule);
    host.removeEventListener("focus", schedule);
  };
}
