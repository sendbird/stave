import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { useTarsDraftStore } from "@/store/tars-draft-store";
import type { TarsReviewNote } from "@/lib/tars/review-notes";
import { TARS_MESSAGE_MAX_CHARS, TARS_DEFAULT_MAX_TURNS } from "@/lib/tars/types";
import { TarsCleanupDialog } from "./TarsBatchCard";
import { TarsActivityPanel } from "./TarsActivityView";
import { collectTarsAgentRequests, orderTarsDock } from "@/lib/tars/agent-requests";
import { tarsRequestSource } from "./TarsAgentRequestCard";
import { describeTarsDecisionSubject } from "./TarsDecisionCard";
import { requestOption } from "./TarsDecisionDock";
import { navigateTarsOpen, openTarsTask, resetTarsTaskOpen, useTarsOpenRequests, useTarsTaskOpenLifecycle } from "./use-tars-open";
import { TarsAllowRulesProvider } from "./TarsAllowRules";
import { ReportArtifactPreviewProvider } from "@/components/agent-runs/ReportArtifactLink";
import { Alert } from "@/components/aui/components/Alert";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { matchesKeybinding } from "@/lib/keybindings/keybinding-registry";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ListTodo, Minimize2, Settings, X } from "lucide-react";
import { TarsHeaderMenu } from "./TarsHeaderMenu";
import { TarsMark } from "./TarsMark";
import { useTranslation } from "@/i18n";
import { Button } from "@/components/ui";
import { textWrap } from "@/components/aui/recipes/text-wrap";
import { sx } from "@/components/aui/utils/stylex";
import { GlobalPageHeader } from "@/components/system/GlobalPageHeader";
import { panelBarStyles } from "@/components/layout/panel-bar.constants";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useAppStore } from "@/store/app.store";
import { useBridgeAttention } from "@/store/bridge-attention-store";
import { openAgentProgress } from "@/store/agent-progress-panel-store";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { openBridgeAt } from "@/store/bridge-focus-store";
import { publishTarsSnapshot } from "@/store/tars-snapshot-store";
import type { TarsFollowUpState, TarsResponsibility } from "@/lib/tars/types";
import {
  tarsConfirmationRequestId, type TarsActInput, type TarsActResult, type TarsAnswerInput, type TarsDismissInput, type TarsControlOperation, type TarsConversationSettings, type TarsQueueMove,
  type TarsQueueMoveSource,
} from "@/lib/tars/conversation";
import { tarsQueueOf } from "@/lib/tars/queue-order";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { buildTarsFlow, isAppliedDelegateReceipt, tarsRunOf } from "@/lib/tars/flow-model";
import { buildTarsTray, tarsTrayNextFollowUpChange, tarsTrayStatus, type TarsTrayDecision } from "@/lib/tars/tray-model";
import { buildTarsRuntimeHints } from "@/lib/tars/runtime-hints";
import { tarsRunIds } from "@/lib/tars/continuation";
import { buildTarsOutputs } from "@/lib/tars/outputs-model";
import { projectTarsDecisions, tarsUnverifiedDecisionId } from "@/lib/tars/decisions";
import { isTarsSideViewEscape, selectNewTarsShowRequests, settleTarsShowRequest, tarsSideViewPlacement, type TarsPendingShow, type TarsSideViewTarget } from "@/lib/tars/side-view";
import { useTars } from "./use-tars";
import { useTarsConversation } from "./use-tars-conversation";
import { useTarsTrayPinned } from "./use-tars-tray-pinned";
import { tarsStyles as styles } from "./tars.styles";
import { tarsTrayStyles as trayStyles } from "./tars-tray.styles";
import { TarsConversation, type TarsConversationController, type TarsFlowContext } from "./TarsConversation";
import { TarsSideView } from "./TarsSideView";
import type { TarsBriefLoader } from "./use-tars-brief";
import { TarsBlockedNextSteps } from "./TarsBlockedNextSteps";
import { TarsResultProvider } from "./TarsResultCard";
import { useTarsExecutionPath, useTarsRunDetails } from "./use-tars-run-details";
import { TarsSettings } from "./TarsSettings";
import { TarsOutputsButton, TarsQuickAnswer, TarsTray, TarsTrayGroupingButton, TarsTrayStatusNote, TarsTrayToggle, type TarsTrayActions } from "./TarsTray";
import { TarsRecordOpenTaskContext } from "./TarsRecord";
import { tarsTaskOpens } from "@/lib/tars/card-view";
import { useTarsPublish } from "./use-tars-publish";
import { TarsPublishEntry } from "./TarsPublishEntry";
import { TarsRunningStrip } from "./TarsLiveProgress";
import { isTarsWorkRunning } from "@/lib/tars/live-progress";
import { isTarsResponsibilityTerminal } from "@/lib/tars/attention";
import { ConfirmDialog } from "@/components/layout/ConfirmDialog";
import { TARS_ENDS_QUEUED_MESSAGES } from "@/lib/tars/types";
import { CONTROL_LABEL } from "./TarsWorkCard";
import { tarsControlFailureKey, tarsControlReasonKey } from "@/lib/tars/control-reasons";
import { listAgents } from "@/lib/agents/library";
import { getAgentDisplayName } from "@/lib/agents/display";
import { isTarsTrayPinned, normalizeTarsClearScopes, tarsWorkResetPlan, type TarsViewSettings } from "@/lib/tars/clearing";
import { isTarsNewProfile } from "@/lib/tars/default-instructions";
import { buildTarsSuggestions } from "@/lib/tars/suggestions";
import { tarsSuggestionFacts } from "@/lib/tars/suggestion-generation";
import { normalizeAppLocale } from "@/i18n";
import { useTarsSuggestions } from "./use-tars-suggestions";
import type { TarsConversationSuggestions } from "./TarsConversation";
import type { TarsClearCounts } from "./TarsClear";
import { useTarsClear } from "./use-tars-clear";
import type { TarsTrayClearing } from "./TarsTray";
import { focusTarsTrayLane, TarsStartContext, type TarsStartInfo } from "./TarsStart";
import { buildTarsStartCounts, listTarsStartRepositories } from "@/lib/tars/start";
import { scopedTarsBridge, tarsSnapshotForProfile } from "@/lib/tars/profile-view";
import { TARS_DEFAULT_PROFILE_ID, tarsProfileSettings, type TarsProfile } from "@/lib/tars/profiles";
import { TARS_DEFAULT_AUTONOMY } from "@/lib/tars/autonomy";
import { refreshTarsProfiles, useActiveTarsProfile } from "@/store/tars-profiles-store";
import { TarsProfilePanels, TarsProfileTitle, openTarsProfileEditor } from "./TarsProfileSwitcher";
import { tarsProfileStyles as profileStyles } from "./tars-profiles.styles";

