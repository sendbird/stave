import { useMemo, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { i18n, useTranslation } from "@/i18n";
import { formatNumber } from "@/i18n/format";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/aui/components/Button";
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
import { useTranscriptDelegations } from "./transcript-delegations-context";

/** Subagents of one message as run monitors side by side; full evidence expands in place. */
export function MessageSubagents(props: { message: SubagentMessage; taskId: string; readOnly?: boolean }) {
  useTranslation();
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
  if (!rows.length) return null;
  return <section className={sx(styles.section)} aria-label={i18n.t("session:assistantTrace.subagents")} data-testid="message-subagents">
    <h3 className={sx(styles.heading)}><GitBranch className={sx(styles.icon)} aria-hidden="true" />{i18n.t("session:assistantTrace.subagents")}<span className={sx(styles.count)}>{formatNumber(rows.length)}</span></h3>
    <div className={sx(subagentCardStyles.list)}>
      {rows.map((exchange) => <ResultRow key={exchange.id} exchange={exchange}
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
  const status = exchange.outcome.status === "returned"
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
  count: { color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"], fontWeight: vars["--aui-font-weight-regular"] },
  heading: { margin: 0, display: "flex", alignItems: "center", gap: vars["--aui-space-8"], fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-semibold"], color: vars["--aui-color-text"] },
});
