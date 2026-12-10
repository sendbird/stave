import { describe, expect, test } from "bun:test";
import { createFailedSendActions } from "@/store/app-store-failed-send-actions";
import {
  appendFailedOutgoingSend,
  buildFailedOutgoingSend,
} from "@/store/failed-send-recovery";
import type { AppState, SendUserMessageResult } from "@/store/app-store.types";

type SendArgs = Parameters<AppState["sendUserMessage"]>[0];

function buildHarness(args: {
  sendUserMessage: (sendArgs: SendArgs) => Promise<SendUserMessageResult>;
  runtimeOverrides?: Record<string, unknown>;
  questionReply?: SendArgs["questionReply"];
}) {
  const parked = buildFailedOutgoingSend({
    id: "failed-1",
    taskId: "task-1",
    failedAt: "2026-09-04T00:00:00.000Z",
    draft: {
      text: "Fix the login form",
      questionReply: args.questionReply,
      attachedFilePaths: ["src/app.ts"],
      attachments: [{ kind: "file", filePath: "src/app.ts" }],
      runtimeOverrides: args.runtimeOverrides ?? { thinking: true },
    },
    error: new Error("provider unavailable"),
  });
  const state = {
    failedSendsByTask: appendFailedOutgoingSend({}, parked),
    promptDraftByTask: {
      "task-1": {
        text: "something typed after the failure",
        attachedFilePaths: [],
        attachments: [],
      },
    },
    sendUserMessage: args.sendUserMessage,
  } as unknown as AppState;
  const set: Parameters<typeof createFailedSendActions>[0]["set"] = ((
    updater: unknown,
  ) => {
    const patch =
      typeof updater === "function"
        ? (updater as (current: AppState) => Partial<AppState>)(state)
        : (updater as Partial<AppState>);
    Object.assign(state, patch);
  }) as Parameters<typeof createFailedSendActions>[0]["set"];
  const actions = createFailedSendActions({ set, get: () => state });
  return { actions, state, parked };
}

describe("retryFailedSend", () => {
  test("a retry runs on the accounts selected now, not the failed attempt's", async () => {
    const sent: SendArgs[] = [];
    const { actions } = buildHarness({
      runtimeOverrides: { thinking: true, autoRouting: true,
        claudeAccountProfileId: "11111111-1111-4111-8111-111111111111", codexAccountProfileId: "system-default" },
      sendUserMessage: async (sendArgs) => {
        sent.push(sendArgs);
        return { status: "started", taskId: "task-1", workspaceId: "ws-1", turnId: "turn-1" };
      },
    });
    await actions.retryFailedSend({ taskId: "task-1", id: "failed-1" });
    expect(sent[0]?.runtimeOverrides).toEqual({ thinking: true, autoRouting: true });
  });

  test("an explicit retry retains question authorship with the full provider text", async () => {
    const questionReply = { requestId: "question-1", questions: [{ header: "Scope", question: "Which scope?", answer: "This task" }] };
    const sent: SendArgs[] = [];
    const { actions } = buildHarness({ questionReply, sendUserMessage: async (args) => {
      sent.push(args);
      return { status: "started", taskId: "task-1", workspaceId: "ws-1", turnId: "turn-1" };
    } });
    await actions.retryFailedSend({ taskId: "task-1", id: "failed-1" });
    expect(sent[0]).toMatchObject({ content: "Fix the login form", questionReply, preservePromptDraft: true });
  });

  test("resends the same text and attachments without touching the composer", async () => {
    const sent: SendArgs[] = [];
    const { actions, state } = buildHarness({
      sendUserMessage: async (sendArgs) => {
        sent.push(sendArgs);
        return {
          status: "started",
          taskId: "task-1",
          workspaceId: "ws-1",
          turnId: "turn-1",
        };
      },
    });

    const result = await actions.retryFailedSend({
      taskId: "task-1",
      id: "failed-1",
    });

    expect(result?.status).toBe("started");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.content).toBe("Fix the login form");
    expect(sent[0]?.attachedFilePaths).toEqual(["src/app.ts"]);
    expect(sent[0]?.attachments).toEqual([
      { kind: "file", filePath: "src/app.ts" },
    ]);
    expect(sent[0]?.runtimeOverrides).toEqual({ thinking: true });
    expect(sent[0]?.preservePromptDraft).toBe(true);
    expect(sent[0]?.turnOrigin).toBe("conversation");
    // The draft the user typed after the failure survives the retry.
    expect(state.promptDraftByTask["task-1"]?.text).toBe(
      "something typed after the failure",
    );
    // The bubble is gone once the retry is on its way.
    expect(state.failedSendsByTask["task-1"]).toBeUndefined();
  });

  test("puts the bubble back when a guard blocks the retry", async () => {
    const { actions, state } = buildHarness({
      sendUserMessage: async () => ({ status: "blocked" }),
    });

    const result = await actions.retryFailedSend({
      taskId: "task-1",
      id: "failed-1",
    });

    expect(result?.status).toBe("blocked");
    const parked = state.failedSendsByTask["task-1"] ?? [];
    expect(parked).toHaveLength(1);
    expect(parked[0]?.id).toBe("failed-1");
    expect(parked[0]?.text).toBe("Fix the login form");
  });

  test("does nothing when the bubble is already gone", async () => {
    let sends = 0;
    const { actions } = buildHarness({
      sendUserMessage: async () => {
        sends += 1;
        return { status: "blocked" };
      },
    });

    expect(
      await actions.retryFailedSend({ taskId: "task-1", id: "missing" }),
    ).toBeNull();
    expect(sends).toBe(0);
  });

  test("parks the payload again when the retry itself throws", async () => {
    const { actions, state } = buildHarness({
      sendUserMessage: async () => {
        throw new Error("still offline");
      },
    });

    expect(
      await actions.retryFailedSend({ taskId: "task-1", id: "failed-1" }),
    ).toBeNull();

    const parked = state.failedSendsByTask["task-1"] ?? [];
    expect(parked).toHaveLength(1);
    expect(parked[0]?.id).not.toBe("failed-1");
    expect(parked[0]?.text).toBe("Fix the login form");
    expect(parked[0]?.attachments).toEqual([
      { kind: "file", filePath: "src/app.ts" },
    ]);
    expect(parked[0]?.reason).toBe("still offline");
  });
});

