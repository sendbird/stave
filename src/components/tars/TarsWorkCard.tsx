import { useId, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronRight, History, Ellipsis, FileDiff, FileText, FolderGit2, GitBranch, GitPullRequest } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { formatDateTime, formatTimeAgo } from "@/i18n/format";
import { Button } from "@/components/ui";
import { normalizeExternalUrl, openExternalUrl } from "@/lib/external-links";
import { Badge } from "@/components/aui/components/Badge";
import { DropdownMenu } from "@/components/aui/components/DropdownMenu";
import { runStyles } from "@/components/aui/components/RunMonitor";
import { StateMark } from "@/components/aui/components/StateMark";
import { StatusDot } from "@/components/aui/components/StatusDot";
import { Tooltip } from "@/components/aui/components/Tooltip";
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
import { describeTarsMergeArchiveNote, describeTarsQueueWait, describeTarsResponsibilityDetail, describeTarsResponsibilityDiagnostic, describeTarsWorkingChanges } from "@/lib/tars/detail";
import { isTarsWorkRunning } from "@/lib/tars/live-progress";
import { describeTarsModelSelection } from "@/lib/tars/model-selection";
import { isTarsPublishable } from "@/lib/tars/publish-model";
import { trayRequestInfo, tarsCardActions, type TarsCardAction, type TarsTrayAttentionInput, type TarsTrayAttentionRow, type TarsTrayCard as TarsTrayCardModel } from "@/lib/tars/tray-model";
import type { TarsControlOperation, TarsResponsibility } from "@/lib/tars/types";
import { openDailyLimitSettings } from "@/lib/usage/daily-limit-navigation";
import { TarsDiagnosticDetail } from "./TarsDiagnosticDetail";
import { TarsGoalSummary } from "./TarsGoalSummary";
import { TarsLiveLine, TarsRecentProgress, tarsLiveLineShows } from "./TarsLiveProgress";
import { TarsPublishEntry } from "./TarsPublishEntry";
import { TarsRunStages, TarsStepCount, TarsWorkViews } from "./TarsRunMonitor";
import type { TarsTrayActions } from "./TarsTray";
import { tarsMonitorStyles as monitorStyles } from "./tars-monitor.styles";
import { tarsTrayStyles as styles } from "./tars-tray.styles";
import { useTarsLiveProgress } from "./use-tars-live-progress";

const CONTROL_LABEL = {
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
 * The controls in a card's detail, on one line: the state's own control
 * (pause, resume, hand back) or a waiting proposal's Confirm, then one menu
 * with the rest (take over, accept, the queue moves, Show in Bridge, Cancel
 * last). `shown` is the action the card already shows under its line, which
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
  if (!primary && !more.length) return null;
  const decision = primary?.kind === "confirm" ? primary : null;
  const moreLabel = t("shell:tars.tray.moreActions", { title: row.title });
  return <div className={sx(styles.actions)} role="group" aria-label={t("shell:tars.tray.controls", { title: row.title })} data-tars-card-actions="">
    {decision ? <Button variant={TARS_IRREVERSIBLE_OPERATIONS.has(decision.decision.operation) ? "destructive" : "default"} size="sm" disabled={actions.busy}
      data-tars-action="confirm" onClick={() => run(decision)}>{actionLabel(decision)}</Button> : null}
    {primary && !decision ? <Button variant="ghost" size="xs" disabled={actions.busy}
      data-tars-action={primary.kind === "control" ? primary.operation : primary.kind} onClick={() => run(primary)}>{actionLabel(primary)}</Button> : null}
    {more.length ? <DropdownMenu placement="bottom-end"
      trigger={<Ellipsis aria-hidden />}
      // The menu's trigger is also the hint's trigger: the hint names it on hover and keyboard focus.
      triggerProps={{ render: (props) => <Tooltip content={t("shell:tars.tray.moreActionsHint")}>
        <Button {...props} variant="ghost" size="icon-xs" aria-label={moreLabel} data-tars-more-actions={row.id} />
      </Tooltip> }}
      groups={[{ items: more.map((action) => ({ label: actionLabel(action), tone: action.kind === "control" && action.operation === "cancel" ? "danger" as const : "neutral" as const,
        disabled: action.kind !== "bridge" && actions.busy, onSelect: () => run(action) })) }]} /> : null}
  </div>;
}

