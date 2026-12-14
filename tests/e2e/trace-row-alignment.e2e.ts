import { expect, test } from "@playwright/test";

/**
 * One left edge for every row on the reasoning rail.
 *
 * A trace row is `agentSurface.row` plus an `InlineDisclosureIcon`, so a tool
 * title, a thought label and a notice title all start one glyph column in from
 * the rail's own edge. Interim prose carries no glyph — nothing produced it
 * but the model writing a sentence — and it used to render flush to that edge,
 * so a sentence sat a glyph column to the left of every row around it and read
 * as though it had escaped the run it belongs to.
 *
 * Measured in a real browser rather than asserted against a class name: the
 * inset is composed from three tokens, and the failure this guards against is
 * the resolved geometry disagreeing, not the source text changing.
 */
test("interim prose starts on the same text column as every other trace row", async ({
  page,
}) => {
  await page.goto("/?stavePreview=turn-events");

  /* `02 · Interim · Tool · 최종 답변` — the one sample that puts interim prose
     and a tool row on the same rail. */
  const sample = page.locator("#event-2");
  await expect(sample).toBeVisible();

  const prose = sample
    .getByText("관련 파일의 레이아웃을 확인하고 있습니다.", { exact: true })
    .first();
  const toolTitle = sample.getByText("Bash", { exact: true }).first();
  await expect(prose).toBeVisible();
  await expect(toolTitle).toBeVisible();

  const [proseBox, toolBox] = await Promise.all([
    prose.boundingBox(),
    toolTitle.boundingBox(),
  ]);
  expect(proseBox, "interim prose is laid out").not.toBeNull();
  expect(toolBox, "tool row title is laid out").not.toBeNull();

  /* Sub-pixel tolerance only: this is the same column, not a similar one. */
  expect(Math.abs(proseBox!.x - toolBox!.x)).toBeLessThanOrEqual(0.5);
});

