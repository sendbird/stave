import { expect, test, type Page } from "@playwright/test";
import { TRANSCRIPT_OVERFLOW_REPLY } from "../../src/dev/fixtures/transcript-overflow-fixture";

test.describe.configure({ timeout: 90_000 });

/** The scale for one chat font size (`chatTypeScale` + the caption/micro floors in `chatTypeScaleVars`). */
function scaleFor(body: number) {
  return { body, secondary: Math.max(12, Math.round(body * 14 / 16)), meta: Math.max(11, Math.round(body * 12 / 16)) };
}

async function openGallery(page: Page, query: string, width = 1440) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/?stavePreview=tars&gallery=true${query}`);
  await expect(page.locator('[data-tars-message="g-a1"]')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Every text-bearing element of the surfaces this scale owns in the Tars
 * column: replies, user bubbles, status rows, failures, file chips, times,
 * the running strip and the composer's words. Headings step up from the scale
 * and code glyphs follow the code font size setting, so they are read apart;
 * AUI controls (a failure's Resend) keep their control type.
 */
async function ownedText(page: Page) {
  return page.evaluate(() => {
    const owned = [
      "[data-tars-reply]", "[data-tars-user-bubble]", "[data-tars-message-state]", "[data-tars-message-attachments]",
      "[data-tars-message-working-changes]", "[data-tars-message-time]", "[data-tars-running-strip]", "[data-tars-composer] [contenteditable]",
    ].join(", ");
    const roots = [...document.querySelectorAll<HTMLElement>(owned)];
    const nodes = new Set<HTMLElement>();
    for (const root of roots) for (const node of [root, ...root.querySelectorAll<HTMLElement>("*")]) nodes.add(node);
    const text: Array<{ size: number; lineHeight: string; what: string }> = [];
    const headings: Array<{ level: number; size: number }> = [];
    const code: number[] = [];
    for (const node of nodes) {
      if (![...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent!.trim()) || !node.checkVisibility()) continue;
      const style = getComputedStyle(node);
      const size = parseFloat(style.fontSize);
      const heading = node.closest("h1, h2, h3");
      if (heading) { headings.push({ level: Number(heading.tagName[1]), size }); continue; }
      if (node.closest("pre, code")) { code.push(size); continue; }
      const control = node.closest("button");
      if (control && !control.closest("[data-tars-message-time], [data-tars-running-status]")) continue;
      text.push({ size, lineHeight: style.lineHeight, what: `${node.tagName.toLowerCase()}:${node.textContent!.trim().slice(0, 24)}` });
    }
    return { text, headings, code };
  });
}

for (const { name, query } of [{ name: "en light", query: "" }, { name: "ko dark", query: "&lang=ko&theme=dark" }]) {
  for (const body of [12, 16, 24]) {
    test(`Tars surfaces read only the scale's three sizes at a ${body}px chat font size: ${name}`, async ({ page }) => {
      await openGallery(page, `${query}&messageFontSize=${body}`);
      const scale = scaleFor(body);
      const { text, headings, code } = await ownedText(page);
      const allowed = new Set([scale.body, scale.secondary, scale.meta]);
      expect(text.length).toBeGreaterThan(100);
      expect(text.filter((entry) => !allowed.has(entry.size)).map((entry) => `${entry.size}px ${entry.what}`)).toEqual([]);
      // Each step is in use, so the scale is the one that moved, not a fixed size that happens to match.
      for (const size of allowed) expect(text.some((entry) => entry.size === size)).toBe(true);
      // No text falls back to the browser's `normal` leading.
      expect(text.filter((entry) => entry.lineHeight === "normal").map((entry) => entry.what)).toEqual([]);
      // Headings step up from the body by a fixed ratio; code follows its own setting (14px by default).
      for (const heading of headings) expect(heading.size).toBeCloseTo(body * ({ 1: 1.5, 2: 1.25, 3: 1.125 } as Record<number, number>)[heading.level]!, 1);
      expect(headings.length).toBeGreaterThan(0);
      expect(new Set(code)).toEqual(new Set([14]));
      // A reply's paragraphs read on the body step at its 1.55 ratio.
      const paragraph = await page.locator("[data-tars-reply] p").first().evaluate((node) => {
        const style = getComputedStyle(node);
        return parseFloat(style.lineHeight) / parseFloat(style.fontSize);
      });
      expect(paragraph).toBeCloseTo(1.55, 2);
      // The composer's words are the body step too.
      expect(await page.locator("[data-tars-composer] [contenteditable]").evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBe(body);
    });
  }
}

