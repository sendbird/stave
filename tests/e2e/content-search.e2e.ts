import { expect, test } from "@playwright/test";

for (const [locale, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`palette message results support keyboard opening and highlighted text in ${locale}/${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?stavePreview=command-palette&lang=${locale}&theme=${theme}`, { waitUntil: "domcontentloaded" });
    const input = page.getByRole("combobox");
    await input.fill("export retry");
    const result = page.locator("[data-content-search-result]");
    await expect(result).toHaveCount(1);
    await expect(result.locator("mark").first()).toBeVisible();
    await expect(result).toContainText(locale === "en" ? "Archived" : "보관됨");
    await expect(result).toContainText(locale === "en" ? "Delegated" : "위임된 작업");
    await page.evaluate(() => document.fonts.ready);
    const geometry = await result.evaluate((node) => {
      const snippet = node.querySelector<HTMLElement>("[data-content-search-snippet]")!;
      const details = snippet.parentElement!;
      const row = node.getBoundingClientRect();
      const mark = snippet.querySelector("mark")!.getBoundingClientRect();
      return { gap: getComputedStyle(details).gap, padding: getComputedStyle(node).paddingBlockStart,
        overflow: node.scrollWidth > node.clientWidth, contained: mark.left >= row.left && mark.right <= row.right };
    });
    expect(geometry.gap).toBe("4px");
    expect(geometry.padding).toBe("8px");
    expect(geometry.overflow).toBe(false);
    expect(geometry.contained).toBe(true);
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { __stavePalettePreview: { settings: () => unknown } }).__stavePalettePreview.settings(),
    )).toEqual({ customThemeId: null, themeMode: theme, language: locale });
    await expect(page.locator("html")).toHaveAttribute("lang", locale === "en" ? "en-US" : "ko-KR");
    if (theme === "dark") await expect(page.locator("html")).toHaveClass(/dark/);
    else await expect(page.locator("html")).not.toHaveClass(/dark/);
    await page.screenshot({ path: test.info().outputPath(`palette-${locale}-${theme}.png`) });
    await page.setViewportSize({ width: 480, height: 800 });
    await page.evaluate(() => document.fonts.ready);
    expect(await result.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await input.press("Enter");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __stavePalettePreview: { openedMessages: string[] } }).__stavePalettePreview.openedMessages)).toEqual(["m-export-retry"]);
  });

  test(`Bridge finds conversations by title and branch without matching message bodies in ${locale}/${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/tests/e2e/fixtures/content-search.html?lang=${locale}&theme=${theme}`, { waitUntil: "domcontentloaded" });
    const bridge = page.locator("[data-bridge]");
    const query = bridge.getByRole("textbox").first();
    const rows = bridge.locator("[data-bridge-row]");
    await expect(rows).toHaveCount(1);
    await query.fill("review tests");
    await expect(rows).toHaveText(/Review tests/);
    await query.fill(locale === "en" ? "export retry" : "내보내기");
    await expect(rows).toHaveCount(0);
    await expect(page.locator("[data-content-search-result]")).toHaveCount(0);
    await query.fill("main");
    await expect(rows).toHaveText(/Review tests/);
    await query.fill("other-branch");
    await expect(rows).toHaveCount(0);
    await query.clear();
    await expect(rows).toHaveCount(1);
  });
}

test("new palette queries invalidate old message results", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&searchDelay=500", { waitUntil: "domcontentloaded" });
  const input = page.getByRole("combobox");
  await input.fill("export");
  await input.fill("not-found");
  await expect(page.locator("[data-content-search-result]")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "No matching messages." })).toBeVisible();
});

test("repository and time filters fit the narrow palette without clipping the query", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&lang=en&theme=light");
  await page.getByTestId("task-scope-all").click();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [480, 1250]) {
    await page.setViewportSize({width,height:800});
    const control = page.getByText("7 days",{exact:true});
    await control.click();
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThan(0);
    expect(box!.x+box!.width).toBeLessThan(width);
    await page.getByText("Any time",{exact:true}).click();
  }
});
