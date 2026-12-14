import { expect, test, type Locator, type Page } from "@playwright/test";
import { openBridge, seedBridgeScale } from "./bridge-scale.fixture";

async function measureTextContrast(locator: Locator) {
  return locator.evaluate((element) => {
    const style = window.getComputedStyle(element);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) {
      return 0;
    }
    const readColor = (value: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const luminance = (channels: number[]) => {
      const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045
          ? normalized / 12.92
          : ((normalized + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const foreground = luminance(readColor(style.color));
    const background = luminance(readColor(style.backgroundColor));
    return (
      (Math.max(foreground, background) + 0.05) /
      (Math.min(foreground, background) + 0.05)
    );
  });
}

test("Bridge keeps durable needs actionable across cold workspace state", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    const repositoryPath = "/tmp/stave-bridge-needs";
    const workspaceId = "ws-bridge-needs";
    const taskId = "task-bridge-needs";
    // The finished result belongs to its own task: a result on a task whose
    // newer turn is running is superseded and asks for nothing.
    const reviewTaskId = "task-bridge-review";
    const workspaceSnapshot = {
      activeTaskId: taskId,
      openTaskTabIds: [taskId, reviewTaskId],
      activeSurface: { kind: "task", taskId },
      tasks: [
        {
          id: taskId,
          title: "Bridge fixture",
          provider: "codex",
          updatedAt: "2026-07-26T01:00:00.000Z",
          unread: false,
          archivedAt: null,
        },
        {
          id: reviewTaskId,
          title: "Review summary",
          provider: "codex",
          updatedAt: "2026-07-26T01:05:00.000Z",
          unread: false,
          archivedAt: null,
        },
      ],
      messagesByTask: {
        [taskId]: [
          {
            id: "message-approval",
            role: "assistant",
            model: "gpt-5",
            providerId: "codex",
            content: "",
            startedAt: "2026-07-26T01:09:00.000Z",
            parts: [
              {
                type: "approval",
                toolName: "Bash",
                description:
                  "Run the production deployment after the verification checks pass.",
                requestId: "approval-deploy",
                state: "approval-requested",
              },
            ],
          },
        ],
      },
      activeTurnIdsByTask: { [taskId]: "turn-approval" },
    };

    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify([
        {
          id: workspaceId,
          name: "bridge-needs",
          updatedAt: "2026-07-26T01:00:00.000Z",
          snapshot: workspaceSnapshot,
        },
      ]),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath,
          repositoryName: "stave-bridge-needs",
          workspaces: [
            {
              id: workspaceId,
              name: "bridge-needs",
              updatedAt: "2026-07-26T01:00:00.000Z",
            },
          ],
          activeWorkspaceId: workspaceId,
          workspaceBranchById: { [workspaceId]: "main" },
          workspacePathById: { [workspaceId]: repositoryPath },
          workspaceDefaultById: { [workspaceId]: true },
          ...workspaceSnapshot,
        },
        version: 0,
      }),
    );
    window.localStorage.setItem(
      "stave:notifications-fallback:v1",
      JSON.stringify([
        {
          id: "notification-result",
          kind: "task.turn_completed",
          title: "Review summary",
          body: "The provider turn completed.",
          repositoryPath,
          repositoryName: "stave-bridge-needs",
          workspaceId,
          workspaceName: "bridge-needs",
          taskId: reviewTaskId,
          taskTitle: "Review summary",
          turnId: "turn-result",
          providerId: "codex",
          action: null,
          payload: {},
          createdAt: "2026-07-26T01:05:00.000Z",
          readAt: null,
          resolvedAt: null,
          expiresAt: null,
        },
        {
          id: "notification-approval",
          kind: "task.approval_requested",
          title: "Approve deployment",
          body: "Allow the deployment command.",
          repositoryPath,
          repositoryName: "stave-bridge-needs",
          workspaceId,
          workspaceName: "bridge-needs",
          taskId,
          taskTitle: "Approve deployment",
          turnId: "turn-approval",
          providerId: "codex",
          action: {
            type: "approval",
            requestId: "approval-deploy",
            messageId: "message-approval",
          },
          payload: {},
          createdAt: "2026-07-26T01:10:00.000Z",
          readAt: "2026-07-26T01:11:00.000Z",
          resolvedAt: null,
          expiresAt: null,
        },
      ]),
    );

    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: {
        streamTurn: async () => [],
      },
      terminal: {
        runCommand: async () => ({
          ok: true,
          code: 0,
          stdout: "",
          stderr: "",
        }),
      },
      sourceControl: {
        getStatus: async () => ({
          ok: true,
          branch: "main",
          items: [],
          hasConflicts: false,
          stderr: "",
        }),
        getHistory: async () => ({ ok: true, items: [], stderr: "" }),
      },
    };
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page
    .getByTestId("top-bar")
    .getByRole("button", { name: "Open Bridge" })
    .click();

  const bridge = page.locator("[data-bridge]");
  await expect(bridge.locator('[data-bridge-filter="all"]')).toContainText("2");
  await expect(bridge.locator('[data-bridge-filter="attention"]')).toContainText("1");
  await expect(bridge.locator('[data-bridge-filter="results"]')).toContainText("1");
  await bridge.locator('[data-bridge-filter="attention"]').click();
  const approval = bridge.locator("[data-bridge-row]").filter({ hasText: "Bridge fixture" });
  await approval.click();
  const detail = bridge.locator("[data-bridge-detail]");
  await expect(detail).toContainText("This request was already answered or expired.");
  await expect(detail.getByRole("button", { name: "Allow once" })).toHaveCount(0);
  await expect(detail).toBeVisible();
  await expect(approval).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("bridge-details.png") });
  await page.setViewportSize({ width: 400, height: 800 });
  await expect(approval).toBeHidden();
  await expect(detail).toBeVisible();
  expect(await detail.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await detail.getByRole("button", { name: "Back to list" }).click();
  await expect(approval).toBeFocused();
  await bridge.locator('[data-bridge-filter="results"]').click();
  await expect(bridge.locator("[data-bridge-row]").filter({ hasText: "Review summary" })).toBeVisible();
  await expect(approval).toHaveCount(0);
  await expect(bridge.getByRole("button", { name: "Back to board" })).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Board layout" })).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(detail).toContainText("Review summary");
  await expect(detail.getByRole("button", { name: "Mark reviewed" })).toBeVisible();
  expect(await measureTextContrast(detail.locator("h2"))).toBeGreaterThanOrEqual(4.5);
});

