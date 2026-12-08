import { expect, test, type Page } from "@playwright/test";

test("the top bar shows and addresses a PR whose head differs from the workspace branch", async ({ page }) => {
  const prUrl = "https://github.com/example/repo/pull/42";
  await page.addInitScript((url) => {
    const w = window as unknown as Record<string, unknown>;
    const readyRequests: Array<{ prUrl?: string }> = [];
    const stackRequests: Array<{ prUrl?: string }> = [];
    w.__prHarness = readyRequests;
    w.__stackRequests = stackRequests;
    w.api = {
      provider: {}, terminal: {}, scripts: {}, shell: {},
      sourceControl: {
        getPrStack: async (args: { prUrl?: string }) => {
          stackRequests.push(args);
          return { ok: true, stack: null, code: null };
        },
        getPrStatus: async () => ({
          ok: true,
          stderr: "",
          pr: {
            number: 42, title: "Track the remote branch", state: "OPEN", isDraft: readyRequests.length === 0,
            url, reviewDecision: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN",
            checksRollup: "SUCCESS", mergedAt: null, baseRefName: "main", headRefName: "fix/remote-name",
          },
        }),
        setPrReady: async (args: { prUrl?: string }) => {
          readyRequests.push(args);
          return { ok: true };
        },
      },
    };
  }, prUrl);
  await page.goto("/?stavePreview=create-pr&lang=en&theme=light");
  const preview = page.getByTestId("create-pr-preview");
  const status = preview.getByRole("button", { name: "Open PR status menu" });
  await expect(status).toContainText("Draft");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stackRequests: Array<{ prUrl?: string }> }).__stackRequests)).toContainEqual(expect.objectContaining({ prUrl }));
  await expect(preview.getByRole("button", { name: "Create PR" })).toHaveCount(0);
  await status.click();
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("fix/remote-name → main");
  await menu.getByRole("menuitem", { name: "Mark Ready" }).click();
  await expect(status).toContainText("Ready to merge");
  const requests = await page.evaluate(() => (window as unknown as { __prHarness: Array<{ prUrl?: string }> }).__prHarness);
  expect(requests).toEqual([expect.objectContaining({ prUrl })]);
});

interface PrHarnessOptions {
  holdDraft?: boolean;
  holdPush?: boolean;
  holdPreflight?: boolean;
  failAutoMerge?: "rejected" | "unsupported";
  hookFailure?: "blocking" | "warning";
  failCommitOnce?: boolean;
  lintChangesFiles?: boolean;
  failPushOnce?: boolean;
  autoMergeAllowed?: boolean;
}

interface PrHarnessState {
  calls: string[];
  createArgs: Array<{ draft?: boolean; autoMerge?: boolean }>;
  releaseDraft: () => void;
  releasePush: () => void;
  branch: string;
  headOid: string;
  filesDigest: string;
  releasePreflight: () => void;
  hookFailure: PrHarnessOptions["hookFailure"];
}

