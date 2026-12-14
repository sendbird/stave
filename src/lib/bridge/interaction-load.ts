import { i18n } from "@/i18n/runtime";
import { loadTaskMessagesPage, loadWorkspaceShell } from "@/lib/db/workspaces.db";
import { listActiveWorkspaceTurns } from "@/lib/db/turns.db";
import {
  resolveBridgeCurrentTaskControlState,
  validateBridgeInteractionAction,
  type BridgeInteractionControlIdentity,
} from "@/lib/bridge/control-plane";
import { readProviderLiveTurns } from "@/lib/providers/live-turns";
import { isDelegatedTask, isTaskManaged } from "@/lib/tasks";
import { useAppStore } from "@/store/app.store";
import type { ChatMessage, Task } from "@/types/chat";
import { buildWorkspaceSessionStateFromShell } from "@/store/workspace-session-state";
import {
  evictColdWorkspaceRuntimeCacheEntries,
  getWorkspaceSessionForState,
} from "@/store/workspace-runtime-state";

const persistenceReads = {
  loadWorkspaceShell,
  loadTaskMessagesPage,
  listActiveWorkspaceTurns,
};
export type BridgeInteractionReads = typeof persistenceReads;

/** One task's state as a load left it, and when. */
interface LoadWrite {
  seq: number;
  task: Task | undefined;
  messages: ChatMessage[] | undefined;
  turnId: string | undefined;
}

// Loads of one workspace can overlap (two Bridge rows, a row and a delegated
// child's slot). Each write is remembered while another load of the same
// workspace is still reading, so that load can tell this hydration from a
// provider update that landed during its read. Dropped once none is reading.
let loadWriteSeq = 0;
const lastLoadWrites = new Map<string, Map<string, LoadWrite>>();
const loadsInFlight = new Map<string, number>();

/**
 * Remembers what a load wrote: every task when it hydrated the workspace, but
 * only its own task when it merged into a loaded one. The other tasks' state
 * was copied, not written, and may hold a provider update that another
 * overlapping load must still see as an update.
 */
function rememberLoadWrite(
  workspaceId: string,
  session: { tasks: Task[]; messagesByTask: Record<string, ChatMessage[]>; activeTurnIdsByTask: Record<string, string | undefined> },
  writtenTaskIds: readonly string[] | null,
) {
  loadWriteSeq += 1;
  const writes = lastLoadWrites.get(workspaceId) ?? new Map<string, LoadWrite>();
  for (const task of session.tasks) {
    if (writtenTaskIds && !writtenTaskIds.includes(task.id)) continue;
    writes.set(task.id, {
      seq: loadWriteSeq,
      task,
      messages: session.messagesByTask[task.id],
      turnId: session.activeTurnIdsByTask[task.id],
    });
  }
  lastLoadWrites.set(workspaceId, writes);
}

function finishLoad(workspaceId: string) {
  const left = (loadsInFlight.get(workspaceId) ?? 1) - 1;
  if (left > 0) {
    loadsInFlight.set(workspaceId, left);
    return;
  }
  loadsInFlight.delete(workspaceId);
  lastLoadWrites.delete(workspaceId);
}

/**
 * Whether `messages` include the request's message (by its message id when
 * the source named one), whatever its state. Only then can a missing pending
 * request be called answered or expired: a session can hold just its latest
 * messages, and a question that does not block its turn can be older.
 */
export function isBridgeRequestShown(
  messages: readonly ChatMessage[],
  expected: Pick<BridgeInteractionControlIdentity, "requestId" | "messageId">,
) {
  return messages.some((message) =>
    expected.messageId
      ? message.id === expected.messageId
      : message.parts.some(
          (part) =>
            (part.type === "approval" || part.type === "user_input") &&
            part.requestId === expected.requestId,
        ),
  );
}

/** Older pages read at most while looking for one request (120 messages each). */
export const BRIDGE_REQUEST_OLDER_PAGE_LIMIT = 25;

/**
 * Reads the task's older messages, a page at a time, until the request's
 * message is loaded or none are left. Returns whether it was found. Stops
 * when a page brings nothing new (a failed read, or a load already running).
 */
export async function loadBridgeRequestFromOlderMessages(
  expected: BridgeInteractionControlIdentity,
  loadOlder: (taskId: string) => Promise<unknown> = (taskId) =>
    useAppStore.getState().loadTaskMessages({ taskId, mode: "older" }),
) {
  const read = () =>
    getWorkspaceSessionForState({
      state: useAppStore.getState(),
      workspaceId: expected.workspaceId,
    });
  for (let page = 0; page < BRIDGE_REQUEST_OLDER_PAGE_LIMIT; page += 1) {
    const session = read();
    const messages = session?.messagesByTask[expected.taskId];
    if (!messages) {
      return false;
    }
    if (isBridgeRequestShown(messages, expected)) {
      return true;
    }
    if (messages.length >= (session?.messageCountByTask[expected.taskId] ?? 0)) {
      return false;
    }
    await loadOlder(expected.taskId);
    if ((read()?.messagesByTask[expected.taskId]?.length ?? 0) <= messages.length) {
      return false;
    }
  }
  return false;
}

