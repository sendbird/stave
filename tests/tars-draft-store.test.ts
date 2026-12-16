import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  appendTarsDraft, beginTarsDraftSend as beginOrStop, finishTarsDraftRead, flushTarsDraft, flushTarsDraftForQuit, hydrateTarsDraft, resetTarsDraftForTests,
  setTarsDraftAttachments, setTarsDraftTarget, setTarsDraftText, setTarsDraftWorkingChanges, settleTarsDraftSend, startTarsDraftRead, TARS_DRAFT_SAVE_DELAY_MS, useTarsDraftStore,
} from "../src/store/tars-draft-store";
import { flushPersistenceForQuit } from "../src/store/app-store-persistence";
import type { AttachmentContext } from "../src/lib/providers/attachment-context";
import { TarsComposerDraftSchema, TARS_DRAFT_MAX_CHARS, type SaveTarsComposerDraftInput, type TarsComposerDraft } from "../src/lib/tars/composer-draft";

/** A host that saves drafts like the desktop bridge: one row, written in call order. */
function fakeBridge(initial: TarsComposerDraft | null = null) {
  const host = { saved: initial, writes: [] as (TarsComposerDraft | null)[], failSave: false, read: null as Promise<TarsComposerDraft | null> | null };
  return {
    host,
    bridge: {
      getDraft: () => host.read ?? Promise.resolve(host.saved),
      saveDraft: async ({ draft }: SaveTarsComposerDraftInput) => {
        if (host.failSave) throw new Error("disk full");
        host.writes.push(draft);
        host.saved = draft;
      },
    },
  };
}
/** A send these tests expect to go out; one that stopped fails the test here. */
async function beginTarsDraftSend() {
  const sending = await beginOrStop();
  if (!sending) throw new Error("The send stopped before it went out.");
  return sending;
}
const draft = () => {
  const { text, includeWorkingChanges, requestId, ready } = useTarsDraftStore.getState();
  return { text, includeWorkingChanges, requestId, ready };
};

beforeEach(() => resetTarsDraftForTests());
afterEach(() => resetTarsDraftForTests());

