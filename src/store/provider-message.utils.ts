import { runQuestionStage } from "@/lib/agent-runs/persistent-question";
import { truncateUtf8Middle } from "@/lib/providers/transport-bounds";
import type { ApprovalResolution } from "@/lib/approvals/approval-resolution";
import type { ProviderTurnPendingInteraction } from "@/lib/providers/turn-status";
import type {
  ApprovalPart,
  ChatMessage,
  MessagePart,
  ToolUsePart,
  UserInputPart,
} from "@/types/chat";

type ToolResultEvent = {
  tool_use_id: string;
  output: string;
  isError?: boolean;
  isPartial?: boolean;
  exitCode?: number | null;
  mcpAppView?: ToolUsePart["mcpAppView"];
  /** The runtime's observed end, epoch ms. */
  completedAt?: number;
};

/**
 * Per-part cap on a tool result's output. SDK passthrough tools can emit
 * multi-megabyte outputs, and every merged part lives in the renderer's
 * message state for the task's lifetime; the cap matches the transport-bounds
 * retry budget (256 KiB) already used to bound provider request payloads.
 */
export const TOOL_RESULT_OUTPUT_MAX_BYTES = 256 * 1024;

const TOOL_RESULT_TRUNCATION_MARKER = "\n…<output truncated>…\n";

function capToolResultOutput(output: string): string {
  return truncateUtf8Middle({
    value: output,
    maxBytes: TOOL_RESULT_OUTPUT_MAX_BYTES,
    marker: TOOL_RESULT_TRUNCATION_MARKER,
  });
}

export function hasRenderableAssistantPart(part: MessagePart): boolean {
  if (part.type === "text") {
    return part.text.trim().length > 0;
  }
  if (part.type === "system_event") {
    return part.content.trim().length > 0;
  }
  if (part.type === "thinking") {
    return part.text.trim().length > 0;
  }
  // A request nobody was asked is kept for the approval record, not shown.
  if (part.type === "approval") {
    return part.prompted !== false;
  }
  return true;
}

export function hasRenderableAssistantContent(args: {
  message: Pick<ChatMessage, "content" | "parts">;
}): boolean {
  return (
    args.message.content.trim().length > 0
    || args.message.parts.some(hasRenderableAssistantPart)
  );
}

export function mergePromptSuggestions(args: {
  existing?: string[];
  incoming: string[];
}): string[] {
  const merged = [...(args.existing ?? [])];

  for (const suggestion of args.incoming) {
    if (!merged.includes(suggestion)) {
      merged.push(suggestion);
    }
  }

  return merged;
}

export function mergeToolResultIntoPart(args: {
  part: MessagePart;
  event: ToolResultEvent;
}): MessagePart {
  const { part, event } = args;

  if (part.type !== "tool_use" || part.toolUseId !== event.tool_use_id) {
    return part;
  }

  // The first observed end stays; a follow-up result (a captured view) or a
  // partial chunk never moves it.
  const observedEnd =
    !event.isPartial && !part.completedAt && event.completedAt !== undefined
      && Number.isFinite(event.completedAt) && event.completedAt >= 0
      ? { completedAt: new Date(event.completedAt).toISOString() }
      : {};

  if (event.isError) {
    return {
      ...part,
      output: capToolResultOutput(event.output),
      state: "output-error",
      ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
      ...observedEnd,
    };
  }
  // The runtime attaches a captured view in a follow-up result for the same call.
  const mcpAppView = event.mcpAppView ?? part.mcpAppView;

  const nextState: ToolUsePart["state"] = event.isPartial
    ? (part.state === "input-available" ? "input-streaming" : part.state)
    : "output-available";

  return {
    ...part,
    output: capToolResultOutput(event.output),
    state: nextState,
    ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
    ...(mcpAppView ? { mcpAppView } : {}),
    ...observedEnd,
  };
}

export function findLatestPendingApprovalPart(args: {
  message?: Pick<ChatMessage, "parts">;
}): ApprovalPart | undefined {
  const parts = args.message?.parts ?? [];

  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part?.type === "approval" && part.state === "approval-requested") {
      return part;
    }
  }

  return undefined;
}