async function openBridgeRequests(page: Page) {
  await page.addInitScript(() => {
    const repositoryPath = "/tmp/stave-bridge-rows";
    const workspaces = ["ws-rows-one", "ws-rows-two", "ws-rows-three"].map(
      (id, index) => ({
        id,
        name: ["deploy", "docs", "search"][index]!,
        updatedAt: "2026-10-22T01:00:00.000Z",
      }),
    );
    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify(
        workspaces.map((workspace) => ({
          ...workspace,
          snapshot: { activeTaskId: "", tasks: [], messagesByTask: {} },
        })),
      ),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath,
          repositoryName: "stave-bridge-rows",
          workspaces,
          activeWorkspaceId: "ws-rows-one",
          workspaceBranchById: Object.fromEntries(
            workspaces.map((workspace) => [workspace.id, workspace.name]),
          ),
          workspacePathById: Object.fromEntries(
            workspaces.map((workspace) => [workspace.id, repositoryPath]),
          ),
          workspaceDefaultById: { "ws-rows-one": true },
          activeTaskId: "",
          tasks: [],
          messagesByTask: {},
        },
        version: 0,
      }),
    );
    const sent: Array<Record<string, unknown>> = [];
    (window as unknown as { __bridgeAnswers: typeof sent }).__bridgeAnswers = sent;
    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: {
        streamTurn: async () => [],
        respondApproval: async (args: Record<string, unknown>) => {
          sent.push({ kind: "approval", ...args });
          return { ok: true };
        },
        respondUserInput: async (args: Record<string, unknown>) => {
          sent.push({ kind: "user-input", ...args });
          return { ok: true };
        },
      },
      terminal: {
        runCommand: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }),
      },
      sourceControl: {
        getStatus: async () => ({
          ok: true,
          branch: "main",
          items: [],
          hasConflicts: false,
          stderr: "",
        }),
        getHistory: async () => ({ ok: true, items: [], stderr: "" }),
      },
    };
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByTestId("top-bar").waitFor();
  // One request per workspace, each in a running turn: the open workspace's
  // own session, and two workspaces another surface already loaded.
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const { createEmptyWorkspaceState } = await import(
      "/src/store/workspace-session-state.ts"
    );
    const task = (id: string, title: string) => ({
      id,
      title,
      provider: "codex" as const,
      updatedAt: "2026-10-22T01:00:00.000Z",
      unread: false,
      archivedAt: null,
    });
    const message = (id: string, turnId: string, part: Record<string, unknown>) => ({
      id,
      role: "assistant" as const,
      model: "gpt-5.5",
      providerId: "codex" as const,
      content: "",
      turnId,
      parts: [part],
    });
    const cached = (taskValue: ReturnType<typeof task>, messages: unknown[], turnId: string) => ({
      ...createEmptyWorkspaceState(),
      nativeSessionReadyByTask: {},
      tasks: [taskValue],
      activeTaskId: taskValue.id,
      messagesByTask: { [taskValue.id]: messages },
      activeTurnIdsByTask: { [taskValue.id]: turnId },
    });
    // The browser build lists only the worktrees it can find, so the three
    // workspaces are restated after hydration.
    useAppStore.setState({
      workspaces: [
        { id: "ws-rows-one", name: "deploy", updatedAt: "2026-10-22T01:00:00.000Z" },
        { id: "ws-rows-two", name: "docs", updatedAt: "2026-10-22T01:00:00.000Z" },
        { id: "ws-rows-three", name: "search", updatedAt: "2026-10-22T01:00:00.000Z" },
      ],
      tasks: [task("task-deploy", "Ship the release")],
      activeTaskId: "task-deploy",
      messagesByTask: {
        "task-deploy": [
          message("m-deploy", "turn-deploy", {
            type: "approval",
            requestId: "approval-deploy",
            toolName: "Bash",
            description: "Publish the release build",
            input: "bun run lint &&\nbun run typecheck &&\nbun test &&\nbun run build &&\nbun run release",
            state: "approval-requested",
          }),
        ],
      },
      activeTurnIdsByTask: { "task-deploy": "turn-deploy" },
      taskWorkspaceIdById: {
        "task-deploy": "ws-rows-one",
        "task-docs": "ws-rows-two",
        "task-search": "ws-rows-three",
      },
      workspaceRuntimeCacheById: {
        "ws-rows-two": cached(
          task("task-docs", "Rewrite the setup guide"),
          [
            message("m-docs", "turn-docs", {
              type: "user_input",
              requestId: "question-docs",
              toolName: "AskUserQuestion",
              state: "input-requested",
              questions: [
                {
                  question: "Which audience should the guide target?",
                  header: "Audience",
                  options: [
                    { label: "New users" },
                    { label: "Maintainers" },
                  ],
                },
              ],
            }),
          ],
          "turn-docs",
        ),
        "ws-rows-three": cached(
          task("task-search", "Tune the search index"),
          [
            message("m-search", "turn-search", {
              type: "approval",
              requestId: "approval-search",
              toolName: "Bash",
              description: "Drop the stale index",
              input: "rm -rf .cache/search",
              state: "approval-requested",
            }),
          ],
          "turn-search",
        ),
      },
    });
  });
  await page
    .getByTestId("top-bar")
    .getByRole("button", { name: "Open Bridge" })
    .click();

}

