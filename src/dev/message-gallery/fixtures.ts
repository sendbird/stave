import { i18n } from "@/i18n";
import { PROVIDER_MAX_TOKENS_TRUNCATION_NOTICE } from "@/lib/truncation-visibility";
import { buildQuestionReply } from "@/lib/question-reply";
import type { ChatMessage, MessagePart, MessagePartType } from "@/types/chat";
import { TRANSCRIPT_OVERFLOW_REPLY } from "../fixtures/transcript-overflow-fixture";
import { RICH_MARKDOWN_REPLY } from "../rich-markdown-preview";
import { structuredViewParts } from "../structured-view-preview";
import { traceScenarios } from "../trace-folding-preview/fixtures";
import { createEventSamples } from "../turn-event-preview/fixtures";
import { toolDetailPreviewParts } from "../turn-event-preview/tool-detail-fixtures";

const token = "longIdentifier".repeat(24);
const path = `src/components/${token}.tsx`;
const questions = [{ key: "scope", header: "Scope", question: `Include ${path}?`, options: [] }];
const answers = { scope: `Review ${path}` };
const chart = '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="120"><path d="M0 90L600 36L1200 72L1800 12" fill="none" stroke="currentColor" stroke-width="8"/></svg>';

// Keep an oversized specimen for every discriminant, including the types
// which render only on user display parts or inside the assistant trace.
const samples = {
  text: { type: "text", text: `## ${token}\n\n- **${token}**\n- [ ] ${token}\n\nhttps://example.org/${token}\n\n\`\`\`${token}\n${token}\n\`\`\`` },
  thinking: { type: "thinking", isStreaming: false, text: `Checking ${path}` },
  tool_use: { type: "tool_use", toolName: "Bash", toolUseId: "command", state: "output-available", input: JSON.stringify({ command: `cat ${path}` }), output: token },
  code_diff: { type: "code_diff", filePath: path, oldContent: "export const value = 0;", newContent: `export const value = "${token}";`, status: "pending" },
  system_event: { type: "system_event", content: `[warning] ${token}` },
  file_context: { type: "file_context", filePath: path, content: token, language: "typescript" },
  image_context: { type: "image_context", dataUrl: `data:image/svg+xml;base64,${btoa(chart)}`, mimeType: "image/svg+xml", label: `${token}.svg` },
  workspace_information_context: { type: "workspace_information_context", reference: { section: "notes", scope: "section", label: token, token: "@notes" } },
  task_context: { type: "task_context", taskId: "example", workspaceId: "gallery", title: token, scope: "conversation" },
  document_context: { type: "document_context", workspaceId: "gallery", workspaceName: "Example", filePath: path, title: token, revision: 2 },
  approval: { type: "approval", description: `Read ${path}`, input: `cat ${path}`, toolName: "Bash", requestId: "read", state: "approval-requested" },
  user_input: { type: "user_input", requestId: "scope", toolName: "request_user_input", questions, state: "input-requested" },
} satisfies { [K in MessagePartType]: Extract<MessagePart, { type: K }> };

export interface GalleryCase {
  id: string;
  title: string;
  message: ChatMessage;
}

function reply(id: string, title: string, parts: MessagePart[], extra: Partial<ChatMessage> = {}): GalleryCase {
  return { id, title, message: { id, role: "assistant", model: "model", providerId: "codex", content: "", parts, ...extra } };
}

function prompt(id: string, title: string, parts: MessagePart[], extra: Partial<ChatMessage> = {}) {
  return reply(id, title, parts, { role: "user", model: "", providerId: "user", displayParts: parts, ...extra });
}

export function galleryCases(): GalleryCase[] {
  const t = i18n.t.bind(i18n);
  return [
    reply("markdown", t("session:messageGallery.markdown"), [{ type: "text", text: TRANSCRIPT_OVERFLOW_REPLY }]),
    reply("long", t("session:messageGallery.long"), [samples.text]),
    prompt("user", t("session:messageGallery.user"), [samples.text]),
    prompt("files", t("session:messageGallery.files"), [samples.file_context, samples.image_context]),
    prompt("excluded", t("session:messageGallery.excluded"), [{ type: "text", text: "Review the attached files." }], {
      attachmentDelivery: [{ filePath: path, delivery: "excluded", reason: "too-large" }],
    }),
    prompt("assignment", t("session:messageGallery.assignment"), [{ type: "text", text: token }], {
      content: token, agentRunPrompt: { agentRunId: "example", assignment: "Review the layout." },
    }),
    prompt("context", t("session:messageGallery.context"), [samples.workspace_information_context, samples.task_context, samples.document_context]),
    reply("rich", t("session:messageGallery.rich"), [{ type: "text", text: RICH_MARKDOWN_REPLY }]),
    reply("image", t("session:messageGallery.image"), [
      { type: "text", text: "![Activity](/src/dev/message-gallery/activity.svg)" },
    ]),
    reply("math", t("session:messageGallery.math"), [{ type: "text", text: `Inline $${"x+".repeat(64)}y$.\n\n$$\n${"x+".repeat(64)}y\n$$` }]),
    reply("views", t("session:messageGallery.views"), structuredViewParts),
    reply("stream", t("session:messageGallery.stream"), [{ type: "text", text: `Working…\n\n\`\`\`ts\n${token}` }], { isStreaming: true }),
    reply("trace", t("session:messageGallery.trace"), [samples.thinking, samples.tool_use, samples.code_diff, samples.system_event, { type: "text", text: "Done." }],
      { usage: { inputTokens: 12500, outputTokens: 845, totalCostUsd: 0.09 } }),
    reply("changes", t("session:messageGallery.changes"), [{
      type: "tool_use", toolName: "file_change", toolUseId: "changes", state: "output-available",
      input: JSON.stringify({ appliedPaths: [path], skippedPaths: ["src/index.ts"], failedPaths: ["src/app.ts"] }),
    }]),
    reply("details", t("session:toolDetail.previewTitle"), toolDetailPreviewParts),
    reply("approval", t("session:messageGallery.approval"), [samples.approval]),
    reply("question", t("session:messageGallery.question"), [samples.user_input]),
    reply("options", t("session:messageGallery.options"), [{
      ...samples.user_input,
      questions: [{ ...questions[0]!, multiSelect: true, options: [{ label: token, description: path }] }],
    }]),
    prompt("answer", t("session:messageGallery.answer"), [{ type: "text", text: answers.scope }], {
      content: answers.scope,
      questionReply: buildQuestionReply({ requestId: "scope", sourceMessageId: "question", questions, answers, denied: false }),
    }),
    reply("notices", t("session:messageGallery.notices"), [
      { type: "system_event", content: "Claude transcript writes lost." },
      { type: "system_event", content: PROVIDER_MAX_TOKENS_TRUNCATION_NOTICE },
      { type: "system_event", content: "Compacting conversation context" },
    ]),
    reply("error", t("session:messageGallery.error"), [{ type: "system_event", content: `[error] Request failed: ${token}` }]),
    ...traceScenarios.map(({ id, title, message }) => reply(`trace-${id}`, t(title), message.parts, message)),
    ...createEventSamples().map(({ title, parts, streaming }, index) =>
      reply(`event-${index}`, title, parts, { isStreaming: streaming })),
  ];
}
