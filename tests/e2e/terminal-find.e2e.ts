import { expect, test } from "@playwright/test";
test("terminal find searches the retained buffer, reports no match and restores focus", async ({ page }) => {
  await page.goto("/tests/e2e/fixtures/terminal-find.html");
  await expect(page.locator(".xterm-screen")).toBeVisible();
  await page.evaluate(() => {
    const fixture = (window as any).terminalFindFixture;
    fixture.write("alpha needle\r\nbeta needle\r\n");
  });
  await page.locator(".xterm-helper-textarea").focus();
  // The screen mounts at the default size before the initial fit is applied.
  // Capture the baseline only after the terminal has accepted its dimensions.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect.poll(() => page.evaluate(() => {
    const { terminal, fitAddon } = (window as any).terminalFindFixture;
    const proposed = fitAddon?.proposeDimensions();
    return proposed && terminal.cols === proposed.cols && terminal.rows === proposed.rows;
  })).toBe(true);
  const before = await page.locator(".xterm-screen").boundingBox();
  await page.keyboard.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find in terminal" });
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS("font-size", "14px");
  await input.fill("needle");
  await expect.poll(() => page.evaluate(() => (window as any).terminalFindFixture.terminal.getSelection())).toBe("needle");
  const status = page.getByRole("status");
  await expect(status).toHaveText("1 / 2");
  await input.press("Enter");
  await expect(status).toHaveText("2 / 2");
  await input.press("Shift+Enter");
  await expect(status).toHaveText("1 / 2");
  await input.fill("not-in-buffer");
  await expect(page.getByRole("status")).toHaveText("No matches");
  // The widget floats over the terminal's top-end corner; the terminal keeps its size and place.
  const search = await page.getByRole("search").boundingBox();
  const terminal = await page.locator(".xterm-screen").boundingBox();
  expect(terminal).toEqual(before);
  expect(search!.y).toBeLessThan(terminal!.y + 40);
  expect(search!.x + search!.width).toBeGreaterThan(400);
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
});

test("terminal find refreshes with output and reports the highlight limit honestly", async ({ page }) => {
  await page.goto("/tests/e2e/fixtures/terminal-find.html");
  await page.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find in terminal" });
  const status = page.getByRole("status");
  await input.fill("token");
  await expect(status).toHaveText("No matches");
  await page.evaluate(() => (window as any).terminalFindFixture.write("token\r\n"));
  await expect(status).toContainText("1");
  await page.evaluate(() => (window as any).terminalFindFixture.write("token token token token\r\n".repeat(255)));
  await expect(status).toHaveText("1000+ matches");
  await input.fill("");
  await expect(page.locator(".xterm-decoration")).toHaveCount(0);
  await input.press("Escape");
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
});
