import { normalizeMcpAppTabs, type WorkspaceMcpAppTab } from "@/lib/panes/mcp-app-tab";
import { createAcknowledgedWriteQueue } from "@/lib/acknowledged-write-queue";
import { setWorkspaceSaveFailure } from "@/store/workspace-save-status";
import { type PersistedTurnSummary } from "@/lib/db/turns.db";
import {
  type TaskProviderSessionState,
  type WorkspaceShell,
  type WorkspaceSnapshot,
  loadWorkspaceShellLite,
  upsertWorkspace,
} from "@/lib/db/workspaces.db";
import {
  normalizeLensTabs,
  normalizeOpenTaskTabIds,
  normalizePaneDockLayout,
  normalizePaneTabMeta,
  type PaneDockLayout,
  type PaneTabMeta,
  type WorkspaceLensTab,
} from "@/lib/panes/types";
import type {
  WorkspaceActiveSurface,
  WorkspaceCliSessionTab,
  WorkspaceTerminalTab,
} from "@/lib/terminal/types";
import { isDelegatedTask, isTaskArchived, isTaskManaged, normalizeTaskControl } from "@/lib/tasks";
import { normalizeMessagesForSnapshot } from "@/lib/task-context/message-normalization";
import {
  createEmptyWorkspaceInformation,
  type WorkspaceInformationState,
} from "@/lib/workspace-information";
import type { ProviderGoalSnapshot } from "@/lib/providers/provider.types";
import { getProviderSessionId } from "@/lib/providers/provider-sessions";
import { normalizeGitGraphEditorTabs } from "@/lib/git-graph/presentation";
import { interruptPendingToolInteractionsInMessages } from "@/store/provider-message.utils";
import type { ChatMessage, EditorTab, PromptDraft, Task } from "@/types/chat";
import type { ReviewComment } from "@/types/review";

export const starterWorkspaceId = "base";
export const defaultWorkspaceName = "Default Workspace";
export const INTERRUPTED_TURN_NOTICE =
  "Generation interrupted because Stave was closed before this turn completed.";
export const WORKSPACE_SWITCH_TURN_NOTICE =
  "Generation interrupted because you switched workspaces before this turn completed.";

export interface WorkspaceSessionState {
  activeTaskId: string;
  tasks: Task[];
  messagesByTask: Record<string, ChatMessage[]>;
  messageCountByTask: Record<string, number>;
  promptDraftByTask: Record<string, PromptDraft>;
  reviewCommentsByTask: Record<string, ReviewComment[] | undefined>;
  workspaceInformation: WorkspaceInformationState;
  editorTabs: EditorTab[];
  activeEditorTabId: string | null;
  terminalTabs: WorkspaceTerminalTab[];
  activeTerminalTabId: string | null;
  terminalDocked: boolean;
  cliSessionTabs: WorkspaceCliSessionTab[];
  activeCliSessionTabId: string | null;
  activeSurface: WorkspaceActiveSurface;
  openTaskTabIds: string[];
  lensTabs: WorkspaceLensTab[];
  mcpAppTabs: WorkspaceMcpAppTab[];
  paneTabMeta: Record<string, PaneTabMeta>;
  dockLayout: PaneDockLayout | null;
  activeTurnIdsByTask: Record<string, string | undefined>;
  providerSessionByTask: Record<string, TaskProviderSessionState>;
  providerGoalByTask: Record<string, ProviderGoalSnapshot | null | undefined>;
  nativeSessionReadyByTask: Record<string, boolean>;
}

export function createEmptyWorkspaceState() {
  return {
    activeTaskId: "",
    tasks: [] as Task[],
    messagesByTask: {} as Record<string, ChatMessage[]>,
    messageCountByTask: {} as Record<string, number>,
    promptDraftByTask: {} as Record<string, PromptDraft>,
    reviewCommentsByTask: {} as Record<string, ReviewComment[] | undefined>,
    workspaceInformation: createEmptyWorkspaceInformation(),
    editorTabs: [] as EditorTab[],
    activeEditorTabId: null as string | null,
    terminalTabs: [] as WorkspaceTerminalTab[],
    activeTerminalTabId: null as string | null,
    terminalDocked: false,
    cliSessionTabs: [] as WorkspaceCliSessionTab[],
    activeCliSessionTabId: null as string | null,
    activeSurface: { kind: "task", taskId: "" } as WorkspaceActiveSurface,
    openTaskTabIds: [] as string[],
    lensTabs: [] as WorkspaceLensTab[],
    mcpAppTabs: [] as WorkspaceMcpAppTab[],
    paneTabMeta: {} as Record<string, PaneTabMeta>,
    dockLayout: null as PaneDockLayout | null,
    providerSessionByTask: {} as Record<string, TaskProviderSessionState>,
    providerGoalByTask: {} as Record<
      string,
      ProviderGoalSnapshot | null | undefined
    >,
  };
}

