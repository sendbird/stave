import { expect, test, type Page } from "@playwright/test";

/**
 * One assistant message can hold several approvals. Every way of answering
 * from the composer must answer the request on the card that was used, never
 * whichever request happens to be the message's latest.
 */
type SeededApproval = { requestId: string; description: string; input: string };

const APPROVAL_A = { requestId: "approval-a", description: "Read the environment file", input: "cat .env" };
const APPROVAL_B = { requestId: "approval-b", description: "Run the focused tests", input: "bun test tests/bridge" };

async function seedTwoApprovals(page: Page) {
  await seedApprovals(page, [APPROVAL_A, APPROVAL_B]);
}

async function seedApprovals(
  page: Page,
  approvals: SeededApproval[],
  options: { holdDelivery?: boolean } = {},
) {
  await page.addInitScript((holdDelivery) => {
    const repositoryPath = "/tmp/stave-composer-approvals";
    const workspace = {
      id: "ws-approvals",
      name: "approvals",
      updatedAt: "2026-10-22T01:00:00.000Z",
    };
    window.localStorage.setItem(
      "stave:workspace-fallback:v1",
      JSON.stringify([
        { ...workspace, snapshot: { activeTaskId: "", tasks: [], messagesByTask: {} } },
      ]),
    );
    window.localStorage.setItem(
      "stave-store",
      JSON.stringify({
        state: {
          repositoryPath,
          repositoryName: "stave-composer-approvals",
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
    const sent: Array<Record<string, unknown>> = [];
    (window as unknown as { __approvalAnswers: typeof sent }).__approvalAnswers = sent;
    (window as unknown as { api?: Record<string, unknown> }).api = {
      provider: {
        streamTurn: async () => [],
        respondApproval: async (args: Record<string, unknown>) => {
          sent.push(args);
          // A provider that never confirms: the decision stays on its way.
          if (holdDelivery) return new Promise(() => {});
          return { ok: true };
        },
        steerTurn: async (args: { text: string }) => {
          sent.push({ steer: args.text });
          return { ok: true, delivery: "accepted", message: "ok" };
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
  }, options.holdDelivery === true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.evaluate(async (seeded) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const approval = (requestId: string, description: string, input: string) => ({
      type: "approval" as const,
      requestId,
      toolName: "Bash",
      description,
      input,
      state: "approval-requested" as const,
    });
    useAppStore.setState({
      workspaces: [
        { id: "ws-approvals", name: "approvals", updatedAt: "2026-10-22T01:00:00.000Z" },
      ],
      tasks: [
        {
          id: "task-approvals",
          title: "Two approvals",
          provider: "codex",
          updatedAt: "2026-10-22T01:00:00.000Z",
          unread: false,
          archivedAt: null,
        },
      ],
      activeTaskId: "task-approvals",
      openTaskTabIds: ["task-approvals"],
      messagesByTask: {
        "task-approvals": [
          {
            id: "m-two-approvals",
            role: "assistant",
            model: "gpt-5.5",
            providerId: "codex",
            content: "",
            turnId: "turn-two-approvals",
            parts: seeded.map((entry) => approval(entry.requestId, entry.description, entry.input)),
          },
        ],
      },
      activeTurnIdsByTask: { "task-approvals": "turn-two-approvals" },
      taskWorkspaceIdById: { "task-approvals": "ws-approvals" },
    } as never);
  }, approvals);
}

const answers = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __approvalAnswers: Array<Record<string, unknown>> })
        .__approvalAnswers,
  );

test("a queued approval answers its own request, not the message's latest", async ({ page }) => {
  await seedTwoApprovals(page);
  const queue = page.getByRole("region", { name: "Approval queue" });
  // The latest request leads; the other one is a step away, never a second card.
  await expect(queue.locator('[data-approval-request-id="approval-b"]')).toBeVisible();
  await expect(queue.locator("[data-approval-request-id]")).toHaveCount(1);
  await expect(queue).toContainText("1 of 2");
  await queue.getByRole("button", { name: "Next request" }).click();
  const queued = queue.locator('[data-approval-request-id="approval-a"]');
  await expect(queued).toContainText("cat .env");
  await expect(queue).toContainText("2 of 2");
  await queue.getByRole("button", { name: "Show details" }).click();
  await expect(queue).toContainText("Read the environment file");
  await queued.getByRole("button", { name: "Allow once" }).click();

  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-a", approved: true }),
  ]);
  // The request that was not chosen is still waiting.
  await expect(queue.locator('[data-approval-request-id="approval-b"]')).toBeVisible();
});

test("Cmd/Ctrl+Enter allows the request the row was stepped to", async ({ page }) => {
  await seedTwoApprovals(page);
  const queue = page.getByRole("region", { name: "Approval queue" });
  await queue.getByRole("button", { name: "Next request" }).click();
  await expect(queue.locator('[data-approval-request-id="approval-a"]')).toBeVisible();
  // Focus on no control: the key is the row's, not a transcript card's.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-a", approved: true }),
  ]);
});

test("Tab opens guidance for the shown request", async ({ page }) => {
  await seedApprovals(page, [APPROVAL_A]);
  const queue = page.getByRole("region", { name: "Approval queue" });
  await expect(queue.locator('[data-approval-request-id="approval-a"]')).toBeVisible();
  await page.locator("body").click({ position: { x: 900, y: 400 } });
  await page.keyboard.press("Tab");
  const guidance = queue.getByPlaceholder("Instead of Bash, do this…");
  await expect(guidance).toBeFocused();
  await guidance.fill("Use the sample file");
  await queue.getByRole("button", { name: "Deny & guide" }).click();
  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-a", approved: false }),
  ]);
});

