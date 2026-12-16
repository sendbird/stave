import { SearchablePicker } from "@/components/layout/settings-searchable-picker";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { tarsDockStyles } from "./tars-decision-dock.styles";
import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { CircleAlert, ChevronDown, ChevronRight, FileDiff, FileText, FolderGit2, GitBranch, GitPullRequest } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { formatDateTime, formatNumber, formatTimeAgo } from "@/i18n/format";
import { Button } from "@/components/ui";
import { normalizeExternalUrl, openExternalUrl } from "@/lib/external-links";
import { Badge } from "@/components/aui/components/Badge";
import { DropdownMenu } from "@/components/aui/components/DropdownMenu";
import { runStyles } from "@/components/aui/components/RunMonitor";
import { StateMark } from "@/components/aui/components/StateMark";
import { StatusDot } from "@/components/aui/components/StatusDot";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { transition } from "@/components/aui/recipes/transition";
import { sx } from "@/components/aui/utils/stylex";
import { agentRunStyles } from "@/components/agent-runs/agent-runs.styles";
import { DailyLimitSettingsLink } from "@/components/usage/DailyLimits";
import { describeUsageShort } from "@/lib/agent-runs/usage";
import { BRIDGE_ATTENTION_KIND_LABEL } from "@/lib/bridge/bridge-vocabulary";
import { orderTarsDock } from "@/lib/tars/agent-requests";
import { isTarsPublicationFailed, tarsStateSignalId } from "@/lib/tars/attention";
import { describeTarsPublishFailure, tarsCardShortcuts, tarsNextAction, tarsTaskOpens, type TarsCardPrimary, type TarsNextAction } from "@/lib/tars/card-view";
import { TARS_IRREVERSIBLE_OPERATIONS } from "@/lib/tars/conversation";
import { describePrerequisite, describeTarsMergeArchiveNote, describeTarsQueueWait, describeTarsResponsibilityDetail, describeTarsResponsibilityDiagnostic, describeTarsWorkingChanges } from "@/lib/tars/detail";
import { describeTarsModelSelection } from "@/lib/tars/model-selection";
import { isTarsPublishable } from "@/lib/tars/publish-model";
import { trayRequestInfo, tarsCardActions, type TarsCardAction, type TarsTrayAttentionInput, type TarsTrayAttentionRow, type TarsTrayCard as TarsTrayCardModel } from "@/lib/tars/tray-model";
import type { TarsControlOperation, TarsResponsibility } from "@/lib/tars/types";
import { openDailyLimitSettings } from "@/lib/usage/daily-limit-navigation";
import { TarsDiagnosticDetail } from "./TarsDiagnosticDetail";
import { TarsLiveLine, TarsRecentProgress, tarsLiveLineShows } from "./TarsLiveProgress";
import { TarsPublishEntry } from "./TarsPublishEntry";
import { TarsRunStages, TarsWorkViews } from "./TarsRunMonitor";
import type { TarsTrayActions } from "./TarsTray";
import { tarsMonitorStyles as monitorStyles } from "./tars-monitor.styles";
import { tarsTrayStyles as styles } from "./tars-tray.styles";
import { useTarsLiveProgress } from "./use-tars-live-progress";

export const CONTROL_LABEL = {
  pause: "shell:tars.pause", resume: "shell:tars.resume", takeover: "shell:tars.takeOver", handBack: "shell:tars.handBack", cancel: "shell:tars.cancel",
  acceptCompletion: "shell:tars.acceptCompletion", startNow: "shell:tars.startNow", extend: "shell:tars.extend",
  retryStage: "shell:tars.retryStage", skipStage: "shell:tars.skipStage", signOff: "shell:tars.signOff",
  approve: "shell:tars.approve", deny: "shell:tars.deny", answer: "shell:tars.answer", message: "shell:tars.message", requestChanges: "shell:tars.requestChanges",
} as const satisfies Record<TarsControlOperation, string>;

/** The kind badge and short text of one attention row; Tars's kinds get Tars's words. */
function describeAttention(row: TarsResponsibility, entry: TarsTrayAttentionRow<TarsTrayAttentionInput>) {
  const { item, decision } = entry;
  if (item.kind === "tars-decision") {
    // The row Stave adds for a ready result says so; a decision Tars proposed or asked about that result keeps its own words.
    if (item.id === tarsStateSignalId(row)) return { label: i18n.t("shell:tars.states.resultReady"), text: i18n.t("shell:tars.states.resultReady") };
    // A decision with several options is answered in the conversation; its row says what it asks.
    return { label: i18n.t("shell:tars.tray.attention.decision"), text: decision ? i18n.t(`shell:tars.tray.decision.${decision.operation}`)
      : item.detail?.trim() || i18n.t("shell:tars.tray.decision.answerInConversation") };
  }
  if (item.kind === "tars-blocked") {
    // A ready result stopped by its publication says that failure, not the run's own detail.
    return { label: i18n.t("shell:tars.tray.attention.blocked"), text: isTarsPublicationFailed(row) ? describeTarsPublishFailure(row)
      : describeTarsResponsibilityDetail(row) ?? i18n.t("shell:tars.tray.blockedDetail") };
  }
  const label = (BRIDGE_ATTENTION_KIND_LABEL as Readonly<Record<string, string | undefined>>)[item.kind];
  return { label: label ?? i18n.t("shell:tars.tray.attention.other"), text: item.detail?.trim() || null };
}

