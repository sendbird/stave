import type { BridgeEvent } from "./types";
import { appendBoundedText, truncateBufferedText } from "./provider-buffering";
import { isRecord } from "./codex-app-server-json";
import { toText } from "./utils";
import { mapCodexTurnPlanToTodoEvent } from "./codex-plan-mapping";

type CollabToolCallItem = {
  id?: string;
  type?: string;
  tool?: string;
  status?: string;
  receiverThreadId?: string | null;
  receiverThreadIds?: string[] | null;
  newThreadId?: string | null;
  prompt?: string | null;
  model?: string | null;
  reasoningEffort?: string | null;
  agentStatus?: unknown;
  agentsStates?: unknown;
};

type SubAgentActivityItem = {
  id?: string;
  type?: string;
  kind?: string;
  agentThreadId?: string;
  agentPath?: string;
};

type MappingResult = { handled: boolean; events: BridgeEvent[] };

type ForeignToolItem = {
  id?: string;
  type?: string;
  command?: string;
  aggregatedOutput?: string | null;
  status?: string;
  server?: string;
  tool?: string;
  arguments?: unknown;
  result?: unknown;
  error?: { message?: string | null } | null;
  query?: string;
  changes?: Array<{ path?: string }>;
};

function serialize(value: unknown) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return toText(value ?? {});
  }
}

function truncate(value: string, maxBytes: number) {
  return truncateBufferedText({ value, maxBytes });
}

/** Child item ids are provider-local, so keep them out of the parent id space. */
export function foreignToolUseId(threadId: string, itemId: string) {
  return `child:${threadId.length}:${threadId}:${itemId}`;
}

function describeForeignTool(item: ForeignToolItem) {
  switch (item.type) {
    case "commandExecution":
      return { name: "bash", input: item.command ?? "" };
    case "mcpToolCall":
      return {
        name: `${item.server ?? "mcp"}:${item.tool ?? "tool"}`,
        input: serialize(item.arguments),
      };
    case "fileChange": {
      const paths = (item.changes ?? []).flatMap(change =>
        typeof change.path === "string" && change.path.trim()
          ? [change.path.trim()]
          : [],
      );
      return { name: "fileChange", input: serialize({ paths }) };
    }
    case "webSearch":
      return { name: "web_search", input: item.query ?? "" };
    default:
      return null;
  }
}

function foreignToolOutput(item: ForeignToolItem, bufferedOutput: string) {
  switch (item.type) {
    case "commandExecution":
      return typeof item.aggregatedOutput === "string"
        ? item.aggregatedOutput
        : bufferedOutput;
    case "mcpToolCall":
      return item.error?.message
        ? `[error] ${item.error.message}`
        : toText(item.result ?? "");
    case "fileChange":
      return (item.changes ?? [])
        .flatMap(change => typeof change.path === "string" ? [change.path] : [])
        .join("\n");
    case "webSearch":
      return "";
    default:
      return bufferedOutput;
  }
}

function buildCollabInput(
  item: CollabToolCallItem,
  inputMaxBytes: number,
  identity: {
    agentId: string;
    parentToolUseId: string;
  },
): Extract<BridgeEvent, { type: "tool" }> {
  const itemId = typeof item.id === "string" ? item.id : "";
  const toolName =
    typeof item.tool === "string" && item.tool.trim()
      ? item.tool.trim()
      : "collaboration";
  const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
  return {
    type: "tool",
    ...(itemId ? { toolUseId: itemId } : {}),
    toolName: `collaboration:${toolName}`,
    input: truncate(
      serialize({
        description: prompt.split("\n", 1)[0]?.slice(0, 160) || toolName,
        ...(prompt ? { prompt } : {}),
        ...(item.model ? { model: item.model } : {}),
        ...(item.reasoningEffort ? { reasoning_effort: item.reasoningEffort } : {}),
        ...(item.receiverThreadId
          ? { receiverThreadId: item.receiverThreadId }
          : {}),
        ...(item.receiverThreadIds
          ? { receiverThreadIds: item.receiverThreadIds }
          : {}),
        ...(item.newThreadId ? { newThreadId: item.newThreadId } : {}),
      }),
      inputMaxBytes,
    ),
    state: "input-available",
    ...(identity.agentId ? { agentId: identity.agentId } : {}),
    ...(identity.parentToolUseId
      ? { parentToolUseId: identity.parentToolUseId }
      : {}),
  };
}