export function findLatestPendingToolInteractionPart(args: {
  message?: Pick<ChatMessage, "parts">;
}): ApprovalPart | UserInputPart | undefined {
  const parts = args.message?.parts ?? [];

  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part?.type === "approval" && part.state === "approval-requested") {
      return part;
    }
    if (part?.type === "user_input" && part.state === "input-requested" && part.delivery !== "async") {
      return part;
    }
  }

  return undefined;
}

export function findLatestPendingApproval(args: {
  messages: ChatMessage[];
}): { messageId: string; part: ApprovalPart } | null {
  const pendingApprovals = findPendingApprovals(args);
  return pendingApprovals[0] ?? null;
}

/**
 * The prompt that still blocks the turn after one is answered, as the turn's
 * single `pendingInteraction` hint: answering one of two approvals leaves the
 * other open. Only the turn's own rows count, so a prompt an earlier turn left
 * behind never raises it. An async question blocks no turn (it can outlive
 * the one that asked), so it never raises the hint; Bridge still counts it.
 */
export function remainingPendingInteraction(
  messages: ChatMessage[] | undefined,
  turnId: string,
): ProviderTurnPendingInteraction | null {
  const list = (messages ?? []).filter((message) => message.turnId === turnId);
  if (findLatestPendingUserInput({ messages: list, blockingOnly: true })) return "user_input";
  if (findLatestPendingApproval({ messages: list })) return "approval";
  return null;
}

export function findPendingApprovals(args: {
  messages: ChatMessage[];
}): Array<{ messageId: string; part: ApprovalPart }> {
  const pendingApprovals: Array<{ messageId: string; part: ApprovalPart }> = [];

  for (let messageIndex = args.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = args.messages[messageIndex];
    if (!message) {
      continue;
    }

    for (let partIndex = message.parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.parts[partIndex];
      if (part?.type === "approval" && part.state === "approval-requested") {
        pendingApprovals.push({
          messageId: message.id,
          part,
        });
      }
    }
  }

  return pendingApprovals;
}

export function findLatestPendingToolInteraction(args: {
  messages: ChatMessage[];
}): { messageId: string; part: ApprovalPart | UserInputPart } | null {
  for (let messageIndex = args.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = args.messages[messageIndex];
    if (!message) {
      continue;
    }

    const part = findLatestPendingToolInteractionPart({ message });
    if (part) {
      return {
        messageId: message.id,
        part,
      };
    }
  }

  return null;
}

export function findPendingApprovalMessageByRequestId(args: {
  messages: ChatMessage[];
  requestId: string;
}): { messageId: string; part: ApprovalPart } | null {
  for (let messageIndex = args.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = args.messages[messageIndex];
    if (!message) {
      continue;
    }
    for (let partIndex = message.parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.parts[partIndex];
      if (
        part?.type === "approval"
        && part.requestId === args.requestId
        && part.state === "approval-requested"
      ) {
        return {
          messageId: message.id,
          part,
        };
      }
    }
  }

  return null;
}

export function findLatestPendingUserInputPart(args: {
  message?: Pick<ChatMessage, "parts">;
  blockingOnly?: boolean;
}): UserInputPart | undefined {
  const parts = args.message?.parts ?? [];

  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part?.type === "user_input" && part.state === "input-requested" && (!args.blockingOnly || part.delivery !== "async")) {
      return part;
    }
  }

  return undefined;
}

export function findLatestPendingUserInput(args: {
  messages: ChatMessage[];
  blockingOnly?: boolean;
}): { messageId: string; part: UserInputPart } | null {
  for (let messageIndex = args.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = args.messages[messageIndex];
    if (!message) {
      continue;
    }

    const part = findLatestPendingUserInputPart({ message, blockingOnly: args.blockingOnly });
    if (part) {
      return {
        messageId: message.id,
        part,
      };
    }
  }

  return null;
}

export function findPendingUserInputMessageByRequestId(args: {
  messages: ChatMessage[];
  requestId: string;
}): { messageId: string; part: UserInputPart } | null {
  for (
    let messageIndex = args.messages.length - 1;
    messageIndex >= 0;
    messageIndex -= 1
  ) {
    const message = args.messages[messageIndex];
    if (!message) {
      continue;
    }
    for (
      let partIndex = message.parts.length - 1;
      partIndex >= 0;
      partIndex -= 1
    ) {
      const part = message.parts[partIndex];
      if (
        part?.type === "user_input" &&
        part.requestId === args.requestId &&
        part.state === "input-requested"
      ) {
        return {
          messageId: message.id,
          part,
        };
      }
    }
  }

  return null;
}

