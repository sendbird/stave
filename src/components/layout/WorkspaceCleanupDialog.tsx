import { runWorkspaceCleanupAction } from "@/lib/workspace-cleanup-activity";
import { workspaceCleanupReasonText } from "./workspace-cleanup-reasons";
import { refreshWorkspaceCleanupRegistry } from "@/store/workspace-cleanup-sync";
import { useAppStore } from "@/store/app.store";
import { Archive, ChevronRight } from "lucide-react";
import { WorkspaceTidyDialog } from "./WorkspaceTidyDialog";
import { cleanupRowKey as rowKey, useArchiveWarning, WorkspaceArchivePreview } from "./WorkspaceArchivePreview";
import { WorkspaceArchivedHistory } from "./WorkspaceArchivedHistory";
import { LeftoverWorktreeTrashButton, WorkspaceArchiveRecovery } from "./WorkspaceArchiveRecovery";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { GroupedVirtuoso } from "react-virtuoso";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Button, Input } from "@/components/ui";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { EmptyState } from "@/components/aui/components/EmptyState";
import { CollapsiblePanel, CollapsibleRoot, CollapsibleTrigger } from "@/components/aui/headless/collapsible";
import { disclosureChevron } from "@/components/aui/recipes/disclosure-chevron";
import { sx } from "@/components/aui/utils/stylex";
import { AsyncBoundary, panelLoadState } from "@/components/system/AsyncBoundary";
import { formatResourceBytes } from "@/lib/performance/resource-manager";
import type { SubAgentWorktreeRow, WorkspaceCleanupActArgs, WorkspaceCleanupApi, WorkspaceCleanupResult, WorkspaceCleanupRow } from "@/lib/workspace-cleanup-contract";
import { useTranslation } from "@/i18n";
import { formatDate } from "@/i18n/format";
import { cleanupStyles as styles } from "./workspace-cleanup-center.styles";
import { notifyWorkspaceCleanupChanged, OPEN_WORKSPACE_CLEANUP_EVENT, WORKSPACE_CLEANUP_CHANGED_EVENT, type WorkspaceCleanupTarget } from "./workspace-cleanup-events";
import { removeSubAgentWorktrees, SubAgentRemovalResults, SubAgentWorktreeSection, subAgentRowKey, subAgentRowMatches, subAgentRowReady, type SubAgentRemoval } from "./WorkspaceCleanupSubAgents";

type Snapshot = Awaited<ReturnType<WorkspaceCleanupApi["list"]>>;
const ready = (row: WorkspaceCleanupRow) => row.blockers.length === 0;
const canArchive = (row: WorkspaceCleanupRow) => !row.archived && !row.branchOnly && row.blockers.every(
  blocker => blocker === "unpushedCommits" || (blocker === "changedFiles" && row.canSaveChanges),
);
const canSaveChanges = (row: WorkspaceCleanupRow) => canArchive(row) && row.canSaveChanges === true && row.blockers.includes("changedFiles");
// A kept detached checkout with commits on no branch is restorable; only removing it is blocked.
const canRestore = (row: WorkspaceCleanupRow) => row.archived && row.blockers.every(
  blocker => blocker === "unpushedCommits" || blocker === "unreachableCommits" || blocker === "externalWorktree",
);
const selectable = (row: WorkspaceCleanupRow) => ready(row) || canArchive(row) || canRestore(row);
/** Archived rows whose checkout was removed have no disk usage to report. */
const withoutWorktree = (row: WorkspaceCleanupRow) => row.archived && !row.keptWorktree && !row.linkedWorktree && !row.leftoverFiles && !row.bytes;
/** Removing a sub-agent worktree is not a workspace action; it shares the confirmation flow. */
const REMOVE_SUBAGENT_WORKTREES = "removeSubAgentWorktree";
type CleanupAction = WorkspaceCleanupActArgs["action"] | typeof REMOVE_SUBAGENT_WORKTREES;
type CleanupProgress = "checks" | "disk" | "stopping" | "archive" | "restore" | "delete" | "deleteBranch" | typeof REMOVE_SUBAGENT_WORKTREES;
const REVERSIBLE_ACTIONS = ["archive", "restore"] as const;
const DESTRUCTIVE_ACTIONS = ["delete", "deleteBranch", REMOVE_SUBAGENT_WORKTREES] as const;
const NO_SUBAGENT_ROWS: SubAgentWorktreeRow[] = [];

