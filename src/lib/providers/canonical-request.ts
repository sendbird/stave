import { planBoundedHistory } from "./bounded-history";
import type {
  ChatMessage,
  FileContextPart,
  ImageContextPart,
  MessagePart,
} from "@/types/chat";
import {
  MAX_PROVIDER_MESSAGE_PARTS,
  sanitizeChatMessagePayload,
  sanitizeFileContextPayload,
} from "@/lib/file-context-sanitization";
import { getAssistantResponseTextStartIndex } from "@/lib/session/assistant-response-parts";
import {
  STAVE_HANDOFF_RECORD_SOURCE_ID,
  STAVE_HANDOFF_RECORD_UPDATE_SOURCE_ID,
} from "@/lib/task-context/handoff-record";
import type { SkillPromptContext } from "@/lib/skills/types";
import {
  STAVE_LATEST_TURN_SUMMARY_SOURCE_ID,
  STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
  STAVE_WORKSPACE_GUIDANCE_TITLE,
  STAVE_WORKSPACE_GUIDANCE_CONTENT,
} from "@/lib/task-context/current-task-awareness";
import type {
  CanonicalConversationMessage,
  CanonicalConversationRequest,
  CanonicalRetrievedContextPart,
  CanonicalSkillContextPart,
  ProviderId,
} from "./provider.types";

function cloneMessagePart(part: MessagePart): MessagePart | undefined {
  switch (part.type) {
    case "text":
      return {
        type: "text",
        text: part.text,
        ...(part.segmentId ? { segmentId: part.segmentId } : {}),
      };
    case "thinking":
      return {
        type: "thinking",
        text: part.text,
        isStreaming: part.isStreaming,
      };
    case "tool_use":
      return {
        // Strip renderer-only tool metadata such as elapsedSeconds and
        // progressMessages. The provider IPC contract only accepts canonical
        // history fields and rejects unknown keys.
        type: "tool_use",
        ...(part.toolUseId ? { toolUseId: part.toolUseId } : {}),
        toolName: part.toolName,
        input: part.input,
        ...(part.output !== undefined ? { output: part.output } : {}),
        state: part.state,
      };
    case "code_diff":
      return {
        type: "code_diff",
        filePath: part.filePath,
        oldContent: part.oldContent,
        newContent: part.newContent,
        status: part.status,
      };
    case "file_context":
      return {
        type: "file_context",
        filePath: part.filePath,
        content: part.content,
        language: part.language,
        ...(part.instruction !== undefined
          ? { instruction: part.instruction }
          : {}),
      };
    case "image_context":
      return {
        type: "image_context",
        dataUrl: part.dataUrl,
        label: part.label,
        mimeType: part.mimeType,
      };
    case "workspace_information_context":
      return {
        type: "workspace_information_context",
        reference: { ...part.reference },
      };
    case "task_context":
    case "document_context":
      // Display only: the attached conversation or document reaches the
      // provider as retrieved context for the turn that carried it, not as history.
      return undefined;
    case "approval":
      // A request nobody was asked is the approval record's, not the conversation's.
      if (part.prompted === false) return undefined;
      return {
        type: "approval",
        toolName: part.toolName,
        description: part.description,
        ...(part.input ? { input: part.input } : {}),
        requestId: part.requestId,
        state: part.state,
      };
    case "user_input":
      return {
        type: "user_input",
        requestId: part.requestId,
        toolName: part.toolName,
        questions: part.questions.map((question) => ({
          ...question,
          options: question.options.map((option) => ({ ...option })),
        })),
        ...(part.answers ? { answers: { ...part.answers } } : {}),
        state: part.state,
      };
    case "system_event":
      return {
        type: "system_event",
        content: part.content,
      };
  }

  // Persisted snapshots can contain part types from older builds that are no
  // longer part of the provider IPC contract. Omit those parts instead of
  // returning undefined from the mapper and sending an invalid history item.
  return undefined;
}

function cloneContextPart(
  part:
    | FileContextPart
    | CanonicalRetrievedContextPart
    | ImageContextPart
    | CanonicalSkillContextPart,
) {
  if (part.type === "retrieved_context") {
    return { ...part };
  }
  if (part.type === "skill_context") {
    return {
      ...part,
      skills: part.skills.map((skill) => ({ ...skill })),
    };
  }
  if (part.type === "image_context") {
    return { ...part };
  }
  return sanitizeFileContextPayload({ ...part });
}

