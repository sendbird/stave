import { expect, test, type Page } from "@playwright/test";

/**
 * The Task panel on the preview, at rail width: the state on one line (one
 * status function decides it), what the user must do only while something
 * waits, the result or why it stopped, the conditions still open, and the
 * record views one tab at a time, Overview first. A past turn picked under
 * Activity moves the state with it.
 */
const COPY = {
  en: {
    working: "Working",
    onHold: "Waiting",
    resumes: "Resumes on its own",
    reviewRequest: "Review request",
    waiting: "Needs you",
    finished: "Done",
    stopped: "Stopped",
    needs: "What you need to do",
    result: "Result",
    remaining: "Still open",
    earlier: "Earlier turn",
    latest: "Back to latest",
    answer: "Answer",
    showAnswer: "Show answer",
    pr: "#128",
  },
  ko: {
    working: "작업 중",
    onHold: "대기 중",
    resumes: "자동으로 재개",
    reviewRequest: "요청 보기",
    waiting: "사용자 확인 필요",
    finished: "완료",
    stopped: "중지됨",
    needs: "해야 할 일",
    result: "결과",
    remaining: "남은 조건",
    earlier: "이전 턴",
    latest: "최신 턴으로",
    answer: "답변하기",
    showAnswer: "답변 보기",
    pr: "#128",
  },
} as const;

async function open(page: Page, query: string) {
  await page.setViewportSize({ width: 460, height: 960 });
  await page.goto(`/?stavePreview=task-panel&panelWidth=372&${query}`);
  const frame = page.getByTestId("task-panel-frame");
  await expect(frame).toBeVisible();
  return frame;
}

for (const [lang, theme, density, width, label] of [
  ["en", "light", "regular", 460, "Agent-reported evidence:"],
  ["ko", "dark", "compact", 320, "에이전트가 보고한 근거:"],
] as const) {
  test(`the blocked stage shows its evidence without overflowing (${lang}, ${theme}, ${density})`, async ({ page }) => {
    await page.setViewportSize({ width: width + 40, height: 960 });
    await page.goto(`/?stavePreview=task-panel&task=agent-run&run=blocked-evidence&lang=${lang}&theme=${theme}&density=${density}&panelWidth=${width}`);
    const frame = page.getByTestId("task-panel-frame");
    await frame.getByTestId("task-section-steps").click();
    const evidence = frame.getByText(label, { exact: true }).locator("..");
    await expect(evidence).toBeVisible();
    // The task summary persists across tabs. Inside Overview the alert owns
    // the reason, and the evidence below it must not repeat that reason.
    const reason = "Restore access to the package registry.";
    const summary = frame.getByRole("region", { name: lang === "en" ? "Why it cannot go on" : "계속할 수 없는 이유" });
    await expect(summary.getByText(reason, { exact: true })).toBeVisible();
    const overview = frame.getByRole("tabpanel");
    await expect(overview.getByRole("alert")).toContainText(reason);
    await expect(overview.getByText(reason)).toHaveCount(1);
    await expect(evidence).toContainText("The package registry returned HTTP 503");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const actions = frame.getByTestId("agent-run-panel");
    const size = density === "compact" ? "24px" : "28px";
    const menu = actions.getByRole("button", { name: lang === "en" ? "More run actions" : "실행 추가 동작" });
    await expect(menu).toHaveCSS("height", size);
    await expect(menu).toHaveCSS("width", size);
    await expect(actions.getByRole("button", { name: lang === "en" ? "Pause" : "일시 중지", exact: true })).toHaveCSS("height", size);
    expect(await evidence.evaluate((line) => line.scrollWidth)).toBeLessThanOrEqual(
      await evidence.evaluate((line) => line.clientWidth) + 1,
    );
  });
}

