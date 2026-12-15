import { expect, test, type Page } from "@playwright/test";
import { seedBridgeScale } from "./bridge-scale.fixture";

const REPOSITORY = "/tmp/bridge-scale/repository-0";

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 860 });
  // Two workspaces in one repository: the default one and a removable one.
  await seedBridgeScale(page, { workspaces: 4, tasksPerWorkspace: 3 });
  const sidebar = page.getByTestId("project-workspace-sidebar");
  const toggle = sidebar.getByTestId(`toggle-project-${REPOSITORY}`);
  await expect(toggle).toBeVisible();
  return { sidebar, row: toggle.locator("..") };
}

/** Captures the sidebar once the open menu has finished its entrance. */
async function captureMenu(page: Page, name: string) {
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
  await page.screenshot({ path: `test-results/${name}.png`, clip: { x: 0, y: 280, width: 520, height: 320 } });
}

const menuItems = (page: Page) =>
  page.getByRole("menu").getByRole("menuitem").evaluateAll((items) => items.map((item) => item.textContent?.trim()));

test("a project row shows Kickoff and New workspace, and keeps the rest in its more menu", async ({ page }) => {
  const { row } = await seed(page);
  await row.hover();
  const more = row.getByTestId(`project-actions-${REPOSITORY}`);
  const actions = more.locator("..").getByRole("button");
  await expect(actions).toHaveCount(3);
  await expect(actions.nth(0)).toHaveAccessibleName("Kick off workspace for Repository 0");
  await expect(actions.nth(1)).toHaveAccessibleName("New workspace in Repository 0");
  await expect(more).toHaveAccessibleName("Project actions: Repository 0");
  await more.click();
  await expect.poll(() => menuItems(page)).toEqual(["Refresh workspaces", "Clean up workspaces", "Tidy finished workspaces", "Repository settings"]);
  // The per-project switch is a checkable item of the same menu, off by default.
  await expect(page.getByRole("menuitemcheckbox", { name: "Tidy automatically" })).toHaveAttribute("aria-checked", "false");
  await captureMenu(page, "sidebar-project-more-menu");
});

test("right-clicking a project row offers every project action", async ({ page }) => {
  const { row } = await seed(page);
  const count = row.getByLabel(/\d+ workspaces/);
  await expect(count).toBeVisible();
  await row.getByText("Repository 0", { exact: true }).click({ button: "right" });
  await expect.poll(() => menuItems(page)).toEqual([
    "Kick off workspace", "New workspace", "Refresh workspaces", "Clean up workspaces", "Tidy finished workspaces", "Repository settings",
  ]);
  await expect(page.getByRole("menuitemcheckbox", { name: "Tidy automatically" })).toBeVisible();
  await page.mouse.move(900, 200);
  const more = row.getByTestId(`project-actions-${REPOSITORY}`);
  const actions = more.locator("..");
  await expect(actions).toHaveCSS("opacity", "1");
  await expect(actions).toHaveCSS("pointer-events", "auto");
  await expect(count).toBeHidden();
  await captureMenu(page, "sidebar-project-context-menu");
  await page.getByRole("menuitem", { name: "New workspace" }).click();
  await expect(page.getByRole("dialog", { name: "New workspace" })).toBeVisible();
});

test("right-clicking a workspace row offers the same actions as its row menu", async ({ page }) => {
  const { sidebar } = await seed(page);
  const workspaceRow = sidebar.locator('[data-workspace-item="scale-workspace-0"]');
  const openButton = workspaceRow.getByRole("button", { name: "Open workspace Default" });
  await openButton.click({ button: "right" });
  // The default workspace cannot be archived, so neither menu offers Archive.
  await expect.poll(() => menuItems(page)).toEqual(["Pin workspace", "Task History", "Pause completion alerts for 1 hour", "Settings"]);
  await captureMenu(page, "sidebar-workspace-context-menu");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await workspaceRow.hover();
  await sidebar.getByTestId("workspace-actions-scale-workspace-0").click();
  await expect.poll(() => menuItems(page)).toEqual(["Pin workspace", "Task History", "Pause completion alerts for 1 hour", "Settings"]);
  await page.keyboard.press("Escape");
  await openButton.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a completion pause can be resumed from either workspace menu", async ({ page }) => {
  const { sidebar } = await seed(page);
  const row = sidebar.locator('[data-workspace-item="scale-workspace-0"]');
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pause completion alerts for 1 hour" }).click();
  await expect(page.getByText("Approvals, questions and failures still notify you.")).toBeVisible();
  await row.hover();
  await sidebar.getByTestId("workspace-actions-scale-workspace-0").click();
  await page.getByRole("menuitem", { name: /Resume completion alerts .*\d+:\d+/ }).click();
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Pause completion alerts for 1 hour" })).toBeVisible();
});

