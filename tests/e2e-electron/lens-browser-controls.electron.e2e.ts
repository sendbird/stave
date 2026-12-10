import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  E2E_WORKSPACE_ID,
  E2E_LENS_SESSION_ID,
  launchStave,
  openLensSurface,
  seedRepository,
  type StaveApp,
} from "./harness/stave-app";
import { callStaveMcpTool, waitForStaveMcpEndpoint } from "./harness/stave-mcp";

let stave: StaveApp;
let directory: string;
let server: Server;
let origin: string;
let guest: Page;
const received: { method?: string; body: string }[] = [];
const target = {
  workspaceId: E2E_WORKSPACE_ID,
  lensSessionId: E2E_LENS_SESSION_ID,
};

test.beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "lens-controls-"));
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (request.url === "/post")
        received.push({ method: request.method, body });
      if (request.url === "/downloadable-asset.txt") {
        response.setHeader("content-type", "text/plain");
        response.end("fixture asset");
        return;
      }
      response.setHeader("content-type", "text/html");
      response.end(`<!doctype html><title>Lens controls</title><button id="button">Select me</button>
        <form action="/post" method="post" target="_blank"><input name="message" value="preserve-body"><button id="post">Submit</button></form>
        <script>window.addEventListener('message', e => window.lastMessage = e.data);</script>`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No fixture port");
  origin = `http://127.0.0.1:${address.port}`;
  stave = await launchStave();
  await seedRepository(stave.page, {
    repositoryPath: directory,
    settings: { lensDeveloperModeCdp: true, lensCdpApprovedHosts: ["127.0.0.1"] },
  });
  await openLensSurface(stave.page);
  await expect
    .poll(() =>
      stave.page.evaluate(
        async (args) =>
          (
            await window.api!.lens!.navigate!({
              ...args.target,
              url: args.origin,
            })
          )?.ok,
        { target, origin },
      ),
    )
    .toBe(true);
  await expect
    .poll(() =>
      stave.app.windows().some((page) => page.url().startsWith(origin)),
    )
    .toBe(true);
  guest = stave.app.windows().find((page) => page.url().startsWith(origin))!;
});