/** What an action is called: its control, the proposal it confirms, the Bridge row, or a queue move. */
function actionLabel(action: TarsCardAction) {
  if (action.kind === "bridge") return i18n.t("shell:tars.tray.showInBridge");
  if (action.kind === "confirm") return i18n.t(`shell:tars.tray.confirm.${action.decision.operation}`);
  if (action.kind === "move") return i18n.t(action.direction === "earlier" ? "shell:tars.tray.moveEarlier" : "shell:tars.tray.moveLater");
  return i18n.t(CONTROL_LABEL[action.operation]);
}

/** Whether a control row's action is the one the card already shows under its line. */
function isShown(action: TarsCardAction, shown: TarsCardPrimary | null | undefined) {
  if (!shown) return false;
  if (action.kind === "control") return shown.kind === "control" && shown.operation === action.operation;
  return action.kind === "confirm" && shown.kind === "confirm" && shown.decision.messageId === action.decision.messageId && shown.decision.actionIndex === action.decision.actionIndex;
}

/**
 * Manage opens from the card header, independently of the progress disclosure.
 * Put the state's control first and separate irreversible actions at the end.
 * `shown` is the action the card already shows under its line, which
 * is left out here so no control appears twice. The work's task opens from
 * the card's title. A proposal that cannot be undone wears the danger tone,
 * as on its decision card. Every control goes through the view's host action path.
 */
export function TarsCardActions({ card, actions, shown }: { card: TarsTrayCardModel; actions: TarsTrayActions; shown?: TarsCardPrimary | null }) {
  const { t } = useTranslation(["shell"]);
  const { row } = card;
  const offered = tarsCardActions(card);
  const primary = offered.primary && !isShown(offered.primary, shown) ? offered.primary : null;
  // Queue moves need the host's move path; a bridge without it offers none.
  const more = offered.more.filter((action) => (action.kind !== "move" || actions.onMove) && !isShown(action, shown));
  const run = (action: TarsCardAction) => {
    if (action.kind === "bridge") { if (card.bridgeTarget) actions.onShowInBridge(card.bridgeTarget); return; }
    if (action.kind === "move") { actions.onMove?.(row, { direction: action.direction }, "click"); return; }
    if (action.kind === "confirm") actions.onConfirm(action.decision);
    else actions.onAct(row, action.operation);
  };
  const items = (primary ? [primary, ...more] : more).map((action) => ({
    label: actionLabel(action),
    tone: (action.kind === "control" && TARS_IRREVERSIBLE_OPERATIONS.has(action.operation)) ||
      (action.kind === "confirm" && TARS_IRREVERSIBLE_OPERATIONS.has(action.decision.operation)) ? "danger" as const : "neutral" as const,
    disabled: action.kind !== "bridge" && actions.busy,
    onSelect: () => run(action),
  }));
  const followUp = actions.onFollowUp;
  // The menu owns focus until it closes. Then the selected work can take typing focus.
  const composing = useRef(false);
  const groups = [
    { items: items.filter(item => item.tone === "neutral") },
    { items: followUp && shown?.kind !== "followUp" ? [{ label: t("shell:tars.selection.followUp"), onSelect: () => { composing.current = true; } }] : [] },
    { items: items.filter(item => item.tone === "danger") },
  ].filter(group => group.items.length);
  if (!groups.length) return null;
  const moreLabel = t("shell:tars.tray.moreActions", { title: row.title });
  return <DropdownMenu placement="bottom-end"
      onOpenChangeComplete={open => {
        if (!open && composing.current) {
          composing.current = false;
          followUp?.(row);
        }
      }}
      finalFocus={() => !composing.current}
      trigger={<>{t("shell:tars.tray.manage")}<ChevronDown aria-hidden /></>}
      triggerProps={{ render: (props) => <Tooltip content={t("shell:tars.tray.controls", { title: row.title })}>
        <Button {...props} variant="ghost" size="xs" aria-label={moreLabel} data-tars-more-actions={row.id} />
      </Tooltip> }}
      groups={groups} />;
}

/**
 * The card's one button, under its line. What the user has to do is the
 * filled rung (the danger tone when it cannot be undone); a step that is not
 * the user's is one quiet-weight secondary control.
 */