function normalizeTerminalState(args: {
  tasks: Task[];
  terminalTabs: WorkspaceTerminalTab[];
  activeTerminalTabId: string | null;
}) {
  const activeTaskIds = new Set(
    args.tasks.filter((task) => !isTaskArchived(task)).map((task) => task.id),
  );
  const seenTabIds = new Set<string>();
  const terminalTabs = args.terminalTabs
    .filter((tab) => {
      if (seenTabIds.has(tab.id)) {
        return false;
      }
      seenTabIds.add(tab.id);
      return true;
    })
    .map((tab) => ({
      ...tab,
      linkedTaskId:
        tab.linkedTaskId && activeTaskIds.has(tab.linkedTaskId)
          ? tab.linkedTaskId
          : null,
    }));
  const activeTerminalTabId = terminalTabs.some(
    (tab) => tab.id === args.activeTerminalTabId,
  )
    ? args.activeTerminalTabId
    : null;

  return {
    terminalTabs,
    activeTerminalTabId,
  };
}

function normalizeCliSessionState(args: {
  tasks: Task[];
  cliSessionTabs: WorkspaceCliSessionTab[];
  activeCliSessionTabId: string | null;
}) {
  const activeTaskIds = new Set(
    args.tasks.filter((task) => !isTaskArchived(task)).map((task) => task.id),
  );
  const seenTabIds = new Set<string>();
  const cliSessionTabs = args.cliSessionTabs
    .filter((tab) => {
      if (seenTabIds.has(tab.id)) {
        return false;
      }
      seenTabIds.add(tab.id);
      return true;
    })
    .map((tab) => ({
      ...tab,
      linkedTaskId:
        tab.linkedTaskId && activeTaskIds.has(tab.linkedTaskId)
          ? tab.linkedTaskId
          : null,
    }));
  const activeCliSessionTabId = cliSessionTabs.some(
    (tab) => tab.id === args.activeCliSessionTabId,
  )
    ? args.activeCliSessionTabId
    : null;

  return {
    cliSessionTabs,
    activeCliSessionTabId,
  };
}

/**
 * Normalizes the universal pane/tab collections against the loaded workspace
 * entities. Legacy snapshots (no `openTaskTabIds` field) default to "all
 * non-archived tasks open"; an explicit empty array is preserved as-is.
 */
function normalizePaneState(args: {
  tasks: Task[];
  rawOpenTaskTabIds: unknown;
  rawLensTabs: unknown;
  rawMcpAppTabs: unknown;
  rawPaneTabMeta: unknown;
  rawDockLayout: unknown;
}) {
  const activeTaskIds = args.tasks
    .filter((task) => !isTaskArchived(task))
    .map((task) => task.id);
  const validTaskIds = new Set(args.tasks.map((task) => task.id));
  const openTaskTabIds = Array.isArray(args.rawOpenTaskTabIds)
    ? normalizeOpenTaskTabIds(args.rawOpenTaskTabIds, validTaskIds)
    : activeTaskIds;

  return {
    openTaskTabIds,
    lensTabs: normalizeLensTabs(args.rawLensTabs),
    mcpAppTabs: normalizeMcpAppTabs(args.rawMcpAppTabs, validTaskIds),
    paneTabMeta: normalizePaneTabMeta(args.rawPaneTabMeta),
    dockLayout: normalizePaneDockLayout(args.rawDockLayout),
  };
}

function ensureActiveTaskTabOpen(args: {
  openTaskTabIds: string[];
  activeSurface: WorkspaceActiveSurface;
}) {
  if (
    args.activeSurface.kind !== "task" ||
    !args.activeSurface.taskId ||
    args.openTaskTabIds.includes(args.activeSurface.taskId)
  ) {
    return args.openTaskTabIds;
  }
  return [...args.openTaskTabIds, args.activeSurface.taskId];
}

