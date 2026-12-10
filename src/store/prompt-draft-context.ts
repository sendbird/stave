import { i18n } from "@/i18n/runtime";
import { snapshotProviderAccounts, type ProviderAccountSelection } from "@/lib/providers/provider-account-selection";
import { resolveModelEffortFromSettings } from "@/lib/providers/model-effort";
import type { ModelRuntimePreferenceSettings } from "@/lib/providers/model-runtime-preferences";
import { shouldIncludeImageAttachmentAsProviderContext } from "@/lib/lens/lens-annotation-attachment";
import type { ProviderId } from "@/lib/providers/provider.types";
import { extractWorkspaceInformationReferencesFromText } from "@/lib/workspace-information-references";
import { buildRecentTimestamp } from "@/store/chat-state-helpers";
import { isImageFilePath, resolveLanguage } from "@/store/editor.utils";
import {
  buildPromptDraftContentForSend,
  getImageAttachmentMimeType,
} from "@/store/prompt-draft-message-content";
import type { WorkspaceSessionState } from "@/store/workspace-session-state";
import { isPastedTextAttachment } from "@/types/chat";
import type {
  Attachment,
  AttachmentDeliveryReason,
  AttachmentDeliveryRecord,
  PromptDraft,
  PromptDraftQueuedTurn,
} from "@/types/chat";

export type DraftImageContext = {
  dataUrl: string;
  label: string;
  mimeType: string;
};

export type DraftFileContext = {
  filePath: string;
  content: string;
  language: string;
  instruction?: string;
};

export function getPromptDraftAttachedFilePaths(draft: PromptDraft) {
  return [
    ...draft.attachedFilePaths,
    ...(draft.promptBatch ?? []).flatMap(
      (item) => item.attachedFilePaths ?? [],
    ),
  ];
}

export function getPromptDraftAttachments(draft: PromptDraft) {
  return [
    ...draft.attachments,
    ...(draft.promptBatch ?? []).flatMap((item) => item.attachments ?? []),
  ];
}

export function promptDraftReferencesLens(draft: PromptDraft) {
  const attachmentHasLens = getPromptDraftAttachments(draft).some(
    (attachment) =>
      attachment.kind === "workspace-information" &&
      attachment.reference.section === "lens",
  );
  if (attachmentHasLens) {
    return true;
  }
  return [
    draft.text,
    ...(draft.promptBatch ?? []).map((item) => item.content),
    ...(draft.queuedTurns ?? []).map((item) => item.content),
  ].some((text) =>
    extractWorkspaceInformationReferencesFromText(text).some(
      (reference) => reference.section === "lens",
    ),
  );
}