for (const lang of ["en", "ko"]) for (const theme of ["light", "dark"]) for (const density of ["regular", "compact"]) {
  test(`the running status band has balanced space above the input: ${lang} ${theme} ${density}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [390, 1440]) for (const font of [16, 20]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/?stavePreview=tars&tray=true&live=true&lang=${lang}&theme=${theme}&density=${density}&messageFontSize=${font}`);
      const strip = page.locator("[data-tars-running-strip]");
      const status = strip.locator("[data-tars-running-status]");
      await expect(status).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const geometry = await strip.evaluate((node) => {
        const tray = node.parentElement!, field = tray.querySelector("form")!, status = node.querySelector("[data-tars-running-status]")!;
        const icon = status.querySelector("[data-tars-running-mark]")!, summary = status.lastElementChild!;
        const box = node.getBoundingClientRect(), trayBox = tray.getBoundingClientRect(), fieldBox = field.getBoundingClientRect();
        const buttonBox = status.getBoundingClientRect(), iconBox = icon.getBoundingClientRect(), textBox = summary.getBoundingClientRect();
        const center = (r: DOMRect) => r.top + r.height / 2;
        return { top: box.top - trayBox.top - parseFloat(getComputedStyle(tray).borderTopWidth),
          bottom: fieldBox.top - box.bottom, gutter: parseFloat(getComputedStyle(tray).paddingTop),
          bandCenter: center(buttonBox) - (trayBox.top + parseFloat(getComputedStyle(tray).borderTopWidth) + fieldBox.top) / 2,
          iconCenter: center(iconBox) - center(buttonBox), textCenter: center(textBox) - center(buttonBox),
          overflow: tray.scrollWidth - tray.clientWidth };
      });
      // The outer tray owns the gutter. Fractional font rounding may differ by at most one CSS pixel.
      expect(Math.abs(geometry.top - geometry.gutter)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry.bottom - geometry.gutter)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry.bandCenter)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry.iconCenter)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry.textCenter)).toBeLessThanOrEqual(1);
      expect(geometry.overflow).toBeLessThanOrEqual(1);
    }
  });
}

