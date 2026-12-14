/**
 * Renderer view of agent assignments, keyed by the task each one created, so
 * Bridge and task surfaces can say which agent a task runs as. Refreshed on
 * `agents:changed`.
 *
 * Selectors return stored references only: read one task's entry
 * (`byTaskId[taskId]`), never build a list in a selector.
 */
import { useEffect } from "react";
import { create } from "zustand";
import type { AgentsBridgeApi } from "@/lib/agents/api";
import type { AgentAssignment } from "@/lib/agents/assign";
import { fixedModelOf, type FixedAgentModel } from "@/lib/agents/selector-choice";
import type { TaskClass } from "@/lib/providers/auto-routing-profile";
import type { AgentPreferredProvider } from "@/lib/agents/schema";
import type { RoutingDecisionConfig } from "@/lib/providers/routing-decision";

export type TaskAgent = Pick<
  AgentAssignment,
  | "agentConfigId"
  | "agentName"
  | "agentContentHash"
  | "received"
  | "support"
  | "state"
  | "providerId"
  | "model"
  | "workspaceMode"
  | "branch"
  | "detail"
  | "createdAt"
  | "updatedAt"
> & {
  assignmentId: string;
  /** The recorded agent's permission, so a switch can tell whether it widens. */
  agentPermission: AgentAssignment["agent"]["permission"];
  /** The recorded agent's colour, so its avatar matches the Agents surface. */
  agentAppearance: AgentAssignment["agent"]["appearance"];
  /** The agent exactly as the assignment saved it, so "edited since" compares like with like. */
  agentSnapshot: AgentAssignment["agent"];
  /** The task class an auto-model agent routes as; Stave Auto uses it on every turn. */
  agentTaskClass: TaskClass | null;
  agentDecision?: RoutingDecisionConfig;
  /** Where an auto-model agent would rather start; Auto applies it at a task boundary. */
  agentPreferredProvider: AgentPreferredProvider | null;
  /** The model a fixed-model agent declares; its default route and not a user pin. */
  agentFixedModel: FixedAgentModel | null;
  /** The recorded agent's workflow and check-ins, which its runs follow. */
  agentWorkflow: AgentAssignment["agent"]["workflow"];
  agentCheckIns: AgentAssignment["agent"]["checkIns"];
  agentTools?: AgentAssignment["agent"]["tools"];
  /** Whether its runs end with a Reviewer stage and a fix stage (`review-before-done.ts`). */
  agentReviewBeforeDone?: AgentAssignment["agent"]["reviewBeforeDone"];
};

interface AgentAssignmentsState {
  byTaskId: Record<string, TaskAgent>;
  loaded: boolean;
  load: () => Promise<void>;
  /**
   * Applies one assignment the renderer just recorded or ended, so the task's
   * surfaces and its draft change in the same render instead of waiting for
   * the next `load`.
   */
  apply: (row: AgentAssignment) => void;
}

/** The most assignments one load reads; older tasks lose their badge first. */
const LOAD_LIMIT = 500;

function agentsApi(): AgentsBridgeApi | null {
  return typeof window === "undefined" ? null : (window.api?.agents ?? null);
}

export function indexAssignmentsByTask(assignments: readonly AgentAssignment[]): Record<string, TaskAgent> {
  const byTaskId: Record<string, TaskAgent> = {};
  const seen = new Set<string>();
  // Newest first from the host; the first assignment seen for a task wins. A
  // task whose newest row ended runs with its own settings again: no agent.
  for (const row of assignments) {
    if (!row.taskId || seen.has(row.taskId)) continue;
    seen.add(row.taskId);
    if (row.endedAt) continue;
    byTaskId[row.taskId] = {
      assignmentId: row.id,
      agentConfigId: row.agentConfigId,
      agentName: row.agentName,
      agentPermission: row.agent.permission,
      agentAppearance: row.agent.appearance,
      agentSnapshot: row.agent,
      agentTaskClass: row.agent.model.mode === "auto" ? (row.agent.model.taskClass ?? null) : null,
      ...(row.agent.model.mode === "auto" && row.agent.model.decision ? { agentDecision: row.agent.model.decision } : {}),
      agentPreferredProvider: row.agent.model.mode === "auto" ? (row.agent.model.preferredProvider ?? null) : null,
      agentFixedModel: fixedModelOf(row.agent),
      agentWorkflow: row.agent.workflow,
      agentCheckIns: row.agent.checkIns,
      agentTools: row.agent.tools,
      ...(row.agent.reviewBeforeDone ? { agentReviewBeforeDone: row.agent.reviewBeforeDone } : {}),
      agentContentHash: row.agentContentHash,
      received: row.received,
      support: row.support,
      state: row.state,
      providerId: row.providerId,
      model: row.model,
      workspaceMode: row.workspaceMode,
      branch: row.branch,
      detail: row.detail,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
  return byTaskId;
}

export const useAgentAssignmentsStore = create<AgentAssignmentsState>()((set) => ({
  byTaskId: {},
  loaded: false,
  load: async () => {
    const api = agentsApi();
    if (!api) return;
    const result = await api.listAssignments({ limit: LOAD_LIMIT }).catch(() => null);
    if (!result?.ok) return;
    set({ byTaskId: indexAssignmentsByTask(result.value), loaded: true });
  },
  apply: (row) => {
    if (!row.taskId) return;
    const taskId = row.taskId;
    set((state) => {
      const { [taskId]: _previous, ...rest } = state.byTaskId;
      return { byTaskId: { ...rest, ...indexAssignmentsByTask([row]) } };
    });
  },
}));

let syncConsumers = 0;
let unsubscribeChanged: (() => void) | null = null;

/** Share one subscription until the last surface reading the store unmounts. */
export function useAgentAssignmentsSync() {
  useEffect(() => {
    const api = agentsApi();
    if (!api) return;
    syncConsumers += 1;
    if (syncConsumers === 1) {
      unsubscribeChanged = api.subscribeChanged(() => void useAgentAssignmentsStore.getState().load());
      void useAgentAssignmentsStore.getState().load();
    }
    return () => {
      syncConsumers -= 1;
      if (syncConsumers === 0) {
        unsubscribeChanged?.();
        unsubscribeChanged = null;
      }
    };
  }, []);
}
