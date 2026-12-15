import { expect, test } from "@playwright/test";

for (const [lang, width, theme] of [["en", 320, "light"], ["ko", 384, "dark"]] as const) {
  test(`search earlier runs without changing the live task (${lang}, ${width})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: width + 32, height: 800 });
    await page.goto(`/?stavePreview=task-panel&task=agent-run&runHistory=1&panelWidth=${width}&lang=${lang}&theme=${theme}`);
    const picker = page.getByTestId("task-run-picker");
    await expect(picker).toBeVisible();
    expect((await page.getByTestId("task-panel-frame").boundingBox())?.width).toBe(width);
    await picker.getByRole("combobox").click();
    await expect(page.getByRole("option", { name: /Different/ })).toHaveCount(0);
    const search = page.getByPlaceholder(lang === "en" ? "Search by assignment or run ID" : "작업 내용이나 실행 ID 검색");
    await search.fill("does-not-exist");
    await expect(page.getByRole("option")).toHaveCount(0);
    await search.fill("earlier-pagination");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.getByRole("option").click();
    await expect(page.getByTestId("task-linked-run")).toContainText("earlier-pagination");
    await expect(page.getByTestId("agent-run-panel")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    expect(await picker.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByTestId("task-section-outputs").click();
    await expect(page.getByTestId("task-section-outputs")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("task-linked-run")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("earlier-run.png") });
    await page.getByTestId("task-linked-run").getByRole("button").click();
    await expect(page.getByTestId("task-linked-run")).toHaveCount(0);
    await expect(page.getByTestId("agent-run-panel")).toBeVisible();
  });
}

test("an earlier Agent run shows each decision once, including when its stage is expanded", async ({ page }) => {
  await page.goto("/?stavePreview=task-panel&task=agent-run&run=reviewing&runHistory=1&lang=en");
  await page.getByTestId("task-run-picker").getByRole("combobox").click();
  await page.getByPlaceholder("Search by assignment or run ID").fill("earlier-pagination");
  await page.getByRole("option").click();
  await expect(page.getByTestId("task-linked-run")).toContainText("earlier-pagination");
  const panel = page.getByRole("tabpanel");
  await panel.getByRole("button", { name: "Run details" }).click();
  for (const section of ["steps", "activity"]) {
    if (section === "activity") await page.getByTestId("task-section-activity").click();
    const work = panel.locator('button[aria-controls="agent-run-stage-work"]');
    await work.click();
    await expect(work).toHaveAttribute("aria-expanded", "true");
    await expect(panel.getByText("Offset pagination", { exact: true })).toHaveCount(1);
    await expect(panel.getByText("The client already sends page numbers.", { exact: true })).toHaveCount(1);
  }
});
