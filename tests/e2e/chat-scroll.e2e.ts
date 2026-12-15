import { expect, test, type LaunchOptions, type Locator, type Page } from "@playwright/test";
import type { ChatMessage } from "../../src/types/chat";

const BOTTOM_THRESHOLD_PX = 32;

interface ChatScrollHarness {
  providerTurnPrompts: string[];
}

async function installChatScrollHarness(
  page: Page,
  options: {
    alphaTotalMessageCount?: number;
    historicalQuestion?: boolean;
    withThreadActionMetadata?: boolean;
  } = {},
): Promise<ChatScrollHarness> {
  const providerTurnPrompts: string[] = [];
  await page.route("**/api/provider/turn", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-headers": "content-type",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-origin": "*",
        },
      });
      return;
    }

    const payload = request.postDataJSON() as { prompt?: unknown };
    if (typeof payload.prompt === "string") {
      providerTurnPrompts.push(payload.prompt);
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
      },
      body: JSON.stringify({ events: [] }),
    });
  });

  await page.addInitScript(
    ({ alphaTotalMessageCount, historicalQuestion, withThreadActionMetadata }) => {
      const buildMessages = (
        taskId: string,
        count: number,
        providerId: "claude-code" | "codex",
      ): ChatMessage[] =>
        Array.from({ length: count }, (_, index) => {
          const role = index % 2 === 0 ? "user" : "assistant";
          const messageProviderId = withThreadActionMetadata
            ? providerId
            : "claude-code";
          const content = [
            `${taskId} message ${index + 1}`,
            "This deliberately long paragraph wraps across several lines when another panel narrows the conversation surface.",
            "The latest message must remain visible after task tab activation and workspace layout changes.",
          ].join(" ");
          return {
            id: `${taskId}-message-${index + 1}`,
            role,
            model:
              role === "assistant"
                ? messageProviderId === "codex"
                  ? "gpt-5.6-terra"
                  : "claude-sonnet-4-5"
                : "",
            providerId: role === "assistant" ? messageProviderId : "user",
            nativeProviderSessionId:
              role === "assistant" && withThreadActionMetadata
                ? `${providerId}-${taskId}`
                : undefined,
            nativeProviderTurnId:
              role === "assistant" && withThreadActionMetadata
                ? `${providerId}-${taskId}-turn-${Math.ceil((index + 1) / 2)}`
                : undefined,
            content,
            parts: [{ type: "text", text: content }],
          };
        });
      const tasks = [
        {
          id: "task-alpha",
          title: "Alpha Task",
          provider: "claude-code",
          updatedAt: "2026-07-24T08:00:00.000Z",
          unread: false,
        },
        {
          id: "task-beta",
          title: "Beta Task",
          provider: "codex",
          updatedAt: "2026-07-24T08:01:00.000Z",
          unread: false,
        },
      ];
      const messagesByTask = {
        "task-alpha": buildMessages("task-alpha", 36, "claude-code"),
        "task-beta": buildMessages("task-beta", 44, "codex"),
      };
      if (historicalQuestion) {
        messagesByTask["task-alpha"][25].parts.push({
          type: "user_input",
          requestId: "historical-question",
          toolName: "AskUserQuestion",
          state: "input-requested",
          questions: [{
            header: "Confirm",
            question: "Which option?",
            options: [
              { label: "Continue", description: "Continue the example" },
              { label: "Stop", description: "Stop the example" },
            ],
          }],
        });
      }
      const secondaryMessagesByTask = {
        "task-gamma": buildMessages("task-gamma", 40, "codex"),
      };
      const paneState = {
        activeTaskId: "task-alpha",
        tasks,
        messagesByTask,
        messageCountByTask: {
          "task-alpha": alphaTotalMessageCount,
          "task-beta": messagesByTask["task-beta"].length,
        },
        ...(withThreadActionMetadata
          ? {
              providerSessionByTask: {
                "task-alpha": {
                  "claude-code": {
                    nativeSessionId: "claude-code-task-alpha",
                  },
                },
                "task-beta": {
                  codex: { nativeSessionId: "codex-task-beta" },
                },
              },
            }
          : {}),
        openTaskTabIds: ["task-alpha", "task-beta"],
        activeSurface: { kind: "task", taskId: "task-alpha" },
      };
      const secondaryPaneState = {
        activeTaskId: "task-gamma",
        tasks: [
          {
            id: "task-gamma",
            title: "Gamma Task",
            provider: "codex",
            updatedAt: "2026-07-24T08:02:00.000Z",
            unread: false,
          },
        ],
        messagesByTask: secondaryMessagesByTask,
        messageCountByTask: {
          "task-gamma": secondaryMessagesByTask["task-gamma"].length,
        },
        ...(withThreadActionMetadata
          ? {
              providerSessionByTask: {
                "task-gamma": {
                  codex: { nativeSessionId: "codex-task-gamma" },
                },
              },
            }
          : {}),
        openTaskTabIds: ["task-gamma"],
        activeSurface: { kind: "task", taskId: "task-gamma" },
      };

      window.localStorage.setItem(
        "stave:workspace-fallback:v1",
        JSON.stringify([
          {
            id: "ws-main",
            name: "main",
            updatedAt: "2026-07-24T08:01:00.000Z",
            snapshot: paneState,
          },
          {
            id: "ws-secondary",
            name: "secondary",
            updatedAt: "2026-07-24T08:02:00.000Z",
            snapshot: secondaryPaneState,
          },
        ]),
      );
      window.localStorage.setItem(
        "stave-store",
        JSON.stringify({
          state: {
            repositoryPath: "/tmp/stave-project",
            repositoryName: "stave-project",
            workspaces: [
              {
                id: "ws-main",
                name: "main",
                updatedAt: "2026-07-24T08:01:00.000Z",
              },
              {
                id: "ws-secondary",
                name: "secondary",
                updatedAt: "2026-07-24T08:02:00.000Z",
              },
            ],
            activeWorkspaceId: "ws-main",
            workspaceBranchById: {
              "ws-main": "main",
              "ws-secondary": "secondary",
            },
            workspacePathById: {
              "ws-main": "/tmp/stave-project",
              "ws-secondary": "/tmp/stave-project/.stave/workspaces/secondary",
            },
            workspaceDefaultById: {
              "ws-main": true,
              "ws-secondary": false,
            },
            ...paneState,
          },
          version: 0,
        }),
      );
    },
    {
      alphaTotalMessageCount: options.alphaTotalMessageCount ?? 36,
      historicalQuestion: options.historicalQuestion ?? false,
      withThreadActionMetadata: options.withThreadActionMetadata ?? false,
    },
  );

  return { providerTurnPrompts };
}

