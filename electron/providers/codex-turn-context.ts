import { createHash } from "node:crypto";
import { NO_PROVIDER_HISTORY_REPLAY } from "../../src/lib/providers/canonical-request";
import type { CanonicalConversationRequest, CanonicalRetrievedContextPart } from "../../src/lib/providers/provider.types";
import {
  buildProviderPromptSections,
  getProviderNativeSlashCommandInput,
} from "../../src/lib/providers/provider-request-translators";
import { REPLY_LANGUAGE_CONTEXT_SOURCE_ID, REPLY_LANGUAGE_RULE } from "../../src/lib/supervision/reply-language";
import { DELEGATED_TASK_INSTRUCTIONS } from "../../src/lib/runs/delegated-task";
import {
  STAVE_WORKSPACE_GUIDANCE_CONTENT,
  STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
  STAVE_WORKSPACE_GUIDANCE_TITLE,
} from "../../src/lib/task-context/current-task-awareness";

export type CodexAdditionalContext = Record<string, {
  kind: "application" | "untrusted";
  value: string;
}>;

// Codex 0.177.3 silently truncates each value at 10,000 approximate tokens
// using four UTF-8 bytes per token. Keep the old transport if any value
// would be truncated, so large attachments and instructions arrive intact.
const CONTEXT_VALUE_MAX_BYTES = 40_000;
const WORKSPACE_IDENTIFIER = /^[a-zA-Z0-9:._-]+$/;

function isStaticStaveInstruction(part?: CanonicalRetrievedContextPart) {
  return (part?.sourceId === STAVE_WORKSPACE_GUIDANCE_SOURCE_ID &&
    part.title === STAVE_WORKSPACE_GUIDANCE_TITLE && part.content === STAVE_WORKSPACE_GUIDANCE_CONTENT) ||
    (part?.sourceId === REPLY_LANGUAGE_CONTEXT_SOURCE_ID &&
    part.title === "Reply language" && part.content === REPLY_LANGUAGE_RULE) ||
    (part?.sourceId === "stave:delegation-rules" &&
    part.title === "Delegation rules" && part.content === DELEGATED_TASK_INSTRUCTIONS);
}

export function buildCodexStructuredTurnPrompt(args: {
  conversation: CanonicalConversationRequest;
  activeResumeSessionId?: string | null;
  includeImageData?: boolean;
  instructionRefresh?: string | null;
  hostPromptInstructions?: string;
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
  if (args.hostPromptInstructions) {
    // A prior turn's developer message remains in native history. Scope this
    // policy to one turn and distinguish consecutive turns with the same rules.
    additionalContext.stave_02_operating_rules = {
      kind: "application",
      value: [
        "These Stave rules apply only to the immediately following turn, including its steering messages.",
        args.hostPromptInstructions,
        ...(conversation.turnId ? [`Stave turn: ${JSON.stringify(conversation.turnId)}`] : []),
      ].join("\n\n"),
    };
  }
  const occurrences = new Map<string, number>();
  for (const section of sections) {
    if (section.kind === "workspace") {
      additionalContext.stave_01_workspace = { kind: "application", value: section.text };
    } else if (section.kind === "context") {
      const digest = createHash("sha256").update(section.identity).digest("hex").slice(0, 24);
      const group = section.group === "handoff" ? "03" : section.group === "history" ? "04" : "05";
      const prefix = `stave_${group}_${digest}`;
      const occurrence = (occurrences.get(prefix) ?? 0) + 1;
      occurrences.set(prefix, occurrence);
      // Stable across unrelated insertions and removals, with no caller text
      // in Codex's context tags. Distinct entries sharing a source still fit.
      const key = `${prefix}_${String(occurrence).padStart(3, "0")}`;
      additionalContext[key] = {
        kind: isStaticStaveInstruction(section.retrieved) ? "application" : "untrusted",
        value: section.text,
      };
    }
  }
  if (Object.values(additionalContext).some(({ value }) => Buffer.byteLength(value) > CONTEXT_VALUE_MAX_BYTES)) {
    return null;
  }
  return { prompt: conversation.input.content, historyReplay, additionalContext };
}
