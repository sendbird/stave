import { expect, test } from "@playwright/test";

// The actual palette and cleanup components run against a simulated host API.
// Git, SQLite and runtime guards are covered by the host integration tests.
test("palette opens cleanup, archive can be undone and archived work restored", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
  await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
  await page.getByText("Clean up workspaces", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Clean up workspaces" })).toBeVisible();
  const row = page.getByTestId("cleanup-row-cleanup-one");
  await row.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Archive (1)", exact: true }).click();
  await expect(page.getByRole("dialog").last()).toContainText("tasks, messages and history");
  await page.getByRole("button", { name: "Remove 1 workspace folder", exact: true }).click();
  await expect(row).toContainText("Archived");
  await page.getByRole("button", { name: "Undo archive" }).click();
  await expect(row).not.toContainText("Archived");
  await page.getByTestId("cleanup-row-cleanup-archived").getByRole("checkbox").click();
  await page.getByRole("button", { name: "Restore (1)", exact: true }).click();
  await expect(page.getByTestId("cleanup-row-cleanup-archived")).not.toContainText("Archived");
  await page.getByRole("button", { name: "Select all ready" }).click();
  await expect(page.getByTestId("cleanup-row-cleanup-dirty").getByRole("checkbox")).not.toBeChecked();
});

test("blocked rows cannot be selected, zero-count actions are hidden and archived rows have no size", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
  await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
  await page.getByText("Clean up workspaces", { exact: true }).click();
  const footer = page.locator("[data-cleanup-footer]");
  await expect(page.getByTestId("cleanup-row-cleanup-one")).toBeVisible();
  await expect(footer.getByRole("button")).toHaveCount(0);
  const blocked = page.getByTestId("cleanup-row-cleanup-dirty");
  const checkbox = blocked.getByRole("checkbox");
  await expect(checkbox).toBeDisabled();
  await expect(checkbox).toHaveAccessibleDescription("Can't be selected: Changed files");
  await expect(blocked).toContainText("Changed files");
  await expect(blocked.getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("cleanup-row-cleanup-archived")).toContainText("No worktree");
  await expect(page.getByTestId("cleanup-row-cleanup-archived")).not.toContainText("0.0 MB");
  await page.getByTestId("cleanup-row-cleanup-one").getByRole("button").click();
  await page.getByTestId("cleanup-row-cleanup-archived").getByRole("button").click({ modifiers: ["Shift"] });
  await expect(checkbox).not.toBeChecked();
  const reversible = footer.getByRole("group", { name: "Reversible actions" });
  const destructive = footer.getByRole("group", { name: "Destructive actions" });
  await expect(reversible.getByRole("button")).toHaveText(["Archive (1)", "Restore (1)"]);
  await expect(destructive.getByRole("button")).toHaveText(["Delete permanently (1)"]);
  await expect(footer.getByRole("button", { name: /^Delete branches/ })).toHaveCount(0);
});

