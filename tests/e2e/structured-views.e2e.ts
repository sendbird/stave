import { expect, test, type Page } from "@playwright/test";

/** The dev preview: one finished reply with every structured view type. */
async function openPreview(page: Page, theme: "light" | "dark") {
  await page.setViewportSize({ width: 900, height: 1400 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?stavePreview=structured-views&theme=${theme}`);
  await expect(page.locator('[data-structured-view="table"] tbody tr').first()).toBeVisible();
}

const cellTexts = (page: Page, column: number) =>
  page
    .locator('[data-structured-view="table"] tbody tr')
    .evaluateAll((rows, index) => rows.map((row) => row.children[index]?.textContent?.trim() ?? ""), column);

for (const theme of ["light", "dark"] as const) {
  test(`draws every view type from tool results and fences (${theme})`, async ({ page }) => {
    await openPreview(page, theme);
    for (const type of ["table", "chart", "timeline", "heatmap"]) {
      await expect(page.locator(`[data-structured-view="${type}"]`)).toHaveCount(1);
    }
    // One stats view from the tool, one from the fence.
    await expect(page.locator('[data-structured-view="stats"]')).toHaveCount(2);
    // The chart is drawn as SVG, not left as a placeholder.
    await expect(page.locator('[data-structured-view="chart"] svg').first()).toBeVisible();
    await expect(page.locator("[data-structured-view-placeholder]")).toHaveCount(0);
    // The invalid fence keeps its source and says why.
    await expect(page.locator("[data-structured-view-error]")).toContainText("Unknown view type");

    // Each view stays inside the reply column.
    const column = await page.locator("[data-preview-reply]").boundingBox();
    for (const view of await page.locator("[data-structured-view]").all()) {
      const box = await view.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(column!.x - 0.5);
      expect(box!.x + box!.width).toBeLessThanOrEqual(column!.x + column!.width + 0.5);
    }
    await test.info().attach(`structured-views-${theme}`, {
      body: await page.locator("[data-preview-reply]").screenshot(),
      contentType: "image/png",
    });
  });
}

test("the table view sorts, searches and pages its inline rows", async ({ page }) => {
  await openPreview(page, "light");
  const table = page.locator('[data-structured-view="table"]');
  await expect(table.locator("tbody tr")).toHaveCount(10);
  await expect(table).toContainText("Page 1 of 4");

  // The view's own sort: duration, longest first.
  const durations = await cellTexts(page, 3);
  expect(durations[0]).toBe("3.1m");

  await table.getByRole("button", { name: "Tests" }).click();
  const ascending = (await cellTexts(page, 1)).map((text) => Number(text.replaceAll(",", "")));
  expect(ascending).toEqual([...ascending].sort((a, b) => a - b));

  await table.getByRole("searchbox").fill("renderer");
  await expect(table.locator("tbody tr")).toHaveCount(4);
  for (const suite of await cellTexts(page, 0)) expect(suite).toContain("renderer");
  await expect(table).toContainText("4 of 32 rows");

  await table.getByRole("searchbox").fill("");
  await table.getByRole("button", { name: "Next" }).click();
  await expect(table).toContainText("Page 2 of 4");
});

test("a table view offers its filter past the Markdown table threshold, at the Export button's height", async ({ page }) => {
  await openPreview(page, "light");
  // The preview's table has 32 rows: its filter sits beside Export at one control height.
  const table = page.locator('[data-structured-view="table"]');
  const search = table.getByRole("searchbox");
  const exportButton = table.getByRole("button", { name: /export/i });
  const searchBox = (await search.boundingBox())!;
  const exportBox = (await exportButton.boundingBox())!;
  expect(Math.abs(searchBox.height - exportBox.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(searchBox.y + searchBox.height / 2 - (exportBox.y + exportBox.height / 2))).toBeLessThanOrEqual(1);

  // A table at the threshold is read whole, without a filter.
  const shown = await page.evaluate(async () => {
    const { default: React } = await import("/node_modules/.vite/deps/react.js");
    const { default: { createRoot } } = await import("/node_modules/.vite/deps/react-dom_client.js");
    const { default: StructuredViewRenderer } = await import("/src/components/ai-elements/structured-view-renderer.tsx");
    const { TABLE_FILTER_ROW_THRESHOLD } = await import("/src/lib/markdown/table-sort.ts");
    const results: Record<string, boolean> = {};
    for (const count of [TABLE_FILTER_ROW_THRESHOLD, TABLE_FILTER_ROW_THRESHOLD + 1]) {
      const host = document.createElement("div");
      document.body.append(host);
      const spec = { type: "table", columns: [{ key: "suite", label: "Suite" }],
        rows: Array.from({ length: count }, (_, index) => ({ suite: `suite-${index}` })) };
      createRoot(host).render(React.createElement(StructuredViewRenderer, { spec }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      results[String(count)] = host.querySelector('input[type="search"]') !== null;
      host.remove();
    }
    return results;
  });
  expect(shown).toEqual({ "10": false, "11": true });
});

test("cell ranges copy the displayed rectangle and clear on search, sort and paging", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (value: string) => { document.body.dataset.copied = value; },
    } });
  });
  await openPreview(page, "dark");
  const table = page.locator('[data-structured-view="table"]');
  const select = table.getByRole("button", { name: "Select cells", exact: true });
  const copy = table.getByRole("button", { name: "Copy selected cells" });
  const cell = (r: number, c: number) => table.locator("tbody tr").nth(r).locator("td").nth(c).getByRole("button");
  const expected = await table.locator("tbody tr").evaluateAll(rows => rows.slice(0, 2)
    .map(row => Array.from(row.children).slice(2, 4).map(td => td.textContent?.trim()).join("\t")).join("\n"));
  await select.click();
  await cell(1, 3).click();
  await cell(0, 2).click({ modifiers: ["Shift"] });
  await expect(table.locator('tbody [aria-pressed="true"]')).toHaveCount(4);
  await copy.click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", expected);
  await cell(0, 2).click();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(cell(0, 3)).toBeFocused();
  await expect(table.locator('tbody [aria-pressed="true"]')).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(select).toBeFocused();
  await select.click();
  await table.getByRole("button", { name: "Tests", exact: true }).click();
  await expect(copy).toHaveCount(0);
  await select.click();
  await table.getByRole("button", { name: "Next" }).click();
  await expect(copy).toHaveCount(0);
  await select.click();
  await table.getByRole("searchbox").fill("renderer");
  await expect(copy).toHaveCount(0);
});
