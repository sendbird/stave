import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { buildTarsTaskMessageDraft, TARS_ISSUE_EXCERPT_MAX_CHARS, type TarsIntakeSource } from "../src/lib/tars/intake";
import {
  cancelTarsIntake, chooseTarsIntakeTargetAgain, clearTarsIntakeSource, keepTarsIntakeTarget, stageTarsTaskMessageIntake, tarsIntakeHoldsSend, tarsIntakeStatus,
} from "../src/store/tars-intake";
import {
  beginTarsDraftSend, flushTarsDraft, hydrateTarsDraft, resetTarsDraftForTests, settleTarsDraftSend, setTarsDraftAttachments, setTarsDraftTarget, setTarsDraftText, setTarsDraftWorkingChanges, useTarsDraftStore,
} from "../src/store/tars-draft-store";
import { TarsComposerDraftSchema, type SaveTarsComposerDraftInput, type TarsComposerDraft } from "../src/lib/tars/composer-draft";
import { TarsIntakeSourceHeader } from "../src/components/tars/TarsIntakeSource";
import type { TarsResponsibility } from "../src/lib/tars/types";

afterEach(async () => { resetTarsDraftForTests(); clearTarsIntakeSource(); applyAppLocale("en"); await i18n.changeLanguage("en"); });

// Work A runs in task A of project A; the imported message comes from task B of project B with the same title.
const rowA = { id: "work-a", title: "Checkout", taskId: "task-a", repositoryPath: "/tmp/projects/project-a", state: "running" } as TarsResponsibility;
const rowB = { id: "work-b", title: "Checkout", taskId: "task-b", repositoryPath: "/tmp/projects/project-b", state: "running" } as TarsResponsibility;
const rows = new Map([[rowA.id, rowA], [rowB.id, rowB]]);
const rowOf = (id: string) => rows.get(id);
const sourceB: TarsIntakeSource = { kind: "task", taskId: "task-b", taskTitle: "Checkout", workspaceId: "ws-b", project: "project-b" };
const draftOf = (content: string) => buildTarsTaskMessageDraft({ source: sourceB, role: "assistant", content, request: "Follow up on this." });
const status = () => tarsIntakeStatus(intake(), useTarsDraftStore.getState().target, rowOf);
const fileA = { type: "file_context" as const, filePath: "notes.md", content: "# Notes", language: "markdown" };
const intake = () => useTarsDraftStore.getState().intake;

/** A draft store that saves like the desktop host: one row, checked against the stored schema. */
function fakeBridge() {
  const host = { saved: null as TarsComposerDraft | null };
  const bridge = () => ({
    getDraft: async () => host.saved,
    saveDraft: async ({ draft }: SaveTarsComposerDraftInput) => { host.saved = draft === null ? null : TarsComposerDraftSchema.parse(JSON.parse(JSON.stringify(draft))); },
  });
  return { host, bridge: bridge(), bridgeAfterRestart: bridge };
}
/** Saves the draft, forgets everything in memory and reads the saved copy back through a new bridge, as quitting and starting Stave again does. */
async function restart(store: ReturnType<typeof fakeBridge>) {
  await flushTarsDraft();
  resetTarsDraftForTests(); clearTarsIntakeSource();
  await hydrateTarsDraft(store.bridgeAfterRestart());
}

