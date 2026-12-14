import { expect, test, type Page } from "@playwright/test";

/**
 * Tables, charts, diagrams and appendices in a finished reply: what a copy
 * holds, what a chart says about missing readings, the enlarged diagram, and
 * where keyboard focus goes after each of them.
 */

async function captureClipboard(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value: string) => { document.body.dataset.copied = value; } },
    });
  });
}

const copied = (page: Page) => page.locator("body").getAttribute("data-copied");

async function openRichMarkdown(page: Page, query = "") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?stavePreview=rich-markdown${query}`);
  await expect(page.locator("[data-preview-reply] table").first()).toBeVisible();
}

async function openStructuredViews(page: Page, query = "") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?stavePreview=structured-views${query}`);
  await expect(page.locator('[data-structured-view="table"] tbody tr').first()).toBeVisible();
}

test.describe("Markdown tables", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 1400 });
    await captureClipboard(page);
  });

  test("copies the filtered, sorted rows as Markdown and TSV and says how many", async ({ page }) => {
    await openRichMarkdown(page);
    // The long table: its copy menu sits in the filter row.
    const table = page.locator("[data-preview-reply] [data-slot=table-container]").nth(1).locator("..");
    await table.getByRole("searchbox").fill("flaky");
    await expect(table).toContainText("3 of 14 rows");
    await table.getByRole("button", { name: "p95 latency" }).click();
    await table.getByRole("button", { name: "Copy table" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("3 of 14 rows matching the search · in the current sort order");
    await menu.getByRole("menuitem", { name: "Copy 3 rows as Markdown" }).click();
    expect(await copied(page)).toBe([
      "| Suite | Status | p95 latency | Share |",
      "| --- | --- | ---: | ---: |",
      "| suite-10 | flaky | 3 ms | 65.25% |",
      "| suite-7 | flaky | 18 ms | 43.50% |",
      "| suite-4 | flaky | 96 ms | 21.75% |",
    ].join("\n"));
    // Focus returns to the menu's trigger after a choice.
    await expect(table.getByRole("button", { name: "Copy table" })).toBeFocused();

    await table.getByRole("button", { name: "Copy table" }).click();
    await page.getByRole("menuitem", { name: "Copy 3 rows as TSV" }).click();
    expect(await copied(page)).toBe(
      "Suite\tStatus\tp95 latency\tShare\nsuite-10\tflaky\t3 ms\t65.25%\nsuite-7\tflaky\t18 ms\t43.50%\nsuite-4\tflaky\t96 ms\t21.75%",
    );
  });

  test("a table with links and code copies their source", async ({ page }) => {
    await openRichMarkdown(page);
    const table = page.locator("[data-preview-reply] [data-slot=table-container]").nth(2).locator("..");
    await expect(table).toContainText("Guide");
    // A short table floats its copy button over its corner, shown on hover or focus.
    const overlay = table.locator("[data-markdown-table-overlay]");
    await expect(overlay).toHaveCSS("opacity", "0");
    await table.hover();
    await expect(overlay).toHaveCSS("opacity", "1");
    await table.getByRole("button", { name: "Copy table" }).click();
    await expect(page.getByRole("menu")).toContainText("2 rows · in the written order");
    await page.getByRole("menuitem", { name: "Copy 2 rows as Markdown" }).click();
    expect(await copied(page)).toBe(
      "| Doc | Link |\n| --- | --- |\n| Guide | [open](https://example.com/guide) |\n| API | `src/api.ts` |",
    );
    await table.getByRole("button", { name: "Copy table" }).click();
    await page.getByRole("menuitem", { name: "Copy 2 rows as TSV" }).click();
    expect(await copied(page)).toBe("Doc\tLink\nGuide\topen (https://example.com/guide)\nAPI\tsrc/api.ts");
  });
});

