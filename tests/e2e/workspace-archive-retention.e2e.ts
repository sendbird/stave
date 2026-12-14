import { expect, test, type Page } from "@playwright/test";

const SCRATCH = process.env.STAVE_E2E_SCREENSHOT_DIR;
const SAVED_PAGE ="stave-render://frame/0123456789abcdef-00000000-0000-4000-8000-000000000000?net=blocked";

/** One repository with a feature workspace whose ended run saved a page, a log copy and a live preview link. */
async function seed(page: Page, options: { lang: "en" | "ko"; failRead?: boolean; linked?: boolean }) {
  await page.addInitScript(({ savedPage, lang, failRead, linked }) => {
    const repositoryPath = "/tmp/archive-retention";
    const ids = ["base", "feature"];
    const names: Record<string, string> = { base: "Default", feature: "Feature work" };
    const workspaces = ids.map((id) => ({ id, name: names[id]!, updatedAt: "2026-11-01T00:00:00.000Z" }));
    const state = {
      repositoryPath, repositoryName: "Repository", workspaces, lastOpenedAt: "2026-11-01T00:00:00.000Z", defaultBranch: "main",
      activeWorkspaceId: "base",
      workspaceBranchById: { base: "main", feature: "feature" },
      workspacePathById: { base: repositoryPath, feature: `${repositoryPath}/.stave/workspaces/feature` },
      workspaceDefaultById: { base: true },
      settings: { language: lang },
      linkedWorkspacePaths: linked ? [repositoryPath + "/.stave/workspaces/feature"] : [],
    };
    localStorage.setItem("stave:workspace-fallback:v1", JSON.stringify(workspaces.map((workspace) => ({ ...workspace, snapshot: { activeTaskId: "", tasks: [], messagesByTask: {}, openTaskTabIds: [] } }))));
    localStorage.setItem("stave-store", JSON.stringify({ state: { ...state, recentRepositories: linked ? [state] : [], tasks: [], messagesByTask: {}, activeTaskId: "" }, version: 0 }));
    const detail = {
      agentRun: { id: "run-1", workspaceId: "feature", state: "completed", workflow: { name: "Ship settings" } },
      stages: [{ report: { outcome: "complete", artifacts: [
        { label: "Settings comparison", url: savedPage },
        { label: "Test log", url: "file:///tmp/archive-retention/.stave/workspaces/feature/.stave/scratch/tests.log", savedAt: "2026-11-01T00:00:00.000Z" },
        { label: "Dev server page", url: "http://localhost:5173/settings" },
      ] } }],
      events: [], report: null,
    };
    (window as unknown as { api: unknown }).api = {
      provider: { streamTurn: async () => [] },
      workspaceCleanup: {
        act: async (args: unknown) => {
          sessionStorage.setItem("archive-request", JSON.stringify(args));
          return { ok: false, reason: "ownershipChanged" };
        },
      },
      terminal: { runCommand: async () => ({ ok: false, code: 1, stdout: "", stderr: "" }) },
      sourceControl: { getStatus: async () => ({ ok: true, branch: "main", items: [], hasConflicts: false, stderr: "" }), getHistory: async () => ({ ok: true, items: [], stderr: "" }) },
      agentRuns: {
        list: async ({ workspaceId }: { workspaceId?: string } = {}) => failRead
          ? { ok: false, agentRuns: [] }
          : { ok: true, agentRuns: workspaceId === "feature" ? [detail.agentRun] : [] },
        get: async () => ({ ok: true, agentRun: detail }),
        subscribeChanged: () => () => {},
      },
    };
  }, { savedPage: SAVED_PAGE, lang: options.lang, failRead: Boolean(options.failRead), linked: Boolean(options.linked) });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const sidebar = page.getByTestId("project-workspace-sidebar");
  await expect(sidebar.locator('[data-workspace-item="feature"]')).toBeVisible();
  await sidebar.locator('[data-workspace-item="feature"]').hover();
  await sidebar.getByTestId("workspace-actions-feature").click();
  await page.getByRole("menuitem").filter({ hasText: options.lang === "en" ? /^Archive$/ : /^보관$/ }).click();
  return page.getByRole("dialog");
}

test("the archive confirmation lists what is kept and what needs a server, before removing a managed folder", async ({ page }) => {
  const dialog = await seed(page, { lang: "en" });
  await expect(dialog).toHaveAttribute("data-confirm-tone", "danger");
  const archive = dialog.getByRole("button", { name: "Remove 1 workspace folder", exact: true });
  await expect(archive.locator("svg")).toBeVisible();
  await dialog.evaluate(node => {
    node.style.setProperty("--destructive", "rgb(120, 16, 64)");
    node.style.setProperty("--destructive-foreground", "rgb(251, 251, 251)");
  });
  await expect(archive).toHaveCSS("background-color", "rgb(120, 16, 64)");
  await expect(archive).toHaveCSS("color", "rgb(251, 251, 251)");
  const kept = dialog.locator('[data-archive-retention="kept"]');
  const server = dialog.locator('[data-archive-retention="needs-server"]');
  await expect(kept.getByRole("heading", { name: "Kept after archiving" })).toBeVisible();
  await expect(kept.locator("li")).toHaveText(["Run report: Ship settings", "Saved page: Settings comparison", "Saved copy: Test log"]);
  await expect(server.getByRole("heading", { name: "Needs a running server to open again" })).toBeVisible();
  await expect(server.locator("li")).toHaveText(["Dev server page"]);
  // A managed folder may be removed. Enter must not confirm by default.
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  const overflow = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  if (SCRATCH) await dialog.screenshot({ path: `${SCRATCH}/archive-retention-en.png` });
});

test("the archive confirmation names both lists in Korean", async ({ page }) => {
  const dialog = await seed(page, { lang: "ko" });
  await expect(dialog.getByRole("heading", { name: "보관 후에도 남는 기록" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "다시 열 때 서버가 필요한 결과" })).toBeVisible();
  if (SCRATCH) await dialog.screenshot({ path: `${SCRATCH}/archive-retention-ko.png` });
});

test("a failed run read leaves the archive confirmation without a retention summary", async ({ page }) => {
  const dialog = await seed(page, { lang: "en", failRead: true });
  await expect(dialog.getByRole("button", { name: "Remove 1 workspace folder", exact: true })).toBeVisible();
  await expect(dialog.getByTestId("archive-retention")).toHaveCount(0);
});

test("a linked workspace keeps its folder and a neutral confirmation", async ({ page }) => {
  const dialog = await seed(page, { lang: "en", linked: true });
  await expect(dialog).toHaveAttribute("data-confirm-tone", "neutral");
  await expect(dialog.getByRole("button", { name: "Archive link only", exact: true })).toBeFocused();
  await dialog.getByRole("button", { name: "Archive link only", exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("archive-request") ?? "null"))).toMatchObject({
    workspaceId: "feature",
    repositoryPath: "/tmp/archive-retention",
    confirmedCheckout: { path: "/tmp/archive-retention/.stave/workspaces/feature", branch: "feature", linked: true },
  });
});

test("a sidebar confirmation cannot archive another branch registered under the same workspace", async ({ page }) => {
  const dialog = await seed(page, { lang: "en" });
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState((state) => ({ workspaceBranchById: { ...state.workspaceBranchById, feature: "replacement" } }));
  });
  await dialog.getByRole("button", { name: "Remove 1 workspace folder", exact: true }).click();
  await expect(dialog).toContainText("Workspace ownership changed");
  expect(await page.evaluate(() => sessionStorage.getItem("archive-request"))).toBeNull();
});