export function buildQueuedTurnFromDraft(args: {
  draft: PromptDraft;
  sourceTurnId?: string;
  content?: string;
  providerId?: PromptDraftQueuedTurn["providerId"];
  model?: string;
  autoRouting?: boolean;
  settings?: ModelRuntimePreferenceSettings & ProviderAccountSelection;
}): PromptDraftQueuedTurn {
  const accounts = snapshotProviderAccounts({ ...args.settings, ...args.draft.runtimeOverrides });
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `queued-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const queuedAt = buildRecentTimestamp();
  const content = args.content ?? buildPromptDraftContentForSend(args.draft);
  const attachedFilePaths = getPromptDraftAttachedFilePaths(args.draft);
  const attachments = getPromptDraftAttachments(args.draft);
  if (args.autoRouting) {
    // Stave Auto is a routing decision, not a provider/model. Pinning the
    // task's current Cursor `auto` model here made every queued follow-up
    // dispatch as Cursor Auto.
    return {
      id,
      ...accounts,
      queuedAt,
      sourceTurnId: args.sourceTurnId,
      content,
      questionReply: args.draft.questionReply,
      attachedFilePaths,
      attachments,
      autoRouting: true,
    };
  }
  const effortKey =
    args.providerId === "claude-code"
      ? "claudeEffort"
      : args.providerId === "cursor"
        ? "cursorEffort"
        : args.providerId === "kiro"
          ? "kiroEffort"
          : args.providerId === "opencode"
            ? "opencodeEffort"
            : "codexReasoningEffort";
  const effort =
    args.draft.runtimeOverrides?.[effortKey] ??
    (args.settings && args.providerId && args.model
      ? resolveModelEffortFromSettings({
          settings: args.settings,
          providerId: args.providerId,
          model: args.model,
        })
      : undefined);
  return {
    id,
    ...accounts,
    queuedAt,
    sourceTurnId: args.sourceTurnId,
    content,
    questionReply: args.draft.questionReply,
    attachedFilePaths,
    attachments,
    // Pin the composer selection at queue time so dispatch can honor it even
    // if the user switches provider/model before this turn runs.
    ...(args.providerId ? { providerId: args.providerId } : {}),
    ...(args.model ? { model: args.model } : {}),
    ...(effort ? { effort } : {}),
  };
}

function parseCodexGoalSetObjective(content: string): string | null {
  const match = content.trim().match(/^\/goal(?:\s+([\s\S]*))?$/i);
  if (!match) {
    return null;
  }

  const argument = (match[1] ?? "").trim();
  if (!argument) {
    return null;
  }

  const normalizedArgument = argument.toLowerCase();
  if (
    normalizedArgument === "clear" ||
    normalizedArgument === "pause" ||
    normalizedArgument === "resume"
  ) {
    return null;
  }

  return argument;
}

/**
 * A Codex `/goal <objective>` send stages the objective itself as the next
 * queued turn. Goal continuations are Codex-specific, so the staged turn pins
 * `providerId: "codex"` — switching the composer to Claude mid-goal must not
 * retarget the continuation.
 */
export function buildCodexGoalQueuedTurns(args: {
  accounts?: ProviderAccountSelection;
  provider: ProviderId;
  content: string;
  turnId: string;
}): PromptDraft["queuedTurns"] {
  const objective =
    args.provider === "codex"
      ? parseCodexGoalSetObjective(args.content)
      : null;
  if (!objective) {
    return undefined;
  }
  return [
    {
      ...snapshotProviderAccounts(args.accounts),
      id: `codex-goal-${args.turnId}`,
      queuedAt: buildRecentTimestamp(),
      sourceTurnId: args.turnId,
      content: objective,
      attachedFilePaths: [],
      attachments: [],
      providerId: "codex",
    },
  ];
}

export function getDraftImageContexts(args: {
  promptDraft: PromptDraft;
  imageContexts?: DraftImageContext[];
  includeLensCommentImages?: boolean;
}): DraftImageContext[] {
  const contexts: DraftImageContext[] = [];
  const seen = new Set<string>();
  const addContext = (context: DraftImageContext) => {
    const key = `${context.mimeType}\n${context.label}\n${context.dataUrl}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    contexts.push(context);
  };

  for (const context of args.imageContexts ?? []) {
    addContext(context);
  }

  const attachments = getPromptDraftAttachments(args.promptDraft);
  for (const attachment of attachments) {
    if (attachment.kind !== "lens-annotations") continue;
    for (const annotation of attachment.annotations ?? []) {
      if (annotation.pastedImage) {
        addContext({
          dataUrl: annotation.pastedImage,
          label: i18n.t("lens:annotations.pastedImageForPin", { pin: annotation.pin }),
          mimeType: "image/jpeg",
        });
      }
    }
  }

  const includeLensCommentImages = args.includeLensCommentImages === true;
  const imageAttachments = attachments.filter(
    (attachment): attachment is Extract<Attachment, { kind: "image" }> =>
      shouldIncludeImageAttachmentAsProviderContext(
        attachment,
        includeLensCommentImages,
      ),
  );

  for (const attachment of imageAttachments) {
    addContext({
      dataUrl: attachment.dataUrl,
      label: attachment.label,
      mimeType: getImageAttachmentMimeType(attachment),
    });
  }

  return contexts;
}

type DraftFileContextArgs = {
  promptDraft: PromptDraft;
  session: Pick<WorkspaceSessionState, "editorTabs">;
  workspaceRootPath?: string | null;
  fileContexts?: DraftFileContext[];
};

export async function getDraftFileContexts(
  args: DraftFileContextArgs,
): Promise<DraftFileContext[]> {
  return (await resolveDraftFileContexts(args)).fileContexts;
}

/**
 * The file contexts a send carries, plus how each attached workspace file went
 * in: as text, as a path, or left out because it no longer exists. Contexts a
 * caller supplied are not draft attachments and get no record.
 */
