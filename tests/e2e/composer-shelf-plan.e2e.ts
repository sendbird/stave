import { expect, test, type Page } from "@playwright/test";

/**
 * The composer shelf's plan row on the composer-frame preview, which seeds the
 * real stores: the plan stands apart from the run line and its log, opens by
 * default, folds to one line, and keeps a fold the user chose while the same
 * plan updates. The docked list and the floating card carry no summary tiles.
 */
const TASK_ID = "preview-task";
const TODOS = [
  { content: "Read the composer frame and the shelf hosts", status: "completed" },
  { content: "Map placement to where details open", status: "completed" },
  { content: "Fold the run bar into one run line", status: "completed" },
  { content: "Move the queue into the shelf", status: "in_progress" },
  { content: "Collapse the shelf by default", status: "pending" },
  { content: "Check every built-in theme", status: "pending" },
  { content: "Open the stacked PR", status: "pending" },
];

async function open(page: Page, args: { caseId?: string; placement?: string; theme?: string; width?: number } = {}) {
  await page.setViewportSize({ width: args.width ?? 900, height: 900 });
  await page.goto(`/?stavePreview=composer-frame&case=${args.caseId ?? "running"}&placement=${args.placement ?? "docked"}&theme=${args.theme ?? "dark"}`);
  await expect(page.getByTestId("composer-shelf")).toBeVisible();
}

/** Replaces the preview's plan, keeping the rest of the assistant message. */
async function writePlan(page: Page, todos: readonly { content: string; status: string }[], args: { newRequest?: boolean; summary?: boolean } = {}) {
  await page.evaluate(async ({ taskId, todos, newRequest, summary }) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const messages = useAppStore.getState().messagesByTask[taskId] ?? [];
    const next = messages.map((message) => message.id !== "assistant-todos" ? message : {
      ...message,
      ...(summary ? { usage: { inputTokens: 1200, outputTokens: 300 } } : {}),
      parts: [
        ...(message.parts ?? []).map((part) => part.type === "tool_use" && part.toolName === "TodoWrite"
          ? { ...part, toolUseId: `todo-${Date.now()}`, input: JSON.stringify({ todos }) }
          : part),
        ...(summary ? [{ type: "code_diff", filePath: "src/components/session/ChatInput.tsx", oldContent: "a\n", newContent: "a\nb\n", status: "accepted" }] : []),
      ],
    });
    const assistant = next.find((message) => message.id === "assistant-todos");
    useAppStore.setState({
      messagesByTask: {
        ...useAppStore.getState().messagesByTask,
        // A new request starts a new plan: the user's message, then the reply that plans it.
        [taskId]: newRequest && assistant
          ? [...next.filter((message) => message.id !== "assistant-todos"), { id: `user-${Date.now()}`, role: "user", providerId: "user", model: "user", content: "Next", parts: [] }, { ...assistant, id: "assistant-todos" }]
          : next,
      },
    } as never);
  }, { taskId: TASK_ID, todos, newRequest: args.newRequest ?? false, summary: args.summary ?? false });
}

