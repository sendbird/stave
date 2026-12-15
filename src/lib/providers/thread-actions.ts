import { i18n } from "@/i18n/runtime";
import type { TaskProviderSessionState } from "@/lib/db/workspaces.db";
import { getProviderThreadActionCapabilities } from "@/lib/providers/model-catalog";
import { getProviderSessionCursor } from "@/lib/providers/provider-sessions";
import type {
  ProviderId,
  ProviderRuntimeCapabilities,
} from "@/lib/providers/provider.types";
import type { ChatMessage } from "@/types/chat";

export interface ConversationTurnActionAvailability {
  enabled: boolean;
  reason: string;
  rollbackTurnCount?: number;
}

export interface ConversationTurnActionState {
  fork: ConversationTurnActionAvailability;
  rollback: ConversationTurnActionAvailability;
}

const MAX_PROVIDER_SESSION_TITLE_LENGTH = 200;

export function toProviderSessionTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length <= MAX_PROVIDER_SESSION_TITLE_LENGTH) {
    return trimmed;
  }
  const truncated = trimmed.slice(0, MAX_PROVIDER_SESSION_TITLE_LENGTH);
  return (
    /[\uD800-\uDBFF]$/.test(truncated) ? truncated.slice(0, -1) : truncated
  ).trimEnd();
}

function unavailable(reason: string): ConversationTurnActionAvailability {
  return { enabled: false, reason };
}

function available(reason: string): ConversationTurnActionAvailability {
  return { enabled: true, reason };
}

function getMessageProviderId(message: ChatMessage): ProviderId | null {
  return message.providerId === "claude-code" || message.providerId === "codex"
    ? message.providerId
    : null;
}

/**
 * Builds all row states in one reverse pass. ChatPanel calls this outside its
 * Zustand selector so streaming updates never create selector-owned Maps or
 * turn an O(n) list render into O(n²) per-message scans.
 */
export function buildConversationTurnActionStateByMessageId(args: {
  messages: ChatMessage[];
  providerSession?: TaskProviderSessionState;
  hasActiveTurn: boolean;
  runtimeCapabilities?: Record<ProviderId, ProviderRuntimeCapabilities>;
}): Map<string, ConversationTurnActionState> {
  const stateByMessageId = new Map<string, ConversationTurnActionState>();
  // During a live turn both actions are disabled. Their reasons depend only
  // on the provider and this build's capabilities, never on session history.
  const disabledByProvider = new Map<ProviderId, ConversationTurnActionState>();
  const laterTurnIdsBySession = new Map<string, Set<string>>();

  for (let index = args.messages.length - 1; index >= 0; index -= 1) {
    const message = args.messages[index];
    if (!message || message.role !== "assistant") {
      continue;
    }

    const providerId = getMessageProviderId(message);
    if (!providerId) {
      continue;
    }

    const disabled = disabledByProvider.get(providerId);
    if (disabled) {
      stateByMessageId.set(message.id, disabled);
      continue;
    }
    const capabilities = getProviderThreadActionCapabilities({ providerId });
    const expectedForkBoundary = providerId === "codex" ? "turn" : "message";
    const runtimeSupportsFork = args.runtimeCapabilities
      ? args.runtimeCapabilities[providerId].history.forkBoundary ===
        expectedForkBoundary
      : true;
    const sessionCursor = getProviderSessionCursor({
      accountProfileId: message.nativeAccountProfileId,
      sessions: args.providerSession,
      providerId,
    });
    const nativeSessionId =
      message.nativeProviderSessionId ?? sessionCursor?.nativeSessionId;
    const nativeTurnId = message.nativeProviderTurnId?.trim();
    const laterMessageCount = args.messages.length - index - 1;
    const sessionKey = nativeSessionId
      ? `${providerId}:${message.nativeAccountProfileId ?? "system-default"}:${nativeSessionId}`
      : null;
    const laterTurnIds = sessionKey
      ? (laterTurnIdsBySession.get(sessionKey) ?? new Set<string>())
      : new Set<string>();

    let commonReason: string | null = null;
    if (args.hasActiveTurn) {
      commonReason = i18n.t("providers:threadActions.waitForTheCurrentResponseTo");
    } else if (message.isStreaming) {
      commonReason = i18n.t("providers:threadActions.thisResponseIsStillStreaming");
    } else if (!sessionCursor) {
      commonReason = i18n.t(providerId === "codex" ? "providers:messages.noCodexThread" : "providers:messages.noClaudeSession");
    } else if (
      message.nativeProviderSessionId &&
      message.nativeProviderSessionId !== sessionCursor.nativeSessionId
    ) {
      commonReason =
        i18n.t("providers:threadActions.thisResponseBelongsToAnEarlier");
    } else if (!nativeTurnId) {
      commonReason =
        i18n.t("providers:threadActions.thisResponsePredatesNativeTurnTracking");
    }

    const fork = !capabilities.forkFromTurn.supported
      ? unavailable(capabilities.forkFromTurn.reason)
      : !runtimeSupportsFork
        ? unavailable(
            i18n.t("providers:threadActions.theSelectedRuntimeVersionDoesNot"),
          )
        : commonReason
          ? unavailable(commonReason)
          : available(
              i18n.t("providers:threadActions.forkANewTaskFromThis"),
            );

    let rollback: ConversationTurnActionAvailability;
    if (!capabilities.rollbackToTurn.supported) {
      rollback = unavailable(capabilities.rollbackToTurn.reason);
    } else if (commonReason) {
      rollback = unavailable(commonReason);
    } else if (laterMessageCount === 0) {
      rollback = unavailable(
        i18n.t("providers:threadActions.thisResponseIsAlreadyTheLatest"),
      );
    } else {
      rollback = {
        enabled: true,
        reason:
          laterTurnIds.size > 0
            ? i18n.t("providers:messages.rollbackLaterTurns", { count: laterTurnIds.size })
            : i18n.t("providers:threadActions.removeTheLaterTaskMessagesAnd"),
        rollbackTurnCount: laterTurnIds.size,
      };
    }

    const state = { fork, rollback };
    stateByMessageId.set(message.id, state);
    if (args.hasActiveTurn) {
      disabledByProvider.set(providerId, state);
      continue;
    }

    if (sessionKey && nativeTurnId) {
      laterTurnIds.add(nativeTurnId);
      laterTurnIdsBySession.set(sessionKey, laterTurnIds);
    }
  }

  return stateByMessageId;
}
