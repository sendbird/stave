import { expect, test, type Locator, type Page } from "@playwright/test";
import { openGallery, openTray, POPOVER_BELOW, tokenPx, warmTrayGallery } from "./fixtures/tars-tray-preview";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60_000);
  await warmTrayGallery(browser);
});

const VIEW_ROOT = { brief: "[data-tars-brief]", report: "[data-tars-report]", changes: "[data-tars-changes]", timeline: "[data-tars-timeline]", review: "[data-tars-review]" } as const;

/** The vertical gaps between a view root's visible parts, once it has more than one. */
async function sectionGaps(root: Locator, kind: string) {
  await expect(root).toBeVisible();
  const measure = () => root.evaluate((node) => {
    const parts = [...node.children].filter((child) => child.getBoundingClientRect().height > 0);
    return parts.slice(1).map((part, at) => part.getBoundingClientRect().top - parts[at]!.getBoundingClientRect().bottom);
  });
  await expect.poll(async () => (await measure()).length, { message: `${kind} has several sections` }).toBeGreaterThan(0);
  return measure();
}

for (const lang of ["en", "ko"]) for (const width of [1280, 390]) {
  test(`side views put their sections on the section rhythm (${lang}/${width})`, async ({ page }) => {
    const view = await openTray(page, { fixture: "outputs", lang, theme: lang === "ko" ? "dark" : "light", width });
    const rhythm = await tokenPx(page, "--aui-space-24");
    // The blocked card's one action opens its report on what is unmet.
    await page.locator('[data-tars-card="search"] [data-tars-card-primary="openReport"]').click();
    const side = view.locator("[data-tars-side-view]");
    await expect(side.locator(VIEW_ROOT.report)).toBeVisible();
    const switcher = side.locator("header button[aria-pressed]");
    for (const [index, kind] of [[1, "report"], [0, "brief"], [2, "changes"], [3, "timeline"]] as const) {
      if (kind !== "report") await switcher.nth(index).click();
      for (const gap of await sectionGaps(side.locator(VIEW_ROOT[kind]), kind)) expect(Math.abs(gap - rhythm), `${kind} section gap`).toBeLessThanOrEqual(0.5);
    }
    // The reviewed checkout work: verdict, findings and the evidence the reviewer cited, each its own part.
    await side.locator("[data-tars-side-bar] button").click();
    if (width < POPOVER_BELOW) await view.locator("[data-tars-tray-indicator]").click();
    await page.locator("[data-tars-outputs-button]").click();
    await page.locator('[data-tars-outputs-panel] [data-tars-output="review"] button').first().click();
    // Following an output leaves the list.
    await expect(page.locator("[data-tars-outputs-panel]")).toBeHidden();
    for (const gap of await sectionGaps(side.locator(VIEW_ROOT.review), "review")) expect(Math.abs(gap - rhythm), "review section gap").toBeLessThanOrEqual(0.5);
  });
}

/** The tray's scroll container: the pinned panel's body, or the popover's body. */
async function trayScroller(page: Page) {
  return page.evaluateHandle(() => {
    let node = document.querySelector("[data-tars-tray-lane]")?.parentElement ?? null;
    while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
    return node!;
  });
}