export function TarsCardPrimaryAction({ row, next, actions }: { row: TarsResponsibility; next: Pick<TarsNextAction, "actor" | "primary" | "code">; actions: TarsTrayActions }) {
  const { t } = useTranslation(["shell"]);
  const { primary } = next;
  if (!primary) return null;
  const yours = next.actor === "you";
  const variant = yours ? "default" as const : "secondary" as const;
  const size = yours ? "sm" as const : "xs" as const;
  switch (primary.kind) {
    case "confirm":
      return <Button variant={TARS_IRREVERSIBLE_OPERATIONS.has(primary.decision.operation) ? "destructive" : "default"} size="sm" disabled={actions.busy} xstyle={styles.cardPrimary}
        data-tars-action="confirm" data-tars-card-primary="confirm" onClick={() => actions.onConfirm(primary.decision)}>{t(`shell:tars.tray.confirm.${primary.decision.operation}`)}</Button>;
    case "control":
      // Cancelling ends the work for good, so it wears the danger tone wherever it is the card's button.
      return <Button variant={primary.operation === "cancel" ? "destructive" : variant} size={size} disabled={actions.busy} xstyle={styles.cardPrimary}
        data-tars-action={primary.operation} data-tars-card-primary={primary.operation} onClick={() => actions.onAct(row, primary.operation)}>{t(CONTROL_LABEL[primary.operation])}</Button>;
    case "answer":
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary="answer" onClick={() => actions.onAnswer?.(row)}>{t("shell:tars.tray.answer")}</Button>;
    case "openTask":
      // A request is answered in the task it waits in, which may be a helper's; a stage to sign off is reviewed there.
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary="openTask" data-tars-card-primary-task={primary.request?.taskId ?? row.taskId ?? undefined}
        onClick={() => actions.onOpenTask(row, primary.request)}>{t(primary.review ? "shell:tars.next.button.review" : "shell:tars.openTask")}</Button>;
    case "openReport":
      // Blocked work and a result waiting for a check open on what is unmet.
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary="openReport" data-tars-open-report={row.id}
        onClick={() => actions.onOpenSide?.({ responsibilityId: row.id, kind: "report", ...(row.state === "blocked" || row.state === "resultReady" ? { focus: { unmet: true } } : {}) })}>
        {t("shell:tars.tray.openReport")}</Button>;
    case "publish":
      // Only opens the publish confirmation card; nothing is pushed until the user confirms it there.
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary={primary.retry ? "retryPublish" : "publish"} data-tars-publish-open={row.id}
        title={t("shell:tars.publish.openHint")} onClick={() => actions.onPublish?.(row)}>{t(primary.retry ? "shell:tars.publish.retryPublication" : "shell:tars.next.button.publish")}</Button>;
    case "openPullRequest":
      // The pull request opens in the browser, as every external link in Stave does.
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} render={externalLink(primary.url)} onClick={openExternal(primary.url)}
        data-tars-card-primary="openPullRequest" data-tars-publish-url={primary.url} title={t("shell:tars.tray.outputs.opensExternal")}>
        {next.code === "queuePrerequisite" || next.code === "queueCheckMerge" ? t("shell:tars.tray.openPrerequisitePr")
          : primary.number ? t("shell:tars.tray.openPullRequest", { number: primary.number }) : t("shell:tars.tray.openPullRequestUnnumbered")}</Button>;
    case "changeLimit":
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary="changeLimit" onClick={() => openDailyLimitSettings()}>{t("shell:tars.next.button.changeLimit")}</Button>;
    case "followUp":
      // Selects this work for the next message; nothing is sent.
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary="followUp" data-tars-select-work={row.id}
        onClick={() => actions.onFollowUp?.(row, next.code === "assessmentFailed" ? row.failedFollowUpId : undefined)}>
        {t(next.code === "assessmentFailed" ? "shell:tars.conversation.failure.checkAgain" : "shell:tars.next.button.followUp")}</Button>;
  }
}

/**
 * A link out of Stave drawn as one of the card's controls: a real `<a href>`
 * (so it can be copied or opened elsewhere) that a plain press opens in the
 * browser, as every external link in Stave does.
 */
const externalLink = (url: string) => <a href={normalizeExternalUrl(url) ?? url} target="_blank" rel="noreferrer" />;
const openExternal = (url: string) => (event: MouseEvent<HTMLElement>) => {
  const external = normalizeExternalUrl(url);
  if (!external) return;
  event.preventDefault();
  void openExternalUrl({ url: external });
};

/** Whether a card has a shortcut this view can open; without one the card draws no shortcut line. */
function hasShortcuts(card: TarsTrayCardModel, actions: TarsTrayActions) {
  const { pullRequest, changes, workspace } = tarsCardShortcuts(card);
  return Boolean(pullRequest || (changes && actions.onOpenSide) || (workspace && actions.onOpenWorkspace));
}

/**
 * The card's shortcut line: the work's pull request, its changed files and
 * its workspace, each a labelled link that is there only while its target
 * exists and this view can open it.
 */
