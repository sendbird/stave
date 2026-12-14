import { expect, test, type Page } from "@playwright/test";

const prUrl = "https://github.com/example/repo/pull/42";
const headOid = "88a73338498bed7d96bb21c7c7f6a3c3358d5f16";

interface ManageHarness {
  requests: Array<Record<string, unknown>>;
  cleanupTargets: unknown[];
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  autoMerge: boolean;
  title: string;
  body: string;
  reviewers: string[];
  /** Applied to the pull request right before the next `details` read, as if someone edited it on GitHub. */
  remoteEdit: { title?: string; body?: string } | null;
  /** The next write of this action fails with this message. */
  fail: { action: string; detail: string } | null;
  releaseWrite: () => void;
}

interface HarnessOptions {
  state?: ManageHarness["state"];
  isDraft?: boolean;
  autoMerge?: boolean;
  reviewers?: string[];
  holdWrite?: "close" | "merge" | "edit";
}

async function installHarness(page: Page, options: HarnessOptions = {}) {
  await page.addInitScript(({ url, oid, initial }) => {
    let releaseWrite!: () => void;
    const pendingWrite = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const harness: ManageHarness = {
      requests: [],
      releaseWrite,
      cleanupTargets: [],
      state: initial.state ?? "OPEN",
      isDraft: initial.isDraft ?? false,
      autoMerge: initial.autoMerge ?? false,
      title: "Track the remote branch",
      body: "Keeps the upstream name.",
      reviewers: initial.reviewers ?? ["hubot"],
      remoteEdit: null,
      fail: null,
    };
    const w = window as unknown as Record<string, unknown>;
    w.__prHarness = harness;
    window.addEventListener("stave:open-workspace-cleanup", (event) => {
      harness.cleanupTargets.push((event as CustomEvent).detail);
    });
    const details = () => ({
      number: 42,
      title: harness.title,
      body: harness.body,
      state: harness.state,
      isDraft: harness.isDraft,
      authorLogin: "octocat",
      autoMerge: harness.autoMerge ? { mergeMethod: "MERGE", enabledBy: "octocat" } : null,
      reviewRequests: harness.reviewers.map((handle) => ({ handle, kind: handle.includes("/") ? "team" : "user" })),
      latestReviews: [{ login: "monalisa", state: "CHANGES_REQUESTED" }],
      headRefOid: oid,
      baseRefName: "main",
    });
    w.api = {
      provider: {}, terminal: {}, scripts: {}, shell: {},
      sourceControl: {
        getPrStack: async () => ({ ok: true, stack: null, code: null }),
        getRepoMergeSettings: async () => ({
          ok: true, squashMergeAllowed: false, mergeCommitAllowed: true, rebaseMergeAllowed: true, autoMergeAllowed: true, stderr: "",
        }),
        getPrStatus: async () => ({
          ok: true,
          stderr: "",
          pr: {
            number: 42, title: harness.title, state: harness.state, isDraft: harness.isDraft, url,
            reviewDecision: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", checksRollup: "SUCCESS",
            mergedAt: harness.state === "MERGED" ? "2026-11-20T05:00:00Z" : null,
            baseRefName: "main", headRefName: "feature-pr", headRefOid: oid,
          },
        }),
        mergePr: async (args: Record<string, unknown>) => {
          harness.requests.push({ action: "merge", ...args });
          if (initial.holdWrite === "merge") await pendingWrite;
          if (harness.fail?.action === "merge") return { ok: false, stderr: harness.fail.detail };
          harness.state = "MERGED";
          return { ok: true };
        },
        prManage: async (args: Record<string, unknown>) => {
          harness.requests.push(args);
          const action = String(args.action);
          if (initial.holdWrite === action) await pendingWrite;
          if (harness.fail?.action === action) {
            const detail = harness.fail.detail;
            harness.fail = null;
            return { ok: false, reason: "failed", detail };
          }
          switch (action) {
            case "details":
              if (harness.remoteEdit) {
                Object.assign(harness, harness.remoteEdit);
                harness.remoteEdit = null;
              }
              return { ok: true, kind: "details", details: details() };
            case "reviewer-candidates": {
              const query = String(args.query ?? "").toLowerCase();
              const people = [
                { login: "monalisa", name: "Mona Lisa", suggested: true },
                { login: "alex-rivera", name: "Alex Rivera", suggested: false },
                { login: "hubot", name: "Hubot", suggested: false },
              ];
              return {
                ok: true,
                kind: "reviewer-candidates",
                candidates: people.filter((person) => `${person.login} ${person.name}`.toLowerCase().includes(query)),
              };
            }
            case "edit":
              if (typeof args.title === "string") harness.title = args.title;
              if (typeof args.body === "string") harness.body = args.body;
              break;
            case "reviewers":
              harness.reviewers = [
                ...harness.reviewers.filter((handle) => !(args.remove as string[]).includes(handle)),
                ...(args.add as string[]),
              ];
              break;
            case "draft": harness.isDraft = true; break;
            case "auto-merge": harness.autoMerge = args.enabled === true; break;
            case "close": harness.state = "CLOSED"; break;
            case "reopen": harness.state = "OPEN"; break;
          }
          return { ok: true, kind: "written" };
        },
      },
    };
  }, { url: prUrl, oid: headOid, initial: options });
}