test("Bridge exposes the whole approval command even with larger text", async ({ page }) => {
  await openBridgeRequests(page);
  const bridge = page.locator("[data-bridge]");
  await bridge.locator("[data-bridge-row]").filter({ hasText: "Ship the release" }).click();
  const command = bridge.locator("[data-bridge-detail] dd").filter({ hasText: "bun run release" });
  await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
  for (const width of [1440, 760]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(command).toBeVisible();
    await expect(command).toHaveCSS("white-space", "pre-wrap");
    const geometry = await command.evaluate((node) => ({
      lines: node.textContent?.split("\n").length,
      clipped: node.scrollHeight - node.clientHeight,
      overflow: node.scrollWidth - node.clientWidth,
    }));
    expect(geometry.lines).toBe(5);
    expect(geometry.clipped).toBeLessThanOrEqual(1);
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    await expect(bridge.getByRole("button", { name: "Allow once" })).toBeVisible();
  }
});

test("Bridge keeps an answer with the original request across rows and filters", async ({ page }) => {
  await openBridgeRequests(page);
  const bridge = page.locator("[data-bridge]");
  const docs = bridge.locator("[data-bridge-row]").filter({ hasText: "Rewrite the setup guide" });
  const detail = bridge.locator("[data-bridge-detail]");
  await bridge.locator('[data-bridge-filter="attention"]').click();
  await docs.click();
  const audience = detail.getByRole("radio", { name: /Maintainers/ });
  await detail.getByText("Maintainers", { exact: true }).click();
  await bridge.locator("[data-bridge-row]").filter({ hasText: "Ship the release" }).click();
  await expect(audience).toHaveCount(0);
  await bridge.locator('[data-bridge-filter="all"]').click();
  await docs.click();
  await expect(audience).toBeChecked();
});