export function TarsCardShortcutLine({ card, actions }: { card: TarsTrayCardModel; actions: TarsTrayActions }) {
  const { t } = useTranslation(["shell"]);
  const { row } = card;
  const { pullRequest, changes, workspace } = tarsCardShortcuts(card);
  const openChanges = changes && actions.onOpenSide ? actions.onOpenSide : null;
  const openWorkspace = workspace && actions.onOpenWorkspace ? actions.onOpenWorkspace : null;
  return <nav className={sx(styles.cardShortcuts)} aria-label={t("shell:tars.tray.shortcuts.label", { title: row.title })} data-tars-card-shortcuts="">
    {pullRequest ? <Button variant="ghost" size="xs" render={externalLink(pullRequest.url)} onClick={openExternal(pullRequest.url)} data-tars-shortcut="pullRequest" data-tars-publish-url={pullRequest.url}
      title={pullRequest.number ? t("shell:tars.tray.shortcuts.openPullRequest", { number: pullRequest.number }) : t("shell:tars.tray.shortcuts.openPullRequestUnnumbered")}>
      <GitPullRequest aria-hidden />{pullRequest.number ? t("shell:tars.tray.shortcuts.pullRequest", { number: pullRequest.number }) : t("shell:tars.tray.shortcuts.pullRequestUnnumbered")}</Button> : null}
    {changes && openChanges ? <Button variant="ghost" size="xs" data-tars-shortcut="changes"
      title={changes.files === null ? t("shell:tars.tray.shortcuts.openChangesUncounted") : t("shell:tars.tray.shortcuts.openChanges", { count: changes.files })}
      onClick={() => openChanges({ responsibilityId: row.id, ...(row.agentRunId ? { agentRunId: row.agentRunId } : {}), kind: "changes" })}>
      <FileDiff aria-hidden />{changes.files === null ? t("shell:tars.tray.shortcuts.changesUncounted") : t("shell:tars.tray.shortcuts.changes", { count: changes.files })}</Button> : null}
    {openWorkspace ? <Button variant="ghost" size="xs" data-tars-shortcut="workspace" title={t("shell:tars.tray.shortcuts.openWorkspace")}
      onClick={() => openWorkspace(row)}><FolderGit2 aria-hidden />{t("shell:tars.tray.shortcuts.workspace")}</Button> : null}
  </nav>;
}

/**
 * One piece of Tars work: its title, which opens the work's task, then one
 * line that says who has to do what next, then the shortcuts to what the work
 * made and the one button that line calls for. The chevron beside the title
 * opens progress and context. Manage stays available with the detail folded.
 */
