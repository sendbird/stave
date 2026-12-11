import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Playwright's ESM loader rejects JSON imports without an import attribute, so read the catalogs directly.
interface ProfileCatalog {
  suggestions: { title: string; evidence: Record<string, string> };
  switcher: Record<string, string>;
  dialog: Record<string, string>;
  manage: Record<string, string>;
  templates: Record<string, { name: string; purpose: string; instructions: string }>;
}
const catalog = (lang: "en" | "ko") =>
  (JSON.parse(readFileSync(new URL(`../../src/locales/${lang}/shell.json`, import.meta.url), "utf8")) as { tars: { profiles: ProfileCatalog } }).tars.profiles;
const TEXT = { en: catalog("en"), ko: catalog("ko") };
const TEMPLATES = ["general", "bugFixer", "prFinisher", "researcher", "docsKeeper", "uiPolisher"] as const;
const BUGS = "preview-bug-fixer";
const PULLS = "preview-pr-finisher";

const open = (page: Page, query = "") => page.goto(`/?stavePreview=tars&tray=true&profiles=true${query}`);
const switcher = (page: Page) => page.locator("[data-tars-profile-switcher]");

async function choose(page: Page, profileId: string) {
  await switcher(page).click();
  await page.getByRole("menu").locator(`[data-tars-profile-option="${profileId}"]`).click();
  await expect(switcher(page)).toHaveAttribute("data-tars-profile-switcher", profileId);
}

test("the switcher names each profile with its counts and switches the conversation, the work and the draft", async ({ page }) => {
  await open(page);
  const trigger = switcher(page);
  await expect(trigger).toHaveAttribute("data-tars-profile-switcher", "default");
  await expect(trigger).toContainText("Tars");
  // The paused release check waits for the user in another profile; the title says so.
  await expect(trigger.locator("[data-tars-profile-elsewhere]")).toHaveAttribute("data-tars-profile-elsewhere", "1");
  await expect(trigger).toHaveAccessibleName(/Profile: Tars, .*1/);
  // The default profile shows its own work only.
  await expect(page.locator('[data-tars-card="billing"]')).toHaveCount(1);
  await expect(page.locator('[data-tars-card="crash"]')).toHaveCount(0);
  await expect(page.locator('[data-tars-card="release"]')).toHaveCount(0);

  const editor = page.locator("[data-tars-composer]").getByRole("textbox");
  await editor.fill("A draft for the default profile");

  // Keyboard: open the menu, read every profile, move to the pull-request finisher and choose it.
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.locator("[data-tars-profile-option]")).toHaveCount(3);
  await expect(menu.locator(`[data-tars-profile-option="${BUGS}"]`)).toContainText("Bug fixer");
  await expect(menu.locator(`[data-tars-profile-option="${BUGS}"]`)).toContainText("1 running");
  await expect(menu.locator(`[data-tars-profile-option="${PULLS}"]`)).toContainText("1 needs you");
  await expect(menu.getByRole("menuitem", { name: TEXT.en.switcher.new!, exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: TEXT.en.switcher.manage!, exact: true })).toBeVisible();
  // Arrow keys move through the profiles: the one on screen is first, the finisher third.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.locator('[role^="menuitem"]').filter({ has: page.locator(`[data-tars-profile-option="${PULLS}"]`) })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(switcher(page)).toHaveAttribute("data-tars-profile-switcher", PULLS);
  // Focus lands in the new profile's composer, as when Tars opens; it is never lost.
  await expect(page.locator("[data-tars-composer]").getByRole("textbox")).toBeFocused();
  // Nothing waits in the other profiles now, so the title carries no count.
  await expect(switcher(page).locator("[data-tars-profile-elsewhere]")).toHaveCount(0);
  await expect(page.locator('[data-tars-card="release"]')).toHaveCount(1);
  await expect(page.locator('[data-tars-card="billing"]')).toHaveCount(0);
  await expect(page.getByTestId("tars-view")).toContainText("Finish the release candidate's pull request.");
  await expect(page.getByTestId("tars-view")).not.toContainText("Fix the billing export when the invoice list is empty.");
  // The composer is this profile's: empty, and what is typed here stays here.
  await expect(editor).toHaveText("");
  await editor.fill("A draft for the finisher");

  await choose(page, BUGS);
  await expect(page.locator('[data-tars-card="crash"]')).toHaveCount(1);
  await expect(page.getByTestId("tars-view")).toContainText("The app crashes when I rename a saved search. Please fix it.");
  await expect(editor).toHaveText("");

  await choose(page, "default");
  await expect(editor).toHaveText("A draft for the default profile");
  await expect(page.getByTestId("tars-view")).toContainText("Fix the billing export when the invoice list is empty.");
  await choose(page, PULLS);
  await expect(editor).toHaveText("A draft for the finisher");

  // The chosen profile, with its saved draft, is the one shown after a reload.
  await page.reload();
  await expect(switcher(page)).toHaveAttribute("data-tars-profile-switcher", PULLS);
  await expect(editor).toHaveText("A draft for the finisher");
});

