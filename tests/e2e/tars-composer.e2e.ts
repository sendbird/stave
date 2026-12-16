import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";

/** Opens the running work's timeline from its card: the composer's status line opens the tray on that card, whose detail holds Timeline. */
async function openRunTimeline(page: Page, view: Locator) {
  await view.locator("[data-tars-running-status]").click();
  const card = page.locator('[data-tars-card="billing"]');
  const details = card.locator("[data-tars-card-details]");
  await expect(details).toBeVisible();
  if (await details.getAttribute("aria-expanded") !== "true") await details.click();
  await card.locator("[data-tars-monitor-timeline]").click();
}

for (const theme of ["light", "dark"]) for (const lang of ["en", "ko"]) for (const density of ["regular", "compact"]) {
  test(`Tars composer typography, keyboard focus and containment: ${theme} ${lang} ${density}`, async ({ page }) => {
    await page.goto(`/?stavePreview=tars&theme=${theme}&lang=${lang}&density=${density}`);
    const composer = page.locator("[data-tars-composer]");
    const editor = composer.getByRole("textbox");
    await expect(editor).toBeEditable();
    await expect(composer.locator("[data-tars-suggestion]")).not.toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      // Suggestions (shown above the composer while the message box is empty), then the running-work status line, come before the editor in keyboard order.
      // Keyboard order starts at the first suggestion: what precedes it (the start screen, and the transcript's scroll button when it overflows) is the transcript's.
      // While the box holds words there are no suggestions, and the start screen's last example is what precedes the composer.
      const chips = composer.locator("[data-tars-suggestion]");
      const count = await chips.count();
      await (count ? chips.first() : page.locator("[data-tars-start-example]").last()).focus();
      for (let index = 1; index < count; index++) {
        await page.keyboard.press("Tab");
        await expect(chips.nth(index)).toBeFocused();
      }
      await page.keyboard.press("Tab");
      await expect(composer.locator("[data-tars-running-status]")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(editor).toBeFocused();
      await editor.fill(lang === "ko" ? "줄바꿈과 포커스를 확인하는 긴 메시지입니다. ".repeat(6) : "Verify wrapping and keyboard focus across the whole composer. ".repeat(6));
      const focusColor = await composer.evaluate((host) => {
        const probe = document.createElement("div"); probe.style.borderColor = "var(--aui-color-border-focus)";
        host.append(probe); const color = getComputedStyle(probe).borderColor; probe.remove(); return color;
      });
      await expect.poll(() => composer.locator("form").evaluate((form) => getComputedStyle(form).borderTopColor)).toBe(focusColor);
      const geometry = await composer.evaluate((host) => {
        const form = host.querySelector("form")!;
        const style = getComputedStyle(form);
        const box = form.getBoundingClientRect();
        const root = host.closest('[data-testid="tars-view"]')!;
        return { font: parseFloat(getComputedStyle(host.querySelector('[contenteditable]')!).fontSize),
          borders: [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor],
          focus: getComputedStyle(document.documentElement).getPropertyValue("--aui-color-border-focus"),
          form: box.toJSON(), host: host.getBoundingClientRect().toJSON(),
          client: root.clientWidth, scroll: root.scrollWidth,
          focused: form.matches(":focus-within"), padding: parseFloat(style.paddingLeft),
          tokenPadding: parseFloat(getComputedStyle(host).getPropertyValue("--aui-space-12")) * parseFloat(getComputedStyle(document.documentElement).fontSize) };
      });
      expect(geometry.focused).toBe(true);
      expect(geometry.borders.every((color) => color === geometry.borders[0])).toBe(true);
      const unfocused = await page.locator("[data-tars-start-example]").last().evaluate((node) => { (node as HTMLElement).focus(); return getComputedStyle(document.querySelector('[data-tars-composer] form')!).borderTopColor; });
      expect(geometry.borders[0]).not.toBe(unfocused);
      expect(geometry.font).toBeGreaterThanOrEqual(16);
      expect(geometry.padding).toBe(geometry.tokenPadding);
      expect(geometry.form.left).toBeGreaterThan(geometry.host.left);
      expect(geometry.form.right).toBeLessThan(geometry.host.right);
      expect(geometry.form.bottom).toBeLessThan(geometry.host.bottom);
      expect(geometry.scroll).toBeLessThanOrEqual(geometry.client + 1);
      await editor.fill("");
    }
  });
}

test("select, remove, send attachments only, retry the same snapshot, and replay it", async ({ page }) => {
  await page.goto("/?stavePreview=tars&sendFailure=once&ackReadFailure=true&noRepositories=true");
  const composer = page.locator("[data-tars-composer]");
  const picker = composer.locator('input[type="file"]');
  const chosen = page.waitForEvent("filechooser");
  await composer.getByRole("button", { name: "Attach files", exact: true }).click();
  await (await chosen).setFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Selection snapshot 첨부 내용") },
    { name: "screen.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64") }]);
  await expect(composer.getByRole("button", { name: "Remove attached file notes.txt", exact: true })).toBeVisible();
  const remove = composer.getByRole("button", { name: "Remove attached file screen.png", exact: true });
  // No filename title over the removal action: its tooltip names what it removes.
  expect(await remove.getAttribute("title") ?? "").toBe("");
  await remove.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Remove attached file screen.png");
  await remove.click();
  await expect(composer.getByText("screen.png", { exact: true })).toHaveCount(0);
  await picker.setInputFiles({ name: "archive.zip", mimeType: "application/zip", buffer: Buffer.from("not text") });
  await expect(composer.getByRole("alert")).toContainText("Could not attach files");
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Preview message transport failed" })).toBeVisible();
  await expect(composer.getByText("notes.txt", { exact: true })).toBeVisible();
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("[data-tars-message-attachments]")).toContainText("notes.txt");
  await expect(composer.getByText("notes.txt", { exact: true })).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!));
  expect(saved.messages).toHaveLength(1);
  expect(saved.messages[0].attachments).toEqual([{ type: "file_context", filePath: "notes.txt", content: "Selection snapshot 첨부 내용", language: "txt" }]);
  await page.reload();
  await expect(page.locator("[data-tars-message-attachments]")).toContainText("notes.txt");
});