const harness = (page: Page) => page.evaluate(() => (window as unknown as { __prHarness: ManageHarness }).__prHarness);
const writes = async (page: Page) =>
  (await harness(page)).requests.filter((request) => request.action !== "details" && request.action !== "reviewer-candidates");

async function openPreview(page: Page, query = "lang=en&theme=light") {
  await page.goto(`/?stavePreview=create-pr&${query}`);
  await page.evaluate(() => document.fonts.ready);
  return page.getByTestId("create-pr-preview").getByRole("button").first();
}

async function openMenu(page: Page, name = "Open PR status menu") {
  await page.getByTestId("create-pr-preview").getByRole("button", { name }).click();
  return page.getByRole("menu");
}

test("an open pull request offers edit, draft, auto-merge and close, and each write names the PR", async ({ page }) => {
  await installHarness(page, { autoMerge: true });
  const status = await openPreview(page);
  await expect(status).toContainText("Ready to merge");

  let menu = await openMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Edit details…" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Close pull request…" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Reopen pull request" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Archive workspace…" })).toHaveCount(0);
  // The label comes from the pull request itself: auto-merge is queued, so the menu offers turning it off.
  await menu.getByRole("menuitem", { name: "Turn off auto-merge" }).click();
  await expect.poll(() => writes(page)).toEqual([expect.objectContaining({ action: "auto-merge", enabled: false, prUrl })]);

  menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Turn on auto-merge" }).click();
  // Squash is not allowed in this repository, so the first allowed method is used, pinned to the head the menu read.
  await expect.poll(async () => (await writes(page))[1]).toEqual(
    expect.objectContaining({ action: "auto-merge", enabled: true, method: "merge", expectedHeadOid: headOid, prUrl }),
  );

  menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Convert to draft" }).click();
  await expect.poll(async () => (await writes(page))[2]).toEqual(expect.objectContaining({ action: "draft", prUrl }));
  await expect(status).toContainText("Draft");

  menu = await openMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Edit details…" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Convert to draft" })).toHaveCount(0);
  for (const request of (await harness(page)).requests) {
    expect(request.prUrl).toBe(prUrl);
    expect(JSON.stringify(request)).not.toContain("delete");
  }
});

test("closing asks first, keeps the branch, and a closed pull request can be reopened", async ({ page }) => {
  await installHarness(page);
  const status = await openPreview(page);
  await expect(status).toContainText("Ready to merge");

  let menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Close pull request…" }).click();
  const dialog = page.getByRole("dialog", { name: "Close pull request #42?" });
  await expect(dialog).toContainText("The branch is kept");
  await expect(dialog).toContainText("Stave stops watching this pull request");
  expect(await writes(page)).toEqual([]);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await writes(page)).toEqual([]);

  menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Close pull request…" }).click();
  await page.locator("[data-pr-close-dialog]").getByRole("button", { name: "Close pull request" }).click();
  await expect(page.locator("[data-pr-close-dialog]")).toHaveCount(0);
  await expect(status).toContainText("Closed");
  expect(await writes(page)).toEqual([expect.objectContaining({ action: "close", prUrl })]);

  menu = await openMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Edit details…" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Close pull request…" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Reopen pull request" }).click();
  await expect(status).toContainText("Ready to merge");
  expect((await writes(page))[1]).toEqual(expect.objectContaining({ action: "reopen", prUrl }));
});

