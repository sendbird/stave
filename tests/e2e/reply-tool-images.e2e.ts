import { expect, test } from "@playwright/test";

/**
 * Screenshots the assistant took are attached under its reply as small,
 * numbered thumbnails, and one click opens a screenshot in a lightbox that fits
 * the whole image to the viewport. The Preview's completed turn carries two Lens
 * screenshot results (1280×800 and 900×1400).
 */
test("reply screenshots show as numbered thumbnails that open fitted in a lightbox", async ({ page }) => {
  await page.goto("/?stavePreview=agent-messages");
  await page.getByRole("button", { name: "Streaming" }).click();

  const strip = page.getByTestId("reply-tool-images");
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute("aria-label", "2 images attached to this reply");
  await expect(strip.locator("figcaption")).toHaveText(["Image 1", "Image 2"]);

  /* The strip follows the reply text it belongs to. */
  const reply = page.getByText("Capped the streaming trace at", { exact: false }).last();
  const [replyBox, stripBox] = await Promise.all([reply.boundingBox(), strip.boundingBox()]);
  expect(stripBox!.y).toBeGreaterThan(replyBox!.y + replyBox!.height - 1);

  /* Thumbnails stay small. */
  for (const thumb of await strip.locator("img").all()) {
    const box = await thumb.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(112.5);
    expect(box!.height).toBeLessThanOrEqual(72.5);
  }

  await strip.getByRole("button", { name: "Open Image 2" }).click();
  const dialog = page.getByRole("dialog", { name: "Image 2" });
  await expect(dialog).toBeVisible();
  /* The whole image fits the viewport instead of overflowing at original size. */
  const full = page.getByTestId("image-lightbox").locator("img");
  const viewport = page.viewportSize()!;
  await expect
    .poll(async () => (await full.boundingBox())?.height ?? Infinity)
    .toBeLessThanOrEqual(viewport.height);
  const box = (await full.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.width / box.height).toBeCloseTo(900 / 1400, 1);
  await expect(dialog).toContainText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  const first = page.getByRole("dialog", { name: "Image 1" });
  await expect(first).toBeVisible();
  await expect(full).toHaveAttribute("src", (await strip.locator("img").first().getAttribute("src"))!);
  await page.keyboard.press("End");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(strip.getByRole("button", { name: "Open Image 2" })).toBeFocused();
});

test("the task gallery includes user uploads and reply images once in transcript order", async ({ page }) => {
  await page.goto("/tests/e2e/fixtures/conversation-time.html");
  await expect(page.locator("[data-message-id=user-first]")).toBeVisible();
  const urls = await page.evaluate(async () => {
    const { useAppStore } = await import("/src/store/app.store.ts");
    const state = useAppStore.getState();
    const messages = state.messagesByTask["conversation-time"];
    const urls = [1, 2, 3].map(width => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = 1;
      return canvas.toDataURL();
    });
    const parts = [
      [{ type: "image_context", label: "before.png", mimeType: "image/png", dataUrl: urls[0] }],
      [{ type: "tool_use", toolName: "Screenshot", toolUseId: "step", input: "{}", state: "output-available",
        output: JSON.stringify({ content: [{ type: "image", data: urls[1]!.split(",")[1], mimeType: "image/png" }] }) }],
      [{ type: "image_context", label: "before.png", mimeType: "image/png", dataUrl: urls[2] }],
    ];
    useAppStore.setState({ messagesByTask: { "conversation-time": messages.map((m: any, index: number) => ({
      ...m, parts: [...(parts[index] ?? []), { type: "text", text: m.content }],
    })) } });
    return urls;
  });
  const origin = page.getByTestId("reply-tool-images").getByRole("button").first();
  await origin.click();
  const viewer = page.getByTestId("image-lightbox");
  await expect(viewer).toContainText("2 / 3");
  await expect(viewer.locator("img")).toHaveAttribute("src", urls[1]!);
  await viewer.getByRole("button", { name: "Next media" }).click();
  await expect(viewer.locator("img")).toHaveAttribute("src", urls[2]!);
  await page.keyboard.press("Home");
  await expect(viewer.locator("img")).toHaveAttribute("src", urls[0]!);
  await page.keyboard.press("Escape");
  await expect(origin).toBeFocused();
  await page.getByRole("button", { name: "Open before.png full size" }).last().click();
  await expect(viewer).toContainText("3 / 3");
});
