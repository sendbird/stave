import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const FIXTURE = "/tests/e2e/fixtures/workspace-scratch.html";
const FILTERS = ["results", "html", "image", "markdown", "all"] as const;

/** Picks a file-type view from the panel's filter (options keep this order in every locale). */
async function chooseFilter(page: Page, value: (typeof FILTERS)[number]) {
  await page.getByTestId("workspace-scratch-filter").click();
  await page.getByRole("option").nth(FILTERS.indexOf(value)).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

test("lists scratch files newest first and preserves the selected preview", async ({ page }) => {
  await page.goto(FIXTURE);
  await expect(page.getByTestId("workspace-scratch-filter")).toHaveText("Results");
  await expect(page.getByRole("button", { name: /tests\.log/ })).toHaveCount(0);
  await chooseFilter(page, "all");
  const panel = page.getByTestId("workspace-scratch-panel");
  await expect(panel).toContainText("3 files");
  await expect(panel).toHaveAttribute("data-scratch-refresh", "watch");
  const rows = page.getByRole("list", { name: "Scratch files" }).getByRole("button");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("lens/20261124-153012-1.png");
  await expect(rows.nth(0)).toContainText("New");
  await expect(rows.nth(1)).toContainText("tests.log");
  await expect(rows.nth(1)).not.toContainText("New");
  await expect(rows.nth(0)).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("img", { name: "lens/20261124-153012-1.png" })).toBeVisible();

  await rows.nth(2).click();
  await expect(rows.nth(2)).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("scratch-preview-body")).toContainText('"name": "Ada"');

  await page.getByRole("button", { name: "Hide file list" }).click();
  await expect(rows.first()).toBeHidden();
  await expect(page.getByTestId("scratch-preview-body")).toContainText('"name": "Ada"');
  await page.getByRole("button", { name: "Show file list" }).click();
  // A new file appears on the change notice, and the picked file stays selected.
  await page.evaluate(() => (window as any).scratchFixture.addFile(".stave/scratch/build.log", "built\n"));
  await expect(rows).toHaveCount(4, { timeout: 4_000 });
  await expect(rows.nth(0)).toContainText("build.log");
  await expect(page.getByRole("button", { name: /api\/response\.json/ })).toHaveAttribute("aria-current", "true");
  await page.evaluate(() => (window as any).scratchFixture.removeFile(".stave/scratch/api/response.json"));
  await expect(panel).toContainText("The selected file is no longer listed");
  await expect(page.getByRole("button", { name: "Attach to message" })).toHaveCount(0);
  await rows.first().click();
  await expect(page.getByTestId("scratch-preview-body")).toContainText("built");
});

test("incoming files leave the first preview and its save target intact", async ({ page }) => {
  await page.goto(FIXTURE + "?width=320&worktree=1");
  const preview = page.getByTestId("scratch-preview-body");
  await expect(preview.getByRole("img")).toBeVisible();
  await page.evaluate(() => (window as any).scratchFixture.addFile(".stave/scratch/new.md", "# Another file"));
  await expect(page.getByRole("button", { name: /new\.md/ })).toBeVisible();
  await expect(preview.getByRole("img")).toBeVisible();
  const save = page.getByRole("button", { name: "Save a copy" });
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(page.getByText("Saved and verified a copy at /exports/20261124-153012-1.png.")).toBeVisible();
  await page.getByRole("button", { name: /new\.md/ }).click();
  await expect(preview).toHaveText(/Another file/);
  await page.evaluate(() => {
    (window as any).api.fs.saveScratchCopy = async () => ({ ok: false, reason: "changed" });
  });
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: /new\.md changed or disappeared/ })).toBeAttached();
});

test("while the folder is watched the panel lists only on change notices, and polls when it cannot watch", async ({ page }) => {
  await page.goto(FIXTURE);
  await chooseFilter(page, "all");
  const panel = page.getByTestId("workspace-scratch-panel");
  await expect(panel).toHaveAttribute("data-scratch-refresh", "watch");
  const listCalls = () => page.evaluate(() => (window as any).scratchFixture.listCalls() as number);
  const settled = await listCalls();
  await page.waitForTimeout(3_500);
  // No 1.5 s timer while watching: nothing changed, nothing was listed.
  expect(await listCalls()).toBe(settled);
  await page.evaluate(() => (window as any).scratchFixture.addFile(".stave/scratch/notice.txt", "x"));
  await expect(page.getByRole("button", { name: /notice\.txt/ })).toBeVisible({ timeout: 1_000 });

  await page.goto(`${FIXTURE}?watch=0`);
  await chooseFilter(page, "all");
  await expect(page.getByTestId("workspace-scratch-panel")).toHaveAttribute("data-scratch-refresh", "poll");
  const before = await listCalls();
  await page.waitForTimeout(3_500);
  expect(await listCalls()).toBeGreaterThanOrEqual(before + 2);
  await page.evaluate(() => (window as any).scratchFixture.addFile(".stave/scratch/polled.txt", "x"));
  await expect(page.getByRole("button", { name: /polled\.txt/ })).toBeVisible({ timeout: 4_000 });
});

