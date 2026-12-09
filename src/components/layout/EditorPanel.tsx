import { i18n, useTranslation } from "@/i18n";
import { RIGHT_RAIL_PANEL_TITLES } from "@/lib/right-rail-panels";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ConfirmDialog } from "@/components/layout/ConfirmDialog";
import { toast } from "@/components/ui";
import { copyTextToClipboard } from "@/lib/clipboard";
import { workspaceFsAdapter } from "@/lib/fs";
import type { WorkspaceCreateEntryResult, WorkspaceDeleteEntryResult, WorkspaceDirectoryEntry } from "@/lib/fs/fs.types";
import {
  formatSourceControlDiffPath,
  parseUnifiedDiffToBuffers,
} from "@/lib/source-control-diff";
import {
  githubPrDiffTabId,
  type GitHubPrFile,
  type GitHubPrReviewDetail,
} from "@/lib/github-pr-review";
import { hasSourceControlStagedChanges, type SourceControlStatusItem } from "@/lib/source-control-status";
import { resolveWorkspaceTodoStatus } from "@/lib/workspace-information";
import { useAppStore } from "@/store/app.store";
import { useTaskReviewModeStore } from "@/store/task-review-mode-store";
import type { SectionId } from "@/components/layout/settings-dialog.schema";
import { TaskPanel } from "@/components/session/TaskPanel";
import { AgentProgressPanel } from "@/components/agent-progress/AgentProgressPanel";
import { RightRailPanelShell } from "./RightRailPanelShell";
import { layoutShellStyles } from "./layout-shell.styles";
import * as stylex from "@stylexjs/stylex";
import { WorkspaceScriptsPanel } from "./WorkspaceScriptsPanel";
import { WorkspaceScratchPanel } from "./WorkspaceScratchPanel";
import { WorkspaceSkillsPanel } from "./WorkspaceSkillsPanel";
import { WorkspaceChangesPanel, type WorkspaceChecksViewModel } from "./WorkspaceChangesPanel";
import { WorkspaceExplorerPanel } from "./WorkspaceExplorerPanel";
import { WorkspaceInformationPanel } from "./WorkspaceInformationPanel";
import { WorkspaceInformationSectionMenu } from "./WorkspaceInformationSectionMenu";
import { EXPLORER_SEARCH_REQUEST_EVENT } from "./explorer-search-events";
import {
  buildSourceControlSections,
  buildSourceControlSummary,
  didActiveWorkspaceTurnEnd,
  getExplorerExpandedPathsAfterCreate,
  normalizeRelativeInputPath,
  type WorkspaceActiveTurnSnapshot,
} from "./editor-panel.utils";

interface SourceControlHistoryItem {
  hash: string;
  relativeDate: string;
  subject: string;
}

interface ExplorerDirectoryState {
  entries: WorkspaceDirectoryEntry[];
  status: "loading" | "ready" | "error";
  error?: string;
}

type PendingExplorerCreate =
  | { type: "file"; placeholder: string }
  | { type: "folder"; placeholder: string };

interface PendingExplorerDelete {
  type: "file" | "folder";
  path: string;
  name: string;
  affectedTabIds: string[];
  dirtyTabCount: number;
}

interface EditorPanelProps {
  onOpenSettings?: (options?: {
    repositoryPath?: string | null;
    section?: SectionId;
  }) => void;
}

function isAffectedByExplorerDelete(args: {
  candidatePath: string;
  targetPath: string;
  targetType: "file" | "folder";
}) {
  return args.targetType === "file"
    ? args.candidatePath === args.targetPath
    : args.candidatePath === args.targetPath || args.candidatePath.startsWith(`${args.targetPath}/`);
}

function resolveWorkspaceAbsolutePath(args: { workspacePath?: string; relativePath: string }) {
  const workspacePath = args.workspacePath?.trim();
  if (!workspacePath) {
    return null;
  }

  const normalizedWorkspacePath = workspacePath.replace(/[\\/]+$/, "") || workspacePath;
  const normalizedRelativePath = args.relativePath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/");

  if (!normalizedRelativePath) {
    return normalizedWorkspacePath;
  }

  const separator = normalizedWorkspacePath.includes("\\") ? "\\" : "/";
  const joinedRelativePath = normalizedRelativePath.split("/").filter(Boolean).join(separator);
  return `${normalizedWorkspacePath}${separator}${joinedRelativePath}`;
}