for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) for (const width of [1440, 390]) {
  test(`tray list: visible work, sticky headers and one count rule (${lang}/${theme}/${width})`, async ({ page }) => {
    test.setTimeout(60_000);
    const view = await openGallery(page, { lang, theme, width });
    const gap = await tokenPx(page, "--aui-space-8");
    const heads = page.locator("[data-tars-lane-head]");
    const readHeads = () => heads.evaluateAll((nodes) => nodes.map((head) => {
      const title = head.querySelector("h3")!;
      const count = head.querySelector("[data-tars-lane-count]")!;
      return { lane: head.getAttribute("data-tars-lane-head"), name: title.firstChild!.textContent!.trim(), count: Number(count.textContent),
        gap: parseFloat(getComputedStyle(title).columnGap), end: count.getBoundingClientRect().right,
        limit: head.getBoundingClientRect().right };
    }));
    for (const head of await readHeads()) {
      expect(Math.abs(head.gap - gap)).toBeLessThanOrEqual(0.5);
      expect(head.end).toBeLessThanOrEqual(head.limit + 0.5);
    }
    await expect(heads.locator("button[aria-expanded]")).toHaveCount(0);
    await expect(page.locator('[data-tars-tray-lane="done"] [data-tars-card]').first()).toBeVisible();

    // The tray has exactly three groups, in this order; the outputs are not one of them.
    expect((await readHeads()).map((head) => head.lane)).toEqual(["needsYou", "running", "done"]);
    // A card's group is who its line names, and each header counts the cards under it: work with several of Bridge's rows is still one card.
    const lanes = await readHeads();
    expect(await page.locator("[data-tars-card]").evaluateAll((nodes) => nodes.filter((node) => {
      const actor = node.getAttribute("data-tars-next-actor"), lane = node.closest("[data-tars-tray-lane]")!.getAttribute("data-tars-tray-lane");
      return (actor === "you" ? "needsYou" : actor === "done" ? "done" : "running") !== lane;
    }).map((node) => node.getAttribute("data-tars-card")))).toEqual([]);
    // Read the preview host directly. A dynamic store import can create another instance after hot reload.
    const work = await page.evaluate(async () => (await window.api.tars.get()).responsibilities
      .map((row) => ({ id: row.id, requests: row.pendingRequests?.length ?? 0 })));
    const multi = work.find((row) => row.requests > 1)!;
    expect(multi).toBeDefined();
    await expect(page.locator(`[data-tars-tray-lane="needsYou"] [data-tars-card="${multi.id}"]`)).toHaveCount(1);
    expect(await page.locator("[data-tars-card]").evaluateAll((cards) => cards.map((card) => card.getAttribute("data-tars-card")).sort()))
      .toEqual(work.map((row) => row.id).sort());
    const needsYou = lanes.find((head) => head.lane === "needsYou")!.count, inProgress = lanes.find((head) => head.lane === "running")!.count;
    expect(needsYou).toBeGreaterThan(0);
    await expect(page.locator('[data-tars-tray-lane="needsYou"] [data-tars-card]')).toHaveCount(needsYou);
    expect(inProgress).toBeGreaterThan(0);
    await expect(page.locator('[data-tars-tray-lane="running"] [data-tars-card]')).toHaveCount(inProgress);
    // Every piece of work is in exactly one group.
    expect(lanes.reduce((sum, head) => sum + head.count, 0)).toBe(work.length);

    // The indicator says each lane's header number under the lane's own name, and nothing the lanes do not show.
    const chip = (await view.locator("[data-tars-tray-indicator]").textContent())!;
    const parts = chip.split(" · ");
    for (const head of lanes) {
      const part = parts.find((value) => lang === "ko" ? value.startsWith(`${head.name} `) : value.includes(head.lane === "running" ? "in progress" : head.lane === "needsYou" ? "need" : head.lane!));
      if (head.count === 0) expect(part, head.lane!).toBeUndefined();
      else expect(part?.match(/\d+/)?.[0], head.lane!).toBe(String(head.count));
    }
    expect(parts.length).toBe(lanes.filter((head) => head.count > 0).length);

    // The title-row grouping control stays above the scroll area; lane titles pin to its content edge.
    const scroller = await trayScroller(page);
    await scroller.evaluate((node: HTMLElement) => { node.scrollTop = 1200; });
    const sticky = await page.locator('[data-tars-lane-head="needsYou"]').evaluate((head, node) => {
      const box = head.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      let surface: Element | null = node;
      while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
      return { top: box.top, scrollerTop: (node as HTMLElement).getBoundingClientRect().top, inHead: head.contains(hit), background: getComputedStyle(head).backgroundColor,
        surface: surface ? getComputedStyle(surface).backgroundColor : null };
    }, await scroller.asElement()!);
    expect(Math.abs(sticky.top - sticky.scrollerTop)).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-tars-group-projects]')).toBeVisible();
    expect(sticky.inHead).toBe(true);
    expect(sticky.background).toBe(sticky.surface);
    // The outputs open from their button beside the grouping control, which says how many there are; Clear is in that list's own header.
    const outputsButton = page.locator("[data-tars-outputs-button]");
    const listed = Number(await outputsButton.getAttribute("data-tars-outputs-button"));
    expect(listed).toBeGreaterThan(0);
    await expect(outputsButton).toHaveText(lang === "ko" ? `산출물 (${listed})` : `Outputs (${listed})`);
    expect(await page.locator("[data-tars-group-projects]").evaluate((node, button) => {
      const a = node.getBoundingClientRect(), b = button!.closest("button")!.getBoundingClientRect();
      return { level: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) <= 1, before: b.right <= a.left, sameHeight: Math.abs(a.height - b.height) <= 0.5 };
    }, await outputsButton.elementHandle())).toEqual({ level: true, before: true, sameHeight: true });
    await outputsButton.click();
    const panel = page.locator("[data-tars-outputs-panel]");
    await expect(panel.locator("[data-tars-output]")).toHaveCount(listed);
    await expect(page.locator('[data-tars-lane-clear="outputs"]')).toHaveCount(1);
    // The list stays inside the window and scrolls by itself when it is long: its last row can be brought into view and hit.
    const last = panel.locator("[data-tars-output]").last();
    await last.scrollIntoViewIfNeeded();
    expect(await last.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return { inside: box.left >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5,
        hit: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest("[data-tars-output]") === node };
    })).toEqual({ inside: true, hit: true });
    expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    // Closing the list leaves the tray open, and focus goes back to the button.
    await expect(page.locator("[data-tars-tray]")).toBeVisible();
    await expect(outputsButton.locator("xpath=ancestor-or-self::button")).toBeFocused();

    // A profile with no waiting work supplies a genuinely empty lane, independently of the gallery's cases.
    await page.goto(`/?stavePreview=tars&lang=${lang}&theme=${theme}`);
    await expect(view.locator("[data-tars-tray-indicator]")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    if (width < POPOVER_BELOW) await view.locator("[data-tars-tray-indicator]").click();
    await expect(page.locator('[data-tars-tray-lane="needsYou"]')).toHaveCount(0);
    await expect(page.locator('[data-tars-tray-lane="running"] [data-tars-card]').first()).toBeVisible();
  });
}

