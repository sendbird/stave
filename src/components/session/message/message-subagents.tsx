import { useId, useMemo, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { i18n, useTranslation } from "@/i18n";
import { formatNumber } from "@/i18n/format";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/aui/components/Button";
import { InlineDisclosureIcon } from "@/components/aui/components/inline-disclosure-icon";
import { controlHeights } from "@/components/aui/recipes/control-metrics";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { inlineDisclosure } from "@/components/aui/recipes/inline-disclosure";
import { useNow } from "@/components/agent-runs/useAgentRun";
import { isDelegationExchangeLive, type DelegationExchange } from "@/lib/delegation/exchange";
import { SubagentExchangeCard } from "./SubagentExchangeCard";
import { subagentCardStyles } from "./subagent-card.styles";
import { GitBranch, PanelRight } from "lucide-react";
import { openExchangeProgress } from "@/components/agent-progress/open-agent-progress";
import { useAppStore } from "@/store/app.store";
import { useTaskUnread } from "@/lib/task-read-state-client";
import { selectMessageSubagents } from "@/lib/delegation/message-subagents";
import { describeSubagentState, subagentResultLine, type SubagentMessage } from "@/lib/delegation/subagent-summary";
import {
  classifyMessageSubagent,
  planMessageSubagents,
  type MessageSubagentCounts,
} from "@/lib/delegation/message-subagent-fold";
import { useTranscriptDelegations } from "./transcript-delegations-context";

/**
 * The folded list's one line: what needs the reader, what still runs, then
 * what came back. A finished child counts as received only with evidence the
 * parent got its result.
 */
export function describeMessageSubagentCounts(
  counts: MessageSubagentCounts,
  { parentRunning }: { parentRunning: boolean },
): string {
  if (counts.total > 0 && counts.received === counts.total) {
    return i18n.t("session:subagentFold.allReceived");
  }
  return [
    counts.needsYou ? i18n.t("session:subagentFold.needsYou", { count: counts.needsYou }) : null,
    counts.working
      ? parentRunning
        ? i18n.t("session:subagentFold.working", { count: counts.working })
        : i18n.t("session:subagentFold.background", { count: counts.working })
      : null,
    counts.received ? i18n.t("session:subagentFold.received", { count: counts.received }) : null,
    counts.completed ? i18n.t("session:subagentFold.completed", { count: counts.completed }) : null,
    counts.failed ? i18n.t("session:subagentFold.failed", { count: counts.failed }) : null,
    counts.stopped ? i18n.t("session:subagentFold.stopped", { count: counts.stopped }) : null,
    counts.unresolved ? i18n.t("session:subagentFold.unresolved", { count: counts.unresolved }) : null,
  ].filter((segment): segment is string => segment !== null).join(" · ");
}

/**
 * Subagents of one message as run monitors side by side; full evidence
 * expands in place. The list folds to one line once the parent turn has ended
 * and every subagent settled, unless the reader opened it; rows that need
 * attention stay in view either way.
 */
export function MessageSubagents(props: {
  message: SubagentMessage;
  taskId: string;
  readOnly?: boolean;
  /** The parent turn is still running, measured by the turn, not the streaming UI. */
  parentRunning?: boolean;
}) {
  useTranslation();
  const listId = useId();
  const [choice, setChoice] = useState<boolean>();
  const { children, blocked } = useTranscriptDelegations();
  const graph = useAppStore((state) => {
    if (props.readOnly || !props.message.turnId) return null;
    const current = state.providerTurnActivityByTask[props.taskId]?.workGraph ??
      state.retainedTurnActivityByTask[props.taskId]?.snapshot.workGraph;
    return current?.turnId === props.message.turnId ? current : null;
  });
  const rows = useMemo(() => selectMessageSubagents({
    message: props.message, taskId: props.taskId, graph,
    children: props.readOnly ? undefined : children,
    blocked: props.readOnly ? undefined : blocked,
  }), [props.message, props.taskId, props.readOnly, children, blocked, graph]);
  const parentRunning = Boolean(props.parentRunning);
  const plan = useMemo(
    () => planMessageSubagents(rows, { parentRunning, choice }),
    [rows, parentRunning, choice],
  );
  if (!rows.length) return null;
  const summary = describeMessageSubagentCounts(plan.counts, { parentRunning });
  return <section className={sx(styles.section)} aria-label={i18n.t("session:assistantTrace.subagents")} data-testid="message-subagents"
    data-folded={plan.open ? undefined : ""}>
    <h3 className={sx(styles.heading)}>
      <Button
        layout="host"
        type="button"
        className="atelier-inline-disclosure-trigger"
        xstyle={[inlineDisclosure.trigger, controlHeights.sm, focusRing.ringInset, styles.trigger]}
        aria-expanded={plan.open}
        aria-controls={listId}
        onClick={() => setChoice(!plan.open)}
        data-subagent-fold-trigger=""
      >
        <InlineDisclosureIcon open={plan.open}><GitBranch className={sx(styles.icon)} aria-hidden="true" /></InlineDisclosureIcon>
        <span className={sx(styles.label)}>{i18n.t("session:assistantTrace.subagents")}</span>
        <span className={sx(styles.count)}>{formatNumber(rows.length)}</span>
        {summary ? <span className={sx(styles.summary)} title={summary} data-subagent-fold-summary="">{summary}</span> : null}
      </Button>
    </h3>
    <div id={listId} className={sx(subagentCardStyles.list, plan.shown.length === 0 && styles.empty)}
      hidden={plan.shown.length === 0}>
      {plan.shown.map((exchange) => <ResultRow key={exchange.id} exchange={exchange}
        onViewProgress={props.readOnly ? undefined : () => openExchangeProgress({ exchange, taskId: props.taskId })}
        blockedKind={!props.readOnly && exchange.outcome.status === "needs_user" && exchange.ref.delegationKey
          ? blocked[exchange.ref.delegationKey] : undefined} />)}
    </div>
  </section>;
}

function ResultRow({ exchange, blockedKind, onViewProgress }: {
  exchange: DelegationExchange;
  blockedKind?: string;
  /** Opens the subagent's progress beside the conversation. */
  onViewProgress?: () => void;
}) {
  useTranslation();
  const [error, setError] = useState<string>();
  const [opening, setOpening] = useState(false);
  const live = isDelegationExchangeLive(exchange);
  const delivery = !live && onViewProgress ? exchange.ref.resultCarried : undefined;
  const unread = useTaskUnread(
    delivery === undefined ? "" : exchange.ref.delegatedWorkspaceId ?? "",
    delivery === undefined ? "" : exchange.ref.delegatedTaskId ?? "",
  );
  const receipt = delivery === undefined ? undefined : delivery
    ? i18n.t("session:assistantTrace.carried")
    : i18n.t("session:assistantTrace.unconfirmed");
  const now = useNow(live && exchange.timing.observed !== false, 1_000);
  // A finished delegated task reads as done until the parent has its result.
  const status = classifyMessageSubagent(exchange) === "received"
    ? i18n.t("session:assistantTrace.resultReceived") : describeSubagentState(exchange);
  const preview = subagentResultLine(exchange) ?? exchange.outcome.progress?.at(-1) ??
    (live ? exchange.ask : i18n.t("session:assistantTrace.noResult"));
  const open = async () => {
    setOpening(true);
    setError(undefined);
    try {
      await useAppStore.getState().focusTaskAttention({
        taskId: exchange.ref.delegatedTaskId!, workspaceId: exchange.ref.delegatedWorkspaceId,
        refreshFromPersistence: true,
      });
      if (!useAppStore.getState().tasks.some((task) => task.id === exchange.ref.delegatedTaskId))
        setError(i18n.t("session:delegatedTaskRows.extraCopy91"));
    } catch {
      setError(i18n.t("session:delegatedTaskRows.extraCopy91"));
    } finally { setOpening(false); }
  };
  const openChild = exchange.ref.delegatedTaskId ? <Button size="2xs" variant="secondary" disabled={opening} onClick={() => void open()}>
    {blockedKind === "user-input" ? i18n.t("session:assistantTrace.needsAnswer")
      : blockedKind === "approval" ? i18n.t("session:assistantTrace.needsApproval")
      : i18n.t("session:assistantTrace.openChild")}
  </Button> : null;
  const viewProgress = onViewProgress ? <Button size="2xs" variant="quiet" onClick={onViewProgress} data-testid="subagent-view-progress">
    <PanelRight aria-hidden className={sx(subagentCardStyles.chevron)} />
    {i18n.t("session:agentProgress.panel.viewProgress")}
  </Button> : null;
  return <SubagentExchangeCard exchange={exchange} nowMs={now} status={status}
    preview={preview} statusNote={error ?? (receipt && unread
      ? i18n.t("session:assistantTrace.unreadChild", { receipt }) : receipt)}
    extraActions={openChild || viewProgress ? <>{openChild}{viewProgress}</> : undefined}
  />;
}

const styles = stylex.create({
  section: { display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], minWidth: 0, marginBlock: vars["--aui-space-12"] },
  icon: { width: "1rem", height: "1rem", flexShrink: 0 },
  count: { color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"], fontWeight: vars["--aui-font-weight-regular"], flexShrink: 0 },
  heading: { margin: 0, display: "flex", minWidth: 0, fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-semibold"], color: vars["--aui-color-text"] },
  // The trigger owns the heading row; its summary yields width before the name does.
  trigger: { color: vars["--aui-color-text"], flexWrap: "nowrap", minWidth: 0, maxWidth: "100%" },
  label: { flexShrink: 0, whiteSpace: "nowrap" },
  // A folded list with nothing that needs attention keeps its id for the trigger.
  empty: { display: "none" },
  summary: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars["--aui-color-text-muted"], fontWeight: vars["--aui-font-weight-regular"] },
});
