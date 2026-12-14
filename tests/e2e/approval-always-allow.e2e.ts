import { expect, test, type Page } from "@playwright/test";

/**
 * "Always allow" follows one rule on every approval surface: it shows
 * wherever the runtime honors the grant, and Stave keeps the grant as a
 * trusted approval the answered card can remove again. The approval card
 * answers Cmd/Ctrl+Enter as Allow once only while focus is inside it; with
 * focus on no control the same key is the composer row's (see
 * composer-approval-request.e2e.ts).
 */
type SeededApproval = {
  requestId: string;
  description: string;
  input: string;
  trustedToolEntry?: string;
};

const KEYS_A: SeededApproval = {
  requestId: "approval-keys",
  description: "Run the focused tests",
  input: "bun test tests/bridge",
  trustedToolEntry: "bash:bun test tests/bridge",
};
const KEYS_B: SeededApproval = {
  requestId: "approval-other",
  description: "List the build output",
  input: "ls dist",
  trustedToolEntry: "bash:ls dist",
};
const ALWAYS: SeededApproval = {
  requestId: "approval-always",
  description: "Run the type check",
  input: "bun run typecheck",
  trustedToolEntry: "bash:bun run typecheck",
};
const PLAIN: SeededApproval = {
  requestId: "approval-plain",
  description: "Send the input",
  input: "y",
};

async function installApi(page: Page, repositoryPath: string) {
  await page.addInitScript((path) => {
    const workspace = { id: "ws-always", name: "always", updatedAt: "2026-11-03T01:00:00.000Z" };
    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify([{ ...workspace, snapshot: { activeTaskId: "", tasks: [], messagesByTask: {} } }]),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath: path,
          repositoryName: "stave-always",
          workspaces: [workspace],
          activeWorkspaceId: workspace.id,
          workspaceBranchById: { [workspace.id]: "main" },
          workspacePathById: { [workspace.id]: path },
          workspaceDefaultById: { [workspace.id]: true },
          activeTaskId: "",
          tasks: [],
          messagesByTask: {},
        },
        version: 0,
      }),
    );
    const sent: Array<Record<string, unknown>> = [];
    (window as unknown as { __approvalAnswers: typeof sent }).__approvalAnswers = sent;
    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: {
        streamTurn: async () => [],
        respondApproval: async (args: Record<string, unknown>) => {
          sent.push(args);
          return { ok: true };
        },
      },
      terminal: { runCommand: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }) },
      sourceControl: {
        getStatus: async () => ({ ok: true, branch: "main", items: [], hasConflicts: false, stderr: "" }),
        getHistory: async () => ({ ok: true, items: [], stderr: "" }),
      },
    };
  }, repositoryPath);
}

async function seedApprovals(page: Page, approvals: SeededApproval[]) {
  await installApi(page, "/tmp/stave-always");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.evaluate(async (seeded) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState((state) => ({
      workspaces: [{ id: "ws-always", name: "always", updatedAt: "2026-11-03T01:00:00.000Z" }],
      settings: { ...state.settings, trustedTools: [] },
      tasks: [{
        id: "task-always", title: "Always allow", provider: "codex",
        updatedAt: "2026-11-03T01:00:00.000Z", unread: false, archivedAt: null,
      }],
      activeTaskId: "task-always",
      openTaskTabIds: ["task-always"],
      messagesByTask: {
        "task-always": [{
          id: "m-always", role: "assistant", model: "gpt-5.5", providerId: "codex", content: "",
          turnId: "turn-always",
          parts: seeded.map((entry) => ({
            type: "approval" as const,
            requestId: entry.requestId,
            toolName: "bash",
            description: entry.description,
            input: entry.input,
            ...(entry.trustedToolEntry ? { supportsAllowAlways: true, trustedToolEntry: entry.trustedToolEntry } : {}),
            state: "approval-requested" as const,
          })),
        }],
      },
      activeTurnIdsByTask: { "task-always": "turn-always" },
      taskWorkspaceIdById: { "task-always": "ws-always" },
    }) as never);
  }, approvals);
}

/** The reply's steps are folded under its summary line; open them to reach the cards. */
async function openReplySteps(page: Page) {
  const summary = page.getByRole("button", { name: /Finished/ }).first();
  await expect(summary).toBeVisible();
  if ((await summary.getAttribute("aria-expanded")) !== "true") {
    await summary.click();
  }
}

const answers = (page: Page) =>
  page.evaluate(() => (window as unknown as { __approvalAnswers: Array<Record<string, unknown>> }).__approvalAnswers);
