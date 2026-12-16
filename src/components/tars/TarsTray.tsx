import { SearchablePicker, type SearchablePickerOption } from "@/components/layout/settings-searchable-picker";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { ReportArtifactLink } from "@/components/agent-runs/ReportArtifactLink";
import { isLocalPreviewUrl, savedHtmlReference } from "@/lib/agent-runs/artifacts";
import { useLayoutEffect, useCallback, useMemo, useId, useImperativeHandle, useRef, useState, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { ToggleGroup } from "@/components/aui/components/ToggleGroup";
import { InformationListSearchField } from "@/components/layout/information-list-search-field";
import { ArrowLeft, ArrowUpRight, ChevronRight, MessageCircleReply, FileDiff, FileText, FolderTree, GitPullRequest, GripVertical, Link2, PanelRight, SearchCheck, type LucideIcon } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { Button, ExternalAnchor } from "@/components/ui";
import { tarsProfileIdOf } from "@/lib/tars/profile-id";
import { tarsNextAction } from "@/lib/tars/card-view";
import { Popover } from "@/components/aui/components/Popover";
import { StateMark } from "@/components/aui/components/StateMark";
import { StatusDot } from "@/components/aui/components/StatusDot";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { useShortcutHint } from "@/components/system/ShortcutKeys";
import { matchesKeybinding } from "@/lib/keybindings/keybinding-registry";
import { Toggle } from "@/components/aui/components/Toggle";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { textWrap } from "@/components/aui/recipes/text-wrap";
import { transition } from "@/components/aui/recipes/transition";
import { sx } from "@/components/aui/utils/stylex";
import type { TarsLane } from "@/lib/tars/attention";
import type { TarsQueueMove, TarsQueueMoveSource } from "@/lib/tars/conversation";
import { tarsQueueDropMove } from "@/lib/tars/queue-order";
import { SortableDropIndicator, useSortableListMonitor, useSortableRow } from "@/hooks/use-sortable-list";
import { trayRequestInfo, tarsQueueMoves, type TarsTrayCard as TarsTrayCardModel, type TarsTrayDecision, type TarsTrayModel, type TarsTrayStatus } from "@/lib/tars/tray-model";
import type { TarsControlOperation, TarsResponsibility } from "@/lib/tars/types";
import type { TarsOutput } from "@/lib/tars/outputs-model";
import type { TarsSideViewKind, TarsSideViewTarget } from "@/lib/tars/side-view";
import type { BridgeFocusTarget } from "@/store/bridge-focus-store";
import { tarsTrayStyles as styles } from "./tars-tray.styles";
import { TarsTrayCard } from "./TarsWorkCard";
import { useAppStore } from "@/store/app.store";
import { groupTarsTrayItems, type TarsTrayProject } from "@/lib/tars/tray-projects";
import { tarsClearStyles as clearStyles } from "./tars-clear.styles";

export { stateTone } from "./TarsRunMonitor";
export { TarsCardActions, TarsTrayCard } from "./TarsWorkCard";

/** Every tray control goes through the view's host action path; opening and folding are view-only. */
export interface TarsTrayActions {
  /** A link only for work still present in this profile's tray. */
  currentWorkId?: string;
  prerequisiteLink?: (from: TarsResponsibility, id: string) => (() => void) | undefined;
  readFailed?: boolean;
  busy: boolean;
  agentNameOf?: (id: string) => string | undefined;
  onFollowUp?: (row: TarsResponsibility, checkId?: string) => void;
  onAct: (row: TarsResponsibility, operation: TarsControlOperation) => void;
  onConfirm: (decision: TarsTrayDecision) => void;
  /** Opens the work's task, or the task a request waits in (`request`: a helper's task, in the workspace it runs in). */
  onOpenTask: (row: TarsResponsibility, request?: { taskId: string; workspaceId: string }) => void;
  /** Shows the work's waiting decision card in the conversation, where it is answered; absent, such a card offers Open task. */
  onViewProgress?: (row: TarsResponsibility, run: AgentRunDetail) => void;
  helperRuns?: ReadonlyMap<string, readonly AgentRunDetail[]>;
  workRequests?: ReadonlyMap<string, readonly SearchablePickerOption[]>;
  onChooseRequest?: (work: string, id: string) => void;
  onAnswer?: (row: TarsResponsibility) => void;
  onShowInBridge: (target: BridgeFocusTarget) => void;
  /** Opens the side view; absent where there is none (a card then has no report, request, timeline or changes link). */
  onOpenSide?: (target: TarsSideViewTarget) => void;
  /** Opens the execution workspace Tars created for the work; absent, a card offers no workspace shortcut. */
  onOpenWorkspace?: (row: TarsResponsibility) => void;
  /** Opens completed work's publish confirmation card; absent on bridges without publishing. */
  onPublish?: (row: TarsResponsibility) => void;
  /** Moves queued work in the queue through the host; absent, queued cards offer no Do first, Do later or drag. */
  onMove?: (row: TarsResponsibility, move: TarsQueueMove, source: TarsQueueMoveSource) => void;
}

/** One clearable lane: how many ended items a clear would hide now, how many are hidden, and the newest clear's Undo. */
export interface TarsTrayLaneClearing { clearable: number; hidden: number; onUndo: (() => void) | null; error?: string | null }

/** Clear for the Done lane and for the outputs list; absent on bridges without clearing. */
export interface TarsTrayClearing {
  onCleanup?: () => void;
  busy: boolean;
  done: TarsTrayLaneClearing;
  outputs: TarsTrayLaneClearing;
  onClear: (scope: "done" | "outputs") => void;
}

/**
 * A clearable list's controls: the newest clear's Undo, and Clear, which hides
 * the ended work the list shows now. The Done lane has them on the end of its
 * sticky header row, the outputs list in its title bar, so they stay in reach
 * however far the list scrolls. Nothing appears while there is nothing to do.
 */
function TarsLaneTools({ scope, clearing }: { scope: "done" | "outputs"; clearing: TarsTrayClearing }) {
  const { t } = useTranslation(["shell"]);
  const lane = clearing[scope];
  if (!lane.clearable && !lane.onUndo && !(scope === "done" && clearing.onCleanup)) return null;
  const label = t(scope === "done" ? "shell:tars.clear.lane.clearDone" : "shell:tars.clear.lane.clearOutputs");
  return <div className={sx(clearStyles.laneActions)} data-tars-lane-tools={scope}>
    {scope === "done" && clearing.onCleanup ? <div data-tars-cleanup-entry="">
      <Button variant="ghost" size="xs" aria-haspopup="dialog" data-tars-cleanup-open="" onClick={clearing.onCleanup}>{t("shell:tars.batch.entry")}</Button>
    </div> : null}
    {lane.onUndo ? <Button variant="ghost" size="xs" disabled={clearing.busy} data-tars-lane-undo={scope} onClick={lane.onUndo}>{t("shell:tars.clear.undo")}</Button> : null}
    {lane.clearable ? <Button variant="ghost" size="xs" disabled={clearing.busy} aria-label={label} title={label} data-tars-lane-clear={scope}
      onClick={() => clearing.onClear(scope)}>{t("shell:tars.clear.lane.clear")}</Button> : null}
  </div>;
}

/** Under a clearable list's header: how many ended items it leaves out, and a failed clear's reason. */
function TarsLaneNote({ scope, clearing }: { scope: "done" | "outputs"; clearing: TarsTrayClearing }) {
  const { t } = useTranslation(["shell"]);
  const lane = clearing[scope];
  if (!lane.hidden && !lane.error) return null;
  return <div className={sx(clearStyles.laneTools)} data-tars-lane-note={scope}>
    {lane.hidden ? <p className={sx(clearStyles.laneNote)} data-tars-lane-hidden={lane.hidden}>{t("shell:tars.clear.lane.hidden", { count: lane.hidden })}</p> : null}
    {lane.error ? <p className={sx(clearStyles.laneNote, clearStyles.laneError)} role="alert">{lane.error}</p> : null}
  </div>;
}

/** The queue moves list for the tray's drag and drop; one list, so a card only drops among queued work. */
const QUEUE_LIST_ID = "tars-queue";
/** The grip's keys, as `aria-keyshortcuts` names them. */
const QUEUE_MOVE_ARIA_KEYS = "Alt+ArrowUp Alt+ArrowDown";

/** The tray's three groups, in the order it shows them. */
export const TARS_TRAY_LANES: readonly TarsLane[] = ["needsYou", "running", "done"];
const LANES = TARS_TRAY_LANES;
/**
 * "16 need you · 2 in progress · 4 done": the lanes' own names and the
 * numbers their headers show (`tarsTrayLaneCount`), each part only when it
 * counts, so the indicator and the tray never disagree. Work that waits on
 * the user is in Needs you, and counted there; what work produced is counted
 * on the Outputs button. Before a successful read the indicator says so
 * instead of claiming there is no work.
 */
export function describeTarsTrayCounts(counts: TarsTrayModel["counts"], status: TarsTrayStatus = "ready") {
  if (status !== "ready") return i18n.t(`shell:tars.tray.indicator.${status}`);
  const parts = [
    counts.needsYou > 0 ? i18n.t("shell:tars.tray.indicator.needsYou", { count: counts.needsYou }) : null,
    counts.inProgress > 0 ? i18n.t("shell:tars.tray.indicator.inProgress", { count: counts.inProgress }) : null,
    counts.done > 0 ? i18n.t("shell:tars.tray.indicator.done", { count: counts.done }) : null,
  ].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(" · ") : i18n.t("shell:tars.tray.indicator.empty");
}

/** The number a lane's header shows, the same number the indicator says for it. */
export function tarsTrayLaneCount(counts: TarsTrayModel["counts"], lane: TarsLane) {
  return lane === "needsYou" ? counts.needsYou : lane === "running" ? counts.inProgress : counts.done;
}

function IndicatorLabel({ counts, status }: { counts: TarsTrayModel["counts"]; status: TarsTrayStatus }) {
  return <span className={sx(styles.indicator)} data-tars-tray-indicator={status}>
    {status === "stale" || status === "ready" && counts.needsYou > 0 ? <StatusDot tone="warning" size="sm" /> : null}
    {describeTarsTrayCounts(counts, status)}
  </span>;
}

/** The tray body before a successful read: checking, or a read that failed (the view's notice offers Retry). */
export function TarsTrayStatusNote({ status }: { status: Exclude<TarsTrayStatus, "ready" | "stale"> }) {
  const { t } = useTranslation(["shell"]);
  return <p className={sx(styles.empty)} role="status" data-tars-tray-status={status}>{t(`shell:tars.tray.body.${status}`)}</p>;
}

/**
 * The header indicator. Pinned (wide view) it shows or hides the tray beside
 * the conversation; narrow, it opens the tray as a popover anchored under it,
 * which Esc and an outside click close, returning focus to the indicator.
 */
export function TarsTrayToggle({ pinned, compact, counts, status = "ready", open, onOpenChange, panelId, children, headerActions }: {
  pinned: boolean; compact?: TarsTrayModel; counts: TarsTrayModel["counts"]; status?: TarsTrayStatus; open: boolean; onOpenChange: (open: boolean) => void; panelId: string; children: ReactNode; headerActions?: ReactNode;
}) {
  const { t } = useTranslation(["shell"]);
  if (pinned) {
    // Keep pending decisions visible. Otherwise show the last updated work the reader can open.
    const latest = compact && !counts.needsYou ? [...compact.lanes.running, ...compact.lanes.done]
      .reduce<TarsTrayCardModel | undefined>((last, card) => !last || card.row.updatedAt > last.row.updatedAt ? card : last, undefined) : undefined;
    const next = latest ? tarsNextAction(latest, { answer: false, report: false }) : null;
    const summary = latest && next ? t("shell:tars.tray.latest", { title: latest.row.title, state: next.line }) : null;
    // The pinned tray is removed while folded, so the indicator points at it only while it is there.
    return <Button variant="secondary" size="sm" aria-expanded={open} aria-controls={open ? panelId : undefined} title={t(open ? "shell:tars.tray.indicator.hide" : "shell:tars.tray.indicator.show")}
      onClick={() => onOpenChange(!open)}>{summary && next ? <span className={sx(styles.indicator)} data-tars-tray-indicator={status}>
        <StateMark state={next.mark} size="sm" motion="still" />
        <span className={sx(styles.latest)} title={summary} data-tars-latest-work={latest?.row.id}>{summary}</span>
      </span> : <IndicatorLabel counts={counts} status={status} />}</Button>;
  }
  return <Popover open={open} onOpenChange={onOpenChange} trigger={<IndicatorLabel counts={counts} status={status} />} triggerProps={{ size: "sm" }} placement="bottom-end"
    padding={false} title={t("shell:tars.tray.title")} headerActions={headerActions} xstyle={styles.popover}>
    <div id={panelId} className={sx(styles.popoverBody, textWrap.keepAll)}>{children}</div>
  </Popover>;
}

/**
 * A queued card in the queue's drag-and-drop list. Its grip, leading the
 * card's state line, is the drag handle and, focused, the keyboard handle:
 * Alt+ArrowUp and Alt+ArrowDown do what Do first and Do later in its detail's
 * menu do. The grip leads the card's next-action line.
 */
function TarsQueuedCardItem({ card, actions, sortable }: { card: TarsTrayCardModel; actions: TarsTrayActions; sortable: boolean }) {
  const { t } = useTranslation(["shell"]);
  const { row } = card;
  const { setRowElement, setHandleElement, isDragging, closestEdge } = useSortableRow({
    listId: QUEUE_LIST_ID, itemId: row.id, disabled: !sortable || actions.busy, preview: { title: row.title },
  });
  const moves = tarsQueueMoves(card.queue);
  const shortcut = useShortcutHint("tars.move-queue-item");
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || !matchesKeybinding("tars.move-queue-item", event)) return;
    event.preventDefault();
    event.stopPropagation();
    const direction = event.key === "ArrowUp" ? "earlier" : "later";
    if (!actions.busy && moves.includes(direction)) actions.onMove?.(row, { direction }, "click");
  };
  const grip = sortable ? <Tooltip content={t("shell:tars.tray.reorder.hint")} shortcut={shortcut}>
    <Button ref={setHandleElement} variant="ghost" size="icon-xs" data-tars-queue-grip={row.id}
      aria-label={t("shell:tars.tray.reorder.handle", { title: row.title })}
      aria-keyshortcuts={QUEUE_MOVE_ARIA_KEYS} onKeyDown={onKeyDown}><GripVertical aria-hidden /></Button>
  </Tooltip> : undefined;
  return <li ref={setRowElement} className={sx(styles.cardItem, styles.queuedItem, isDragging && styles.queuedItemDragging)} data-tars-queue-item={row.id}
    data-tars-queue-position={card.queue ? card.queue.position : undefined}>
    <TarsTrayCard card={card} actions={actions} grip={grip} />
    {closestEdge ? <SortableDropIndicator edge={closestEdge} /> : null}
  </li>;
}