async function installPrHarness(page: Page, options: PrHarnessOptions = {}) {
  await page.addInitScript((initial: PrHarnessOptions) => {
    const cwd = "/tmp/stave-project/.stave/workspaces/feature-pr";
    const commandOk = { ok: true, code: 0, stdout: "", stderr: "" };
    let draftReleased = !initial.holdDraft;
    let releaseDraftPromise: (() => void) | null = null;
    const draftGate = new Promise<void>((resolve) => {
      releaseDraftPromise = resolve;
    });
    let releasePush!: () => void;
    const pushGate = new Promise<void>((resolve) => { releasePush = resolve; });
    if (!initial.holdPush) releasePush();
    let releasePreflight!: () => void;
    const preflightGate = new Promise<void>((resolve) => { releasePreflight = resolve; });
    if (!initial.holdPreflight) releasePreflight();
    let pushFailed = false;
    let commitFailed = false;
    let statusItems = [
      initial.failCommitOnce
        ? { path: "src/a.ts", oldPath: "src/old.ts", code: "R", indexStatus: "R" }
        : { path: "src/a.ts", code: "M" },
      { path: "src/b.ts", code: "M", indexStatus: "M" },
    ];

    const harness: PrHarnessState = {
      calls: [],
      createArgs: [],
      branch: "feature-pr",
      headOid: "a".repeat(40),
      filesDigest: "c".repeat(64),
      releasePreflight,
      releasePush,
      hookFailure: initial.hookFailure,
      releaseDraft: () => {
        draftReleased = true;
        releaseDraftPromise?.();
      },
    };
    (window as unknown as { __prHarness: PrHarnessState }).__prHarness =
      harness;

    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: {
        streamTurn: async () => [],
        reviewDiff: async () => {
          harness.calls.push("review");
          return {
            ok: true,
            findings: [
              {
                kind: "bug",
                severity: "high",
                file: "src/a.ts",
                line: 1,
                message: "Review this branch condition.",
              },
            ],
          };
        },
      },
      sourceControl: {
        getPrStatus: async () => ({ ok: true, pr: null, stderr: "" }),
        getStatus: async ({ cwd: requestCwd }: { cwd?: string }) => {
          harness.calls.push(`status:${requestCwd}`);
          if (!draftReleased) await draftGate;
          return {
            ok: true,
            branch: harness.branch,
            source: { headOid: harness.headOid, filesDigest: harness.filesDigest },
            items: [...statusItems],
            hasConflicts: false,
            stderr: "",
          };
        },
        getHistory: async () => ({ ok: true, items: [], stderr: "" }),
        listBranches: async () => ({
          ok: true,
          current: "feature-pr",
          branches: ["main", "feature-pr"],
          remoteBranches: ["origin/main", "origin/feature-pr"],
          worktreePathByBranch: {},
          stderr: "",
        }),
        getRepoMergeSettings: async () => ({
          ok: true,
          squashMergeAllowed: true,
          mergeCommitAllowed: true,
          rebaseMergeAllowed: true,
          autoMergeAllowed: initial.autoMergeAllowed === true,
          stderr: "",
        }),
        stageFiles: async ({
          paths,
          cwd: requestCwd,
        }: {
          paths: string[];
          cwd?: string;
        }) => {
          harness.calls.push(`stage:${requestCwd}:${paths.join(",")}`);
          return commandOk;
        },
        commit: async ({ paths, cwd: requestCwd }: { paths?: string[]; cwd?: string }) => {
          harness.calls.push(`commit:${requestCwd}:${paths?.join(",")}`);
          if (initial.failCommitOnce && !commitFailed) {
            commitFailed = true;
            return { ok: false, code: 1, stdout: "", stderr: "pre-commit hook failed" };
          }
          statusItems = statusItems.filter((item) => !paths?.includes(item.path));
          harness.headOid = "b".repeat(40);
          return { ...commandOk, commitOid: harness.headOid };
        },
        tryAutoFixLint: async ({ paths, cwd: requestCwd }: { paths: string[]; cwd?: string }) => {
          harness.calls.push(`fix:${requestCwd}:${paths.join(",")}`);
          if (initial.lintChangesFiles) harness.filesDigest = "d".repeat(64);
          return { ok: true, fixAttempted: true, stderr: "" };
        },
        createPR: async ({ cwd: requestCwd, draft, autoMerge }: { cwd?: string; draft?: boolean; autoMerge?: boolean }) => {
          harness.calls.push(`create:${requestCwd}`);
          harness.createArgs.push({ draft, autoMerge });
          return {
            ok: true,
            prUrl: "https://github.example.invalid/example/stave/pull/1",
            autoMergeEnabled: autoMerge && !initial.failAutoMerge,
            autoMergeUnsupported: initial.failAutoMerge === "unsupported",
            stderr: initial.failAutoMerge === "rejected" ? "Auto-merge policy rejected the request." : "",
          };
        },
      },
      terminal: {
        runCommand: async ({
          command, commandArgs,
          cwd: requestCwd,
        }: {
          command: string;
          commandArgs?: string[];
          cwd?: string;
        }) => {
          if (commandArgs?.[0] === "branch") return commandOk;
          harness.calls.push(`push:${requestCwd}:${[command, ...(commandArgs ?? [])].join(" ")}`);
          await pushGate;
          if (initial.failPushOnce && !pushFailed) {
            pushFailed = true;
            return { ok: false, code: 1, stdout: "", stderr: "Push failed." };
          }
          return commandOk;
        },
      },
      scripts: {
        runHook: async ({ trigger }: { trigger: string }) => {
          harness.calls.push(`hook:${trigger}`);
          if (trigger === "pr.beforeOpen") await preflightGate;
          const failure =
            trigger === "pr.beforeOpen" && harness.hookFailure
              ? [
                  {
                    scriptId: "verify",
                    message: "Verification failed.",
                    blocking: harness.hookFailure === "blocking",
                  },
                ]
              : [];
          return {
            ok: failure.length === 0,
            summary: {
              trigger,
              totalEntries: failure.length,
              executedEntries: failure.length,
              failures: failure,
            },
          };
        },
      },
      shell: {
        openExternal: async () => ({ ok: true }),
      },
    };
  }, options);
}