test("right-clicking an inline workspace name keeps the draft in the editor", async ({ page }) => {
  const { sidebar } = await seed(page);
  // Seed an open worktree after browser hydration, which only lists real worktrees.
  await page.evaluate(async (repositoryPath) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const workspace = { id: "editable-workspace", name: "Draft workspace", updatedAt: new Date().toISOString() };
    useAppStore.setState((state) => ({
      refreshWorkspaces: async () => {},
      workspaces: [...state.workspaces, workspace],
      activeWorkspaceId: workspace.id,
      workspacePathById: { ...state.workspacePathById, [workspace.id]: `${repositoryPath}/worktree` },
    }));
  }, REPOSITORY);
  const row = sidebar.locator('[data-workspace-item="editable-workspace"]');
  const label = row.getByRole("button", { name: "Draft workspace", exact: true });
  await label.click();
  const input = row.getByTestId("edit-workspace-label-editable-workspace");
  await input.fill("Uncommitted workspace name");
  await input.click({ button: "right" });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Uncommitted workspace name");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await input.press("Escape");
  await expect(label).toBeVisible();
});

test("a work queue row offers its settlement actions in both menus", async ({ page }) => {
  const { sidebar } = await seed(page);
  await sidebar.getByTestId("sidebar-view-work-queue").click();
  const row = sidebar.getByTestId("active-workspace-scale-workspace-0");
  await row.hover();
  await sidebar.getByTestId("work-queue-actions-scale-workspace-0").click();
  const expected = ["Settle", "Snooze for an hour", "Snooze until tomorrow", "Snooze until next week", "Never settle automatically"];
  const actions = page.getByRole("menu").locator('[role^="menuitem"]');
  await expect(actions).toHaveText(expected);
  await page.keyboard.press("Escape");
  await row.click({ button: "right" });
  await expect(actions).toHaveText(expected);
  const neverSettle = page.getByRole("menuitemcheckbox", { name: expected[4] });
  await expect(neverSettle).not.toBeChecked();
  await neverSettle.click();
  await page.keyboard.press("Escape");
  await row.hover();
  await sidebar.getByTestId("work-queue-actions-scale-workspace-0").click();
  await expect(neverSettle).toBeChecked();
});

test("a task tab's context menu closes every task tab with Close All", async ({ page }) => {
  await seed(page);
  const tabs = page.locator('[data-pane-tab-chip^="task:"]');
  await expect(tabs).toHaveCount(3);
  await tabs.first().click({ button: "right" });
  await page.locator(".dv-context-menu-item").filter({ hasText: /^Close All$/ }).click();
  await expect(tabs).toHaveCount(0);
});

for (const command of ["Close All", "Close Others", "Close to the Right"]) {
  test(`${command} confirms and closes every targeted CLI session`, async ({ page }) => {
    await seed(page);
    await page.evaluate(async () => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      const { createCliSessionTab } = useAppStore.getState();
      for (let index = 0; index < 2; index++) {
        createCliSessionTab({ provider: "codex", contextMode: "workspace" });
      }
    });
    const cliTabs = page.locator('[data-pane-tab-chip^="cli:"]');
    const taskTab = page.locator('[data-pane-tab-chip^="task:"]').first();
    const dialog = page.getByRole("dialog", { name: /Close CLI Session/ });
    const menuAction = page.locator(".dv-context-menu-item").filter({ hasText: new RegExp(`^${command}$`) });
    await expect(cliTabs).toHaveCount(2);
    await taskTab.click({ button: "right" });
    await menuAction.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(cliTabs).toHaveCount(2);

    // Close All and Close Others can remove the task used to open the menu.
    const remainingTab = command === "Close All" ? cliTabs.first() : taskTab;
    await remainingTab.click({ button: "right" });
    await menuAction.click();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(cliTabs).toHaveCount(0);
  });
}

test("the CLI panel header close button confirms and closes the active session", async ({ page }) => {
  await seed(page);
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.getState().createCliSessionTab({ provider: "codex", contextMode: "workspace" });
  });
  const cliTabs = page.locator('[data-pane-tab-chip^="cli:"]');
  const closeButton = page.getByTestId("cli-session-panel").getByRole("button", { name: "Close Session", exact: true });
  const dialog = page.getByRole("dialog", { name: /Close CLI Session/ });
  await expect(cliTabs).toHaveCount(1);
  await cliTabs.first().click();
  await closeButton.click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(cliTabs).toHaveCount(1);

  await closeButton.click();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(cliTabs).toHaveCount(0);
});