for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) for (const width of [1440, 390]) {
  test(`tray outputs: every row says its kind and where it opens, and hovers as one opener (${lang}/${theme}/${width})`, async ({ page }) => {
    test.setTimeout(60_000);
    await openGallery(page, { lang, theme, width });
    const secondary = await tokenPx(page, "--aui-control-height-2xs");
    await page.locator("[data-tars-outputs-button]").click();
    const rows = page.locator("[data-tars-outputs-panel] [data-tars-output]");
    const rowsSeen = await rows.count();
    expect(rowsSeen).toBeGreaterThan(0);
    for (let index = 0; index < rowsSeen; index += 1) {
      const row = rows.nth(index);
      const opener = row.locator(":scope > a, :scope > button");
      await opener.scrollIntoViewIfNeeded();
      const kind = await row.getAttribute("data-tars-output-opens");
      expect(await opener.evaluate((node) => node.tagName)).toBe(kind === "external" ? "A" : "BUTTON");
      expect(await opener.locator("svg").count()).toBe(2);
      // Scrolling can place the next row under the pointer left on the previous one.
      // Start outside the row and wait for its hover-out transition before comparing colors.
      await page.mouse.move(0, 0);
      await expect.poll(() => opener.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
      const before = await opener.evaluate((node) => getComputedStyle(node).backgroundColor);
      await opener.hover();
      await expect.poll(() => opener.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(before);
      await page.mouse.move(0, 0);
      await expect.poll(() => opener.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(before);
      expect((await opener.boundingBox())!.height).toBeGreaterThanOrEqual(secondary);
    }
  });
}
