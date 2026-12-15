import {
  buildCanonicalPromptSections,
  joinCanonicalPromptSections,
  NO_PROVIDER_HISTORY_REPLAY,
  type ProviderHistoryReplay,
} from "./canonical-request";
import type { CanonicalConversationRequest, ProviderId } from "./provider.types";

function getStoredResumeSessionId(conversation?: CanonicalConversationRequest) {
  const value = conversation?.resume?.nativeSessionId?.trim();
  return value ? value : undefined;
}

function resolveActiveResumeSessionId(args: {
  conversation: CanonicalConversationRequest;
  activeResumeSessionId?: string | null;
}) {
  return args.activeResumeSessionId === undefined
    ? getStoredResumeSessionId(args.conversation)
    : args.activeResumeSessionId?.trim() || undefined;
}

export function selectHistoryForProviderPrompt(args: {
  conversation: CanonicalConversationRequest;
  activeResumeSessionId?: string | null;
}) {
  const storedResumeSessionId = getStoredResumeSessionId(args.conversation);
  const activeResumeSessionId = resolveActiveResumeSessionId(args);

  const historyPrefixLength = args.conversation.resume?.historyPrefixLength;
  const originalHistory = historyPrefixLength
    ? args.conversation.history.slice(historyPrefixLength)
    : args.conversation.history;

  // The runtime is starting a fresh native session. It must receive all
  // available history even when the renderer supplied a now-stale resume id.
  if (!activeResumeSessionId) {
    return originalHistory;
  }

  const resume = args.conversation.resume;
  const isStoredSession = activeResumeSessionId === storedResumeSessionId;
  const savedCursors = resume?.syncedThroughMessageIdBySession;
  const cursor = isStoredSession
    ? resume?.syncedThroughMessageId?.trim()
    : savedCursors && Object.hasOwn(savedCursors, activeResumeSessionId)
      ? savedCursors[activeResumeSessionId]?.trim()
      : undefined;
  // Preserve legacy replay when the runtime picked a different session and
  // we have no proof of what it already received.
  if (!cursor && !isStoredSession) return [];

  if (!cursor) {
    // Legacy sessions have no proof that turns from another provider reached
    // this session. Replay conservatively until a normal turn establishes one.
    const hasOtherProviderTurns = originalHistory.some((message) =>
      message.role === "assistant" &&
      message.providerId &&
      message.providerId !== args.conversation.target.providerId,
    );
    return hasOtherProviderTurns ? originalHistory : [];
  }

  const availableHistory = isStoredSession ? args.conversation.history : originalHistory;
  const cursorIndex = availableHistory.findIndex(
    (message) => message.messageId === cursor,
  );
  if (cursorIndex !== -1) return availableHistory.slice(cursorIndex + 1);
  return isStoredSession && resume?.historyCappedCursorIds?.includes(cursor)
    ? args.conversation.history
    : originalHistory;
}

const PROVIDER_NATIVE_SLASH_COMMAND_PATTERN = /^\/[A-Za-z0-9:._-]+(?:\s|$)/;

export function isProviderNativeSlashCommandInput(input: string): boolean {
  return PROVIDER_NATIVE_SLASH_COMMAND_PATTERN.test(input.trimStart());
}

export function getProviderNativeSlashCommandInput(
  conversation: CanonicalConversationRequest,
) {
  const input = conversation.input.content.trimStart();
  return isProviderNativeSlashCommandInput(input) ? input : null;
}

export function filterPromptRetrievedContext(args: {
  conversation: CanonicalConversationRequest;
  excludedSourceIds?: string[];
}) {
  const excludedSourceIds = new Set((args.excludedSourceIds ?? []).filter(Boolean));
  if (excludedSourceIds.size === 0) {
    return args.conversation;
  }

  const nextContextParts = args.conversation.contextParts.filter((part) => (
    part.type !== "retrieved_context" || !excludedSourceIds.has(part.sourceId)
  ));
  return nextContextParts.length === args.conversation.contextParts.length
    ? args.conversation
    : {
        ...args.conversation,
        contextParts: nextContextParts,
      };
}

type ConversationPromptArgs = {
  conversation: CanonicalConversationRequest;
  fallbackPrompt: string;
  activeResumeSessionId?: string | null;
  includeImageData?: boolean;
};

/** Select replay from the actual runtime session, shared by both prompt transports. */
export function buildProviderPromptSections(
  args: Omit<ConversationPromptArgs, "fallbackPrompt"> & { includeWorkspaceGuidance?: boolean },
) {
  // Stave-managed `$skill` activations are prompt-context based, not native
  // slash-skill registrations.
  const selectedHistory = selectHistoryForProviderPrompt({
    conversation: args.conversation,
    activeResumeSessionId: args.activeResumeSessionId,
  });
  const activeResumeSessionId = resolveActiveResumeSessionId(args);
  return buildCanonicalPromptSections({
    request: {
      ...args.conversation,
      history: selectedHistory,
    },
    includeHistory: !activeResumeSessionId || selectedHistory.length > 0,
    includeSkillContext: true,
    includeImageData: args.includeImageData,
    includeWorkspaceGuidance: args.includeWorkspaceGuidance,
  });
}

function composeConversationPrompt(
  args: ConversationPromptArgs,
): { prompt: string; historyReplay: ProviderHistoryReplay } {
  const slashCommandInput = getProviderNativeSlashCommandInput(args.conversation);
  if (slashCommandInput) {
    return { prompt: slashCommandInput, historyReplay: NO_PROVIDER_HISTORY_REPLAY };
  }
  const { sections, historyReplay } = buildProviderPromptSections(args);
  const prompt = joinCanonicalPromptSections(sections);
  return prompt
    ? { prompt, historyReplay }
    : { prompt: args.fallbackPrompt, historyReplay: NO_PROVIDER_HISTORY_REPLAY };
}

export function buildClaudePromptFromConversation(args: ConversationPromptArgs) {
  return composeConversationPrompt(args).prompt;
}

export function buildCodexPromptFromConversation(args: ConversationPromptArgs) {
  return composeConversationPrompt(args).prompt;
}

export function buildAcpPromptFromConversation(args: ConversationPromptArgs) {
  return composeConversationPrompt(args).prompt;
}

type ProviderTurnPromptArgs = {
  providerId: ProviderId;
  prompt: string;
  conversation?: CanonicalConversationRequest;
  activeResumeSessionId?: string | null;
  includeImageData?: boolean;
};

export function buildProviderTurnPrompt(args: ProviderTurnPromptArgs) {
  return buildProviderTurnPromptWithHistoryReplay(args).prompt;
}

/**
 * The prompt `buildProviderTurnPrompt` returns, plus how much earlier
 * conversation it re-sent, for the turn's usage record. Claude, Codex and the
 * ACP providers share the same prompt rule.
 */
export function buildProviderTurnPromptWithHistoryReplay(
  args: ProviderTurnPromptArgs,
): { prompt: string; historyReplay: ProviderHistoryReplay } {
  if (!args.conversation) {
    return { prompt: args.prompt, historyReplay: NO_PROVIDER_HISTORY_REPLAY };
  }
  return composeConversationPrompt({
    conversation: args.conversation,
    fallbackPrompt: args.prompt,
    activeResumeSessionId: args.activeResumeSessionId,
    includeImageData: args.includeImageData,
  });
}

export function resolveProviderResumeSessionId(args: {
  conversation?: CanonicalConversationRequest;
  fallbackResumeId?: string;
}) {
  const fallback = args.fallbackResumeId?.trim();
  if (fallback) {
    return fallback;
  }
  return getStoredResumeSessionId(args.conversation);
}