const OUTPUT_KIND: Record<Exclude<TarsOutput["kind"], "link" | "pullRequest">, TarsSideViewKind> = { report: "report", changes: "changes", review: "review" };

/** A verdict as the run records it, as its translation key. */
export const REVIEW_VERDICT_KEY = { passed: "passed", "changes-requested": "changesRequested", none: "none" } as const;

function outputLabel(output: TarsOutput) {
  switch (output.kind) {
    case "report": return i18n.t(`shell:tars.tray.outputs.report.${output.outcome}`);
    case "changes": return output.files === null ? i18n.t("shell:tars.tray.outputs.changesUncounted") : i18n.t("shell:tars.tray.outputs.changes", { count: output.files });
    case "review": return i18n.t(`shell:tars.tray.outputs.review.${REVIEW_VERDICT_KEY[output.verdict ?? "none"]}`);
    case "link": return output.label;
    case "pullRequest": return output.number ? i18n.t("shell:tars.publish.outputs.pullRequest", { number: output.number }) : i18n.t("shell:tars.publish.outputs.pullRequestUnnumbered");
  }
}

/** Each output's kind as a glyph; a side-view output wears the side view's own glyph for it. */
const OUTPUT_ICON: Record<TarsOutput["kind"], LucideIcon> = { report: FileText, changes: FileDiff, review: SearchCheck, pullRequest: GitPullRequest, link: Link2 };