function getCalls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __prHarness: PrHarnessState }).__prHarness.calls,
  );
}

function trackBrowserErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !message.text().startsWith("Failed to load resource:")
    ) {
      errors.push(message.text());
    }
  });
  return errors;
}

test("create dialog keeps its header and actions visible while its body scrolls", async ({
  page,
}) => {
  const browserErrors = trackBrowserErrors(page);
  const surfaceColors: string[] = [];

  for (const { width, height, theme } of [
    { width: 1280, height: 720, theme: "dark" },
    { width: 980, height: 560, theme: "light" },
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(`/?stavePreview=create-pr&theme=${theme}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "Create PR" }).click();
    const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
    await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();

    const popup = await dialog.boundingBox();
    const heading = await dialog
      .getByRole("heading", { name: "Create Pull Request" })
      .boundingBox();
    const submit = dialog.getByRole("button", { name: "Create PR" });
    const submitBox = await submit.boundingBox();
    expect(popup).not.toBeNull();
    expect(heading).not.toBeNull();
    expect(submitBox).not.toBeNull();
    expect(popup!.y).toBeGreaterThanOrEqual(15);
    expect(popup!.y + popup!.height).toBeLessThanOrEqual(height - 15);
    expect(heading!.y).toBeGreaterThanOrEqual(popup!.y);
    expect(submitBox!.y + submitBox!.height).toBeLessThanOrEqual(
      popup!.y + popup!.height,
    );
    await submit.click({ trial: true });

    const formBody = dialog.locator("form > div").first();
    const bodyMetrics = await formBody.evaluate((element) => ({
      overflowY: getComputedStyle(element).overflowY,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    expect(bodyMetrics.overflowY).toBe("auto");
    expect(bodyMetrics.scrollHeight).toBeGreaterThan(bodyMetrics.clientHeight);
    await formBody.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(
      dialog.getByRole("textbox", { name: "Commit message" }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Create Pull Request" }),
    ).toBeVisible();
    surfaceColors.push(
      await dialog.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    );
  }

  expect(surfaceColors[0]).not.toBe(surfaceColors[1]);
  expect(browserErrors).toEqual([]);
});

test("cancelling loading discards stale draft work and selected files persist through edits", async ({
  page,
}) => {
  const browserErrors = trackBrowserErrors(page);
  await installPrHarness(page, { holdDraft: true });
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto("/?stavePreview=create-pr", {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: "Create PR" }).click();

  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await expect(dialog.getByText("Preparing a PR draft")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() =>
    (
      window as unknown as { __prHarness: PrHarnessState }
    ).__prHarness.releaseDraft(),
  );
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Create PR" }).click();

  const fileA = dialog.getByRole("checkbox", {
    name: "Include src/a.ts in the automatic commit",
  });
  const fileB = dialog.getByRole("checkbox", {
    name: "Include src/b.ts in the automatic commit",
  });
  await expect(fileA).toBeChecked();
  await fileB.uncheck();
  await dialog
    .getByRole("textbox", { name: "Title" })
    .fill("fix(pr): retain file scope");
  await expect(fileB).not.toBeChecked();
  await expect(fileA).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect((await getCalls(page)).some((call) => call.startsWith("stage:"))).toBe(
    false,
  );
  expect(browserErrors).toEqual([]);
});

test("review decisions and blocking verification stop before commit", async ({
  page,
}) => {
  const browserErrors = trackBrowserErrors(page);
  await installPrHarness(page, { hookFailure: "blocking" });
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto("/?stavePreview=create-pr&review=1", {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: "Create PR" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();
  await dialog.getByRole("button", { name: "Create PR" }).click();
  await expect(dialog.getByText("Review this branch condition.")).toBeVisible();
  await dialog.getByRole("button", { name: "Stop and fix" }).click();
  await expect(dialog.getByText("PR creation paused")).toBeVisible();
  await dialog.getByRole("button", { name: "Create PR" }).click();
  await dialog.getByRole("button", { name: "Proceed anyway" }).click();
  await expect(
    dialog
      .getByRole("status")
      .getByText("Blocking pr.beforeOpen checks failed.", {
        exact: false,
      }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Proceed anyway" }),
  ).toHaveCount(0);
  expect(
    (await getCalls(page)).filter((call) =>
      /^(stage|commit|push|create):/.test(call),
    ),
  ).toEqual([]);
  await dialog.getByRole("button", { name: "Stop and fix" }).click();
  await expect(dialog.getByText("PR creation paused")).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("a no-change lint fix and a push retry both preserve the selected rename", async ({
  page,
}) => {
  const browserErrors = trackBrowserErrors(page);
  await installPrHarness(page, {
    hookFailure: "warning",
    failCommitOnce: true,
    failPushOnce: true,
  });
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto("/?stavePreview=create-pr", {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: "Create PR" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();
  await dialog.getByRole("checkbox", { name: "Include src/b.ts in the automatic commit" }).uncheck();
  await dialog.getByRole("button", { name: "Create PR" }).click();
  await expect(
    dialog.getByText("Verification reported warnings", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Proceed anyway" }).click();
  await expect(dialog.getByText("Push failed.")).toBeVisible();
  expect(
    (await getCalls(page)).some((call) => call.startsWith("create:")),
  ).toBe(false);
  await page.evaluate(() => {
    (
      window as unknown as { __prHarness: PrHarnessState }
    ).__prHarness.hookFailure = undefined;
  });
  await dialog.getByRole("button", { name: "Create PR" }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(() => getCalls(page)).toContain("create:/tmp/stave-project/.stave/workspaces/feature-pr");
  const calls = await getCalls(page);
  const operations = calls.filter((call) =>
    /^(stage|commit|fix|push|create):/.test(call),
  );
  expect(operations).toEqual([
    "commit:/tmp/stave-project/.stave/workspaces/feature-pr:src/a.ts,src/old.ts",
    "fix:/tmp/stave-project/.stave/workspaces/feature-pr:src/a.ts",
    "commit:/tmp/stave-project/.stave/workspaces/feature-pr:src/a.ts,src/old.ts",
    `push:/tmp/stave-project/.stave/workspaces/feature-pr:git push origin ${"b".repeat(40)}:refs/heads/feature-pr`,
    `push:/tmp/stave-project/.stave/workspaces/feature-pr:git push origin ${"b".repeat(40)}:refs/heads/feature-pr`,
    "create:/tmp/stave-project/.stave/workspaces/feature-pr",
  ]);
  expect(browserErrors).toEqual([]);
});

test("PR creation asks to reconfirm actual lint changes and keeps the draft and file selection", async ({ page }) => {
  await installPrHarness(page, { failCommitOnce: true, lintChangesFiles: true });
  await page.goto("/?stavePreview=create-pr&lang=en");
  const createButton = page.getByRole("button", { name: "Create PR", exact: true });
  await createButton.click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  const title = dialog.getByRole("textbox", { name: "Title" });
  await title.fill("fix(pr): keep my draft");
  await dialog.getByRole("checkbox", { name: "Include src/b.ts in the automatic commit" }).uncheck();
  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();

  await expect(dialog).toContainText("The selected files changed during automatic lint fixes.");
  await expect(title).toHaveValue("fix(pr): keep my draft");
  await expect(dialog.getByRole("checkbox", { name: "Include src/b.ts in the automatic commit" })).not.toBeChecked();
  const beforeConsent = (await getCalls(page)).filter((call) => /^(commit|fix|push|create):/.test(call));
  expect(beforeConsent.map((call) => call.split(":")[0])).toEqual(["commit", "fix"]);

  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();
  await expect.poll(() => getCalls(page)).toContain("create:/tmp/stave-project/.stave/workspaces/feature-pr");
  const commits = (await getCalls(page)).filter((call) => call.startsWith("commit:"));
  expect(commits).toEqual([
    "commit:/tmp/stave-project/.stave/workspaces/feature-pr:src/a.ts,src/old.ts",
    "commit:/tmp/stave-project/.stave/workspaces/feature-pr:src/a.ts,src/old.ts",
  ]);
});

for (const lang of ["en", "ko"] as const) {
  test(`a draft PR is never queued for auto-merge, and the repository default opens the dialog as a draft (${lang})`, async ({ page }) => {
    const ko = lang === "ko";
    const browserErrors = trackBrowserErrors(page);
    await installPrHarness(page, { autoMergeAllowed: true });
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(`/?stavePreview=create-pr&lang=${lang}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("create-pr-preview")).toBeVisible();
    await page.evaluate(async (language) => {
      const { i18n } = await import("/src/i18n/index.ts");
      await i18n.changeLanguage(language);
      const { useAppStore } = await import("/src/store/app.store.ts");
      useAppStore.getState().updateSettings({ patch: { createPrAutoMergeEnabled: true } });
    }, lang);
    const open = () => page.getByRole("button", { name: ko ? "PR 생성" : "Create PR" }).first().click();
    await open();
    const dialog = page.getByRole("dialog", { name: ko ? "풀 리퀘스트 생성" : "Create Pull Request", exact: true });
    const draft = dialog.getByRole("switch", { name: ko ? "초안" : "Draft", exact: true });
    const autoMerge = dialog.getByRole("switch", { name: ko ? "자동 병합" : "Auto-merge", exact: true });
    await expect(dialog.getByRole("textbox").first()).toBeVisible();
    // The global default is ready: Draft off, auto-merge as configured.
    await expect(draft).not.toBeChecked();
    await expect(autoMerge).toBeChecked();
    await draft.click();
    await expect(draft).toBeChecked();
    await expect(autoMerge).not.toBeChecked();
    await expect(autoMerge).toBeDisabled();
    await expect(dialog.getByText(ko ? "초안은 자동으로 병합되지 않습니다." : "A draft is not merged automatically.", { exact: false })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await dialog.screenshot({ path: `test-results/create-pr-draft-${lang}.png` });
    await dialog.getByRole("button", { name: ko ? "PR 생성" : "Create PR", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __prHarness: PrHarnessState }).__prHarness.createArgs)).toEqual([{ draft: true, autoMerge: false }]);

    // A repository that opens drafts by default starts the next dialog as a draft.
    await page.evaluate(async () => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      const state = useAppStore.getState();
      useAppStore.setState({ recentRepositories: [{
        repositoryPath: state.repositoryPath, repositoryName: "stave-project", lastOpenedAt: "2026-09-24T00:00:00.000Z",
        defaultBranch: "main", workspaces: state.workspaces, activeWorkspaceId: state.activeWorkspaceId,
        workspaceBranchById: state.workspaceBranchById, workspacePathById: state.workspacePathById,
        workspaceDefaultById: state.workspaceDefaultById, settingsOverrides: { createPrDraftDefault: true },
      }] });
    });
    await open();
    await expect(draft).toBeChecked();
    await expect(autoMerge).toBeDisabled();
    expect(browserErrors).toEqual([]);
  });
}

