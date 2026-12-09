import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { restoreLensPage, retryLensRestore } from "@/components/panes/closed-tab-history";
import { readLensRestore, useLensRestoreStore } from "@/components/panes/lens-restore-state";
import { LensPreviewSurface } from "@/components/panes/surfaces/lens/LensPreviewSurface";
import { useAppStore } from "@/store/app.store";

const WS = "ws-restore";
const TAB = "lens-tab-2";
const URL_ = "http://127.0.0.1:4173/settings";
type Gate = { resolve: () => void };
const calls: string[] = [];
let openResult = true;
let navigateResult = true;
let openGate: Promise<void> | null = null;

function lensApi() {
  return {
    openSession: async () => { calls.push("open"); if (openGate) await openGate; return { ok: openResult }; },
    navigate: async ({ url }: { url: string }) => { calls.push(`navigate ${url}`); return { ok: navigateResult }; },
  };
}
const originalApi = (globalThis as { window?: unknown }).window;

beforeEach(() => {
  calls.length = 0; openResult = true; navigateResult = true; openGate = null;
  (globalThis as { window?: unknown }).window = { ...(originalApi as object ?? {}), api: { lens: lensApi() } };
  useLensRestoreStore.setState({ byKey: {} });
  useAppStore.setState({ activeWorkspaceId: WS, lensTabs: [{ id: TAB }] as never });
});
afterEach(async () => {
  (globalThis as { window?: unknown }).window = originalApi;
  applyAppLocale("en"); await i18n.changeLanguage("en");
});

describe("restoring a reopened Lens tab's page", () => {
  test("a restored page leaves no failure behind", async () => {
    expect(await restoreLensPage({ workspaceId: WS, lensSessionId: TAB, url: URL_ })).toBe("restored");
    expect(calls).toEqual(["open", `navigate ${URL_}`]);
    expect(readLensRestore(WS, TAB)).toBeUndefined();
  });

  test("a session that could not open and an address that did not load are told apart; only the second retries", async () => {
    openResult = false;
    expect(await restoreLensPage({ workspaceId: WS, lensSessionId: TAB, url: URL_ })).toBe("session");
    expect(readLensRestore(WS, TAB)).toMatchObject({ status: "failed", failure: "session" });
    expect(await retryLensRestore(WS, TAB)).toBe(false);
    expect(calls).toEqual(["open"]);

    openResult = true; navigateResult = false; calls.length = 0;
    expect(await restoreLensPage({ workspaceId: WS, lensSessionId: TAB, url: URL_ })).toBe("navigation");
    expect(readLensRestore(WS, TAB)).toMatchObject({ status: "failed", failure: "navigation", url: URL_ });
    navigateResult = true;
    // The retry navigates the same session to the original address; it opens no session or tab.
    expect(await retryLensRestore(WS, TAB)).toBe(true);
    expect(calls).toEqual(["open", `navigate ${URL_}`, `navigate ${URL_}`]);
    expect(readLensRestore(WS, TAB)).toBeUndefined();
  });

  test("an answer after the user closed the tab neither navigates nor brings it back", async () => {
    let gate!: Gate;
    openGate = new Promise<void>((resolve) => { gate = { resolve }; });
    const pending = restoreLensPage({ workspaceId: WS, lensSessionId: TAB, url: URL_ });
    useAppStore.setState({ lensTabs: [] as never });
    gate.resolve();
    expect(await pending).toBe("closed");
    expect(calls).toEqual(["open"]);
    expect(useAppStore.getState().lensTabs).toEqual([]);
    expect(readLensRestore(WS, TAB)).toBeUndefined();
  });

  test("a retry for a closed tab does nothing", async () => {
    navigateResult = false;
    await restoreLensPage({ workspaceId: WS, lensSessionId: TAB, url: URL_ });
    useAppStore.setState({ lensTabs: [] as never });
    calls.length = 0;
    expect(await retryLensRestore(WS, TAB)).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("the reopened tab's failure notice", () => {
  const render = (restoreFailure: Parameters<typeof LensPreviewSurface>[0]["restoreFailure"]) => renderToStaticMarkup(createElement(LensPreviewSurface, {
    placeholderRef: () => {}, chromeLayer: null, hasLensApi: true, isLoading: false, lastLoadError: null, isBlank: true, onEnterAddress: () => {}, restoreFailure }));

  test("a page that did not load offers the original address again; a session that did not open does not", async () => {
    const navigation = render({ failure: "navigation", url: URL_, onRetry: () => {} });
    expect(navigation).toContain('data-lens-restore-failure="navigation"');
    expect(navigation).toContain("Try the original address again");
    expect(navigation).toContain(URL_);
    // In place of the start screen, not under it.
    expect(navigation).not.toContain("See the page. Bring the evidence.");
    const session = render({ failure: "session", url: URL_ });
    expect(session).toContain('data-lens-restore-failure="session"');
    expect(session).not.toContain("data-lens-restore-retry");
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    expect(render({ failure: "navigation", url: URL_, onRetry: () => {} })).toContain("원래 주소로 다시 시도");
  });
});
