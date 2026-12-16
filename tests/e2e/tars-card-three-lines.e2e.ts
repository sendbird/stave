import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * A Tars work card reads in three lines on the real components in the Tars
 * preview: its title, which opens the work's task; one line that says who does
 * what next; then the shortcuts to what the work made and the one button that
 * line calls for. Everything else is the card's detail, which the chevron
 * beside the title opens. The same work's progress is not repeated in the
 * conversation or above the composer.
 */

const POPOVER_BELOW = 1088;

/**
 * The cases, by fixture: `work` has a decision to confirm, running, queued and
 * user-held work; `outputs` blocked work; `gallery` work finished with a pull
 * request. `actor` is who the line names; `controls` every control a folded
 * card shows, in order.
 */
const CASES = [
  { fixture: "tray=true&live=true&queued=true", id: "release", lane: "needsYou", actor: "you", next: "confirm", controls: ["title", "manage", "details", "shortcut:workspace", "confirm"] },
  { fixture: "tray=true&live=true&queued=true", id: "billing", lane: "running", actor: "tars", next: "working", controls: ["title", "manage", "details", "shortcut:workspace"] },
  // Work the user took over is in progress, with the way back as its one button.
  { fixture: "tray=true&live=true&queued=true", id: "migration", lane: "running", actor: "waiting", next: "takenOver", controls: ["title", "manage", "details", "shortcut:workspace", "handBack"] },
  // Queued work has no task yet: its title is text, and it has nothing to link to.
  { fixture: "tray=true&live=true&queued=true", id: "search-index", lane: "running", actor: "waiting", next: "queueCapacity", controls: ["manage", "details", "startNow"] },
  { fixture: "outputs=true", id: "search", lane: "needsYou", actor: "you", next: "unmet", controls: ["title", "manage", "details", "shortcut:changes", "shortcut:workspace", "openReport"] },
  { fixture: "gallery=true", id: "docs", lane: "done", actor: "done", next: "donePullRequest", controls: ["title", "manage", "details", "shortcut:pullRequest", "shortcut:workspace", "openPullRequest"] },
] as const;

const ACTOR_WORD = { en: { you: "You", tars: "Tars", waiting: "Waiting", done: "Done" }, ko: { you: "나", tars: "Tars", waiting: "대기", done: "끝남" } } as const;

async function openTray(page: Page, query: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/?stavePreview=tars&${query}`);
  const view = page.getByTestId("tars-view");
  await expect(view.locator("[data-tars-tray-indicator]")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  if (width < POPOVER_BELOW) await view.locator("[data-tars-tray-indicator]").click();
  await expect(page.locator("[data-tars-tray]")).toBeVisible();
  // Measure after the popover's entry transform, not its initial scaled frame.
  if (width < POPOVER_BELOW) await page.waitForFunction(() => {
    const popup = document.querySelector("[data-tars-tray]")?.closest(".atelier-motion-dropdown");
    return !popup || popup.getAnimations().every((animation) => animation.playState !== "running");
  });
  return view;
}

/** What a folded card shows: its visible rows from top to bottom, and its visible controls. */
async function measure(card: Locator) {
  await card.scrollIntoViewIfNeeded();
  return card.evaluate((node) => {
    const visible = (element: Element) => element.checkVisibility() && element.getBoundingClientRect().height > 0;
    const box = (element: Element) => element.getBoundingClientRect();
    const middle = (element: Element) => (box(element).top + box(element).bottom) / 2;
    const rows = [...node.children].filter(visible).map((child) => ({ top: box(child).top, bottom: box(child).bottom }));
    const title = node.querySelector("[data-tars-card-title]");
    const line = node.querySelector("[data-tars-card-next] p");
    const who = node.querySelector("[data-tars-next-who]");
    const primary = node.querySelector("[data-tars-card-primary]");
    const shortcuts = [...node.querySelectorAll("[data-tars-shortcut]")].filter(visible);
    const controls = [...node.querySelectorAll("button, a")].filter(visible);
    const name = (control: Element) => control.hasAttribute("data-tars-card-title") ? "title" : control.hasAttribute("data-tars-card-details") ? "details"
      : control.hasAttribute("data-tars-more-actions") ? "manage" : control.hasAttribute("data-tars-queue-grip") ? "grip" : control.getAttribute("data-tars-card-primary")
      ?? (control.getAttribute("data-tars-shortcut") ? `shortcut:${control.getAttribute("data-tars-shortcut")}` : "other");
    return {
      rows: rows.length,
      ordered: rows.every((row, index) => index === 0 || row.top >= rows[index - 1]!.bottom - 0.5),
      controls: controls.map(name),
      // Every control says what it is: a visible label, or a name for the one icon button.
      named: controls.every((control) => Boolean((control.textContent ?? "").trim() || control.getAttribute("aria-label"))),
      titleText: title?.textContent?.trim() ?? "",
      titleKind: title?.getAttribute("data-tars-card-title") ?? "",
      lineText: line?.textContent?.trim() ?? "",
      who: who?.textContent ?? "",
      lineLines: line ? Math.round(box(line).height / Number.parseFloat(getComputedStyle(line).lineHeight)) : 0,
      // The shortcuts share one line, and the one button sits on it or, when the card is too narrow for both, on the line below.
      shortcutsOneLine: shortcuts.every((shortcut) => Math.abs(middle(shortcut) - middle(shortcuts[0]!)) <= 1.5),
      primaryBelowLine: !primary || !line || box(primary).top >= box(line).bottom - 0.5,
      primaryBesideShortcuts: Boolean(primary && shortcuts.length) && Math.abs(middle(primary!) - middle(shortcuts[0]!)) <= 2,
      contained: controls.every((control) => box(control).right <= box(node).right + 0.5 && box(control).left >= box(node).left - 0.5),
      // Nothing a finger has to hit is smaller than the smallest control the design system makes.
      smallest: Math.min(...controls.map((control) => Math.min(box(control).width, box(control).height))),
    };
  });
}

for (const lang of ["en", "ko"] as const) for (const theme of ["light", "dark"] as const) for (const density of ["regular", "compact"] as const) for (const width of [1440, 390] as const) {
  test(`every case reads in three lines · ${lang} · ${theme} · ${density} · ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    let fixture = "";
    for (const entry of CASES) {
      // The gallery is checked once per language and width; its other switches change nothing a card reads.
      if (entry.fixture === "gallery=true" && (theme === "dark" || density === "compact")) continue;
      if (entry.fixture !== fixture) { fixture = entry.fixture; await openTray(page, `${fixture}&lang=${lang}&theme=${theme}&density=${density}`, width); }
      const card = page.locator(`[data-tars-card="${entry.id}"]`);
      await expect(card, entry.id).toBeVisible();
      await expect(card, entry.id).toHaveAttribute("data-tars-lane", entry.lane);
      await expect(card, entry.id).toHaveAttribute("data-tars-next", entry.next);
      await expect(card, entry.id).toHaveAttribute("data-tars-next-actor", entry.actor);
      await expect(card.locator("[data-tars-card-detail]"), entry.id).toBeHidden();
      const shown = await measure(card);
      expect(shown.rows, entry.id).toBe(3);
      expect(shown.ordered, entry.id).toBe(true);
      expect(shown.controls, entry.id).toEqual([...entry.controls]);
      expect(shown.named, entry.id).toBe(true);
      expect(shown.titleText.length, entry.id).toBeGreaterThan(0);
      expect(shown.titleKind, entry.id).toBe(entry.controls.includes("title" as never) ? "link" : "plain");
      // The line begins with who acts, and that word alone is weighted.
      expect(shown.who, entry.id).toBe(ACTOR_WORD[lang][entry.actor]);
      expect(shown.lineText.startsWith(`${ACTOR_WORD[lang][entry.actor]}: `), entry.id).toBe(true);
      expect(shown.lineLines, entry.id).toBeLessThanOrEqual(2);
      expect(shown.shortcutsOneLine, entry.id).toBe(true);
      expect(shown.primaryBelowLine, entry.id).toBe(true);
      if (width === 1440 && entry.controls.some((control) => control.startsWith("shortcut:")) && entry.controls.length > entry.controls.findLastIndex((control) => control.startsWith("shortcut:")) + 1)
        expect(shown.primaryBesideShortcuts, entry.id).toBe(true);
      expect(shown.contained, entry.id).toBe(true);
      expect(shown.smallest, entry.id).toBeGreaterThanOrEqual(20);
    }
  });
}

