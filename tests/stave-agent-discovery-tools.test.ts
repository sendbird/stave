import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAgentDiscoveryTools } from "../electron/main/stave-agent-discovery-tools";
import { isAlwaysAllowedStaveLocalMcpTool, isPromptFreeStaveLocalMcpTool } from "../electron/providers/stave-local-mcp-approval";
import type { AgentRun } from "../src/lib/agent-runs/domain";
import { BUILTIN_AGENTS } from "../src/lib/agents/starters";

test("agent discovery exposes bounded metadata through MCP, with read-only permissions", async () => {
  const server = new McpServer({ name: "stave", version: "1" });
  const listArgs: unknown[] = [];
  let callerEnded = false;
  const agent = BUILTIN_AGENTS[0]!;
  const run = {
    id: "run-1",
    workspaceId: "workspace-1",
    leadTaskId: "task-1",
    workflow: { name: "Build", stages: [{ title: "Work" }, { title: "Review" }] },
    currentStageIndex: 1,
    state: "running",
    pauseReason: null,
    stopReason: null,
    updatedAt: "2026-12-14T10:00:00Z",
    assignment: "Private assignment",
  } as unknown as AgentRun;
  registerAgentDiscoveryTools(server, {
    resolveCaller: async () => {
      if (callerEnded) throw new Error("Turn ended");
    },
    listAgents: () => ({ agents: [agent], savedAgentsReady: false }),
    listRuns: async (args) => { listArgs.push(args); return [run]; },
  });
  const client = new Client({ name: "client", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name)).toEqual(["stave_list_agents", "stave_list_agent_runs"]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(isAlwaysAllowedStaveLocalMcpTool(tool.name)).toBe(true);
      expect(isPromptFreeStaveLocalMcpTool(tool.name, "dontAsk")).toBe(true);
    }
    const agents = await client.callTool({ name: "stave_list_agents", arguments: {} });
    expect(agents.structuredContent).toEqual({
      savedAgentsReady: false,
      agents: [{ id: agent.id, name: agent.name, source: agent.source, usableAs: agent.usableAs }],
    });

    const runs = await client.callTool({
      name: "stave_list_agent_runs",
      arguments: { workspaceId: "workspace-1" },
    });
    expect(runs.structuredContent).toEqual({ runs: [{
      id: "run-1", workspaceId: "workspace-1", leadTaskId: "task-1",
      workflow: "Build", stage: "Review", state: "running", pauseReason: null, stopReason: null,
      updatedAt: "2026-12-14T10:00:00Z",
    }] });
    expect(listArgs).toEqual([{ workspaceId: "workspace-1", limit: 20 }]);

    expect((await client.callTool({ name: "stave_list_agent_runs", arguments: { limit: 51 } })).isError).toBe(true);
    callerEnded = true;
    expect((await client.callTool({ name: "stave_list_agent_runs", arguments: {} })).isError).toBe(true);
    expect(listArgs).toHaveLength(1);
  } finally {
    await client.close();
  }
});