test("a merged pull request offers archiving its workspace in the cleanup center", async ({ page }) => {
  await installHarness(page, { state: "MERGED" });
  const status = await openPreview(page);
  await expect(status).toContainText("Merged");

  const menu = await openMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Edit details…" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Close pull request…" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Archive workspace…" }).click();
  expect((await harness(page)).cleanupTargets).toEqual([{ workspaceId: "preview-pr" }]);
  // Nothing was read from or written to GitHub for a merged pull request.
  expect((await harness(page)).requests).toEqual([]);
});

for (const pointer of ["fine", "coarse"] as const) {
  test.describe(`Top bar with a ${pointer} pointer`, () => {
    test.use({ hasTouch: pointer === "coarse" });

    for (const { lang, theme, density, statusMenu, merged, graph, pathActions, fileSearch, views, app, closeWindow } of [
      {
        lang: "en", theme: "light", density: "regular",
        statusMenu: "Open PR status menu", merged: "Merged", graph: "Commit graph",
        pathActions: "Open workspace path actions", fileSearch: "Go to file", views: "Views", app: "App",
        closeWindow: "Close window",
      },
      {
        lang: "ko", theme: "dark", density: "compact",
        statusMenu: "PR 상태 메뉴 열기", merged: "병합됨", graph: "커밋 그래프",
        pathActions: "워크스페이스 경로 동작 열기", fileSearch: "파일로 이동", views: "보기", app: "앱",
        closeWindow: "창 닫기",
      },
    ]) {
      test(`Merged shares its neighbors' frame (${lang}, ${theme}, ${density})`, async ({ page }) => {
        await installHarness(page, { state: "MERGED" });
        await page.setViewportSize({ width: 1440, height: 800 });
        await page.goto(`/?stavePreview=create-pr&topbar=1&lang=${lang}&theme=${theme}&density=${density}`);

        const topBar = page.getByTestId("top-bar");
        const status = topBar.getByRole("button", { name: statusMenu });
        const commitGraph = topBar.getByRole("button", { name: graph });
        const pathMenu = topBar.getByRole("button", { name: pathActions });
        await expect(status).toHaveText(merged);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate((value) => matchMedia(`(pointer: ${value})`).matches, pointer)).toBe(true);

        const controlSize = pointer === "coarse" ? 44 : density === "compact" ? 28 : 32;
        for (const width of [1440, 880]) {
          await page.setViewportSize({ width, height: 800 });
          const graphBox = (await commitGraph.boundingBox())!;
          const statusBox = (await status.boundingBox())!;
          expect.soft(statusBox.height).toBe(controlSize);
          expect.soft(graphBox.height).toBe(controlSize);
          // Half a CSS pixel allows centered rows on a fractional layout grid.
          expect.soft(Math.abs(statusBox.y - graphBox.y)).toBeLessThanOrEqual(0.5);
          expect.soft(statusBox.x).toBeGreaterThanOrEqual(graphBox.x + graphBox.width);
          await expect.soft(status).toHaveCSS("border-top-color", await commitGraph.evaluate(
            (button) => getComputedStyle(button).borderTopColor,
          ));
          await expect.soft(status).toHaveCSS("border-top-width", "1px");
          await expect.soft(status).not.toHaveCSS("background-color", await commitGraph.evaluate(
            (button) => getComputedStyle(button).backgroundColor,
          ));
          await expect.soft(pathMenu).toHaveCSS("width", `${controlSize}px`);
          await expect.soft(pathMenu).toHaveCSS("height", `${controlSize}px`);
          if (width === 880) {
            const search = topBar.getByRole("button", { name: fileSearch });
            await expect.soft(search).toHaveCSS("width", `${controlSize}px`);
            await expect.soft(search).toHaveCSS("height", `${controlSize}px`);
            expect.soft(graphBox.width).toBe(controlSize);
          }

          const searchControl = width === 880
            ? topBar.getByRole("button", { name: fileSearch })
            : topBar.locator('[data-slot="command-input-wrapper"]:visible');
          const searchBox = (await searchControl.boundingBox())!;
          const actionButtons = topBar.getByRole("group", { name: views, exact: true })
            .or(topBar.getByRole("group", { name: app, exact: true })).getByRole("button");
          expect(await actionButtons.count()).toBeGreaterThanOrEqual(5);
          expect.soft(searchBox.height).toBe(controlSize);
          expect.soft((await searchControl.locator("svg").first().boundingBox())!.width).toBe(16);
          const windowClose = (await topBar.getByRole("button", { name: closeWindow }).boundingBox())!;
          expect.soft(windowClose.height).toBe(controlSize);
          expect.soft(windowClose.x + windowClose.width).toBeLessThanOrEqual(width);
          for (const action of await actionButtons.all()) {
            const box = (await action.boundingBox())!;
            expect.soft(box.height).toBe(controlSize);
            expect.soft(Math.abs(box.y - searchBox.y)).toBeLessThanOrEqual(0.5);
            expect.soft(box.x).toBeGreaterThanOrEqual(searchBox.x + searchBox.width);
            expect.soft(box.x + box.width).toBeLessThanOrEqual(width);
            expect.soft((await action.locator("svg").first().boundingBox())!.width).toBe(16);
          }
        }
      });
    }
  });
}