describe("Tars composer draft", () => {
  test("a saved draft is restored on hydration, and the composer is ready only after the read", async () => {
    const { bridge, host } = fakeBridge({ text: "Saved words", includeWorkingChanges: true, requestId: null });
    let resolve!: (value: TarsComposerDraft | null) => void;
    host.read = new Promise((done) => { resolve = done; });
    const hydrating = hydrateTarsDraft(bridge);
    expect(draft().ready).toBe(false);
    resolve(host.saved);
    await hydrating;
    expect(draft()).toEqual({ text: "Saved words", includeWorkingChanges: true, requestId: null, ready: true });
  });

  test("words typed before a slow read win over the saved copy", async () => {
    const { bridge, host } = fakeBridge({ text: "Older saved words", includeWorkingChanges: false, requestId: null });
    let resolve!: (value: TarsComposerDraft | null) => void;
    host.read = new Promise((done) => { resolve = done; });
    const hydrating = hydrateTarsDraft(bridge);
    setTarsDraftText("Typed now");
    resolve(host.saved);
    await hydrating;
    expect(draft().text).toBe("Typed now");
  });

  test("an unreadable draft store still leaves a working composer, kept for this window", async () => {
    await hydrateTarsDraft({ getDraft: () => Promise.reject(new Error("locked")), saveDraft: async () => {} });
    expect(draft().ready).toBe(true);
    await hydrateTarsDraft(undefined);
    setTarsDraftText("In memory only");
    await flushTarsDraft();
    expect(draft()).toMatchObject({ text: "In memory only", ready: true });
  });

  test("typing is saved after a pause, the latest words win, and an empty draft deletes the row", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("F");
    setTarsDraftText("Fix the export");
    expect(host.writes).toEqual([]);
    await Bun.sleep(TARS_DRAFT_SAVE_DELAY_MS + 50);
    expect(host.writes).toEqual([{ text: "Fix the export", includeWorkingChanges: false, requestId: null }]);
    setTarsDraftText("");
    await flushTarsDraft();
    expect(host.saved).toBeNull();
  });

  test("appending keeps what is there, separated by a blank line", async () => {
    await hydrateTarsDraft(undefined);
    appendTarsDraft("First");
    appendTarsDraft("About src/a.ts, lines 2–3:");
    expect(draft().text).toBe("First\n\nAbout src/a.ts, lines 2–3:");
  });

  test("a successful send clears the draft that sent it", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("Ship it");
    setTarsDraftWorkingChanges(true);
    const sending = await beginTarsDraftSend();
    // The request ID is saved with the draft before the message goes out, so the host can drop this exact draft.
    expect(host.saved).toEqual({ text: "Ship it", includeWorkingChanges: true, requestId: sending.requestId });
    settleTarsDraftSend({ ...sending, outcome: "sent" });
    await flushTarsDraft();
    expect(draft()).toMatchObject({ text: "", includeWorkingChanges: false, requestId: null });
    expect(host.saved).toBeNull();
  });

  test("a send that did not go through keeps the words and its request ID, so the retry is the same request", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("Retry me");
    const first = await beginTarsDraftSend();
    settleTarsDraftSend({ ...first, outcome: "unsent" });
    expect(draft()).toMatchObject({ text: "Retry me", requestId: first.requestId });
    expect(host.saved).toEqual({ text: "Retry me", includeWorkingChanges: false, requestId: first.requestId });
    expect((await beginTarsDraftSend()).requestId).toBe(first.requestId);
  });

  test("a request ID that cannot be saved with the draft stops the send, so a restart cannot send the same words twice", async () => {
    const { bridge, host } = fakeBridge();
    const messages: string[] = [];
    // As the host: a request ID names one message, and saving it drops the draft carrying that request ID in the same write.
    const hostSend = (requestId: string) => {
      if (!messages.includes(requestId)) messages.push(requestId);
      if (host.saved?.requestId === requestId) host.saved = null;
    };
    await hydrateTarsDraft(bridge);
    setTarsDraftText("Fix the export");
    await flushTarsDraft();
    expect(host.saved).toEqual({ text: "Fix the export", includeWorkingChanges: false, requestId: null });
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    host.failSave = true;
    const stopped = await beginOrStop();
    if (stopped) {
      // What a send that went on anyway did: the host stored the message, but its response was lost.
      hostSend(stopped.requestId);
      settleTarsDraftSend({ ...stopped, outcome: "unsent" });
    }
    expect(draft().text).toBe("Fix the export");
    // Stave quits before a later save lands; after the restart the saved draft comes back and is sent unchanged.
    resetTarsDraftForTests();
    host.failSave = false;
    await hydrateTarsDraft(bridge);
    expect(draft().text).toBe("Fix the export");
    const retry = await beginTarsDraftSend();
    hostSend(retry.requestId);
    settleTarsDraftSend({ ...retry, outcome: "sent" });
    expect(messages).toHaveLength(1);
    expect(stopped).toBeNull();
    expect(host.saved).toBeNull();
    warn.mockRestore();
  });

  test("a send stopped by a failed save keeps the words; once the save works the unchanged send goes out with its request ID saved first", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    setTarsDraftText("Try again");
    host.failSave = true;
    expect(await beginOrStop()).toBeNull();
    expect(await beginOrStop()).toBeNull();
    expect(draft().text).toBe("Try again");
    host.failSave = false;
    const sending = await beginTarsDraftSend();
    expect(host.saved).toEqual({ text: "Try again", includeWorkingChanges: false, requestId: sending.requestId });
    warn.mockRestore();
  });

  test("without a draft store there is nothing to save first, so the send goes out", async () => {
    await hydrateTarsDraft(undefined);
    setTarsDraftText("For this window only");
    expect(await beginOrStop()).toMatchObject({ text: "For this window only" });
  });

  test("any edit after a failed send is a new message with a new request ID", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    setTarsDraftText("Retry me");
    const first = await beginTarsDraftSend();
    settleTarsDraftSend({ ...first, outcome: "unsent" });
    setTarsDraftText("Retry me, please");
    expect(draft().requestId).toBeNull();
    expect((await beginTarsDraftSend()).requestId).not.toBe(first.requestId);
    setTarsDraftWorkingChanges(true);
    expect(draft().requestId).toBeNull();
  });

  test("a message that exists but failed keeps the words for a new message", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("Explain the failure");
    const sending = await beginTarsDraftSend();
    // The host drops the draft when it saves the message; the renderer writes the kept words back.
    host.saved = null;
    settleTarsDraftSend({ ...sending, outcome: "failed" });
    await flushTarsDraft();
    expect(draft()).toMatchObject({ text: "Explain the failure", requestId: null });
    expect(host.saved).toEqual({ text: "Explain the failure", includeWorkingChanges: false, requestId: null });
  });

  test("words added while a send was in flight stay as a newer draft the settle does not touch", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    setTarsDraftText("Sent words");
    const sending = await beginTarsDraftSend();
    appendTarsDraft("Quoted lines");
    settleTarsDraftSend({ ...sending, outcome: "sent" });
    expect(draft()).toMatchObject({ text: "Sent words\n\nQuoted lines", requestId: null });
  });

  test("a sent draft with surrounding whitespace is cleared, though the composer sent it trimmed", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("  Padded words\n");
    const sending = await beginTarsDraftSend();
    expect(sending.text).toBe("  Padded words\n");
    settleTarsDraftSend({ ...sending, outcome: "sent" });
    await flushTarsDraft();
    expect(draft().text).toBe("");
    expect(host.saved).toBeNull();
  });

  test("a late settle from an earlier send leaves a newer send's draft, request ID and choice alone", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("First message");
    const first = await beginTarsDraftSend();
    // The view was left and reopened while the first send was in flight; the user wrote and sent another.
    setTarsDraftText("Second message");
    setTarsDraftWorkingChanges(true);
    const second = await beginTarsDraftSend();
    settleTarsDraftSend({ ...first, outcome: "sent" });
    expect(draft()).toMatchObject({ text: "Second message", includeWorkingChanges: true, requestId: second.requestId });
    settleTarsDraftSend({ ...first, outcome: "failed" });
    expect(draft().requestId).toBe(second.requestId);
    settleTarsDraftSend({ ...second, outcome: "sent" });
    await flushTarsDraft();
    expect(draft()).toMatchObject({ text: "", includeWorkingChanges: false, requestId: null });
    expect(host.saved).toBeNull();
  });

  test("a failed save stays unsaved: the next flush retries it without another edit, and the flush reports the result", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    host.failSave = true;
    setTarsDraftText("Keep me");
    expect(await flushTarsDraft()).toBe(false);
    host.failSave = false;
    expect(await flushTarsDraft()).toBe(true);
    expect(host.saved?.text).toBe("Keep me");
    // Nothing left to write: a quit flush still reports success.
    expect(await flushTarsDraft()).toBe(true);
    warn.mockRestore();
  });

  test("a failed save keeps the draft in memory, never logs its words, and the next change saves again", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    host.failSave = true;
    setTarsDraftText("Private words");
    await flushTarsDraft();
    expect(draft().text).toBe("Private words");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Private words");
    warn.mockRestore();
    host.failSave = false;
    setTarsDraftText("Private words again");
    await flushTarsDraft();
    expect(host.saved?.text).toBe("Private words again");
  });

  test("a draft that cannot be saved while quitting fails the quit flush, without its words, until a retry saves it", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("Saved before quitting");
    await flushTarsDraft();
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    host.failSave = true;
    setTarsDraftText("Typed just before quitting");
    // The renderer reports a failed save, so main keeps its Keep open / Retry saving / Quit without saving choice.
    await expect(flushTarsDraftForQuit()).rejects.toThrow("The Tars draft could not be saved.");
    await expect(flushPersistenceForQuit({ flushAppStore: () => true, flushStores: () => flushTarsDraftForQuit() })).rejects.toThrow();
    expect(host.saved?.text).toBe("Saved before quitting");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Typed just before quitting");
    warn.mockRestore();
    // Retry saving writes it, and the quit goes on.
    host.failSave = false;
    await expect(flushTarsDraftForQuit()).resolves.toBeUndefined();
    expect(host.saved?.text).toBe("Typed just before quitting");
    expect(await flushPersistenceForQuit({ flushAppStore: () => true, flushStores: () => flushTarsDraftForQuit() })).toBe(true);
  });

  test("without a draft store, quitting has nothing to save and never fails", async () => {
    await hydrateTarsDraft(undefined);
    setTarsDraftText("For this window only");
    await expect(flushTarsDraftForQuit()).resolves.toBeUndefined();
  });

  test("a draft over the stored limit stays in memory and leaves the last saved copy", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("Short");
    await flushTarsDraft();
    setTarsDraftText("x".repeat(TARS_DRAFT_MAX_CHARS + 1));
    await flushTarsDraft();
    expect(host.saved?.text).toBe("Short");
    expect(draft().text).toHaveLength(TARS_DRAFT_MAX_CHARS + 1);
  });
});

