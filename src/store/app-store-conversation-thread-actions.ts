import { createTaskContextAttachment, MAX_ATTACHED_TASKS } from "@/lib/task-context/attached-task-context";
import { appendQuotedAnswer } from "@/lib/side-chat/side-chat";
import { useTaskReviewModeStore } from "@/store/task-review-mode-store";
import { useTaskHandoffStore } from "@/store/task-handoff-store";
import { buildHandoffFollowUpDraft } from "@/lib/task-context/handoff-follow-up";
import { i18n } from "@/i18n/runtime";
import { SYSTEM_ACCOUNT_PROFILE_ID } from "@/lib/providers/provider-accounts";
import type { StoreApi } from "zustand";
import {
  loadAllTaskMessages,
  truncateTaskMessagesAfter,
} from "@/lib/db/workspaces.db";
import { getProviderSessionCursor, removeProviderSessionEntry, setProviderSessionEntry } from "@/lib/providers/provider-sessions";
import {
  buildConversationTurnActionStateByMessageId,
  toProviderSessionTitle,
} from "@/lib/providers/thread-actions";
import type { ScriptTrigger } from "@/lib/workspace-scripts";
import { WORKSPACE_APP_SURFACE } from "@/store/app-surface";
import type {
  AppState,
  ConversationThreadActionResult,
} from "@/store/app-store.types";
import { buildRecentTimestamp } from "@/store/chat-state-helpers";
import { trimLoadedTaskMessages } from "@/store/task-message-loading";
import type { ChatMessage, Task } from "@/types/chat";

type ConversationThreadActionKey =
  | "forkConversationFromMessage"
  | "rollbackConversationToMessage"
  | "sendForkResultToOriginal"
  | "createTaskFromHandoffItems";

type ConversationThreadActions = Pick<AppState, ConversationThreadActionKey>;
type StoreSet = StoreApi<AppState>["setState"];
type StoreGet = StoreApi<AppState>["getState"];

function failure(detail: string): ConversationThreadActionResult {
  return { ok: false, detail };
}

function getWorkspaceCwd(args: {
  state: AppState;
  workspaceId: string;
}): string | undefined {
  return (
    args.state.workspacePathById[args.workspaceId] ??
    args.state.repositoryPath ??
    undefined
  );
}

async function loadCompleteTaskMessages(args: {
  state: AppState;
  taskId: string;
  workspaceId: string;
}) {
  const loadedMessages = args.state.messagesByTask[args.taskId];
  const totalCount =
    args.state.messageCountByTask[args.taskId] ?? loadedMessages?.length ?? 0;
  if (loadedMessages && loadedMessages.length >= totalCount) {
    return loadedMessages;
  }
  return loadAllTaskMessages({
    workspaceId: args.workspaceId,
    taskId: args.taskId,
  });
}