async function getDistanceFromBottom(message: Locator) {
  return message.evaluate((node) => {
    let parent = node.parentElement;
    while (parent) {
      const overflowY = window.getComputedStyle(parent).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") {
        return parent.scrollHeight - parent.scrollTop - parent.clientHeight;
      }
      parent = parent.parentElement;
    }
    // The task may have remounted between resolving the locator and reading it.
    if (!node.isConnected) return Number.POSITIVE_INFINITY;
    throw new Error("Unable to find the conversation scroll container.");
  });
}

async function expectLatestMessageAtBottom(
  page: Page,
  taskId: string,
  messageCount: number,
) {
  const latestMessage = page.locator(
    `[data-message-id="${taskId}-message-${messageCount}"]`,
  );
  await expect(latestMessage).toBeVisible();
  await expect
    .poll(() => getDistanceFromBottom(latestMessage))
    .toBeLessThanOrEqual(BOTTOM_THRESHOLD_PX);
}

async function waitForSettledList(scroller: Locator) {
  // A wheel can reveal unmeasured rows. Sample the actual resting viewport
  // after the virtual list has applied its scroll correction.
  await scroller.evaluate(async (node) => {
    let previous = "";
    let stableFrames = 0;
    while (stableFrames < 3) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const position = `${node.scrollTop}/${node.scrollHeight}`;
      stableFrames = previous === position ? stableFrames + 1 : 0;
      previous = position;
    }
  });
}

interface ScrollAnchorSnapshot {
  messageId: string;
  offset: number;
}

async function getScrollAnchor(
  scrollContainer: Locator,
): Promise<ScrollAnchorSnapshot | null> {
  return scrollContainer.evaluate((container) => {
    const containerTop = container.getBoundingClientRect().top;
    const anchor = Array.from(
      container.querySelectorAll<HTMLElement>("[data-message-id]"),
    ).find((node) => node.getBoundingClientRect().bottom > containerTop);
    const messageId = anchor?.dataset.messageId;
    if (!anchor || !messageId) {
      return null;
    }
    return {
      messageId,
      offset: Math.round(containerTop - anchor.getBoundingClientRect().top),
    };
  });
}

async function expectScrollAnchor(
  scrollContainer: Locator,
  expected: ScrollAnchorSnapshot,
) {
  await expect
    .poll(
      async () => (await getScrollAnchor(scrollContainer))?.messageId ?? null,
    )
    .toBe(expected.messageId);
  await expect
    .poll(async () => {
      const current = await getScrollAnchor(scrollContainer);
      if (!current) {
        return Number.POSITIVE_INFINITY;
      }
      return Math.abs(current.offset - expected.offset);
    })
    .toBeLessThanOrEqual(4);
}

test("conversation turn rail previews, navigates, and explains provider capabilities", async ({
  page,
}) => {
  await installChatScrollHarness(page, { withThreadActionMetadata: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  const rail = page.getByTestId("conversation-turn-rail");
  const preview = page.getByTestId("conversation-turn-preview");
  const firstTick = rail.locator(
    '[data-turn-rail-message-id="task-alpha-message-12"]',
  );
  const secondTick = rail.locator(
    '[data-turn-rail-message-id="task-alpha-message-14"]',
  );

  await expect(rail).toBeVisible();
  await expect
    .poll(() =>
      rail.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const middle = rect.top + rect.height / 2;
        const hitsRail = (x: number, y: number) =>
          Boolean(
            document
              .elementFromPoint(x, y)
              ?.closest('[data-testid="conversation-turn-rail"]'),
          );
        return {
          gutter: hitsRail(rect.left + 4, middle),
          tick: hitsRail(rect.right - 4, middle),
        };
      }),
    )
    .toEqual({ gutter: false, tick: true });

  await firstTick.hover();
  await expect(preview).toHaveAttribute("data-state", "open");
  await expect(preview).toContainText("task-alpha message 11");
  await expect(firstTick.locator("span")).toHaveAttribute(
    "style",
    "transform: scaleX(1);",
  );
  await expect(secondTick.locator("span")).toHaveAttribute(
    "style",
    "transform: scaleX(0.68);",
  );

  const rollback = preview.getByRole("button", {
    name: "Rollback to here",
  });
  await expect(rollback).toHaveAttribute("aria-disabled", "true");
  await rollback.hover();
  await expect(page.locator('[data-slot="tooltip-content"]')).toContainText(
    "Claude Code does not expose in-place session rollback",
  );

  await firstTick.click();
  await expect(
    page.locator('[data-message-id="task-alpha-message-12"]'),
  ).toBeVisible();
  await expect(firstTick).toHaveAttribute("aria-current", "step");

  await page.mouse.move(0, 0);
  await firstTick.focus();
  await firstTick.press("ArrowDown");
  await expect(secondTick).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    preview.getByRole("button", { name: "Fork here" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toHaveAttribute("data-state", "closed");
  await expect(secondTick).toBeFocused();

  await page
    .locator('[data-pane-tab-chip="task:task-beta"]')
    .filter({ hasText: "Beta Task" })
    .click();
  const codexRail = page.getByTestId("conversation-turn-rail");
  const codexPreview = page.getByTestId("conversation-turn-preview");
  await codexRail.locator("[data-turn-rail-message-id]").nth(1).hover();
  const codexRollback = codexPreview.getByRole("button", {
    name: "Rollback to here",
  });
  await expect(codexRollback).toHaveAttribute("aria-disabled", "false");
  await codexRollback.click();
  const rollbackDialog = page.getByRole("dialog", {
    name: "Roll back to this response?",
  });
  await expect(rollbackDialog).toBeVisible();
  await rollbackDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(rollbackDialog).toBeHidden();
  await expect(codexPreview).toHaveAttribute("data-state", "open");

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedMotionTransitions = await Promise.all([
    codexRail
      .locator("[data-turn-rail-message-id]")
      .nth(1)
      .locator("span")
      .evaluate(
        (element) => window.getComputedStyle(element).transitionProperty,
      ),
    codexPreview.evaluate(
      (element) => window.getComputedStyle(element).transitionProperty,
    ),
  ]);
  expect(reducedMotionTransitions).toEqual(["none", "none"]);
});

test("conversation turn rail visibility is configurable in Chat settings", async ({
  page,
}) => {
  await installChatScrollHarness(page, { withThreadActionMetadata: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  await expect(page.getByTestId("conversation-turn-rail")).toBeVisible();

  await page.getByTestId("open-settings").first().click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Chat", exact: true }).click();

  const railToggle = settings.getByRole("switch", {
    name: "Show conversation turn rail",
  });
  await expect(railToggle).toHaveAttribute("aria-checked", "true");
  await railToggle.click();
  await expect(railToggle).toHaveAttribute("aria-checked", "false");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const persisted = JSON.parse(
          window.localStorage.getItem("stave-store") ?? "{}",
        ) as { state?: { settings?: { showConversationTurnRail?: boolean } } };
        return persisted.state?.settings?.showConversationTurnRail;
      }),
    )
    .toBe(false);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("conversation-turn-rail")).toHaveCount(0);
});

