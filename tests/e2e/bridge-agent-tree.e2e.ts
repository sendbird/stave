import { expect, test, type Page } from "@playwright/test";

const REPOSITORY_PATH = "/tmp/stave-bridge-tree";

/**
 * Three workspaces: the open one runs "Ship the search fix" with an in-turn
 * subagent and three delegated tasks (one waits for an approval, one failed,
 * one is queued); the other two are stored task lists nobody opened.
 */
async function seed(page: Page) {
  await page.addInitScript((repositoryPath) => {
    const now = Date.now();
    const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
    const workspaces = [0, 1, 2].map((index) => ({
      id: `ws-tree-${index}`,
      name: `tree-${index}`,
      updatedAt: iso(60),
    }));
    const task = (id: string, title: string, minutesAgo: number) => ({
      id, title, provider: "claude-code", updatedAt: iso(minutesAgo), unread: false, archivedAt: null,
    });
    const tasksByWorkspace: Record<string, ReturnType<typeof task>[]> = {
      "ws-tree-0": [task("task-0-0", "Ship the search fix", 1), task("task-0-1", "Write the release notes", 20)],
      "ws-tree-1": [task("task-1-0", "Review the API shape", 30)],
      "ws-tree-2": [task("child-review", "Review pass", 5)],
    };
    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify(
        workspaces.map((workspace) => {
          const tasks = tasksByWorkspace[workspace.id]!;
          return {
            ...workspace,
            snapshot: {
              activeTaskId: tasks[0]!.id,
              tasks,
              messagesByTask: {},
              openTaskTabIds: tasks.map((entry) => entry.id),
            },
          };
        }),
      ),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath,
          repositoryName: "stave-bridge-tree",
          workspaces,
          activeWorkspaceId: "ws-tree-0",
          workspaceBranchById: Object.fromEntries(workspaces.map((workspace) => [workspace.id, workspace.name])),
          workspacePathById: Object.fromEntries(workspaces.map((workspace) => [workspace.id, repositoryPath])),
          workspaceDefaultById: { "ws-tree-0": true },
          activeTaskId: "task-0-0",
          tasks: tasksByWorkspace["ws-tree-0"],
          openTaskTabIds: ["task-0-0", "task-0-1"],
          messagesByTask: {},
          // A profile without a saved board layout opens on the default Tree layout.
          settings: {},
        },
        version: 0,
      }),
    );
    // The delegated review waits for an approval.
    window.localStorage.setItem(
      "stave:notifications-fallback:v1",
      JSON.stringify([
        {
          id: "n-child-approval",
          kind: "task.approval_requested",
          title: "Approve the review command",
          body: "Allow the command.",
          repositoryPath,
          repositoryName: "stave-bridge-tree",
          workspaceId: "ws-tree-2",
          workspaceName: "tree-2",
          taskId: "child-review",
          taskTitle: "Review pass",
          turnId: "turn-child-review",
          providerId: "codex",
          action: { type: "approval", requestId: "approval-child", messageId: "m-child" },
          payload: {},
          createdAt: iso(3),
          readAt: null,
          resolvedAt: null,
          expiresAt: null,
        },
      ]),
    );
    const child = (delegationKey: string, phase: string, extra: Record<string, unknown> = {}) => ({
      runId: `run-${delegationKey}`,
      stepId: `step-${delegationKey}`,
      parentTaskId: "task-0-0",
      delegationKey,
      delegatedTaskId: delegationKey === "review-pass" ? "child-review" : `child-${delegationKey}`,
      delegatedWorkspaceId: "ws-tree-2",
      delegatedTurnId: null,
      providerId: "codex",
      requestedModel: "gpt-5.5",
      lifecycle: "one-turn",
      phase,
      reason: null,
      attempt: 1,
      createdAt: iso(6),
      updatedAt: iso(2),
      completedAt: null,
      ...extra,
    });
    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: { streamTurn: async () => [] },
      runs: {
        listDelegatedTasks: async (args: { parentTaskId: string }) =>
          args.parentTaskId === "task-0-0"
            ? [
                child("review-pass", "running"),
                child("fix-tests", "failed", { reason: "The focused tests failed.", completedAt: iso(1) }),
                child("docs-pass", "pending"),
              ]
            : [],
      },
      terminal: {
        runCommand: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }),
      },
      sourceControl: {
        getStatus: async () => ({ ok: true, branch: "main", items: [], hasConflicts: false, stderr: "" }),
        getHistory: async () => ({ ok: true, items: [], stderr: "" }),
      },
    };
  }, REPOSITORY_PATH);
}

