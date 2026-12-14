import { expect, test, type Page } from "@playwright/test";
import { openGallery, openTray, POPOVER_BELOW, tokenPx, warmTrayGallery } from "./fixtures/tars-tray-preview";

/**
 * Geometry of the Tars tray cards' detail, on the real
 * components in the Tars preview: what needs the user is a label line over
 * text that runs the card's full width, the branch is one contained line
 * under the owner, the detail's view links stay at its end, and the tray's controls stay contained. The folded card's three
 * lines are measured in `tars-card-three-lines.e2e.ts`. Every expected size is
 * resolved from its AUI token in the page, never restated as a literal.
 */

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60_000);
  await warmTrayGallery(browser);
});

/** Opens every visible card's detail and checks its title line, branch, attention well and closing row; returns how many wells it measured. */
async function checkCards(page: Page) {
  const wellPad = await tokenPx(page, "--aui-space-12");
  const cardGap = await tokenPx(page, "--aui-space-12");
  const secondaryHeight = await tokenPx(page, "--aui-control-height-xs");
  const cards = page.locator("[data-tars-card]");
  let wells = 0;
  for (const card of await cards.all()) {
    if (!(await card.isVisible())) continue;
    await card.scrollIntoViewIfNeeded();
    const opener = card.locator("[data-tars-card-details]");
    if (await opener.getAttribute("aria-expanded") !== "true") await opener.click();
    await expect(card.locator("[data-tars-card-detail]")).toBeVisible();
    // The chevron's box is wider than itself while it turns, so it is measured once it has.
    await card.locator("[data-tars-card-details] svg").evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
    const geometry = await card.evaluate((node) => {
      const box = (element: Element) => element.getBoundingClientRect();
      const title = node.querySelector("[data-tars-card-title]")!;
      const chevron = node.querySelector("[data-tars-card-details]")!;
      const rows = [...node.querySelectorAll("[data-tars-attention]")].map((row) => {
        const [head, text] = [row.firstElementChild!, row.lastElementChild!];
        // A Tars decision is one marked line: its mark on the text's first line, the text running to the row's end or its risk tag.
        const mark = row.querySelector("[data-tars-attention-mark]");
        const inline = mark ? (() => {
          const body = mark.parentElement!.nextElementSibling!;
          const lineHeight = Number.parseFloat(getComputedStyle(body).lineHeight);
          return { markCenter: (box(mark).top + box(mark).bottom) / 2, firstLineCenter: box(body).top + lineHeight / 2, labelShown: Boolean(row.textContent?.includes(mark.getAttribute("aria-label")!)) };
        })() : null;
        return { single: head === text, inline, rowLeft: box(row).left, rowRight: box(row).right, headLeft: box(head).left, headBottom: box(head).bottom,
          textLeft: box(text).left, textRight: box(text).right, textTop: box(text).top };
      });
      const list = node.querySelector("[data-tars-attention-list]");
      const branch = node.querySelector("[data-tars-branch]");
      const facts = node.querySelector("[data-tars-facts]");
      const views = node.querySelector("[data-tars-monitor-views]");
      return {
        cardGap: parseFloat(getComputedStyle(node.closest('ul')!).rowGap),
        titleRight: box(title).right, chevronLeft: box(chevron).left, chevronRight: box(chevron).right,
        cardRight: box(node).right - Number.parseFloat(getComputedStyle(node).paddingRight),
        rows, listPad: list ? Number.parseFloat(getComputedStyle(list).paddingLeft) : null,
        branch: branch && facts ? { mono: getComputedStyle(branch.lastElementChild!).fontFamily.toLowerCase().includes("mono"),
          size: Number.parseFloat(getComputedStyle(branch.lastElementChild!).fontSize), factsSize: Number.parseFloat(getComputedStyle(facts).fontSize),
          right: box(branch).right, columnRight: box(branch.parentElement!).right } : null,
        views: views ? { right: box(views).right, footRight: box(views.parentElement!).right - Number.parseFloat(getComputedStyle(views.parentElement!).paddingRight),
          heights: [...views.querySelectorAll('button')].map((button) => button.getBoundingClientRect().height) } : null,
      };
    });
    expect(Math.abs(geometry.cardGap - cardGap)).toBeLessThanOrEqual(0.5);
    // The title wraps beside its chevron, which keeps to the card's end.
    expect(geometry.titleRight).toBeLessThanOrEqual(geometry.chevronLeft + 0.5);
    expect(geometry.chevronRight).toBeLessThanOrEqual(geometry.cardRight + 0.5);
    if (geometry.branch) {
      expect(geometry.branch.mono).toBe(true);
      expect(geometry.branch.size).toBeLessThanOrEqual(geometry.branch.factsSize + 0.01);
      expect(geometry.branch.right).toBeLessThanOrEqual(geometry.branch.columnRight + 0.5);
    }
    if (geometry.listPad !== null) {
      wells += 1;
      expect(Math.abs(geometry.listPad - wellPad)).toBeLessThanOrEqual(0.5);
    }
    for (const row of geometry.rows) {
      if (row.inline) {
        expect(Math.abs(row.inline.markCenter - row.inline.firstLineCenter)).toBeLessThanOrEqual(1);
        expect(row.inline.labelShown).toBe(false);
        continue;
      }
      if (row.single) continue;
      // Label line above, text below it, both from the row's start edge to its end.
      expect(row.textTop).toBeGreaterThanOrEqual(row.headBottom - 0.5);
      expect(Math.abs(row.textLeft - row.headLeft)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(row.textLeft - row.rowLeft)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(row.textRight - row.rowRight)).toBeLessThanOrEqual(0.5);
    }
    if (geometry.views) {
      expect(Math.abs(geometry.views.right - geometry.views.footRight)).toBeLessThanOrEqual(0.5);
      for (const height of geometry.views.heights) expect(Math.abs(height - secondaryHeight)).toBeLessThanOrEqual(0.5);
    }
  }
  return wells;
}

