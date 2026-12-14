import type { WorkspaceMcpAppTab } from "@/lib/panes/mcp-app-tab";
import { projectReplayTextMessage, type ReplayTextMessage, type TaskMessagePage, type TaskMessagePageQuery } from "./task-message-page";
import { matchesExpectedTail, TruncateTaskMessagesAfterArgsSchema, TruncateTaskMessagesResultSchema } from "@/lib/task-context/conversation-truncation";
import type { ChatMessage, EditorTab, PromptDraft, Task } from "@/types/chat";
import type { ReviewComment } from "@/types/review";
import {
  normalizeMessagesForSnapshot,
  sanitizeMessagesForLoad,
} from "@/lib/task-context/message-normalization";
import {
  parseWorkspaceShell,
  parseWorkspaceShellLite,
  parseWorkspaceSnapshot,
} from "@/lib/task-context/schemas";
import type {
  PaneDockLayout,
  PaneTabMeta,
  WorkspaceLensTab,
} from "@/lib/panes/types";
import type {
  WorkspaceActiveSurface,
  WorkspaceCliSessionTab,
  WorkspaceTerminalTab,
} from "@/lib/terminal/types";
import type { WorkspaceInformationState } from "@/lib/workspace-information";
export interface WorkspaceSummary {
  id: string;
  name: string;
  updatedAt: string;
}

export interface ProviderSessionCursor {
  nativeSessionId: string;
  syncedThroughMessageId?: string;
  /** Last successful message for previously selected native sessions in this provider/account. */
  syncedThroughMessageIdBySession?: Record<string, string>;
  /** The task's handoff record revision this session had when its last turn completed. */
  handoffRevision?: number;
}

export type TaskProviderSessionEntry = string | ProviderSessionCursor;

export interface TaskProviderSessionState {
  accounts?: Record<
    string,
    Partial<Record<"claude-code" | "codex", TaskProviderSessionEntry>>
  >;
  "claude-code"?: TaskProviderSessionEntry;
  codex?: TaskProviderSessionEntry;
  cursor?: TaskProviderSessionEntry;
  kiro?: TaskProviderSessionEntry;
  opencode?: TaskProviderSessionEntry;
}

export interface WorkspaceSnapshot {
  activeTaskId: string;
  tasks: Task[];
  messagesByTask: Record<string, ChatMessage[]>;
  promptDraftByTask: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
  providerSessionByTask: Record<string, TaskProviderSessionState>;
  editorTabs?: EditorTab[];
  activeEditorTabId?: string | null;
  terminalTabs?: WorkspaceTerminalTab[];
  activeTerminalTabId?: string | null;
  terminalDocked?: boolean;
  cliSessionTabs?: WorkspaceCliSessionTab[];
  activeCliSessionTabId?: string | null;
  activeSurface?: WorkspaceActiveSurface;
  /** Universal pane/tab model — absent on legacy snapshots (migrated at load). */
  openTaskTabIds?: string[];
  lensTabs?: WorkspaceLensTab[];
  mcpAppTabs?: WorkspaceMcpAppTab[];
  paneTabMeta?: Record<string, PaneTabMeta>;
  dockLayout?: PaneDockLayout | null;
  workspaceInformation: WorkspaceInformationState;
}

export interface WorkspaceShell {
  activeTaskId: string;
  tasks: Task[];
  promptDraftByTask: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
  providerSessionByTask: Record<string, TaskProviderSessionState>;
  editorTabs?: EditorTab[];
  activeEditorTabId?: string | null;
  terminalTabs?: WorkspaceTerminalTab[];
  activeTerminalTabId?: string | null;
  terminalDocked?: boolean;
  cliSessionTabs?: WorkspaceCliSessionTab[];
  activeCliSessionTabId?: string | null;
  activeSurface?: WorkspaceActiveSurface;
  /** Universal pane/tab model — absent on legacy shells (migrated at load). */
  openTaskTabIds?: string[];
  lensTabs?: WorkspaceLensTab[];
  mcpAppTabs?: WorkspaceMcpAppTab[];
  paneTabMeta?: Record<string, PaneTabMeta>;
  dockLayout?: PaneDockLayout | null;
  workspaceInformation: WorkspaceInformationState;
  messageCountByTask: Record<string, number>;
}

