import { expect, test, type Page } from "@playwright/test";
import { seedFleetScale } from "./fleet-scale.fixture";

const REPOSITORY = "/tmp/fleet-scale/repository-0";

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 860 });
  // Two workspaces in one repository: the default one and a removable one.
  await seedFleetScale(page, { workspaces: 4, tasksPerWorkspace: 3 });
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
  await expect.poll(() => menuItems(page)).toEqual(["Refresh workspaces", "Clean up workspaces", "Repository settings"]);
  await captureMenu(page, "sidebar-project-more-menu");
});

test("right-clicking a project row offers every project action", async ({ page }) => {
  const { row } = await seed(page);
  await row.getByText("Repository 0", { exact: true }).click({ button: "right" });
  await expect.poll(() => menuItems(page)).toEqual([
    "Kick off workspace", "New workspace", "Refresh workspaces", "Clean up workspaces", "Repository settings",
  ]);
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
  await expect.poll(() => menuItems(page)).toEqual(["Task History", "Settings"]);
  await captureMenu(page, "sidebar-workspace-context-menu");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await workspaceRow.hover();
  await sidebar.getByTestId("workspace-actions-scale-workspace-0").click();
  await expect.poll(() => menuItems(page)).toEqual(["Task History", "Settings"]);
  await page.keyboard.press("Escape");
  await openButton.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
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