describe("dismissFailedSend", () => {
  test("drops the bubble and leaves the composer draft alone", () => {
    const { actions, state } = buildHarness({
      sendUserMessage: async () => ({ status: "blocked" }),
    });

    actions.dismissFailedSend({ taskId: "task-1", id: "failed-1" });

    expect(state.failedSendsByTask["task-1"]).toBeUndefined();
    expect(state.promptDraftByTask["task-1"]?.text).toBe(
      "something typed after the failure",
    );
  });
});

function withComposer(
  harness: ReturnType<typeof buildHarness>,
  draft: { text: string; attachedFilePaths?: string[] },
) {
  const state = harness.state as unknown as Record<string, unknown>;
  state.activeWorkspaceId = "ws-1";
  state.taskWorkspaceIdById = { "task-1": "ws-1" };
  state.workspaceRuntimeCacheById = {};
  state.promptFocusNonce = 0;
  state.promptDraftByTask = {
    "task-1": { text: draft.text, attachedFilePaths: draft.attachedFilePaths ?? [], attachments: [] },
  };
  state.updatePromptDraft = ({ taskId, patch }: { taskId: string; patch: Record<string, unknown> }) => {
    const drafts = state.promptDraftByTask as Record<string, Record<string, unknown>>;
    state.promptDraftByTask = { ...drafts, [taskId]: { ...drafts[taskId], ...patch } };
  };
  return harness;
}

const neverSends = async (): Promise<SendUserMessageResult> => {
  throw new Error("must not send");
};

describe("moveFailedSendToComposer", () => {
  test("an empty composer receives the text and attachments and the bubble goes", () => {
    const { actions, state } = withComposer(buildHarness({ sendUserMessage: neverSends }), { text: "  " });
    expect(actions.moveFailedSendToComposer({ taskId: "task-1", id: "failed-1" })).toBe("moved");
    expect(state.promptDraftByTask["task-1"]).toMatchObject({
      text: "Fix the login form",
      attachedFilePaths: ["src/app.ts"],
      attachments: [{ kind: "file", filePath: "src/app.ts" }],
    });
    expect(state.failedSendsByTask["task-1"]).toBeUndefined();
    expect(state.promptFocusNonce).toBe(1);
  });

  test("a composer with text is never overwritten and the bubble stays", () => {
    const { actions, state } = withComposer(buildHarness({ sendUserMessage: neverSends }), {
      text: "something typed after the failure",
    });
    expect(actions.moveFailedSendToComposer({ taskId: "task-1", id: "failed-1" })).toBe("composer-busy");
    expect(state.promptDraftByTask["task-1"]?.text).toBe("something typed after the failure");
    expect(state.failedSendsByTask["task-1"]).toHaveLength(1);
  });

  test("a composer holding only an attachment counts as in use", () => {
    const { actions, state } = withComposer(buildHarness({ sendUserMessage: neverSends }), {
      text: "",
      attachedFilePaths: ["notes.md"],
    });
    expect(actions.moveFailedSendToComposer({ taskId: "task-1", id: "failed-1" })).toBe("composer-busy");
    expect(state.promptDraftByTask["task-1"]?.attachedFilePaths).toEqual(["notes.md"]);
  });

  test("a bubble that is already gone does nothing", () => {
    const { actions } = withComposer(buildHarness({ sendUserMessage: neverSends }), { text: "" });
    expect(actions.moveFailedSendToComposer({ taskId: "task-1", id: "missing" })).toBeNull();
  });
});

describe("restoreFailedSend", () => {
  test("Undo after Dismiss puts the failed message back in its place", () => {
    const { actions, state, parked } = buildHarness({ sendUserMessage: neverSends });
    const later = buildFailedOutgoingSend({
      id: "failed-2",
      taskId: "task-1",
      failedAt: "2026-09-04T00:01:00.000Z",
      draft: { text: "Second", attachedFilePaths: [], attachments: [] },
      error: new Error("offline"),
    });
    state.failedSendsByTask = appendFailedOutgoingSend(state.failedSendsByTask, later);

    actions.dismissFailedSend({ taskId: "task-1", id: "failed-1" });
    expect(state.failedSendsByTask["task-1"]?.map((send) => send.id)).toEqual(["failed-2"]);
    actions.restoreFailedSend({ send: parked, index: 0 });
    expect(state.failedSendsByTask["task-1"]?.map((send) => send.id)).toEqual(["failed-1", "failed-2"]);
    // A second Undo for the same message adds nothing.
    actions.restoreFailedSend({ send: parked, index: 0 });
    expect(state.failedSendsByTask["task-1"]).toHaveLength(2);
  });
});
