import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Bot, ListCollapse, ListTree, NotebookPen, Paperclip, SquareArrowOutUpRight } from "lucide-react";
import { useTranslation } from "@/i18n";
import { formatAgeCompact, formatNumber } from "@/i18n/format";
import { Badge } from "@/components/aui/components/Badge";
import { Banner } from "@/components/aui/components/Banner";
import { Button } from "@/components/aui/components/Button";
import { EmptyState } from "@/components/aui/components/EmptyState";
import { iconTileGlyphSizes } from "@/components/aui/components/IconTile";
import { Skeleton } from "@/components/aui/components/Skeleton";
import { sx } from "@/components/aui/utils/stylex";
import { AsyncBoundary, panelLoadState } from "@/components/system/AsyncBoundary";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { formatFileSize } from "@/lib/fs/file-preview-limits";
import {
  scratchArtifactKind,
  WORKSPACE_SCRATCH_DIRECTORY,
  WORKSPACE_SCRATCH_RETENTION_DAYS,
  type WorkspaceScratchFile,
  type WorkspaceScratchListing,
} from "@/lib/workspace-scratch";
import {
  groupScratchFiles,
  isScratchFileFresh,
  SCRATCH_FRESH_MS,
  scratchItemName,
} from "@/lib/workspace-scratch-view";
import { useAppStore } from "@/store/app.store";
import {
  selectScratchNewestMtime,
  useWorkspaceScratchStore,
} from "@/store/workspace-scratch-store";
import { useWorkspaceScratchLive } from "./useWorkspaceScratchLive";
import { attachScratchFileToComposer } from "./workspace-scratch-attach";
import { ScratchFileIcon, ScratchFilePreview } from "./WorkspaceScratchPreview";
import { scratchPanelStyles as styles } from "./workspace-scratch-panel.styles";

/** Re-renders on an interval while `enabled`, so ages and the "new" marker stay current. */
function useNow(enabled: boolean, intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const intervalId = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(intervalId);
  }, [enabled, intervalMs]);
  return now;
}

/**
 * What the panel lists: the agent's results (any of the three kinds), one
 * kind, or every file. Five labels do not fit a 320px rail as segments, so
 * the filter is a compact AUI Select beside the count.
 */
const SCRATCH_FILTERS = ["results", "html", "image", "markdown", "all"] as const;
type ScratchFilter = (typeof SCRATCH_FILTERS)[number];