test("code blocks: 4-column tabs, diff rows on the diff wash, readable language names", async ({ page }) => {
  await openGallery(page, "");
  const reply = page.locator('[data-tars-message="g-b4"]');
  await reply.scrollIntoViewIfNeeded();
  await expect.poll(() => reply.locator(".stave-code-block[data-diff-block]").count(), { timeout: 20_000 }).toBe(2);
  const result = await reply.evaluate((node) => {
    const probe = (color: string) => {
      const element = document.createElement("div");
      element.style.backgroundColor = color;
      node.append(element);
      const value = getComputedStyle(element).backgroundColor;
      element.remove();
      return value;
    };
    const blocks = [...node.querySelectorAll<HTMLElement>("[data-code-block]")];
    const go = blocks.find((block) => block.textContent!.includes("func RetryDelay"))!.querySelector("pre")!;
    const diff = node.querySelector<HTMLElement>(".stave-code-block[data-diff-block]")!;
    const lines = [...diff.querySelectorAll<HTMLElement>(".line")];
    return {
      tab: getComputedStyle(go).tabSize,
      // One tab is four spaces wide: the tab line's indent equals four space characters.
      labels: blocks.map((block) => block.querySelector("[data-code-block] > div span")?.textContent),
      added: probe("var(--aui-color-diff-added)"), removed: probe("var(--aui-color-diff-removed)"),
      rows: lines.map((line) => ({ kind: line.dataset.diff ?? "", background: getComputedStyle(line).backgroundColor,
        width: line.getBoundingClientRect().width })),
      inner: diff.clientWidth,
    };
  });
  expect(result.tab).toBe("4");
  expect(result.labels).toEqual(expect.arrayContaining(["TypeScript", "JSON", "JSONC", "Bash", "Shell", "Go", "Diff", "Patch", "YAML", "Markdown"]));
  const added = result.rows.filter((row) => row.kind === "add");
  const removed = result.rows.filter((row) => row.kind === "remove");
  expect(added.length).toBeGreaterThan(0);
  expect(removed.length).toBeGreaterThan(0);
  for (const row of added) expect(row.background).toBe(result.added);
  for (const row of removed) expect(row.background).toBe(result.removed);
  // Context and header lines keep the code surface; every row spans the block.
  for (const row of result.rows.filter((row) => !row.kind)) expect(row.background).toBe("rgba(0, 0, 0, 0)");
  for (const row of result.rows) expect(row.width).toBeGreaterThanOrEqual(result.inner - 1);
  // The tab renders four columns wide, not eight: the first word after it starts four characters in.
  const indent = await reply.locator("[data-code-block]", { hasText: /func RetryDelay/ }).locator(".line").nth(1).evaluate((line) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode() as Text;
    while (!text.data.includes("\t")) text = walker.nextNode() as Text;
    const at = (offset: number) => {
      const range = document.createRange();
      range.setStart(text, offset);
      range.setEnd(text, offset + 1);
      return range.getBoundingClientRect();
    };
    const lead = text.data.indexOf("\t");
    // The first character after the tab, wherever the highlighter split the line.
    let next = lead + 1 < text.data.length ? at(lead + 1) : null;
    if (!next) {
      const following = walker.nextNode() as Text;
      const range = document.createRange();
      range.setStart(following, 0);
      range.setEnd(following, 1);
      next = range.getBoundingClientRect();
    }
    return { offset: next.left - at(lead).left, char: next.width };
  });
  expect(indent.offset).toBeCloseTo(indent.char * 4, 0);
});

test("a long code line fades at the edge it continues past, and the keyboard reaches and scrolls it", async ({ page }) => {
  await openGallery(page, "");
  const block = page.locator('[data-tars-message="g-b3"] [data-code-block]').first();
  await block.scrollIntoViewIfNeeded();
  const pre = block.locator("pre");
  await expect(pre).toHaveAttribute("data-scroll-fade", "end");
  await expect(pre).toHaveAttribute("tabindex", "0");
  await expect(pre).toHaveAttribute("role", "region");
  await expect(pre).toHaveAccessibleName("Code, scrolls sideways");
  // Tab from the block's copy button lands on the code, and its block shows the focus ring.
  await block.getByRole("button").first().focus();
  await page.keyboard.press("Tab");
  await expect(pre).toBeFocused();
  expect(await block.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
  await page.keyboard.press("End");
  for (let index = 0; index < 20; index += 1) await page.keyboard.press("ArrowRight");
  await expect.poll(() => pre.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  await expect(pre).not.toHaveAttribute("data-scroll-fade", "end");
  // A block that fits takes no tab stop and no fade.
  const fits = page.locator('[data-tars-message="g-b1"] [data-code-block] pre').first();
  await expect(fits).not.toHaveAttribute("tabindex", /.*/);
  await expect(fits).not.toHaveAttribute("data-scroll-fade", /.*/);
});

for (const { name, query } of [{ name: "en light", query: "" }, { name: "ko dark", query: "&lang=ko&theme=dark" }]) {
  test(`the running status is one line that opens the Work tray with the keyboard: ${name}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?stavePreview=tars&tray=true&live=true${query}`);
    const strip = page.locator("[data-tars-running-strip]");
    const status = strip.locator("[data-tars-running-status]");
    await expect(status).toHaveAccessibleName(query ? "지금 1개 실행 중" : "1 running now");
    // It lists no work: what each piece of work is doing is on its card.
    await expect(strip.locator("[data-tars-live-line]")).toHaveCount(0);
    await expect(strip.locator("button")).toHaveCount(1);
    await page.evaluate(() => document.fonts.ready);
    // One line: the status is the AUI small control height, nothing under it.
    const height = await strip.evaluate((node) => node.getBoundingClientRect().height);
    expect(height).toBeLessThanOrEqual(32 + 1);
    await status.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-tars-card="billing"] [data-tars-card-title]')).toBeFocused();
  });
}