export function updateApprovalPartsByRequestId(args: {
  parts: MessagePart[];
  requestId: string;
  approved: boolean;
  /** Who decided and when; recorded with the answer. */
  resolution?: ApprovalResolution;
  /** The provider can no longer take an answer: the request ends unanswered. */
  interrupted?: true;
}): MessagePart[] {
  return args.parts.map((part) => {
    if (part.type !== "approval" || part.requestId !== args.requestId) {
      return part;
    }
    if (args.interrupted) {
      return part.state === "approval-requested" ? { ...part, state: "approval-interrupted" } : part;
    }

    return {
      ...part,
      state: args.approved ? "approval-responded" : "output-denied",
      ...(args.resolution ? { resolution: args.resolution } : {}),
    };
  });
}

export function resolvePendingToolInteractionPartsByRequestId(args: {
  parts: MessagePart[];
  requestId?: string;
}): MessagePart[] {
  const requestId = args.requestId?.trim();
  if (!requestId) {
    return args.parts;
  }

  let changed = false;
  const nextParts = args.parts.map((part) => {
    if (part.type === "approval" && part.requestId === requestId && part.state === "approval-requested") {
      changed = true;
      return {
        ...part,
        state: "approval-responded" as const,
      };
    }

    if (part.type === "user_input" && part.requestId === requestId && part.state === "input-requested" && part.delivery !== "async") {
      changed = true;
      return {
        ...part,
        state: "input-responded" as const,
      };
    }

    return part;
  });

  return changed ? nextParts : args.parts;
}

/** Stop reasons of a turn the user stopped or the host cancelled. */
export const USER_STOPPED_TURN_REASONS = ["cancelled", "aborted", "user_abort"];

export function interruptPendingToolInteractionParts(args: {
  parts: MessagePart[];
  preserveAsync?: boolean;
  /** The user stopped the turn: a run's question ends with it instead of outliving it. */
  stopped?: boolean;
}): MessagePart[] {
  let changed = false;
  const nextParts = args.parts.map((part) => {
    if (part.type === "approval" && part.state === "approval-requested") {
      changed = true;
      return {
        ...part,
        state: "approval-interrupted" as const,
      };
    }

    if (part.type === "user_input" && part.state === "input-requested" && runQuestionStage(part.requestId) && !args.stopped) {
      if (part.delivery === "async") return part;
      changed = true;
      return { ...part, delivery: "async" as const };
    }
    if (part.type === "user_input" && part.state === "input-requested" && (!args.preserveAsync || part.delivery !== "async")) {
      changed = true;
      return {
        ...part,
        state: "input-interrupted" as const,
      };
    }

    return part;
  });

  return changed ? nextParts : args.parts;
}

export function interruptPendingToolInteractionsInMessages(args: {
  messages: ChatMessage[];
  preserveAsync?: boolean;
  stopped?: boolean;
}): ChatMessage[] {
  let changed = false;
  const nextMessages = args.messages.map((message) => {
    const nextParts = interruptPendingToolInteractionParts({
      parts: message.parts,
      preserveAsync: args.preserveAsync,
      stopped: args.stopped,
    });
    if (nextParts === message.parts) {
      return message;
    }
    changed = true;
    return {
      ...message,
      parts: nextParts,
    };
  });

  return changed ? nextMessages : args.messages;
}

export function updateUserInputPartsByRequestId(args: {
  parts: MessagePart[];
  requestId: string;
  answers?: Record<string, string>;
  denied?: boolean;
  interrupted?: true;
}): MessagePart[] {
  return args.parts.map((part) => {
    if (part.type !== "user_input" || part.requestId !== args.requestId) {
      return part;
    }

    if (args.interrupted) {
      return part.state === "input-requested" ? { ...part, state: "input-interrupted" } : part;
    }
    return {
      ...part,
      answers: args.answers,
      state: args.denied ? "input-denied" : "input-responded",
    };
  });
}