/**
 * What finished or running work produced. Every row says its kind with a
 * glyph, then where it opens on the end: the side view beside the
 * conversation, or the browser for a recorded link or pull request. The whole
 * row is the opener, with the quiet hover and the focus ring.
 */
export function TarsOutputList({ outputs, onOpenSide }: { outputs: readonly TarsOutput[]; onOpenSide?: (target: TarsSideViewTarget) => void }) {
  const { t } = useTranslation(["shell"]);
  if (!outputs.length) return <p className={sx(styles.empty)}>{t("shell:tars.tray.emptyLane.outputs")}</p>;
  return <ul className={sx(styles.cards, styles.outputList)} data-tars-outputs="">
    {outputs.map((output, index) => {
      const label = outputLabel(output);
      const KindIcon = OUTPUT_ICON[output.kind];
      const saved = output.kind === "link" && savedHtmlReference(output.url);
      const external = !saved && (output.kind === "link" || output.kind === "pullRequest");
      const opens = saved ? i18n.t("agentRuns:artifacts.saved") : t(external ? "shell:tars.tray.outputs.opensExternal" : "shell:tars.tray.outputs.opensSide");
      const content = <>
        <span className={sx(styles.outputGlyph)}><KindIcon aria-hidden className={sx(styles.outputIcon)} /></span>
        <span className={sx(styles.outputText)}>
          <span className={sx(styles.outputLabel)}>{label}</span>
          <span className={sx(styles.outputMeta)}>{output.title}{saved ? ` · ${i18n.t("agentRuns:artifacts.saved")}` : output.kind === "link" && isLocalPreviewUrl(output.url) ? ` · ${i18n.t("agentRuns:artifacts.liveLink")}` : ""}</span>
        </span>
        <span className={sx(styles.outputGlyph)} title={opens}>
          {external ? <ArrowUpRight aria-hidden className={sx(styles.outputIcon)} /> : <PanelRight aria-hidden className={sx(styles.outputIcon)} />}
        </span>
        {/* The side-view button is named by its label; a link reads its text, so it says where it opens in words. */}
        {external ? <VisuallyHidden>{opens}</VisuallyHidden> : null}
      </>;
      return <li key={`${output.responsibilityId}:${output.kind}:${index}`} className={sx(styles.cardItem, styles.outputItem, styles.output)} data-tars-output={output.kind}
        data-tars-output-opens={saved ? "saved" : external ? "external" : "side"}>
        {output.kind === "link" ? <ReportArtifactLink link={output} xstyle={[focusRing.ring, transition.colors, styles.outputRow]}>{content}</ReportArtifactLink> : output.kind === "pullRequest"
          ? <ExternalAnchor href={output.url} xstyle={[focusRing.ring, transition.colors, styles.outputRow]}>{content}</ExternalAnchor>
          : <Button variant="ghost" size="sm" layout="host" xstyle={styles.outputRow} disabled={!onOpenSide}
            aria-label={t("shell:tars.tray.outputs.open", { label, title: output.title })}
            onClick={() => onOpenSide?.({ responsibilityId: output.responsibilityId, agentRunId: output.agentRunId, kind: OUTPUT_KIND[output.kind] })}>{content}</Button>}
      </li>;
    })}
  </ul>;
}