/** True when the request's repository is not the one this window has open. */
export function isOtherRepositoryInteraction(
  expected: Pick<BridgeInteractionControlIdentity, "repositoryPath">,
  state: { repositoryPath: string | null } = useAppStore.getState(),
) {
  return state.repositoryPath !== expected.repositoryPath;
}

/**
 * Loads the task that owns a pending request so it can be answered where the
 * request is shown — a Bridge row, a parent's slot for a delegated child —
 * without selecting the task or switching workspaces.
 *
 * Bounded and on demand: nothing is read when the request is already loaded
 * and pending, and only the task's shell, one page of its messages and the
 * workspace's active turns are read otherwise and checked against the live
 * host. The read lands in the runtime cache (or the active session); provider
 * events that arrive during the read
 * win over the persisted snapshot. Only a task of the open repository can be
 * loaded; another repository's request is answered by opening it.
 */
export async function loadBridgeInteraction(
  expected: BridgeInteractionControlIdentity,
  reads: BridgeInteractionReads = persistenceReads,
) {
  const before = useAppStore.getState();
  if (
    validateBridgeInteractionAction({
      expected,
      current: resolveBridgeCurrentTaskControlState({ state: before, expected }),
    }).ok
  ) {
    return;
  }
  return hydrateBridgeTask(expected, reads, false);
}

type BridgeTaskIdentity = Pick<BridgeInteractionControlIdentity, "workspaceId" | "taskId" | "repositoryPath">;

/** Prepare a same-project conversation for follow-up without replacing an open transcript. */
export async function loadBridgeTask(expected: BridgeTaskIdentity, reads: BridgeInteractionReads = persistenceReads) {
  return hydrateBridgeTask(expected, reads, true);
}

async function hydrateBridgeTask(expected: BridgeTaskIdentity, reads: BridgeInteractionReads, onlyIfCold: boolean) {
  let before = useAppStore.getState();
  if (isOtherRepositoryInteraction(expected, before)) {
    throw new Error(i18n.t("bridge:inlineAnswer.otherRepository"));
  }
  if (!before.workspaces.some((workspace) => workspace.id === expected.workspaceId)) {
    await before.refreshWorkspaces();
    before = useAppStore.getState();
  }
  const owner = before.taskWorkspaceIdById[expected.taskId];
  if (before.repositoryPath !== expected.repositoryPath ||
      (owner && owner !== expected.workspaceId) ||
      !before.workspaces.some((workspace) => workspace.id === expected.workspaceId)) {
    throw new Error(i18n.t("bridge:inlineAnswer.taskUnavailable"));
  }
  const session = getWorkspaceSessionForState({ state: before, workspaceId: expected.workspaceId });
  if (onlyIfCold && session?.tasks.some((task) => task.id === expected.taskId) &&
      session.messagesByTask[expected.taskId] !== undefined) return;
  loadsInFlight.set(expected.workspaceId, (loadsInFlight.get(expected.workspaceId) ?? 0) + 1);
  try {
    await readAndMerge(expected, reads, before, onlyIfCold);
  } finally {
    finishLoad(expected.workspaceId);
  }
}