export interface WorkspaceEditorTabBody {
  id: string;
  content: string;
  originalContent?: string;
  savedContent?: string;
}

function restoreWorkspaceShellEditorTabContentState(
  contentState: EditorTab["contentState"],
): EditorTab["contentState"] {
  return contentState === "too-large" || contentState === "read-only" ? contentState : "ready";
}

export interface WorkspaceShellLite {
  activeTaskId: string;
  tasks: Task[];
  promptDraftByTask: Record<string, PromptDraft>;
  reviewCommentsByTask?: Record<string, ReviewComment[] | undefined>;
  providerSessionByTask: Record<string, TaskProviderSessionState>;
  messageCountByTask: Record<string, number>;
}

export interface WorkspaceShellSummary {
  activeTaskId: string;
  tasks: Task[];
  messageCountByTask: Record<string, number>;
  terminalTabCount: number;
  cliSessionTabCount: number;
  /** Absent on legacy/pre-field summaries — "unknown", not "nothing open". */
  openTaskTabIds?: string[];
}

export type TaskMessagesPage = TaskMessagePage<ChatMessage>;

interface RequiredPersistenceApi {
  listWorkspaces: () => Promise<{
    ok: boolean;
    rows: Array<{ id: string; name: string; updatedAt: string }>;
  }>;
  loadWorkspaceShell?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    shell: WorkspaceShell | null;
  }>;
  loadWorkspaceShellForRestore?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    shell: WorkspaceShell | null;
  }>;
  loadWorkspaceShellLite?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    shellLite: WorkspaceShellLite | null;
  }>;
  loadWorkspaceShellSummary?: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    summary: WorkspaceShellSummary | null;
  }>;
  loadWorkspace: (args: { workspaceId: string }) => Promise<{
    ok: boolean;
    snapshot: WorkspaceSnapshot | null;
  }>;
  loadTaskMessages?: {
    (args: TaskMessagePageQuery & { projection: "replay-text" }): Promise<{
      ok: boolean;
      page: TaskMessagePage<ReplayTextMessage> | null;
    }>;
    (args: TaskMessagePageQuery & { projection?: undefined }): Promise<{
      ok: boolean;
      page: TaskMessagesPage | null;
    }>;
  };
  truncateTaskMessagesAfter?: (args: {
    expectedTail?: string[];
    before?: true;
    workspaceId: string;
    taskId: string;
    messageId: string;
  }) => Promise<{
    ok: boolean;
    removedCount: number;
  }>;
  loadWorkspaceEditorTabBodies?: (args: {
    workspaceId: string;
    tabIds: string[];
  }) => Promise<{
    ok: boolean;
    bodies: WorkspaceEditorTabBody[];
  }>;
  upsertWorkspace: (args: {
    id: string;
    name: string;
    snapshot: WorkspaceSnapshot;
    creationOptions?: { initCommand?: string; useRootNodeModulesSymlink: boolean };
  }) => Promise<{ ok: boolean }>;
  loadRepositoryRegistry: () => Promise<{
    ok: boolean;
    repositories: unknown[];
    activeRepositoryPath?: string | null;
  }>;
  saveRepositoryRegistry: (args: {
    repositories: unknown[];
    activeRepositoryPath?: string | null;
  }) => Promise<{ ok: boolean }>;
  closeWorkspace: (args: { workspaceId: string }) => Promise<{ ok: boolean }>;
}

const fallbackStorageKey = "stave:workspace-fallback:v1";
let memoryFallbackRows: Array<{
  id: string;
  name: string;
  updatedAt: string;
  snapshot: WorkspaceSnapshot;
}> = [];

