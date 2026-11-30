import { expect, test, type Page } from "@playwright/test";

async function createWorkspace(page: Page, lang: string) {
  await page.getByTestId("preview-start").click();
  // Named, so a toast the preview shows is never taken for the dialog.
  const dialog = page.getByRole("dialog", { name: lang === "ko" ? "새 워크스페이스" : "New workspace" });
  await dialog.getByRole("textbox", { name: lang === "ko" ? "워크스페이스 브랜치 이름" : "Workspace Branch Name" }).fill("feature/review");
  await dialog.getByRole("button", { name: lang === "ko" ? "만들기" : "Create", exact: true }).click();
  return dialog;
}

// Release a simulated backend step while the actual modal owns pointer input.
const release = (page: Page, step: string) =>
  page.getByTestId(`preview-${step}`).evaluate((button: HTMLButtonElement) => button.click());

for (const lang of ["en", "ko"]) {
  for (const theme of ["light", "dark"]) {
    test(`workspace preparation stays in the dialog and retries in ${lang} / ${theme}`, async ({ page }) => {
      const ko = lang === "ko";
      await page.setViewportSize({ width: ko ? 560 : 1200, height: 800 });
      await page.goto(`/?stavePreview=workspace-creation&lang=${lang}&theme=${theme}`);
      const dialog = await createWorkspace(page, lang);
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b).*$/);
      const active = page.getByTestId("preview-active-workspace");
      const progress = dialog.getByRole("region", { name: ko ? "워크스페이스 준비 중" : "Preparing workspace" });
      const dock = page.getByTestId("workspace-pane-host");
      await expect(progress.getByRole("status")).toContainText(ko ? "worktree 만들기" : "Create worktree");
      const header = await dialog.getByRole("heading").boundingBox();
      const status = await progress.getByRole("status").boundingBox();
      // Both align to the dialog's content edge, including fractional pixels.
      expect(Math.abs(header!.x - status!.x)).toBeLessThanOrEqual(1);
      await expect(dock).toBeVisible();
      await expect(active).toHaveAttribute("data-workspace-id", "preview-existing");
      await release(page, "checkout");
      await expect(progress.getByRole("status")).toContainText(ko ? "재사용할 파일 복사" : "Copy reusable files");
      await release(page, "copy");
      await expect(progress.getByRole("status")).toContainText(ko ? "설정 실행" : "Run setup");
      await expect(active).toHaveAttribute("data-workspace-id", "preview-existing");
      await release(page, "setup");
      await expect(progress.getByText("fixture: dependency install failed", { exact: false })).toBeVisible();
      // The status region's words change, so a screen reader announces the failure.
      await expect(progress.getByRole("status")).toContainText(ko ? "3단계 실패: 설정 실행" : "Step 3 of 4 failed: Run setup");
      await expect(active).toHaveAttribute("data-workspace-id", "preview-existing");
      const logs = progress.getByRole("button", { name: ko ? "로그 열기" : "Open logs" });
      await expect(logs).toBeInViewport();
      await logs.click();
      await expect(progress.locator("pre")).toContainText("fixture: dependency install failed");
      await progress.getByRole("button", { name: ko ? "다시 시도" : "Retry" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(active).toHaveAttribute("data-workspace-id", /^worktree:/);
      await expect(dock.getByRole("tab", { name: ko ? /변경 검토/ : /Review changes/ })).toBeVisible();
    });
  }
}

test("a failed optional copy opens the new task after preparation", async ({ page }) => {
  await page.goto("/?stavePreview=workspace-creation&copy=fallback");
  const dialog = await createWorkspace(page, "en");
  await release(page, "checkout");
  await expect(dialog.getByRole("status")).toContainText("Copy reusable files");
  await release(page, "copy");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("workspace-pane-host").getByRole("tab", { name: /Review changes/ })).toBeVisible();
});