test("a successful list retry cannot release a pending archive", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
  await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
  await page.getByText("Clean up workspaces", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Clean up workspaces" });
  const row = dialog.getByTestId("cleanup-row-cleanup-one");
  await expect(row).toBeVisible();
  const reads = await page.evaluateHandle(() => {
    const api = window.api!.workspaceCleanup!;
    const { list, act } = api;
    const probe = { count: 0 };
    api.list = async (args) => {
      probe.count++;
      if (probe.count === 1) throw new Error("List temporarily unavailable");
      return list(args);
    };
    api.act = async (args) => {
      await new Promise<void>((resolve) => {
        window.addEventListener("test-finish-archive", () => resolve(), { once: true });
      });
      return act(args);
    };
    return probe;
  });
  await dialog.getByRole("button", { name: "Refresh checks" }).click();
  const retry = dialog.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await row.getByRole("checkbox").click();
  const archive = dialog.getByRole("button", { name: "Archive (1)", exact: true });
  await archive.click();
  await page.getByRole("button", { name: "Remove 1 workspace folder", exact: true }).click();
  // A read never runs while the archive is pending, so nothing can re-enable it early,
  // not even a cleanup change reported from elsewhere.
  await expect(retry).toHaveCount(0);
  await expect(archive).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Refresh checks" })).toBeDisabled();
  const readsBeforeArchive = await reads.evaluate((probe) => probe.count);
  await page.evaluate(async () => {
    const { notifyWorkspaceCleanupChanged } = await import("/src/components/layout/workspace-cleanup-events.ts");
    notifyWorkspaceCleanupChanged();
  });
  await page.waitForTimeout(200);
  expect(await reads.evaluate((probe) => probe.count)).toBe(readsBeforeArchive);
  await page.evaluate(() => window.dispatchEvent(new Event("test-finish-archive")));
  await expect(row).toContainText("Archived");
  await expect.poll(() => reads.evaluate((probe) => probe.count)).toBeGreaterThan(readsBeforeArchive);
  await expect(dialog.getByRole("button", { name: "Refresh checks" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

for (const width of [1440, 1024]) for (const [lang, theme, density] of [["en", "light", "regular"], ["ko", "dark", "compact"]]) {
  test(`cleanup contains wrapping labels at ${width} ${lang} ${theme} ${density}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=command-palette&cleanupPreview=1&cleanupSubAgents=1&lang=${lang}&theme=${theme}&density=${density}`);
    const label = lang === "en" ? "Clean up workspaces" : "워크스페이스 정리";
    await page.locator("input[data-slot=command-input]").fill(label);
    await page.getByText(label, { exact: true }).click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog).toContainText(lang === "en" ? "Clean up workspaces" : "워크스페이스 정리");
    await expect(page.getByTestId("cleanup-row-cleanup-one")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const [selectable, blocked] of [
      ["cleanup-row-cleanup-one", "cleanup-row-cleanup-dirty"],
      ["cleanup-subagent-row-agent-a1b2c3", "cleanup-subagent-row-agent-d4e5f6"],
    ]) {
      const label = page.getByTestId(selectable).getByRole("button");
      await label.hover();
      const measured = await label.evaluate((node, blockedId) => {
        const style = getComputedStyle(node);
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const box = node.getBoundingClientRect();
        const text = node.firstElementChild!.getBoundingClientRect();
        const blocked = document.querySelector(`[data-testid="${blockedId}"] > div`)!;
        return {
          hover: style.backgroundColor,
          topInset: text.top - box.top,
          startInset: text.left - box.left,
          blockedInset: parseFloat(getComputedStyle(blocked).paddingInlineStart),
          blockToken: parseFloat(style.getPropertyValue("--aui-space-4")) * rem,
          inlineToken: parseFloat(style.getPropertyValue("--aui-space-8")) * rem,
        };
      }, blocked);
      expect(measured.hover).not.toBe("rgba(0, 0, 0, 0)");
      expect(measured.topInset).toBeCloseTo(measured.blockToken);
      expect(measured.startInset).toBeCloseTo(measured.inlineToken);
      expect(measured.blockedInset).toBeCloseTo(measured.inlineToken);
    }
    await page.getByTestId("cleanup-row-cleanup-one").scrollIntoViewIfNeeded();
    const geometry = await dialog.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const row = element.querySelector('[data-testid="cleanup-row-cleanup-one"]')!;
      const checkbox = row.querySelector('[role="checkbox"]')!.getBoundingClientRect();
      const text = row.querySelector('button[aria-pressed]')!.getBoundingClientRect();
      return { right: box.right, width: box.width, overflow: element.scrollWidth > element.clientWidth, recentToggleHeight: element.querySelector("[data-cleanup-recent-toggle]")!.getBoundingClientRect().height,
        recentToggleInset: element.querySelector("[data-cleanup-recent-toggle] svg")!.getBoundingClientRect().left - element.querySelector('[aria-busy]')!.getBoundingClientRect().left, checkboxHeight: checkbox.height, centerDifference: Math.abs((checkbox.top + checkbox.bottom) / 2 - (text.top + text.bottom) / 2) };
    });
    expect(geometry.right).toBeLessThanOrEqual(width);
    expect(geometry.overflow).toBe(false);
    expect(geometry.recentToggleHeight).toBeGreaterThanOrEqual(24);
    // The Recent cleanup disclosure starts on the list's content edge.
    expect(Math.abs(geometry.recentToggleInset)).toBeLessThanOrEqual(1);
    expect(geometry.checkboxHeight).toBeGreaterThanOrEqual(24);
    expect(geometry.centerDifference).toBeLessThan(1);
    await page.getByTestId("cleanup-row-cleanup-one").getByRole("checkbox").click();
    await page.getByTestId("cleanup-row-cleanup-archived").getByRole("checkbox").click();
    // Footer actions sit at the trailing edge, with token gaps within and between groups.
    const footer = await dialog.evaluate((element) => {
      const row = element.querySelector("[data-cleanup-footer]")!;
      const buttons = [...row.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
      const style = getComputedStyle(row);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const gaps = buttons.slice(1).map((box, index) => Math.round(box.left - buttons[index]!.right));
      const expectedGaps = ["--aui-space-8", "--aui-space-16"].map(token => parseFloat(style.getPropertyValue(token)) * rem);
      return { contentRight: element.querySelector('[aria-busy]')!.getBoundingClientRect().right, right: buttons.at(-1)!.right, gaps, expectedGaps, centers: new Set(buttons.map((box) => box.top + box.height / 2)).size };
    });
    expect(footer.gaps).toEqual(footer.expectedGaps);
    expect(Math.abs(footer.right - footer.contentRight)).toBeLessThan(0.5);
    expect(footer.centers).toBe(1);
    await page.getByTestId("cleanup-row-cleanup-one").getByRole("checkbox").click();
    await page.getByTestId("cleanup-row-cleanup-archived").getByRole("checkbox").click();
    if (process.env.CLEANUP_SCREENSHOT_DIR) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(process.env.CLEANUP_SCREENSHOT_DIR, { recursive: true });
      const prefix = `${process.env.CLEANUP_SCREENSHOT_DIR}/${lang}-${theme}-${width}`;
      await page.screenshot({ animations: "disabled", path: `${prefix}-center.png` });
      await page.getByTestId("cleanup-row-cleanup-one").getByRole("checkbox").click();
      await page.getByRole("button", { name: lang === "en" ? "Delete permanently (1)" : "영구 삭제 (1)", exact: true }).click();
      await expect(page.getByRole("dialog").last().getByRole("button", { name: lang === "en" ? "Cancel" : "취소", exact: true })).toBeFocused();
      await page.screenshot({ animations: "disabled", path: `${prefix}-delete-dialog.png` });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: lang === "en" ? "Archive (1)" : "보관 (1)", exact: true }).click();
      await expect(page.getByRole("dialog").last()).toContainText(lang === "en" ? "tasks, messages and history" : "기록");
      await page.screenshot({ animations: "disabled", path: `${prefix}-archive-dialog.png` });
    }

  });
}

