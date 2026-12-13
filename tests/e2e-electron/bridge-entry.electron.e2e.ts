import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchStave, seedRepository } from "./harness/stave-app";

test("the built desktop opens Bridge conversations and the agent overview on first entry", async ({}, testInfo) => {
  const repositoryPath = await mkdtemp(path.join(tmpdir(), "stave-bridge-entry-"));
  const stave = await launchStave();
  const { page } = stave;
  try {
    await seedRepository(page, { repositoryPath });
    await page.getByTestId("top-bar").getByRole("button", { name: "Open Bridge" }).click();
    const bridge = page.locator("[data-bridge]");
    await expect(bridge.locator('[data-bridge-filter="all"]')).toHaveAttribute("aria-pressed", "true");
    await expect(bridge.getByRole("textbox", { name: "Search conversations, branches and projects" })).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "Board layout" })).toHaveCount(0);
    await page.getByRole("button", { name: /^(Open )?Agents$/ }).first().click();
    await expect(page.getByTestId("agents-tab")).toBeVisible();
    await expect(page.getByTestId("agent-overview")).toBeVisible();
    await expect(page.getByTestId("agent-terms")).toContainText("Done when");
  } catch (error) {
    await page.screenshot({ path: testInfo.outputPath("desktop.png") }).catch(() => {});
    throw error;
  } finally {
    await stave.close();
    await rm(repositoryPath, { recursive: true, force: true });
  }
});