function deriveCanonicalMessageContent(message: ChatMessage) {
  const responseStartIndex = getAssistantResponseTextStartIndex(message.parts);

  const trailingText = message.parts
    .flatMap((part, index) =>
      part.type === "text" &&
      responseStartIndex !== -1 &&
      index >= responseStartIndex
        ? [part.text]
        : [],
    )
    .join("");

  return trailingText.trim().length > 0 ? trailingText : message.content;
}

/**
 * Keep a message within the request schema's part limit. A long agent turn can
 * record more tool calls than one request may carry; its latest parts hold the
 * answer, so the earliest are replaced by one note. Without this, every later
 * turn of the task fails request validation.
 */
function boundCanonicalMessageParts(parts: MessagePart[]): MessagePart[] {
  if (parts.length <= MAX_PROVIDER_MESSAGE_PARTS) return parts;
  const kept = parts.slice(parts.length - (MAX_PROVIDER_MESSAGE_PARTS - 1));
  const omitted = parts.length - kept.length;
  return [
    // i18n-ignore: provider history note, not display copy
    { type: "text", text: `[${omitted} earlier parts of this message were omitted to fit the request limit.]` },
    ...kept,
  ];
}

export function toCanonicalConversationMessage(args: {
  message: ChatMessage;
}): CanonicalConversationMessage {
  const sanitizedMessage = sanitizeChatMessagePayload(args.message);
  return {
    messageId: sanitizedMessage.id,
    role: sanitizedMessage.role,
    providerId: sanitizedMessage.providerId,
    model: sanitizedMessage.model,
    content: deriveCanonicalMessageContent(sanitizedMessage),
    parts: boundCanonicalMessageParts(sanitizedMessage.parts.flatMap((part) => {
      const clonedPart = cloneMessagePart(part);
      return clonedPart ? [clonedPart] : [];
    })),
  };
}

export function buildCanonicalConversationRequest(args: {
  turnId?: string;
  taskId?: string;
  workspaceId?: string;
  providerId: ProviderId;
  model?: string;
  history: ChatMessage[];
  userInput: string;
  mode?: CanonicalConversationRequest["mode"];
  fileContexts?: Array<{
    filePath: string;
    content: string;
    language: string;
    instruction?: string;
  }>;
  imageContexts?: Array<{
    dataUrl: string;
    label: string;
    mimeType: string;
  }>;
  skillContexts?: SkillPromptContext[];
  nativeSessionId?: string | null;
  syncedThroughMessageId?: string | null;
  syncedThroughMessageIdBySession?: Record<string, string>;
  historyCappedCursorIds?: string[];
  historyPrefixLength?: number;
  retrievedContextParts?: CanonicalRetrievedContextPart[];
}): CanonicalConversationRequest {
  const contextParts: CanonicalConversationRequest["contextParts"] = [];
  if (args.fileContexts) {
    for (const fc of args.fileContexts) {
      contextParts.push(
        sanitizeFileContextPayload({
          type: "file_context",
          filePath: fc.filePath,
          content: fc.content,
          language: fc.language,
          instruction: fc.instruction,
        }),
      );
    }
  }
  if (args.imageContexts) {
    for (const ic of args.imageContexts) {
      contextParts.push({
        type: "image_context",
        dataUrl: ic.dataUrl,
        label: ic.label,
        mimeType: ic.mimeType,
      });
    }
  }
  args.retrievedContextParts?.forEach((part) => {
    contextParts.push(cloneContextPart(part));
  });
  if (args.skillContexts && args.skillContexts.length > 0) {
    contextParts.push({
      type: "skill_context",
      skills: args.skillContexts.map((skill) => ({ ...skill })),
    });
  }

  return {
    turnId: args.turnId,
    taskId: args.taskId,
    workspaceId: args.workspaceId,
    target: {
      providerId: args.providerId,
      model: args.model,
    },
    mode: args.mode ?? "chat",
    history: args.history.map((message) =>
      toCanonicalConversationMessage({ message }),
    ),
    input: {
      role: "user",
      providerId: "user",
      model: "user",
      content: args.userInput,
      parts:
        args.userInput.trim().length > 0
          ? [{ type: "text", text: args.userInput }]
          : [],
    },
    contextParts,
    resume: args.nativeSessionId?.trim()
      ? {
          nativeSessionId: args.nativeSessionId.trim(),
          ...(args.syncedThroughMessageIdBySession
            ? { syncedThroughMessageIdBySession: args.syncedThroughMessageIdBySession }
            : {}),
          ...(args.historyCappedCursorIds?.length
            ? { historyCappedCursorIds: args.historyCappedCursorIds }
            : {}),
          ...(args.historyPrefixLength
            ? { historyPrefixLength: args.historyPrefixLength }
            : {}),
          ...(args.syncedThroughMessageId?.trim()
            ? {
                syncedThroughMessageId: args.syncedThroughMessageId.trim(),
              }
            : {}),
        }
      : undefined,
  };
}