test("after a lost acknowledgement, changing only the files makes a new message instead of reusing the request", async ({ page }) => {
  await page.goto("/?stavePreview=tars&sendFailure=once&ackReadFailure=true&noRepositories=true");
  const composer = page.locator("[data-tars-composer]");
  await composer.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("First snapshot") });
  await composer.getByRole("textbox").fill("Read the attached notes");
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  // The host saved the message with the file, but its acknowledgement was lost.
  await expect(page.getByRole("alert").filter({ hasText: "Preview message transport failed" })).toBeVisible();
  await composer.getByRole("button", { name: "Remove attached file notes.txt", exact: true }).click();
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("[data-tars-message]")).toHaveCount(2);
  await expect(page.getByText("already names a different message")).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!));
  expect(saved.messages.map((message: { attachments?: unknown[] }) => message.attachments?.length ?? 0)).toEqual([1, 0]);
  expect(saved.messages[0].requestId).not.toBe(saved.messages[1].requestId);
});

test("attached files stay with the draft when Tars is closed and reopened, never in the saved copy, and a restored draft does not reuse their request", async ({ page }) => {
  await page.goto("/?stavePreview=tars&sendFailure=before");
  const composer = page.locator("[data-tars-composer]");
  const savedDraft = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-draft") ?? "null"));
  await composer.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Kept in memory") });
  await composer.getByRole("textbox").fill("Use these notes");
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "refused before it was saved" })).toBeVisible();
  // The saved copy holds the words and marks that their request carried files; the file bytes stay in memory.
  const kept = await savedDraft();
  expect(Object.keys(kept).sort()).toEqual(["includeWorkingChanges", "requestHadAttachments", "requestId", "text"]);
  expect(kept).toMatchObject({ text: "Use these notes", requestHadAttachments: true });
  await page.getByRole("button", { name: "Close Tars", exact: true }).click();
  await page.locator("[data-preview-reopen-tars]").click();
  await expect(composer.getByRole("textbox")).toHaveText("Use these notes");
  await expect(composer.getByRole("button", { name: "Remove attached file notes.txt", exact: true })).toBeVisible();
  // After a restart the words come back without the file, and sending them is a new request, not a retry of the one with the file.
  await page.goto("/?stavePreview=tars");
  await expect(composer.getByRole("textbox")).toHaveText("Use these notes");
  await expect(composer.getByText("notes.txt", { exact: true })).toHaveCount(0);
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("[data-tars-message]")).toHaveCount(1);
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!));
  expect(saved.messages[0]).not.toHaveProperty("attachments");
  expect(saved.messages[0].requestId).not.toBe(kept.requestId);
  await expect.poll(savedDraft).toBeNull();
});

test("a send whose request ID cannot be saved with the draft stops and keeps the words, so a restart cannot send them twice", async ({ page }) => {
  // The draft saves, but not with a request ID; the host would also lose the message's response.
  await page.goto("/?stavePreview=tars&noRepositories=true&draftSaveFailure=request&sendFailure=once");
  const composer = page.locator("[data-tars-composer]");
  const conversation = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation") ?? "null"));
  await composer.getByRole("textbox").fill("Fix the export");
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-draft") ?? "null")))
    .toEqual({ text: "Fix the export", includeWorkingChanges: false, requestId: null });
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  // Nothing went out, and the failure is the conversation's own.
  expect((await conversation())?.messages ?? []).toHaveLength(0);
  await expect(page.getByRole("alert").filter({ hasText: "The conversation request failed. Your draft and saved messages are preserved." })).toBeVisible();
  await expect(composer.getByRole("textbox")).toHaveText("Fix the export");
  // Stave quits before any later save lands: after the restart the saved words come back, and sending them makes one message.
  await page.goto("/?stavePreview=tars&noRepositories=true");
  await expect(composer.getByRole("textbox")).toHaveText("Fix the export");
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("[data-tars-message]")).toHaveCount(1);
  expect((await conversation()).messages.map((message: { text: string }) => message.text)).toEqual(["Fix the export"]);
});