test("Bridge filters workspace PRs without counting them as requests or showing an empty match", async ({ page }) => {
  await openBridgeRequests(page);
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState({
      workspacePrInfoById: {
        "ws-rows-one": { pr: null, derived: "checks_failed", lastFetched: Date.now() },
        "ws-rows-two": { pr: null, derived: "ready_to_merge", lastFetched: Date.now() },
      },
    });
  });
  const bridge = page.locator("[data-bridge]");
  const prs = bridge.locator('[data-bridge-source="pr"]');
  await bridge.locator('[data-bridge-filter="results"]').click();
  await expect(prs).toHaveCount(2);
  const empty = bridge.getByText("No conversations match.");
  await expect(empty).toHaveCount(0);
  await bridge.locator('[data-bridge-filter="attention"]').click();
  await expect(prs).toHaveCount(0);
  await bridge.locator('[data-bridge-filter="problems"]').click();
  await expect(prs).toHaveCount(1);
  await expect(prs).toContainText("Checks failed");
  await expect(prs).toContainText("deploy");
  await bridge.getByRole("textbox").fill("docs");
  await expect(prs).toHaveCount(0);
  await expect(empty).toBeVisible();
  await bridge.getByRole("textbox").fill("DEPLOY");
  await expect(prs).toBeVisible();
  await expect(empty).toHaveCount(0);
});

test("Bridge quick replies belong to one task and turn", async ({ page }) => {
  await openBridgeRequests(page);
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState({ messagesByTask: { "task-deploy": [] } });
  });
  const bridge = page.locator("[data-bridge]");
  await bridge.locator('[data-bridge-filter="all"]').click();
  const deploy = bridge.locator("[data-bridge-row]").filter({ hasText: "Ship the release" });
  const input = bridge.locator("[data-bridge-detail] textarea");
  await deploy.click();
  await input.fill("Verify staging before deploying");
  await bridge.locator("[data-bridge-row]").filter({ hasText: "Tune the search index" }).click();
  await deploy.click();
  await expect(input).toHaveValue("Verify staging before deploying");
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState({ activeTurnIdsByTask: { "task-deploy": "turn-next" } });
  });
  await expect(input).toHaveValue("");
});

test("returning to Bridge during a pending quick reply cannot submit it twice", async ({ page }) => {
  await openBridgeRequests(page);
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState({
      messagesByTask: { "task-deploy": [] },
      sendUserMessage: () => new Promise((resolve) => {
        window.addEventListener("finish-queue", () => resolve({ status: "queued", taskId: "task-deploy", workspaceId: "ws-rows-one" }), { once: true });
      }),
    });
  });
  const bridge = page.locator("[data-bridge]");
  await bridge.locator('[data-bridge-filter="all"]').click();
  const deploy = bridge.locator("[data-bridge-row]").filter({ hasText: "Ship the release" });
  const input = bridge.locator("[data-bridge-detail] textarea");
  await deploy.click();
  await input.fill("Verify staging before deploying");
  const queue = bridge.getByRole("button", { name: "Queue next" });
  await queue.click();
  await expect(input).toBeDisabled();
  await bridge.locator("[data-bridge-row]").filter({ hasText: "Tune the search index" }).click();
  await deploy.click();
  await expect(input).toBeDisabled();
  await expect(queue).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-queue")));
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue("");
});

