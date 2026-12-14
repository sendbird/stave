import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Activity as Pulse, ArrowLeft, ArrowRight, ChevronRight, CircleAlert, CircleHelp, Clock3, GitBranch, Inbox, ListChecks } from "lucide-react";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { controlIconSizes } from "@/components/aui/recipes/control-metrics";
import { transition } from "@/components/aui/recipes/transition";
import { useTranslation } from "@/i18n";
import { formatDuration, formatDateTime } from "@/i18n/format";
import { StateMark } from "@/components/aui/components/StateMark";
import { WORK_STATE } from "@/components/aui/components/state-vocabulary";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { sx } from "@/components/aui/utils/stylex";
import { Button, Input } from "@/components/ui";
import { RunEvidence } from "@/components/session/TaskResultReviews";
import { TarsQuestionPreview } from "@/components/tars/TarsQuestionPreview";
import { useWindowedList } from "@/hooks/use-windowed-list";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { bridgeRows, bridgeSignals, type BridgeFilter, type BridgeRow } from "@/lib/bridge/bridge-rows";
import { loadBridgeTask } from "@/lib/bridge/interaction-load";
import { BRIDGE_FOCUS_WORKSPACE_WAIT_MS } from "@/lib/bridge/bridge-focus";
import { bridgeSearchMatches, normalizeBridgeSearchQuery } from "@/lib/bridge/card-task-rows";
import { BRIDGE_ATTENTION_KIND_LABEL } from "@/lib/bridge/bridge-vocabulary";
import { BRIDGE_TASK_OWNER_LABEL } from "@/lib/bridge/task-owner";
import { bridgeTaskRowSearchText, type BridgeTaskRow } from "@/lib/bridge/task-rows";
import { describeAgentRunUsageLimit } from "@/lib/agent-runs/usage-limit";
import { setResultMarkedReviewed } from "@/lib/reviews/result-review-client";
import { useResultReviews } from "@/lib/reviews/useResultReviews";
import { toast } from "@/lib/notifications/toast";
import { useAppStore } from "@/store/app.store";
import { clearBridgeFocus, useBridgeFocusStore } from "@/store/bridge-focus-store";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { BridgeRecovery } from "./BridgeRecovery";
import { AgentRunSignOffAction } from "./BridgeAttentionInbox";
import { BridgeOpenInTarsButton, BridgeTarsDecisionConfirm } from "./BridgeTarsRowActions";
import { createBridgeControlDrafts, BridgeTaskControlPanel } from "./BridgeTaskControlPanel";
import type { BridgeTaskOwnerByKey } from "./BridgeTaskTable";
import { BridgeTaskActivityLine } from "./BridgeTaskActivityLine";
import { bridge as styles } from "./bridge-board.styles";

interface Props {
  rows: readonly BridgeTaskRow[];
  items: readonly BridgeAttentionItem[];
  owners: BridgeTaskOwnerByKey;
  nowMs: number;
  checking: boolean;
  incomplete: boolean;
  retry: () => void;
  onClose: () => void;
}

const filters = ["all", "attention", "progress", "results", "problems"] as const;
const filterIcons = { all: Inbox, attention: CircleHelp, progress: Pulse, results: ListChecks, problems: CircleAlert };
type Entry = { key: string; conversation?: BridgeRow } & ReturnType<typeof bridgeSignals>[number];
type View = { filter: BridgeFilter; query: string; key: string | null; index: number; expanded: boolean };
const initial: View = { filter: "all", query: "", key: null, index: 0, expanded: false };
// The shell unmounts Bridge when opening a task. Drafts live only in this renderer,
// scoped to the repository, workspace, conversation, turn and request.
const session = { view: initial, scroll: 0, drafts: createBridgeControlDrafts() };

