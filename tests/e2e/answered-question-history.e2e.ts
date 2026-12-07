import { expect, test, type Page } from "@playwright/test";

/** A preview section by its heading, so adding samples does not renumber the test. */
const sample = (page: Page, heading: RegExp) =>
  page
    .locator('[id^="event-"]')
    .filter({ has: page.getByRole("heading", { name: heading }) });

/**
 * The preview opens every collapsed disclosure 100, 350 and 700ms after it
 * mounts (`src/dev/turn-event-preview/index.tsx`). The recorded answer opening
 * marks the first pass; act only once the last one is over.
 */
const settle = async (page: Page) => {
  await expect(
    sample(page, /Clarification · input-responded$/).locator(
      '[data-answered-question-trigger][aria-expanded="true"]',
    ),
  ).toBeVisible();
  await page.waitForTimeout(700);
};

for (const dark of [false, true]) {
  test(`answered questions fold to one line and keep their selected choices (${dark ? "dark" : "light"})`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/?stavePreview=turn-events", {
      waitUntil: "domcontentloaded",
    });
    if (dark)
      await page.getByRole("button", { name: "Light", exact: true }).click();
    await settle(page);

    const pending = sample(page, /Clarification · input-requested$/);
    // The option's input is visually hidden behind its row; pick it by its label.
    await pending.getByText("Regular", { exact: true }).click();
    await expect(
      pending.getByRole("radio", { name: "Regular Keep more space between events." }),
    ).toBeChecked();
    await pending.getByRole("button", { name: "Submit", exact: true }).click();

    // The answered question is one line naming the answer, and focus lands on it.
    const folded = pending.locator("[data-answered-question-trigger]");
    await expect(folded).toBeFocused();
    await expect(folded).toHaveAttribute("aria-expanded", "false");
    await expect(folded).toContainText("Density: Regular");
    await expect(folded).toContainText("Answered");
    await expect(pending.getByRole("radio")).toHaveCount(0);
    await expect(
      pending.getByRole("button", { name: "Submit", exact: true }),
    ).toHaveCount(0);
    const line = await folded.boundingBox();
    expect(line?.height ?? Infinity).toBeLessThanOrEqual(40);

    // Opening it shows the full read-only record with the pick marked.
    await folded.click();
    await expect(folded).toHaveAttribute("aria-expanded", "true");
    await expect(pending.getByRole("radio", { name: /Regular/ })).toBeChecked();
    await expect(
      pending.getByRole("radio", { name: /Compact/ }),
    ).not.toBeChecked();
    await expect(
      pending.getByRole("radio", { name: /Regular/ }),
    ).toBeDisabled();
    await expect(
      pending.getByText("Which spacing should this view use?", { exact: true }),
    ).toBeVisible();

    // Existing history reconstructs its marked choices from the persisted part.
    await page.reload({ waitUntil: "domcontentloaded" });
    await settle(page);
    const recorded = sample(page, /Clarification · input-responded$/);
    const recordedLine = recorded.locator("[data-answered-question-trigger]");
    await expect(recordedLine).toContainText("Density: Compact");
    // The preview opened it on load; closing it folds the record away again.
    await expect(recordedLine).toHaveAttribute("aria-expanded", "true");
    await recordedLine.click();
    await expect(recordedLine).toHaveAttribute("aria-expanded", "false");
    await expect(recorded.getByRole("radio")).toHaveCount(0);
    await recordedLine.click();
    await expect(
      recorded.getByRole("radio", { name: /Compact/ }),
    ).toBeChecked();
    await expect(
      recorded.getByRole("radio", { name: /Regular/ }),
    ).not.toBeChecked();
  });
}