test.afterAll(async () => {
  await stave?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("visual comments require a task draft", async () => {
  const toggle = stave.page.getByRole("button", { name: "Toggle visual comments" });
  await expect(toggle).toBeDisabled();
  await stave.page.getByRole("button", { name: "Create new pane tab" }).click();
  await stave.page.getByRole("menuitem", { name: "New task", exact: true }).click();
  const task = stave.page.locator('[data-pane-tab-chip^="task:"]');
  const panelId = (await task.getAttribute("data-pane-tab-chip"))!;
  await stave.page.locator('[data-pane-tab-chip="lens:default"]').click();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await task.hover();
  await task.getByTestId(`close-pane-${panelId}`).click();
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
});

test("native popups preserve opener messaging and POST submissions", async () => {
  await guest.evaluate((url) => {
    const child = window.open("about:blank", "login");
    if (!child) throw new Error("Popup was denied");
    child.location.href = url + "/login";
  }, origin);
  await expect
    .poll(() =>
      stave.app.windows().some((page) => page.url().endsWith("/login")),
    )
    .toBe(true);
  const popup = stave.app
    .windows()
    .find((page) => page.url().endsWith("/login"))!;
  expect(await popup.evaluate(() => Boolean(window.opener))).toBe(true);
  await popup.evaluate(() =>
    window.opener.postMessage("signed-in", location.origin),
  );
  await expect
    .poll(() =>
      guest.evaluate(
        () => (window as unknown as { lastMessage: string }).lastMessage,
      ),
    )
    .toBe("signed-in");
  await popup.evaluate(() => window.close());
  await guest.locator("#post").click();
  await expect
    .poll(() => received)
    .toEqual([{ method: "POST", body: "message=preserve-body" }]);
});

test("developer tools target the guest and the compact tools menu stays usable", async () => {
  const tools = stave.page.getByRole("button", { name: "More browser tools" });
  await tools.click();
  await stave.page
    .getByRole("menuitem", { name: "Open developer tools" })
    .click();
  await expect
    .poll(() =>
      stave.app.evaluate(
        ({ webContents }, url) =>
          webContents
            .getAllWebContents()
            .find((wc) => wc.getURL() === url + "/")
            ?.isDevToolsOpened(),
        origin,
      ),
    )
    .toBe(true);
  await stave.app.evaluate(
    ({ webContents }, url) =>
      webContents
        .getAllWebContents()
        .find((wc) => wc.getURL() === url + "/")
        ?.closeDevTools(),
    origin,
  );
  await tools.click();
  await expect(
    stave.page.getByRole("menuitem", { name: "Measure spacing" }),
  ).toBeVisible();
  await stave.page.keyboard.press("Escape");
  await expect(
    stave.page.getByRole("menuitem", { name: "Measure spacing" }),
  ).toBeHidden();
  await stave.page.screenshot({
    path: test.info().outputPath("lens-toolbar.png"),
  });
  const host = await stave.app.browserWindow(stave.page);
  const original = await host.evaluate((win) => win.getSize());
  await host.evaluate((win) => {
    win.setMinimumSize(640, 480);
    win.setSize(760, 720);
  });
  await expect
    .poll(async () => {
      const panel = await stave.page
        .getByTestId("lens-surface-panel")
        .boundingBox();
      const button = await stave.page
        .getByRole("button", { name: "More browser tools" })
        .boundingBox();
      return Boolean(
        panel &&
        button &&
        button.x >= panel.x &&
        button.x + button.width <= panel.x + panel.width,
      );
    })
    .toBe(true);
  await stave.page.screenshot({
    path: test.info().outputPath("lens-toolbar-narrow.png"),
  });
  await host.evaluate((win, size) => win.setSize(size[0], size[1]), original);
});

test("find in page handles matches, navigation and the guest shortcut", async () => {
  await guest.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", "<p>LensMatch first</p><p>LensMatch second</p><p>LensMatch third</p>");
  });
  const find = stave.page.getByRole("search", { name: "Find in page" });
  await stave.page.getByRole("button", { name: "More browser tools" }).click();
  await stave.page.getByRole("menuitem", { name: "Find in page" }).click();
  const input = find.getByRole("textbox", { name: "Find in page" });
  await expect(input).toBeFocused();
  const status = find.getByRole("status");
  await input.fill("Nothing matches this");
  await expect(status).toHaveText("No matches");
  await input.fill("LensMatch");
  await expect(status).toHaveText("1 of 3");
  await input.press("Enter");
  await expect(status).toHaveText("2 of 3");
  await input.press("Shift+Enter");
  await expect(status).toHaveText("1 of 3");
  await input.press("Escape");
  await expect(find).toHaveCount(0);

  await stave.app.evaluate(({ webContents }, url) => {
    const inspected = webContents.getAllWebContents().find((contents) => contents.getURL() === url + "/")!;
    inspected.sendInputEvent({ type: "keyDown", keyCode: "F", modifiers: [process.platform === "darwin" ? "meta" : "control"] });
    inspected.sendInputEvent({ type: "keyUp", keyCode: "F" });
  }, origin);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.fill("LensMatch");
  await expect(status).toHaveText("1 of 3");
  await guest.getByRole("button", { name: "Select me" }).click();
  await guest.evaluate(() => {
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") document.body.dataset.pageHandledEscape = "true";
    });
  });
  await stave.app.evaluate(({ webContents }, url) => {
    const inspected = webContents.getAllWebContents().find((contents) => contents.getURL() === url + "/")!;
    inspected.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    inspected.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  }, origin);
  await expect(find).toHaveCount(0);
  await expect(guest.locator("body")).toHaveAttribute("data-page-handled-escape", "true");

  await stave.page.getByRole("button", { name: "More browser tools" }).click();
  await stave.page.getByRole("menuitem", { name: "Find in page" }).click();
  await input.fill("LensMatch");
  await stave.page.getByRole("button", { name: /^Show console/ }).click();
  await expect(find).toHaveCount(0);
  await stave.page.getByRole("button", { name: "Show preview", exact: true }).click();
  await expect(find).toHaveCount(0);

  await stave.page.getByRole("button", { name: "More browser tools" }).click();
  await stave.page.getByRole("menuitem", { name: "Find in page" }).click();
  await input.fill("LensMatch");
  await stave.page.getByRole("button", { name: "Create new pane tab" }).click();
  await stave.page.getByRole("menuitem", { name: "New task", exact: true }).click();
  await expect(find).toHaveCount(0);
  await stave.page.locator('[data-pane-tab-chip^="lens:"]').click();
  await expect(stave.page.getByTestId("lens-surface-panel")).toBeVisible();
  await expect(find).toHaveCount(0);

  await stave.page.getByRole("button", { name: "More browser tools" }).click();
  await stave.page.getByRole("menuitem", { name: "Find in page" }).click();
  await expect(input).toBeFocused();
  await stave.page.evaluate((args) => window.api!.lens!.navigate!({ ...args.target, url: args.origin + "/search-navigated" }), { target, origin });
  await expect(find).toHaveCount(0);
  await stave.page.evaluate((args) => window.api!.lens!.navigate!({ ...args.target, url: args.origin }), { target, origin });
  guest = stave.app.windows().find((candidate) => candidate.url() === origin + "/")!;
});