/** The narrowest width the Tars e2e suite covers (the app declares no minimum window width); the popover tray takes the view's width less its gutters there. */
const NARROWEST = 360;

/** Every card in the tray against the lane it sits in: nothing a card draws may pass the card's edge, and no card may pass its lane's. */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element) => element.getBoundingClientRect();
    const visible = (element: Element) => element.checkVisibility() && box(element).width > 0 && box(element).height > 0;
    const tray = document.querySelector("[data-tars-tray]")!;
    // The tray's scroll container: the pinned column's body or the popover's.
    let scroller: Element = tray.querySelector("[data-tars-tray-list]")!;
    while (scroller.parentElement && getComputedStyle(scroller).overflowY !== "auto") scroller = scroller.parentElement;
    const faults: string[] = [];
    if (scroller.scrollWidth > scroller.clientWidth) faults.push(`tray scrolls sideways by ${scroller.scrollWidth - scroller.clientWidth}px`);
    const cards = [...tray.querySelectorAll("[data-tars-card]")].filter(visible);
    for (const card of cards) {
      const id = card.getAttribute("data-tars-card")!;
      const lane = card.closest("ul")!;
      const inner = Number.parseFloat(getComputedStyle(lane).paddingInlineEnd);
      if (box(card).right > box(lane).right - inner + 0.5 || box(card).left < box(lane).left - 0.5) faults.push(`${id}: the card passes its lane by ${Math.round(box(card).right - (box(lane).right - inner))}px`);
      if (card.scrollWidth > card.clientWidth) faults.push(`${id}: content is ${card.scrollWidth - card.clientWidth}px wider than the card`);
      // The title row keeps its chevron inside, the line its text, the last row its shortcuts and button; open, the detail keeps every control.
      const parts: Array<[string, Element | null]> = [["title", card.querySelector("[data-tars-card-title]")], ["manage", card.querySelector("[data-tars-more-actions]")], ["chevron", card.querySelector("[data-tars-card-details]")],
        ["line", card.querySelector("[data-tars-card-next] p")], ["action", card.querySelector("[data-tars-card-primary]")],
        ...[...card.querySelectorAll("[data-tars-shortcut], [data-tars-card-detail] button, [data-tars-card-detail] a, [data-tars-card-detail] p")].map((node): [string, Element] => ["part", node])];
      const edge = box(card).right - Number.parseFloat(getComputedStyle(card).paddingInlineEnd);
      for (const [name, part] of parts) {
        if (part && visible(part) && box(part).right > edge + 0.5) faults.push(`${id}: ${name} "${(part.textContent ?? "").trim().slice(0, 24)}" passes the card's edge by ${Math.round(box(part).right - edge)}px`);
      }
      const line = card.querySelector("[data-tars-card-next] p")!;
      const lines = Math.round(box(line).height / Number.parseFloat(getComputedStyle(line).lineHeight));
      if (lines > 2) faults.push(`${id}: the line takes ${lines} lines`);
    }
    return { cards: cards.length, faults };
  });
}