function useSummary(entry: Entry) {
  const { t } = useTranslation(["bridge"]);
  const item = entry.items[0];
  const conversation = entry.conversation;
  const row = conversation?.row;
  const pause = useAppStore((s) => row && s.usageLimitPauseByTask[row.task.id]);
  const run = conversation?.run?.agentRun;
  const first = conversation?.requests[0] ?? item;
  const state = conversation?.state ?? (entry.attention ? "needs-you" : entry.problems ? "halted" : "ready");
  const title = row?.task.title || item?.taskTitle || item?.prUrl || item?.workspaceName || t("bridge:bridgeWorkspaceCard.untitledTask");
  const place = [row?.repositoryName ?? item?.repositoryName, row?.workspaceBranch || row?.workspaceName || item?.workspaceName].filter(Boolean).join(" · ");
  const waiting = run?.state === "paused" && run.pauseReason === "usage-limit"
    ? describeAgentRunUsageLimit(run)
    : pause && pause.workspaceId === row?.workspaceId
      ? pause.autoResumeAt ? t("bridge:bridge.scheduled", { time: formatDateTime(pause.autoResumeAt) }) : t("bridge:bridge.noResume")
      : null;
  const reason = conversation?.requests[0]?.detail || waiting || (row?.activeTurnId && (!first || first.kind === "result-ready")
    ? null : first?.detail || conversation?.result?.summary);
  const label = first && first.kind !== "result-ready" ? BRIDGE_ATTENTION_KIND_LABEL[first.kind] : WORK_STATE[state].label;
  return { state, title, place, label, reason, waiting };
}

function Activity({ row }: { row: BridgeTaskRow }) {
  const live = useAppStore((s) => s.providerTurnActivityByTask[row.task.id]);
  return live && live.turnId === row.activeTurnId ? <BridgeTaskActivityLine xstyle={styles.activity} activity={live} status={row.status} /> : null;
}

function Summary({ entry, nowMs, owners, selected }: Pick<Props, "nowMs" | "owners"> & { entry: Entry; selected: boolean }) {
  const { t } = useTranslation(["bridge"]);
  const { state, title, place, label, reason } = useSummary(entry);
  const conversation = entry.conversation;
  const owner = owners.get(entry.key);
  const since = conversation?.waitingSince ?? entry.items[0]?.waitingSince;
  const age = since ? nowMs - Date.parse(since) : 0;
  const requests = conversation?.requests.length ?? 0;
  return <>
    <StateMark state={state} size="md" motion="still" />
    <span className={sx(styles.title)} title={title}>{title}</span>
    <span className={sx(styles.status)}>{requests > 1 ? t("bridge:bridge.requests", { count: requests }) : label}
      <ChevronRight aria-hidden size={controlIconSizes.lg} className={sx(!selected && styles.hidden)} />
    </span>
    {reason ? <span className={sx(styles.reason)} title={reason}>{reason}</span> :
      conversation?.row.activeTurnId && <span className={sx(styles.reason)}><Activity row={conversation.row} /></span>}
    <span className={sx(styles.meta, selected && styles.selectedMeta)}>
      <span className={sx(styles.source)} title={place}>{place}</span>
      {owner && <span>{BRIDGE_TASK_OWNER_LABEL[owner]}</span>}
      {entry.results && state !== "ready" && <span>{t("bridge:bridge.results")}</span>}
      {age > 0 && entry.attention && <span className={sx(styles.age)}>
        <Clock3 size={controlIconSizes.sm} aria-hidden />{t("bridge:taskActivity.waiting", { duration: formatDuration(age) })}
      </span>}
    </span>
  </>;
}