/**
 * The card's one button, under its line. What the user has to do is the
 * filled rung (the danger tone when it cannot be undone); a step that is not
 * the user's is one quiet-weight secondary control.
 */
export function TarsCardPrimaryAction({ row, next, actions }: { row: TarsResponsibility; next: Pick<TarsNextAction, "actor" | "primary">; actions: TarsTrayActions }) {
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
        {primary.number ? t("shell:tars.tray.openPullRequest", { number: primary.number }) : t("shell:tars.tray.openPullRequestUnnumbered")}</Button>;
    case "changeLimit":
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary="changeLimit" onClick={() => openDailyLimitSettings()}>{t("shell:tars.next.button.changeLimit")}</Button>;
    case "followUp":
      // Selects this work for the next message; nothing is sent.
      return <Button variant={variant} size={size} xstyle={styles.cardPrimary} data-tars-card-primary="followUp" data-tars-select-work={row.id}
        onClick={() => actions.onFollowUp?.(row)}>{t("shell:tars.next.button.followUp")}</Button>;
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

/** How many of the run's recent changes a card's detail lists; the timeline has the rest. */
const CARD_RECENT_LIMIT = 3;

/**
 * One piece of Tars work: its title, which opens the work's task, then one
 * line that says who has to do what next, then the shortcuts to what the work
 * made and the one button that line calls for. The chevron beside the title
 * opens the card's detail, which holds everything else Stave knows about the
 * work and every other control.
 */
export function TarsTrayCard({ card, actions, grip }: { card: TarsTrayCardModel; actions: TarsTrayActions; grip?: ReactNode }) {
  const { t } = useTranslation(["shell"]);
  const { row, progress } = card;
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const detailId = useId();
  const terminal = card.lane === "done";
  // What Stave observed: the turn's activity, how current it is, and the run's last few changes.
  const { live, now } = useTarsLiveProgress(row, card.run, { recentLimit: CARD_RECENT_LIMIT });
  // The answer button opens the dock's oldest request for this work. Describe that same
  // request instead of letting a newer approval displace a question already in the dock.
  const pending = row.state === "waiting" ? row.pendingRequests : undefined;
  const first = pending && pending.length > 1 ? orderTarsDock(pending.map((request) => ({ request, since: request.since ?? row.updatedAt })))[0]?.request : undefined;
  const shown = first && actions.onAnswer && !card.attention.some((entry) => entry.item.kind === "tars-decision")
    ? { ...card, row: { ...row, pendingRequests: [first] }, attention: card.attention.filter((entry) => !["approval", "user-input"].includes(entry.item.kind)) }
    : card;
  const next = tarsNextAction(shown, { answer: Boolean(actions.onAnswer), report: Boolean(actions.onOpenSide), publish: Boolean(actions.onPublish), followUp: Boolean(actions.onFollowUp) }, { live, now });
  const { primary } = next;
  const request = trayRequestInfo(card);
  const staged = progress && progress.total > 0 ? progress : null;
  const queueWait = describeTarsQueueWait(row);
  const queueLine = next.code === "queueCapacity" || next.code === "queueStorageBusy" || next.code === "queueTurn";
  const liveShows = tarsLiveLineShows(row, live);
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
    t(`shell:tars.tray.owner.${card.owner}`),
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
  return <section className={sx(runStyles.card, styles.card)} aria-labelledby={titleId} data-tars-card={row.id} data-tars-lane={card.lane} data-tars-state={row.state}
    data-tars-next={next.code} data-tars-next-actor={next.actor} data-tars-card-open={open ? "true" : "false"} data-tars-progress={staged ? `${staged.finished}/${staged.total}` : undefined}>
    <div className={sx(styles.cardHead)}>
      <h3 className={sx(styles.cardHeading)}>
        {tarsTaskOpens(row) ? <Tooltip content={t("shell:tars.tray.openTaskNamed", { title: row.title })}>
          <Button id={titleId} variant="ghost" size="sm" layout="host" xstyle={styles.cardTitle} data-tars-card-title="link" data-tars-open-task={row.taskId ?? undefined}
            onClick={() => actions.onOpenTask(row)}><span className={sx(styles.cardTitleText)}>{row.title}</span></Button>
        </Tooltip> : <span id={titleId} className={sx(styles.cardTitle, styles.cardTitlePlain)} title={t("shell:tars.tray.noTaskYet")} data-tars-card-title="plain">
          <span className={sx(styles.cardTitleText)}>{row.title}</span></span>}
      </h3>
      {request && (request.count > 1 || request.since) ? <span className={sx(styles.requestInfo)} data-tars-request-count={request.count}>
        {request.count > 1 ? <span>{t("shell:tars.tray.requests", { count: request.count })}</span> : null}
        {request.since ? <time dateTime={new Date(request.since).toISOString()} title={formatDateTime(request.since)}>{formatTimeAgo(request.since, now)}</time> : null}
      </span> : null}
      {card.reviewPending ? <span className={sx(styles.requestInfo)}>{t("shell:tars.tray.toReview", { count: 1 })}</span> : null}
      <Tooltip content={t(live.recent.length ? "shell:tars.tray.recentDetails" : "shell:tars.tray.details")}>
        <Button variant="ghost" size="icon-xs" aria-label={t("shell:tars.tray.detailsOf", { title: row.title })} aria-expanded={open} aria-controls={detailId}
          aria-description={live.recent.length ? t("shell:tars.tray.recentDetails") : undefined} data-tars-card-details="" onClick={() => setOpen((value) => !value)}>
          {live.recent.length && !open ? <History aria-hidden className={sx(styles.chevron)} /> : <ChevronRight aria-hidden className={sx(styles.chevron, transition.transform, open && styles.chevronOpen)} />}</Button>
      </Tooltip>
    </div>
    <div className={sx(styles.cardNext)} data-tars-card-next={next.code} data-tars-queue-wait={queueLine ? row.queueWait?.code ?? "unknown" : undefined}>
      {grip}
      {/* Only work that actually runs moves; queued or waiting work in Tars's hands keeps the settled mark. */}
      <span className={sx(styles.cardNextMark)}><StateMark state={next.mark} size="sm" motion={next.actor === "tars" && isTarsWorkRunning(row) ? "moving" : "still"} /></span>
      <p className={sx(styles.cardNextText, next.actor === "you" && styles.cardNextYours)} title={next.line}>
        {led ? <><b className={sx(styles.cardNextActor)} data-tars-next-who="">{next.actorWord}</b>{next.line.slice(next.actorWord.length)}</> : next.line}</p>
    </div>
    {shortcuts || primary ? <div className={sx(styles.cardFoot)} data-tars-card-foot="">
      {shortcuts}
      {primary ? <span className={sx(styles.cardFootEnd)}><TarsCardPrimaryAction row={row} next={next} actions={actions} /></span> : null}
    </div> : null}
    <div id={detailId} className={sx(styles.cardDetail, !open && styles.cardDetailHidden)} hidden={!open} data-tars-card-detail="">
      {live.recent.length ? <TarsRecentProgress entries={live.recent} now={now} title compact /> : null}
      <div className={sx(runStyles.meta)}>
        <span data-tars-facts="">{facts.join(" · ")}</span>
        {/* Where the work happens is identity, so it sits with the owner: an identifier in the mono face at the meta line's size. */}
        {card.branch ? <span className={sx(styles.branch)} data-tars-branch={card.branch} title={card.branch}>
          <GitBranch aria-hidden className={sx(styles.branchIcon)} /><span className={sx(agentRunStyles.visuallyHidden)}>{t("shell:tars.tray.branch")}</span>
          <span className={sx(styles.branchName)}>{card.branch}</span></span> : null}
        {isTarsWorkRunning(row) ? <span data-tars-model-selection="" title={t("shell:tars.tray.modelSelection")}>{modelSelection ?? t("shell:tars.tray.modelPending")}</span> : null}
      </div>
      <TarsRunStages row={row} progress={progress} />
      {primary?.kind !== "changeLimit" && (row.detailCode === "dailyUsageLimit" || row.detailCode === "runPaused" && row.detailParams?.reason === "usage-limit") ? <DailyLimitSettingsLink /> : null}
      <TarsGoalSummary row={row} />
      {/* The scheduler's own evidence behind the line: how many run against the limit, or that the cause is not known. */}
      {queueWait ? <p className={sx(styles.meta)} data-tars-queue-wait-detail={row.queueWait?.code ?? "unknown"}>{queueWait}</p> : null}
      {!staged && !terminal && row.agentRunId && !live.running ? <p className={sx(styles.meta)}>{t("shell:tars.tray.runPending")}</p> : null}
      {liveShows ? <TarsLiveLine row={row} live={live} now={now} /> : null}
      {detail && !blockedEntry ? <p className={sx(styles.meta)} data-tars-card-detail-text="">{detail}</p> : null}
      {diagnostic ? <TarsDiagnosticDetail text={diagnostic} /> : null}
      {row.reverifyAfter && !terminal ? <p className={sx(styles.meta)}>{t("shell:tars.reverify")}</p> : null}
      {mergeArchiveNote ? <p className={sx(styles.meta)} data-tars-merge-archive-note="">{mergeArchiveNote}</p> : null}
      {workingChanges ? <p className={sx(styles.meta)} data-tars-working-changes={row.workingChanges!.kind}>{workingChanges}</p> : null}
      {card.followUp ? <p className={sx(styles.meta)} data-tars-follow-up-state={card.followUp.status}>
        {t(`shell:tars.tray.followUp.${card.followUp.status}`, { time: card.followUp.at ? formatDateTime(card.followUp.at) : "" })}</p> : null}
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
      {/* Follow up selects this work for the next message; nothing is sent. */}
      {actions.onFollowUp && primary?.kind !== "followUp" ? <div className={sx(styles.actions)}><Button variant="ghost" size="xs" data-tars-select-work={row.id}
        onClick={() => actions.onFollowUp!(row)}>{t("shell:tars.selection.followUp")}</Button></div> : null}
      {/* Completed work leads to its draft pull request: the link once open, else the button that opens its confirmation card. */}
      {(row.publication || ((row.state === "completed" || row.state === "resultReady") && actions.onPublish && isTarsPublishable(row))) ? <div className={sx(styles.actions)} data-tars-card-publish="">
        <TarsPublishEntry row={row} onPublish={actions.onPublish} />
      </div> : null}
      <div className={sx(styles.cardDetailFoot)} data-tars-card-detail-foot="">
        <TarsCardActions card={card} actions={actions} shown={primary} />
        <span className={sx(styles.cardDetailSpacer)} />
        <TarsStepCount progress={progress} />
        {actions.onViewProgress && card.run && card.run.agentRun.id === row.agentRunId ? (
          <Button variant="ghost" size="xs" onClick={() => {
            if (card.run) actions.onViewProgress?.(row, card.run);
          }}>
            {i18n.t("session:agentProgress.panel.viewProgress")}
          </Button>
        ) : null}
        {actions.onOpenSide ? <TarsWorkViews row={row} progress={progress} onOpenSide={actions.onOpenSide} /> : null}
      </div>
    </div>
  </section>;
}
