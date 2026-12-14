import { expect, test } from "@playwright/test";
import { seedBridgeScale } from "./bridge-scale.fixture";

/*
 * The Agents tab on the dev preview (`?stavePreview=agents`), which seeds one
 * custom agent and a repository with agent files, and stubs the agent calls.
 */

test.describe("agents", () => {
  test("repository agent files are listed with what was not carried over", async ({ page }) => {
    await page.goto("/?stavePreview=agents");
    await page.getByRole("button", { name: /^Release notes/ }).click();
    await page.getByRole("button", { name: "Agent settings" }).click();
    await expect(page.getByText("From repository · .claude/agents/release-notes.md", { exact: false })).toBeVisible();
    await expect(page.getByRole("region", { name: "Read from the file" }).getByText("hooks")).toBeVisible();

    // A clash with a built-in id and an unreadable file are reported, not hidden.
    await page.getByText("2 agent files were not used").filter({ visible: true }).click();
    await expect(page.getByText(/a built-in agent already has the id "reviewer"/).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(".cursor/agents/broken.md", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Reviewer/ })).toBeVisible();
  });

  test("Assign in Kickoff starts directly from the source step", async ({ page }) => {
    await page.goto("/?stavePreview=kickoff&agent=1");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Kick off workspace")).toBeVisible();
    await dialog.getByRole("button", { name: "Assign", exact: true }).click();
    // The preview's Kickoff start creates nothing and reports so.
    await expect(page.getByText("Preview only. No workspace was created.")).toBeVisible();
  });

  test("Kickoff opens with an agent preselected in both phases", async ({ page }) => {
    await page.goto("/?stavePreview=kickoff&agent=1");
    const dialog = page.getByRole("dialog");
    // Source phase shows Who with the agent chosen and an Assign quick path.
    await expect(dialog.getByText("Who")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Assign" })).toBeVisible();
  });

  test("the Agents surface shows Agents and My standards, and no Workflows tab", async ({ page }) => {
    await page.goto("/?stavePreview=agents&surface=1");
    const tabs = page.getByRole("radiogroup", { name: "Agents views" });
    await expect(tabs.getByRole("radio", { name: "Agents", exact: true })).toBeVisible();
    await expect(tabs.getByRole("radio", { name: "Workflows", exact: true })).toHaveCount(0);
    await expect(tabs.getByRole("radio", { name: "My standards", exact: true })).toBeVisible();
    await expect(page.getByTestId("agents-tab")).toBeVisible();
    await tabs.getByRole("radio", { name: "My standards", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "My standards" })).toBeVisible();
  });

  test("a custom agent keeps editing in settings, with no History tab, learned suggestions or export", async ({ page }) => {
    await page.goto("/?stavePreview=agents&edit=1");
    await page.getByRole("button", { name: "Agent settings" }).click();
    await expect(page.getByRole("region", { name: "Profile" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Learned suggestions" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Export" })).toHaveCount(0);
    for (const gone of ["History", "Learn from my corrections", "Write to repository"]) await expect(page.getByText(gone, { exact: true })).toHaveCount(0);
  });
});

