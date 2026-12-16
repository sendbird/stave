import { expect, test, type Page } from "@playwright/test";

async function failFirstTaskOpen(page: Page) {
  await page.evaluate(async () => {
    const appStoreUrl = performance.getEntriesByType("resource")
      .find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")!.name;
    const { useAppStore } = await import(appStoreUrl);
    const opens: unknown[] = [];
    Object.assign(window, { tarsOpenAttempts: opens });
    useAppStore.setState({ focusTaskAttention: async ({ stayOnSurface, ...target }: { taskId: string; workspaceId: string; stayOnSurface?: AbortSignal }) => {
      opens.push(target);
      if (opens.length === 1) {
        useAppStore.setState({ activeWorkspaceId: target.workspaceId,
          ...(!stayOnSurface ? { activeAppSurface: { kind: "workspace" } } : {}) });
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
  const chat = page.locator("[data-tars-chat]");
  const before = await chat.boundingBox();
  await failFirstTaskOpen(page);
  await helper.click();
  const error = page.locator("[data-tars-task-open-error]");
  await expect(error).toContainText("Could not open this task.");
  expect(await chat.boundingBox()).toEqual(before);
  const toast = await error.boundingBox();
  const composer = await page.locator("[data-tars-composer]").boundingBox();
  expect(toast!.y + toast!.height).toBeLessThanOrEqual(composer!.y + 1);
  expect(toast!.y).toBeGreaterThan(before!.y + before!.height / 2);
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
  await expect(card.locator("[data-tars-card-next] p")).toHaveText("Tars: current progress unconfirmed");
  await card.locator("[data-tars-card-details]").click();
  await expect(card.locator("[data-tars-live-line]")).toHaveText("No progress information yet");
  await expect(card).not.toContainText("The work has not started yet");
});

test("dismisses the task open failure without leaving Tars", async ({ page }) => {
  await page.goto("/?stavePreview=tars&tray=true&cardStates=true");
  await failFirstTaskOpen(page);
  await page.locator('[data-tars-card="card-helper"] [data-tars-card-primary="openTask"]').click();
  const error = page.locator("[data-tars-task-open-error]");
  await expect(error).toBeVisible();
  const close = error.getByRole("button", { name: "Close", exact: true });
  await page.evaluate(() => document.fonts.ready);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const [bar, action] = await Promise.all([error.boundingBox(), close.boundingBox()]);
    expect(action!.x).toBeGreaterThanOrEqual(bar!.x);
    expect(action!.x + action!.width).toBeLessThanOrEqual(bar!.x + bar!.width);
  }
  await close.click();
  await expect(error).toHaveCount(0);
  await expect(page.getByTestId("tars-view")).toBeVisible();
});

for (const outcome of ["leave", "archive", "delete", "late success"] as const) {
  test(`clears task open state on ${outcome}`, async ({ page }) => {
    await page.goto("/?stavePreview=tars&tray=true&cardStates=true");
    const helper = page.locator('[data-tars-card="card-helper"] [data-tars-card-primary="openTask"]');
    await expect(helper).toBeVisible();
    await page.evaluate(async ({ pending }) => {
      const url = performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")!.name;
      const { useAppStore } = await import(url);
      const task = { id: "task-card-helper-child" };
      useAppStore.setState({
        activeWorkspaceId: "exec-card-helper-child", tasks: [task],
        focusTaskAttention: () => pending
          ? new Promise<void>((resolve) => Object.assign(window, { finishTarsOpen: resolve }))
          : Promise.reject(new Error("Temporary failure")),
      });
      Object.assign(window, { closeTarsOutsideView: () => useAppStore.getState().exitToWorkspace("tars"),
        removeTarsTask: (archive: boolean) => useAppStore.setState({ tasks: archive ? [{ ...task, archivedAt: new Date().toISOString() }] : [] }) });
    }, { pending: outcome === "late success" });
    await helper.click();
    const error = page.locator("[data-tars-task-open-error]");
    if (outcome === "late success") {
      await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, "finishTarsOpen"))).toBe("function");
    } else {
      await expect(error).toBeVisible();
    }
    if (outcome === "archive" || outcome === "delete") {
      await page.evaluate((archive) => Reflect.get(window, "removeTarsTask")(archive), outcome === "archive");
    } else {
      await page.evaluate(() => Reflect.get(window, "closeTarsOutsideView")());
      await page.getByRole("button", { name: "Open Tars", exact: true }).click();
      if (outcome === "late success") await page.evaluate(() => Reflect.get(window, "finishTarsOpen")());
    }
    await expect(page.getByTestId("tars-view")).toBeVisible();
    await expect(error).toHaveCount(0);
  });
}

test("lost work refresh keeps the draft and blocks controls until an automatic read succeeds", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?stavePreview=tars&tray=true");
  const card = page.locator('[data-tars-card="migration"]');
  const handBack = card.locator('[data-tars-card-primary="handBack"]');
  await expect(handBack).toBeEnabled();
  const draft = page.locator("[data-prompt-lexical-editor]");
  await draft.fill("Keep this draft");
  await page.evaluate(() => {
    const bridge = window.api!.tars!;
    const get = bridge.get;
    bridge.get = async () => {
      if (!document.body.dataset.recovered) throw new Error("temporary disconnection");
      return get();
    };
    window.dispatchEvent(new Event("focus"));
  });
  const notice = page.locator("[data-tars-snapshot-error]");
  await expect(notice).toContainText("Retrying automatically");
  await expect(handBack).toBeDisabled();
  await expect(page.locator('[data-tars-tray-indicator="stale"]')).toBeVisible();
  await expect(page.locator('[data-tars-card="billing"] [data-tars-card-next] p')).toHaveText("Tars: current progress unconfirmed");
  await expect(notice.getByRole("button", { name: "Close" })).toHaveCount(0);
  await page.evaluate(() => { document.body.dataset.recovered = "true"; });
  await expect(notice).toHaveCount(0, { timeout: 10000 });
  await expect(handBack).toBeEnabled();
  await expect(draft).toHaveText("Keep this draft");
  await expect(card).toHaveAttribute("data-tars-state", "takenOver");
});

