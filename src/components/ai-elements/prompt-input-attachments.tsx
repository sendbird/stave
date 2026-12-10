import { i18n, useTranslation } from "@/i18n";
import { useRef } from "react";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Tooltip as AuiTooltip } from "@/components/aui/components/Tooltip";
import { getLensLogLabel } from "@/lib/lens/lens-log-attachment";
import { FileText, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui";
import { isPastedTextAttachment, type Attachment, type PastedTextAttachment } from "@/types/chat";
import { formatFileSize } from "@/lib/fs/file-preview-limits";
import { WorkspaceInformationReferenceChip } from "@/components/workspace-information-reference-chip";
import { TaskContextDraftChip } from "@/components/task-context-draft-chip";
import {
  DocumentContextChip,
  openAttachedDocument,
} from "@/components/document-context-chip";
import type { DocumentContextAttachment } from "@/lib/documents/attached-document-context";
import type { TaskContextAttachment } from "@/lib/task-context/attached-task-context";
import { openAttachedTask } from "@/components/open-attached-task";
import { sx } from "../aui/utils/stylex";
import { promptInputStyles } from "./prompt-input.styles";
import {
  findComposerEditor,
  listFocusableControls,
  removeAndRestoreFocus,
} from "./focus-restore";
import type { PromptInputProps } from "./prompt-input.types";

/**
 * The draft's attachment row: reference chips (Information, tasks,
 * documents), attached files and pasted images, each removable.
 */
export function PromptInputAttachmentsRow(args: {
  currentAttachmentCount: number;
  workspaceInformationAttachments: readonly Extract<
    Attachment,
    { kind: "workspace-information" }
  >[];
  taskContextAttachments: readonly TaskContextAttachment[];
  documentContextAttachments: readonly DocumentContextAttachment[];
  attachedFilePaths: string[];
  standaloneImageAttachments: readonly Extract<Attachment, { kind: "image" }>[];
  attachments?: Attachment[];
  interactionsDisabled: boolean;
  minimal: boolean;
  onAttachmentsChange: PromptInputProps["onAttachmentsChange"];
  onAttachFilesChange: PromptInputProps["onAttachFilesChange"];
  onOpenAttachedFile: PromptInputProps["onOpenAttachedFile"];
  pastedTextBusy: boolean;
  onKeepPastedText?: (attachment: PastedTextAttachment) => void;
  setImagePreviewSrc: (preview: { dataUrl: string; label: string }) => void;
}) {
  useTranslation();
  const {
    currentAttachmentCount,
    workspaceInformationAttachments,
    taskContextAttachments,
    documentContextAttachments,
    attachedFilePaths,
    standaloneImageAttachments,
    attachments,
    interactionsDisabled,
    minimal,
    onAttachmentsChange,
    onAttachFilesChange,
    onOpenAttachedFile,
    setImagePreviewSrc,
    onKeepPastedText,
    pastedTextBusy,
  } = args;
  const rowRef = useRef<HTMLDivElement | null>(null);
  // A chip's remove button leaves with the chip. Focus moves to the next
  // chip's control (or the previous one's), and to the composer when the row
  // empties, so the keyboard keeps its place.
  const removeKeepingFocus = (remove: () => void) => {
    const row = rowRef.current;
    const active = document.activeElement;
    removeAndRestoreFocus({
      controls: row ? listFocusableControls(row) : [],
      removedControl:
        active instanceof HTMLElement && row?.contains(active) ? active : null,
      fallback: findComposerEditor(row),
      remove,
    });
  };
  const filePaths = new Set(attachedFilePaths);
  const imageIds = new Set(standaloneImageAttachments.map((image) => image.id));
  const pastedTextPaths = new Set((attachments ?? []).filter(isPastedTextAttachment).map((item) => item.filePath));
  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={i18n.t("composer:promptInput.ariaLabel15")}
      className={sx(promptInputStyles.attachmentsRow)}
    >
      <span className={sx(promptInputStyles.attachmentsCount)}>
        <Paperclip className={sx(promptInputStyles.icon3)} aria-hidden="true" />
        {currentAttachmentCount} {i18n.t("composer:promptInput.composerCard24")}</span>
      {workspaceInformationAttachments.map((attachment) => (
        <WorkspaceInformationReferenceChip
          key={attachment.id}
          reference={attachment.reference}
          disabled={interactionsDisabled}
          compact={minimal}
          onRemove={() =>
            removeKeepingFocus(() =>
              onAttachmentsChange?.({
                attachments: (attachments ?? []).filter(
                  (candidate) =>
                    !(
                      candidate.kind === "workspace-information" &&
                      candidate.id === attachment.id
                    ),
                ),
              })
            )
          }
        />
      ))}
      {taskContextAttachments.map((attachment) => (
        <TaskContextDraftChip
          key={attachment.id}
          attachment={attachment}
          disabled={interactionsDisabled}
          compact={minimal}
          onOpen={() =>
            void openAttachedTask({
              taskId: attachment.taskId,
              workspaceId: attachment.workspaceId,
            })
          }
          onScopeChange={(scope) =>
            onAttachmentsChange?.({
              attachments: (attachments ?? []).map((candidate) =>
                candidate.kind === "task-context" &&
                candidate.id === attachment.id
                  ? { ...candidate, scope }
                  : candidate,
              ),
            })
          }
          onRemove={() =>
            removeKeepingFocus(() =>
              onAttachmentsChange?.({
                attachments: (attachments ?? []).filter(
                  (candidate) =>
                    !(
                      candidate.kind === "task-context" &&
                      candidate.id === attachment.id
                    ),
                ),
              })
            )
          }
        />
      ))}
      {documentContextAttachments.map((attachment) => (
        <DocumentContextChip
          key={attachment.id}
          title={attachment.title}
          workspaceName={attachment.workspaceName}
          revision={attachment.revision}
          disabled={interactionsDisabled}
          compact={minimal}
          onOpen={() => openAttachedDocument(attachment)}
          onRemove={() =>
            removeKeepingFocus(() =>
              onAttachmentsChange?.({
                attachments: (attachments ?? []).filter(
                  (candidate) =>
                    !(
                      candidate.kind === "document-context" &&
                      candidate.id === attachment.id
                    ),
                ),
              })
            )
          }
        />
      ))}
      {attachedFilePaths.filter((filePath) => !pastedTextPaths.has(filePath)).map((filePath) => (
        <div
          key={filePath}
          className={sx(
            promptInputStyles.fileChip,
            minimal
              ? promptInputStyles.fileChipMinimal
              : promptInputStyles.fileChipDefault,
          )}
        >
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={interactionsDisabled || !onOpenAttachedFile}
            aria-label={i18n.t("composer:promptInput.ariaLabel16", { value1: filePath })}
            title={i18n.t("composer:promptInput.title6")}
            className={sx(promptInputStyles.fileOpenButton)}
            onClick={() => void onOpenAttachedFile?.({ filePath })}
          >
            <FileText
              className={sx(promptInputStyles.icon35Shrink)}
              aria-hidden="true"
            />
            <span className={sx(promptInputStyles.truncMedium)}>{filePath}</span>
          </Button>
          <AuiTooltip content={i18n.t("composer:promptInput.title7")}>
            <Button
              type="button"
              size="xs"
              iconOnly
              variant="ghost"
              disabled={interactionsDisabled}
              aria-label={i18n.t("composer:promptInput.ariaLabel17", { value1: filePath })}
              onClick={() =>
                removeKeepingFocus(() =>
                  onAttachFilesChange({
                    filePaths: attachedFilePaths.filter(
                      (p) => p !== filePath,
                    ),
                  }),
                )
              }
              xstyle={promptInputStyles.fileRemoveButton}
            >
              <X />
            </Button>
          </AuiTooltip>
        </div>
      ))}
      {(attachments ?? []).map((item) => {
        if (item.kind === "lens-log" || item.kind === "inline-render-comment") {
          const isHtmlComment = item.kind === "inline-render-comment";
          const label = isHtmlComment ? i18n.t("session:inlineRender.commentAttachment") : getLensLogLabel(item);
          const summary = isHtmlComment ? item.comment : item.summary;
          const removeLabel = isHtmlComment
            ? i18n.t("session:inlineRender.removeComment", { comment: summary })
            : i18n.t("lens:lensLogDetail.removeAttachment", { label, summary });
          return (
            <div key={item.id} data-testid={isHtmlComment ? "inline-render-comment-chip" : "lens-log-chip"} title={summary} className={sx(
              promptInputStyles.fileChip,
              minimal ? promptInputStyles.fileChipMinimal : promptInputStyles.fileChipDefault,
            )}>
              <span className={sx(promptInputStyles.truncMedium)}>{label} · {summary}</span>
              <Button
                type="button" size="xs" iconOnly variant="ghost"
                disabled={interactionsDisabled}
                aria-label={removeLabel}
                onClick={() => onAttachmentsChange?.({
                  attachments: (current) => current.filter((candidate) => candidate.kind !== item.kind || candidate.id !== item.id),
                })}
                xstyle={promptInputStyles.fileRemoveButton}
              >
                <X />
              </Button>
            </div>
          );
        }
        if (isPastedTextAttachment(item) && filePaths.has(item.filePath)) {
          const { preview, sizeBytes } = item.pastedText;
          return (
            <div
              key={item.filePath}
              data-pasted-text-chip=""
              className={sx(
                promptInputStyles.fileChip,
                minimal ? promptInputStyles.fileChipMinimal : promptInputStyles.fileChipDefault,
                promptInputStyles.pastedTextChip,
              )}
            >
              <div className={sx(promptInputStyles.pastedTextHeader)}>
                <FileText className={sx(promptInputStyles.icon35Shrink)} aria-hidden="true" />
                <span>{i18n.t("composer:pastedText.label", { size: formatFileSize(sizeBytes) })}</span>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={interactionsDisabled || pastedTextBusy || !onKeepPastedText}
                  onClick={() => onKeepPastedText?.(item)}
                >
                  {i18n.t("composer:pastedText.keepInline")}
                </Button>
                <AuiTooltip content={i18n.t("composer:pastedText.remove")}>
                  <Button
                    type="button"
                    size="xs"
                    iconOnly
                    variant="ghost"
                    disabled={interactionsDisabled || pastedTextBusy}
                    aria-label={i18n.t("composer:pastedText.remove")}
                    onClick={() => removeKeepingFocus(() => onAttachmentsChange?.({
                      attachments: (current) => current.filter((candidate) => !isPastedTextAttachment(candidate) || candidate.filePath !== item.filePath),
                    }))}
                    xstyle={promptInputStyles.fileRemoveButton}
                  >
                    <X />
                  </Button>
                </AuiTooltip>
              </div>
              <pre className={sx(promptInputStyles.pastedTextPreview)}>{preview}</pre>
            </div>
          );
        }
        if (item.kind !== "image" || !imageIds.has(item.id)) return null;
        const img = item;
        return (
          <div
            key={img.id}
            className={sx(
              promptInputStyles.imageChip,
              minimal
                ? promptInputStyles.imageChipMinimal
                : promptInputStyles.imageChipDefault,
            )}
          >
            <AuiButton layout="host"
              type="button"
              disabled={interactionsDisabled}
              aria-label={i18n.t("composer:promptInput.ariaLabel18", { value1: img.label })}
              title={i18n.t("composer:promptInput.title8")}
              xstyle={promptInputStyles.imagePreviewButton}
              onClick={() =>
                setImagePreviewSrc({
                  dataUrl: img.dataUrl,
                  label: img.label,
                })
              }
            >
              <img
                src={img.dataUrl}
                alt={img.label}
                className={sx(promptInputStyles.imagePreview)}
              />
            </AuiButton>
            <AuiTooltip content={i18n.t("composer:promptInput.title9")}>
              <Button
                type="button"
                size="xs"
                iconOnly
                variant="floating"
                disabled={interactionsDisabled}
                aria-label={i18n.t("composer:promptInput.ariaLabel19", { value1: img.label })}
                onClick={() =>
                  removeKeepingFocus(() =>
                    onAttachmentsChange?.({
                      attachments: (current) => current.filter(
                        (a) => !(a.kind === "image" && a.id === img.id),
                      ),
                    }),
                  )
                }
                xstyle={promptInputStyles.imageRemoveButton}
              >
                <X />
              </Button>
            </AuiTooltip>
          </div>
        );
      })}
    </div>
  );
}