test("a file still being read when Tars is closed and reopened stays with its draft: Send waits for it and the first message carries it", async ({ page }) => {
  await page.goto("/?stavePreview=tars&noRepositories=true");
  const composer = page.locator("[data-tars-composer]");
  const send = composer.getByRole("button", { name: "Send", exact: true });
  // The composer's controls follow its disabled state; Send's own guard does the same while a read runs.
  const toggle = composer.locator("[data-tars-working-changes-toggle]");
  await expect(composer.getByRole("textbox")).toBeEditable();
  // Hold the file read until the test lets it finish.
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = function (this: File) {
      if (this.name !== "slow.txt") return read.call(this);
      return new Promise<string>((resolve) => { (window as unknown as { finishRead: () => void }).finishRead = () => resolve(read.call(this)); });
    };
  });
  await composer.getByRole("textbox").fill("Read the slow notes");
  await composer.locator('input[type="file"]').setInputFiles({ name: "slow.txt", mimeType: "text/plain", buffer: Buffer.from("Slow snapshot") });
  await expect(toggle).toBeDisabled();
  await page.getByRole("button", { name: "Close Tars", exact: true }).click();
  await page.locator("[data-preview-reopen-tars]").click();
  await expect(composer.getByRole("textbox")).toHaveText("Read the slow notes");
  // The reopened view still waits for the read its draft started: Send does nothing yet.
  await expect(toggle).toBeDisabled();
  await send.click();
  await page.evaluate(() => (window as unknown as { finishRead: () => void }).finishRead());
  await expect(composer.getByRole("button", { name: "Remove attached file slow.txt", exact: true })).toBeVisible();
  await expect(composer.getByRole("textbox")).toHaveText("Read the slow notes");
  await expect(toggle).toBeEnabled();
  await send.click();
  await expect(page.locator("[data-tars-message-attachments]")).toContainText("slow.txt");
  await expect(composer.getByText("slow.txt", { exact: true })).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!));
  expect(saved.messages.map((message: { text: string }) => message.text)).toEqual(["Read the slow notes"]);
  expect(saved.messages[0].attachments).toEqual([{ type: "file_context", filePath: "slow.txt", content: "Slow snapshot", language: "txt" }]);
});

for (const inputEvent of ["paste", "drop"]) {
  test(`Tars ${inputEvent} uses the common file pipeline for text and images`, async ({ page }) => {
    await page.goto("/?stavePreview=tars");
    const composer = page.locator("[data-tars-composer]");
    const editor = composer.getByRole("textbox");
    await expect(editor).toBeEditable();
    await expect(composer.locator("[data-tars-suggestion]")).not.toHaveCount(0);
    await editor.evaluate((node, eventType) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["Pasted source content"], "source.txt", { type: "text/plain" }));
      transfer.items.add(new File([new Uint8Array([1, 2, 3])], "pasted.png", { type: "image/png" }));
      const event = eventType === "paste" ? new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true })
        : new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true });
      node.dispatchEvent(event);
    }, inputEvent);
    await expect(composer.getByRole("button", { name: "Remove attached file source.txt", exact: true })).toBeVisible();
    await expect(composer.getByRole("button", { name: "Remove attached file pasted.png", exact: true })).toBeVisible();
    await composer.getByRole("button", { name: "Send", exact: true }).click();
    const parts = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!).messages[0].attachments);
    expect(parts).toEqual([
      { type: "file_context", filePath: "source.txt", content: "Pasted source content", language: "txt" },
      { type: "image_context", label: "pasted.png", dataUrl: "data:image/png;base64,AQID", mimeType: "image/png" },
    ]);
  });
}

test("same-name selections and repeated image pastes keep separate snapshots", async ({ page }) => {
  await page.goto("/?stavePreview=tars");
  const composer = page.locator("[data-tars-composer]");
  const editor = composer.getByRole("textbox");
  await expect(editor).toBeEditable();
  for (const byte of [1, 2]) {
    await editor.evaluate((node, value) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array([value])], "image.png", { type: "image/png" }));
      node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, byte);
    await expect(composer.getByRole("button", { name: `Remove attached file ${byte === 1 ? "image.png" : "image (2).png"}`, exact: true })).toBeVisible();
  }
  const picker = composer.locator('input[type="file"]');
  for (const content of ["first note", "second note"]) {
    await picker.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from(content) });
    await expect(composer.getByRole("button", { name: `Remove attached file ${content === "first note" ? "notes.txt" : "notes (2).txt"}`, exact: true })).toBeVisible();
  }
  await picker.setInputFiles({ name: " notes.txt ", mimeType: "text/plain", buffer: Buffer.from("third note") });
  await expect(composer.getByRole("button", { name: "Remove attached file notes (3).txt", exact: true })).toBeVisible();
  await composer.getByRole("button", { name: "Remove attached file notes.txt", exact: true }).click();
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  const parts = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!).messages[0].attachments);
  expect(parts).toEqual([
    { type: "image_context", label: "image.png", dataUrl: "data:image/png;base64,AQ==", mimeType: "image/png" },
    { type: "image_context", label: "image (2).png", dataUrl: "data:image/png;base64,Ag==", mimeType: "image/png" },
    { type: "file_context", filePath: "notes (2).txt", content: "second note", language: "txt" },
    { type: "file_context", filePath: "notes (3).txt", content: "third note", language: "txt" },
  ]);
  await page.reload();
  // A sent image is its preview, named for assistive technology and its tooltip.
  await expect(page.locator("[data-tars-message-attachments]").getByRole("button", { name: "Open image (2).png full size", exact: true })).toBeVisible();
});