function buildCollabResult(
  item: CollabToolCallItem,
): Extract<BridgeEvent, { type: "tool_result" }> {
  const result = {
    ...(item.receiverThreadId
      ? { receiverThreadId: item.receiverThreadId }
      : {}),
    ...(item.receiverThreadIds
      ? { receiverThreadIds: item.receiverThreadIds }
      : {}),
    ...(item.newThreadId ? { newThreadId: item.newThreadId } : {}),
    ...(item.agentStatus !== undefined
      ? { agentStatus: item.agentStatus }
      : {}),
    ...(item.agentsStates !== undefined
      ? { agentsStates: item.agentsStates }
      : {}),
  };
  return {
    type: "tool_result",
    tool_use_id: typeof item.id === "string" ? item.id : "",
    // A successful spawn returns a handle; the worker is still running.
    ...((item.tool === "spawnAgent" || item.tool === "spawn_agent") && item.status !== "failed" ? { isPartial: true } : {}),
    output:
      item.status === "failed" && Object.keys(result).length === 0
        ? "[error] Codex collaboration call failed."
        : serialize(result),
    ...(item.status === "failed" ? { isError: true } : {}),
  };
}

export function createCodexWorkerActivityMapper(args: {
  inputMaxBytes: number;
  outputMaxBytes: number;
}) {
  const startedCollabInputs = new Map<string, Extract<BridgeEvent, { type: "tool" }>>();
  const startedActivityIds = new Set<string>();
  // Both directions of the same link. They are written and cleared together by
  // `linkChildThread` / `unlinkChildThread` so neither entry can outlive its
  // sibling.
  const toolIdByChildThreadId = new Map<string, string>();
  const childThreadIdByToolId = new Map<string, string>();
  // Threads a spawn with several receivers started: this turn's children, so
  // their requests are answered here, but no single row may claim them.
  const unattributedChildThreadIds = new Set<string>();
  const startedForeignToolIds = new Set<string>();
  const foreignToolOutputById = new Map<string, string>();

  function linkChildThread(childThreadId: string, toolUseId: string) {
    if (!childThreadId || !toolUseId) return;
    const previousToolUseId = toolIdByChildThreadId.get(childThreadId);
    if (previousToolUseId && previousToolUseId !== toolUseId) {
      childThreadIdByToolId.delete(previousToolUseId);
    }
    const previousChildId = childThreadIdByToolId.get(toolUseId);
    if (previousChildId && previousChildId !== childThreadId) {
      toolIdByChildThreadId.delete(previousChildId);
    }
    toolIdByChildThreadId.set(childThreadId, toolUseId);
    childThreadIdByToolId.set(toolUseId, childThreadId);
  }

  function unlinkChildThread(childThreadId: string) {
    const toolUseId = toolIdByChildThreadId.get(childThreadId);
    toolIdByChildThreadId.delete(childThreadId);
    if (toolUseId) childThreadIdByToolId.delete(toolUseId);
  }

  /**
   * `agentId` points *down* at a worker this call spawned, so only a collab
   * item that actually created a thread (`newThreadId`) may claim one. A
   * send/wait item that merely *targets* an existing thread spawned nothing —
   * tagging it with the receiver would tell the work graph this call created
   * that worker.
   *
   * `parentToolUseId` is never set here: it means "the tool call this one ran
   * *inside*", and the collab stream does not report that. The old value — the
   * spawn call of the thread the item *targeted* — inverted the edge and drew
   * a main-loop `send_message` as work happening inside its receiver.
   */
  function buildCollabIdentity(item: CollabToolCallItem) {
    const newThreadId =
      typeof item.newThreadId === "string" ? item.newThreadId.trim() : "";
    const isSpawn = item.tool === "spawnAgent" || item.tool === "spawn_agent";
    const receivers = isSpawn ? (item.receiverThreadIds ?? []).map((id) => id.trim()).filter(Boolean) : [];
    if (receivers.length > 1) receivers.forEach((id) => unattributedChildThreadIds.add(id));
    const spawnedThreadId = receivers.length === 1 ? receivers[0]! : "";
    return { agentId: newThreadId || spawnedThreadId, parentToolUseId: "" };
  }

  return {
    ownsChildThread(threadId: string) {
      return toolIdByChildThreadId.has(threadId) || unattributedChildThreadIds.has(threadId);
    },

    /**
     * The child thread id (Codex's `agentThreadId`) a tool-use id spawned, when
     * one is known. A tool-use id is never an agent id, so callers must resolve
     * it here instead of reusing the item id.
     */
    agentIdForToolUseId(toolUseId: string) {
      return childThreadIdByToolId.get(toolUseId);
    },

    mapStarted(itemValue: unknown): MappingResult {
      if (!isRecord(itemValue)) return { handled: false, events: [] };
      if (itemValue.type === "subAgentActivity") {
        const item = itemValue as SubAgentActivityItem;
        if (item.kind !== "started") return { handled: true, events: [] };
        const itemId = typeof item.id === "string" ? item.id : "";
        if (!itemId || startedActivityIds.has(itemId)) {
          return { handled: true, events: [] };
        }
        startedActivityIds.add(itemId);
        const agentThreadId =
          typeof item.agentThreadId === "string"
            ? item.agentThreadId.trim()
            : "";
        if (agentThreadId) {
          linkChildThread(agentThreadId, itemId);
        }
        const agentPath =
          typeof item.agentPath === "string" ? item.agentPath.trim() : "";
        const taskName =
          agentPath.split("/").filter(Boolean).at(-1) ?? "Worker";
        return {
          handled: true,
          events: [
            {
              type: "tool",
              toolUseId: itemId,
              toolName: "collaboration:spawn_agent",
              input: serialize({
                task_name: taskName,
                ...(agentThreadId ? { agentThreadId } : {}),
              }),
              state: "input-available",
              ...(agentThreadId ? { agentId: agentThreadId } : {}),
            },
          ],
        };
      }
      if (
        itemValue.type !== "collabToolCall" &&
        itemValue.type !== "collabAgentToolCall"
      ) {
        return { handled: false, events: [] };
      }
      const item = itemValue as CollabToolCallItem;
      const itemId = typeof item.id === "string" ? item.id : "";
      if (!itemId || startedCollabInputs.has(itemId)) {
        return { handled: true, events: [] };
      }
      const identity = buildCollabIdentity(item);
      if (identity.agentId) linkChildThread(identity.agentId, itemId);
      const event = buildCollabInput(item, args.inputMaxBytes, identity);
      startedCollabInputs.set(itemId, event);
      return {
        handled: true,
        events: [event],
      };
    },

    mapCompleted(itemValue: unknown): MappingResult {
      if (!isRecord(itemValue)) return { handled: false, events: [] };
      if (itemValue.type === "subAgentActivity") {
        return { handled: true, events: [] };
      }
      if (
        itemValue.type !== "collabToolCall" &&
        itemValue.type !== "collabAgentToolCall"
      ) {
        return { handled: false, events: [] };
      }
      const item = itemValue as CollabToolCallItem;
      const itemId = typeof item.id === "string" ? item.id : "";
      const identity = buildCollabIdentity(item);
      const startedInput = startedCollabInputs.get(itemId);
      startedCollabInputs.delete(itemId);
      if (itemId && identity.agentId) linkChildThread(identity.agentId, itemId);
      return {
        handled: true,
        events: [
          ...(!startedInput
            ? [
                buildCollabInput(
                  item,
                  args.inputMaxBytes,
                  buildCollabIdentity(item),
                ),
              ]
            // A spawn often learns its child id only on completion. Publish
            // that link before child plans arrive, keeping the original input.
            : identity.agentId && identity.agentId !== startedInput.agentId
              ? [{ ...startedInput, agentId: identity.agentId }]
              : []),
          buildCollabResult(item),
        ],
      };
    },

    mapForeignNotification(input: {
      method: string;
      threadId: string;
      params: Record<string, unknown>;
    }): MappingResult {
      const toolUseId = toolIdByChildThreadId.get(input.threadId);
      if (!toolUseId) return { handled: false, events: [] };
      // The foreign thread id *is* Codex's `agentThreadId` for this worker.
      const agentId = input.threadId;
      if (input.method === "turn/plan/updated") {
        const plan = mapCodexTurnPlanToTodoEvent(input.params);
        return { handled: true, events: plan?.type === "tool" ? [{ ...plan, toolUseId: foreignToolUseId(agentId, plan.toolUseId ?? "plan"), ownerAgentId: agentId, parentToolUseId: toolUseId }] : [] };
      }
      if (input.method === "item/started") {
        const item = isRecord(input.params.item)
          ? input.params.item as ForeignToolItem
          : null;
        const itemId = typeof item?.id === "string" ? item.id : "";
        const described = item ? describeForeignTool(item) : null;
        if (!itemId || !described) return { handled: true, events: [] };
        const nestedToolUseId = foreignToolUseId(input.threadId, itemId);
        if (startedForeignToolIds.has(nestedToolUseId)) {
          return { handled: true, events: [] };
        }
        startedForeignToolIds.add(nestedToolUseId);
        return {
          handled: true,
          events: [{
            type: "tool",
            toolUseId: nestedToolUseId,
            toolName: described.name,
            input: truncate(described.input, args.inputMaxBytes),
            state: "input-available",
            ownerAgentId: agentId,
            parentToolUseId: toolUseId,
          }],
        };
      }
      if (input.method === "item/commandExecution/outputDelta") {
        const itemId = typeof input.params.itemId === "string"
          ? input.params.itemId
          : "";
        const delta = typeof input.params.delta === "string"
          ? input.params.delta
          : "";
        if (!itemId || !delta) return { handled: true, events: [] };
        const nestedToolUseId = foreignToolUseId(input.threadId, itemId);
        if (!startedForeignToolIds.has(nestedToolUseId)) {
          return { handled: true, events: [] };
        }
        const output = appendBoundedText({
          current: foreignToolOutputById.get(nestedToolUseId) ?? "",
          chunk: delta,
          maxBytes: args.outputMaxBytes,
          keep: "suffix",
        });
        foreignToolOutputById.set(nestedToolUseId, output);
        return {
          handled: true,
          events: [{
            type: "tool_result",
            tool_use_id: nestedToolUseId,
            output,
            isPartial: true,
          }],
        };
      }
      if (input.method === "item/mcpToolCall/progress") {
        const itemId = typeof input.params.itemId === "string"
          ? input.params.itemId
          : "";
        const message = typeof input.params.message === "string"
          ? input.params.message
          : "";
        if (!itemId || !message) return { handled: true, events: [] };
        const nestedToolUseId = foreignToolUseId(input.threadId, itemId);
        if (!startedForeignToolIds.has(nestedToolUseId)) {
          return { handled: true, events: [] };
        }
        return {
          handled: true,
          events: [{
            type: "tool_result",
            tool_use_id: nestedToolUseId,
            output: truncate(message, args.outputMaxBytes),
            isPartial: true,
          }],
        };
      }
      if (input.method === "item/completed") {
        const item = isRecord(input.params.item) ? input.params.item : null;
        const text = typeof item?.text === "string" ? item.text : "";
        if (item?.type === "agentMessage" && text) {
          if (item.phase !== undefined && item.phase !== "final_answer") {
            return {
              handled: true,
              events: [
                {
                  type: "subagent_progress",
                  toolUseId,
                  content: truncate(text, args.inputMaxBytes),
                  ...(agentId ? { agentId } : {}),
                },
              ],
            };
          }
          unlinkChildThread(input.threadId);
          return {
            handled: true,
            events: [
              {
                type: "tool_result",
                tool_use_id: toolUseId,
                output: truncate(text, args.outputMaxBytes),
              },
            ],
          };
        }
        const foreignItem = item as ForeignToolItem | null;
        const itemId = typeof foreignItem?.id === "string" ? foreignItem.id : "";
        const described = foreignItem ? describeForeignTool(foreignItem) : null;
        if (itemId && described && foreignItem) {
          const nestedToolUseId = foreignToolUseId(input.threadId, itemId);
          const alreadyStarted = startedForeignToolIds.delete(nestedToolUseId);
          const bufferedOutput = foreignToolOutputById.get(nestedToolUseId) ?? "";
          foreignToolOutputById.delete(nestedToolUseId);
          const failed = foreignItem.status === "failed" ||
            foreignItem.status === "declined" ||
            Boolean(foreignItem.error?.message);
          return {
            handled: true,
            events: [
              ...(!alreadyStarted
                ? [{
                    type: "tool" as const,
                    toolUseId: nestedToolUseId,
                    toolName: described.name,
                    input: truncate(described.input, args.inputMaxBytes),
                    state: "input-available" as const,
                    ownerAgentId: agentId,
                    parentToolUseId: toolUseId,
                  }]
                : []),
              {
                type: "tool_result",
                tool_use_id: nestedToolUseId,
                output: truncate(
                  foreignToolOutput(foreignItem, bufferedOutput),
                  args.outputMaxBytes,
                ),
                ...(failed ? { isError: true } : {}),
              },
            ],
          };
        }
      }
      const threadStatus = isRecord(input.params.status) ? input.params.status.type : null;
      if (input.method === "turn/completed" || input.method === "thread/closed" ||
          (input.method === "thread/status/changed" && threadStatus === "systemError")) {
        const turn = isRecord(input.params.turn) ? input.params.turn : null;
        const status = typeof turn?.status === "string" ? turn.status : "";
        const reason = input.method === "thread/closed" ? "thread closed without a final answer" :
          threadStatus === "systemError" ? "thread failed" :
          status === "completed" ? "turn completed without a final answer" : `turn ${status || "ended"}`;
        unlinkChildThread(input.threadId);
        return {
          handled: true,
          events: [{
            type: "tool_result",
            tool_use_id: toolUseId,
            output: `[error] Worker ${reason}.`,
            isError: true,
          }],
        };
      }
      return { handled: true, events: [] };
    },
  };
}
