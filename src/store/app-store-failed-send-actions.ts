import type { StoreApi } from "zustand";
import type { AppState, SendUserMessageResult } from "@/store/app-store.types";
import type { PromptDraftRuntimeOverrides } from "@/types/chat";
import {
  appendFailedOutgoingSend,
  buildFailedOutgoingSend,
  getFailedOutgoingSend,
  removeFailedOutgoingSend,
  restoreFailedOutgoingSend,
} from "@/store/failed-send-recovery";
import { buildRecentTimestamp } from "@/store/chat-state-helpers";
import { questionReplyDisplayText } from "@/lib/question-reply";
import { hasPromptDraftPayload, selectTaskPromptDraft } from "@/store/prompt-draft-state";

type FailedSendActionKey =
  | "retryFailedSend"
  | "dismissFailedSend"
  | "restoreFailedSend"
  | "moveFailedSendToComposer";

type FailedSendActions = Pick<AppState, FailedSendActionKey>;

/** A retry is a new send: it runs on the accounts selected now, not the failed attempt's. */
function withoutAccountSelection(overrides: PromptDraftRuntimeOverrides | undefined) {
  if (!overrides) return overrides;
  const { claudeAccountProfileId: _claude, codexAccountProfileId: _codex, ...rest } = overrides;
  return rest;
}

export function createFailedSendActions(args: {
  set: StoreApi<AppState>["setState"];
  get: StoreApi<AppState>["getState"];
}): FailedSendActions {
  const { set, get } = args;
  return {
    retryFailedSend: async ({ taskId, id }) => {
      const send = getFailedOutgoingSend(get().failedSendsByTask, {
        taskId,
        id,
      });
      if (!send) {
        return null;
      }
      // Drop the bubble before resending so a second failure parks one fresh
      // entry instead of leaving the original next to its retry.
      set((state) => ({
        failedSendsByTask: removeFailedOutgoingSend(state.failedSendsByTask, {
          taskId,
          id,
        }),
      }));
      const repark = (entry: typeof send) => {
        set((state) => ({
          failedSendsByTask: appendFailedOutgoingSend(
            state.failedSendsByTask,
            entry,
          ),
        }));
      };
      try {
        const result = await get().sendUserMessage({
          taskId,
          content: send.text,
          questionReply: send.questionReply,
          // The payload comes off the bubble, so the composer draft — which
          // the user may have typed into since the failure — stays as it is.
          preservePromptDraft: true,
          attachedFilePaths: send.attachedFilePaths,
          attachments: send.attachments,
          runtimeOverrides: withoutAccountSelection(send.runtimeOverrides),
          turnOrigin: "conversation",
        });
        if (result.status === "blocked") {
          // A guard rejected the retry (the task is busy, or is waiting on an
          // approval), so nothing was sent and nothing was parked. Put the
          // same bubble back rather than losing the payload.
          repark(send);
        }
        return result;
      } catch (error) {
        // sendUserMessage parks its own failed bubble and returns
        // `send-failed`, so reaching here means something outside that path
        // threw. Park the payload anyway rather than losing the message.
        repark(
          buildFailedOutgoingSend({
            id: crypto.randomUUID(),
            taskId,
            failedAt: buildRecentTimestamp(),
            draft: send,
            error,
          }),
        );
        return null;
      }
    },
    dismissFailedSend: ({ taskId, id }) => {
      set((state) => ({
        failedSendsByTask: removeFailedOutgoingSend(state.failedSendsByTask, {
          taskId,
          id,
        }),
      }));
    },
    restoreFailedSend: ({ send, index }) => {
      set((state) => ({
        failedSendsByTask: restoreFailedOutgoingSend(
          state.failedSendsByTask,
          send,
          index,
        ),
      }));
    },
    moveFailedSendToComposer: ({ taskId, id }) => {
      const state = get();
      const send = getFailedOutgoingSend(state.failedSendsByTask, { taskId, id });
      if (!send) {
        return null;
      }
      const draft = selectTaskPromptDraft(state, taskId);
      // Never write over what the user has in the composer.
      if (draft && (hasPromptDraftPayload(draft) || draft.questionReply)) {
        return "composer-busy";
      }
      state.updatePromptDraft({
        taskId,
        patch: {
          text: send.text || (send.questionReply ? questionReplyDisplayText(send.questionReply) : ""),
          attachedFilePaths: [...send.attachedFilePaths],
          attachments: [...send.attachments],
        },
      });
      set((current) => ({
        failedSendsByTask: removeFailedOutgoingSend(current.failedSendsByTask, {
          taskId,
          id,
        }),
        promptFocusNonce: current.promptFocusNonce + 1,
      }));
      return "moved";
    },
  };
}

/**
 * Park a send that never reached the provider as a failed outgoing bubble.
 *
 * The composer is deliberately left cleared: the text and attachments now
 * live on the bubble, where Retry resends them and Dismiss drops them.
 */
export function parkFailedOutgoingSend(args: {
  set: StoreApi<AppState>["setState"];
  taskId: string;
  workspaceId: string;
  draft: Parameters<typeof buildFailedOutgoingSend>[0]["draft"];
  error: unknown;
}): SendUserMessageResult {
  const failedSend = buildFailedOutgoingSend({
    id: crypto.randomUUID(),
    taskId: args.taskId,
    failedAt: buildRecentTimestamp(),
    draft: args.draft,
    error: args.error,
  });
  args.set((state) => ({
    failedSendsByTask: appendFailedOutgoingSend(
      state.failedSendsByTask,
      failedSend,
    ),
  }));
  return {
    status: "send-failed",
    taskId: args.taskId,
    workspaceId: args.workspaceId,
    failedSendId: failedSend.id,
    message: failedSend.reason,
  };
}

/**
 * The submitted-draft lifecycle's hooks for text typed while a send was in
 * flight: reads the task's composer draft wherever its workspace lives, and
 * parks the unsent prompt as a failed bubble when that text has to stay.
 */
export function guardTypedTextDuringSend(args: {
  get: StoreApi<AppState>["getState"];
  set: StoreApi<AppState>["setState"];
  taskId: string;
  workspaceId: string;
  draft: Parameters<typeof buildFailedOutgoingSend>[0]["draft"];
}) {
  return {
    readCurrentDraft: () => {
      const state = args.get();
      return args.workspaceId === state.activeWorkspaceId
        ? state.promptDraftByTask[args.taskId]
        : state.workspaceRuntimeCacheById[args.workspaceId]?.promptDraftByTask[args.taskId];
    },
    parkUnsentPrompt: () => {
      parkFailedOutgoingSend({ ...args, error: null });
    },
  };
}