function resolveActiveSurface(args: {
  tasks: Task[];
  activeTaskId: string;
  openTaskTabIds: string[];
  cliSessionTabs: WorkspaceCliSessionTab[];
  activeCliSessionTabId: string | null;
  activeSurface: WorkspaceActiveSurface;
  lensTabs?: WorkspaceLensTab[];
  mcpAppTabs?: WorkspaceMcpAppTab[];
  terminalTabs?: WorkspaceTerminalTab[];
  editorTabs?: EditorTab[];
}) {
  // A task surface can only be active while its tab is open. Closing every task
  // tab is a state the user can reach at runtime (`reduceCloseTaskTab` clears
  // `activeTaskId`), so an explicitly empty tab set must not be repaired by
  // reopening an arbitrary task on the next load.
  const hasTask = (taskId: string) =>
    args.openTaskTabIds.includes(taskId) &&
    args.tasks.some((task) => task.id === taskId);
  const hasCliSession = (cliSessionTabId: string) =>
    args.cliSessionTabs.some((tab) => tab.id === cliSessionTabId);

  if (
    args.activeSurface.kind === "task" &&
    hasTask(args.activeSurface.taskId)
  ) {
    return args.activeSurface;
  }
  if (
    args.activeSurface.kind === "cli-session" &&
    hasCliSession(args.activeSurface.cliSessionTabId)
  ) {
    return args.activeSurface;
  }
  if (args.activeSurface.kind === "compare-run") {
    return args.activeSurface;
  }
  if (args.activeSurface.kind === "mcp-app") {
    const { viewId } = args.activeSurface;
    if (args.mcpAppTabs?.some((tab) => tab.reference.viewId === viewId)) return args.activeSurface;
  }
  if (args.activeSurface.kind === "lens") {
    const lensSessionId = args.activeSurface.lensSessionId;
    if ((args.lensTabs ?? []).some((tab) => tab.id === lensSessionId)) {
      return args.activeSurface;
    }
  }
  if (args.activeSurface.kind === "terminal") {
    const terminalTabId = args.activeSurface.terminalTabId;
    if ((args.terminalTabs ?? []).some((tab) => tab.id === terminalTabId)) {
      return args.activeSurface;
    }
  }
  if (args.activeSurface.kind === "editor") {
    const editorTabId = args.activeSurface.editorTabId;
    if ((args.editorTabs ?? []).some((tab) => tab.id === editorTabId)) {
      return args.activeSurface;
    }
  }

  if (hasTask(args.activeTaskId)) {
    return {
      kind: "task",
      taskId: args.activeTaskId,
    } satisfies WorkspaceActiveSurface;
  }

  if (args.activeCliSessionTabId && hasCliSession(args.activeCliSessionTabId)) {
    return {
      kind: "cli-session",
      cliSessionTabId: args.activeCliSessionTabId,
    } satisfies WorkspaceActiveSurface;
  }

  const fallbackTaskId =
    args.openTaskTabIds.find((taskId) => hasTask(taskId)) ?? "";
  if (fallbackTaskId) {
    return {
      kind: "task",
      taskId: fallbackTaskId,
    } satisfies WorkspaceActiveSurface;
  }

  const fallbackCliSessionId = args.cliSessionTabs[0]?.id ?? "";
  if (fallbackCliSessionId) {
    return {
      kind: "cli-session",
      cliSessionTabId: fallbackCliSessionId,
    } satisfies WorkspaceActiveSurface;
  }

  return { kind: "task", taskId: "" } satisfies WorkspaceActiveSurface;
}

function resolveActiveTaskId(args: {
  tasks: Task[];
  activeTaskId: string;
  openTaskTabIds: string[];
}) {
  const isOpenLiveTask = (taskId: string) =>
    args.openTaskTabIds.includes(taskId) &&
    args.tasks.some((task) => task.id === taskId);
  if (isOpenLiveTask(args.activeTaskId)) {
    return args.activeTaskId;
  }

  // No open task tab means the workspace was left with nothing open; keep it
  // that way instead of selecting a task the user already closed.
  return args.openTaskTabIds.find((taskId) => isOpenLiveTask(taskId)) ?? "";
}

export function buildNativeSessionReadyByTask(args: {
  tasks: Task[];
  providerSessionByTask: Record<string, TaskProviderSessionState>;
}) {
  const next: Record<string, boolean> = {};

  for (const task of args.tasks) {
    const providerSession = args.providerSessionByTask[task.id];
    // stave has no native conversation of its own; treat as not ready
    next[task.id] = Boolean(
      getProviderSessionId({
        sessions: providerSession,
        providerId: task.provider,
      }),
    );
  }

  return next;
}

function buildMessageId(args: { taskId: string; count: number }) {
  return `${args.taskId}-m-${args.count + 1}`;
}

function buildRecentTimestamp() {
  return new Date().toISOString();
}

function hasInterruptedTurnNotice(messages: ChatMessage[]) {
  return messages.some(
    (message) =>
      message.role === "assistant" &&
      message.parts.some(
        (part) =>
          part.type === "system_event" &&
          part.content === INTERRUPTED_TURN_NOTICE,
      ),
  );
}

function createInterruptedTurnNoticeMessage(args: {
  taskId: string;
  count: number;
}): ChatMessage {
  const timestamp = buildRecentTimestamp();
  return {
    id: buildMessageId({ taskId: args.taskId, count: args.count }),
    role: "assistant",
    model: "system",
    providerId: "user",
    content: INTERRUPTED_TURN_NOTICE,
    startedAt: timestamp,
    completedAt: timestamp,
    isStreaming: false,
    parts: [
      {
        type: "system_event",
        content: INTERRUPTED_TURN_NOTICE,
      },
    ],
  };
}