export function WorkspaceCleanupHost() {
  const [target, setTarget] = useState<WorkspaceCleanupTarget | null>(null);
  useEffect(() => {
    const show = (event: Event) => {
      const options = (event as CustomEvent<WorkspaceCleanupTarget>).detail;
      const state = useAppStore.getState();
      const owner = options?.workspaceId && state.recentRepositories.find(repository =>
        repository.workspaces.some(workspace => workspace.id === options.workspaceId),
      );
      const repositoryPath = options?.repositoryPath || (owner && owner.repositoryPath) || state.repositoryPath;
      setTarget({ ...options, repositoryPath: repositoryPath || undefined });
    };
    window.addEventListener(OPEN_WORKSPACE_CLEANUP_EVENT, show);
    return () => window.removeEventListener(OPEN_WORKSPACE_CLEANUP_EVENT, show);
  }, []);
  useEffect(() => {
    let live = true;
    let running = false;
    let pending = false;
    const reconcile = async () => {
      pending = true;
      if (running) return;
      running = true;
      try {
        while (live && pending) {
          pending = false;
          try { await refreshWorkspaceCleanupRegistry(); }
          catch (error) { console.warn("[workspace-cleanup] registry refresh failed", error); }
          // The host has already applied the change, even if the registry mirror failed.
          if (live) notifyWorkspaceCleanupChanged();
        }
      } finally { running = false; }
    };
    const unsubscribe = window.api?.workspaceCleanup?.onChanged?.(() => { void reconcile(); });
    return () => { live = false; unsubscribe?.(); };
  }, []);
  if (!target) return null;
  if (target.mode && target.repositoryPath) return <WorkspaceTidyDialog key={`${target.mode}:${target.repositoryPath}`} repositoryPath={target.repositoryPath} automatic={target.mode === "automatic"} close={() => setTarget(null)} />;
  return <WorkspaceCleanupDialog key={target.repositoryPath} open onOpenChange={open => { if (!open) setTarget(null); }}
    focusWorkspaceId={target.workspaceId} initialRepositoryPath={target.repositoryPath} />;
}