for (const lang of ["en", "ko"]) for (const theme of ["light", "dark"]) for (const width of [1280, 390]) {
  test(`tray card details: full-width attention text, contained branch and closing views (${lang}/${theme}/${width})`, async ({ page }) => {
    let wells = 0;
    for (const fixture of ["tray", "outputs"] as const) {
      await openTray(page, { fixture, lang, theme, width });
      wells += await checkCards(page);
    }
    // The decision row (tray) and the blocked row (outputs) were both measured.
    expect(wells).toBeGreaterThanOrEqual(2);
  });
}

for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) for (const width of [1440, 390]) {
  test(`tray cards: one action beside the state, the detail's controls on one rung, named menus and counters (${lang}/${theme}/${width})`, async ({ page }) => {
    test.setTimeout(90_000);
    await openGallery(page, { lang, theme, width });
    const [decision, secondary] = [await tokenPx(page, "--aui-control-height-sm"), await tokenPx(page, "--aui-control-height-xs")];
    // Every visible card opens its detail, where its other controls are.
    for (const details of await page.locator("[data-tars-card-details]").all()) if (await details.isVisible()) await details.click();
    // Layout heights, so no entering transform skews them.
    const cards = await page.locator("[data-tars-card]").evaluateAll((nodes) => nodes.filter((node) => node.checkVisibility()).map((node) => ({
      id: node.getAttribute("data-tars-card"), waiting: node.getAttribute("data-tars-next-actor") === "you",
      shortcuts: [...node.querySelectorAll<HTMLElement>("[data-tars-shortcut]")].map((shortcut) => ({ height: shortcut.offsetHeight, label: (shortcut.textContent ?? "").trim(), icon: shortcut.querySelectorAll("svg").length })),
      primaries: [...node.querySelectorAll<HTMLElement>("[data-tars-card-primary]")].map((primary) => primary.offsetHeight),
      others: [...node.querySelectorAll<HTMLElement>("[data-tars-card-actions] button")].map((button) => ({ height: button.offsetHeight, confirm: button.getAttribute("data-tars-action") === "confirm",
        name: button.getAttribute("aria-label") ?? button.textContent ?? "" })),
    })));
    expect(cards.length).toBeGreaterThan(4);
    for (const card of cards) {
      // Shortcuts are labelled controls on the in-surface rung, each with one leading icon.
      for (const shortcut of card.shortcuts) {
        expect(Math.abs(shortcut.height - secondary), card.id!).toBeLessThanOrEqual(0.5);
        expect(shortcut.label.length, card.id!).toBeGreaterThan(0);
        expect(shortcut.icon, card.id!).toBe(1);
      }
      // At most one action under the line: the decision rung while it waits on the user, the in-surface rung otherwise.
      expect(card.primaries.length, card.id!).toBeLessThanOrEqual(1);
      for (const height of card.primaries) expect(Math.abs(height - (card.waiting ? decision : secondary)), card.id!).toBeLessThanOrEqual(0.5);
      for (const other of card.others) {
        expect(Math.abs(other.height - (other.confirm ? decision : secondary)), card.id!).toBeLessThanOrEqual(0.5);
        expect(other.name.trim().length).toBeGreaterThan(0);
      }
    }
    // A bare "2/3" is read as the stage it counts.
    const count = page.locator("[data-tars-monitor-count]").first();
    await expect(count.locator("span").last()).toHaveText(/\d/);
    expect(await count.evaluate((node) => node.textContent!.length > node.getAttribute("data-tars-monitor-count")!.length)).toBe(true);
    // Hovering the menu trigger names it.
    const more = page.locator("[data-tars-more-actions]").first();
    await more.scrollIntoViewIfNeeded();
    await more.hover();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await page.mouse.move(0, 0);
  });
}

