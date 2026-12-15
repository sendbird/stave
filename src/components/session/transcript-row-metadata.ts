import type { ChatMessage } from "@/types/chat";
import { buildConversationDateSeparators } from "./conversation-time";
import { buildModelChangeMarkers, buildUserMessageGroups } from "./chat-panel-row-groups";

function project(m: ChatMessage) {
  const { id, role, providerId, model, modelInfo, startedAt, completedAt, steerDeliveryState,
    dispatchedFromQueue, agentRunPrompt, questionReply, turnId, isStreaming, usage, nativeProviderSessionId } = m;
  return { id, role, providerId, model, modelInfo, startedAt, completedAt, steerDeliveryState,
    dispatchedFromQueue, agentRunPrompt, questionReply, turnId, isStreaming, usage, nativeProviderSessionId };
}
export type RowMetadata = ReturnType<typeof project>;

// One cache per mounted list. Never retain the body or parts of an old response.
export function createRowMetadataSelector() {
  const projections = new WeakMap<ChatMessage, RowMetadata>();
  let previous: RowMetadata[] = [];
  return (messages: readonly ChatMessage[]) => {
    let next: RowMetadata[] | undefined;
    for (const [i, message] of messages.entries()) {
      const old = previous[i];
      let row = projections.get(message);
      if (!row) {
        row = project(message);
        if (old && (Object.keys(row) as (keyof RowMetadata)[]).every(k => old[k] === row![k])) row = old;
        projections.set(message, row);
      }
      if (old !== row) next ??= previous.slice(0, i);
      next?.push(row);
    }
    previous = next ?? (messages.length === previous.length ? previous : previous.slice(0, messages.length));
    return previous;
  };
}

export function rowRelationships(rows: RowMetadata[]) {
  const dateSeparators = buildConversationDateSeparators(rows);
  return {
    dateSeparators,
    modelChangeMarkers: buildModelChangeMarkers(rows),
    userMessageGroups: buildUserMessageGroups(rows, dateSeparators),
  };
}
