import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"]) {
  test(`plain fences and composer reader geometry (${theme})`, async ({ page }) => {
    for (const width of [360, 1000]) {
      await page.setViewportSize({ width, height: 800 });
      for (const variant of ["", "&panel", "&minimal"]) {
        const size = variant === "&panel" && width === 1000 ? 12 : 20;
        await page.goto(`/?stavePreview=reader-sizing&size=${size}&theme=${theme}${variant}`);
        if (variant === "&panel") {
          await expect(page.getByText("Reader text 한국어", { exact: true })).toHaveCSS("font-size", `${size}px`);
          await expect(page.locator("pre")).toHaveCSS("font-size", "18px");
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
          continue;
        }
        const editor = page.locator('[contenteditable="true"]');
        await expect(editor).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const fontSize = variant === "&minimal" ? 18.75 : 20;
        await expect(editor).toHaveCSS("font-size", `${fontSize}px`);
        await expect(editor).toHaveCSS("line-height", `${fontSize * 1.55}px`);
        const geometry = await editor.evaluate((element) => {
          const style = getComputedStyle(element);
          return { height: element.getBoundingClientRect().height, min: parseFloat(style.minBlockSize), line: parseFloat(style.lineHeight) };
        });
        expect(Math.abs(geometry.min - geometry.line * 2)).toBeLessThan(0.1);
        expect(geometry.height).toBeGreaterThanOrEqual(geometry.min - 0.1);
        if (variant === "&minimal") {
          const glyph = page.getByText(">", { exact: true });
          await expect(glyph).toHaveCSS("font-size", `${fontSize}px`);
          await expect(glyph).toHaveCSS("line-height", `${fontSize * 1.55}px`);
          const editorBox = await editor.boundingBox();
          const glyphBox = await glyph.boundingBox();
          expect(Math.abs(editorBox!.y - glyphBox!.y)).toBeLessThan(1);
          await editor.click();
          await editor.press("ControlOrMeta+A");
          await editor.press("Backspace");
          await expect(editor).toHaveText("");
          await page.getByRole("button", { name: "Copy code" }).focus();
          await editor.click();
          // The synthetic caret is a sibling of the editor wrapper.
          const caretBox = await editor.locator("../..").locator(':scope > span[aria-hidden="true"]').boundingBox();
          expect(caretBox).not.toBeNull();
          expect(Math.abs(caretBox!.y + caretBox!.height / 2 - (editorBox!.y + fontSize * 1.55 / 2))).toBeLessThan(1);
        }
        await page.evaluate(() => document.documentElement.style.setProperty("--editor", "#111111"));
        await expect(page.locator("pre span")).toHaveCount(0);
        const colors = await page.locator("pre").evaluate((element) => [getComputedStyle(element).color, getComputedStyle(element.parentElement!).color]);
        expect(colors[0]).toBe(colors[1]);
      }
    }
  });
}