function Details({ entry, back, next, reviewing, switchRef }: { switchRef: { current: AbortController | null }; entry: Entry; back: () => void; next?: () => void; reviewing: boolean }) {
  const { t } = useTranslation(["bridge"]);
  const { title, place, state, label, waiting } = useSummary(entry);
  const [saving, setSaving] = useState(false);
  const focus = useAppStore((s) => s.focusTaskAttention);
  const row = entry.conversation?.row;
  const result = entry.conversation?.result ?? entry.items.find((item) => item.resultReview)?.resultReview;
  const signal = entry.items[0];
  const taskId = row?.task.id ?? signal?.taskId;
  const repositoryPath = row?.repositoryPath ?? signal?.repositoryPath;
  const workspaceId = row?.workspaceId ?? signal?.workspaceId;
  const target = taskId && repositoryPath && workspaceId ? { repositoryPath, workspaceId, taskId } : null;
  const otherRepository = useAppStore((s) => s.repositoryPath !== repositoryPath);
  const loaded = useAppStore((s) => Boolean(workspaceId && taskId && (s.activeWorkspaceId === workspaceId
    ? s.messagesByTask : s.workspaceRuntimeCacheById[workspaceId]?.messagesByTask)?.[taskId]));
  const [loadFailed, fail] = useState(false);
  const followUp = Boolean(row && !entry.attention && !waiting && !row.activeTurnId &&
    entry.conversation?.run?.agentRun.state !== "running" && entry.conversation?.run?.agentRun.state !== "paused");
  const loadResult = followUp && !loaded && !otherRepository;
  const [switching, setSwitching] = useState(false);
  const switchProject = async () => {
    if (!target || switchRef.current) return;
    const controller = new AbortController();
    switchRef.current = controller;
    setSwitching(true);
    try {
      await useAppStore.getState().openRepository({ repositoryPath: target.repositoryPath, stayOnSurface: controller.signal });
      if (!controller.signal.aborted && useAppStore.getState().repositoryPath !== target.repositoryPath) {
        toast.error(t("bridge:bridge.openForReply"));
      }
    } catch {
      if (!controller.signal.aborted) toast.error(t("bridge:bridge.openForReply"));
    } finally {
      if (switchRef.current === controller) switchRef.current = null;
      setSwitching(false);
    }
  };
  useEffect(() => {
    if (!loadResult || !repositoryPath || !workspaceId || !taskId) return;
    let current = true;
    fail(false);
    void loadBridgeTask({ repositoryPath, workspaceId, taskId }).then(() => {
      if (current) fail(true);
    }, () => { if (current) fail(true); });
    return () => { current = false; };
  }, [loadResult, repositoryPath, workspaceId, taskId]);
  const openTask = () => { if (target) void focus(target); };
  const [pinned, pin] = useState(() => entry.items.find((item) => item.requestId));
  const expected = pinned?.requestId && (pinned.kind === "approval" || pinned.kind === "user-input")
    ? { kind: pinned.kind, requestId: pinned.requestId, messageId: pinned.messageId } : undefined;
  const review = async () => {
    if (!result || saving) return;
    setSaving(true);
    try {
      const { repositoryPath, workspaceId, taskId, turnId } = result;
      await setResultMarkedReviewed({ repositoryPath, workspaceId, taskId, turnId, markedReviewed: true });
    } catch {
      toast.error(t("bridge:bridgeView.reviewWasNotSavedRetry"));
    } finally {
      setSaving(false);
    }
  };
  const controls = target && (expected || row?.activeTurnId || followUp || row?.status === "waiting-input" || row?.status === "waiting-approval") && (
    <BridgeTaskControlPanel key={pinned?.id} embedded drafts={session.drafts} expectedInteraction={expected}
      followUpTurnId={followUp && !otherRepository ? result?.turnId ?? "idle" : undefined}
      target={{ ...target, taskTitle: title, turnId: pinned?.turnId ?? row?.activeTurnId }}
      onOpenTask={openTask} onClose={back} />
  );
  return <div className={sx(styles.detail)} data-bridge-detail="">
    <div className={sx(styles.content)}>
      <Button type="button" variant="ghost" size="sm" xstyle={styles.mobile} onClick={back}>
        <ArrowLeft aria-hidden />{t("bridge:bridge.back")}
      </Button>
      <StateMark state={state} size="md" motion="still" label={label} showLabel labelXstyle={styles.activity} />
      <span className={sx(styles.spacer)} />
      {target && <Button size="sm" variant="outline" onClick={openTask}>{t("bridge:bridgeTaskControlPanel.openTask")}</Button>}
      {next && <Button size="sm" variant="ghost" onClick={next}>{reviewing ? t("bridge:bridge.nextResult") : t("bridge:bridge.next")}<ArrowRight aria-hidden /></Button>}
    </div>
    <div className={sx(styles.content)}>
      <h2 className={sx(styles.heading)}>{title}</h2>
      {place && <span className={sx(styles.location)}><GitBranch size={controlIconSizes.md} aria-hidden />{place}</span>}
      {entry.conversation?.run && <span title={entry.conversation.run.agentRun.id}>
        {t("bridge:bridge.run", { id: entry.conversation.run.agentRun.id.slice(-8) })}
      </span>}
      {otherRepository && target && <>
        <span>{t("bridge:bridge.otherProject")}</span>
        <Button size="sm" variant="outline" disabled={switching} onClick={() => void switchProject()}>
          {t("bridge:bridge.switchProject")}
        </Button>
      </>}
      {entry.conversation && <BridgeRecovery conversation={entry.conversation} key={entry.conversation.run?.agentRun.id} />}
      {loadResult && <span role="status">{loadFailed ? t("bridge:bridge.openForReply") : t("bridge:bridge.checking")}</span>}
      {waiting && <p className={sx(styles.summary)}>{waiting}</p>}
      {row?.activeTurnId && <Activity row={row} />}
    </div>
    {entry.items.map((item) => item.source === "result" || (item.requestId && pinned?.id === item.id && target) ? null : (
      <div className={sx(styles.content)} key={item.id}>
        {item.kind !== entry.items[0]?.kind && <strong>{BRIDGE_ATTENTION_KIND_LABEL[item.kind]}</strong>}
        {item.tarsQuestionPreview ? <TarsQuestionPreview question={item.tarsQuestionPreview} /> : item.detail}
        {item.prUrl && <Button size="sm" variant="outline" onClick={() => void window.api?.shell?.openExternal?.({ url: item.prUrl! })}>
          {t("bridge:bridgeAttentionInbox.openPr")}
        </Button>}
        {item.kind === "agent-run-sign-off" && item.agentRunStage &&
          <AgentRunSignOffAction item={item} agentRunStage={item.agentRunStage} disabled={false} />}
        {item.source === "tars" && <>
          <BridgeTarsDecisionConfirm item={item} disabled={false} />
          <BridgeOpenInTarsButton item={item} disabled={false} />
        </>}
        {item.taskId && (!target || item.agentRunStage) && <Button size="sm" variant="outline" onClick={() => void focus({
          repositoryPath: item.repositoryPath, workspaceId: item.workspaceId, taskId: item.taskId!,
          target: item.agentRunStage ? { kind: "stage", stage: item.agentRunStage } : undefined,
        })}>{t("bridge:bridgeTaskControlPanel.openTask")}</Button>}
        {target && item.requestId && (item.kind === "approval" || item.kind === "user-input") &&
          <Button size="sm" variant="outline" onClick={() => pin(item)}>{t("bridge:bridge.show")}</Button>}
      </div>
    ))}
    {(expected || entry.attention) && controls}
    {result && <div className={sx(styles.content)} key={result.turnId}>
      <ListChecks aria-hidden size={controlIconSizes.lg} />
      <strong className={sx(styles.resultLabel)}>{row?.activeTurnId ? t("bridge:bridge.previous") : t("bridge:bridge.latest")}</strong>
      <time dateTime={result.createdAt}>{formatDateTime(result.createdAt)}</time>
      <p className={sx(styles.summary)}>{result.summary}</p>
      <div className={sx(styles.evidence)}>
        <RunEvidence result={result} onShowTurn={() => void focus({
          repositoryPath: result.repositoryPath, workspaceId: result.workspaceId,
          taskId: result.taskId, target: { kind: "turn", turnId: result.turnId },
        })} />
      </div>
      {result.markedReviewedAt ? <span role="status">{t("bridge:bridge.reviewed")}</span> :
        <Button size="sm" variant="outline" disabled={saving} onClick={() => void review()}>
          <ListChecks aria-hidden />{t("bridge:bridge.review")}
        </Button>}
    </div>}
    {!expected && !entry.attention && controls}
  </div>;
}

