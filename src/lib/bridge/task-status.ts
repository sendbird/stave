import {
  classifyProviderTurnStopReason,
  resolveProviderTurnDisplayState,
  type ProviderTurnActivitySnapshot,
} from "@/lib/providers/turn-status";
import type { ProviderId } from "@/lib/providers/provider.types";
import { getRespondingProviderId, isTaskArchived } from "@/lib/tasks";
import {
  findLatestPendingApproval,
  findLatestPendingUserInput,
} from "@/store/provider-message.utils";
import type { ChatMessage, Task } from "@/types/chat";
import type { WorkState } from "@/components/aui/components/state-vocabulary";

/**
 * `stalled` is a running turn that has reported nothing for the stall
 * threshold (five minutes). It is not a failure: nothing failed, the turn has
 * only gone quiet, so it reads "No updates for …" and is never counted as an
 * error or a blocking request for the user.
 */
export type BridgeTaskStatus =
  | "waiting-input"
  | "waiting-approval"
  | "error"
  | "stalled"
  | "running"
  | "idle";

export type BridgeDisplayStatus = BridgeTaskStatus | "unknown";

/**
 * Each Bridge task status as the shared work state, the one mapping every
 * Bridge board row, table row and sidebar task row draws its `StateMark` from.
 * A quiet active turn is still working; silence does not establish a stop.
 */
const BRIDGE_STATUS_WORK_STATE: Readonly<Record<BridgeDisplayStatus, WorkState>> = {
  "waiting-input": "needs-you",
  "waiting-approval": "approval",
  error: "failed",
  stalled: "working",
  running: "working",
  idle: "idle",
  unknown: "unknown",
};

export function bridgeStatusToWorkState(status: BridgeDisplayStatus): WorkState {
  return BRIDGE_STATUS_WORK_STATE[status];
}

export type BridgeTaskFilter =
  "all" | "attention" | "running" | "error" | "idle";

export const BRIDGE_TASK_STATUS_PRIORITY: Record<BridgeTaskStatus, number> = {
  "waiting-input": 0,
  "waiting-approval": 1,
  error: 2,
  stalled: 3,
  running: 4,
  idle: 5,
};

type BridgeTaskStatusTask = Pick<Task, "id" | "archivedAt" | "updatedAt">;

type BridgeRespondingTask = BridgeTaskStatusTask & Pick<Task, "provider">;

type ProviderTurnActivityByTask = Record<
  string,
  ProviderTurnActivitySnapshot | undefined
>;

export type BridgeTaskStatusSession = {
  tasks: readonly BridgeTaskStatusTask[];
  messagesByTask: Record<string, ChatMessage[]>;
  activeTurnIdsByTask: Record<string, string | undefined>;
};

export type BridgeAttentionTask = {
  taskId: string;
  status: Extract<BridgeTaskStatus, "waiting-input" | "waiting-approval">;
  updatedAt: string;
};

const EMPTY_MESSAGES: ChatMessage[] = [];
const ERROR_SYSTEM_EVENT_PREFIX = "[error]";

function isProviderErrorSystemPart(part: ChatMessage["parts"][number]) {
  return (
    part.type === "system_event" &&
    part.content.trimStart().toLowerCase().startsWith(ERROR_SYSTEM_EVENT_PREFIX)
  );
}

/**
 * A later part that shows the turn kept working. Another failed tool does not:
 * the run is still sitting on a failure.
 */
function turnContinuedAfterError(parts: ChatMessage["parts"], errorIndex: number) {
  return parts.slice(errorIndex + 1).some((part) => {
    switch (part.type) {
      case "text":
      case "thinking":
        return part.text.trim().length > 0;
      case "tool_use":
        return part.state !== "output-error";
      case "code_diff":
      case "approval":
      case "user_input":
        return true;
      default:
        return false;
    }
  });
}

/**
 * Whether the latest assistant row still represents a failure a person needs
 * to see.
 *
 * An error event stays in the transcript for the whole turn. That history is
 * not the task's current state once the turn keeps going, or once it finishes
 * without a failure stop. A turn that ends on the error, or that stops for a
 * failure, still needs the alert.
 */
