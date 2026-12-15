import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"]) {
  for (const lang of ["en", "ko"]) {
    for (const width of [360, 720]) {
      test(`context tokens and compaction: ${theme}/${lang}/${width}`, async ({ page }) => {
        await page.goto(`/?stavePreview=context-progress&theme=${theme}&lang=${lang}&width=${width}`);
        await page.evaluate(() => document.fonts.ready);
        const trigger = page.getByRole("button").first();
        await expect(trigger).toHaveAccessibleName(/(?=.*720,000)(?=.*1,000,000)/);
        await expect(trigger.getByText(width < 480 ? "72%" : "720k / 1M", { exact: true })).toBeVisible();
        await expect(trigger.getByText(width < 480 ? "720k / 1M" : "72%", { exact: true })).toBeHidden();
        const label = page.locator('[data-composer-frame] > div').first();
        const initial = await label.innerText();
        expect(initial).toContain("·");
        await expect.poll(() => label.innerText()).not.toBe(initial);
        await expect(trigger).toHaveCSS("white-space", "nowrap");
      });
    }
  }
}
test("unknown compaction start keeps the existing label", async ({ page }) => {
await page.goto("/?stavePreview=context-progress&unknown");
await expect(page.getByText("Compacting conversation context…", { exact: true })).toBeVisible();
});

for (const lang of ["en", "ko"]) {
  test(`idle compaction fits the narrow meter and can be disarmed in ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await page.goto(`/?stavePreview=context-progress&idle=1&width=360&lang=${lang}&theme=${lang === "ko" ? "dark" : "light"}`);
    await page.getByRole("button", { name: /910,000/ }).click();
    const schedule = page.getByRole("button", { name: /85%/ });
    await page.evaluate(() => document.fonts.ready);
    expect(await schedule.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await schedule.click();
    await page.getByRole("button", { name: /Cancel idle|예약 취소/ }).click();
    await expect(schedule).toHaveAttribute("aria-pressed", "false");
  });
}