const trustedTools = (page: Page) =>
  page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    return useAppStore.getState().settings.trustedTools;
  });
/** The approval card in the conversation (the composer row is a `div`). */
const transcriptCard = (page: Page, requestId: string) =>
  page.locator(`section[data-approval-request-id="${requestId}"]`);

test("Cmd/Ctrl+Enter allows only the request whose card holds focus, and Esc never denies", async ({ page }) => {
  await seedApprovals(page, [KEYS_A, KEYS_B]);
  await openReplySteps(page);
  const cardA = transcriptCard(page, KEYS_A.requestId);
  const cardB = transcriptCard(page, KEYS_B.requestId);
  await expect(cardA).toBeVisible();
  await expect(cardB).toBeVisible();
  // The hint is on Allow once, with the shortcut named for assistive technology.
  await expect(cardA.getByRole("button", { name: /Allow once/ })).toHaveAttribute(
    "aria-keyshortcuts",
    /^(Meta|Control)\+Enter$/,
  );

  // With focus on a control outside the cards the key answers nothing.
  await page.getByRole("button", { name: "Show details" }).focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.waitForTimeout(300);
  expect(await answers(page)).toEqual([]);

  // With focus on card A's Deny button, the shortcut still means Allow once,
  // and only for card A.
  await cardA.getByRole("button", { name: "Deny" }).focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => answers(page)).toEqual([
    { turnId: "turn-always", requestId: KEYS_A.requestId, approved: true },
  ]);
  await expect(cardB.getByRole("button", { name: /Allow once/ })).toBeEnabled();

  // Escape inside a card is never a denial.
  await cardB.getByRole("button", { name: "Deny" }).focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  expect((await answers(page)).filter((answer) => answer.requestId === KEYS_B.requestId)).toEqual([]);
});

test("Always allow on the composer row keeps a trusted approval the answered card removes", async ({ page }) => {
  await seedApprovals(page, [ALWAYS]);
  const queue = page.getByRole("region", { name: "Approval queue" });
  // A button beside Allow once, with the row's details still folded.
  const always = queue.getByRole("button", { name: "Always allow" });
  await expect(always).toBeVisible();
  await expect(queue.getByRole("button", { name: "Show details" })).toHaveAttribute("aria-expanded", "false");
  // The card in the conversation offers the same choice.
  await openReplySteps(page);
  await expect(transcriptCard(page, ALWAYS.requestId).getByRole("button", { name: "Always allow" })).toBeVisible();

  await always.click();
  await expect.poll(() => answers(page)).toEqual([
    { turnId: "turn-always", requestId: ALWAYS.requestId, approved: true, scope: "always" },
  ]);
  await expect.poll(() => trustedTools(page)).toEqual(["bash:bun run typecheck"]);

  const card = transcriptCard(page, ALWAYS.requestId);
  await expect(card).toContainText("Always allowed");
  await expect(card).toContainText("Trusted: Bash: bun run typecheck");
  await card.getByRole("button", { name: "Remove Bash: bun run typecheck from trusted approvals" }).click();
  await expect.poll(() => trustedTools(page)).toEqual([]);
  const removed = card.getByRole("status").filter({ hasText: "Removed from trusted approvals" });
  await expect(removed).toBeVisible();
  await expect(removed).toBeFocused();
});

test("a request whose grant nobody keeps offers no Always allow on the row or the card", async ({ page }) => {
  await seedApprovals(page, [PLAIN]);
  const queue = page.getByRole("region", { name: "Approval queue" });
  await expect(queue.locator(`[data-approval-request-id="${PLAIN.requestId}"]`)).toBeVisible();
  await expect(queue.getByRole("button", { name: "Always allow" })).toHaveCount(0);
  await queue.getByRole("button", { name: "Show details" }).click();
  await expect(queue).not.toContainText(/always allow/i);
  await openReplySteps(page);
  await expect(transcriptCard(page, PLAIN.requestId)).toBeVisible();
  await expect(transcriptCard(page, PLAIN.requestId).getByRole("button", { name: "Always allow" })).toHaveCount(0);
});

