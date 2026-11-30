import { expect, test } from "@playwright/test";
import { createViewerPdf } from "../fixtures/viewer-pdf";

const modules = {
  react: "/node_modules/.vite/deps/react.js",
  client: "/node_modules/.vite/deps/react-dom_client.js",
  theme: "/src/components/aui/components/ThemeProvider.tsx",
  i18n: "/src/i18n/index.ts",
  pdf: "/src/components/panes/surfaces/PdfFileViewer.tsx",
  log: "/src/components/panes/surfaces/LogFileViewer.tsx",
};

for (const locale of ["en", "ko"] as const) {
  for (const appearance of ["light", "dark"] as const) {
    for (const density of ["regular", "compact"] as const) {
      test(`read-only file view containment in ${locale}/${appearance}/${density}`, async ({ page }) => {
        await page.goto("/?stavePreview=composer-frame&case=idle", { waitUntil: "domcontentloaded" });
        await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
        await page.evaluate(async ({ modules, pdf, locale, appearance, density }) => {
          const { default: React } = await import(modules.react);
          const { default: { createRoot } } = await import(modules.client);
          const { ThemeProvider } = await import(modules.theme);
          const { applyAppLocale } = await import(modules.i18n);
          const { default: PdfFileViewer } = await import(modules.pdf);
          const { LogFileViewer } = await import(modules.log);
          const encoder = new TextEncoder();
          const reader = (text: string) => {
            const file = encoder.encode(text);
            return async ({ offset, length }: { offset: number; length: number }) =>
              ({ ok: true, revision: "fixture", size: file.length, bytes: file.slice(offset, offset + length) });
          };
          const host = document.createElement("div");
          host.id = "file-viewer-layout";
          host.style.cssText = "position: fixed; top: 0; left: 0; z-index: 10000;";
          document.body.append(host);
          applyAppLocale(locale);
          createRoot(host).render(React.createElement(ThemeProvider, { theme: appearance, density },
            React.createElement("div", { style: { height: 360 } },
              React.createElement(PdfFileViewer, { reader: reader(pdf) })),
            React.createElement("div", { style: { height: 290 } },
              React.createElement(LogFileViewer, {
                reader: reader("line with a long unbroken value " + "x".repeat(500) + "\n"),
                lineTarget: null,
                onLineTargetHandled: () => {},
              })),
          ));
          await document.fonts.ready;
        }, { modules, pdf: createViewerPdf(2), locale, appearance, density });

        const host = page.locator("#file-viewer-layout");
        const fitWidth = host.getByRole("radio", { name: locale === "en" ? "Fit width" : "너비 맞춤" });
        await expect(fitWidth).toBeChecked();
        const search = host.getByRole("searchbox", { name: locale === "en" ? "Find in file" : "파일에서 찾기" });
        await expect(search).toBeVisible();
        const pdfViewport = host.getByTestId("pdf-file-viewer").getByRole("region");
        const logViewport = host.getByTestId("log-file-viewer").getByRole("region");
        await expect(logViewport.locator("pre")).toBeVisible();
        await expect(logViewport).toHaveAttribute("aria-busy", "false");

        // The search field shares the toolbar buttons' sm height, and the log
        // starts right under the toolbar: no status row appears or disappears.
        const logToolbar = host.getByTestId("log-file-viewer").getByTestId("file-viewer-toolbar");
        const findNext = logToolbar.getByRole("button", { name: locale === "en" ? "Find next" : "다음 찾기" });
        expect(Math.abs((await search.boundingBox())!.height - (await findNext.boundingBox())!.height)).toBeLessThanOrEqual(1);
        const toolbarBox = (await logToolbar.boundingBox())!;
        expect(Math.abs((await logViewport.boundingBox())!.y - toolbarBox.y - toolbarBox.height)).toBeLessThanOrEqual(1);
        // The log reads on the text editor's surface, whatever the theme paints it.
        const logColors = await logViewport.evaluate((region) => {
          const probe = document.createElement("span");
          probe.style.backgroundColor = "var(--editor)";
          probe.style.color = "var(--editor-foreground)";
          region.append(probe);
          const expected = getComputedStyle(probe);
          const result = {
            background: getComputedStyle(region).backgroundColor,
            editor: expected.backgroundColor,
            text: getComputedStyle(region.querySelector("pre")!).color,
            editorText: expected.color,
          };
          probe.remove();
          return result;
        });
        expect(logColors.background).toBe(logColors.editor);
        expect(logColors.text).toBe(logColors.editorText);

        for (const width of [340, 920]) {
          await host.evaluate((element, width) => { element.style.width = `${width}px`; }, width);
          // Width is a fractional CSS pixel after scaling. Allow rounding to
          // one device-independent pixel across the page and its two insets.
          await expect.poll(() => pdfViewport.evaluate((region) => {
            const paper = region.querySelector<HTMLElement>('[data-testid="pdf-page"]');
            if (!paper) return Infinity;
            const edge = region.getBoundingClientRect();
            const page = paper.getBoundingClientRect();
            const padding = getComputedStyle(paper.parentElement!);
            const left = parseFloat(padding.paddingLeft);
            const right = parseFloat(padding.paddingRight);
            return Math.max(
              Math.abs(page.left - edge.left - left),
              Math.abs(region.clientWidth - page.width - left - right),
              region.scrollWidth - region.clientWidth,
            );
          })).toBeLessThanOrEqual(1);
          await expect.poll(() => logViewport.evaluate((region) => region.scrollWidth - region.clientWidth)).toBe(0);
          await expect.poll(() => host.getByTestId("file-viewer-toolbar").evaluateAll((toolbars) =>
            Math.max(...toolbars.map((toolbar) => toolbar.scrollWidth - toolbar.clientWidth)),
          )).toBe(0);
        }

        const colors = await pdfViewport.evaluate((region) => ({
          canvas: getComputedStyle(region).backgroundColor,
          chrome: getComputedStyle(region.parentElement!).backgroundColor,
        }));
        expect(colors.canvas).not.toBe(colors.chrome);
      });
    }
  }
}

