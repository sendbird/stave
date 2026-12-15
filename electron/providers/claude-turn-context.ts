import {
  hasSafeWorkspaceIds,
  isFixedWorkspaceGuidance,
  joinCanonicalPromptSections,
} from "../../src/lib/providers/canonical-request";
import {
  buildProviderPromptSections,
  buildProviderTurnPromptWithHistoryReplay,
  getProviderNativeSlashCommandInput,
} from "../../src/lib/providers/provider-request-translators";

type ClaudePromptArgs = Parameters<typeof buildProviderTurnPromptWithHistoryReplay>[0] & {
  secondaryReadOnly?: boolean;
};

export function buildClaudeTurnPrompt(args: ClaudePromptArgs) {
  const { conversation } = args;
  if (
    args.secondaryReadOnly || !conversation || (!conversation.workspaceId && !conversation.taskId) ||
    !hasSafeWorkspaceIds(conversation) || !conversation.input.content.trim() ||
    getProviderNativeSlashCommandInput(conversation)
  ) {
    return { ...buildProviderTurnPromptWithHistoryReplay(args), workspaceRules: undefined };
  }

  const { sections, historyReplay } = buildProviderPromptSections({
    ...args, conversation, includeWorkspaceGuidance: true,
  });
  // Only host templates belong in the system prompt. History, files and
  // retrieved text retain their original user-level authority and order.
  const rules: typeof sections = [];
  const evidence: typeof sections = [];
  for (const section of sections) {
    if (section.kind === "workspace" || (section.kind === "context" && isFixedWorkspaceGuidance(section.retrieved))) {
      rules.push(section);
    } else if (section.kind === "context" && (section.group !== "history" || historyReplay.replayedHistoryChars)) {
      evidence.push(section);
    }
  }
  return {
    workspaceRules: joinCanonicalPromptSections(rules),
    prompt: evidence.length
      ? joinCanonicalPromptSections([...evidence, ...sections.filter((section) => section.kind === "input")])
      : conversation.input.content,
    historyReplay,
  };
}
