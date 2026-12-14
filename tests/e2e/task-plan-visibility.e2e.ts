import { expect, test } from "@playwright/test";

for (const width of [384, 760]) {
  for (const theme of ["light", "dark"]) {
    test(`the plan has its own row, open by default, with Plan 1/3 said once at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: width + 64, height: 900 });
      await page.goto(`/?stavePreview=agent-run&only=plan-visibility&w=${width}&theme=${theme}`);
      await expect(page.getByRole("button", { name: "Write plan", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Write plan", exact: true }).click();
      const shelf = page.getByTestId("composer-shelf");
      // The Progress tab's plan is the design system's Plan: a plan that appears says nothing of its backlog.
      const panelPlan = page.getByTestId("agent-run-panel").getByRole("group", { name: "Plan", exact: true });
      await expect(panelPlan).toContainText("1 / 3");
      await expect(panelPlan.locator('[aria-current="step"]')).toContainText("Implement the fix");
      await expect(panelPlan.locator('[aria-live="polite"]')).toHaveText(["", ""]);
      const run = page.getByTestId("agent-run-bar");
      // The run line says what the agent is doing; the plan row says the step and the count, once.
      await expect(run.getByTestId("shelf-run-text")).not.toContainText("Implement the fix");
      await expect(run.getByTestId("shelf-run-text")).not.toContainText("Planning");
      await expect(run.getByTestId("composer-shelf-todo-progress")).toHaveCount(0);
      const toggle = shelf.getByTestId("shelf-plan-toggle");
      const plan = page.getByTestId("shelf-plan");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(toggle).toHaveText(/^Plan\s*1\/3/);
      await expect(plan).toBeVisible();
      await expect(shelf.getByText("1/3", { exact: true })).toHaveCount(1);
      // The design system's own title stays for assistive tech only, off screen.
      expect(await shelf.evaluate((element) => [...element.querySelectorAll("span")]
        .filter((span) => span.textContent === "Plan" && span.getBoundingClientRect().width > 1).length)).toBe(1);
      await expect(shelf.locator("details")).toHaveCount(0);
      // Every step, the finished one too; no fold of its own, and the step it is on is named once.
      await expect(plan.getByText(/^Inspect the affected contract/)).toBeVisible();
      await expect(plan.getByText(/^Open the pull request/)).toBeVisible();
      await expect(plan).not.toContainText("Run focused checks");
      await expect(shelf.getByRole("button", { name: /Show \d+ done/ })).toHaveCount(0);
      await expect(shelf.getByText(/^Implement the fix/)).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      const geometry = await plan.evaluate((element) => {
        const items = [...element.querySelectorAll("li")].map((row) => {
          const mark = row.children[0].getBoundingClientRect();
          const text = row.children[1].getBoundingClientRect();
          return { left: text.left, markRight: mark.right, top: text.top, markTop: mark.top, markHeight: mark.height, lineHeight: parseFloat(getComputedStyle(row.children[1]).lineHeight) };
        });
        return { scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, items };
      });
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
      for (const row of geometry.items) {
        expect(row.markRight).toBeLessThan(row.left);
        expect(Math.abs((row.markTop + row.markHeight / 2) - (row.top + row.lineHeight / 2))).toBeLessThanOrEqual(1);
      }
      // Folded with the keyboard, it is one line: the header and the step it is on.
      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(plan).toHaveCount(0);
      await expect(toggle).toContainText("Implement the fix");
      const folded = await toggle.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return { height: bounds.height, lineHeight: parseFloat(getComputedStyle(element).lineHeight), scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
      });
      expect(folded.height).toBeLessThan(folded.lineHeight * 2 + 16);
      expect(folded.scrollWidth).toBeLessThanOrEqual(folded.clientWidth + 1);
      // The same plan updating keeps the fold the user chose.
      await page.getByRole("button", { name: "Finish worker", exact: true }).click();
      await expect(toggle).toContainText("Review the result and verify every affected surface");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.focus();
      await page.keyboard.press("Space");
      await expect(plan).toBeVisible();
      // The activity toggle opens the log only; the plan keeps its own row.
      const activity = run.getByRole("button", { name: "Show activity details", exact: true });
      await activity.click();
      await expect(run.getByRole("button", { name: "Hide activity details", exact: true })).toHaveAttribute("aria-expanded", "true");
      await expect(shelf.getByText(/^Open the pull request/)).toHaveCount(1);
      // Then the Progress tab says only what changed, with the count.
      await expect(panelPlan.locator('[aria-live="polite"]').filter({ hasText: "1 of 3 complete" })).toHaveCount(1);
      await page.getByRole("button", { name: "Save between turns", exact: true }).click();
      // Between turns the plan stays, and nothing runs: the step it is on stays current, on a still mark.
      await expect(toggle).toHaveText(/1\/3/);
      await expect(plan.locator('[role="status"], svg.lucide-loader-circle')).toHaveCount(0);
      await expect(plan.locator('[aria-current="step"]')).toHaveCount(1);
      for (const locale of ["en", "ko"]) {
        for (const density of ["regular", "compact"]) {
          await page.evaluate(async ({ locale, density }) => {
            const { applyAppLocale } = await import("/src/i18n/index.ts");
            applyAppLocale(locale);
            document.documentElement.dataset.uiDensity = density;
            await document.fonts.ready;
          }, { locale, density });
          await expect(toggle).toContainText(locale === "ko" ? "계획" : "Plan");
          expect(await plan.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
          expect(await shelf.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
          await expect(plan.getByText(/^Open the pull request/)).toBeVisible();
        }
      }
      await shelf.screenshot({ path: `.stave/scratch/agents/shelf/plan-visibility-${width}-${theme}.png` });
    });
  }
}


test("ordinary tasks expose their latest plan before the flow in Overview", async ({ page }) => {
  // The direct task opens on Overview.
  await page.goto("/?stavePreview=task-panel&task=plain&panelWidth=384");
  await page.getByTestId("task-section-steps").click();
  const panel = page.getByRole("tabpanel", { name: "Overview", exact: true });
  await expect(panel.getByRole("group", { name: "Plan", exact: true })).toBeVisible();
  const order = await panel.evaluate((element) => {
    const plan = element.querySelector('[data-aui-component="plan"], [role="group"]');
    const flow = element.querySelector('[aria-label="Flow"]');
    return Boolean(plan && flow && (plan.compareDocumentPosition(flow) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(order).toBe(true);
});