test("editing sends only the changed fields and the reviewer changes", async ({ page }) => {
  await installHarness(page);
  await openPreview(page);
  const menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Edit details…" }).click();

  const dialog = page.getByRole("dialog", { name: "Edit pull request #42" });
  const title = dialog.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("Track the remote branch");
  await expect(dialog.getByRole("textbox", { name: "Description" })).toHaveValue("Keeps the upstream name.");
  await expect(dialog).toContainText("@hubot");
  await expect(dialog).toContainText("monalisa (requested changes)");

  // A suggestion, a search result and a typed login; then drop the existing request.
  await dialog.getByRole("button", { name: /@monalisa/ }).click();
  const search = dialog.getByRole("searchbox", { name: "Find a reviewer" });
  await search.fill("rive");
  await dialog.getByRole("button", { name: /@alex-rivera/ }).click();
  await search.fill("@acme/core");
  await search.press("Enter");
  await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove hubot" }).click();

  await title.fill("Track the upstream branch");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await writes(page)).toEqual([
    { action: "edit", prUrl, cwd: "/tmp/stave-project/.stave/workspaces/feature-pr", title: "Track the upstream branch" },
    {
      action: "reviewers", prUrl, cwd: "/tmp/stave-project/.stave/workspaces/feature-pr",
      add: ["monalisa", "alex-rivera", "acme/core"], remove: ["hubot"],
    },
  ]);
  // The status was read again after the save, so the menu shows the new title.
  await expect(await openMenu(page)).toContainText("#42 Track the upstream branch");
});

