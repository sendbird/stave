import { expect, test } from "@playwright/test";

const copy = {
  en: { label: "Review before done", default: "When behavior changes", documentation: "Markdown documentation changes can finish after verification in Work", off: "Off", offHint: "A run ends when the work is done and verified, without a review." },
  ko: { label: "완료 전 리뷰", default: "동작이 바뀔 때", documentation: "Markdown 문서 변경은 작업 단계에서 검증하고 끝낼 수 있습니다", off: "안 함", offHint: "작업을 마치고 검증하면 리뷰 없이 실행을 끝냅니다." },
} as const;

for (const [locale, theme] of [["en", "light"], ["en", "dark"], ["ko", "dark"]] as const) {
  test(`an editing agent offers Review before done in its Workflow (${locale}, ${theme})`, async ({ page }, testInfo) => {
    await page.goto(`/?stavePreview=agents&edit=1&theme=${theme}`);
    await page.evaluate(async ({ locale, modulePath }) => {
      const { applyAppLocale } = await import(modulePath);
      applyAppLocale(locale);
    }, { locale, modulePath: "/src/i18n/index.ts" });
    const strings = copy[locale];
    const label = page.locator("dt", { hasText: strings.label });
    await expect(label).toBeVisible();
    const section = label.locator("xpath=ancestor::dl/..");
    await expect(section).toContainText(strings.default);
    await expect(section).toContainText(strings.documentation);
    await section.screenshot({ path: testInfo.outputPath("review-before-done.png") });
    await page.getByRole("combobox", { name: strings.label }).click();
    await page.getByRole("option", { name: strings.off }).click();
    await expect(section).toContainText(strings.offHint);
  });
}