test("submitting a new prompt restores the latest conversation position", async ({
  page,
}) => {
  const { providerTurnPrompts } = await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const scrollContainer = page.getByTestId("conversation-scroll-task-alpha");
  await expectLatestMessageAtBottom(page, "task-alpha", 36);

  await waitForSettledList(scrollContainer);
  await scrollContainer.hover();
  await page.mouse.wheel(0, -1_200);
  await expect
    .poll(() =>
      scrollContainer.evaluate(
        (node) => node.scrollHeight - node.scrollTop - node.clientHeight,
      ),
    )
    .toBeGreaterThan(BOTTOM_THRESHOLD_PX);

  const prompt = page.getByRole("textbox", { name: "Prompt" });
  await prompt.fill("Continue from the latest state");
  await page.getByRole("button", { name: "Send" }).click();

  await expect
    .poll(() => providerTurnPrompts.includes("Continue from the latest state"))
    .toBe(true);
  await expect
    .poll(() =>
      scrollContainer.evaluate(
        (node) => node.scrollHeight - node.scrollTop - node.clientHeight,
      ),
    )
    .toBeLessThanOrEqual(BOTTOM_THRESHOLD_PX);
});

for (const [density, height] of [["regular", 32], ["compact", 28]] as const) {
  test(`inactive tabs use a borderless tint hover and top-bar controls stay aligned (${density})`, async ({ page }) => {
    await checkTopBar(page, density, height);
  });
}