test("Bridge answers three workspaces in place without switching tasks", async ({ page }) => {
  await openBridgeRequests(page);
  const bridge = page.locator("[data-bridge]");
  const detail = bridge.locator("[data-bridge-detail]");
  const rows = bridge.locator("[data-bridge-row]");
  await expect(bridge.locator('[data-bridge-filter="all"]')).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(3);
  await expect(detail).toBeVisible();
  await expect(detail.locator("[data-task-execution-summary]")).toHaveCount(0);
  await rows.filter({ hasText: "Rewrite the setup guide" }).click();
  await detail.getByText("Maintainers", { exact: true }).click();
  await detail.getByRole("button", { name: "Continue" }).click();
  await expect(bridge.locator('[data-bridge-filter="attention"]')).toContainText("2");
  await rows.filter({ hasText: "Ship the release" }).click();
  await detail.getByRole("button", { name: "Allow once" }).click();
  await expect(bridge.locator('[data-bridge-filter="attention"]')).toContainText("1");
  await detail.getByRole("button", { name: "Next request" }).click();
  await expect(detail).toContainText("Tune the search index");
  await detail.getByRole("button", { name: "Deny" }).click();
  await expect(bridge.locator('[data-bridge-filter="attention"]')).toContainText("0");
  const sent = await page.evaluate(
    () => (window as unknown as { __bridgeAnswers: unknown[] }).__bridgeAnswers,
  );
  expect(sent).toEqual([
    {
      kind: "user-input",
      turnId: "turn-docs",
      requestId: "question-docs",
      answers: { "Which audience should the guide target?": "Maintainers" },
    },
    { kind: "approval", turnId: "turn-deploy", requestId: "approval-deploy", approved: true },
    { kind: "approval", turnId: "turn-search", requestId: "approval-search", approved: false },
  ]);
  // Each task records the answer exactly as if it had been given there, and
  // Bridge never switched the workspace.
  const recorded = await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const state = useAppStore.getState();
    return {
      activeWorkspaceId: state.activeWorkspaceId,
      deploy: state.messagesByTask["task-deploy"]?.[0]?.parts[0],
      docs: state.workspaceRuntimeCacheById["ws-rows-two"]?.messagesByTask["task-docs"]?.[0]?.parts[0],
      search: state.workspaceRuntimeCacheById["ws-rows-three"]?.messagesByTask["task-search"]?.[0]?.parts[0],
    };
  });
  expect(recorded.activeWorkspaceId).toBe("ws-rows-one");
  expect(recorded.deploy).toMatchObject({ state: "approval-responded" });
  expect(recorded.search).toMatchObject({ state: "output-denied" });
  expect(recorded.docs).toMatchObject({
    state: "input-responded",
    answers: { "Which audience should the guide target?": "Maintainers" },
  });
});