test("the tray keeps its own type sizes whatever the conversation's text size", async ({ page }) => {
  const view = await openGallery(page, { lang: "en", theme: "light", width: 1440 });
  const sizes = () => page.locator("[data-tars-tray]").evaluate((tray) => [...tray.querySelectorAll("h3, p, span, button")].slice(0, 200)
    .map((node) => getComputedStyle(node).fontSize).join(","));
  const before = await sizes();
  // The conversation's type scale (`chat-type.stylex.ts`), which its column sets from the chat font size.
  await view.evaluate((node) => {
    for (const step of ["body", "secondary", "meta"]) (node as HTMLElement).style.setProperty(`--chat-type-${step}`, "40px");
  });
  expect(await sizes()).toBe(before);
});

test("a card and the one-line tray open the request they name", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars&requests=queue&lang=en");
  const billing = page.locator('[data-tars-card="requests-billing"]');
  await expect(billing.locator("[data-tars-request-count]")).toHaveAttribute("data-tars-request-count", "3");
  await expect(billing.locator("[data-tars-card-next]")).toContainText("Which base branch should the fix target?");
  await billing.locator('[data-tars-card-primary="answer"]').click();
  const current = page.locator("[data-tars-dock-item]:not([hidden])");
  await expect(current).toContainText("Which base branch should the fix target?");
  await page.locator("[data-tars-collapse]").click();
  const jump = page.locator("[data-tars-quick-answer]");
  await expect(jump).toContainText("Answer 4");
  await jump.click();
  await expect(current).toContainText("Migrate the invoices table");
  await expect(page.locator("[data-tars-action-record]")).toHaveCount(0);
});

test("with no questions, compact mode shows the last changed work and keeps the header contained", async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 900 });
  await page.goto("/?stavePreview=tars&lang=ko&theme=dark");
  await page.locator("[data-tars-collapse]").click();
  const latest = page.locator("[data-tars-latest-work]");
  await expect(latest).toHaveAttribute("data-tars-latest-work", "preview-responsibility");
  await expect(latest).toContainText("·");
  expect(await latest.evaluate((node) => node.getBoundingClientRect().right <= innerWidth && getComputedStyle(node).textOverflow === "ellipsis")).toBe(true);
});

test("compact mode takes focus back to the opener and opens the pending request without approving it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars&requests=approval&lang=en");
  const tray = page.locator("[data-tars-tray-panel]");
  const indicator = page.locator("[data-tars-tray-indicator]").locator("xpath=ancestor::button");
  await tray.locator("[data-tars-collapse]").click();
  await expect(tray).toBeHidden();
  await expect(indicator).toBeFocused();
  await page.keyboard.press("Tab");
  const jump = page.locator("[data-tars-quick-answer]");
  await expect(jump).toBeFocused();
  await expect.poll(() => jump.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-tars-agent-request]")).toHaveAttribute("data-tars-agent-request-state", "waiting");
  await expect(page.locator("[data-tars-action-record]")).toHaveCount(0);
  await indicator.click();
  await expect(tray).toBeVisible();
  await expect(jump).toHaveCount(0);
});