test("a file that cannot be read says so in its viewport with a retry, not in a caption", async ({ page }) => {
  await page.goto("/?stavePreview=composer-frame&case=idle", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  await page.evaluate(async (modules) => {
    const { default: React } = await import(modules.react);
    const { default: { createRoot } } = await import(modules.client);
    const { ThemeProvider } = await import(modules.theme);
    const { applyAppLocale } = await import(modules.i18n);
    const { default: PdfFileViewer } = await import(modules.pdf);
    const { LogFileViewer } = await import(modules.log);
    const failing = async () => ({ ok: false, reason: "unavailable" });
    const host = document.createElement("div");
    host.id = "file-viewer-failure";
    host.style.cssText = "position: fixed; top: 0; left: 0; width: 720px; z-index: 10000;";
    document.body.append(host);
    applyAppLocale("en");
    createRoot(host).render(React.createElement(ThemeProvider, { theme: "light" },
      React.createElement("div", { style: { height: 360 } }, React.createElement(PdfFileViewer, { reader: failing })),
      React.createElement("div", { style: { height: 360 } },
        React.createElement(LogFileViewer, { reader: failing, lineTarget: null, onLineTargetHandled: () => {} })),
    ));
  }, modules);

  for (const [viewer, message] of [["pdf-file-viewer", "Unable to read this file."], ["log-file-viewer", "Unable to read this file."]] as const) {
    const region = page.locator("#file-viewer-failure").getByTestId(viewer).getByRole("region");
    const alert = region.getByRole("alert");
    await expect(alert).toContainText(message);
    await expect(alert.getByRole("button", { name: "Retry" })).toBeVisible();
  }
});

test("a missed search and a failed read keep the log and say so above it", async ({ page }) => {
  await page.goto("/?stavePreview=composer-frame&case=idle", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  await page.evaluate(async (modules) => {
    const { default: React } = await import(modules.react);
    const { default: { createRoot } } = await import(modules.client);
    const { ThemeProvider } = await import(modules.theme);
    const { applyAppLocale } = await import(modules.i18n);
    const { LogFileViewer } = await import(modules.log);
    const file = new TextEncoder().encode("first line\nsecond line\n");
    const state = window as unknown as { logReadsFail?: boolean };
    const reader = async ({ offset, length }: { offset: number; length: number }) => state.logReadsFail
      ? { ok: false, reason: "unavailable" }
      : { ok: true, revision: "fixture", size: file.length, bytes: file.slice(offset, offset + length) };
    const host = document.createElement("div");
    host.id = "log-notice";
    host.style.cssText = "position: fixed; top: 0; left: 0; width: 720px; height: 360px; z-index: 10000;";
    document.body.append(host);
    applyAppLocale("en");
    createRoot(host).render(React.createElement(ThemeProvider, { theme: "light" },
      React.createElement("div", { style: { height: 360 } },
        React.createElement(LogFileViewer, { reader, lineTarget: null, onLineTargetHandled: () => {} }))));
  }, modules);

  const viewer = page.locator("#log-notice").getByTestId("log-file-viewer");
  const log = viewer.getByRole("region");
  await expect(log.locator("pre")).toContainText("second line");
  const search = viewer.getByRole("searchbox", { name: "Find in file" });

  await search.fill("absent");
  await search.press("Enter");
  await expect(viewer.getByRole("status")).toContainText("No further matches");
  await expect(log.locator("pre")).toContainText("second line");

  await page.evaluate(() => { (window as unknown as { logReadsFail?: boolean }).logReadsFail = true; });
  await search.fill("first");
  await search.press("Enter");
  const alert = viewer.getByRole("alert");
  await expect(alert).toContainText("Unable to read this file.");
  // The notice sits between the toolbar and the log, which keeps its last page.
  expect((await alert.boundingBox())!.y + (await alert.boundingBox())!.height).toBeLessThanOrEqual((await log.boundingBox())!.y);
  await expect(log.locator("pre")).toContainText("second line");
});