for (const [lang, theme, width] of [["en", "light", 352], ["ko", "dark", 352], ["en", "dark", 550], ["ko", "light", 550]] as const) {
  test(`run contract lines up its labels with the first line of each value (${lang}, ${width})`, async ({ page }) => {
    await page.goto(`/?stavePreview=agent-run&only=agent-run&w=${width}&lang=${lang}&theme=${theme}`);
    const panel = page.locator('[data-preview-case="Agent run panel workflow"]');
    const contract = panel.getByTestId("run-contract-header");
    await expect(contract.locator("dd")).toHaveCount(4);
    await expect(contract.locator("dd").nth(2)).toHaveText(lang === "en" ? "All 3 stages report completion." : "3개 단계 모두 완료 보고");
    const toggle = contract.getByRole("button", { name: lang === "en" ? "Show rules" : "규칙 보기" });
    const guidance = contract.getByText(lang === "en" ? /Asks first for writes/ : /저장소 밖 쓰기/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(guidance).toBeHidden();
    await toggle.press("Enter");
    await expect(guidance).toBeVisible();
    const hide = contract.getByRole("button", { name: lang === "en" ? "Hide rules" : "규칙 접기" });
    await expect(hide).toHaveAttribute("aria-expanded", "true");
    await hide.press("Space");
    await expect(guidance).toBeHidden();
    await expect(panel.locator('[aria-current="step"]')).toContainText(lang === "en" ? "In progress for" : "째 진행 중");
    await page.evaluate(() => document.fonts.ready);
    const metrics = await contract.locator("dt").evaluateAll((labels) => labels.map((label) => {
      const value = label.nextElementSibling!;
      const icon = label.querySelector("svg")!.getBoundingClientRect();
      const box = value.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(value).lineHeight);
      return {
        labelSize: getComputedStyle(label).fontSize,
        textSize: getComputedStyle(value).fontSize,
        offset: icon.top + icon.height / 2 - (box.top + line / 2),
        overflow: value.scrollWidth - value.clientWidth,
      };
    }));
    for (const metric of metrics) {
      expect(metric.labelSize).toBe("13px");
      expect(metric.textSize).toBe("14px");
      // The label icon and first line share a line box, allowing fractional pixel rounding.
      expect(Math.abs(metric.offset)).toBeLessThanOrEqual(0.5);
      expect(metric.overflow).toBeLessThanOrEqual(1);
    }
  });
}

