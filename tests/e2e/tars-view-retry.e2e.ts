import { expect, test, type Page } from "@playwright/test";

async function failFirstTaskOpen(page: Page) {
  await page.evaluate(async () => {
    const appStoreUrl = performance.getEntriesByType("resource")
      .find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")!.name;
    const { useAppStore } = await import(appStoreUrl);
    const opens: unknown[] = [];
    Object.assign(window, { tarsOpenAttempts: opens });
    useAppStore.setState({ focusTaskAttention: async (target: { taskId: string; workspaceId: string }) => {
      opens.push(target);
      if (opens.length === 1) {
        useAppStore.setState({ activeWorkspaceId: target.workspaceId, activeAppSurface: { kind: "workspace" } });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        throw new Error("Temporary task load failure");
      }
      useAppStore.setState({ tasks: [{ id: target.taskId }] });
    } });
  });
}

test("retries the same task and workspace after opening fails", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars&tray=true&cardStates=true");
  const helper = page.locator('[data-tars-card="card-helper"] [data-tars-card-primary="openTask"]');
  await expect(helper).toBeVisible();
  await failFirstTaskOpen(page);
  await helper.click();
  const error = page.locator("[data-tars-task-open-error]");
  await expect(error).toContainText("Could not open this task.");
  await error.getByRole("button", { name: "Retry opening task" }).click();
  const target = { taskId: "task-card-helper-child", workspaceId: "exec-card-helper-child", repositoryPath: "/tmp/preview", refreshFromPersistence: true };
  expect(await page.evaluate(() => Reflect.get(window, "tarsOpenAttempts"))).toEqual([target, target]);
  await expect(page.getByTestId("tars-view")).toHaveCount(0);
});

test("retries the same target from an admitted conversation request", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars&tray=true&cardStates=true");
  const view = page.getByTestId("tars-view");
  await expect(view.locator('[data-tars-card="card-helper"]')).toBeVisible();
  await failFirstTaskOpen(page);
  await page.evaluate(() => {
    const bridge = window.api!.tars!;
    const getConversation = bridge.getConversation!;
    const now = new Date().toISOString();
    bridge.getConversation = async () => {
      const conversation = await getConversation();
      return { ...conversation, receipts: [...conversation.receipts, {
        messageId: "open-task", actionIndex: 0, requestHash: "a".repeat(64),
        action: { kind: "open", target: "task", id: "task-card-helper" },
        status: "applied", responsibilityId: null, error: null, reason: null, revision: 1, createdAt: now, updatedAt: now,
      }] };
    };
    window.dispatchEvent(new Event("focus"));
  });
  const error = view.locator("[data-tars-task-open-error]");
  await expect(error).toContainText("Could not open this task.");
  await error.getByRole("button", { name: "Retry opening task" }).click();
  const target = { taskId: "task-card-helper", workspaceId: "exec-card-helper", repositoryPath: "/tmp/preview", refreshFromPersistence: true };
  expect(await page.evaluate(() => Reflect.get(window, "tarsOpenAttempts"))).toEqual([target, target]);
  await expect(view).toHaveCount(0);
});

test("reloads the work snapshot without opening a task", async ({ page }) => {
  await page.goto("/?stavePreview=tars&tray=true");
  const view = page.getByTestId("tars-view");
  await expect(view.locator('[data-tars-tray-indicator="ready"]')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.api!.tars!;
    const get = bridge.get;
    let failed = false;
    bridge.get = async () => {
      if (!failed) {
        failed = true;
        throw new Error("Temporary snapshot load failure");
      }
      return get();
    };
    window.dispatchEvent(new Event("focus"));
  });
  const error = view.locator("[data-tars-snapshot-error]");
  await expect(error).toBeVisible();
  await expect(view.locator("[data-tars-task-open-error]")).toHaveCount(0);
  await error.getByRole("button", { name: "Reload work" }).click();
  await expect(error).toHaveCount(0);
  await expect(view.locator('[data-tars-tray-indicator="ready"]')).toBeVisible();
});

test("default preview work is running and awaiting progress information", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars");
  const card = page.locator('[data-tars-card="preview-responsibility"]');
  await expect(card.locator("[data-tars-card-state]")).toHaveText("Working");
  await expect(card.locator("[data-tars-live-line]")).toHaveText("No progress information yet");
  await expect(card).not.toContainText("The work has not started yet");
});