async function checkTopBar(page: Page, density: "regular" | "compact", height: number) {
  await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const inactiveTab = page
    .locator('[data-pane-tab-chip="task:task-beta"]')
    .locator(
      "xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' dv-tab ')][1]",
    );
  await expect(inactiveTab).toHaveClass(/dv-inactive-tab/);
  await page.evaluate((mode) => { document.documentElement.dataset.uiDensity = mode; }, density);
  await page.mouse.move(0, 0);
  const restingStyle = await inactiveTab.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      borderTopWidth: style.borderTopWidth,
      borderRightWidth: style.borderRightWidth,
      borderBottomWidth: style.borderBottomWidth,
      borderLeftWidth: style.borderLeftWidth,
    };
  });
  expect(restingStyle).toMatchObject({
    borderTopWidth: "0px",
    borderRightWidth: "0px",
    borderBottomWidth: "0px",
    borderLeftWidth: "0px",
  });

  await inactiveTab.hover();
  const hoverDiagnostics = await inactiveTab.evaluate((element) => ({
    matchesHover: element.matches(":hover"),
    hoverMedia: window.matchMedia("(hover: hover)").matches,
    pointerMedia: window.matchMedia("(pointer: fine)").matches,
  }));
  expect(hoverDiagnostics).toEqual({
    matchesHover: true,
    hoverMedia: true,
    pointerMedia: true,
  });
  await expect
    .poll(() =>
      inactiveTab.evaluate(
        (element) => window.getComputedStyle(element).backgroundColor,
      ),
    )
    .not.toBe(restingStyle.backgroundColor);
  const hoverStyle = await inactiveTab.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      borderTopWidth: style.borderTopWidth,
      borderRightWidth: style.borderRightWidth,
      borderBottomWidth: style.borderBottomWidth,
      borderLeftWidth: style.borderLeftWidth,
      boxShadow: style.boxShadow,
    };
  });
  expect(hoverStyle).toEqual({
    borderTopWidth: "0px",
    borderRightWidth: "0px",
    borderBottomWidth: "0px",
    borderLeftWidth: "0px",
    boxShadow: "none",
  });

  const fileSearchInput = page.locator("[data-file-search-input]");
  await expect(fileSearchInput).toBeVisible();
  await page.getByRole("textbox", { name: "Prompt" }).focus();
  const fileSearchChrome = await fileSearchInput.evaluate((element) => {
    const wrapper = element.closest<HTMLElement>(
      "[data-slot='command-input-wrapper']",
    );
    if (!wrapper) {
      return null;
    }
    const style = window.getComputedStyle(wrapper);
    const wrapperRect = wrapper.getBoundingClientRect();
    const topBarRect = document
      .querySelector<HTMLElement>("[data-testid='top-bar']")
      ?.getBoundingClientRect();
    const shadowColors = [...style.boxShadow.matchAll(/rgba?\(([^)]+)\)/g)].map(
      (match) => match[1].split(/[\s,/]+/).filter(Boolean),
    );
    const hasVisibleBoxShadow =
      style.boxShadow !== "none" &&
      (shadowColors.length === 0 ||
        shadowColors.some((components) => {
          const alpha = components.length >= 4 ? components.at(-1) : "1";
          return Number(alpha) > 0;
        }));
    return {
      height: style.height,
      borderTopWidth: style.borderTopWidth,
      borderRightWidth: style.borderRightWidth,
      borderBottomWidth: style.borderBottomWidth,
      borderLeftWidth: style.borderLeftWidth,
      hasVisibleBoxShadow,
      rect: {
        x: wrapperRect.x,
        y: wrapperRect.y,
        width: wrapperRect.width,
        height: wrapperRect.height,
      },
      isInsideTopBar: topBarRect
        ? wrapperRect.top >= topBarRect.top &&
          wrapperRect.bottom <= topBarRect.bottom
        : false,
    };
  });
  expect(fileSearchChrome).toMatchObject({
    height: `${height}px`,
    borderTopWidth: "1px",
    borderRightWidth: "1px",
    borderBottomWidth: "1px",
    borderLeftWidth: "1px",
    hasVisibleBoxShadow: false,
    isInsideTopBar: true,
  });

  await fileSearchInput.focus();
  const focusedRect = await fileSearchInput.evaluate((element) => {
    const wrapper = element.closest<HTMLElement>(
      "[data-slot='command-input-wrapper']",
    );
    const rect = wrapper?.getBoundingClientRect();
    return rect
      ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      : null;
  });
  expect(focusedRect).toEqual(fileSearchChrome?.rect);

  await page.getByRole("button", { name: "Open workspace secondary" }).click();
  const createPrButton = page.getByRole("button", { name: "Create PR" });
  await expect(createPrButton).toBeVisible();

  const compactControlRects = await Promise.all([
    page
      .getByRole("button", { name: "Open workspace path actions" })
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { height: rect.height, centerY: rect.y + rect.height / 2 };
      }),
    page
      .getByTestId("top-bar")
      .getByText("secondary", { exact: true })
      .locator("..")
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { height: rect.height, centerY: rect.y + rect.height / 2 };
      }),
    createPrButton.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { height: rect.height, centerY: rect.y + rect.height / 2 };
    }),
    fileSearchInput.evaluate((element) => {
      const wrapper = element.closest<HTMLElement>(
        "[data-slot='command-input-wrapper']",
      );
      const rect = wrapper?.getBoundingClientRect();
      return rect
        ? { height: rect.height, centerY: rect.y + rect.height / 2 }
        : { height: 0, centerY: 0 };
    }),
  ]);
  expect(compactControlRects.map(({ height }) => height)).toEqual([
    height, height, height, height,
  ]);
  const compactControlCenterYs = compactControlRects.map(
    ({ centerY }) => centerY,
  );
  expect(
    Math.max(...compactControlCenterYs) - Math.min(...compactControlCenterYs),
  ).toBeLessThanOrEqual(0.5);
}

test("split task panes keep both conversations visible across focus changes", async ({
  page,
}) => {
  await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const betaTaskTab = page
    .locator('[data-pane-tab-chip="task:task-beta"]')
    .filter({ hasText: "Beta Task" });
  await betaTaskTab.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Split Right" }).click();

  const alphaScrollContainer = page.getByTestId(
    "conversation-scroll-task-alpha",
  );
  const betaScrollContainer = page.getByTestId("conversation-scroll-task-beta");
  await expect(alphaScrollContainer).toBeVisible();
  await expect(betaScrollContainer).toBeVisible();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await expectLatestMessageAtBottom(page, "task-beta", 44);

  await betaScrollContainer.click({ position: { x: 12, y: 12 } });
  await page.waitForTimeout(1_500);
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await expectLatestMessageAtBottom(page, "task-beta", 44);

  await alphaScrollContainer.click({ position: { x: 12, y: 12 } });
  await page.waitForTimeout(1_500);
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await expectLatestMessageAtBottom(page, "task-beta", 44);
});

