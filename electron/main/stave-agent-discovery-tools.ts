import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AgentRun } from "../../src/lib/agent-runs/domain";
import type { AgentConfig } from "../../src/lib/agents/schema";
import { AgentRunListArgsSchema } from "./ipc/agent-run-schemas";

interface AgentDiscoveryDeps {
  resolveCaller(): Promise<unknown>;
  listAgents(): { agents: readonly AgentConfig[]; savedAgentsReady: boolean };
  listRuns(args: { workspaceId?: string; limit: number }): Promise<readonly AgentRun[]>;
}

function result(payload: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

export function registerAgentDiscoveryTools(server: McpServer, deps: AgentDiscoveryDeps) {
  server.registerTool(
    "stave_list_agents",
    {
      description: "List active built-in and saved agents by name, ID and supported roles. Use a delegate agent's ID with stave_delegate_task, subject to the calling agent's permissions.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true },
    },
    async () => {
      await deps.resolveCaller();
      const { agents, savedAgentsReady } = deps.listAgents();
      return result({
        savedAgentsReady,
        agents: agents.map(({ id, name, source, usableAs }) => ({ id, name, source, usableAs })),
      });
    },
  );

  server.registerTool(
    "stave_list_agent_runs",
    {
      description: "List recent agent runs and their current stage, state and pause or stop reason. Omit workspaceId to list across projects. Returns up to 20 runs by default, at most 50.",
      inputSchema: z.object({
        workspaceId: AgentRunListArgsSchema.shape.workspaceId,
        limit: z.number().int().min(1).max(50).default(20),
      }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      await deps.resolveCaller();
      const runs = await deps.listRuns(args);
      return result({
        runs: runs.map((run) => ({
          id: run.id,
          workspaceId: run.workspaceId,
          leadTaskId: run.leadTaskId,
          workflow: run.workflow.name,
          stage: run.workflow.stages[run.currentStageIndex]?.title ?? null,
          state: run.state,
          pauseReason: run.pauseReason,
          stopReason: run.stopReason,
          updatedAt: run.updatedAt,
        })),
      });
    },
  );
}