export function appendInterruptedTurnNotices(args: {
  tasks?: readonly Pick<Task, "id" | "controlMode" | "parentTaskId">[];
  messagesByTask: Record<string, ChatMessage[]>;
  latestTurns?: PersistedTurnSummary[];
  messageCountByTask?: Record<string, number>;
}) {
  const latestTurns = args.latestTurns ?? [];
  if (latestTurns.length === 0) {
    return args.messagesByTask;
  }

  let changed = false;
  const nextMessagesByTask = { ...args.messagesByTask };
  const hostOwnedTaskIds = new Set(
    args.tasks?.filter((task) => isTaskManaged(task) || isDelegatedTask(task)).map((task) => task.id),
  );

  for (const turn of latestTurns) {
    if (turn.completedAt !== null || hostOwnedTaskIds.has(turn.taskId)) {
      continue;
    }

    const currentMessages = nextMessagesByTask[turn.taskId] ?? [];
    const interruptedMessages = interruptPendingToolInteractionsInMessages({
      messages: currentMessages,
      preserveAsync: true,
    });
    const alreadyInterrupted = hasInterruptedTurnNotice(interruptedMessages);
    if (alreadyInterrupted && interruptedMessages === currentMessages) {
      continue;
    }

    nextMessagesByTask[turn.taskId] = alreadyInterrupted
      ? interruptedMessages
      : [
          ...interruptedMessages,
          createInterruptedTurnNoticeMessage({
            taskId: turn.taskId,
            // Anchor to the durable total; `interruptedMessages` may be a tail window.
            count: Math.max(
              interruptedMessages.length,
              args.messageCountByTask?.[turn.taskId] ?? 0,
            ),
          }),
        ];
    changed = true;
  }

  return changed ? nextMessagesByTask : args.messagesByTask;
}

function hasSystemNotice(args: { messages: ChatMessage[]; notice: string }) {
  return args.messages.some(
    (message) =>
      message.role === "assistant" &&
      message.parts.some(
        (part) => part.type === "system_event" && part.content === args.notice,
      ),
  );
}

function createSystemNoticeMessage(args: {
  taskId: string;
  count: number;
  notice: string;
}): ChatMessage {
  return {
    id: buildMessageId({ taskId: args.taskId, count: args.count }),
    role: "assistant",
    model: "system",
    providerId: "user",
    content: args.notice,
    isStreaming: false,
    parts: [
      {
        type: "system_event",
        content: args.notice,
      },
    ],
  };
}

export function interruptActiveTaskTurns(args: {
  tasks: Task[];
  messagesByTask: Record<string, ChatMessage[]>;
  activeTurnIdsByTask: Record<string, string | undefined>;
  notice: string;
  messageCountByTask?: Record<string, number>;
}) {
  const interruptedTaskIds: string[] = [];
  let messagesChanged = false;
  let turnsChanged = false;
  const nextMessagesByTask = { ...args.messagesByTask };
  const nextActiveTurnIdsByTask = { ...args.activeTurnIdsByTask };

  for (const task of args.tasks) {
    if (!args.activeTurnIdsByTask[task.id]) {
      continue;
    }

    interruptedTaskIds.push(task.id);
    if (nextActiveTurnIdsByTask[task.id] !== undefined) {
      nextActiveTurnIdsByTask[task.id] = undefined;
      turnsChanged = true;
    }

    const currentMessages = nextMessagesByTask[task.id] ?? [];
    const interruptedMessages = interruptPendingToolInteractionsInMessages({
      messages: currentMessages,
    });
    let taskMessagesChanged = interruptedMessages !== currentMessages;
    const finalizedMessages = interruptedMessages.map((message) =>
      message.isStreaming
        ? {
            ...message,
            completedAt: message.completedAt ?? buildRecentTimestamp(),
            isStreaming: false,
          }
        : message,
    );
    if (
      finalizedMessages.some(
        (message, index) => message !== interruptedMessages[index],
      )
    ) {
      taskMessagesChanged = true;
    }

    const hasNotice = hasSystemNotice({
      messages: finalizedMessages,
      notice: args.notice,
    });
    const nextMessages = hasNotice
      ? finalizedMessages
      : [
          ...finalizedMessages,
          createSystemNoticeMessage({
            taskId: task.id,
            // Anchor to the durable total; `finalizedMessages` may be a tail window.
            count: Math.max(
              finalizedMessages.length,
              args.messageCountByTask?.[task.id] ?? 0,
            ),
            notice: args.notice,
          }),
        ];

    if (!hasNotice || taskMessagesChanged) {
      nextMessagesByTask[task.id] = nextMessages;
      messagesChanged = true;
    }
  }

  return {
    interruptedTaskIds,
    messagesByTask: messagesChanged ? nextMessagesByTask : args.messagesByTask,
    activeTurnIdsByTask: turnsChanged
      ? nextActiveTurnIdsByTask
      : args.activeTurnIdsByTask,
  };
}

