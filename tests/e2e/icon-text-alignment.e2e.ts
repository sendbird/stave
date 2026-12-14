import { expect, test, type Locator, type Page } from "@playwright/test";

/** Compare the glyph with the first line box, not the whole wrapped copy. */
async function firstLineDelta(row: Locator, icon: string, text: string) {
  return row.evaluate((element, selectors) => {
    const glyph = element.querySelector(selectors.icon)!;
    const label = element.querySelector(selectors.text)!;
    const box = glyph.getBoundingClientRect();
    const copy = label.getBoundingClientRect();
    const lineHeight = Number.parseFloat(getComputedStyle(label).lineHeight);
    return box.y + box.height / 2 - (copy.y + lineHeight / 2);
  }, { icon, text });
}

async function mountIssueRow(page: Page) {
  await page.goto("/?stavePreview=aui-regressions");
  await expect(page.locator("main svg").first()).toBeVisible();
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const React = (await import(moduleUrl("react"))).default;
    const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
    const { TrackerIssueRow } = await import("/src/components/layout/issues/TrackerIssueRow.tsx");
    const { tickets } = await import("/src/dev/aui-regression-preview/fixtures.ts");
    const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.id = "alignment-issue-row";
    host.style.cssText = "padding:24px;width:1100px;max-width:100%";
    document.body.append(host);
    createRoot(host).render(React.createElement(StaveDesignProvider, null,
      React.createElement(TrackerIssueRow, {
        item: { ...tickets[0], task: { ...tickets[0].task, parentKey: "PREVIEW-0", title: "Subtask title ".repeat(20) } },
        now: new Date(), selected: false, onSelect: () => {}, onKickoff: () => {},
        onAttach: () => {}, onOpenStaveTask: () => {}, attachTargetLabel: null,
      }),
    ));
  });
  await expect(page.locator("#alignment-issue-row .lucide-corner-down-right")).toBeVisible();
}

test("return rows keep their mark on the title line and one height, and Got it folds the card into a divider", async ({ page }) => {
  await page.goto("/?stavePreview=task-panel&return=idle");
  const card = page.getByTestId("return-summary");
  await expect(card).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const rows = card.locator("[data-return-line]");
  const row = rows.first();
  const delta = () => firstLineDelta(row, "svg", "p");
  // Every row keeps its mark on its title line and the same height.
  const geometry = () => rows.evaluateAll((elements) => elements.map((element) => {
    const glyph = element.querySelector("svg")!.getBoundingClientRect();
    const title = element.querySelector("p")!;
    const line = Number.parseFloat(getComputedStyle(title).lineHeight);
    return {
      delta: glyph.y + glyph.height / 2 - (title.getBoundingClientRect().y + line / 2),
      height: element.getBoundingClientRect().height,
    };
  }));
  const wide = await geometry();
  expect(wide.length).toBeGreaterThan(1);
  for (const entry of wide) {
    expect(Math.abs(entry.delta)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(entry.height - wide[0]!.height)).toBeLessThanOrEqual(0.5);
  }
  // Without a next step in the handoff record, its row goes.
  await expect(card.locator('[data-return-line="next"]')).toHaveCount(1);
  await page.evaluate(async () => {
    const { useTaskHandoffStore } = await import("/src/store/task-handoff-store.ts");
    useTaskHandoffStore.setState((state) => ({
      records: Object.fromEntries(Object.entries(state.records).map(([key, record]) => [key, {
        ...record, sections: { ...record.sections, remaining: { ...record.sections.remaining, text: "" } },
      }])),
    }));
  });
  await expect(card.locator('[data-return-line="next"]')).toHaveCount(0);
  // A narrow conversation cuts the text, not the row: the action stays beside it.
  await page.getByTestId("side-chat-frame").evaluate((element) => {
    element.style.cssText = "flex:0 0 300px;min-width:0;width:300px";
  });
  expect(Math.abs(await delta())).toBeLessThanOrEqual(0.5);
  const box = (await row.boundingBox())!;
  const title = (await row.locator("p").first().boundingBox())!;
  const action = (await row.getByRole("button").boundingBox())!;
  expect(action.y).toBeGreaterThanOrEqual(box.y);
  expect(action.y + action.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
  expect(action.x).toBeGreaterThanOrEqual(title.x + title.width);
  await card.getByRole("button", { name: "Got it", exact: true }).click();
  const divider = card.getByRole("button", { expanded: false });
  await expect(card).toHaveAttribute("data-collapsed", "true");
  await expect(divider).toBeFocused();
  await divider.click();
  await expect(card).toHaveAttribute("data-collapsed", "false");
  await expect(card.locator("[data-return-action]").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card).toHaveAttribute("data-collapsed", "true");
});

test("run check marks stay on the first line when criteria wrap and when details grow", async ({ page }) => {
  await page.goto("/?stavePreview=review");
  const rows = page.locator('li[class*="agentRunStyles.check "]');
  await expect(rows).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 640]) {
    await page.locator("main").evaluate((element, width) => {
      element.style.width = `${width}px`;
      element.style.maxWidth = `${width}px`;
    }, width);
    for (const row of await rows.all()) {
      await expect(row.locator('[class*="checkState"]')).toHaveCSS("font-size", "14px");
      expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(Math.abs(await firstLineDelta(row, "svg", '[class*="checkText"]'))).toBeLessThanOrEqual(0.5);
    }
  }
  await page.goto("/?stavePreview=agent-run");
  const wakeUps = page.locator('[data-preview-case="Wake-ups"] [class*="agentRunStyles.check "]');
  await expect(wakeUps).not.toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  for (const row of await wakeUps.all()) {
    expect(Math.abs(await firstLineDelta(row, "svg", '[class*="checkText"]'))).toBeLessThanOrEqual(0.5);
  }
});