test("a message sent in one profile stays in that profile's conversation", async ({ page }) => {
  await open(page);
  await choose(page, BUGS);
  const composer = page.locator("[data-tars-composer]");
  await composer.getByRole("textbox").fill("Only the bug fixer hears this");
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("tars-view")).toContainText("Saved in the conversation of the profile Bug fixer.");
  await choose(page, "default");
  await expect(page.getByTestId("tars-view")).not.toContainText("Only the bug fixer hears this");
  await choose(page, BUGS);
  await expect(page.getByTestId("tars-view")).toContainText("Only the bug fixer hears this");
});

for (const lang of ["en", "ko"] as const) {
  test(`every starter template fills the form and creates a profile only on Create (${lang})`, async ({ page }) => {
    const text = TEXT[lang];
    await open(page, `&lang=${lang}`);
    let expected = 3;
    for (const template of TEMPLATES) {
      await switcher(page).click();
      await page.getByRole("menuitem", { name: text.switcher.new!, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: text.dialog.createTitle!, exact: true });
      await expect(dialog).toBeVisible();
      if (template !== "general") {
        await dialog.getByRole("combobox", { name: text.dialog.template!, exact: true }).click();
        await page.getByRole("option").filter({ hasText: text.templates[template]!.name }).first().click();
      }
      // The name is the template's, numbered when a profile already has it.
      const name = dialog.locator("[data-tars-profile-name]");
      await expect(name).toHaveValue(new RegExp(`^${text.templates[template]!.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\d+)?$`));
      await expect(dialog.locator("[data-tars-profile-purpose]")).toHaveValue(text.templates[template]!.purpose);
      await expect(dialog.locator("[data-tars-profile-instructions]")).toHaveValue(text.templates[template]!.instructions);
      // Filling the form creates nothing.
      await switcherCount(page, expected);
      const created = await name.inputValue();
      await dialog.locator("[data-tars-profile-submit]").click();
      await expect(dialog).toHaveCount(0);
      // The new profile is on screen, with an empty conversation of its own.
      await expect(switcher(page)).toContainText(created);
      expected += 1;
      await switcherCount(page, expected);
    }
  });
}

/** How many profiles the saved list holds, read from the preview's own storage. */
async function switcherCount(page: Page, expected: number) {
  await expect.poll(() => page.evaluate(() => (JSON.parse(sessionStorage.getItem("stave-preview-profiles") ?? "null") as unknown[] | null)?.length ?? 3)).toBe(expected);
}

