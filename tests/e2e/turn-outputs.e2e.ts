import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"]) {
  test(`published pages keep their state and recover independently in a ${theme} reply`, async ({ page }) => {
    await page.setViewportSize({ width: theme === "light" ? 400 : 1100, height: 900 });
    await page.goto(`/?stavePreview=structured-views&theme=${theme}`);
    await page.locator("[data-preview-reply]").waitFor();
    await page.evaluate(async () => (await import("/tests/e2e/fixtures/turn-outputs.tsx")).mountPages());
    const figure = page.getByRole("figure", { name: "First result" });
    const frame = figure.frameLocator("iframe");
    await frame.getByRole("button", { name: "Click" }).click();
    await page.getByText("Finish fixture").click();
    await expect(frame.getByText("Kept")).toBeVisible();
    await expect(figure.getByRole("button", { name: "Comment" })).toHaveCount(0);
    const refused = await frame.getByText("Kept").evaluate(async () => {
      const api = (window as unknown as { stave: {
        updateModelContext: (value: string) => Promise<unknown>;
        sendMessage: (value: string) => Promise<unknown>;
      } }).stave;
      const responses = await Promise.allSettled([api.updateModelContext("ignored"), api.sendMessage("ignored")]);
      return responses.map((r) => r.status === "rejected" && r.reason.code);
    });
    expect(refused).toEqual([4001, 4001]);
    expect((await figure.boundingBox())!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await figure.getByRole("button", { name: "Expand" }).click();
    await page.keyboard.press("Escape");
    await expect(figure.getByRole("button", { name: "Expand" })).toBeFocused();
    await expect(frame.getByText("Kept")).toBeVisible();
    const second = page.getByRole("figure", { name: "Second result" });
    await second.frameLocator("iframe").getByText("Click").click();
    await expect(second.frameLocator("iframe").getByText("Kept")).toBeVisible();
    await second.getByRole("button", { name: "Retry preview" }).click();
    await expect(second.frameLocator("iframe").getByText("Click")).toBeVisible();
    await expect(frame.getByText("Kept")).toBeVisible();
  });
}

test("a scoped composer and its task summary agree even when another task is active", async ({ page }) => {
  await page.goto("/?stavePreview=structured-views");
  await page.locator("[data-preview-reply]").waitFor();
  await page.evaluate(async () => (await import("/tests/e2e/fixtures/turn-outputs.tsx")).mountSplit());
  const split = page.locator("[data-output-test]");
  await expect(split.getByRole("button", { name: /Conversation context 27% used/ })).toBeVisible();
  await expect(split.locator('[data-metric="headroom"]')).toContainText("27% used");
});

test("an unavailable saved page retries its lookup without a new tool call", async ({ page }) => {
  await page.goto("/?stavePreview=structured-views");
  await page.locator("[data-preview-reply]").waitFor();
  await page.evaluate(async () => (await import("/tests/e2e/fixtures/turn-outputs.tsx")).mountMissing());
  const saved = page.getByRole("figure", { name: "Saved page" });
  await expect(saved.locator("iframe")).toHaveCount(0);
  await saved.getByRole("button", { name: "View source" }).click();
  await expect(saved.locator("pre")).toHaveText("<p>Saved page</p>");
  await saved.getByRole("button", { name: "Retry preview" }).click();
  await expect(saved.locator("iframe")).toHaveCount(1);
  await expect(saved.getByRole("button", { name: "Comment" })).toHaveCount(0);
});