export function buildWorkspaceSessionState(args: {
  snapshot: WorkspaceSnapshot | null;
  latestTurns?: PersistedTurnSummary[];
  appendInterruptedNotices?: boolean;
}): WorkspaceSessionState {
  const empty = createEmptyWorkspaceState();
  // Every persisted task row hydrates, delegated children included. Hiding a
  // child from workspace-level listings is a rendering decision made by
  // `isDelegatedTask`, not a reason to drop its state on load — its
  // messages and provider session have to survive for the child to be openable.
  const tasks = (args.snapshot?.tasks ?? empty.tasks).map(normalizeTaskControl);
  const providerSessionByTask =
    args.snapshot?.providerSessionByTask ?? empty.providerSessionByTask;
  const messagesByTask = args.appendInterruptedNotices
    ? appendInterruptedTurnNotices({
        tasks,
        messagesByTask: args.snapshot?.messagesByTask ?? empty.messagesByTask,
        latestTurns: args.latestTurns,
      })
    : (args.snapshot?.messagesByTask ?? empty.messagesByTask);
  const messageCountByTask = Object.fromEntries(
    Object.entries(messagesByTask).map(
      ([taskId, messages]) => [taskId, messages.length] as const,
    ),
  ) as Record<string, number>;
  const editorTabs = normalizeGitGraphEditorTabs(
    args.snapshot?.editorTabs ?? empty.editorTabs,
  );
  const requestedActiveEditorTabId =
    args.snapshot?.activeEditorTabId ?? empty.activeEditorTabId;
  const activeEditorTabId = editorTabs.some(
    (tab) => tab.id === requestedActiveEditorTabId,
  )
    ? requestedActiveEditorTabId
    : (editorTabs[0]?.id ?? null);
  const normalizedTerminalState = normalizeTerminalState({
    tasks,
    terminalTabs: args.snapshot?.terminalTabs ?? empty.terminalTabs,
    activeTerminalTabId:
      args.snapshot?.activeTerminalTabId ?? empty.activeTerminalTabId,
  });
  const normalizedCliSessionState = normalizeCliSessionState({
    tasks,
    cliSessionTabs: args.snapshot?.cliSessionTabs ?? empty.cliSessionTabs,
    activeCliSessionTabId:
      args.snapshot?.activeCliSessionTabId ?? empty.activeCliSessionTabId,
  });
  const activeTurnIdsByTask = Object.fromEntries(
    (args.latestTurns ?? [])
      .filter((turn) => !turn.completedAt)
      .map((turn) => [turn.taskId, turn.id] as const),
  ) as Record<string, string | undefined>;
  const paneState = normalizePaneState({
    tasks,
    rawOpenTaskTabIds: args.snapshot?.openTaskTabIds,
    rawLensTabs: args.snapshot?.lensTabs,
    rawMcpAppTabs: args.snapshot?.mcpAppTabs,
    rawPaneTabMeta: args.snapshot?.paneTabMeta,
    rawDockLayout: args.snapshot?.dockLayout,
  });
  const activeTaskId = resolveActiveTaskId({
    tasks,
    activeTaskId: args.snapshot?.activeTaskId ?? empty.activeTaskId,
    openTaskTabIds: paneState.openTaskTabIds,
  });
  const activeSurface = resolveActiveSurface({
    tasks,
    activeTaskId,
    openTaskTabIds: paneState.openTaskTabIds,
    cliSessionTabs: normalizedCliSessionState.cliSessionTabs,
    activeCliSessionTabId: normalizedCliSessionState.activeCliSessionTabId,
    activeSurface: args.snapshot?.activeSurface ?? {
      kind: "task",
      taskId: activeTaskId,
    },
    lensTabs: paneState.lensTabs,
    mcpAppTabs: paneState.mcpAppTabs,
    terminalTabs: normalizedTerminalState.terminalTabs,
    editorTabs,
  });

  return {
    activeTaskId,
    tasks,
    messagesByTask,
    messageCountByTask,
    promptDraftByTask:
      args.snapshot?.promptDraftByTask ?? empty.promptDraftByTask,
    reviewCommentsByTask:
      args.snapshot?.reviewCommentsByTask ?? empty.reviewCommentsByTask,
    workspaceInformation:
      args.snapshot?.workspaceInformation ?? empty.workspaceInformation,
    editorTabs,
    activeEditorTabId,
    terminalTabs: normalizedTerminalState.terminalTabs,
    activeTerminalTabId: normalizedTerminalState.activeTerminalTabId,
    terminalDocked: args.snapshot?.terminalDocked ?? false,
    cliSessionTabs: normalizedCliSessionState.cliSessionTabs,
    activeCliSessionTabId: normalizedCliSessionState.activeCliSessionTabId,
    activeSurface,
    openTaskTabIds: ensureActiveTaskTabOpen({
      openTaskTabIds: paneState.openTaskTabIds,
      activeSurface,
    }),
    lensTabs: paneState.lensTabs,
    mcpAppTabs: paneState.mcpAppTabs,
    paneTabMeta: paneState.paneTabMeta,
    dockLayout: paneState.dockLayout,
    activeTurnIdsByTask,
    providerSessionByTask,
    providerGoalByTask: empty.providerGoalByTask,
    nativeSessionReadyByTask: buildNativeSessionReadyByTask({
      tasks,
      providerSessionByTask,
    }),
  };
}