test("the attached review check centers with its label in the shelf and progress panel", async ({ page }) => {
  await page.goto("/?stavePreview=composer-frame&case=reviews");
  const row = page.locator('[data-testid="composer-shelf-review"][data-status="ready"]');
  await row.getByRole("button", { name: "Attach", exact: true }).click();
  const check = row.locator("svg.lucide-check");
  await expect(check).toBeVisible();
  const labelDelta = async (glyph: Locator) => glyph.evaluate((svg) => {
    const host = svg.parentElement!;
    const labelElement = host.querySelector("span");
    const range = document.createRange();
    const text = [...host.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
    if (text) range.selectNodeContents(text);
    // Compare line boxes; a font's text range includes different ascent/leading.
    const label = labelElement?.getBoundingClientRect() ?? range.getBoundingClientRect();
    const icon = svg.getBoundingClientRect();
    return icon.y + icon.height / 2 - (label.y + label.height / 2);
  });
  expect(Math.abs(await labelDelta(check))).toBeLessThanOrEqual(0.5);
  await row.getByRole("button", { name: "View", exact: true }).click();
  const panelCheck = page.getByTestId("agent-progress-panel").locator('span:has(> svg.lucide-check)').filter({ hasText: "Attached to your message" }).locator("svg");
  await expect(panelCheck).toBeVisible();
  expect(Math.abs(await labelDelta(panelCheck))).toBeLessThanOrEqual(0.5);
});

test("subtask arrows align with long titles without losing ellipsis", async ({ page }) => {
  await mountIssueRow(page);
  const host = page.locator("#alignment-issue-row");
  const delta = await host.locator("svg.lucide-corner-down-right").evaluate((svg) => {
    const title = svg.parentElement!;
    const text = title.querySelector("span");
    const range = document.createRange();
    range.selectNodeContents(title.lastChild!);
    const label = text?.getBoundingClientRect() ?? range.getBoundingClientRect();
    const icon = svg.getBoundingClientRect();
    return icon.y + icon.height / 2 - (label.y + label.height / 2);
  });
  expect(Math.abs(delta)).toBeLessThanOrEqual(0.5);
  const title = host.locator('[title^="Subtask title"]');
  expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const copy = title.locator("span");
  await expect(copy).toHaveCSS("text-overflow", "ellipsis");
  expect(await copy.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
});

test("priority glyphs center inside their fixed issue-row slots", async ({ page }) => {
  await mountIssueRow(page);
  const delta = await page.locator('#alignment-issue-row [role="img"][aria-label="High priority"]').evaluate((icon) => {
    const glyph = icon.querySelector("svg")!.getBoundingClientRect();
    const slot = icon.parentElement!.getBoundingClientRect();
    return glyph.y + glyph.height / 2 - (slot.y + slot.height / 2);
  });
  expect(Math.abs(delta)).toBeLessThanOrEqual(0.5);
});

test("palette icons center on titles with subtitles and context badges", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette");
  const row = page.getByRole("option").filter({ hasText: "Show Information Panel" });
  await expect(row).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(Math.abs(await firstLineDelta(row, "svg", '[class*="itemTitle "]'))).toBeLessThanOrEqual(0.5);
  await expect(row.getByText("Active task", { exact: true })).toBeVisible();
});

test("external agent cards keep long titles, actions and facts inside narrow and wide columns", async ({ page }) => {
  for (const [lang, theme, width] of [["ko", "dark", 320], ["en", "light", 760]] as const) {
    await page.goto(`/?stavePreview=activity&lang=${lang}&theme=${theme}&width=${width}`);
    const card = page.locator('[data-external-session="claude-1"] > [data-agent-summary="card"]');
    await expect(card).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const geometry = await card.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      const title = node.querySelector("h4")!.parentElement!;
      const action = node.querySelector("button")!.getBoundingClientRect();
      const facts = node.querySelector("p")!.getBoundingClientRect();
      return { width: node.clientWidth, content: node.scrollWidth, fitsButton: action.right <= bounds.right + 1,
        fitsFacts: facts.right <= bounds.right + 1, titleHeight: title.clientHeight, line: Number.parseFloat(getComputedStyle(title).lineHeight) };
    });
    expect(geometry.content).toBeLessThanOrEqual(geometry.width + 1);
    expect(geometry.fitsButton && geometry.fitsFacts).toBe(true);
    expect(geometry.titleHeight).toBeLessThanOrEqual(2 * geometry.line + 1);
  }
});