/** A project disclosure counts the work cards (or outputs) under it, as a lane header does. */
function TarsProjectGroups<T>({ items, pathOf, projects, render, keepVisible, pages }: {
  pages?: Map<string, number>;
  keepVisible?: (item: T) => boolean;
  items: readonly T[]; pathOf: (item: T) => string | null | undefined; projects: readonly TarsTrayProject[]; render: (items: T[]) => ReactNode;
}) {
  const { t } = useTranslation(["shell"]);
  const id = useId();
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [limits, setLimits] = useState(() => new Map(pages));
  return groupTarsTrayItems(items, pathOf, projects).map((group, index) => {
    const open = !folded.has(group.key);
    const limit = limits.get(group.key) ?? DONE_PAGE_SIZE;
    let shown = 0;
    const visible = keepVisible && group.items.length > limit
      ? group.items.filter(item => keepVisible(item) || shown++ < limit) : group.items;
    const remaining = group.items.length - visible.length;
    const panelId = `${id}-${index}`;
    return <section key={group.key} data-tars-project={group.key}>
      <Button variant="ghost" size="sm" xstyle={styles.projectTrigger} aria-expanded={open} aria-controls={panelId}
        onClick={() => setFolded((previous) => { const next = new Set(previous); if (open) next.add(group.key); else next.delete(group.key); return next; })}>
        <ChevronRight aria-hidden className={sx(styles.chevron, transition.transform, open && styles.chevronOpen)} />
        <span className={sx(styles.projectName)} title={group.key}>{group.label ?? t("shell:tars.tray.grouping.unknown")}</span>
        <span className={sx(styles.sectionCount)} data-tars-project-count={group.items.length}>{group.items.length}</span>
      </Button>
      <div id={panelId} hidden={!open}>
        {render(visible)}
        {remaining ? <div className={sx(styles.search)}>
          <Button variant="secondary" size="sm" data-tars-more-project={group.key}
            onClick={() => {
              pages?.set(group.key, limit + DONE_PAGE_SIZE);
              setLimits(previous => new Map(previous).set(group.key, limit + DONE_PAGE_SIZE));
            }}>
            {t("shell:tars.tray.moreDone", { count: remaining })}
          </Button>
        </div> : null}
      </div>
    </section>;
  });
}

