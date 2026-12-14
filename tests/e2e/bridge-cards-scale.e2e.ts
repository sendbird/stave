import { expect, test } from "@playwright/test";
import { openBridge, seedBridgeScale } from "./bridge-scale.fixture";

test("Bridge finds conversations outside the mounted window across eight repositories", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Even an installation that preferred cards must reach the new conversation list.
  await seedBridgeScale(page, { layout: "cards" });
  const { bridge, selected, search, rows, detail } = await openBridge(page, 2000);
  await expect(bridge.locator("[data-bridge-workspace-card], [data-agent-tree-card], [data-bridge-task-table]")).toHaveCount(0);
  expect(await rows.count()).toBeLessThan(36);
  for (const [number, repo] of [["1999", 7], ["0000", 0], ["1300", 5]] as const) {
    const title = "Scale task " + number;
    await search.fill(title);
    await expect(rows).toHaveCount(1);
    await expect(selected).toContainText(title);
    await expect(selected).toContainText(`Repository ${repo}`);
    await expect(detail.getByRole("heading", { name: title })).toBeVisible();
    await expect(search).toBeFocused();
  }
  await search.fill("No such conversation");
  await expect(rows).toHaveCount(0);
  await expect(detail).toHaveCount(0);
  await expect(bridge.getByText("No conversations match.")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(selected).toHaveCount(1);
  expect(await rows.count()).toBeLessThan(36);
});