function cloneForkMessages(args: {
  messages: ChatMessage[];
  targetIndex: number;
  providerId: "claude-code" | "codex";
  sourceNativeSessionId: string;
  accountProfileId: string;
  nativeSessionId: string;
  claudeMessageIdMap?: Record<string, string>;
  claudeLastAssistantMessageId?: string;
  codexTurnIds?: string[];
}) {
  const prefix = args.messages.slice(0, args.targetIndex + 1);
  const target = prefix.at(-1);
  const codexTurnIdByMessageId = new Map<string, string>();
  if (args.providerId === "codex" && args.codexTurnIds?.length) {
    const codexMessages = prefix.filter(
      (message) =>
        message.role === "assistant" &&
        message.providerId === "codex" &&
        (message.nativeAccountProfileId ?? SYSTEM_ACCOUNT_PROFILE_ID) === args.accountProfileId &&
        (!message.nativeProviderSessionId ||
          message.nativeProviderSessionId === args.sourceNativeSessionId),
    );
    const offset = Math.max(0, args.codexTurnIds.length - codexMessages.length);
    codexMessages.forEach((message, index) => {
      const nativeTurnId = args.codexTurnIds?.[offset + index];
      if (nativeTurnId) {
        codexTurnIdByMessageId.set(message.id, nativeTurnId);
      }
    });
  }

  let clonedTargetMessageId = "";
  const messages = prefix.map((message) => {
    const id = crypto.randomUUID();
    if (message.id === target?.id) {
      clonedTargetMessageId = id;
    }
    if (
      message.role !== "assistant" ||
      message.providerId !== args.providerId ||
      (message.nativeAccountProfileId ?? SYSTEM_ACCOUNT_PROFILE_ID) !== args.accountProfileId ||
      (message.nativeProviderSessionId &&
        message.nativeProviderSessionId !== args.sourceNativeSessionId)
    ) {
      return { ...message, id, isStreaming: false };
    }

    const mappedTurnId =
      args.providerId === "claude-code"
        ? message.nativeProviderTurnId
          ? args.claudeMessageIdMap?.[message.nativeProviderTurnId]
          : undefined
        : codexTurnIdByMessageId.get(message.id);
    const nativeProviderTurnId =
      mappedTurnId ??
      (message.id === target?.id
        ? args.claudeLastAssistantMessageId
        : undefined);
    return {
      ...message,
      id,
      isStreaming: false,
      nativeProviderSessionId: args.nativeSessionId,
      nativeProviderTurnId,
    };
  });

  return { messages, clonedTargetMessageId };
}