/** A single scroll surface, with no disclosure between the user and a waiting request. */
function TarsLaneHeader({ lane, count, surface, tools, pending }: {
  lane: TarsLane; count: number; surface: TarsTraySurface; tools?: ReactNode; pending: number;
}) {
  const { t } = useTranslation(["shell"]);
  return <div className={sx(styles.laneHead, surface === "raised" ? styles.laneHeadOnRaised : styles.laneHeadOnCanvas)} data-tars-lane-head={lane}>
    <h3 tabIndex={-1} className={sx(styles.laneHeader, styles.sectionTitle, count === 0 && styles.sectionTitleEmpty)}>
      {t(`shell:tars.tray.lanes.${lane}`)}<span className={sx(styles.sectionCount)} data-tars-lane-count={count}>{count}</span>
    </h3>
    {pending > 0 ? <span className={sx(styles.meta)}>{t("shell:tars.tray.toReview", { count: pending })}</span> : null}
    {tools}
  </div>;
}

/** Only opens the original request. Never confirm, publish, resume or otherwise act from a collapsed tray. */
export function TarsQuickAnswer({ model, actions }: { model: TarsTrayModel; actions: TarsTrayActions }) {
  const { t } = useTranslation(["shell"]);
  const answers = model.lanes.needsYou.filter((card) => tarsNextAction(card, {
    answer: Boolean(actions.onAnswer), report: Boolean(actions.onOpenSide),
  }).primary?.kind === "answer");
  const first = answers[0];
  if (!first || !actions.onAnswer) return null;
  const count = answers.reduce((sum, card) => sum + (trayRequestInfo(card)?.count ?? 1), 0);
  return <Button variant="secondary" size="sm" title={first.row.title} data-tars-quick-answer={first.row.id}
    aria-label={t("shell:tars.tray.answerWork", { title: first.row.title })} onClick={() => actions.onAnswer?.(first.row)}>
    <MessageCircleReply aria-hidden />{t("shell:tars.tray.answers", { count })}
  </Button>;
}

/** What the tray sits on, which its sticky lane headers paint: the view's canvas when pinned, the popover's raised surface otherwise. */
export type TarsTraySurface = "canvas" | "raised";