test("Cmd/Ctrl+Enter allows the request on the leading card; a plain Enter does not", async ({ page }) => {
  await seedTwoApprovals(page);
  const queue = page.getByRole("region", { name: "Approval queue" });
  await expect(queue.locator('[data-approval-request-id="approval-b"]').first()).toBeVisible();
  await expect(queue.getByRole("button", { name: /Allow once/ })).toHaveAttribute(
    "aria-keyshortcuts",
    /^(Meta|Control)\+Enter$/,
  );
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Enter");
  // The same Enter from the empty composer is not an answer either.
  await composerEditor(page).click();
  await page.keyboard.press("Enter");
  expect(await answers(page)).toEqual([]);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-b", approved: true }),
  ]);
});

test("an unconfirmed delivery says so, reopens only while pending, and never sends twice", async ({ page }) => {
  await page.clock.install();
  await seedApprovals(page, [APPROVAL_A], { holdDelivery: true });
  const queue = page.getByRole("region", { name: "Approval queue" });
  const allow = queue.getByRole("button", { name: /Allow once/ });
  await allow.click();
  await expect(queue.getByRole("status")).toContainText("Waiting for the provider to accept the decision");
  await expect(allow).toBeDisabled();
  // The key is refused too while the decision is on its way.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+Enter");

  await page.clock.runFor(32_000);
  await expect(queue.getByRole("status")).toHaveText(
    "Couldn't confirm delivery. The request is still waiting, so you can choose again.",
  );
  await expect(allow).toBeEnabled();

  // Choosing again while the first delivery is still in flight sends nothing more.
  await allow.click();
  await page.waitForTimeout(200);
  expect(await answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-a", approved: true }),
  ]);

  // The answer is recorded: the row goes and never reopens.
  await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState((state) => {
      const [message] = state.messagesByTask["task-approvals"] ?? [];
      return {
        messagesByTask: {
          ...state.messagesByTask,
          "task-approvals": [{
            ...message!,
            parts: message!.parts.map((part) => ({ ...part, state: "approval-responded" })),
          }],
        },
      } as never;
    });
  });
  await expect(queue).toHaveCount(0);
  await page.clock.runFor(32_000);
  await expect(page.getByRole("region", { name: "Approval queue" })).toHaveCount(0);
});

test("guidance written for one request is never sent to another that arrives meanwhile", async ({ page }) => {
  await seedApprovals(page, [APPROVAL_A]);
  const queue = page.getByRole("region", { name: "Approval queue" });
  await expect(queue.locator('[data-approval-request-id="approval-a"]')).toBeVisible();
  await queue.getByRole("button", { name: "Show details" }).click();
  await queue.getByRole("button", { name: /guide instead/ }).click();
  const guidance = queue.getByPlaceholder("Instead of Bash, do this…");
  await guidance.fill("Read the example file instead");

  // A second request of the same message arrives while the guidance is open.
  await page.evaluate(async (next) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    useAppStore.setState((state) => {
      const [message] = state.messagesByTask["task-approvals"] ?? [];
      return {
        messagesByTask: {
          ...state.messagesByTask,
          "task-approvals": [
            {
              ...message!,
              parts: [
                ...message!.parts,
                {
                  type: "approval",
                  requestId: next.requestId,
                  toolName: "Bash",
                  description: next.description,
                  input: next.input,
                  state: "approval-requested",
                },
              ],
            },
          ],
        },
      } as never;
    });
  }, APPROVAL_B);
  await expect(queue.locator('[data-approval-request-id="approval-b"]')).toBeVisible();

  // The form was for the first request: it closes rather than deny the new one.
  await expect(guidance).toHaveCount(0);
  await expect(queue.getByRole("button", { name: "Deny & guide" })).toHaveCount(0);
  expect(await answers(page)).toEqual([]);

  // Once the new request is answered, the first leads again with its draft,
  // and the guidance goes to the request it was written for.
  await queue
    .locator('[data-approval-request-id="approval-b"]')
    .getByRole("button", { name: "Allow once" })
    .click();
  await expect(guidance).toHaveValue("Read the example file instead");
  await queue.getByRole("button", { name: "Deny & guide" }).click();
  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-b", approved: true }),
    expect.objectContaining({ requestId: "approval-a", approved: false }),
  ]);
});

const composerEditor = (page: Page) =>
  page.locator('.prompt-input-shell [contenteditable="true"]').last();

test("sending from the composer declines every pending approval, then steers the message", async ({ page }) => {
  await seedTwoApprovals(page);
  const editor = composerEditor(page);
  await expect(page.locator('[data-prompt-lexical-placeholder="true"]').last()).toHaveText(
    "Send to decline pending approvals and redirect the agent…",
  );
  await editor.click();
  await page.keyboard.type("Run only the focused tests instead");
  await expect(page.getByRole("button", { name: "Decline and steer" })).toBeVisible();
  await page.keyboard.press("Enter");

  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-b", approved: false }),
    expect.objectContaining({ requestId: "approval-a", approved: false }),
    { steer: "Run only the focused tests instead" },
  ]);
  await expect(page.getByRole("region", { name: "Approval queue" })).toHaveCount(0);
});

test("a side question from the composer leaves the approvals waiting", async ({ page }) => {
  await seedTwoApprovals(page);
  const editor = composerEditor(page);
  await editor.click();
  await page.keyboard.type("/aside what does this command do?");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  expect(await answers(page)).toEqual([]);
  await expect(
    page.getByRole("region", { name: "Approval queue" }).locator('[data-approval-request-id="approval-b"]').first(),
  ).toBeVisible();
});

test("Cmd/Ctrl+Enter in the empty composer allows the leading request", async ({ page }) => {
  await seedTwoApprovals(page);
  const editor = composerEditor(page);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => answers(page)).toEqual([
    expect.objectContaining({ requestId: "approval-b", approved: true }),
  ]);
});