/** One file row; right-click (or the context-menu key) offers its actions. */
function ScratchFileRow(props: {
  file: WorkspaceScratchFile;
  selected: boolean;
  nested: boolean;
  now: number;
  onSelect: () => void;
  onOpenInEditor: () => void;
  onAttach: () => void;
}) {
  const { t } = useTranslation(["workspace"]);
  const { file, now } = props;
  return (
    <li>
      <ContextMenu>
        <ContextMenuTrigger render={<div className={sx(styles.rowShell)} />}>
          <Button
            layout="host"
            type="button"
            xstyle={[styles.row, props.nested && styles.rowNested, props.selected && styles.rowSelected]}
            aria-current={props.selected ? "true" : undefined}
            title={file.path}
            onClick={props.onSelect}
            onDoubleClick={props.onOpenInEditor}
          >
            <ScratchFileIcon path={file.path} />
            <span className={sx(styles.rowName)}>{scratchItemName(file.path)}</span>
            {isScratchFileFresh(file, now) ? (
              <Badge size="sm" tone="accent" variant="soft">
                {t("workspaceScratchPanel.new")}
              </Badge>
            ) : null}
            <span className={sx(styles.rowMeta)}>{formatAgeCompact(Math.min(file.mtimeMs, now), now)}</span>
          </Button>
        </ContextMenuTrigger>
        <ContextMenuContent className={sx(styles.contextMenu)}>
          <ContextMenuItem onSelect={props.onAttach}>
            <Paperclip aria-hidden className={sx(styles.rowIcon)} />
            {t("workspaceScratchPanel.attachToMessage")}
          </ContextMenuItem>
          <ContextMenuItem onSelect={props.onOpenInEditor}>
            <SquareArrowOutUpRight aria-hidden className={sx(styles.rowIcon)} />
            {t("workspaceScratchPanel.openInEditor")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}

/**
 * The right-rail Scratch panel: what the agent saved to the workspace's
 * `.stave/scratch/` folder, newest first, with sub-agents' files grouped by
 * agent and a live preview of one file. While it is open, main watches the
 * folder and the panel lists it again on each change (a timer stands in when
 * the folder cannot be watched).
 */
export function WorkspaceScratchPanel(props: { visible: boolean }) {
  const { t } = useTranslation(["workspace", "common"]);
  const [workspaceId, rootPath, isMainCheckout, openFileFromTree] = useAppStore(
    useShallow((state) => {
      const workspacePath = state.workspacePathById[state.activeWorkspaceId];
      return [
        state.activeWorkspaceId,
        workspacePath ?? state.repositoryPath ?? undefined,
        // The project's main checkout is never archived, so retention covers it.
        state.workspaceDefaultById[state.activeWorkspaceId] === true ||
          !workspacePath ||
          workspacePath === state.repositoryPath,
        state.openFileFromTree,
      ] as const;
    }),
  );
  const listing = useWorkspaceScratchStore((state) => state.listingByWorkspace[workspaceId]);
  const newestMtime = useWorkspaceScratchStore((state) => selectScratchNewestMtime(state, workspaceId));
  const { error, mode, retry } = useWorkspaceScratchLive({ workspaceId, rootPath, enabled: props.visible });
  const now = useNow(props.visible, SCRATCH_FRESH_MS / 3);
  const [selection, setSelection] = useState<{ workspaceId: string; path: string } | null>(null);

  // Open in a visible window means seen: the rail dot clears.
  useEffect(() => {
    if (!props.visible || newestMtime <= 0) return;
    const markSeen = () => {
      if (document.visibilityState === "visible") {
        useWorkspaceScratchStore.getState().markSeen(workspaceId, newestMtime);
      }
    };
    markSeen();
    document.addEventListener("visibilitychange", markSeen);
    return () => document.removeEventListener("visibilitychange", markSeen);
  }, [props.visible, workspaceId, newestMtime]);

  const [filter, setFilter] = useState<ScratchFilter>("results");
  const files = useMemo(() => {
    if (!listing) return [];
    if (filter === "all") return listing.files;
    return [...listing.files, ...(listing.olderArtifacts ?? [])].filter((file) => {
      const kind = scratchArtifactKind(file.path);
      return kind && (filter === "results" || filter === kind);
    });
  }, [listing, filter]);
  const shownCount = filter === "all" ? listing?.fileCount ?? 0 : files.length;
  const shownBytes = filter === "all" ? listing?.totalBytes ?? 0 : files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const items = useMemo(() => groupScratchFiles(files), [files]);
  // A removed selection must never silently retarget an attachment.
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const picked = selection?.workspaceId === workspaceId
    ? files.find((file) => file.path === selection.path)
    : undefined;
  const missing = selection?.workspaceId === workspaceId && !picked;
  const selected = missing ? undefined : picked ?? files[0];
  // The first visible preview is a selection too. A new file may reorder
  // the list, but must never replace what someone is reading or about to save.
  const initialPath = selected?.path;
  useEffect(() => {
    if (props.visible && initialPath && selection?.workspaceId !== workspaceId) {
      setSelection({ workspaceId, path: initialPath });
    }
  }, [props.visible, workspaceId, initialPath, selection]);
  // A directory named for a run is explicit provenance. Do not pair files by time or by agent alone.
  const runFolder = selected?.path.match(/^([.]stave\/scratch\/runs\/[^/]+\/)/)?.[1];
  const relatedLogs = runFolder && selected && scratchArtifactKind(selected.path) === "image"
    ? listing?.files.filter(file => file.path.startsWith(runFolder) && /[.]log$/i.test(file.path)) : undefined;
  const expanded = Boolean(selected && expandedPath === selected.path);
  const retention = isMainCheckout
    ? t("workspaceScratchPanel.retentionMainCheckout", { count: WORKSPACE_SCRATCH_RETENTION_DAYS })
    : t("workspaceScratchPanel.retentionWorktree");

  const openInEditor = (filePath: string) => {
    void openFileFromTree({ filePath, literalPath: true });
  };
  const attach = (filePath: string) => {
    if (rootPath) void attachScratchFileToComposer({ rootPath, filePath });
  };

  if (!rootPath) return null;

  // A folder that has never been read is pending; one that cannot be read is
  // an error, never "no files yet". After a good read the list stays on
  // screen under a notice while the panel keeps retrying on its own. The
  // boundary's own notice would span the rail edge to edge, so the panel
  // draws it on its inset and hands the boundary the plain ready state.
  const state = panelLoadState<WorkspaceScratchListing | undefined>({
    data: listing,
    loaded: Boolean(listing),
    loading: !listing && !error,
    error,
  });
  const refreshError = state.status === "ready" && state.stale ? state.refreshError : null;
  const boundaryState: typeof state = state.status === "ready" ? { status: "ready", data: state.data } : state;

  const renderRow = (file: WorkspaceScratchFile, nested: boolean) => (
    <ScratchFileRow
      key={file.path}
      file={file}
      nested={nested}
      now={now}
      selected={file.path === selected?.path}
      onSelect={() => setSelection({ workspaceId, path: file.path })}
      onOpenInEditor={() => openInEditor(file.path)}
      onAttach={() => attach(file.path)}
    />
  );

  const boundary = (
    <AsyncBoundary
      state={boundaryState}
      onRetry={retry}
      isEmpty={(data) => !data || data.fileCount === 0}
      pending={<Skeleton.Surface label={t("workspaceScratchPanel.loading")} size="sm" />}
      emptyState={
        <div className={sx(styles.empty)} data-testid="workspace-scratch-empty">
          <EmptyState.Root variant="plain">
            <EmptyState.Media>
              <NotebookPen size={iconTileGlyphSizes.xl} />
            </EmptyState.Media>
            <EmptyState.Header>
              <EmptyState.Title>{t("workspaceScratchPanel.emptyTitle")}</EmptyState.Title>
              <EmptyState.Description>
                {t("workspaceScratchPanel.emptyDescription", { folder: WORKSPACE_SCRATCH_DIRECTORY })} {retention}
              </EmptyState.Description>
            </EmptyState.Header>
          </EmptyState.Root>
        </div>
      }
    >
      {(data) => (
        <>
          <div className={sx(styles.toolbar)}>
            <Select value={filter} onValueChange={(value) => { setSelection(null); setExpandedPath(null); setFilter(value as ScratchFilter); }}>
              <SelectTrigger
                size="sm"
                aria-label={t("workspaceScratchPanel.filter")}
                className={sx(styles.filterTrigger)}
                data-testid="workspace-scratch-filter"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SCRATCH_FILTERS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`workspaceScratchPanel.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className={sx(styles.summaryText)}>
              {t("workspaceScratchPanel.summary", {
                count: shownCount,
                formattedCount: formatNumber(shownCount),
                size: formatFileSize(shownBytes),
              })}
              {filter === "all" && data?.truncated
                ? ` · ${t("workspaceScratchPanel.showingNewest", { count: files.length, formattedCount: formatNumber(files.length) })}`
                : null}
            </span>
            {selected && <Button variant="quiet" size="xs" iconOnly
              aria-label={t(expanded ? "workspaceScratchPanel.showList" : "workspaceScratchPanel.hideList")}
              aria-expanded={!expanded}
              onClick={() => {
                setSelection({ workspaceId, path: selected.path });
                setExpandedPath(expanded ? null : selected.path);
              }}>
              {expanded ? <ListTree /> : <ListCollapse />}
            </Button>}
          </div>
          {missing && <p role="status" className={sx(styles.previewNote)}>{t("workspaceScratchPanel.missing")}</p>}
          {files.length === 0 ? (
            <div className={sx(styles.noMatches)} data-testid="workspace-scratch-no-matches">
              <EmptyState.Root variant="plain">
                <EmptyState.Header>
                  <EmptyState.Title>{t("workspaceScratchPanel.noMatches")}</EmptyState.Title>
                </EmptyState.Header>
              </EmptyState.Root>
            </div>
          ) : (
            <>
              <div hidden={expanded} className={sx(styles.listScroller)}>
                <ul className={sx(styles.list)} aria-label={t("workspaceScratchPanel.filesLabel")}>
                  {items.map((item) =>
                    item.kind === "file" ? (
                      renderRow(item.file, false)
                    ) : (
                      <li key={`agent:${item.agentId}`} className={sx(styles.group)}>
                        <div className={sx(styles.groupHeader)} title={item.agentId}>
                          <Bot aria-hidden className={sx(styles.rowIcon)} />
                          <span className={sx(styles.groupName)}>
                            {t("workspaceScratchPanel.agentGroup", { id: item.agentId })}
                          </span>
                          <span className={sx(styles.rowMeta)}>{formatNumber(item.files.length)}</span>
                        </div>
                        <ul
                          className={sx(styles.list)}
                          aria-label={t("workspaceScratchPanel.agentGroupLabel", { id: item.agentId })}
                        >
                          {item.files.map((file) => renderRow(file, true))}
                        </ul>
                      </li>
                    ),
                  )}
                </ul>
              </div>
              {props.visible && selected && relatedLogs?.length ? (
                <RunLogs key={JSON.stringify([workspaceId, rootPath, selected.path])}
                  rootPath={rootPath} logs={relatedLogs} openInEditor={openInEditor} />
              ) : null}
              {props.visible && selected ? (
                <ScratchFilePreview
                  key={JSON.stringify([workspaceId, rootPath, selected.path])}
                  rootPath={rootPath}
                  file={selected}
                  onOpenInEditor={openInEditor}
                  onAttach={attach}
                />
              ) : null}
            </>
          )}
          <p className={sx(styles.footer)} data-testid="workspace-scratch-footer">
            {retention}
          </p>
        </>
      )}
    </AsyncBoundary>
  );

  return (
    <div className={sx(styles.root)} data-testid="workspace-scratch-panel" data-scratch-refresh={mode}>
      {refreshError ? (
        <div className={sx(styles.notice)}>
          <Banner
            tone="danger"
            title={t("common:asyncBoundary.refreshFailed")}
            action={<Button onClick={retry} size="sm" variant="outlined">{t("common:actions.retry")}</Button>}
          >
            {String(refreshError)}
            <br />
            {t("common:asyncBoundary.staleNotice")}
          </Banner>
        </div>
      ) : null}
      {boundaryState.status === "ready" ? boundary : <div className={sx(styles.empty)}>{boundary}</div>}
    </div>
  );
}

/** Do not open log readers or subscribe to growing files until requested. */
function RunLogs(props: { rootPath: string; logs: WorkspaceScratchFile[]; openInEditor: (path: string) => void }) {
  const { t } = useTranslation(["workspace"]);
  const [open, setOpen] = useState(false);
  return <details className={sx(styles.runLogs)} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("workspaceScratchPanel.logs")}</summary>
    {open && props.logs.map(log => <ScratchFilePreview key={log.path} rootPath={props.rootPath}
      file={log} onOpenInEditor={props.openInEditor} />)}
  </details>;
}
