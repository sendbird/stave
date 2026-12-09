import { expect, test, type Page } from "@playwright/test";

// The preview entry loads the actual renderer modules on a cold dev server.
test.setTimeout(90_000);

/**
 * Mounts the real ConfirmDialog behind an opener button, with a field before
 * it so a focus that escapes the dialog has somewhere to land.
 */
async function mount(page: Page, options: { tone: "danger" | "neutral"; dark: boolean; withChild?: boolean }) {
  await page.goto("/?stavePreview=aui-regressions", { waitUntil: "domcontentloaded" });
  await expect(page.locator("main svg").first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(async ({ tone, dark, withChild }) => {
    const resources = performance.getEntriesByType("resource");
    const moduleUrl = (name: string) => resources.find((entry) => new URL(entry.name).pathname.endsWith(`/deps/${name}.js`))!.name;
    const React = (await import(moduleUrl("react"))).default;
    const { createRoot } = (await import(moduleUrl("react-dom_client"))).default;
    const { ConfirmDialog } = await import("/src/components/layout/ConfirmDialog.tsx");
    const { StaveDesignProvider } = await import("/src/components/system/StaveDesignProvider.tsx");
    const { applyThemeClass } = await import("/src/lib/themes/apply.ts");
    applyThemeClass({ enabled: dark });
    const log: string[] = [];
    (window as unknown as { confirmLog: string[] }).confirmLog = log;
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return React.createElement(React.Fragment, null,
        React.createElement("input", { "aria-label": "Before" }),
        React.createElement("button", { type: "button", "data-opener": "", onClick: () => setOpen(true) }, "Open"),
        React.createElement(ConfirmDialog, {
          open, tone, title: "Delete saved plan?", description: "The plan is removed.", confirmLabel: "Delete plan",
          onConfirm: () => { log.push("confirm"); setOpen(false); },
          onCancel: () => { log.push("cancel"); setOpen(false); },
        }, withChild ? React.createElement("label", null, React.createElement("input", { type: "checkbox" }), "Also nested") : null));
    }
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div"); document.body.append(host);
    createRoot(host).render(React.createElement(StaveDesignProvider, null, React.createElement(Harness)));
    await document.fonts.ready;
  }, options);
}

const log = (page: Page) => page.evaluate(() => (window as unknown as { confirmLog: string[] }).confirmLog);

for (const dark of [false, true]) {
  const theme = dark ? "dark" : "light";

  test(`a danger confirmation focuses Cancel, keeps Tab inside and returns focus to its opener ${theme}`, async ({ page }) => {
    await mount(page, { tone: "danger", dark });
    const opener = page.locator("[data-opener]");
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Delete saved plan?" });
    await expect(dialog).toHaveAttribute("data-confirm-tone", "danger");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    // Tab and Shift+Tab cycle between the dialog's two buttons. The trap's
    // edge guard hands focus back a moment after it lands, so each step waits.
    const focusedName = () => dialog.evaluate((element) =>
      element.contains(document.activeElement) ? document.activeElement?.textContent ?? "" : "outside");
    for (const [key, name] of [["Tab", "Delete plan"], ["Tab", "Cancel"], ["Tab", "Delete plan"], ["Shift+Tab", "Cancel"], ["Shift+Tab", "Delete plan"]] as const) {
      await page.keyboard.press(key);
      await expect.poll(focusedName).toBe(name);
    }
    // Enter on Cancel cancels; it never confirms the delete.
    await dialog.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    expect(await log(page)).toEqual(["cancel"]);
    await expect(opener).toBeFocused();
  });

  test(`a neutral confirmation focuses and confirms with its primary button, and Escape returns focus ${theme}`, async ({ page }) => {
    await mount(page, { tone: "neutral", dark, withChild: true });
    const opener = page.locator("[data-opener]");
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Delete saved plan?" });
    await expect(dialog).toHaveAttribute("data-confirm-tone", "neutral");
    const confirm = dialog.getByRole("button", { name: "Delete plan" });
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    expect(await log(page)).toEqual(["cancel", "confirm"]);
    await expect(opener).toBeFocused();
  });
}

test("danger and neutral confirm buttons are painted differently", async ({ page }) => {
  const paint = async (tone: "danger" | "neutral") => {
    await mount(page, { tone, dark: false });
    await page.locator("[data-opener]").click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: "Delete plan" });
    return confirm.evaluate((element) => {
      const style = getComputedStyle(element);
      return `${style.backgroundColor} ${style.color}`;
    });
  };
  expect(await paint("danger")).not.toBe(await paint("neutral"));
});
