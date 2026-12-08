import { expect, test, type Page } from "@playwright/test";

const toastTitle = (page: Page, text: string) => page.locator(".atelier-toast-stack", { hasText: text });

async function createWorkspace(page: Page, lang: string, prefix = "feature/review") {
  await page.getByTestId("preview-start").click();
  const dialog = page.getByRole("dialog", { name: lang === "ko" ? "새 워크스페이스" : "New workspace" });
  await dialog.getByRole("textbox", { name: lang === "ko" ? "워크스페이스 브랜치 접두사" : "Workspace Branch Prefix" }).fill(prefix);
  await dialog.getByRole("button", { name: lang === "ko" ? "만들기" : "Create", exact: true }).click();
  await expect(dialog).toBeHidden();
  return dialog;
}

const release = (page: Page, step: string) => page.getByTestId(`preview-${step}`).click();

for (const lang of ["en", "ko"]) {
  for (const theme of ["light", "dark"]) {
    test(`workspace creation continues in the toast and reopens on failure (${lang} / ${theme})`, async ({ page }) => {
      const ko = lang === "ko";
      await page.setViewportSize({ width: ko ? 560 : 1200, height: 800 });
      await page.goto(`/?stavePreview=workspace-creation&lang=${lang}&theme=${theme}`);
      const dialog = await createWorkspace(page, lang);
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b).*$/);
      const active = page.getByTestId("preview-active-workspace");
      const progress = dialog.getByRole("region", { name: ko ? "워크스페이스 준비 중" : "Preparing workspace" });
      const description = page.locator('[data-aui-slot="description"]');
      await expect(description.filter({ hasText: ko ? "worktree 만들기" : "Create worktree" })).toBeVisible();
      await expect(active).toHaveAttribute("data-workspace-id", "preview-existing");
      await release(page, "checkout");
      await expect(description.filter({ hasText: ko ? "재사용할 파일 복사" : "Copy reusable files" })).toBeVisible();
      await release(page, "copy");
      await expect(description.filter({ hasText: ko ? "설정 실행" : "Run setup" })).toBeVisible();
      await release(page, "setup");
      await expect(progress.getByRole("status")).toContainText(ko ? "3단계 실패: 설정 실행" : "Step 3 of 4 failed: Run setup");
      await expect(progress.getByRole("status")).toContainText(/feature\/review-[0-9a-f]{16}/);
      await expect(active).toHaveAttribute("data-workspace-id", "preview-existing");
      const logs = progress.getByRole("button", { name: ko ? "로그 열기" : "Open logs" });
      await logs.click();
      await expect(progress.locator("pre")).toContainText("fixture: dependency install failed");
      await expect(progress.getByRole("listitem")).toHaveCount(4);
      await page.evaluate(() => document.fonts.ready);
      const heading = (await dialog.getByRole("heading").boundingBox())!;
      const status = (await progress.getByRole("status").boundingBox())!;
      expect(Math.abs(heading.x - status.x)).toBeLessThanOrEqual(1);

      await progress.getByRole("button", { name: ko ? "다시 시도" : "Retry" }).click();
      await expect(dialog).toBeHidden();
      await expect(active).toHaveAttribute("data-workspace-id", "preview-existing");
      await toastTitle(page, ko ? "워크스페이스를 만들었습니다" : "Workspace created")
        .getByRole("button", { name: ko ? "열기" : "Open", exact: true }).click();
      await expect(active).toHaveAttribute("data-workspace-id", /^worktree:/);
    });
  }
}

test("a failure does not interrupt the user's other workspace and remains recoverable", async ({ page }) => {
  await page.goto("/?stavePreview=workspace-creation&setup=fail");
  const dialog = await createWorkspace(page, "en");
  await release(page, "switch");
  await release(page, "checkout");
  await release(page, "copy");
  await release(page, "setup");
  const failure = toastTitle(page, "Preparing feature/review-");
  await expect(failure).toBeVisible();
  await expect(dialog).toBeHidden();
  await failure.getByRole("button", { name: "Details", includeHidden: true }).click();
  await expect(dialog.getByRole("status")).toContainText("Step 3 of 4 failed: Run setup");
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog).toBeHidden();
  await release(page, "setup");
  await expect(dialog.getByRole("status")).toContainText("Step 3 of 4 failed: Run setup");
  await expect(page.getByTestId("preview-active-workspace")).toHaveAttribute("data-workspace-id", "preview-other");
});

test("a second creation can start while the first one is preparing", async ({ page }) => {
  await page.goto("/?stavePreview=workspace-creation");
  await createWorkspace(page, "en");
  const dialog = await createWorkspace(page, "en", "feature/other");
  await release(page, "checkout");
  await release(page, "copy");
  await release(page, "setup");
  await expect(dialog.getByRole("status")).toContainText(/feature\/other-[0-9a-f]{16}/);
  await expect(toastTitle(page, "Preparing feature/review-")).toBeVisible();
});

for (const startNow of [true, false]) {
  test(`Kickoff closes as preparation starts (start now = ${startNow})`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto("/?stavePreview=kickoff&preparing=1");
    const dialog = page.getByRole("dialog", { name: "Kick off workspace" });
    await dialog.getByRole("textbox", { name: "Work source" }).fill("Fix the padding of the settings sidebar.");
    await dialog.getByRole("button", { name: "Skip AI" }).click();
    if (!startNow) await dialog.getByRole("switch", { name: "Start now" }).click();
    await dialog.getByRole("button", { name: startNow ? "Create and start" : "Create workspace" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-aui-slot="description"]', { hasText: "Run setup" })).toBeVisible();
  });
}