test.describe("structured views", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 1400 });
    await captureClipboard(page);
  });

  test("the table copies every row the search keeps, not just the page, and names a selection", async ({ page }) => {
    await openStructuredViews(page);
    const table = page.locator('[data-structured-view="table"]');
    await table.getByRole("button", { name: "Export" }).click();
    await expect(page.getByRole("menu")).toContainText("All 32 rows · in the current sort order");
    await page.getByRole("menuitem", { name: "Copy 32 rows as TSV" }).click();
    const all = (await copied(page))!.split("\n");
    expect(all).toHaveLength(33);
    expect(all[0]).toBe("Suite\tTests\tCoverage\tDuration\tFlaky\tUpdated");

    await table.getByRole("searchbox").fill("renderer");
    await table.getByRole("button", { name: "Export" }).click();
    await expect(page.getByRole("menu")).toContainText("4 of 32 rows matching the search");
    await expect(page.getByRole("menuitem", { name: "Download 4 rows as CSV" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Copy 4 rows as Markdown" }).click();
    const markdown = (await copied(page))!.split("\n");
    expect(markdown).toHaveLength(6);
    expect(markdown[1]).toBe("| --- | ---: | ---: | ---: | :---: | --- |");
    for (const row of markdown.slice(2)) expect(row).toContain("renderer");

    // A cell range says what it covers.
    await table.getByRole("button", { name: "Select cells", exact: true }).click();
    const cell = (r: number, c: number) => table.locator("tbody tr").nth(r).locator("td").nth(c).getByRole("button");
    await cell(0, 1).click();
    await cell(1, 2).click({ modifiers: ["Shift"] });
    await expect(table.locator("[data-structured-table-selection]")).toHaveText(
      "4 cells selected (2 × 2): Tests, row 1 to Coverage, row 2",
    );
  });

  test("a chart states its unit, calls out a missing reading and switches to its data", async ({ page }) => {
    await openStructuredViews(page);
    const chart = page.locator('[data-structured-view="chart"]');
    await expect(chart.locator("[data-structured-view-unit]")).toHaveText("Unit: turns");
    await expect(chart.locator("[data-structured-view-missing]")).toHaveText(
      "1 value is missing. The chart leaves a gap there, which is not 0.",
    );
    await chart.getByRole("button", { name: "Table" }).click();
    const data = chart.locator("[data-structured-view-data-table]");
    await expect(data).toBeVisible();
    await expect(chart.locator(".recharts-wrapper")).toHaveCount(0);
    // Day 3 has no Codex reading; day 5 has 0 Claude turns. They read differently.
    const row = (index: number) => data.locator("tbody tr").nth(index).locator("td");
    await expect(row(2).nth(2).locator("[data-missing-value]")).toHaveText("—No value");
    await expect(row(4).nth(1)).toHaveText("0");
    await chart.getByRole("button", { name: "Copy table" }).click();
    await page.getByRole("menuitem", { name: "Copy 14 rows as TSV" }).click();
    const lines = (await copied(page))!.split("\n");
    expect(lines[0]).toBe("Item\tClaude\tCodex");
    expect(lines[3]).toBe("11-12\t74\t");
    expect(lines[5]).toBe("11-14\t0\t34");
    await chart.getByRole("button", { name: "Chart" }).click();
    await expect(chart.locator("svg.recharts-surface").first()).toBeVisible();
  });
});

test.describe("Mermaid diagrams", () => {
  test("enlarges, zooms, fits and returns focus; Show source swaps in the source", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 1200 });
    await openRichMarkdown(page);
    const expand = page.getByRole("button", { name: "Enlarge diagram" });
    await expect(expand).toBeVisible();
    await expand.click();
    const dialog = page.getByRole("dialog", { name: "Diagram" });
    await expect(dialog).toBeVisible();
    const zoom = dialog.locator("[data-mermaid-zoom]");
    // The whole diagram fits in the canvas once the dialog has settled.
    const canvas = dialog.locator("[data-mermaid-canvas]");
    await expect.poll(async () => {
      const canvasBox = (await canvas.boundingBox())!;
      const svgBox = (await canvas.locator("svg").boundingBox())!;
      return svgBox.x >= canvasBox.x - 0.5 && svgBox.x + svgBox.width <= canvasBox.x + canvasBox.width + 0.5;
    }).toBe(true);
    const fitted = await zoom.textContent();
    expect(Number.parseInt(fitted!, 10)).toBeLessThan(100);
    const canvasBox = (await canvas.boundingBox())!;

    await canvas.focus();
    await page.keyboard.press("1");
    await expect(zoom).toHaveText("100%");
    await page.keyboard.press("+");
    await expect(zoom).toHaveText("125%");
    await page.keyboard.press("0");
    await expect(zoom).toHaveText(fitted!);
    await dialog.getByRole("button", { name: "Zoom in" }).click();
    await expect(zoom).not.toHaveText(fitted!);
    await dialog.getByRole("button", { name: "Fit to view" }).click();
    await expect(zoom).toHaveText(fitted!);

    // Drag moves the diagram.
    const offset = async () => {
      const transform = await canvas.locator(":scope > div").evaluate((node) => (node as HTMLElement).style.transform);
      const [, x = "0", y = "0"] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(transform) ?? [];
      return { x: Number(x), y: Number(y) };
    };
    const before = await offset();
    await page.mouse.move(canvasBox.x + 200, canvasBox.y + 200);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + 260, canvasBox.y + 240);
    await page.mouse.up();
    const after = await offset();
    expect(after.x - before.x).toBeCloseTo(60, 1);
    expect(after.y - before.y).toBeCloseTo(40, 1);
    await canvas.focus();
    await page.keyboard.press("ArrowLeft");
    expect((await offset()).x - after.x).toBeCloseTo(48, 1);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(expand).toBeFocused();

    await expand.click();
    await page.getByRole("dialog", { name: "Diagram" }).getByRole("button", { name: "Show source" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const toggle = page.getByRole("button", { name: "Show diagram" });
    await expect(toggle).toBeFocused();
    await expect(page.locator("[data-preview-reply]")).toContainText("step0[Step 1] --> step1[Step 2]");
  });

  test("a diagram that cannot be drawn shows its source and the line it stopped on", async ({ page }) => {
    await openRichMarkdown(page);
    const error = page.locator("[data-mermaid-error]");
    await expect(error).toContainText("flowchart TD");
    await expect(error.locator('[data-mermaid-error-line="3"]')).toHaveText("Line 3 could not be read: B -->> C");
  });
});