function canonicalPartToContextText(
  part: CanonicalConversationMessage["parts"][number],
) {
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
      // i18n-ignore: model-facing image attachment provenance, not display copy
      return `[image attachment label: ${part.label}; display name only, not a filesystem path]`;
    case "workspace_information_context":
      return `[workspace_information:${part.reference.token}] ${part.reference.label}`;
    case "task_context":
      return `[task_context:${part.taskId}] ${part.title}`;
    case "document_context":
      return `[document_context:${part.workspaceId}] ${part.filePath}`;
    case "approval":
      return `[approval:${part.toolName}] ${part.description} state=${part.state}`;
    case "user_input":
      return `[user_input:${part.toolName}] questions=${part.questions.length} state=${part.state}`;
    case "system_event":
      return `[system] ${part.content}`;
  }
}

/** A history message as the replay writes it: its text, or its parts summarized. */
export function canonicalHistoryText(message: CanonicalConversationMessage) {
  return toHistoryText({ message });
}

function toHistoryText(args: { message: CanonicalConversationMessage }) {
  const primary = args.message.content.trim();
  if (primary.length > 0) {
    return primary;
  }
  const partText = args.message.parts
    .map((part) => canonicalPartToContextText(part))
    .join(" | ")
    .trim();
  return partText;
}

/**
 * Retrieved-context sources whose content is identical every turn and is
 * therefore already present in a primed provider session's transcript.
 *
 * The runtime signals "this session is primed and nothing is unsynced" by
 * passing `includeHistory: false`, which is the only place that knows the real
 * resume decision. Gating here — rather than at each builder, which can only
 * guess from a paged in-memory history — keeps every entry path (UI turns,
 * `stave_run_task`, Crane dispatch, heartbeats) on the same rule.
 */
export const FIRST_TURN_ONLY_RETRIEVED_CONTEXT_SOURCE_IDS: ReadonlySet<string> =
  new Set([
    STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
    STAVE_LATEST_TURN_SUMMARY_SOURCE_ID,
    // Tars freezes these for its dedicated execution task. Keep the snapshot
    // in the request so a new session or unsynced history restores it in full.
    "tars:mandate",
    "tars:portfolio",
  ]);

/** The earlier conversation one provider request re-sent. */
export interface ProviderHistoryReplay {
  /** Characters of the history block in the request; 0 when it carried no earlier message. */
  replayedHistoryChars: number;
  /** Earlier messages the history budget left out of the request. */
  omittedHistoryMessages: number;
}

export const NO_PROVIDER_HISTORY_REPLAY: ProviderHistoryReplay = Object.freeze({
  replayedHistoryChars: 0,
  omittedHistoryMessages: 0,
});

export function buildLegacyPromptFromCanonicalRequest(
  args: Parameters<typeof buildLegacyPromptWithHistoryReplay>[0],
) {
  return buildLegacyPromptWithHistoryReplay(args).prompt;
}

/**
 * The provider prompt, plus how much earlier conversation it re-sent. The
 * measurement reads the same bounded-history plan the prompt is built from,
 * so it describes the request exactly and never changes it.
 */