export function TarsTrayCard({ card, actions, grip, deferDetail }: { deferDetail?: boolean; card: TarsTrayCardModel; actions: TarsTrayActions; grip?: ReactNode }) {
  const { t } = useTranslation(["shell"]);
  const { row, progress } = card;
  // Large history lists only build the detail after the first expansion.
  const [expanded, setOpen] = useState<boolean | null>(null);
  const open = expanded === true;
  const titleId = useId();
  const detailId = useId();
  const terminal = card.lane === "done";
  // The timeline owns history. Keep a short inline fallback when there is no way to open it.
  const staged = progress && progress.total > 0 ? progress : null;
  const inlineHistory = open && !(staged && actions.onOpenSide);
  const { live, now } = useTarsLiveProgress(row, card.run, { recentLimit: inlineHistory ? 3 : 0 });
  // The answer button opens the dock's oldest request for this work. Describe that same
  // request instead of letting a newer approval displace a question already in the dock.
  const pending = row.state === "waiting" ? row.pendingRequests : undefined;
  const first = pending && pending.length > 1 ? orderTarsDock(pending.map((request) => ({ request, since: request.since ?? row.updatedAt })))[0]?.request : undefined;
  const shown = first && actions.onAnswer && !card.attention.some((entry) => entry.item.kind === "tars-decision")
    ? { ...card, row: { ...row, pendingRequests: [first] }, attention: card.attention.filter((entry) => !["approval", "user-input"].includes(entry.item.kind)) }
    : card;
  const next = tarsNextAction(shown, { answer: Boolean(actions.onAnswer), report: Boolean(actions.onOpenSide), publish: Boolean(actions.onPublish), followUp: Boolean(actions.onFollowUp) }, { live, now, readFailed: actions.readFailed });
  const { primary } = next;
  const quiet = next.code === "working" && live.running && live.freshness === "stale";
  const request = trayRequestInfo(card);
  const choices = actions.workRequests?.get(row.id);
  const children = open && row.taskId ? actions.helperRuns?.get(row.taskId) : undefined;
  const helpers = new Map(row.pendingRequests?.filter(request => request.taskId !== row.taskId)
    .map(request => [JSON.stringify([request.workspaceId, request.taskId]), request]));
  const source = first ?? pending?.[0];
  const requester = source && (next.code === "question" || next.code === "approval")
    ? source.taskId !== row.taskId ? t("shell:tars.tray.helperRequest")
      : row.agentId ? actions.agentNameOf?.(row.agentId) : undefined
    : undefined;
  const wait = row.queueWait?.code === "prerequisite" ? row.queueWait : null;
  // The main line already names the blocker or slot count. Keep only new information here.
  const queueWait = next.code === "queueStopped" ? t("shell:tars.queueWait.stopped")
    : next.code === "queueCapacity" ? t("shell:tars.queueWait.slotUse")
    : wait || next.code === "queueStorageBusy" ? null : describeTarsQueueWait(row);
  const jump = wait?.workId && actions.prerequisiteLink?.(row, wait.workId);
  const ready = wait?.satisfied?.length ?? 0;
  const total = wait ? ready + (wait.others?.length ?? 0) + 1 : 0;
  const queueLine = next.code === "queueCheckMerge" || next.code === "queuePrerequisite" || next.code === "queueStopped" || next.code === "queueCapacity" || next.code === "queueStorageBusy" || next.code === "queueTurn";
  const liveShows = !actions.readFailed && tarsLiveLineShows(row, live);
  // The line is one translated sentence that begins with who acts; only that word is weighted.
  const led = next.line.startsWith(next.actorWord);

  const modelSelection = describeTarsModelSelection(row, card.run);
  const detail = describeTarsResponsibilityDetail(row);
  // The run's own words behind a translated line, folded; the report keeps them for blocked work too.
  const diagnostic = describeTarsResponsibilityDiagnostic(row);
  const workingChanges = describeTarsWorkingChanges(row);
  // Why the workspace is still there after the merge, and where to archive it by hand.
  const mergeArchiveNote = describeTarsMergeArchiveNote(row);
  // Who holds it, then what the run reported; an unknown helper count is left out, never "0".
  const facts = [
    (row.state !== "queued" && next.actor !== "tars") || card.owner !== "tars" ? t(`shell:tars.tray.owner.${card.owner}`) : null,
    card.helpers !== null && card.helpers > 0 ? t("shell:tars.tray.helpers", { count: card.helpers }) : null,
    describeUsageShort(card.usage),
  ].filter((fact): fact is string => Boolean(fact));
  // A blocked row in the attention well already says the block's reason; the detail does not say it twice.
  const blockedEntry = card.attention.find((entry) => entry.item.kind === "tars-blocked");
  // Blocked work leads to what is unmet: from the end of the well's Blocked line when there is one, else under the detail's lines.
  const report = (row.state === "blocked" || row.state === "resultReady") && actions.onOpenSide && primary?.kind !== "openReport" ? <Button variant="ghost" size="xs" data-tars-open-report={row.id}
    onClick={() => actions.onOpenSide!({ responsibilityId: row.id, kind: "report", focus: { unmet: true } })}>
    <FileText aria-hidden />{t("shell:tars.tray.openReport")}</Button> : null;
  const shortcuts = hasShortcuts(card, actions) ? <TarsCardShortcutLine card={card} actions={actions} /> : null;
  const followUp = actions.onFollowUp && primary?.kind !== "followUp" ? <Button variant="ghost" size="xs" data-tars-select-work={row.id}
    onClick={() => actions.onFollowUp!(row)}>{t("shell:tars.selection.followUp")}</Button> : null;
  const current = actions.currentWorkId === row.id;
  return <section className={sx(runStyles.card, styles.card, current && styles.currentCard)} aria-current={current ? "location" : undefined} aria-labelledby={titleId} data-tars-card={row.id} data-tars-lane={card.lane} data-tars-state={row.state}
    data-tars-next={next.code} data-tars-next-actor={next.actor} data-tars-card-open={open ? "true" : "false"} data-tars-progress={staged ? `${staged.finished}/${staged.total}` : undefined}>
    <div className={sx(styles.cardHead)}>
      <div className={sx(styles.cardIdentity)}>
        <h3 tabIndex={-1} data-tars-work-heading="" className={sx(styles.cardHeading, focusRing.ring)}>
          {tarsTaskOpens(row) ? <Tooltip content={t("shell:tars.tray.openTaskNamed", { title: row.title })}>
            <Button id={titleId} variant="ghost" size="sm" layout="host" xstyle={styles.cardTitle} data-tars-card-title="link" data-tars-open-task={row.taskId ?? undefined}
              onClick={() => actions.onOpenTask(row)}><span className={sx(styles.cardTitleText)}>{row.title}</span></Button>
          </Tooltip> : <span id={titleId} className={sx(styles.cardTitle, styles.cardTitlePlain)} title={t("shell:tars.tray.noTaskYet")} data-tars-card-title="plain">
            <span className={sx(styles.cardTitleText)}>{row.title}</span></span>}
        </h3>
        {request && (requester || request.count > 1 || request.since) ? <span className={sx(styles.requestInfo)} data-tars-request-count={request.count}>
          {requester ? <span data-tars-requester="">{requester}</span> : null}
          {choices && choices.length > 1 && actions.onChooseRequest ? <SearchablePicker
            aria-label={t("shell:tars.tray.choose", { title: row.title })}
            trigger={<AuiButton size="xs" variant="quiet" data-tars-work-requests={row.id} />}
            triggerContent={<>{t("shell:tars.tray.requests", { count: choices.length })}<ChevronDown aria-hidden /></>}
            placeholder={t("shell:tars.dock.browse")} searchPlaceholder={t("shell:tars.dock.search")}
            emptyText={t("shell:tars.dock.empty")} popupXstyle={tarsDockStyles.picker}
            options={choices} onSelect={id => actions.onChooseRequest?.(row.id, id)} />
          : request.count > 1 ? <span>{t("shell:tars.tray.requests", { count: request.count })}</span> : null}
          {request.since ? <time dateTime={new Date(request.since).toISOString()} title={formatDateTime(request.since)}>{formatTimeAgo(request.since, now)}</time> : null}
        </span> : null}
        {card.reviewPending ? <span className={sx(styles.requestInfo)}>{t("shell:tars.tray.toReview", { count: 1 })}</span> : null}
      </div>
      <TarsCardActions card={card} actions={actions} shown={primary} />
      <Tooltip content={t("shell:tars.tray.details")}>
        <Button variant="ghost" size="icon-xs" aria-label={t("shell:tars.tray.detailsOf", { title: row.title })} aria-expanded={open} aria-controls={detailId}
          data-tars-card-details="" onClick={() => setOpen((value) => !value)}>
          <ChevronRight aria-hidden className={sx(styles.chevron, transition.transform, open && styles.chevronOpen)} /></Button>
      </Tooltip>
    </div>
    <div className={sx(styles.cardNext)} data-tars-card-next={next.code} data-tars-queue-wait={queueLine ? row.queueWait?.code ?? "unknown" : undefined}>
      {/* Keep the ticking age out of the announcement, even while folded. */}
      {live.running ? <span className={sx(agentRunStyles.visuallyHidden)} role="status" data-tars-stale-notice="">
        {quiet ? t("shell:tars.live.quietNotice", { title: row.title }) : null}
      </span> : null}
      {grip}
      {/* Only work that actually runs moves; queued or waiting work in Tars's hands keeps the settled mark. */}
      <span className={sx(styles.cardNextMark)} data-tars-observation={live.running ? live.freshness : undefined}>
        {quiet ? <CircleAlert aria-hidden className={sx(styles.quietIcon)} /> :
          <StateMark state={next.mark} size="sm" motion={!actions.readFailed && next.actor === "tars" && live.running && live.freshness !== "none" ? "moving" : "still"} />}
      </span>
      <p className={sx(styles.cardNextText, next.actor === "you" && styles.cardNextYours, quiet && styles.quietText)} title={next.line}>
        {led ? <><b className={sx(styles.cardNextActor)} data-tars-next-who="">{next.actorWord}</b>{next.line.slice(next.actorWord.length)}</> : next.line}</p>
    </div>
    {jump || shortcuts || primary ? <div className={sx(styles.cardFoot)} data-tars-card-foot="">
      {jump ? <span className={sx(styles.cardShortcuts)}>
        <Button variant="ghost" size="xs" data-tars-show-work={wait?.workId} onClick={jump}
          aria-label={t("shell:tars.tray.showWorkNamed", { title: wait?.title })}>{t("shell:tars.tray.showPrerequisite")}</Button>
      </span> : null}
      {shortcuts}
      {primary ? <span className={sx(styles.cardFootEnd)}><TarsCardPrimaryAction row={row} next={next} actions={actions} /></span> : null}
    </div> : null}
    <div id={detailId} className={sx(styles.cardDetail, !open && styles.cardDetailHidden)} hidden={!open} data-tars-card-detail="">
      {deferDetail && expanded === null ? null : <>
        {/* What the work waits on is "now", so it sits in the run object's recessed well (AUI RunMonitor's decision well):
            each item says what kind of wait it is on a short label line, then its text across the card's full width. */}
        {card.attention.length ? <ul className={sx(runStyles.well, styles.attention)} data-tars-attention-list={card.attention.length}>
          {card.attention.map((entry) => {
            const { label, text } = describeAttention(row, entry);
            const irreversible = entry.decision && TARS_IRREVERSIBLE_OPERATIONS.has(entry.decision.operation)
              ? <Badge size="sm" tone="danger" variant="outlined" xstyle={styles.attentionEnd} data-tars-decision-risk-tag="">{t("shell:tars.decision.card.risk")}</Badge> : null;
            // A Tars decision's text already says what Tars proposes, so the row keeps one named mark instead of repeating a label.
            if (entry.item.kind === "tars-decision") {
              return <li key={entry.item.id} className={sx(styles.attentionRow, styles.attentionInline)} data-tars-attention={entry.item.kind}>
                <span className={sx(styles.attentionMarkBox)}><StatusDot tone="warning" size="sm" aria-label={label} xstyle={monitorStyles.attentionMark} data-tars-attention-mark="" /></span>
                {text ? <span className={sx(styles.attentionText, styles.attentionInlineText)}>{text}</span> : null}
                {irreversible}
              </li>;
            }
            return <li key={entry.item.id} className={sx(styles.attentionRow)} data-tars-attention={entry.item.kind}>
              <span className={sx(styles.attentionHead)}>
                <StatusDot tone="warning" size="sm" xstyle={monitorStyles.attentionMark} />
                <span className={sx(monitorStyles.attentionLabel)}>{label}</span>
                {irreversible}
                {report && entry === blockedEntry ? <span className={sx(styles.attentionEnd)}>{report}</span> : null}
              </span>
              {text ? <span className={sx(styles.attentionText)}>{text}</span> : null}
            </li>;
          })}
        </ul> : null}
        {report && !blockedEntry ? <div className={sx(styles.actions)}>{report}</div> : null}
        <TarsRunStages row={row} progress={progress} unconfirmed={actions.readFailed || live.freshness === "stale"}
          stageInSummary={next.code === "working" && live.freshness !== "none" && !!live.stage && live.stage.id === staged?.current?.id} />
        {liveShows && quiet && live.activity ? <p className={sx(styles.meta)} data-tars-last-activity="">
          {t("shell:tars.live.lastActivity", { activity: live.activity.text })}
        </p> : null}
        {liveShows && !quiet ? <TarsLiveLine row={row} live={live} now={now} /> : null}
        {facts.length || card.branch || modelSelection ? <div className={sx(runStyles.meta)}>
          {facts.length ? <span data-tars-facts="">{facts.join(" · ")}</span> : null}
          {/* Where the work happens is identity, so it sits with the owner: an identifier in the mono face at the meta line's size. */}
          {card.branch ? <span className={sx(styles.branch)} data-tars-branch={card.branch} title={card.branch}>
            <GitBranch aria-hidden className={sx(styles.branchIcon)} /><span className={sx(agentRunStyles.visuallyHidden)}>{t("shell:tars.tray.branch")}</span>
            <span className={sx(styles.branchName)}>{card.branch}</span></span> : null}
          {modelSelection ? <span data-tars-model-selection="" title={t("shell:tars.tray.modelSelection")}>{modelSelection}</span> : null}
        </div> : null}
        {primary?.kind !== "changeLimit" && (row.detailCode === "dailyUsageLimit" || row.detailCode === "runPaused" && row.detailParams?.reason === "usage-limit") ? <DailyLimitSettingsLink /> : null}
        {row.completionGoal ? <p className={sx(styles.meta)} data-tars-goal={row.completionGoal}>
          {t("shell:tars.goal.target", { goal: t(`shell:tars.goal.kind.${row.completionGoal}`) })}
        </p> : null}
        {open && (helpers.size || children?.length) ? <div className={sx(styles.cardDetail)} data-tars-helpers="">
          <span className={sx(styles.meta)}>{t("shell:tars.tray.delegates")}</span>
          {children?.map(({ agentRun }) => {
            const task = { taskId: agentRun.leadTaskId, workspaceId: agentRun.workspaceId };
            const pending = helpers.has(JSON.stringify([task.workspaceId, task.taskId]));
            const status = { running: "helperRunning", paused: "helperPaused", completed: "helperCompleted", cancelled: "helperCancelled", stopped: "helperStopped" } as const;
            return <div key={agentRun.id} className={sx(styles.recovery)}>
              <Button variant="ghost" size="xs" onClick={() => actions.onOpenTask(row, task)}>
                <span className={sx(styles.branchName)}>{agentRun.workflow.name}</span>
              </Button>
              <span className={sx(styles.meta)}>{t(`shell:tars.tray.${pending ? "helperWaiting" : status[agentRun.state]}`)}</span>
            </div>;
          })}
          {Array.from(helpers, ([id, request]) => children?.some(child => child.agentRun.leadTaskId === request.taskId && child.agentRun.workspaceId === request.workspaceId)
            ? null : <Button key={id} variant="ghost" size="xs"
            title={request.summary} onClick={() => actions.onOpenTask(row, request)}>
            <span className={sx(styles.branchName)}>{t("shell:tars.tray.helperOrigin", { task: request.taskId })}</span>
          </Button>)}
        </div> : null}
        {open && !terminal && row.agentRunId && tarsCardActions(card).more.some(item => item.kind === "control" && item.operation === "takeover")
          ? <p className={sx(styles.meta)}>{t("shell:tars.tray.handoff")}</p> : null}
        {total > 1 ? <span className={sx(styles.requestInfo)} data-tars-prerequisite-progress="">
          {t("shell:tars.tray.prerequisiteProgress", { ready: formatNumber(ready), total: formatNumber(total) })}
        </span> : null}
        {open && wait ? [
          ...(wait.others ?? []).map(other => ({
            id: other.workId, url: other.pullRequest,
            title: other.title && other.state ? other.title : describePrerequisite(other),
            status: !other.state ? null : other.merge ? t(`shell:tars.tray.inputStatus.${other.merge}`)
              : other.state === "completed" ? t("shell:tars.tray.inputStatus.settling") : t(`shell:tars.states.${other.state}`),
          })),
          ...(wait.satisfied ?? []).map(item => ({ id: item.workId, title: item.title, url: undefined,
            status: t(item.merged ? "shell:tars.tray.inputStatus.merged" : "shell:tars.states.completed") })),
        ].map(({ id, title, status, url }, index) => {
          const show = id && actions.prerequisiteLink?.(row, id);
          const content = <>
            <span className={sx(styles.inputLabel)}>{title}</span>
            {status ? <span className={sx(styles.meta, styles.inputStatus)}>{status}</span> : null}
          </>;
          if (show) return <Button key={id} variant="ghost" size="sm" layout="host" xstyle={styles.inputRow}
            data-tars-other-prerequisite="" data-tars-show-work={id} onClick={show}>
            {content}<ChevronRight aria-hidden className={sx(styles.chevron)} />
          </Button>;
          // An ended card can be cleared while another item still waits on its PR.
          return <div key={id ?? index} data-tars-other-prerequisite="" className={sx(styles.inputRow)}>
            {content}
            {url ? <Button variant="secondary" size="xs" render={externalLink(url)} onClick={openExternal(url)}
              title={t("shell:tars.tray.outputs.opensExternal")}>{t("shell:tars.tray.openPrerequisitePr")}</Button> : null}
          </div>;
        }) : null}
        {row.mergedBase ? <p className={sx(styles.meta)} data-tars-starting-commit="" title={row.mergedBase.commit}>
          {t("shell:tars.tray.startingCommit", { branch: row.mergedBase.branch, commit: row.mergedBase.commit.slice(0, 12) })}
        </p> : null}
        {queueWait ? <p className={sx(styles.meta)} data-tars-queue-wait-detail={row.queueWait?.code ?? "unknown"}>{queueWait}</p> : null}
        {!staged && row.state === "running" && row.agentRunId && !live.running ? <p className={sx(styles.meta)}>{t("shell:tars.tray.runPending")}</p> : null}
        {detail && !blockedEntry ? <p className={sx(styles.meta)} data-tars-card-detail-text="">{detail}</p> : null}
        {diagnostic ? <TarsDiagnosticDetail text={diagnostic} /> : null}
        {row.reverifyAfter && !terminal ? <p className={sx(styles.meta)}>{t("shell:tars.reverify")}</p> : null}
        {mergeArchiveNote ? <p className={sx(styles.meta)} data-tars-merge-archive-note="">{mergeArchiveNote}</p> : null}
        {workingChanges ? <p className={sx(styles.meta)} data-tars-working-changes={row.workingChanges!.kind}>{workingChanges}</p> : null}
        {card.followUp ? <p className={sx(styles.meta)} data-tars-follow-up-state={card.followUp.status}>
          {t(`shell:tars.tray.followUp.${card.followUp.status}`, { time: card.followUp.at ? formatDateTime(card.followUp.at) : "" })}</p> : null}
        {live.recent.length ? <TarsRecentProgress entries={live.recent} now={now} title compact /> : null}
        {row.state !== "queued" && followUp ? <div className={sx(styles.actions)}>{followUp}</div> : null}
        {/* Completed work leads to its draft pull request: the link once open, else the button that opens its confirmation card. */}
        {(row.publication || ((row.state === "completed" || row.state === "resultReady") && actions.onPublish && isTarsPublishable(row))) ? <div className={sx(styles.actions)} data-tars-card-publish="">
          <TarsPublishEntry row={row} onPublish={actions.onPublish} />
        </div> : null}
        <div className={sx(styles.cardDetailFoot)} data-tars-card-detail-foot="">
          {row.state === "queued" ? followUp : null}
          <span className={sx(styles.cardDetailSpacer)} />
          {actions.onViewProgress && card.run && card.run.agentRun.id === row.agentRunId ? (
            <Button variant="ghost" size="xs" onClick={() => {
              if (card.run) actions.onViewProgress?.(row, card.run);
            }}>
              {i18n.t("session:agentProgress.panel.viewProgress")}
            </Button>
          ) : null}
          {actions.onOpenSide ? <TarsWorkViews row={row} progress={progress} onOpenSide={actions.onOpenSide} /> : null}
        </div>
      </>}
    </div>
  </section>;
}
