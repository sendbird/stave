import { expect, test } from "@playwright/test";

for (const locale of ["en", "ko"] as const) {
  for (const mode of ["light", "dark"] as const) {
    for (const density of ["regular", "compact"] as const) {
      test(`inline results stay readable: ${locale}/${mode}/${density}`, async ({ page }) => {
        await page.goto("/?stavePreview=agent-messages");
        await page.getByRole("button", { name: "Streaming", exact: true }).click();
        if (mode === "light") await page.getByRole("button", { name: "Dark", exact: true }).click();
        await page.evaluate(async ({ locale, density }) => {
          const { applyAppLocale } = await import("/src/i18n/index.ts");
          applyAppLocale(locale);
          document.documentElement.dataset.uiDensity = density;
          await document.fonts.ready;
        }, { locale, density });
        const region = page.getByTestId("message-subagents");
        const row = region.getByTestId("exchange-row").first();
        await expect(region).toBeVisible();
        // The finished turn folds its settled subagent to one line; the keyboard opens it.
        const fold = region.locator("[data-subagent-fold-trigger]");
        await expect(fold).toHaveAttribute("aria-expanded", "false");
        await expect(fold).toContainText(locale === "en" ? "All results received" : "모두 결과 수신");
        await expect(region.getByTestId("exchange-row")).toHaveCount(0);
        await fold.focus();
        await page.keyboard.press("Enter");
        await expect(fold).toHaveAttribute("aria-expanded", "true");
        await expect(row).toContainText("4 call sites across 2 files.");
        const history = page.locator('button[data-trace-anchor="header"]');
        await expect(history).toContainText("13");
        await expect(history).toHaveAttribute("aria-expanded", "false");
        for (const width of [1100, 390]) {
          await page.setViewportSize({ width, height: 900 });
          const box = await row.boundingBox();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(width);
          const foldBox = (await fold.boundingBox())!;
          expect(foldBox.x + foldBox.width).toBeLessThanOrEqual(width);
          // The preview wraps in its text column; neither text nor identity escapes its row.
          const overflow = await row.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return Math.max(0, ...Array.from(element.querySelectorAll("button, span, svg")).map((child) => {
              const rect = child.getBoundingClientRect();
              return rect.width > 0 ? rect.right - box.right : 0;
            }));
          });
          expect(overflow).toBeLessThanOrEqual(1);
          // The run monitor stays a lifted card with its own state tag, never wider than the column.
          await expect(row.locator("[data-run-status]")).toHaveCount(1);
          await expect(row.getByText("4 call sites across 2 files.", { exact: true })).toHaveCSS("font-size", "14px");
          const trigger = row.locator("button[aria-controls]");
          await expect(trigger).toHaveAccessibleName(locale === "en" ? "View result" : "결과 보기");
          await trigger.focus();
          await page.keyboard.press("Enter");
          await expect(trigger).toHaveAttribute("aria-expanded", "true");
          await expect(row.getByTestId("exchange-detail")).toBeVisible();
          await page.keyboard.press("Enter");
          await expect(trigger).toHaveAttribute("aria-expanded", "false");
        }
        expect(await page.evaluate(() => [...document.fonts].filter((font) => font.status === "error").map((font) => font.family))).toEqual([]);
      });
    }
  }
}