export function EditorPanel(props: EditorPanelProps) {
  useTranslation();
  const [
    activeWorkspaceId,
    hasHydratedWorkspaces,
    repositoryName,
    sidebarOverlayVisible,
    sidebarOverlayTab,
    workspaceCwd,
    scmAutoRefreshSeconds,
    turnVerification,
    turnIntentCompliance,
    openFileFromTree,
    openDiffInEditor,
    refreshRepositoryFiles,
    closeEditorTab,
    updateSettings,
    requestVerificationFix,
    workspaceTodos,
    workspacePrInfo,
    isDefaultWorkspace,
    fetchWorkspacePrStatus,
    activeTurnIdsByTask,
  ] = useAppStore(useShallow((state) => [
    state.activeWorkspaceId,
    state.hasHydratedWorkspaces,
    state.repositoryName,
    state.layout.sidebarOverlayVisible,
    state.layout.sidebarOverlayTab,
    state.workspacePathById[state.activeWorkspaceId] ?? state.repositoryPath ?? undefined,
    state.settings.scmAutoRefreshSeconds,
    state.turnVerificationByWorkspace[state.activeWorkspaceId],
    state.turnIntentComplianceByWorkspace[state.activeWorkspaceId],
    state.openFileFromTree,
    state.openDiffInEditor,
    state.refreshRepositoryFiles,
    state.closeEditorTab,
    state.updateSettings,
    state.requestVerificationFix,
    state.workspaceInformation.todos,
    state.workspacePrInfoById[state.activeWorkspaceId] ?? null,
    Boolean(state.workspaceDefaultById[state.activeWorkspaceId]),
    state.fetchWorkspacePrStatus,
    state.activeTurnIdsByTask,
  ] as const));

  const handleFixVerificationWithAgent = useCallback(
    async (args?: { scriptId?: string }) => {
      const result = await requestVerificationFix({
        workspaceId: activeWorkspaceId,
        scriptId: args?.scriptId,
      });
      if (result.status === "blocked") {
        toast.error(i18n.t("editor:editorPanel.couldnTForwardTheFailuresToTheAgent"));
        return;
      }
      toast.success(
        result.status === "queued"
          ? i18n.t("editor:editorPanel.queuedFixForTheNextTurn")
          : i18n.t("editor:editorPanel.sentFailingChecksToTheAgent"),
      );
    },
    [requestVerificationFix, activeWorkspaceId],
  );

  const checks = useMemo<WorkspaceChecksViewModel>(() => {
    const openTodos = workspaceTodos.filter(
      (todo) => resolveWorkspaceTodoStatus(todo) !== "completed",
    );
    return {
      prStatus: workspacePrInfo?.derived ?? "no_pr",
      pr: workspacePrInfo?.pr
        ? {
            number: workspacePrInfo.pr.number,
            title: workspacePrInfo.pr.title,
            url: workspacePrInfo.pr.url,
          }
        : null,
      openTodoCount: openTodos.length,
      totalTodoCount: workspaceTodos.length,
      openTodos: openTodos.map((todo) => todo.text),
    };
  }, [workspaceTodos, workspacePrInfo]);

  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [explorerDirectoryStateByPath, setExplorerDirectoryStateByPath] = useState<Record<string, ExplorerDirectoryState>>({});
  const [explorerError, setExplorerError] = useState("");
  const [pendingExplorerCreate, setPendingExplorerCreate] = useState<PendingExplorerCreate | null>(null);
  const [pendingExplorerDelete, setPendingExplorerDelete] = useState<PendingExplorerDelete | null>(null);
  const [pendingExplorerCreatePath, setPendingExplorerCreatePath] = useState("");
  const [isCreatingExplorerEntry, setIsCreatingExplorerEntry] = useState(false);
  const [isDeletingExplorerEntry, setIsDeletingExplorerEntry] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [explorerSearchRequestNonce, setExplorerSearchRequestNonce] = useState(0);

  const [sourceBranch, setSourceBranch] = useState("unknown");
  const [sourceItems, setSourceItems] = useState<SourceControlStatusItem[]>([]);
  const [sourceHistory, setSourceHistory] = useState<SourceControlHistoryItem[]>([]);
  const [sourceError, setSourceError] = useState("");
  const [hasConflicts, setHasConflicts] = useState(false);
  const [isScmBusy, setIsScmBusy] = useState(false);
  const explorerDirectoryStateRef = useRef<Record<string, ExplorerDirectoryState>>({});
  const explorerRequestTokenRef = useRef(0);
  const selectedDiffRequestIdRef = useRef(0);
  const selectedPrDiffRequestIdRef = useRef(0);
  const scmRequestTokenRef = useRef(0);
  const previousWorkspaceTurnSnapshotRef = useRef<WorkspaceActiveTurnSnapshot | null>(null);
  const pendingExplorerCreateInputRef = useRef<HTMLInputElement | null>(null);

  const explorerRootState = explorerDirectoryStateByPath[""];
  const explorerTree = explorerRootState?.entries ?? [];
  const isExplorerLoading = explorerRootState?.status === "loading";
  const filteredScmItems = sourceItems;
  const sourceControlSections = useMemo(
    () => buildSourceControlSections({ items: filteredScmItems, verification: turnVerification ?? null }),
    [filteredScmItems, turnVerification, i18n.language],
  );
  const sourceControlSummary = useMemo(
    () => buildSourceControlSummary({ items: filteredScmItems }),
    [filteredScmItems, i18n.language],
  );
  const canCommitStagedChanges = sourceControlSummary.committableCount > 0 && !hasConflicts;
  const canUnstageAnyChanges = sourceControlSummary.stagedCount > 0;
  const sourceControlHint = hasConflicts
    ? i18n.t("editor:editorPanel.resolveOrDiscardConflictedFilesBeforeTreating")
    : canCommitStagedChanges && sourceControlSummary.workingTreeCount > 0
      ? i18n.t("editor:editorPanel.commitWillIncludeStagedChangesOnlyWorkingTree")
      : canCommitStagedChanges
        ? i18n.t("editor:editorPanel.stagedChangesAreReadyToCommit")
        : filteredScmItems.length > 0
      ? i18n.t("editor:editorPanel.stageFilesToPrepareTheNextCommit")
      : i18n.t("editor:editorPanel.workingTreeIsClean");
  const explorerRepositoryName = repositoryName?.trim() || i18n.t("editor:editorPanel.repository");
  const rightTab = sidebarOverlayTab;

  function updateExplorerDirectoryState(
    updater: Record<string, ExplorerDirectoryState> | ((current: Record<string, ExplorerDirectoryState>) => Record<string, ExplorerDirectoryState>),
  ) {
    setExplorerDirectoryStateByPath((current) => {
      const next = typeof updater === "function" ? updater(current) : updater;
      explorerDirectoryStateRef.current = next;
      return next;
    });
  }

  async function loadExplorerDirectory(args: { directoryPath: string; force?: boolean }) {
    if (!workspaceCwd) {
      setExplorerError(i18n.t("editor:editorPanel.workspacePathUnavailable2"));
      return null;
    }

    const cached = explorerDirectoryStateRef.current[args.directoryPath];
    if (!args.force && cached) {
      if (cached.status === "ready" || cached.status === "loading") {
        return cached.entries;
      }
    }

    const requestToken = explorerRequestTokenRef.current;
    updateExplorerDirectoryState((current) => ({
      ...current,
      [args.directoryPath]: {
        entries: cached?.entries ?? [],
        status: "loading",
      },
    }));

    const entries = await workspaceFsAdapter.listDirectory({ directoryPath: args.directoryPath });
    if (explorerRequestTokenRef.current !== requestToken) {
      return null;
    }
    if (!entries) {
      updateExplorerDirectoryState((current) => ({
        ...current,
        [args.directoryPath]: {
          entries: cached?.entries ?? [],
          status: "error",
          error: i18n.t("editor:editorPanel.failedToLoadFolder"),
        },
      }));
      if (args.directoryPath === "") {
        setExplorerError(i18n.t("editor:editorPanel.failedToLoadExplorerContents"));
      }
      return null;
    }

    updateExplorerDirectoryState((current) => ({
      ...current,
      [args.directoryPath]: {
        entries,
        status: "ready",
      },
    }));
    if (args.directoryPath === "") {
      setExplorerError("");
    }
    return entries;
  }

  async function reloadExplorer(args?: { expandedPaths?: Iterable<string> }) {
    const nextExpandedPaths = Array.from(new Set(
      Array.from(args?.expandedPaths ?? expandedFolders).filter((path) => path.length > 0),
    ));
    explorerRequestTokenRef.current += 1;
    explorerDirectoryStateRef.current = {};
    setExplorerDirectoryStateByPath({});
    setExplorerError("");
    setExpandedFolders(new Set(nextExpandedPaths));

    const rootEntries = await loadExplorerDirectory({ directoryPath: "", force: true });
    if (!rootEntries) {
      return;
    }

    for (const directoryPath of nextExpandedPaths) {
      await loadExplorerDirectory({ directoryPath, force: true });
    }
  }

  useEffect(() => {
    explorerRequestTokenRef.current += 1;
    explorerDirectoryStateRef.current = {};
    setExplorerDirectoryStateByPath({});
    setExpandedFolders(new Set());
    setExplorerError("");
    setPendingExplorerCreate(null);
    setPendingExplorerDelete(null);
    setPendingExplorerCreatePath("");
    setIsCreatingExplorerEntry(false);
    setIsDeletingExplorerEntry(false);
  }, [activeWorkspaceId, workspaceCwd]);

  useEffect(() => {
    if (!hasHydratedWorkspaces || !workspaceCwd || !sidebarOverlayVisible || rightTab !== "explorer") {
      return;
    }
    if (explorerDirectoryStateRef.current[""]) {
      return;
    }
    void loadExplorerDirectory({ directoryPath: "" });
  }, [activeWorkspaceId, hasHydratedWorkspaces, rightTab, sidebarOverlayVisible, workspaceCwd]);

  useEffect(() => {
    if (!pendingExplorerCreate) {
      return;
    }

    const timer = window.setTimeout(() => {
      const input = pendingExplorerCreateInputRef.current;
      if (!input) {
        return;
      }
      input.focus({ preventScroll: true });
      const cursorPosition = input.value.length;
      input.setSelectionRange(cursorPosition, cursorPosition);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [pendingExplorerCreate]);

  useEffect(() => {
    const handleExplorerSearchRequest = () => {
      setExplorerSearchRequestNonce((current) => current + 1);
    };

    window.addEventListener(EXPLORER_SEARCH_REQUEST_EVENT, handleExplorerSearchRequest);
    return () => {
      window.removeEventListener(EXPLORER_SEARCH_REQUEST_EVENT, handleExplorerSearchRequest);
    };
  }, []);

  async function loadScmStatus(args?: { skipBusyState?: boolean }) {
    const getStatus = window.api?.sourceControl?.getStatus;
    if (!getStatus) {
      setSourceError("Source Control bridge unavailable. Use bun run dev:all or bun run dev:desktop.");
      return;
    }

    const getHistory = window.api?.sourceControl?.getHistory;
    if (!args?.skipBusyState) {
      setIsScmBusy(true);
    }
    const requestToken = ++scmRequestTokenRef.current;

    try {
      const [statusResult, historyResult] = await Promise.all([
        getStatus({ cwd: workspaceCwd }),
        getHistory ? getHistory({ cwd: workspaceCwd, limit: 15 }) : Promise.resolve(null),
      ]);

      if (scmRequestTokenRef.current !== requestToken) {
        return;
      }

      setSourceBranch(statusResult.branch);
      setSourceItems(statusResult.items);
      setHasConflicts(statusResult.hasConflicts);
      setSourceError(statusResult.ok ? "" : statusResult.stderr || i18n.t("editor:editorPanel.gitStatusFailed"));

      if (historyResult?.ok) {
        setSourceHistory(historyResult.items);
      }
    } finally {
      if (!args?.skipBusyState) {
        setIsScmBusy(false);
      }
    }
  }

  useEffect(() => {
    if (rightTab === "changes" && sidebarOverlayVisible) {
      void loadScmStatus();
    }
  }, [rightTab, sidebarOverlayVisible, workspaceCwd]);

  // Keep the Checks tab's PR readiness fresh. Gated on the changes tab so it
  // never double-fetches alongside the Information panel (mutually exclusive
  // right-rail tabs).
  useEffect(() => {
    if (rightTab !== "changes" || !sidebarOverlayVisible) return;
    if (!activeWorkspaceId || isDefaultWorkspace) return;
    void fetchWorkspacePrStatus({ workspaceId: activeWorkspaceId });
  }, [
    rightTab,
    sidebarOverlayVisible,
    activeWorkspaceId,
    isDefaultWorkspace,
    fetchWorkspacePrStatus,
  ]);

  const loadScmStatusRef = useRef(loadScmStatus);
  loadScmStatusRef.current = loadScmStatus;
  const isScmBusyRef = useRef(isScmBusy);
  isScmBusyRef.current = isScmBusy;

  useEffect(() => {
    const current: WorkspaceActiveTurnSnapshot = {
      workspaceId: activeWorkspaceId,
      turnIdsByTask: activeTurnIdsByTask,
    };
    const shouldRefresh = didActiveWorkspaceTurnEnd({
      previous: previousWorkspaceTurnSnapshotRef.current,
      current,
    });
    previousWorkspaceTurnSnapshotRef.current = current;

    if (!shouldRefresh) return;
    if (rightTab !== "changes" || !sidebarOverlayVisible || !workspaceCwd) return;

    void loadScmStatusRef.current({ skipBusyState: true });
  }, [activeTurnIdsByTask, activeWorkspaceId, rightTab, sidebarOverlayVisible, workspaceCwd]);

  useEffect(() => {
    if (scmAutoRefreshSeconds <= 0) return;
    if (rightTab !== "changes" || !sidebarOverlayVisible) return;
    if (!workspaceCwd) return;

    const intervalId = window.setInterval(() => {
      if (isScmBusyRef.current) return;
      if (document.visibilityState === "hidden") return;
      void loadScmStatusRef.current({ skipBusyState: true });
    }, scmAutoRefreshSeconds * 1000);

    return () => window.clearInterval(intervalId);
  }, [scmAutoRefreshSeconds, rightTab, sidebarOverlayVisible, workspaceCwd]);

  async function handleStageAll() {
    const stageAll = window.api?.sourceControl?.stageAll;
    if (!stageAll) {
      setSourceError(i18n.t("editor:editorPanel.sourceControlBridgeUnavailable"));
      return;
    }

    setIsScmBusy(true);
    try {
      const result = await stageAll({ cwd: workspaceCwd });
      if (!result.ok) {
        setSourceError(result.stderr || i18n.t("editor:editorPanel.gitAddFailed"));
      } else {
        setSourceError("");
      }
      await loadScmStatus({ skipBusyState: true });
    } finally {
      setIsScmBusy(false);
    }
  }

  async function handleUnstageAll() {
    const unstageAll = window.api?.sourceControl?.unstageAll;
    if (!unstageAll) {
      setSourceError(i18n.t("editor:editorPanel.sourceControlBridgeUnavailable"));
      return;
    }

    setIsScmBusy(true);
    try {
      const result = await unstageAll({ cwd: workspaceCwd });
      if (!result.ok) {
        setSourceError(result.stderr || "git restore --staged failed");
      } else {
        setSourceError("");
      }
      await loadScmStatus({ skipBusyState: true });
    } finally {
      setIsScmBusy(false);
    }
  }

  async function handleCommit() {
    const commit = window.api?.sourceControl?.commit;
    if (!commit) {
      setSourceError(i18n.t("editor:editorPanel.sourceControlBridgeUnavailable"));
      return;
    }
    if (hasConflicts) {
      setSourceError(i18n.t("editor:editorPanel.resolveOrDiscardConflictedFilesBeforeCommitting"));
      return;
    }
    if (!canCommitStagedChanges) {
      setSourceError(i18n.t("editor:editorPanel.stageAtLeastOneChangeBeforeCommitting"));
      return;
    }

    setIsScmBusy(true);
    try {
      const result = await commit({ message: commitMessage, cwd: workspaceCwd });
      if (!result.ok) {
        setSourceError(result.stderr || i18n.t("editor:editorPanel.gitCommitFailed"));
      } else {
        setCommitMessage("");
        setSourceError("");
      }
      await loadScmStatus({ skipBusyState: true });
    } finally {
      setIsScmBusy(false);
    }
  }

  async function handleStageAction(args: {
    action: "stage" | "toggle" | "unstage";
    item: SourceControlStatusItem;
  }) {
    const isStaged = hasSourceControlStagedChanges({ item: args.item });
    const stageFile = window.api?.sourceControl?.stageFile;
    const unstageFile = window.api?.sourceControl?.unstageFile;
    if (!stageFile || !unstageFile) {
      setSourceError(i18n.t("editor:editorPanel.sourceControlBridgeUnavailable"));
      return;
    }

    setIsScmBusy(true);
    try {
      const nextAction = args.action === "toggle"
        ? (isStaged ? "unstage" : "stage")
        : args.action;
      const path = formatSourceControlDiffPath({
        path: args.item.path,
        oldPath: args.item.oldPath,
      });
      const result = nextAction === "unstage"
        ? await unstageFile({ path, cwd: workspaceCwd })
        : await stageFile({ path, cwd: workspaceCwd });

      if (!result.ok) {
        setSourceError(result.stderr || i18n.t("editor:editorPanel.gitStageToggleFailed"));
      } else {
        setSourceError("");
      }
      await loadScmStatus({ skipBusyState: true });
    } finally {
      setIsScmBusy(false);
    }
  }

  async function handleDiscardChange(args: { item: SourceControlStatusItem }) {
    const discardFile = window.api?.sourceControl?.discardFile;
    if (!discardFile) {
      setSourceError(i18n.t("editor:editorPanel.sourceControlBridgeUnavailable"));
      return;
    }

    setIsScmBusy(true);
    try {
      const result = await discardFile({
        path: formatSourceControlDiffPath({
          path: args.item.path,
          oldPath: args.item.oldPath,
        }),
        cwd: workspaceCwd,
      });
      if (!result.ok) {
        setSourceError(result.stderr || i18n.t("editor:editorPanel.gitDiscardFailed"));
      } else {
        setSourceError("");
      }
      await loadScmStatus({ skipBusyState: true });
    } finally {
      setIsScmBusy(false);
    }
  }

  async function handleSelectDiff(args: { path: string }) {
    const getDiff = window.api?.sourceControl?.getDiff;
    const requestId = selectedDiffRequestIdRef.current + 1;
    selectedDiffRequestIdRef.current = requestId;
    if (!getDiff) {
      setSourceError(i18n.t("editor:editorPanel.sourceControlBridgeUnavailable"));
      return;
    }

    const result = await getDiff({ path: args.path, cwd: workspaceCwd });
    if (selectedDiffRequestIdRef.current !== requestId) {
      return;
    }
    const parsed = result.oldContent != null && result.newContent != null
      ? {
          oldContent: result.oldContent,
          newContent: result.newContent,
        }
      : parseUnifiedDiffToBuffers({ patch: result.content });
    // The Changes panel's diff, not Review's: the tab no longer leads back to Review.
    useTaskReviewModeStore.getState().forgetEditorOrigin({
      workspaceId: useAppStore.getState().activeWorkspaceId,
      editorTabId: `scm-diff:${args.path}`,
    });
    await openDiffInEditor({
      editorTabId: `scm-diff:${args.path}`,
      filePath: args.path,
      oldContent: parsed.oldContent,
      newContent: parsed.newContent,
      // Opening reads the file again, so this request can still lose the race to
      // a later selection. Without re-checking, the slower file would reopen and
      // become active on top of the one the user actually picked last.
      isStale: () => selectedDiffRequestIdRef.current !== requestId,
    });
    if (!result.ok && result.stderr) {
      setSourceError(result.stderr);
    }
  }

  const handleOpenPrDiff = useCallback(
    async (args: {
      detail: GitHubPrReviewDetail;
      file: GitHubPrFile;
    }) => {
      const requestId = selectedPrDiffRequestIdRef.current + 1;
      selectedPrDiffRequestIdRef.current = requestId;
      const parsed = parseUnifiedDiffToBuffers({ patch: args.file.patch });
      await openDiffInEditor({
        editorTabId: githubPrDiffTabId({
          repositoryWithOwner: args.detail.repositoryWithOwner,
          number: args.detail.number,
          headOid: args.detail.headRefOid,
          filePath: args.file.path,
        }),
        filePath: `${args.detail.repositoryWithOwner}#${args.detail.number}/${args.file.path}`,
        oldContent: parsed.oldContent,
        newContent: parsed.newContent,
        isStale: () => selectedPrDiffRequestIdRef.current !== requestId,
      });
    },
    [openDiffInEditor],
  );

  function handleOpenExplorerFile(filePath: string, line?: number) {
    void openFileFromTree({ filePath, line });
  }

  function handleToggleExplorerFolder(path: string) {
    const isOpen = expandedFolders.has(path);
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
    if (!isOpen) {
      void loadExplorerDirectory({ directoryPath: path });
    }
  }

  async function handleCopyExplorerPath(args: { path: string; mode: "relative" | "absolute" }) {
    const pathToCopy = args.mode === "absolute"
      ? resolveWorkspaceAbsolutePath({ workspacePath: workspaceCwd, relativePath: args.path })
      : args.path;
    if (!pathToCopy) {
      toast.error(i18n.t("editor:editorPanel.workspacePathUnavailable"));
      return;
    }

    try {
      await copyTextToClipboard(pathToCopy);
      toast.success(args.mode === "absolute" ? i18n.t("editor:editorPanel.copiedAbsolutePath") : i18n.t("editor:editorPanel.copiedRelativePath"));
    } catch {
      toast.error(i18n.t("editor:editorPanel.failedToCopyPath"));
    }
  }

  async function handleCopySourceControlPath(path: string) {
    try {
      await copyTextToClipboard(path);
      toast.success(i18n.t("editor:editorPanel.copiedRelativePath"));
    } catch {
      toast.error(i18n.t("editor:editorPanel.failedToCopyPath"));
    }
  }

  async function handleOpenExplorerPath(args: { path: string; target: "finder" | "vscode" | "terminal" | "ghostty" }) {
    const shellApi = window.api?.shell;
    if (!shellApi) {
      toast.error(i18n.t("editor:editorPanel.shellBridgeUnavailable"));
      return;
    }

    const absolutePath = resolveWorkspaceAbsolutePath({ workspacePath: workspaceCwd, relativePath: args.path });
    if (!absolutePath) {
      toast.error(i18n.t("editor:editorPanel.workspacePathUnavailable"));
      return;
    }

    const action = args.target === "finder"
      ? shellApi.showInFinder
      : args.target === "vscode"
      ? shellApi.openInVSCode
      : args.target === "ghostty"
      ? shellApi.openInGhostty
      : shellApi.openInTerminal;
    if (!action) {
      toast.error(i18n.t("editor:editorPanel.shellActionUnavailable"));
      return;
    }

    const result = await action({ path: absolutePath });
    if (result.ok) {
      return;
    }

    const actionLabel = args.target === "finder"
      ? i18n.t("editor:editorPanel.openInFinder")
      : args.target === "vscode"
      ? i18n.t("editor:editorPanel.openInVSCode")
      : args.target === "ghostty"
      ? i18n.t("editor:editorPanel.openInGhostty")
      : i18n.t("editor:editorPanel.openInTerminal");
    toast.error(i18n.t("editor:editorPanel.failedTo", { value1: actionLabel }), { description: result.stderr });
  }

  function handleRefreshExplorerDirectory(path: string) {
    void loadExplorerDirectory({ directoryPath: path, force: true });
  }

  async function handleExpandAllFolders() {
    if (!workspaceCwd) {
      setExplorerError(i18n.t("editor:editorPanel.workspacePathUnavailable2"));
      return;
    }

    const nextExpandedFolders = new Set<string>();

    async function walk(directoryPath: string) {
      const entries = await loadExplorerDirectory({ directoryPath });
      if (!entries) {
        return;
      }

      for (const entry of entries) {
        if (entry.type !== "folder") {
          continue;
        }
        nextExpandedFolders.add(entry.path);
        await walk(entry.path);
      }
    }

    await walk("");
    setExpandedFolders(nextExpandedFolders);
  }

  async function runExplorerCreateOperation(args: {
    execute: () => Promise<WorkspaceCreateEntryResult>;
    fallbackError: string;
  }) {
    let result = await args.execute();

    if (!result.ok && !result.alreadyExists && workspaceCwd) {
      await workspaceFsAdapter.setRoot?.({
        rootPath: workspaceCwd,
        rootName: explorerRepositoryName,
        files: workspaceFsAdapter.getKnownFiles(),
      });
      result = await args.execute();
    }

    if (!result.ok && !result.alreadyExists) {
      setExplorerError(result.stderr || args.fallbackError);
      return null;
    }

    setExplorerError("");
    return result;
  }

  async function runExplorerDeleteOperation(args: {
    execute: () => Promise<WorkspaceDeleteEntryResult>;
    fallbackError: string;
  }) {
    let result = await args.execute();

    if (!result.ok && workspaceCwd) {
      await workspaceFsAdapter.setRoot?.({
        rootPath: workspaceCwd,
        rootName: explorerRepositoryName,
        files: workspaceFsAdapter.getKnownFiles(),
      });
      result = await args.execute();
    }

    if (!result.ok) {
      const message = result.stderr || args.fallbackError;
      setExplorerError(message);
      toast.error(args.fallbackError, { description: message });
      return null;
    }

    setExplorerError("");
    return result;
  }

  function startExplorerCreate(type: PendingExplorerCreate["type"], directoryPath = "") {
    setExplorerError("");
    const normalizedDirectoryPath = normalizeRelativeInputPath({ value: directoryPath }) ?? "";
    const pathPrefix = normalizedDirectoryPath ? `${normalizedDirectoryPath}/` : "";
    const suggestedLeafPath = type === "file" ? "new-file.tsx" : "new-folder";
    setPendingExplorerCreate({
      type,
      placeholder: `${pathPrefix}${suggestedLeafPath}`,
    });
    setPendingExplorerCreatePath(pathPrefix);
  }

  function handleStartExplorerFileCreate(directoryPath: string) {
    startExplorerCreate("file", directoryPath);
  }

  function handleStartExplorerFolderCreate(directoryPath: string) {
    startExplorerCreate("folder", directoryPath);
  }

  function handleCopyExplorerRelativePath(path: string) {
    void handleCopyExplorerPath({ path, mode: "relative" });
  }

  function handleCopyExplorerAbsolutePath(path: string) {
    void handleCopyExplorerPath({ path, mode: "absolute" });
  }

  function handleOpenExplorerInFinder(path: string) {
    void handleOpenExplorerPath({ path, target: "finder" });
  }

  function handleOpenExplorerInVSCode(path: string) {
    void handleOpenExplorerPath({ path, target: "vscode" });
  }

  function handleOpenExplorerInTerminal(path: string) {
    void handleOpenExplorerPath({ path, target: "terminal" });
  }

  function handleOpenExplorerInGhostty(path: string) {
    void handleOpenExplorerPath({ path, target: "ghostty" });
  }

  function cancelExplorerCreate() {
    if (isCreatingExplorerEntry) {
      return;
    }

    setPendingExplorerCreate(null);
    setPendingExplorerCreatePath("");
  }

  function requestExplorerDelete(args: Omit<PendingExplorerDelete, "affectedTabIds" | "dirtyTabCount">) {
    const affectedTabs = useAppStore.getState().editorTabs.filter((tab) => isAffectedByExplorerDelete({
      candidatePath: tab.filePath,
      targetPath: args.path,
      targetType: args.type,
    }));
    setExplorerError("");
    setPendingExplorerDelete({
      ...args,
      affectedTabIds: affectedTabs.map((tab) => tab.id),
      dirtyTabCount: affectedTabs.filter((tab) => tab.isDirty).length,
    });
  }

  function handleRequestDeleteExplorerFile(path: string, name: string) {
    requestExplorerDelete({ type: "file", path, name });
  }

  function handleRequestDeleteExplorerFolder(path: string, name: string) {
    requestExplorerDelete({ type: "folder", path, name });
  }

  function cancelExplorerDelete() {
    if (isDeletingExplorerEntry) {
      return;
    }

    setPendingExplorerDelete(null);
  }

  async function confirmExplorerDelete() {
    if (!pendingExplorerDelete || isDeletingExplorerEntry) {
      return;
    }

    const deleteRequest = pendingExplorerDelete;
    const nextExpandedPaths = deleteRequest.type === "folder"
      ? [...expandedFolders].filter((path) => !isAffectedByExplorerDelete({
        candidatePath: path,
        targetPath: deleteRequest.path,
        targetType: "folder",
      }))
      : [...expandedFolders];

    setIsDeletingExplorerEntry(true);
    try {
      const result = await runExplorerDeleteOperation({
        execute: () => (
          deleteRequest.type === "file"
            ? workspaceFsAdapter.deleteFile({ filePath: deleteRequest.path })
            : workspaceFsAdapter.deleteDirectory({ directoryPath: deleteRequest.path })
        ),
        fallbackError: deleteRequest.type === "file"
          ? i18n.t("editor:editorPanel.failedToDeleteFile")
          : i18n.t("editor:editorPanel.failedToDeleteFolder"),
      });
      if (!result) {
        setPendingExplorerDelete(null);
        return;
      }

      setPendingExplorerDelete(null);

      for (const tabId of deleteRequest.affectedTabIds) {
        closeEditorTab({ tabId });
      }

      await Promise.all([
        refreshRepositoryFiles(),
        reloadExplorer({ expandedPaths: nextExpandedPaths }),
      ]);

      toast.success(deleteRequest.type === "file" ? i18n.t("editor:editorPanel.deletedFile") : i18n.t("editor:editorPanel.deletedFolder"), {
        description: deleteRequest.path,
      });
    } finally {
      setIsDeletingExplorerEntry(false);
    }
  }

  async function submitExplorerCreate() {
    if (!pendingExplorerCreate || isCreatingExplorerEntry) {
      return;
    }

    const entryPath = normalizeRelativeInputPath({ value: pendingExplorerCreatePath });
    if (!entryPath) {
      setExplorerError(i18n.t("editor:editorPanel.enterAValidRelativePath", { value1: pendingExplorerCreate.type }));
      return;
    }

    setIsCreatingExplorerEntry(true);
    try {
      const result = await runExplorerCreateOperation({
        execute: () => (
          pendingExplorerCreate.type === "file"
            ? workspaceFsAdapter.createFile({ filePath: entryPath })
            : workspaceFsAdapter.createDirectory({ directoryPath: entryPath })
        ),
        fallbackError: pendingExplorerCreate.type === "file"
          ? i18n.t("editor:editorPanel.failedToCreateFile")
          : i18n.t("editor:editorPanel.failedToCreateFolder"),
      });
      if (!result) {
        return;
      }

      const nextExpandedFolders = new Set(expandedFolders);
      for (const folder of getExplorerExpandedPathsAfterCreate({
        path: entryPath,
        type: pendingExplorerCreate.type,
      })) {
        nextExpandedFolders.add(folder);
      }

      setPendingExplorerCreate(null);
      setPendingExplorerCreatePath("");

      await Promise.all([
        refreshRepositoryFiles(),
        reloadExplorer({ expandedPaths: nextExpandedFolders }),
      ]);

      if (pendingExplorerCreate.type === "file") {
        handleOpenExplorerFile(entryPath);
      }
    } finally {
      setIsCreatingExplorerEntry(false);
    }
  }

  return (
    <aside
      data-testid="editor-panel"
      aria-label={RIGHT_RAIL_PANEL_TITLES[rightTab]}
      {...stylex.props(layoutShellStyles.editorPanel)}
    >
      <div {...stylex.props(layoutShellStyles.editorPanelBody)}>
        <RightRailPanelShell
          panelId={rightTab}
          ownHeader={rightTab === "task" || rightTab === "agent"}
          actions={
            rightTab === "information" ? (
              <WorkspaceInformationSectionMenu />
            ) : undefined
          }
        >
          {rightTab === "explorer" ? (
            <WorkspaceExplorerPanel
              repositoryName={explorerRepositoryName}
              explorerError={explorerError}
              pendingExplorerCreate={pendingExplorerCreate}
              pendingExplorerCreateInputRef={pendingExplorerCreateInputRef}
              pendingExplorerCreatePath={pendingExplorerCreatePath}
              onPendingExplorerCreatePathChange={setPendingExplorerCreatePath}
              isCreatingExplorerEntry={isCreatingExplorerEntry}
              onStartExplorerCreate={startExplorerCreate}
              onCancelExplorerCreate={cancelExplorerCreate}
              onSubmitExplorerCreate={submitExplorerCreate}
              isExplorerLoading={isExplorerLoading}
              explorerTree={explorerTree}
              expandedFolders={expandedFolders}
              onCollapseAllFolders={() => setExpandedFolders(new Set())}
              onExpandAllFolders={handleExpandAllFolders}
              explorerDirectoryStateByPath={explorerDirectoryStateByPath}
              onToggleExplorerFolder={handleToggleExplorerFolder}
              onOpenExplorerFile={handleOpenExplorerFile}
              onStartExplorerFileCreate={handleStartExplorerFileCreate}
              onStartExplorerFolderCreate={handleStartExplorerFolderCreate}
              onCopyExplorerRelativePath={handleCopyExplorerRelativePath}
              onCopyExplorerAbsolutePath={handleCopyExplorerAbsolutePath}
              onOpenExplorerInFinder={handleOpenExplorerInFinder}
              onOpenExplorerInVSCode={handleOpenExplorerInVSCode}
              onOpenExplorerInTerminal={handleOpenExplorerInTerminal}
              onOpenExplorerInGhostty={handleOpenExplorerInGhostty}
              onRefreshExplorerDirectory={handleRefreshExplorerDirectory}
              onRequestDeleteExplorerFile={handleRequestDeleteExplorerFile}
              onRequestDeleteExplorerFolder={handleRequestDeleteExplorerFolder}
              searchRequestNonce={explorerSearchRequestNonce}
              workspaceId={activeWorkspaceId}
              workspaceCwd={workspaceCwd}
            />
          ) : null}

          {rightTab === "changes" ? (
            <WorkspaceChangesPanel
              sourceBranch={sourceBranch}
              filteredScmItems={filteredScmItems}
              sourceControlSummary={sourceControlSummary}
              sourceControlHint={sourceControlHint}
              isScmBusy={isScmBusy}
              commitMessage={commitMessage}
              onCommitMessageChange={setCommitMessage}
              canCommitStagedChanges={canCommitStagedChanges}
              canUnstageAnyChanges={canUnstageAnyChanges}
              onCommit={handleCommit}
              onStageAll={handleStageAll}
              onUnstageAll={handleUnstageAll}
              hasConflicts={hasConflicts}
              sourceError={sourceError}
              sourceControlSections={sourceControlSections}
              onCopySourceControlPath={handleCopySourceControlPath}
              onSelectDiff={(path) => handleSelectDiff({ path })}
              onStageAction={handleStageAction}
              onDiscardChange={(item) => handleDiscardChange({ item })}
              sourceHistory={sourceHistory}
              onRefresh={() => loadScmStatus()}
              autoRefreshSeconds={scmAutoRefreshSeconds}
              onAutoRefreshSecondsChange={(seconds) => updateSettings({ patch: { scmAutoRefreshSeconds: seconds } })}
              verification={turnVerification ?? null}
              intentCompliance={turnIntentCompliance ?? null}
              checks={checks}
              onFixVerificationWithAgent={(args) =>
                void handleFixVerificationWithAgent(args)
              }
              reviewCwd={workspaceCwd}
              onOpenPrDiff={handleOpenPrDiff}
            />
          ) : null}

          {rightTab === "information" ? <WorkspaceInformationPanel /> : null}
          {rightTab === "skills" ? (
            <WorkspaceSkillsPanel onOpenSettings={props.onOpenSettings} />
          ) : null}
          {rightTab === "scripts" ? (
            <WorkspaceScriptsPanel visible={sidebarOverlayVisible} onOpenSettings={props.onOpenSettings} />
          ) : null}
          {rightTab === "task" ? <TaskPanel /> : null}
          {rightTab === "agent" ? <AgentProgressPanel /> : null}
          {rightTab === "scratch" ? (
            <WorkspaceScratchPanel key={activeWorkspaceId} visible={sidebarOverlayVisible} />
          ) : null}
        </RightRailPanelShell>
      </div>
      <ConfirmDialog tone="danger"
        open={Boolean(pendingExplorerDelete)}
        title={pendingExplorerDelete?.type === "folder" ? i18n.t("editor:editorPanel.deleteFolder") : i18n.t("editor:editorPanel.deleteFile")}
        description={pendingExplorerDelete
          ? [
              pendingExplorerDelete.type === "folder"
                ? i18n.t("editor:editorPanel.deleteAndAllOfItsContents", { value1: pendingExplorerDelete.name })
                : i18n.t("editor:editorPanel.deleteFromDisk", { value1: pendingExplorerDelete.name }),
              pendingExplorerDelete.affectedTabIds.length > 0
                ? pendingExplorerDelete.dirtyTabCount > 0
                  ? i18n.t("editor:editorPanel.openTabSWillBeClosedIncluding", { value1: pendingExplorerDelete.affectedTabIds.length, value2: pendingExplorerDelete.dirtyTabCount })
                  : i18n.t("editor:editorPanel.openTabSWillBeClosed", { value1: pendingExplorerDelete.affectedTabIds.length })
                : null,
            ].filter(Boolean).join(" ")
          : ""
        }
        confirmLabel={pendingExplorerDelete?.type === "folder" ? i18n.t("editor:editorPanel.deleteFolder") : i18n.t("editor:editorPanel.deleteFile")}
        loading={isDeletingExplorerEntry}
        onCancel={cancelExplorerDelete}
        onConfirm={() => {
          void confirmExplorerDelete();
        }}
      />
    </aside>
  );
}