function hasWindow() {
  return typeof window !== "undefined";
}

function loadFallbackRows() {
  if (!hasWindow()) {
    return memoryFallbackRows;
  }
  try {
    const raw = window.localStorage.getItem(fallbackStorageKey);
    if (!raw) {
      return memoryFallbackRows;
    }
    const parsed = JSON.parse(raw) as Array<{
      id: string;
      name: string;
      updatedAt: string;
      snapshot: WorkspaceSnapshot;
    }>;
    memoryFallbackRows = Array.isArray(parsed) ? parsed : memoryFallbackRows;
    return memoryFallbackRows;
  } catch {
    return memoryFallbackRows;
  }
}

function saveFallbackRows(args: {
  rows: Array<{
    id: string;
    name: string;
    updatedAt: string;
    snapshot: WorkspaceSnapshot;
  }>;
}) {
  if (hasWindow()) {
    // A caller awaiting a save needs durable acknowledgement, including in
    // browser mode. Do not replace the last saved cache after a quota failure.
    window.localStorage.setItem(fallbackStorageKey, JSON.stringify(args.rows));
  }
  memoryFallbackRows = args.rows;
}

function preserveUnloadedFallbackTaskMessages(args: {
  existingSnapshot: WorkspaceSnapshot;
  nextSnapshot: WorkspaceSnapshot;
}): WorkspaceSnapshot {
  const retainedTaskIds = new Set(
    args.nextSnapshot.tasks.map((task) => task.id),
  );
  const retainedMessages = Object.fromEntries(
    Object.entries(args.existingSnapshot.messagesByTask).filter(
      ([taskId]) =>
        retainedTaskIds.has(taskId) &&
        !Object.prototype.hasOwnProperty.call(
          args.nextSnapshot.messagesByTask,
          taskId,
        ),
    ),
  );
  if (Object.keys(retainedMessages).length === 0) {
    return args.nextSnapshot;
  }
  return {
    ...args.nextSnapshot,
    messagesByTask: {
      ...retainedMessages,
      ...args.nextSnapshot.messagesByTask,
    },
  };
}

function getPersistenceApi() {
  const api = window.api?.persistence;
  if (!api?.listWorkspaces || !api?.loadWorkspace || !api?.upsertWorkspace) {
    return null;
  }
  return api as RequiredPersistenceApi;
}

function buildShellFromSnapshot(snapshot: WorkspaceSnapshot): WorkspaceShell {
  return {
    activeTaskId: snapshot.activeTaskId,
    tasks: snapshot.tasks,
    promptDraftByTask: snapshot.promptDraftByTask,
    reviewCommentsByTask: snapshot.reviewCommentsByTask,
    providerSessionByTask: snapshot.providerSessionByTask,
    editorTabs: snapshot.editorTabs,
    activeEditorTabId: snapshot.activeEditorTabId,
    terminalTabs: snapshot.terminalTabs,
    activeTerminalTabId: snapshot.activeTerminalTabId,
    terminalDocked: snapshot.terminalDocked,
    cliSessionTabs: snapshot.cliSessionTabs,
    activeCliSessionTabId: snapshot.activeCliSessionTabId,
    activeSurface: snapshot.activeSurface,
    openTaskTabIds: snapshot.openTaskTabIds,
    lensTabs: snapshot.lensTabs,
    mcpAppTabs: snapshot.mcpAppTabs,
    paneTabMeta: snapshot.paneTabMeta,
    dockLayout: snapshot.dockLayout,
    workspaceInformation: snapshot.workspaceInformation,
    messageCountByTask: Object.fromEntries(
      Object.entries(snapshot.messagesByTask).map(
        ([taskId, messages]) => [taskId, messages.length] as const,
      ),
    ),
  };
}

