import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Playwright's ESM loader rejects JSON imports without an import attribute, so read the catalogs directly.
const readShellCatalog = (lang: "en" | "ko") =>
  JSON.parse(readFileSync(new URL(`../../src/locales/${lang}/shell.json`, import.meta.url), "utf8")) as { tars: Record<string, string> };
const en = readShellCatalog("en");
const ko = readShellCatalog("ko");

for (const [lang, { tars: labels }] of [["en", en], ["ko", ko]] as const) {
  for (const theme of ["light", "dark"]) {
    test(`Tars header stays on one line at 820px (${lang}, ${theme})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 820, height: 900 });
      await page.goto(`/?stavePreview=tars&tray=true&queue=true&lang=${lang}&theme=${theme}`);
      const header = page.getByTestId("tars-view").locator("header").first();
      const trigger = header.getByRole("button", { name: labels.moreActions, exact: true });
      await expect(header.locator("[data-tars-tray-indicator]")).toHaveAttribute("data-tars-tray-indicator", "ready");
      await expect(header.locator("[data-tars-tray-indicator]")).toContainText(" · ");
      await page.evaluate(() => document.fonts.ready);
      const geometry = await header.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const title = element.querySelector("h1")!.getBoundingClientRect();
        const buttons = Array.from(element.querySelectorAll("button"), (node) => {
          const { top, bottom, left, right } = node.getBoundingClientRect();
          return { top, bottom, left, right };
        });
        return { left: box.left, right: box.right, titleCenter: (title.top + title.bottom) / 2, buttons };
      });
      await expect(header.getByRole("button")).toHaveCount(5);
      for (const button of geometry.buttons) {
        // A fractional pixel can be rounded differently by the flex row and font line box.
        expect(Math.abs((button.top + button.bottom) / 2 - geometry.titleCenter)).toBeLessThanOrEqual(1);
        expect(button.left).toBeGreaterThanOrEqual(geometry.left);
        expect(button.right).toBeLessThanOrEqual(geometry.right);
      }
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      await page.screenshot({ path: testInfo.outputPath("header.png") });

      await trigger.focus();
      await page.keyboard.press("Enter");
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem")).toHaveText([labels.guide.help, labels.knows.open, labels.usage.open, labels.clear.conversation.button]);
      await expect(menu.getByRole("menuitem").first()).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath("menu.png") });
      for (let index = 0; index < 3; index++) await page.keyboard.press("ArrowDown");
      await expect(menu.getByRole("menuitem", { name: labels.clear.conversation.button })).toBeFocused();
      await page.keyboard.press("Enter");
      const confirmation = page.getByRole("dialog", { name: labels.clear.conversation.title });
      await expect(confirmation).toBeVisible();
      await expect(confirmation.getByRole("button", { name: labels.clear.conversation.confirm })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(confirmation).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  }
}