test("a log follows its end while the reader stays at the bottom", async ({ page }) => {
  await page.goto(FIXTURE);
  await chooseFilter(page, "all");
  await page.getByRole("button", { name: /tests\.log/ }).click();
  const body = page.getByTestId("scratch-preview-body");
  await expect(body).toContainText("ok 80 - renders row 80");
  const distanceFromEnd = () =>
    body.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
  await expect.poll(distanceFromEnd).toBeLessThan(2);

  await page.evaluate(() => (window as any).scratchFixture.appendLog(40));
  await expect(body).toContainText("ok 120 - renders row 120", { timeout: 4_000 });
  await expect.poll(distanceFromEnd).toBeLessThan(2);

  // Scrolled up to read, it stays put when more lines arrive.
  await body.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  await page.evaluate(() => (window as any).scratchFixture.appendLog(10));
  await expect(body).toContainText("ok 130 - renders row 130", { timeout: 4_000 });
  expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
});

test("a large log previews only its end, with a note", async ({ page }) => {
  await page.goto(`${FIXTURE}?agents=1`);
  await chooseFilter(page, "all");
  await page.getByRole("button", { name: /^build\.log/ }).click();
  await expect(page.getByTestId("scratch-preview-tail-note")).toHaveText("Showing the last 256 KB of 3.0 MB.");
  await expect(page.getByTestId("scratch-preview-body")).toContainText("[build] step 1000 of 1000 done");
  // A small file has no note.
  await page.getByRole("button", { name: /tests\.log/ }).click();
  await expect(page.getByTestId("scratch-preview-tail-note")).toHaveCount(0);
  await page.goto(`${FIXTURE}?agents=1&locale=ko`);
  await chooseFilter(page, "all");
  await page.getByRole("button", { name: /^build\.log/ }).click();
  await expect(page.getByTestId("scratch-preview-tail-note")).toHaveText("3.0 MB 중 마지막 256 KB만 표시합니다.");
});

test("sub-agents' files are grouped by agent", async ({ page }) => {
  await page.goto(`${FIXTURE}?agents=1`);
  await chooseFilter(page, "all");
  const group = page.getByRole("list", { name: "Files from sub-agent run-ui-tests-1a2b3c" });
  await expect(group.getByRole("button")).toHaveCount(2);
  await expect(group.getByRole("button").nth(0)).toContainText("playwright.log");
  await expect(group.getByRole("button").nth(1)).toContainText("shots/login.png");
  await expect(page.getByText("Sub-agent run-ui-tests-1a2b3c")).toBeVisible();
  await expect(page.getByRole("list", { name: "Files from sub-agent review-api-9f8e7d" }).getByRole("button")).toHaveCount(1);
  // The group sits where its newest file falls: after the screenshot written 2 s ago.
  const all = page.getByRole("list", { name: "Scratch files" }).getByRole("button");
  await expect(all.nth(0)).toContainText("lens/20261124-153012-1.png");
  await expect(all.nth(1)).toContainText("playwright.log");
  await group.getByRole("button").nth(0).click();
  await expect(page.getByTestId("scratch-preview-body")).toContainText("✓ checkout");
});

test("attaches a scratch file to the task's message from the row menu or the preview", async ({ page }) => {
  await page.goto(FIXTURE);
  await chooseFilter(page, "all");
  await page.getByRole("button", { name: /tests\.log/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Attach to message" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).scratchFixture.attachedFilePaths())).toEqual([
    ".stave/scratch/tests.log",
  ]);
  expect(await page.evaluate(() => (window as any).scratchFixture.attachCalls())).toEqual([
    { rootPath: "/tmp/scratch-fixture-workspace", entries: [{ absolutePath: "/tmp/scratch-fixture-workspace/.stave/scratch/tests.log" }] },
  ]);
  await expect(page.getByText("Attached to the message: tests.log")).toBeVisible();

  await page.getByRole("button", { name: /api\/response\.json/ }).click();
  await page.getByRole("button", { name: "Attach to message" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).scratchFixture.attachedFilePaths())).toEqual([
    ".stave/scratch/tests.log",
    ".stave/scratch/api/response.json",
  ]);
});

