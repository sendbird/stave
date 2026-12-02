import type {
  CanonicalConversationMessage,
  CanonicalConversationRequest,
  ProviderId,
  ProviderTurnRequest,
} from "@/lib/providers/provider.types";
import type { MessagePart } from "@/types/chat";

const encoder = new TextEncoder();
type CanonicalContextPart =
  CanonicalConversationRequest["contextParts"][number];

export const HOST_SERVICE_PROVIDER_REQUEST_SOFT_MAX_BYTES = 900 * 1024;
export const HOST_SERVICE_PROVIDER_REQUEST_RETRY_MAX_BYTES = 256 * 1024;

function utf8ByteLength(value: string) {
  return encoder.encode(value).length;
}

function takeUtf8PrefixByBytes(args: { value: string; maxBytes: number }) {
  if (args.maxBytes <= 0 || args.value.length === 0) {
    return "";
  }
  if (utf8ByteLength(args.value) <= args.maxBytes) {
    return args.value;
  }

  let low = 0;
  let high = args.value.length;
  let best = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = args.value.slice(0, mid);
    if (utf8ByteLength(candidate) <= args.maxBytes) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return args.value.slice(0, best);
}

function takeUtf8SuffixByBytes(args: { value: string; maxBytes: number }) {
  if (args.maxBytes <= 0 || args.value.length === 0) {
    return "";
  }
  if (utf8ByteLength(args.value) <= args.maxBytes) {
    return args.value;
  }

  let low = 0;
  let high = args.value.length;
  let best = args.value.length;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = args.value.slice(mid);
    if (utf8ByteLength(candidate) <= args.maxBytes) {
      best = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return args.value.slice(best);
}

export function truncateUtf8Middle(args: {
  value: string;
  maxBytes: number;
  marker?: string;
}) {
  if (args.maxBytes <= 0) {
    return "";
  }
  if (utf8ByteLength(args.value) <= args.maxBytes) {
    return args.value;
  }

  const marker = args.marker ?? "\n…<truncated>…\n";
  const markerBytes = utf8ByteLength(marker);
  if (markerBytes >= args.maxBytes) {
    return takeUtf8PrefixByBytes({ value: marker, maxBytes: args.maxBytes });
  }

  const remaining = args.maxBytes - markerBytes;
  const prefixBudget = Math.ceil(remaining * 0.6);
  const suffixBudget = remaining - prefixBudget;
  const prefix = takeUtf8PrefixByBytes({
    value: args.value,
    maxBytes: prefixBudget,
  });
  const suffix = takeUtf8SuffixByBytes({
    value: args.value,
    maxBytes: suffixBudget,
  });
  return `${prefix}${marker}${suffix}`;
}

function summarizeMessagePart(part: MessagePart) {
  switch (part.type) {
    case "text":
      return part.text;
    case "thinking":
      return `[thinking] ${part.text}`;
    case "tool_use":
      return `[tool:${part.toolName}] input=${part.input}${part.output ? ` output=${part.output}` : ""}`;
    case "code_diff":
      return `[diff:${part.filePath}] status=${part.status}`;
    case "file_context":
      return `[file_context:${part.filePath}] ${part.instruction ?? ""}`.trim();
    case "image_context":
      return `[image:${part.label}]`;
    case "approval":
      return `[approval:${part.toolName}] ${part.description}`;
    case "user_input":
      // i18n-ignore: bounded provider protocol diagnostic, not display copy
      return `[user_input:${part.toolName}] ${part.questions.length} questions`;
    case "system_event":
      return `[system] ${part.content}`;
  }
}

function summarizeHistoryMessage(message: CanonicalConversationMessage) {
  const primary = message.content.trim();
  if (primary.length > 0) {
    return primary;
  }
  return message.parts
    .map((part) => summarizeMessagePart(part))
    .join(" | ")
    .trim();
}

function compactHistoryMessage(args: {
  message: CanonicalConversationMessage;
  maxContentBytes: number;
}) {
  const summary = truncateUtf8Middle({
    value: summarizeHistoryMessage(args.message),
    maxBytes: args.maxContentBytes,
    marker: "\n…<history truncated>…\n",
  });
  return {
    ...args.message,
    content: summary,
    parts: summary.length > 0 ? [{ type: "text", text: summary } as const] : [],
  } satisfies CanonicalConversationMessage;
}

function compactHistoryTail(args: {
  history: CanonicalConversationMessage[];
  maxTotalBytes: number;
  maxPerMessageBytes: number;
  maxMessages: number;
}) {
  const compacted = args.history.map((message) =>
    compactHistoryMessage({
      message,
      maxContentBytes: args.maxPerMessageBytes,
    }),
  );

  const kept: CanonicalConversationMessage[] = [];
  let totalBytes = 0;
  for (let index = compacted.length - 1; index >= 0; index -= 1) {
    const message = compacted[index];
    if (!message) {
      continue;
    }
    const line = `${message.role}: ${message.content}`;
    const lineBytes = utf8ByteLength(line) + 1;
    if (
      kept.length > 0 &&
      (kept.length >= args.maxMessages ||
        totalBytes + lineBytes > args.maxTotalBytes)
    ) {
      break;
    }
    kept.unshift(message);
    totalBytes += lineBytes;
  }

  return kept;
}

function compactConversationPrimary(
  conversation: CanonicalConversationRequest,
): CanonicalConversationRequest {
  return {
    ...conversation,
    history: compactHistoryTail({
      history: conversation.history,
      maxTotalBytes: 18 * 1024,
      maxPerMessageBytes: 8 * 1024,
      maxMessages: 24,
    }),
    input: {
      ...conversation.input,
      content: truncateUtf8Middle({
        value: conversation.input.content,
        maxBytes: 24 * 1024,
        marker: "\n…<input truncated>…\n",
      }),
      parts:
        conversation.input.content.trim().length > 0
          ? [
              {
                type: "text",
                text: truncateUtf8Middle({
                  value: conversation.input.content,
                  maxBytes: 24 * 1024,
                  marker: "\n…<input truncated>…\n",
                }),
              },
            ]
          : [],
    },
    contextParts: conversation.contextParts.map((part) =>
      compactContextPart({
        part,
        mode: "primary",
      }),
    ),
  };
}

function compactConversationAggressively(
  conversation: CanonicalConversationRequest,
): CanonicalConversationRequest {
  return {
    ...conversation,
    history: compactHistoryTail({
      history: conversation.history,
      maxTotalBytes: 8 * 1024,
      maxPerMessageBytes: 3 * 1024,
      maxMessages: 8,
    }),
    input: {
      ...conversation.input,
      content: truncateUtf8Middle({
        value: conversation.input.content,
        maxBytes: 12 * 1024,
        marker: "\n…<input truncated>…\n",
      }),
      parts:
        conversation.input.content.trim().length > 0
          ? [
              {
                type: "text",
                text: truncateUtf8Middle({
                  value: conversation.input.content,
                  maxBytes: 12 * 1024,
                  marker: "\n…<input truncated>…\n",
                }),
              },
            ]
          : [],
    },
    contextParts: conversation.contextParts.map((part) =>
      compactContextPart({
        part,
        mode: "aggressive",
      }),
    ),
  };
}

function buildMinimalConversation(
  conversation: CanonicalConversationRequest,
): CanonicalConversationRequest {
  return {
    ...conversation,
    history: compactHistoryTail({
      history: conversation.history,
      maxTotalBytes: 4 * 1024,
      maxPerMessageBytes: 2 * 1024,
      maxMessages: 2,
    }),
    input: {
      ...conversation.input,
      content: truncateUtf8Middle({
        value: conversation.input.content,
        maxBytes: 8 * 1024,
        marker: "\n…<input truncated>…\n",
      }),
      parts:
        conversation.input.content.trim().length > 0
          ? [
              {
                type: "text",
                text: truncateUtf8Middle({
                  value: conversation.input.content,
                  maxBytes: 8 * 1024,
                  marker: "\n…<input truncated>…\n",
                }),
              },
            ]
          : [],
    },
    contextParts: [],
  };
}

function measureProviderTurnRequestEnvelopeBytes(args: {
  method:
    | "provider.stream-turn"
    | "provider.start-stream-turn"
    | "provider.start-push-turn";
  request: ProviderTurnRequest;
}) {
  return (
    utf8ByteLength(
      JSON.stringify({
        type: "request",
        id: 1,
        method: args.method,
        params: args.request,
      }),
    ) + 1
  );
}

function getRetrievedContextMaxBytes(args: {
  sourceId: string;
  mode: "primary" | "aggressive";
}) {
  const isAggressive = args.mode === "aggressive";
  switch (args.sourceId) {
    // The task-awareness block was split into identity / guidance /
    // information / turn-summary parts. They share the original block's budget
    // and priority: a default-bucket workspace panel would otherwise be dropped
    // before a file context and truncated mid-line at 4 KB.
    case "stave:current-task-awareness":
    case "stave:workspace-guidance":
    case "stave:workspace-information":
    case "stave:latest-turn-summary":
      return isAggressive ? 12 * 1024 : 40 * 1024;
    case "stave:referenced-task-replies":
      return isAggressive ? 8 * 1024 : 20 * 1024;
    default:
      return isAggressive ? 4 * 1024 : 12 * 1024;
  }
}

/**
 * Subagent results travel whole or not at all: the request names the answers
 * they carry (`subagentAnswers`), and the host records exactly those as
 * delivered. The builder already bounds the part (20 rows, 8,000 answer
 * characters), so it is never cut, only dropped, and its refs with it.
 */
export const SUBAGENT_RESULTS_SOURCE_ID = "stave:delegated-tasks";

function getContextDropPriority(part: CanonicalContextPart) {
  if (part.type === "retrieved_context") {
    switch (part.sourceId) {
      case "stave:referenced-task-replies":
        return 4;
      case SUBAGENT_RESULTS_SOURCE_ID:
        return 5;
      case "stave:current-task-awareness":
      case "stave:workspace-guidance":
      case "stave:workspace-information":
      case "stave:latest-turn-summary":
        return 6;
      default:
        return 2;
    }
  }
  switch (part.type) {
    case "image_context":
      return 1;
    case "skill_context":
      return 3;
    case "file_context":
      return 7;
  }
}

function compactContextPart(args: {
  part: CanonicalContextPart;
  mode: "primary" | "aggressive";
}): CanonicalContextPart {
  switch (args.part.type) {
    case "file_context":
      return {
        ...args.part,
        instruction: args.part.instruction
          ? truncateUtf8Middle({
              value: args.part.instruction,
              maxBytes: args.mode === "aggressive" ? 1024 : 2 * 1024,
              marker:
                args.mode === "aggressive"
                  ? "…"
                  : "\n…<instruction truncated>…\n",
            })
          : args.part.instruction,
        content: truncateUtf8Middle({
          value: args.part.content,
          maxBytes: args.mode === "aggressive" ? 24 * 1024 : 96 * 1024,
          marker: "\n…<file context truncated for transport>…\n",
        }),
      };
    case "retrieved_context":
      if (args.part.sourceId === SUBAGENT_RESULTS_SOURCE_ID) return args.part;
      return {
        ...args.part,
        title: args.part.title
          ? truncateUtf8Middle({
              value: args.part.title,
              maxBytes: args.mode === "aggressive" ? 256 : 1024,
              marker: "…",
            })
          : args.part.title,
        content: truncateUtf8Middle({
          value: args.part.content,
          maxBytes: getRetrievedContextMaxBytes({
            sourceId: args.part.sourceId,
            mode: args.mode,
          }),
          marker: "\n…<retrieved context truncated for transport>…\n",
        }),
      };
    case "image_context":
      return args.part;
    case "skill_context":
      return {
        ...args.part,
        skills: args.part.skills
          .slice(0, args.mode === "aggressive" ? 4 : args.part.skills.length)
          .map((skill) => ({
            ...skill,
            instructions: truncateUtf8Middle({
              value: skill.instructions,
              maxBytes: args.mode === "aggressive" ? 8 * 1024 : 24 * 1024,
              marker: "\n…<skill instructions truncated>…\n",
            }),
          })),
      };
  }
}

function dropLowPriorityContextPartsToFit(args: {
  method:
    | "provider.stream-turn"
    | "provider.start-stream-turn"
    | "provider.start-push-turn";
  request: ProviderTurnRequest & { providerId: ProviderId };
  maxBytes: number;
}) {
  const conversation = args.request.conversation;
  if (!conversation || conversation.contextParts.length === 0) {
    return args.request;
  }

  const dropOrder = conversation.contextParts
    .map((part, index) => ({
      index,
      priority: getContextDropPriority(part),
      size: utf8ByteLength(JSON.stringify(part)),
    }))
    .sort((left, right) =>
      left.priority === right.priority
        ? right.size - left.size
        : left.priority - right.priority,
    );

  const droppedIndexes = new Set<number>();
  let nextRequest = args.request;
  for (const candidate of dropOrder) {
    if (
      measureProviderTurnRequestEnvelopeBytes({
        method: args.method,
        request: nextRequest,
      }) <= args.maxBytes
    ) {
      break;
    }
    droppedIndexes.add(candidate.index);
    nextRequest = {
      ...nextRequest,
      conversation: {
        ...conversation,
        contextParts: conversation.contextParts.filter(
          (_, index) => !droppedIndexes.has(index),
        ),
      },
    };
  }

  return nextRequest;
}

export function compactProviderTurnRequestForTransport(args: {
  method:
    | "provider.stream-turn"
    | "provider.start-stream-turn"
    | "provider.start-push-turn";
  request: ProviderTurnRequest & { providerId: ProviderId };
  maxBytes?: number;
}) {
  const maxBytes =
    args.maxBytes ?? HOST_SERVICE_PROVIDER_REQUEST_SOFT_MAX_BYTES;
  // Keep history available until the runtime has resolved whether it can
  // actually resume. MCP/config refreshes can force a fresh native session even
  // when the renderer supplied a persisted resume id; preemptively dropping
  // history here would leave that new session without task context.
  let nextRequest: ProviderTurnRequest & { providerId: ProviderId } =
    args.request;

  if (
    measureProviderTurnRequestEnvelopeBytes({
      method: args.method,
      request: nextRequest,
    }) <= maxBytes
  ) {
    return nextRequest;
  }

  const conversation = nextRequest.conversation;
  if (conversation?.resume?.historyPrefixLength) {
    const { historyPrefixLength, historyCappedCursorIds, ...resume } = conversation.resume;
    const original = { ...conversation, history: conversation.history.slice(historyPrefixLength), resume };
    const prefix = conversation.history.slice(0, historyPrefixLength);
    const cursor = resume.syncedThroughMessageId;
    const prefixContainsCursor = cursor && prefix.some((message) => message.messageId === cursor);
    const candidateResume = {
      ...resume, historyPrefixLength,
      historyCappedCursorIds: prefixContainsCursor ? [cursor] : historyCappedCursorIds,
    };
    // Reserve space for the intact request and replay metadata first. Only the
    // optional prefix competes for the remaining bytes.
    let remaining = maxBytes - measureProviderTurnRequestEnvelopeBytes({
      method: args.method, request: { ...nextRequest, conversation: { ...original, resume: candidateResume } },
    });
    if (remaining > 0) {
      const compactedPrefix = compactHistoryTail({
        history: prefix, maxTotalBytes: 18 * 1024, maxPerMessageBytes: 8 * 1024, maxMessages: 24,
      });
      const kept: CanonicalConversationMessage[] = [];
      for (const message of compactedPrefix.reverse()) {
        remaining -= utf8ByteLength(JSON.stringify(message)) + 1;
        if (remaining < 0) break;
        kept.unshift(message);
      }
      if (kept.length) return {
        ...nextRequest,
        conversation: {
          ...original, history: [...kept, ...original.history],
          resume: {
            ...candidateResume, historyPrefixLength: kept.length,
            historyCappedCursorIds: kept.some((message) => message.messageId === cursor)
              ? undefined : candidateResume.historyCappedCursorIds,
          },
        },
      };
    }
    return compactProviderTurnRequestForTransport({
      ...args, request: { ...nextRequest, conversation: original },
    });
  }

  if (nextRequest.conversation) {
    nextRequest = {
      ...nextRequest,
      conversation: compactConversationPrimary(nextRequest.conversation),
    };
  }

  if (
    measureProviderTurnRequestEnvelopeBytes({
      method: args.method,
      request: nextRequest,
    }) <= maxBytes
  ) {
    return nextRequest;
  }

  if (nextRequest.conversation) {
    nextRequest = {
      ...nextRequest,
      conversation: compactConversationAggressively(nextRequest.conversation),
    };
  }

  nextRequest = dropLowPriorityContextPartsToFit({
    method: args.method,
    request: nextRequest,
    maxBytes,
  });

  if (
    measureProviderTurnRequestEnvelopeBytes({
      method: args.method,
      request: nextRequest,
    }) <= maxBytes
  ) {
    return nextRequest;
  }

  if (nextRequest.conversation) {
    nextRequest = {
      ...nextRequest,
      conversation: buildMinimalConversation(nextRequest.conversation),
    };
  }

  if (
    measureProviderTurnRequestEnvelopeBytes({
      method: args.method,
      request: nextRequest,
    }) <= maxBytes
  ) {
    return nextRequest;
  }

  return {
    ...nextRequest,
    prompt: truncateUtf8Middle({
      value: nextRequest.prompt,
      maxBytes: 16 * 1024,
      marker: "\n…<prompt truncated for transport>…\n",
    }),
    conversation: nextRequest.conversation
      ? buildMinimalConversation(nextRequest.conversation)
      : nextRequest.conversation,
  };
}