test("Tars settings say they are shared and lead to the profile's own settings", async ({ page }) => {
  await open(page);
  const settings = page.getByRole("button", { name: "Tars settings", exact: true });
  await settings.click();
  // The default profile is Tars itself: its settings are the ones in this sheet.
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("[data-tars-profile-settings-note]")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await choose(page, BUGS);
  await page.getByRole("button", { name: "Tars settings", exact: true }).click();
  const note = page.locator("[data-tars-profile-settings-note]");
  await expect(note).toContainText("Bug fixer");
  if (process.env.TARS_PROFILE_SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.TARS_PROFILE_SHOTS}/settings-note-en-light.png` }); }
  await note.locator("[data-tars-profile-settings-edit]").click();
  const dialog = page.getByRole("dialog", { name: TEXT.en.dialog.editTitle!, exact: true });
  await expect(dialog.locator("[data-tars-profile-name]")).toHaveValue("Bug fixer");
  await expect(dialog.locator("[data-tars-profile-template]")).toHaveCount(0);
  // Saving a change keeps the profile on screen and renames it everywhere.
  await dialog.locator("[data-tars-profile-name]").fill("Crash fixer");
  await dialog.locator("[data-tars-profile-submit]").click();
  await expect(dialog).toHaveCount(0);
  await expect(switcher(page)).toHaveAttribute("data-tars-profile-switcher", BUGS);
  await expect(switcher(page)).toContainText("Crash fixer");
});

const newProfile = async (page: Page, lang: "en" | "ko" = "en") => {
  await switcher(page).click();
  await page.getByRole("menuitem", { name: TEXT[lang].switcher.new!, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: TEXT[lang].dialog.createTitle!, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
};

test("without a habit in the recent work nothing is suggested", async ({ page }) => {
  await open(page);
  const dialog = await newProfile(page);
  await expect(dialog.locator("[data-tars-profile-name]")).toHaveValue("General");
  await expect(dialog.locator("[data-tars-profile-suggestions]")).toHaveCount(0);
});

for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`Suggested for you says what it counted, fills the form and creates nothing (${lang}, ${theme})`, async ({ page }) => {
    const text = TEXT[lang];
    await page.goto(`/?stavePreview=tars&tray=true&profiles=suggest&lang=${lang}&theme=${theme}`);
    const dialog = await newProfile(page, lang);
    const section = dialog.getByRole("region", { name: text.suggestions.title, exact: true });
    await expect(section.locator("[data-tars-profile-suggestion]")).toHaveCount(1);
    const fixes = section.locator('[data-tars-profile-suggestion="template:bugFixer"]');
    await expect(fixes).toContainText(text.templates.bugFixer!.name);
    // The evidence line carries the two counts: how many fixes, of how many pieces of work.
    const evidence = text.suggestions.evidence.bugFixer!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("\\{\\{matched\\}\\}", "(\\d+)").replace("\\{\\{total\\}\\}", "(\\d+)");
    const line = (await fixes.locator("p").nth(1).textContent()) ?? "";
    const counts = new RegExp(`^${evidence}$`).exec(line);
    expect(counts, line).not.toBeNull();
    const numbers = counts!.slice(1).map(Number).sort((a, b) => a - b);
    // Nine fixes of the fixture and the billing fix, of at least as many pieces of work; never under the sample of eight.
    expect(numbers[0]).toBeGreaterThanOrEqual(9);
    expect(numbers[1]).toBeGreaterThanOrEqual(numbers[0]!);
    if (process.env.TARS_PROFILE_SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.TARS_PROFILE_SHOTS}/suggested-${lang}-${theme}.png` }); }

    await fixes.locator("[data-tars-profile-suggestion-use]").click();
    // "Bug fixer" is taken by a profile of the fixture, so the name is made free.
    await expect(dialog.locator("[data-tars-profile-name]")).toHaveValue(`${text.templates.bugFixer!.name} 2`);
    await expect(dialog.locator("[data-tars-profile-purpose]")).toHaveValue(text.templates.bugFixer!.purpose);
    await expect(dialog.locator("[data-tars-profile-instructions]")).toHaveValue(text.templates.bugFixer!.instructions);
    await switcherCount(page, 3);
    // Using a suggestion without creating the profile keeps it for next time.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const again = await newProfile(page, lang);
    await expect(again.locator('[data-tars-profile-suggestion="template:bugFixer"]')).toHaveCount(1);
  });
}