function buildShellSummaryFromSnapshot(
  snapshot: WorkspaceSnapshot,
): WorkspaceShellSummary {
  return {
    activeTaskId: snapshot.activeTaskId,
    tasks: snapshot.tasks,
    messageCountByTask: Object.fromEntries(
      Object.entries(snapshot.messagesByTask).map(
        ([taskId, messages]) => [taskId, messages.length] as const,
      ),
    ),
    terminalTabCount: snapshot.terminalTabs?.length ?? 0,
    cliSessionTabCount: snapshot.cliSessionTabs?.length ?? 0,
    openTaskTabIds: snapshot.openTaskTabIds,
  };
}

function buildShellLiteFromShell(shell: WorkspaceShell): WorkspaceShellLite {
  return {
    activeTaskId: shell.activeTaskId,
    tasks: shell.tasks,
    promptDraftByTask: shell.promptDraftByTask,
    reviewCommentsByTask: shell.reviewCommentsByTask,
    providerSessionByTask: shell.providerSessionByTask,
    messageCountByTask: shell.messageCountByTask,
  };
}

function buildShellLiteFromSnapshot(
  snapshot: WorkspaceSnapshot,
): WorkspaceShellLite {
  return buildShellLiteFromShell(buildShellFromSnapshot(snapshot));
}

export async function listWorkspaceSummaries(): Promise<WorkspaceSummary[]> {
  const persistence = getPersistenceApi();
  if (!persistence) {
    return loadFallbackRows()
      .map((row) => ({ id: row.id, name: row.name, updatedAt: row.updatedAt }))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }
  const response = await persistence.listWorkspaces();
  if (!response.ok) {
    throw new Error("Failed to list workspaces from persistence bridge.");
  }
  return response.rows;
}

export async function loadWorkspaceSnapshot(args: {
  workspaceId: string;
}): Promise<WorkspaceSnapshot | null> {
  const persistence = getPersistenceApi();
  if (!persistence) {
    const row = loadFallbackRows().find((item) => item.id === args.workspaceId);
    if (!row) {
      return null;
    }
    const parsed = parseWorkspaceSnapshot({ payload: row.snapshot });
    if (!parsed) {
      return null;
    }
    return {
      ...parsed,
      messagesByTask: normalizeMessagesForSnapshot({
        messagesByTask: parsed.messagesByTask,
      }),
    };
  }
  const parsed = await readPersistenceWorkspaceSnapshot(persistence, args.workspaceId);
  return parsed && {
    ...parsed,
    messagesByTask: normalizeMessagesForSnapshot({
      messagesByTask: parsed.messagesByTask,
    }),
  };
}

async function readPersistenceWorkspaceSnapshot(
  persistence: RequiredPersistenceApi,
  workspaceId: string,
): Promise<WorkspaceSnapshot | null> {
  const response = await persistence.loadWorkspace({ workspaceId });
  if (!response.ok) {
    throw new Error(`Failed to load workspace snapshot: ${workspaceId}`);
  }
  return response.snapshot ? parseWorkspaceSnapshot({ payload: response.snapshot }) : null;
}

export async function loadWorkspaceShell(args: {
  workspaceId: string;
}): Promise<WorkspaceShell | null> {
  const persistence = getPersistenceApi();
  if (!persistence) {
    const row = loadFallbackRows().find((item) => item.id === args.workspaceId);
    if (!row) {
      return null;
    }
    const parsed = parseWorkspaceSnapshot({ payload: row.snapshot });
    if (!parsed) {
      return null;
    }
    return buildShellFromSnapshot({
      ...parsed,
      messagesByTask: normalizeMessagesForSnapshot({
        messagesByTask: parsed.messagesByTask,
      }),
    });
  }

  if (!persistence.loadWorkspaceShell) {
    const snapshot = await loadWorkspaceSnapshot(args);
    return snapshot ? buildShellFromSnapshot(snapshot) : null;
  }

  const response = await persistence.loadWorkspaceShell({
    workspaceId: args.workspaceId,
  });
  if (!response.ok) {
    throw new Error(`Failed to load workspace shell: ${args.workspaceId}`);
  }
  if (!response.shell) {
    return null;
  }
  const parsed = parseWorkspaceShell({ payload: response.shell });
  return parsed;
}

