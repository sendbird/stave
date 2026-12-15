// Display-only updates. Never suspend provider events or persistence on hide.
export function startVisibleInterval(
  update: () => void,
  delayMs: number,
  page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener"> = document,
) {
  let timer: ReturnType<typeof setInterval> | undefined;
  function stop() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }
  function sync() {
    if (page.hidden) {
      stop();
    } else if (timer === undefined) {
      timer = setInterval(update, delayMs);
      update();
    }
  }
  page.addEventListener("visibilitychange", sync);
  sync();
  return () => {
    page.removeEventListener("visibilitychange", sync);
    stop();
  };
}
