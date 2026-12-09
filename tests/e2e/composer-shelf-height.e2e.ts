import { expect, test, type Page } from "@playwright/test";

/**
 * The composer shelf above a running turn, fully expanded (plan, tool trace
 * and three queued messages), in the real task layout rather than the
 * composer-frame preview page: the send button and the prompt must stay on
 * screen at a short window height.
 */
const WORKSPACE_ID = "preview-workspace";
const TASK_ID = "preview-task";

async function openRunningTaskWithFullShelf(page: Page, size: { width: number; height: number }) {
  await page.addInitScript(({ workspaceId, taskId }) => {
    const task = { id: taskId, title: "Review the composer layout", provider: "claude-code",
      updatedAt: "2026-10-02T09:00:00.000Z", unread: false, archivedAt: null };
    const workspace = { id: workspaceId, name: "main", updatedAt: "2026-10-02T09:00:00.000Z" };
    const session = { activeTaskId: taskId, openTaskTabIds: [taskId], activeSurface: { kind: "task", taskId },
      tasks: [task], messagesByTask: { [taskId]: [] } };
    window.localStorage.setItem("stave:workspace-fallback:v1", JSON.stringify([{ ...workspace, snapshot: session }]));
    window.localStorage.setItem("stave-store", JSON.stringify({ state: {
      repositoryPath: "/tmp/stave-project", repositoryName: "stave-project", workspaces: [workspace],
      activeWorkspaceId: workspaceId, workspaceBranchById: { [workspaceId]: "main" },
      workspacePathById: { [workspaceId]: "/tmp/stave-project" }, workspaceDefaultById: { [workspaceId]: true },
      ...session,
    }, version: 0 }));
  }, { workspaceId: WORKSPACE_ID, taskId: TASK_ID });
  await page.setViewportSize(size);
  await page.goto("/");
  await expect(page.getByTestId("empty-splash")).toBeVisible();
  await page.evaluate(async (taskId) => {
    const { seedShelfCase, PREVIEW_QUEUE } = await import("/src/dev/composer-frame-preview/shelf-cases.ts");
    const { useAppStore } = await import("/src/store/app.store.ts");
    seedShelfCase({ caseId: "queued", placement: "docked", detailsOpen: true });
    useAppStore.setState((state) => ({
      taskWorkspaceIdById: { ...state.taskWorkspaceIdById, [taskId]: "preview-workspace" },
      promptDraftByTask: { ...state.promptDraftByTask, [taskId]: {
        text: "Tighten the four-bar composer so the side shelves match the input card height.",
        attachedFilePaths: [], attachments: [], queuedTurns: [...PREVIEW_QUEUE],
      } },
    }));
    await document.fonts.ready;
  }, TASK_ID);
  await page.getByRole("button", { name: "Show queued messages" }).click();
  await expect(page.locator("[data-queued-turn-id]")).toHaveCount(3);
}

for (const size of [{ width: 1280, height: 800 }, { width: 1440, height: 800 }]) {
  test(`the send button stays on screen with the shelf fully open at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
    await openRunningTaskWithFullShelf(page, size);
    const root = page.locator("[data-prompt-input-root]");
    const send = root.locator('button[type="submit"]');
    const editor = page.locator('[data-prompt-lexical-editor="true"]');
    await expect(send).toBeVisible();
    const measure = await page.evaluate(() => {
      const rect = (selector: string) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? { top: Math.round(box.top), bottom: Math.round(box.bottom), height: Math.round(box.height) } : null;
      };
      return {
        viewport: window.innerHeight,
        shelf: rect('[data-testid="composer-shelf-queue"]'),
        editor: rect('[data-prompt-lexical-editor="true"]'),
        send: rect('[data-prompt-input-root] button[type="submit"]'),
        plan: rect('[aria-label="Turn"]'),
      };
    });
    await testInfo.attach("measure.json", { body: JSON.stringify(measure, null, 2), contentType: "application/json" });
    console.log(`U18 ${size.width}x${size.height}`, JSON.stringify(measure));
    await page.screenshot({ path: `.stave/scratch/artifacts/u18-real-chatarea-${size.width}x${size.height}.png` });
    expect(measure.send?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(size.height);
    expect(measure.send?.top ?? -1).toBeGreaterThanOrEqual(0);
    await expect(editor).toBeInViewport();
  });
}
