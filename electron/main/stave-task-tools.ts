import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SearchTasksArgsSchema, type SearchTasksArgs, type TaskSearchResult } from "../../src/lib/task-search/task-search-ipc";
import type {
  ManagedTaskStopRefusal,
  WorkspaceTaskSummary,
} from "../host-service/local-mcp-task-list";

export const TASK_TOOL_NAMES = ["stave_search_tasks", "stave_list_tasks", "stave_stop_task"] as const;

const LIST_DEFAULT_LIMIT = 20;
const LIST_MAX_LIMIT = 100;

/** The calling Stave turn, when there is one. External clients have none; a turn's grant may carry no workspace. */
export interface TaskToolCaller {
  workspaceId: string | null;
  taskId: string;
}

export interface TaskToolDeps {
  search: (args: SearchTasksArgs) => Promise<TaskSearchResult[]>;
  list: (args: {
    workspaceId: string;
    includeArchived?: boolean;
    includeSubagents?: boolean;
    limit?: number;
  }) => Promise<{ workspaceId: string; total: number; tasks: WorkspaceTaskSummary[] }>;
  stop: (args: { workspaceId: string; taskId: string }) => Promise<{
    workspaceId: string;
    taskId: string;
    stopped: boolean;
    turnId?: string;
    reason?: ManagedTaskStopRefusal;
  }>;
  caller: () => Promise<TaskToolCaller | null>;
}

const STOP_REFUSAL_TEXT: Record<ManagedTaskStopRefusal | "self", string> = {
  notManaged: "This task runs in Stave itself (the user's own task, or one an agent run, schedule or tracker kickoff started); stop it in Stave.",
  notExternal: "Stave holds control of this task, not a Local MCP client; stop it in Stave.",
  delegated: "This task is a subagent; stop it from its parent with stave_stop_delegated_task.",
  notRunning: "The task has no running turn.",
  self: "A turn cannot stop its own task; finish the turn instead.",
};

function result(payload: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

/**
 * Task discovery and control for Local MCP clients.
 *
 * `stave_list_tasks` closes the gap between `stave_run_task` (which returns the
 * one id it created) and `stave_get_task` / `stave_respond_user_input` (which
 * need an id): without it, a client cannot find a task it did not start. It
 * only reads.
 *
 * `stave_stop_task` stops the running turn of a task an external client drives
 * — the counterpart of `stave_run_task`. The host refuses a task the user, a
 * Stave supervisor or a delegation ledger owns, so a client cannot interrupt
 * work it has no claim to; those keep their own stop paths.
 */
export function registerTaskTools(server: McpServer, deps: TaskToolDeps) {
  server.registerTool(
    "stave_search_tasks",
    {
      description:
        "Find tasks by title, workspace, branch or project across registered projects. Supply an empty query for recent tasks. Returns task and workspace IDs for stave_get_task. Searches metadata only; archived tasks are opt-in and delegated children are omitted.",
      inputSchema: SearchTasksArgsSchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      await deps.caller();
      return result({ tasks: await deps.search(args) });
    },
  );

  server.registerTool(
    "stave_list_tasks",
    {
      description:
        "List a workspace's tasks, most recently updated first, with who drives each one (interactive: runs in Stave itself, including agent runs and schedules; external: a Local MCP client or subagent delegation; stave: Stave holds managed control), its running turn and how many approvals and questions wait in its latest 40 messages (stave_get_task reads further back). Use it to find a task id for stave_get_task or stave_respond_user_input. Archived tasks and subagents are left out unless asked for. Read-only.",
      inputSchema: {
        workspaceId: z
          .string()
          .min(1)
          .optional()
          .describe("Workspace id. Omit inside a Stave turn to list the calling workspace."),
        includeArchived: z.boolean().optional().describe("Include archived tasks. Defaults to false."),
        includeSubagents: z
          .boolean()
          .optional()
          .describe("Include tasks a subagent delegation created. Defaults to false."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(LIST_MAX_LIMIT)
          .optional()
          .describe(`Most rows to return. Defaults to ${LIST_DEFAULT_LIMIT}.`),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ workspaceId, includeArchived, includeSubagents, limit }) => {
      const target = workspaceId ?? (await deps.caller())?.workspaceId;
      if (!target) {
        throw new Error("Supply a workspaceId; stave_list_repositories lists them.");
      }
      const listed = await deps.list({
        workspaceId: target,
        ...(includeArchived === undefined ? {} : { includeArchived }),
        ...(includeSubagents === undefined ? {} : { includeSubagents }),
        limit: limit ?? LIST_DEFAULT_LIMIT,
      });
      return result({ ...listed, shown: listed.tasks.length });
    },
  );

  server.registerTool(
    "stave_stop_task",
    {
      description:
        "Stop the running turn of a task a Local MCP client started with stave_run_task. The conversation stays; continue it later with stave_run_task and the same taskId. Refused, with a reason, for a task that runs in Stave itself, a subagent (use stave_stop_delegated_task), the calling turn's own task, or a task with no running turn.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        taskId: z.string().min(1).describe("Task id."),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ workspaceId, taskId }) => {
      const caller = await deps.caller();
      if (caller?.taskId === taskId) {
        return result({ workspaceId, taskId, stopped: false, reason: "self", message: STOP_REFUSAL_TEXT.self });
      }
      const stop = await deps.stop({ workspaceId, taskId });
      return result({
        workspaceId: stop.workspaceId,
        taskId: stop.taskId,
        stopped: stop.stopped,
        ...(stop.turnId ? { turnId: stop.turnId } : {}),
        ...(stop.stopped ? {} : {
          reason: stop.reason ?? "notRunning",
          message: STOP_REFUSAL_TEXT[stop.reason ?? "notRunning"],
        }),
      });
    },
  );
}