test("a cached approval waits for a current work list and leaves its task accessible", async ({ page }) => {
  await page.goto("/?stavePreview=tars&requests=approval&lang=en&readFailure=offline");
  const card = page.locator('[data-tars-agent-request-kind="approval"]');
  await expect(page.locator('[data-tars-tray-indicator="stale"]')).toBeVisible();
  await expect(card.locator("[data-tars-agent-request-approve]")).toBeDisabled();
  await expect(card.locator("[data-tars-agent-request-deny]")).toBeDisabled();
  await expect(card.getByRole("button", { name: "Open source task" })).toBeEnabled();
  await card.press("Enter");
  await expect(card).toBeVisible();
});

test("a message for cached work stays in the composer without calling the send bridge", async ({ page }) => {
  await page.goto("/?stavePreview=tars&outputs=true&tray=true&readFailure=offline");
  await expect(page.locator("[data-tars-snapshot-error]")).toBeVisible();
  const editor = page.locator("[data-prompt-lexical-editor]");
  await editor.fill("@checkout");
  await expect(page.getByRole("option").filter({ hasText: "Show the saved card first" })).toBeVisible();
  await editor.press("ArrowDown");
  await editor.press("Enter");
  await expect(page.locator("[data-tars-work-selection]")).toContainText("Show the saved card first");
  await page.evaluate(() => {
    const bridge = window.api!.tars!;
    const send = bridge.sendMessage!;
    bridge.sendMessage = async (...args) => {
      document.body.dataset.sent = "yes";
      return send(...args);
    };
  });
  await editor.fill("Check the narrow layout");
  await editor.press("Enter");
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-draft") ?? "null")?.text)).toBe("Check the narrow layout");
  await expect(editor).toHaveText("Check the narrow layout");
  expect(await page.evaluate(() => document.body.dataset.sent)).toBeUndefined();
});