function latestAssistantFailureNeedsAttention(
  messages: ChatMessage[],
  activeTurnId?: string | null,
) {
  const latestMessage = messages.at(-1);
  if (latestMessage?.role !== "assistant" ||
      (activeTurnId && latestMessage.turnId !== activeTurnId)) {
    return false;
  }

  if (latestMessage.terminalReceipt?.completedAt) {
    return latestMessage.terminalReceipt.outcome === "failed";
  }

  // Diagnostics are retained while a provider recovers. Only a completed turn
  // can establish failure; a running turn still owns its recovery.
  if (!latestMessage.completedAt && !latestMessage.terminalStopReason) {
    return false;
  }

  if (classifyProviderTurnStopReason(latestMessage.terminalStopReason) === "failed") {
    return true;
  }

  let lastErrorIndex = -1;
  latestMessage.parts.forEach((part, index) => {
    if (isProviderErrorSystemPart(part)) {
      lastErrorIndex = index;
    }
  });
  if (lastErrorIndex < 0) {
    return false;
  }

  const stopReason = latestMessage.terminalStopReason?.trim();
  if (stopReason) {
    const outcome = classifyProviderTurnStopReason(stopReason);
    if (outcome === "failed") {
      return true;
    }
    if (outcome === "cancelled") {
      return false;
    }
  }

  if (turnContinuedAfterError(latestMessage.parts, lastErrorIndex)) {
    return false;
  }

  return true;
}

/**
 * The question or approval card a task's messages hold unanswered, a question
 * first: one stays open until its own card is answered, however many others
 * were. Bridge's status and an agent run's Needs your answer both read this
 * (`agentRunDecisionOfMessages`), so every surface agrees.
 */
export function findTaskPendingDecision(
  messages: ChatMessage[],
): "waiting-input" | "waiting-approval" | null {
  if (findLatestPendingUserInput({ messages })) {
    return "waiting-input";
  }
  if (findLatestPendingApproval({ messages })) {
    return "waiting-approval";
  }
  return null;
}

export function classifyTaskStatus(args: {
  task: BridgeTaskStatusTask;
  messages?: ChatMessage[];
  activeTurnId?: string | null;
  activity?: ProviderTurnActivitySnapshot | null;
}): BridgeTaskStatus {
  if (isTaskArchived(args.task)) {
    return "idle";
  }

  const messages = args.messages ?? EMPTY_MESSAGES;
  const pendingDecision = findTaskPendingDecision(messages);
  if (pendingDecision) {
    return pendingDecision;
  }

  const turnState = resolveProviderTurnDisplayState({
    activeTurnId: args.activeTurnId ?? null,
    activity: args.activity ?? null,
  });
  if (latestAssistantFailureNeedsAttention(messages, args.activeTurnId)) {
    return "error";
  }
  if (turnState === "stalled") {
    return "stalled";
  }
  if (turnState === "responding") {
    return "running";
  }

  return "idle";
}

/** Global surfaces follow the unresolved attention projection, not failure history. */
export function resolveBridgeTaskSurfaceStatus<T extends BridgeDisplayStatus>(args: {
  status: T;
  hasCurrentFailure: boolean;
  activeTurnId?: string | null;
}): T | "running" | "idle" {
  const hiddenFailure = args.status === "error" && !args.hasCurrentFailure;
  // Snoozing an interaction changes urgency, never whether work is waiting.
  return hiddenFailure ? args.activeTurnId ? "running" : "idle" : args.status;
}

export function hasBridgeTaskAttentionStatus(status: BridgeTaskStatus) {
  return status === "waiting-input" || status === "waiting-approval";
}

export function compareBridgeTaskStatus(
  left: BridgeTaskStatus,
  right: BridgeTaskStatus,
) {
  return BRIDGE_TASK_STATUS_PRIORITY[left] - BRIDGE_TASK_STATUS_PRIORITY[right];
}

export function compareBridgeAttentionTasks(
  left: BridgeAttentionTask,
  right: BridgeAttentionTask,
) {
  const statusOrder = compareBridgeTaskStatus(left.status, right.status);
  if (statusOrder !== 0) {
    return statusOrder;
  }
  return right.updatedAt.localeCompare(left.updatedAt);
}