const NO_RESPONSIBILITIES: TarsResponsibility[] = [];
/** The header indicator's button: the tray's own opener. */
function trayIndicator() {
  return document.querySelector("[data-testid='tars-view'] [data-tars-tray-indicator]")?.closest("button") ?? null;
}
/** The button that lists the outputs, while the tray that holds it is on screen. */
function outputsButton() {
  return document.querySelector("[data-testid='tars-view'] [data-tars-outputs-button]")?.closest("button") ?? null;
}

/**
 * The time follow-up lines are judged at. It moves when the host reports new
 * follow-ups and again when the next shown time arrives, so a next check or
 * a deferral never stays on screen after its time.
 */
function useFollowUpClock(followUps: readonly TarsFollowUpState[] | undefined) {
  const [tick, setTick] = useState(0);
  // Recomputed on purpose whenever the follow-ups or the timer change.
  const now = useMemo(() => new Date().toISOString(), [followUps, tick]);
  useEffect(() => {
    const next = tarsTrayNextFollowUpChange(followUps ?? [], now);
    if (!next) return;
    const timer = setTimeout(() => setTick((value) => value + 1), Math.max(0, Date.parse(next) - Date.now()) + 250);
    return () => clearTimeout(timer);
  }, [followUps, now]);
  return now;
}

/**
 * The panel of one profile. Switching profiles mounts a new panel, so the
 * conversation, the tray, the composer's draft and every open view are the
 * new profile's and nothing of the previous one stays on screen.
 */
export function TarsView() {
  const profile = useActiveTarsProfile();
  return <ReportArtifactPreviewProvider>
    <TarsViewContent key={profile?.id ?? TARS_DEFAULT_PROFILE_ID} profile={profile} />
    <TarsProfilePanels bridge={typeof window !== "undefined" ? window.api?.tars : undefined} activeId={profile?.id ?? null} />
  </ReportArtifactPreviewProvider>;
}