test("explains retention: 30 days in the main checkout, archiving in a worktree", async ({ page }) => {
  await page.goto(FIXTURE);
  await chooseFilter(page, "all");
  await expect(page.getByTestId("workspace-scratch-footer")).toHaveText("Files older than 30 days are removed automatically.");
  await page.goto(`${FIXTURE}?worktree=1`);
  await chooseFilter(page, "all");
  await expect(page.getByTestId("workspace-scratch-footer")).toHaveText("The files are removed when this workspace is archived.");
  await page.goto(`${FIXTURE}?locale=ko`);
  await chooseFilter(page, "all");
  await expect(page.getByTestId("workspace-scratch-footer")).toHaveText("30일이 지난 파일은 자동으로 삭제됩니다.");
});

test("an empty folder explains what lands there, in both languages", async ({ page }) => {
  await page.goto(`${FIXTURE}?empty=1`);
  const empty = page.getByTestId("workspace-scratch-empty");
  await expect(empty).toContainText("No scratch files yet");
  await expect(empty).toContainText(".stave/scratch/");
  await expect(empty).toContainText("Files older than 30 days are removed automatically.");
  await page.goto(`${FIXTURE}?empty=1&locale=ko`);
  await expect(page.getByTestId("workspace-scratch-empty")).toContainText("아직 스크래치 파일이 없습니다");
  await expect(page.getByTestId("workspace-scratch-empty")).toContainText("30일이 지난 파일은 자동으로 삭제됩니다.");
});