test("one ledger subscription links a child question to its task and updates its result", async ({ page }) => {
  await page.goto("/?stavePreview=agent-messages");
  await expect(page.getByRole("heading", { name: "Agent trace preview" })).toBeVisible();
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const React = (await import(moduleUrl("react"))).default;
    const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
    const { AssistantMessageBody } = await import("/src/components/session/message/assistant-trace.tsx");
    const { TranscriptDelegationsProvider } = await import("/src/components/session/message/transcript-delegations-context.tsx");
    const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
    const { useAppStore } = await import("/src/store/app.store.ts");
    const child = {
      runId: "run-1", stepId: "step-1", parentTaskId: "parent", delegationKey: "review",
      delegatedTaskId: "child", delegatedWorkspaceId: "workspace", delegatedTurnId: "child-turn",
      providerId: "codex", requestedModel: "gpt-6.1-sol", requestedEffort: "high", lifecycle: "one-turn",
      phase: "running", reason: null, attempt: 0, createdAt: new Date(Date.now() - 84_000).toISOString(),
      updatedAt: "2026-01-01T00:00:00.000Z", completedAt: null,
    };
    let calls = 0;
    let change: (event: { parentTaskId: string }) => void;
    window.api.runs = {
      listDelegatedTasks: async () => { document.body.dataset.listCalls = String(++calls); return [{ ...child }]; },
      onDelegatedTasksChanged: (callback: typeof change) => { change = callback; return () => {}; },
    } as typeof window.api.runs;
    useAppStore.setState({
      notifications: [{ id: "question", kind: "task.user_input_requested", taskId: "child", resolvedAt: null }] as never,
      focusTaskAttention: async (args) => { document.body.dataset.openedChild = args.taskId; },
      tasks: [{ id: "child" }] as never,
    });
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.id = "results-harness";
    host.style.cssText = "max-width:760px;padding:24px";
    document.body.append(host);
    const message = {
      role: "assistant", providerId: "codex", turnId: "parent-turn", content: "", parts: [{
        type: "tool_use", toolName: "stave_delegate_task", toolUseId: "call", state: "output-available",
        input: JSON.stringify({ title: "Security review", prompt: "Review the redirect guard" }),
        output: JSON.stringify({ delegation: { accepted: true, child } }),
      }],
    };
    createRoot(host).render(React.createElement(StaveDesignProvider, null,
      React.createElement(TranscriptDelegationsProvider, { taskId: "parent" },
        React.createElement(AssistantMessageBody, { message, taskId: "parent", messageId: "m1", streamingEnabled: false }),
        React.createElement(AssistantMessageBody, { message: { ...message, parts: [{ type: "text", text: "Another message" }] }, taskId: "parent", messageId: "m2", streamingEnabled: false }),
      )));
    const settle = document.createElement("button");
    settle.textContent = "Fixture: return result";
    settle.onclick = () => {
      Object.assign(child, { phase: "completed", resultCarried: false, result: "The redirect needs a guard.", completedAt: "2026-01-01T00:01:00.000Z" });
      change({ parentTaskId: "parent" });
    };
    document.body.append(settle);
    const deliver = document.createElement("button");
    deliver.textContent = "Fixture: commit parent turn";
    deliver.onclick = () => {
      Object.assign(child, { resultCarried: true });
      change({ parentTaskId: "parent" });
    };
    document.body.append(deliver);
    const fail = document.createElement("button");
    fail.textContent = "Fixture: fail child";
    fail.onclick = () => {
      Object.assign(child, { phase: "failed", reason: "Permission check failed", completedAt: new Date().toISOString() });
      change({ parentTaskId: "parent" });
    };
    document.body.append(fail);
  });
  const region = page.locator("#results-harness").getByTestId("message-subagents");
  await expect(region).toHaveCount(1);
  await expect(page.locator("body")).toHaveAttribute("data-list-calls", "1");
  await expect(region).toContainText(/needs you/i);
  const liveRow = region.getByTestId("exchange-row");
  await expect(liveRow.locator('[data-motion="moving"]')).toHaveCount(0);
  for (const width of [360, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    expect(await liveRow.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("body")).toHaveAttribute("data-list-calls", "1");
  await region.getByRole("button", { name: "Answer in the subagent task" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-opened-child", "child");
  await page.getByRole("button", { name: "Fixture: return result" }).click();
  await expect(region).toContainText("The redirect needs a guard.");
  await expect(region).toContainText("Delivery to parent not confirmed");
  // Delivery not confirmed keeps the row in view even though the list folded.
  await expect(region.locator("[data-subagent-fold-trigger]")).toHaveAttribute("aria-expanded", "false");
  await expect(region.getByTestId("exchange-row")).toHaveCount(1);
  await page.getByRole("button", { name: "Fixture: commit parent turn" }).click();
  // Received: only the one-line summary remains until the reader opens it.
  await expect(region.locator("[data-subagent-fold-summary]")).toHaveText("All results received");
  await expect(region.getByTestId("exchange-row")).toHaveCount(0);
  await region.locator("[data-subagent-fold-trigger]").click();
  await expect(region).toContainText("Included in a parent turn");
  await expect(region.getByTestId("exchange-row")).toHaveCount(1);
  await expect(region.getByRole("button", { name: "Answer in the subagent task" })).toHaveCount(0);
  await expect(liveRow.locator('[data-motion="moving"]')).toHaveCount(0);
  await liveRow.getByRole("button", { name: "View result" }).click();
  await expect(liveRow.getByTestId("exchange-detail")).toBeVisible();
  await page.getByRole("button", { name: "Fixture: fail child" }).click();
  await expect(liveRow).toHaveAttribute("data-exchange-status", "failed");
  await expect(liveRow).toContainText("Permission check failed");
  await expect(liveRow).not.toContainText("Result returned by the subagent");
});

test("several subagents sit side by side, wrap on a narrow column and an open one takes the row", async ({ page }) => {
  await page.goto("/?stavePreview=agent-messages");
  await expect(page.getByRole("heading", { name: "Agent trace preview" })).toBeVisible();
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const React = (await import(moduleUrl("react"))).default;
    const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
    const { AssistantMessageBody } = await import("/src/components/session/message/assistant-trace.tsx");
    const { TranscriptDelegationsProvider } = await import("/src/components/session/message/transcript-delegations-context.tsx");
    const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
    const base = {
      runId: "run-1", parentTaskId: "parent", delegatedWorkspaceId: "workspace", providerId: "codex",
      requestedModel: "gpt-6.1-sol", requestedEffort: "high", lifecycle: "one-turn", reason: null, attempt: 0,
      createdAt: new Date(Date.now() - 84_000).toISOString(), updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const children = [
      { ...base, stepId: "s1", delegationKey: "security", delegatedTaskId: "c1", delegatedTurnId: "t1", phase: "running", completedAt: null },
      { ...base, stepId: "s2", delegationKey: "tests", delegatedTaskId: "c2", delegatedTurnId: "t2", phase: "completed", result: "All 27 focused tests pass.", completedAt: new Date().toISOString() },
      { ...base, stepId: "s3", delegationKey: "docs", delegatedTaskId: "c3", delegatedTurnId: "t3", phase: "failed", reason: "Permission check failed", completedAt: new Date().toISOString() },
    ];
    window.api.runs = {
      listDelegatedTasks: async () => children,
      onDelegatedTasksChanged: () => () => {},
    } as unknown as typeof window.api.runs;
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.id = "results-harness";
    host.style.cssText = "max-width:760px;padding:24px";
    document.body.append(host);
    const titles = ["Security review", "Run focused tests", "Update the guide"];
    const message = {
      role: "assistant", providerId: "codex", turnId: "parent-turn", content: "",
      parts: children.map((child, index) => ({
        type: "tool_use", toolName: "stave_delegate_task", toolUseId: `call-${index}`, state: "output-available",
        input: JSON.stringify({ title: titles[index], prompt: titles[index] }),
        output: JSON.stringify({ delegation: { accepted: true, child } }),
      })),
    };
    createRoot(host).render(React.createElement(StaveDesignProvider, null,
      React.createElement(TranscriptDelegationsProvider, { taskId: "parent" },
        React.createElement(AssistantMessageBody, { message, taskId: "parent", messageId: "m1", streamingEnabled: false }))));
  });
  const region = page.locator("#results-harness").getByTestId("message-subagents");
  const rows = region.getByTestId("exchange-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText("All 27 focused tests pass.");
  await expect(rows.nth(2)).toContainText("Permission check failed");
  const boxes = async () => Promise.all([0, 1, 2].map(async (index) => (await rows.nth(index).boundingBox())!));

  await page.setViewportSize({ width: 1200, height: 900 });
  let [first, second, third] = await boxes();
  expect(Math.abs(first.y - second.y)).toBeLessThanOrEqual(1);
  expect(second.x).toBeGreaterThan(first.x + first.width - 1);
  expect(Math.abs(first.height - second.height)).toBeLessThanOrEqual(1);
  expect(third.y).toBeGreaterThan(first.y);

  await page.setViewportSize({ width: 360, height: 900 });
  [first, second, third] = await boxes();
  expect(Math.abs(first.x - second.x)).toBeLessThanOrEqual(1);
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  for (const box of [first, second, third]) expect(box.x + box.width).toBeLessThanOrEqual(360);

  await page.setViewportSize({ width: 1200, height: 900 });
  await rows.nth(0).locator("button[aria-controls]").click();
  await expect(rows.nth(0).getByTestId("exchange-detail")).toBeVisible();
  const list = (await region.getByTestId("exchange-row").first().locator("..").boundingBox())!;
  [first, second] = await boxes();
  expect(Math.abs(first.width - list.width)).toBeLessThanOrEqual(1);
  expect(second.y).toBeGreaterThan(first.y + first.height - 1);
});

test("a long card title wraps before the state tag instead of running under it", async ({ page }) => {
  await page.goto("/?stavePreview=agent-messages");
  await expect(page.getByRole("heading", { name: "Agent trace preview" })).toBeVisible();
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const React = (await import(moduleUrl("react"))).default;
    const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
    const { AssistantMessageBody } = await import("/src/components/session/message/assistant-trace.tsx");
    const { TranscriptDelegationsProvider } = await import("/src/components/session/message/transcript-delegations-context.tsx");
    const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
    const children = [0, 1, 2].map((index) => ({
      runId: "run-1", parentTaskId: "parent", delegatedWorkspaceId: "workspace", providerId: "codex",
      requestedModel: "gpt-6.2-sol", requestedEffort: "high", lifecycle: "one-turn", reason: null, attempt: 0,
      createdAt: new Date(Date.now() - 84_000).toISOString(), updatedAt: "2026-01-01T00:00:00.000Z",
      stepId: `s${index}`, delegationKey: `k${index}`, delegatedTaskId: `c${index}`, delegatedTurnId: `t${index}`,
      phase: "completed", completedAt: new Date().toISOString(),
    }));
    window.api.runs = {
      listDelegatedTasks: async () => children,
      onDelegatedTasksChanged: () => () => {},
    } as unknown as typeof window.api.runs;
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.id = "results-harness";
    host.style.cssText = "max-width:960px;padding:24px";
    document.body.append(host);
    const titles = ["WP-A: PR base check start, outcome metric (Sol)", "Codex review: power Tars shared task", "Codex review: run budget coordinator trial"];
    const message = {
      role: "assistant", providerId: "codex", turnId: "parent-turn", content: "",
      parts: titles.map((title, index) => ({
        type: "tool_use", toolName: "stave_delegate_task", toolUseId: `call-${index}`, state: "output-available",
        input: JSON.stringify({ title, prompt: title }),
        output: JSON.stringify({ delegation: { accepted: true, child: children[index] } }),
      })),
    };
    createRoot(host).render(React.createElement(StaveDesignProvider, null,
      React.createElement(TranscriptDelegationsProvider, { taskId: "parent" },
        React.createElement(AssistantMessageBody, { message, taskId: "parent", messageId: "m1", streamingEnabled: false }))));
  });
  const region = page.locator("#results-harness").getByTestId("message-subagents");
  const rows = region.getByTestId("exchange-row");
  // Finished without evidence that the parent received them: done, not received.
  await expect(region.locator("[data-subagent-fold-summary]")).toHaveText("3 finished");
  await expect(rows).toHaveCount(0);
  await region.locator("[data-subagent-fold-trigger]").click();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).not.toContainText("Result received");
  for (const width of [1100, 760, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    for (const row of await rows.all()) {
      const gap = await row.evaluate((element) => {
        const title = element.querySelector("h3")!;
        const head = title.parentElement!.parentElement!;
        const tag = head.lastElementChild!;
        const range = document.createRange();
        range.selectNodeContents(title);
        const textRight = Math.max(...Array.from(range.getClientRects()).map((rect) => rect.right));
        return { tag: tag.getBoundingClientRect().left - textRight, box: tag.getBoundingClientRect().left - title.getBoundingClientRect().right };
      });
      expect(gap.box).toBeGreaterThanOrEqual(0);
      expect(gap.tag).toBeGreaterThanOrEqual(0);
    }
  }
});