test.describe("details appendices", () => {
  test("a long reply folds its appendix; find opens it and folds it back; other HTML stays text", async ({ page }) => {
    await openRichMarkdown(page);
    const details = page.locator("[data-markdown-details]");
    await expect(details).toHaveCount(1);
    await expect(details).not.toHaveAttribute("open", "");
    await expect(details.locator("summary")).toHaveText("Raw CI log (appendix)");
    await expect(page.locator("[data-preview-reply]")).toContainText('Inline <script>alert("not run")</script> markup stays text.');
    await expect(page.locator("[data-preview-reply] script")).toHaveCount(0);

    await page.locator("[data-preview-find]").fill("needle line");
    await expect(details).toHaveAttribute("open", "");
    await expect(details).toContainText("The needle line sits only in this appendix.");
    await page.locator("[data-preview-find]").fill("");
    await expect(details).not.toHaveAttribute("open", "");

    // A long summary keeps its disclosure mark on the first line.
    const summary = details.locator("summary");
    await summary.evaluate((node) => { node.style.inlineSize = "8em"; });
    await page.evaluate(() => document.fonts.ready);
    const checkMark = async () => {
      const geometry = await summary.evaluate((node) => {
        const icon = node.querySelector("svg")!.getBoundingClientRect();
        const label = node.querySelector("span:not([aria-hidden])")!;
        const box = label.getBoundingClientRect();
        const line = Number.parseFloat(getComputedStyle(label).lineHeight);
        return { lines: box.height / line, delta: icon.y + icon.height / 2 - box.y - line / 2 };
      });
      expect(geometry.lines).toBeGreaterThan(1.5);
      expect(Math.abs(geometry.delta)).toBeLessThanOrEqual(0.5);
    };
    await checkMark();

    // The reader's own toggle, from the keyboard, sticks.
    await details.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(details).toHaveAttribute("open", "");
    await expect(details.locator("table")).toBeVisible();
    await checkMark();
    await page.keyboard.press("Enter");
    await expect(details).not.toHaveAttribute("open", "");
  });
});

test.describe("narrow, Korean and dark", () => {
  test("toolbars wrap inside the reply column and the copy is translated", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 1200 });
    await captureClipboard(page);
    await openStructuredViews(page, "&lang=ko&theme=dark");
    const column = (await page.locator("[data-preview-reply]").boundingBox())!;
    const table = page.locator('[data-structured-view="table"]');
    const exportButton = table.getByRole("button", { name: "내보내기" });
    const box = (await exportButton.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(column.x + column.width + 0.5);
    await exportButton.click();
    await expect(page.getByRole("menu")).toContainText("전체 32행 · 현재 정렬 순서");
    await page.keyboard.press("Escape");
    await expect(exportButton).toBeFocused();
    const chart = page.locator('[data-structured-view="chart"]');
    await expect(chart.locator("[data-structured-view-unit]")).toHaveText("단위: turns");
    await expect(chart.getByRole("button", { name: "표" })).toBeVisible();
    await test.info().attach("structured-views-narrow-ko-dark", {
      body: await page.locator("[data-preview-reply]").screenshot(),
      contentType: "image/png",
    });

    await openRichMarkdown(page, "&lang=ko&theme=dark");
    const reply = (await page.locator("[data-preview-reply]").boundingBox())!;
    for (const button of await page.getByRole("button", { name: "표 복사" }).all()) {
      const buttonBox = (await button.boundingBox())!;
      expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(reply.x + reply.width + 0.5);
    }
    // Keyboard focus reveals a short table's floating copy button.
    const shortTableCopy = page.locator("[data-markdown-table-overlay]").first();
    await shortTableCopy.getByRole("button", { name: "표 복사" }).focus();
    await expect(shortTableCopy).toHaveCSS("opacity", "1");
    await page.getByRole("button", { name: "다이어그램 크게 보기" }).click();
    const dialog = page.getByRole("dialog", { name: "다이어그램" });
    const dialogBox = (await dialog.boundingBox())!;
    expect(dialogBox.x).toBeGreaterThanOrEqual(0);
    expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(390.5);
    await test.info().attach("mermaid-viewer-narrow-ko-dark", { body: await page.screenshot(), contentType: "image/png" });
  });
});