export function buildWorkspaceSessionStateFromShell(args: {
  shell: WorkspaceShell | null;
  messagesByTask?: Record<string, ChatMessage[]>;
  messageCountByTaskOverrides?: Record<string, number>;
  latestTurns?: PersistedTurnSummary[];
  appendInterruptedNotices?: boolean;
}): WorkspaceSessionState {
  const empty = createEmptyWorkspaceState();
  // As in `buildWorkspaceSessionState`: children hydrate like any other task
  // and are hidden at the listing layer, not dropped here.
  const tasks = (args.shell?.tasks ?? empty.tasks).map(normalizeTaskControl);
  const providerSessionByTask =
    args.shell?.providerSessionByTask ?? empty.providerSessionByTask;
  const loadedMessagesByTask = args.messagesByTask ?? empty.messagesByTask;
  const baseMessageCountByTask = {
    ...(args.shell?.messageCountByTask ?? empty.messageCountByTask),
    ...(args.messageCountByTaskOverrides ?? {}),
  };
  const messagesByTask = args.appendInterruptedNotices
    ? appendInterruptedTurnNotices({
        tasks,
        messagesByTask: loadedMessagesByTask,
        latestTurns: args.latestTurns,
        messageCountByTask: baseMessageCountByTask,
      })
    : loadedMessagesByTask;
  const messageCountByTask = { ...baseMessageCountByTask };
  for (const [taskId, messages] of Object.entries(messagesByTask)) {
    messageCountByTask[taskId] = Math.max(
      messageCountByTask[taskId] ?? 0,
      messages.length,
    );
  }
  const editorTabs = normalizeGitGraphEditorTabs(
    args.shell?.editorTabs ?? empty.editorTabs,
  );
  const requestedActiveEditorTabId =
    args.shell?.activeEditorTabId ?? empty.activeEditorTabId;
  const activeEditorTabId = editorTabs.some(
    (tab) => tab.id === requestedActiveEditorTabId,
  )
    ? requestedActiveEditorTabId
    : (editorTabs[0]?.id ?? null);
  const normalizedTerminalState = normalizeTerminalState({
    tasks,
    terminalTabs: args.shell?.terminalTabs ?? empty.terminalTabs,
    activeTerminalTabId:
      args.shell?.activeTerminalTabId ?? empty.activeTerminalTabId,
  });
  const normalizedCliSessionState = normalizeCliSessionState({
    tasks,
    cliSessionTabs: args.shell?.cliSessionTabs ?? empty.cliSessionTabs,
    activeCliSessionTabId:
      args.shell?.activeCliSessionTabId ?? empty.activeCliSessionTabId,
  });
  const activeTurnIdsByTask = Object.fromEntries(
    (args.latestTurns ?? [])
      .filter((turn) => !turn.completedAt)
      .map((turn) => [turn.taskId, turn.id] as const),
  ) as Record<string, string | undefined>;
  const paneState = normalizePaneState({
    tasks,
    rawOpenTaskTabIds: args.shell?.openTaskTabIds,
    rawLensTabs: args.shell?.lensTabs,
    rawMcpAppTabs: args.shell?.mcpAppTabs,
    rawPaneTabMeta: args.shell?.paneTabMeta,
    rawDockLayout: args.shell?.dockLayout,
  });
  const activeTaskId = resolveActiveTaskId({
    tasks,
    activeTaskId: args.shell?.activeTaskId ?? empty.activeTaskId,
    openTaskTabIds: paneState.openTaskTabIds,
  });
  const activeSurface = resolveActiveSurface({
    tasks,
    activeTaskId,
    openTaskTabIds: paneState.openTaskTabIds,
    cliSessionTabs: normalizedCliSessionState.cliSessionTabs,
    activeCliSessionTabId: normalizedCliSessionState.activeCliSessionTabId,
    activeSurface: args.shell?.activeSurface ?? {
      kind: "task",
      taskId: activeTaskId,
    },
    lensTabs: paneState.lensTabs,
    mcpAppTabs: paneState.mcpAppTabs,
    terminalTabs: normalizedTerminalState.terminalTabs,
    editorTabs,
  });

  return {
    activeTaskId,
    tasks,
    messagesByTask,
    messageCountByTask,
    promptDraftByTask: args.shell?.promptDraftByTask ?? empty.promptDraftByTask,
    reviewCommentsByTask:
      args.shell?.reviewCommentsByTask ?? empty.reviewCommentsByTask,
    workspaceInformation:
      args.shell?.workspaceInformation ?? empty.workspaceInformation,
    editorTabs,
    activeEditorTabId,
    terminalTabs: normalizedTerminalState.terminalTabs,
    activeTerminalTabId: normalizedTerminalState.activeTerminalTabId,
    terminalDocked: args.shell?.terminalDocked ?? false,
    cliSessionTabs: normalizedCliSessionState.cliSessionTabs,
    activeCliSessionTabId: normalizedCliSessionState.activeCliSessionTabId,
    activeSurface,
    openTaskTabIds: ensureActiveTaskTabOpen({
      openTaskTabIds: paneState.openTaskTabIds,
      activeSurface,
    }),
    lensTabs: paneState.lensTabs,
    mcpAppTabs: paneState.mcpAppTabs,
    paneTabMeta: paneState.paneTabMeta,
    dockLayout: paneState.dockLayout,
    activeTurnIdsByTask,
    providerSessionByTask,
    providerGoalByTask: empty.providerGoalByTask,
    nativeSessionReadyByTask: buildNativeSessionReadyByTask({
      tasks,
      providerSessionByTask,
    }),
  };
}