export async function resolveDraftFileContexts(args: DraftFileContextArgs): Promise<{
  fileContexts: DraftFileContext[];
  delivery: AttachmentDeliveryRecord[];
}> {
  const nextFileContexts: DraftFileContext[] = [];
  const delivery: AttachmentDeliveryRecord[] = [];
  const record = (
    filePath: string,
    kind: AttachmentDeliveryRecord["delivery"],
    reason?: AttachmentDeliveryReason,
  ) => {
    delivery.push({ filePath, delivery: kind, ...(reason ? { reason } : {}) });
  };
  const seenFilePaths = new Set<string>();
  const readFile = window.api?.fs?.readFile;
  for (const context of args.fileContexts ?? []) {
    if (!context.filePath || seenFilePaths.has(context.filePath)) {
      continue;
    }
    seenFilePaths.add(context.filePath);
    nextFileContexts.push(context);
  }

  const attachedFilePaths = getPromptDraftAttachedFilePaths(args.promptDraft);
  const pastedTextByPath = new Map(getPromptDraftAttachments(args.promptDraft)
    .filter(isPastedTextAttachment)
    .map((attachment) => [attachment.filePath, attachment.pastedText]));

  for (const filePath of attachedFilePaths) {
    if (!filePath || seenFilePaths.has(filePath)) {
      continue;
    }
    seenFilePaths.add(filePath);

    const pastedText = pastedTextByPath.get(filePath);
    if (pastedText) {
      nextFileContexts.push({
        ...buildPathBackedFileContext(filePath),
        content: pastedText.preview,
        language: "plaintext",
        instruction: "This is a preview of pasted text. Read the workspace file for the complete text.",
      });
      record(filePath, "path", "pasted-preview");
      continue;
    }

    // Image files remain native, path-backed inputs on immediate and queued
    // turns alike. Reading them through the text preview API corrupts bytes
    // and silently drops images above its text-only size limit.
    if (isImageFilePath({ filePath })) {
      nextFileContexts.push({
        filePath,
        content: "[Workspace image attached by path.]",
        language: "image",
        instruction:
          "Inspect the attached workspace image with an available image or file tool.",
      });
      record(filePath, "path", "image");
      continue;
    }

    // Binary files (PDF, archives, office documents) cannot be inlined as text.
    if (isBinaryAttachmentPath(filePath)) {
      nextFileContexts.push(buildPathBackedFileContext(filePath));
      record(filePath, "path", "binary");
      continue;
    }

    const openTab = args.session.editorTabs.find(
      (tab) =>
        tab.filePath === filePath &&
        tab.kind !== "image" &&
        (!tab.contentState || tab.contentState === "ready"),
    );
    if (openTab) {
      nextFileContexts.push({
        filePath: openTab.filePath,
        content: openTab.content,
        language: openTab.language,
      });
      record(filePath, "content");
      continue;
    }

    if (!args.workspaceRootPath || !readFile) {
      throw new Error("Cannot read attached file: " + filePath);
    }

    const result = await readFile({
      rootPath: args.workspaceRootPath,
      filePath,
    });
    if (!result.ok && result.tooLarge) {
      // Too large to inline; the agent reads it from the workspace by path instead.
      nextFileContexts.push(buildPathBackedFileContext(filePath));
      record(filePath, "path", "too-large");
      continue;
    }
    if (!result.ok) {
      // A restored draft can outlive the file it referenced. Preserve the
      // existing send behavior for stale paths; surface read/size failures
      // while the selected file still exists.
      if (result.stderr?.toLowerCase().includes("not found")) {
        record(filePath, "excluded", "missing");
        continue;
      }
      throw new Error(
        "Cannot read attached file " + filePath + ": " + result.stderr,
      );
    }

    if (result.content.includes("\u0000")) {
      nextFileContexts.push(buildPathBackedFileContext(filePath));
      record(filePath, "path", "binary");
      continue;
    }

    nextFileContexts.push({
      filePath,
      content: result.content,
      language: resolveLanguage({ filePath }),
    });
    record(filePath, "content");
  }

  return { fileContexts: nextFileContexts, delivery };
}

/** Extensions whose bytes are not text, so the file is attached by path instead of inlined. */
const BINARY_ATTACHMENT_EXTENSIONS = new Set([
  ".pdf", ".zip", ".gz", ".tgz", ".tar", ".7z", ".rar", ".bz2", ".xz",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".odp",
  ".key", ".pages", ".numbers", ".rtf",
  ".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm",
  ".heic", ".heif", ".tif", ".tiff", ".psd", ".ai", ".sketch", ".fig",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".dmg", ".pkg", ".app", ".jar", ".class", ".wasm",
  ".sqlite", ".sqlite3", ".db", ".parquet", ".pyc",
]);

export function isBinaryAttachmentPath(filePath: string) {
  const lower = filePath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot > lower.lastIndexOf("/") && BINARY_ATTACHMENT_EXTENSIONS.has(lower.slice(dot));
}

function buildPathBackedFileContext(filePath: string): DraftFileContext {
  return {
    filePath,
    content: "[Workspace file attached by path. Its content is not inlined.]",
    language: "binary",
    instruction:
      "Read the attached workspace file from disk with an available file or shell tool.",
  };
}
