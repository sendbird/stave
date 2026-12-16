import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/** Set to a folder to save the rendered dock for review; unset, nothing is written. */
const SHOTS = process.env.TARS_REQUEST_SHOTS;

const dock = (page: Page) => page.locator("[data-tars-decision-dock]");
const active = (page: Page) => dock(page).locator("[data-tars-dock-item]:not([hidden])");
const card = (page: Page) => active(page).locator("[data-tars-agent-request]");
const editor = (page: Page) => page.locator("[data-tars-composer] [role='textbox']");
const records = (page: Page) => page.locator("[data-tars-transcript], [data-testid='tars-transcript']").locator("[data-tars-action-record]");
const open = (page: Page, query: string) => page.goto(`/?stavePreview=tars&requests=${query}`);

test("an agent's approval is answered in the dock: no key approves, Approve once leaves one record", async ({ page }) => {
  await open(page, "approval&lang=en");
  await expect(dock(page).getByRole("status")).toContainText("1 of 1");
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "approval");
  await expect(card(page)).toContainText("A helper task asks for approval · Migrate the invoices table");
  await expect(card(page).locator("[data-tars-agent-request-command]")).toHaveText("Run the invoices migration — bun run db:migrate --target invoices");
  await expect(card(page).getByRole("button")).toHaveText(["Open source task", /Not now/, "Deny", "Approve once"]);
  // Focus on the card, then Enter and the number keys: nothing is answered.
  await card(page).focus();
  for (const key of ["Enter", "1", "2"]) await page.keyboard.press(key);
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-state", "waiting");
  await expect(records(page)).toHaveCount(0);
  await card(page).getByRole("button", { name: "Approve once" }).click();
  await expect(dock(page)).toHaveCount(0);
  await expect(records(page)).toHaveCount(1);
  await expect(records(page)).toHaveAttribute("data-tars-action-record", "applied");
  await expect(records(page)).toContainText("Approve request");
  await expect(records(page)).toContainText("Migrate the invoices table");
});

test("an options question answers with a picked option, by pointer or by number key and Enter", async ({ page }) => {
  await open(page, "options&lang=en");
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "options");
  await expect(card(page)).toContainText("Asked by Debugger · Fix the billing export on empty invoice lists");
  await expect(card(page).getByRole("radio")).toHaveCount(2);
  await expect(card(page).getByRole("radio", { checked: true })).toHaveCount(0);
  const answer = card(page).locator("[data-tars-agent-request-submit]");
  await expect(answer).toBeDisabled();
  // Enter with nothing chosen answers nothing.
  await card(page).focus();
  await page.keyboard.press("Enter");
  await expect(records(page)).toHaveCount(0);
  await page.keyboard.press("2");
  await expect(card(page).getByRole("radio").nth(1)).toBeChecked();
  await expect(card(page).getByRole("radio").nth(1)).toBeFocused();
  await expect(answer).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(dock(page)).toHaveCount(0);
  await expect(records(page)).toHaveCount(1);
  await expect(records(page)).toContainText("Fix the billing export on empty invoice lists");
});

test("Other answer beside the options sends typed words in place of a picked option", async ({ page }) => {
  await open(page, "options&lang=en");
  const other = card(page).locator("[data-tars-agent-request-other]");
  await card(page).getByText("main", { exact: true }).click();
  await expect(card(page).getByRole("radio").first()).toBeChecked();
  await other.fill("release/2.5");
  // The words replace the picked option.
  await expect(card(page).getByRole("radio", { checked: true })).toHaveCount(0);
  await card(page).locator("[data-tars-agent-request-submit]").click();
  await expect(dock(page)).toHaveCount(0);
  await expect(records(page)).toHaveCount(1);
});

test("a question without options is answered in a text field, where Enter adds a line", async ({ page }) => {
  await open(page, "text&lang=en&messageFontSize=20");
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "text");
  const field = card(page).locator("[data-tars-agent-request-text]");
  // An answer typed in the conversation reads at the chat font size, like the composer.
  await expect(field).toHaveCSS("font-size", "20px");
  await expect(card(page).locator("[data-tars-agent-request-submit]")).toBeDisabled();
  await field.fill("A header row only");
  // Enter adds a line; it never sends.
  await field.press("Enter");
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-state", "waiting");
  await field.press("ControlOrMeta+Enter");
  await expect(dock(page)).toHaveCount(0);
  await expect(records(page)).toHaveCount(1);
});