test("one pasted image attaches and sends once when every clipboard read hands out a new copy", async ({ page }) => {
  await page.goto("/?stavePreview=tars");
  const composer = page.locator("[data-tars-composer]");
  const editor = composer.getByRole("textbox");
  await expect(editor).toBeEditable();
  const attached = composer.getByRole("button", { name: /^Remove attached file / });
  // As Chromium does: each read of either clipboard list creates a new File stamped with the read time.
  const paste = (images: number[][]) => editor.evaluate((node, contents) => {
    let stamp = 1_000;
    const read = (bytes: number[]) => new File([new Uint8Array(bytes)], "image.png", { type: "image/png", lastModified: stamp++ });
    const clipboardData = { types: ["Files"], getData: () => "",
      items: contents.map((bytes) => ({ kind: "file", type: "image/png", getAsFile: () => read(bytes) })),
      get files() { return contents.map(read); } };
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    node.dispatchEvent(event);
  }, images);
  await paste([[1, 2, 3]]);
  await expect(composer.getByRole("button", { name: "Remove attached file image.png", exact: true })).toBeVisible();
  await expect(attached).toHaveCount(1);
  // Pasting the same image again attaches it again.
  await paste([[1, 2, 3]]);
  await expect(composer.getByRole("button", { name: "Remove attached file image (2).png", exact: true })).toBeVisible();
  await expect(attached).toHaveCount(2);
  // Two images in one paste stay two, even with the same name and size.
  await paste([[4, 5, 6], [7, 8, 9]]);
  await expect(composer.getByRole("button", { name: "Remove attached file image (4).png", exact: true })).toBeVisible();
  await expect(attached).toHaveCount(4);
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  const parts = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!).messages[0].attachments);
  expect(parts).toEqual([
    { type: "image_context", label: "image.png", dataUrl: "data:image/png;base64,AQID", mimeType: "image/png" },
    { type: "image_context", label: "image (2).png", dataUrl: "data:image/png;base64,AQID", mimeType: "image/png" },
    { type: "image_context", label: "image (3).png", dataUrl: "data:image/png;base64,BAUG", mimeType: "image/png" },
    { type: "image_context", label: "image (4).png", dataUrl: "data:image/png;base64,BwgJ", mimeType: "image/png" },
  ]);
});

test("Tars body, supporting copy, report and settings remain readable across layouts", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  for (const lang of ["en", "ko"]) for (const theme of ["light", "dark"]) {
    await page.goto(`/?stavePreview=tars&outputs=true&lang=${lang}&theme=${theme}`);
    await expect(page.locator('[data-tars-composer] [contenteditable]')).toBeEditable();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 390) await page.getByRole('button', { name: lang === 'ko' ? '확인 필요 1 · 끝난 일 1' : '1 needs you · 1 done', exact: true }).click();
      // The outputs are listed behind their button in the Work title bar.
      await page.locator("[data-tars-outputs-button]").click();
      await page.locator('[data-tars-outputs-panel] [data-tars-output="report"]').filter({ hasText: 'saved card' }).getByRole('button').click();
      const report = page.locator('[data-tars-side-view="report"]');
      await expect(report).toBeVisible();
      await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))); });
      const typography = await page.locator('[data-testid="tars-view"]').evaluate(root => {
        return [...root.querySelectorAll('[data-tars-message] article, [data-tars-side-view] p')].filter(e => e.getBoundingClientRect().width > 0).map(e => {
          const style = getComputedStyle(e);
          const box = e.getBoundingClientRect();
          const owner = (e.closest('[data-tars-side-view]') ?? root).getBoundingClientRect();
          return { font: parseFloat(style.fontSize), horizontal: e.scrollWidth - e.clientWidth,
            vertical: style.overflowY === 'hidden' ? e.scrollHeight - e.clientHeight : 0,
            contained: box.left >= owner.left - 1 && box.right <= owner.right + 1,
            headline: e.matches('[data-tars-completion-summary], [data-tars-report-reason]'),
            title: e.getAttribute('title'), text: e.textContent, overflow: style.overflowX,
            whiteSpace: style.whiteSpace, ellipsis: style.textOverflow, height: box.height, lineHeight: parseFloat(style.lineHeight) };
        });
      });
      expect(typography.length).toBeGreaterThan(4);
      for (const item of typography) {
        expect(item.font).toBeGreaterThanOrEqual(13);
        expect(item.contained, item.text ?? '').toBe(true);
        expect(item.vertical).toBeLessThanOrEqual(1);
        if (item.headline) {
          expect(item.title).toBeTruthy();
          expect(item.overflow).toBe('hidden');
          expect(item.whiteSpace).toBe('nowrap');
          expect(item.ellipsis).toBe('ellipsis');
          expect(item.height).toBeLessThanOrEqual(item.lineHeight + 1);
          if (item.text) expect(item.title).toContain(item.text);
        } else expect(item.horizontal, item.text ?? '').toBeLessThanOrEqual(1);
      }
      await report.locator('[data-tars-result-details] > button').click();
      const complete = await report.locator('[data-tars-full-summary]').allTextContents();
      const title = await report.locator('[data-tars-completion-summary]').getAttribute('title');
      expect(complete).toContain(title);
      for (const summary of await report.locator('[data-tars-full-summary]').all()) {
        await expect(summary).toBeVisible();
        expect(await summary.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      }
      await page.screenshot({ path: testInfo.outputPath(`report-${lang}-${theme}-${width}.png`) });
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: lang === 'ko' ? 'Tars 설정' : 'Tars settings', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.evaluate(async () => { await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))); });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const items = await dialog.locator('label, p, input, textarea').evaluateAll(nodes => nodes.filter(e => e.getBoundingClientRect().width > 0 && e.getAttribute("aria-hidden") !== "true").map(e => ({tag: e.tagName, text: e.textContent?.slice(0,80), font: parseFloat(getComputedStyle(e).fontSize), overflow: e.scrollWidth - e.clientWidth})));
      expect(items.length).toBeGreaterThan(5);
      for (const item of items) { expect(item.font).toBeGreaterThanOrEqual(13); expect(item.overflow, JSON.stringify(item)).toBeLessThanOrEqual(1); }
      await page.screenshot({ path: testInfo.outputPath(`settings-${lang}-${theme}-${width}.png`) });
    }
  }
});