test("adding or removing a reviewer keeps the focus in the search box", async ({ page }) => {
  await installHarness(page);
  await openPreview(page);
  await (await openMenu(page)).getByRole("menuitem", { name: "Edit details…" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit pull request #42" });
  const search = dialog.getByRole("searchbox", { name: "Find a reviewer" });
  await expect(dialog).toContainText("@hubot");

  // The clicked button leaves the list; typing must still reach the search box.
  await dialog.getByRole("button", { name: /@monalisa/ }).click();
  await expect(search).toBeFocused();
  await dialog.getByRole("button", { name: "Remove hubot" }).click();
  await expect(search).toBeFocused();
  await page.keyboard.type("@acme/core");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Remove acme/core" })).toBeVisible();
});

test("a failed save keeps the input and shows the reason", async ({ page }) => {
  await installHarness(page);
  await openPreview(page);
  await (await openMenu(page)).getByRole("menuitem", { name: "Edit details…" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit pull request #42" });
  const body = dialog.getByRole("textbox", { name: "Description" });
  await body.fill("A better description.");
  await page.evaluate(() => {
    (window as unknown as { __prHarness: ManageHarness }).__prHarness.fail = { action: "edit", detail: "GraphQL: Resource not accessible" };
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("GraphQL: Resource not accessible");
  await expect(body).toHaveValue("A better description.");

  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await harness(page)).body).toBe("A better description.");
});

test("a pull request edited on GitHub meanwhile is not overwritten without a warning", async ({ page }) => {
  await installHarness(page);
  await openPreview(page);
  await (await openMenu(page)).getByRole("menuitem", { name: "Edit details…" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit pull request #42" });
  const title = dialog.getByRole("textbox", { name: "Title" });
  await title.fill("My title");
  await page.evaluate(() => {
    (window as unknown as { __prHarness: ManageHarness }).__prHarness.remoteEdit = { title: "Their title", body: "Their description." };
  });

  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toContainText("Someone edited this pull request on GitHub");
  await expect(dialog).toContainText("Title on GitHub now: Their title");
  await expect(title).toHaveValue("My title");
  // The description was not touched here, so it follows GitHub and will not be sent.
  await expect(dialog.getByRole("textbox", { name: "Description" })).toHaveValue("Their description.");
  expect(await writes(page)).toEqual([]);

  await dialog.getByRole("button", { name: "Save and overwrite" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await writes(page)).toEqual([expect.objectContaining({ action: "edit", title: "My title" })]);
  expect((await writes(page))[0]).not.toHaveProperty("body");
});

/** Opens a pull request in the review panel and answers its manage requests from memory. */
async function openReviewDetail(page: Page, query = "", reviewers: string[] = []) {
  await page.goto(`/?stavePreview=github-pr-activity${query}`);
  await page.getByRole("button", { name: /Keep the return path after sign-in/ }).click();
  await page.evaluate(() => document.fonts.ready);
  return page.evaluateHandle((handles) => {
    const seen: Array<Record<string, unknown>> = [];
    const api = (window as unknown as { api: { sourceControl: Record<string, unknown> } }).api;
    let state = "OPEN";
    api.sourceControl.prManage = async (args: Record<string, unknown>) => {
      seen.push(args);
      if (args.action === "close") state = "CLOSED";
      if (args.action === "reviewer-candidates") {
        return { ok: true, kind: "reviewer-candidates", candidates: [{ login: "monalisa", name: "Mona Lisa", suggested: true }] };
      }
      if (args.action !== "details") return { ok: true, kind: "written" };
      return {
        ok: true,
        kind: "details",
        details: {
          number: 42, title: "Keep the return path after sign-in", body: "", state, isDraft: false, authorLogin: "alex",
          autoMerge: null, reviewRequests: handles.map((handle) => ({ handle, kind: handle.includes("/") ? "team" : "user" })),
          latestReviews: [{ login: "sam", state: "CHANGES_REQUESTED" }],
          headRefOid: "89abcdef0123456789abcdef0123456789abcdef", baseRefName: "main",
        },
      };
    };
    return seen;
  }, reviewers);
}

for (const { lang, theme, density, more, edit, titleLabel } of [
  { lang: "en", theme: "light", density: "regular", more: "More actions", edit: "Edit details…", titleLabel: "Title" },
  { lang: "ko", theme: "dark", density: "compact", more: "추가 작업", edit: "세부 정보 편집…", titleLabel: "제목" },
]) {
  for (const width of [360, 1100]) {
    test(`the edit dialog keeps long reviewers inside it at ${width}px (${lang}, ${theme}, ${density})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openReviewDetail(page, `&lang=${lang}&theme=${theme}&density=${density}${width > 900 ? "&wide" : ""}`, [
        "hubot",
        "an-organization-with-a-long-name/a-team-with-an-even-longer-slug-for-reviews",
      ]);
      await page.getByRole("button", { name: more }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: edit }).click();
      const dialog = page.locator("[data-pr-edit-dialog]");
      await expect(dialog.getByRole("textbox", { name: titleLabel })).toBeVisible();
      await expect(dialog.locator("[data-pr-reviewer-candidate]")).toHaveCount(1);
      // Measure the settled dialog, not a frame of its opening transition.
      await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));

      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
      const chips = await dialog.locator("[data-pr-reviewer]").all();
      expect(chips).toHaveLength(2);
      for (const chip of chips) {
        const chipBox = (await chip.boundingBox())!;
        expect(chipBox.x).toBeGreaterThanOrEqual(box.x - 0.5);
        expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      }
      // Nothing inside the dialog forces a horizontal scroll.
      expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `test-results/pr-edit-dialog-${lang}-${theme}-${width}.png` });
    });
  }
}

test("the review detail header manages a pull request named by URL", async ({ page }) => {
  const requests = await openReviewDetail(page);

  await page.getByRole("button", { name: "More actions" }).click();
  let menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Edit details…" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Turn on auto-merge" })).toBeVisible();
  // This pull request has no workspace here, so there is nothing to archive.
  await expect(menu.getByRole("menuitem", { name: "Archive workspace…" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Close pull request…" }).click();
  await page.locator("[data-pr-close-dialog]").getByRole("button", { name: "Close pull request" }).click();
  await expect(page.locator("[data-pr-close-dialog]")).toHaveCount(0);

  await page.getByRole("button", { name: "More actions" }).click();
  menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Reopen pull request" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Close pull request…" })).toHaveCount(0);
  const seen = await requests.jsonValue();
  expect(seen.filter((request) => request.action === "close")).toEqual([
    { action: "close", prUrl: "https://github.com/example/widgets/pull/42", cwd: "/tmp/widgets" },
  ]);
});

for (const action of ["merge", "close"] as const) {
  test(`confirming PR ${action} leaves the underlying app available before GitHub responds`, async ({ page }) => {
    await installHarness(page, { holdWrite: action });
    await openPreview(page);
    const menu = await openMenu(page);
    await menu.getByRole("menuitem", { name: action === "merge" ? "Merge PR" : "Close pull request…" }).click();
    const dialog = page.getByRole("dialog", { name: action === "merge" ? "Merge Pull Request" : "Close pull request #42?" });
    await dialog.getByRole("button", { name: action === "merge" ? "Merge PR" : "Close pull request", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".atelier-toast-stack", { hasText: action === "merge" ? "Merging pull request" : "Closing pull request" })).toBeVisible();
    await expect.poll(() => writes(page)).toEqual([expect.objectContaining(
      action === "merge" ? { action, expectedHeadOid: headOid, prUrl } : { action, prUrl },
    )]);
    await page.evaluate(() => (window as unknown as { __prHarness: ManageHarness }).__prHarness.releaseWrite());
    await expect(page.getByTestId("create-pr-preview").getByRole("button").first())
      .toContainText(action === "merge" ? "Merged" : "Closed");
  });
}

test("a reopened PR edit can be dismissed while its save is pending", async ({ page }) => {
  await installHarness(page, { holdWrite: "edit" });
  await openPreview(page);
  await (await openMenu(page)).getByRole("menuitem", { name: "Edit details…" }).click();
  const dialog = page.locator("[data-pr-edit-dialog]");
  await dialog.getByRole("textbox", { name: "Title" }).fill("An edit in progress");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => writes(page)).toHaveLength(1);

  for (const dismissal of ["escape", "cancel", "close"] as const) {
    await (await openMenu(page)).getByRole("menuitem", { name: "Edit details…" }).click();
    await expect(dialog).toBeVisible();
    if (dismissal === "escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: dismissal === "cancel" ? "Cancel" : "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  expect(await writes(page)).toHaveLength(1);
  await page.evaluate(() => (window as unknown as { __prHarness: ManageHarness }).__prHarness.releaseWrite());
  await expect(page.locator(".atelier-toast-stack", { hasText: "Pull request updated" })).toBeVisible();
});

for (const action of ["edit", "close", "merge"] as const) {
  test(`Details reopens the failed PR ${action} after returning to the workspace`, async ({ page }) => {
    await installHarness(page, { holdWrite: action });
    await openPreview(page);
    const item = action === "edit" ? "Edit details…" : action === "close" ? "Close pull request…" : "Merge PR";
    await (await openMenu(page)).getByRole("menuitem", { name: item }).click();
    const dialog = action === "edit" ? page.locator("[data-pr-edit-dialog]") : action === "close"
      ? page.locator("[data-pr-close-dialog]") : page.getByRole("dialog", { name: "Merge Pull Request" });
    if (action === "edit") await dialog.getByRole("textbox", { name: "Title" }).fill("My pending edit");
    const confirm = action === "edit" ? "Save" : action === "close" ? "Close pull request" : "Merge PR";
    await dialog.getByRole("button", { name: confirm, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => writes(page)).toHaveLength(1);
    await page.evaluate(async (failedAction) => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      useAppStore.setState({ activeWorkspaceId: "other-workspace" });
      const harness = (window as unknown as { __prHarness: ManageHarness }).__prHarness;
      harness.fail = { action: failedAction, detail: "The request could not be saved." };
      harness.releaseWrite();
    }, action);
    const details = page.locator(".atelier-toast-stack").locator("button", { hasText: /^Details$/ });
    await expect(details).toBeVisible();
    await page.evaluate(async () => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      useAppStore.setState({ activeWorkspaceId: "preview-pr" });
    });
    await expect(page.getByTestId("create-pr-preview").getByRole("button", { name: "Open PR status menu" })).toBeVisible();
    await details.click();
    await expect(dialog).toContainText("The request could not be saved.");
    if (action === "edit") await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue("My pending edit");
  });
}
