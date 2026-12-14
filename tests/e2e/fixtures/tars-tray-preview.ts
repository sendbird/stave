import { expect, type Browser, type Page } from "@playwright/test";

export const POPOVER_BELOW = 1088;

/**
 * The gallery's code blocks load the syntax highlighter's themes in a worker
 * after the first paint. On a cold dev server those are new dependencies, so
 * Vite optimizes them and reloads every open page once, possibly mid-test.
 * Each worker loads the gallery once first and waits for that to pass.
 */
export async function warmTrayGallery(browser: Browser) {
  const page = await browser.newPage();
  try {
    const themes = page.waitForResponse((response) => /github-(light|dark)/.test(response.url()), { timeout: 30_000 }).catch(() => null);
    await page.goto("/?stavePreview=tars&gallery=true");
    await themes;
    await page.waitForEvent("load", { timeout: 5_000 }).catch(() => null);
    await page.waitForLoadState("networkidle");
  } finally {
    await page.close();
  }
}

export async function tokenPx(page: Page, token: string) {
  return page.evaluate(async (token) => {
    const { vars } = await import("/src/components/aui/tokens/tokens.stylex.ts");
    const probe = document.createElement("div");
    probe.style.rowGap = (vars as Record<string, string>)[token]!;
    document.body.append(probe);
    const value = Number.parseFloat(getComputedStyle(probe).rowGap);
    probe.remove();
    return value;
  }, token);
}

/**
 * `tray=true` brings a decision row and a long branch beside a running tag;
 * `outputs=true` a blocked card whose well lists the block, and reviewed work.
 * Neither seeds code blocks, so a cold dev server does not reload mid-test.
 */
export async function openTray(page: Page, { fixture, lang, theme, width }: { fixture: "tray" | "outputs"; lang: string; theme: string; width: number }) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/?stavePreview=tars&${fixture}=true&lang=${lang}&theme=${theme}`);
  const view = page.getByTestId("tars-view");
  await expect(view.locator("[data-tars-tray-indicator]")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].filter((font) => font.status === "error").map((font) => font.family))).toEqual([]);
  if (width < POPOVER_BELOW) await view.locator("[data-tars-tray-indicator]").click();
  await expect(page.locator(`[data-tars-card="${fixture === "tray" ? "release" : "search"}"]`)).toBeVisible();
  // The popover scales in; measure once it has settled.
  await page.waitForFunction(() => {
    const popup = document.querySelector("[data-tars-tray]")?.closest(".atelier-motion-dropdown");
    return !popup || popup.getAnimations().every((animation) => animation.playState !== "running");
  });
  return view;
}

export async function openGallery(page: Page, { lang, theme, width }: { lang: string; theme: string; width: number }) {
  await page.setViewportSize({ width, height: 900 });
  // The gallery seeds code blocks, so a cold dev server may optimize a new dependency and reload the page once while
  // it settles (`openTray`'s fixtures avoid them for that reason); after that reload the page stays put.
  for (let attempt = 0; ; attempt += 1) {
    try { return await settleGallery(page, { lang, theme, width }); }
    catch (error) { if (attempt > 0 || !String(error).includes("Execution context was destroyed")) throw error; }
  }
}

async function settleGallery(page: Page, { lang, theme, width }: { lang: string; theme: string; width: number }) {
  await page.goto(`/?stavePreview=tars&gallery=true&lang=${lang}&theme=${theme}`);
  await page.waitForLoadState("networkidle");
  const view = page.getByTestId("tars-view");
  // A cold dev server takes longer to serve the gallery, as in the message-chrome suite.
  await expect(view.locator("[data-tars-tray-indicator]")).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  // The composer takes focus once the view settles, which would close a popover opened before it.
  await expect(view.locator("[data-tars-composer]").getByRole("textbox")).toBeFocused({ timeout: 20_000 });
  if (width < POPOVER_BELOW) await view.locator("[data-tars-tray-indicator]").click();
  await expect(page.locator("[data-tars-tray]")).toBeVisible();
  // The popover scales in; measure and click once it has settled.
  await page.waitForFunction(() => {
    const popup = document.querySelector("[data-tars-tray]")?.closest(".atelier-motion-dropdown");
    return !popup || popup.getAnimations().every((animation) => animation.playState !== "running");
  });
  return view;
}
