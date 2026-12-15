import { NO_PROVIDER_HISTORY_REPLAY } from "../../src/lib/providers/canonical-request";
import type { CanonicalConversationRequest } from "../../src/lib/providers/provider.types";
import {
  buildProviderPromptSections,
  getProviderNativeSlashCommandInput,
} from "../../src/lib/providers/provider-request-translators";

export type CodexAdditionalContext = Record<string, {
  kind: "application" | "untrusted";
  value: string;
}>;

// Codex 0.177.3 silently truncates each value at 10,000 approximate tokens
// using four UTF-8 bytes per token. Keep the old transport if any value
// would be truncated, so large attachments and instructions arrive intact.
const CONTEXT_VALUE_MAX_BYTES = 40_000;
const WORKSPACE_IDENTIFIER = /^[a-zA-Z0-9:._-]+$/;

export function buildCodexStructuredTurnPrompt(args: {
  conversation: CanonicalConversationRequest;
  activeResumeSessionId?: string | null;
  includeImageData?: boolean;
  instructionRefresh?: string | null;
}) {
  const { conversation, instructionRefresh } = args;
  const slashCommand = getProviderNativeSlashCommandInput(conversation);
  if (slashCommand) {
    // Commands keep the language and shape Codex expects, including /compact.
    return { prompt: slashCommand, historyReplay: NO_PROVIDER_HISTORY_REPLAY, additionalContext: undefined };
  }
  if (
    !conversation.input.content.trim() ||
    // An explicitly activated skill carries user-authorized instructions.
    // Preserve their existing user-message delivery.
    conversation.contextParts.some((part) => part.type === "skill_context" && part.skills.length > 0) ||
    (args.includeImageData !== false &&
      conversation.contextParts.some((part) => part.type === "image_context" && part.dataUrl)) ||
    [conversation.workspaceId, conversation.taskId].some(
      (id) => id && !WORKSPACE_IDENTIFIER.test(id),
    )
  ) {
    return null;
  }

  const { sections, historyReplay } = buildProviderPromptSections({
    ...args,
    // Leave the full workspace rules active between turns and through compaction.
    includeWorkspaceGuidance: true,
  });
  const additionalContext: CodexAdditionalContext = {};
  if (instructionRefresh) {
    additionalContext.stave_00_instructions = { kind: "application", value: instructionRefresh };
  }
  let contextIndex = 0;
  for (const section of sections) {
    if (section.kind === "workspace") {
      additionalContext.stave_01_workspace = { kind: "application", value: section.text };
    } else if (section.kind === "context") {
      // Generated keys keep external names out of Codex's context tags and
      // preserve the formatter's order (handoff before history before evidence).
      const key = `stave_context_${String(++contextIndex).padStart(6, "0")}`;
      additionalContext[key] = { kind: "untrusted", value: section.text };
    }
  }
  if (Object.values(additionalContext).some(({ value }) => Buffer.byteLength(value) > CONTEXT_VALUE_MAX_BYTES)) {
    return null;
  }
  return { prompt: conversation.input.content, historyReplay, additionalContext };
}