for (const theme of ["light", "dark"]) {
  test(`Tars invalid composer keeps all four danger edges through focus and hover: ${theme}`, async ({ page }, testInfo) => {
    await page.goto(`/?stavePreview=tars&theme=${theme}`);
    const composer = page.locator("[data-tars-composer]");
    const editor = composer.getByRole("textbox");
    const form = composer.locator("form");
    await expect(editor).toBeEditable();
    await expect(composer.locator("[data-tars-suggestion]")).not.toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    await editor.fill("x".repeat(32_001));
    await expect(composer.locator('[data-tars-composer-error="tooLong"]')).toBeVisible();
    const danger = await form.evaluate(node => {
      const probe = document.createElement("div"); probe.style.borderColor = "var(--aui-color-danger-border)";
      node.append(probe); const color = getComputedStyle(probe).borderColor; probe.remove(); return color;
    });
    const checkEdges = async () => expect.poll(() => form.evaluate(node => {
      const style = getComputedStyle(node);
      return [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor];
    })).toEqual([danger, danger, danger, danger]);
    await expect(editor).toHaveAttribute("aria-invalid", "true");
    await checkEdges();
    await page.locator("[data-tars-start-example]").last().focus();
    await page.mouse.move(0, 0);
    await checkEdges();
    await form.hover();
    await checkEdges();
    await editor.focus();
    await checkEdges();
    await page.screenshot({ path: testInfo.outputPath(`invalid-composer-${theme}.png`) });
    await editor.fill("Recovered draft");
    await expect(composer.locator('[data-tars-composer-error="tooLong"]')).toHaveCount(0);
    await expect.poll(() => form.evaluate(node => getComputedStyle(node).borderTopColor)).not.toBe(danger);
  });
}

