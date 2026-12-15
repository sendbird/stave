import { helperKeepsParentProvider, type AdaptiveRunPolicy, type AgentResourceSnapshot } from "../../../src/lib/agent-runs/resources";
import type { ProviderUsageSummary, TeamProviderId } from "../../../src/lib/agent-runs/provider-usage";

/** What a run's turn reads about its team limits, beside the stage context. Model-facing, so not localized. */
export function buildTeamLimitsInstructions(policy: AdaptiveRunPolicy, hasProviderUsage: boolean) {
  const helpersCrossProviders = !helperKeepsParentProvider(policy);
  return "Stave stops unfinished runs at the shared turn ceiling. Supervised saved-Agent helpers spend held turns first, then shared turns. When only the parent's integration turn is free, new helpers are refused and helpers without held turns stop. One-turn and detached helpers and user replies in the parent run do not count. Replies to supervised helpers count. "
        + (helpersCrossProviders ? "A helper Agent may run on its own provider. " : "Helpers stay on this run's provider. ")
        + (hasProviderUsage
          ? "providerUsage is each provider's account usage at Stave's last reading; the user's other tasks share these accounts. Unknown means no recent reading, not headroom. "
            + (helpersCrossProviders
              ? "Start no new helper work on an exhausted provider or model. While a provider is low, send new parallel work to the other one; at critical, leave the rest to the user's other tasks and only finish work already running there unless no other provider can do it. Stave refuses a new subagent on an exhausted provider or model, and on a critical provider while the other has room, unless you pass usageOverride \"user-request\" because the user asked for it. "
              : "")
          : "")
        + "Read stave_get_agent_run for linked stage turn ids. If another same-provider model or effort is justified by these turns, propose it with stave_request_agent_resources for the next turn. When the user explicitly asks for a model or effort, propose it at once with reason user-request, citing the turn where they asked. Permissions and pinned settings do not change. Pins cover this run's own turns only, not its helpers: pick each helper's model and effort for its work. Environment/permission failures are blockers, not capability escalation evidence.";
}

export function teamLimitsContextPart(policy: AdaptiveRunPolicy, budget: AgentResourceSnapshot | null, turnKey: string,
  providerUsage?: Record<TeamProviderId, ProviderUsageSummary>) {
  const limits = budget ? { teamTurns: budget.teamTurns, spent: budget.spent, reservedForHelpers: budget.reserved, remaining: budget.remaining,
    helpersWorking: budget.activeHelpers, helpersStarted: budget.helpersLaunched } : { teamTurns: policy.teamTurns };
  return { type: "retrieved_context" as const, sourceId: "stave:team-limits", title: "Run team limits",
    content: JSON.stringify({
      instruction: buildTeamLimitsInstructions(policy, Boolean(providerUsage)),
      helperLimits: { atOnce: policy.concurrentHelpers, total: policy.totalHelpers },
      provider: policy.providerId, modelPinned: policy.modelLocked, effortPinned: policy.effortLocked, allowedModels: policy.allowedModels,
      // Live readings and counters follow the frozen policy and its instructions.
      limits, ...(providerUsage ? { providerUsage } : {}), currentTurnKey: turnKey }) };
}