for (const theme of ["light", "dark"]) {
  for (const width of [420, 900]) {
    test(`the plan has its own row, open, with every step and one count at ${width}px in ${theme}`, async ({ page }) => {
      await open(page, { theme, width });
      const shelf = page.getByTestId("composer-shelf");
      const run = shelf.getByTestId("composer-shelf-run");
      const toggle = shelf.getByTestId("shelf-plan-toggle");
      const plan = shelf.getByTestId("shelf-plan");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(plan).toBeVisible();
      // `Plan 3/7` once; the run line keeps to what the turn is doing.
      await expect(shelf.getByText("3/7", { exact: true })).toHaveCount(1);
      // The design system's own title stays for assistive tech only, off screen.
      expect(await shelf.evaluate((element) => [...element.querySelectorAll("span")]
        .filter((span) => span.textContent === "Plan" && span.getBoundingClientRect().width > 1).length)).toBe(1);
      await expect(run).toContainText("Working");
      await expect(run.getByTestId("composer-shelf-todo-progress")).toHaveCount(0);
      await expect(shelf.getByRole("button", { name: /Show \d+ done/ })).toHaveCount(0);
      // Every step, finished ones included; the current step is named in the list only.
      await expect(plan.locator("li")).toHaveCount(7);
      await expect(plan.getByText("Read the composer frame and the shelf hosts")).toBeVisible();
      await expect(page.getByText(/^Move the queue into the shelf/)).toHaveCount(1);
      await expect(plan.locator('[aria-current="step"]')).toContainText("Move the queue into the shelf");
      // Stop and the activity toggle stay on the run line.
      await expect(run.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
      await expect(run.getByRole("button", { name: "Show activity details", exact: true })).toBeVisible();
      expect(await shelf.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      expect(await toggle.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(plan).toHaveCount(0);
      await expect(toggle).toContainText("Move the queue into the shelf");
      const folded = await toggle.evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        stepHeight: element.querySelector<HTMLElement>('[data-testid="shelf-plan-step"]')!.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(element.querySelector<HTMLElement>('[data-testid="shelf-plan-step"]')!).lineHeight),
      }));
      // One line, however narrow: the step truncates instead of wrapping.
      expect(folded.stepHeight).toBeLessThanOrEqual(folded.lineHeight + 1);
    });
  }
}

test("a fold the user chose holds while the plan updates, and a new request opens the next plan", async ({ page }) => {
  await open(page);
  const toggle = page.getByTestId("shelf-plan-toggle");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const advanced = TODOS.map((todo, index) => ({ ...todo, status: index < 4 ? "completed" : index === 4 ? "in_progress" : "pending" }));
  await writePlan(page, advanced);
  await expect(page.getByTestId("shelf-plan-count")).toHaveText("4/7");
  await expect(toggle).toContainText("Collapse the shelf by default");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await writePlan(page, [{ content: "Start over", status: "in_progress" }], { newRequest: true });
  await expect(page.getByTestId("shelf-plan-count")).toHaveText("0/1");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("shelf-plan")).toContainText("Start over");
});

test("a long plan scrolls inside the shelf and can be reached from the keyboard", async ({ page }) => {
  await open(page);
  const long = Array.from({ length: 24 }, (_, index) => ({
    content: `Step ${index + 1} of a plan long enough to scroll`,
    status: index < 10 ? "completed" : index === 10 ? "in_progress" : "pending",
  }));
  await writePlan(page, long);
  const plan = page.getByTestId("shelf-plan");
  await expect(plan.locator("li")).toHaveCount(24);
  await expect(plan).toHaveAttribute("data-scrolls", "true");
  const box = await plan.evaluate((element) => ({ height: element.getBoundingClientRect().height, scrollHeight: element.scrollHeight, viewport: window.innerHeight }));
  expect(box.height).toBeLessThanOrEqual(box.viewport * 0.25 + 1);
  expect(box.scrollHeight).toBeGreaterThan(box.height);
  const current = plan.locator('[aria-current="step"]');
  await expect(current).toBeInViewport();
  // The prompt stays on screen.
  await expect(page.locator("[data-prompt-input-root]")).toBeInViewport();
  await page.getByTestId("shelf-plan-toggle").focus();
  await page.keyboard.press("Tab");
  await expect(plan).toBeFocused();
  await page.keyboard.press("Home");
  await expect.poll(() => plan.evaluate((element) => element.scrollTop)).toBe(0);
  await writePlan(page, long.map((item, i) => ({
    ...item, status: i < 11 ? "completed" : i === 11 ? "in_progress" : "pending",
  })));
  await expect(current).toContainText("Step 12 ");
  expect(await plan.evaluate((element) => element.scrollTop)).toBe(0);
  await page.keyboard.press("End");
  await expect.poll(() => plan.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});

test("without a plan there is no plan row and no empty band", async ({ page }) => {
  await open(page);
  await page.evaluate(async (taskId) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const messages = useAppStore.getState().messagesByTask[taskId] ?? [];
    useAppStore.setState({ messagesByTask: { [taskId]: messages.map((message) => ({ ...message, parts: (message.parts ?? []).filter((part) => !(part.type === "tool_use" && part.toolName === "TodoWrite")) })) } } as never);
  }, TASK_ID);
  const shelf = page.getByTestId("composer-shelf");
  await expect(shelf.getByTestId("shelf-plan-row")).toHaveCount(0);
  // Only the surface's own inset and tuck, nothing held for a plan.
  const gap = await shelf.evaluate((element) => {
    const rows = [...element.children] as HTMLElement[];
    const content = rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);
    const style = getComputedStyle(element);
    return element.getBoundingClientRect().height - content - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  });
  expect(Math.abs(gap)).toBeLessThanOrEqual(1);
  // Opened, the log lists the turn's work with no plan block in it.
  await shelf.getByRole("button", { name: "Show activity details", exact: true }).click();
  const list = shelf.getByTestId("turn-activity-list");
  await expect(list).toBeVisible();
  await expect(list.getByText("Edit", { exact: true })).toBeVisible();
  const trailing = await list.evaluate((element) => {
    const inner = element.firstElementChild as HTMLElement;
    const last = inner.lastElementChild as HTMLElement;
    return inner.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
  });
  expect(trailing).toBeLessThanOrEqual(12);
});