/** The running turn: tool work, a reported cost and an in-turn subagent with steps. */
async function startTurn(page: Page) {
  await page.evaluate(async (repositoryPath) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const turnStatus = await import("/src/lib/providers/turn-status.ts");
    const now = Date.now();
    const turnId = "turn-task-0-0";
    let activity = turnStatus.startProviderTurnActivity({
      activityByTask: useAppStore.getState().providerTurnActivityByTask,
      taskId: "task-0-0",
      turnId,
      providerId: "claude-code",
      now,
      startedAt: now - 95_000,
    });
    const current = activity["task-0-0"]!;
    const tool = (id: string, toolName: string, secondsAgo: number) => ({
      id, kind: "tool" as const, status: "completed" as const, title: toolName, toolName, detail: "src/search.ts",
      progressMessages: [], startedAt: now - secondsAgo * 1000, updatedAt: now - secondsAgo * 1000,
    });
    const items = [tool("w1", "Read", 50), tool("w2", "Grep", 40), tool("w3", "Edit", 20), tool("w4", "Bash", 10)];
    const graph = current.workGraph;
    activity = {
      ...activity,
      "task-0-0": {
        ...current,
        workItemsById: Object.fromEntries(items.map((item) => [item.id, item])),
        orderedWorkItemIds: items.map((item) => item.id),
        workGraph: {
          ...graph,
          nodesByKey: {
            ...graph.nodesByKey,
            "agent:explore": {
              key: "agent:explore", identitySource: "provider", parentKey: null, label: "Explore the search index",
              badge: "Explore", status: "running", startedAt: now - 60_000, updatedAt: now - 5_000,
              progress: ["Read src/search.ts", "Grep for tokenize"],
            },
          },
          orderedNodeKeys: [...graph.orderedNodeKeys, "agent:explore"],
        },
      },
    };
    const workspaces = [0, 1, 2].map((index) => ({
      id: `ws-tree-${index}`,
      name: `tree-${index}`,
      updatedAt: new Date(now - 60 * 60_000).toISOString(),
    }));
    useAppStore.setState({
      workspaces,
      workspacePathById: Object.fromEntries(workspaces.map((workspace) => [workspace.id, repositoryPath])),
      workspaceBranchById: Object.fromEntries(workspaces.map((workspace) => [workspace.id, workspace.name])),
      activeTurnIdsByTask: { "task-0-0": turnId },
      providerTurnActivityByTask: activity,
      taskWorkspaceIdById: { "task-0-0": "ws-tree-0", "task-0-1": "ws-tree-0" },
      messagesByTask: {
        "task-0-0": [
          {
            id: "m-0", role: "assistant", model: "claude-opus-4-7", providerId: "claude-code", content: "Looking at the index.",
            turnId: "turn-earlier", parts: [], usage: { inputTokens: 10, outputTokens: 10, totalCostUsd: 0.42 },
          },
        ],
      },
    } as never);
  }, REPOSITORY_PATH);
}

test("a delegated conversation opens independently and a targeted request reveals its parent in Bridge", async ({ page }) => {
  await seed(page);
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.goto("/");
  await startTurn(page);
  await page.getByTestId("top-bar").getByRole("button", { name: "Open Bridge" }).click();
  const rows = page.locator("[data-bridge-row]");
  const detail = page.locator("[data-bridge-detail]");
  await expect(rows.filter({ hasText: "Ship the search fix" })).toHaveCount(1);
  await rows.filter({ hasText: "Review pass" }).click();
  await expect(detail).toContainText("Review pass");
  await page.locator("[data-bridge] input").first().fill("Review pass");
  await page.evaluate(async () => {
    const { openBridgeAt } = await import("/src/store/bridge-focus-store.ts");
    openBridgeAt({ workspaceId: "ws-tree-0", taskId: "task-0-0" });
  });
  await expect(detail).toContainText("Ship the search fix");
  await expect(rows.filter({ hasText: "Ship the search fix" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-agent-tree]")).toHaveCount(0);
});
