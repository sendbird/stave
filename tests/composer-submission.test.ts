import { afterEach, describe, expect, test } from "bun:test";
import {
  sendComposerSubmission,
  trackSubmittedDraft,
  type ComposerDraftText,
} from "../src/components/session/composer-submission";
import type { SendUserMessageResult } from "../src/store/app-store.types";
import { useAppStore } from "../src/store/app.store";
import { normalizeLensAnnotationPayload } from "../src/lib/lens/lens-annotation-schema";
import { buildLensAnnotationsAttachment } from "../src/lib/lens/lens-annotation-attachment";

type SendArgs = Parameters<ReturnType<typeof useAppStore.getState>["sendUserMessage"]>[0];

const originalWindow = globalThis.window;
const sourceMappingConfig = { heuristic: true, reactDebugSource: false };
function feedbackDraft(annotationId: string) {
  const annotation = normalizeLensAnnotationPayload({
    id: annotationId,
    kind: "area",
    pin: 1,
    rect: { x: 0, y: 0, width: 10, height: 10 },
    comment: "Adjust the spacing",
    createdAt: "2026-12-09T00:00:00.000Z",
  }, { documentId: "doc-1", url: "https://example.com", title: "Fixture" });
  return {
    text: "run the tests",
    attachedFilePaths: [],
    attachments: [buildLensAnnotationsAttachment({
      workspaceId: "ws-1", lensSessionId: "default",
      annotations: [annotation], sourceMappingConfig,
    })],
  };
}

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  Object.assign(globalThis, { window: originalWindow });
});

/** An editor holding `text` on `taskId`, and a draft submitted from it. */
function editorWith(text: string, taskId = "task-1") {
  const editor: { current: ComposerDraftText } = { current: { taskId, text } };
  const draft = trackSubmittedDraft({
    submitted: { taskId, text },
    readCurrent: () => editor.current,
    replace: (next) => {
      editor.current = next;
    },
  });
  return { editor, draft };
}

describe("trackSubmittedDraft", () => {
  test("clears only while the editor still shows the submitted text on its task", () => {
    const unchanged = editorWith("run the tests");
    expect(unchanged.draft.isCurrent()).toBe(true);
    unchanged.draft.clear();
    expect(unchanged.editor.current).toEqual({ taskId: "task-1", text: "" });

    const edited = editorWith("run the tests");
    edited.editor.current = { taskId: "task-1", text: "run the tests, then lint" };
    expect(edited.draft.isCurrent()).toBe(false);
    edited.draft.clear();
    expect(edited.editor.current.text).toBe("run the tests, then lint");

    const switched = editorWith("run the tests");
    switched.editor.current = { taskId: "task-2", text: "run the tests" };
    expect(switched.draft.isCurrent()).toBe(false);
    switched.draft.clear();
    expect(switched.editor.current).toEqual({ taskId: "task-2", text: "run the tests" });
  });

  test("restores only into an empty editor on the submitted task", () => {
    const emptied = editorWith("run the tests");
    emptied.editor.current = { taskId: "task-1", text: "" };
    emptied.draft.restore();
    expect(emptied.editor.current).toEqual({ taskId: "task-1", text: "run the tests" });

    const retyped = editorWith("run the tests");
    retyped.editor.current = { taskId: "task-1", text: "something new" };
    retyped.draft.restore();
    expect(retyped.editor.current.text).toBe("something new");

    const switched = editorWith("run the tests");
    switched.editor.current = { taskId: "task-2", text: "" };
    switched.draft.restore();
    expect(switched.editor.current).toEqual({ taskId: "task-2", text: "" });
  });
});

describe("sendComposerSubmission", () => {
  function setup(send: (sendArgs: SendArgs) => SendUserMessageResult) {
    const log: string[] = [];
    const sends: SendArgs[] = [];
    const removed: string[] = [];
    Object.assign(globalThis, { window: { api: { lens: {
      removeAnnotation: async ({ annotationId }: { annotationId: string }) => {
        removed.push(annotationId);
        log.push("clear-lens");
        return { ok: true };
      },
    } } } });
    useAppStore.setState({
      ...useAppStore.getInitialState(),
      activeWorkspaceId: "ws-1",
      promptDraftByTask: { "task-1": feedbackDraft("submitted-pin"), "task-2": feedbackDraft("other-task-pin") },
      sendUserMessage: async (sendArgs) => {
        log.push(`send:${sendArgs.submitIntent ?? "none"}`);
        sends.push(sendArgs);
        const result = send(sendArgs);
        if (result.status === "queued") {
          useAppStore.setState((state) => ({
            promptDraftByTask: { ...state.promptDraftByTask, "task-1": feedbackDraft("new-pin") },
          }));
        }
        return result;
      },
    });
    const { editor, draft } = editorWith("run the tests");
    const submit = (args: {
      intent?: "steer" | "queue";
      approvalRedirectMode?: "steer" | "queue" | null;
    }) =>
      sendComposerSubmission({
        taskId: "task-1",
        text: "run the tests",
        intent: args.intent,
        imageContexts: [],
        approvalRedirectMode: args.approvalRedirectMode ?? null,
        draft,
      });
    return { log, sends, editor, submit, removed };
  }

  const steered: SendUserMessageResult = {
    status: "steered",
    taskId: "task-1",
    workspaceId: "ws-1",
    turnId: "turn-1",
  };

  test("an accepted steer clears Lens annotations after the send and clears the draft", async () => {
    const { log, sends, editor, submit } = setup(() => steered);
    await submit({ intent: "steer" });
    expect(log).toEqual(["send:steer", "clear-lens"]);
    expect(sends[0]).toMatchObject({
      taskId: "task-1",
      content: "run the tests",
      imageContexts: undefined,
      turnOrigin: "conversation",
    });
    expect(sends[0]?.declinePendingApprovals).toBeUndefined();
    expect(editor.current.text).toBe("");
  });

  test("a refused send or steer restores the emptied draft", async () => {
    for (const result of [
      { status: "blocked" },
      { status: "steer-unavailable", message: "The turn cannot take a steer." },
    ] as SendUserMessageResult[]) {
      const { editor, log, submit } = setup(() => result);
      editor.current = { taskId: "task-1", text: "" };
      await submit({ intent: "steer" });
      expect(editor.current.text).toBe("run the tests");
      expect(log).toEqual(["send:steer"]);
    }
  });

  test("a queued send retires only the pins from the submitted draft", async () => {
    const { editor, submit, removed } = setup(() => ({
      status: "queued",
      taskId: "task-1",
      workspaceId: "ws-1",
    }));
    editor.current = { taskId: "task-1", text: "" };
    await submit({ intent: "queue" });
    expect(editor.current.text).toBe("");
    expect(removed).toEqual(["submitted-pin"]);
  });

  test("a redirect keeps Lens annotations and the draft until the message is delivered", async () => {
    const { log, sends, editor, submit } = setup(() => {
      expect(editor.current.text).toBe("run the tests");
      return steered;
    });
    await submit({ approvalRedirectMode: "steer" });
    expect(log).toEqual(["send:steer", "clear-lens"]);
    expect(sends[0]?.declinePendingApprovals).toBeFunction();
    expect(editor.current.text).toBe("");
  });

  test("an approval redirect retires the submitted pins after the queue replaces the draft", async () => {
    const { log, submit, removed } = setup(() => ({
      status: "queued",
      taskId: "task-1",
      workspaceId: "ws-1",
    }));
    await submit({ approvalRedirectMode: "queue" });
    expect(log).toEqual(["send:queue", "clear-lens"]);
    expect(removed).toEqual(["submitted-pin"]);
  });
});