// The real mark (including a nested loader), not its outer wrapper, must
// stay centered within half a CSS pixel of the first line after rounding.
async function expectMarks(rows: Locator, icon: string, text: string) {
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    expect.soft(Math.abs(await firstLineDelta(row, icon, text)), (await row.textContent())?.slice(0, 80)).toBeLessThanOrEqual(0.5);
  }
}

for (const [width, language, theme, density, size] of [
  [420, "ko", "dark", "compact", 20],
  [1000, "en", "light", "regular", 16],
] as const) {
  test(`plan and activity marks follow the title line in every placement (${language}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const placement of ["docked", "floating", "panel"]) {
      await page.goto(`/?stavePreview=composer-frame&case=running&placement=${placement}&theme=${theme}`);
      const plan = page.getByTestId("shelf-plan");
      await expect(plan.locator("li")).toHaveCount(7);
      if (placement !== "panel") {
        const name = placement === "docked" ? "Show activity details" : "Show the activity card";
        await page.getByRole("button", { name, exact: true }).click();
      }
      await page.evaluate(async ({ language, density, size }) => {
        const themeModule = "/src/lib/themes/apply.ts";
        const runtime = "/src/i18n/runtime.ts";
        (await import(themeModule)).applyUiDensity({ density });
        await (await import(runtime)).i18n.changeLanguage(language);
        document.documentElement.style.fontSize = size + "px";
        await document.fonts.ready;
      }, { language, density, size });
      await expect(page.locator("html")).toHaveCSS("font-size", size + "px");
      await expectMarks(plan.locator("li"), "[data-aui-loader-mark], svg", '[class*="planStyles.stepTitle"]');
      await expectMarks(page.locator("[data-turn-activity-item-id]"), "svg", "p > span");
    }
  });
}

test("message, subagent and run headers align to the first line of their copy", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const preview of ["turn-events", "agent-messages", "agent-run"]) {
    await page.goto("/?stavePreview=" + preview);
    await expect(page.locator("svg").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [380, 960]) {
      await page.setViewportSize({ width, height: 900 });
      if (preview === "turn-events") {
        await expectMarks(page.locator('li:has(> [class*="planStyles.stepTitle"])'), "[data-aui-loader-mark], svg", '[class*="planStyles.stepTitle"]');
        await expectMarks(page.locator('header:has([class*="userInputCardStyles.headerTitle"])'), "svg", "h3");
      } else if (preview === "agent-messages") {
        await expectMarks(page.locator('[data-run-status] [class*="runStyles.head "]:has(> [aria-hidden])'), "svg", "h3");
      } else {
        await expectMarks(page.getByTestId("agent-run-sign-off"), "svg", "p");
        await expectMarks(page.getByTestId("agent-run-panel").locator("header").filter({ has: page.locator('[class*="agentRunStyles.headRow"]') }), "svg", "p");
        await expectMarks(page.locator('[data-preview-case="Report only"]').getByTestId("agent-run-report"), "svg", "h3");
        await expectMarks(page.locator('button:has([class*="promptStageTitle"])'), "[data-aui-inline-disclosure-icon]", '[class*="promptStageTitle"]');
      }
    }
  }
});

test("agent branches keep both marks aligned when text is enlarged", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?stavePreview=aui-regressions");
  const branch = page.getByRole("treeitem", { name: /^aui-trace-polish-v2/ });
  await expect(branch).toBeVisible();
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "20px";
    await document.fonts.ready;
  });
  await expect(page.locator("html")).toHaveCSS("font-size", "20px");
  await expectMarks(branch, "[data-work-graph-disclosure] svg", "p > span");
  await expectMarks(branch, "[data-state]", "p > span");
});

// These rows can grow below their title. Check the painted glyph, not the
// full-height button or an enclosing tile that could hide a baseline gap.
for (const [preview, row, mark, label] of [
  ["task-panel&return=idle", 'h2:has(> [class*="headerIcon"]):has(> span)', "svg", "span"],
  ["turn-events", '[class*="noticeContent"]', "[data-aui-inline-disclosure-icon]", '[class*="noticeTitle"]'],
  ["agent-progress", '[data-step-id]:has([class*="childTitle"])', ".lucide-bot", '[class*="childTitle"]'],
  ["github-pr-activity", 'button:has([class*="inboxRowRepo"])', ".lucide-git-pull-request", '[class*="inboxRowRepo"] > span'],
  ["information-rows", '[class*="linkRowBody"]:has(> [class*="linkRowMark"] svg)', "svg", '[class*="linkRowTitleLine"] button'],
  ["aui-regressions", '[class*="boardCardKeyGroup"]', "svg", '[class*="boardCardKey "]'],
  ["lens-review", 'p[role="status"][class*="verdict"]', "svg", "span"],
  ["tars&requests=approval", '[data-tars-agent-request] [class*="confirmHeader"]', "svg", "p"],
  ["kickoff", '[class*="headerRow"]:has(.lucide-rocket)', ".lucide-rocket", "h2"],
] as const) {
  for (const [width, lang, theme, density] of [[1200, "en", "light", "regular"], [400, "ko", "dark", "compact"]] as const) {
    test(`leading marks stay on the first line in ${preview} (${lang}, ${theme})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 980 });
      await page.goto(`/?stavePreview=${preview}&lang=${lang}&theme=${theme}&density=${density}`);
      const rows = page.locator(row).filter({ visible: true });
      await expect(rows.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expectMarks(rows, mark, label);
    });
  }
}