export function createWorkspaceSnapshot(args: {
  activeTaskId: string;
  tasks: Task[];
  messagesByTask: Record<string, ChatMessage[]>;
  promptDraftByTask: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
  workspaceInformation?: WorkspaceInformationState;
  editorTabs: EditorTab[];
  activeEditorTabId: string | null;
  terminalTabs: WorkspaceTerminalTab[];
  activeTerminalTabId: string | null;
  terminalDocked: boolean;
  cliSessionTabs: WorkspaceCliSessionTab[];
  activeCliSessionTabId: string | null;
  activeSurface: WorkspaceActiveSurface;
  /**
   * Universal pane/tab fields. When omitted the fields are left off the
   * snapshot entirely so load-time migration defaults apply (an explicit
   * empty array must survive as "user closed those tabs").
   */
  openTaskTabIds?: string[];
  lensTabs?: WorkspaceLensTab[];
  mcpAppTabs?: WorkspaceMcpAppTab[];
  paneTabMeta?: Record<string, PaneTabMeta>;
  dockLayout?: PaneDockLayout | null;
  providerSessionByTask: Record<string, TaskProviderSessionState>;
}) {
  return {
    activeTaskId: args.activeTaskId,
    tasks: args.tasks,
    messagesByTask: normalizeMessagesForSnapshot({
      messagesByTask: args.messagesByTask,
    }),
    promptDraftByTask: args.promptDraftByTask,
    ...(args.reviewCommentsByTask !== undefined
      ? { reviewCommentsByTask: args.reviewCommentsByTask }
      : {}),
    workspaceInformation:
      args.workspaceInformation ?? createEmptyWorkspaceInformation(),
    editorTabs: args.editorTabs,
    activeEditorTabId: args.activeEditorTabId,
    terminalTabs: args.terminalTabs,
    activeTerminalTabId: args.activeTerminalTabId,
    terminalDocked: args.terminalDocked,
    cliSessionTabs: args.cliSessionTabs,
    activeCliSessionTabId: args.activeCliSessionTabId,
    activeSurface: args.activeSurface,
    ...(args.openTaskTabIds !== undefined
      ? { openTaskTabIds: args.openTaskTabIds }
      : {}),
    ...(args.lensTabs !== undefined ? { lensTabs: args.lensTabs } : {}),
    ...(args.mcpAppTabs !== undefined ? { mcpAppTabs: args.mcpAppTabs } : {}),
    ...(args.paneTabMeta !== undefined
      ? { paneTabMeta: args.paneTabMeta }
      : {}),
    ...(args.dockLayout !== undefined ? { dockLayout: args.dockLayout } : {}),
    providerSessionByTask: args.providerSessionByTask,
  };
}

