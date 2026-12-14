import { describe, expect, test } from "bun:test";
import { registerTaskTools, TASK_TOOL_NAMES, type TaskToolCaller, type TaskToolDeps } from "../electron/main/stave-task-tools";
import { buildStaveLocalMcpServerInstructions } from "../electron/main/stave-mcp-server-instructions";
import {
  isAlwaysAllowedStaveLocalMcpTool,
  isPromptFreeStaveLocalMcpTool,
} from "../electron/providers/stave-local-mcp-approval";
import {
  CLAUDE_READ_ONLY_DELEGATION_DISALLOWED_TOOLS,
  DENIED_READ_ONLY_DELEGATION_STAVE_TOOLS,
  READ_ONLY_DELEGATION_STAVE_TOOLS,
} from "../src/lib/runs/read-only-delegation";
import { toStaveToolDisplayName } from "../src/lib/tool-display-name";

type Handler = (input: Record<string, unknown>) => Promise<{ structuredContent: Record<string, unknown> }>;

function setup(options: { caller?: TaskToolCaller | null; stop?: Awaited<ReturnType<TaskToolDeps["stop"]>> } = {}) {
  const tools = new Map<string, Handler>();
  const lists: Array<Parameters<TaskToolDeps["list"]>[0]> = [];
  const stops: Array<Parameters<TaskToolDeps["stop"]>[0]> = [];
  registerTaskTools({ registerTool: (name: string, _config: unknown, handler: Handler) => { tools.set(name, handler); } } as never, {
    search: async () => [],
    list: async (args) => {
      lists.push(args);
      return { workspaceId: args.workspaceId, total: 7, tasks: [] };
    },
    stop: async (args) => {
      stops.push(args);
      return options.stop ?? { ...args, stopped: true, turnId: "turn-1" };
    },
    caller: async () => options.caller ?? null,
  });
  return { tools, lists, stops };
}

describe("task MCP tools", () => {
  test("listing defaults to the calling workspace and 20 rows, and needs a workspace from an external client", async () => {
    const inTurn = setup({ caller: { workspaceId: "w-turn", taskId: "t-turn" } });
    const listed = await inTurn.tools.get("stave_list_tasks")!({});
    expect(inTurn.lists).toEqual([{ workspaceId: "w-turn", limit: 20 }]);
    expect(listed.structuredContent).toEqual({ workspaceId: "w-turn", total: 7, tasks: [], shown: 0 });
    await inTurn.tools.get("stave_list_tasks")!({ workspaceId: "w-other", includeArchived: true, includeSubagents: false, limit: 5 });
    expect(inTurn.lists[1]).toEqual({ workspaceId: "w-other", includeArchived: true, includeSubagents: false, limit: 5 });

    const external = setup();
    await expect(external.tools.get("stave_list_tasks")!({})).rejects.toThrow("Supply a workspaceId");
    expect(external.lists).toEqual([]);
    // A turn whose grant names no workspace needs one too.
    const noWorkspace = setup({ caller: { workspaceId: null, taskId: "t-turn" } });
    await expect(noWorkspace.tools.get("stave_list_tasks")!({})).rejects.toThrow("Supply a workspaceId");
    expect(noWorkspace.lists).toEqual([]);
  });

  test("a turn cannot stop its own task; the host is not asked", async () => {
    const { tools, stops } = setup({ caller: { workspaceId: "w1", taskId: "t1" } });
    const result = await tools.get("stave_stop_task")!({ workspaceId: "w1", taskId: "t1" });
    expect(result.structuredContent).toMatchObject({ stopped: false, reason: "self" });
    expect(stops).toEqual([]);
  });

  test("a stop reports the stopped turn, or the host's refusal with a next step", async () => {
    const stopped = setup();
    expect((await stopped.tools.get("stave_stop_task")!({ workspaceId: "w1", taskId: "t1" })).structuredContent)
      .toEqual({ workspaceId: "w1", taskId: "t1", stopped: true, turnId: "turn-1" });
    expect(stopped.stops).toEqual([{ workspaceId: "w1", taskId: "t1" }]);

    const refused = setup({ stop: { workspaceId: "w1", taskId: "t2", stopped: false, reason: "delegated" } });
    const result = (await refused.tools.get("stave_stop_task")!({ workspaceId: "w1", taskId: "t2" })).structuredContent;
    expect(result).toMatchObject({ stopped: false, reason: "delegated" });
    expect(String(result.message)).toContain("stave_stop_delegated_task");
  });

  test("listing runs everywhere without asking; stopping asks, and read-only runs cannot stop", () => {
    expect([...TASK_TOOL_NAMES]).toEqual(["stave_search_tasks", "stave_list_tasks", "stave_stop_task"]);
    expect(isAlwaysAllowedStaveLocalMcpTool("stave_search_tasks")).toBe(true);
    expect(isPromptFreeStaveLocalMcpTool("stave_search_tasks", "dontAsk")).toBe(true);
    expect(isAlwaysAllowedStaveLocalMcpTool("mcp__stave-local-mcp__stave_list_tasks")).toBe(true);
    expect(READ_ONLY_DELEGATION_STAVE_TOOLS).toContain("stave_list_tasks");
    expect(isPromptFreeStaveLocalMcpTool("stave_list_tasks", "dontAsk")).toBe(true);

    expect(isAlwaysAllowedStaveLocalMcpTool("stave_stop_task")).toBe(false);
    expect(DENIED_READ_ONLY_DELEGATION_STAVE_TOOLS).toContain("stave_stop_task");
    expect(CLAUDE_READ_ONLY_DELEGATION_DISALLOWED_TOOLS).toContain("mcp__stave-local-mcp__stave_stop_task");
    expect(isPromptFreeStaveLocalMcpTool("stave_stop_task", "dontAsk")).toBe(false);
    expect(isPromptFreeStaveLocalMcpTool("stave_stop_task", "auto")).toBe(true);
  });

  test("the server instructions and the transcript name both tools", () => {
    const instructions = buildStaveLocalMcpServerInstructions();
    for (const name of TASK_TOOL_NAMES) expect(instructions).toContain(name);
    expect(toStaveToolDisplayName("mcp__stave-local-mcp__stave_search_tasks")).toBe("Search tasks");
    expect(toStaveToolDisplayName("mcp__stave-local-mcp__stave_list_tasks")).toBe("View tasks");
    expect(toStaveToolDisplayName("mcp__stave-local-mcp__stave_stop_task")).toBe("Stop task");
  });
});