test("Bridge advances through ten distinct approvals without leaving the list", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const repositoryPath = "/tmp/stave-bridge-inbox";
    const workspace = { id: "ws-inbox", name: "inbox", updatedAt: "2026-10-22T01:00:00.000Z" };
    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify([{ ...workspace, snapshot: { activeTaskId: "", tasks: [], messagesByTask: {} } }]),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath,
          repositoryName: "stave-bridge-inbox",
          workspaces: [workspace],
          activeWorkspaceId: workspace.id,
          workspaceBranchById: { [workspace.id]: "main" },
          workspacePathById: { [workspace.id]: repositoryPath },
          workspaceDefaultById: { [workspace.id]: true },
          activeTaskId: "",
          tasks: [],
          messagesByTask: {},
        },
        version: 0,
      }),
    );
    // A finished turn nobody has read yet: the same entry in the bell and Bridge.
    window.localStorage.setItem(
      "stave:notifications-fallback:v1",
      JSON.stringify([
        {
          id: "notification-result",
          kind: "task.turn_completed",
          title: "Summarize the release",
          body: "The provider turn completed.",
          repositoryPath,
          repositoryName: "stave-bridge-inbox",
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          taskId: "task-summary",
          taskTitle: "Summarize the release",
          turnId: "turn-summary",
          providerId: "codex",
          action: null,
          payload: {},
          createdAt: "2026-10-22T00:50:00.000Z",
          readAt: null,
          resolvedAt: null,
          expiresAt: null,
        },
      ]),
    );
    const sent: unknown[] = [];
    (window as unknown as { __bridgeAnswers: unknown[] }).__bridgeAnswers = sent;
    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: {
        streamTurn: async () => [],
        respondApproval: async (args: unknown) => {
          sent.push(args);
          return { ok: true };
        },
      },
      terminal: {
        runCommand: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }),
      },
      sourceControl: {
        getStatus: async () => ({ ok: true, branch: "main", items: [], hasConflicts: false, stderr: "" }),
        getHistory: async () => ({ ok: true, items: [], stderr: "" }),
      },
    };
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByTestId("top-bar").waitFor();
  // Ten tasks, each blocked on an approval in a running turn.
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const ids = Array.from({ length: 10 }, (_, index) => index + 1);
    useAppStore.setState({
      tasks: ids.map((index) => ({
        id: `task-${index}`,
        title: `Release step ${index}`,
        provider: "codex" as const,
        updatedAt: "2026-10-22T01:00:00.000Z",
        unread: false,
        archivedAt: null,
      })),
      activeTaskId: "task-1",
      messagesByTask: Object.fromEntries(
        ids.map((index) => [
          `task-${index}`,
          [
            {
              id: `message-${index}`,
              role: "assistant" as const,
              model: "gpt-5.5",
              providerId: "codex" as const,
              content: "",
              turnId: `turn-${index}`,
              parts: [
                {
                  type: "approval" as const,
                  requestId: `approval-${index}`,
                  toolName: "Bash",
                  description: `Run release step ${index}`,
                  state: "approval-requested" as const,
                },
              ],
            },
          ],
        ]),
      ),
      activeTurnIdsByTask: Object.fromEntries(ids.map((index) => [`task-${index}`, `turn-${index}`])),
    } as never);
  });
  await page.getByTestId("top-bar").getByRole("button", { name: "Open Bridge" }).click();
  const bridge = page.locator("[data-bridge]");
  const filter = bridge.locator('[data-bridge-filter="attention"]');
  await expect(filter).toContainText("10");
  await filter.click();
  const rows = bridge.locator("[data-bridge-row]");
  await expect(rows).toHaveCount(10);
  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows.first()).toBeFocused();
  const detail = bridge.locator("[data-bridge-detail]");
  for (let answered = 0; answered < 10; answered += 1) {
    await detail.getByRole("button", { name: "Allow once" }).press("Enter");
    await expect(filter).toHaveText("Attention " + (9 - answered));
    if (answered < 9) await detail.getByRole("button", { name: "Next request" }).press("Enter");
  }
  const sent = await page.evaluate(
    () => (window as unknown as { __bridgeAnswers: { requestId: string }[] }).__bridgeAnswers,
  );
  expect(sent).toHaveLength(10);
  expect(new Set(sent.map((answer) => answer.requestId)).size).toBe(10);
});

test("a read result past the first 200 retains its evidence and sends one follow-up to its own task", async ({ page }) => {
  await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 102 });
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const data = Array.from({ length: 204 }, (_, i) => {
      const id = "scale-" + String(i).padStart(4, "0");
      const repository = Math.floor(i / 102);
      const createdAt = new Date(1700000000000 + i * 1000).toISOString();
      return { id, repositoryPath: "/tmp/bridge-scale/repository-" + repository, repositoryName: "Project",
        workspaceId: "scale-workspace-" + repository, workspaceName: "Review", taskId: id, taskTitle: id,
        turnId: "turn-" + i, outcome: "completed", createdAt, reviewedAt: createdAt,
        summary: "Summary " + i, evidence: { messageId: "m-" + i, providerId: "codex", model: "test",
          answer: "Verified evidence for " + id, answerTruncated: false, files: [], filesTruncated: false } };
    });
    localStorage.setItem("stave:result-reviews:v1", JSON.stringify(data));
    const sends: unknown[] = [];
    Object.assign(window, { bridgeTestSends: sends });
    useAppStore.setState({ messagesByTask: { "scale-0000": [] }, sendUserMessage: async (args) => {
      sends.push(args);
      return { status: "started" };
    } });
  });
  const { bridge, search, detail, rows } = await openBridge(page, 204);
  const results = bridge.locator('[data-bridge-filter="results"]');
  await expect(results).toHaveText("Results 204");
  await results.click();
  await expect(detail.getByRole("button", { name: "Next result" })).toBeVisible();
  await search.fill("Scale task 0000");
  await rows.first().click();
  await expect(detail).toContainText("Verified evidence for scale-0000");
  await detail.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(results).toHaveText("Results 203");
  await expect(detail).toContainText("Reviewed");
  await detail.getByRole("textbox").fill("Recheck with slow networking.");
  await detail.getByRole("button", { name: "Send follow-up" }).click();
  expect(await page.evaluate(() => (window as unknown as { bridgeTestSends: unknown[] }).bridgeTestSends))
    .toEqual([expect.objectContaining({ taskId: "scale-0000", expectedWorkspaceId: "scale-workspace-0",
      content: "Recheck with slow networking.", preservePromptDraft: true })]);
});