test("a dismissed suggestion stays away after a reload, and so does one whose profile was created", async ({ page }) => {
  await page.goto("/?stavePreview=tars&tray=true&profiles=suggest");
  let dialog = await newProfile(page);
  const dismiss = dialog.locator('[data-tars-profile-suggestion="template:bugFixer"] [data-tars-profile-suggestion-dismiss]');
  await expect(dismiss).toHaveAccessibleName("Dismiss the suggestion Bug fixer");
  await dismiss.click();
  await expect(dialog.locator("[data-tars-profile-suggestions]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.reload();
  dialog = await newProfile(page);
  await expect(dialog.locator("[data-tars-profile-name]")).toHaveValue("General");
  await expect(dialog.locator("[data-tars-profile-suggestions]")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Forgetting the dismissal brings the suggestion back; creating its profile puts it away again.
  await page.evaluate(() => localStorage.removeItem("stave:tars:profile-suggestions-dismissed"));
  await page.reload();
  dialog = await newProfile(page);
  await dialog.locator('[data-tars-profile-suggestion="template:bugFixer"] [data-tars-profile-suggestion-use]').click();
  await dialog.locator("[data-tars-profile-submit]").click();
  await expect(dialog).toHaveCount(0);
  await expect(switcher(page)).toContainText("Bug fixer 2");
  dialog = await newProfile(page);
  await expect(dialog.locator("[data-tars-profile-suggestions]")).toHaveCount(0);
});

test("a name another profile has is refused before anything is saved", async ({ page }) => {
  await open(page);
  await switcher(page).click();
  await page.getByRole("menuitem", { name: TEXT.en.switcher.new!, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: TEXT.en.dialog.createTitle!, exact: true });
  await dialog.locator("[data-tars-profile-name]").fill("bug FIXER");
  await expect(dialog.locator("[data-tars-profile-error]")).toHaveText(TEXT.en.dialog.refusal ? (TEXT.en.dialog.refusal as unknown as Record<string, string>).nameTaken! : "");
  await expect(dialog.locator("[data-tars-profile-submit]")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Manage profiles archives only a profile without unfinished work, and restores it", async ({ page }) => {
  await open(page);
  // A profile with nothing running: created here.
  await switcher(page).click();
  await page.getByRole("menuitem", { name: TEXT.en.switcher.new!, exact: true }).click();
  const create = page.getByRole("dialog", { name: TEXT.en.dialog.createTitle!, exact: true });
  await create.locator("[data-tars-profile-name]").fill("Scratch");
  await create.locator("[data-tars-profile-submit]").click();
  await expect(switcher(page)).toContainText("Scratch");
  const scratch = await switcher(page).getAttribute("data-tars-profile-switcher");

  await switcher(page).click();
  await page.getByRole("menuitem", { name: TEXT.en.switcher.manage!, exact: true }).click();
  const manager = page.locator("[data-tars-profile-manager]");
  await expect(manager.locator("[data-tars-profile-row]")).toHaveCount(4);
  // The default profile cannot be archived; the bug fixer still has running work.
  await expect(manager.locator('[data-tars-profile-archive="default"]')).toHaveCount(0);
  await manager.locator(`[data-tars-profile-archive="${BUGS}"]`).click();
  await expect(manager.locator("[data-tars-profile-unfinished]")).toContainText("Fix the crash when a saved search is renamed");
  await expect(manager.locator(`[data-tars-profile-row="${BUGS}"]`)).toHaveCount(1);

  await manager.locator(`[data-tars-profile-archive="${scratch}"]`).click();
  await expect(manager.locator("[data-tars-profile-archived]")).toContainText("Scratch");
  // The panel falls back to the default profile once the shown one is archived.
  await expect(switcher(page)).toHaveAttribute("data-tars-profile-switcher", "default");
  await manager.locator(`[data-tars-profile-restore="${scratch}"]`).click();
  await expect(manager.locator(`[data-tars-profile-archive="${scratch}"]`)).toHaveCount(1);
});

for (const lang of ["en", "ko"] as const) {
  for (const theme of ["light", "dark"] as const) {
    for (const width of [820, 1440] as const) {
      test(`the header with the switcher stays on one line at ${width}px (${lang}, ${theme})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, `&queue=true&lang=${lang}&theme=${theme}`);
        const header = page.getByTestId("tars-view").locator("header").first();
        await expect(switcher(page)).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const geometry = await header.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const buttons = Array.from(element.querySelectorAll("button"), (node) => { const { top, bottom, left, right } = node.getBoundingClientRect(); return { top, bottom, left, right }; });
          return { left: box.left, right: box.right, buttons };
        });
        const centers = geometry.buttons.map((button) => (button.top + button.bottom) / 2);
        for (const [index, button] of geometry.buttons.entries()) {
          expect(Math.abs(centers[index]! - centers[0]!)).toBeLessThanOrEqual(1);
          expect(button.left).toBeGreaterThanOrEqual(geometry.left);
          expect(button.right).toBeLessThanOrEqual(geometry.right);
        }
        // Buttons never overlap one another.
        const ordered = [...geometry.buttons].sort((a, b) => a.left - b.left);
        for (let index = 1; index < ordered.length; index++) expect(ordered[index]!.left).toBeGreaterThanOrEqual(ordered[index - 1]!.right - 0.5);
        if (process.env.TARS_PROFILE_SHOTS) {
          await page.screenshot({ path: `${process.env.TARS_PROFILE_SHOTS}/panel-${lang}-${theme}-${width}.png` });
          await switcher(page).click();
          await expect(page.getByRole("menu")).toBeVisible();
          await page.waitForTimeout(300);
          await page.screenshot({ path: `${process.env.TARS_PROFILE_SHOTS}/switcher-${lang}-${theme}-${width}.png` });
          await page.getByRole("menuitem", { name: TEXT[lang].switcher.new!, exact: true }).click();
          await expect(page.locator("[data-tars-profile-form]")).toBeVisible();
          await page.waitForTimeout(300);
          await page.screenshot({ path: `${process.env.TARS_PROFILE_SHOTS}/create-${lang}-${theme}-${width}.png` });
          await page.keyboard.press("Escape");
          await switcher(page).click();
          await page.getByRole("menuitem", { name: TEXT[lang].switcher.manage!, exact: true }).click();
          await expect(page.locator("[data-tars-profile-manager]")).toBeVisible();
          await page.waitForTimeout(300);
          await page.screenshot({ path: `${process.env.TARS_PROFILE_SHOTS}/manage-${lang}-${theme}-${width}.png` });
        }
      });
    }
  }
}
