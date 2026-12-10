import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { IpcMainEvent, WebContents } from "electron";
import {
  bindLensAgentDialogs,
  handleLensAgentPrompt,
} from "../electron/main/browser/browser-agent-dialogs";
import {
  bindLensAutomation,
  runLensAutomation,
  setLensAutomationDialogOptions,
} from "../electron/main/browser/browser-automation-control";
import {
  answerLensDialog,
  computeLensActionEffects,
  matchesLensExpectedUrl,
  recordLensPopup,
  withLensPageEffects,
} from "../electron/main/browser/browser-action-effects";

const from = "https://example.test/form";
const to = "https://example.test/done";

describe("Lens action effects", () => {
  test("an unchanged URL and mutation count omit optional effects", () => {
    expect(computeLensActionEffects({
      from, to: from, documentCommitted: false, beforeMutations: 3, afterMutations: 3, popups: [],
    })).toEqual({ domChanged: false });
  });

  test("a same-document URL change can leave the DOM unchanged", () => {
    expect(computeLensActionEffects({
      from, to: `${from}#section`, documentCommitted: false, popups: [],
    })).toEqual({ navigated: { from, to: `${from}#section` }, domChanged: false });
  });

  test("mutations and same-URL document replacements both count as DOM changes", () => {
    expect(computeLensActionEffects({
      from, to: from, documentCommitted: false, beforeMutations: 1, afterMutations: 2, popups: [],
    })).toEqual({ domChanged: true });
    expect(computeLensActionEffects({
      from, to: from, documentCommitted: true, popups: [],
    })).toEqual({ domChanged: true });
  });

  test("observes a pending navigation until commit and keeps the first of multiple dialogs", async () => {
    const events = new EventEmitter();
    let url = from;
    const guest = Object.assign(events, {
      getURL: () => url,
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      executeJavaScriptInIsolatedWorld: async () => 0,
    }) as unknown as WebContents;
    const { result, effects } = await withLensPageEffects(guest, { expectUrl: to }, async () => {
      expect(answerLensDialog(guest, "confirm", "Continue?").accepted).toBe(false);
      expect(answerLensDialog(guest, "alert", "Done.").accepted).toBe(true);
      recordLensPopup(guest, "about:blank", "opened");
      recordLensPopup(guest, "https://localhost/blocked", "denied");
      events.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
      setTimeout(() => {
        url = to;
        events.emit("did-navigate", {}, to);
      }, 160);
      return "action result";
    });
    expect(result).toBe("action result");
    expect(effects).toEqual({
      navigated: { from, to },
      popups: [
        { url: "about:blank", outcome: "opened" },
        { url: "https://localhost/blocked", outcome: "denied" },
      ],
      dialog: { type: "confirm", message: "Continue?", handled: "dismissed" },
      domChanged: true,
    });
    expect(events.eventNames()).toEqual([]);
  });

  test("releases a failed action before the next call can answer a dialog", async () => {
    const guest = Object.assign(new EventEmitter(), {
      getURL: () => from,
      isDestroyed: () => false,
      isLoadingMainFrame: () => true,
    }) as unknown as WebContents;
    const failed = withLensPageEffects(guest, { dialog: "dismiss" }, async () => {
      expect(answerLensDialog(guest, "alert", "First").accepted).toBe(false);
      throw new Error("dispatch failed");
    });
    const next = withLensPageEffects(guest, { dialog: "accept", promptText: "a value" }, async () => {
      expect(answerLensDialog(guest, "prompt", "Second")).toEqual({ accepted: true, text: "a value" });
    });
    await expect(failed).rejects.toThrow("dispatch failed");
    const { effects } = await next;
    expect(effects.dialog).toEqual({ type: "prompt", message: "Second", handled: "accepted" });
  });
});

describe("Lens expected URL", () => {
  test("plain text matches the exact, case-sensitive committed URL", () => {
    expect(matchesLensExpectedUrl(to, to)).toBe(true);
    expect(matchesLensExpectedUrl(to, `${to}/extra`)).toBe(false);
    expect(matchesLensExpectedUrl(to, to.toUpperCase())).toBe(false);
  });

  test("only a trailing star marks a literal nonempty prefix", () => {
    expect(matchesLensExpectedUrl(`${to}*`, `${to}?result=ok#summary`)).toBe(true);
    expect(matchesLensExpectedUrl(`${to}*`, from)).toBe(false);
    expect(matchesLensExpectedUrl("https://example.test/*/done", to)).toBe(false);
    expect(matchesLensExpectedUrl("*", to)).toBe(false);
  });
});