for (const lang of ["en", "ko"] as const) {
  const copy = COPY[lang];
  for (const theme of ["light", "dark"] as const) {
    test(`a failed last turn reads Stopped with its reason and opens on that failure (${lang}, ${theme})`, async ({ page }) => {
      const frame = await open(page, `task=plain&lang=${lang}&theme=${theme}`);
      await expect(frame.getByRole("tablist")).toHaveCount(1);
      await expect(frame.getByRole("tab")).toHaveCount(3);
      await expect(frame.locator("details[data-testid='task-details']")).toHaveCount(0);
      const state = frame.getByTestId("task-state");
      await expect(state).toContainText(copy.stopped);
      // One status: the run header's "Completed" no longer sits beside the failed turn.
      await expect(frame.getByText(lang === "en" ? "Last run" : "최근 실행", { exact: true })).toHaveCount(0);
      await expect(state).not.toContainText(copy.finished);
      const result = frame.getByRole("region", { name: copy.result });
      await expect(result).toContainText("Stream closed before the turn finished.");
      await expect(frame.getByTestId("task-section-steps")).toHaveAttribute("aria-selected", "true");
      await result.getByRole("button", { name: lang === "en" ? "View activity" : "활동 기록 보기" }).click();
      await expect(frame.getByTestId("task-section-activity")).toHaveAttribute("aria-selected", "true");
      await expect(frame.getByTestId("turn-record")).toBeVisible();
      // Removed: the list/timeline switch, the approval tallies and the record's internal notes.
      await expect(frame.getByTestId("turn-activity-view")).toHaveCount(0);
      await expect(frame.getByTestId("turn-approval-record")).toHaveCount(0);
      await expect(frame.getByText(/keep the record small|기록을 작게/)).toHaveCount(0);
      // Nothing waits on the user, so that section is absent.
      await expect(frame.getByRole("region", { name: copy.needs })).toHaveCount(0);
    });
  }

  test(`a finished task leads with its pull request and answer (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=plain&outcome=completed&lang=${lang}`);
    await expect(frame.getByTestId("task-state")).toContainText(copy.finished);
    const result = frame.getByRole("region", { name: copy.result });
    await expect(result.getByRole("link", { name: new RegExp(copy.pr) })).toBeVisible();
    await expect(result.getByRole("button", { name: copy.showAnswer })).toBeVisible();
    await expect(frame.getByTestId("task-section-steps")).toHaveAttribute("aria-selected", "true");
  });

  test(`a running agent run lists only open conditions and shows its stages in Overview (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=agent-run&lang=${lang}`);
    await expect(frame.getByTestId("task-state")).toContainText(copy.working);
    const remaining = frame.getByRole("region", { name: copy.remaining });
    await expect(remaining).toContainText("The default page size is documented");
    await expect(remaining).not.toContainText("/users accepts limit and offset");
    await expect(frame.getByRole("region", { name: copy.result })).toHaveCount(0);
    await expect(frame.getByTestId("agent-run-panel")).toBeVisible();
    await expect(frame.getByTestId("agent-run-panel").locator("[data-stage-track]")).toHaveCount(1);
    const stages = frame.getByRole("button", { name: lang === "en" ? "Stage details" : "단계별 세부 정보", exact: true });
    await expect(stages).toHaveAttribute("aria-expanded", "true");
    await stages.click();
    await expect(stages).toHaveAttribute("aria-expanded", "false");
    await stages.click();
    await frame.getByTestId("task-section-activity").click();
    await expect(frame.getByTestId("agent-run-panel")).toHaveCount(0);
    await expect(frame.getByRole("tabpanel").getByText("bun test tests/users", { exact: false }).first()).toBeVisible();
  });

  test(`a pending question puts the answer first (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=agent-run&pending=user_input&lang=${lang}`);
    await expect(frame.getByTestId("task-state")).toContainText(copy.waiting);
    const needs = frame.getByRole("region", { name: copy.needs });
    await expect(needs.getByRole("button", { name: copy.answer })).toBeVisible();
  });

  test(`picking an earlier turn moves the title and state to that turn (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=plain&lang=${lang}`);
    await expect(frame.getByTestId("task-state")).toContainText(copy.stopped);
    await frame.getByTestId("task-section-activity").click();
    await frame.getByTestId("turn-history-bar").getByRole("combobox").click();
    await page.getByRole("option", { name: /Look at the settings sidebar spacing/ }).click();
    await expect(frame.getByTestId("task-state-title")).toContainText(copy.earlier);
    await expect(frame.getByTestId("task-state")).toContainText(copy.finished);
    await frame.getByTestId("task-section-steps").click();
    await expect(frame.getByTestId("task-state")).toContainText(copy.stopped);
    await frame.getByTestId("task-section-activity").click();
    await expect(frame.getByTestId("task-state")).toContainText(copy.finished);
    await frame.getByRole("button", { name: copy.latest }).click();
    await expect(frame.getByTestId("task-state-title")).toHaveCount(0);
    await expect(frame.getByTestId("task-state")).toContainText(copy.stopped);
  });

  test(`Working says on its line what the live turn runs now, cut to the rail (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=agent-run&lang=${lang}`);
    const state = frame.getByTestId("task-state");
    await expect(state).toContainText(copy.working);
    await expect(state.getByTestId("task-state-activity")).toHaveText("Run command · bun test tests/users");
    await expect(state.getByTestId("task-state-activity")).toHaveCSS("font-size", "14px");
    // One line: the words never wrap and never widen the rail.
    const box = await state.boundingBox();
    expect(box!.height).toBeLessThan(32);
    expect(await frame.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  });

  test(`a run waiting for its usage reset waits on nobody and says when it resumes (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=agent-run&run=usage-wait&lang=${lang}`);
    const state = frame.getByTestId("task-state");
    await expect(state).toHaveAttribute("data-task-state", "on-hold");
    await expect(state).toContainText(copy.onHold);
    await expect(state).not.toContainText(copy.working);
    await expect(frame.getByRole("region", { name: copy.needs })).toHaveCount(0);
    await expect(frame.getByRole("region", { name: copy.resumes })).toContainText(lang === "en" ? "Waiting for usage reset at" : "사용량 초기화를 기다립니다");
  });

  test(`an approval under an older open question shows and jumps to that approval (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=agent-run&older=question&lang=${lang}`);
    const needs = frame.getByRole("region", { name: copy.needs });
    await expect(needs).toContainText("Run the database migration");
    await expect(needs).not.toContainText("Should /users keep returning every row");
    await needs.getByRole("button", { name: copy.reviewRequest }).click();
    const target = await page.evaluate(async () => {
      const { useAppStore } = await import("/src/store/app.store.ts");
      return useAppStore.getState().focusTranscriptToolRequest?.decision ?? null;
    });
    expect(target).toEqual({ messageId: "ma1", requestId: "preview-live-approval" });
  });

  test(`restored messages that stop before the newest saved failure read Stopped (${lang})`, async ({ page }) => {
    const frame = await open(page, `task=plain&restored=1&lang=${lang}`);
    await expect(frame.getByTestId("task-state")).toContainText(copy.stopped);
    const result = frame.getByRole("region", { name: copy.result });
    await expect(result).toContainText("Stream closed before the turn finished.");
    await expect(result.getByRole("button", { name: copy.showAnswer })).toHaveCount(0);
  });
}