test("mixed selection reports a blocked item and long lists virtualize", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1&many=1");
  await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
  await page.getByText("Clean up workspaces", { exact: true }).click();
  const first = page.getByTestId("cleanup-row-cleanup-one");
  await expect(first).toBeVisible();
  // The host re-checks at run time: a blocker that appears after the list was read is reported, not hidden.
  await page.evaluate(() => {
    const api = window.api!.workspaceCleanup;
    const act = api.act.bind(api);
    api.act = async (args) => args.workspaceId === "cleanup-extra-0" ? { ok: false, action: args.action, workspaceId: args.workspaceId, reason: "changedFiles" } : act(args);
  });
  await first.getByRole("button").click();
  // A range selection passes over the blocked row without selecting it.
  await page.getByTestId("cleanup-row-cleanup-extra-0").getByRole("button").click({ modifiers: ["Shift"] });
  await expect(page.getByTestId("cleanup-row-cleanup-dirty").getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Archive (2)", exact: true })).toBeEnabled();
  expect(await page.locator('[data-testid^="cleanup-row-"]').count()).toBeLessThan(80);
  await page.getByRole("button", { name: "Archive (2)", exact: true }).click();
  await page.getByRole("button", { name: "Remove 2 workspace folders", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Completed 1; skipped 1.");
  await expect(page.getByTestId("cleanup-row-cleanup-dirty")).toContainText("Changed files");
});

// Automatic checkout removal retains archive identity and the same Restore path.
test("recent automatic worktree removal offers restore", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
  await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
  await page.getByText("Clean up workspaces", { exact: true }).click();
  const row = page.getByTestId("cleanup-row-cleanup-archived");
  await expect(row).toContainText("Archived");
  await page.getByRole("button", { name: "Select all ready" }).click();
  await page.getByRole("button", { name: "Archive (1)", exact: true }).click();
  await expect(page.getByRole("dialog").last()).toContainText("Finished work");
  await expect(page.getByRole("dialog").last()).not.toContainText("Earlier work");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByText("Recent cleanup", { exact: true }).click();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(row).not.toContainText("Archived");
});


test("permanent delete confirmation focuses Cancel, ignores Enter and isolates Escape", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
  await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
  await page.getByText("Clean up workspaces", { exact: true }).click();
  const row = page.getByTestId("cleanup-row-cleanup-archived");
  await row.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Delete permanently (1)", exact: true }).click();
  const confirmation = page.getByRole("dialog").last();
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await confirmation.getByRole("button", { name: "Delete history permanently", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(confirmation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Clean up workspaces" })).toBeVisible();
  await expect(row).toBeVisible();
});

test("archived shelf reads cheap records once across workspace edits and deduplicates invalidations", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
  await page.waitForFunction(() => Boolean(window.api?.workspaceCleanup));
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find(entry => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const React = (await import(moduleUrl("react"))).default;
    const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
    const { ArchivedWorkspaceShelf } = await import("/src/components/layout/ArchivedWorkspaceShelf.tsx");
    const { useAppStore } = await import("/src/store/app.store.ts");
    const { WORKSPACE_CLEANUP_CHANGED_EVENT } = await import("/src/components/layout/workspace-cleanup-events.ts");
    const probe = window as typeof window & { shelfReads: number; fullReads: number; releaseShelf: () => void; updateShelf: () => void };
    probe.shelfReads = 0; probe.fullReads = 0;
    const api = window.api!.workspaceCleanup;
    const cheap = api.listArchived;
    api.list = async () => { probe.fullReads++; throw new Error("Full inspection is forbidden for shelf"); };
    api.listArchived = async () => { probe.shelfReads++; await new Promise<void>(resolve => { probe.releaseShelf = resolve; }); return cheap(); };
    probe.updateShelf = () => {
      useAppStore.setState({ workspaces: [...useAppStore.getState().workspaces] });
      window.dispatchEvent(new Event(WORKSPACE_CLEANUP_CHANGED_EVENT));
      window.dispatchEvent(new Event(WORKSPACE_CLEANUP_CHANGED_EVENT));
    };
    const host = document.createElement("div"); host.id = "shelf-test"; document.body.append(host);
    createRoot(host).render(React.createElement(ArchivedWorkspaceShelf));
  });
  await expect.poll(() => page.evaluate(() => (window as any).shelfReads)).toBe(1);
  await page.evaluate(() => (window as any).updateShelf());
  await expect.poll(() => page.evaluate(() => (window as any).shelfReads)).toBe(1);
  expect(await page.evaluate(() => (window as any).fullReads)).toBe(0);
  await page.evaluate(() => (window as any).releaseShelf());
  const trigger = page.locator("#shelf-test").getByTestId("archived-workspaces-trigger");
  await expect(trigger).toHaveAccessibleName("Archived workspaces (1)");
  // The preview opens the command palette as a modal; close it to reach the footer entry.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command Palette" })).toHaveCount(0);
  await trigger.click();
  await expect(page.getByTestId("archived-workspaces-list")).toContainText("Earlier work");
});

for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`dirty archive requires explicit save and labels the saved state ${lang} ${theme}`, async ({ page }) => {
    await page.goto(`/?stavePreview=command-palette&cleanupPreview=1&cleanupSavePreview=1&lang=${lang}&theme=${theme}`);
    const label = lang === "en" ? "Clean up workspaces" : "워크스페이스 정리";
    await page.locator("input[data-slot=command-input]").fill(label);
    await page.getByText(label, { exact: true }).click();
    const row = page.getByTestId("cleanup-row-cleanup-dirty");
    await expect(row.getByRole("checkbox")).toBeEnabled();
    await row.getByRole("checkbox").click();
    await expect(page.locator("[data-cleanup-footer]").getByRole("button")).toHaveCount(1);
    await page.getByRole("button", { name: lang === "en" ? "Archive (1)" : "보관 (1)", exact: true }).click();
    const confirmation = page.getByRole("dialog").last();
    const save = confirmation.getByRole("checkbox", { name: lang === "en" ? "Save uncommitted changes and archive" : "커밋하지 않은 변경 사항을 저장하고 보관" });
    await expect(save).not.toBeChecked();
    const confirm = confirmation.getByRole("button", { name: lang === "en" ? "Remove 1 workspace folder" : "작업 폴더 1개 제거", exact: true });
    await expect(confirm).toBeDisabled();
    await save.click();
    await expect(confirm).toBeEnabled();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: lang === "en" ? "Archive (1)" : "보관 (1)", exact: true }).click();
    await expect(save).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    await save.click();
    await page.evaluate(() => document.fonts.ready);
    const bounds = await confirmation.evaluate(element => ({ width: element.clientWidth, content: element.scrollWidth }));
    expect(bounds.content).toBeLessThanOrEqual(bounds.width);
    if (process.env.CLEANUP_SCREENSHOT_DIR) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(process.env.CLEANUP_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ animations: "disabled", path: `${process.env.CLEANUP_SCREENSHOT_DIR}/${lang}-${theme}-save-archive.png` });
    }
    await confirm.click();
    await expect(row).toContainText(lang === "en" ? "Saved changes" : "저장된 변경 사항");
    await row.getByRole("checkbox").click();
    const restore = page.getByRole("button", { name: lang === "en" ? "Restore (1)" : "복원 (1)", exact: true });
    await expect(page.locator("[data-cleanup-footer]").getByRole("button")).toHaveCount(1);
    await restore.click();
    await expect(row).not.toContainText(lang === "en" ? "Saved changes" : "저장된 변경 사항");
  });
}