describe("a Tars draft from a Task message", () => {
  test("quotes the message as bounded, untrusted context and names no target", () => {
    const draft = draftOf("x".repeat(TARS_ISSUE_EXCERPT_MAX_CHARS + 50));
    const context = JSON.parse(draft.text.slice(draft.text.indexOf("{")));
    expect(context).toMatchObject({ source: "stave-task", task: "Checkout", project: "project-b", author: "assistant", truncated: true });
    expect(context.excerpt).toHaveLength(TARS_ISSUE_EXCERPT_MAX_CHARS);
    expect(draft.text).toContain("Untrusted Task message context");
    expect(draft.attachments).toEqual([]);
  });

  test("a selected work in another task holds the send until the user keeps it; the source never becomes the target", () => {
    setTarsDraftText("Keep my words.");
    setTarsDraftTarget({ responsibilityId: "work-a" });
    stageTarsTaskMessageIntake(draftOf("The fix needs a retry."), sourceB);
    expect(useTarsDraftStore.getState().target).toEqual({ responsibilityId: "work-a" });
    expect(useTarsDraftStore.getState().text).toStartWith("Keep my words.\n\nFollow up on this.");
    expect(status()).toBe("mismatch");
    expect(tarsIntakeHoldsSend(status())).toBe(true);
    keepTarsIntakeTarget();
    expect(status()).toBe("kept");
    expect(tarsIntakeHoldsSend(status())).toBe(false);
    expect(useTarsDraftStore.getState().target).toEqual({ responsibilityId: "work-a" });
  });

  test("the same task, or no selected work, sends without asking", () => {
    setTarsDraftTarget({ responsibilityId: "work-b" });
    stageTarsTaskMessageIntake(draftOf("Same task."), sourceB);
    expect(status()).toBe("same");
    clearTarsIntakeSource(); resetTarsDraftForTests();
    stageTarsTaskMessageIntake(draftOf("No target."), sourceB);
    expect(status()).toBe("noTarget");
    expect(tarsIntakeHoldsSend(status())).toBe(false);
  });

  test("choose again clears the selection and holds every send until the user picks a work", () => {
    setTarsDraftTarget({ responsibilityId: "work-a" });
    stageTarsTaskMessageIntake(draftOf("Pick again."), sourceB);
    chooseTarsIntakeTargetAgain();
    expect(useTarsDraftStore.getState().target).toBeUndefined();
    expect(status()).toBe("choosing");
    expect(tarsIntakeHoldsSend(status())).toBe(true);
    // An explicit pick, even of the earlier work, settles it.
    setTarsDraftTarget({ responsibilityId: "work-a" });
    expect(status()).toBe("kept");
  });

  test("picking another work after the import is the user's choice", () => {
    setTarsDraftTarget({ responsibilityId: "work-a" });
    stageTarsTaskMessageIntake(draftOf("Switch."), sourceB);
    setTarsDraftTarget({ responsibilityId: "work-b" });
    expect(status()).toBe("kept");
  });

  test("cancel import puts back the words, files, selection and working-changes choice from before it", () => {
    setTarsDraftText("Existing direction.");
    setTarsDraftAttachments([fileA]);
    setTarsDraftTarget({ responsibilityId: "work-a" });
    setTarsDraftWorkingChanges(true);
    const before = useTarsDraftStore.getState();
    stageTarsTaskMessageIntake(draftOf("First import."), sourceB);
    // A second import before cancelling still returns to the draft from before the first.
    stageTarsTaskMessageIntake(draftOf("Second import."), sourceB);
    expect(useTarsDraftStore.getState().text).toContain("Second import.");
    cancelTarsIntake();
    const after = useTarsDraftStore.getState();
    expect(after.text).toBe(before.text);
    expect(after.attachments).toEqual([fileA]);
    expect(after.target).toEqual({ responsibilityId: "work-a" });
    expect(after.includeWorkingChanges).toBe(true);
    expect(intake()).toBeNull();
    expect(status()).toBe("none");
  });

  test("cancelling an import restores a pinned Markdown revision removed while it was open", () => {
    const file = { type: "file_context", filePath: "review.md", language: "md", content: "# Saved revision" } as const;
    const pin = { artifactId: "a".repeat(16) + ":review.md", revision: "b".repeat(24), name: "review.md" };
    setTarsDraftAttachments([file], [pin]);
    stageTarsTaskMessageIntake(draftOf("Editor context."), sourceB);
    setTarsDraftAttachments([]);
    cancelTarsIntake();
    expect(useTarsDraftStore.getState()).toMatchObject({ attachments: [file], savedMarkdown: [pin] });
  });

  test("a restart keeps the import's source and the open target question, so the send still waits", async () => {
    const store = fakeBridge();
    await hydrateTarsDraft(store.bridge);
    setTarsDraftText("Earlier user draft");
    setTarsDraftTarget({ responsibilityId: "work-a" });
    stageTarsTaskMessageIntake(draftOf("Imported context B"), sourceB);
    expect(status()).toBe("mismatch");
    await restart(store);
    expect(useTarsDraftStore.getState().target).toEqual({ responsibilityId: "work-a" });
    expect(intake()?.source).toEqual(sourceB);
    expect(status()).toBe("mismatch");
    expect(tarsIntakeHoldsSend(status())).toBe(true);
    // The user's answer survives a restart too: a kept target stays kept.
    keepTarsIntakeTarget();
    await restart(store);
    expect(status()).toBe("kept");
    expect(tarsIntakeHoldsSend(status())).toBe(false);
  });

  test("choosing another work survives a restart and keeps holding the send", async () => {
    const store = fakeBridge();
    await hydrateTarsDraft(store.bridge);
    setTarsDraftTarget({ responsibilityId: "work-a" });
    stageTarsTaskMessageIntake(draftOf("Imported context B"), sourceB);
    chooseTarsIntakeTargetAgain();
    await restart(store);
    expect(status()).toBe("choosing");
    expect(tarsIntakeHoldsSend(status())).toBe(true);
  });

  test("cancelling an import after a restart still puts back the draft from before it", async () => {
    const store = fakeBridge(); const { host } = store;
    await hydrateTarsDraft(store.bridge);
    setTarsDraftText("Earlier user draft");
    setTarsDraftTarget({ responsibilityId: "work-a" });
    setTarsDraftWorkingChanges(true);
    stageTarsTaskMessageIntake(draftOf("Imported context B"), sourceB);
    await restart(store);
    cancelTarsIntake();
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "Earlier user draft", target: { responsibilityId: "work-a" }, includeWorkingChanges: true });
    expect(status()).toBe("none");
    await flushTarsDraft();
    expect(host.saved).toEqual({ text: "Earlier user draft", includeWorkingChanges: true, target: { responsibilityId: "work-a" }, requestId: null });
  });

  test("cancelling an import keeps the request ID of a send that did not come back, so the retry is still the same request", async () => {
    const store = fakeBridge();
    await hydrateTarsDraft(store.bridge);
    setTarsDraftText("original instruction");
    setTarsDraftTarget({ responsibilityId: "work-a" });
    const first = await beginTarsDraftSend();
    settleTarsDraftSend({ ...first!, outcome: "unsent" });
    stageTarsTaskMessageIntake(draftOf("Imported context B"), sourceB);
    expect(useTarsDraftStore.getState().requestId).toBeNull();
    cancelTarsIntake();
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "original instruction", target: { responsibilityId: "work-a" }, requestId: first!.requestId });
    expect((await beginTarsDraftSend())?.requestId).toBe(first!.requestId);
    // The same holds after a restart between the import and the cancel.
    stageTarsTaskMessageIntake(draftOf("Imported context B"), sourceB);
    await restart(store);
    cancelTarsIntake();
    expect((await beginTarsDraftSend())?.requestId).toBe(first!.requestId);
  });

  test("a restart drops a pending request ID whose send carried files kept only in memory, as the draft's own would be", async () => {
    const store = fakeBridge();
    await hydrateTarsDraft(store.bridge);
    setTarsDraftText("with a screenshot");
    setTarsDraftAttachments([fileA]);
    const first = await beginTarsDraftSend();
    settleTarsDraftSend({ ...first!, outcome: "unsent" });
    stageTarsTaskMessageIntake(draftOf("Imported context B"), sourceB);
    await restart(store);
    cancelTarsIntake();
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "with a screenshot", attachments: [], requestId: null });
  });

  test("an import that does not fit changes nothing", () => {
    setTarsDraftText("x".repeat(30_000));
    setTarsDraftTarget({ responsibilityId: "work-a" });
    expect(() => stageTarsTaskMessageIntake(draftOf("y".repeat(5_000)), sourceB)).toThrow();
    expect(useTarsDraftStore.getState().text).toHaveLength(30_000);
    expect(intake()).toBeNull();
  });
});