test("task, workspace, and panel changes preserve reading position while explicit latest intent restores bottom", async ({
  page,
}) => {
  await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const alphaTaskTab = page
    .locator('[data-pane-tab-chip="task:task-alpha"]')
    .filter({ hasText: "Alpha Task" });
  const betaTaskTab = page
    .locator('[data-pane-tab-chip="task:task-beta"]')
    .filter({ hasText: "Beta Task" });
  const primaryWorkspaceButton = page.getByRole("button", {
    name: "Open workspace Default",
  });
  const secondaryWorkspaceButton = page.getByRole("button", {
    name: "Open workspace secondary",
  });
  const alphaScrollContainer = page.getByTestId(
    "conversation-scroll-task-alpha",
  );

  await expect(alphaTaskTab).toBeVisible();
  await expect(betaTaskTab).toBeVisible();
  await expect(primaryWorkspaceButton).toBeVisible();
  await expect(secondaryWorkspaceButton).toBeVisible();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);

  await secondaryWorkspaceButton.click();
  await expectLatestMessageAtBottom(page, "task-gamma", 40);

  await primaryWorkspaceButton.click();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);

  // Explicit bottom intent must survive a full workspace round trip. In the
  // real app, late Virtuoso measurement used to turn that intent off and leave
  // the returning task above its latest message.
  await alphaScrollContainer.hover();
  await page.mouse.wheel(0, -1_200);
  await expect(
    page.getByRole("button", { name: "Scroll to bottom" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Scroll to bottom" }).click();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await secondaryWorkspaceButton.click();
  await expectLatestMessageAtBottom(page, "task-gamma", 40);
  await primaryWorkspaceButton.click();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);

  await page
    .getByTestId("workspace-bar")
    .getByRole("button", { name: "Information" })
    .click();
  await expect(
    page.getByTestId("editor-panel").getByRole("heading", {
      name: "Information",
    }),
  ).toBeVisible();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);

  await betaTaskTab.click();
  await expectLatestMessageAtBottom(page, "task-beta", 44);

  await alphaTaskTab.click();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await page.waitForTimeout(250);

  await alphaScrollContainer.hover();
  await page.mouse.wheel(0, -1_200);
  await expect(
    page.getByRole("button", { name: "Scroll to bottom" }),
  ).toBeVisible();
  await waitForSettledList(alphaScrollContainer);
  const expectedAlphaAnchor = await getScrollAnchor(alphaScrollContainer);
  if (!expectedAlphaAnchor) {
    throw new Error("Unable to capture the scrolled Alpha task anchor.");
  }
  // A fraction of the preceding row can peek in at the top after rounding.
  // Track the same message and its signed offset, including after remeasurement.
  const expectReadingPosition = async () => {
    const error = () => alphaScrollContainer.evaluate((container, anchor) => {
      const row = container.querySelector(`[data-message-id="${CSS.escape(anchor.messageId)}"]`);
      if (!row) return Number.POSITIVE_INFINITY;
      const view = container.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= view.top || rect.top >= view.bottom) return Number.POSITIVE_INFINITY;
      return Math.abs(view.top - rect.top - anchor.offset);
    }, expectedAlphaAnchor);
    await expect.poll(error).toBeLessThanOrEqual(4);
    await page.evaluate(async () => {
      for (let i = 0; i < 10; i++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    });
    expect(await error()).toBeLessThanOrEqual(4);
  };

  await betaTaskTab.click();
  await expectLatestMessageAtBottom(page, "task-beta", 44);

  await alphaTaskTab.click();
  await expectReadingPosition();
  await expect(
    page.getByRole("button", { name: "Scroll to bottom" }),
  ).toBeVisible();

  await secondaryWorkspaceButton.click();
  await expectLatestMessageAtBottom(page, "task-gamma", 40);

  await primaryWorkspaceButton.click();
  await expectReadingPosition();
  await expect(
    page.getByRole("button", { name: "Scroll to bottom" }),
  ).toBeVisible();

  await page
    .getByTestId("workspace-bar")
    .getByRole("button", { name: "Information" })
    .click();
  await expect(page.getByTestId("editor-panel")).toBeHidden();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      }),
  );
  await expect
    .poll(() =>
      alphaScrollContainer.evaluate(
        (node) => node.scrollHeight - node.scrollTop - node.clientHeight,
      ),
    )
    .toBeGreaterThan(BOTTOM_THRESHOLD_PX);
  await expect(
    page.getByRole("button", { name: "Scroll to bottom" }),
  ).toBeVisible();

  await page.keyboard.press("Control+Shift+P");
  const commandPalette = page.getByRole("dialog", {
    name: "Command Palette",
  });
  await commandPalette
    .getByPlaceholder("Find a command, task, workspace, or setting…")
    .fill("Switch Task: Alpha Task");
  await commandPalette
    .getByText("Switch Task: Alpha Task", { exact: true })
    .click();
  await expect(commandPalette).toBeHidden();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
});

test("a handled pending question is not focused again after task switches and message updates", async ({ page }) => {
  await installChatScrollHarness(page, { historicalQuestion: true });
  await page.addInitScript(() => {
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      if (this.getAttribute("data-pending-interaction-request-id") === "historical-question") {
        const root = document.documentElement;
        root.dataset.questionScrolls = String(Number(root.dataset.questionScrolls ?? 0) + 1);
      }
      scrollIntoView.call(this, options);
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const alphaTab = page.locator('[data-pane-tab-chip="task:task-alpha"]');
  const betaTab = page.locator('[data-pane-tab-chip="task:task-beta"]');
  const transcript = page.getByTestId("conversation-scroll-task-alpha");
  const root = page.locator("html");
  const requestQuestionFocus = () => page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    await useAppStore.getState().focusTaskAttention({ taskId: "task-alpha", workspaceId: "ws-main" });
  });

  await betaTab.click();
  await expectLatestMessageAtBottom(page, "task-beta", 44);
  await requestQuestionFocus();
  await expect(root).toHaveAttribute("data-question-scrolls", "1");

  await betaTab.click();
  await expectLatestMessageAtBottom(page, "task-beta", 44);
  await alphaTab.click();
  await expectLatestMessageAtBottom(page, "task-alpha", 36);

  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState((state) => ({
      messagesByTask: {
        ...state.messagesByTask,
        "task-alpha": state.messagesByTask["task-alpha"].map((message) =>
          message.id === "task-alpha-message-36"
            ? { ...message, parts: [{ type: "text", text: "Updated latest message" }] }
            : message,
        ),
      },
    }));
  });
  await expect(transcript.getByText("Updated latest message")).toBeVisible();
  await waitForSettledList(transcript);
  await expect(root).toHaveAttribute("data-question-scrolls", "1");

  await requestQuestionFocus();
  await expect(root).toHaveAttribute("data-question-scrolls", "2");
});

test("a scrollbar gesture that starts near the bottom preserves the reading position across task switches", async ({ page }) => {
  await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const transcript = page.getByTestId("conversation-scroll-task-alpha");
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await waitForSettledList(transcript);
  const firstGap = await transcript.evaluate(async (node) => {
    // Model one scrollbar press followed by browser scroll events. The
    // headless browser need not render a native scrollbar thumb.
    node.dispatchEvent(new PointerEvent("pointerdown", {
      clientX: node.getBoundingClientRect().right - 2,
      pointerType: "mouse",
      bubbles: true,
    }));
    const step = (pixels: number) => new Promise<number>((resolve) => {
      node.addEventListener("scroll", () => {
        const gap = node.scrollHeight - node.clientHeight - node.scrollTop;
        requestAnimationFrame(() => resolve(gap));
      }, { once: true });
      node.scrollTop -= pixels;
    });
    const gap = await step(1);
    await step(900);
    node.dispatchEvent(new PointerEvent("pointerup", {
      pointerType: "mouse",
      bubbles: true,
    }));
    return gap;
  });
  expect(firstGap).toBeGreaterThan(0);
  expect(firstGap).toBeLessThan(BOTTOM_THRESHOLD_PX);
  await expect(page.getByRole("button", { name: "Scroll to bottom" })).toBeVisible();
  await waitForSettledList(transcript);
  const anchor = await getScrollAnchor(transcript);
  if (!anchor) throw new Error("Unable to capture the scrollbar reading position.");

  await page.setViewportSize({ width: 1440, height: 840 });
  await waitForSettledList(transcript);
  await expectScrollAnchor(transcript, anchor);
  await page.locator('[data-pane-tab-chip="task:task-beta"]').click();
  await expectLatestMessageAtBottom(page, "task-beta", 44);
  await page.locator('[data-pane-tab-chip="task:task-alpha"]').click();
  await expectScrollAnchor(transcript, anchor);
});

