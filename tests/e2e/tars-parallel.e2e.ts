import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"]) for (const lang of ["en", "ko"]) for (const density of ["regular", "compact"]) {
  test(`observed queue reasons fit the card ${theme} ${lang} ${density}`, async ({ page }) => {
    await page.goto(`/?stavePreview=tars&tray=true&queued=true&theme=${theme}&lang=${lang}&density=${density}`);
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => page.evaluate(() => [...document.fonts].some((face) => face.family.includes("Geist") && face.status === "loaded"))).toBe(true);
    for (const width of [1440, 600]) {
      await page.setViewportSize({ width, height: 1000 });
      if (width === 600) await page.getByRole("button", { name: lang === "ko" ? "확인 필요 1 · 진행 중 3 · 끝난 일 1" : "1 needs you · 3 in progress · 1 done", exact: true }).click();
      const wait = page.locator('[data-tars-queue-wait="capacity"]').filter({ visible: true });
      // The card's line names the wait in its own short words; the scheduler's full reason is in the detail.
      await expect(wait).toContainText(lang === "ko" ? "대기: 빈 자리 — 1개 중 1개 실행 중" : "Waiting: a free slot — 1 of 1 running");
      const box = await wait.evaluate((node) => {
        const a = node.getBoundingClientRect(), b = node.closest("[data-tars-card]")!.getBoundingClientRect();
        return { left: a.left - b.left, right: b.right - a.right, scroll: node.scrollWidth, client: node.clientWidth };
      });
      // The status sentence must wrap inside the owning card, with only rounding tolerance.
      expect(box.left).toBeGreaterThanOrEqual(-1);
      expect(box.right).toBeGreaterThanOrEqual(-1);
      expect(box.scroll).toBeLessThanOrEqual(box.client + 1);
    }
  });
}
