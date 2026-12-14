import { expect, test } from "@playwright/test";
import { nextFrames, openBridge, seedBridgeScale } from "./bridge-scale.fixture";

test.describe.configure({ timeout: 120_000 });

for (const size of [8, 2000]) {
  test(`Bridge arrows wrap and j/k move the only focused conversation in a ${size} item list`, async ({ page }) => {
    await seedBridgeScale(page, size === 8 ? { workspaces: 2, tasksPerWorkspace: 4 } : { layout: "tree" });
    const { selected, rows, search } = await openBridge(page, size);
    await selected.focus();
    const key = () => selected.getAttribute("data-windowed-key");
    const first = await key();
    for (const [out, back] of [["ArrowUp", "ArrowDown"], ["k", "j"], ["End", "Home"], ["j", "k"]]) {
      await page.keyboard.press(out!);
      await expect.poll(key).not.toBe(first);
      await expect(selected).toBeFocused();
      await expect(selected).toBeInViewport();
      await expect(rows.and(page.locator('[tabindex="0"]'))).toHaveCount(1);
      await page.keyboard.press(back!);
      await expect.poll(key).toBe(first);
      await expect(selected).toBeFocused();
      await expect(selected).toBeInViewport();
    }
    await search.focus();
    await search.pressSequentially("jkn");
    await nextFrames(page);
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("jkn");
  });
}

test("Bridge keeps its focused row mounted when scrolling away, with one sticky search field", async ({ page }) => {
  await seedBridgeScale(page);
  const { selected, rows, search } = await openBridge(page, 2000);
  await selected.focus();
  const first = await selected.getAttribute("data-windowed-key");
  const top = (await search.boundingBox())!.y;
  await selected.evaluate((row) => {
    let owner = row.parentElement;
    while (owner && owner.scrollHeight <= owner.clientHeight) owner = owner.parentElement;
    if (!owner) throw new Error("Missing scroll owner");
    owner.scrollTop = owner.scrollHeight / 2;
  });
  await expect(selected).not.toBeInViewport();
  await expect(selected).toBeFocused();
  await expect(selected).toHaveAttribute("data-windowed-key", first!);
  expect(Math.abs((await search.boundingBox())!.y - top)).toBeLessThanOrEqual(1);
  expect(await rows.count()).toBeLessThan(36);
  await page.keyboard.press("ArrowDown");
  await expect(selected).not.toHaveAttribute("data-windowed-key", first!);
  await expect(selected).toBeFocused();
  await expect(selected).toBeInViewport();
});
