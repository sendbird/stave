import { expect, test } from "@playwright/test";
import { nextFrames, openBridge, seedBridgeScale } from "./bridge-scale.fixture";

test("a long Bridge list restores the selected row and scroll position after reopening", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedBridgeScale(page);
  const { selected, rows, detail, bridge } = await openBridge(page, 2000);
  await selected.focus();
  await page.keyboard.press("End");
  await expect(selected).toBeFocused();
  await nextFrames(page, 4);
  const key = await selected.getAttribute("data-windowed-key");
  const title = await detail.getByRole("heading").first().innerText();
  const position = (await selected.boundingBox())!.y;
  await page.getByTestId("close-bridge-view").click();
  await expect(bridge).toHaveCount(0);
  await openBridge(page, 2000);
  await expect(selected).toHaveAttribute("data-windowed-key", key!);
  await expect(detail.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(selected).toBeInViewport();
  await expect.poll(async () => Math.abs((await selected.boundingBox())!.y - position)).toBeLessThanOrEqual(2);
  expect(await rows.count()).toBeLessThan(36);
});

test("ArrowDown reaches a row that was not mounted in the first window", async ({ page }) => {
  test.setTimeout(120_000);
  await seedBridgeScale(page);
  const { rows, selected } = await openBridge(page, 2000);
  await nextFrames(page);
  const mounted = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-windowed-key")));
  await rows.last().focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => mounted.includes(await selected.getAttribute("data-windowed-key"))).toBe(false);
  await expect(selected).toBeInViewport();
  await expect(selected).toBeFocused();
  expect(await rows.count()).toBeLessThan(40);
});