test("the running status names work that has gone quiet", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars&tray=true&live=stale");
  const status = page.locator("[data-tars-running-status]");
  await expect(status.locator("[data-tars-running-stale]")).toHaveText("1 not updated recently");
  await expect(status).toHaveAccessibleName("1 running now, 1 not updated recently");
});

test("the message time has a 24px hit area above its line and moves nothing", async ({ page }) => {
  await openGallery(page, "");
  const exchange = page.locator('[data-tars-message="g-a4"]');
  await exchange.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const hit = await exchange.evaluate((node) => {
    const button = node.querySelector<HTMLElement>("[data-tars-message-time] button")!;
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2;
    return {
      lineHeight: getComputedStyle(button).lineHeight,
      // 24px tall from the button's bottom edge up; nothing below it.
      top: document.elementFromPoint(x, box.bottom - 23)?.closest("button") === button,
      below: document.elementFromPoint(x, box.bottom + 2)?.closest("button") === button,
    };
  });
  expect(hit.lineHeight).not.toBe("normal");
  expect(hit.top).toBe(true);
  expect(hit.below).toBe(false);
});

/** Where the scroll-to-bottom button sits against the composer, once the reader scrolls up. */
async function scrollButtonPlacement(page: Page, scrollerOf: string, composer: string) {
  await page.evaluate((selector) => {
    let node: HTMLElement | null = document.querySelector<HTMLElement>(selector);
    while (node && !(node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
    node!.scrollTop = 0;
    node!.dispatchEvent(new Event("scroll"));
  }, scrollerOf);
  const button = page.getByRole("button", { name: /Scroll to bottom|맨 아래로/ }).first();
  await expect(button).toBeVisible();
  return page.evaluate(({ composer }) => {
    const button = [...document.querySelectorAll<HTMLElement>("button")].find((node) => /Scroll to bottom|맨 아래로/.test(node.getAttribute("aria-label") ?? ""))!;
    const box = button.getBoundingClientRect();
    const field = document.querySelector<HTMLElement>(composer)!.getBoundingClientRect();
    return { center: box.left + box.width / 2, composerCenter: field.left + field.width / 2, bottom: box.bottom, composerTop: field.top };
  }, { composer });
}

test("the scroll-to-bottom button sits centred above the Tars composer", async ({ page }) => {
  for (const width of [390, 1440]) {
    await openGallery(page, "", width);
    const placement = await scrollButtonPlacement(page, '[data-testid="tars-transcript"]', "[data-tars-composer] form");
    expect(Math.abs(placement.center - placement.composerCenter)).toBeLessThanOrEqual(1);
    expect(placement.bottom).toBeLessThanOrEqual(placement.composerTop);
  }
});

test("the scroll-to-bottom button sits centred above the task composer", async ({ page }) => {
  await page.addInitScript((reply) => {
    const taskId = "task-type-scale";
    const workspaceId = "ws-main";
    const messages = [
      { id: "u1", role: "user", model: "", providerId: "user", content: "Show me every wide block.", parts: [{ type: "text", text: "Show me every wide block." }] },
      { id: "a1", role: "assistant", model: "claude-sonnet-4-5", providerId: "claude-code", content: "", parts: [{ type: "text", text: reply }] },
    ];
    const snapshot = {
      activeTaskId: taskId, openTaskTabIds: [taskId], activeSurface: { kind: "task", taskId },
      tasks: [{ id: taskId, title: "Type scale", provider: "claude-code", updatedAt: "2026-07-25T00:00:00.000Z", unread: false, archivedAt: null }],
      messagesByTask: { [taskId]: messages },
    };
    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: { streamTurn: async () => [], getCodexModelCatalog: async () => ({ ok: true, models: [], detail: "" }) },
      terminal: { runCommand: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }) },
    };
    window.localStorage.setItem("stave:workspace-fallback:v1", JSON.stringify([{ id: workspaceId, name: "main", updatedAt: "2026-07-25T00:00:00.000Z", snapshot }]));
    window.localStorage.setItem("stave-store", JSON.stringify({
      state: {
        repositoryPath: "/tmp/stave-project", repositoryName: "stave-project",
        workspaces: [{ id: workspaceId, name: "main", updatedAt: "2026-07-25T00:00:00.000Z" }], activeWorkspaceId: workspaceId,
        workspaceBranchById: { [workspaceId]: "main" }, workspacePathById: { [workspaceId]: "/tmp/stave-project" }, workspaceDefaultById: { [workspaceId]: true },
        settings: { reasoningExpansionMode: "manual", language: "en" }, ...snapshot,
      },
      version: 0,
    }));
  }, TRANSCRIPT_OVERFLOW_REPLY);
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-message-id="a1"]')).toBeVisible({ timeout: 60_000 });
  const placement = await scrollButtonPlacement(page, '[data-message-id="a1"]', "[data-prompt-input-root], form:has([contenteditable])");
  expect(Math.abs(placement.center - placement.composerCenter)).toBeLessThanOrEqual(1);
  expect(placement.bottom).toBeLessThanOrEqual(placement.composerTop);
});