describe("Tars composer draft with attached files", () => {
  const notes: AttachmentContext = { type: "file_context", filePath: "notes.md", content: "Scope", language: "md" };
  const screen: AttachmentContext = { type: "image_context", label: "screen.png", mimeType: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" };

  test("changing only the files after a send that did not come back makes a new request, and the send carries the current files", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    setTarsDraftText("Read these");
    setTarsDraftAttachments([notes, screen]);
    const first = await beginTarsDraftSend();
    expect(first.attachments).toEqual([notes, screen]);
    settleTarsDraftSend({ ...first, outcome: "unsent" });
    // Removing one file is an edit: the host names a request ID's exact message, so reusing it would be refused.
    setTarsDraftAttachments([notes]);
    expect(useTarsDraftStore.getState().requestId).toBeNull();
    const second = await beginTarsDraftSend();
    expect(second.requestId).not.toBe(first.requestId);
    expect(second.attachments).toEqual([notes]);
    settleTarsDraftSend({ ...second, outcome: "unsent" });
    // Adding a file is an edit too; so is removing the last one.
    setTarsDraftAttachments([notes, screen]);
    const third = await beginTarsDraftSend();
    expect(third.requestId).not.toBe(second.requestId);
    settleTarsDraftSend({ ...third, outcome: "unsent" });
    setTarsDraftAttachments([]);
    expect((await beginTarsDraftSend()).requestId).not.toBe(third.requestId);
  });

  test("an unchanged retry with the same files reuses the request ID and carries the same files", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    setTarsDraftText("Retry with files");
    setTarsDraftAttachments([notes]);
    const first = await beginTarsDraftSend();
    settleTarsDraftSend({ ...first, outcome: "unsent" });
    // Setting the same list again, or an empty list on an empty draft, is not an edit.
    setTarsDraftAttachments(useTarsDraftStore.getState().attachments);
    const retry = await beginTarsDraftSend();
    expect(retry.requestId).toBe(first.requestId);
    expect(retry.attachments).toBe(first.attachments);
  });

  test("files stay in memory and out of the saved copy, which marks a request that carried them", async () => {
    const { bridge, host } = fakeBridge();
    await hydrateTarsDraft(bridge);
    setTarsDraftText("With a file");
    setTarsDraftAttachments([notes]);
    await flushTarsDraft();
    expect(host.saved).toEqual({ text: "With a file", includeWorkingChanges: false, requestId: null });
    const sending = await beginTarsDraftSend();
    expect(host.saved).toEqual({ text: "With a file", includeWorkingChanges: false, requestId: sending.requestId, requestHadAttachments: true });
    // Files alone are nothing to save across a restart.
    setTarsDraftText("");
    await flushTarsDraft();
    expect(host.saved).toBeNull();
    expect(useTarsDraftStore.getState().attachments).toEqual([notes]);
  });

  test("a restored draft whose request carried files gets a new request ID and no files; one without files keeps its retry", async () => {
    const withFiles = fakeBridge({ text: "Restored", includeWorkingChanges: true, requestId: "sent-with-files", requestHadAttachments: true });
    await hydrateTarsDraft(withFiles.bridge);
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "Restored", includeWorkingChanges: true, requestId: null, attachments: [] });
    expect((await beginTarsDraftSend()).requestId).not.toBe("sent-with-files");
    resetTarsDraftForTests();
    await hydrateTarsDraft(fakeBridge({ text: "Restored", includeWorkingChanges: false, requestId: "words-only" }).bridge);
    expect((await beginTarsDraftSend()).requestId).toBe("words-only");
  });

  test("a successful send clears its files; a message that failed keeps them for a new message", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    setTarsDraftText("Send with a file");
    setTarsDraftAttachments([notes]);
    const sent = await beginTarsDraftSend();
    settleTarsDraftSend({ ...sent, outcome: "sent" });
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "", attachments: [], requestId: null });
    setTarsDraftText("Explain this file");
    setTarsDraftAttachments([screen]);
    const failed = await beginTarsDraftSend();
    settleTarsDraftSend({ ...failed, outcome: "failed" });
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "Explain this file", attachments: [screen], requestId: null });
  });

  test("a file read belongs to the draft, not the view: any view sees it running, and a second read waits for it", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    const read = startTarsDraftRead();
    expect(read).not.toBeNull();
    expect(useTarsDraftStore.getState().reading).toBe(true);
    // A view opened meanwhile cannot start another read, and its Send waits on the same flag.
    expect(startTarsDraftRead()).toBeNull();
    expect(finishTarsDraftRead(read!)).toBe(true);
    expect(useTarsDraftStore.getState().reading).toBe(false);
    expect(finishTarsDraftRead(read!)).toBe(false);
  });

  test("a read that completes after its draft was sent is dropped, never added to the next draft", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    setTarsDraftText("First message");
    const read = startTarsDraftRead()!;
    // An earlier send of this draft settles while the file is still being read.
    const sending = await beginTarsDraftSend();
    settleTarsDraftSend({ ...sending, outcome: "sent" });
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "", attachments: [], reading: false });
    expect(finishTarsDraftRead(read)).toBe(false);
    // The next draft reads its own files.
    const next = startTarsDraftRead();
    expect(next).not.toBeNull();
    expect(finishTarsDraftRead(next!)).toBe(true);
  });

  test("a read that completes after a restored draft replaced its draft is dropped", async () => {
    const { bridge, host } = fakeBridge({ text: "Restored words", includeWorkingChanges: false, requestId: null });
    let resolve!: (value: TarsComposerDraft | null) => void;
    host.read = new Promise((done) => { resolve = done; });
    const hydrating = hydrateTarsDraft(bridge);
    const read = startTarsDraftRead()!;
    resolve(host.saved);
    await hydrating;
    expect(useTarsDraftStore.getState()).toMatchObject({ text: "Restored words", reading: false });
    expect(finishTarsDraftRead(read)).toBe(false);
  });

  test("a message that failed keeps its draft, so a read for it still lands", async () => {
    await hydrateTarsDraft(fakeBridge().bridge);
    setTarsDraftText("Explain this");
    const sending = await beginTarsDraftSend();
    const read = startTarsDraftRead()!;
    settleTarsDraftSend({ ...sending, outcome: "failed" });
    expect(finishTarsDraftRead(read)).toBe(true);
  });
});