for (const theme of ["light", "dark"]) for (const lang of ["en", "ko"]) {
  test(`opening a run timeline keeps the tray's column and its titled bar: ${theme} ${lang}`, async ({ page }) => {
    await page.goto(`/?stavePreview=tars&tray=true&live=true&theme=${theme}&lang=${lang}`);
    const view = page.getByTestId("tars-view");
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1088, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const tray = view.locator("[data-tars-tray-panel]");
      await expect(tray).toBeVisible();
      const before = await view.evaluate((root) => {
        const tray = root.querySelector("[data-tars-tray-panel]")!;
        const bar = tray.firstElementChild!.getBoundingClientRect();
        return { tray: tray.getBoundingClientRect().width, conversation: root.querySelector("[data-tars-composer]")!.parentElement!.getBoundingClientRect().width,
          bar: { top: bar.top, height: bar.height }, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
      });
      expect(before.tray).toBe(26 * before.rem);
      await openRunTimeline(page, view);
      const side = view.locator('[data-tars-side-view="timeline"]');
      await expect(side).toHaveAttribute("data-tars-side-placement", "column");
      const after = await side.evaluate((node) => {
        const bar = node.querySelector("[data-tars-side-bar]")!.getBoundingClientRect();
        const heading = node.querySelector("h2")!;
        const switcher = node.querySelector("[data-tars-side-subject]")!.nextElementSibling!.getBoundingClientRect();
        return { side: node.getBoundingClientRect().width, right: node.getBoundingClientRect().right, switcherRight: switcher.right,
          conversation: node.ownerDocument.querySelector("[data-tars-composer]")!.parentElement!.getBoundingClientRect().width,
          bar: { top: bar.top, height: bar.height }, title: heading.textContent, titleSize: parseFloat(getComputedStyle(heading).fontSize),
          subject: parseFloat(getComputedStyle(node.querySelector("[data-tars-side-subject]")!).fontSize) };
      });
      // Same column, same width, same bar: switching between the tray and a view never moves the conversation.
      expect(after.side).toBe(before.tray);
      expect(after.conversation).toBe(before.conversation);
      expect(after.bar).toEqual(before.bar);
      expect(after.title).toBe(lang === "ko" ? "실행 기록" : "Run timeline");
      expect(after.titleSize).toBe(16);
      expect(after.subject).toBe(13);
      expect(after.switcherRight).toBeLessThanOrEqual(after.right);
      // Live progress reads at the 13px interface row in the timeline, and at the conversation's
      // secondary step (14px beside 16px messages) in the composer band.
      const sizes = await side.evaluate((root) => [...root.querySelectorAll("[data-tars-live-line], [data-tars-recent-entry]")]
        .map((element) => parseFloat(getComputedStyle(element).fontSize)));
      expect(sizes.length).toBeGreaterThan(1);
      expect(new Set(sizes)).toEqual(new Set([13]));
      // The only running work is already open; closing it restores the shortcut.
      await expect(view.locator("[data-tars-running-status]")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(side).toHaveCount(0);
    }
    // Narrow: the view sits above the composer under its own bar, and the page itself never scrolls to show it.
    await page.setViewportSize({ width: 390, height: 900 });
    await openRunTimeline(page, view);
    const inline = view.locator('[data-tars-side-view="timeline"]');
    await expect(inline).toHaveAttribute("data-tars-side-placement", "inline");
    const narrow = await inline.evaluate((node) => {
      const root = node.closest('[data-testid="tars-view"]')!;
      return { pageScroll: document.scrollingElement!.scrollTop + document.body.scrollTop, rootTop: root.getBoundingClientRect().top,
        bodyFits: document.body.scrollHeight <= window.innerHeight, overflowX: root.scrollWidth - root.clientWidth,
        width: node.getBoundingClientRect().width, barHeight: node.querySelector("[data-tars-side-bar]")!.getBoundingClientRect().height,
        switcherRight: node.querySelector("[data-tars-side-subject]")!.nextElementSibling!.getBoundingClientRect().right, right: node.getBoundingClientRect().right };
    });
    expect(narrow).toMatchObject({ pageScroll: 0, rootTop: 0, bodyFits: true, overflowX: 0, width: 390, barHeight: 46 });
    expect(narrow.switcherRight).toBeLessThanOrEqual(narrow.right);
  });
}

// Image attachments: previews before and after send, the full-size viewer and its keyboard, and containment.
/** Three images that look nothing alike (a wide screen, a square chart, a tall phone screen), drawn by the page as real PNGs. */
async function drawImages(page: Page) {
  const images = await page.evaluate(async () => {
    const draw = (width: number, height: number, color: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#ffffff"; context.fillRect(0, 0, width, height);
      context.fillStyle = color; context.fillRect(0, 0, width, Math.round(height / 4));
      return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
    };
    return [draw(960, 600, "#dc2626"), draw(800, 800, "#0d9488"), draw(390, 844, "#4f46e5")];
  });
  return [
    { name: "staging-login-error.png", mimeType: "image/png", buffer: Buffer.from(images[0]!, "base64") },
    { name: "weekly-errors-chart-with-a-very-long-descriptive-file-name.png", mimeType: "image/png", buffer: Buffer.from(images[1]!, "base64") },
    { name: "checkout-mobile.png", mimeType: "image/png", buffer: Buffer.from(images[2]!, "base64") },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Deploy notes") },
  ];
}

/** Every attachment of a row stays inside the row, no two overlap, every image tile has its pixels, and a tile's remove button stays inside it. */
async function expectContained(row: Locator, bounds: Locator) {
  const geometry = await row.evaluate((node, boundsSelector) => {
    const box = (element: Element) => element.getBoundingClientRect().toJSON() as DOMRect;
    const limits = box(node.closest(boundsSelector) ?? node);
    // The row's own children: a tile or a chip each (the sent list wraps each in its item).
    const items = [...node.children].filter((element) => element.getBoundingClientRect().width > 0);
    return {
      limits,
      items: items.map(box),
      tiles: [...node.querySelectorAll("[data-tars-attachment-image=\"ready\"]")].map((tile) => ({
        box: box(tile.querySelector("[data-tars-attachment-open]")!),
        loaded: (tile.querySelector("img") as HTMLImageElement).complete && (tile.querySelector("img") as HTMLImageElement).naturalWidth > 0,
        remove: tile.querySelector("[data-tars-attachment-remove]") ? box(tile.querySelector("[data-tars-attachment-remove]")!) : null,
      })),
    };
  }, await bounds.evaluate((node) => node.hasAttribute("data-tars-composer") ? "[data-tars-composer] form" : "[data-tars-message]"));
  for (const item of geometry.items) {
    expect(item.left).toBeGreaterThanOrEqual(geometry.limits.left - 1);
    expect(item.right).toBeLessThanOrEqual(geometry.limits.right + 1);
  }
  for (let a = 0; a < geometry.items.length; a++) for (let b = a + 1; b < geometry.items.length; b++) {
    const [first, second] = [geometry.items[a]!, geometry.items[b]!];
    const overlaps = first.left < second.right - 0.5 && second.left < first.right - 0.5 && first.top < second.bottom - 0.5 && second.top < first.bottom - 0.5;
    expect(overlaps, `attachments ${a} and ${b} overlap`).toBe(false);
  }
  for (const tile of geometry.tiles) {
    expect(tile.loaded).toBe(true);
    expect(Math.round(tile.box.width)).toBe(112);
    expect(Math.round(tile.box.height)).toBe(72);
    if (tile.remove) {
      expect(tile.remove.left).toBeGreaterThanOrEqual(tile.box.left);
      expect(tile.remove.right).toBeLessThanOrEqual(tile.box.right);
      expect(tile.remove.top).toBeGreaterThanOrEqual(tile.box.top);
      expect(tile.remove.bottom).toBeLessThanOrEqual(tile.box.bottom);
    }
  }
  return geometry.tiles.length;
}

/** Opens a tile with the keyboard, walks the viewer with the arrow keys and closes it with Escape; focus returns to the tile. */
async function viewWithKeyboard(page: Page, tile: Locator, names: string[], start: number) {
  await tile.focus();
  await page.keyboard.press("Enter");
  const viewer = page.getByTestId("tars-attachment-viewer");
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(":focus")).toHaveCount(1);
  await expect(viewer).toContainText(names[start]!);
  await expect(viewer).toContainText(`${start + 1} / ${names.length}`);
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toContainText(`${Math.min(start + 2, names.length)} / ${names.length}`);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(tile).toBeFocused();
  await page.keyboard.press("Space");
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Tab");
  expect(await viewer.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(tile).toBeFocused();
}

const NAMES = ["staging-login-error.png", "weekly-errors-chart-with-a-very-long-descriptive-file-name.png", "checkout-mobile.png"];

for (const { name, query, open } of [
  { name: "light en regular", query: "", open: (file: string) => `Open ${file} full size` },
  { name: "dark ko compact", query: "&theme=dark&lang=ko&density=compact", open: (file: string) => `${file} 크게 보기` },
]) for (const width of [390, 1440]) {
  test(`image attachments preview before and after send and open full size: ${name} ${width}px`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?stavePreview=tars&noRepositories=true${query}`);
    const composer = page.locator("[data-tars-composer]");
    await expect(composer.getByRole("textbox")).toBeEditable();
    await page.evaluate(() => document.fonts.ready);
    await composer.locator('input[type="file"]').setInputFiles(await drawImages(page));

    // Before send: three image tiles in the order attached, then the text file's chip, all inside the composer.
    const draft = composer.locator("[data-tars-composer-attachments]");
    await expect(draft.locator('[data-tars-attachment-image="ready"]')).toHaveCount(3);
    await expect(draft.getByText("notes.txt", { exact: true })).toBeVisible();
    expect(await expectContained(draft, composer)).toBe(3);
    const draftTiles = draft.locator("[data-tars-attachment-open]");
    await expect(draftTiles.nth(1)).toHaveAccessibleName(open(NAMES[1]!));
    await viewWithKeyboard(page, draftTiles.nth(1), NAMES, 1);
    // The viewer also opens by click and closes with its own button.
    await draftTiles.first().click();
    const viewer = page.getByTestId("tars-attachment-viewer");
    await expect(viewer).toContainText(`1 / 3`);
    await viewer.getByRole("button", { name: query ? "미리 보기 닫기" : "Close preview", exact: true }).click();
    await expect(viewer).toBeHidden();
    await expect(draftTiles.first()).toBeFocused();

    // Send: the same images become the sent message's previews, read back from the saved message; the file stays a chip.
    await composer.getByRole("button", { name: query ? "보내기" : "Send", exact: true }).click();
    await expect(draft).toHaveCount(0);
    const sent = page.locator("[data-tars-message-attachments]");
    await expect(sent.locator('[data-tars-attachment-image="ready"]')).toHaveCount(3);
    await expect(sent.getByText("notes.txt", { exact: true })).toBeVisible();
    const message = page.locator("[data-tars-message]").filter({ has: sent });
    expect(await expectContained(sent, message)).toBe(3);
    await viewWithKeyboard(page, sent.locator("[data-tars-attachment-open]").first(), NAMES, 0);
    const view = page.getByTestId("tars-view");
    expect(await view.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

    // The saved message still carries the images and the file exactly as attached, and replays them after a reload.
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!).messages[0].attachments);
    expect(saved.map((part: { type: string; label?: string; filePath?: string }) => `${part.type}:${part.label ?? part.filePath}`))
      .toEqual([...NAMES.map((file) => `image_context:${file}`), "file_context:notes.txt"]);
    await page.reload();
    await expect(page.locator("[data-tars-message-attachments]").locator('[data-tars-attachment-image="ready"]')).toHaveCount(3);
  });
}

test("a sent image the bridge cannot read stays a named file chip", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/?stavePreview=tars&noRepositories=true&imagePreview=missing");
  const composer = page.locator("[data-tars-composer]");
  await expect(composer.getByRole("textbox")).toBeEditable();
  await composer.locator('input[type="file"]').setInputFiles((await drawImages(page)).slice(0, 1));
  await expect(composer.locator('[data-tars-attachment-image="ready"]')).toHaveCount(1);
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  const sent = page.locator("[data-tars-message-attachments]");
  await expect(sent).toContainText(NAMES[0]!);
  await expect(sent).toContainText("PNG");
  await expect(sent.locator("[data-tars-attachment-image]")).toHaveCount(0);
});

test("an earlier image finishing its read keeps the viewer on the image the user opened", async ({ page }) => {
  await page.goto("/?stavePreview=tars&noRepositories=true");
  const composer = page.locator("[data-tars-composer]");
  await expect(composer.getByRole("textbox")).toBeEditable();
  await page.evaluate(() => {
    const read = window.api.tars.getAttachmentImage!;
    window.api.tars.getAttachmentImage = (input) => input.index === 0
      ? new Promise((resolve) => {
        (window as unknown as { finishImageRead: () => void }).finishImageRead = () => { void read(input).then(resolve); };
      })
      : read(input);
  });
  await composer.locator('input[type="file"]').setInputFiles((await drawImages(page)).slice(0, 3));
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  const sent = page.locator("[data-tars-message-attachments]");
  await expect(sent.locator('[data-tars-attachment-image="loading"]')).toHaveCount(1);
  await sent.getByRole("button", { name: `Open ${NAMES[1]} full size`, exact: true }).click();
  const viewer = page.getByTestId("tars-attachment-viewer");
  await expect(viewer).toHaveAccessibleName(NAMES[1]!);
  await page.evaluate(() => (window as unknown as { finishImageRead: () => void }).finishImageRead());
  await expect(viewer).toContainText("2 / 3");
  await expect(viewer.locator(":focus")).toHaveCount(1);
  await expect(viewer).toHaveAccessibleName(NAMES[1]!);
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toHaveAccessibleName(NAMES[0]!);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(sent.getByRole("button", { name: `Open ${NAMES[1]} full size`, exact: true })).toBeFocused();
});

for (const theme of ["light", "dark"]) for (const lang of ["en", "ko"]) {
  test(`Tars pinned Markdown chip fits the composer in ${theme} ${lang}`, async ({ page }) => {
    await page.addInitScript((runKey) => sessionStorage.setItem("stave-preview-draft", JSON.stringify({
      requestId: null, text: "Use the saved revision.", includeWorkingChanges: false,
      target: { responsibilityId: "preview-responsibility" },
      pinnedFiles: [{ type: "file_context", filePath: "saved-review.md", language: "md", content: "# Saved review" }],
      savedMarkdown: [{ artifactId: runKey + ":saved-review.md", revision: "b".repeat(24), name: "saved-review.md" }],
    })), createHash("sha256").update("stave-report-files:preview-run").digest("hex").slice(0, 16));
    await page.goto(`/?stavePreview=tars&theme=${theme}&lang=${lang}`);
    const notice = page.locator('[data-tars-attachment-delivery="sent"]');
    const composer = page.locator("[data-tars-composer]");
    await expect(notice).toHaveText(lang === "ko" ? "함께 전달됨" : "Sent with the request");
    await page.evaluate(() => document.fonts.ready);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const [chip, draft] = await Promise.all([notice.boundingBox(), composer.boundingBox()]);
      expect(chip!.x).toBeGreaterThanOrEqual(draft!.x - 1);
      expect(chip!.x + chip!.width).toBeLessThanOrEqual(draft!.x + draft!.width + 1);
    }
  });
}

test("a saved report from other work stays with Tars while the selected task receives the follow-up text", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("stave-preview-draft", JSON.stringify({
    requestId: null, text: "Continue the selected work.", includeWorkingChanges: false,
    target: { responsibilityId: "preview-responsibility" },
    pinnedFiles: [{ type: "file_context", filePath: "foreign.md", language: "md", content: "# Other work" }],
    savedMarkdown: [{ artifactId: "f".repeat(16) + ":foreign.md", revision: "b".repeat(24), name: "foreign.md" }],
  })));
  await page.goto("/?stavePreview=tars");
  const composer = page.locator("[data-tars-composer]");
  await expect(composer.locator('[data-tars-attachment-delivery="textOnly"]')).toContainText("Text only");
  await expect(composer.locator('[data-tars-attachment-delivery="sent"]')).toHaveCount(0);
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  const { messages } = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!));
  expect(messages[0]).toMatchObject({ text: "Continue the selected work.", target: { responsibilityId: "preview-responsibility" },
    attachments: [{ filePath: "foreign.md", content: "# Other work" }] });
  expect(messages[0]).not.toHaveProperty("savedMarkdown");
});

test("long Markdown attachment names retain their extension when shortened and disambiguated", async ({ page }) => {
  await page.goto("/?stavePreview=tars");
  const composer = page.locator("[data-tars-composer]");
  const picker = composer.locator('input[type="file"]');
  const name = "a".repeat(500) + ".md";
  for (const [index, content] of ["first", "second"].entries()) {
    await picker.setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(content) });
    await expect(composer.getByRole("button", { name: /^Remove attached file a/ })).toHaveCount(index + 1);
  }
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  const { messages } = await page.evaluate(() => JSON.parse(sessionStorage.getItem("stave-preview-conversation")!));
  expect(messages[0].attachments.map((file: { filePath: string }) => file.filePath)).toEqual([
    "a".repeat(497) + ".md", "a".repeat(493) + " (2).md",
  ]);
});

test("saved attachments browse across messages and download the selected snapshot", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto("/?stavePreview=tars&noRepositories=true");
  const composer = page.locator("[data-tars-composer]");
  await expect(composer.getByRole("textbox")).toBeEditable();
  const files = await drawImages(page);
  const sent = page.locator("[data-tars-message-attachments]");
  for (const index of [0, 1]) {
    await composer.locator('input[type="file"]').setInputFiles([files[index]!, files[3]!]);
    await expect(composer.getByText("notes.txt", { exact: true })).toBeVisible();
    await composer.getByRole("button", { name: "Send", exact: true }).click();
    await expect(sent).toHaveCount(index + 1);
  }
  const origin = sent.first().locator("[data-tars-attachment-open]");
  await origin.click();
  const viewer = page.getByTestId("tars-attachment-viewer");
  await expect(viewer).toContainText("1 / 2");
  await expect(viewer.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toHaveAccessibleName(NAMES[1]!);
  await page.evaluate(() => document.fonts.ready);
  const downloadImage = viewer.getByRole("button", { name: "Download image" });
  await expect(downloadImage).toBeEnabled();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    expect(await viewer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(downloadImage).toBeInViewport({ ratio: 1 });
  }
  const [image] = await Promise.all([page.waitForEvent("download"), downloadImage.click()]);
  expect(image.suggestedFilename()).toBe(NAMES[1]!);
  expect(await readFile(await image.path())).toEqual(files[1]!.buffer);
  await page.keyboard.press("Escape");
  await expect(origin).toBeFocused();
  await sent.last().getByText("notes.txt").click();
  const dialog = page.getByRole("dialog", { name: "notes.txt" });
  await expect(dialog.getByText("Deploy notes")).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download file" }).click()]);
  expect(download.suggestedFilename()).toBe("notes.txt");
  expect(await readFile(await download.path(), "utf8")).toBe("Deploy notes");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a sent link is actionable and a missing text snapshot never downloads a replacement", async ({ page }) => {
  await page.goto("/?stavePreview=tars&noRepositories=true&lang=ko&theme=dark");
  await page.setViewportSize({ width: 390, height: 820 });
  const composer = page.locator("[data-tars-composer]");
  await expect(composer.getByRole("textbox")).toBeEditable();
  await composer.getByRole("textbox").fill("https://example.org/review/123 file:///fake/path");
  await composer.locator('input[type="file"]').setInputFiles({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("report") });
  await expect(composer.getByText("report.txt", { exact: true })).toBeVisible();
  await page.evaluate(() => { window.api.tars.getAttachmentFile = async () => null; });
  await composer.getByRole("button", { name: "보내기", exact: true }).click();
  const bubble = page.locator("[data-tars-user-bubble]").last();
  await expect(bubble.getByRole("link")).toHaveCount(1);
  await expect(bubble.getByRole("link")).toHaveAttribute("href", "https://example.org/review/123");
  const chip = page.getByRole("button", { name: "report.txt 미리 보기" });
  await chip.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "report.txt" });
  await expect(dialog).toContainText("첨부 파일을 불러올 수 없습니다.");
  await expect(dialog.getByRole("button", { name: "파일 다운로드" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(chip).toBeFocused();
});
