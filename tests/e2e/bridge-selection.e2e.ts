import { expect, test } from "@playwright/test";
import { openBridge, seedBridgeScale } from "./bridge-scale.fixture";

for (const [language, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`Bridge uses one conversation at every width (${language}, ${theme})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 4 });
    const { bridge, rows, selected, detail } = await openBridge(page, 8);
    await page.evaluate(async ({ language, theme }) => {
      const { i18n } = await import(performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/i18n/index.ts")?.name ?? "/src/i18n/index.ts");
      const { useAppStore } = await import(performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")?.name ?? "/src/store/app.store.ts");
      await i18n.changeLanguage(language);
      useAppStore.getState().updateSettings({ patch: { themeMode: theme, uiDensity: language === "ko" ? "compact" : "regular" } });
      await document.fonts.ready;
    }, { language, theme });
    await expect(bridge.locator('[data-bridge-filter="all"]')).toHaveText(language === "ko" ? "전체 보기 8" : "All conversations 8");
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
    await expect(rows).toHaveCount(8);
    await expect(selected).toHaveCount(1);
    await expect(bridge.getByRole("checkbox")).toHaveCount(0);
    await expect(bridge.getByRole("radiogroup")).toHaveCount(0);
    const chosen = rows.filter({ hasText: "Scale task 0003" });
    await chosen.click();
    await expect(selected).toContainText("Scale task 0003");
    await expect(detail.getByRole("heading", { name: "Scale task 0003" })).toBeVisible();
    await page.mouse.move(0, 0);
    const indicator = chosen.locator('[class*="bridge.status"] svg');
    await expect(indicator).toBeVisible();
    await expect(rows.first().locator('[class*="bridge.status"] svg')).toBeHidden();
    await expect.poll(() => chosen.evaluate((node) => getComputedStyle(node).backgroundColor))
      .not.toBe(await rows.first().evaluate((node) => getComputedStyle(node).backgroundColor));
    await expect(chosen).toHaveCSS("box-shadow", "none");
    const rects = await chosen.evaluate((node) => {
      const title = node.querySelector('[class*="bridge.title"]')!;
      const marker = node.firstElementChild!;
      const center = (el: Element) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
      const labels = Array.from(node.querySelectorAll("span")).filter((el) => el.textContent);
      const minimum = Math.min(...labels.map((el) => parseFloat(getComputedStyle(el).fontSize)));
      return { minimum, titleSize: parseFloat(getComputedStyle(title).fontSize), delta: Math.abs(center(title) - center(marker)), overflow: node.scrollWidth - node.clientWidth };
    });
    expect(rects.minimum).toBeGreaterThanOrEqual(14);
    expect(rects.titleSize).toBeGreaterThanOrEqual(16);
    expect(rects.delta).toBeLessThanOrEqual(1);
    expect(rects.overflow).toBeLessThanOrEqual(1);
    await bridge.screenshot({ path: testInfo.outputPath("wide.png") });
    await page.setViewportSize({ width: 780, height: 820 });
    await expect(rows.first()).toBeHidden();
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: language === "ko" ? "목록으로" : "Back to list" }).click();
    await expect(chosen).toBeVisible();
    await expect(chosen).toBeFocused();
    await expect(detail).toBeHidden();
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    await chosen.press("ArrowDown");
    await expect(chosen).toHaveAttribute("aria-pressed", "false");
    await expect(selected).toBeFocused();
    await expect(detail).toBeHidden();
    await selected.press("Enter");
    await expect(detail).toBeVisible();
    expect(await detail.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await bridge.screenshot({ path: testInfo.outputPath("narrow.png") });
  });
}

test("a task round trip restores the selected conversation, filter, query and unsent reply", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 4 });
  await page.evaluate(async () => {
    const { useAppStore } = await import(performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")?.name ?? "/src/store/app.store.ts");
    useAppStore.setState({ activeTurnIdsByTask: { "scale-0000": "working-0", "scale-0001": "working-1" } });
  });
  const { bridge, search, rows, detail, selected } = await openBridge(page, 8);
  const progress = bridge.locator('[data-bridge-filter="progress"]');
  await progress.click();
  await expect(rows).toHaveCount(2);
  await search.fill("0001");
  await rows.first().click();
  const reply = detail.getByRole("textbox", { name: "Quick reply" });
  await reply.fill("Hold publication until the checks finish.");
  await detail.getByRole("button", { name: "Open task", exact: true }).first().click();
  await expect(bridge).toHaveCount(0);
  await openBridge(page, 8);
  await expect(progress).toHaveAttribute("aria-pressed", "true");
  await expect(search).toHaveValue("0001");
  await expect(selected).toContainText("Scale task 0001");
  await expect(reply).toHaveValue("Hold publication until the checks finish.");
  await search.fill("0000");
  await expect(selected).toContainText("Scale task 0000");
  await expect(reply).toHaveValue("");
});