/** A view-only toggle in the tray's title bar, shared by the panel and popover. */
export function TarsTrayGroupingButton({ grouped, onChange }: { grouped: boolean; onChange: (next: boolean) => void }) {
  const { t } = useTranslation(["shell"]);
  const label = t("shell:tars.tray.grouping.toggle");
  return <Tooltip content={label}><Toggle size="sm" iconOnly pressed={grouped} onPressedChange={onChange}
    data-tars-group-projects="" icon={<FolderTree aria-hidden className={sx(styles.groupingIcon)} />}>
    {label}
  </Toggle></Tooltip>;
}

/**
 * What Tars work produced, behind one button in the tray's title bar: the
 * button says how many outputs there are and opens their list, with the
 * list's Clear and Undo in its own title bar. The tray's body keeps to the
 * three groups of work.
 */
export function TarsOutputsButton({ outputs, clearing, onOpenSide, grouped = false, pathOf }: {
  outputs: readonly TarsOutput[]; clearing?: TarsTrayClearing; onOpenSide?: (target: TarsSideViewTarget) => void;
  grouped?: boolean; pathOf?: (output: TarsOutput) => string | null | undefined;
}) {
  const { t } = useTranslation(["shell"]);
  const projects = useTarsTrayProjects();
  const sources = new Map<string, { title: string; responsibilityId: string; labels: string[] }>();
  for (const output of outputs) {
    if (output.kind !== "link" || !output.agentRunId) continue;
    const source = sources.get(output.agentRunId);
    if (source) source.labels.push(output.label);
    else sources.set(output.agentRunId, { title: output.title, responsibilityId: output.responsibilityId, labels: [output.label] });
  }
  const [open, setOpen] = useState(false);
  // Opening an output in the side view leaves the list, as following a link does.
  const openSide = onOpenSide ? (target: TarsSideViewTarget) => { setOpen(false); onOpenSide(target); } : undefined;
  // Nothing to list and nothing cleared to bring back: no button.
  if (!outputs.length && !clearing?.outputs.hidden) return null;
  return <Popover open={open} onOpenChange={setOpen} placement="bottom-end" padding={false} title={t("shell:tars.tray.outputsButton.title")}
    trigger={<span className={sx(styles.indicator)} data-tars-outputs-button={outputs.length}>{t("shell:tars.tray.outputsButton.label", { count: outputs.length })}</span>}
    triggerProps={{ size: "sm" }} headerActions={clearing ? <TarsLaneTools scope="outputs" clearing={clearing} /> : undefined} xstyle={styles.popover}>
    <div className={sx(styles.popoverBody, textWrap.keepAll)} data-tars-outputs-panel="">
      {sources.size && openSide ? <div className={sx(styles.search)}>
        <SearchablePicker aria-label={t("shell:tars.tray.outputRun")}
          trigger={<Button size="xs" variant="secondary" data-tars-output-source="" />}
          triggerContent={<>{t("shell:tars.tray.outputRun")}<ChevronRight aria-hidden /></>}
          placeholder={t("shell:tars.tray.outputRun")} searchPlaceholder={t("shell:tars.tray.sourceSearch")}
          emptyText={t("shell:tars.tray.noMatch")} popupXstyle={styles.popover}
          options={Array.from(sources, ([value, output]) => ({ value, label: output.title, detail: value, keywords: [value, output.responsibilityId, ...output.labels] }))}
          onSelect={agentRunId => {
            const source = sources.get(agentRunId);
            if (source) openSide({ responsibilityId: source.responsibilityId, agentRunId, kind: "timeline" });
          }} />
      </div> : null}
      {clearing ? <TarsLaneNote scope="outputs" clearing={clearing} /> : null}
      {!outputs.length && clearing?.outputs.hidden ? null : grouped && pathOf && outputs.length > 0
        ? <TarsProjectGroups items={outputs} pathOf={pathOf} projects={projects} render={(items) => <TarsOutputList outputs={items} onOpenSide={openSide} />} />
        : <TarsOutputList outputs={outputs} onOpenSide={openSide} />}
    </div>
  </Popover>;
}

/** The projects the tray can group by: the registered repositories and the one open now. */
function useTarsTrayProjects(): readonly TarsTrayProject[] {
  const registered = useAppStore((state) => state.recentRepositories);
  const repositoryPath = useAppStore((state) => state.repositoryPath);
  const repositoryName = useAppStore((state) => state.repositoryName);
  return repositoryPath ? [...registered, { repositoryPath, repositoryName: repositoryName ?? "" }] : registered;
}

const DONE_PAGE_SIZE = 12;

export type TrayMemory = { query: string; scope: TarsLane | "all"; doneLimit: number; pages: Map<string, number>; top: number };