test("only the bound Lens main frame can obtain an in-flight prompt answer", async () => {
  const target = { workspaceId: "dialog-test", lensSessionId: "default" };
  const mainFrame = {};
  const guest = Object.assign(new EventEmitter(), {
    mainFrame,
    getURL: () => from,
    isDestroyed: () => false,
    isLoadingMainFrame: () => true,
  }) as unknown as WebContents;
  bindLensAgentDialogs(guest, guest, target);

  const prompt = (sender: WebContents, senderFrame: object, message: unknown = "Name?") => {
    const event = { sender, senderFrame } as IpcMainEvent;
    handleLensAgentPrompt(event, message, "default text");
    return event.returnValue;
  };
  expect(prompt(guest, mainFrame)).toEqual({ handled: false });

  const { effects } = await runLensAutomation("stave_lens_click", async () => {
    bindLensAutomation(target);
    return withLensPageEffects(guest, { dialog: "accept", promptText: "chosen text" }, async () => {
      expect(prompt({} as WebContents, mainFrame)).toEqual({ handled: false });
      expect(prompt(guest, {})).toEqual({ handled: false });
      expect(prompt(guest, mainFrame, [])).toEqual({ handled: false });
      expect(prompt(guest, mainFrame)).toEqual({ handled: true, value: "chosen text" });
    });
  });
  expect(effects.dialog).toEqual({ type: "prompt", message: "Name?", handled: "accepted" });
  expect(prompt(guest, mainFrame)).toEqual({ handled: false });
});

test("a dialog outside page-action observation is reported before an in-flight tool returns", async () => {
  const target = { workspaceId: "async-dialog-test", lensSessionId: "default" };
  const guest = {} as WebContents;
  const dismissal = await runLensAutomation(
    "stave_lens_get_text",
    async () => {
      bindLensAutomation(target);
      expect(answerLensDialog(guest, "confirm", "A delayed question", target).accepted).toBe(false);
      return { dialog: undefined as unknown };
    },
    async () => {
      setLensAutomationDialogOptions({ dialog: "accept", promptText: "typed answer" });
      expect(answerLensDialog(guest, "prompt", "A later prompt", target)).toEqual({
        accepted: true, text: "typed answer",
      });
      return undefined;
    },
    { reportDialog: (result, dialog) => ({ ...result, dialog }) },
  );
  expect(dismissal.dialog).toEqual({
    type: "confirm", message: "A delayed question", handled: "dismissed",
  });
});

test("a popup or a tab that left the action's origin never receives the agent's prompt answer", async () => {
  const target = { workspaceId: "dialog-origin-test", lensSessionId: "default" };
  const mainFrame = {};
  let url = from;
  const guest = Object.assign(new EventEmitter(), {
    mainFrame,
    getURL: () => url,
    isDestroyed: () => false,
    isLoadingMainFrame: () => true,
  }) as unknown as WebContents;
  const popupFrame = {};
  const popup = Object.assign(new EventEmitter(), {
    mainFrame: popupFrame,
    getURL: () => "https://login.other.test/authorize",
    isDestroyed: () => false,
  }) as unknown as WebContents;
  bindLensAgentDialogs(guest, guest, target);
  bindLensAgentDialogs(popup, guest, target);
  const prompt = (sender: WebContents, senderFrame: object) => {
    const event = { sender, senderFrame } as IpcMainEvent;
    handleLensAgentPrompt(event, "Code?", "default text");
    return event.returnValue;
  };

  await runLensAutomation("stave_lens_click", async () => {
    bindLensAutomation(target);
    return withLensPageEffects(guest, { dialog: "accept", promptText: "secret answer" }, async () => {
      // The sign-in popup shares the tab's dialog owner but is not the action's page.
      expect(prompt(popup, popupFrame)).toEqual({ handled: true, value: null });
      expect(answerLensDialog(guest, "confirm", "Popup?", target, popup).accepted).toBe(false);
      expect(prompt(guest, mainFrame)).toEqual({ handled: true, value: "secret answer" });
      url = "https://elsewhere.test/landing";
      expect(prompt(guest, mainFrame)).toEqual({ handled: true, value: null });
    });
  });
});