for (const lang of ["en", "ko"] as const) for (const density of ["regular", "compact"] as const) for (const width of [390, NARROWEST] as const) {
  test(`every card stays inside its lane, folded and open · ${lang} · ${density} · ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    // Every lane and every state rule at once; the running work under review rows carries the stale-progress line, the longest live sentence.
    await openTray(page, `tray=true&live=true&queue=true&cardStates=true&lang=${lang}&density=${density}`, width);
    await expect(page.locator('[data-tars-card="card-signals"]')).toHaveAttribute("data-tars-next", "working");
    const folded = await overflow(page);
    expect(folded.cards).toBeGreaterThanOrEqual(12);
    expect(folded.faults).toEqual([]);
    for (const details of await page.locator("[data-tars-card] [data-tars-card-details]").all()) await details.click();
    await expect(page.locator('[data-tars-card-open="false"]')).toHaveCount(0);
    // A chevron's box is wider than itself while it turns.
    await page.evaluate(() => Promise.all([...document.querySelectorAll("[data-tars-card-details] svg")].flatMap((node) => node.getAnimations().map((animation) => animation.finished))));
    expect((await overflow(page)).faults).toEqual([]);
  });
}

for (const [lang, width] of [["ko", 390], ["en", 1440]] as const) {
  test(`the tray has exactly three groups, each header counts the cards it shows, and the indicator says the same numbers · ${lang} · ${width}px`, async ({ page }) => {
    // Bridge lists rows for the work that needs the user here; work that runs under review-only rows, waits on a limit or was taken over stays in progress.
    const view = await openTray(page, `tray=true&live=true&cardStates=true&lang=${lang}`, width);
    const lanes = await page.locator("[data-tars-tray-lane]").evaluateAll((nodes) => nodes.map((node) => [
      node.getAttribute("data-tars-tray-lane")!, { count: Number(node.querySelector("[data-tars-lane-count]")!.textContent), cards: node.querySelectorAll("[data-tars-card]").length }]));
    expect(lanes).toEqual([["needsYou", { count: 3, cards: 3 }], ["running", { count: 5, cards: 5 }], ["done", { count: 1, cards: 1 }]]);
    await expect(page.locator("[data-tars-lane-head] h3")).toHaveText(lang === "ko" ? [/^확인 필요\s*3$/, /^진행 중\s*5$/, /^끝난 일\s*1$/] : [/^Needs you\s*3$/, /^In progress\s*5$/, /^Done\s*1$/]);
    // The outputs are no group of the tray; this fixture has none, so their button is not there either.
    await expect(page.locator('[data-tars-tray-lane="outputs"], [data-tars-outputs-button]')).toHaveCount(0);
    // A card's group is who its line names.
    expect(await page.locator("[data-tars-card]").evaluateAll((nodes) => nodes.every((node) => {
      const actor = node.getAttribute("data-tars-next-actor"), lane = node.getAttribute("data-tars-lane");
      return actor === "you" ? lane === "needsYou" : actor === "done" ? lane === "done" : lane === "running";
    }))).toBe(true);
    await expect(view.locator("[data-tars-tray-indicator]")).toHaveText(lang === "ko" ? "확인 필요 3 · 진행 중 5 · 끝난 일 1" : "3 need you · 5 in progress · 1 done");
  });
}

test("the line names who acts in both languages, and only running work moves", async ({ page }) => {
  for (const lang of ["en", "ko"] as const) {
    await openTray(page, `tray=true&live=true&queued=true&lang=${lang}`, 1440);
    for (const [id, actor] of Object.entries({ release: "you", billing: "tars", "search-index": "waiting", migration: "waiting", docs: "done" } as const))
      await expect(page.locator(`[data-tars-card="${id}"] [data-tars-next-who]`), id).toHaveText(ACTOR_WORD[lang][actor]);
  }
  await expect(page.locator('[data-tars-card="release"] [data-tars-card-next] p')).toHaveText("나: Tars의 재개 제안 확인");
  await expect(page.locator('[data-tars-card="billing"] [data-tars-card-next] [data-motion="moving"]')).toHaveCount(1);
  await expect(page.locator('[data-tars-card="search-index"] [data-tars-card-next] [data-motion="moving"]')).toHaveCount(0);
  // Work the user took over wears the neutral waiting mark, never the warning one, and keeps Hand back as its action.
  const taken = page.locator('[data-tars-card="migration"]');
  await expect(taken).toHaveAttribute("data-tars-lane", "running");
  await expect(taken.locator('[data-tars-card-next] [data-state="waiting"]')).toHaveCount(1);
  await expect(taken.locator('[data-tars-card-next] [data-state="halted"]')).toHaveCount(0);
  await expect(taken.locator('[data-tars-card-primary="handBack"]')).toBeVisible();
});

test("cases beyond the lanes read right: on hold, a helper's request, review-only rows, a question about a ready result, work being prepared", async ({ page }) => {
  test.setTimeout(90_000);
  const cases = [
    { id: "card-hold", lane: "running", actor: "waiting", rows: 3, controls: ["title", "manage", "details", "shortcut:workspace"] },
    { id: "card-helper", lane: "needsYou", actor: "you", rows: 3, controls: ["title", "manage", "details", "shortcut:workspace", "openTask"] },
    // A pull request ready to merge and a quiet turn are Bridge's review rows: the work still runs.
    { id: "card-signals", lane: "running", actor: "tars", rows: 3, controls: ["title", "manage", "details", "shortcut:workspace"] },
    { id: "card-question", lane: "needsYou", actor: "you", rows: 3, controls: ["title", "manage", "details", "shortcut:workspace", "answer"] },
    // Work that has not started has no task to open, no workspace to go to and no button: two lines.
    { id: "card-preparing", lane: "running", actor: "tars", rows: 2, controls: ["manage", "details"] },
  ] as const;
  for (const lang of ["en", "ko"] as const) for (const width of [1440, 390] as const) {
    await openTray(page, `tray=true&cardStates=true&lang=${lang}`, width);
    for (const entry of cases) {
      const card = page.locator(`[data-tars-card="${entry.id}"]`);
      await expect(card, entry.id).toHaveAttribute("data-tars-lane", entry.lane);
      await expect(card, entry.id).toHaveAttribute("data-tars-next-actor", entry.actor);
      const shown = await measure(card);
      expect(shown.rows, entry.id).toBe(entry.rows);
      expect(shown.controls, entry.id).toEqual([...entry.controls]);
      expect(shown.who, entry.id).toBe(ACTOR_WORD[lang][entry.actor]);
      expect(shown.lineLines, entry.id).toBeLessThanOrEqual(2);
      expect(shown.contained, entry.id).toBe(true);
    }
    const line = (id: string) => page.locator(`[data-tars-card="${id}"] [data-tars-card-next] p`);
    if (lang === "ko") {
      await expect(line("card-question")).toHaveText("나: 질문에 답변 — “모바일에서도 저장된 카드를 맨 앞에 둘까요?”");
      await expect(line("card-preparing")).toHaveText("Tars: 워크스페이스 준비 중");
      continue;
    }
    // On hold says when it resumes; a request and a question say themselves.
    await expect(line("card-hold")).toContainText("Waiting: provider limit resets ");
    await expect(line("card-helper")).toHaveText("You: approve Bash: bun run db:migrate --target invoices");
    await expect(line("card-question")).toHaveText("You: answer “Should the saved card stay first on mobile too?”");
    await expect(line("card-preparing")).toHaveText("Tars: preparing the workspace");
  }
});

/** Replaces the store's task navigation with a recorder, and returns what it was last asked to open. */
async function recordOpenedTask(page: Page) {
  await page.evaluate(async () => {
    const storeUrl = performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")!.name;
    const { useAppStore } = await import(storeUrl);
    useAppStore.setState({ focusTaskAttention: async ({ stayOnSurface: _stayOnSurface, ...target }: Record<string, unknown>) => {
      (window as unknown as { tarsOpened: unknown }).tarsOpened = target;
    } });
  });
  return () => page.evaluate(() => (window as unknown as { tarsOpened?: { taskId: string; workspaceId: string } }).tarsOpened ?? null);
}

test("the title opens the work's own task, by click and by keyboard; Open task on a card that waits on a helper opens the helper's task", async ({ page }) => {
  await openTray(page, "tray=true&cardStates=true&lang=en", 1440);
  const opened = await recordOpenedTask(page);
  const card = page.locator('[data-tars-card="card-helper"]');
  await card.locator('[data-tars-card-primary="openTask"]').click();
  await expect.poll(opened).toMatchObject({ taskId: "task-card-helper-child", workspaceId: "exec-card-helper-child" });
  const title = card.locator('[data-tars-card-title="link"]');
  await expect(title).toHaveText("Migrate the invoices table");
  await title.click();
  await expect.poll(opened).toMatchObject({ taskId: "task-card-helper", workspaceId: "exec-card-helper" });
  // The title is a button in the tab order; Enter follows it and never opens the detail.
  const other = page.locator('[data-tars-card="card-question"]');
  await other.locator('[data-tars-card-title="link"]').focus();
  await page.keyboard.press("Enter");
  await expect.poll(opened).toMatchObject({ taskId: "task-card-question", workspaceId: "exec-card-question" });
  await expect(other.locator("[data-tars-card-detail]")).toBeHidden();
  // Work whose task does not exist yet shows its title as text, with nothing to follow.
  const preparing = page.locator('[data-tars-card="card-preparing"]');
  await expect(preparing.locator('[data-tars-card-title="plain"]')).toHaveText("Add retries to the webhook sender");
  await expect(preparing.locator("[data-tars-open-task], [data-tars-card-shortcuts]")).toHaveCount(0);
});

for (const [lang, theme, width] of [["en", "light", 1440], ["ko", "dark", 390]] as const) {
  test(`a work chip in the conversation still opens the work beside it, and its icon button opens the task · ${lang} · ${theme} · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=tars&outputs=true&lang=${lang}&theme=${theme}`);
    const view = page.getByTestId("tars-view");
    await expect(view.locator("[data-tars-tray-indicator]")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const opened = await recordOpenedTask(page);
    const pair = view.locator("[data-tars-record-work-pair]").filter({ hasText: "Show the saved card first at checkout" }).first();
    const chip = pair.locator('[data-tars-record-open="checkout"]');
    const task = pair.locator('[data-tars-record-open-task="checkout"]');
    await expect(task).toHaveAccessibleName(lang === "ko" ? "작업 열기: Show the saved card first at checkout" : "Open task: Show the saved card first at checkout");
    // One pill: the icon button follows the chip on its line, at its height, and is wide enough to hit.
    expect(await pair.evaluate((node) => {
      const [lead, icon] = [...node.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
      return { level: Math.abs(lead!.top - icon!.top) <= 0.5 && Math.abs(lead!.height - icon!.height) <= 0.5, joined: Math.abs(icon!.left - lead!.right) <= 1.5, wide: icon!.width >= icon!.height - 0.5 };
    })).toEqual({ level: true, joined: true, wide: true });
    await task.hover();
    await expect(page.getByRole("tooltip")).toHaveText(lang === "ko" ? "작업 열기: Show the saved card first at checkout" : "Open task: Show the saved card first at checkout");
    await page.mouse.move(0, 0);
    // The icon opens the task and leaves the side view shut.
    await chip.focus();
    await page.keyboard.press("Tab");
    await expect(task).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(opened).toMatchObject({ taskId: "task-checkout" });
    await expect(view.locator("[data-tars-side-view]")).toHaveCount(0);
    // The chip itself keeps opening the work beside the conversation.
    await chip.click();
    await expect(page.locator("[data-tars-side-view]")).toBeVisible();
  });
}

for (const width of [1440, 390] as const) {
  test(`the shortcuts are labelled links to the pull request, the changes and the workspace, shown only when there is a target · ${width}px`, async ({ page }) => {
    await openTray(page, "gallery=true&lang=en", width);
    const published = page.locator('[data-tars-card="result-published"]');
    const shortcuts = published.locator("[data-tars-card-shortcuts]");
    await expect(shortcuts).toHaveAttribute("aria-label", /^Shortcuts for /);
    // The pull request is a real link that opens outside Stave.
    const pullRequest = shortcuts.locator('a[data-tars-shortcut="pullRequest"]');
    await expect(pullRequest).toHaveText("PR #57");
    await expect(pullRequest).toHaveAttribute("href", /^https:\/\//);
    await expect(shortcuts.locator('button[data-tars-shortcut="changes"]')).toHaveText(/changed files?$/);
    await expect(shortcuts.locator('button[data-tars-shortcut="workspace"]')).toHaveText("Workspace");
    // Work with no pull request and no recorded change has neither link.
    const plain = page.locator('[data-tars-card="gallery-onboarding"]');
    await expect(plain.locator("[data-tars-shortcut]")).toHaveCount(1);
    await expect(plain.locator('[data-tars-shortcut="workspace"]')).toBeVisible();
    // Each is reachable by keyboard, in reading order after the chevron.
    await published.locator("[data-tars-card-details]").focus();
    for (const name of ["pullRequest", "changes", "workspace"]) {
      await page.keyboard.press("Tab");
      await expect(shortcuts.locator(`[data-tars-shortcut="${name}"]`)).toBeFocused();
    }
    // Changes opens the side view on the work's changes.
    await shortcuts.locator('[data-tars-shortcut="changes"]').click();
    await expect(page.locator('[data-tars-side-view][data-tars-side-kind="changes"], [data-tars-side-view="changes"]').first()).toBeVisible();
  });
}

test("the workspace shortcut goes to the workspace the work runs in", async ({ page }) => {
  await openTray(page, "tray=true&cardStates=true&lang=en", 1440);
  await page.evaluate(async () => {
    const storeUrl = performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")!.name;
    const { useAppStore } = await import(storeUrl);
    // The navigation resolves the workspace against the registered projects, so the fixture registers the one the work runs in.
    const state = useAppStore.getState();
    const workspace = { id: "exec-card-hold", name: "pricing-copy", updatedAt: new Date().toISOString() };
    useAppStore.setState({
      recentRepositories: [{ ...(state.recentRepositories[0] ?? {}), repositoryPath: state.repositoryPath, workspaces: [workspace] }],
      workspaces: [...state.workspaces, workspace],
      refreshWorkspaces: async () => {},
      exitToWorkspace: () => {},
      switchWorkspace: async ({ workspaceId }: { workspaceId: string }) => {
        (window as unknown as { tarsWorkspace: string }).tarsWorkspace = workspaceId;
        useAppStore.setState({ activeWorkspaceId: workspaceId });
      },
    });
  });
  await page.locator('[data-tars-card="card-hold"] [data-tars-shortcut="workspace"]').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { tarsWorkspace?: string }).tarsWorkspace ?? null)).toBe("exec-card-hold");
});

test("the chevron opens the detail by click and by keyboard, and everything that left the card is there", async ({ page }) => {
  await openTray(page, "tray=true&live=true&queued=true&lang=en", 1440);
  const card = page.locator('[data-tars-card="billing"]');
  const chevron = card.locator("[data-tars-card-details]");
  const detail = card.locator("[data-tars-card-detail]");
  await expect(chevron).toHaveAccessibleName("Details of Fix the billing export on empty invoice lists");
  await expect(chevron).toHaveAttribute("aria-expanded", "false");
  await chevron.focus();
  await page.keyboard.press("Enter");
  await expect(chevron).toHaveAttribute("aria-expanded", "true");
  await expect(detail).toBeVisible();
  expect(await chevron.getAttribute("aria-controls")).toBe(await detail.getAttribute("id"));
  // Owner, helpers, branch, model, stages, the goal, the timeline and the secondary controls; no turns left.
  await expect(detail.locator("[data-tars-facts]")).toHaveText("2 helpers working");
  await expect(detail).not.toContainText("Owner: Tars");
  await expect(detail.locator("[data-tars-branch]")).toBeVisible();
  // This stream has no linked model selection. Known selections are checked in the tray layout suite.
  await expect(detail.locator("[data-tars-model-selection]")).toHaveCount(0);
  await expect(detail).not.toContainText("Checking model");
  await expect(card.locator("[data-tars-card-next]")).toContainText("Cause, attempt 2");
  await expect(detail.locator("[data-tars-monitor-step]")).toHaveCount(0);
  await expect(detail.locator("[data-run-segments]")).toBeVisible();
  await expect(detail.locator("[data-tars-monitor-count]")).toBeVisible();
  await expect(detail.locator("[data-tars-goal]")).toBeVisible();
  await expect(detail.locator("[data-tars-goal]")).toHaveAttribute("data-tars-goal", "implementation");
  await expect(detail.locator("[data-tars-recent-progress]")).toHaveCount(0);
  await expect(detail.locator("[data-tars-monitor-timeline]")).toHaveText("Timeline");
  await expect(detail.locator("[data-tars-select-work]")).toBeVisible();
  await expect(detail.locator("[data-tars-monitor-brief]")).toBeVisible();
  await expect(detail.locator("[data-tars-monitor-timeline]")).toBeVisible();
  // The task is the title's to open, so the detail repeats no Open task button.
  await expect(detail.getByRole("button", { name: "Open task", exact: true })).toHaveCount(0);
  // All run controls are reachable from the card header.
  await card.locator("[data-tars-more-actions]").click();
  await expect(page.getByRole("menuitem", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Take over" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Cancel work" })).toBeVisible();
  await page.keyboard.press("Escape");
  // The detail's controls stay inside the card, and the three lines stay on top.
  const geometry = await card.evaluate((node) => {
    const box = (element: Element) => element.getBoundingClientRect();
    const detail = node.querySelector("[data-tars-card-detail]")!;
    return { linesAbove: box(node.querySelector("[data-tars-card-foot]")!).bottom <= box(detail).top + 0.5,
      inside: [...detail.querySelectorAll("button")].every((button) => box(button).right <= box(node).right + 0.5) };
  });
  expect(geometry).toEqual({ linesAbove: true, inside: true });
  await chevron.click();
  await expect(detail).toBeHidden();
  await expect(chevron).toHaveAttribute("aria-expanded", "false");
});

test("a queued card keeps its reorder grip on the line and its queue moves in Manage", async ({ page }) => {
  await openTray(page, "tray=true&queue=true&lang=en", 1440);
  const card = page.locator('[data-tars-card="queue-search"]');
  await expect(card).toHaveAttribute("data-tars-next", "queueTurn");
  const shown = await measure(card);
  expect(shown.rows).toBe(3);
  expect(shown.controls).toEqual(["manage", "details", "grip", "startNow"]);
  expect(shown.titleKind).toBe("plain");
  await expect(card.locator("[data-tars-card-detail]")).toBeHidden();
  await card.locator("[data-tars-more-actions]").click();
  await expect(page.getByRole("menuitem", { name: "Do first" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Do later" })).toBeVisible();
});

test("a card's progress is not repeated in the conversation or above the composer", async ({ page }) => {
  await openTray(page, "tray=true&live=true&lang=en", 1440);
  const view = page.getByTestId("tars-view");
  // The card is the one place that says what the running work is doing: its line names the stage, its detail the live activity.
  const card = page.locator('[data-tars-card="billing"]');
  await expect(card.locator("[data-tars-card-next] p")).toHaveText("Tars: on stage Cause, attempt 2");
  await card.locator("[data-tars-card-details]").click();
  await expect(card.locator("[data-tars-card-detail] [data-tars-live-line]")).toContainText("Running the tests");
  // The conversation keeps the delegation as a record: its title, no state, stage count or live line.
  const flow = view.locator('[data-tars-flow="billing"]');
  await expect(flow).toBeVisible();
  await expect(flow).toHaveText("Fix the billing export on empty invoice lists");
  await expect(flow.locator("[data-tars-live-line], [data-state]")).toHaveCount(0);
  // Above the composer, one status line; it lists no work.
  const strip = view.locator("[data-tars-running-strip]");
  await expect(strip).toHaveText("1 running now");
  await expect(strip.locator("button")).toHaveCount(1);
  await expect(strip.locator("[data-tars-live-line]")).toHaveCount(0);
  expect(await view.getByText("Running the tests").count()).toBe(1);
});

test("the composer's status line opens the Work tray on the running card, by keyboard too", async ({ page }) => {
  await openTray(page, "tray=true&live=true&lang=en", 1440);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/?stavePreview=tars&tray=true&live=true&lang=en");
  const status = page.locator("[data-tars-running-status]");
  await expect(status).toBeVisible();
  await expect(page.locator("[data-tars-tray]")).toBeHidden();
  await status.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-tars-card="billing"]')).toBeVisible();
  await expect(page.locator('[data-tars-card="billing"] [data-tars-card-title]')).toBeFocused();
});

test("following a prerequisite reveals one older result in a folded group without expanding history", async ({ page }) => {
  await openTray(page, "tray=true&history=true&queued=true&ordered=merge&lang=en", 1440);
  await page.locator("[data-tars-group-projects]").click();
  const group = page.locator('[data-tars-tray-lane="done"] [data-tars-project]').filter({ has: page.locator('[data-tars-project-count="99"]') });
  const trigger = group.locator(":scope > button");
  const result = group.locator('[data-tars-card="history-100"]');
  await expect(result).toHaveCount(0);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  const child = page.locator('[data-tars-card="search-index"]');
  await child.locator("[data-tars-card-details]").click();
  await child.locator('[data-tars-show-work="history-100"]').click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(result.locator("[data-tars-work-heading]")).toBeFocused();
  await expect(group.locator("[data-tars-card]")).toHaveCount(13);
  await result.locator("[data-tars-card-details]").click();
  await expect(result.locator("[data-tars-starting-commit]")).toContainText("release/exports @ bbbbbbbbbbbb");
  await page.locator("[data-tars-back-to-work]").click();
  await expect(group.locator("[data-tars-card]")).toHaveCount(12);
  await expect(child.locator("[data-tars-work-heading]")).toBeFocused();
});

test("the status line reaches the running card inside a folded project group", async ({ page }) => {
  await openTray(page, "tray=true&live=true&lang=en", 1440);
  await page.locator("[data-tars-group-projects]").click();
  const group = page.locator('[data-tars-tray-lane="running"] [data-tars-project]').filter({ has: page.locator('[data-tars-card="billing"]') });
  const trigger = group.locator(":scope > button");
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  const title = page.locator('[data-tars-card="billing"] [data-tars-card-title]');
  await expect(title).toBeHidden();
  const status = page.locator("[data-tars-running-status]");
  await status.focus();
  await page.keyboard.press("Enter");
  // The group opens with the lane, and focus lands on the card's title, never on a control the user cannot see.
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(title).toBeVisible();
  await expect(title).toBeFocused();
});

for (const width of [1440, 390] as const) {
  test(`Answer on a card that waits on a question shows its decision card in the conversation · ${width}px`, async ({ page }) => {
    await openTray(page, "decision=unverified&lang=en", width);
    const card = page.locator('[data-tars-card="preview-responsibility"]');
    await expect(card).toHaveAttribute("data-tars-next-actor", "you");
    const answer = card.locator('[data-tars-card-primary="answer"]');
    await expect(answer).toHaveText("Answer");
    await answer.click();
    // Narrow, the tray's popover closes so the card it leads to is in view.
    if (width < POPOVER_BELOW) await expect(page.locator("[data-tars-tray]")).toBeHidden();
    const dock = page.locator("[data-tars-decision-dock]");
    await expect(dock).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("[data-tars-decision-dock]")))).toBe(true);
  });
}

test("an ended user run asks for Resume first and keeps its other ways out in Manage, in both tray layouts", async ({ page }) => {
  for (const { lang, theme, density, width, owner, line } of [
    { lang: "en", theme: "light", density: "regular", width: 1440, owner: "Owner: you · Tars observing", line: "You: resume so Tars can check what your run did" },
    { lang: "ko", theme: "dark", density: "compact", width: 390, owner: "담당: 나 · Tars 관찰 중", line: "나: 재개 — Tars가 직접 실행한 결과를 확인" },
  ]) {
    await openTray(page, `outputs=true&observed=true&lang=${lang}&theme=${theme}&density=${density}`, width);
    const card = page.locator('[data-tars-card="search"]');
    await expect(card).toHaveAttribute("data-tars-lane", "needsYou");
    await expect(card.locator("[data-tars-card-next] p")).toHaveText(line);
    // One primary button: Resume. The task is the title's to open.
    await expect(card.locator("[data-tars-card-primary]")).toHaveCount(1);
    await expect(card.locator('[data-tars-card-primary="resume"]')).toBeVisible();
    await expect(card.locator('[data-tars-card-title="link"]')).toBeVisible();
    await card.locator("[data-tars-card-details]").click();
    const detail = card.locator("[data-tars-card-detail]");
    await expect(detail).toContainText(owner);
    // Accepting it as done and cancelling stay one menu away, never beside the primary.
    await expect(detail.locator('[data-tars-action="resume"], [data-tars-action="takeover"], [data-tars-action="cancel"], [data-tars-action="acceptCompletion"]')).toHaveCount(0);
    await card.locator("[data-tars-more-actions]").click();
    await expect(page.locator('[role="menuitem"][data-tars-action="acceptCompletion"], [role="menuitem"][data-tars-menu-action="acceptCompletion"]').or(page.getByRole("menuitem", { name: lang === "ko" ? /완료로 인정|인정/ : /Accept/ })).first()).toBeVisible();
    await expect(page.getByRole("menuitem", { name: lang === "ko" ? /취소/ : /Cancel work/ })).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("a folded work card announces silence once and keeps the last activity without a second clock", async ({ page }) => {
  await page.clock.install();
  await openTray(page, "tray=true&live=true&lang=en", 1440);
  const card = page.locator('[data-tars-card="billing"]');
  const notice = card.getByRole("status");
  await expect(notice).toBeEmpty();
  await page.clock.fastForward("06:00");
  await expect(notice).toHaveText("No recent updates for “Fix the billing export on empty invoice lists”.");
  const message = await notice.textContent();
  const summary = card.locator("[data-tars-card-next] p");
  const first = await summary.textContent();
  await page.clock.fastForward("02:00");
  await expect(summary).not.toHaveText(first!);
  await expect(notice).toHaveText(message!);
  await card.locator("[data-tars-card-details]").click();
  await expect(card.locator("[data-tars-last-activity]")).toHaveText("Last activity: Running the tests");
  await expect(card.getByRole("status")).toHaveCount(1);
});

for (const [lang, theme, density] of [["ko", "dark", "compact"], ["en", "light", "regular"]] as const) {
  test(`quiet work and connection warnings align at both widths · ${lang}`, async ({ page }) => {
    const prefs = `tray=true&lang=${lang}&theme=${theme}&density=${density}`;
    for (const width of [390, 1440]) {
      await openTray(page, `live=stale&${prefs}`, width);
      const status = page.locator("[data-tars-running-status]");
      await expect(status).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(status).toHaveAccessibleName(lang === "ko" ? /최근 업데이트 없음/ : /not updated recently/);
      await expect(status.locator('[data-motion="moving"]')).toHaveCount(0);
      const attention = status.locator("[data-tars-running-stale]");
      const delta = await attention.evaluate(node => {
        const [icon, text] = Array.from(node.children, el => el.getBoundingClientRect());
        return Math.abs(icon!.top + icon!.height / 2 - text!.top - text!.height / 2);
      });
      expect(delta).toBeLessThanOrEqual(1);
      expect(await status.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      const card = page.locator('[data-tars-card="billing"]');
      await expect(card.locator('[data-tars-card-primary="openTask"]')).toBeVisible();
      const icon = card.locator('[data-tars-observation="stale"] svg');
      await expect(icon).toBeVisible();
      const offset = await card.locator("[data-tars-card-next]").evaluate(node => {
        const mark = node.querySelector('[data-tars-observation="stale"] svg')!.getBoundingClientRect();
        const line = node.querySelector("p")!;
        const center = line.getBoundingClientRect().top + parseFloat(getComputedStyle(line).lineHeight) / 2;
        return Math.abs(mark.y + mark.height / 2 - center);
      });
      expect(offset).toBeLessThanOrEqual(1);
    }
    await page.goto(`/?stavePreview=tars&readFailure=offline&${prefs}`);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const warning = page.locator("[data-tars-snapshot-error]");
      await expect(warning).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const button = warning.getByRole("button");
      await expect(button).toBeVisible();
      const bounds = await warning.boundingBox(), action = await button.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
      expect(action!.x + action!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
      expect(await warning.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
  });
}

for (const [width, lang] of [[390, "ko"], [1440, "en"]] as const) {
  test(`a quiet work alert focuses the quiet card before an older running task at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=tars&tray=true&live=stale&mixed=true&lang=${lang}`);
    const status = page.locator('[data-tars-running-strip="2"] [data-tars-running-status]');
    await expect(status.locator('[data-tars-running-stale="1"]')).toBeVisible();
    await status.focus();
    await page.keyboard.press("Enter");
    const title = page.locator('[data-tars-card="billing"] [data-tars-card-title]');
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport();
  });
}

for (const [width, lang, theme, density] of [[390, "ko", "dark", "compact"], [1440, "en", "light", "regular"]] as const) {
  for (const status of ["waiting", "blocked", "resultReady", "cancelled"]) {
    test(`a ${status} prerequisite prevents start now at ${width}px`, async ({ page }) => {
      await openTray(page, `tray=true&queued=true&ordered=${status}&lang=${lang}&theme=${theme}&density=${density}`, width);
      const card = page.locator('[data-tars-card="search-index"]');
      const next = card.locator('[data-tars-queue-wait="prerequisite"]');
      await expect(next).toContainText("Fix the billing export");
      await expect(next).toHaveAttribute("data-tars-card-next", status === "cancelled" ? "queueStopped" : "queuePrerequisite");
      const shown = await measure(card);
      expect(shown.contained).toBe(true);
      expect(shown.ordered).toBe(true);
      expect(shown.primaryBelowLine).toBe(true);
      expect(shown.controls).not.toContain("startNow");
      await card.locator("[data-tars-more-actions]").click();
      await expect(page.getByText(lang === "ko" ? "지금 시작" : "Start now", { exact: true })).toHaveCount(0);
    });
  }

  test(`a queued file input links the prerequisite PR at ${width}px`, async ({ page }) => {
    await openTray(page, `tray=true&queued=true&ordered=merge&lang=${lang}&theme=${theme}&density=${density}`, width);
    const card = page.locator('[data-tars-card="search-index"]');
    await expect(card.locator('[data-tars-queue-wait="prerequisite"]')).toContainText(lang === "ko" ? "PR 병합" : "needs to merge");
    await expect(card.locator("[data-tars-prerequisite-progress]")).toBeHidden();
    const action = card.locator('[data-tars-card-primary="openPullRequest"]');
    await expect(action).toHaveText(lang === "ko" ? "선행 PR 열기" : "Open prerequisite PR");
    await expect(action).toHaveAttribute("data-tars-publish-url", "https://github.com/example/repo/pull/7");
    const layout = await measure(card);
    expect(layout.contained && layout.primaryBelowLine && layout.ordered).toBe(true);
    await card.locator("[data-tars-card-details]").click();
    const inputs = card.locator("[data-tars-other-prerequisite]");
    await expect(inputs).toHaveCount(2);
    await expect(inputs.first()).toContainText("Check the exported data");
    await expect(card.locator("[data-tars-prerequisite-progress]")).toHaveText(lang === "ko" ? "선행 작업 3개 중 1개 충족" : "Prerequisites met · 1/3");
    await expect(inputs.last()).toContainText(lang === "ko" ? "완료" : "Done");
    await expect(card.locator("[data-tars-facts], [data-tars-goal], [data-tars-queue-wait-detail]")).toHaveCount(0);
    await expect(inputs.first()).toHaveAccessibleName(lang === "ko" ? /Check the exported data.*작업 중/ : /Check the exported data.*Working/);
    for (const input of await inputs.all()) {
      expect(await input.evaluate(el => {
        const [title, status, icon] = [...el.children].map(node => node.getBoundingClientRect());
        return el.matches("button") && el.scrollWidth <= el.clientWidth + 1 && title!.right <= status!.left &&
          status!.right <= icon!.left && Math.abs((status!.top + status!.bottom - icon!.top - icon!.bottom) / 2) <= 1;
      })).toBe(true);
    }
    for (const id of ["check-export", "billing"]) {
      const link = card.locator(`[data-tars-show-work="${id}"]`);
      await link.focus();
      await page.keyboard.press("Enter");
      const title = page.locator(`[data-tars-card="${id}"] [data-tars-work-heading]`);
      await expect(title).toBeFocused();
      await expect(title).toBeInViewport();
      await page.locator("[data-tars-back-to-work]").click();
      await expect(card.locator("[data-tars-work-heading]")).toBeFocused();
    }
    expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });

  test(`following a prerequisite restores the filtered queue at ${width}px`, async ({ page }) => {
    await openTray(page, `tray=true&queue=true&queued=true&ordered=merge&lang=${lang}&theme=${theme}&density=${density}`, width);
    const search = page.locator("[data-tars-filters] input");
    await search.fill("search index");
    const child = page.locator('[data-tars-card="search-index"]');
    const parent = page.locator('[data-tars-card="billing"] [data-tars-work-heading]');
    await expect(parent).toHaveCount(0);
    await child.locator('[data-tars-show-work="billing"]').click();
    await expect(parent).toBeFocused();
    await expect(parent).toBeInViewport();
    const current = page.locator('[data-tars-card][aria-current="location"]');
    await expect(current).toHaveAttribute("data-tars-card", "billing");
    expect(await current.evaluate(el => getComputedStyle(el).borderColor)).not.toBe(await child.evaluate(el => getComputedStyle(el).borderColor));
    const back = page.locator("[data-tars-back-to-work]");
    expect(await back.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await back.click();
    await expect(current).toHaveCount(0);
    await expect(search).toHaveValue("search index");
    await expect(child.locator("[data-tars-work-heading]")).toBeFocused();
    await expect(parent).toHaveCount(0);
  });

  test(`a failed automatic check opens the right draft from Work at ${width}px`, async ({ page }) => {
    await openTray(page, `followUp=true&checkFailed=true&lang=${lang}&theme=${theme}&density=${density}`, width);
    const card = page.locator('[data-tars-card="follow-blocked"]');
    await expect(card).toHaveAttribute("data-tars-lane", "needsYou");
    await expect(card.locator('[data-tars-card-next="assessmentFailed"]')).toBeVisible();
    const layout = await measure(card);
    expect(layout.contained && layout.ordered && layout.primaryBelowLine).toBe(true);
    const action = card.locator('[data-tars-card-primary="followUp"]');
    const editor = page.locator("[data-prompt-lexical-editor]");
    const messages = page.locator("[data-tars-message]");
    const count = await messages.count();
    await action.click();
    await expect(page.locator("[data-tars-work-selection]")).toContainText("Fix the flaky upload test");
    await expect(editor).toContainText(lang === "ko" ? "작업은 변경하지 마" : "Do not make changes");
    await expect(editor).toBeFocused();
    await editor.fill("Keep this text");
    if (width < POPOVER_BELOW) await page.locator("[data-tars-tray-indicator]").click();
    await action.click();
    await expect(editor).toContainText("Keep this text");
    await expect(page.getByText(lang === "ko" ? /작성 중인 내용을 보내거나/ : /Send or clear your draft/)).toBeVisible();
    await expect(messages).toHaveCount(count);
  });

  test(`a failed automatic check prepares a new request only in an empty draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=tars&followUp=true&checkFailed=true&lang=${lang}&theme=${theme}&density=${density}`);
    const button = page.locator("[data-tars-message-recheck]");
    const editor = page.locator("[data-prompt-lexical-editor]");
    await expect(button).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.locator("[data-tars-message-failure]").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await editor.fill("Unrelated draft");
    await expect(button).toHaveCount(0);
    await editor.fill("");
    const messages = page.locator("[data-tars-message]");
    const count = await messages.count();
    await button.click();
    await expect(page.locator("[data-tars-work-selection]")).toContainText("Fix the flaky upload test");
    await expect(editor).toContainText(lang === "ko" ? "작업은 변경하지 마" : "Do not make changes");
    await expect(editor).toBeFocused();
    await expect(messages).toHaveCount(count);
  });
}
