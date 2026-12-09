import { expect, test } from "@playwright/test";

test("default preview work is running and awaiting progress information", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars");
  const card = page.locator('[data-tars-card="preview-responsibility"]');
  await expect(card.locator("[data-tars-card-state]")).toHaveText("Working");
  await expect(card.locator("[data-tars-live-line]")).toHaveText("No progress information yet");
  await expect(card).not.toContainText("The work has not started yet");
});
