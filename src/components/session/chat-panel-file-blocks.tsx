import { WorkspaceFileIcon } from "@/components/layout/explorer-entry-icon";
import { WORKSPACE_SCRATCH_DIRECTORY } from "@/lib/workspace-scratch";
import { i18n, useTranslation } from "@/i18n";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { DiffViewer } from "@/components/aui/components/DiffViewer";
import { FileChangeSummary } from "@/components/aui/components/FileChangeSummary";
import { useContext, useMemo, useState } from "react";
import { downloadSnapshot } from "@/components/ai-elements/download-snapshot";
import { ChevronDown, ChevronRight, Download, GitCompareArrows } from "lucide-react";
import { GalleryMessage, MediaGroup, useLaunchMedia, type GalleryItem } from "@/components/ai-elements/conversation-media";
import { attachedImage } from "./message/task-media";
import { Badge, Button, Card } from "@/components/ui";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ai-elements";
import {
  type FileChangeSummaryRow,
  isPendingDiffStatus,
  parseFileChangeToolInput,
  summarizeDiffLineChanges,
} from "@/components/session/chat-panel.utils";
import { openTaskReview } from "@/components/panes/task-surface-entry";
import { chatDiffTabId } from "@/lib/editor/snapshot-diff-tabs";
import {
  formatWorkspaceFilePathForDisplay,
  isLiteralWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "@/lib/workspace-file-path";
import { toBaseName } from "@/lib/message-file-links";
import { sx } from "@/components/aui/utils/stylex";
import { chatPanelFileBlocksStyles as styles } from "./chat-panel-file-blocks.styles";
import {
  AttachmentDeliveryBadge,
  useAttachmentDelivery,
  useExcludedAttachments,
} from "./attachment-delivery-badge";
import { useDiffLineHighlighter } from "./message/diff-highlighter";
import {
  DIFF_CONTEXT_LINES,
  useDiffViewerMode,
} from "./message/diff-viewer-options";
import {
  toDiffRunState,
  toFileChangeRunState,
} from "./message/turn-event-state";
import { languageFromFilePath } from "@/lib/syntax-highlight";
import { useAppStore } from "@/store/app.store";
import type {
  CodeDiffPart,
  FileContextPart,
  ImageContextPart,
} from "@/types/chat";

function resolveChatBlockFilePath(args: {
  filePath: string;
  workspacePath?: string;
}) {
  const openFilePath = resolveWorkspaceRelativeFilePath(args) ?? args.filePath;
  return {
    openFilePath,
    displayFilePath: formatWorkspaceFilePathForDisplay(args),
  };
}

function getFileChangeStatusPriority(
  status: FileChangeSummaryRow["status"] | undefined,
) {
  switch (status) {
    case undefined:
      return 0;
    case "failed":
      return 3;
    case "skipped":
      return 2;
    case "applied":
      return 1;
  }
}

export function OpenedFileDiff(args: {
  after: string;
  before: string;
  displayFilePath: string;
  filePath: string;
}) {
  useTranslation();
  const language = languageFromFilePath(args.filePath);
  const highlighter = useDiffLineHighlighter(language);
  const layout = useDiffViewerMode();
  return (
    <DiffViewer
      ref={layout.ref}
      after={args.after}
      aria-label={i18n.t("session:chatPanelFileBlocks.ariaLabel", { value1: args.displayFilePath })}
      before={args.before}
      // Long unchanged runs collapse, as in Review, so a one-line edit in a
      // large file does not unroll the whole file into the conversation.
      context={DIFF_CONTEXT_LINES}
      granularity="word"
      highlighter={highlighter}
      language={language}
      mode={layout.mode}
      xstyle={styles.inlineDiff}
    />
  );
}

/** A side of a diff: a category drawn in the diff tokens, not a tone. */
type DiffHue = "added" | "removed";

function ChangeCount(args: { value: number; hue: DiffHue }) {
  useTranslation();
  return (
    <span
      className={sx(
        styles.changeCountBase,
        args.hue === "added"
          ? styles.changeCountAdded
          : styles.changeCountRemoved,
      )}
    >
      {args.hue === "added" ? "+" : "-"}
      {args.value}
    </span>
  );
}

/** The turn a message belongs to, read once: a message never changes turn. */
function readMessageTurnId(taskId: string, messageId: string): string | null {
  const messages = useAppStore.getState().messagesByTask[taskId] ?? [];
  return messages.find((message) => message.id === messageId)?.turnId ?? null;
}

export function ChangedFilesBlock(args: {
  parts: CodeDiffPart[];
  taskId: string;
  messageId: string;
  startIndex?: number;
  /**
   * Saved changes shown outside their message (a run's results): the diff and
   * Open in Editor stay, Accept and Reject do not, because the parts are not
   * the message's own and their indexes would resolve the wrong change.
   */
  readOnly?: boolean;
  /**
   * The turn's changed-files card in the conversation: it also offers Review
   * on that turn once the turn has finished.
   */
  offerTurnReview?: boolean;
}) {
  useTranslation();
  const {
    parts,
    taskId,
    messageId,
    startIndex = 0,
    readOnly = false,
    offerTurnReview = false,
  } = args;
  const turnId = useMemo(
    () => (offerTurnReview && !readOnly ? readMessageTurnId(taskId, messageId) : null),
    [offerTurnReview, readOnly, taskId, messageId],
  );
  const liveTurnId = useAppStore((state) => state.activeTurnIdsByTask[taskId] ?? null);
  // Review's turn scope reads a finished turn; while this one runs, its edits are still arriving.
  const reviewTurnId = turnId && turnId !== liveTurnId ? turnId : null;
  const resolveDiff = useAppStore((state) => state.resolveDiff);
  const openDiffInEditor = useAppStore((state) => state.openDiffInEditor);
  const workspaceCwd = useAppStore(
    (state) =>
      state.workspacePathById[state.activeWorkspaceId] ??
      state.repositoryPath ??
      undefined,
  );
  const [openRows, setOpenRows] = useState<number[]>([]);

  const rows = useMemo(
    () =>
      parts.map((part) => ({
        part,
        ...resolveChatBlockFilePath({
          filePath: part.filePath,
          workspacePath: workspaceCwd,
        }),
        summary: summarizeDiffLineChanges({
          oldContent: part.oldContent,
          newContent: part.newContent,
        }),
      })),
    [parts, workspaceCwd],
  );
  const totalAdded = useMemo(
    () => rows.reduce((sum, row) => sum + row.summary.added, 0),
    [rows],
  );
  const totalRemoved = useMemo(
    () => rows.reduce((sum, row) => sum + row.summary.removed, 0),
    [rows],
  );
  const pendingCount = useMemo(
    () =>
      readOnly
        ? 0
        : parts.filter((part) => isPendingDiffStatus(part.status)).length,
    [parts, readOnly],
  );

  function toggleRow(index: number) {
    setOpenRows((current) =>
      current.includes(index)
        ? current.filter((value) => value !== index)
        : [...current, index],
    );
  }

  function openDiff(args: { part: CodeDiffPart; index: number }) {
    const normalizedFilePath =
      resolveWorkspaceRelativeFilePath({
        filePath: args.part.filePath,
        workspacePath: workspaceCwd,
      }) ?? args.part.filePath;
    void openDiffInEditor({
      editorTabId: chatDiffTabId({
        messageId,
        filePath: normalizedFilePath,
        index: startIndex + args.index,
      }),
      filePath: normalizedFilePath,
      oldContent: args.part.oldContent,
      newContent: args.part.newContent,
    });
  }

  return (
    <Card xstyle={styles.card}>
      <div className={sx(styles.cardHeader)}>
        <div className={sx(styles.cardHeaderInfo)}>
          <span className={sx(styles.headerTitleSmall)}>
            {i18n.t("session:chatPanelFileBlocks.filesEdited", { count: parts.length })}</span>
          <ChangeCount value={totalAdded} hue="added" />
          <ChangeCount value={totalRemoved} hue="removed" />
          {/* "Pending" is a not-yet state, not a fault, and `failed` two
              hundred lines down is already `destructive` — painting both red
              collapsed two counts that mean different things onto one pair.
              A queue length is a tally, so it reads neutral. */}
          {pendingCount > 0 ? (
            <Badge variant="secondary">{i18n.t("session:chatPanelFileBlocks.pendingCount", { count: pendingCount })}</Badge>
          ) : null}
        </div>
        <div className={sx(styles.headerActions)}>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              rows.forEach((row, index) => {
                openDiff({ part: row.part, index });
              });
            }}
          >
            {i18n.t("session:chatPanelFileBlocks.changedFilesBlock5")}</Button>
          {reviewTurnId ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-label={i18n.t("session:chatPanelFileBlocks.reviewTurnLabel")}
              title={i18n.t("session:chatPanelFileBlocks.reviewTurnLabel")}
              data-testid="changed-files-review-turn"
              onClick={() => openTaskReview(taskId, { kind: "turn", taskId, turnId: reviewTurnId })}
            >
              <GitCompareArrows aria-hidden />
              {i18n.t("session:chatPanelFileBlocks.reviewTurn")}
            </Button>
          ) : null}
        </div>
      </div>
      <div className={sx(styles.divideList)}>
        {rows.map((row, index) => {
          const isOpen = openRows.includes(index);
          const isPendingDiff =
            !readOnly && isPendingDiffStatus(row.part.status);
          const reviewMarkHelp = isPendingDiff
            ? i18n.t("session:chatPanelFileBlocks.reviewMarkHelp", {
                restoreAction: i18n.t("session:turnFiles.restoreShort"),
              })
            : undefined;
          return (
            <div
              key={`${row.openFilePath}-${index}`}
              className={sx(
                styles.rowWrapper,
                index === 0 && styles.rowWrapperFirst,
              )}
            >
              <AuiButton
                layout="host"
                type="button"
                xstyle={styles.rowButton}
                onClick={() => toggleRow(index)}
              >
                {/*
                 * AUI `FileChangeSummary` is the header `DiffViewer` does not
                 * draw: path in the machine register truncating at the
                 * directory, `+N` / `−M` in semantic ink, and the shared
                 * one-word state. It replaces the local path span, the two
                 * count chips and the pending dot — four host constructions
                 * that each restated part of the same row.
                 */}
                <FileChangeSummary
                  added={row.summary.added}
                  path={row.displayFilePath}
                  removed={row.summary.removed}
                  state={toDiffRunState(row.part.status)}
                />
                {isOpen ? (
                  <ChevronDown className={sx(styles.chevron)} />
                ) : (
                  <ChevronRight className={sx(styles.chevron)} />
                )}
              </AuiButton>
              {isOpen ? (
                <div className={sx(styles.expandedBody)}>
                  <div className={sx(styles.diffScroll)}>
                    <OpenedFileDiff
                      after={row.part.newContent}
                      before={row.part.oldContent}
                      displayFilePath={row.displayFilePath}
                      filePath={row.openFilePath}
                    />
                  </div>
                  <div className={sx(styles.actionBar)}>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openDiff({ part: row.part, index })}
                    >
                      {i18n.t("session:chatPanelFileBlocks.copy")}</Button>
                    {isPendingDiff ? (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            resolveDiff({
                              taskId,
                              messageId,
                              accepted: true,
                              partIndex: startIndex + index,
                            })
                          }
                          title={reviewMarkHelp}
                        >
                          {i18n.t("session:chatPanelFileBlocks.markAccepted")}</Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            resolveDiff({
                              taskId,
                              messageId,
                              accepted: false,
                              partIndex: startIndex + index,
                            })
                          }
                          title={reviewMarkHelp}
                        >
                          {i18n.t("session:chatPanelFileBlocks.markRejected")}</Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** A file row; `status` is absent when only the path was recorded. */
type FileListRow = Pick<FileChangeSummaryRow, "filePath"> &
  Partial<Pick<FileChangeSummaryRow, "status">>;

export function FileChangeSummaryBlock(args: {
  rows: readonly FileListRow[];
  /** Replaces the "N files changed" header. */
  title?: string;
}) {
  useTranslation();
  const { rows } = args;
  const openFileFromTree = useAppStore((state) => state.openFileFromTree);
  const workspaceCwd = useAppStore(
    (state) =>
      state.workspacePathById[state.activeWorkspaceId] ??
      state.repositoryPath ??
      undefined,
  );

  const normalizedRows = useMemo(() => {
    const dedupedRows = new Map<
      string,
      {
        row: FileListRow;
        displayFilePath: string;
        openFilePath: string;
      }
    >();

    for (const row of rows) {
      const resolved = resolveChatBlockFilePath({
        filePath: row.filePath,
        workspacePath: workspaceCwd,
      });
      const key = resolved.openFilePath.trim();
      const existing = dedupedRows.get(key);
      if (
        !existing ||
        getFileChangeStatusPriority(row.status) >
          getFileChangeStatusPriority(existing.row.status)
      ) {
        dedupedRows.set(key, {
          row,
          displayFilePath: resolved.displayFilePath,
          openFilePath: resolved.openFilePath,
        });
      }
    }

    return Array.from(dedupedRows.values());
  }, [rows, workspaceCwd]);

  const appliedCount = useMemo(
    () => normalizedRows.filter(({ row }) => row.status === "applied").length,
    [normalizedRows],
  );
  const skippedCount = useMemo(
    () => normalizedRows.filter(({ row }) => row.status === "skipped").length,
    [normalizedRows],
  );
  const failedCount = useMemo(
    () => normalizedRows.filter(({ row }) => row.status === "failed").length,
    [normalizedRows],
  );

  return (
    <Card xstyle={styles.card}>
      <div className={sx(styles.cardHeader)}>
        <div className={sx(styles.cardHeaderInfo)}>
          <span className={sx(styles.headerTitleBody)}>
            {args.title ??
              i18n.t("session:chatPanelFileBlocks.fileChangeSummaryBlock", { value1: normalizedRows.length, count: normalizedRows.length })}
          </span>
          {appliedCount > 0 ? (
            <Badge variant="success">{i18n.t("session:chatPanelFileBlocks.appliedCount", { count: appliedCount })}</Badge>
          ) : null}
          {skippedCount > 0 ? (
            <Badge variant="warning">{i18n.t("session:chatPanelFileBlocks.skippedCount", { count: skippedCount })}</Badge>
          ) : null}
          {failedCount > 0 ? (
            <Badge variant="destructive">{i18n.t("session:chatPanelFileBlocks.failedCount", { count: failedCount })}</Badge>
          ) : null}
        </div>
      </div>
      <div className={sx(styles.divideList)}>
        {normalizedRows.map(({ row, displayFilePath, openFilePath }, index) => (
          <div
            key={`${openFilePath}-${index}`}
            className={sx(
              styles.staticFileRow,
              index === 0 && styles.staticFileRowFirst,
            )}
          >
            <FileChangeSummary
              path={displayFilePath}
              state={row.status ? toFileChangeRunState(row.status) : undefined}
            />
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className={sx(styles.shrink0)}
              onClick={() => void openFileFromTree({ filePath: openFilePath })}
            >
              {i18n.t("session:chatPanelFileBlocks.copy4")}</Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function FileChangeToolBlock(args: { input: string }) {
  useTranslation();
  const rows = useMemo(
    () => parseFileChangeToolInput(args.input),
    [args.input],
  );
  if (rows.length === 0) {
    return null;
  }
  return <FileChangeSummaryBlock rows={rows} />;
}

function DownloadFileCopy({ part, filename }: { part: FileContextPart; filename: string }) {
  const { t } = useTranslation("ui");
  const record = useAttachmentDelivery(part.filePath);
  if (part.language === "image" || !part.content || (record && record.delivery !== "content")) return null;
  return <Button type="button" size="sm" variant="ghost" onClick={() => downloadSnapshot(filename, { text: part.content })}>
    <Download aria-hidden />{t("imageLightbox.downloadFile")}
  </Button>;
}

function ReferencedFileDelivery(args: { filePath: string }) {
  const record = useAttachmentDelivery(args.filePath);
  return record ? <AttachmentDeliveryBadge record={record} /> : null;
}

/**
 * `showExcluded` adds the files a send left out. Only the block that draws a
 * whole message's files passes it, so a per-part render does not repeat them.
 */
export function ReferencedFilesBlock(args: {
  parts: FileContextPart[];
  showExcluded?: boolean;
}) {
  useTranslation();
  const { parts } = args;
  const excludedRecords = useExcludedAttachments();
  const excluded = args.showExcluded ? excludedRecords : [];
  const openFileFromTree = useAppStore((state) => state.openFileFromTree);
  const workspaceCwd = useAppStore(
    (state) =>
      state.workspacePathById[state.activeWorkspaceId] ??
      state.repositoryPath ??
      undefined,
  );
  const [openRows, setOpenRows] = useState<number[]>([]);
  const resolvedParts = useMemo(
    () =>
      parts.map((part) => {
        // An imported Scratch path is literal, not a link with fragments or line numbers.
        const path = part.filePath;
        const scratch = path.startsWith(WORKSPACE_SCRATCH_DIRECTORY + "/") && isLiteralWorkspaceFilePath(path);
        const paths = scratch
          ? { displayFilePath: path, openFilePath: path }
          : resolveChatBlockFilePath({ filePath: path, workspacePath: workspaceCwd });
        return { part, scratch, ...paths };
      }),
    [parts, workspaceCwd],
  );

  function toggleRow(index: number) {
    setOpenRows((current) =>
      current.includes(index)
        ? current.filter((value) => value !== index)
        : [...current, index],
    );
  }

  return (
    <Card xstyle={styles.card}>
      <div className={sx(styles.cardHeader)}>
        <div className={sx(styles.cardHeaderInfo)}>
          <span className={sx(styles.headerTitleSmall)}>
            {i18n.t("session:chatPanelFileBlocks.referencedFiles", { count: parts.length + excluded.length })}
          </span>
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className={sx(styles.shrink0)}
          onClick={() => {
            const firstPath = resolvedParts[0]?.openFilePath;
            if (!firstPath) {
              return;
            }
            void openFileFromTree({ filePath: firstPath, literalPath: resolvedParts[0]?.scratch });
          }}
          disabled={parts.length === 0}
        >
          {i18n.t("session:chatPanelFileBlocks.referencedFilesBlock3")}</Button>
      </div>
      <div className={sx(styles.divideList)}>
        {resolvedParts.map(({ part, scratch, displayFilePath, openFilePath }, index) => {
          const isOpen = openRows.includes(index);
          const slash = displayFilePath.lastIndexOf("/");
          const filename = displayFilePath.slice(slash + 1);
          return (
            <div
              key={`${openFilePath}-${index}`}
              className={sx(
                styles.rowWrapper,
                index === 0 && styles.rowWrapperFirst,
              )}
            >
              <AuiButton
                layout="host"
                type="button"
                xstyle={styles.rowButton}
                title={displayFilePath}
                aria-expanded={isOpen}
                onClick={() => toggleRow(index)}
              >
                {scratch ? (
                  <>
                    <WorkspaceFileIcon fileName={filename} />
                    <span className={sx(styles.scratchFile)}>
                      <span>{filename}</span>
                      <span className={sx(styles.scratchFolder)}>{displayFilePath.slice(0, slash)}</span>
                    </span>
                  </>
                ) : <span className={sx(styles.filePath)}>{displayFilePath}</span>}
                <ReferencedFileDelivery filePath={part.filePath} />
                {!scratch && <Badge variant="outline" className={sx(styles.shrink0)}>
                  {part.language || toBaseName(openFilePath)}
                </Badge>}
                {isOpen ? (
                  <ChevronDown className={sx(styles.chevron)} />
                ) : (
                  <ChevronRight className={sx(styles.chevron)} />
                )}
              </AuiButton>
              {isOpen ? (
                <div className={sx(styles.expandedBody)}>
                  <CodeBlock
                    code={part.content}
                    language={part.language}
                    className={sx(styles.codeBlock)}
                  >
                    <CodeBlockHeader className={sx(styles.codeBlockHeader)}>
                      <CodeBlockTitle>
                        {part.language || toBaseName(part.filePath)}
                      </CodeBlockTitle>
                      <CodeBlockActions>
                        <CodeBlockCopyButton />
                      </CodeBlockActions>
                    </CodeBlockHeader>
                  </CodeBlock>
                  {part.instruction ? (
                    <div className={sx(styles.instruction)}>
                      {part.instruction}
                    </div>
                  ) : null}
                  <div className={sx(styles.actionBar)}>
                    <DownloadFileCopy part={part} filename={filename} />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void openFileFromTree({ filePath: openFilePath, literalPath: scratch })
                      }
                    >
                      {i18n.t("session:chatPanelFileBlocks.copy5")}</Button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
        {excluded.map((record, index) => (
          <div
            key={`excluded-${record.filePath}`}
            data-testid="excluded-attachment-row"
            className={sx(
              styles.rowWrapper,
              parts.length === 0 && index === 0 && styles.rowWrapperFirst,
              styles.deliveryRow,
            )}
          >
            <span className={sx(styles.filePath)}>
              {formatWorkspaceFilePathForDisplay({
                filePath: record.filePath,
                workspacePath: workspaceCwd,
              })}
            </span>
            <AttachmentDeliveryBadge record={record} focusable />
          </div>
        ))}
      </div>
    </Card>
  );
}

export function ImageAttachmentBlock(args: { parts: ImageContextPart[] }) {
  const messageId = useContext(GalleryMessage);
  const collect = () => args.parts.map(part => attachedImage(messageId, part));
  return <MediaGroup collect={collect}><AttachedImages parts={args.parts} collect={collect} /></MediaGroup>;
}

function AttachedImages(args: { parts: ImageContextPart[]; collect: () => GalleryItem[] }) {
  useTranslation();
  const launch = useLaunchMedia();
  const messageId = useContext(GalleryMessage);
  return (
    <div className={sx(styles.imageGrid)}>
      {args.parts.map((part, index) => (
        <div key={index} className={sx(styles.imageCard)}>
          <AuiButton
            layout="host"
            nativeButton={false}
            render={<img src={part.dataUrl} alt={part.label} />}
            xstyle={styles.image}
            title={i18n.t("session:chatPanelFileBlocks.title")}
            aria-label={i18n.t("session:chatPanelFileBlocks.openImage", {
              label: part.label,
            })}
            onClick={() =>
              launch?.(attachedImage(messageId, part), args.collect)
            }
          />
          <p className={sx(styles.imageLabel)}>{part.label}</p>
        </div>
      ))}
    </div>
  );
}