for (const lang of ["en", "ko"]) for (const theme of ["light", "dark"]) for (const width of [1440, 390]) {
  test(`project groups preserve rows, queue and lane controls (${lang}/${theme}/${width})`, async ({ page }) => {
    test.setTimeout(60_000);
    await openTray(page, { fixture: "tray", lang, theme, width });
    await page.evaluate((width) => { document.documentElement.dataset.uiDensity = width < 1088 ? "compact" : "regular"; }, width);
    const toggle = page.locator("[data-tars-group-projects]");
    await expect(page.locator('[data-tars-tray-toolbar]')).toHaveCount(0);
    const title = page.getByRole('heading', { name: lang === 'ko' ? '맡긴 일' : 'Work', exact: true });
    const toolGeometry = await toggle.evaluate((node, title) => {
      const icon = node.querySelector('svg')!.getBoundingClientRect();
      const control = node.getBoundingClientRect();
      const heading = (title as HTMLElement).getBoundingClientRect();
      const text = [...node.querySelectorAll('span')].filter((span) => span.textContent?.trim()).map((span) => span.getBoundingClientRect());
      return { height: control.height, width: control.width, iconWidth: icon.width, iconHeight: icon.height, center: (icon.top + icon.bottom - control.top - control.bottom) / 2,
        titleCenter: (heading.top + heading.bottom - control.top - control.bottom) / 2, afterTitle: control.left >= heading.right,
        visibleText: text.some((box) => box.width > 1 && box.height > 1) };
    }, await title.elementHandle());
    expect(Math.abs(toolGeometry.height - await tokenPx(page, '--aui-control-height-sm'))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(toolGeometry.width - toolGeometry.height)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(toolGeometry.iconWidth - await tokenPx(page, '--aui-control-icon-size-md'))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(toolGeometry.iconHeight - toolGeometry.iconWidth)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(toolGeometry.center)).toBeLessThanOrEqual(1);
    expect(Math.abs(toolGeometry.titleCenter)).toBeLessThanOrEqual(1);
    expect(toolGeometry.afterTitle).toBe(true);
    expect(toolGeometry.visibleText).toBe(false);
    const idle = await toggle.evaluate((node) => getComputedStyle(node).backgroundColor);
    const before = await page.locator("[data-tars-card]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-tars-card")).sort());
    await toggle.focus();
    // A popover can initially autofocus this control without keyboard modality.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(toggle).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveCount(1);
    await expect(page.getByRole('tooltip')).toContainText(lang === 'ko' ? '프로젝트별로 묶기' : 'Group by project');
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => toggle.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(idle);
    await page.keyboard.press('Tab');
    await expect(toggle).not.toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(toggle).toBeFocused();
    const group = page.locator('[data-tars-tray-lane="needsYou"] [data-tars-project]').first();
    await expect(group).toBeVisible();
    const trigger = group.locator(':scope > button');
    const geometry = await trigger.evaluate((node) => {
      const [icon, label, count] = [...node.children];
      const box = (element: Element) => element.getBoundingClientRect();
      return { gap: box(label!).left - box(icon!).right, center: (box(icon!).top + box(icon!).bottom - box(label!).top - box(label!).bottom) / 2,
        right: box(count!).right, container: box(node).right, shrink: getComputedStyle(icon!).flexShrink };
    });
    expect(Math.abs(geometry.gap - await tokenPx(page, "--aui-space-8"))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(geometry.center)).toBeLessThanOrEqual(1);
    expect(geometry.shrink).toBe("0");
    expect(geometry.right).toBeLessThanOrEqual(geometry.container);
    const after = await page.locator("[data-tars-card]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-tars-card")).sort());
    expect(after).toEqual(before);
    await trigger.click();
    await expect(group.locator('[data-tars-card]').first()).toBeHidden();
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(group.locator('[data-tars-card]').first()).toBeVisible();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => toggle.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(idle);
    await expect(page.locator('[data-tars-project]')).toHaveCount(0);
    expect(await page.locator("[data-tars-card]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-tars-card")).sort())).toEqual(before);
    // A one-line pinned tray remembers grouping. A dismissed popover starts fresh.
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-tars-tray-indicator]').click();
    await expect(toggle).toHaveCount(0);
    await page.locator('[data-tars-tray-indicator]').click();
    await expect(toggle).toHaveAttribute('aria-pressed', width < POPOVER_BELOW ? 'false' : 'true');
  });
}