export async function loadWorkspaceShellForRestore(args: {
  workspaceId: string;
}): Promise<WorkspaceShell | null> {
  const persistence = getPersistenceApi();
  if (!persistence) {
    const shell = await loadWorkspaceShell(args);
    return shell
      ? {
          ...shell,
          editorTabs: shell.editorTabs?.map((tab) => ({
            ...tab,
            contentState: restoreWorkspaceShellEditorTabContentState(
              tab.contentState,
            ),
          })),
        }
      : null;
  }

  if (!persistence.loadWorkspaceShellForRestore) {
    const shell = await loadWorkspaceShell(args);
    return shell
      ? {
          ...shell,
          editorTabs: shell.editorTabs?.map((tab) => ({
            ...tab,
            contentState: restoreWorkspaceShellEditorTabContentState(
              tab.contentState,
            ),
          })),
        }
      : null;
  }

  const response = await persistence.loadWorkspaceShellForRestore({
    workspaceId: args.workspaceId,
  });
  if (!response.ok) {
    throw new Error(
      `Failed to load workspace shell for restore: ${args.workspaceId}`,
    );
  }
  if (!response.shell) {
    return null;
  }
  return parseWorkspaceShell({ payload: response.shell });
}

export async function loadWorkspaceShellLite(args: {
  workspaceId: string;
}): Promise<WorkspaceShellLite | null> {
  const persistence = getPersistenceApi();
  if (!persistence) {
    const row = loadFallbackRows().find((item) => item.id === args.workspaceId);
    const parsed = row?.snapshot
      ? parseWorkspaceSnapshot({ payload: row.snapshot })
      : null;
    return parsed ? buildShellLiteFromSnapshot(parsed) : null;
  }

  if (!persistence.loadWorkspaceShellLite) {
    const shell = await loadWorkspaceShell(args);
    return shell ? buildShellLiteFromShell(shell) : null;
  }

  const response = await persistence.loadWorkspaceShellLite({
    workspaceId: args.workspaceId,
  });
  if (!response.ok) {
    throw new Error(`Failed to load workspace shell lite: ${args.workspaceId}`);
  }

  return response.shellLite
    ? parseWorkspaceShellLite({ payload: response.shellLite })
    : null;
}

export async function loadWorkspaceShellSummary(args: {
  workspaceId: string;
}): Promise<WorkspaceShellSummary | null> {
  const persistence = getPersistenceApi();
  if (!persistence) {
    const row = loadFallbackRows().find((item) => item.id === args.workspaceId);
    const snapshot = row?.snapshot
      ? parseWorkspaceSnapshot({ payload: row.snapshot })
      : null;
    return snapshot ? buildShellSummaryFromSnapshot(snapshot) : null;
  }

  if (!persistence.loadWorkspaceShellSummary) {
    const shell = await loadWorkspaceShell(args);
    if (!shell) {
      return null;
    }
    return {
      activeTaskId: shell.activeTaskId,
      tasks: shell.tasks,
      messageCountByTask: shell.messageCountByTask,
      terminalTabCount: shell.terminalTabs?.length ?? 0,
      cliSessionTabCount: shell.cliSessionTabs?.length ?? 0,
      openTaskTabIds: shell.openTaskTabIds,
    };
  }

  const response = await persistence.loadWorkspaceShellSummary({
    workspaceId: args.workspaceId,
  });
  if (!response.ok) {
    throw new Error(
      `Failed to load workspace shell summary: ${args.workspaceId}`,
    );
  }

  return response.summary
    ? {
        activeTaskId: response.summary.activeTaskId,
        tasks: response.summary.tasks,
        messageCountByTask: response.summary.messageCountByTask ?? {},
        terminalTabCount: response.summary.terminalTabCount ?? 0,
        cliSessionTabCount: response.summary.cliSessionTabCount ?? 0,
        openTaskTabIds: response.summary.openTaskTabIds,
      }
    : null;
}

