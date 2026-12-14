import { expect, test } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { seedBridgeScale } from "./bridge-scale.fixture";

const baseline = process.env.BRIDGE_SCALE_BASELINE === "1";
const phase = baseline ? "before" : "after";
// Measurement files and screenshots are written only on request, never in the CI gate.
const artifacts = process.env.BRIDGE_SCALE_ARTIFACTS ? `${process.env.BRIDGE_SCALE_ARTIFACTS}/${phase}` : null;

// Budgets: about 3x the values measured on the PR's shared CI runners
// (docs/developer/bridge-scale.md), so a real regression fails while runner
// noise does not. Mounted rows are deterministic: the viewport plus overscan.
const BUDGET = { renderedRows: 66, firstRenderMs: 7_500, scrollFrameMs: 450 };

for (const [language, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  for (const width of [1440, 1024]) {
    test(`Bridge scale ${language} ${theme} ${width}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 1000 });
      await seedBridgeScale(page);
      const client = await page.context().newCDPSession(page);
      await client.send("Performance.enable");
      const before = await client.send("Performance.getMetrics");
      const started = Date.now();
      await page.getByTestId("top-bar").getByRole("button", { name: "Open Bridge" }).click();
      await expect(page.locator('[data-bridge-filter="all"]')).toHaveText("All conversations 2000", { timeout: 20_000 });
      const firstRenderMs = Date.now() - started;
      await page.evaluate(async ({ language, theme }) => {
        const { i18n } = await import(performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/i18n/index.ts")?.name ?? "/src/i18n/index.ts");
        const { useAppStore } = await import(performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")?.name ?? "/src/store/app.store.ts");
        await i18n.changeLanguage(language);
        useAppStore.getState().updateSettings({ patch: { themeMode: theme } });
        await document.fonts.ready;
      }, { language, theme });
      const rows = page.locator("[data-bridge-row]");
      await expect(rows.first()).toBeVisible();
      const renderedRows = await rows.count();
      await expect(page.locator("[data-bridge-row][aria-pressed=true]")).toHaveCount(1);
      const after = await client.send("Performance.getMetrics");
      const metric = (metrics: { metrics: Array<{ name: string; value: number }> }, name: string) => metrics.metrics.find(metric => metric.name === name)?.value ?? 0;
      const frameMs = await page.evaluate(async () => {
        const row = document.querySelector("[data-bridge-row]");
        let scroll = row?.parentElement;
        while (scroll && (!/(auto|scroll)/.test(getComputedStyle(scroll).overflowY) || scroll.scrollHeight <= scroll.clientHeight)) scroll = scroll.parentElement;
        if (!scroll) throw new Error("Missing table scroll owner");
        const start = performance.now();
        scroll.scrollTop = scroll.scrollHeight / 2;
        if (scroll.scrollTop <= 0) throw new Error("Table scroll did not move");
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        return performance.now() - start;
      });
      const measurements = {
        phase, language, theme, width, tasks: 2000, workspaces: 40, repositories: 8,
        renderedRows, firstRenderMs, scrollFrameMs: frameMs,
        scriptingMs: (metric(after, "ScriptDuration") - metric(before, "ScriptDuration")) * 1000,
        heapBytes: metric(after, "JSHeapUsedSize"),
      };
      console.log(JSON.stringify(measurements));
      if (artifacts) {
        await mkdir(artifacts, { recursive: true });
        await writeFile(`${artifacts}/${language}-${theme}-${width}.json`, JSON.stringify(measurements, null, 2));
        await page.screenshot({ path: `${artifacts}/${language}-${theme}-${width}.png`, fullPage: true, animations: "disabled" });
      }
      if (baseline) {
        if (process.env.BRIDGE_SCALE_ENFORCE_BOUNDS === "1") expect(renderedRows).toBeLessThan(BUDGET.renderedRows);
        return;
      }

      expect(renderedRows).toBeLessThan(BUDGET.renderedRows);
      expect(firstRenderMs).toBeLessThan(BUDGET.firstRenderMs);
      expect(frameMs).toBeLessThan(BUDGET.scrollFrameMs);
      const selected = page.locator('[data-bridge-row][aria-pressed="true"]');
      const first = await selected.getAttribute("data-windowed-key");
      const initiallyMounted = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-windowed-key")));
      // The active conversation is pinned outside the scrolled window. Focus a
      // visible row first, then move to the start before testing the far edge.
      const visible = await rows.evaluateAll((nodes) => nodes.findIndex((node) => {
        const box = node.getBoundingClientRect();
        return box.top >= window.innerHeight / 2 && box.bottom <= window.innerHeight;
      }));
      expect(visible).toBeGreaterThanOrEqual(0);
      await rows.nth(visible).click();
      await expect(selected).toBeFocused();
      await page.keyboard.press("Home");
      await expect(selected).toHaveAttribute("data-windowed-key", first!);
      await expect(selected).toBeFocused();
      await expect(selected).toBeInViewport();
      await selected.press("End");
      await expect.poll(() => selected.getAttribute("data-windowed-key")).not.toBe(first);
      await expect(selected).toBeFocused();
      await expect(selected).toBeInViewport();
      expect(initiallyMounted).not.toContain(await selected.getAttribute("data-windowed-key"));
      await page.keyboard.press("Home");
      await expect(selected).toHaveAttribute("data-windowed-key", first!);
      await expect(selected).toBeFocused();
      await expect(selected).toBeInViewport();
      await expect.poll(() => rows.count()).toBeLessThan(BUDGET.renderedRows);
      await client.detach();
    });
  }
}