test("a saved draft restores a pinned revision and its retry ID; a target edit names a new request", async () => {
  const { bridge, host } = fakeBridge();
  const pinned = { type: "file_context", filePath: "report.md", content: "# Chosen", language: "md" } as const;
  const ref = { artifactId: "f".repeat(16) + ":report.md", revision: "b".repeat(24), name: pinned.filePath };
  await hydrateTarsDraft(bridge);
  setTarsDraftText("Use this version.");
  setTarsDraftTarget({ responsibilityId: "original" });
  setTarsDraftAttachments([pinned], [ref]);
  const first = await beginTarsDraftSend();
  resetTarsDraftForTests();
  const restored = fakeBridge(TarsComposerDraftSchema.parse(host.saved));
  await hydrateTarsDraft(restored.bridge);
  expect(await beginTarsDraftSend()).toEqual(first);
  setTarsDraftTarget({ responsibilityId: "replacement" });
  const edited = await beginTarsDraftSend();
  expect(edited.requestId).not.toBe(first.requestId);
  expect(edited.savedMarkdown).toEqual([ref]);
  expect(edited.target).toEqual({ responsibilityId: "replacement" });
  setTarsDraftAttachments([]);
  expect((await beginTarsDraftSend()).savedMarkdown).toBeUndefined();
});