for (const lang of ["en", "ko"]) {
  test(`every preparation step is listed with its state, time and the running setup command in ${lang}`, async ({ page }) => {
    const ko = lang === "ko";
    await page.setViewportSize({ width: ko ? 560 : 1200, height: 800 });
    await page.goto(`/?stavePreview=workspace-creation&lang=${lang}&theme=light`);
    const dialog = await createWorkspace(page, lang);
    const progress = dialog.getByRole("region", { name: ko ? "워크스페이스 준비 중" : "Preparing workspace" });
    const steps = progress.getByRole("listitem");
    await expect(steps).toHaveCount(4);
    const row = (step: string) => progress.locator(`[data-step="${step}"]`);
    await expect(row("worktree")).toHaveAttribute("data-status", "running");
    await expect(row("task")).toHaveAttribute("data-status", "waiting");
    await expect(progress.getByRole("status")).toContainText(ko ? "4단계 중 1단계" : "Step 1 of 4");
    await expect(progress.getByRole("status")).toContainText("feature/review");
    // Before the worktree exists there is no workspace to come back to.
    await expect(progress.getByRole("button", { name: ko ? "백그라운드에서 계속" : "Continue in background" })).toHaveCount(0);
    await release(page, "checkout");
    await release(page, "copy");
    await expect(row("worktree")).toHaveAttribute("data-status", "complete");
    await expect(row("setup")).toHaveAttribute("data-status", "running");
    await expect(row("setup").locator("code")).toHaveText("bun install");
    // A finished step shows how long it took; the running one counts up.
    await expect(row("worktree")).toContainText(ko ? /초/ : /s$/);
    await expect(row("setup")).toContainText(ko ? /초/ : /\ds/, { timeout: 3_000 });
    // Step labels, marks and times share one row height and the marks one column.
    const geometry = await steps.evaluateAll((items) => items.map((item) => {
      const mark = item.querySelector("[data-state]")!.getBoundingClientRect();
      const label = item.querySelector("[data-aui-slot='body'] span")!.getBoundingClientRect();
      return { left: mark.left, offset: (mark.top + mark.height / 2) - (label.top + label.height / 2) };
    }));
    expect(Math.max(...geometry.map((row) => row.left)) - Math.min(...geometry.map((row) => row.left))).toBeLessThanOrEqual(0.5);
    // Each mark is centred on its label's first line.
    for (const row of geometry) expect(Math.abs(row.offset)).toBeLessThanOrEqual(1);
    await page.evaluate(() => document.fonts.ready);
    await dialog.screenshot({ path: `test-results/workspace-creation-checklist-${lang}.png` });
  });
}

test("continuing in the background closes the dialog, keeps preparing and reports a failure", async ({ page }) => {
  await page.goto("/?stavePreview=workspace-creation&lang=en&theme=dark");
  const dialog = await createWorkspace(page, "en");
  await release(page, "checkout");
  const background = dialog.getByRole("button", { name: "Continue in background" });
  await expect(background).toBeVisible();
  await expect(dialog.getByText("Preparation continues after you close this window.")).toBeVisible();
  await background.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("preview-active-workspace")).toHaveAttribute("data-workspace-id", "preview-existing");
  // Preparation goes on without the dialog; the fixture's first setup run fails.
  await release(page, "copy");
  await release(page, "setup");
  await expect(page.locator('[data-aui-slot="title"]', { hasText: "Preparing feature/review failed" })).toBeVisible();
  await expect(page.getByText("fixture: dependency install failed", { exact: false }).first()).toBeVisible();
  // The failed step keeps its retry for the workspace's own page (`WorkspacePaneHost`).
  const kept = await page.evaluate(async () => {
    const { useWorkspaceCreationStore } = await import("/src/store/workspace-creation-progress.ts");
    return Object.values(useWorkspaceCreationStore.getState().byId).map((progress) => ({
      status: progress?.steps.setup.status, retry: typeof progress?.steps.setup.retry,
    }));
  });
  expect(kept).toEqual([{ status: "failed", retry: "function" }]);
});

test("a workspace created after another went to the background still reports the first one's failure", async ({ page }) => {
  await page.goto("/?stavePreview=workspace-creation&lang=en&theme=light");
  const dialog = await createWorkspace(page, "en");
  await release(page, "checkout");
  await dialog.getByRole("button", { name: "Continue in background" }).click();
  await expect(dialog).toHaveCount(0);
  // A second workspace while the first keeps preparing.
  await page.getByTestId("preview-start").click();
  await dialog.getByRole("textbox", { name: "Workspace Branch Name" }).fill("feature/other");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "Preparing workspace" })).toBeVisible();
  // Both setups run once and fail; only the backgrounded one reports through a notification.
  await release(page, "copy");
  await release(page, "setup");
  const title = (name: string) => page.locator('[data-aui-slot="title"]', { hasText: `Preparing ${name} failed` });
  await expect(title("feature/review")).toBeVisible();
  await expect(dialog.getByText("fixture: dependency install failed", { exact: false })).toBeVisible();
  await expect(title("feature/other")).toHaveCount(0);
});

async function kickoffToPreparation(page: Page, startNow: boolean) {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto("/?stavePreview=kickoff&preparing=1");
  const dialog = page.getByRole("dialog", { name: "Kick off workspace" });
  await dialog.getByRole("textbox", { name: "Work source" }).fill("Fix the padding of the settings sidebar.");
  await dialog.getByRole("button", { name: "Skip AI" }).click();
  if (!startNow) await dialog.getByRole("switch", { name: "Start now" }).click();
  await dialog.getByRole("button", { name: startNow ? "Create and start" : "Create workspace" }).click();
  const progress = dialog.getByRole("region", { name: "Preparing workspace" });
  await expect(progress.getByRole("status")).toContainText("Step 3 of 4: Run setup");
  return { dialog, progress };
}

