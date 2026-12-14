import { buildBridgeAgentFacts, shareBridgeAgentFacts, type BridgeAgentFacts } from "@/lib/bridge/agent-tree";
import type { BridgeTaskRow } from "@/lib/bridge/task-rows";
import type { ProviderTurnActivitySnapshot } from "@/lib/providers/turn-status";
import type { AppState } from "@/store/app-store.types";
import type { ChatMessage } from "@/types/chat";

/** Cache each row's inputs, not just its output: unrelated chunks do no work. */
export function createBridgeAgentFactsSelector(rows: readonly BridgeTaskRow[]) {
  const cache = new Map<string, {
    activity: ProviderTurnActivitySnapshot | null;
    messages: ChatMessage[] | undefined;
    facts: BridgeAgentFacts;
  }>();
  let previous: Readonly<Record<string, BridgeAgentFacts>> = {};
  let previousState: AppState | undefined;
  return (state: AppState) => {
    if (state === previousState) return previous;
    const next: Record<string, BridgeAgentFacts> = {};
    for (const row of rows) {
      const snapshot = row.activeTurnId ? state.providerTurnActivityByTask[row.task.id] : undefined;
      const activity = snapshot && snapshot.turnId === row.activeTurnId ? snapshot : null;
      const messages = row.repositoryPath !== state.repositoryPath
        ? undefined
        : row.workspaceId === state.activeWorkspaceId
          ? state.messagesByTask[row.task.id]
          : state.workspaceRuntimeCacheById[row.workspaceId]?.messagesByTask[row.task.id];
      const cached = cache.get(row.key);
      const facts = cached && cached.activity === activity && cached.messages === messages
        ? cached.facts
        : buildBridgeAgentFacts({ activity, messages });
      cache.set(row.key, { activity, messages, facts });
      next[row.key] = facts;
    }
    previous = shareBridgeAgentFacts(previous, next);
    previousState = state;
    return previous;
  };
}
