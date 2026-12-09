import type { ChatMessage, PromptDraft } from "@/types/chat";

export const EMPTY_PROMPT_DRAFT: PromptDraft = {
  text: "",
  attachedFilePaths: [],
  attachments: [],
};
export const EMPTY_MESSAGES: ChatMessage[] = [];

export function getPromptHistoryEntries(messages: ChatMessage[]) {
  const entries: string[] = [];

  for (const message of messages) {
    if (message.role !== "user" || message.providerId !== "user") {
      continue;
    }
    if (!message.content.trim()) {
      continue;
    }
    entries.push(message.content);
  }

  return entries;
}

export function getLatestPromptSuggestions(messages: ChatMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant") {
      continue;
    }

    if (!Array.isArray(message.promptSuggestions)) {
      return [];
    }

    const suggestions = message.promptSuggestions
      .map((suggestion) => suggestion.trim())
      .filter(Boolean);

    return Array.from(new Set(suggestions));
  }

  return [] as string[];
}

export function getLatestUserPromptMessage(messages: ChatMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user" || message.providerId !== "user") {
      continue;
    }
    const content = message.content.trim();
    if (!content) {
      continue;
    }
    return {
      id: message.id,
      content,
    };
  }

  return null;
}

export function shouldEnablePromptInputWindowShortcuts(args: { scopedTaskId: string; activeTaskId: string; reviewShown?: boolean }) {
  // Review keeps the conversation mounted but hidden: its composer's window keys, approval keys included, stay off.
  return Boolean(args.scopedTaskId) && args.scopedTaskId === args.activeTaskId && !args.reviewShown;
}

export function canApplyPromptEnhancementResult(args: {
  sourceTaskId: string;
  currentTaskId: string;
  sourceText: string;
  currentText: string;
}) {
  return (
    args.sourceTaskId === args.currentTaskId &&
    args.sourceText === args.currentText
  );
}

export function isStaleActiveTurnDraft(args: {
  isTurnActive: boolean;
  draftText: string;
  latestUserPrompt?: string | null;
  queuedNextTurn?: { queuedAt: string; sourceTurnId?: string } | null;
}) {
  if (!args.isTurnActive || args.queuedNextTurn) {
    return false;
  }

  const draftText = args.draftText.trim();
  const latestUserPrompt = args.latestUserPrompt?.trim() ?? "";
  if (!draftText || !latestUserPrompt) {
    return false;
  }

  return draftText === latestUserPrompt;
}

export function mergePromptSuggestionWithDraft(args: {
  currentDraft: string;
  suggestion: string;
}) {
  const suggestion = args.suggestion.trim();
  if (!suggestion) {
    return args.currentDraft;
  }

  const currentTrimmed = args.currentDraft.trim();
  if (!currentTrimmed) {
    return suggestion;
  }

  if (currentTrimmed === suggestion) {
    return args.currentDraft;
  }

  const base = args.currentDraft.replace(/\s*$/, "");
  return `${base}\n${suggestion}`;
}

const APPROVAL_SHORTCUT_BLOCKED_TAGS = new Set([
  "A",
  "BUTTON",
  "INPUT",
  "OPTION",
  "SELECT",
  "SUMMARY",
  "TEXTAREA",
]);

const APPROVAL_SHORTCUT_BLOCKED_ROLES = new Set([
  "button",
  "checkbox",
  "combobox",
  "link",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "switch",
  "tab",
  "textbox",
]);

interface ApprovalShortcutArgs {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  targetTagName?: string | null;
  targetRole?: string | null;
  targetIsContentEditable?: boolean;
}

function shouldHandleApprovalShortcut(
  args: ApprovalShortcutArgs & { expectedKey: "Enter" | "Tab"; withMod?: boolean },
) {
  if (args.key !== args.expectedKey) {
    return false;
  }
  // "Allow once" takes Cmd or Ctrl, as on every approval card (`mod+enter`),
  // so a plain Enter meant for something else never allows a tool. A held
  // key answers once.
  const modPressed = Boolean(args.ctrlKey || args.metaKey);
  if (args.withMod ? !modPressed || args.repeat : modPressed) {
    return false;
  }
  if (args.altKey || args.shiftKey || args.isComposing) {
    return false;
  }
  if (args.targetIsContentEditable) {
    return false;
  }

  const targetTagName = args.targetTagName?.toUpperCase() ?? null;
  if (targetTagName && APPROVAL_SHORTCUT_BLOCKED_TAGS.has(targetTagName)) {
    return false;
  }

  const targetRole = args.targetRole?.toLowerCase() ?? null;
  if (targetRole && APPROVAL_SHORTCUT_BLOCKED_ROLES.has(targetRole)) {
    return false;
  }

  return true;
}

/** Cmd/Ctrl+Enter: allow the shown request once (`approval.approve`). */
export function shouldHandleApprovalAllowShortcut(args: ApprovalShortcutArgs) {
  return shouldHandleApprovalShortcut({
    ...args,
    expectedKey: "Enter",
    withMod: true,
  });
}

export function shouldHandleApprovalTabShortcut(args: ApprovalShortcutArgs) {
  return shouldHandleApprovalShortcut({
    ...args,
    expectedKey: "Tab",
  });
}

export function buildApprovalGuidancePrompt(args: {
  currentDraft: string;
  toolName: string;
  description: string;
  guidance: string;
}) {
  const guidance = args.guidance.trim();
  if (!guidance) {
    return args.currentDraft;
  }

  const toolName = args.toolName.trim() || "the requested tool";
  const description = args.description.trim();

  return mergePromptSuggestionWithDraft({
    currentDraft: args.currentDraft,
    suggestion: [
      `The previous approval request for ${toolName} was denied.`,
      description ? `Requested action: ${description}` : null,
      "Continue with this guidance instead:",
      guidance,
    ].filter(Boolean).join("\n"),
  });
}