for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`archive offers a retry and lets the user keep the worktree ${lang} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`/?stavePreview=command-palette&cleanupPreview=1&cleanupRecoveryPreview=1&lang=${lang}&theme=${theme}`);
    const pick = (en: string, ko: string) => lang === "en" ? en : ko;
    const label = pick("Clean up workspaces", "워크스페이스 정리");
    await page.locator("input[data-slot=command-input]").fill(label);
    await page.getByText(label, { exact: true }).click();
    const row = page.getByTestId("cleanup-row-cleanup-one");
    await row.getByRole("checkbox").click();
    await page.getByRole("button", { name: pick("Archive (1)", "보관 (1)"), exact: true }).click();
    await page.getByRole("button", { name: pick("Remove 1 workspace folder", "작업 폴더 1개 제거"), exact: true }).click();
    const retry = page.getByRole("button", { name: pick("Retry archive", "보관 다시 시도"), exact: true });
    const keep = page.getByRole("button", { name: pick("Archive and keep files on disk", "파일을 디스크에 남기고 보관"), exact: true });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(keep).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const bounds = await keep.evaluate(button => ({
      button: button.getBoundingClientRect().right,
      dialog: button.closest('[role="dialog"]')!.getBoundingClientRect().right,
    }));
    expect(bounds.button).toBeLessThanOrEqual(bounds.dialog);
    await keep.click();
    await expect(row).toContainText(pick("Worktree kept on disk", "워크트리를 디스크에 유지함"));
    await row.getByRole("checkbox").click();
    await expect(page.locator("[data-cleanup-footer]").getByRole("button")).toHaveCount(1);
    await page.getByRole("button", { name: pick("Restore (1)", "복원 (1)"), exact: true }).click();
    await expect(row).not.toContainText(pick("Worktree kept on disk", "워크트리를 디스크에 유지함"));
  });
}

test("dirty archive stays unavailable while a turn or run is active", async ({ page }) => {
  for (const blocker of ["runningTurn", "runningRun"]) {
    await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
    await page.waitForFunction(() => Boolean(window.api?.workspaceCleanup));
    await page.evaluate((reason) => {
      const api = window.api!.workspaceCleanup;
      const list = api.list.bind(api);
      api.list = async (args) => {
        const snapshot = await list(args);
        Object.assign(snapshot.rows.find(row => row.id === "cleanup-dirty")!, { canSaveChanges: true, blockers: ["changedFiles", reason] });
        return snapshot;
      };
    }, blocker);
    await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
    await page.getByText("Clean up workspaces", { exact: true }).click();
    await expect(page.getByTestId("cleanup-row-cleanup-dirty").getByRole("checkbox")).toBeDisabled();
    await expect(page.locator("[data-cleanup-footer]").getByRole("button")).toHaveCount(0);
  }
});


for (const [width, lang, theme] of [[520, "ko", "dark"], [1440, "en", "light"]] as const) {
  test(`moves an archived leftover to Trash and enables Restore at ${width} ${lang} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=command-palette&cleanupPreview=1&cleanupLeftoverPreview=1&lang=${lang}&theme=${theme}`);
    const pick = (en: string, ko: string) => lang === "en" ? en : ko;
    const cleanup = pick("Clean up workspaces", "워크스페이스 정리");
    await page.locator("input[data-slot=command-input]").fill(cleanup);
    await page.getByText(cleanup, { exact: true }).click();
    const row = page.getByTestId("cleanup-row-cleanup-archived");
    const trash = row.getByRole("button", { name: pick("Move to Trash", "휴지통으로 이동") });
    await expect(trash).toBeVisible();
    await expect(row.getByRole("checkbox")).toBeDisabled();
    await page.evaluate(() => document.fonts.ready);
    const rowBox = (await row.boundingBox())!;
    const buttonBox = (await trash.boundingBox())!;
    expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
    expect(Math.abs(buttonBox.y + buttonBox.height / 2 - rowBox.y - rowBox.height / 2)).toBeLessThanOrEqual(1);
    await page.getByText(pick("Recent cleanup", "최근 정리"), { exact: true }).click();
    await expect(page.locator("[data-cleanup-recent]").getByRole("button", { name: pick("Move to Trash", "휴지통으로 이동") })).toBeVisible();
    const refresh = await page.evaluateHandle((failRegistry) => {
      const api = window.api!.workspaceCleanup!;
      const persistence = window.api!.persistence!;
      // The command palette fixture only supplies search. Enable the
      // persistence bridge so the test can hold the registry reconciliation.
      Object.assign(persistence, {
        listWorkspaces: async () => ({ ok: true, workspaces: [] }),
        loadWorkspace: async () => ({ ok: true, workspace: null }),
        upsertWorkspace: async () => ({ ok: true }),
      });
      const list = api.list.bind(api);
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      const probe = { checks: 0, registryReads: 0, release };
      api.list = async args => { probe.checks++; return list(args); };
      persistence.loadRepositoryRegistry = async () => {
        probe.registryReads++;
        await pending;
        if (failRegistry) throw new Error("Registry unavailable");
        return { ok: true, repositories: [], activeRepositoryPath: null };
      };
      return probe;
    }, lang === "ko");
    await trash.click();
    await expect(trash).toHaveCount(0);
    await expect.poll(() => refresh.evaluate(probe => probe.registryReads)).toBe(1);
    // The button has received the result, but the bridge has not yet relayed
    // the authoritative event. The button must not start a check on its own.
    expect(await refresh.evaluate(probe => probe.checks)).toBe(0);
    await refresh.evaluate(probe => probe.release());
    await expect(row.getByRole("checkbox")).toBeEnabled();
    expect(await refresh.evaluate(probe => probe.checks)).toBe(1);
    await row.getByRole("checkbox").click();
    await page.getByRole("button", { name: pick("Restore (1)", "복원 (1)"), exact: true }).click();
    await expect(row).not.toContainText(pick("Archived", "보관됨"));
  });
}

// Worktrees Claude Code sub-agents left: their own section, the shared confirmation, per-row results.
for (const [width, lang, theme] of [[1440, "en", "light"], [1024, "ko", "dark"], [1440, "en", "dark"], [1024, "ko", "light"]] as const) {
  test(`sub-agent worktrees are removed only after confirmation at ${width} ${lang} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=command-palette&cleanupPreview=1&cleanupSubAgents=1&lang=${lang}&theme=${theme}`);
    const pick = (en: string, ko: string) => lang === "en" ? en : ko;
    const cleanup = pick("Clean up workspaces", "워크스페이스 정리");
    await page.locator("input[data-slot=command-input]").fill(cleanup);
    await page.getByText(cleanup, { exact: true }).click();
    const section = page.locator("[data-cleanup-subagents]");
    await expect(section).toContainText(pick("Worktrees left by Claude Code sub-agents. The branch is kept.", "Claude Code 하위 에이전트가 남긴 워크트리입니다. 브랜치는 유지합니다."));
    const blocked = page.getByTestId("cleanup-subagent-row-agent-d4e5f6");
    await expect(blocked.getByRole("checkbox")).toBeDisabled();
    await expect(blocked).toContainText(pick("Changed files · Changed in the last 30 minutes", "변경된 파일 · 최근 30분 안에 변경됨"));
    await expect(page.getByTestId("cleanup-subagent-row-agent-0789ab")).toContainText(pick("Detached HEAD", "분리된 HEAD"));
    // The section stays inside the dialog, with each checkbox centered on its row text.
    const dialog = page.getByRole("dialog").last();
    await page.evaluate(() => document.fonts.ready);
    const geometry = await dialog.evaluate((element) => {
      const row = element.querySelector('[data-testid="cleanup-subagent-row-agent-a1b2c3"]')!;
      const checkbox = row.querySelector('[role="checkbox"]')!.getBoundingClientRect();
      const text = row.querySelector("button[aria-pressed]")!.getBoundingClientRect();
      return { overflow: element.scrollWidth > element.clientWidth, centerDifference: Math.abs((checkbox.top + checkbox.bottom) / 2 - (text.top + text.bottom) / 2) };
    });
    expect(geometry.overflow).toBe(false);
    expect(geometry.centerDifference).toBeLessThan(1);

    const ready = page.getByTestId("cleanup-subagent-row-agent-a1b2c3");
    await ready.getByRole("checkbox").click();
    await page.locator("[data-cleanup-footer]").getByRole("button", { name: pick("Remove worktrees (1)", "워크트리 제거 (1)"), exact: true }).click();
    const confirmation = page.getByRole("dialog").last();
    await expect(confirmation).toContainText(pick("Their branches are kept.", "브랜치는 유지합니다."));
    await expect(confirmation).toContainText("agent-a1b2c3");
    await expect(confirmation).not.toContainText("agent-d4e5f6");
    await expect(confirmation.getByRole("button", { name: pick("Cancel", "취소"), exact: true })).toBeFocused();
    const shots = process.env.CLEANUP_SCREENSHOT_DIR;
    if (shots) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(shots, { recursive: true });
      await page.screenshot({ animations: "disabled", path: `${shots}/subagents-${lang}-${theme}-${width}-confirm.png` });
    }
    // Enter never confirms a removal that cannot be undone.
    const confirm = confirmation.getByRole("button", { name: pick("Remove 1 workspace folder", "작업 폴더 1개 제거"), exact: true });
    await confirm.focus();
    await page.keyboard.press("Enter");
    await expect(confirmation).toBeVisible();
    await confirm.click();
    await expect(page.locator("[data-cleanup-subagent-results]")).toContainText(pick("agent-a1b2c3 · Worktree removed · branch kept", "agent-a1b2c3 · 워크트리 제거됨 · 브랜치 유지됨"));
    await expect(ready).toHaveCount(0);
    await expect(blocked).toBeVisible();
    if (shots) await page.screenshot({ animations: "disabled", path: `${shots}/subagents-${lang}-${theme}-${width}-result.png` });
  });
}

test("a sub-agent worktree that changed after listing is reported and kept", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1&cleanupSubAgents=1");
  await page.getByPlaceholder("Find a command, task, workspace, or setting").fill("Clean up workspaces");
  await page.getByText("Clean up workspaces", { exact: true }).click();
  const ready = page.getByTestId("cleanup-subagent-row-agent-a1b2c3");
  await expect(ready).toBeVisible();
  // The host checks again right before removing; a file written since the list was read blocks it.
  await page.evaluate(() => {
    const api = window.api!.workspaceCleanup!;
    api.removeSubAgentWorktree = async (args) => ({ ok: false, path: args.path, reason: "changedFiles" });
  });
  await page.getByRole("button", { name: "Select all ready" }).click();
  await expect(page.getByTestId("cleanup-subagent-row-agent-d4e5f6").getByRole("checkbox")).not.toBeChecked();
  await page.getByRole("button", { name: "Remove worktrees (2)", exact: true }).click();
  await page.getByRole("button", { name: "Remove 2 workspace folders" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Completed" })).toHaveText("Completed 0; skipped 2.");
  await expect(page.locator("[data-cleanup-subagent-results]")).toContainText("agent-a1b2c3 · Changed files");
  await expect(ready).toBeVisible();
});

// "Archive workspace…" after a merge opens the center on that workspace.
async function openCleanupFor(page: import("@playwright/test").Page, workspaceId: string | null, query = "") {
  await page.goto(`/?stavePreview=command-palette&cleanupPreview=1${query}`);
  await page.waitForFunction(() => Boolean(window.api?.workspaceCleanup));
  await page.evaluate(async (target) => {
    const { openWorkspaceCleanup } = await import("/src/components/layout/workspace-cleanup-events.ts");
    // Menus and buttons pass their click event; only a real target focuses a row.
    openWorkspaceCleanup(target ? { workspaceId: target } : new MouseEvent("click"));
  }, workspaceId);
  await expect(page.getByRole("heading", { name: "Clean up workspaces" })).toBeVisible();
}

test("opening for a workspace highlights and selects its row", async ({ page }) => {
  await openCleanupFor(page, "cleanup-one");
  const row = page.getByTestId("cleanup-row-cleanup-one");
  await expect(row).toHaveAttribute("data-cleanup-focus", "");
  await expect(row.getByRole("checkbox")).toBeChecked();
  await expect(page.locator("[data-cleanup-focus]")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Archive (1)", exact: true })).toBeEnabled();
  // The highlight is drawn inside the row, so the scrolling list cannot clip it.
  expect(await row.evaluate((element) => getComputedStyle(element).boxShadow)).toContain("inset");
  // Refreshing the list keeps the person's later choices instead of selecting the target again.
  await row.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Refresh checks" }).click();
  await expect(page.getByTestId("cleanup-row-cleanup-one")).toBeVisible();
  await expect(row.getByRole("checkbox")).not.toBeChecked();
});

test("opening for a blocked workspace highlights it without selecting it", async ({ page }) => {
  await openCleanupFor(page, "cleanup-dirty");
  const row = page.getByTestId("cleanup-row-cleanup-dirty");
  await expect(row).toHaveAttribute("data-cleanup-focus", "");
  await expect(row.getByRole("checkbox")).not.toBeChecked();
  await expect(page.locator("[data-cleanup-footer]").getByRole("button")).toHaveCount(0);
});

test("opening without a workspace focuses no row", async ({ page }) => {
  await openCleanupFor(page, null);
  await expect(page.getByTestId("cleanup-row-cleanup-one")).toBeVisible();
  await expect(page.locator("[data-cleanup-focus]")).toHaveCount(0);
  await expect(page.locator("[data-cleanup-footer]").getByRole("button")).toHaveCount(0);
});

test("opening for a workspace scrolls a long list to its row", async ({ page }) => {
  await openCleanupFor(page, "cleanup-extra-120", "&many=1");
  const row = page.getByTestId("cleanup-row-cleanup-extra-120");
  await expect(row).toBeVisible();
  await expect(row).toBeInViewport();
  await expect(row).toHaveAttribute("data-cleanup-focus", "");
  await expect(row.getByRole("checkbox")).toBeChecked();
  // The list stayed virtualized: the first rows are no longer rendered.
  await expect(page.getByTestId("cleanup-row-cleanup-one")).toHaveCount(0);
});

test("initial checks and disk scans show progress and can be cancelled", async ({ page }) => {
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1");
  await page.waitForFunction(() => Boolean(window.api?.workspaceCleanup));
  const delayed = await page.evaluateHandle(() => {
    const api = window.api!.workspaceCleanup!;
    const list = api.list.bind(api);
    const original = list();
    const requests: Array<{ requestId: string | undefined; finish: () => void }> = [];
    const cancelled: string[] = [];
    api.list = (args) => args?.registryOnly ? Promise.reject() : new Promise(resolve => requests.push({
      requestId: args?.requestId,
      finish: () => { void original.then(resolve); },
    }));
    api.cancelList = async (requestId) => { cancelled.push(requestId); };
    return { requests, cancelled };
  });
  // The list's loading placeholder is a status too; the progress line is the one that names the work.
  const progressLine = () => page.getByRole("dialog", { name: "Clean up workspaces" }).getByRole("status").and(page.locator("[data-cleanup-progress]"));
  const open = () => page.evaluate(async () => {
    const { openWorkspaceCleanup } = await import("/src/components/layout/workspace-cleanup-events.ts");
    openWorkspaceCleanup();
  });
  await open();
  await expect(progressLine()).toHaveText("Checking workspaces…");
  const latestId = () => delayed.evaluate(({ requests }) => requests.at(-1)!.requestId);
  const initialId = await latestId();
  await expect(page.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Clean up workspaces" })).toHaveCount(0);
  expect(initialId).toBeTruthy();
  await expect.poll(() => delayed.evaluate(({ cancelled }, id) => cancelled.includes(id!), initialId)).toBe(true);
  await open();
  await expect(progressLine()).toHaveText("Checking workspaces…");
  await delayed.evaluate(({ requests }) => requests.slice(0, -1).forEach(request => request.finish()));
  await expect(progressLine()).toHaveText("Checking workspaces…");
  // Cancelling the first read is not a load failure: it says so and offers Retry.
  await page.getByRole("button", { name: "Cancel checks" }).click();
  const dialog = page.getByRole("dialog", { name: "Clean up workspaces" });
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const cancelled = dialog.getByRole("status").filter({ hasText: "The check stopped before any workspace was listed." });
  await expect(cancelled).toContainText("Cancelled.");
  await cancelled.getByRole("button", { name: "Retry" }).click();
  await expect(progressLine()).toHaveText("Checking workspaces…");
  await delayed.evaluate(({ requests }) => requests.at(-1)!.finish());
  await expect(page.getByTestId("cleanup-row-cleanup-one")).toBeVisible();

  const scan = page.getByRole("button", { name: "Scan disk usage", exact: true });
  await scan.click();
  await expect(scan).toHaveAttribute("aria-busy", "true");
  await expect(progressLine()).toHaveText("Checking workspaces and scanning disk usage…");
  const scanId = await latestId();
  await page.getByRole("button", { name: "Cancel scan" }).click();
  await expect(scan).toBeEnabled();
  expect(scanId).toBeTruthy();
  await expect.poll(() => delayed.evaluate(({ cancelled }, id) => cancelled.includes(id!), scanId)).toBe(true);
  await scan.click();
  await delayed.evaluate(({ requests }, id) => requests.find(request => request.requestId === id)!.finish(), scanId);
  await expect(scan).toHaveAttribute("aria-busy", "true");
  await delayed.evaluate(({ requests }) => requests.at(-1)!.finish());
  await expect(scan).toBeEnabled();
  await expect(page.getByTestId("cleanup-row-cleanup-one")).toBeVisible();
});

for (const dismiss of ["stop", "close"] as const) {
  test(`a bulk archive can ${dismiss} while the current item finishes`, async ({ page }) => {
    await openCleanupFor(page, null, "&cleanupSavePreview=1");
    const first = page.getByTestId("cleanup-row-cleanup-one");
    const next = page.getByTestId("cleanup-row-cleanup-dirty");
    await first.getByRole("checkbox").click();
    await next.getByRole("checkbox").click();
    const held = await page.evaluateHandle(() => {
      const api = window.api!.workspaceCleanup!;
      const act = api.act.bind(api);
      const calls: string[] = [];
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      api.act = async (args) => { calls.push(args.workspaceId); await pending; return act(args); };
      return { calls, release };
    });
    await page.getByRole("button", { name: "Archive (2)", exact: true }).click();
    await page.getByRole("checkbox", { name: "Save uncommitted changes and archive" }).click();
    await page.getByRole("button", { name: "Remove 2 workspace folders", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Clean up workspaces" }).getByRole("status")).toHaveText("Archiving workspaces…");
    if (dismiss === "close") {
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Clean up workspaces" })).toHaveCount(0);
      await page.evaluate(async () => {
        const { openWorkspaceCleanup } = await import("/src/components/layout/workspace-cleanup-events.ts");
        openWorkspaceCleanup();
      });
      await expect(first).toBeVisible();
      await expect(first).not.toContainText("Archived");
    } else {
      await page.getByRole("button", { name: "Stop after current item" }).click();
      await expect(page.getByRole("dialog", { name: "Clean up workspaces" }).getByRole("status")).toHaveText("Finishing the current item before stopping…");
    }
    await held.evaluate(({ release }) => release());
    if (dismiss === "stop") {
      await expect(page.getByRole("dialog", { name: "Clean up workspaces" }).getByRole("status")).toContainText("Stopped. Completed 1; skipped 0; left unprocessed 1.");
    }
    await expect(first).toContainText("Archived");
    await expect(next).not.toContainText("Archived");
    expect(await held.evaluate(({ calls }) => calls)).toEqual(["cleanup-one"]);
  });
}

for (const outcome of ["cancel", "fail"] as const) {
  test(`a ${outcome}ed post-archive refresh keeps rows and recovery controls`, async ({ page }) => {
    await openCleanupFor(page, null, "&cleanupLeftoverPreview=1");
    const archived = page.getByTestId("cleanup-row-cleanup-archived");
    const active = page.getByTestId("cleanup-row-cleanup-one");
    const trash = archived.getByRole("button", { name: "Move to Trash" });
    await expect(trash).toBeVisible();
    await page.evaluate((outcome) => {
      const api = window.api!.workspaceCleanup!;
      const list = api.list.bind(api);
      const act = api.act.bind(api);
      let blockNextRead = false;
      api.act = async (args) => {
        const result = await act(args);
        blockNextRead = result.ok;
        return result;
      };
      api.list = async (args) => {
        if (!blockNextRead) return list(args);
        blockNextRead = false;
        if (outcome === "fail") throw new Error("Refresh failed");
        return new Promise(() => {});
      };
    }, outcome);
    await active.getByRole("checkbox").click();
    await page.getByRole("button", { name: "Archive (1)", exact: true }).click();
    await page.getByRole("button", { name: "Remove 1 workspace folder", exact: true }).click();
    if (outcome === "cancel") {
      await page.getByRole("button", { name: "Cancel checks" }).click();
      await expect(page.getByText("Cancelled.", { exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole("alert")).toContainText("Could not refresh cleanup checks.");
    }
    await expect(page.getByText("Showing the last checked list. Refresh checks to select workspaces again.")).toBeVisible();
    await expect(archived).toBeVisible();
    await expect(trash).toBeEnabled();
    await expect(active.getByRole("checkbox")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Select all ready" })).toBeDisabled();
    if (outcome === "cancel") {
      await page.getByRole("button", { name: "Refresh checks" }).click();
      await expect(trash).toBeEnabled();
    } else {
      await trash.click();
      await expect(trash).toHaveCount(0);
    }
    await expect(active).toContainText("Archived");
    await expect(active.getByRole("checkbox")).toBeEnabled();
  });
}

for (const [lang, theme] of [["en", "light"], ["ko", "dark"]] as const) {
  test(`no match is an empty state and the confirmation lists its targets (${lang} ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto(`/?stavePreview=command-palette&cleanupPreview=1&lang=${lang}&theme=${theme}`);
    const pick = (en: string, ko: string) => lang === "en" ? en : ko;
    const cleanup = pick("Clean up workspaces", "워크스페이스 정리");
    await page.locator("input[data-slot=command-input]").fill(cleanup);
    await page.getByText(cleanup, { exact: true }).click();
    await expect(page.getByTestId("cleanup-row-cleanup-one")).toBeVisible();
    const toggle = page.locator("[data-cleanup-recent-toggle]");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const search = page.getByRole("textbox", { name: pick("Search workspaces", "워크스페이스 검색") });
    await search.fill("zz-no-such-workspace");
    await expect(page.getByRole("heading", { name: pick("No matching workspaces", "일치하는 워크스페이스 없음") })).toBeVisible();
    await search.fill("");
    await page.getByTestId("cleanup-row-cleanup-one").getByRole("checkbox").click();
    await page.getByRole("button", { name: pick("Archive (1)", "보관 (1)"), exact: true }).click();
    const confirm = page.getByRole("dialog").last();
    const targets = confirm.locator("[data-cleanup-confirm-targets] li");
    await expect(targets).toHaveCount(1);
    await expect(targets.first()).toContainText("/tmp/cleanup-preview/finished");
    await page.evaluate(() => document.fonts.ready);
    const overflow = await confirm.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const list = element.querySelector("[data-cleanup-confirm-targets]")!.getBoundingClientRect();
      return Math.max(box.left - list.left, list.right - box.right);
    });
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