for (const [lang, theme, panelWidth, density] of [["en", "light", 420, "regular"], ["ko", "dark", 270, "compact"]] as const) {
  test(`background work fits the task rail and follows available output (${lang}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 1000 });
    await page.goto(`/?stavePreview=task-panel&task=agent-run&background=1&panelWidth=${panelWidth}&lang=${lang}&theme=${theme}&density=${density}`);
    const frame = page.getByTestId("task-panel-frame");
    await frame.getByTestId("task-section-background").click();
    const section = frame.getByRole("region", { name: lang === "en" ? "Background" : "백그라운드", exact: true });
    const rows = section.getByTestId("background-task-row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).getByText("Run the users integration tests")).toHaveCSS("font-size", "14px");
    await expect(rows.nth(0)).toContainText(lang === "en" ? "Provider confirmed" : "프로바이더 확인");
    await expect(rows.nth(2)).toContainText(lang === "en" ? "Inferred" : "추정");
    const stop = lang === "en" ? "Stop" : "중지";
    await expect(rows.nth(0).getByRole("button", { name: stop, exact: true })).toBeVisible();
    await expect(rows.nth(1).getByRole("button", { name: stop, exact: true })).toHaveCount(0);
    await expect(rows.nth(2).getByRole("button", { name: stop, exact: true })).toHaveCount(0);
    const log = lang === "en" ? "Recent output" : "최근 출력";
    const toggle = rows.nth(0).getByRole("button", { name: log, exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    // The capped log box scrolls and follows the end; the text inside it only wraps.
    const tail = rows.nth(0).getByRole("log", { name: log });
    await expect(tail).toContainText(/Batch [1-9]/);
    await expect(tail.locator("pre")).toHaveCSS("font-size", "14px");
    const initialTail = await tail.textContent();
    await expect(tail).not.toHaveText(initialTail!);
    await page.evaluate(() => document.fonts.ready);
    expect(await tail.evaluate((node) => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight > node.clientHeight)).toBe(true);
    expect(await tail.evaluate((node) => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(1);
    expect((await frame.boundingBox())?.width).toBe(panelWidth);
    expect(await frame.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  });
}

test("a completed background command keeps the open log focused and scrolled", async ({ page }) => {
  await page.goto("/?stavePreview=task-panel&task=agent-run&background=1");
  const frame = page.getByTestId("task-panel-frame");
  await frame.getByTestId("task-section-background").click();
  const row = frame.getByTestId("background-task-row").filter({ hasText: "Run the users integration tests" });
  await row.getByRole("button", { name: "Recent output" }).click();
  const log = row.getByRole("log", { name: "Recent output" });
  await expect(log).toHaveAttribute("aria-busy", "true");
  const text = await log.textContent();
  await log.focus();
  const scrollTop = await log.evaluate((node) => {
    node.scrollTop = 45;
    return node.scrollTop;
  });
  expect(scrollTop).toBeGreaterThan(0);
  const original = await log.elementHandle();

  await page.evaluate(async (text) => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const state = useAppStore.getState();
    const taskId = state.activeTaskId!;
    const snapshot = state.providerTurnActivityByTask[taskId]!;
    useAppStore.setState({
      providerTurnActivityByTask: {
        ...state.providerTurnActivityByTask,
        [taskId]: {
          ...snapshot,
          backgroundTasks: snapshot.backgroundTasks!.map((task) => task.status === "running"
            ? { ...task, status: "completed", endedAt: Date.now(), finalOutput: { text: text + "\nCompleted", truncated: true } }
            : task),
        },
      },
    });
  }, text!);

  await expect(log).toContainText("Completed");
  await expect(log).not.toHaveAttribute("aria-busy", "true");
  await expect(log).toBeFocused();
  expect(await log.evaluate((node, initialNode) => node === initialNode, original)).toBe(true);
  expect(await log.evaluate((node) => node.scrollTop)).toBe(scrollTop);
});

for (const [lang, theme, density, width] of [["en", "light", "regular", 480], ["ko", "dark", "compact", 320]] as const) {
  test(`Agent overview shows the assignment and reasons without routine stages (${lang}, ${width})`, async ({ page }) => {
    const query = `/?stavePreview=task-panel&task=agent-run&panelWidth=${width}&lang=${lang}&theme=${theme}&density=${density}`;
    await page.goto(`${query}&run=automatic`);
    const frame = page.getByTestId("task-panel-frame");
    const panel = frame.getByTestId("agent-run-panel");
    await expect(panel).toContainText("Add pagination to the /users API endpoint");
    await expect(frame.getByTestId("task-state")).not.toContainText(COPY[lang].working);
    await expect(frame.getByTestId("task-state-activity")).toContainText("bun test tests/users");
    await expect(frame.getByRole("region", { name: COPY[lang].remaining })).toHaveCount(0);
    await expect(frame.getByTestId("task-section-background")).toHaveCount(0);
    await expect(frame.getByTestId("task-section-subagents")).toBeVisible();
    await expect(panel.locator("[data-stage-track]")).toHaveCount(0);
    await expect(panel.getByTestId("run-contract-header")).toHaveCount(0);
    await page.goto(`${query}&run=reviewing`);
    await expect(panel.getByText("Offset pagination", { exact: true })).toBeVisible();
    await expect(panel.getByText("The client already sends page numbers.")).toBeVisible();
    await expect(frame.getByText("The default page size is documented")).toHaveCount(1);
    await expect(frame).not.toContainText("The assignment is complete and verified.");
    await page.evaluate(() => document.fonts.ready);
    expect(await panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const toggle = panel.getByRole("button", { name: lang === "en" ? "Run details" : "실행 세부 정보" });
    await toggle.click();
    await expect(panel.getByTestId("run-contract-header")).toBeVisible();
    const work = panel.locator('button[aria-controls="agent-run-stage-work"]');
    await work.click();
    await expect(work).toHaveAttribute("aria-expanded", "true");
    await expect(panel.getByText("Offset pagination", { exact: true })).toHaveCount(1);
    await expect(panel.getByText("The client already sends page numbers.", { exact: true })).toHaveCount(1);
    await toggle.click();
    await expect(panel.getByTestId("run-contract-header")).toHaveCount(0);
    await expect(panel.getByText("The client already sends page numbers.")).toBeVisible();
  });
}

for (const [lang, theme, density] of [["en", "light", "regular"], ["ko", "dark", "compact"]] as const) {
  test(`task summary aligns figures with and without a meter in ${lang}/${theme}/${density}`, async ({ page }) => {
    await open(page, `lang=${lang}&theme=${theme}&density=${density}`);
    await page.evaluate(async () => (await import("/tests/e2e/fixtures/turn-outputs.tsx")).mountSplit());
    const summary = page.locator('[data-output-test] [data-summary-layout="panel"]');
    await expect(summary.locator("[data-metric]")).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    const usage = summary.locator('[data-metric="usage"] dd');
    const context = summary.locator('[data-metric="headroom"] dd');
    for (const width of [410, 300]) {
      await summary.evaluate((node, width) => { node.style.width = `${width}px`; }, width);
      const left = (await usage.boundingBox())!;
      const right = (await context.boundingBox())!;
      // Shared grid edges may round to adjacent device pixels.
      if (width === 410) {
        expect(right.x).toBeGreaterThan(left.x);
        expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(0.5);
      } else {
        expect(right.y).toBeGreaterThan(left.y + left.height);
        expect(Math.abs(left.x - right.x)).toBeLessThanOrEqual(0.5);
      }
      expect(await summary.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    }
  });
}

for (const [lang, theme, density, width] of [["en", "light", "regular", 520], ["ko", "dark", "compact", 320]] as const) {
  test(`completed task keeps stage actions and disclosure arrows aligned (${lang}, ${width})`, async ({ page }) => {
    await page.setViewportSize({ width: width + (density === "compact" ? 24 : 32), height: 960 });
    await page.goto(`/?stavePreview=task-panel&task=agent-run&run=completed&${lang === "ko" ? "singleStage&" : ""}panelWidth=${width}&lang=${lang}&theme=${theme}&density=${density}`);
    const frame = page.getByTestId("task-panel-frame");
    const panel = frame.getByTestId("agent-run-panel");
    const summary = panel.getByText("Replaced the fixed minimum width", { exact: false });
    await expect(summary).toBeVisible();
    await page.evaluate(async () => {
      const { useAppStore } = await import("/tests/e2e/prompt-field-runtime.ts");
      useAppStore.setState(state => ({ settings: { ...state.settings, messageFontSize: 20 } }));
      await document.fonts.ready;
    });
    await expect(summary).toHaveCSS("font-size", "13px");
    const action = panel.getByRole("button", { name: lang === "en" ? "Full summary" : "전체 요약" });
    expect((await frame.boundingBox())!.width).toBe(width);
    const pr = panel.getByRole("button", { name: /#612/ });
    const heading = panel.getByRole("heading", { name: lang === "en" ? "Result" : "결과" });
    const center = (box: { y: number; height: number }) => box.y + box.height / 2;
    expect(Math.abs(center((await pr.boundingBox())!) - center((await heading.boundingBox())!))).toBeLessThanOrEqual(1);
    const preview = await summary.boundingBox();
    expect((await action.boundingBox())!.y).toBeLessThan(preview!.y);
    await action.press("Enter");
    await expect(summary).toHaveCSS("font-size", "13px");
    expect((await summary.boundingBox())!.height).toBeGreaterThan(preview!.height);
    await panel.getByRole("button", { name: lang === "en" ? "Collapse summary" : "요약 접기" }).press("Space");
    const details = panel.getByRole("button", { name: lang === "en" ? "Run details" : "실행 세부 정보" });
    const agents = frame.getByTestId("task-section-subagents");
    const edges = [];
    const met = panel.getByRole("button", { name: lang === "en" ? "Met criteria (2)" : "충족한 조건 2개" });
    for (const button of [met, details, agents]) {
      const arrow = button.locator("svg").last();
      const box = (await arrow.boundingBox())!;
      const row = (await button.boundingBox())!;
      expect(Math.abs(box.y + box.height / 2 - row.y - row.height / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.x + box.width - row.x - row.width)).toBeLessThanOrEqual(1);
      edges.push(box.x);
      await button.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await button.press("Space");
    }
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThanOrEqual(1);
    expect(await panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  });
}