function matches(entry: Entry, query: string) {
  return !query || bridgeSearchMatches([
    ...(entry.conversation ? bridgeTaskRowSearchText(entry.conversation.row) : []),
    ...entry.items.flatMap((item) => [item.workspaceName, item.repositoryName, item.taskTitle ?? "", item.detail ?? "", item.prUrl ?? ""]),
    entry.conversation?.result?.summary ?? "",
  ], query);
}

export function BridgeBoard(props: Props) {
  const { t } = useTranslation(["bridge"]);
  const { rows, items, owners, nowMs } = props;
  const [view, update] = useState(() => session.view);
  const { filter, query, key, expanded } = view;
  // Rebuilding the repository temporarily removes its rows. Cancel only
  // when the user leaves this conversation, not when its detail unmounts.
  const switchRef = useRef<AbortController | null>(null);
  useEffect(() => () => {
    switchRef.current?.abort();
    switchRef.current = null;
  }, [key]);
  const list = useRef<HTMLDivElement>(null);
  const searchBar = useRef<HTMLDivElement>(null);
  const request = useBridgeFocusStore((s) => s.request);
  const runs = useBridgeAgentRunsStore((s) => s.details);
  const pauses = useAppStore((s) => s.usageLimitPauseByTask);
  const workspaceIds = useMemo(() => [...new Set(rows.map((row) => row.workspaceId))].sort(), [rows]);
  const reviews = useResultReviews({ workspaceIds, latestPerTask: true, includeEvidence: false, limit: 200 }, true);
  const entries = useMemo(() => {
    const conversations = bridgeRows({ rows, items, runs, pauses, results: reviews.page.results });
    const combined: Entry[] = [
      ...conversations.map((conversation) => ({ ...conversation, key: conversation.row.key, conversation })),
      ...bridgeSignals(conversations, items),
    ];
    return combined.sort((a, b) => Number(b.attention) - Number(a.attention) || Number(b.problems) - Number(a.problems));
  }, [rows, items, runs, pauses, reviews.page.results]);
  const checking = props.checking || !reviews.loaded && reviews.loading;
  const failed = props.incomplete || Boolean(reviews.error) || reviews.page.hasMore;
  const shown = useMemo(() => {
    const normalized = normalizeBridgeSearchQuery(query);
    const visible = entries.filter((entry) => (filter === "all" || entry[filter]) && matches(entry, normalized));
    // A refresh must never put a different approval under the pointer.
    const pinned = entries.find((entry) => entry.key === key);
    if (pinned) {
      const i = visible.indexOf(pinned);
      if (i >= 0) visible.splice(i, 1);
      visible.splice(view.index, 0, pinned);
    }
    return visible;
  }, [entries, filter, query, key, view.index]);
  const lineage = useRef<{ key: string; id: string } | null>(null);
  const selected = key ? shown.find((entry) => entry.key === key) : shown[0];
  useLayoutEffect(() => {
    if (selected) {
      const id = selected.items[0]?.tarsResponsibilityId;
      lineage.current = id ? { key: selected.key, id } : null;
    }
  }, [selected]);
  const index = selected ? shown.indexOf(selected) : -1;
  const keys = useMemo(() => shown.map((entry) => entry.key), [shown]);
  const windowed = useWindowedList({ keys, estimateSize: 100, overscan: 350, initialCount: 18,
    insetStart: () => searchBar.current?.offsetHeight ?? 0,
    pinnedKeys: key ? [key] : [] });
  useLayoutEffect(() => {
    session.view = view;
  }, [view]);
  const { scrollToIndex } = windowed;
  const restoreTarget = useRef(session.view.key);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!restored.current && !props.checking && list.current && shown.length) {
      list.current.scrollTop = session.scroll;
      restored.current = true;
    }
  }, [props.checking, shown.length]);
  // Offscreen rows start with estimated heights. Reconcile after the pinned
  // destination mounts and ResizeObserver replaces the estimates.
  useLayoutEffect(() => {
    if (!key || restoreTarget.current !== key || index < 0 || props.checking) return;
    let frame = 0;
    let passes = 0;
    const settle = () => {
      scrollToIndex(index);
      if (++passes < 4) frame = requestAnimationFrame(settle);
      else restoreTarget.current = null;
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [key, index, props.checking, scrollToIndex]);
  useEffect(() => {
    if (selected && !key && !checking) update((old) => old.key ? old : { ...old, key: selected.key });
    if (key && !selected && !failed && !checking) {
      const source = lineage.current;
      const successor = source?.key === key && entries.find((entry) =>
        entry.items.some((item) => item.tarsResponsibilityId === source.id));
      // Never silently show an unrelated request in place of a missing row.
      if (successor) update((old) => old.key === key ? { ...old, key: successor.key } : old);
    }
  }, [entries, selected, key, checking, failed]);
  useEffect(() => {
    if (!request) return;
    const target = entries.find((entry) => entry.conversation?.row.workspaceId === request.workspaceId &&
      entry.conversation.row.task.id === request.taskId);
    if (target) {
      restoreTarget.current = target.key;
      update({ ...initial, expanded: true, key: target.key, index: entries.indexOf(target) });
      clearBridgeFocus(request.id);
      return;
    }
  }, [request, entries]);
  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(() => {
      clearBridgeFocus(request.id);
      toast.info(t("bridge:focus.workspaceNotLoaded"));
    }, BRIDGE_FOCUS_WORKSPACE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [request, t]);
  const reveal = (i: number) => {
    scrollToIndex(i);
    const previous = document.activeElement;
    requestAnimationFrame(() => {
      // A reader may already have tabbed into the decision. Never steal focus
      // back from an answer field or a button between keydown and keyup.
      if (document.activeElement === previous || document.activeElement === document.body)
        document.getElementById("bridge-" + keys[i])?.focus({ preventScroll: true });
    });
  };
  const choose = (i: number, showDetail = true) => {
    if (!shown[i]) return;
    restoreTarget.current = shown[i].key;
    update({ ...view, key: shown[i].key, index: i, expanded: showDetail });
    reveal(i);
  };
  const reset = (name: BridgeFilter, value: string) => {
    update({ ...initial, filter: name, query: value });
    session.scroll = 0;
    if (list.current) list.current.scrollTop = 0;
  };
  const back = () => {
    restoreTarget.current = key;
    update({ ...view, expanded: false });
    if (index >= 0) reveal(index);
  };
  const reviewing = filter === "results";
  const actionable = (entry: Entry) => reviewing ? entry.results : entry.attention;
  const nextIndex = shown.findIndex((entry, i) => actionable(entry) && i > index);
  const next = nextIndex >= 0 ? nextIndex : shown.findIndex((entry, i) => actionable(entry) && i !== index);
  return <div className={sx(styles.root, styles.open)} data-bridge="" onKeyDown={(event) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (expanded) back();
      else if (query) reset(filter, "");
      else props.onClose();
      return;
    }
    if (target.closest("input,textarea,[contenteditable=true],[role=textbox]")) return;
    if (event.key.toLowerCase() === "n" && next >= 0) {
      event.preventDefault();
      choose(next);
      return;
    }
    if (!target.closest("[data-bridge-row]")) return;
    const current = keys.indexOf(target.closest("[data-bridge-row]")!.getAttribute("data-windowed-key") ?? "");
    const destination = { Home: 0, End: keys.length - 1, ArrowUp: current - 1, k: current - 1,
      ArrowDown: current + 1, j: current + 1 }[event.key];
    if (destination === undefined) return;
    event.preventDefault();
    choose((destination + keys.length) % keys.length, false);
  }}>
    <div className={sx(styles.bar)} data-bridge-filters="" role="group" aria-label={t("bridge:bridge.label")}>
      {filters.map((name) => {
        const Icon = filterIcons[name];
        const count = name === "all" ? entries.length : entries.filter((entry) => entry[name]).length;
        if (name === "problems" && !count && filter !== name) return null;
        return <Button key={name} size="sm" xstyle={styles.action} data-bridge-filter={name}
          variant={name === filter ? "secondary" : "ghost"} aria-pressed={name === filter}
          onClick={() => reset(name, "")}>
          <Icon aria-hidden />
          {t(`bridge:bridge.${name}`)} <span className={sx(styles.count)}>{checking || failed ? "…" : count}</span>
        </Button>;
      })}
      {checking && <span role="status">{t("bridge:bridge.checking")}</span>}
    </div>
    {failed && <Button size="sm" variant="outline" onClick={() => { props.retry(); reviews.refresh(); }}>{t("bridge:bridge.retry")}</Button>}
    <div className={sx(styles.split)}>
      <div className={sx(styles.list, selected && expanded && styles.hideSmall)} ref={list}
        onScroll={(event) => { if (restored.current && event.currentTarget.clientHeight) session.scroll = event.currentTarget.scrollTop; }}>
        <div className={sx(styles.search)} ref={searchBar}>
          <Input value={query} onChange={(event) => reset(filter, event.target.value)}
            aria-label={t("bridge:bridge.search")} placeholder={t("bridge:bridge.search")} />
        </div>
        {!shown.length && !checking && !failed && <p className={sx(styles.content)}>{query ? t("bridge:bridge.empty") : t("bridge:bridge.caughtUp")}</p>}
        <div ref={windowed.listRef}>
          {windowed.slots.map((slot) => {
            if (slot.kind === "gap") return <div aria-hidden key={slot.key} style={{ blockSize: slot.size }} />;
            const entry = shown[slot.index]!;
            return <AuiButton layout="host" type="button" key={entry.key} ref={windowed.measureRef}
              data-windowed-key={entry.key} data-bridge-row="" data-bridge-source={entry.conversation ? "task" : entry.items[0]?.source} id={"bridge-" + entry.key}
              aria-pressed={entry === selected} tabIndex={entry === selected || !selected && !slot.index ? 0 : -1}
              xstyle={[styles.row, entry === selected && styles.selected, focusRing.ringInset, transition.colors]}
              onClick={() => choose(slot.index)}>
              <Summary selected={entry === selected} entry={entry} nowMs={nowMs} owners={owners} />
            </AuiButton>;
          })}
        </div>
      </div>
      {!selected && !checking && !failed && <div className={sx(styles.pane, styles.hideSmall)}>
        <div className={sx(styles.content)}>
          {key ? t("bridge:inlineAnswer.taskUnavailable") : filter === "all" && !query ? t("bridge:bridge.start") : t("bridge:bridge.resetHint")}
          {(key || filter !== "all" || query) && <Button size="sm" variant="outline" onClick={() => reset("all", "")}>{t("bridge:bridge.all")}</Button>}
        </div>
      </div>}
      {selected && <div className={sx(styles.pane, !expanded && styles.hideSmall)}>
        <Details switchRef={switchRef} key={selected.key} entry={selected} back={back} reviewing={reviewing} next={next >= 0 ? () => choose(next) : undefined} />
      </div>}
    </div>
  </div>;
}
