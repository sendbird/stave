import { expect, test, type Page } from "@playwright/test";

const editor = (page: Page) => page.locator("[data-prompt-lexical-editor]");
const linkChip = (page: Page, href: string) => editor(page).locator(`[title="${href}"]`);
const lastSubmit = (page: Page) => page.evaluate(() => document.documentElement.dataset.previewLastSubmit);

const slack = "https://team.slack.com/archives/C0123ABCD/p1733800000123456";
const github = "https://github.com/org/stave/pull/1138";
const generic = "https://docs.example.com/guide/setup?tab=1";

async function openComposer(page: Page) {
  await page.goto("/?stavePreview=composer-frame&case=idle&draft=empty&paste=1", { waitUntil: "domcontentloaded" });
  await expect(editor(page)).toBeVisible();
}

// Wait for the editor to read each selection change, as it does between real
// keystrokes; back-to-back presses reach the browser before the editor sees them.
async function press(page: Page, key: string, times = 1) {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
}

async function paste(page: Page, text: string) {
  await editor(page).focus();
  await editor(page).evaluate((element, text) => {
    const data = new DataTransfer();
    data.items.add(text, "text/plain");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test("shows service and generic links as chips and still sends the original URLs", async ({ page }) => {
  await openComposer(page);
  const prompt = `Check ${slack} and ${github}, then read ${generic} please`;
  await paste(page, prompt);

  await expect(linkChip(page, slack)).toHaveText("Slack message");
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await expect(linkChip(page, generic)).toHaveText("docs.example.com/guide/setup");
  await expect(editor(page)).not.toContainText("https://");
  await page.screenshot({ path: ".stave/scratch/artifacts/composer-link-chips.png" });

  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe(prompt);
});

test("keeps a URL being typed at the end editable until text follows it", async ({ page }) => {
  await openComposer(page);
  await editor(page).focus();
  await page.keyboard.type("Open https://example.com/pa");
  await expect(editor(page)).toHaveText("Open https://example.com/pa");
  await page.keyboard.type("th now");
  await expect(linkChip(page, "https://example.com/path")).toHaveText("example.com/path");
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe("Open https://example.com/path now");
});

test("keeps a service URL being typed editable so a typo can be fixed", async ({ page }) => {
  await openComposer(page);
  await editor(page).focus();
  await page.keyboard.type("Open https://github.com/acme/rpo");
  await expect(editor(page)).toHaveText("Open https://github.com/acme/rpo");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("epo now");
  await expect(linkChip(page, "https://github.com/acme/repo")).toHaveText("acme/repo");
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe("Open https://github.com/acme/repo now");
});

test("backspace after a link chip and its space deletes only the space", async ({ page }) => {
  await openComposer(page);
  await editor(page).focus();
  await page.keyboard.type("Open https://example.com/path ");
  await expect(linkChip(page, "https://example.com/path")).toHaveText("example.com/path");
  await page.keyboard.press("Backspace");
  await expect(linkChip(page, "https://example.com/path")).toHaveCount(0);
  await expect(editor(page)).toHaveText("Open https://example.com/path");
  await page.keyboard.press("Backspace");
  await expect(editor(page)).toHaveText("Open https://example.com/pat");
});

test("a URL typed mid-prompt stays editable until the caret leaves it", async ({ page }) => {
  await openComposer(page);
  await editor(page).focus();
  await page.keyboard.type("Look at  please");
  for (let i = 0; i < " please".length; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("https://github.com/acme/rpo");
  await expect(editor(page)).toHaveText("Look at https://github.com/acme/rpo please");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("epo");
  await expect(editor(page)).toHaveText("Look at https://github.com/acme/repo please");
  await page.keyboard.press("End");
  await expect(linkChip(page, "https://github.com/acme/repo")).toHaveText("acme/repo");
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe("Look at https://github.com/acme/repo please");
});


test("arrow keys step over link chips in one press without opening them", async ({ page }) => {
  await openComposer(page);
  await paste(page, `see ${github} and ${slack} now`);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await expect(linkChip(page, slack)).toHaveText("Slack message");

  await press(page, "Home");
  await press(page, "ArrowRight", "see ".length + 1);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await press(page, "ArrowRight");
  await page.keyboard.type("1 ");

  await press(page, "End");
  await press(page, "ArrowLeft", " now".length);
  await expect(linkChip(page, slack)).toHaveText("Slack message");
  await press(page, "ArrowLeft");
  await page.keyboard.type("2 ");

  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await expect(linkChip(page, slack)).toHaveText("Slack message");
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe(`see ${github} 1 and 2 ${slack} now`);
});

test("backspace right after a link chip reached by arrow keys removes the chip", async ({ page }) => {
  await openComposer(page);
  await paste(page, `Open ${github} now`);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await press(page, "End");
  await press(page, "ArrowLeft", " now".length);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await press(page, "Backspace");
  await expect(linkChip(page, github)).toHaveCount(0);
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe("Open  now");
});

test("shift+arrow selects a link chip as one unit and keeps extending the same way", async ({ page }) => {
  await openComposer(page);
  await paste(page, `see ${github} now`);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await press(page, "End");
  await press(page, "ArrowLeft", " now".length);
  await press(page, "Shift+ArrowLeft");
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await press(page, "Shift+ArrowLeft");
  await page.keyboard.type("Z");
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe("seeZ now");
});

test("backspace after a link chip at the end of a line keeps the caret on that line", async ({ page }) => {
  await openComposer(page);
  await paste(page, `see ${github}\nNow`);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await press(page, "ArrowUp");
  await press(page, "End");
  await press(page, "Backspace");
  await expect(linkChip(page, github)).toHaveCount(0);
  await page.keyboard.type("Q");
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe("see Q\nNow");
});

test("a link chip followed by punctuation stays a chip while the caret and selection move past it", async ({ page }) => {
  await openComposer(page);
  await paste(page, `see ${github}, now`);
  await expect(linkChip(page, github)).toHaveText("stave#1138");

  await press(page, "End");
  await press(page, "ArrowLeft", " now".length);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await press(page, "ArrowLeft", 2);
  await expect(linkChip(page, github)).toHaveText("stave#1138");

  await press(page, "Shift+ArrowRight", 2);
  await expect(linkChip(page, github)).toHaveText("stave#1138");
  await page.keyboard.type("Z");
  await editor(page).press("Enter");
  expect(await lastSubmit(page)).toBe("see Z now");
});