test("a subagent's request names it on the card and in the row's details, beside the risk", async ({ page }) => {
  await seedApprovals(page, [PLAIN]);
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState((state) => {
      const [message] = state.messagesByTask["task-always"] ?? [];
      return {
        messagesByTask: {
          "task-always": [{
            ...message!,
            parts: [
              {
                type: "tool_use", toolUseId: "spawn-explore", toolName: "Agent", agentId: "agent-explore",
                input: JSON.stringify({ subagent_type: "Explore", description: "Map the settings" }),
                state: "output-available", output: "done",
              },
              ...message!.parts.map((part) =>
                part.type === "approval" ? { ...part, ownerAgentId: "agent-explore", risk: "network-access" } : part),
            ],
          }],
        },
      } as never;
    });
  });
  const queue = page.getByRole("region", { name: "Approval queue" });
  await expect(queue.locator("[data-approval-risk]")).toHaveText("Network access");
  await queue.getByRole("button", { name: "Show details" }).click();
  await expect(queue.locator("[data-approval-requester]")).toHaveText("· requested by Explore");
  await page.getByRole("button", { name: /Ran 1 agent|Finished/ }).first().click();
  const card = transcriptCard(page, PLAIN.requestId);
  await expect(card).toContainText(/bash\s*· requested by Explore/);
  await expect(card).toContainText(/Network access\s*·\s*Needs your approval/);
});

async function seedBridge(page: Page, args: { managed: boolean }) {
  await page.addInitScript((managed) => {
    const repositoryPath = "/tmp/stave-bridge-always";
    const workspaceId = "ws-bridge-always";
    const taskId = "task-bridge-always";
    const snapshot = {
      activeTaskId: taskId,
      openTaskTabIds: [taskId],
      activeSurface: { kind: "task", taskId },
      tasks: [{
        id: taskId, title: "Bridge always", provider: "codex", updatedAt: "2026-11-03T01:00:00.000Z",
        unread: false, archivedAt: null,
        // A delegated child: managed through its host, and still shown in
        // Bridge because only the parent's owner can answer it.
        ...(managed ? { controlMode: "managed", controlOwner: "external", parentTaskId: "task-bridge-parent" } : {}),
      }],
      messagesByTask: {
        [taskId]: [{
          id: "message-bridge-approval", role: "assistant", model: "gpt-5.5", providerId: "codex", content: "",
          turnId: "turn-bridge-always", startedAt: "2026-11-03T01:09:00.000Z",
          parts: [{
            type: "approval", toolName: "bash", description: "Run the focused tests",
            input: "bun test tests/bridge", requestId: "approval-bridge",
            supportsAllowAlways: true, trustedToolEntry: "bash:bun test tests/bridge",
            state: "approval-requested",
          }],
        }],
      },
      activeTurnIdsByTask: { [taskId]: "turn-bridge-always" },
    };
    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify([{ id: workspaceId, name: "bridge-always", updatedAt: "2026-11-03T01:00:00.000Z", snapshot }]),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath,
          repositoryName: "stave-bridge-always",
          workspaces: [{ id: workspaceId, name: "bridge-always", updatedAt: "2026-11-03T01:00:00.000Z" }],
          activeWorkspaceId: workspaceId,
          workspaceBranchById: { [workspaceId]: "main" },
          workspacePathById: { [workspaceId]: repositoryPath },
          workspaceDefaultById: { [workspaceId]: true },
          ...snapshot,
        },
        version: 0,
      }),
    );
    window.localStorage.setItem(
      "stave:notifications-fallback:v1",
      JSON.stringify([{
        id: "notification-bridge-always", kind: "task.approval_requested", title: "Bridge always",
        body: "bash: Run the focused tests", repositoryPath, repositoryName: "stave-bridge-always",
        workspaceId, workspaceName: "bridge-always", taskId, taskTitle: "Bridge always", turnId: "turn-bridge-always",
        providerId: "codex",
        action: { type: "approval", requestId: "approval-bridge", messageId: "message-bridge-approval" },
        payload: {}, createdAt: "2026-11-03T01:10:00.000Z", readAt: null, resolvedAt: null, expiresAt: null,
      }]),
    );
    const sent: Array<Record<string, unknown>> = [];
    (window as unknown as { __approvalAnswers: typeof sent }).__approvalAnswers = sent;
    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: {
        streamTurn: async () => [],
        respondApproval: async (request: Record<string, unknown>) => {
          sent.push(request);
          return { ok: true };
        },
      },
      terminal: { runCommand: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }) },
      sourceControl: {
        getStatus: async () => ({ ok: true, branch: "main", items: [], hasConflicts: false, stderr: "" }),
        getHistory: async () => ({ ok: true, items: [], stderr: "" }),
      },
    };
  }, args.managed);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  // The snapshot's turn is cold on load; mark it live, as the runtime would.
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const turnStatus = await import("/src/lib/providers/turn-status.ts");
    const state = useAppStore.getState();
    useAppStore.setState({
      activeTurnIdsByTask: { ...state.activeTurnIdsByTask, "task-bridge-always": "turn-bridge-always" },
      providerTurnActivityByTask: turnStatus.startProviderTurnActivity({
        activityByTask: state.providerTurnActivityByTask,
        taskId: "task-bridge-always",
        turnId: "turn-bridge-always",
        providerId: "codex",
        pendingInteraction: "approval",
        now: Date.now() - 12_000,
      }),
    });
  });
  await page.getByTestId("top-bar").getByRole("button", { name: "Open Bridge" }).click();
  const row = page.locator("[data-bridge-row]").filter({ hasText: "Bridge always" });
  await expect(row).toHaveCount(1);
  await row.click();
  const panelCard = page.locator('[data-bridge-detail] section[data-approval-request-id="approval-bridge"]');
  await expect(panelCard).toBeVisible();
  return panelCard;
}