test("stopping a scroll inside the bottom threshold preserves the reading position across task switches", async ({ page }) => {
  await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const transcript = page.getByTestId("conversation-scroll-task-alpha");
  const distanceFromBottom = () => transcript.evaluate(
    (node) => node.scrollHeight - node.clientHeight - node.scrollTop,
  );
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await waitForSettledList(transcript);
  await transcript.hover();
  await page.mouse.wheel(0, -16);
  await expect.poll(distanceFromBottom).toBeGreaterThan(4);
  await waitForSettledList(transcript);
  const gap = await distanceFromBottom();
  expect(gap).toBeLessThan(BOTTOM_THRESHOLD_PX);
  const anchor = await getScrollAnchor(transcript);
  if (!anchor) throw new Error("Unable to capture the reading position near the bottom.");

  await page.locator('[data-pane-tab-chip="task:task-beta"]').click();
  await expectLatestMessageAtBottom(page, "task-beta", 44);
  await page.locator('[data-pane-tab-chip="task:task-alpha"]').click();
  await expectScrollAnchor(transcript, anchor);
  await expect.poll(async () => Math.abs(await distanceFromBottom() - gap)).toBeLessThanOrEqual(4);
});

test("streamed growth follows a return to the bottom at 110% zoom", async ({ page }) => {
  await page.goto("/tests/e2e/fixtures/conversation-scroll-zoom.html");
  const transcript = page.getByTestId("zoomed-transcript");
  const bottomGap = () => transcript.evaluate(
    (node) => node.scrollHeight - node.clientHeight - node.scrollTop,
  );

  await expect.poll(bottomGap).toBeLessThanOrEqual(2);
  await transcript.hover();
  await page.mouse.wheel(0, -80);
  await expect.poll(bottomGap).toBeGreaterThan(BOTTOM_THRESHOLD_PX);
  await page.mouse.wheel(0, 1_000);
  await expect.poll(bottomGap).toBeLessThanOrEqual(2);
  // The browser has clamped the offset at a fractional CSS pixel.
  expect(await bottomGap()).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Grow output" }).click();
  await expect(transcript.getByText("Additional output")).toBeVisible();
  await expect.poll(bottomGap).toBeLessThanOrEqual(2);
});

const scrollbarTest = test.extend<{}, { launchOptions: LaunchOptions }>({
  launchOptions: [
    { ignoreDefaultArgs: ["--hide-scrollbars"] },
    { scope: "worker", option: true },
  ],
});

scrollbarTest.describe("native transcript scrollbar", () => {
  async function startScrollbarDrag(
    page: Page,
    beforeDrag?: (transcript: Locator) => Promise<void>,
  ) {
    await page.goto("/tests/e2e/fixtures/conversation-scroll-zoom.html");
    const transcript = page.getByTestId("zoomed-transcript");
    // Give the native thumb a stable width even on overlay-scrollbar platforms.
    await page.addStyleTag({
      content: `
        [data-testid="zoomed-transcript"]::-webkit-scrollbar { width: 15px; }
        [data-testid="zoomed-transcript"]::-webkit-scrollbar-thumb { background: black; }
      `,
    });
    const bottomGap = () => transcript.evaluate(
      (node) => node.scrollHeight - node.clientHeight - node.scrollTop,
    );
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);
    const bounds = await transcript.boundingBox();
    if (!bounds) throw new Error("Transcript scrollbar is not visible.");
    const thumbX = bounds.x + bounds.width - 8;
    const thumbY = bounds.y + bounds.height - 16;
    await beforeDrag?.(transcript);
    await page.mouse.move(thumbX, thumbY);
    await page.mouse.down();
    await page.mouse.move(thumbX, thumbY - 44, { steps: 5 });
    await expect.poll(bottomGap).toBeGreaterThan(BOTTOM_THRESHOLD_PX);
    return { transcript, bottomGap, thumbX, thumbY };
  }

  scrollbarTest("follows growth after a long scrollbar drag back to the bottom", async ({ page }) => {
    await page.clock.install();
    const { bottomGap, thumbX, thumbY } = await startScrollbarDrag(page);
    await page.clock.fastForward(1_700);
    await page.mouse.move(thumbX, thumbY, { steps: 5 });
    await page.mouse.up();
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);

    await page.getByRole("button", { name: "Grow output" }).click();
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);
  });

  scrollbarTest("does not resume following on a passive scroll after releasing the scrollbar", async ({ page }) => {
    const { transcript, bottomGap } = await startScrollbarDrag(page);
    await page.mouse.up();
    await transcript.evaluate(async (node) => {
      await new Promise(requestAnimationFrame);
      node.scrollTop = node.scrollHeight;
    });
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);

    await page.getByRole("button", { name: "Grow output" }).click();
    await expect(transcript.getByText("Additional output")).toBeVisible();
    await expect.poll(bottomGap).toBeGreaterThan(BOTTOM_THRESHOLD_PX);
  });

  scrollbarTest("keeps a scrollbar drag that begins during disclosure anchoring", async ({ page }) => {
    await page.clock.install();
    const { bottomGap } = await startScrollbarDrag(page, async (transcript) => {
      const now = await page.evaluate(() => Date.now());
      // Keep the disclosure's hold active until the drag has happened.
      await page.clock.pauseAt(now + 1_000);
      await transcript.evaluate((node) => {
        const content = node.firstElementChild as HTMLElement;
        content.style.position = "relative";
        const trigger = document.createElement("button");
        trigger.textContent = "Collapse details";
        trigger.setAttribute("aria-expanded", "true");
        trigger.style.cssText = "position:absolute;bottom:75px;left:10px";
        trigger.addEventListener("click", () => {
          trigger.setAttribute("aria-expanded", "false");
          content.style.height = "977.5px";
        });
        content.appendChild(trigger);
        trigger.click();
      });
    });
    await page.mouse.up();
    await page.clock.runFor(500);
    await expect.poll(bottomGap).toBeGreaterThan(BOTTOM_THRESHOLD_PX);
  });
});

