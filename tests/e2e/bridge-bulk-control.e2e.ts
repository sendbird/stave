import { expect, test, type Page } from "@playwright/test";
import { openBridge, seedBridgeScale } from "./bridge-scale.fixture";

async function seed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 4 });
  await page.evaluate(async () => {
    const { useAppStore } = await import(performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")?.name ?? "/src/store/app.store.ts");
    const ids = ["scale-0000", "scale-0001"];
    const calls: unknown[] = [];
    Object.assign(window, { bridgeApprovalCalls: calls });
    Object.assign(window.api!.provider, {
      respondApproval: async (args: unknown) => { calls.push(args); return { ok: true }; },
    });
    useAppStore.setState({
      activeTurnIdsByTask: Object.fromEntries(ids.map((id) => [id, "turn-" + id])),
      taskWorkspaceIdById: Object.fromEntries(ids.map((id) => [id, "scale-workspace-0"])),
      messagesByTask: Object.fromEntries(ids.map((id) => [id, [{
        id: "message-" + id, turnId: "turn-" + id, role: "assistant", providerId: "codex", model: "gpt-5", content: "",
        parts: [{
          type: "approval", requestId: "request-" + id, toolName: "Bash",
          input: "bun test " + id, description: "Validate " + id, state: "approval-requested",
        }],
      }]])),
    });
  });
  const view = await openBridge(page, 8);
  await expect(view.bridge.locator('[data-bridge-filter="attention"]')).toHaveText("Attention 2");
  await view.rows.filter({ hasText: "Scale task 0000" }).click();
  await expect(view.detail.getByRole("button", { name: "Allow once" })).toBeVisible();
  return view;
}

function sent(page: Page) {
  return page.evaluate(() => (window as unknown as { bridgeApprovalCalls: unknown[] }).bridgeApprovalCalls);
}

test("Bridge actions affect only one request even after selection shortcuts and next-request navigation", async ({ page }) => {
  const { bridge, detail, selected } = await seed(page);
  await selected.focus();
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("x");
  await expect(bridge.locator("[data-bridge-bulk-control]")).toHaveCount(0);
  await expect(selected).toHaveCount(1);
  expect(await sent(page)).toEqual([]);
  await page.keyboard.press("n");
  await expect(selected).toContainText("Scale task 0001");
  await expect(detail).toContainText("Validate scale-0001");
  await detail.getByRole("button", { name: "Next request" }).click();
  await expect(selected).toContainText("Scale task 0000");
  await detail.getByRole("button", { name: "Allow once" }).click();
  await expect.poll(() => sent(page)).toEqual([expect.objectContaining({
    approved: true, turnId: "turn-scale-0000", requestId: "request-scale-0000",
  })]);
  await expect(bridge.locator('[data-bridge-filter="attention"]')).toHaveText("Attention 1");
  await expect(selected).toContainText("Scale task 0000");
  await detail.getByRole("button", { name: "Next request" }).click();
  await expect(selected).toContainText("Scale task 0001");
  await expect(detail.getByRole("button", { name: "Allow once" })).toBeVisible();
  expect(await sent(page)).toHaveLength(1);
});

test("a replaced request is never substituted under the approval button", async ({ page }) => {
  const { selected, detail } = await seed(page);
  await page.evaluate(async () => {
    const { useAppStore } = await import(performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/app.store.ts")?.name ?? "/src/store/app.store.ts");
    const { messagesByTask } = useAppStore.getState();
    const task = "scale-0000";
    const original = messagesByTask[task][0];
    useAppStore.setState({ messagesByTask: { ...messagesByTask, [task]: [{
      ...original, id: "replacement-message", parts: [{
        ...original.parts[0], requestId: "replacement", description: "Validate the new revision",
      }],
    }] } });
  });
  await expect(selected).toContainText("Scale task 0000");
  await expect(detail.getByRole("button", { name: "Allow once" })).toHaveCount(0);
  expect(await sent(page)).toEqual([]);
  await detail.getByRole("button", { name: "Show request" }).click();
  await expect(detail).toContainText("Validate the new revision");
  await detail.getByRole("button", { name: "Deny" }).click();
  await expect.poll(() => sent(page)).toEqual([expect.objectContaining({ approved: false, requestId: "replacement" })]);
});