/** `focusWorkspaceId` scrolls to that workspace's row, highlights it and selects it when it can be acted on. */
export function WorkspaceCleanupDialog({ open, onOpenChange, focusWorkspaceId = null, initialRepositoryPath }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  focusWorkspaceId?: string | null;
  initialRepositoryPath?: string | undefined;
}) {
  const { t } = useTranslation(["workspace", "common"]);
  const [history, setHistory] = useState<{ workspaceId: string; repositoryPath: string } | null>(null);
  const [allProjects, setAllProjects] = useState(false);
  const repositoryPath = allProjects ? undefined : initialRepositoryPath;
  const [data, setData] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [query, setQuery] = useState("");
  const [progress, setProgress] = useState<CleanupProgress | null>(null);
  const busy = progress !== null;
  const [checksStale, setChecksStale] = useState(false);
  const selectionDisabled = busy || checksStale;
  const [message, setMessage] = useState("");
  const [readOutcome, setReadOutcome] = useState<"failed" | "cancelled" | null>(null);
  const [results, setResults] = useState<WorkspaceCleanupResult[]>([]);
  const [undo, setUndo] = useState<WorkspaceCleanupActArgs[]>([]);
  const [confirming, setConfirming] = useState<CleanupAction | null>(null);
  const [held, setHeld] = useState(new Map<string, string>());
  const [deletePreview, setDeletePreview] = useState<WorkspaceCleanupRow[]>([]);
  const [archivePreview, setArchivePreview] = useState<WorkspaceCleanupRow[]>([]);
  const archiveWarning = useArchiveWarning(confirming === "archive" ? archivePreview : null, data?.rows);
  const [selectedSubAgents, setSelectedSubAgents] = useState(new Set<string>());
  const [subAgentResults, setSubAgentResults] = useState<SubAgentRemoval[]>([]);
  const [saveChanges, setSaveChanges] = useState(false);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [forceDeleteBranch, setForceDeleteBranch] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const knownNames = useRef(new Map<string, string>());
  const archiveRequests = useRef(new Map<string, WorkspaceCleanupActArgs>());
  const anchor = useRef<string | null>(null);
  const visible = useRef(false);
  const readRequest = useRef<{ id: string; api: WorkspaceCleanupApi; invalidated: boolean } | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const stopRead = useCallback(() => {
    const request = readRequest.current;
    if (!request) return;
    readRequest.current = null;
    void request.api.cancelList?.(request.id).catch(() => {});
  }, []);
  const refresh = useCallback(async function refresh(scanDisk = false) {
    if (!visible.current || mutation.current) return;
    stopRead();
    setReadOutcome(null);
    const api = window.api?.workspaceCleanup;
    if (!api) {
      setProgress(null);
      setReadOutcome("failed");
      return;
    }
    const request = { id: crypto.randomUUID(), api, invalidated: false };
    readRequest.current = request;
    setProgress(scanDisk ? "disk" : "checks");
    try {
      const next = await api.list({ scanDisk, requestId: request.id, repositoryPath });
      if (readRequest.current !== request || request.invalidated) return;
      for (const row of next.rows) knownNames.current.set(row.id, row.name);
      setData(next);
      setChecksStale(false);
      return true;
    } catch {
      if (readRequest.current === request && !request.invalidated) setReadOutcome("failed");
    } finally {
      if (readRequest.current === request) {
        readRequest.current = null;
        if (request.invalidated) void refresh();
        else setProgress(null);
      }
    }
  }, [repositoryPath, stopRead]);
  useEffect(() => {
    if (!open) return;
    visible.current = true;
    const onCleanupChanged = () => {
      if (!visible.current || mutation.current) return;
      setChecksStale(true);
      // Let a scan finish, then check again. Its measurements can still be reused.
      const request = readRequest.current;
      if (request) request.invalidated = true;
      else void refresh();
    };
    window.addEventListener(WORKSPACE_CLEANUP_CHANGED_EVENT, onCleanupChanged);
    // Show identities first. Only the checked response can enable actions.
    setChecksStale(true);
    let active = true;
    let initialChecksFinished = false;
    const initialCheck = refresh();
    void initialCheck.then(() => { initialChecksFinished = true; });
    void window.api?.workspaceCleanup?.list({ repositoryPath, registryOnly: true }).then(snapshot => {
      if (active && !initialChecksFinished) {
        setData(previous => previous ?? snapshot);
      }
    }).catch(() => {});
    return () => {
      active = false;
      window.removeEventListener(WORKSPACE_CLEANUP_CHANGED_EVENT, onCleanupChanged);
      visible.current = false;
      stopRead();
      mutation.current?.abort();
    };
  }, [open, refresh, repositoryPath, stopRead]);
  const close = (next: boolean) => {
    if (!next) {
      visible.current = false;
      stopRead();
      mutation.current?.abort();
    }
    onOpenChange(next);
  };
  const stop = () => {
    if (mutation.current) {
      mutation.current.abort();
      setProgress("stopping");
    } else {
      stopRead();
      setProgress(null);
      setReadOutcome("cancelled");
    }
  };
  // A row that became blocked since it was selected leaves the selection.
  useEffect(() => {
    const blocked = new Set((data?.rows ?? []).filter((row) => !selectable(row)).map(rowKey));
    setSelected((previous) => [...previous].some((key) => blocked.has(key)) ? new Set([...previous].filter((key) => !blocked.has(key))) : previous);
    const ready = new Set((data?.subAgentWorktrees ?? []).filter(subAgentRowReady).map(subAgentRowKey));
    setSelectedSubAgents((previous) => [...previous].some((key) => !ready.has(key)) ? new Set([...previous].filter((key) => ready.has(key))) : previous);
  }, [data]);
  const groups = useMemo(() => {
    const map = new Map<string, { name: string; rows: WorkspaceCleanupRow[] }>();
    for (const row of data?.rows ?? []) {
      if (!`${row.name} ${row.branch} ${row.path} ${row.repositoryName}`.toLowerCase().includes(query.toLowerCase())) continue;
      const group = map.get(row.repositoryPath) ?? { name: row.repositoryName, rows: [] };
      group.rows.push(row); map.set(row.repositoryPath, group);
    }
    return Array.from(map.entries()).map(([path, value]) => ({ path, ...value }));
  }, [data, query]);
  const rows = groups.flatMap((group) => group.rows);
  const listRef = useRef<HTMLDivElement>(null);
  const focusApplied = useRef<string | null>(null);
  // A long list is virtualized and starts at this row; a short one is scrolled to it below.
  const focusIndex = focusWorkspaceId ? rows.findIndex((row) => row.id === focusWorkspaceId) : -1;
  // Once per target, after its row is listed: later refreshes must not move the list or the selection again.
  useEffect(() => {
    if (checksStale || !focusWorkspaceId || focusApplied.current === focusWorkspaceId) return;
    const row = groups.flatMap((group) => group.rows).find((item) => item.id === focusWorkspaceId);
    if (!row) return;
    focusApplied.current = focusWorkspaceId;
    if (selectable(row)) { setSelected(new Set([rowKey(row)])); anchor.current = rowKey(row); }
    listRef.current?.querySelector("[data-cleanup-focus]")?.scrollIntoView({ block: "center" });
  }, [checksStale, focusWorkspaceId, groups]);
  const subAgentRows = useMemo(() => (data?.subAgentWorktrees ?? NO_SUBAGENT_ROWS).filter((row) => subAgentRowMatches(row, query)), [data, query]);
  const selectedRows = (data?.rows ?? []).filter((row) => selected.has(rowKey(row)));
  const selectedSubAgentRows = (data?.subAgentWorktrees ?? NO_SUBAGENT_ROWS).filter((row) => selectedSubAgents.has(subAgentRowKey(row)) && subAgentRowReady(row));
  const toggleSubAgent = (row: SubAgentWorktreeRow) => {
    if (!subAgentRowReady(row)) return;
    setConfirming(null);
    const key = subAgentRowKey(row);
    setSelectedSubAgents((previous) => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  };
  const canSelect = (row: WorkspaceCleanupRow) => selectable(row) && !held.has(rowKey(row));
  const choose = (row: WorkspaceCleanupRow, event?: MouseEvent) => {
    // Dirty rows require an explicit save choice; other blockers remain protected.
    if (!canSelect(row)) return;
    const key = rowKey(row);
    setConfirming(null);
    setSaveChanges(false);
    setSelected((previous) => {
      const next = new Set(event?.metaKey || event?.ctrlKey || !event ? previous : []);
      if (event?.shiftKey && anchor.current) {
        const a = rows.findIndex((item) => rowKey(item) === anchor.current);
        const b = rows.findIndex((item) => rowKey(item) === key);
        for (const item of rows.slice(Math.max(0, Math.min(a, b)), Math.max(a, b) + 1)) if (ready(item) && canSelect(item)) next.add(rowKey(item));
      } else if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
    anchor.current = key;
  };
  const actionRows = (action: CleanupAction) => action === REMOVE_SUBAGENT_WORKTREES ? [] : selectedRows.filter((row) => {
    if (!canSelect(row)) return false;
    if (action === "archive") return canArchive(row);
    if (action === "restore") return canRestore(row);
    return ready(row) && (action === "deleteBranch" ? row.branchOnly && row.branchDeletable : row.archived && !row.branchOnly && !row.keptWorktree);
  });
  const formatSummary = (finished: { ok: boolean }[], total: number) => {
    const done = finished.filter((r) => r.ok).length;
    const skipped = finished.length - done;
    return finished.length < total
      ? t("cleanupDialog.progress.stopped", { done, skipped, remaining: total - finished.length })
      : t("cleanupCenter.summary", { done, skipped });
  };
  /** Confirmed removal of sub-agent worktrees; each result says what happened to that worktree. */
  const removeSubAgents = async (targets: SubAgentWorktreeRow[]) => {
    if (mutation.current || readRequest.current) return;
    const work = new AbortController();
    mutation.current = work;
    setReadOutcome(null);
    setProgress(REMOVE_SUBAGENT_WORKTREES); setConfirming(null); setResults([]); setUndo([]);
    const removed = await removeSubAgentWorktrees(window.api?.workspaceCleanup, targets, work.signal);
    notifyWorkspaceCleanupChanged();
    mutation.current = null;
    if (!visible.current) return;
    if (removed.length) setChecksStale(true);
    setSubAgentResults(removed);
    setSelectedSubAgents(new Set());
    setMessage(formatSummary(removed, targets.length));
    await refresh();
  };
  const act = async (action: WorkspaceCleanupActArgs["action"], targets: WorkspaceCleanupActArgs[] = (action === "archive" ? archivePreview : action === "delete" ? deletePreview : actionRows(action)).map((row) => ({
    action, workspaceId: row.id, repositoryPath: row.repositoryPath,
    ...(action === "archive"
      ? { confirmedCheckout: { path: row.path, branch: row.branch, linked: Boolean(row.linkedWorktree), tip: row.checkoutTip }, preserveLocalWork: !deleteBranch, saveChanges: canSaveChanges(row) && saveChanges, deleteBranch }
      : { deleteBranch, forceDeleteBranch, archivedOnly: action === "delete" }),
  })), retry = false) => {
    if (mutation.current || readRequest.current) return;
    const work = new AbortController();
    mutation.current = work;
    setReadOutcome(null);
    setProgress(action === "removeWorktree" ? "archive" : action); setConfirming(null); setSubAgentResults([]);
    if (!retry) { setResults([]); archiveRequests.current.clear(); }
    const finished: WorkspaceCleanupResult[] = [];
    const archived: WorkspaceCleanupActArgs[] = [];
    const newlyHeld = new Map<string, string>();
    for (const target of targets) {
      if (work.signal.aborted) break;
      let result: WorkspaceCleanupResult;
      try { const api = window.api?.workspaceCleanup; if (!api) throw new Error(); result = await runWorkspaceCleanupAction(api, target); }
      catch { result = { ok: false, action: target.action, workspaceId: target.workspaceId, reason: "unavailable" }; }
      finished.push(result);
      if (!result.ok && target.action === "archive" && result.reason &&
        /(?:^|,)(?:checkoutTipChanged|ownershipChanged|runningRun|runningTurn|subagentResultPending)(?:,|$)/.test(result.reason)) {
        newlyHeld.set(rowKey({ id: target.workspaceId, repositoryPath: target.repositoryPath }), result.reason);
      }
      if (target.action === "archive" && !result.ok) archiveRequests.current.set(result.workspaceId, target);
      else archiveRequests.current.delete(result.workspaceId);
      if (visible.current && result.ok && result.readOnly) setHistory({ workspaceId: target.workspaceId, repositoryPath: target.repositoryPath });
      // Restore refuses while a leftover folder occupies the path, so it gets no Undo.
      if (result.ok && result.reason !== "worktreeLeftoverFiles" && target.action === "archive") archived.push({ action: "restore", workspaceId: target.workspaceId, repositoryPath: target.repositoryPath });
    }
    let registryFailed = false;
    try { await refreshWorkspaceCleanupRegistry(); } catch { registryFailed = true; }
    notifyWorkspaceCleanupChanged();
    mutation.current = null;
    if (!visible.current) return;
    if (finished.length) setChecksStale(true);
    if (newlyHeld.size) setHeld(previous => new Map([...previous, ...newlyHeld]));
    setResults(previous => retry ? [...previous.filter(result => !finished.some(item => item.workspaceId === result.workspaceId)), ...finished] : finished);
    setUndo(previous => retry ? [...previous, ...archived] : archived);
    setSelected(new Set());
    setMessage(registryFailed ? t("cleanupCenter.unavailable") : formatSummary(finished, targets.length));
    await refresh();
  };
  const afterTrash = (row: WorkspaceCleanupRow) => {
    if (!visible.current) return;
    setResults(previous => previous.filter(result => result.workspaceId !== row.id));
    setData(previous => previous && {
      ...previous,
      rows: previous.rows.map(item => rowKey(item) === rowKey(row) ? { ...item, leftoverFiles: false } : item),
    });
  };
  const trashButton = (row: WorkspaceCleanupRow) => <LeftoverWorktreeTrashButton
    target={{ workspaceId: row.id, repositoryPath: row.repositoryPath }}
    disabled={busy}
    onTrashed={() => afterTrash(row)}
  />;
  const reasonText = workspaceCleanupReasonText;
  const workspaceName = (result: WorkspaceCleanupResult) => result.workspaceName ?? knownNames.current.get(result.workspaceId) ?? t("cleanupCenter.workspaceUnavailable");
  useEffect(() => window.api?.workspaceCleanup?.onChanged?.((event) => {
    if (event.stage === "preparing") setMessage(t("cleanupCenter.preparing", { command: event.command ?? "" }));
    if (event.stage === "preparationFailed") setMessage(t("cleanupCenter.reasons.workspacePreparationFailed"));
  }), [t]);
  const renderRow = (row: WorkspaceCleanupRow) => {
    const key = rowKey(row);
    const heldReason = held.get(key);
    const blocked = !canSelect(row);
    const reasonId = `cleanup-reason-${encodeURIComponent(key)}`;
    const reasonLine = heldReason ? reasonText(heldReason) : row.blockers.length ? row.blockers.map(reasonText).join(" · ") : row.keptWorktree ? t("cleanupCenter.worktreeKept") : row.reasons.length ? row.reasons.map(reasonText).join(" · ") : t("cleanupDialog.row.ready");
    const identity = <>
      <span className={sx(styles.truncate)}>{row.name}{row.archived ? ` · ${t("cleanupCenter.archived")}` : ""}{row.savedChanges ? ` · ${t("cleanupCenter.savedChanges")}` : ""}</span>
      <span className={sx(styles.muted, styles.truncate)}>{row.branch} · {row.path}</span>
      {row.archived && <span className={sx(styles.muted)}>{t(row.linkedWorktree || row.keptWorktree || row.leftoverFiles ? "cleanupCenter.folderRetained" : "cleanupCenter.tidy.folderRemoved")}</span>}
      <span className={sx(styles.muted)}>{reasonLine}</span>
      {/* A delegated child's workspace: whose it is, and why automatic cleanup left it. */}
      {row.subagent ? <span className={sx(styles.muted)} data-testid={`cleanup-subagent-${row.id}`}>
        {row.subagent.kept.length
          ? `${t("cleanupCenter.subagentRow", { parent: row.subagent.parentName })} · ${t("cleanupCenter.subagentKept", { reasons: row.subagent.kept.map(reasonText).join(" · ") })}`
          : t("cleanupCenter.subagentRow", { parent: row.subagent.parentName })}
      </span> : null}
    </>;
    return <div className={sx(styles.row, selected.has(key) && styles.selected, row.id === focusWorkspaceId && styles.focused)} data-testid={`cleanup-row-${row.id}`} data-cleanup-focus={row.id === focusWorkspaceId ? "" : undefined}>
      <Checkbox controlOnly xstyle={styles.checkbox} aria-label={t("cleanupDialog.row.select", { name: row.name })} aria-describedby={blocked ? reasonId : undefined} checked={selected.has(key)} disabled={selectionDisabled || blocked} onCheckedChange={() => choose(row)} />
      {blocked
        ? <div className={sx(styles.identity, styles.identityStatic)}>{identity}<span id={reasonId} className={sx(styles.srOnly)}>{t("cleanupDialog.row.blocked", { reasons: reasonLine })}</span></div>
        : <Button variant="ghost" layout="host" xstyle={styles.identity} disabled={selectionDisabled} onClick={(event) => choose(row, event)} aria-pressed={selected.has(key)}>{identity}</Button>}
      {row.leftoverFiles ? trashButton(row) : <span className={sx(withoutWorktree(row) && styles.muted, styles.size)}>{withoutWorktree(row) ? t("cleanupDialog.row.noWorktree") : row.bytes === null ? t("cleanupDialog.row.notScanned") : formatResourceBytes(row.bytes)}</span>}
    </div>;
  };
  const actionCount = (action: CleanupAction) => action === REMOVE_SUBAGENT_WORKTREES ? selectedSubAgentRows.length : actionRows(action).length;
  const removableFolders = archivePreview.filter(row => !row.linkedWorktree);
  const reclaimKnown = removableFolders.filter(row => row.bytes !== null);
  const reclaimUnknown = removableFolders.length - reclaimKnown.length;
  const archiveCanDeleteBranches = removableFolders.length === archivePreview.length &&
    archivePreview.every(row => row.checkoutTip && row.branchDeletable && row.blockers.length === 0);
  const shown = rows.length + subAgentRows.length;
  // A failed read keeps the last list under a refresh notice; a cancelled one is not an error.
  const readError = readOutcome === "failed" ? t("cleanupDialog.progress.refreshFailed") : null;
  // A first read the user cancelled has no list to keep, so it says so and offers Retry.
  const cancelledBeforeList = readOutcome === "cancelled" && data === null;
  return <><Dialog open={open} onOpenChange={close}>
    <DialogContent xstyle={styles.dialog}>
      <DialogHeader><DialogTitle>{t("cleanupCenter.title")}</DialogTitle><DialogDescription>{t("cleanupCenter.description")}</DialogDescription></DialogHeader>
      {initialRepositoryPath && <Checkbox label={t("cleanupDialog.allProjects")} checked={allProjects} disabled={busy} onCheckedChange={value => {
        setChecksStale(true);
        setSelected(new Set());
        setSelectedSubAgents(new Set());
        setData(null);
        setAllProjects(Boolean(value));
      }} />}
      <div className={sx(styles.toolbar)}>
        <Input aria-label={t("cleanupDialog.search.ariaLabel")} placeholder={t("cleanupDialog.search.placeholder")} value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className={sx(styles.actions)}>
          <AuiButton size="sm" variant="secondary" loading={progress === "disk"} disabled={busy} onClick={() => void refresh(true)}>{t("cleanupDialog.scanDiskUsage")}</AuiButton>
          <AuiButton size="sm" variant="quiet" loading={progress === "checks"} disabled={busy} onClick={() => { if (!busy) void refresh().then(ok => { if (ok) setHeld(new Map()); }); }}>{t("cleanupDialog.refreshChecks")}</AuiButton>
        </div>
      </div>
      {progress && <div className={sx(styles.actions)}>
        <p role="status" className={sx(styles.status, styles.progressText)} data-cleanup-progress="">{t(`cleanupDialog.progress.${progress}`)}</p>
        {progress !== "stopping" && <Button size="sm" variant="ghost" onClick={stop}>
          {t(progress === "disk" ? "cleanupDialog.progress.cancelScan" : progress === "checks" ? "cleanupDialog.progress.cancelChecks" : "cleanupDialog.progress.stopAfterCurrent")}
        </Button>}
      </div>}
      <div className={sx(styles.toolbar)}><Button size="sm" variant="ghost" disabled={selectionDisabled} onClick={() => { setSelected(new Set(rows.filter(row => ready(row) && canSelect(row)).map(rowKey))); setSelectedSubAgents(new Set(subAgentRows.filter(subAgentRowReady).map(subAgentRowKey))); }}>{t("cleanupCenter.selectReady")}</Button><span className={sx(styles.muted)}>{t("cleanupDialog.selectionSummary", { selected: selectedRows.length + selectedSubAgentRows.length, shown })}</span></div>
      <div ref={listRef} aria-label={t("cleanupDialog.resultsAriaLabel")} aria-busy={busy} className={sx(styles.list)}>
        {/* A failed or cancelled read offers Retry, never "no workspaces". */}
        {cancelledBeforeList ? (
          <EmptyState
            variant="plain"
            role="status"
            title={t("cleanupDialog.progress.cancelled")}
            description={t("cleanupDialog.progress.cancelledBeforeList")}
            action={{ children: t("common:actions.retry"), onClick: () => void refresh() }}
          />
        ) : <AsyncBoundary
          // Before the first read finishes there is nothing yet: that is pending, not an empty list.
          state={panelLoadState({ data, loaded: data !== null, loading: progress === "checks" || progress === "disk" || (data === null && readOutcome === null), error: readError })}
          onRetry={() => void refresh()}
          isEmpty={() => shown === 0}
          emptyState={(
            <EmptyState
              variant="plain"
              title={t(query.trim() ? "cleanupDialog.emptyMatch.title" : "cleanupDialog.emptyNone.title")}
              description={t(query.trim() ? "cleanupDialog.emptyMatch.description" : "cleanupDialog.emptyNone.description")}
            />
          )}
        >
          {() => <>
            {rows.length > 80 ? <GroupedVirtuoso initialTopMostItemIndex={focusIndex > 0 ? { index: focusIndex, align: "center" } : 0} groupCounts={groups.map((group) => group.rows.length)} groupContent={(index) => <div className={sx(styles.heading)}>{groups[index]?.name}</div>} itemContent={(index) => rows[index] ? renderRow(rows[index]) : null} /> : groups.map((group) => <section key={group.path}><div className={sx(styles.heading)}>{group.name}</div>{group.rows.map((row) => <div key={rowKey(row)}>{renderRow(row)}</div>)}</section>)}
            <SubAgentWorktreeSection rows={subAgentRows} selected={selectedSubAgents} busy={selectionDisabled} onToggle={toggleSubAgent} />
          </>}
        </AsyncBoundary>}
      </div>
      {/* Hide actions with nothing to act on, as the Bridge selection bar does. */}
      <div className={sx(styles.footer)} data-cleanup-footer="">
        {([["reversible", REVERSIBLE_ACTIONS], ["destructive", DESTRUCTIVE_ACTIONS]] as const).map(([kind, actions]) => actions.some((action) => actionCount(action) > 0) ? <div key={kind} role="group" aria-label={t(kind === "reversible" ? "cleanupCenter.reversibleActions" : "cleanupCenter.destructiveActions")} className={sx(styles.actions)}>
          {actions.filter((action) => actionCount(action) > 0).map((action) => <Button key={action} size="sm" variant={kind === "destructive" ? "destructive" : "secondary"} disabled={selectionDisabled} onClick={() => { setSaveChanges(false); setDeleteBranch(false); setForceDeleteBranch(false); if (action === "archive") setArchivePreview(actionRows(action)); if (action === "delete") setDeletePreview(actionRows(action)); if (action === "restore") void act(action); else setConfirming(action); }}>{t(`cleanupCenter.actions.${action}`, { count: actionCount(action) })}</Button>)}
        </div> : null)}
      </div>
      {readOutcome === "cancelled" && data && <p role="status" className={sx(styles.status)}>{t("cleanupDialog.progress.cancelled")}</p>}
      {checksStale && data && readOutcome && <p className={sx(styles.status)}>{t("cleanupDialog.progress.stale")}</p>}
      {message && <p role={progress || readOutcome === "cancelled" ? undefined : "status"} className={sx(styles.status)}>{message}{undo.length > 0 && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act("restore", undo)}>{t("cleanupCenter.undo")}</Button>}</p>}
      <SubAgentRemovalResults results={subAgentResults} />
      {results.some((result) => !result.ok || result.reason) && <div className={sx(styles.recent)}>{results.filter((r) => !r.ok || r.reason).map((result, index) => {
        const target = archiveRequests.current.get(result.workspaceId);
        const reason = result.reason ?? "unavailable";
        if (!target) {
          const row = data?.rows.find(item => item.id === result.workspaceId);
          return <div className={sx(styles.toolbar)} key={index}>
            <span className={sx(styles.status)}>{workspaceName(result)} · {reasonText(reason)}</span>
            {reason === "worktreeLeftoverFiles" && row && (row.leftoverFiles || checksStale) && trashButton(row)}
          </div>;
        }
        const row = data?.rows.find(item => item.id === target.workspaceId && item.repositoryPath === target.repositoryPath);
        return <div key={result.workspaceId}>
          <p className={sx(styles.status)}>{workspaceName(result)}</p>
          <WorkspaceArchiveRecovery
            reason={reason}
            path={row?.path}
            busy={busy}
            retry={held.has(rowKey({ id: target.workspaceId, repositoryPath: target.repositoryPath })) ? undefined : () => { void act("archive", [target], true); }}
            keep={() => { void act("archive", [{ ...target, keepWorktree: true, saveChanges: false }], true); }}
            force={() => { void act("archive", [{ ...target, force: true }], true); }}
          />
        </div>;
      })}</div>}
      <CollapsibleRoot open={recentOpen} onOpenChange={setRecentOpen} data-cleanup-recent="">
        <CollapsibleTrigger render={<AuiButton type="button" size="sm" variant="quiet" flushInline />} data-cleanup-recent-toggle="">
          <ChevronRight aria-hidden className={sx(disclosureChevron.base, recentOpen && disclosureChevron.openQuarter)} />
          {t("cleanupCenter.recent")}
        </CollapsibleTrigger>
        <CollapsiblePanel><div className={sx(styles.recent)}>
        {data?.recent.map((item, index) => {
          const row = data.rows.find(row => row.id === item.workspaceId && row.repositoryPath === item.repositoryPath);
          const reason = item.reason === "worktreeLeftoverFiles" && row && !row.leftoverFiles ? null : item.reason;
          return <div key={index} className={sx(styles.toolbar)}>
            <span className={sx(styles.muted)}>
              {formatDate(item.at, { dateStyle: "short", timeStyle: "short" })} · {workspaceName(item)} · {item.ok && !reason ? t("cleanupCenter.completed") : reasonText(reason ?? "unavailable")}
              {item.sensitiveFilesSkipped ? ` · ${t("cleanupCenter.sensitiveFilesSkipped", { count: item.sensitiveFilesSkipped })}` : null}
            </span>
            {reason === "worktreeLeftoverFiles" && row?.leftoverFiles ? trashButton(row) :
              item.ok && (item.action === "archive" || item.action === "removeWorktree") && !row?.leftoverFiles &&
              <Button size="sm" variant="ghost" disabled={selectionDisabled} onClick={() => void act("restore", [{ action: "restore", workspaceId: item.workspaceId, repositoryPath: item.repositoryPath }])}>{t("cleanupCenter.restore")}</Button>}
          </div>;
        })}
      </div></CollapsiblePanel>
      </CollapsibleRoot>
    </DialogContent>
  </Dialog><Dialog open={confirming !== null} onOpenChange={(next) => { if (!next) setConfirming(null); }}>
    <DialogContent showCloseButton={false} initialFocus={() => cancelRef.current} onKeyDown={(event) => { if (event.key === "Enter" && (confirming === "delete" || confirming === REMOVE_SUBAGENT_WORKTREES)) { event.preventDefault(); event.stopPropagation(); } }}>
      <DialogHeader><DialogTitle>{t(confirming === "archive" ? "cleanupCenter.archiveTitle" : "cleanupCenter.confirm")}</DialogTitle><DialogDescription>{t(confirming === "archive" ? "cleanupCenter.archiveConfirm" : confirming === "delete" ? "cleanupCenter.deleteConfirm" : confirming === REMOVE_SUBAGENT_WORKTREES ? "cleanupCenter.subAgents.confirm" : "cleanupCenter.branchConfirm")}</DialogDescription></DialogHeader>
      {confirming === "archive" && <WorkspaceArchivePreview rows={archivePreview} warning={archiveWarning} close={() => { setConfirming(null); close(false); }} />}
      {confirming === "archive" && removableFolders.length > 0 && <p className={sx(styles.status)}>
        {reclaimKnown.length ? t("cleanupCenter.reclaimEstimate", { size: formatResourceBytes(reclaimKnown.reduce((sum, row) => sum + (row.bytes ?? 0), 0)) }) : null}
        {reclaimKnown.length > 0 && reclaimUnknown > 0 && " · "}
        {reclaimUnknown > 0 && t("cleanupCenter.reclaimUnknown", { count: reclaimUnknown })}
      </p>}
      {/* The targets, named the way their rows are: the name, then the branch and path. */}
      <ul className={sx(styles.confirmList)} data-cleanup-confirm-targets="">
        {confirming && (confirming === "archive" ? archivePreview : confirming === "delete" ? deletePreview : actionRows(confirming)).map((row) => <li key={rowKey(row)} className={sx(styles.confirmItem)}>
          <span className={sx(styles.confirmName)}>{row.repositoryName} · {row.name}{confirming === "archive" && row.linkedWorktree && <> · {t("cleanupCenter.worktreeKept")}</>}</span>
          <span className={sx(styles.muted)}>{row.branch} · {row.path}</span>
        </li>)}
        {confirming === REMOVE_SUBAGENT_WORKTREES && selectedSubAgentRows.map((row) => <li key={subAgentRowKey(row)} className={sx(styles.confirmItem)}>
          <span className={sx(styles.confirmName)}>{row.name}</span>
          <span className={sx(styles.muted)}>{row.branch ?? t("cleanupCenter.subAgents.detached")} · {row.path}</span>
        </li>)}
      </ul>
      {confirming === "archive" && !archiveWarning && archivePreview.some(canSaveChanges) && <Checkbox label={t("cleanupCenter.saveChanges")} description={t("cleanupCenter.saveChangesDescription")} checked={saveChanges} onCheckedChange={(value) => setSaveChanges(Boolean(value))} />}
      {confirming === "archive" && !archiveWarning && archiveCanDeleteBranches && <Checkbox label={t("cleanupCenter.alsoDeleteBranch")} description={t("cleanupCenter.tidy.branchDeletionDescription")} checked={deleteBranch} onCheckedChange={value => setDeleteBranch(Boolean(value))} />}
      {confirming === "delete" && deletePreview.every((row) => row.branchDeletable) && <Checkbox label={t("cleanupCenter.alsoDeleteBranch")} checked={deleteBranch} onCheckedChange={(value) => setDeleteBranch(Boolean(value))} />}
      {confirming === "delete" && <Checkbox label={t("cleanupCenter.forceDeleteBranch")} checked={forceDeleteBranch} onCheckedChange={(value) => { setForceDeleteBranch(Boolean(value)); if (value) setDeleteBranch(true); }} />}
      <div className={sx(styles.actions)}><Button ref={cancelRef} variant="secondary" onClick={() => setConfirming(null)}>{t("common:actions.cancel")}</Button>
        {!archiveWarning && <Button variant={confirming === "archive" && archivePreview.every(row => row.linkedWorktree) ? "secondary" : "destructive"}
          xstyle={confirming === "archive" && archivePreview.some(row => !row.linkedWorktree) && styles.removeFolder}
          disabled={selectionDisabled || (confirming === "archive" && archivePreview.some(canSaveChanges) && !saveChanges)}
          onClick={() => { if (confirming === REMOVE_SUBAGENT_WORKTREES) void removeSubAgents(selectedSubAgentRows); else if (confirming) void act(confirming); }}>
          {confirming === "archive" && <Archive aria-hidden />}
          {confirming === "archive"
            ? t(removableFolders.length ? "cleanupCenter.removeFolders" : "cleanupCenter.archiveLinks", { count: removableFolders.length || archivePreview.length })
            : t(confirming === "delete" ? "cleanupCenter.deleteHistory" : confirming === "deleteBranch" ? "cleanupCenter.deleteLocalBranches" : "cleanupCenter.removeFolders", { count: actionCount(confirming ?? "archive") })}
        </Button>}
      </div>
    </DialogContent>
  </Dialog>{history && <WorkspaceArchivedHistory {...history} onClose={() => setHistory(null)} />}</>;
}
