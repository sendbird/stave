import { expect, spyOn, test } from "bun:test";
import { startVisibleInterval } from "@/lib/performance/visible-interval";

test("display timers sleep while hidden, catch up once on return and detach on close", () => {
  const page = Object.assign(new EventTarget(), { hidden: true });
  const show = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  const start = spyOn(globalThis, "setInterval");
  const clear = spyOn(globalThis, "clearInterval");
  let updates = 0;
  const dispose = startVisibleInterval(() => updates++, 3000, page);
  try {
    expect(start).not.toHaveBeenCalled();
    show(false);
    show(false);
    expect(start).toHaveBeenCalledTimes(1);
    expect(updates).toBe(1);
    show(true);
    expect(clear).toHaveBeenCalledWith(start.mock.results[0]!.value);
    show(false);
    expect(updates).toBe(2);
    dispose();
    expect(clear).toHaveBeenCalledTimes(2);
    show(true);
    show(false);
    expect(updates).toBe(2);
  } finally {
    dispose();
    start.mockRestore();
    clear.mockRestore();
  }
});