for (const lang of ["en", "ko"] as const) {
  test(`tidy previews what is kept and runs only the confirmed selection (${lang})`, async ({ page }) => {
    const copy = lang === "en"
      ? { query: "tidy", command: "Tidy finished workspaces", done: "Workspaces archived: 1 · Left: 0", remove: "Remove 1 workspace folder", blocker: "Changed files" }
      : { query: "정리", command: "끝난 워크스페이스 정리", done: "보관한 워크스페이스 1개 · 남겨 둔 항목 0개", remove: "작업 폴더 1개 제거", blocker: "변경된 파일" };
    await page.goto(`/?stavePreview=command-palette&cleanupPreview=1&lang=${lang}`);
    await expect(page.locator("input[data-slot=command-input]")).toBeVisible();
    const requests = await page.evaluateHandle(() => {
      const api = window.api!.workspaceCleanup!;
      const tidy = api.tidy!;
      const seen: unknown[] = [];
      api.tidy = async (args) => { seen.push(args); return tidy(args); };
      return seen;
    });
    await page.locator("input[data-slot=command-input]").fill(copy.query);
    await page.getByText(copy.command, { exact: true }).click();
    const dialog = page.getByRole("dialog", { name: copy.command });
    await expect(dialog).toContainText(copy.blocker);
    expect(await requests.jsonValue()).toEqual([{ repositoryPath: "/tmp/preview/shop", dryRun: true, includeSelection: true }]);
    await dialog.getByRole("checkbox", { name: "Finished work", exact: true }).check();
    await dialog.getByRole("button", { name: copy.remove, exact: true }).click();
    await expect(dialog.getByText(copy.done, { exact: true })).toBeVisible();
    expect(await requests.jsonValue()).toEqual([
      { repositoryPath: "/tmp/preview/shop", dryRun: true, includeSelection: true },
      { repositoryPath: "/tmp/preview/shop", confirmed: [{ workspaceId: "cleanup-one", branch: "feat/finished", path: "/tmp/cleanup-preview/finished", tip: "1".repeat(40) }], deleteBranch: false },
    ]);
  });
}