test("absolute top restores a signed message anchor below the load-older control", async ({
  page,
}) => {
  await installChatScrollHarness(page, { alphaTotalMessageCount: 40 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const alphaTaskTab = page
    .locator('[data-pane-tab-chip="task:task-alpha"]')
    .filter({ hasText: "Alpha Task" });
  const betaTaskTab = page
    .locator('[data-pane-tab-chip="task:task-beta"]')
    .filter({ hasText: "Beta Task" });
  const alphaScrollContainer = page.getByTestId(
    "conversation-scroll-task-alpha",
  );

  const loadOlderButton = page.getByRole("button", {
    name: /^Load older messages \(\d+ remaining\)$/,
  });
  await expect(loadOlderButton).toBeVisible();
  // Wait for the initial bottom restore to settle before sending a trusted
  // wheel gesture. On a warm Vite page, the header can render one frame before
  // the final scroll-to-bottom RAF and otherwise overwrite that gesture.
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  await alphaScrollContainer.hover();
  await page.mouse.wheel(0, -100_000);
  await expect
    .poll(() => alphaScrollContainer.evaluate((node) => node.scrollTop))
    .toBeLessThanOrEqual(1);

  const topAnchor = await getScrollAnchor(alphaScrollContainer);
  expect(topAnchor).not.toBeNull();
  expect(topAnchor!.offset).toBeLessThan(0);

  // Switch immediately after the wheel settles so pending scroll reports
  // cannot overwrite the signed top anchor with recycled Virtuoso rows.
  await betaTaskTab.click();
  await expectLatestMessageAtBottom(page, "task-beta", 44);
  await alphaTaskTab.click();
  await expectScrollAnchor(alphaScrollContainer, topAnchor!);
  await expect(loadOlderButton).toBeVisible();
});

test("task changes preserve a selection and parked drafts exchange without sending", async ({ page }) => {
  const { providerTurnPrompts } = await installChatScrollHarness(page, { withThreadActionMetadata: true });
  await page.setViewportSize({width:1280,height:860});
  await page.goto("/");
  const editor = page.locator("[data-prompt-lexical-editor]:visible").first();
  await expect(editor).toBeVisible();
  await editor.focus();
  await page.keyboard.insertText("alpha");
  await expect(editor).toHaveText("alpha");
  await page.keyboard.press("Shift+ArrowLeft");
  const selection = () => page.evaluate(() => document.getSelection()?.toString());
  await expect.poll(selection).toBe("a");
  const tab = (name:string) => page.locator('[data-pane-tab-chip="task:task-' + name + '"]').first();
  await tab("beta").click();
  await expect(editor).toHaveText("");
  await editor.focus();
  await page.keyboard.insertText("한글");
  await tab("alpha").click();
  await expect(editor).toHaveText("alpha");
  // Switching panels leaves keyboard focus on the selected tab until the
  // user returns to the editor.
  await editor.focus();
  await expect.poll(selection).toBe("a");
  await page.keyboard.insertText("Z");
  await expect(editor).toHaveText("alphZ");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toHaveText("alpha");
  const menu = page.getByRole("button",{name:"Drafts and recent models"});
  await menu.click();
  await page.getByText("Set aside until you close the window",{exact:true}).click();
  await expect(editor).toHaveText("");
  await editor.focus();
  await page.keyboard.insertText("temporary");
  await menu.click();
  await page.getByText("Swap with saved draft",{exact:true}).click();
  await expect(editor).toHaveText("alpha");
  await menu.click();
  await page.getByText("Swap with saved draft",{exact:true}).click();
  await expect(editor).toHaveText("temporary");
  await tab("beta").click();
  await expect(editor).toHaveText("한글");
  expect(providerTurnPrompts).toEqual([]);
});

test("a late image above the viewport leaves the reading line in place", async ({ page }) => {
  await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/");
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  const scroller = page.getByTestId("conversation-scroll-task-alpha");
  await scroller.hover();
  await page.mouse.wheel(0, -1200);
  await expect(page.getByRole("button", { name: "Scroll to bottom" })).toBeVisible();
  // Let the wheel gesture settle and the virtual list finish measuring the
  // new window before loading content into a previously measured row.
  await waitForSettledList(scroller);
  const anchor = await getScrollAnchor(scroller);
  if (!anchor) throw new Error("Missing visible message");
  await scroller.evaluate(async (container) => {
    const top = container.getBoundingClientRect().top;
    const previous = [...container.querySelectorAll("[data-message-id]")]
      .filter((node) => node.getBoundingClientRect().bottom <= top).at(-1);
    if (!previous) throw new Error("Expected a mounted message above the viewport");
    const image = new Image();
    previous.append(image);
    image.src = "data:image/svg+xml," + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"></svg>',
    );
    await image.decode();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  await expectScrollAnchor(scroller, anchor);
});

test("quoting passages keeps their source and selection order without sending", async ({ page }) => {
  const { providerTurnPrompts } = await installChatScrollHarness(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expectLatestMessageAtBottom(page, "task-alpha", 36);
  for (const number of [36, 34]) {
    const row = page.locator(`[data-message-id="task-alpha-message-${number}"]`);
    await row.hover();
    await row.locator("p").first().evaluate((paragraph) => {
      const node = paragraph.firstChild!;
      document.getSelection()?.setBaseAndExtent(node, 0, node, "task-alpha".length);
    });
    await row.getByRole("button", { name: "Quote selection or full answer in the next message" }).click();
  }
  const quotes = page.locator('[title*="Alpha Task · Reply"]');
  await expect(quotes).toHaveCount(2);
  await expect(quotes.nth(0)).toHaveAttribute("title", "> Alpha Task · Reply task-alpha-message-36\n> task-alpha");
  await expect(quotes.nth(1)).toHaveAttribute("title", "> Alpha Task · Reply task-alpha-message-34\n> task-alpha");
  await quotes.first().getByRole("button").click();
  await expect(quotes).toHaveCount(1);
  await expect(quotes.first()).toHaveAttribute("title", /message-34/);
  expect(providerTurnPrompts).toEqual([]);
});

test("conversation turn rail skips unchanged previews during streaming", async ({ page }) => {
  await installChatScrollHarness(page, { withThreadActionMetadata: true });
  await page.goto("/");
  const last = page.locator('[data-turn-rail-message-id="task-alpha-message-36"]');
  await expect(last).toHaveAttribute("aria-label", /task-alpha message 36/);
  await waitForSettledList(page.getByTestId("conversation-scroll-task-alpha"));
  const labels = await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const { i18n } = await import("/src/i18n/index.ts");
    const original = i18n.t;
    let count = 0;
    i18n.t = function (key, ...args) {
      if (String(key).startsWith("session:conversationTurnRail.positionLabel")) count++;
      return original.call(i18n, key, ...args);
    };
    const update = async (prefix: string) => {
      const tasks = useAppStore.getState().messagesByTask;
      const messages = tasks["task-alpha"].slice();
      const last = messages.at(-1);
      const content = prefix + last.content + " extra text";
      messages[messages.length - 1] = { ...last, content, parts: [{ type: "text", text: content }] };
      useAppStore.setState({ messagesByTask: { ...tasks, "task-alpha": messages } });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };
    try {
      for (let i = 0; i < 5; i++) await update("");
      const unchanged = count;
      await update("Updated preview ");
      return { unchanged, changed: count - unchanged };
    } finally {
      i18n.t = original;
    }
  });
  expect(labels.unchanged).toBe(0);
  expect(labels.changed).toBeGreaterThan(0);
  await expect(last).toHaveAttribute("aria-label", /Updated preview/);
});

test("a delayed paste returns to its original draft without moving text across tasks", async ({ page }) => {
  await installChatScrollHarness(page);
  await page.goto("/");
  const editor = page.locator("[data-prompt-lexical-editor]:visible").first();
  const switchTo = (name: string) => page.locator('[data-pane-tab-chip="task:task-' + name + '"]').first().click();
  await editor.focus();
  await page.keyboard.insertText("original");
  await editor.evaluate((element) => {
    const originalRead = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (file) {
      FileReader.prototype.readAsDataURL = originalRead;
      document.addEventListener("finish-image", () => originalRead.call(this, file), { once: true });
      document.body.dataset.readPending = "yes";
    };
    const data = new DataTransfer();
    data.items.add(new File(["image"], "delayed.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.locator("body")).toHaveAttribute("data-read-pending", "yes");
  await switchTo("beta");
  await expect(editor).toHaveText("");
  await editor.focus();
  await page.keyboard.insertText("second");
  await page.getByRole("button", { name: "Open workspace secondary" }).click();
  await expect(page.getByTestId("conversation-scroll-task-gamma")).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("finish-image")));
  await expect.poll(() => page.evaluate(async () => {
    const path = "/src/store/app.store.ts";
    const { useAppStore } = await import(path);
    const state = useAppStore.getState();
    const drafts = state.workspaceRuntimeCacheById["ws-main"]?.promptDraftByTask ?? {};
    return ["task-alpha", "task-beta"].map(id => drafts[id]?.attachments.length ?? 0);
  })).toEqual([1, 0]);
  await page.getByRole("button", { name: "Open workspace Default" }).click();
  await expect(editor).toHaveText("second");
  await switchTo("alpha");
  await expect(editor).toHaveText("original");
});

test("idle compaction only dispatches once for an opted-in idle native task", async ({ page }) => {
  await installChatScrollHarness(page, { withThreadActionMetadata: true });
  await page.goto("/");
  await page.locator('[data-pane-tab-chip="task:task-beta"]').first().click();
  await expect(page.getByTestId("conversation-scroll-task-beta")).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/store/app.store.ts";
    const { useAppStore: store } = await import(path);
    const s = store.getState();
    const id = "task-beta";
    const messages = s.messagesByTask[id].slice();
    messages[messages.length - 1] = { ...messages.at(-1), providerId: "codex", role: "assistant",
      nativeProviderSessionId: "test-session", completedAt: new Date().toISOString(),
      usage: { inputTokens: 90000, outputTokens: 1000, contextUsedPercent: 91, contextWindowTokens: 100000, contextUsedTokens: 91000 } };
    store.setState({
      settings: { ...s.settings, autoRoutingEnabled: false, codexAccountProfileId: "system-default" },
      providerSessionByTask: { ...s.providerSessionByTask, [id]: { codex: "test-session" } },
      messagesByTask: { ...s.messagesByTask, [id]: messages },
      sendUserMessage: async (input) => {
        if (input.idleCompact?.isCurrent() && input.taskId === id && input.preservePromptDraft)
          document.body.dataset.compacts = (document.body.dataset.compacts ?? "") + input.content;
        return { status: "started" };
      },
    });
  });
  const trigger = page.getByRole("button", { name: /91,000/ });
  await trigger.click();
  const schedule = page.getByRole("button", { name: /Compact once/ });
  await expect(schedule).toBeVisible();
  await page.clock.install();
  await schedule.click();
  await page.clock.fastForward(12000);
  await page.keyboard.press("Escape");
  await page.clock.fastForward(5000);
  await expect(page.locator("body")).not.toHaveAttribute("data-compacts");
  await page.clock.fastForward(11000);
  await expect(page.locator("body")).toHaveAttribute("data-compacts", "/compact");
  await page.clock.fastForward(20000);
  await expect(page.locator("body")).toHaveAttribute("data-compacts", "/compact");
});