test.describe("agent avatar icon", () => {
  test("an icon is picked, survives a colour change and a reopen, and goes back to initials", async ({ page }) => {
    await page.goto("/?stavePreview=agents&edit=1");
    await page.getByRole("button", { name: "Agent settings" }).click();
    const profile = page.getByRole("region", { name: "Profile" });
    const trigger = profile.getByRole("button", { name: /^Icon: / });
    await expect(trigger).toHaveAccessibleName("Icon: Initials");

    await trigger.click();
    const picker = page.getByRole("dialog", { name: "Avatar icon" });
    const search = picker.getByRole("textbox", { name: "Search icons" });
    await expect(search).toBeFocused();
    const icons = picker.getByRole("group", { name: "Icons" });
    await expect(icons.getByRole("button", { name: "Initials" })).toHaveAttribute("aria-pressed", "true");
    // Every cell is a comfortable target.
    for (const box of await icons.getByRole("button").evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect()))) {
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(28);
    }
    // Search narrows the grid; Initials stays as the way back.
    await search.fill("zzz");
    await expect(picker.getByRole("status")).toHaveText("No icons match.");
    await expect(icons.getByRole("button")).toHaveCount(1);
    await search.fill("tele");
    await expect(icons.getByRole("button")).toHaveCount(2);
    await icons.getByRole("button", { name: "Telescope" }).click();
    await expect(picker).toBeHidden();
    await expect(trigger).toHaveAccessibleName("Icon: Telescope");

    // A colour change keeps the icon.
    await profile.getByRole("button", { name: "Red" }).click();
    await expect(profile.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
    await expect(trigger).toHaveAccessibleName("Icon: Telescope");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    // Saved: nothing left to save, and the list row shows the icon too.
    await expect(save).toBeDisabled();
    await expect(page.getByRole("button", { name: /^UI maintainer/ }).locator("svg.lucide-telescope")).toBeVisible();

    // Reopen: another agent, then back.
    await page.getByRole("button", { name: /^Ship a UI fix/ }).click();
    await page.getByRole("button", { name: /^UI maintainer/ }).click();
    await page.getByRole("button", { name: "Agent settings" }).click();
    await expect(trigger).toHaveAccessibleName("Icon: Telescope");
    await expect(profile.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");

    // An icon change keeps the colour, and Initials removes only the icon.
    await trigger.click();
    await expect(icons.getByRole("button", { name: "Telescope" })).toHaveAttribute("aria-pressed", "true");
    await icons.getByRole("button", { name: "Initials" }).click();
    await expect(trigger).toHaveAccessibleName("Icon: Initials");
    await expect(profile.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
    await save.click();
    await expect(save).toBeDisabled();
    await page.getByRole("button", { name: /^Ship a UI fix/ }).click();
    await page.getByRole("button", { name: /^UI maintainer/ }).click();
    await page.getByRole("button", { name: "Agent settings" }).click();
    await expect(trigger).toHaveAccessibleName("Icon: Initials");
    await expect(profile.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
  });

  test("built-in agents show their icons in the list", async ({ page }) => {
    await page.goto("/?stavePreview=agents");
    for (const icon of ["hammer", "compass", "bug", "paintbrush", "search-check", "telescope", "rocket"]) {
      await expect(page.locator(`svg.lucide-${icon}`).first()).toBeVisible();
    }
  });
});

for (const [lang, theme, density, width] of [
  ["en", "light", "regular", 1280],
  ["ko", "dark", "compact", 480],
] as const) {
  test(`first visit shows the assignment terms, open request and result (${lang}, ${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=agents&surface=1&theme=${theme}&lang=${lang}&density=${density}`);
    const overview = page.getByTestId("agent-overview");
    await expect(overview).toBeVisible();
    await expect(overview.getByText(lang === "ko" ? "완료 조건" : "Done when")).toBeVisible();
    await expect(overview.getByText("Apply the tighter spacing to compact mode too?")).toBeVisible();
    const attention = overview.getByRole("button", { name: lang === "ko" ? /확인 필요 1건/ : /need/i }).first();
    await attention.click();
    await expect(attention).toHaveAttribute("aria-pressed", "true");
    await expect(overview.getByText("Apply the tighter spacing to compact mode too?")).toBeVisible();
    await expect(overview.getByText(/Rework the empty/)).toHaveCount(0);
    await attention.click();
    await expect(overview.getByText(/Rework the empty/)).toBeVisible();
    await expect(overview.getByText(/Keyboard navigation passed/)).toBeVisible();
    await expect(overview.getByText(lang === "ko" ? /검토 전 · Settings/ : /Not reviewed · Settings/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    const geometry = await overview.evaluate((node) => {
      const terms = node.querySelector("dl")!;
      return {
        overflow: node.scrollWidth - node.clientWidth,
        centers: Array.from(terms.querySelectorAll("dt")).map((label) =>
          Math.abs(label.getBoundingClientRect().top - label.nextElementSibling!.getBoundingClientRect().top)),
      };
    });
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(Math.max(...geometry.centers)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath("overview.png") });
    await page.getByRole("button", { name: lang === "ko" ? "에이전트 설정" : "Agent settings" }).click();
    await expect(overview).toBeHidden();
    await page.getByRole("button", { name: lang === "ko" ? "작업 현황" : "Work overview" }).click();
    await expect(overview).toBeVisible();
  });
}

test("failed starts only restore a Kickoff draft and reviewed results remain distinct from read results", async ({ page }) => {
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.goto("/?stavePreview=agents&reviewed=1");
  const overview = page.getByTestId("agent-overview");
  await expect(overview.getByText(/Reviewed · Settings/)).toBeVisible();
  await overview.getByRole("button", { name: "Reopen as draft" }).click();
  const draft = await page.evaluate(async () => {
    const url = performance.getEntriesByType("resource").find((entry) => new URL(entry.name).pathname === "/src/store/agents-ui-store.ts")!.name;
    const { useAgentsUiStore } = await import(url);
    return useAgentsUiStore.getState().kickoffRequest;
  });
  expect(draft).toMatchObject({ agentConfigId: "ui-maintainer", text: "Rework the empty state." });
  await page.getByRole("button", { name: /^Ship a UI fix/ }).click();
  await overview.getByText(/Implement → Open draft PR/).click();
  await expect(overview.getByText("It builds.")).toBeVisible();
  await expect(overview.getByText("Workspace checks pass (lint, test)")).toBeVisible();
  await expect(overview.getByText("No assignments yet.")).toBeVisible();
});

test("opening an assignment and returning from the task keeps the same agent selected", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedBridgeScale(page, { workspaces: 2, tasksPerWorkspace: 4 });
  await page.evaluate(() => {
    Object.assign(window.api!, { agents: {
      subscribeChanged: () => () => {},
      listAssignments: async ({ agentConfigId }: { agentConfigId: string }) => ({
        ok: true, value: agentConfigId === "reviewer" ? [{
          id: "review", agentConfigId, agentName: "Reviewer", assignment: "Check layout bounds", state: "started",
          workspaceId: "scale-workspace-0", repositoryPath: "/tmp/bridge-scale/repository-0",
          taskId: "scale-0001", createdAt: new Date().toISOString(),
        }] : [],
      }),
    } });
  });
  await page.getByTestId("project-workspace-sidebar").getByRole("button", { name: /^Agents/ }).first().click();
  const library = page.getByTestId("agents-tab");
  await library.getByRole("button", { name: /^Reviewer/ }).click();
  await library.getByRole("button", { name: /Check layout bounds/ }).click();
  const back = page.getByTestId("task-back-to-agents");
  await expect(back).toHaveAccessibleName("Back to Agents");
  await back.click();
  await expect(library.getByRole("heading", { name: "Reviewer", exact: true })).toBeVisible();
  await expect(library.getByRole("button", { name: /Check layout bounds/ })).toBeVisible();
});
