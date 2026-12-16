import { expect, test, type Locator, type Page } from "@playwright/test";
import { contrastRatio, MUTED_TEXT_FLOOR, parseCssColor, srgbToOklab } from "@/lib/themes/contrast";
import type { ChatMessage, MessagePart, ToolUsePart } from "@/types/chat";

declare global {
  interface Window {
    __contentSearchFixtureStore: typeof import("@/store/app.store").useAppStore;
  }
}

const scrollId = "conversation-scroll-conversation-time";
const messageId = "trace-folding-turn";
const interim = "The index needs a fresh snapshot.";
const answer = "The snapshot is ready.";
const tool = (id: string, state: ToolUsePart["state"] = "output-available"): ToolUsePart => ({
  type: "tool_use",
  toolName: id === "late" ? "Bash" : "Read",
  toolUseId: id,
  state,
  input: id === "late"
    ? JSON.stringify({ command: "bun test" })
    : JSON.stringify({ file_path: `${id}.ts` }),
  output: id === "late" ? "Running checks\n".repeat(20) : undefined,
});

const secondInterim = "The retry path writes twice.";

async function openTranscript(page: Page, options: {
  activeTool?: ToolUsePart;
  /** Settings applied before the message arrives. */
  settings?: { showInterimMessages?: boolean; chatStreamingEnabled?: boolean };
  /** A second interim message between the reads and the late step. */
  secondInterim?: boolean;
  writeLoss?: boolean;
  running?: boolean;
  query?: string;
  width?: number;
} = {}) {
  await page.setViewportSize({ width: options.width ?? 1000, height: 620 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/e2e/fixtures/conversation-time.html${options.query ?? ""}`);
  if (options.settings) {
    await page.evaluate((patch) => {
      const store = window.__contentSearchFixtureStore;
      store.setState({ settings: { ...store.getState().settings, ...patch } });
    }, options.settings);
  }
  const message: ChatMessage = {
    id: messageId,
    role: "assistant",
    providerId: options.writeLoss ? "claude-code" : "codex",
    model: options.writeLoss ? "sonnet" : "gpt-6.2-sol",
    content: `${interim}\n${answer}`,
    startedAt: "2026-11-22T10:00:00Z",
    ...(options.running ? { isStreaming: true } : { completedAt: "2026-11-22T10:01:30Z" }),
    parts: [
      { type: "text", text: interim },
      ...Array.from({ length: 22 }, (_, index) => tool(`read-${index}`)),
      ...(options.secondInterim ? [{ type: "text" as const, text: secondInterim }] : []),
      tool("late", "input-available"),
      tool("failed", "output-error"),
      ...(options.activeTool ? [options.activeTool] : []),
      { type: "text", text: options.writeLoss ? answer : `${answer}\n\n${"Result detail. ".repeat(600)}` },
      ...(options.writeLoss ? [{ type: "system_event" as const, content: "Claude transcript writes lost." }] : []),
    ],
  };
  await page.evaluate((message) => {
    const store = window.__contentSearchFixtureStore;
    const { activeTaskId, messagesByTask } = store.getState();
    store.setState({ messagesByTask: { ...messagesByTask, [activeTaskId]: [...messagesByTask[activeTaskId], message] } });
  }, message);
  await page.evaluate(() => document.fonts.ready);
  return page.locator(`[data-message-id="${messageId}"]`);
}

test("failed calls can be inspected separately and in context", async ({ page }) => {
  const message = await openTranscript(page);
  const failures = message.getByRole("button", { name: "1 failed call" });
  const header = message.locator('button[data-trace-anchor="header"]');
  await failures.click();
  await expect(failures).toHaveAttribute("aria-pressed", "true");
  await expect(message.locator("[data-tool-use-id]")).toHaveCount(1);
  await expect(message.locator('[data-tool-use-id="failed"]')).toBeVisible();
  await header.click();
  await expect(message.locator("[data-tool-use-id]")).toHaveCount(24);
  await expect(failures).toHaveAttribute("aria-pressed", "false");
  await header.click();
  await expect(message.locator("[data-tool-use-id]")).toHaveCount(0);
});

test("Activity reveals and focuses the exact step inside collapsed history", async ({ page }) => {
  const message = await openTranscript(page);
  // A failed tool step does not turn the summary into a failure.
  const history = message.getByRole("button", { name: "Worked for 1m 30s 24 steps", exact: true });
  await expect(history).toHaveAttribute("aria-expanded", "false");
  const target = message.locator('[data-tool-use-id="read-11"]');
  await expect(target).toHaveCount(0);
  await page.evaluate(() => {
    const state = window.__contentSearchFixtureStore.getState();
    state.focusTranscriptTool({ taskId: state.activeTaskId, toolUseId: "read-11" });
  });
  await expect(history).toHaveAttribute("aria-expanded", "true");
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect(message.getByText(answer, { exact: false })).toHaveCount(1);
});

test("conversation find opens and lands on an interim message in history", async ({ page }) => {
  const message = await openTranscript(page);
  const target = message.locator('[data-folded-trace-history] [data-trace-anchor="assistant-text-0"]');
  await expect(target).toHaveCount(0);
  await page.getByRole("button", { name: "Find in conversation", exact: true }).click();
  const query = page.getByRole("textbox", { name: "Search all task messages" });
  await query.fill("fresh snapshot");
  await expect(page.getByRole("search").getByRole("status")).toHaveText("0 / 1");
  await query.press("Enter");
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
});

test("a finished turn keeps every step folded, and opening it keeps the reading position", async ({ page }) => {
  const message = await openTranscript(page);
  const history = message.getByRole("button", { name: "Worked for 1m 30s 24 steps", exact: true });
  const failed = message.locator('[data-tool-use-id="failed"]');
  const scroller = page.getByTestId(scrollId);
  await expect(history).toHaveAttribute("aria-expanded", "false");
  // A failed step folds with the rest; it is not pinned outside the history.
  await expect(failed).toHaveCount(0);
  const headerTop = () => history.evaluate((node) =>
    node.getBoundingClientRect().top - node.closest("[data-transcript-scroller]")!.getBoundingClientRect().top,
  );
  const goToTranscriptStart = async () => {
    // Use a keyboard scroll to leave follow-latest mode before placing the test anchor.
    await scroller.evaluate((node) => {
      node.tabIndex = -1;
      node.focus({ preventScroll: true });
    });
    await page.keyboard.press("Home");
    await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBe(0);
  };
  await goToTranscriptStart();
  // Position the reader before measuring what changes on the real disclosure click.
  await history.evaluate((node) => {
    const viewport = node.closest("[data-transcript-scroller]")!;
    viewport.scrollTop += node.getBoundingClientRect().top - viewport.getBoundingClientRect().top - viewport.clientHeight / 2;
  });
  await expect(history).toBeInViewport({ ratio: 1 });
  // Measure on the click itself, before the disclosure changes the layout.
  await history.evaluate((button: HTMLButtonElement) => {
    button.addEventListener("click", () => {
      const viewport = button.closest("[data-transcript-scroller]")!;
      button.dataset.topBeforeDisclosure = String(button.getBoundingClientRect().top - viewport.getBoundingClientRect().top);
    }, { capture: true, once: true });
  });
  await history.click();
  await expect(history).toHaveAttribute("aria-expanded", "true");
  const before = await history.getAttribute("data-top-before-disclosure");
  expect(before).toMatch(/^\d+(\.\d+)?$/);
  await expect.poll(headerTop).toBeCloseTo(Number(before), 0);
  // Opened history reads in the order the work happened.
  const order = await message.locator("[data-folded-trace-history] [data-tool-use-id]").evaluateAll(
    (rows) => rows.map((row) => row.getAttribute("data-tool-use-id")),
  );
  expect(order.slice(-3)).toEqual(["read-21", "late", "failed"]);
  await expect(failed.locator('[data-tool-run-status="failed"]')).toHaveCount(1);
  // Let the header's disclosure hold finish before reading further down.
  await page.waitForTimeout(600);
  await goToTranscriptStart();
  const relativeTop = () => failed.evaluate((node) =>
    node.getBoundingClientRect().top - node.closest("[data-transcript-scroller]")!.getBoundingClientRect().top,
  );
  await failed.evaluate((node) => {
    const scroller = node.closest("[data-transcript-scroller]")!;
    scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 5;
  });
  await expect.poll(relativeTop).toBeCloseTo(-5, 0);
  // A step above the reading row completes late; the reading row stays put.
  await page.evaluate(({ messageId, completed }) => {
    const store = window.__contentSearchFixtureStore;
    const { activeTaskId, messagesByTask } = store.getState();
    store.setState({
      messagesByTask: {
        ...messagesByTask,
        [activeTaskId]: messagesByTask[activeTaskId].map((message) => message.id === messageId
          ? { ...message, parts: message.parts.map((part) => part.type === "tool_use" && part.toolUseId === "late" ? completed : part) }
          : message),
      },
    });
  }, { messageId, completed: tool("late") });
  await expect(message.locator('[data-tool-use-id="late"] [data-tool-run-status="done"]')).toHaveCount(1);
  await expect.poll(relativeTop).toBeCloseTo(-5, 0);
  expect(await scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
});

/** The note text the reader sees, in order, and whether it uses the muted text token. */
async function readInterimNotes(message: Locator) {
  const notes = message.locator("[data-trace-interim-notes]");
  return notes.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--aui-color-text-muted)";
    element.append(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    const reply = element.closest("[data-message-id]")!.querySelector('[data-trace-anchor="response"]')!;
    return {
      texts: Array.from(element.querySelectorAll("[data-trace-interim-note]"), (note) => note.textContent?.trim()),
      muted: getComputedStyle(element).color === muted,
      replyMuted: getComputedStyle(reply).color === muted,
      aboveReply: element.getBoundingClientRect().bottom <= reply.getBoundingClientRect().top,
      overflow: element.scrollWidth - element.clientWidth,
    };
  });
}

for (const { lang, theme, width } of [
  { lang: "en", theme: "light", width: 1000 },
  { lang: "ko", theme: "dark", width: 360 },
]) {
  test(`Claude write loss stays below the answer at ${width}px in ${lang}/${theme}`, async ({ page }) => {
    const message = await openTranscript(page, { writeLoss: true, query: `?lang=${lang}&theme=${theme}`, width });
    const header = message.locator('button[data-trace-anchor="header"]');
    const warning = message.getByRole("status").filter({ hasText: lang === "ko" ? "디스크 공간" : "disk space" });
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(warning).toBeVisible();
    await expect(message.getByText(answer, { exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const box = await warning.boundingBox();
    const reply = await message.getByText(answer, { exact: true }).boundingBox();
    expect(box!.y).toBeGreaterThan(reply!.y + reply!.height);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(await warning.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    for (const expanded of ["true", "false"]) {
      await header.click();
      await expect(header).toHaveAttribute("aria-expanded", expanded);
      await expect(warning).toBeVisible();
      await expect(message.getByText(/disk space|디스크 공간/)).toHaveCount(1);
      await expect(message).not.toContainText("Claude transcript writes lost.");
    }
  });

  test(`a finished turn lists its interim messages between the folded history and the reply at ${width}px in ${lang}/${theme}`, async ({ page }) => {
    const message = await openTranscript(page, {
      settings: { showInterimMessages: true },
      secondInterim: true,
      query: `?lang=${lang}&theme=${theme}`,
      width,
    });
    const header = message.locator('button[data-trace-anchor="header"]');
    const notes = message.locator("[data-trace-interim-notes]");
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(notes).toBeVisible();
    await expect(notes).toHaveAccessibleName(lang === "en" ? "Progress notes" : "진행 메모");
    await expect(message.locator("[data-tool-use-id]")).toHaveCount(0);
    expect(await readInterimNotes(message)).toEqual({
      texts: [interim, secondInterim], muted: true, replyMuted: false, aboveReply: true, overflow: 0,
    });
    // Opening shows each note once, in place; folding brings the notes back.
    await header.focus();
    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(notes).toHaveCount(0);
    await expect(message.getByText(interim, { exact: true })).toHaveCount(1);
    await expect(message.getByText(secondInterim, { exact: true })).toHaveCount(1);
    const order = await message.locator("[data-folded-trace-history] [data-trace-anchor]").evaluateAll(
      (rows) => rows.map((row) => row.getAttribute("data-trace-anchor")),
    );
    expect(order.indexOf("assistant-text-0")).toBe(0);
    expect(order.indexOf("assistant-text-23")).toBe(order.length - 3);
    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(notes).toBeVisible();
  });
}

test("a find jump releases to the earlier folded state, and the failure filter restores an open history", async ({ page }) => {
  const message = await openTranscript(page, { settings: { showInterimMessages: true } });
  const header = message.locator('button[data-trace-anchor="header"]');
  const notes = message.locator("[data-trace-interim-notes]");
  await expect(notes).toBeVisible();
  await page.getByRole("button", { name: "Find in conversation", exact: true }).click();
  const query = page.getByRole("textbox", { name: "Search all task messages" });
  await query.fill("fresh snapshot");
  await expect(page.getByRole("search").getByRole("status")).toHaveText("0 / 1");
  await query.press("Enter");
  const target = message.locator('[data-folded-trace-history] [data-trace-anchor="assistant-text-0"]');
  await expect(target).toBeFocused();
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect(notes).toHaveCount(0);
  // Keep the jump visible for reading, then release it when Find closes.
  await page.waitForTimeout(300);
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await query.press("Escape");
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(notes).toBeVisible();
  await expect(message.locator("[data-tool-use-id]")).toHaveCount(0);

  // A history opened explicitly survives both a new query and closing Find.
  await header.click();
  await page.getByRole("button", { name: "Find in conversation", exact: true }).click();
  await query.fill("fresh snapshot");
  await expect(page.getByRole("search").getByRole("status")).toHaveText(/\/ 1$/);
  await query.press("Enter");
  await expect(target).toBeFocused();
  await query.fill("");
  await query.press("Escape");
  await expect(header).toHaveAttribute("aria-expanded", "true");

  // The failure filter borrows the view and gives it back.
  await expect(message.locator("[data-tool-use-id]")).toHaveCount(24);
  const failures = message.getByRole("button", { name: "1 failed call" });
  await failures.click();
  await expect(failures).toHaveAttribute("aria-pressed", "true");
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(message.locator("[data-tool-use-id]")).toHaveCount(1);
  await failures.click();
  await expect(failures).toHaveAttribute("aria-pressed", "false");
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect(message.locator("[data-tool-use-id]")).toHaveCount(24);
  await expect(notes).toHaveCount(0);
});

test("with streaming UI off a running turn is not finished, and history the reader opened stays open", async ({ page }) => {
  const message = await openTranscript(page, {
    settings: { showInterimMessages: true, chatStreamingEnabled: false },
    running: true,
  });
  const header = message.locator('button[data-trace-anchor="header"]');
  const notes = message.locator("[data-trace-interim-notes]");
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(notes).toHaveCount(0);
  const complete = () => page.evaluate((messageId) => {
    const store = window.__contentSearchFixtureStore;
    const { activeTaskId, messagesByTask } = store.getState();
    store.setState({
      messagesByTask: {
        ...messagesByTask,
        [activeTaskId]: messagesByTask[activeTaskId].map((message) => message.id === messageId
          ? { ...message, isStreaming: false, completedAt: "2026-11-22T10:01:30Z" }
          : message),
      },
    });
  }, messageId);
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await complete();
  // Finishing does not fold what the reader opened, and the notes do not repeat it.
  await expect(message.locator('[data-tool-use-id="failed"] [data-tool-run-status="failed"]')).toHaveCount(1);
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect(notes).toHaveCount(0);
  await header.click();
  await expect(notes).toBeVisible();
  await expect(message.getByText(interim, { exact: true })).toHaveCount(1);
});

async function renderedTextContrast(text: Locator) {
  const { foreground, background } = await text.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const layers: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
    }
    const paint = (colors: string[]) => {
      context.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      }
      const pixel = context.getImageData(0, 0, 1, 1).data;
      return { r: pixel[0]! / 255, g: pixel[1]! / 255, b: pixel[2]! / 255, alpha: pixel[3]! / 255 };
    };
    return { foreground: paint([getComputedStyle(element).color]), background: paint(layers) };
  });
  expect(background.alpha).toBe(1);
  return contrastRatio(srgbToOklab(foreground), srgbToOklab(background));
}

async function expectForegroundShimmer(page: Page, header: Locator, action: Locator) {
  const { foreground, backdrop } = await header.evaluate((element) => {
    const theme = getComputedStyle(element);
    return {
      foreground: theme.getPropertyValue("--foreground").trim(),
      backdrop: theme.getPropertyValue("--background").trim(),
    };
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(action).not.toHaveCSS("animation-name", "none");
  const gradient = await action.evaluate((element) => getComputedStyle(element).backgroundImage);
  expect(gradient).toContain(`${foreground} 38%`);
  expect(gradient).toContain(`${foreground} 62%`);
  const highlight = gradient.match(/38%, (.+) 50%,/)?.[1];
  expect(highlight).toBeDefined();
  const background = parseCssColor(backdrop)!;
  expect(contrastRatio(parseCssColor(highlight!)!, background))
    .toBeGreaterThan(contrastRatio(parseCssColor(foreground)!, background));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(action).toHaveCSS("background-image", "none");
  await expect(action).toHaveCSS("color", foreground);
  await expect(action).toHaveCSS("-webkit-text-fill-color", foreground);
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

test("the preview switches between English and Korean with both live labels visible", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto("/?stavePreview=trace-folding&locale=en&theme=dark");
  const running = page.locator('[aria-labelledby="running"] [data-trace-anchor="header"]');
  const thinking = page.locator('[aria-labelledby="thinking"] [data-trace-anchor="header"]');

  for (const { lang, commandLabel, reasoningLabel, nextLanguage } of [
    { lang: "en-US", commandLabel: "Running", reasoningLabel: "Thinking", nextLanguage: "한국어" },
    { lang: "ko-KR", commandLabel: "실행 중", reasoningLabel: "추론 중", nextLanguage: "English" },
  ]) {
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    for (const [header, text] of [[running, commandLabel], [thinking, reasoningLabel]] as const) {
      const action = header.getByText(text, { exact: true });
      await expectForegroundShimmer(page, header, action);
      const start = await action.evaluate((element) => getComputedStyle(element).backgroundPosition);
      await expect.poll(() => action.evaluate((element) => getComputedStyle(element).backgroundPosition))
        .not.toBe(start);
    }
    await expect(running.getByText("bun run test:ui-layout", { exact: true })).toHaveCSS("animation-name", "none");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
    await page.getByRole("button", { name: nextLanguage, exact: true }).click();
  }

  await expect(page).toHaveURL(/locale=en/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
});

for (const { locale, theme, density, width } of [
  { locale: "en", theme: "light", density: "regular", width: 1200 },
  { locale: "en", theme: "dark", density: "compact", width: 400 },
  { locale: "ko", theme: "dark", density: "regular", width: 1200 },
  { locale: "ko", theme: "light", density: "compact", width: 400 },
]) {
  test(`trace header alignment at ${width}px in ${locale}/${theme}/${density}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/?stavePreview=trace-folding&locale=${locale}&theme=${theme}&density=${density}`);
    await page.evaluate(() => document.fonts.ready);
    const running = page.locator("#running").locator("..");
    const header = running.locator('button[data-trace-anchor="header"]');
    await expect(header).toHaveAttribute("aria-expanded", "false");
    const command = "bun run test:ui-layout";
    const action = locale === "ko" ? "실행 중" : "Running";
    await expect(header).toHaveAccessibleName(locale === "ko" ? `${command} ${action}` : `${action} ${command}`);
    await expectForegroundShimmer(page, header, header.getByText(action, { exact: true }));
    const detail = header.getByText(command, { exact: true });
    await expect(detail).toHaveCSS("animation-name", "none");
    expect(await renderedTextContrast(detail)).toBeGreaterThanOrEqual(MUTED_TEXT_FLOOR);
    await header.hover();
    expect(await renderedTextContrast(detail)).toBeGreaterThanOrEqual(MUTED_TEXT_FLOOR);
    await page.mouse.move(0, 0);
    const mark = header.locator('[data-stage="command"]');
    await expect(mark.locator(":scope > path")).toHaveCount(2);
    // The glyph scales back into place after the hover disclosure ends.
    await expect.poll(() => mark.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return {
        width: box.width,
        height: box.height,
        contained: Array.from(element.children).every((cell) => {
          const tile = cell.getBoundingClientRect();
          return tile.top >= box.top && tile.right <= box.right &&
            tile.bottom <= box.bottom && tile.left >= box.left;
        }),
      };
    })).toEqual({ width: 16, height: 16, contained: true });
    const finished = page.locator("#finished-with-failure").locator("..").locator('button[data-trace-anchor="header"]');
    await expect(finished).toHaveAttribute("aria-expanded", "false");
    await expect(finished.locator(".lucide-brain")).toHaveCount(1);
    const failedCalls = finished.locator("..").locator("[data-failed-tools]");
    await expect(failedCalls).toBeVisible();
    const headerBox = (await finished.boundingBox())!;
    const filterBox = (await failedCalls.boundingBox())!;
    expect(filterBox.x).toBeGreaterThanOrEqual(headerBox.x + headerBox.width - 0.5);
    expect(filterBox.x + filterBox.width).toBeLessThanOrEqual(width);
    expect(Math.abs(headerBox.y + headerBox.height / 2 - filterBox.y - filterBox.height / 2)).toBeLessThanOrEqual(0.5);
    for (const node of [header, finished]) {
      const geometry = await node.evaluate((element) => {
        const boxes = Array.from(element.children, (child) => child.getBoundingClientRect());
        const centers = boxes.map((box) => box.y + box.height / 2);
        return {
          drift: Math.max(...centers) - Math.min(...centers),
          contained: boxes.at(-1)!.right <= element.getBoundingClientRect().right + 0.5,
        };
      });
      expect(geometry.drift).toBeLessThanOrEqual(1);
      expect(geometry.contained).toBe(true);
    }
    // While it runs, only the latest interim message shows below the header.
    await expect(running.locator('[data-tool-use-id="read-0"]')).toHaveCount(0);
    await header.focus();
    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(running.locator('[data-tool-use-id="read-0"]')).toBeVisible();
    // Short finished traces fold as well.
    const short = page.locator("#short").locator("..");
    await expect(short.locator('button[data-trace-anchor="header"]')).toHaveAttribute("aria-expanded", "false");
    await expect(short.locator("[data-tool-use-id]")).toHaveCount(0);
  });
}

test("thinking and the between-step fallback shimmer in the foreground color", async ({ page }) => {
  const message = await openTranscript(page, { running: true });
  const header = message.locator('[data-trace-anchor="header"]');
  const thinking = header.locator("[data-trace-streaming-label]").getByText("Thinking", { exact: true });
  for (const parts of [[{ type: "thinking", text: "Checking the result.", isStreaming: true }], []] satisfies MessagePart[][]) {
    await page.evaluate(({ id, parts }) => {
      const store = window.__contentSearchFixtureStore;
      const { activeTaskId, messagesByTask } = store.getState();
      store.setState({ messagesByTask: {
        ...messagesByTask,
        [activeTaskId]: messagesByTask[activeTaskId].map((message) => message.id === id
          ? { ...message, content: "", parts }
          : message),
      } });
    }, { id: messageId, parts });
    await expectForegroundShimmer(page, header, thinking);
  }
});


for (const { kind, toolName, input, label } of [
  {
    kind: "subagent",
    toolName: "Task",
    input: { description: "Check narrow layouts", subagent_type: "Explore" },
    label: "Check narrow layouts",
  },
  {
    kind: "todo",
    toolName: "TodoWrite",
    input: { todos: [{ content: "Check narrow layouts", status: "in_progress" }] },
    label: "Plan",
  },
]) {
  test(`a live ${kind} signals progress without animating its title`, async ({ page }) => {
    const message = await openTranscript(page, {
      running: true,
      activeTool: { type: "tool_use", toolName, toolUseId: kind, input: JSON.stringify(input), state: "input-available" },
    });
    const header = message.locator('[data-trace-anchor="header"]');
    const activityLabel = header.locator("[data-trace-streaming-label]");
    const icon = header.locator(`[data-stage="${kind}"]`);
    await expect(activityLabel).toHaveText(label);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(icon).not.toHaveCSS("animation-name", "none");
    expect(await activityLabel.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(icon).toHaveCSS("animation-name", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate((id) => {
      const store = window.__contentSearchFixtureStore;
      const { activeTaskId, messagesByTask } = store.getState();
      store.setState({ messagesByTask: {
        ...messagesByTask,
        [activeTaskId]: messagesByTask[activeTaskId].map((message) => message.id === id
          ? { ...message, isStreaming: false, completedAt: "2026-11-22T10:01:30Z" }
          : message),
      } });
    }, messageId);
    await expect(icon).toHaveCount(0);
    await expect(header.locator(".lucide-brain")).toBeVisible();
  });
}

test("the live command cursor repeats and holds still under reduced motion", async ({ page }) => {
  await page.goto("/?stavePreview=trace-folding");
  const mark = page.locator("#running").locator("..").locator(
    '[data-trace-anchor="header"] [data-stage="command"]',
  );
  await expect(mark.locator(":scope > path")).toHaveCount(2);
  const frames = await mark.evaluate(async (element) => {
    const animations = element.getAnimations({ subtree: true });
    for (const animation of animations) animation.pause();
    await Promise.all(animations.map((animation) => animation.ready));
    return [0, 120, 2000, 2120].map((time) => {
      for (const animation of animations) animation.currentTime = time;
      return Array.from(element.querySelectorAll(":scope > path"), (cell) =>
        Number(getComputedStyle(cell).opacity),
      );
    });
  });
  expect(frames[0]).not.toEqual(frames[1]);
  expect(frames.slice(0, 2)).toEqual(frames.slice(2));

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => mark.evaluate((element) =>
    element.getAnimations({ subtree: true }).length,
  )).toBe(0);
  await expect(mark.locator(":scope > path")).toHaveCount(2);
});

for (const [lang, theme, width] of [["ko", "dark", 320], ["en", "light", 800]] as const) {
  test(`consecutive approval boundaries and draft actions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1050 });
    await page.goto(`/tests/e2e/fixtures/conversation-time.html?lang=${lang}&theme=${theme}`);
    await page.evaluate(() => {
      const store = window.__contentSearchFixtureStore;
      const messages = store.getState().messagesByTask["conversation-time"];
      const reply = messages[1];
      const parts = ["git status", "git diff", "git push"].map((input, index) => ({
        type: "approval" as const, toolName: "Bash", description: "Review command", input, requestId: String(index),
        state: index === 2 ? "output-denied" as const : "approval-responded" as const,
        resolution: { decision: index === 2 ? "denied" as const : "allowed" as const, source: "user" as const,
          scope: "once" as const, decidedAt: "2026-01-02T00:00:02.000Z" },
      }));
      store.setState({ messagesByTask: { "conversation-time": [messages[0], {
        ...reply, parts: [...parts, { type: "text", text: reply.content }],
      }] }, messageCountByTask: { "conversation-time": 2 } });
    });
    const row = page.locator('[data-message-id="assistant-first"]');
    const history = row.locator("[data-folded-trace-history]");
    await expect(history).toHaveCount(1);
    if (await history.isHidden()) await row.locator(`[aria-controls="${await history.getAttribute("id")}"]`).click();
    const cards = row.locator("[data-approval-request-id]");
    await expect(cards).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);
    const gaps = await cards.evaluateAll(nodes => nodes.slice(1).map((node, i) => {
      const previous = nodes[i]!;
      const css = getComputedStyle(node);
      const padding = parseFloat(css.getPropertyValue("--aui-space-8")) * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const gap = node.firstElementChild!.getBoundingClientRect().top - previous.lastElementChild!.getBoundingClientRect().bottom;
      return { gap, expected: 2 * padding + parseFloat(css.borderTopWidth), overflow: node.scrollWidth - node.clientWidth };
    }));
    for (const { gap, expected, overflow } of gaps) {
      expect(Math.abs(gap - expected)).toBeLessThan(1);
      expect(overflow).toBeLessThanOrEqual(1);
    }
    await expect(cards.first().locator('[data-aui-slot="audit"]')).toHaveCount(1);
    await row.hover();
    const draft = row.locator('[data-conversation-turn-action="tars-follow-up"]');
    await expect(draft).toHaveText(lang === "ko" ? "Tars 초안 작성" : "Draft in Tars");
    const fork = row.locator('[data-conversation-turn-action="fork"]');
    const more = row.getByRole("button", { name: lang === "ko" ? "대화 기록 동작 더보기" : "More conversation actions" });
    if (width === 320) {
      await expect(fork).toBeHidden();
      await expect(more).toBeVisible();
      expect(Math.abs((await more.boundingBox())!.y - (await draft.boundingBox())!.y)).toBeLessThan(1);
      await more.click();
      await expect(page.getByRole("menuitem")).toHaveCount(2);
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();
    } else {
      await expect(fork).toBeVisible();
      await expect(more).toBeHidden();
    }
  });
}