test("a late send acknowledgement clears only the parked sending profile", async () => {
  const a = fakeBridge(), b = fakeBridge();
  await hydrateTarsDraft(a.bridge, "alpha");
  setTarsDraftText("first request");
  const sending = await beginTarsDraftSend();
  await hydrateTarsDraft(b.bridge, "beta");
  setTarsDraftText("second request");
  a.host.saved = null; // The host removed the matching draft on admission.
  settleTarsDraftSend({ ...sending, outcome: "sent" });
  expect(draft().text).toBe("second request");
  await hydrateTarsDraft(a.bridge, "alpha");
  expect(draft().text).toBe("");
  expect(draft().requestId).toBeNull();
});

test("an old read cannot populate another profile even when the bridge is reused", async () => {
  const { host, bridge } = fakeBridge();
  let resolve!: (value: TarsComposerDraft) => void;
  host.read = new Promise(done => { resolve = done; });
  const first = hydrateTarsDraft(bridge, "alpha");
  host.read = Promise.resolve(null);
  await hydrateTarsDraft(bridge, "beta");
  resolve({ text: "alpha only", includeWorkingChanges: false, requestId: null });
  await first;
  expect(draft().text).toBe("");
});

test("a late save failure stays with its profile through quit and retry", async () => {
  const a = fakeBridge(), b = fakeBridge();
  await hydrateTarsDraft(a.bridge, "alpha");
  a.host.failSave = true;
  setTarsDraftText("unsaved alpha");
  const saving = flushTarsDraft();
  await hydrateTarsDraft(b.bridge, "beta");
  expect(await saving).toBe(false);
  await expect(flushTarsDraftForQuit()).rejects.toThrow("could not be saved");
  expect(b.host.writes).toHaveLength(0);
  setTarsDraftText("beta only");
  expect(await flushTarsDraft()).toBe(true);
  a.host.failSave = false;
  await flushTarsDraftForQuit();
  expect(a.host.saved?.text).toBe("unsaved alpha");
  expect(b.host.saved?.text).toBe("beta only");
});

test("a failed pre-send save stops dispatch even if the next profile has no storage", async () => {
  const a = fakeBridge();
  await hydrateTarsDraft(a.bridge, "alpha");
  a.host.failSave = true;
  setTarsDraftText("must wait for storage");
  const sending = beginOrStop();
  await hydrateTarsDraft(undefined, "beta");
  expect(await sending).toBeNull();
  expect(draft().text).toBe("");
});

test("a cleared draft does not reappear when returning before the clear is saved", async () => {
  const a = fakeBridge({ text: "previous message", includeWorkingChanges: false, requestId: null });
  await hydrateTarsDraft(a.bridge, "alpha");
  setTarsDraftText("");
  const leave = hydrateTarsDraft(undefined, "beta");
  await hydrateTarsDraft(a.bridge, "alpha");
  await leave;
  expect(draft().text).toBe("");
});
