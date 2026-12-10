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