async function readAndMerge(
  expected: BridgeTaskIdentity,
  reads: BridgeInteractionReads,
  before: ReturnType<typeof useAppStore.getState>,
  onlyIfCold: boolean,
) {
  const beforeSession = getWorkspaceSessionForState({
    state: before,
    workspaceId: expected.workspaceId,
  });
  const seqAtStart = loadWriteSeq;
  const [shell, page, turns, live] = await Promise.all([
    reads.loadWorkspaceShell({ workspaceId: expected.workspaceId }),
    reads.loadTaskMessagesPage({
      workspaceId: expected.workspaceId,
      taskId: expected.taskId,
      limit: 120,
      preserveStreaming: true,
    }),
    reads.listActiveWorkspaceTurns({
      workspaceId: expected.workspaceId,
      limit: 200,
    }),
    readProviderLiveTurns(window.api?.provider?.listLiveTurns),
  ]);
  const task = shell?.tasks.find((candidate) => candidate.id === expected.taskId);
  if (!shell || !task) {
    throw new Error(i18n.t("bridge:inlineAnswer.taskUnavailable"));
  }
  // A persisted unfinished turn may belong to a previous host. Do not
  // cache it as live if the host cannot confirm its identity during resume.
  if (onlyIfCold && !live && before.usageLimitPauseByTask[expected.taskId]?.workspaceId === expected.workspaceId &&
      turns.some(turn => turn.taskId === expected.taskId)) {
    throw new Error(i18n.t("bridge:inlineAnswer.taskUnavailable"));
  }
  const liveTurnIds = new Set(live?.turns.map((turn) => turn.turnId));
  const hostOwnedTaskIds = new Set(
    shell.tasks.filter((task) => isTaskManaged(task) || isDelegatedTask(task)).map((task) => task.id),
  );
  // An unfinished SQLite row from the previous host is history. Loading an
  // async question in that workspace must not make its old turn live again.
  const currentTurns = live
    ? turns.filter((turn) => {
        const fromPreviousHost = Date.parse(turn.createdAt) < live.hostStartedAt;
        return !fromPreviousHost || hostOwnedTaskIds.has(turn.taskId) || liveTurnIds.has(turn.id);
      })
    : turns;
  const loaded = buildWorkspaceSessionStateFromShell({
    shell,
    messagesByTask: { [expected.taskId]: page.messages },
    latestTurns: currentTurns,
  });
  const loadedTask = loaded.tasks.find((candidate) => candidate.id === expected.taskId) ?? task;
  useAppStore.setState((state) => {
    const ownership = state.taskWorkspaceIdById[expected.taskId];
    if (
      state.repositoryPath !== expected.repositoryPath ||
      !state.workspaces.some((workspace) => workspace.id === expected.workspaceId) ||
      (ownership && ownership !== expected.workspaceId)
    ) {
      return {};
    }
    const current = getWorkspaceSessionForState({
      state,
      workspaceId: expected.workspaceId,
    });
    if (onlyIfCold && current?.messagesByTask[expected.taskId] !== undefined &&
        current.tasks.some((task) => task.id === expected.taskId)) return {};
    // Provider events arriving during the read win over persisted messages.
    // The baseline is the task as this read found it, or as another load of
    // the workspace left it since: that load's hydration is not an update.
    const written = lastLoadWrites.get(expected.workspaceId)?.get(expected.taskId);
    const baseline: Omit<LoadWrite, "seq"> =
      written && written.seq > seqAtStart
        ? written
        : {
            task: beforeSession?.tasks.find((item) => item.id === expected.taskId),
            messages: beforeSession?.messagesByTask[expected.taskId],
            turnId: beforeSession?.activeTurnIdsByTask[expected.taskId],
          };
    if (
      current?.tasks.find((item) => item.id === expected.taskId) !== baseline.task ||
      current?.messagesByTask[expected.taskId] !== baseline.messages ||
      current?.activeTurnIdsByTask[expected.taskId] !== baseline.turnId
    ) {
      return {};
    }
    // A workspace nobody had loaded takes the whole read (every task's turn
    // and count); a loaded one keeps its live state and gains this task.
    const next = current
      ? {
          ...current,
          tasks: current.tasks.some((item) => item.id === loadedTask.id)
            ? onlyIfCold ? current.tasks : current.tasks.map((item) => (item.id === loadedTask.id ? loadedTask : item))
            : [...current.tasks, loadedTask],
          messagesByTask: {
            ...current.messagesByTask,
            [expected.taskId]: page.messages,
          },
          messageCountByTask: {
            ...current.messageCountByTask,
            [expected.taskId]: page.totalCount,
          },
          activeTurnIdsByTask: {
            ...current.activeTurnIdsByTask,
            [expected.taskId]: onlyIfCold && current.activeTurnIdsByTask[expected.taskId]
              ? current.activeTurnIdsByTask[expected.taskId] : loaded.activeTurnIdsByTask[expected.taskId],
          },
        }
      : {
          ...loaded,
          messageCountByTask: {
            ...loaded.messageCountByTask,
            [expected.taskId]: page.totalCount,
          },
        };
    rememberLoadWrite(expected.workspaceId, next, current ? [expected.taskId] : null);
    const mapping = {
      ...state.taskWorkspaceIdById,
      [expected.taskId]: expected.workspaceId,
    };
    return state.activeWorkspaceId === expected.workspaceId
      ? {
          tasks: next.tasks,
          messagesByTask: next.messagesByTask,
          messageCountByTask: next.messageCountByTask,
          activeTurnIdsByTask: next.activeTurnIdsByTask,
          taskWorkspaceIdById: mapping,
        }
      : {
          workspaceRuntimeCacheById: evictColdWorkspaceRuntimeCacheEntries({
            cache: {
              ...state.workspaceRuntimeCacheById,
              [expected.workspaceId]: next,
            },
            activeWorkspaceId: state.activeWorkspaceId,
            // The read was for this workspace: evicting it at once would leave
            // the request unknown and the caller with nothing to show.
            keepWorkspaceId: expected.workspaceId,
          }),
          taskWorkspaceIdById: mapping,
        };
  });
}