export function collectBridgeAttentionTasks(args: {
  tasks: readonly BridgeTaskStatusTask[];
  messagesByTask: Record<string, ChatMessage[]>;
  activeTurnIdsByTask: Record<string, string | undefined>;
  providerTurnActivityByTask: ProviderTurnActivityByTask;
}) {
  return args.tasks
    .map((task) => {
      const status = classifyTaskStatus({
        task,
        messages: args.messagesByTask[task.id] ?? EMPTY_MESSAGES,
        activeTurnId: args.activeTurnIdsByTask[task.id] ?? null,
        activity: args.providerTurnActivityByTask[task.id] ?? null,
      });
      if (!hasBridgeTaskAttentionStatus(status)) {
        return null;
      }

      return {
        taskId: task.id,
        status,
        updatedAt: task.updatedAt,
      } satisfies BridgeAttentionTask;
    })
    .filter((task): task is BridgeAttentionTask => task !== null)
    .sort(compareBridgeAttentionTasks);
}

export function matchesBridgeTaskFilter(args: {
  status: BridgeDisplayStatus;
  filter: BridgeTaskFilter;
  query?: string;
  taskTitle: string;
  workspaceName: string;
  repositoryName: string;
}) {
  const filterMatches =
    args.filter === "all" ||
    (args.filter === "attention" &&
      (args.status === "waiting-input" ||
        args.status === "waiting-approval")) ||
    args.status === args.filter;
  if (!filterMatches) {
    return false;
  }

  const query = args.query?.trim().toLowerCase() ?? "";
  if (!query) {
    return true;
  }

  return [args.taskTitle, args.workspaceName, args.repositoryName].some((value) =>
    value.toLowerCase().includes(query),
  );
}

export function isBridgeTaskFilterActive(args: {
  filter: BridgeTaskFilter;
  query?: string;
}) {
  return args.filter !== "all" || Boolean(args.query?.trim());
}

export function summarizeBridgeRespondingTasks(args: {
  tasks: BridgeRespondingTask[];
  messagesByTask: Record<string, ChatMessage[]>;
  activeTurnIdsByTask: Record<string, string | undefined>;
  providerTurnActivityByTask: ProviderTurnActivityByTask;
}) {
  const providerIds = new Set<ProviderId>();
  let respondingTaskCount = 0;
  const hasWarningTask = false;

  for (const task of args.tasks) {
    const activeTurnId = args.activeTurnIdsByTask[task.id] ?? null;
    if (!activeTurnId) {
      continue;
    }

    const messages = args.messagesByTask[task.id] ?? EMPTY_MESSAGES;
    const status = classifyTaskStatus({
      task,
      messages,
      activeTurnId,
      activity: args.providerTurnActivityByTask[task.id] ?? null,
    });
    if (status !== "running" && status !== "stalled") {
      continue;
    }

    respondingTaskCount += 1;
    // Current unresolved failures have their own projected attention mark.
    // A responding count conveys activity, never a second failure alert.
    providerIds.add(
      getRespondingProviderId({
        fallbackProviderId: task.provider,
        messages,
      }),
    );
  }

  return {
    respondingTaskCount,
    respondingProviderIds: Array.from(providerIds),
    hasWarningTask,
  };
}

export function countBridgeAttentionTasks(args: {
  tasks: readonly BridgeTaskStatusTask[];
  messagesByTask: Record<string, ChatMessage[]>;
  activeTurnIdsByTask: Record<string, string | undefined>;
  providerTurnActivityByTask: ProviderTurnActivityByTask;
}) {
  return collectBridgeAttentionTasks(args).length;
}

/**
 * Count only runtime sessions that Bridge View can classify. Cold workspace
 * shell summaries intentionally remain out of this count because they do not
 * include messages or active-turn state.
 */
export function countBridgeAttentionTasksAcrossWorkspaces(args: {
  workspaceIds: readonly string[];
  activeWorkspaceId?: string | null;
  activeSession?: BridgeTaskStatusSession | null;
  runtimeSessionsByWorkspaceId: Record<
    string,
    BridgeTaskStatusSession | undefined
  >;
  providerTurnActivityByTask: ProviderTurnActivityByTask;
}) {
  let count = 0;

  for (const workspaceId of args.workspaceIds) {
    const session =
      workspaceId === args.activeWorkspaceId
        ? (args.activeSession ?? null)
        : (args.runtimeSessionsByWorkspaceId[workspaceId] ?? null);
    if (!session) {
      continue;
    }
    count += countBridgeAttentionTasks({
      tasks: session.tasks,
      messagesByTask: session.messagesByTask,
      activeTurnIdsByTask: session.activeTurnIdsByTask,
      providerTurnActivityByTask: args.providerTurnActivityByTask,
    });
  }

  return count;
}