test("a trace header without folded steps keeps the disclosure header's box", async ({ page }) => {
  // A header turns into a disclosure once steps fold; its glyph and label must not move when it does.
  await page.goto("/?stavePreview=turn-events");
  const headers = page.locator('[data-trace-anchor="header"]');
  await expect(headers.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const boxes = await headers.evaluateAll((nodes) => nodes.map((node) => {
    const box = node.getBoundingClientRect();
    const glyph = node.querySelector("[data-aui-inline-disclosure-icon]")!.getBoundingClientRect();
    return { tag: node.tagName, height: box.height, glyphX: glyph.left - box.left, glyphY: glyph.top - box.top };
  }));
  const still = boxes.find((box) => box.tag === "DIV");
  const button = boxes.find((box) => box.tag === "BUTTON");
  expect(still, "the preview renders a header with nothing folded").toBeDefined();
  expect(button, "the preview renders a folding header").toBeDefined();
  expect(Math.abs(still!.height - button!.height)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(still!.glyphX - button!.glyphX)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(still!.glyphY - button!.glyphY)).toBeLessThanOrEqual(0.5);
});

for (const locale of ["en", "ko"]) {
  for (const theme of ["light", "dark"]) {
    test(`expanded file and JSON details stay inside the trace (${locale}, ${theme})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 360, height: 900 });
      await page.goto(`/?stavePreview=turn-events&toolDetails&lang=${locale}&theme=${theme}&density=${theme === "dark" ? "compact" : "regular"}`);
      const sample = page.locator("#event-1");
      const read = sample.locator("[data-tool-read-detail]");
      const grep = sample.locator("[data-tool-match-detail]");
      const json = sample.locator("[data-tool-json-detail]");
      await expect(read).toContainText(locale === "en" ? "From line 42" : "42번째 줄부터");
      await expect(read).toContainText(locale === "en" ? "up to 2 lines" : "최대 2줄");
      await expect(grep.getByRole("button")).toHaveCount(2);
      // The preview opens every collapsed control once on load, which reaches
      // the first JSON level; the object inside the array stays folded.
      const records = json.getByRole("button").filter({ hasText: '"records":' });
      await expect(records).toHaveAttribute("aria-expanded", "true");
      const entry = json.getByRole("button").filter({ hasText: "{…" });
      await expect(entry).toHaveAttribute("aria-expanded", "false");
      await expect(json.getByText('"status": "ready",', { exact: true })).toHaveCount(0);
      await entry.click();
      await expect(json.getByRole("button", { expanded: true })).toHaveCount(3);
      await expect(json.getByText('"status": "ready",', { exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);

      await page.evaluate(async () => {
        const clipboard: string[] = [];
        Object.assign(window, { toolDetailClipboard: clipboard });
        Object.defineProperty(navigator, "clipboard", {
          configurable: true, value: { writeText: async (text: string) => clipboard.push(text) },
        });
        await document.fonts.ready;
      });

      for (const width of [360, 760]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(read).toHaveCSS("font-size", "14px");
        await expect(grep).toHaveCSS("font-size", "14px");
        await expect(json).toHaveCSS("font-size", "14px");
        const geometry = await sample.evaluate((element) => {
          const trace = element.querySelector("[data-tool-run-status]")!.getBoundingClientRect();
          return Array.from(element.querySelectorAll("[data-tool-read-detail], [data-tool-match-detail], [data-tool-json-detail]"), (detail) => {
            const box = detail.getBoundingClientRect();
            return {
              inset: box.left - trace.left,
              rightInset: trace.right - box.right,
              overflow: detail.scrollWidth - detail.clientWidth,
            };
          });
        });
        expect(geometry).toHaveLength(3);
        for (const detail of geometry) {
          expect(detail.inset).toBeGreaterThan(0);
          expect(detail.inset).toBeCloseTo(geometry[0]!.inset, 0);
          expect(detail.rightInset).toBeGreaterThan(0);
          expect(detail.overflow).toBeLessThanOrEqual(1);
        }
      }

      await page.setViewportSize({ width: 360, height: 900 });
      await read.getByRole("button", { name: /\.tsx:42$/ }).press("Enter");
      await grep.getByRole("button", { name: /\.tsx:43$/ }).click();
      await expect(page.locator("[data-preview-opened-files] li")).toHaveText([
        '{"filePath":"src/components/session/message/very-long-file-name-for-trace-detail.tsx","line":42}',
        '{"filePath":"src/components/session/message/very-long-file-name-for-trace-detail.tsx","line":43}',
      ]);
      await sample.getByRole("button", { name: locale === "en" ? "Copy raw output" : "원본 출력 복사" }).click();
      await expect.poll(() => page.evaluate(() => Reflect.get(window, "toolDetailClipboard"))).toEqual([
        '{"records":[{"status":"ready","tags":["trace","preview"]}],"total":1}',
      ]);
    });
  }
}

for (const [locale, density, width, fontSize] of [
  ["en", "regular", 1000, 18],
  ["ko", "compact", 360, 22],
] as const) {
  test(`managed tools share the tool column and text center (${locale}, ${density})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/?stavePreview=agent-messages");
    await page.getByRole("slider").fill(String(fontSize));
    if (locale === "en") await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.evaluate(async ({ locale, density }) => {
      const runtime = "/src/i18n/runtime.ts";
      const theme = "/src/lib/themes/apply.ts";
      (await import(theme)).applyUiDensity({ density });
      await (await import(runtime)).i18n.changeLanguage(locale);
      await document.fonts.ready;
    }, { locale, density });
    for (const title of ["WebSearch", "Check page state", "Read workspace context"]) {
      const label = page.getByText(title, { exact: true }).first();
      await expect(label).toBeVisible();
      const metrics = await label.evaluate((text) => {
        const slot = text.closest("button")!.querySelector("[data-aui-inline-disclosure-icon]")!;
        const glyph = slot.querySelector("[data-aui-inline-disclosure-glyph] > *")!;
        const g = glyph.getBoundingClientRect();
        const t = text.getBoundingClientRect();
        const s = slot.getBoundingClientRect();
        return {
          dx: g.x + g.width / 2 - (s.x + s.width / 2),
          dy: g.y + g.height / 2 - (t.y + t.height / 2),
          sizeDelta: g.height - s.height,
          stroke: glyph.getAttribute("stroke"),
          muted: getComputedStyle(glyph).color === getComputedStyle(slot).color,
        };
      });
      // Allow only rounding of the fractional line height in the single-line row.
      expect(Math.abs(metrics.dy), title).toBeLessThanOrEqual(0.5);
      expect(Math.abs(metrics.dx), title).toBeLessThanOrEqual(0.5);
      expect(metrics.sizeDelta, title).toBe(0);
      expect(metrics.stroke, title).toBe("currentColor");
      expect(metrics.muted, title).toBe(true);
    }
  });
}