test("only a main-frame navigation failure shows the page error", async () => {
  const error = stave.page.getByText("The page could not be loaded.", { exact: true });
  await guest.evaluate(() => console.error("Navigation failed: fixture log"));
  const consoleTab = stave.page.getByRole("button", { name: /^Show console/ });
  await consoleTab.click();
  await expect(stave.page.getByText("Navigation failed: fixture log", { exact: true })).toBeVisible();
  await stave.page.getByRole("button", { name: "Show preview", exact: true }).click();
  await expect(error).toHaveCount(0);

  await guest.route("**/failed-navigation", (route) => route.abort("failed"));
  await guest.goto(origin + "/failed-navigation").catch(() => {});
  await expect(error).toBeVisible();
  await guest.goto(origin);
  await expect(error).toHaveCount(0);
});

test("asset download notices reflect what the Lens session saved", async () => {
  const download = async () => {
    await stave.page.getByRole("button", { name: "More browser tools" }).click();
    await stave.page.getByRole("menuitem", { name: "Download page assets" }).click();
  };
  await download();
  await expect(stave.page.locator('[data-aui-slot="title"]').filter({ hasText: /^No downloadable page assets found$/ })).toBeVisible();

  const addAsset = (url: string) => guest.evaluate((value) => {
    const image = document.createElement("img");
    image.src = value;
    document.body.append(image);
  }, url);
  await addAsset("about:blank");
  await download();
  await expect(stave.page.locator('[data-aui-slot="title"]').filter({ hasText: /^Download failed$/ })).toBeVisible();
  await expect(stave.page.getByText("0 saved, 1 skipped.", { exact: true }).first()).toBeVisible();

  await addAsset("/downloadable-asset.txt");
  await download();
  await expect(stave.page.locator('[data-aui-slot="title"]').filter({ hasText: /^Some page assets downloaded$/ })).toBeVisible();
  await guest.locator('img[src="about:blank"]').evaluate((element) => element.remove());
  await download();
  await expect(stave.page.locator('[data-aui-slot="title"]').filter({ hasText: /^Page assets downloaded$/ })).toBeVisible();
});

test("selection reads page-owned component metadata without exposing annotation state", async () => {
  await guest.evaluate(() => {
    const element = document.querySelector("#button")!;
    Object.assign(element, {
      __reactFiber$fixture: {
        type: "button",
        return: {
          type: { displayName: "ActionButton" },
          _debugSource: { fileName: "src/ActionButton.tsx", lineNumber: 12 },
        },
      },
    });
  });
  const selection = stave.page.evaluate(
    (args) =>
      window.api!.lens!.startElementPicker!({
        ...args,
        options: { extractDebugSource: true },
      }),
    target,
  );
  await expect
    .poll(() => guest.locator("#__stave_picker_overlay").count())
    .toBe(1);
  await guest.locator("#button").click();
  const result = await selection;
  expect(result.ok).toBe(true);
  expect(result.result?.componentNameChain).toContain("ActionButton");
  expect(result.result?.debugSource?.fileName).toBe("src/ActionButton.tsx");
});