test("project grouping keeps global queue moves, output ownership and clearing through filtering", async ({ page }) => {
  await openTray(page, { fixture: "tray", lang: "en", theme: "light", width: 1440 });
  // Mount the real tray with controlled snapshots to exercise ownership and refresh boundaries without a provider.
  await page.evaluate(async () => {
    // Use the app's loaded runtime when the dependency cache is outside the workspace.
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const reactModule = await import(moduleUrl("react"));
    const { createElement, Fragment } = reactModule.default ?? reactModule;
    const clientModule = await import(moduleUrl("react-dom_client"));
    const { createRoot } = clientModule.default ?? clientModule;
    // @ts-expect-error browser imports use Vite's served source URLs
    const { TarsTray, TarsTrayGroupingButton, TarsOutputsButton } = await import("/src/components/tars/TarsTray.tsx");
    // @ts-expect-error browser imports use Vite's served source URLs
    const { buildTarsTray } = await import("/src/lib/tars/tray-model.ts");
    // @ts-expect-error browser imports use Vite's served source URLs
    const { buildTarsTrayFixtures } = await import("/src/dev/tars-preview/tars-fixtures.ts");
    // @ts-expect-error browser imports use Vite's served source URLs
    const { useAppStore } = await import("/src/store/app.store.ts");
    const f = buildTarsTrayFixtures(new Date());
    const base = f.responsibilities[0];
    const rows = [
      { ...base, id: "a", state: "running", repositoryPath: "/tmp/alpha" },
      { ...base, id: "b", state: "running", repositoryPath: "/tmp/beta" },
      { ...base, id: "q1", state: "queued", priority: 90, repositoryPath: "/tmp/beta" },
      { ...base, id: "q2", state: "queued", priority: 50, repositoryPath: "/tmp/alpha" },
      { ...base, id: "done", state: "completed", repositoryPath: "/tmp/alpha" },
    ];
    useAppStore.setState({ recentRepositories: [{ repositoryPath: "/tmp/alpha", repositoryName: "Known project", lastOpenedAt: new Date().toISOString(), defaultBranch: "main", workspaces: [], activeWorkspaceId: "", workspaceBranchById: {}, workspacePathById: {}, workspaceDefaultById: {} }] });
    document.querySelector('[data-testid="tars-view"]')?.remove();
    const host = document.createElement("div");
    host.style.width = "390px";
    document.body.append(host);
    const root = createRoot(host);
    let filtered = false;
    let cleared = false;
    let grouped = false;
    const log = (value: string) => { host.dataset.action = value; };
    const renderTray = (grouped: boolean) => createElement(TarsTray, { grouped,
      model: buildTarsTray({ responsibilities: rows.filter((row) => (!filtered || row.id !== "a") && (!cleared || row.id !== "done")), attentionItems: [], runs: {} }),
      actions: { busy: false, onAct: (_row: unknown, op: string) => log(op), onMove: (row: { id: string }, move: { direction: string }) => log(`${row.id}:${move.direction}`),
        onConfirm: () => {}, onOpenTask: () => {}, onShowInBridge: () => {}, onOpenSide: (target: { responsibilityId: string }) => log(target.responsibilityId) },
      clearing: { busy: false, done: { clearable: cleared ? 0 : 1, hidden: cleared ? 1 : 0, onUndo: cleared ? () => { cleared = false; render(); } : null }, outputs: { clearable: 0, hidden: 0, onUndo: null },
        onClear: () => { cleared = true; render(); } },
    });
    const outputs = [{ kind: "changes", responsibilityId: "a", title: "Owned output", files: 1 }, { kind: "changes", responsibilityId: "missing", title: "Unknown output", files: 2 }];
    const render = () => root.render(createElement(Fragment, null,
      createElement(TarsOutputsButton, { outputs, grouped, onOpenSide: (target: { responsibilityId: string }) => log(target.responsibilityId),
        pathOf: (output: { responsibilityId: string }) => rows.find((row) => row.id === output.responsibilityId)?.repositoryPath }),
      createElement(TarsTrayGroupingButton, { grouped, onChange: (next: boolean) => { grouped = next; render(); } }), renderTray(grouped)));
    const filter = document.createElement("button");
    filter.textContent = "Apply fixture filter";
    filter.onclick = () => { filtered = !filtered; render(); };
    document.body.append(filter);
    render();
  });
  await page.locator('[data-tars-group-projects]').click();
  const running = page.locator('[data-tars-tray-lane="running"]');
  await expect(running.locator('[data-tars-project]')).toHaveCount(2);
  await expect(running.locator('[data-tars-project]').first().locator(':scope > button')).toContainText("Known project");
  expect(await page.locator('[data-tars-queue-item]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-tars-queue-item')))).toEqual(["q1", "q2"]);
  await expect(page.locator('[data-tars-project] [data-tars-queue-item]')).toHaveCount(0);
  await page.locator('[data-tars-queue-grip="q2"]').focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(page.locator('[data-action]')).toHaveAttribute("data-action", "q2:earlier");
  // The outputs list groups by project too, and an output whose work is gone sits under the unknown project.
  await page.locator("[data-tars-outputs-button]").click();
  await expect(page.locator('[data-tars-outputs-panel] [data-tars-project="unknown"]')).toContainText('Unknown project');
  await page.locator('[data-tars-outputs-panel] [data-tars-output]').first().locator('button').click();
  await expect(page.locator('[data-action]')).toHaveAttribute("data-action", "a");
  await expect(page.locator("[data-tars-outputs-panel]")).toBeHidden();
  await expect(page.locator('[data-tars-card="done"]')).toBeVisible();
  await page.locator('[data-tars-lane-clear="done"]').click();
  await expect(page.locator('[data-tars-card="done"]')).toHaveCount(0);
  await page.locator('[data-tars-lane-undo="done"]').click();
  await expect(page.locator('[data-tars-card="done"]')).toBeVisible();
  await page.getByRole('button', { name: 'Apply fixture filter' }).click();
  await expect(page.locator('[data-tars-card="a"]')).toHaveCount(0);
  await expect(running.locator('[data-tars-card]')).toHaveCount(3);
  await page.getByRole('button', { name: 'Apply fixture filter' }).click();
  await expect(running.locator('[data-tars-card]')).toHaveCount(4);
});