for (const mode of [
  { language: "en", themeMode: "light", uiDensity: "regular", width: 1440, expand: "Expand project list", pin: "Pin workspace", unpin: "Unpin workspace" },
  { language: "ko", themeMode: "dark", uiDensity: "compact", width: 1080, expand: "프로젝트 목록 펼치기", pin: "워크스페이스 고정", unpin: "워크스페이스 고정 해제" },
] as const) {
  test(`workspace pin promotes its repository and survives a reload (${mode.language})`, async ({ page }) => {
    await page.setViewportSize({ width: mode.width, height: 860 });
    await seedBridgeScale(page, { workspaces: 4, tasksPerWorkspace: 1, sidebarSettings: mode });
    const sidebar = page.getByTestId("project-workspace-sidebar");
    const expand = page.getByRole("button", { name: mode.expand, exact: true });
    if (mode.language === "ko") await expand.click();
    const projectOrder = () => sidebar.locator('[data-testid^="toggle-project-"]').evaluateAll((rows) =>
      rows.map((row) => row.getAttribute("data-testid")?.slice(-1)),
    );
    const workspaceOrder = () => sidebar.locator("[data-workspace-item]").evaluateAll((rows) =>
      rows.map((row) => row.getAttribute("data-workspace-item")?.slice(-1)),
    );
    const workspace = sidebar.locator('[data-workspace-item="scale-workspace-3"]');
    const pinMarker = workspace.locator("svg.lucide-pin");
    await expect.poll(projectOrder).toEqual(["0", "1"]);
    await expect.poll(workspaceOrder).toEqual(["0", "2", "3"]);
    await workspace.locator("[data-workspace-row-focus]").click({ button: "right" });
    await page.getByRole("menuitem", { name: mode.pin, exact: true }).click();
    await expect.poll(projectOrder).toEqual(["1", "0"]);
    await expect.poll(workspaceOrder).toEqual(["3", "2", "0"]);
    await expect(workspace).not.toHaveAttribute("data-active", "");
    await expect(pinMarker).toBeVisible();
    await page.evaluate(async () => { await document.fonts.ready; });
    const icon = (await pinMarker.boundingBox())!;
    const rowBox = (await workspace.locator("[data-workspace-row-focus]").boundingBox())!;
    expect(Math.abs((icon.y + icon.height / 2) - (rowBox.y + rowBox.height / 2))).toBeLessThanOrEqual(1);
    // A lone pin has no reorder counterpart.
    const row = workspace.locator("[data-workspace-row-focus]");
    await expect(row).not.toHaveAttribute("aria-keyshortcuts", /Alt/);
    await row.press("Alt+ArrowDown");
    await expect.poll(workspaceOrder).toEqual(["3", "2", "0"]);
    await sidebar.getByTestId("collapse-project-list").click();
    await expect(sidebar.locator('[data-testid^="collapsed-workspace-"]').first()).toHaveAttribute(
      "data-testid", "collapsed-workspace-scale-workspace-3",
    );
    await expand.click();
    await page.reload();
    if (mode.language === "ko") await expand.click();
    await expect.poll(projectOrder).toEqual(["1", "0"]);
    await expect.poll(workspaceOrder).toEqual(["3", "2", "0"]);
    await workspace.hover();
    await sidebar.getByTestId("workspace-actions-scale-workspace-3").click();
    await page.getByRole("menuitem", { name: mode.unpin, exact: true }).click();
    await expect.poll(projectOrder).toEqual(["0", "1"]);
    await expect.poll(workspaceOrder).toEqual(["0", "2", "3"]);
    await expect(pinMarker).toHaveCount(0);
  });
}

test("reordering pinned workspaces preserves their positions in the regular list", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await seedBridgeScale(page, { workspaces: 6, tasksPerWorkspace: 1 });
  const sidebar = page.getByTestId("project-workspace-sidebar");
  const row = (id: string) => sidebar.locator(`[data-workspace-item="scale-workspace-${id}"] [data-workspace-row-focus]`);
  const order = () => sidebar.locator('[data-workspace-item]').evaluateAll((items) =>
    items.map((item) => item.getAttribute("data-workspace-item")?.slice(-1)).filter((id) => id === "3" || id === "4" || id === "5"),
  );
  await expect.poll(order).toEqual(["3", "4", "5"]);
  for (const id of ["3", "5"]) {
    await row(id).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin workspace", exact: true }).click();
  }
  await expect.poll(order).toEqual(["3", "5", "4"]);
  await expect(row("5")).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
  await row("5").press("Alt+ArrowUp");
  await expect.poll(order).toEqual(["5", "3", "4"]);
  await row("5").dragTo(row("4"));
  await expect.poll(order).toEqual(["5", "3", "4"]);
  const targetBox = (await row("3").boundingBox())!;
  await row("5").dragTo(row("3"), { targetPosition: { x: 100, y: targetBox.height - 1 } });
  await expect.poll(order).toEqual(["3", "5", "4"]);
  await row("5").press("Alt+ArrowUp");
  await row("5").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpin workspace", exact: true }).click();
  await expect.poll(order).toEqual(["3", "4", "5"]);
});