function hydrateLoadedTaskMessages(args: {
  messagesByTask: Record<string, ChatMessage[]>;
  preserveStreaming?: boolean;
}) {
  return args.preserveStreaming
    ? sanitizeMessagesForLoad({ messagesByTask: args.messagesByTask })
    : normalizeMessagesForSnapshot({ messagesByTask: args.messagesByTask });
}

type LoadTaskMessagesPageArgs = TaskMessagePageQuery & {
  /**
   * Keep persisted streaming flags. Host-owned turns reload this page while the
   * turn is still running; snapshot sealing would render finished interim
   * below an open turn.
   */
  preserveStreaming?: boolean;
};

export function loadTaskMessagesPage(args: LoadTaskMessagesPageArgs & { projection: "replay-text" }): Promise<TaskMessagePage<ReplayTextMessage>>;
export function loadTaskMessagesPage(args: LoadTaskMessagesPageArgs & { projection?: undefined }): Promise<TaskMessagesPage>;
export async function loadTaskMessagesPage(args: LoadTaskMessagesPageArgs): Promise<TaskMessagePage<ReplayTextMessage>> {
  const { workspaceId, taskId, messageId, projection, preserveStreaming } = args;
  const limit = Math.max(1, Math.min(500, args.limit ?? 120));
  const offset = Math.max(0, args.offset ?? 0);
  const persistence = getPersistenceApi();
  if (!persistence?.loadTaskMessages) {
    let snapshot: WorkspaceSnapshot | null;
    if (persistence) {
      snapshot = projection === "replay-text"
        ? await readPersistenceWorkspaceSnapshot(persistence, workspaceId)
        : await loadWorkspaceSnapshot({ workspaceId });
    } else {
      const row = loadFallbackRows().find((item) => item.id === workspaceId);
      snapshot = row?.snapshot ? parseWorkspaceSnapshot({ payload: row.snapshot }) : null;
    }
    const messages = snapshot?.messagesByTask[taskId] ?? [];
    const anchorIndex = messageId ? messages.findIndex((message) => message.id === messageId) : -1;
    const resolvedOffset = anchorIndex >= 0
      ? Math.max(0, messages.length - anchorIndex - Math.ceil(limit / 2))
      : offset;
    const start = Math.max(messages.length - resolvedOffset - limit, 0);
    const end = Math.max(messages.length - resolvedOffset, 0);
    const pageMessages = messages.slice(start, end);
    return {
      messages: projection === "replay-text"
        ? pageMessages.map(projectReplayTextMessage)
        : hydrateLoadedTaskMessages({
            messagesByTask: { [taskId]: pageMessages },
            preserveStreaming,
          })[taskId] ?? [],
      totalCount: messages.length,
      limit,
      offset: resolvedOffset,
      hasMoreOlder: end > pageMessages.length,
    };
  }

  const query = { workspaceId, taskId, limit, offset, messageId };
  function requirePage<Message>(response: { ok: boolean; page: TaskMessagePage<Message> | null }) {
    if (!response.ok || !response.page) {
      throw new Error(`Failed to load task messages: ${workspaceId}/${taskId}`);
    }
    return response.page;
  }
  if (projection === "replay-text") {
    return requirePage(await persistence.loadTaskMessages({ ...query, projection }));
  }
  const page = requirePage(await persistence.loadTaskMessages(query));
  return {
    ...page,
    messages: hydrateLoadedTaskMessages({
      messagesByTask: { [taskId]: page.messages },
      preserveStreaming,
    })[taskId] ?? [],
  };
}