export function createConversationThreadActions(args: {
  set: StoreSet;
  get: StoreGet;
  runScriptHookInBackground: (args: {
    workspaceId: string;
    trigger: ScriptTrigger;
    taskId?: string;
    taskTitle?: string;
    turnId?: string;
  }) => void;
  incrementWorkspaceSnapshotVersion: (
    state: Pick<AppState, "workspaceSnapshotVersion">,
  ) => number;
}): ConversationThreadActions {
  const {
    set,
    get,
    runScriptHookInBackground,
    incrementWorkspaceSnapshotVersion,
  } = args;

  const rollingBack = new Set<string>();
  const actions: ConversationThreadActions = {
    createTaskFromHandoffItems: async ({ taskId, workspaceId, revision, sections }) => {
      const source = get().tasks.find((task) => task.id === taskId);
      if (!source || get().activeWorkspaceId !== workspaceId) {
        return failure(i18n.t("session:handoffFollowUp.sourceGone"));
      }
      // Read the saved record again: the items go in only as the person saw them.
      const record = await useTaskHandoffStore.getState().load(workspaceId, taskId).catch(() => null);
      if (!record || record.revision !== revision) {
        return failure(i18n.t("session:handoffFollowUp.recordChanged"));
      }
      const text = buildHandoffFollowUpDraft({ record, sections, source: { workspaceId, taskId, title: source.title } });
      if (!text) return failure(i18n.t("session:handoffFollowUp.nothingChosen"));
      // Navigation or deletion during the read wins.
      if (get().activeWorkspaceId !== workspaceId || !get().tasks.some((task) => task.id === taskId)) {
        return failure(i18n.t("session:handoffFollowUp.sourceGone"));
      }
      get().createTask({ title: i18n.t("session:handoffFollowUp.taskTitle", { title: source.title }) });
      const nextTaskId = get().activeTaskId;
      if (!nextTaskId || nextTaskId === taskId) return failure(i18n.t("session:handoffFollowUp.createFailed"));
      get().updatePromptDraft({ taskId: nextTaskId, patch: { text } });
      set((state) => ({ promptFocusNonce: state.promptFocusNonce + 1 }));
      return { ok: true, detail: i18n.t("session:handoffFollowUp.created"), taskId: nextTaskId };
    },
    sendForkResultToOriginal: async ({ taskId }) => {
      const before = get();
      const fork = before.tasks.find((task) => task.id === taskId);
      const parent = fork?.forkParent;
      if (!fork || !parent || parent.workspaceId !== before.activeWorkspaceId ||
          !before.tasks.some((task) => task.id === parent.taskId)) {
        return failure(i18n.t("app:forkReturn.originalUnavailable"));
      }
      if (before.activeTurnIdsByTask[taskId]) return failure(i18n.t("app:forkReturn.waitForResult"));
      const messages = await loadCompleteTaskMessages({ state: before, taskId, workspaceId: parent.workspaceId });
      const answer = messages.findLast((message) => message.role === "assistant");
      if (!answer?.content.trim() || answer.isStreaming) return failure(i18n.t("app:forkReturn.waitForResult"));
      // Recheck after the history read: navigation, deletion and a new turn win.
      const current = get();
      if (current.activeWorkspaceId !== parent.workspaceId || !current.tasks.some((task) => task.id === parent.taskId)) {
        return failure(i18n.t("app:forkReturn.originalUnavailable"));
      }
      if (current.activeTurnIdsByTask[taskId]) return failure(i18n.t("app:forkReturn.waitForResult"));
      const draft = current.promptDraftByTask[parent.taskId];
      const attachments = draft?.attachments ?? [];
      const alreadyAttached = attachments.some((attachment) => attachment.kind === "task-context" && attachment.taskId === taskId);
      if (!alreadyAttached && attachments.filter((attachment) => attachment.kind === "task-context").length >= MAX_ATTACHED_TASKS) {
        return failure(i18n.t("app:forkReturn.attachmentLimit"));
      }
      const link = `stave://workspace/${encodeURIComponent(parent.workspaceId)}/task/${encodeURIComponent(taskId)}`;
      const summary = answer.content.trim().slice(0, 6_000);
      const quote = `${i18n.t("app:forkReturn.summary", { title: fork.title })}\n${link}\n\n${summary}`;
      get().updatePromptDraft({ taskId: parent.taskId, patch: {
        text: appendQuotedAnswer(draft?.text ?? "", quote),
        attachments: alreadyAttached ? attachments : [...attachments, createTaskContextAttachment({
          taskId, workspaceId: parent.workspaceId, title: fork.title, scope: "conversation",
        })],
      } });
      get().selectTask({ taskId: parent.taskId, allowArchived: true });
      useTaskReviewModeStore.getState().showConversation(parent.taskId);
      set((state) => ({ promptFocusNonce: state.promptFocusNonce + 1 }));
      return { ok: true, detail: i18n.t("app:forkReturn.prepared"), taskId: parent.taskId };
    },
    forkConversationFromMessage: async ({ taskId, messageId }) => {
      const stateBefore = get();
      const sourceTask = stateBefore.tasks.find((task) => task.id === taskId);
      if (!sourceTask) {
        return failure(i18n.t("app:threadActions.sourceGone"));
      }
      const workspaceId =
        stateBefore.taskWorkspaceIdById[taskId] ??
        stateBefore.activeWorkspaceId;
      if (!workspaceId) {
        return failure(i18n.t("app:threadActions.noWorkspace"));
      }

      const completeMessages = await loadCompleteTaskMessages({
        state: stateBefore,
        taskId,
        workspaceId,
      });
      const targetIndex = completeMessages.findIndex(
        (message) => message.id === messageId,
      );
      const target = completeMessages[targetIndex];
      if (
        !target ||
        target.role !== "assistant" ||
        (target.providerId !== "claude-code" && target.providerId !== "codex")
      ) {
        return failure(i18n.t("app:threadActions.responseMissing"));
      }

      const accountProfileId = target.nativeAccountProfileId ?? SYSTEM_ACCOUNT_PROFILE_ID;
      const accountOptions = { ...(target.providerId === "claude-code" ? { claudeAccountProfileId: accountProfileId } : { codexAccountProfileId: accountProfileId }), claudeBinaryPath: stateBefore.settings.claudeBinaryPath || undefined, codexBinaryPath: stateBefore.settings.codexBinaryPath || undefined };
      const providerSession = stateBefore.providerSessionByTask[taskId];
      const actionState = buildConversationTurnActionStateByMessageId({
        messages: completeMessages,
        providerSession,
        hasActiveTurn: Boolean(stateBefore.activeTurnIdsByTask[taskId]),
      }).get(messageId)?.fork;
      if (!actionState?.enabled) {
        return failure(actionState?.reason ?? i18n.t("app:threadActions.forkUnavailable"));
      }
      const sessionCursor = getProviderSessionCursor({
        accountProfileId,
        sessions: providerSession,
        providerId: target.providerId,
      });
      if (!sessionCursor || !target.nativeProviderTurnId) {
        return failure(i18n.t("app:threadActions.noTurnMetadata"));
      }

      const nextTaskId = crypto.randomUUID();
      const nextTaskTitle = i18n.t("app:threadActions.forkTitle", { title: sourceTask.title });
      const nativeSessionTitle = toProviderSessionTitle(nextTaskTitle);
      const cwd = getWorkspaceCwd({ state: stateBefore, workspaceId });
      let nativeSessionId = "";
      let claudeMessageIdMap: Record<string, string> | undefined;
      let claudeLastAssistantMessageId: string | undefined;
      let codexTurnIds: string[] | undefined;

      if (target.providerId === "claude-code") {
        const forkClaudeSession = window.api?.provider?.forkClaudeSession;
        if (!forkClaudeSession) {
          return failure(i18n.t("app:threadActions.claudeForkUnavailable"));
        }
        const result = await forkClaudeSession({
          runtimeOptions: accountOptions,
          sessionId: sessionCursor.nativeSessionId,
          upToMessageId: target.nativeProviderTurnId,
          title: nativeSessionTitle,
          ...(cwd ? { cwd } : {}),
        });
        if (!result.ok || !result.sessionId) {
          return failure(result.detail);
        }
        nativeSessionId = result.sessionId;
        claudeMessageIdMap = result.messageIdMap;
        claudeLastAssistantMessageId = result.lastAssistantMessageId;
      } else {
        const forkCodexThread = window.api?.provider?.forkCodexThread;
        if (!forkCodexThread) {
          return failure(i18n.t("app:threadActions.codexForkUnavailable"));
        }
        const result = await forkCodexThread({
          threadId: sessionCursor.nativeSessionId,
          lastTurnId: target.nativeProviderTurnId,
          runtimeOptions: accountOptions,
        });
        if (!result.ok || !result.threadId) {
          return failure(result.detail);
        }
        nativeSessionId = result.threadId;
        codexTurnIds = result.turnIds;
      }

      const cloned = cloneForkMessages({
        messages: completeMessages,
        targetIndex,
        providerId: target.providerId,
        sourceNativeSessionId: sessionCursor.nativeSessionId,
        accountProfileId,
        nativeSessionId,
        claudeMessageIdMap,
        claudeLastAssistantMessageId,
        codexTurnIds,
      });
      if (!cloned.clonedTargetMessageId) {
        return failure(i18n.t("app:threadActions.localForkFailed"));
      }
      const forkedTask: Task = {
        ...sourceTask,
        id: nextTaskId,
        parentTaskId: null,
        forkParent: { taskId, workspaceId, messageId },
        title: nextTaskTitle,
        provider: target.providerId,
        titleManuallySet: true,
        updatedAt: buildRecentTimestamp(),
        unread: false,
        archivedAt: null,
        controlMode: "interactive",
        controlOwner: "stave",
      };

      set((state) => ({
        tasks: [forkedTask, ...state.tasks],
        activeTaskId: nextTaskId,
        activeAppSurface: WORKSPACE_APP_SURFACE,
        activeSurface: { kind: "task", taskId: nextTaskId },
        openTaskTabIds: state.openTaskTabIds.includes(nextTaskId)
          ? state.openTaskTabIds
          : [...state.openTaskTabIds, nextTaskId],
        messagesByTask: {
          ...state.messagesByTask,
          [nextTaskId]: cloned.messages,
        },
        messageCountByTask: {
          ...state.messageCountByTask,
          [nextTaskId]: cloned.messages.length,
        },
        nativeSessionReadyByTask: {
          ...state.nativeSessionReadyByTask,
          [nextTaskId]: true,
        },
        providerSessionByTask: {
          ...state.providerSessionByTask,
          [nextTaskId]: setProviderSessionEntry({ providerId: target.providerId as "codex" | "claude-code", accountProfileId,
            entry: { nativeSessionId, syncedThroughMessageId: cloned.clonedTargetMessageId },
          }),
        },
        providerGoalByTask: {
          ...state.providerGoalByTask,
          [nextTaskId]: null,
        },
        taskWorkspaceIdById: {
          ...state.taskWorkspaceIdById,
          [nextTaskId]: workspaceId,
        },
        workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
      }));

      runScriptHookInBackground({
        workspaceId,
        trigger: "task.created",
        taskId: nextTaskId,
        taskTitle: nextTaskTitle,
      });
      if (target.providerId === "codex") {
        void window.api?.provider
          ?.renameCodexThread?.({
            threadId: nativeSessionId,
            name: nativeSessionTitle,
          runtimeOptions: accountOptions,
          })
          .catch(() => {
            // The fork is already usable; native title sync is best-effort.
          });
      }
      await get().flushActiveWorkspaceSnapshot();

      return {
        ok: true,
        detail: i18n.t("notifications:conversationThreadActions.forkedTask", { provider: target.providerId === "codex" ? "Codex" : "Claude" }),
        taskId: nextTaskId,
      };
    },

    rollbackConversationToMessage: async (request) => {
      if (rollingBack.has(request.taskId)) return failure(i18n.t("app:threadActions.rollbackUnavailable"));
      rollingBack.add(request.taskId);
      try {
        return await rollback(request);
      } finally {
        rollingBack.delete(request.taskId);
      }
    },
  };

  const rollback: ConversationThreadActions["rollbackConversationToMessage"] = async ({ taskId, messageId }) => {
    const stateBefore = get();
    const workspaceId =
      stateBefore.taskWorkspaceIdById[taskId] ??
      stateBefore.activeWorkspaceId;
    if (!workspaceId) {
      return failure(i18n.t("app:threadActions.noWorkspace"));
    }
    const completeMessages = await loadCompleteTaskMessages({
      state: stateBefore,
      taskId,
      workspaceId,
    });
    const targetIndex = completeMessages.findIndex(
      (message) => message.id === messageId,
    );
    const target = completeMessages[targetIndex];
    if (!target || target.role !== "assistant") {
      return failure(i18n.t("app:threadActions.selectedResponseMissing"));
    }

    const current = get();
    if (current.activeTurnIdsByTask[taskId] ||
        current.messagesByTask[taskId] !== stateBefore.messagesByTask[taskId] ||
        current.providerSessionByTask[taskId] !== stateBefore.providerSessionByTask[taskId]) {
      return failure(i18n.t("app:threadActions.rollbackUnavailable"));
    }
    const accountProfileId = target.nativeAccountProfileId ?? SYSTEM_ACCOUNT_PROFILE_ID;
    const accountOptions = { ...(target.providerId === "claude-code" ? { claudeAccountProfileId: accountProfileId } : { codexAccountProfileId: accountProfileId }), claudeBinaryPath: stateBefore.settings.claudeBinaryPath || undefined, codexBinaryPath: stateBefore.settings.codexBinaryPath || undefined };
    const providerSession = stateBefore.providerSessionByTask[taskId];
    const actionState = buildConversationTurnActionStateByMessageId({
      messages: completeMessages,
      providerSession,
      hasActiveTurn: Boolean(stateBefore.activeTurnIdsByTask[taskId]),
    }).get(messageId)?.rollback;
    if (
      !actionState?.enabled ||
      actionState.rollbackTurnCount === undefined
    ) {
      return failure(
        actionState?.reason ?? i18n.t("app:threadActions.rollbackUnavailable"),
      );
    }
    const sessionCursor = getProviderSessionCursor({
      accountProfileId,
      sessions: providerSession,
      providerId: "codex",
    });
    const rollbackCodexThread = window.api?.provider?.rollbackCodexThread;
    if (!sessionCursor) {
      return failure(i18n.t("app:threadActions.codexRollbackUnavailable"));
    }

    if (actionState.rollbackTurnCount > 0) {
      if (!rollbackCodexThread) {
        return failure(i18n.t("app:threadActions.codexRollbackUnavailable"));
      }
      const result = await rollbackCodexThread({
        threadId: sessionCursor.nativeSessionId,
        numTurns: actionState.rollbackTurnCount,
        runtimeOptions: accountOptions,
      });
      if (!result.ok) {
        return failure(result.detail);
      }
    }

    const cleanupTask = window.api?.provider?.cleanupTask;
    if (cleanupTask) {
      try {
        await cleanupTask({ taskId });
      } catch (error) {
        console.warn("[conversation-rollback] Runtime cleanup failed", {
          taskId,
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const remainingMessages = completeMessages.slice(0, targetIndex + 1);
    const boundary = {
      workspaceId, taskId, messageId,
      expectedTail: completeMessages.slice(targetIndex + 1).map((message) => message.id),
    };
    try {
      await truncateTaskMessagesAfter(boundary).catch(() => truncateTaskMessagesAfter(boundary));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (actionState.rollbackTurnCount === 0) return failure(detail);

      // The remote mutation already succeeded. Never resume its stale cursor
      // or discard local messages on the strength of that response alone.
      set((state) => {
        const sessions = state.providerSessionByTask[taskId];
        const cursor = getProviderSessionCursor({ sessions, providerId: "codex", accountProfileId });
        if (cursor?.nativeSessionId !== sessionCursor.nativeSessionId) return state;
        return {
          providerSessionByTask: {
            ...state.providerSessionByTask,
            [taskId]: removeProviderSessionEntry({ sessions, providerId: "codex", accountProfileId }),
          },
          nativeSessionReadyByTask: { ...state.nativeSessionReadyByTask, [taskId]: false },
          workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
        };
      });
      try {
        await get().flushActiveWorkspaceSnapshot();
      } catch (snapshotError) {
        return failure(i18n.t("app:threadActions.persistenceFailure", { detail: String(snapshotError) }));
      }
      return failure(i18n.t("app:threadActions.persistenceFailure", { detail }));
    }

    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === taskId
          ? {
              ...task,
              provider: "codex",
              updatedAt: buildRecentTimestamp(),
            }
          : task,
      ),
      messagesByTask: {
        ...state.messagesByTask,
        [taskId]: trimLoadedTaskMessages({ messages: remainingMessages }),
      },
      messageCountByTask: {
        ...state.messageCountByTask,
        [taskId]: remainingMessages.length,
      },
      providerSessionByTask: {
        ...state.providerSessionByTask,
        // Rewind replaces the task's sessions, including every prior native cursor.
        [taskId]: setProviderSessionEntry({ providerId: "codex", accountProfileId,
          entry: { nativeSessionId: sessionCursor.nativeSessionId, syncedThroughMessageId: messageId },
        }),
      },
      providerGoalByTask: {
        ...state.providerGoalByTask,
        [taskId]: null,
      },
      nativeSessionReadyByTask: {
        ...state.nativeSessionReadyByTask,
        [taskId]: true,
      },
      workspaceSnapshotVersion: incrementWorkspaceSnapshotVersion(state),
    }));
    await get().flushActiveWorkspaceSnapshot();

    return {
      ok: true,
      detail:
        actionState.rollbackTurnCount > 0
          ? i18n.t("notifications:conversationThreadActions.rolledBack", { count: actionState.rollbackTurnCount })
          : i18n.t("notifications:appStoreConversationThreadActions.returnedTheTaskToThisCodexResponseWorkspaceFilesWereNotChanged"),
    };
  };
  return actions;
}