test("rows keep their name, age and size on one line at rail width", async ({ page }) => {
  for (const query of ["", "?theme=dark&locale=ko"]) {
    await page.goto(`${FIXTURE}${query}`);
    await chooseFilter(page, "all");
    await page.evaluate(() => document.fonts.ready);
    const row = page.getByRole("button", { name: /tests\.log/ });
    await expect(row).toBeVisible();
    const box = await row.boundingBox();
    const panel = await page.getByTestId("scratch-rail-panel").boundingBox();
    expect(box && panel && box.x + box.width <= panel.x + panel.width + 0.5).toBe(true);
    // Row fills sit on the panel's 12px inset on both sides, like the other
    // rail panels (the left one also clears the fixture's 1px border).
    const leftInset = box!.x - panel!.x;
    const rightInset = panel!.x + panel!.width - (box!.x + box!.width);
    expect(leftInset).toBeGreaterThanOrEqual(12);
    expect(leftInset).toBeLessThanOrEqual(13.5);
    expect(rightInset).toBeGreaterThanOrEqual(11.5);
    expect(rightInset).toBeLessThanOrEqual(12.5);
    // The filter starts on the same inset as the rows.
    const filter = await page.getByTestId("workspace-scratch-filter").boundingBox();
    expect(Math.abs(filter!.x - box!.x)).toBeLessThanOrEqual(0.5);
    // One line: the row is no taller than its minimum control height plus padding.
    expect(box!.height).toBeLessThanOrEqual(40);
    if (process.env.SCRATCH_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.SCRATCH_SCREENSHOT_DIR}/scratch${query ? "-dark-ko" : "-light-en"}.png`,
      });
    }
  }
});

test("a nested sub-agent row is indented, stays on one line and inside the rail", async ({ page }) => {
  for (const query of ["?agents=1", "?agents=1&theme=dark&locale=ko"]) {
    await page.goto(`${FIXTURE}${query}`);
    await chooseFilter(page, "all");
    await page.evaluate(() => document.fonts.ready);
    const topLevel = await page.getByRole("button", { name: /tests\.log/ }).boundingBox();
    const nested = page.getByRole("button", { name: /playwright\.log/ });
    const nestedBox = await nested.boundingBox();
    const nestedIcon = await nested.locator("svg").first().boundingBox();
    const topIcon = await page.getByRole("button", { name: /tests\.log/ }).locator("svg").first().boundingBox();
    const panel = await page.getByTestId("scratch-rail-panel").boundingBox();
    // Same row box, icon indented by the nesting step.
    expect(Math.abs(nestedBox!.x - topLevel!.x)).toBeLessThanOrEqual(0.5);
    expect(nestedIcon!.x - topIcon!.x).toBeGreaterThanOrEqual(12);
    expect(nestedBox!.x + nestedBox!.width).toBeLessThanOrEqual(panel!.x + panel!.width + 0.5);
    expect(nestedBox!.height).toBeLessThanOrEqual(40);
    if (process.env.SCRATCH_SCREENSHOT_DIR) {
      await page.getByRole("button", { name: /^build\.log/ }).click();
      await expect(page.getByTestId("scratch-preview-tail-note")).toBeVisible();
      await page.screenshot({
        path: `${process.env.SCRATCH_SCREENSHOT_DIR}/scratch-agents${query.includes("dark") ? "-dark-ko" : "-light-en"}.png`,
      });
    }
  }
});

test("filters and renders HTML and Markdown results", async ({ page }) => {
  await page.goto(FIXTURE);
  await page.evaluate(() => {
    const fixture = (window as any).scratchFixture;
    fixture.addFile(".stave/scratch/design.html", "<h1>Design draft</h1>");
    fixture.addFile(".stave/scratch/notes.md", "# Review notes");
  });
  await chooseFilter(page, "html");
  await expect(page.frameLocator("iframe").getByRole("heading", { name: "Design draft" })).toBeVisible();
  await chooseFilter(page, "markdown");
  await expect(page.getByRole("heading", { name: "Review notes" })).toBeVisible();
});

test("opens an image in the shared viewer and returns to the selected file", async ({ page }) => {
  await page.goto(FIXTURE);
  await page.getByTestId("scratch-preview-body").getByRole("button").filter({ has: page.getByRole("img") }).click();
  await expect(page.getByTestId("image-lightbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("image-lightbox")).toHaveCount(0);
  await expect(page.getByTestId("scratch-preview-body").getByRole("img")).toBeVisible();
});

test("a folder that cannot be read shows the error, not an empty folder", async ({ page }) => {
  await page.goto(`${FIXTURE}?fail=1&width=320`);
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("EACCES: permission denied");
  await expect(page.getByTestId("workspace-scratch-empty")).toHaveCount(0);
  await expect(page.getByText("No scratch files yet")).toHaveCount(0);
  // The error sits on the panel's inset instead of touching the rail edges.
  const panel = (await page.getByTestId("scratch-rail-panel").boundingBox())!;
  const box = (await alert.boundingBox())!;
  expect(box.x - panel.x).toBeGreaterThanOrEqual(12);
  expect(panel.x + panel.width - (box.x + box.width)).toBeGreaterThanOrEqual(11.5);
  const readCount = await page.evaluate(() => {
    const fixture = (window as any).scratchFixture;
    fixture.failListing(false, false);
    return fixture.listCalls();
  });
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("button", { name: /lens\/20261124-153012-1\.png/ })).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).scratchFixture.listCalls())).toBe(readCount + 1);
});

test("a failed refresh keeps the last listing under a notice on the panel's inset", async ({ page }) => {
  await page.goto(`${FIXTURE}?width=320`);
  const row = page.getByRole("button", { name: /lens\/20261124-153012-1\.png/ });
  await expect(row).toBeVisible();
  await page.evaluate(() => (window as any).scratchFixture.failListing(true));
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Couldn't refresh");
  await expect(notice).toContainText("Showing the last result that loaded.");
  await expect(row).toBeVisible();
  const [noticeBox, rowBox] = await Promise.all([notice.boundingBox(), row.boundingBox()]);
  expect(Math.abs(noticeBox!.x - rowBox!.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(noticeBox!.width - rowBox!.width)).toBeLessThanOrEqual(1);
  // Recovery without a watcher notice: Retry reads again at once.
  const readCount = await page.evaluate(() => {
    const fixture = (window as any).scratchFixture;
    fixture.failListing(false, false);
    return fixture.listCalls();
  });
  await notice.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(row).toBeVisible();
  expect(await page.evaluate(() => (window as any).scratchFixture.listCalls())).toBe(readCount + 1);
});

test("a view with no files says so and drops the empty list and preview", async ({ page }) => {
  for (const locale of ["en", "ko"] as const) {
    await page.goto(`${FIXTURE}?width=320&locale=${locale}`);
    await chooseFilter(page, "html");
    await expect(page.getByTestId("workspace-scratch-no-matches")).toHaveText(
      locale === "ko" ? "이 보기에 표시할 파일이 없습니다." : "No files match this view.",
    );
    await expect(page.getByRole("list", { name: locale === "ko" ? /스크래치/ : "Scratch files" })).toHaveCount(0);
    await expect(page.getByTestId("scratch-preview-body")).toHaveCount(0);
    await expect(page.getByTestId("workspace-scratch-footer")).toBeVisible();
  }
});

for (const width of [390, 1280]) {
  test(`the image title and toolbar align with native Mac controls at ${width}px and follow page zoom`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(FIXTURE + (width === 390 ? "?locale=ko&theme=dark&density=compact" : ""));
    const open = page.getByTestId("scratch-preview-body").getByRole("button").filter({ has: page.getByRole("img") });
    await expect(open).toBeVisible();
    await page.evaluate(() => {
      const host = window as any;
      let factor = 1;
      Object.assign(host.api, {
        platform: "darwin",
        lens: { getHostZoomFactor: () => factor },
        window: {
          subscribeFullScreenChanges(listener: (fullScreen: boolean) => void) {
            host.changeFullScreen = listener;
            return () => { delete host.changeFullScreen; };
          },
          subscribeZoomChanges(listener: (event: { factor: number }) => void) {
            host.changeZoom = (value: number) => { factor = value; listener({ factor }); };
            return () => { delete host.changeZoom; };
          },
        },
      });
    });
    await open.click();
    const viewer = page.getByTestId("image-lightbox");
    const heading = viewer.getByRole("heading");
    await expect(heading).toHaveText("lens/20261124-153012-1.png");
    await page.evaluate(() => document.fonts.ready);
    const header = viewer.locator("header");
    const close = header.getByRole("button").last();
    const zoomGroup = header.getByRole("button").first().locator("..");
    for (const factor of [1, 0.5, 2, 1]) {
      await page.evaluate(value => (window as any).changeZoom(value), factor);
      if (width > 512 && factor <= 1) {
        // Buttons start at 16pt with a 16pt slot. Allow one point for physical-pixel rounding.
        for (const control of [heading, close, header.getByRole("button").first()]) {
          await expect.poll(async () => {
            const rect = (await control.boundingBox())!;
            return Math.abs((rect.y + rect.height / 2) * factor - 24);
          }).toBeLessThanOrEqual(1);
        }
        expect((await heading.boundingBox())!.x * factor).toBeGreaterThanOrEqual(80);
      } else {
        await expect.poll(async () => (await heading.boundingBox())!.y * factor).toBeGreaterThanOrEqual(40);
      }
      expect(await header.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      await expect(close).toBeInViewport({ ratio: 1 });
      const closeBox = (await close.boundingBox())!;
      expect(closeBox.width).toBe(closeBox.height);
      const zoomHeight = (await zoomGroup.boundingBox())!.height;
      expect(zoomHeight).toBe(closeBox.height);
      for (const button of await zoomGroup.getByRole("button").all()) {
        expect((await button.boundingBox())!.height).toBe(zoomHeight);
      }
    }
    await page.evaluate(() => (window as any).changeFullScreen(true));
    await expect.poll(async () => {
      const rect = (await heading.boundingBox())!;
      return rect.x < 80 && rect.y < 40;
    }).toBe(true);
    await page.evaluate(() => (window as any).changeFullScreen(false));
    await expect.poll(async () => {
      const rect = (await heading.boundingBox())!;
      return width > 512 ? rect.x >= 80 : rect.y >= 40;
    }).toBe(true);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
  });
}

for (const change of ["task", "workspace", "root"]) {
  test(`a pending Scratch attachment cannot follow a ${change} switch`, async ({ page }) => {
    await page.goto(FIXTURE);
    const attach = page.getByRole("button", { name: "Attach to message" });
    await expect(attach).toBeVisible();
    await page.evaluate(() => {
      const host = window as any;
      const original = host.api.fs.importAttachments;
      host.api.fs.importAttachments = async (args: unknown) => {
        await new Promise(resolve => { host.resumeImport = resolve; });
        return original(args);
      };
    });
    await attach.click();
    await page.waitForFunction(() => Boolean((window as any).resumeImport));
    await page.evaluate(async (change) => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      useAppStore.setState(change === "task" ? { activeTaskId: "other" }
        : change === "workspace" ? { activeWorkspaceId: "other" }
        : { workspacePathById: { "ws-scratch": "/tmp/other" } });
      (window as any).resumeImport();
    }, change);
    await expect(page.getByRole("alert").filter({ hasText: "was not attached because the conversation or workspace changed" })).toBeAttached();
    expect(await page.evaluate(async () => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      return Object.values(useAppStore.getState().promptDraftByTask).flatMap((draft: any) => draft.attachedFilePaths ?? []);
    })).toEqual([]);
  });
}

for (const width of [320, 720]) {
  test(`sent Scratch files keep their distinguishing names visible at ${width}px`, async ({ page }) => {
    await page.goto(FIXTURE + "?sent=1&width=" + width + (width === 320 ? "&locale=ko&theme=dark" : ""));
    const panel = page.getByTestId("scratch-rail-panel");
    await expect(panel.getByText("Check the two reports.")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(async () => {
      const { workspaceFsAdapter } = await import("/src/lib/fs/index.ts");
      workspaceFsAdapter.readFile = async ({ filePath }: { filePath: string }) => {
        (window as any).openedScratchFile = filePath;
        return { content: "{}", revision: "1" };
      };
    });
    for (const name of ["before", "after"]) {
      const file = "checkout-reconciliation-summary-#1-" + name + ".json";
      const button = panel.getByRole("button", { name: new RegExp(file) });
      const label = button.getByText(file, { exact: true });
      await expect(label).toBeVisible();
      const sizes = await label.evaluate(node => [node.clientWidth, node.scrollWidth, node.clientHeight, node.scrollHeight]);
      expect(sizes[1]).toBeLessThanOrEqual(sizes[0]! + 1);
      expect(sizes[3]).toBeLessThanOrEqual(sizes[2]! + 1);
      await expect(button).toHaveAttribute("title", ".stave/scratch/artifacts/" + file);
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await expect(panel.getByText('"' + name + '"', { exact: true })).toBeVisible();
      const [download] = await Promise.all([page.waitForEvent("download"),
        panel.getByRole("button", { name: width === 320 ? "파일 다운로드" : "Download file", exact: true }).click()]);
      expect(download.suggestedFilename()).toBe(file);
      expect(JSON.parse(await readFile(await download.path(), "utf8"))).toEqual({ name });
      await panel.getByRole("button", { name: width === 320 ? "편집기에서 열기" : "Open in editor", exact: true }).click();
      await expect.poll(() => page.evaluate(() => (window as any).openedScratchFile)).toBe(".stave/scratch/artifacts/" + file);
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "false");
    }
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  });
}

test("an image region stays in original pixels at both zoom levels", async ({ page }) => {
  await page.goto(FIXTURE + "?width=320");
  await expect(page.getByTestId("scratch-preview-body").getByRole("img")).toBeVisible();
  await page.getByRole("button", { name: "Mark an area" }).click();
  const area = page.getByRole("img", { name: /original pixel coordinates/ });
  const bounds = (await area.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 4, bounds.y + bounds.height / 4);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.up();
  const values = () => page.getByRole("spinbutton").evaluateAll(nodes => nodes.map(node => Number((node as HTMLInputElement).value)));
  const before = await values();
  expect(Math.abs(before[0]! - 160)).toBeLessThanOrEqual(2);
  expect(Math.abs(before[1]! - 100)).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: "Zoom 2×" }).click();
  expect(await values()).toEqual(before);
  expect((await area.boundingBox())!.width).toBeCloseTo(bounds.width * 2, 0);
  await page.getByRole("textbox", { name: "Describe this area" }).fill("This is the wrong row");
  await expect(page.getByRole("button", { name: "Copy feedback with coordinates" })).toBeEnabled();
});

test("only explicitly paired logs accompany a saved image and arrivals keep the selected image", async ({ page }) => {
  await page.goto(FIXTURE);
  await expect(page.getByTestId("scratch-preview-body").getByRole("img")).toBeVisible();
  await page.evaluate(() => {
    const fixture = (window as any).scratchFixture;
    fixture.addFile(".stave/scratch/runs/a/debug.log", "run a");
    fixture.addFile(".stave/scratch/runs/b/debug.log", "run b");
    fixture.addFile(".stave/scratch/runs/a/selected.png", "");
  });
  await page.getByRole("button", { name: /runs\/a\/selected.png/ }).first().click();
  await page.getByText("Logs from this run").click();
  await expect(page.getByText("run a", { exact: true })).toBeVisible();
  await expect(page.getByText("run b", { exact: true })).toHaveCount(0);
  await page.evaluate(() => (window as any).scratchFixture.addFile(".stave/scratch/runs/b/next.png", ""));
  await expect(page.getByRole("img", { name: "runs/a/selected.png" })).toBeVisible();
});