test("Bridge can resume an unscheduled wait and continue a conversation before its first saved result", async ({ page }) => {
  await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 1 });
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const id = "scale-0000";
    const events: unknown[] = [];
    Object.assign(window, { bridgeResume: events });
    useAppStore.setState({ messagesByTask: { [id]: [] }, usageLimitPauseByTask: { [id]: {
      workspaceId: "scale-workspace-0", providerId: "codex", stoppedTurn: true, pausedAt: Date.now(), resetsAt: null,
    } }, resumePausedTaskWork: async ({ taskId }) => {
      events.push(taskId);
      useAppStore.setState({ usageLimitPauseByTask: {} });
    }, sendUserMessage: async (args) => { events.push(args); return { status: "started" }; } });
  });
  const { bridge, detail } = await openBridge(page, 2);
  await expect(bridge.locator('[data-bridge-filter="attention"]')).toHaveText(/1$/);
  await detail.getByRole("button", { name: "Resume now" }).click();
  await expect(bridge.locator('[data-bridge-filter="attention"]')).toHaveText(/0$/);
  await detail.getByRole("textbox").fill("Run the checks.");
  await detail.getByRole("button", { name: "Send follow-up" }).click();
  expect(await page.evaluate(() => (window as unknown as { bridgeResume: unknown[] }).bridgeResume))
    .toEqual(["scale-0000", expect.objectContaining({ taskId: "scale-0000", expectedWorkspaceId: "scale-workspace-0",
      content: "Run the checks.", preservePromptDraft: true })]);
});

test("switching projects keeps the selected conversation in Bridge and sends nothing on its own", async ({ page }) => {
  await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 1 });
  const { detail, rows } = await openBridge(page, 2);
  await rows.filter({ hasText: "Scale task 0001" }).click();
  await detail.getByRole("button", { name: "Switch project and stay in Bridge" }).click();
  await expect(detail).toContainText("Scale task 0001");
  await expect(detail.getByRole("textbox")).toBeVisible();
  expect(await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const state = useAppStore.getState();
    return [state.repositoryPath, state.activeWorkspaceId, state.activeTurnIdsByTask["scale-0001"] ?? null];
  })).toEqual(["/tmp/bridge-scale/repository-1", "scale-workspace-1", null]);
});

test("resuming a cold workspace restores its task before releasing the pause and sending exactly once", async ({ page }) => {
  await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 1 });
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const taskId = "scale-0001";
    const workspaceId = "scale-workspace-1";
    const sends: unknown[] = [];
    Object.assign(window, { coldResumes: sends });
    // Put the second persisted workspace in the active project, but leave
    // its session out of the renderer cache as it is after a restart.
    const state = useAppStore.getState();
    const [primary, other] = state.recentRepositories;
    const workspaces = [...state.workspaces, ...other.workspaces];
    useAppStore.setState({ workspaces, recentRepositories: [{ ...primary, workspaces }],
      workspacePathById: { ...state.workspacePathById, [workspaceId]: state.repositoryPath },
      workspaceRuntimeCacheById: {}, usageLimitPauseByTask: { [taskId]: {
      workspaceId, providerId: "codex", stoppedTurn: true, pausedAt: Date.now(), resetsAt: null,
    } }, sendUserMessage: async (args) => {
      const restored = useAppStore.getState().workspaceRuntimeCacheById[workspaceId];
      sends.push([args.taskId, restored?.tasks[0]?.id, restored?.messagesByTask[taskId]?.length]);
      return { status: "started" };
    } });
  });
  const { detail, rows } = await openBridge(page, 2);
  await rows.filter({ hasText: "Scale task 0001" }).click();
  await detail.getByRole("button", { name: "Resume now" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { coldResumes: unknown[] }).coldResumes))
    .toEqual([["scale-0001", "scale-0001", 0]]);
  await expect(detail.getByRole("button", { name: "Resume now" })).toHaveCount(0);
});