test("reload rebuilds the guest after automatic crash recovery is exhausted", async () => {
  for (let index = 0; index < 5; index += 1) {
    const id = await stave.app.evaluate(({ webContents }, url) => {
      const page = webContents
        .getAllWebContents()
        .find((wc) => wc.getURL() === url + "/");
      if (!page) throw new Error("No guest to crash");
      const id = page.id;
      page.forcefullyCrashRenderer();
      return id;
    }, origin);
    if (index < 4) {
      await expect
        .poll(() =>
          stave.app.evaluate(
            ({ webContents }, { url, previous }) =>
              webContents
                .getAllWebContents()
                .some((wc) => wc.id !== previous && wc.getURL() === url + "/"),
            { url: origin, previous: id },
          ),
        )
        .toBe(true);
    }
  }
  await expect(
    stave.page.getByText("Lens keeps closing", { exact: true }).first(),
  ).toBeVisible();
  await stave.page
    .getByRole("button", { name: "Reload page", exact: true })
    .click();
  await expect
    .poll(() =>
      stave.page.evaluate(
        async (args) => (await window.api!.lens!.getState!(args)).state?.url,
        target,
      ),
    )
    .toBe(origin + "/");
  // The retry answers the error, so a recovered page is not shown beside it.
  await expect(
    stave.page.getByText("Lens keeps closing", { exact: true }),
  ).toHaveCount(0);
});

test("agent Lens sessions reuse the group beside the task without taking focus", async ({}, testInfo) => {
  await stave.page.getByRole("button", { name: "Create new pane tab" }).click();
  await stave.page.getByRole("menuitem", { name: "New task", exact: true }).click();
  const groups = stave.page.locator(".dv-groupview");
  const panelId = (await stave.page.locator('[data-pane-tab-chip^="task:"]').last().getAttribute("data-pane-tab-chip"))!;
  const task = stave.page.locator(`[data-pane-tab-chip="${panelId}"]`);
  await expect(task.locator('xpath=ancestor::*[@role="tab"]')).toHaveAttribute("aria-selected", "true");
  const existingLensTab = stave.page.locator('[data-pane-tab-chip="lens:default"]');
  const taskGroup = groups.filter({ has: task });
  const lensGroup = groups.filter({ has: existingLensTab });
  await expect(lensGroup).toHaveCount(1);
  if (await taskGroup.locator('[data-pane-tab-chip="lens:default"]').count()) {
    await existingLensTab.click({ button: "right" });
    await stave.page.getByText("Split Right", { exact: true }).click();
  }
  await existingLensTab.click();
  await lensGroup.getByRole("button", { name: "Create new pane tab" }).click();
  await stave.page.getByRole("menuitem", { name: "New task", exact: true }).click();
  const sideTask = lensGroup.locator('[data-pane-tab-chip^="task:"]');
  await expect(sideTask).toHaveCount(1);
  await expect(sideTask.locator('xpath=ancestor::*[@role="tab"]')).toHaveAttribute("aria-selected", "true");
  await task.click();
  const groupCount = await groups.count();
  const endpoint = await waitForStaveMcpEndpoint(stave.userDataDir);
  for (const lensSessionId of ["agent-preview-a", "agent-preview-b"]) {
    const args = { ...target, lensSessionId };
    const opened = await callStaveMcpTool(endpoint, "stave_lens_navigate", { ...args, url: origin });
    expect(opened.isError, opened.text).toBe(false);
    const tab = stave.page.locator(`[data-pane-tab-chip="lens:${lensSessionId}"]`);
    await expect(tab).toHaveCount(0);
    const shown = await callStaveMcpTool(endpoint, "stave_lens_set_appearance", { ...args, colorScheme: "dark" });
    expect(shown.isError, shown.text).toBe(false);
    await expect(lensGroup.locator(`[data-pane-tab-chip="lens:${lensSessionId}"]`)).toHaveCount(1);
    await expect(groups).toHaveCount(groupCount);
    await expect(task.locator('xpath=ancestor::*[@role="tab"]')).toHaveAttribute("aria-selected", "true");
    await expect(tab.locator('xpath=ancestor::*[@role="tab"]')).toHaveAttribute("aria-selected", "true");
    const previewGuest = stave.page.locator(`webview[data-lens-session-id="${lensSessionId}"]`);
    await expect(previewGuest).toHaveCSS("opacity", "1");
    await expect(previewGuest).toHaveCSS("pointer-events", "auto");
    if (lensSessionId === "agent-preview-a") {
      await tab.dragTo(task);
      await expect(taskGroup.locator(`[data-pane-tab-chip="lens:${lensSessionId}"]`)).toHaveCount(1);
      await sideTask.click();
    }
    await task.click();
  }
  await stave.page.screenshot({ path: testInfo.outputPath("lens-beside-task.png") });
});
