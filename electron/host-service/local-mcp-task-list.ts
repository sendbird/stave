/**
 * Task listing and the external-only stop rule for the Local MCP task tools
 * (`stave_list_tasks`, `stave_stop_task`). Pure: the runtime supplies the
 * session and a message reader, so this file holds the rules and the runtime
 * keeps the I/O.
 */
import { getTaskControlOwner, isTaskManaged } from "../../src/lib/tasks";
import type { ProviderId } from "../../src/lib/providers/provider.types";
import type { ChatMessage, Task } from "../../src/types/chat";
import { findPendingApprovals, findPendingUserInputs } from "./local-mcp-pending";

/** One row of `listWorkspaceTasks`. */
export interface WorkspaceTaskSummary {
  taskId: string;
  title: string;
  provider: ProviderId;
  updatedAt: string;
  archived: boolean;
  /**
   * Who drives the task: `interactive` runs in Stave itself (the user's task,
   * an agent run, a schedule, a tracker kickoff); `external` is driven by a
   * Local MCP client or a subagent delegation; `stave` is managed by Stave.
   */
  control: "interactive" | "external" | "stave";
  parentTaskId: string | null;
  activeTurnId: string | null;
  /** Null when the task's saved history cannot be read; `getTaskStatus` reports the cause. */
  pendingApprovalCount: number | null;
  pendingUserInputCount: number | null;
}

export interface WorkspaceTaskListArgs {
  workspaceId: string;
  includeArchived?: boolean;
  includeSubagents?: boolean;
  limit?: number;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
/**
 * How many of a task's latest messages the pending counts scan: the same window
 * the supervisors read (`getTaskSupervisionSnapshot`). An approval or question
 * older than that is not counted here; `stave_get_task` reads 120 messages.
 */
export const WORKSPACE_TASK_LIST_PENDING_SCAN = 40;

/**
 * One workspace's tasks, most recently updated first. Delegated subagents and
 * archived tasks are left out unless asked for, matching the task list the
 * user sees. Only the rows returned read their messages, in one batch
 * (`readMessages` receives their ids and returns a per-task decoder), and one
 * unreadable history leaves its counts unknown instead of failing the list.
 */
export function summarizeWorkspaceTasks(args: WorkspaceTaskListArgs & {
  tasks: readonly Task[];
  activeTurnIdsByTask: Readonly<Record<string, string | undefined>>;
  readMessages: (taskIds: readonly string[]) => (taskId: string) => ChatMessage[];
}) {
  const matched = args.tasks
    .filter((task) => (args.includeArchived || !task.archivedAt) && (args.includeSubagents || !task.parentTaskId))
    .sort((left, right) => (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0));
  const limit = Math.min(Math.max(1, Math.trunc(args.limit ?? DEFAULT_LIMIT)), MAX_LIMIT);
  const shown = matched.slice(0, limit);
  const decode = args.readMessages(shown.map((task) => task.id));
  const tasks = shown.map((task): WorkspaceTaskSummary => {
    let messages: ChatMessage[] | null;
    try {
      messages = decode(task.id);
    } catch {
      messages = null;
    }
    return {
      taskId: task.id,
      title: task.title,
      provider: task.provider,
      updatedAt: task.updatedAt,
      archived: Boolean(task.archivedAt),
      control: isTaskManaged(task) ? getTaskControlOwner(task) : "interactive",
      parentTaskId: task.parentTaskId ?? null,
      activeTurnId: args.activeTurnIdsByTask[task.id] ?? null,
      pendingApprovalCount: messages ? findPendingApprovals(messages).length : null,
      pendingUserInputCount: messages ? findPendingUserInputs(messages).length : null,
    };
  });
  return { workspaceId: args.workspaceId, total: matched.length, tasks };
}

/** Why `stopManagedTaskTurn` left a task running. */
export type ManagedTaskStopRefusal = "notManaged" | "notExternal" | "delegated" | "notRunning";

/**
 * Whether a managed-task stop must leave this task alone. `externalOnly` is
 * the Local MCP rule: only a task an external client drives, and never one a
 * delegation ledger owns (that has its own stop, which also cancels the row).
 */
export function managedTaskStopRefusal(args: {
  task: Pick<Task, "controlMode" | "controlOwner" | "parentTaskId">;
  activeTurnId: string | undefined;
  externalOnly?: boolean;
}): ManagedTaskStopRefusal | null {
  if (!isTaskManaged(args.task)) return "notManaged";
  if (args.externalOnly && getTaskControlOwner(args.task) !== "external") return "notExternal";
  if (args.externalOnly && args.task.parentTaskId) return "delegated";
  return args.activeTurnId ? null : "notRunning";
}
