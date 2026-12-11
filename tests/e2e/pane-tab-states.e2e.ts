import { expect, test, type Page } from "@playwright/test";

// The preview entry loads the actual renderer modules on a cold dev server.
test.setTimeout(90_000);

const STATES = {
  "working-task": "working",
  "approval-task": "awaitingApproval",
  "input-task": "awaitingInput",
  "stalled-task": "stalled",
  "idle-task": "idle",
} as const;

async function open(page: Page, query: string) {
  await page.goto(`/?stavePreview=pane-tab-states&${query}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-preview-tab]")).toHaveCount(10);
  await page.evaluate(() => document.fonts.ready);
}

const tab = (page: Page, panelId: string) => page.locator(`[data-preview-tab="${panelId}"]`);

for (const theme of ["light", "dark"] as const) for (const density of ["regular", "compact"] as const) {
  test(`task tabs draw one distinct status glyph per state ${theme} ${density}`, async ({ page }) => {
    await open(page, `theme=${theme}&density=${density}`);
    const tabHeights = new Set<number>();
    const heights = new Set<number>();
    const glyphs = new Set<string>();
    for (const [taskId, status] of Object.entries(STATES)) {
      const root = tab(page, `task:${taskId}`);
      const slot = root.locator("[data-pane-tab-status]");
      await expect(slot).toHaveAttribute("data-pane-tab-status", status);
      // One status icon: a run mark, a loader or the provider mark, never two.
      await expect(slot.locator(":scope > *")).toHaveCount(1);
      glyphs.add(await slot.innerHTML());
      tabHeights.add(Math.round((await root.boundingBox())!.height));
      // The tallest piece of the chip's content, so a taller glyph or a badge would show.
      heights.add(await root.locator("[data-pane-tab-chip]").evaluate((element) =>
        Math.round(Math.max(...[...element.children].map((child) => child.getBoundingClientRect().height)))));
    }
    expect(glyphs.size).toBe(Object.keys(STATES).length);
    // The waiting states are still marks, not the working loader.
    await expect(tab(page, "task:approval-task").locator('[data-run-mark="approval"] [data-state="approval"]')).toBeVisible();
    await expect(tab(page, "task:input-task").locator('[data-run-mark="needs-you"] [data-state="needs-you"]')).toBeVisible();
    await expect(tab(page, "task:stalled-task").getByText("Stalled", { exact: true })).toHaveCount(0);
    // Tab and chip heights do not change between states.
    expect(tabHeights.size).toBe(1);
    expect(heights.size).toBe(1);
  });
}

for (const theme of ["light", "dark"] as const) for (const density of ["regular", "compact"] as const) {
  test(`task tab marks share the title's center line ${theme} ${density}`, async ({ page }) => {
    await open(page, `theme=${theme}&density=${density}`);
    // A truncated title with a run and a paused wake-up, and a run waiting on
    // the user with a scheduled wake-up: different marks, one center line.
    for (const taskId of ["supervised-task", "watched-task"]) {
      const chip = tab(page, `task:${taskId}`).locator("[data-pane-tab-chip]");
      await expect(chip.locator("[data-badge] svg")).toBeVisible();
      const offsets = await chip.evaluate((element) => {
        const title = [...element.children].find((child) => child.tagName === "SPAN" && child.textContent && !child.querySelector("svg"))!;
        const box = title.getBoundingClientRect();
        const center = box.y + box.height / 2;
        return {
          truncated: title.scrollWidth > title.clientWidth,
          marks: [...element.querySelectorAll("svg")].map((glyph) => {
            const mark = glyph.getBoundingClientRect();
            return mark.y + mark.height / 2 - center;
          }),
        };
      });
      expect(offsets.truncated).toBe(taskId === "supervised-task");
      // Run mark, wake-up mark and close glyph.
      expect(offsets.marks).toHaveLength(3);
      for (const offset of offsets.marks) expect(Math.abs(offset)).toBeLessThanOrEqual(0.5);
    }
  });
}

test("renaming a tab returns focus to the tab on Enter and on Escape", async ({ page }) => {
  await open(page, "theme=dark");
  const root = tab(page, "task:idle-task");
  const chip = root.locator("[data-pane-tab-chip]");

  await chip.dblclick();
  const input = root.getByRole("textbox");
  await expect(input).toBeFocused();
  await input.fill("Renamed docs");
  await input.press("Enter");
  await expect(root).toBeFocused();
  await expect(chip).toContainText("Renamed docs");

  await chip.dblclick();
  await expect(input).toBeFocused();
  await input.fill("Discarded name");
  await input.press("Escape");
  await expect(root).toBeFocused();
  await expect(chip).toContainText("Renamed docs");
  await expect(chip).not.toContainText("Discarded name");
});

for (const theme of ["light", "dark"] as const) {
  test(`unsaved and unread marks differ in shape and colour, and the tab names them ${theme}`, async ({ page }) => {
    await open(page, `theme=${theme}`);
    const unread = tab(page, "task:unread-task").locator('[data-task-unread="unread-task"]');
    const dirty = tab(page, "editor:file:src/search.ts").getByRole("img", { name: "Unsaved changes" });
    await expect(unread).toBeVisible();
    await expect(dirty).toBeVisible();
    await expect(tab(page, "editor:file:src/pay.ts").locator("[data-editor-dirty]")).toHaveCount(0);
    const look = (element: Element) => {
      const style = getComputedStyle(element);
      return { fill: style.backgroundColor, ring: style.borderTopWidth, ink: style.borderTopColor };
    };
    const unreadLook = await unread.evaluate(look);
    const dirtyLook = await dirty.evaluate(look);
    // The unread mark is a filled accent dot; unsaved edits are a hollow ring.
    expect(unreadLook.ring).toBe("0px");
    expect(dirtyLook.ring).not.toBe("0px");
    expect(dirtyLook.fill).toBe("rgba(0, 0, 0, 0)");
    expect(dirtyLook.ink).not.toBe(unreadLook.fill);
    await expect(tab(page, "editor:file:src/search.ts")).toHaveAttribute("aria-label", "search.ts, unsaved changes");
    await expect(tab(page, "editor:file:src/pay.ts")).toHaveAttribute("aria-label", "pay.ts");
    await expect(tab(page, "task:unread-task")).toHaveAttribute("aria-label", /, unread$/);
  });
}

test("renaming commits on blur and leaves focus where the user went", async ({ page }) => {
  await open(page, "theme=light");
  const root = tab(page, "task:idle-task");
  const chip = root.locator("[data-pane-tab-chip]");
  await chip.dblclick();
  const input = root.getByRole("textbox");
  await input.fill("Blurred name");
  await tab(page, "task:working-task").locator("[data-pane-tab-chip]").click();
  await expect(chip).toContainText("Blurred name");
  await expect(root).not.toBeFocused();
});