for (const [width, lang, theme] of [[420, "ko", "dark"], [1200, "en", "light"]] as const) {
  test(`the reviewed run result keeps both stage outcomes in the conversation (${lang}, ${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=agent-run&only=agent-run&w=${width}&lang=${lang}&theme=${theme}`);
    const result = page.locator('[data-preview-case="Reviewed agent run result"]').getByTestId("agent-run-result");
    const work = result.getByText("Replaced the fixed minimum width", { exact: false });
    const review = result.getByText("The layout and keyboard navigation hold", { exact: false });
    await expect(work).toBeVisible();
    await expect(review).toBeVisible();
    await expect(result.getByText(lang === "ko" ? "리뷰 통과" : "Review passed", { exact: true })).toBeVisible();
    const reviewedCommit = result.getByTestId("agent-run-review-coverage");
    await expect(reviewedCommit).toHaveText(lang === "ko"
      ? "독립 리뷰 완료 · 최종 커밋 aaaaaaaaaaaa"
      : "Independent review · final commit aaaaaaaaaaaa");

    await expect(reviewedCommit).toHaveCSS("font-size", "14px");
    await expect(work).toHaveCSS("font-size", "16px");
    await page.evaluate(async () => {
      const { useAppStore } = await import("/tests/e2e/prompt-field-runtime.ts");
      useAppStore.setState((state) => ({ settings: { ...state.settings, messageFontSize: 20 } }));
    });
    await expect(work).toHaveCSS("font-size", "20px");
    await expect(review).toHaveCSS("font-size", "20px");
    const criteria = result.locator("details");
    await expect(result.getByText("The invoice table has the same fix")).toBeVisible();
    await expect(criteria.getByText("bun run typecheck passes")).toBeHidden();
    await criteria.locator("summary").press("Enter");
    await expect(criteria.getByText("bun run typecheck passes")).toBeVisible();

    const repaired = page.locator('[data-preview-case="Agent run result after final repair"]').getByTestId("agent-run-result");
    const reviewGap = repaired.getByTestId("agent-run-review-coverage");
    await expect(reviewGap).toHaveText(lang === "ko"
      ? "aaaaaaaaaaaa 리뷰 완료 · 최종 커밋 bbbbbbbbbbbb 미검토"
      : "Reviewed aaaaaaaaaaaa · Final commit bbbbbbbbbbbb not reviewed");
    await page.evaluate(() => document.fonts.ready);
    expect(await reviewGap.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const [bounds, workBox, reviewBox] = await Promise.all([result.boundingBox(), work.boundingBox(), review.boundingBox()]);
    expect(bounds).not.toBeNull();
    expect(workBox).not.toBeNull();
    expect(reviewBox).not.toBeNull();
    expect(workBox!.y + workBox!.height).toBeLessThan(reviewBox!.y);
    expect(reviewBox!.x + reviewBox!.width).toBeLessThan(bounds!.x + bounds!.width);
  });
}