for (const placement of ["docked", "floating"]) {
  test(`the ${placement} run detail is the log: no summary tiles, no plan steps in it`, async ({ page }) => {
    await open(page, { placement });
    await writePlan(page, TODOS, { summary: true });
    const shelf = page.getByTestId("composer-shelf");
    const toggleName = placement === "docked" ? "Show activity details" : "Show the activity card";
    await shelf.getByRole("button", { name: toggleName, exact: true }).click();
    const detail = page.getByTestId("turn-activity");
    await expect(detail.first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Task execution summary" })).toHaveCount(0);
    for (const label of ["Changes", "Verification", "Usage", "Conversation context", "Account limit"]) {
      await expect(detail.getByText(label, { exact: true })).toHaveCount(0);
    }
    // The plan stays in its own row, listed once.
    await expect(page.getByText(/^Move the queue into the shelf/)).toHaveCount(1);
    await expect(shelf.getByTestId("shelf-plan")).toBeVisible();
  });
}

test("the Task panel keeps the summary tiles", async ({ page }) => {
  await open(page, { placement: "panel" });
  await writePlan(page, TODOS, { summary: true });
  const summary = page.getByRole("region", { name: "Task execution summary" });
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("Changes");
  await expect(page.getByTestId("shelf-plan")).toBeVisible();
});

test("an approval keeps its decisions, Stop and the plan together", async ({ page }) => {
  await open(page, { caseId: "needs-input" });
  await expect(page.getByRole("button", { name: /Allow once/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Deny", exact: true })).toBeVisible();
  const shelf = page.getByTestId("composer-shelf");
  await expect(shelf.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await expect(shelf.getByTestId("shelf-plan")).toBeVisible();
  // Nothing runs while it waits on the user.
  await expect(shelf.getByTestId("shelf-plan").locator("svg.lucide-loader-circle")).toHaveCount(0);
  await expect(page.locator("[data-prompt-input-root]")).toBeInViewport();
});

test("the queue keeps its row under the plan", async ({ page }) => {
  await open(page, { caseId: "queued" });
  const shelf = page.getByTestId("composer-shelf");
  await expect(shelf.getByTestId("shelf-plan-row")).toBeVisible();
  await expect(shelf.getByTestId("composer-shelf-queue")).toBeVisible();
  const order = await shelf.evaluate((element) => {
    const plan = element.querySelector('[data-testid="shelf-plan-row"]')!;
    const queue = element.querySelector('[data-testid="composer-shelf-queue"]')!;
    return Boolean(plan.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
});