for (const theme of ["light", "dark"]) for (const lang of ["en", "ko"]) for (const density of ["regular", "compact"]) {
  test(`Tars model selection stays below its branch and inside the card (${theme}/${lang}/${density})`, async ({ page }) => {
    for (const width of [560, 1600]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`/?stavePreview=tars&tray=true&theme=${theme}&lang=${lang}&density=${density}`);
      await page.evaluate(() => document.fonts.ready);
      if (width < 1088) await page.locator("[data-tars-tray-indicator]").click();
      const card = page.locator('[data-tars-card="billing"]');
      // The model is in the card's detail, under its branch.
      await card.locator("[data-tars-card-details]").click();
      const model = card.locator("[data-tars-model-selection]");
      await expect(model).toContainText("GPT-6.1 Sol");
      await expect(model).toContainText(" · ");
      await model.scrollIntoViewIfNeeded();
      const boxes = await card.evaluate((node) => {
        const line = node.querySelector("[data-tars-model-selection]")!;
        const branch = node.querySelector("[data-tars-branch]")!;
        const model = line.getBoundingClientRect(), source = branch.getBoundingClientRect(), card = node.getBoundingClientRect();
        return { left: model.left, right: model.right, top: model.top, branchLeft: source.left, branchBottom: source.bottom,
          cardLeft: card.left, cardRight: card.right, overflow: line.scrollWidth - line.clientWidth };
      });
      // Subpixel font/layout rounding is allowed; the line belongs to the same metadata column.
      expect(Math.abs(boxes.left - boxes.branchLeft)).toBeLessThanOrEqual(1);
      expect(boxes.top).toBeGreaterThanOrEqual(boxes.branchBottom - 1);
      expect(boxes.left).toBeGreaterThanOrEqual(boxes.cardLeft);
      expect(boxes.right).toBeLessThanOrEqual(boxes.cardRight + 1);
      expect(boxes.overflow).toBeLessThanOrEqual(1);
      await expect(page.locator('[data-tars-card="release"] [data-tars-model-selection]')).toHaveCount(0);
    }
  });
}
