import { expect, test, type Page } from "@playwright/test";

// The app entry loads the actual renderer modules on a cold dev server.
test.setTimeout(90_000);

const SHOTS = process.env.STAVE_E2E_SHOTS_DIR;

/**
 * A workspace whose open tasks are all read and idle, and one of them still
 * holds two messages queued before the restart. The snapshot restores them
 * paused, as a relaunch does.
 */
async function seedApp(page: Page, options: { language: "en" | "ko"; themeMode: "light" | "dark"; unread?: number }) {
  await page.addInitScript((seed) => {
    const repositoryPath = "/tmp/sidebar-queued";
    const updatedAt = new Date().toISOString();
    const queuedAt = new Date(Date.now() - 60 * 60_000).toISOString();
    const tasks = Array.from({ length: 5 }, (_, index) => ({
      id: `queued-${index}`, title: `Queued task ${index}`, provider: "codex", updatedAt, unread: false, archivedAt: null,
      controlMode: "interactive", controlOwner: "stave",
    }));
    const queuedTurn = (id: string, content: string) => ({ id, queuedAt, content, attachedFilePaths: [], attachments: [] });
    const promptDraftByTask = {
      "queued-4": { text: "", attachedFilePaths: [], attachments: [], queuedTurns: [queuedTurn("q-1", "Run the tests"), queuedTurn("q-2", "Then open a PR")] },
    };
    const workspace = { id: "queued-workspace", name: "queued-workspace", updatedAt };
    const marks = tasks.slice(1, 1 + (seed.unread ?? 0))
      .map((task) => [JSON.stringify([workspace.id, task.id]), true]);
    localStorage.setItem("stave:task-read-marks:v1", JSON.stringify(Object.fromEntries(marks)));
    const snapshot = { activeTaskId: tasks[0]!.id, tasks, messagesByTask: {}, openTaskTabIds: tasks.map((task) => task.id), promptDraftByTask };
    localStorage.setItem("stave:workspace-fallback:v1", JSON.stringify([{ ...workspace, snapshot }]));
    localStorage.setItem("stave-store", JSON.stringify({ state: {
      ...snapshot, repositoryPath, repositoryName: "Sidebar queued", workspaces: [workspace], activeWorkspaceId: workspace.id,
      workspacePathById: { [workspace.id]: repositoryPath }, workspaceDefaultById: { [workspace.id]: true },
      settings: { language: seed.language, themeMode: seed.themeMode },
    }, version: 0 }));
    (window as unknown as { api: unknown }).api = { provider: { streamTurn: async () => [] }, terminal: { runCommand: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }) }, sourceControl: { getStatus: async () => ({ ok: true, branch: "main", items: [], hasConflicts: false, stderr: "" }), getHistory: async () => ({ ok: true, items: [], stderr: "" }) } };
  }, options);
  await page.goto("/");
}

const COPY = {
  en: { folded: "+5 more tasks", foldedFull: "+2 more tasks", summary: "2 queued · paused", fewer: "Show fewer", one: "1 queued · paused" },
  ko: { folded: "작업 5개 더 보기", foldedFull: "작업 2개 더 보기", summary: "예약 2건 · 일시정지", fewer: "간략히 표시", one: "예약 1건 · 일시정지" },
} as const;

for (const options of [
  { language: "en", themeMode: "light" },
  { language: "en", themeMode: "dark" },
  { language: "ko", themeMode: "light" },
  { language: "ko", themeMode: "dark" },
] as const) {
  test(`a folded read task says its paused queued messages on the workspace (${options.language} ${options.themeMode})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedApp(page, options);
    const copy = COPY[options.language];
    const tree = page.getByTestId("workspace-progress-tasks");
    await expect(tree).toHaveCount(1);
    // Nothing is running or unread, so no task row shows; the
    // disclosure alone says what waits.
    await expect(tree.locator("[data-workspace-progress-task]")).toHaveCount(0);
    const disclosure = tree.locator('[data-workspace-progress-disclosure="true"]');
    await expect(disclosure).toHaveText(new RegExp(`${escape(copy.folded)}\\s*${escape(copy.summary)}`));
    await expect(disclosure.locator("[data-workspace-progress-hidden-queued]")).toHaveText(copy.summary);
    await page.evaluate(async () => { await document.fonts.ready; });
    if (SHOTS) await tree.screenshot({ path: `${SHOTS}/sidebar-queued-folded-${options.language}-${options.themeMode}.png` });

    await disclosure.click();
    await expect(tree.locator("[data-workspace-progress-task]")).toHaveCount(5);
    const row = tree.locator('[data-workspace-progress-task="queued-4"]');
    await expect(row.locator("[data-workspace-progress-queued]")).toHaveText(copy.summary);
    await expect(row).toHaveAttribute("aria-label", new RegExp(`${escape(copy.summary)}$`));
    // Only the task that holds messages carries a count.
    await expect(tree.locator("[data-workspace-progress-queued]")).toHaveCount(1);
    await expect(disclosure).toHaveText(copy.fewer);
    if (SHOTS) await tree.screenshot({ path: `${SHOTS}/sidebar-queued-expanded-${options.language}-${options.themeMode}.png` });

    // One item leaves the queue: the count follows, then the line goes away.
    await page.evaluate(async () => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      const state = useAppStore.getState();
      const draft = state.promptDraftByTask["queued-4"]!;
      useAppStore.setState({ promptDraftByTask: { ...state.promptDraftByTask, "queued-4": { ...draft, queuedTurns: draft.queuedTurns!.slice(1) } } });
    });
    await expect(row.locator("[data-workspace-progress-queued]")).toHaveText(copy.one);
    await page.evaluate(async () => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      const state = useAppStore.getState();
      useAppStore.setState({ promptDraftByTask: { ...state.promptDraftByTask, "queued-4": { ...state.promptDraftByTask["queued-4"]!, queuedTurns: [] } } });
    });
    await expect(tree.locator("[data-workspace-progress-queued]")).toHaveCount(0);
  });
}

test("the summary still shows when the visible task rows are already full", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedApp(page, { language: "en", themeMode: "light", unread: 3 });
  const tree = page.getByTestId("workspace-progress-tasks");
  await expect(tree.locator("[data-workspace-progress-task]")).toHaveCount(3);
  await expect(tree.locator('[data-workspace-progress-task="queued-4"]')).toHaveCount(0);
  const disclosure = tree.locator('[data-workspace-progress-disclosure="true"]');
  await expect(disclosure).toHaveText(new RegExp(`${escape(COPY.en.foldedFull)}\\s*${escape(COPY.en.summary)}`));
  if (SHOTS) await tree.screenshot({ path: `${SHOTS}/sidebar-queued-full-en-light.png` });
});

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