function TarsViewContent({ profile }: { profile: TarsProfile | null }) {
  const { t, i18n } = useTranslation(["shell"]);
  const close = useAppStore((state) => state.closeTars);
  const appSettings = useAppStore((state) => state.settings);
  const agentNames = useMemo(() => new Map(listAgents({ custom: appSettings.customAgents, activeOnly: false })
    .map((agent) => [agent.id, getAgentDisplayName(agent)])), [appSettings.customAgents]);
  const availability = useAppStore((state) => state.providerAvailability);
  // The tray reads Bridge's own rows and runs, so its "needs you" can never disagree with Bridge.
  const attentionItems = useBridgeAttention((snapshot) => snapshot.items);
  const bridgeRuns = useBridgeAgentRunsStore((state) => state.details);
  const sharedApi = typeof window !== "undefined" ? window.api?.tars : undefined;
  const profileId = profile?.id;
  // Every call from this panel names its profile; the bridge itself is shared by all of them.
  const api = useMemo(() => sharedApi && profileId ? scopedTarsBridge(sharedApi, profileId) : sharedApi, [profileId, sharedApi]);
  const { snapshot: shared, readFailed, error: commandError, busy, command, refresh, dismissError } = useTars(api);
  // The shared snapshot holds every profile's work (Bridge and the sidebar read all of it); this panel shows its own.
  const snapshot = useMemo(() => shared && profileId ? tarsSnapshotForProfile(shared, profileId) : shared, [profileId, shared]);
  const conversation = useTarsConversation(api);
  const name = profile?.name ?? shared?.identity.name ?? t("shell:tars.title");
  const { ref: viewRef, pinned, size } = useTarsTrayPinned();
  const controller = useRef<TarsConversationController>(null);
  // The side view is view-only: opening, switching and closing are never recorded in the conversation.
  const [side, setSide] = useState<{ target: TarsSideViewTarget; takeFocus: boolean } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const openerInOutputs = useRef(false);
  const shown = useRef<ReadonlySet<string> | null>(null);
  const pendingShow = useRef<TarsPendingShow | null>(null);
  const trayId = useId();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  // Showing or folding the tray is view-only: never recorded in the conversation.
  const [pinnedTrayOpen, setPinnedTrayOpen] = useState(true);
  const clearTraySearch = useRef<(() => void) | null>(null);
  const [trayPopoverOpen, setTrayPopoverOpen] = useState(false);
  const [trayGrouped, setTrayGrouped] = useState(false);
  useEffect(() => {
    if (!pinned && !trayPopoverOpen) setTrayGrouped(false);
  }, [pinned, trayPopoverOpen]);
  // Collapsing a pinned tray releases its live card subscriptions. Restore the position on return.
  const trayMemory = useRef<import("./TarsTray").TrayMemory | null>(null);
  const [requestError, setRequestError] = useState<"busy" | "missing" | "draft" | null>(null);
  const { failedTask, openingTask } = useTarsTaskOpenLifecycle(snapshot?.responsibilities);
  const [navigationError, setNavigationError] = useState(false);
  // A retried click keeps its request ID, so a lost acknowledgement cannot apply twice.
  const [controlNotice, setControlNotice] = useState<TarsActResult["record"] | null>(null);
  const [handoff, setHandoff] = useState<{ input: Omit<TarsActInput, "source">; key?: string; title: string; count: number } | null>(null);
  const clicks = useRef(new Map<string, string>());
  // What the last queue move did, for screen readers; the record line says it in the conversation too.
  const [queueNotice, setQueueNotice] = useState("");
  // The conversation's reasoning model and account. Execution has no pin here, so delegated work routes automatically.
  const initialSettings = useMemo<TarsConversationSettings>(() => {
    const providerId = availability.codex || !availability["claude-code"] ? "codex" : "claude-code";
    return { providerId, model: providerId === "codex" ? appSettings.modelCodex : appSettings.modelClaude, maxTurns: TARS_DEFAULT_MAX_TURNS, runtimeHints: buildTarsRuntimeHints(providerId, appSettings) };
  }, [appSettings, availability]);
  const responsibilities = snapshot?.responsibilities ?? NO_RESPONSIBILITIES;
  const runs = useTarsRunDetails(responsibilities, bridgeRuns);
  const cleared = snapshot?.cleared;
  const outputs = useMemo(() => buildTarsOutputs({ responsibilities, runs, cleared: cleared?.outputs }), [cleared?.outputs, responsibilities, runs]);
  const sideRow = side ? responsibilities.find((row) => row.id === side.target.responsibilityId) : undefined;
  const sideCwd = useTarsExecutionPath(sideRow);
  const followUpNow = useFollowUpClock(snapshot?.followUps);
  const tray = useMemo(() => buildTarsTray({ responsibilities, attentionItems, runs, pendingDecisions: snapshot?.pendingDecisions,
    followUps: snapshot?.followUps, now: followUpNow, clearedDone: cleared?.done }),
    [attentionItems, cleared?.done, responsibilities, runs, snapshot?.pendingDecisions, snapshot?.followUps, followUpNow]);
  const error = readFailed ? t(snapshot ? "shell:tars.snapshotStale" : "shell:tars.snapshotFailed") : commandError;
  const trayStatus = tarsTrayStatus({ bridge: Boolean(api), snapshot, error: readFailed ? error : null });
  const workspaces = useAppStore((state) => state.workspaces);
  const records = conversation.conversation?.records;
  const rowOf = useCallback((id: string) => responsibilities.find((row) => row.id === id), [responsibilities]);
  const workspaceNameOf = useCallback((id: string) => workspaces.find((workspace) => workspace.id === id)?.name, [workspaces]);
  /** Opens the side view and remembers what opened it, so closing returns focus there. */
  const openSide = useCallback((target: TarsSideViewTarget, takeFocus = true) => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // An opener in the narrow tray's popover goes away as the popover closes; its indicator stands in for it.
    // Opened by words, nothing was pressed: closing returns focus to the composer.
    opener.current = !takeFocus ? null : active?.closest("[role='dialog']") ? trayIndicator() : active;
    // An output's row goes away with its list; the list's button stands in for it while the tray is pinned.
    openerInOutputs.current = takeFocus && Boolean(active?.closest("[data-tars-outputs-panel]"));
    setTrayPopoverOpen(false);
    setSide({ target, takeFocus });
  }, []);
  const closeSide = useCallback(() => {
    setSide(null);
    const fromOutputs = openerInOutputs.current;
    const back = opener.current;
    opener.current = null;
    openerInOutputs.current = false;
    // An opener that has gone since (or is hidden), or none at all, hands focus to the composer.
    requestAnimationFrame(() => {
      const outputs = fromOutputs ? outputsButton() : null;
      if (outputs?.checkVisibility()) outputs.focus();
      else if (back?.isConnected && back.checkVisibility()) back.focus();
      else controller.current?.focusComposer();
    });
  }, []);
  // "Show me the report": a show action the host admitted opens the side view once; reading the conversation again never replays it.
  const receipts = conversation.conversation?.receipts;
  const openActivity = useCallback(() => setActivityOpen(true), []);
  const navigationFailed = useCallback(() => setNavigationError(true), []);
  useTarsOpenRequests(receipts, responsibilities, Boolean(snapshot), openActivity, navigationFailed);
  useEffect(() => {
    if (!receipts) return;
    const { requests, seen } = selectNewTarsShowRequests(receipts, shown.current);
    shown.current = seen;
    // A show can arrive before the snapshot that holds its responsibility: it waits for that snapshot, briefly, instead of being dropped.
    const settled = settleTarsShowRequest({ pending: pendingShow.current, incoming: requests.at(-1) ?? null,
      responsibilityIds: snapshot ? new Set(responsibilities.map((row) => row.id)) : null, now: Date.now() });
    pendingShow.current = settled.pending;
    if (settled.open) openSide(settled.open, false);
  }, [openSide, receipts, responsibilities, snapshot]);
  // A responsibility that left the snapshot takes its side view with it.
  useEffect(() => { if (side && snapshot && !sideRow) setSide(null); }, [side, sideRow, snapshot]);
  const flows = useMemo<TarsFlowContext>(() => ({
    flowFor: (receipt) => {
      if (!isAppliedDelegateReceipt(receipt)) return null;
      const row = responsibilities.find((candidate) => candidate.id === receipt.responsibilityId);
      return buildTarsFlow({ receipt, row, run: tarsRunOf(row, runs) });
    },
    onShowInBridge: openBridgeAt,
    onOpenSide: openSide,
  }), [openSide, responsibilities, runs]);
  // The work that actually runs now, oldest first, for the composer band; queued, paused and waiting work is not in it.
  const running = useMemo(() => responsibilities.filter(isTarsWorkRunning).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((row) => ({ row, run: tarsRunOf(row, runs) })), [responsibilities, runs]);
  const decisions = useMemo(() => conversation.conversation && snapshot ? projectTarsDecisions({ messages: conversation.conversation.messages,
    receipts: conversation.conversation.receipts, records: conversation.conversation.records, answers: conversation.conversation.answers ?? [],
    activity: conversation.conversation.activity, responsibilities }) : [], [conversation.conversation, responsibilities, snapshot]);
  async function open(row: TarsResponsibility) {
    if (row.taskId) await openTarsTask({ responsibilityId: row.id, repositoryPath: row.repositoryPath, taskId: row.taskId, workspaceId: row.executionWorkspaceId ?? row.workspaceId }, responsibilities);
  }
  const openRequestTask = (target: { responsibilityId: string; taskId: string; workspaceId: string }) => {
    const row = rowOf(target.responsibilityId);
    if (row) void openTarsTask({ responsibilityId: row.id, repositoryPath: row.repositoryPath, taskId: target.taskId, workspaceId: target.workspaceId }, responsibilities);
  };
  async function submit(input: Omit<TarsActInput, "source">, key?: string) {
    if (key) clicks.current.set(key, input.requestId);
    await command(async (bridge) => {
      try {
        const result = await bridge.act({ ...input, source: "click" });
        if (key && result.record.status !== "pending") clicks.current.delete(key);
        setControlNotice(result.record.status === "applied" ? null : result.record);
        return result.snapshot;
      } catch (cause) { throw new Error(t(tarsControlFailureKey(cause))); }
    });
    void conversation.refresh();
  }
  // A direct Work control can also cancel instructions waiting for the task.
  // Keep the original revision and request ID through the confirmation.
  function requestControl(input: Omit<TarsActInput, "source">, key?: string) {
    if (TARS_ENDS_QUEUED_MESSAGES.has(input.operation)) {
      const open = records?.filter(({ action, delivery }) => action.kind === "control" &&
        action.responsibilityId === input.responsibilityId && (delivery?.status === "queued" || delivery?.status === "delivering"));
      if (open?.length || (input.operation === "cancel" && key !== undefined)) {
        setTrayPopoverOpen(false);
        setHandoff({ input, key, title: rowOf(input.responsibilityId)?.title ?? input.responsibilityId, count: open?.length ?? 0 });
        return;
      }
    }
    void submit(input, key);
  }
  function act(row: TarsResponsibility, operation: TarsControlOperation) {
    const key = `${row.id}:${row.revision}:${operation}`;
    const requestId = clicks.current.get(key) ?? crypto.randomUUID();
    requestControl({ requestId, responsibilityId: row.id, expectedRevision: row.revision, operation }, key);
  }
  /**
   * Moves queued work through the host's reprioritize path. An unchanged
   * retry reuses its request ID, so a lost reply applies once; the result is
   * announced, and focus returns to the card's grip or menu when the move
   * took the focused control out of the document.
   */
  async function moveInQueue(row: TarsResponsibility, move: TarsQueueMove, source: TarsQueueMoveSource) {
    const key = `${row.id}:${row.revision}:${move.direction}:${move.relativeTo ?? ""}:${source}`;
    const requestId = clicks.current.get(key) ?? crypto.randomUUID();
    clicks.current.set(key, requestId);
    const active = document.activeElement;
    const focusGrip = active instanceof HTMLElement && active.dataset.tarsQueueGrip === row.id;
    let result: TarsActResult | null = null;
    const done = await command(async (bridge) => {
      if (!bridge.reprioritize) throw new Error(t("shell:tars.controlReasons.unknown"));
      try { result = await bridge.reprioritize({ requestId, responsibilityId: row.id, expectedRevision: row.revision, move, source }); return result.snapshot; }
      catch (cause) { throw new Error(t(tarsControlFailureKey(cause))); }
    });
    void conversation.refresh();
    const settled = result as TarsActResult | null;
    if (done && settled?.record.status !== "pending") clicks.current.delete(key);
    if (settled?.record.status === "pending") { setControlNotice(settled.record); return; }
    if (settled) setControlNotice(null);
    if (settled) {
      const queue = tarsQueueOf(settled.snapshot.responsibilities);
      const text = settled.record.status === "applied"
        ? t("shell:tars.tray.reorder.moved", { title: row.title, position: queue.findIndex((entry) => entry.id === row.id) + 1, total: queue.length })
        : t("shell:tars.tray.reorder.refused", { title: row.title, reason: t(tarsControlReasonKey(settled.record.reason)) });
      // The same words twice would not be read again; a trailing no-break space makes the second one a change.
      setQueueNotice((current) => current === text ? `${text}\u00a0` : text);
    }
    if (source === "drag") return;
    // Two frames: the reordered tray has rendered by then.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const id = CSS.escape(row.id);
      (document.querySelector<HTMLElement>(focusGrip ? `[data-tars-queue-grip="${id}"]` : `[data-tars-more-actions="${id}"]`)
        ?? document.querySelector<HTMLElement>(`[data-tars-card="${id}"] button`))?.focus();
    }));
  }
  /** Confirms a proposed control at the revision it was proposed for; its request ID makes it apply once, from the tray or the message. */
  function confirmDecision(decision: TarsTrayDecision) {
    requestControl({ requestId: tarsConfirmationRequestId(decision.messageId, decision.actionIndex), responsibilityId: decision.responsibilityId,
      expectedRevision: decision.expectedRevision, operation: decision.operation });
  }
  /** A card's answer: its decision id makes a retry apply once; the snapshot is read again so Bridge and the tray follow. */
  async function answer(input: TarsAnswerInput) {
    const result = await conversation.answer(input);
    void refresh();
    return result;
  }
  /** A card's Dismiss: the decision leaves Bridge and the tray, so the snapshot is read again like after an answer. */
  const dismissDecision = conversation.dismiss ? async (input: TarsDismissInput) => {
    const result = await conversation.dismiss!(input);
    void refresh();
    return result;
  } : undefined;
  // Publish cards: Tars's own proposals in the conversation, and the one card "Create draft PR" opens at its end.
  const publishing = useTarsPublish({ bridge: api, conversation: conversation.conversation, responsibilities: snapshot ? responsibilities : null,
    refresh: () => { void refresh(); void conversation.refresh(); }, focusComposer: () => controller.current?.focusComposer() });
  const openPublish = publishing.available ? (row: TarsResponsibility) => { setTrayPopoverOpen(false); publishing.openCard(row); } : undefined;
  // What a clear would hide now: settled messages, and ended work that is not waiting on a draft PR.
  const waitingPublish = useMemo(() => new Set(publishing.context.proposals.filter((view) => view.state === "waiting").map((view) => view.responsibilityId)),
    [publishing.context.proposals]);
  // A Work reset's plan, read from the same rule the host applies (`tarsWorkResetPlan`).
  const workPlan = useMemo(() => tarsWorkResetPlan(responsibilities), [responsibilities]);
  const clearCounts = useMemo<TarsClearCounts>(() => {
    const clearable = (row: TarsResponsibility) => isTarsResponsibilityTerminal(row) && !isTarsTrayPinned(row, waitingPublish);
    return {
      conversation: (conversation.conversation?.messages ?? []).filter((message) => message.state !== "queued" && message.state !== "reasoning").length,
      done: tray.lanes.done.filter((card) => clearable(card.row)).length,
      outputs: new Set(outputs.filter((output) => { const row = rowOf(output.responsibilityId); return row && clearable(row); }).map((output) => output.responsibilityId)).size,
      work: workPlan.stop.length,
      kept: workPlan.kept.length,
    };
  }, [conversation.conversation?.messages, outputs, rowOf, tray.lanes.done, waitingPublish, workPlan]);
  const announce = useCallback((text: string) => setQueueNotice((current) => current === text ? `${text}\u00a0` : text), []);
  const clearing = useTarsClear({ bridge: api, conversation: conversation.conversation, counts: clearCounts, announce,
    refresh: () => { void refresh(); void conversation.refresh(); } });
  // Hidden outputs count only ended work that produced some: a clear also archives ended work with none, which hides nothing.
  const hiddenOutputs = useMemo(() => {
    const ids = new Set(cleared?.outputs ?? []);
    return new Set(buildTarsOutputs({ responsibilities: responsibilities.filter((row) => ids.has(row.id)), runs }).map((output) => output.responsibilityId)).size;
  }, [cleared?.outputs, responsibilities, runs]);
  const laneClearing = (scope: "done" | "outputs") => {
    const latest = clearing.latest(scope);
    return { clearable: clearCounts[scope], hidden: scope === "done" ? cleared?.done.length ?? 0 : hiddenOutputs,
      onUndo: latest ? () => void clearing.undo(latest.requestId) : null, error: clearing.errors.get(scope) ?? (latest ? clearing.errors.get(latest.requestId) : null) ?? null };
  };
  const trayClearing: TarsTrayClearing | undefined = clearing.available ? { busy: clearing.busy, done: laneClearing("done"), outputs: laneClearing("outputs"),
    onCleanup: api?.batch ? () => { setTrayPopoverOpen(false); setCleanupOpen(true); } : undefined,
    onClear: (scope) => void clearing.clear([scope], "click") } : undefined;
  // What the work is doing now that a suggestion could be about; none before the work was read.
  const observed = useMemo(() => buildTarsSuggestions({ tray: snapshot ? tray : null, messages: conversation.conversation?.messages ?? [],
    receipts: conversation.conversation?.receipts ?? [], now: followUpNow }), [conversation.conversation?.messages, conversation.conversation?.receipts, followUpNow, snapshot, tray]);
  const facts = useMemo(() => tarsSuggestionFacts(observed), [observed]);
  // Tars's saved reasoning model writes the chips about those facts; a different saved model asks again.
  const savedSettings = conversation.conversation?.settings;
  const suggested = useTarsSuggestions({ bridge: api, facts, language: normalizeAppLocale(i18n.language),
    model: savedSettings ? JSON.stringify([savedSettings.providerId, savedSettings.model, savedSettings.runtimeHints]) : null });
  const suggestions = useMemo<TarsConversationSuggestions>(() => ({ state: suggested.state, facts: observed, retry: suggested.retry }), [observed, suggested.retry, suggested.state]);
  // The start screen's facts: the tray's own counts, and the repositories the app has registered.
  const registered = useAppStore((state) => state.recentRepositories);
  const repositoryPath = useAppStore((state) => state.repositoryPath);
  const repositoryName = useAppStore((state) => state.repositoryName);
  const startCounts = useMemo(() => buildTarsStartCounts({ tray: snapshot ? tray : null, now: followUpNow }), [followUpNow, snapshot, tray]);
  const startRepositories = useMemo(() => listTarsStartRepositories({ registered, current: { repositoryPath, repositoryName } }), [registered, repositoryName, repositoryPath]);
  // A profile that never used Tars starts with the default standing instructions, once; anyone else is offered them in settings.
  const seeded = useRef(false);
  const settingsRead = conversation.conversation ? conversation.conversation.settings : undefined;
  useEffect(() => {
    if (seeded.current || !api || !shared || settingsRead === undefined || !isTarsNewProfile(shared.identity, settingsRead)) return;
    seeded.current = true;
    // The saved identity is the new snapshot; a read already under way could otherwise leave the old one on screen.
    void api.updateIdentity({ name: shared.identity.name, instructions: t("shell:tars.instructionsDefault") }).then(publishTarsSnapshot).catch(() => undefined);
  }, [api, settingsRead, shared, t]);
  // The settings in force here: the profile's own autonomy, reasoning model and standing permissions over the shared ones.
  const savedOrInitial = conversation.conversation?.settings ?? initialSettings;
  const profileSettings = useMemo(() => tarsProfileSettings(savedOrInitial, profile), [profile, savedOrInitial]);
  const shownConversation = useMemo(() => conversation.conversation?.settings && profile
    ? { ...conversation, conversation: { ...conversation.conversation, settings: tarsProfileSettings(conversation.conversation.settings, profile) } } : conversation, [conversation, profile]);
  // "Always allow" saved in a profile other than the default one is that profile's own; the shared settings keep the default profile's.
  const configureAllowRules = useCallback(async (next: TarsConversationSettings) => {
    if (!profile || profile.id === TARS_DEFAULT_PROFILE_ID || !sharedApi?.profiles) return conversation.configure(next);
    try {
      const result = await sharedApi.profiles.update({ id: profile.id, allowRules: next.allowRules ?? [] });
      await refreshTarsProfiles(sharedApi).catch(() => undefined);
      return result.refusal ? null : next;
    } catch { return null; }
  }, [conversation, profile, sharedApi]);
  const workRequests = useMemo(() => {
    const titles = new Map(responsibilities.map(row => [row.id, row.title]));
    const groups = new Map<string, Array<ReturnType<typeof requestOption> & { since: string }>>();
    const add = (work: string, since: string, option: ReturnType<typeof requestOption>) => {
      const entries = groups.get(work) ?? [];
      if (!entries.some(entry => entry.value === option.value)) entries.push({ ...option, since });
      groups.set(work, entries);
    };
    for (const decision of decisions) {
      if (decision.state !== "waiting") continue;
      const option = requestOption({ id: decision.id, label: describeTarsDecisionSubject(decision, id => titles.get(id)) || name || t("shell:tars.title") });
      for (const target of decision.targets) add(target.responsibilityId, decision.since, option);
    }
    for (const item of collectTarsAgentRequests(responsibilities, decisions)) {
      add(item.responsibilityId, item.since, requestOption({ id: item.id,
        label: item.request.summary.trim() || item.request.toolName || item.title,
        detail: tarsRequestSource(item, item.agentId ? agentNames.get(item.agentId) : undefined),
        keywords: [item.request.taskId, item.request.requestId, item.request.workspaceId],
      }));
    }
    for (const [id, entries] of groups) if (entries.length > 1) groups.set(id, orderTarsDock(entries));
    return groups;
  }, [responsibilities, decisions, agentNames, name, t]);
  const helperRuns = useMemo(() => {
    const byParent = new Map<string, AgentRunDetail[]>();
    for (const detail of Object.values(bridgeRuns)) {
      const start = detail.events.find(event => event.kind === "agent-run-started");
      const authority = start?.detail.delegation;
      if (!authority || typeof authority !== "object" || !("parentTaskId" in authority) || typeof authority.parentTaskId !== "string") continue;
      const list = byParent.get(authority.parentTaskId) ?? [];
      list.push(detail);
      byParent.set(authority.parentTaskId, list);
    }
    return byParent;
  }, [bridgeRuns]);
  const trayActions: TarsTrayActions = { readFailed, busy: busy || readFailed, workRequests, helperRuns,
    onChooseRequest: (work, id) => {
      setTrayPopoverOpen(false);
      const current = workRequests.get(work)?.some(option => option.value === id);
      setRequestError(current && controller.current ? controller.current.showDecisionById(id) : "missing");
    }, agentNameOf: id => agentNames.get(id),
    onFollowUp: (row, checkId) => {
      setTrayPopoverOpen(false);
      if (checkId) setRequestError(controller.current ? controller.current.draftCheck(row.id, checkId) : "missing");
      else controller.current?.selectWork(row.id);
    }, onAct: (row, operation) => void act(row, operation), onConfirm: confirmDecision,
    onViewProgress: (row, run) => {
      setTrayPopoverOpen(false);
      openAgentProgress({ kind: "tars", runId: run.agentRun.id, snapshot: run, title: row.title });
    },
    onOpenTask: (row, request) => { if (request) openRequestTask({ responsibilityId: row.id, ...request }); else void open(row); }, onAnswer: (row) => { setTrayPopoverOpen(false); controller.current?.showDecision(row.id); }, onShowInBridge: openBridgeAt, onOpenSide: openSide, onPublish: openPublish,
    // The work's own workspace, the one Tars created for it; a workspace that is gone says so in the notice above the composer.
    onOpenWorkspace: (row) => { if (row.executionWorkspaceId) void navigateTarsOpen({ kind: "open", target: "workspace", id: row.executionWorkspaceId }, responsibilities, openActivity).catch(navigationFailed); },
    ...(api?.reprioritize ? { onMove: (row: TarsResponsibility, move: TarsQueueMove, source: TarsQueueMoveSource) => void moveInQueue(row, move, source) } : {}) };
  // "No work" only after a successful read; before it, or after a failed one, the tray says which.
  const trayBody = trayStatus === "checking" || trayStatus === "unavailable" ? <TarsTrayStatusNote status={trayStatus} />
    : responsibilities.length ? <TarsTray model={tray} actions={trayActions} clearing={trayClearing} surface={pinned ? "canvas" : "raised"}
        grouped={trayGrouped} clearSearchRef={clearTraySearch} memory={trayMemory} />
      : trayStatus === "stale" ? <TarsTrayStatusNote status="unavailable" /> : <p className={sx(styles.text)}>{t("shell:tars.conversation.noWork")}</p>;
  // Wide, the side view takes the tray's column and the tray folds to its indicator until the side view closes.
  const trayOpen = pinned ? pinnedTrayOpen && !side : trayPopoverOpen;
  // The tray's title bar: what the work produced behind one button, then the grouping toggle.
  const trayGrouping = trayStatus === "ready" && responsibilities.length > 0 ? <>
    <TarsOutputsButton outputs={outputs} clearing={trayClearing} onOpenSide={openSide} grouped={trayGrouped} pathOf={(output) => rowOf(output.responsibilityId)?.repositoryPath} />
    <TarsTrayGroupingButton grouped={trayGrouped} onChange={setTrayGrouped} /></> : null;
  // A work chip's task button: there only once that work's task can be opened.
  const taskOpenerOf = (id: string) => { const row = rowOf(id); return row && tarsTaskOpens(row) ? () => void open(row) : null; };
  const onTrayOpenChange = (next: boolean) => {
    if (!pinned) { setTrayPopoverOpen(next); return; }
    if (side) { closeSide(); setPinnedTrayOpen(true); } else setPinnedTrayOpen(next);
  };
  // The newest opener, for a handler that outlives this render.
  const openTray = useRef(() => onTrayOpenChange(true));
  openTray.current = () => { trayMemory.current = null; clearTraySearch.current?.(); onTrayOpenChange(true); };
  // Prefer the work named by the warning, even when it also needs a decision.
  const showRunningWork = (id: string) => {
    openTray.current();
    focusTarsTrayLane(tray.lanes.needsYou.some((card) => card.row.id === id) ? "needsYou" : "running", id);
  };
  const showRunningStrip = !(side?.target.kind === "timeline" && !side.target.agentRunId && running.length === 1 && running[0]?.row.id === side.target.responsibilityId);
  const startHasRunningStrip = conversation.conversation?.messages.length === 0 && showRunningStrip && running.length > 0;
  const headerCounts = startHasRunningStrip ? { ...tray.counts, inProgress: 0 } : tray.counts;
  // A start-screen count shows its lane in the tray, as the tray's own indicator would, and moves focus there.
  const startInfo = useMemo<TarsStartInfo>(() => ({ counts: startCounts, repositories: startRepositories, canPublish: publishing.available, canClear: clearing.available,
    onOpenCount: (count) => { openTray.current(); focusTarsTrayLane(count.lane, count.responsibilityId); } }),
  [clearing.available, publishing.available, startCounts, startRepositories]);
  const placement = tarsSideViewPlacement(size ?? { width: 0, height: 0 });
  // The bridge object never changes, so the request view reads again only when its work changes.
  const loadBrief = useMemo<TarsBriefLoader | undefined>(() => api?.getBrief ? (input) => api.getBrief!(input) : undefined, [api]);
  const [notesByRun, setNotesByRun] = useState(new Map<string, readonly TarsReviewNote[]>());
  const [bundle, setBundle] = useState<{ work: string; run: string; notes: readonly TarsReviewNote[]; text: string }>();
  const reviewRun = side?.target.agentRunId ?? sideRow?.agentRunId;
  const previousId = sideRow?.previousRunIds?.at(-1);
  const sideView = side && sideRow ? <TarsSideView previous={previousId ? runs[previousId] : undefined} target={side.target} row={sideRow} run={side.target.agentRunId ? tarsRunIds(sideRow).includes(side.target.agentRunId) ? runs[side.target.agentRunId] : undefined : tarsRunOf(sideRow, runs)} cwd={sideCwd}
    placement={pinned ? { placement: "column" } : { placement: "inline", maxHeight: placement.placement === "inline" ? placement.maxHeight : 0 }}
    records={conversation.conversation?.records.filter((record) => "responsibilityId" in record.action && record.action.responsibilityId === sideRow.id) ?? []}
    publishAction={(!side.target.agentRunId || side.target.agentRunId === sideRow.agentRunId) && (sideRow.state === "completed" || sideRow.state === "resultReady") ? <TarsPublishEntry row={sideRow} onPublish={openPublish} /> : undefined} loadBrief={loadBrief}
    takeFocus={side.takeFocus} onClose={closeSide} onKind={(kind) => setSide({ target: { ...side.target, kind }, takeFocus: false })}
    onFollowUp={(row) => controller.current?.selectWork(row.id)}
    review={reviewRun && reviewRun === sideRow.agentRunId && sideCwd ? {
      notes: notesByRun.get(reviewRun) ?? [],
      update: fn => setNotesByRun(previous => {
        const next = new Map(previous);
        const notes = fn(previous.get(reviewRun) ?? []);
        if (notes.length) next.set(reviewRun, notes); else next.delete(reviewRun);
        return next;
      }),
      compose: (text, notes) => {
        const draft = useTarsDraftStore.getState();
        if (text.length > TARS_MESSAGE_MAX_CHARS || !draft.ready || draft.reading || draft.text.trim() || draft.intake || draft.attachments.length || draft.savedMarkdown?.length ||
            draft.target && draft.target.responsibilityId !== sideRow.id || !controller.current) return false;
        controller.current.selectWork(sideRow.id);
        controller.current.insert(text);
        setBundle({ work: sideRow.id, run: reviewRun, notes, text });
        return true;
      },
    } : undefined}
    onQuote={(text) => { controller.current?.selectWork(sideRow.id); controller.current?.insert(text); }}
    blockedActions={sideRow.state !== "blocked" ? undefined : <TarsBlockedNextSteps row={sideRow} actions={trayActions} titleOf={(id) => responsibilities.find((row) => row.id === id)?.title}
      rowOf={rowOf} workspaceNameOf={workspaceNameOf}
      decision={decisions.find((view) => view.id === tarsUnverifiedDecisionId(sideRow.id, sideRow.revision) && view.state === "waiting")}
      onAnswer={(view, index, source) => controller.current?.answer(view, index, source)} />} /> : null;
  // Esc anywhere in the view closes the side view, unless something nearer (a menu, a palette) used it.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.defaultPrevented && !event.nativeEvent.isComposing && matchesKeybinding("tars.open-activity", event)) {
      event.preventDefault(); setActivityOpen(true); return;
    }
    if (!side || !isTarsSideViewEscape({ key: event.key, defaultPrevented: event.defaultPrevented, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return;
    event.preventDefault();
    closeSide();
  };
  const outcome = controlNotice && (records?.find(record => record.requestId === controlNotice.requestId && record.revision >= controlNotice.revision) ?? controlNotice);
  const controlMessage = outcome && outcome.action.kind !== "workspace" && outcome.status !== "applied"
    ? t("shell:tars.tray.controlNotice", {
        title: rowOf(outcome.action.responsibilityId)?.title ?? outcome.action.responsibilityId,
        reason: outcome.status === "pending" ? t("shell:tars.tray.controlPending") : t(tarsControlReasonKey(outcome.reason)),
      }) : null;
  // The popover would cover the retry controls, especially on small windows.
  useEffect(() => { if (failedTask || navigationError || error || controlMessage) setTrayPopoverOpen(false); }, [failedTask, navigationError, error, controlMessage]);
  useEffect(() => { if (readFailed) setHandoff(null); }, [readFailed]);
  const dismissLabel = t("shell:tars.batch.close");
  const notices = error || failedTask || navigationError || requestError || controlMessage ? <>
    {controlMessage ? <Alert tone={outcome?.status === "pending" ? "warning" : "danger"} xstyle={styles.notice} data-tars-control-notice=""
      title={controlMessage} dismissLabel={dismissLabel} onDismiss={() => setControlNotice(null)} /> : null}
    {requestError ? <Alert tone="danger" xstyle={styles.notice} title={t(requestError === "draft" ? "shell:tars.tray.checkDraft" : requestError === "busy" ? "shell:tars.tray.requestBusy" : "shell:tars.tray.changed")}
      dismissLabel={dismissLabel} onDismiss={() => setRequestError(null)} /> : null}
    {error ? <Alert tone={readFailed && snapshot ? "warning" : "danger"} xstyle={styles.notice} data-tars-snapshot-error="" title={error}
      dismissLabel={dismissLabel} onDismiss={readFailed ? undefined : dismissError}
      action={readFailed ? <Button variant="secondary" size="xs" onClick={() => void refresh()}>{t("shell:tars.reloadWork")}</Button> : undefined} /> : null}
    {failedTask ? <Alert tone="danger" xstyle={styles.notice} data-tars-task-open-error="" title={t("shell:tars.openFailed")}
      dismissLabel={dismissLabel} onDismiss={resetTarsTaskOpen}
      action={<Button variant="secondary" size="xs" disabled={openingTask} onClick={() => void openTarsTask(failedTask, responsibilities)}>{t("shell:tars.retryOpenTask")}</Button>} /> : null}
    {navigationError ? <Alert tone="danger" xstyle={styles.notice} title={t("shell:tars.navigationFailed")}
      dismissLabel={dismissLabel} onDismiss={() => setNavigationError(false)} /> : null}
  </> : null;
  return <div ref={viewRef} className={sx(styles.root, textWrap.keepAll)} data-testid="tars-view" data-tars-tray-pinned={pinned ? "true" : "false"} onKeyDown={onKeyDown}>
    <GlobalPageHeader compactTitle title={<TarsProfileTitle bridge={sharedApi} active={profile} fallbackName={name}
      globalAutonomy={conversation.conversation?.settings?.autonomy ?? TARS_DEFAULT_AUTONOMY} />} titleIcon={<TarsMark />} actions={<div className={sx(styles.actions)}>
      <TarsTrayToggle pinned={pinned} compact={!trayOpen && !side && trayStatus === "ready" ? tray : undefined} counts={headerCounts} status={trayStatus} open={trayOpen} onOpenChange={onTrayOpenChange} panelId={trayId} headerActions={trayGrouping}>{trayBody}</TarsTrayToggle>
      {pinned && !trayOpen && !side && trayStatus === "ready" ? <TarsQuickAnswer model={tray} actions={trayActions} /> : null}
      <TarsActivityPanel open={activityOpen} onOpenChange={setActivityOpen} conversation={conversation.conversation} responsibilities={snapshot ? responsibilities : null}
        onEditRequest={text => controller.current?.insert(text)} onOpenDecision={id => controller.current?.showDecisionById(id)}
        failed={Boolean(conversation.error)} onReload={() => void conversation.refresh()} onOpenWork={(id) => openSide({ responsibilityId: id, kind: "brief" })} />
      <TarsHeaderMenu onExample={(text) => controller.current?.insert(text)}
        insights={{ identity: shared ? { ...shared.identity, name } : null, settings: conversation.conversation?.settings ?? null, bridge: api,
          onEditSettings: () => setSettingsOpen(true),
          onOpenWork: (id) => { const row = rowOf(id); if (row) openSide({ responsibilityId: id, kind: row.agentRunId ? "timeline" : "brief" }); } }}
        clear={clearing.available ? { count: clearCounts.conversation, busy: clearing.busy,
          work: { stop: clearCounts.work, ended: clearCounts.done, kept: clearCounts.kept },
          error: clearing.errors.get("conversation") ?? clearing.errors.get(normalizeTarsClearScopes(["conversation", "work"]).join(",")) ?? null,
          onClear: (includeWork) => clearing.clear(includeWork ? ["conversation", "work"] : ["conversation"], "click") } : undefined} />
      <Tooltip content={t("shell:tars.conversation.settings")}><Button variant="ghost" size="icon-sm" disabled={!snapshot} focusableWhenDisabled aria-label={t("shell:tars.conversation.settings")} onClick={() => setSettingsOpen(true)}><Settings /></Button></Tooltip>
      <Tooltip content={t("shell:tars.close")}><Button variant="ghost" size="icon-sm" aria-label={t("shell:tars.close")} onClick={() => {
        resetTarsTaskOpen();
        close();
      }}><X /></Button></Tooltip>
    </div>} />
    <div className={sx(styles.workspace)}>
      {/* A notice for ended work reads the work, its run and the tray's handlers from here, to show its result card. */}
      <TarsRecordOpenTaskContext value={taskOpenerOf}><TarsResultProvider responsibilities={responsibilities} runs={runs} activity={conversation.conversation?.activity} records={records} actions={trayActions}
        agentNameOf={(id) => agentNames.get(id)}>
      <TarsAllowRulesProvider settings={profileSettings} configure={configureAllowRules} busy={conversation.busy}
        repositoryOf={(id) => workspaces.some((workspace) => workspace.id === id) ? repositoryPath ?? undefined : registered.find((entry) => entry.workspaces.some((workspace) => workspace.id === id))?.repositoryPath}>
      <TarsStartContext value={startInfo}><TarsConversation reviewBundle={bundle} clearReview={sent => {
        if (sent && bundle) setNotesByRun(previous => {
          if (previous.get(bundle.run) !== bundle.notes) return previous;
          const next = new Map(previous);
          next.delete(bundle.run);
          return next;
        });
        setBundle(undefined);
      }} notices={notices} state={shownConversation} name={name} initialSettings={initialSettings} floor={pinned && (pinnedTrayOpen || Boolean(sideView))}
        titleOf={(id) => responsibilities.find((row) => row.id === id)?.title} rowOf={rowOf} workspaceNameOf={workspaceNameOf} onOpenTask={openRequestTask} agentNameOf={(id) => agentNames.get(id)} flows={flows}
        responsibilities={snapshot ? responsibilities : null} onAnswer={answer} onDismissDecision={dismissDecision} controller={controller} sidePanel={pinned ? null : sideView}
        onOpenPublish={openPublish} publish={publishing.available ? publishing.context : undefined} draftBridge={api} draftProfileId={profileId} clear={clearing.available ? clearing : undefined} suggestions={suggestions}
        composerStatus={showRunningStrip && !readFailed ? <TarsRunningStrip items={running} onShowAll={showRunningWork} /> : null} /></TarsStartContext></TarsAllowRulesProvider>
      </TarsResultProvider></TarsRecordOpenTaskContext>
      {pinned ? sideView : null}
      {/* Folded, not removed, while the side view has its column: what opened the side view is still there to take focus back. */}
      {pinned && pinnedTrayOpen ? <aside id={trayId} hidden={Boolean(sideView)} className={sx(trayStyles.panel, Boolean(sideView) && trayStyles.panelFolded)} aria-labelledby={`${trayId}-title`} data-tars-tray-panel="">
        <div className={sx(trayStyles.panelHeader, panelBarStyles.bar)}><h2 id={`${trayId}-title`} className={sx(panelBarStyles.headerTitle, trayStyles.panelTitle)}>
          <ListTodo aria-hidden className={sx(panelBarStyles.headerIcon)} />{t("shell:tars.tray.title")}</h2>{trayGrouping}
          <Tooltip content={t("shell:tars.tray.compact")}><Button variant="ghost" size="icon-sm" aria-label={t("shell:tars.tray.compact")}
            data-tars-collapse="" onClick={() => { onTrayOpenChange(false); trayIndicator()?.focus(); }}><Minimize2 aria-hidden /></Button></Tooltip>
        </div>
        <div className={sx(trayStyles.panelBody)}>{trayBody}</div>
      </aside> : null}
    </div>
    <VisuallyHidden aria-live="polite" role="status" data-tars-queue-notice="">{queueNotice}</VisuallyHidden>
    <ConfirmDialog open={Boolean(handoff)} tone="danger" loading={busy}
      title={t(handoff?.input.operation === "cancel" ? "shell:tars.tray.cancelTitle" : "shell:tars.tray.deliveryTitle", { title: handoff?.title ?? "" })}
      description={handoff?.count ? t("shell:tars.tray.deliveryImpact", { count: handoff.count })
        : t("shell:tars.decision.card.effect.cancel")}
      confirmLabel={handoff ? t(CONTROL_LABEL[handoff.input.operation]) : undefined}
      cancelLabel={t("shell:tars.tray.deliveryBack")}
      onCancel={() => setHandoff(null)}
      onConfirm={() => {
        if (!handoff || busy || readFailed) return;
        setHandoff(null);
        void submit(handoff.input, handoff.key);
      }} />
    <TarsCleanupDialog open={cleanupOpen} onClose={() => setCleanupOpen(false)}
      returnFocus={() => document.querySelector<HTMLElement>("[data-tars-tray-panel]:not([hidden]) [data-tars-cleanup-open]") ?? trayIndicator()} />
    <Sheet open={settingsOpen} onOpenChange={setSettingsOpen}><SheetContent><SheetHeader><SheetTitle>{t("shell:tars.conversation.settings")}</SheetTitle><SheetDescription>{t("shell:tars.conversation.settingsDescription")}</SheetDescription></SheetHeader>
      {profile && profile.id !== TARS_DEFAULT_PROFILE_ID ? <div className={sx(profileStyles.settingsNote)} data-tars-profile-settings-note="">
        <p className={sx(profileStyles.hint)}>{t("shell:tars.profiles.settingsNote", { name: profile.name })}</p>
        <Button type="button" variant="secondary" size="sm" data-tars-profile-settings-edit="" onClick={() => { setSettingsOpen(false); openTarsProfileEditor(profile.id); }}>{t("shell:tars.profiles.switcher.edit")}</Button>
      </div> : null}
      {shared && settingsOpen ? <TarsSettings identity={shared.identity} initial={conversation.conversation?.settings ?? initialSettings} busy={busy || conversation.busy}
        view={api?.configureView && conversation.conversation?.view ? { retentionDays: conversation.conversation.view.retentionDays } : null} onSave={async (identity, settings, view: TarsViewSettings | null) => {
        const saved = await conversation.configure(settings);
        if (!saved) return false;
        if (view && view.retentionDays !== conversation.conversation?.view?.retentionDays) {
          try { await api!.configureView!(view); } catch { return false; }
        }
        const success = await command((bridge) => bridge.updateIdentity(identity));
        if (success) setSettingsOpen(false);
        return success;
      }} /> : null}
    </SheetContent></Sheet>
  </div>;
}