test("Bridge offers Always allow by the same rule and answers its focused card's shortcut", async ({ page }) => {
  const card = await seedBridge(page, { managed: false });
  await expect(card.getByRole("button", { name: "Always allow" })).toBeVisible();
  await card.getByRole("button", { name: "Deny" }).focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-bridge", approved: true }),
  ]);
  expect((await answers(page))[0]?.scope).toBeUndefined();
});

test("Bridge for a task answered through its host does not offer Always allow", async ({ page }) => {
  const card = await seedBridge(page, { managed: true });
  await expect(card.getByRole("button", { name: /Allow once/ })).toBeVisible();
  await expect(card.getByRole("button", { name: "Always allow" })).toHaveCount(0);
});

test("Bridge answers a verified blocking request in another project without switching or granting always", async ({ page }) => {
  await page.goto("/tests/e2e/fixtures/content-search.html");
  await expect(page.locator("[data-bridge-row]")).toHaveCount(1);
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const { useBridgeAttentionStore } = await import("/src/store/bridge-attention-store.ts");
    const createdAt = new Date().toISOString();
    const sent: unknown[] = [];
    Object.assign(window, { bridgeHostRequests: sent });
    Object.assign(window.api!, {
      provider: { listLiveTurns: async () => ({
        ok: true, hostStartedAt: 1, turns: [{ providerId: "codex", taskId: "external-task", turnId: "external-turn", awaitingUser: true }],
      }) },
      localMcp: { respondApproval: async (payload: object) => {
        sent.push(payload);
        return { ok: true, result: { ...payload, ok: true } };
      } },
      persistence: {
        listWorkspaces: () => {}, loadWorkspace: async () => null, upsertWorkspace: () => {},
        loadTaskMessages: async () => ({ ok: true, page: {
          totalCount: 1, offset: 0, limit: 1, hasMoreOlder: false,
          messages: [{ id: "external-message", turnId: "external-turn", role: "assistant",
            providerId: "codex", model: "m", content: "", parts: [{ type: "approval", toolName: "bash",
              input: "bun test", description: "Run unit tests", requestId: "external-request",
              supportsAllowAlways: true, trustedToolEntry: "bash:bun test", state: "approval-requested" }] }],
        } }),
      },
    });
    const repositoryPath = "/tmp/second-repository";
    useAppStore.setState({ recentRepositories: [{ repositoryPath, repositoryName: "Second", workspaceDefaultById: { external: true }, workspaceBranchById: { external: "main" },
      workspaces: [{ id: "external", name: "Review", updatedAt: createdAt }],
    }] } as never);
    useBridgeAttentionStore.setState({ snapshot: {
      ...useBridgeAttentionStore.getState().snapshot,
      items: [{ kind: "approval", id: "approval-external", source: "notification", repositoryPath,
        repositoryName: "Second", workspaceId: "external", workspaceName: "Review", priority: 1, createdAt,
        taskId: "external-task", taskTitle: "Review the release", turnId: "external-turn",
        messageId: "external-message", requestId: "external-request", detail: "Run unit tests" }],
    } } as never);
  });
  await page.locator("[data-bridge-row]").filter({ hasText: "Review the release" }).click();
  const detail = page.locator("[data-bridge-detail]");
  await expect(detail.getByRole("button", { name: "Always allow" })).toHaveCount(0);
  await detail.getByRole("button", { name: "Deny" }).click();
  await expect(detail).toContainText("Response delivered. The task can continue.");
  expect(await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    return [useAppStore.getState().activeWorkspaceId, (window as unknown as { bridgeHostRequests: unknown[] }).bridgeHostRequests];
  })).toEqual(["ws-content", [{
    workspaceId: "external", taskId: "external-task", requestId: "external-request", approved: false,
    expectedTurnId: "external-turn", expectedMessageId: "external-message",
  }]]);
});