for (const [width, lang, dark, density] of [[320, "ko", true, "compact"], [720, "en", false, "regular"]] as const) {
  test(`the run label centers on the loader and a short Lens starts at the top (${lang}, ${width}px)`, async ({ page }) => {
    await page.goto("/?stavePreview=aui-regressions");
    await expect(page.locator("main svg").first()).toBeVisible();
    await page.evaluate(async ({ width, lang, dark, density }) => {
      const { React, createRoot } = await import("/tests/e2e/segmented-runtime.ts");
      const { AgentRunSummary } = await import("/src/components/agent-runs/AgentRunSummary.tsx");
      const { buildAgentRunFixtures } = await import("/src/dev/agent-run-preview/agent-run-fixtures.ts");
      const { LensPreviewSurface } = await import("/src/components/panes/surfaces/lens/LensPreviewSurface.tsx");
      const { TurnRunLine } = await import("/src/components/session/composer-shelf/TurnRunLine.tsx");
      const { ComposerShelfSurface } = await import("/src/components/session/composer-shelf/ComposerShelf.tsx");
      const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
      const { applyAppLocale } = await import("/src/i18n/index.ts");
      const { applyThemeClass, applyUiDensity } = await import("/src/lib/themes/apply.ts");
      applyAppLocale(lang);
      applyThemeClass({ enabled: dark });
      applyUiDensity({ density });
      document.getElementById("root")!.style.display = "none";
      const host = document.createElement("div");
      host.style.width = width + "px";
      document.body.append(host);
      const noop = () => {};
      const h = React.createElement;
      const run = buildAgentRunFixtures(new Date()).ready;
      createRoot(host).render(h(StaveDesignProvider, null,
        h(ComposerShelfSurface, null, h(TurnRunLine, {
          surface: { activeTurnId: "run", todos: [], workItems: [], activity: { providerId: "codex", startedAt: new Date().toISOString() } },
          steering: false, panel: null, detail: null,
        })),
        h("div", { style: { height: 220, position: "relative" } }, h(LensPreviewSurface, {
          placeholderRef: noop, chromeLayer: null, hasLensApi: true, isLoading: false, lastLoadError: null,
          isBlank: true, onEnterAddress: noop, onOpenTools: noop,
        })),
        h("div", { id: "run-figures" }, h(AgentRunSummary, {
          agentRun: run.agentRun, active: false, now: Date.now(), formatClock: () => "12:00",
          usage: { ...run.usage, turns: 10, measuredTurns: 1 },
        })),
      ));
    }, { width, lang, dark, density });
    const label = page.getByTestId("shelf-run-text");
    await expect(label).toHaveText(lang === "ko" ? "작업 중" : "Working");
    await page.evaluate(() => document.fonts.ready);
    const note = page.locator("#run-figures li");
    await expect(note).toHaveCSS("font-size", "14px");
    const delta = await note.evaluate((row) => {
      const link = row.querySelector("svg")!.getBoundingClientRect();
      return link.y + link.height / 2 - row.getBoundingClientRect().y - parseFloat(getComputedStyle(row).lineHeight) / 2;
    });
    // The icon occupies exactly the first line, even if the note wraps.
    expect(Math.abs(delta)).toBeLessThanOrEqual(0.5);
    const mark = page.getByTestId("turn-activity-loader").locator("[data-aui-loader-mark]");
    const [text, icon] = await Promise.all([label.boundingBox(), mark.boundingBox()]);
    // The label's line box and the mark share one control line, independent of the moving bars.
    expect(Math.abs(text!.y + text!.height / 2 - icon!.y - icon!.height / 2)).toBeLessThan(0.5);
    expect(text!.height).toBe(icon!.height);
    const blank = page.getByRole("region", { name: lang === "ko" ? "Lens 시작하기" : "Get started with Lens" });
    await expect(blank.getByRole("button")).toHaveCount(2);
    const top = await blank.evaluate(e => e.querySelector("svg")!.getBoundingClientRect().top - e.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(0);
    await expect(blank.getByRole("button").last()).toBeInViewport();
  });
}

for (const [lang, density, theme, width] of [
  ["en", "regular", "light", 1216],
  ["ko", "compact", "dark", 680],
] as const) {
  test(`Kickoff fields keep the form control size at any chat font size · ${lang} ${density}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/?stavePreview=kickoff&agent=1");
    const source = page.locator("#kickoff-source");
    await expect(source).toBeVisible({ timeout: 30_000 });
    await page.evaluate(async ({ lang, density, theme }) => {
      const { applyAppLocale, applyThemeClass, applyUiDensity } = await import("/tests/e2e/prompt-field-runtime.ts");
      applyAppLocale(lang);
      applyThemeClass({ enabled: theme === "dark" });
      applyUiDensity({ density });
      await document.fonts.ready;
    }, { lang, density, theme });
    // The source reads at the same body size as the selects below it.
    await expect(source).toHaveCSS("font-size", "14px");
    await page.evaluate(async () => {
      const { useAppStore } = await import("/tests/e2e/prompt-field-runtime.ts");
      useAppStore.setState((state) => ({ settings: { ...state.settings, messageFontSize: 24 } }));
    });
    // The chat font size sizes the conversation, not this dialog's fields.
    await expect(source).toHaveCSS("font-size", "14px");
    await expect(source).toBeFocused();
    await expect(source).toHaveValue(/Tighten/);
    await page.getByRole("button", { name: lang === "ko" ? "AI 건너뛰기" : "Skip AI" }).click();
    const prompts = page.locator('[aria-labelledby="kickoff-task-heading"] textarea');
    await expect(prompts.first()).toBeVisible();
    expect(await prompts.count()).toBeGreaterThanOrEqual(2);
    for (const prompt of await prompts.all()) {
      await expect(prompt).toHaveCSS("font-size", "14px");
      expect(await prompt.evaluate((field) => field.scrollWidth - field.clientWidth)).toBeLessThanOrEqual(1);
    }
  });
}

test("the auto-growing agent prompt measures the same text it displays and form fields keep body type", async ({ page }) => {
  await page.goto("/?stavePreview=aui-regressions&theme=light");
  await expect(page.locator("main svg").first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(async () => {
    const { React, createRoot } = await import("/tests/e2e/segmented-runtime.ts");
    const { useAppStore, MyStandardsPanel, WorkspaceToolQuickAdd, StaveDesignProvider } = await import("/tests/e2e/prompt-field-runtime.ts");
    useAppStore.setState((state) => ({ settings: { ...state.settings, messageFontSize: 20 } }));
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.id = "input-sizing";
    host.style.width = "372px";
    document.body.append(host);
    createRoot(host).render(React.createElement(StaveDesignProvider, null,
      React.createElement("div", { id: "technical" },
        React.createElement(WorkspaceToolQuickAdd, { kind: "action", workspaceId: "test", workspacePath: "/tmp/workspace" })),
      React.createElement(MyStandardsPanel)));
    await document.fonts.ready;
  });
  const prompt = page.locator("#input-sizing textarea");
  // A 20px chat font size does not resize a form field.
  await expect(prompt).toHaveCSS("font-size", "14px");
  await prompt.fill("One\nTwo\nThree\nFour\nFive\nSix");
  // The six lines are within the eight-line cap. Allow integer scroll rounding only.
  await expect.poll(() => prompt.evaluate((field) => field.scrollHeight - field.clientHeight)).toBeLessThanOrEqual(1);
  const heading = page.getByRole("heading", { name: "My standards", exact: true });
  const toggle = page.getByRole("switch", { name: "Use my standards" });
  const [left, right] = await Promise.all([heading.boundingBox(), toggle.boundingBox()]);
  // Allow fractional font rounding around the shared center line.
  expect(Math.abs(left!.y + left!.height / 2 - right!.y - right!.height / 2)).toBeLessThanOrEqual(0.5);
  const note = page.getByText("Active runs keep their original rules.");
  await expect(note).toBeHidden();
  await page.getByText("How rules apply").press("Enter");
  await expect(note).toBeVisible();
  const technical = page.locator("#technical");
  await technical.getByRole("button").click();
  await expect(technical.locator("textarea")).toHaveCSS("font-size", "14px");
  await expect(technical.locator("input")).toHaveCSS("font-size", "14px");
});

test("long report preview and full text follow the reader's message size", async ({ page }) => {
  await page.goto("/?stavePreview=aui-regressions");
  await expect(page.locator("main svg").first()).toBeVisible();
  await page.evaluate(async () => {
    const { React, createRoot } = await import("/tests/e2e/segmented-runtime.ts");
    const { useAppStore, StaveDesignProvider } = await import("/tests/e2e/prompt-field-runtime.ts");
    const { AgentRunResultCardView } = await import("/src/components/agent-runs/AgentRunResultCard.tsx");
    const { buildAgentRunFixtures } = await import("/src/dev/agent-run-preview/agent-run-fixtures.ts");
    const detail = buildAgentRunFixtures(new Date()).ready;
    const report = detail.stages.find((stage) => stage.report?.outcome === "complete")?.report;
    if (report?.outcome !== "complete") throw new Error("Expected a completed stage in the ready fixture");
    report.summary = "A readable report.\nSecond line.\nThird line.\nLast line.";
    useAppStore.setState((state) => ({ settings: { ...state.settings, messageFontSize: 20 } }));
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.style.width = "320px";
    document.body.append(host);
    createRoot(host).render(React.createElement(StaveDesignProvider, null,
      React.createElement(AgentRunResultCardView, { detail, now: Date.now() })));
    await document.fonts.ready;
  });
  const report = page.getByTestId("agent-run-result");
  const text = report.getByText("A readable report.", { exact: false });
  await expect(text).toHaveCSS("font-size", "20px");
  const height = () => text.evaluate(node => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight));
  expect(await height()).toBeCloseTo(2, 1);
  const expand = report.getByRole("button", { name: "Full summary" });
  await expect(expand).toHaveAttribute("aria-controls", await text.evaluate((node) => node.id));
  await expand.press("Enter");
  await expect(text).toHaveCSS("font-size", "20px");
  expect(await height()).toBeGreaterThanOrEqual(4);
  await report.getByRole("button", { name: "Collapse summary" }).press("Space");
  expect(await height()).toBeCloseTo(2, 1);
});