export async function loadAllTaskMessages(args: {
  workspaceId: string;
  taskId: string;
}): Promise<ChatMessage[]> {
  const pageSize = 500;
  let offset = 0;
  const pages: ChatMessage[][] = [];

  while (true) {
    const page = await loadTaskMessagesPage({
      ...args,
      limit: pageSize,
      offset,
    });
    pages.push(page.messages);
    if (!page.hasMoreOlder || page.messages.length === 0) {
      return pages.reverse().flat();
    }
    offset += page.messages.length;
  }
}

export async function truncateTaskMessagesAfter(args: {
  expectedTail?: string[];
  before?: true;
  workspaceId: string;
  taskId: string;
  messageId: string;
}): Promise<number> {
  args = TruncateTaskMessagesAfterArgsSchema.parse(args);
  const persistence = getPersistenceApi();
  if (!persistence) {
    const rows = loadFallbackRows();
    let removedCount = 0;
    let found = false;
    const nextRows = rows.map((row) => {
      if (row.id !== args.workspaceId) {
        return row;
      }
      const messages = row.snapshot.messagesByTask[args.taskId] ?? [];
      const targetIndex = messages.findIndex(
        (message) => message.id === args.messageId,
      );
      if (targetIndex < 0) {
        return row;
      }
      const keepCount = targetIndex + (args.before ? 0 : 1);
      if (args.expectedTail && !matchesExpectedTail(messages.slice(keepCount).map((message) => message.id), args.expectedTail)) {
        throw new Error("Conversation changed during rollback");
      }
      found = true;
      removedCount = messages.length - keepCount;
      return {
        ...row,
        snapshot: {
          ...row.snapshot,
          messagesByTask: {
            ...row.snapshot.messagesByTask,
            [args.taskId]: messages.slice(0, keepCount),
          },
        },
      };
    });
    if (!found && args.expectedTail) throw new Error("Missing rollback boundary");
    saveFallbackRows({ rows: nextRows });
    return removedCount;
  }
  if (!persistence.truncateTaskMessagesAfter) {
    throw new Error(
      "The persistence bridge does not support conversation rollback.",
    );
  }

  const response = TruncateTaskMessagesResultSchema.parse(await persistence.truncateTaskMessagesAfter(args));
  if (!response.ok) {
    throw new Error(
      `Failed to truncate task messages: ${args.workspaceId}/${args.taskId}/${args.messageId}`,
    );
  }
  return response.removedCount;
}

export async function loadWorkspaceEditorTabBodies(args: {
  workspaceId: string;
  tabIds: string[];
}): Promise<WorkspaceEditorTabBody[]> {
  if (args.tabIds.length === 0) {
    return [];
  }

  const persistence = getPersistenceApi();
  if (!persistence) {
    const snapshot = await loadWorkspaceSnapshot({
      workspaceId: args.workspaceId,
    });
    const requestedIds = new Set(args.tabIds);
    return (snapshot?.editorTabs ?? [])
      .filter((tab) => requestedIds.has(tab.id))
      .map((tab) => ({
        id: tab.id,
        content: tab.content ?? "",
        ...(tab.originalContent !== undefined
          ? { originalContent: tab.originalContent }
          : {}),
        ...(tab.savedContent !== undefined
          ? { savedContent: tab.savedContent }
          : {}),
      }));
  }

  if (!persistence.loadWorkspaceEditorTabBodies) {
    const shell = await loadWorkspaceShell({ workspaceId: args.workspaceId });
    const requestedIds = new Set(args.tabIds);
    return (shell?.editorTabs ?? [])
      .filter((tab) => requestedIds.has(tab.id))
      .map((tab) => ({
        id: tab.id,
        content: tab.content ?? "",
        ...(tab.originalContent !== undefined
          ? { originalContent: tab.originalContent }
          : {}),
        ...(tab.savedContent !== undefined
          ? { savedContent: tab.savedContent }
          : {}),
      }));
  }

  const response = await persistence.loadWorkspaceEditorTabBodies({
    workspaceId: args.workspaceId,
    tabIds: args.tabIds,
  });
  if (!response.ok) {
    throw new Error(
      `Failed to load workspace editor tab bodies: ${args.workspaceId}`,
    );
  }
  return response.bodies;
}