export function buildLegacyPromptWithHistoryReplay(
  args: Parameters<typeof buildCanonicalPromptSections>[0],
): { prompt: string; historyReplay: ProviderHistoryReplay } {
  const { sections, historyReplay } = buildCanonicalPromptSections(args);
  return { prompt: joinCanonicalPromptSections(sections), historyReplay };
}

type CanonicalPromptSection =
  | { kind: "workspace" | "input"; text: string }
  | { kind: "context"; text: string; group: "handoff" | "history" | "evidence"; identity: string; retrieved?: CanonicalRetrievedContextPart };

export function hasSafeWorkspaceIds(request: CanonicalConversationRequest) {
  return [request.workspaceId, request.taskId].every((id) => !id || /^[a-zA-Z0-9:._-]+$/.test(id));
}

export function isFixedWorkspaceGuidance(part?: CanonicalRetrievedContextPart) {
  return part?.sourceId === STAVE_WORKSPACE_GUIDANCE_SOURCE_ID &&
    part.title === STAVE_WORKSPACE_GUIDANCE_TITLE && part.content === STAVE_WORKSPACE_GUIDANCE_CONTENT;
}

export function joinCanonicalPromptSections(sections: CanonicalPromptSection[]) {
  return sections.map(({ text }) => text).join("\n\n");
}

