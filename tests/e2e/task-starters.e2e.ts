import { expect, test, type Page } from "@playwright/test";

async function openEmptyTask(page: Page, locale: "en" | "ko") {
  await page.addInitScript(() => {
    const task = {
      id: "task-1",
      title: "New Task",
      provider: "claude-code",
      updatedAt: "2026-03-06T01:00:00.000Z",
      unread: false,
      archivedAt: null,
    };
    const workspace = { id: "ws-main", name: "main", updatedAt: "2026-03-06T01:00:00.000Z" };
    const session = {
      activeTaskId: "task-1",
      openTaskTabIds: ["task-1"],
      activeSurface: { kind: "task", taskId: "task-1" },
      tasks: [task],
      messagesByTask: { "task-1": [] },
    };
    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify([{ ...workspace, snapshot: session }]),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath: "/tmp/stave-project",
          repositoryName: "stave-project",
          workspaces: [workspace],
          activeWorkspaceId: "ws-main",
          workspaceBranchById: { "ws-main": "main" },
          workspacePathById: { "ws-main": "/tmp/stave-project" },
          workspaceDefaultById: { "ws-main": true },
          ...session,
        },
        version: 0,
      }),
    );
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.evaluate(async (next) => {
    const { applyAppLocale } = await import("/src/i18n/index.ts");
    applyAppLocale(next);
  }, locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale === "ko" ? "ko-KR" : "en-US");
  await expect(page.getByTestId("empty-splash")).toBeVisible();
}

const prompt = (page: Page) => page.locator('[data-prompt-lexical-editor="true"]');

test("an empty task offers one set of starters", async ({ page }) => {
  await openEmptyTask(page, "en");
  const starters = page.getByRole("group", { name: "Task starting points" }).or(
    page.locator('[aria-label="Task starting points"]'),
  );
  await expect(starters.getByRole("button")).toHaveCount(3);
  await expect(page.getByText("Use prompt")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add shared instructions" })).toBeVisible();
});

test("in Korean the starter is Korean and a written draft is kept", async ({ page }) => {
  await openEmptyTask(page, "ko");
  await page.getByRole("button", { name: "문제 수정" }).click();
  await expect(prompt(page)).toHaveText("이 워크스페이스의 문제를 조사하고 수정해 주세요.");

  await prompt(page).fill("로그인 폼이 두 번 제출됩니다.");
  await page.getByRole("button", { name: "코드 리뷰" }).click();
  await expect(prompt(page)).toContainText("로그인 폼이 두 번 제출됩니다.");
  await expect(prompt(page)).toContainText("현재 코드를 리뷰하고 가장 가치 있는 개선점을 제안해 주세요.");
  await expect(prompt(page)).toBeFocused();
});
