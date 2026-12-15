import { i18n } from "@/i18n";
import { toast } from "@/components/ui";
import { useAppStore } from "@/store/app.store";
import { selectTaskPromptDraft } from "@/store/prompt-draft-state";
import { EMPTY_PROMPT_DRAFT } from "./chat-input.utils";
import { mergeAttachedFilePaths, resolveComposerFileAttachments, warnSkippedAttachments } from "./chat-input.attachments";

// A picker or file read may finish after the original composer has unmounted.
// Read the destination again at completion without flushing another editor's text.
export function composerAttachmentTarget(workspaceId: string | null | undefined, targetId: string, workspaceCwd?: string | null) {
  const filePicker = window.api?.fs?.pickFiles;
  const workspaceRootPath = workspaceCwd?.trim() || undefined;
  const { updatePromptDraft } = useAppStore.getState();
  const transferScope = targetId !== "draft:session" && workspaceId
    ? JSON.stringify([workspaceId, targetId]) : undefined;
  function attachmentTarget() {
    const state = useAppStore.getState();
    if (!transferScope && workspaceId !== state.activeWorkspaceId) return;
    const session = workspaceId && state.activeWorkspaceId !== workspaceId
      ? state.workspaceRuntimeCacheById[workspaceId] : state;
    if (!session || (transferScope && (
      (state.taskWorkspaceIdById[targetId] ?? state.activeWorkspaceId) !== workspaceId ||
      !session.tasks.some(task => task.id === targetId && !task.archivedAt)
    ))) return;
    return selectTaskPromptDraft(state, targetId) ?? EMPTY_PROMPT_DRAFT;
  }
  const attachFilePaths = (filePaths: readonly string[]) => {
    const current = attachmentTarget();
    if (!current) return;
    const next = mergeAttachedFilePaths(current.attachedFilePaths, filePaths);
    if (next.length !== current.attachedFilePaths.length) {
      updatePromptDraft({ taskId: targetId, patch: { attachedFilePaths: next } });
    }
  };
  const handleOpenFileSelector =
    workspaceRootPath && filePicker
      ? async () => {
          const result = await filePicker({ rootPath: workspaceRootPath });
          if (!result.ok) {
            return;
          }
          attachFilePaths(result.filePaths);
          warnSkippedAttachments(result.failures);
        }
      : undefined;
  const handlePasteFiles = workspaceRootPath
    ? async (input: { files: File[] }) => {
        const { filePaths, failures } = await resolveComposerFileAttachments({
          files: input.files,
          rootPath: workspaceRootPath,
          importAttachments: window.api?.fs?.importAttachments,
          getPathForFile: window.api?.fs?.getPathForFile,
        });
        if (filePaths.length === 0 && failures.length === 0) {
          toast.warning(i18n.t("session:chatInputComposer.copy"), { description: i18n.t("session:chatInputComposer.description8") });
          return;
        }

        attachFilePaths(filePaths);
        warnSkippedAttachments(failures);
      }
    : undefined;

  return { transferScope, handleOpenFileSelector, handlePasteFiles, workspaceRootPath, attachmentTarget };
}