test("kickoff insets the preparation checklist like its other content", async ({ page }) => {
  const { dialog, progress } = await kickoffToPreparation(page, true);
  const surface = (await dialog.boundingBox())!;
  const status = (await progress.getByRole("status").boundingBox())!;
  const list = (await progress.getByRole("list").boundingBox())!;
  // The checklist sits on the dialog's 24px content inset (plus its 1px edge), evenly on both sides.
  const start = list.x - surface.x;
  const end = surface.x + surface.width - (list.x + list.width);
  expect(start).toBeGreaterThanOrEqual(24);
  expect(Math.abs(start - end)).toBeLessThanOrEqual(1);
  expect(Math.abs(status.x - list.x)).toBeLessThanOrEqual(0.5);
  // Each step row pads its mark away from the list's border.
  const step = (await progress.locator('[data-step="worktree"] [data-state]').boundingBox())!;
  expect(step.x - list.x).toBeGreaterThanOrEqual(12);
  await expect(progress.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
  await page.evaluate(() => document.fonts.ready);
  await dialog.screenshot({ path: "test-results/kickoff-preparation-checklist.png" });
});

test("kickoff keeps the dialog while a first task still has to be sent", async ({ page }) => {
  // Leaving for another workspace would stage the first send instead of making it.
  const { progress } = await kickoffToPreparation(page, true);
  await expect(progress.getByRole("button", { name: "Continue in background" })).toHaveCount(0);
});

test("kickoff without a first send can continue in the background", async ({ page }) => {
  const { dialog, progress } = await kickoffToPreparation(page, false);
  await progress.getByRole("button", { name: "Continue in background" }).click();
  await expect(dialog).toHaveCount(0);
});

test("a retry that fails after the dialog went to the background is reported", async ({ page }) => {
  await page.goto("/?stavePreview=workspace-creation&lang=en&theme=light&setup=fail");
  const dialog = await createWorkspace(page, "en");
  await release(page, "checkout");
  await release(page, "copy");
  await release(page, "setup");
  const progress = dialog.getByRole("region", { name: "Preparing workspace" });
  await expect(progress.getByRole("status")).toContainText("Step 3 of 4 failed: Run setup");
  await progress.getByRole("button", { name: "Retry" }).click();
  await expect(progress.locator('[data-step="setup"]')).toHaveAttribute("data-status", "running");
  await progress.getByRole("button", { name: "Continue in background" }).click();
  await expect(dialog).toHaveCount(0);
  await release(page, "setup");
  await expect(page.locator('[data-aui-slot="title"]', { hasText: "Preparing feature/review failed" })).toBeVisible();
});

// Kickoff draws the same checklist in its own dialog, whose surface has no padding of its own.
for (const theme of ["light", "dark"] as const) {
  test(`kickoff preparation takes the dialog's inline inset (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto("/?stavePreview=kickoff&agent=1");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Kick off workspace")).toBeVisible();
    await page.evaluate(async (dark) => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      const { useWorkspaceCreationStore } = await import("/src/store/workspace-creation-progress.ts");
      useAppStore.getState().updateSettings({ patch: { themeMode: dark ? "dark" : "light", customThemeId: null } });
      useAppStore.setState({
        kickoffWorkspace: (async (args: { onWorkspacePreparing?: (id: string) => void }) => {
          const id = "kickoff-inset";
          useWorkspaceCreationStore.setState({ byId: { [id]: {
            taskTitle: "Tighten spacing", branch: "agent/ui-maintainer-spacing",
            steps: {
              worktree: { status: "complete", startedAt: 0, endedAt: 1_000 },
              copy: { status: "complete", startedAt: 1_000, endedAt: 1_200 },
              setup: { status: "failed", startedAt: 1_200, endedAt: 2_000, detail: "error: lockfile is frozen" },
              task: { status: "waiting" },
            },
          } } });
          args.onWorkspacePreparing?.(id);
          return new Promise(() => {});
        }) as never,
      });
    }, theme === "dark");
    await dialog.getByRole("button", { name: "Assign", exact: true }).click();
    const region = dialog.getByRole("region", { name: "Preparing workspace" });
    await expect(region.getByRole("status")).toContainText("Step 3 of 4 failed: Run setup");
    await region.getByRole("button", { name: "Open logs" }).click();
    await page.evaluate(() => document.fonts.ready);
    const geometry = await region.evaluate(async (element) => {
      const { vars } = await import("/src/components/aui/tokens/tokens.stylex.ts");
      const probe = document.createElement("div");
      probe.style.width = vars["--aui-space-24"];
      document.body.append(probe);
      const inset = Number.parseFloat(getComputedStyle(probe).width);
      probe.remove();
      // Kickoff's scroll area carries the inset, inside the dialog's 1px edge.
      const box = element.parentElement!.getBoundingClientRect();
      const edge = (selector: string) => element.querySelector(selector)!.getBoundingClientRect();
      return {
        inset,
        status: edge('[role="status"]').left - box.left,
        steps: edge('[role="list"]').left - box.left,
        logEnd: box.right - edge("pre").right,
        overflow: element.scrollWidth - element.clientWidth,
      };
    });
    // The status line, the step list and the log keep the header's 24px inline inset on both sides.
    expect(Math.abs(geometry.status - geometry.inset)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(geometry.steps - geometry.inset)).toBeLessThanOrEqual(0.5);
    expect(geometry.logEnd).toBeGreaterThanOrEqual(geometry.inset - 0.5);
    expect(geometry.overflow).toBeLessThanOrEqual(0);
  });
}
