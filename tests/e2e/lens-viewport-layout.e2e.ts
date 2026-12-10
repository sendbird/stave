import { expect, test } from "@playwright/test";

for (const locale of ["en", "ko"] as const) {
  for (const [theme, density] of [["light", "regular"], ["dark", "compact"]] as const) {
    test(`Lens viewport tools fit a narrow pane: ${locale}/${theme}/${density}`, async ({ page }) => {
      await page.goto(`/?stavePreview=lens-chrome&lang=${locale}&theme=${theme}`);
      await page.evaluate(async (uiDensity) => {
        document.documentElement.dataset.uiDensity = uiDensity;
        await document.fonts.ready;
      }, density);

      for (const key of ["tiny", "compact-edge-max-counts", "narrow", "wide"]) {
        const toolbar = page.locator(`[data-preview-case="${key}"]`).getByTestId("lens-chrome");
        await expect(toolbar).toBeVisible();
        const geometry = await toolbar.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const controls = [...element.querySelectorAll("button, input")].map((control) => {
            const box = control.getBoundingClientRect();
            return { left: box.left, right: box.right, center: box.top + box.height / 2 };
          });
          const address = element.querySelector("input")!.getBoundingClientRect();
          const viewport = element.querySelector('[data-testid="lens-viewport-width"]')!.getBoundingClientRect();
          return {
            overflow: Math.max(...controls.map(({ left, right }) => Math.max(bounds.left - left, right - bounds.right))),
            navAlignment: Math.abs(controls[0].center - (address.top + address.height / 2)),
            toolAlignment: Math.max(...controls.slice(4).map(({ center }) => Math.abs(center - (viewport.top + viewport.height / 2)))),
            compact: element.hasAttribute("data-compact"),
          };
        });
        const compact = key !== "wide";
        expect(geometry.compact).toBe(compact);
        // Controls sit on the same flex line. Half a CSS pixel allows subpixel rounding.
        expect(geometry.overflow).toBeLessThanOrEqual(0.5);
        expect(geometry.navAlignment).toBeLessThanOrEqual(0.5);
        expect(geometry.toolAlignment).toBeLessThanOrEqual(0.5);
      }

      const narrow = page.locator('[data-preview-case="tiny"]').getByTestId("lens-chrome");
      const trigger = narrow.getByTestId("lens-viewport-width");
      const popover = page.getByRole("dialog", { name: locale === "ko" ? "화면 크기" : "Viewport size" });
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(popover).toBeVisible();
      const width = popover.getByRole("spinbutton", { name: locale === "ko" ? "너비(px)" : "Width (px)" });
      await width.fill("239");
      await width.press("Enter");
      await expect(popover.getByRole("alert")).toBeVisible();
      await width.fill("412");
      await width.press("Enter");
      await expect(popover).toBeHidden();
      await expect(trigger).toHaveAccessibleName(/412 × 844/);
      await expect(trigger).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(width).toHaveValue("412");
      await width.fill("470");
      await page.keyboard.press("Escape");
      await expect(popover).toBeHidden();
      await expect(trigger).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(width).toHaveValue("412");
      await popover.getByRole("button", { name: locale === "ko" ? "맞춤" : "Fit", exact: true }).click();
      await expect(trigger).toHaveAccessibleName(locale === "ko" ? "화면 크기: 맞춤" : "Viewport size: Fit");
    });
  }
}

for (const [locale, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`Lens page search fits and aligns at 240px: ${locale}/${theme}`, async ({ page }) => {
    await page.goto(`/?stavePreview=lens-chrome&lang=${locale}&theme=${theme}&find=tiny`);
    const search = page.getByRole("search", { name: locale === "ko" ? "페이지에서 찾기" : "Find in page" });
    await expect(search).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const geometry = await search.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const boxes = [...element.querySelectorAll("input, button")].map((item) => item.getBoundingClientRect());
      return {
        count: boxes.length,
        overflow: Math.max(...boxes.map(({left, right}) => Math.max(bounds.left - left, right - bounds.right))),
        alignment: Math.max(...boxes.map((box) => Math.abs(box.top + box.height / 2 - (bounds.top + bounds.height / 2)))),
      };
    });
    expect(geometry.count).toBe(4);
    expect(geometry.overflow).toBeLessThanOrEqual(0.5);
    expect(geometry.alignment).toBeLessThanOrEqual(0.5);
  });
}

test("Lens diagnostics tabs keep keyboard focus inside their inspector", async ({ page }) => {
  await page.goto("/?stavePreview=lens-chrome&logDetails");
  const first = page.getByRole("region", { name: "First console entry" });
  const second = page.getByRole("region", { name: "Second console entry" });
  const firstSummary = first.getByRole("tab", { name: "Summary" });
  const secondSummary = second.getByRole("tab", { name: "Summary" });
  const secondStack = second.getByRole("tab", { name: "Stack" });
  await expect(firstSummary).toHaveAttribute("id", /.+/);
  expect(await firstSummary.getAttribute("id")).not.toEqual(await secondSummary.getAttribute("id"));
  await secondSummary.focus();
  await secondSummary.press("ArrowRight");
  await expect(secondStack).toBeFocused();
  await expect(secondStack).toHaveAttribute("aria-selected", "true");
  await expect(firstSummary).toHaveAttribute("aria-selected", "true");
  await expect(second.getByRole("tabpanel")).toHaveAttribute("id", (await secondStack.getAttribute("aria-controls"))!);
  await secondStack.press("Home");
  await expect(secondSummary).toBeFocused();
});