for (const { locale, theme, width } of [
  { locale: "en", theme: "light", width: 1100 },
  { locale: "ko", theme: "dark", width: 360 },
] as const) {
  test(`subagents fold after the parent turn and keep attention rows in view at ${width}px in ${locale}/${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/?stavePreview=agent-messages");
    await expect(page.getByRole("heading", { name: "Agent trace preview" })).toBeVisible();
    if (theme === "light") await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.evaluate(async (locale) => {
      const resources = performance.getEntriesByType("resource");
      const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
      const React = (await import(moduleUrl("react"))).default;
      const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
      const { applyAppLocale } = await import("/src/i18n/index.ts");
      const { AssistantMessageBody } = await import("/src/components/session/message/assistant-trace.tsx");
      const { TranscriptDelegationsProvider } = await import("/src/components/session/message/transcript-delegations-context.tsx");
      const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
      const { useAppStore } = await import("/src/store/app.store.ts");
      applyAppLocale(locale);
      const base = {
        runId: "run-1", parentTaskId: "parent", delegatedWorkspaceId: "workspace", providerId: "codex",
        requestedModel: "gpt-6.1-sol", requestedEffort: "high", lifecycle: "one-turn", reason: null, attempt: 0,
        createdAt: new Date(Date.now() - 84_000).toISOString(), updatedAt: "2026-01-01T00:00:00.000Z",
      };
      const children = [
        { ...base, stepId: "s1", delegationKey: "security", delegatedTaskId: "c1", delegatedTurnId: "t1", phase: "running", completedAt: null },
        { ...base, stepId: "s2", delegationKey: "tests", delegatedTaskId: "c2", delegatedTurnId: "t2", phase: "completed", result: "All 27 focused tests pass.", resultCarried: true, completedAt: new Date().toISOString() },
      ];
      let change: (event: { parentTaskId: string }) => void = () => {};
      window.api.runs = {
        listDelegatedTasks: async () => children.map((child) => ({ ...child })),
        onDelegatedTasksChanged: (callback: typeof change) => { change = callback; return () => {}; },
      } as unknown as typeof window.api.runs;
      useAppStore.setState({ tasks: [{ id: "c1" }, { id: "c2" }] as never });
      document.getElementById("root")!.style.display = "none";
      const host = document.createElement("div");
      host.id = "fold-harness";
      host.style.cssText = "max-width:760px;padding:16px";
      document.body.append(host);
      const message = (isStreaming: boolean) => ({
        role: "assistant", providerId: "codex", turnId: "parent-turn", content: "", isStreaming,
        parts: children.map((child, index) => ({
          type: "tool_use", toolName: "stave_delegate_task", toolUseId: `call-${index}`, state: "output-available",
          input: JSON.stringify({ title: ["Security review", "Run focused tests"][index], prompt: "Review" }),
          output: JSON.stringify({ delegation: { accepted: true, child } }),
        })),
      });
      const root = createRoot(host);
      const render = (isStreaming: boolean) => root.render(React.createElement(StaveDesignProvider, null,
        React.createElement(TranscriptDelegationsProvider, { taskId: "parent" },
          React.createElement(AssistantMessageBody, { message: message(isStreaming), taskId: "parent", messageId: "m1", streamingEnabled: true }))));
      render(true);
      const fixture = (label: string, run: () => void) => {
        const button = document.createElement("button");
        button.textContent = label;
        button.onclick = run;
        document.body.append(button);
      };
      fixture("Fixture: end parent turn", () => render(false));
      fixture("Fixture: child returns", () => {
        Object.assign(children[0]!, { phase: "completed", result: "No open redirects.", resultCarried: true, completedAt: new Date().toISOString() });
        change({ parentTaskId: "parent" });
      });
      fixture("Fixture: retry child", () => {
        children[0]!.attempt += 1;
        change({ parentTaskId: "parent" });
      });
      fixture("Fixture: child asks", () => {
        useAppStore.setState({ notifications: [{ id: "question", kind: "task.user_input_requested", taskId: "c1", resolvedAt: null }] as never });
      });
      await document.fonts.ready;
    }, locale);
    const ko = locale === "ko";
    const region = page.locator("#fold-harness").getByTestId("message-subagents");
    const fold = region.locator("[data-subagent-fold-trigger]");
    const summary = region.locator("[data-subagent-fold-summary]");
    const rows = region.getByTestId("exchange-row");
    // While the parent runs the list is open, live work first.
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(rows).toHaveCount(2);
    await expect(summary).toHaveText(ko ? "작업 중 1명 · 결과 수신 1명" : "1 working · 1 result received");
    await expect(rows.first()).toHaveAttribute("data-exchange-status", "running");
    // The parent ends while a child still runs: it stays open and says so.
    await page.getByRole("button", { name: "Fixture: end parent turn" }).click();
    await expect(summary).toHaveText(ko ? "백그라운드 1명 · 결과 수신 1명" : "1 in the background · 1 result received");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    // Folded by hand, the background child stays in view with its actions; a question surfaces.
    await fold.focus();
    await page.keyboard.press("Enter");
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute("data-exchange-status", "running");
    await page.getByRole("button", { name: "Fixture: child asks" }).click();
    await expect(rows.first()).toHaveAttribute("data-exchange-status", "needs_user");
    await expect(region.getByRole("button", { name: ko ? "하위 작업에서 답변하기" : "Answer in the subagent task" })).toBeVisible();
    // Geometry: the folded line and its row stay inside the column.
    for (const locator of [fold, rows.first()]) {
      const box = (await locator.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const foldGeometry = await fold.evaluate((element) => {
      const boxes = Array.from(element.children, (child) => child.getBoundingClientRect());
      const centers = boxes.map((box) => box.y + box.height / 2);
      return { drift: Math.max(...centers) - Math.min(...centers), overflow: element.scrollWidth - element.clientWidth };
    });
    expect(foldGeometry.drift).toBeLessThanOrEqual(1);
    expect(foldGeometry.overflow).toBeLessThanOrEqual(1);
    // Reopened by the reader, the list stays open after every child settles.
    await fold.focus();
    await page.keyboard.press("Enter");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Fixture: child returns" }).click();
    await expect(summary).toHaveText(ko ? "모두 결과 수신" : "All results received");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(rows).toHaveCount(2);
    // A retry supersedes the original call. Folding must leave that call reachable.
    await page.getByRole("button", { name: "Fixture: retry child" }).click();
    await expect(rows.first()).toHaveAttribute("data-exchange-status", "unresolved");
    await fold.click();
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAttribute("data-exchange-status", "unresolved");
    await expect(rows.getByTestId("subagent-view-progress")).toBeVisible();
  });
}

test("a parent that ends after its children settle folds them without a reader choice", async ({ page }) => {
  await page.goto("/?stavePreview=agent-messages");
  await expect(page.getByRole("heading", { name: "Agent trace preview" })).toBeVisible();
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const React = (await import(moduleUrl("react"))).default;
    const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
    const { AssistantMessageBody } = await import("/src/components/session/message/assistant-trace.tsx");
    const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    host.id = "native-harness";
    document.body.append(host);
    const message = (isStreaming: boolean) => ({
      role: "assistant", providerId: "claude-code", turnId: "native-turn", content: "", isStreaming,
      parts: [
        { type: "tool_use", toolName: "Task", toolUseId: "agent-1", state: "output-available", output: "Two call sites.",
          input: JSON.stringify({ description: "Find callers", subagent_type: "Explore" }) },
        { type: "tool_use", toolName: "Task", toolUseId: "agent-2", state: "output-error", output: "Permission check failed",
          input: JSON.stringify({ description: "Edit docs", subagent_type: "general-purpose" }) },
      ],
    });
    const root = createRoot(host);
    const render = (isStreaming: boolean) => root.render(React.createElement(StaveDesignProvider, null,
      React.createElement(AssistantMessageBody, { message: message(isStreaming), taskId: "parent", messageId: "native", streamingEnabled: false })));
    render(true);
    const end = document.createElement("button");
    end.textContent = "Fixture: end parent turn";
    end.onclick = () => render(false);
    document.body.append(end);
  });
  const region = page.locator("#native-harness").getByTestId("message-subagents");
  const fold = region.locator("[data-subagent-fold-trigger]");
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(region.getByTestId("exchange-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Fixture: end parent turn" }).click();
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(region.locator("[data-subagent-fold-summary]")).toHaveText("1 result received · 1 failed");
  // The failure stays in view; the received result folds into the line.
  await expect(region.getByTestId("exchange-row")).toHaveCount(1);
  await expect(region.getByTestId("exchange-row")).toHaveAttribute("data-exchange-status", "failed");
});
