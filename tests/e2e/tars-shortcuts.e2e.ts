import { expect, test } from "@playwright/test";

for (const [platform, modifier, activityKeys, queueModifier] of [
  ["MacIntel", "Meta", ["⇧", "⌘", "A"], "⌥"],
  ["Win32", "Control", ["Ctrl", "Shift", "A"], "Alt"],
] as const) {
  test(`Tars dispatches shortcuts and displays ${platform} keycaps`, async ({ page }) => {
    await page.addInitScript((platform) => {
      Object.defineProperty(navigator, "platform", { value: platform });
    }, platform);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/?stavePreview=tars&tray=true&queue=true");
    const view = page.getByTestId("tars-view");
    const activity = view.getByRole("button", { name: "Activity", exact: true });
    await activity.hover();
    await expect(page.getByRole("tooltip").locator("kbd")).toHaveText([...activityKeys]);

    await view.locator("[data-tars-composer]").getByRole("textbox").focus();
    await page.keyboard.press(`${modifier}+Shift+A`);
    await expect(page.getByRole("dialog", { name: "Activity" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Activity" })).toHaveCount(0);

    const grip = view.locator('[data-tars-queue-grip="queue-search"]');
    await grip.hover();
    await expect(page.getByRole("tooltip").locator("kbd")).toHaveText([queueModifier, "↑", queueModifier, "↓"]);
    await grip.focus();
    const queue = () => view.locator("[data-tars-queue-item]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-tars-queue-item")));

    await page.keyboard.press("Alt+ArrowDown");
    await expect.poll(queue).toEqual(["queue-auth", "queue-docs", "queue-search"]);
    await expect(grip).toBeFocused();
    await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(queue).toEqual(["queue-auth", "queue-search", "queue-docs"]);
  });
}
