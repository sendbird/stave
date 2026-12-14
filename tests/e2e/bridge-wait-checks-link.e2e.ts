import { expect, test, type Page } from "@playwright/test";

// The preview entry loads the actual renderer modules on a cold dev server.
test.setTimeout(90_000);

const SHOTS = process.env.STAVE_E2E_SHOTS_DIR;
const HOST = "https://" + "github.com";

/** The agent run preview's Bridge cards, with external opens recorded instead of sent. */
async function open(page: Page, options: { lang: "en" | "ko"; theme: "light" | "dark" }) {
  await page.addInitScript(() => {
    const opened: string[] = [];
    (window as unknown as { __opened: string[] }).__opened = opened;
    window.open = ((url?: string | URL) => {
      opened.push(String(url));
      return null;
    }) as typeof window.open;
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/?stavePreview=agent-run&only=agent-run&lang=${options.lang}&theme=${options.theme}`);
  await expect(page.locator('[data-preview-case="Agent run bridge"]')).toBeVisible();
}

const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);

for (const options of [
  { lang: "en", theme: "light" },
  { lang: "en", theme: "dark" },
  { lang: "ko", theme: "light" },
  { lang: "ko", theme: "dark" },
] as const) {
  test(`a checks wait the host read opens its own repository's Checks page (${options.lang} ${options.theme})`, async ({ page }) => {
    await open(page, options);
    const bridge = page.locator('[data-preview-case="Agent run bridge"]');
    const app = bridge.locator('[data-bridge-wait-checks="github.com/acme/app"]');
    const web = bridge.locator('[data-bridge-wait-checks="github.com/acme/web"]');
    const name = options.lang === "en" ? "Open PR #612 checks in browser" : "브라우저에서 PR #612 검사 열기";
    await expect(app).toHaveText(name);
    await expect(web).toHaveText(name);
    // The number-only wait the host has not read offers none.
    await expect(bridge.locator("[data-bridge-wait-checks]")).toHaveCount(2);
    await expect(app).toHaveAttribute("href", `${HOST}/acme/app/pull/612/checks`);
    await expect(web).toHaveAttribute("href", `${HOST}/acme/web/pull/612/checks`);

    await app.click();
    await web.click();
    expect(await opened(page)).toEqual([`${HOST}/acme/app/pull/612/checks`, `${HOST}/acme/web/pull/612/checks`]);
    await page.evaluate(async () => { await document.fonts.ready; });
    if (SHOTS) {
      await bridge.screenshot({ path: `${SHOTS}/bridge-wait-checks-${options.lang}-${options.theme}.png` });
    }
  });
}

test("a wait that changed or ended since it was shown never opens the page shown", async ({ page }) => {
  await open(page, { lang: "en", theme: "light" });
  const bridge = page.locator('[data-preview-case="Agent run bridge"]');
  const app = bridge.locator('[data-bridge-wait-checks="github.com/acme/app"]');
  await expect(app).toBeVisible();
  // Replace the stored run behind the shown link without letting the card
  // re-render first, as a host update racing the click would.
  const clickedWithStaleLink = async (mutate: string) => page.evaluate(async (kind) => {
    const { useBridgeAgentRunsStore } = await import("/src/store/bridge-agent-runs-store.ts");
    const link = document.querySelector<HTMLAnchorElement>('[data-bridge-wait-checks="github.com/acme/app"]')!;
    const state = useBridgeAgentRunsStore.getState();
    const detail = state.details["bridge-agent-checks-app"]!;
    const wait = detail.agentRun.eventWait!;
    const next = kind === "replaced"
      ? { ...detail, agentRun: { ...detail.agentRun, eventWait: { ...wait, id: "wait-replaced" } } }
      : kind === "other-pr"
        ? { ...detail, agentRun: { ...detail.agentRun, eventWait: { ...wait, target: "613", watch: { ...wait.watch!, pullRequest: { ...wait.watch!.pullRequest!, number: 613, url: wait.watch!.pullRequest!.url.replace(/612$/, "613") } } } } }
        : { ...detail, agentRun: { ...detail.agentRun, eventWait: { ...wait, status: "expired" as const } } };
    // Mutate the store object in place so React has not re-rendered when the click lands.
    state.details["bridge-agent-checks-app"] = next;
    link.click();
    useBridgeAgentRunsStore.setState({ details: { ...state.details, "bridge-agent-checks-app": detail } });
  }, mutate);
  await clickedWithStaleLink("replaced");
  await clickedWithStaleLink("other-pr");
  await clickedWithStaleLink("ended");
  expect(await opened(page)).toEqual([]);
  // Restored, the same link opens again.
  await app.click();
  expect(await opened(page)).toEqual([`${HOST}/acme/app/pull/612/checks`]);
});