for (const [width, lang, theme, density] of [[390, "ko", "dark", "compact"], [1440, "en", "light", "regular"]] as const) {
  test(`search waiting requests without submitting or losing a draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await open(page, `queue&lang=${lang}&theme=${theme}&density=${density}`);
    const browse = dock(page).locator("[data-tars-dock-browse]");
    const search = page.getByPlaceholder(lang === "ko" ? "요청, 작업, 에이전트 검색" : "Search requests, work or agents");
    await browse.click();
    await expect(search).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByRole("option")).toHaveCount(4);
    await search.fill("export-9.test.ts");
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option")).toContainText("Run the export checks");
    await expect(page.getByRole("option")).not.toContainText("export-9.test.ts");
    await search.fill("");
    await expect(page.getByRole("option")).toHaveCount(4);
    await expect.poll(() => page.getByRole("listbox").evaluate(node => {
      const rect = node.getBoundingClientRect();
      return Math.max(-rect.left, rect.right - innerWidth, node.scrollWidth - node.clientWidth);
    })).toBeLessThanOrEqual(1);
    await search.fill("not-found-in-queue");
    await expect(page.getByText(lang === "ko" ? "일치하는 요청이 없습니다" : "No matching requests")).toBeVisible();
    await search.fill(lang === "ko" ? "디버거 청구서" : "Debugger contain");
    await expect(page.getByRole("option")).toHaveCount(1);
    await search.press("Enter");
    await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "text");
    await expect(card(page)).toBeFocused();
    const answer = card(page).locator("[data-tars-agent-request-text]");
    await answer.fill("keep this draft");
    await browse.click();
    await expect(search).toBeFocused();
    await search.fill("task-requests-migration-helper");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.getByRole("option").click();
    await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "approval");
    await expect(search).toBeHidden();
    await browse.click();
    await expect(search).toBeFocused();
    await search.fill("provider-text");
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option")).toContainText(lang === "ko" ? "청구서" : "contain");
    await search.press("Enter");
    await expect(answer).toHaveValue("keep this draft");
    await expect(records(page)).toHaveCount(0);
  });
}

test("four waiting items use the pager oldest first; answering one advances to the next", async ({ page }) => {
  await open(page, "queue&lang=en");
  const kinds: string[] = [];
  for (let position = 1; position <= 4; position++) {
    await expect(dock(page).getByRole("status")).toContainText(`${position} of 4`);
    kinds.push(await card(page).getAttribute("data-tars-agent-request-kind") ?? "");
    if (position < 4) await dock(page).locator("[data-tars-dock-next]").click();
  }
  expect(kinds).toEqual(["approval", "options", "text", "approval"]);
  await expect(card(page).locator("[data-tars-agent-request-truncated]")).toBeVisible();
  await expect(page.locator("[data-tars-agent-request]")).toHaveCount(4);
  await card(page).getByRole("button", { name: "Deny" }).click();
  await expect(dock(page).getByRole("status")).toContainText("3 of 3");
  await expect(records(page)).toHaveCount(1);
  await expect(records(page)).toContainText("Deny request");
});

test("with Tars's own decision waiting too, both are one sequence in the same pager", async ({ page }) => {
  await open(page, "approval&decision=unverified&lang=en");
  await expect(dock(page).getByRole("status")).toContainText("1 of 2");
  // Stave's own decision began waiting first (the fixtures' clock), the agent's request a minute later.
  await expect(active(page).locator("[data-tars-decision-kind='unverifiedCompletion']")).toBeVisible();
  await dock(page).locator("[data-tars-dock-next]").click();
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "approval");
});

test("a new request does not take focus or the active form from someone typing in the composer", async ({ page }) => {
  await open(page, "text&requestArrives=approval&requestDelay=1200&lang=en");
  await expect(dock(page).getByRole("status")).toContainText("1 of 1");
  await editor(page).click();
  await page.keyboard.type("Keep going with the export");
  await expect(dock(page).getByRole("status")).toContainText("2 of 2");
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toHaveText("Keep going with the export");
  // The form the user was looking at is still the one shown; the older request waits a step back.
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "text");
  // Enter in the composer sends the message; it never answers a request.
  await page.keyboard.press("Enter");
  await expect(dock(page).locator("[data-tars-dock-item]")).toHaveCount(2);
  await expect(page.locator("[data-tars-agent-request]")).toHaveCount(1);
  await dock(page).locator("[data-tars-new-request]").click();
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "approval");
  await expect(page.locator("[data-tars-agent-request]")).toHaveCount(2);
  await expect(records(page)).toHaveCount(0);
});

test("an answer that was not confirmed keeps the item with a retry, and the retry answers once", async ({ page }) => {
  await open(page, "approval&requestFailure=once&lang=en");
  await card(page).getByRole("button", { name: "Approve once" }).click();
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-state", "failed");
  await expect(card(page).getByRole("alert")).toContainText("Check your response");
  await expect(records(page)).toHaveCount(0);
  await card(page).locator("[data-tars-agent-request-retry]").click();
  await expect(dock(page)).toHaveCount(0);
  await expect(records(page)).toHaveCount(1);
});

test("a refusal the host recorded stays on the item with its reason", async ({ page }) => {
  await open(page, "approval&requestFailure=refused&lang=en");
  await card(page).getByRole("button", { name: "Approve once" }).click();
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-state", "failed");
  await expect(card(page).getByRole("alert")).toContainText("This work is paused");
  await expect(card(page).getByRole("button", { name: "Deny" })).toBeEnabled();
});

test("a question only its task can answer offers the task, not a form", async ({ page }) => {
  await open(page, "task&lang=en");
  await expect(card(page)).toHaveAttribute("data-tars-agent-request-kind", "task");
  await expect(card(page)).toContainText("This question can only be answered in its task.");
  await expect(card(page).getByRole("radio")).toHaveCount(0);
  await expect(card(page).locator("[data-tars-agent-request-open-task-primary]")).toBeVisible();
});

for (const lang of ["en", "ko"] as const) for (const theme of ["light", "dark"] as const) for (const width of [390, 1280] as const) {
  test(`the three kinds stay inside the dock · ${lang} ${theme} ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const kind of ["approval", "options", "text", "queue"] as const) {
      await open(page, `${kind}&lang=${lang}&theme=${theme}`);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await expect(card(page)).toBeVisible();
      // Nothing is cut sideways: the card, its command and its buttons fit the column.
      for (const part of [card(page), dock(page).locator("[data-tars-dock-body]")])
        await expect.poll(() => part.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      const cardBox = (await card(page).boundingBox())!;
      for (const button of await card(page).getByRole("button").all()) {
        const box = (await button.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(cardBox.x - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
      }
      // The composer stays reachable under the dock.
      await expect(editor(page)).toBeInViewport();
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: path.join(SHOTS, `request-${kind}-${width === 390 ? "narrow" : "wide"}-${theme}-${lang}.png`) });
      }
    }
  });
}
