import { describe, expect, test } from "bun:test";
import type { LensDownloadEntry } from "../src/lib/lens/lens.types";
import {
  assertLensAutomationAllowed,
  attributeLensDownload,
  bindLensAutomation,
  forgetLensAutomation,
  getLensAutomation,
  LENS_AUTO_PAUSE_WINDOW_MS,
  noteLensDirectInput,
  pauseLensAutomation,
  runLensAutomation,
} from "../electron/main/browser/browser-automation-control";

const target = () => ({ workspaceId: crypto.randomUUID(), lensSessionId: "preview" });
describe("Lens direct interaction", () => {
  test("takeover rejects pending commands even after access is resumed", async () => {
    const session = target();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    let clicks = 0;
    const action = runLensAutomation("click", async () => {
      bindLensAutomation(session);
      await wait;
      assertLensAutomationAllowed();
      clicks++;
    });
    expect(getLensAutomation(session).running).toBe(1);
    pauseLensAutomation(session, true);
    pauseLensAutomation(session, false);
    release();
    await expect(action).rejects.toThrow("paused");
    expect(clicks).toBe(0);
    expect(getLensAutomation(session).running).toBe(0);
  });
  test("paused calls do not decrement another in-flight lease", async () => {
    const session = target();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const pending = runLensAutomation("read", async () => { bindLensAutomation(session); await wait; });
    pauseLensAutomation(session, true);
    await expect(runLensAutomation("click", async () => bindLensAutomation(session))).rejects.toThrow("paused");
    expect(getLensAutomation(session).running).toBe(1);
    // User-owned IPC does not inherit the agent lease.
    expect(() => assertLensAutomationAllowed()).not.toThrow();
    const other = { ...session, lensSessionId: "other" };
    await runLensAutomation("click", async () => bindLensAutomation(other));
    release();
    await expect(pending).rejects.toThrow("paused");
  });
  test("preview failure cannot turn a completed action into a failure", async () => {
    const session = target();
    const result = await runLensAutomation("click", async () => { bindLensAutomation(session); return 42; }, async () => { throw new Error("capture failed"); });
    expect(result).toBe(42);
    expect(getLensAutomation(session).running).toBe(0);
  });
  test("forgetting a closed session clears its pause and leaves other sessions alone", () => {
    const session = target();
    const other = { ...session, lensSessionId: "other" };
    pauseLensAutomation(session, true);
    pauseLensAutomation(other, true);
    forgetLensAutomation(session);
    expect(getLensAutomation(session).paused).toBe(false);
    expect(getLensAutomation(other).paused).toBe(true);
  });
  test("state only exposes the public identity and discards previews on takeover", async () => {
    const session = { ...target(), secret: "must not enter IPC" };
    await runLensAutomation("click", async () => bindLensAutomation(session), async () => ({ dataUrl: "data:image/jpeg;base64,test", redactions: 2 }));
    expect(getLensAutomation(session)).not.toHaveProperty("secret");
    expect(getLensAutomation(session)).toMatchObject({ preview: expect.any(String), redactions: 2 });
    pauseLensAutomation(session, true);
    expect(getLensAutomation(session).preview).toBeUndefined();
  });
});

