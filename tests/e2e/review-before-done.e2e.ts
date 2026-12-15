import { expect, test } from "@playwright/test";

const copy = {
  en: { label: "Review before done", default: "When behavior changes", assessment: "already merged into the default branch", off: "Off", offHint: "A run ends when the work is done and verified, without a review." },
  ko: { label: "완료 전 리뷰", default: "동작이 바뀔 때", assessment: "기본 브랜치에 이미 병합된 작업", off: "안 함", offHint: "작업을 마치고 검증하면 리뷰 없이 실행을 끝냅니다." },
} as const;

for (const [locale, theme] of [["en", "light"], ["en", "dark"], ["ko", "light"], ["ko", "dark"]] as const) {
  test(`an editing agent offers Review before done in its Workflow (${locale}, ${theme})`, async ({ page }, testInfo) => {
    await page.goto(`/?stavePreview=agents&edit=1&theme=${theme}&lang=${locale}`);
    await page.getByRole("button", { name: locale === "ko" ? "에이전트 설정" : "Agent settings" }).click();
    const strings = copy[locale];
    const label = page.locator("dt", { hasText: strings.label });
    await expect(label).toBeVisible();
    const section = label.locator("xpath=ancestor::dl/..");
    await expect(section).toContainText(strings.default);
    await expect(section).toContainText(strings.assessment);
    await section.screenshot({ path: testInfo.outputPath("review-before-done.png") });
    await page.getByRole("combobox", { name: strings.label }).click();
    await page.getByRole("option", { name: strings.off }).click();
    await expect(section).toContainText(strings.offHint);
  });
}