async function persistWorkspaceSnapshotNow(args: {
  creationOptions?: { initCommand?: string; useRootNodeModulesSymlink: boolean };
  workspaceId: string;
  workspaceName: string;
  activeTaskId: string;
  tasks: Task[];
  messagesByTask: Record<string, ChatMessage[]>;
  promptDraftByTask: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
  workspaceInformation?: WorkspaceInformationState;
  editorTabs: EditorTab[];
  activeEditorTabId: string | null;
  terminalTabs: WorkspaceTerminalTab[];
  activeTerminalTabId: string | null;
  terminalDocked: boolean;
  cliSessionTabs: WorkspaceCliSessionTab[];
  activeCliSessionTabId: string | null;
  activeSurface: WorkspaceActiveSurface;
  openTaskTabIds?: string[];
  lensTabs?: WorkspaceLensTab[];
  mcpAppTabs?: WorkspaceMcpAppTab[];
  paneTabMeta?: Record<string, PaneTabMeta>;
  dockLayout?: PaneDockLayout | null;
  providerSessionByTask: Record<string, TaskProviderSessionState>;
}) {
  const persistedShell = await loadWorkspaceShellLite({
    workspaceId: args.workspaceId,
  });
  const nextTaskIds = new Set(args.tasks.map((task) => task.id));
  const preservedTasks = (persistedShell?.tasks ?? []).filter(
    (task) => !nextTaskIds.has(task.id),
  );
  const mergedTasks =
    preservedTasks.length > 0 ? [...args.tasks, ...preservedTasks] : args.tasks;
  const mergedTaskIds = new Set(mergedTasks.map((task) => task.id));
  const mergedActiveTaskId = mergedTaskIds.has(args.activeTaskId)
    ? args.activeTaskId
    : persistedShell?.activeTaskId &&
        mergedTaskIds.has(persistedShell.activeTaskId)
      ? persistedShell.activeTaskId
      : (mergedTasks[0]?.id ?? "");
  const mergedPromptDraftByTask = {
    ...(persistedShell?.promptDraftByTask ?? {}),
    ...args.promptDraftByTask,
  };
  const currentTaskIds = new Set(args.tasks.map((task) => task.id));
  const preservedReviewCommentsByTask = Object.fromEntries(
    Object.entries(persistedShell?.reviewCommentsByTask ?? {}).filter(
      ([taskId]) => !currentTaskIds.has(taskId),
    ),
  );
  const mergedReviewCommentsByTask =
    args.reviewCommentsByTask === undefined
      ? (persistedShell?.reviewCommentsByTask ?? {})
      : {
          ...preservedReviewCommentsByTask,
          ...args.reviewCommentsByTask,
        };
  const mergedProviderSessionByTask = {
    ...(persistedShell?.providerSessionByTask ?? {}),
    ...args.providerSessionByTask,
  };

  if (preservedTasks.length > 0) {
    console.warn(
      "[persistence] shrink guard preserved missing tasks during workspace snapshot persist",
      {
        workspaceId: args.workspaceId,
        taskIds: preservedTasks.map((task) => task.id),
      },
    );
  }

  await upsertWorkspace({
    id: args.workspaceId,
    name: args.workspaceName,
    creationOptions: args.creationOptions,
    snapshot: createWorkspaceSnapshot({
      activeTaskId: mergedActiveTaskId,
      tasks: mergedTasks,
      messagesByTask: args.messagesByTask,
      promptDraftByTask: mergedPromptDraftByTask,
      reviewCommentsByTask: mergedReviewCommentsByTask,
      workspaceInformation: args.workspaceInformation,
      editorTabs: args.editorTabs,
      activeEditorTabId: args.activeEditorTabId,
      terminalTabs: args.terminalTabs,
      activeTerminalTabId: args.activeTerminalTabId,
      terminalDocked: args.terminalDocked,
      cliSessionTabs: args.cliSessionTabs,
      activeCliSessionTabId: args.activeCliSessionTabId,
      activeSurface: args.activeSurface,
      openTaskTabIds: args.openTaskTabIds,
      lensTabs: args.lensTabs,
      mcpAppTabs: args.mcpAppTabs,
      paneTabMeta: args.paneTabMeta,
      dockLayout: args.dockLayout,
      providerSessionByTask: mergedProviderSessionByTask,
    }),
  });
}

type SnapshotWrite = Parameters<typeof persistWorkspaceSnapshotNow>[0];
const snapshotWrites = createAcknowledgedWriteQueue<string, SnapshotWrite>({
  write: (_workspaceId, args) => persistWorkspaceSnapshotNow(args),
  delayMs: 400,
  onFailure: (workspaceId) => setWorkspaceSaveFailure(workspaceId, true),
  onSuccess: (workspaceId) => setWorkspaceSaveFailure(workspaceId, false),
});

/** Direct writes supersede pending snapshots and await earlier writes. */
export function persistWorkspaceSnapshot(args: SnapshotWrite) {
  return snapshotWrites.save(args.workspaceId, args);
}

export function scheduleWorkspaceSnapshotPersist(args: SnapshotWrite) {
  snapshotWrites.schedule(args.workspaceId, args);
}

/** Includes in-flight and failed writes, not just active debounce timers. */
export function flushPendingSnapshotPersists(workspaceId?: string) {
  return workspaceId ? snapshotWrites.flush(workspaceId) : snapshotWrites.flushAll();
}
