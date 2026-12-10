import { expect, test, type Page } from "@playwright/test";

const editor = (page: Page) => page.locator('[data-prompt-lexical-editor="true"]');
const queueRows = (page: Page) => page.locator("[data-queued-turn-id]");
const queueIds = (page: Page) =>
  queueRows(page).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-queued-turn-id")));

// Row actions show on hover or focus; drive them by keyboard.
async function press(page: Page, name: string) {
  await page.getByRole("button", { name }).focus();
  await page.keyboard.press("Enter");
}

async function openQueue(page: Page) {
  await page.goto("/?stavePreview=composer-frame&case=queued", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Show queued messages" }).click();
  await expect(queueRows(page)).toHaveCount(3);
}

test("an emptied queued message cannot be saved by Save or Enter", async ({ page }) => {
  await openQueue(page);
  await press(page, "Edit queued prompt 1");
  const field = page.getByRole("textbox", { name: "Edit queued prompt 1" });
  await field.fill("   ");

  const save = page.getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await expect(page.getByText("A queued message needs text. Delete it to remove it.")).toBeVisible();

  await field.press("Enter");
  await expect(field).toBeVisible();
  await expect(queueRows(page)).toHaveCount(3);

  // Cancel returns focus to the row's Edit button.
  await field.press("Escape");
  await expect(page.getByRole("button", { name: "Edit queued prompt 1" })).toBeFocused();
  await expect(queueRows(page).first()).toContainText("Actually check the migration too");
});

test("saving an edit keeps the text and returns focus to Edit", async ({ page }) => {
  await openQueue(page);
  await press(page, "Edit queued prompt 2");
  const field = page.getByRole("textbox", { name: "Edit queued prompt 2" });
  await field.fill("Compare it with the new screenshot");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Edit queued prompt 2" })).toBeFocused();
  await expect(queueRows(page).nth(1)).toContainText("Compare it with the new screenshot");
});

test("deleting a row by keyboard moves focus to the next row and Undo puts it back", async ({ page }) => {
  await openQueue(page);
  await press(page, "Delete queued prompt 1");

  await expect(queueRows(page)).toHaveCount(2);
  // The next message is now first; its Delete holds focus.
  await expect(page.getByRole("button", { name: "Delete queued prompt 1" })).toBeFocused();
  await expect(queueRows(page).first()).toContainText("Then compare it with the screenshot");

  await expect(page.getByText("Queued message deleted")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(queueRows(page)).toHaveCount(3);
  expect(await queueIds(page)).toEqual(["queue-1", "queue-2", "queue-3"]);
});

test("Clear all moves focus to the composer and Undo restores every message in order", async ({ page }) => {
  await openQueue(page);
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(queueRows(page)).toHaveCount(0);
  await expect(editor(page)).toBeFocused();

  await expect(page.getByText("3 queued messages deleted")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Show queued messages" }).click();
  expect(await queueIds(page)).toEqual(["queue-1", "queue-2", "queue-3"]);
});

test("removing an attachment chip moves focus to the next chip, then to the composer", async ({ page }) => {
  await page.goto("/?stavePreview=composer-frame&case=idle&draft=empty&attachments=all", {
    waitUntil: "domcontentloaded",
  });
  const row = page.getByRole("group", { name: "Current prompt attachments" });
  await expect(row).toBeVisible();
  const removeButtons = row.getByRole("button", { name: /^Remove/ });
  const count = await removeButtons.count();
  expect(count).toBeGreaterThan(1);

  await removeButtons.first().focus();
  await page.keyboard.press("Enter");
  await expect(removeButtons).toHaveCount(count - 1);
  // Focus stays in the row, on the chip that followed.
  await expect
    .poll(() => row.evaluate((element) => element.contains(document.activeElement) && document.activeElement !== document.body))
    .toBe(true);

  for (let left = count - 1; left > 0; left -= 1) {
    await removeButtons.last().focus();
    await page.keyboard.press("Enter");
  }
  await expect(row).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});
