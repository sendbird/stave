import { expect, test, type Page } from "@playwright/test";

type Drafts = Record<string, { kinds: string[]; images: string[] }>;
type Api = { add: () => void; remove: () => void; clear: () => void; releaseShot: () => void; drafts: () => Drafts };

/**
 * Mounts the real annotation hook against the app store, with a guest event
 * stream the test drives and a screenshot the test releases late. Switching
 * tasks changes the store's active task, which is what the hook reads when a
 * comment is added.
 */
async function mountLensHarness(page: Page) {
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
    useAppStore.setState({ activeWorkspaceId: "ws-a", activeTaskId: "task-a", openTaskTabIds: ["task-a", "task-b"] });
    Object.assign(window, { switchTask: (taskId: string) => useAppStore.setState({ activeTaskId: taskId }) });
    function Harness() {
      useLensAnnotationSync({ workspaceId: "ws-a", lensSessionId: "lens-a", hasLensApi: true, sourceMappingConfig: { heuristic: true, reactDebugSource: false } });
      return null;
    }
    createRoot(host).render(React.createElement(Harness));
    const event = { workspaceId: "ws-a", lensSessionId: "lens-a", documentId: "document-a" };
    Object.assign(window, { lensSwitch: {
      add: () => emit?.({ ...event, type: "add", annotation }),
      remove: () => emit?.({ ...event, type: "remove", annotation }),
      clear: () => emit?.({ ...event, type: "clear" }),
      releaseShot: () => releaseShot?.(),
      drafts,
    } });
  });
  await page.waitForFunction(() => Boolean((window as unknown as { lensSwitch?: unknown }).lensSwitch));
  await page.waitForTimeout(100);
  const call = <K extends keyof Api>(key: K) => page.evaluate((name) => (window as unknown as { lensSwitch: Api }).lensSwitch[name as keyof Api](), key as string) as Promise<ReturnType<Api[K]>>;
  const switchTask = async (taskId: string) => {
    await page.evaluate((id) => (window as unknown as { switchTask: (id: string) => void }).switchTask(id), taskId);
    await page.waitForTimeout(100);
  };
  return { call, switchTask };
}

const capturedInA = { "task-a": { kinds: ["image", "lens-annotations"], images: ["lens-comment-image:ws-a:lens-a:capture-a"] }, "task-b": { kinds: [], images: [] } };

/**
 * A Lens visual comment started while Task A is active and captured after the
 * user switched to Task B. The comment belongs to the task it was made in,
 * once; B's draft stays as it was.
 */
test("a Lens comment made in Task A lands in A once when the capture finishes after switching to Task B", async ({ page }) => {
  const { call, switchTask } = await mountLensHarness(page);
  await call("add");
  await expect.poll(() => call("drafts")).toMatchObject({ "task-a": { kinds: ["lens-annotations"] } });
  // The capture is still running when the user switches to Task B.
  await switchTask("task-b");
  await call("releaseShot");
  await page.waitForTimeout(200);

  // A keeps the comment and gets its capture, once; B never receives either.
  // (Before the comment was pinned to A, both drafts held the comment and neither the capture.)
  expect(await call("drafts")).toEqual(capturedInA);
  // Coming back to A changes nothing.
  await switchTask("task-a");
  expect(await call("drafts")).toEqual(capturedInA);
});

/** Deleting a comment made in A, while B is shown, takes it out of A's draft too; B stays as it was. */
test("a Lens comment made in Task A leaves A's draft when it is deleted while Task B is shown", async ({ page }) => {
  const { call, switchTask } = await mountLensHarness(page);
  await call("add");
  await call("releaseShot");
  await expect.poll(() => call("drafts")).toEqual(capturedInA);
  await switchTask("task-b");
  await call("remove");
  await page.waitForTimeout(200);
  const empty = { "task-a": { kinds: [], images: [] }, "task-b": { kinds: [], images: [] } };
  expect(await call("drafts")).toEqual(empty);
  await switchTask("task-a");
  expect(await call("drafts")).toEqual(empty);
});

/**
 * Clearing the page's pins (or leaving the page) only removes live pins. The
 * draft owns the comment it captured, so A keeps it and B stays empty.
 */
test("clearing the page's pins while Task B is shown leaves the comment in A's draft", async ({ page }) => {
  const { call, switchTask } = await mountLensHarness(page);
  await call("add");
  await call("releaseShot");
  await expect.poll(() => call("drafts")).toEqual(capturedInA);
  await switchTask("task-b");
  await call("clear");
  await page.waitForTimeout(200);
  expect(await call("drafts")).toEqual(capturedInA);
  await switchTask("task-a");
  expect(await call("drafts")).toEqual(capturedInA);
});