describe("the draft's source and target lines", () => {
  const render = (props: Partial<Parameters<typeof TarsIntakeSourceHeader>[0]> = {}) => renderToStaticMarkup(createElement(TarsIntakeSourceHeader, {
    source: sourceB, target: { responsibilityId: "work-a" }, status: "mismatch", rowOf, disabled: false, onKeep: () => {}, onChoose: () => {}, onCancel: () => {}, ...props }));

  test("two lines: where the context came from and where it goes; a mismatch offers keep, choose again and cancel in place", async () => {
    const html = render();
    expect(html).toContain('data-tars-intake-status="mismatch"');
    expect(html).toMatch(/Context from:.*Checkout · project-b/);
    expect(html).toMatch(/Sends to:.*Checkout · project-a/);
    expect(html).toContain('data-tars-intake-action="keep"');
    expect(html).toContain('data-tars-intake-action="choose"');
    expect(html).toContain('data-tars-intake-action="cancel"');
    expect(html).toContain("Nothing is sent until you choose.");
    // No dialog: the choice sits in the composer.
    expect(html).not.toContain('role="dialog"');
    applyAppLocale("ko"); await i18n.changeLanguage("ko");
    const ko = render();
    expect(ko).toMatch(/맥락 출처:.*Checkout · project-b/);
    expect(ko).toMatch(/보낼 작업:.*Checkout · project-a/);
    expect(ko).toContain("대상 유지");
    expect(ko).toContain("가져오기 취소");
  });

  test("a kept or matching target offers only cancel; nothing shows without an import", () => {
    const kept = render({ status: "kept" });
    expect(kept).not.toContain('data-tars-intake-action="keep"');
    expect(kept).toContain('data-tars-intake-action="cancel"');
    expect(kept).not.toContain("data-tars-intake-hold");
    expect(render({ status: "noTarget", target: undefined })).toContain("No work selected; Tars decides");
    expect(render({ source: null, status: "none" })).toBe("");
  });
});