export function TarsTray({ model, actions, clearing, surface = "canvas", grouped, clearSearchRef, memory }: {
  model: TarsTrayModel; actions: TarsTrayActions; clearing?: TarsTrayClearing; surface?: TarsTraySurface; grouped: boolean;
  clearSearchRef?: Ref<() => void>;
  memory?: RefObject<TrayMemory | null>;
}) {
  const { t } = useTranslation(["shell"]);
  const projects = useTarsTrayProjects();
  const [savedQuery, setQuery] = useState(() => memory?.current?.query ?? "");
  const [savedScope, setScope] = useState<TarsLane | "all">(() => memory?.current?.scope ?? "all");
  // Follow a chain without changing the saved search or the conversation's selected work.
  const [trail, setTrail] = useState<string[]>([]);
  const previous = trail.at(-2);
  const target = trail.at(-1);
  const query = target ? "" : savedQuery;
  const scope = target ? "all" : savedScope;
  const [pages] = useState(() => memory?.current?.pages ?? new Map<string, number>());
  const list = useRef<HTMLDivElement>(null);
  const attachList = useCallback((element: HTMLDivElement | null) => {
    list.current = element;
    if (!element) return;
    element.scrollTop = memory?.current?.top ?? 0;
    return () => {
      if (memory?.current) memory.current.top = element.scrollTop;
      list.current = null;
    };
  }, [memory]);
  // External shortcuts can reveal a filtered-out card without lifting every keystroke into the conversation.
  useImperativeHandle(clearSearchRef, () => () => { setTrail([]); setQuery(""); setScope("all"); }, []);
  const [focused, setFocused] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const [doneLimit, setDoneLimit] = useState(() => memory?.current?.doneLimit ?? DONE_PAGE_SIZE);
  useLayoutEffect(() => {
    if (memory) memory.current = { query: savedQuery, scope: savedScope, doneLimit, pages, top: list.current?.scrollTop ?? 0 };
  }, [memory, savedQuery, savedScope, doneLimit, pages]);
  const term = query.trim().toLowerCase();
  const words = term.split(/\s+/);
  const all = useMemo(() => Object.values(model.lanes).flat(), [model.lanes]);
  const byId = useMemo(() => new Map(all.map(card => [card.row.id, card.row])), [all]);
  const back = previous && byId.get(previous);
  const pendingFocus = useRef<string | null>(null);
  const prerequisiteLink: TarsTrayActions["prerequisiteLink"] = (from, id) => {
    const row = byId.get(id);
    if (!row || id === from.id || tarsProfileIdOf(row) !== tarsProfileIdOf(from)) return;
    return () => {
      pendingFocus.current = id;
      setTrail(current => current.at(-1) === from.id ? [...current, id] : [from.id, id]);
    };
  };
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    const card = list.current?.querySelector<HTMLElement>(`[data-tars-card="${CSS.escape(id)}"]`);
    if (!card) { pendingFocus.current = null; search.current?.focus(); return; }
    const group = card.closest("[data-tars-project]")?.querySelector<HTMLElement>(":scope > button[aria-expanded='false']");
    // Focusing the task button would open its tooltip over the return control.
    const focusHeading = () => {
      pendingFocus.current = null;
      const heading = card.querySelector<HTMLElement>("[data-tars-work-heading]");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "center" });
    };
    if (!group) return focusHeading();
    group.click();
    const frame = requestAnimationFrame(focusHeading);
    return () => cancelAnimationFrame(frame);
  }, [trail]);
  const projectNames = term ? new Map(projects.map(project => [project.repositoryPath, project.repositoryName])) : null;
  const matches = (card: TarsTrayCardModel) => {
    const { row } = card;
    const fields = [row.title, row.id, row.taskId, card.branch, row.repositoryPath, projectNames?.get(row.repositoryPath),
      row.agentId, row.agentId && actions.agentNameOf?.(row.agentId)].map(value => value?.toLowerCase());
    return words.every(word => fields.some(value => value?.includes(word)));
  };
  const lanes = LANES.filter(lane => scope === "all" || scope === lane)
    .map(lane => ({ lane, cards: term ? model.lanes[lane].filter(matches) : model.lanes[lane] }));
  // Moves refer to the global queue. A filtered neighbor may be several positions away.
  const queued = all.filter(card => card.queue);
  const filtered = savedQuery.trim() || queued.some(card => savedScope !== "all" && card.lane !== savedScope);
  const currentActions = target ? { ...actions, currentWorkId: target } : actions;
  const visibleActions = { ...currentActions, prerequisiteLink, onMove: filtered ? undefined : actions.onMove };
  // Reordering needs the host's move path and something to reorder with.
  const sortable = Boolean(visibleActions.onMove) && queued.length > 1;
  useSortableListMonitor({
    isListMatch: (listId) => listId === QUEUE_LIST_ID,
    onReorder: (event) => {
      const source = queued.find((card) => card.row.id === event.sourceId);
      const move = source ? tarsQueueDropMove(queued.map((card) => card.row), event.sourceId, event.targetId, event.closestEdge === "bottom" ? "bottom" : "top") : null;
      if (source && move && !actions.busy) visibleActions.onMove?.(source.row, move, "drag");
    },
  });
  const renderCards = (cards: readonly TarsTrayCardModel[]) => <ul className={sx(styles.cards)}>
    {cards.map((card) => card.queue ? <TarsQueuedCardItem key={card.row.id} card={card} actions={visibleActions} sortable={sortable} />
      : <li key={card.row.id} className={sx(styles.cardItem)}><TarsTrayCard card={card} actions={currentActions}
        deferDetail={card.lane === "done" && !card.reviewPending && model.lanes.done.length > DONE_PAGE_SIZE} /></li>)}
  </ul>;
  const showFilters = all.length >= 6 || query || focused || scope !== "all";
  return <div data-tars-tray="" className={sx(styles.tray)}>
    {target ? <div className={sx(styles.filters)}>
      <Button variant="ghost" size="sm" data-tars-back-to-work="" xstyle={styles.projectTrigger}
        onClick={() => {
          pendingFocus.current = back ? back.id : null;
          setTrail(current => current.length > 2 && back ? current.slice(0, -1) : []);
        }}>
        <ArrowLeft aria-hidden /><span className={sx(styles.projectName)}>{back
          ? t("shell:tars.tray.backToWork", { title: back.title }) : t("shell:tars.tray.backToList")}</span>
      </Button>
    </div> : showFilters ? <div className={sx(styles.filters)} data-tars-filters="">
      <InformationListSearchField inputRef={search} query={query} onQueryChange={value => {
        setQuery(value);
        list.current?.scrollTo(0, 0);
      }} onFocusChange={setFocused}
        label={t("shell:tars.tray.search")} placeholder={t("shell:tars.tray.search")} clearLabel={t("shell:tars.tray.clearSearch")} />
      <ToggleGroup density="compact" aria-label={t("shell:tars.tray.filterByState")} value={[scope]}
        options={[{ value: "all", label: t("shell:tars.tray.all") }, ...LANES.map(lane => ({
          value: lane, label: t(`shell:tars.tray.lanes.${lane}`),
        }))]}
        onValueChange={([value]) => {
          setScope(LANES.find(lane => lane === value) ?? "all");
          list.current?.scrollTo(0, 0);
        }} />
    </div> : null}
    <div ref={attachList} className={sx(styles.list)} data-tars-tray-list="">
      {term && lanes.every(({ cards }) => !cards.length) ? <div className={sx(styles.empty, styles.recovery)}>
        <span role="status">{t("shell:tars.tray.noMatch")}</span>
        <Button size="xs" variant="secondary" onClick={() => {
          if (scope !== "all") setScope("all"); else setQuery("");
          search.current?.focus();
        }}>{t(scope !== "all" ? "shell:tars.tray.findAll" : "shell:tars.tray.clearSearch")}</Button>
      </div> : null}
      {!term && scope !== "all" && !model.lanes[scope].length ? <p role="status" className={sx(styles.empty)}>{t(`shell:tars.tray.emptyLane.${scope}`)}</p> : null}
      {lanes.map(({ lane, cards: matching }) => {
        const tools = lane === "done" && !savedQuery.trim() ? clearing : undefined;
        if (!matching.length && !(tools?.done.hidden || tools?.done.onUndo || tools?.done.error || tools?.onCleanup)) return null;
        // Never hide a pending review. Grouped lists need every project and its full count.
        let shown = 0;
        const cards = lane === "done" && !grouped && matching.length > doneLimit
          ? matching.filter(card => card.row.id === target || card.reviewPending || shown++ < doneLimit) : matching;
        const remaining = matching.length - cards.length;
        return <section key={lane} data-tars-tray-lane={lane}>
          <TarsLaneHeader lane={lane} count={term ? matching.length : tarsTrayLaneCount(model.counts, lane)} surface={surface} pending={cards.filter((card) => card.reviewPending).length}
            tools={tools ? <TarsLaneTools scope="done" clearing={tools} /> : undefined} />
          {tools ? <TarsLaneNote scope="done" clearing={tools} /> : null}
          {cards.length ? grouped ? <>
              <TarsProjectGroups pages={lane === "done" ? pages : undefined} items={cards.filter((card) => !card.queue)} pathOf={(card) => card.row.repositoryPath} keepVisible={lane === "done" ? card => card.row.id === target || Boolean(card.reviewPending) : undefined} projects={projects} render={renderCards} />
              {cards.some((card) => card.queue) ? <><p className={sx(styles.empty)}>{t("shell:tars.tray.grouping.queue")}</p>{renderCards(cards.filter((card) => card.queue))}</> : null}
          </> : renderCards(cards) : null}
          {remaining ? <div className={sx(styles.search)}><Button variant="secondary" size="sm" data-tars-show-more=""
            onClick={() => setDoneLimit(limit => limit + DONE_PAGE_SIZE)}>{t("shell:tars.tray.moreDone", { count: remaining })}</Button></div> : null}
        </section>;
      })}
    </div>
  </div>;
}
