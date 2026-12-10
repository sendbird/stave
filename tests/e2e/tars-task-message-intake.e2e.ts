import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ timeout: 90_000 });

/** Imports a Task message through the app's own modules (the dev server serves them), as the Task message action does. */
async function importTaskMessage(page: Page) {
  await page.evaluate(async () => {
    const intake = await import("/src/lib/tars/intake.ts");
    const store = await import("/src/store/tars-intake.ts");
    const source = { kind: "task" as const, taskId: "task-elsewhere", taskTitle: "Checkout copy", workspaceId: "ws-elsewhere", project: "storefront" };
    store.stageTarsTaskMessageIntake(intake.buildTarsTaskMessageDraft({ source, role: "assistant", content: "The retry button needs a clearer label.",
      request: "Follow up on this message." }), source);
  });
}
/** Saved messages carrying this draft's words: each one is a send. */
const sentCount = (page: Page) => page.evaluate(() => ((JSON.parse(sessionStorage.getItem("stave-preview-conversation") ?? "null")?.messages ?? []) as Array<{ text: string }>)
  .filter((message) => message.text.includes("Keep my words.")).length);

for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`a Task message import holds the send until the target is kept, and cancel restores the draft: ${lang} ${theme}`, async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?stavePreview=tars&outputs=true&tray=true&lang=${lang}&theme=${theme}`);
    const composer = page.locator("[data-tars-composer]");
    const editor = composer.getByRole("textbox");
    await expect(editor).toBeEditable();
    await editor.fill("@checkout");
    await page.getByRole("option").filter({ hasText: "Show the saved card first" }).click();
    await expect(composer.locator("[data-tars-work-selection]")).toContainText("Show the saved card first");
    await editor.fill("Keep my words.");
    const before = await sentCount(page);

    await importTaskMessage(page);
    const header = composer.locator("[data-tars-intake-source]");
    await expect(header).toHaveAttribute("data-tars-intake-status", "mismatch");
    await expect(header.locator("[data-tars-intake-from]")).toContainText("Checkout copy · storefront");
    await expect(header.locator("[data-tars-intake-to]")).toContainText("Show the saved card first");
    await expect(editor).toContainText("Keep my words.");
    await expect(editor).toContainText("Untrusted Task message context");
    await page.screenshot({ path: testInfo.outputPath(`mismatch-${lang}-${theme}.png`) });

    // Neither the Send button nor Enter sends while the choice is open.
    const send = composer.getByRole("button", { name: lang === "ko" ? "보내기" : "Send", exact: true });
    await send.click();
    await editor.press("Enter");
    await page.waitForTimeout(300);
    expect(await sentCount(page)).toBe(before);

    // A restart keeps the source and the open question: the reloaded composer still holds the send.
    await page.waitForTimeout(500);
    await page.reload();
    await expect(editor).toBeEditable();
    await expect(header).toHaveAttribute("data-tars-intake-status", "mismatch");
    await expect(header.locator("[data-tars-intake-from]")).toContainText("Checkout copy · storefront");
    await send.click();
    await editor.press("Enter");
    await page.waitForTimeout(300);
    expect(await sentCount(page)).toBe(before);

    // Cancel import: the words and the selection are what they were.
    await header.locator('[data-tars-intake-action="cancel"]').click();
    await expect(header).toHaveCount(0);
    await expect(editor).toHaveText("Keep my words.");
    await expect(composer.locator("[data-tars-work-selection]")).toContainText("Show the saved card first");
    expect(await sentCount(page)).toBe(before);

    // Import again and keep the target: now it sends once, to the kept work.
    await importTaskMessage(page);
    await header.locator('[data-tars-intake-action="keep"]').click();
    await expect(header).toHaveAttribute("data-tars-intake-status", "kept");
    await send.click();
    await expect.poll(() => sentCount(page)).toBe(before + 1);
    const sent = await page.evaluate(() => (JSON.parse(sessionStorage.getItem("stave-preview-conversation")!).messages as Array<{ text: string }>).findLast((message) => message.text.includes("Keep my words.")));
    expect(sent.target).toEqual({ responsibilityId: "checkout" });
    expect(sent.text).toContain("Keep my words.");
    await expect(header).toHaveCount(0);
  });
}