test("archive confirmation keeps the original targets and stops when a new run appears", async ({ page }, testInfo) => {
  await openCleanupFor(page, "cleanup-one");
  await page.getByRole("button", { name: "Archive (1)", exact: true }).click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog.locator("[data-cleanup-removes]")).toContainText("Scratch");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  for (const selector of ["[data-cleanup-keeps]", "[data-cleanup-removes]"]) {
    const offset = await dialog.locator(selector).evaluate(element => {
      const icon = element.querySelector("svg")!.getBoundingClientRect();
      const text = element.querySelector("span")!;
      return Math.abs(icon.y + icon.height / 2 - text.getBoundingClientRect().y - parseFloat(getComputedStyle(text).lineHeight) / 2);
    });
    expect(offset).toBeLessThan(1);
  }
  await dialog.screenshot({ path: testInfo.outputPath("archive.png") });
  const targets = dialog.locator("[data-cleanup-confirm-targets]");
  const before = await targets.innerText();
  await page.evaluate(() => {
    const api = window.api!.workspaceCleanup!;
    const list = api.list.bind(api);
    api.list = async args => {
      const snapshot = await list(args);
      return { ...snapshot, rows: snapshot.rows.map(row => row.id === "cleanup-one" ? { ...row, blockers: ["runningRun"] } : row) };
    };
    window.dispatchEvent(new Event("stave:workspace-cleanup-changed"));
  });
  await expect(dialog.getByRole("alert")).toContainText("A run is active");
  await expect(dialog.getByRole("button", { name: "Remove 1 workspace folder", exact: true })).toHaveCount(0);
  expect(await targets.innerText()).toBe(before);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("cleanup-row-cleanup-one").getByRole("checkbox")).not.toBeChecked();
});