export function buildCanonicalPromptSections(args: {
  request: CanonicalConversationRequest;
  includeHistory?: boolean;
  includeSkillContext?: boolean;
  includeImageData?: boolean;
  includeWorkspaceGuidance?: boolean;
}): { sections: CanonicalPromptSection[]; historyReplay: ProviderHistoryReplay } {
  const includeWorkspaceGuidance = args.includeHistory !== false;
  const historyPlan =
    args.includeHistory !== false
      ? planBoundedHistory({
          messages: args.request.history.map((message) => ({
            role: message.role,
            text: toHistoryText({ message }),
          })),
        })
      : null;
  const handoffRecordPart = args.request.contextParts.find(
    (part): part is CanonicalRetrievedContextPart =>
      part.type === "retrieved_context" &&
      (part.sourceId === STAVE_HANDOFF_RECORD_SOURCE_ID ||
        part.sourceId === STAVE_HANDOFF_RECORD_UPDATE_SOURCE_ID),
  );
  // The record travels with the excerpt; a revision the resumed session has
  // not received travels without one too.
  const sendsHandoffRecord =
    handoffRecordPart !== undefined &&
    (args.includeHistory !== false ||
      handoffRecordPart.sourceId === STAVE_HANDOFF_RECORD_UPDATE_SOURCE_ID);
  const hasVisibleSkillContext = args.request.contextParts.some(
    (part) =>
      part.type === "skill_context" &&
      part.skills.length > 0 &&
      args.includeSkillContext !== false,
  );
  const sections: CanonicalPromptSection[] = [];
  const append = (kind: "workspace" | "input", ...lines: string[]) => {
    sections.push({ kind, text: lines.join("\n\n") });
  };
  const appendEvidence = (identity: string, ...lines: string[]) => {
    sections.push({ kind: "context", group: "evidence", identity, text: lines.join("\n\n") });
  };
  if (args.request.workspaceId || args.request.taskId) {
    append(
      "workspace",
      "[Stave Workspace Context]",
      [
        args.request.workspaceId
          ? `workspaceId: ${args.request.workspaceId}`
          : null,
        args.request.taskId ? `taskId: ${args.request.taskId}` : null,
        ...((args.includeWorkspaceGuidance ?? includeWorkspaceGuidance)
          ? [
              "workspacePlanDirectory: .stave/context/plans",
              "newWorkspacePlanFiles: .stave/context/plans/<taskIdPrefix>_<timestamp>.md",
              "handoffConvention: write plan files (not workspace notes) when handing off to a new workspace; notes carry only a pointer to the plan file, and the source workspace's plan/notes/todos must not be copied verbatim into the target.",
              "workspaceDocuments: when the user asks for a plan, spec, report, or proposal they can revise, write it to .stave/context/plans/<descriptive-name>.md and edit that same file on later changes. Your reply must still stand on its own: state the conclusion, the recommended actions, and any decision the user has to make, then give the document's path; never reply with only a path. Answer a question or analysis that needs no revising in chat, without a document. Stave records each revision and tells you when the user edits one of your documents between turns.",
              "decisionCheckpoints: before a change that is hard to reverse or has several reasonable directions, ask the user instead of choosing silently.",
            ]
          : []),
      ].filter(Boolean).join("\n"),
    );
  }
  // The handoff record travels with the excerpt, ahead of it: a provider
  // starting or coming back reads what the task settled before the
  // conversation that led there.
  if (sendsHandoffRecord && handoffRecordPart) {
    sections.push({
      kind: "context", group: "handoff", identity: "handoff",
      // i18n-ignore: model-facing conversation replay marker
      text: `[Task Handoff Record]\n\n${handoffRecordPart.content}`,
    });
  }
  if (historyPlan) sections.push({
    kind: "context", group: "history", identity: "history",
    // i18n-ignore: model-facing conversation replay marker
    text: `[Task Shared Context]\n\n${historyPlan.text}`,
  });

  args.request.contextParts.forEach((part) => {
    if (part === handoffRecordPart) {
      return;
    }
    if (
      !includeWorkspaceGuidance &&
      part.type === "retrieved_context" &&
      FIRST_TURN_ONLY_RETRIEVED_CONTEXT_SOURCE_IDS.has(part.sourceId) &&
      // Separate system/context fields are rebuilt even on a synced resume.
      !(args.includeWorkspaceGuidance && isFixedWorkspaceGuidance(part))
    ) {
      return;
    }

    if (part.type === "file_context") {
      appendEvidence(
        `file:${part.filePath}`,
        "[Selected File Context]",
        `file: ${part.filePath}`,
        `language: ${part.language}`,
        part.instruction
          ? `instruction: ${part.instruction}`
          : "instruction: (none)",
        part.content,
      );
      return;
    }

    if (part.type === "image_context") {
      appendEvidence(
        `image:${part.label}`,
        "[Image Attachment]",
        `label: ${part.label}`,
        "The label is a display name, not a filesystem path. Do not resolve it against the working directory or search for a file with that name. Inspect the supplied image input; if unavailable, report that instead of substituting a local file.",
        `type: ${part.mimeType}`,
        ...(args.includeImageData === false || !part.dataUrl
          ? []
          : [`dataUrl: ${part.dataUrl}`]),
      );
      return;
    }

    if (part.type === "skill_context") {
      if (args.includeSkillContext === false || part.skills.length === 0) {
        return;
      }
      appendEvidence(
        "skill_invocation",
        "[Activated Skills]",
        "These skills are already activated by Stave via `$skill` tokens.",
        "Run their instructions directly in this turn instead of calling provider-native Skill tools for the same slug.",
      );
      for (const skill of part.skills) {
        appendEvidence(
          `skill:${skill.id}`,
          `name: ${skill.name}`,
          `slug: ${skill.slug}`,
          `scope: ${skill.scope}`,
          `provider: ${skill.provider}`,
          `path: ${skill.path}`,
          skill.instructions,
        );
      }
      return;
    }

    sections.push({
      kind: "context", group: "evidence", identity: `retrieved:${part.sourceId}`, retrieved: part,
      text: ["[Retrieved Context]", `source: ${part.sourceId}`, part.title ? `title: ${part.title}` : "title: (none)", part.content].join("\n\n"),
    });
  });

  const trimmedInput = args.request.input.content.trim();
  append(
    "input",
    "[Current User Input]",
    trimmedInput.length > 0 ? args.request.input.content : "(none)",
  );
  if (trimmedInput.length === 0 && hasVisibleSkillContext) {
    append(
      "input",
      "[Skill Invocation]",
      "The user intentionally activated one or more skills without additional text. Follow the activated skill instructions.",
    );
  }

  return {
    sections,
    // An empty history still sends a placeholder line; it is not conversation.
    historyReplay:
      historyPlan && historyPlan.totalMessages > 0
        ? {
            replayedHistoryChars: historyPlan.text.length,
            omittedHistoryMessages: historyPlan.omittedMessages,
          }
        : NO_PROVIDER_HISTORY_REPLAY,
  };
}
