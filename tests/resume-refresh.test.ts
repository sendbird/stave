import { expect, test, jest } from "bun:test";
import { watchResume } from "../src/store/resume-refresh";

test("resume batches wake signals and repeats once after an in-flight check", async () => {
  jest.useFakeTimers();
  const page = Object.assign(new EventTarget(), { hidden: true });
  const host = new EventTarget();
  let count = 0;
  let finish!: () => void;
  const stop = watchResume(page, host, () => new Promise<void>(resolve => { count++; finish = resolve; }));
  try {
    host.dispatchEvent(new Event("online"));
    jest.advanceTimersByTime(300);
    expect(count).toBe(0);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    host.dispatchEvent(new Event("focus"));
    jest.advanceTimersByTime(300);
    expect(count).toBe(1);
    host.dispatchEvent(new Event("online"));
    host.dispatchEvent(new Event("focus"));
    jest.advanceTimersByTime(300);
    expect(count).toBe(1);
    finish();
    await Promise.resolve();
    jest.advanceTimersByTime(300);
    expect(count).toBe(2);
    finish();
    stop();
    host.dispatchEvent(new Event("focus"));
    jest.advanceTimersByTime(300);
    expect(count).toBe(2);
  } finally { stop(); jest.useRealTimers(); }
});
