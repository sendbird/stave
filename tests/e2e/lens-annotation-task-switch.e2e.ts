import { expect, test } from "@playwright/test";

type Drafts = Record<string, { kinds: string[]; images: string[] }>;

/**
 * A Lens visual comment started while Task A is active and captured after the
 * user switched to Task B: driven through the real annotation hook and app
 * store with a guest event stream and a screenshot the test releases late.
 * The comment belongs to the task it was made in, once; B's draft stays as it was.
 */
test("a Lens comment made in Task A lands in A once when the capture finishes after switching to Task B", async ({ page }) => {
  await page.goto("/?stavePreview=aui-regressions&theme=light");
  await expect(page.locator("main svg").first()).toBeVisible();
  await page.evaluate(async () => {
    const { React, createRoot } = await import("/tests/e2e/segmented-runtime.ts");
    const { useLensAnnotationSync } = await import("/src/components/panes/surfaces/lens/useLensAnnotationSync.ts");
    const { normalizeLensAnnotationPayload } = await import("/src/lib/lens/lens-annotation-schema.ts");
    const { useAppStore } = await import("/src/store/app.store.ts");
    document.getElementById("root")!.style.display = "none";
    const host = document.createElement("div");
    document.body.append(host);
    let emit: ((payload: unknown) => void) | null = null;
    let releaseShot: (() => void) | null = null;
    window.api = { lens: {
      subscribeAnnotationEvents: (listener: (payload: unknown) => void) => { emit = listener; return () => { if (emit === listener) emit = null; }; },
      screenshot: async (args: { options: { documentId: string } }) => {
        await new Promise<void>((resolve) => { releaseShot = resolve; });
        return { ok: true, dataUrl: "data:image/png;base64,AAAA", documentId: args.options.documentId };
      },
    } } as never;
    const annotation = normalizeLensAnnotationPayload(
      { id: "capture-a", kind: "element", pin: 1, rect: { x: 0, y: 0, width: 100, height: 40 }, comment: "Fix contrast", selector: "#action", createdAt: "2026-12-09T00:00:00Z" },
      { documentId: "document-a", url: "http://localhost:5173/settings", title: "Settings" },
    );
    const drafts = () => {
      const result: Record<string, { kinds: string[]; images: string[] }> = {};
      for (const taskId of ["task-a", "task-b"]) {
        const attachments = useAppStore.getState().promptDraftByTask[taskId]?.attachments ?? [];
        result[taskId] = { kinds: attachments.map((attachment) => attachment.kind).sort(), images: attachments.flatMap((attachment) => attachment.kind === "image" ? [attachment.id] : []) };
      }
      return result;
    };
    function Harness() {
      const [activeTaskId, setActiveTaskId] = React.useState("task-a");
      Object.assign(window, { switchTask: setActiveTaskId });
      useLensAnnotationSync({ workspaceId: "ws-a", lensSessionId: "lens-a", hasLensApi: true, activeTaskId, sourceMappingConfig: { heuristic: true, reactDebugSource: false } });
      return null;
    }
    createRoot(host).render(React.createElement(Harness));
    Object.assign(window, { lensSwitch: {
      add: () => emit?.({ type: "add", workspaceId: "ws-a", lensSessionId: "lens-a", documentId: "document-a", annotation }),
      releaseShot: () => releaseShot?.(),
      drafts,
    } });
  });
  type Api = { add: () => void; releaseShot: () => void; drafts: () => Drafts };
  const call = <K extends keyof Api>(key: K) => page.evaluate((name) => (window as unknown as { lensSwitch: Api }).lensSwitch[name as keyof Api](), key as string) as Promise<ReturnType<Api[K]>>;
  await page.waitForFunction(() => Boolean((window as unknown as { lensSwitch?: unknown }).lensSwitch));
  await page.waitForTimeout(100);

  await call("add");
  await expect.poll(() => call("drafts")).toMatchObject({ "task-a": { kinds: ["lens-annotations"] } });
  // The capture is still running when the user switches to Task B.
  await page.evaluate(() => (window as unknown as { switchTask: (id: string) => void }).switchTask("task-b"));
  await page.waitForTimeout(100);
  await call("releaseShot");
  await page.waitForTimeout(200);

  const once = { "task-a": { kinds: ["image", "lens-annotations"], images: ["lens-comment-image:ws-a:lens-a:capture-a"] }, "task-b": { kinds: [], images: [] } };
  // A keeps the comment and gets its capture, once; B never receives either.
  // (Before the comment was pinned to A, both drafts held the comment and neither the capture.)
  expect(await call("drafts")).toEqual(once);
  // Coming back to A changes nothing.
  await page.evaluate(() => (window as unknown as { switchTask: (id: string) => void }).switchTask("task-a"));
  await page.waitForTimeout(100);
  expect(await call("drafts")).toEqual(once);
});