test("archive confirmation for an external folder never promises to remove it", async ({ page }) => {
  await openCleanupFor(page, "cleanup-one");
  await page.evaluate(() => {
    const api = window.api!.workspaceCleanup!;
    const list = api.list.bind(api);
    api.list = async args => {
      const snapshot = await list(args);
      return { ...snapshot, rows: snapshot.rows.map(row => row.id === "cleanup-one" ? { ...row, linkedWorktree: true } : row) };
    };
    window.dispatchEvent(new Event("stave:workspace-cleanup-changed"));
  });
  await page.getByRole("button", { name: "Archive (1)", exact: true }).click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog.locator("[data-cleanup-keeps]")).toContainText("external folders");
  await expect(dialog.locator("[data-cleanup-removes]")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Archive link only", exact: true })).toBeEnabled();
});

test("archive warning opens the exact new run without executing an archive", async ({ page }) => {
  await openCleanupFor(page, "cleanup-one");
  await page.getByRole("button", { name: "Archive (1)", exact: true }).click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog.getByRole("button", { name: "Remove 1 workspace folder", exact: true })).toBeVisible();
  const target = await page.evaluateHandle(async () => {
    const { useBridgeAgentRunsStore } = await import("/src/store/bridge-agent-runs-store.ts");
    const { useAppStore } = await import("/src/store/app.store.ts");
    const opened: unknown[] = [];
    useAppStore.setState({ focusTaskAttention: async (args: unknown) => { opened.push(args); } });
    const agentRun = { id: "new-run", repositoryPath: "/tmp/cleanup-preview", workspaceId: "cleanup-one", leadTaskId: "new-task", state: "running" };
    useBridgeAgentRunsStore.setState({ details: { "new-run": { agentRun, stages: [{ status: "running" }] } } });
    return opened;
  });
  await expect(dialog.getByRole("button", { name: "Remove 1 workspace folder", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open task" }).click();
  expect(await target.jsonValue()).toEqual([{ repositoryPath: "/tmp/cleanup-preview", workspaceId: "cleanup-one",
    taskId: "new-task", target: { kind: "run", agentRunId: "new-run" } }]);
  await target.dispose();
});

test("automatic tidy previews candidates and saves only after explicit confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/?stavePreview=command-palette&cleanupPreview=1&theme=dark");
  await page.waitForFunction(() => Boolean(window.api?.workspaceCleanup));
  const requests = await page.evaluateHandle(async () => {
    const api = window.api!.workspaceCleanup!;
    const writes: unknown[] = [];
    const original = api.automaticTidy!;
    api.automaticTidy = async change => { if (change) writes.push(change); return original(change); };
    const { setAutomaticTidy } = await import("/src/components/layout/workspace-tidy.ts");
    setAutomaticTidy("/tmp/preview/shop", true);
    return writes;
  });
  const dialog = page.getByRole("dialog", { name: "Review automatic tidy" });
  await expect(dialog).toContainText("Finished work");
  const delay = dialog.getByRole("combobox", { name: "Wait after the first eligible check" });
  await expect(delay).toHaveValue("24");
  expect(await requests.jsonValue()).toEqual([]);
  await expect.poll(() => dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await delay.selectOption("168");
  await dialog.getByRole("button", { name: "Enable automatic tidy" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await requests.jsonValue()).toEqual([{ repositoryPath: "/tmp/preview/shop", enabled: true, delayHours: 168 }]);
});

for (const [lang, width, theme] of [["en", 1200, "light"], ["ko", 420, "dark"]] as const) {
  test(`task wrap-up previews only related workspaces and preserves blocked work (${lang})`, async ({ page }) => {
    const ko = lang === "ko";
    await page.setViewportSize({ width, height: 820 });
    await page.goto(`/?stavePreview=composer-frame&case=idle&cleanupPreview=${ko ? "agent" : "1"}&lang=${lang}&theme=${theme}`);
    const shelf = page.getByTestId("task-wrap-up");
    await expect(shelf).toContainText(ko ? "대상 확인" : "Review");
    await page.evaluate(() => document.fonts.ready);
    const layout = await shelf.evaluate(node => {
      const center = (child: Element) => {
        const rect = child.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return { overflow: node.scrollWidth - node.clientWidth, offset: Math.abs(center(node.querySelector("svg")!) - center(node.querySelector("button")!)) };
    });
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.offset).toBeLessThanOrEqual(1);
    await shelf.getByRole("button", { name: ko ? "나중에" : "Later" }).click();
    await shelf.getByRole("button", { name: ko ? "작업 마무리" : "Wrap up task" }).click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog).toContainText("feat/finished");
    await expect(dialog.getByRole("checkbox").nth(1)).toBeDisabled();
    await dialog.getByRole("button", { name: ko ? "1개 보관" : "Archive 1 workspace" }).click();
    await expect(dialog).toContainText(ko ? "방금 보관함" : "Archived just now");
    await expect(dialog).toContainText("Uncommitted work");
  });
}

test("an ordinary reply offers manual wrap-up without assuming completion", async ({ page }) => {
  await page.goto("/?stavePreview=composer-frame&case=idle&cleanupPreview=manual");
  const shelf = page.getByTestId("task-wrap-up");
  await expect(shelf.getByRole("button", { name: "Wrap up task" })).toBeVisible();
  await expect(shelf.getByRole("button", { name: "Later" })).toHaveCount(0);
});