describe("Lens direct input takes control back", () => {
  test("pauses only while an agent drives the page or drove it recently", async () => {
    const session = target();
    // No agent has used the session: browsing it never pauses anything.
    expect(noteLensDirectInput(session)).toBe(false);
    // Reads do not arm the pause: the user may browse a page the agent only looked at.
    await runLensAutomation("stave_lens_get_text", async () => bindLensAutomation(session));
    expect(noteLensDirectInput(session)).toBe(false);
    await runLensAutomation("stave_lens_navigate", async () => bindLensAutomation(session));
    const acted = Date.now();
    expect(noteLensDirectInput(session, acted + LENS_AUTO_PAUSE_WINDOW_MS + 1)).toBe(false);
    expect(getLensAutomation(session).paused).toBe(false);
    expect(noteLensDirectInput(session, acted + 1_000)).toBe(true);
    expect(getLensAutomation(session)).toMatchObject({ paused: true, pausedBy: "page-input" });
    // Already paused: further input changes nothing; the Pause button reports its own reason.
    expect(noteLensDirectInput(session)).toBe(false);
    pauseLensAutomation(session, false);
    expect(getLensAutomation(session).pausedBy).toBeUndefined();
    pauseLensAutomation(session, true);
    expect(getLensAutomation(session).pausedBy).toBe("user");
  });

  test("input while an agent click prepares or waits stops page actions", async () => {
    const session = target();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const click = runLensAutomation("stave_lens_click", async () => {
      bindLensAutomation(session);
      await wait;
      assertLensAutomationAllowed();
    });
    // Only the CDP delivery itself is the agent's (browser-synthetic-input);
    // a real click while the tool resolves its target or waits is the user's.
    expect(noteLensDirectInput(session)).toBe(true);
    release();
    await expect(click).rejects.toThrow("took over");
    pauseLensAutomation(session, false);
  });

  test("input during an agent action stops later page actions", async () => {
    const session = target();
    await runLensAutomation("stave_lens_click", async () => bindLensAutomation(session));
    const navigate = runLensAutomation("stave_lens_navigate", async () => {
      bindLensAutomation(session);
      expect(noteLensDirectInput(session)).toBe(true);
      assertLensAutomationAllowed();
    });
    await expect(navigate).rejects.toThrow("took over");
    expect(getLensAutomation(session).running).toBe(0);
    await expect(runLensAutomation("stave_lens_type", async () => bindLensAutomation(session))).rejects.toThrow("took over");
    // A site tool runs page JavaScript, so it stops with the other page actions.
    await expect(runLensAutomation("stave_lens_call_site_tool", async () => bindLensAutomation(session))).rejects.toThrow("took over");
    expect(await runLensAutomation("stave_lens_list_site_tools", async () => { bindLensAutomation(session); return 1; })).toBe(1);
  });

  test("a site tool call arms the takeover pause like other page actions", async () => {
    const session = target();
    await runLensAutomation("stave_lens_call_site_tool", async () => bindLensAutomation(session));
    expect(noteLensDirectInput(session)).toBe(true);
  });

  test("reads and captures keep working after the user takes over, but not after the Pause button", async () => {
    const session = target();
    await runLensAutomation("stave_lens_click", async () => bindLensAutomation(session));
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    // A capture already in flight when the user clicks still finishes.
    const read = runLensAutomation("stave_lens_screenshot", async () => {
      bindLensAutomation(session);
      await wait;
      return "pixels";
    }, async () => ({ dataUrl: "data:image/jpeg;base64,test", redactions: 0 }));
    expect(noteLensDirectInput(session)).toBe(true);
    release();
    expect(await read).toBe("pixels");
    expect(await runLensAutomation("stave_lens_list_downloads", async () => { bindLensAutomation(session); return 1; })).toBe(1);
    // A paused session shows no agent preview, even from an allowed capture.
    expect(getLensAutomation(session).preview).toBeUndefined();
    pauseLensAutomation(session, false);
    pauseLensAutomation(session, true);
    await expect(runLensAutomation("stave_lens_get_text", async () => bindLensAutomation(session))).rejects.toThrow("paused");
  });
});

test("attributes a download only to its active session or a recent page action", async () => {
  const session = target();
  const other = target();
  await runLensAutomation("click", async () => {
    bindLensAutomation(session);
    expect(attributeLensDownload(session, performance.now() + 60_000)).toBeDefined();
    expect(attributeLensDownload(other)).toBeUndefined();
  }, undefined, { actsOnPage: true });
  const now = performance.now();
  expect(attributeLensDownload(session, now + 4_900)).toBeDefined();
  expect(attributeLensDownload(session, now + 5_001)).toBeUndefined();

  await runLensAutomation("list", async () => bindLensAutomation(session));
  expect(attributeLensDownload(session, now + 5_001)).toBeUndefined();
  forgetLensAutomation(session);
});

test("a download from the agent's last action stays the agent's after the user takes over", async () => {
  const session = target();
  await runLensAutomation("stave_lens_click", async () => bindLensAutomation(session), undefined, { actsOnPage: true });
  const acted = performance.now();
  expect(noteLensDirectInput(session)).toBe(true);
  expect(attributeLensDownload(session, acted + 1_000)).toBeDefined();
  pauseLensAutomation(session, true);
  expect(attributeLensDownload(session, acted + 1_000)).toBeDefined();
  expect(attributeLensDownload(session, acted + 5_001)).toBeUndefined();
  forgetLensAutomation(session);
});

test("an action that finishes after a takeover still attributes its late download", async () => {
  const session = target();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const click = runLensAutomation("stave_lens_click", async () => { bindLensAutomation(session); await wait; }, undefined, { actsOnPage: true });
  expect(noteLensDirectInput(session)).toBe(true);
  release();
  await click.catch(() => undefined);
  expect(attributeLensDownload(session, performance.now() + 1_000)).toBeDefined();
  forgetLensAutomation(session);
});

test("an in-flight action reports denial after the user responds", async () => {
  const session = target();
  let settle!: (entry: LensDownloadEntry) => void;
  const approval = new Promise<LensDownloadEntry>((resolve) => { settle = resolve; });
  const denied: LensDownloadEntry = {
    id: "download", url: "https://example.test/report.txt", filename: "report.txt",
    savePath: "", state: "denied", startedAt: new Date().toISOString(),
  };
  const action = runLensAutomation<{ ok: boolean; downloads?: LensDownloadEntry[] }>(
    "click",
    async () => {
      bindLensAutomation(session);
      attributeLensDownload(session)!.track(approval);
      return { ok: true };
    },
    undefined,
    { actsOnPage: true, reportDenied: (result, downloads) => ({ ...result, downloads }) },
  );
  await Promise.resolve();
  expect(getLensAutomation(session).running).toBe(1);
  settle(denied);
  await expect(action).resolves.toEqual({ ok: true, downloads: [denied] });
  expect(getLensAutomation(session).running).toBe(0);
});