test("create PR keeps running against the confirmed worktree after switching workspaces", async ({ page }) => {
  await installPrHarness(page, { holdPush: true });
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto("/?stavePreview=create-pr&lang=en");
  await page.getByRole("button", { name: "Create PR", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("fix(pr): submit in background");
  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".atelier-toast-stack", { hasText: "Pushing branch" })).toBeVisible();
  expect((await getCalls(page)).some((call) => call.startsWith("create:"))).toBe(false);

  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState({ activeWorkspaceId: "other-workspace" });
    (window as unknown as { __prHarness: PrHarnessState }).__prHarness.releasePush();
  });

  await expect(page.locator(".atelier-toast-stack", { hasText: "PR created" })).toBeVisible();
  await expect.poll(() => getCalls(page)).toContain("create:/tmp/stave-project/.stave/workspaces/feature-pr");
  await expect(dialog).toBeHidden();
});

test("same-branch edits during preflight stop before the automatic commit", async ({ page }) => {
  await installPrHarness(page, { holdPreflight: true });
  await page.goto("/?stavePreview=create-pr&lang=en");
  await page.getByRole("button", { name: "Create PR", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("fix(pr): preflight approval");
  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();
  await expect.poll(() => getCalls(page)).toContain("hook:pr.beforeOpen");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => {
    const harness = (window as unknown as { __prHarness: PrHarnessState }).__prHarness;
    harness.filesDigest = "d".repeat(64);
    harness.releasePreflight();
  });
  await expect(dialog).toContainText("The PR source changed during publishing");
  await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue("fix(pr): preflight approval");
  expect((await getCalls(page)).filter((call) => /^(commit|push|create):/.test(call))).toEqual([]);
});

test("a newer local commit cannot change the pinned push or create a PR without confirmation", async ({ page }) => {
  await installPrHarness(page, { holdPush: true });
  await page.goto("/?stavePreview=create-pr&lang=en");
  await page.getByRole("button", { name: "Create PR", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();
  await expect.poll(() => getCalls(page)).toContain(
    `push:/tmp/stave-project/.stave/workspaces/feature-pr:git push origin ${"b".repeat(40)}:refs/heads/feature-pr`,
  );
  await page.evaluate(() => {
    const harness = (window as unknown as { __prHarness: PrHarnessState }).__prHarness;
    harness.headOid = "e".repeat(40);
    harness.releasePush();
  });
  await expect(dialog).toContainText("The PR source changed during publishing");
  expect((await getCalls(page)).filter((call) => call.startsWith("create:"))).toEqual([]);
});

test("a failed background push restores the draft from Details after the top bar remounts", async ({ page }) => {
  await installPrHarness(page, { holdPush: true, failPushOnce: true });
  await page.goto("/?stavePreview=create-pr&lang=en");
  await page.getByRole("button", { name: "Create PR", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("fix(pr): keep this draft");
  await dialog.getByRole("checkbox", { name: "Include src/b.ts in the automatic commit" }).uncheck();
  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();
  await expect.poll(() => getCalls(page)).toContainEqual(expect.stringMatching(/^push:/));
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState({ activeWorkspaceId: "other-workspace" });
    (window as unknown as { __prHarness: PrHarnessState }).__prHarness.releasePush();
  });
  const details = page.locator(".atelier-toast-stack", { hasText: "Push failed" }).locator("button", { hasText: /^Details$/ });
  await details.click();
  await expect(details).toBeVisible();
  await expect(dialog).toBeHidden();

  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState({ activeWorkspaceId: "preview-pr" });
  });
  await expect(page.getByTestId("create-pr-preview").getByRole("button", { name: "Create PR", exact: true })).toBeVisible();
  await details.click();
  await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue("fix(pr): keep this draft");
  await expect(dialog).toContainText("Push failed.");
  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();
  await expect.poll(async () => (await getCalls(page)).filter((call) => call.startsWith("create:"))).toHaveLength(1);
  expect((await getCalls(page)).filter((call) => call.startsWith("commit:"))).toHaveLength(1);
});

for (const [failure, message] of [
  ["rejected", "Auto-merge policy rejected the request."],
  ["unsupported", "Auto-merge is unavailable for this repository, so the PR remains ready for review."],
] as const) {
  test(`a created PR keeps its URL in a persistent warning when auto-merge is ${failure}`, async ({ page }) => {
    await installPrHarness(page, { autoMergeAllowed: true, failAutoMerge: failure });
    await page.clock.install();
    await page.goto("/?stavePreview=create-pr&lang=en");
    await page.getByRole("button", { name: "Create PR", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
    const draft = dialog.getByRole("switch", { name: "Draft", exact: true });
    if (await draft.getAttribute("aria-checked") === "true") await draft.click();
    const autoMerge = dialog.getByRole("switch", { name: "Auto-merge", exact: true });
    if (await autoMerge.getAttribute("aria-checked") !== "true") await autoMerge.click();
    await dialog.getByRole("button", { name: "Create PR", exact: true }).click();

    const warning = page.locator(".atelier-toast-stack", { hasText: message });
    await expect(warning).toContainText("https://github.example.invalid/example/stave/pull/1");
    await page.mouse.move(0, 0);
    await page.clock.fastForward(6000);
    await expect(warning.getByRole("button", { name: "Open", exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
  });
}

test("a previous review decision does not approve newly edited files", async ({ page }) => {
  await installPrHarness(page);
  await page.goto("/?stavePreview=create-pr&lang=en&review=1");
  await page.getByRole("button", { name: "Create PR", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pull Request" });
  await dialog.getByRole("button", { name: "Create PR", exact: true }).click();
  await expect(dialog).toContainText("Review this branch condition.");
  await page.evaluate(() => {
    (window as unknown as { __prHarness: PrHarnessState }).__prHarness.filesDigest = "d".repeat(64);
  });
  await dialog.getByRole("button", { name: "Proceed anyway" }).click();
  await expect(dialog).toContainText("The PR source changed during publishing");
  await expect(dialog.getByRole("button", { name: "Proceed anyway" })).toHaveCount(0);
  expect((await getCalls(page)).filter((call) => /^(commit|push|create):/.test(call))).toEqual([]);
});