export async function closeWorkspacePersistence(args: {
  workspaceId: string;
}): Promise<void> {
  const persistence = getPersistenceApi();
  if (!persistence) {
    const rows = loadFallbackRows().filter(
      (row) => row.id !== args.workspaceId,
    );
    saveFallbackRows({ rows });
    return;
  }
  await window.api?.persistence?.closeWorkspace?.({
    workspaceId: args.workspaceId,
  });
}

export async function loadRepositoryRegistryState(): Promise<{
  repositories: unknown[];
  activeRepositoryPath?: string | null;
}> {
  const persistence = getPersistenceApi();
  if (!persistence?.loadRepositoryRegistry) {
    return { repositories: [] };
  }
  const response = await persistence.loadRepositoryRegistry();
  if (!response.ok) {
    throw new Error(
      "Failed to load repository registry from persistence bridge.",
    );
  }
  return {
    repositories: Array.isArray(response.repositories)
      ? response.repositories
      : [],
    activeRepositoryPath: response.activeRepositoryPath,
  };
}

export async function saveRepositoryRegistrySnapshot(args: {
  repositories: unknown[];
  activeRepositoryPath?: string | null;
}): Promise<void> {
  const persistence = getPersistenceApi();
  if (!persistence?.saveRepositoryRegistry) {
    return;
  }
  const response = await persistence.saveRepositoryRegistry({
    repositories: args.repositories,
    activeRepositoryPath: args.activeRepositoryPath,
  });
  if (!response.ok) {
    throw new Error(
      "Failed to save repository registry via persistence bridge.",
    );
  }
}

export async function upsertWorkspace(args: {
  id: string;
  name: string;
  snapshot: WorkspaceSnapshot;
  creationOptions?: { initCommand?: string; useRootNodeModulesSymlink: boolean };
}): Promise<void> {
  const validated = parseWorkspaceSnapshot({ payload: args.snapshot });
  if (!validated) {
    throw new Error(`Invalid workspace snapshot for upsert: ${args.id}`);
  }
  const normalized: WorkspaceSnapshot = {
    ...validated,
    messagesByTask: normalizeMessagesForSnapshot({
      messagesByTask: validated.messagesByTask,
    }),
  };
  const persistence = getPersistenceApi();
  if (!persistence) {
    const rows = loadFallbackRows();
    const nextUpdatedAt = new Date().toISOString();
    const nextRows = (() => {
      const existingIndex = rows.findIndex((row) => row.id === args.id);
      if (existingIndex < 0) {
        return [
          ...rows,
          {
            id: args.id,
            name: args.name,
            updatedAt: nextUpdatedAt,
            snapshot: normalized,
          },
        ];
      }
      return rows.map((row, index) =>
        index === existingIndex
          ? {
              id: args.id,
              name: args.name,
              updatedAt: nextUpdatedAt,
              // Browser fallback snapshots share the desktop store's
              // paged-message contract: an omitted task is unloaded, not
              // empty. Keep its durable messages until the task itself is
              // removed or an explicit array replaces them.
              snapshot: preserveUnloadedFallbackTaskMessages({
                existingSnapshot: row.snapshot,
                nextSnapshot: normalized,
              }),
            }
          : row,
      );
    })();
    saveFallbackRows({ rows: nextRows });
    return;
  }
  const response = await persistence.upsertWorkspace({
    id: args.id,
    name: args.name,
    snapshot: normalized,
    creationOptions: args.creationOptions,
  });
  if (!response.ok) {
    throw new Error(`Failed to upsert workspace snapshot: ${args.id}`);
  }
}
