import { openExchangeProgress } from "@/components/agent-progress/open-agent-progress";
import { TaskUnreadDot } from "@/components/session/TaskReadIndicator";
import { revealBridgeVirtualRow, useBridgeRevealListener } from "./bridge-virtual-focus";
import { bridgeSelectionRowMarker } from "./bridge-selection.stylex";
import { BridgeSelectionCheckbox, useBridgeSelectionRows } from "./BridgeSelection";
import { BridgeGroupHeader } from "./BridgeGrouping";
import { groupBridgeTaskRows, type BridgeStatusGroup } from "@/lib/bridge/status-groups";
import { useBridgeGroupingStore } from "@/store/bridge-grouping-store";
import { i18n, useTranslation } from "@/i18n";
import { ArrowUpRight } from "lucide-react";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { createBridgeAgentFactsSelector } from "./bridge-agent-facts-selector";
import { AgentTree, type AgentTreeAgent, type AgentTreeHandle } from "@/components/aui/components/AgentTree";
import { Button } from "@/components/aui/components/Button";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import {
  BridgeTaskTableView,
  useBridgeTaskRows,
  useBridgeTaskRowsSummary,
  type BridgeTaskTableRepository,
  type BridgeTaskTableSummary,
} from "@/components/layout/BridgeTaskTable";
import { BridgeProviderIcon } from "@/components/layout/BridgeWorkspaceCard";
import { getToolIcon } from "@/components/session/message/tool-icon";
import { useDelegatedTasks } from "@/components/session/useDelegatedTasks";
import { selectDelegationExchanges, type DelegationExchange } from "@/lib/delegation/exchange";
import {
  buildMainAgent,
  buildSubagent,
  EMPTY_BRIDGE_AGENT_FACTS,
} from "@/lib/bridge/agent-tree";
import type { BridgeTaskRow, BridgeTaskTableFilter } from "@/lib/bridge/task-rows";
import type { BridgeOwnerFilter } from "@/lib/bridge/task-owner";
import { selectDelegatedTaskBlockedKinds } from "@/lib/runs/delegated-task-view";
import { useAppStore } from "@/store/app.store";
import { useBridgeViewStore } from "@/store/bridge-view-store";
import { sharedFilesParentKey, useSharedFilesStore } from "@/store/shared-files-store";
import { findActiveTaskRun, findTarsResponsibility, tarsTaskTarget } from "@/lib/tars/ownership";
import { BridgeTarsOwnerLabel } from "@/components/tars/bridge-tars-owner";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { useTarsResponsibilities } from "@/store/tars-snapshot-store";

type OpenTaskTarget = { repositoryPath: string; workspaceId: string; taskId: string };

/** Above this many cards the Tree renders only the cards near the board's view. */
const BRIDGE_TREE_WINDOW_THRESHOLD = 80;

/**
 * Bridge's Tree layout: every open task, with the same rows, filter, search
 * and unopened-workspace handling as the table, drawn as main agents. The
 * open agent's subagents (its delegated tasks and its turn's own subagents)
 * load only while it is open.
 */
export function BridgeAgentTree(props: {
  suppressEmptyMessage?: boolean;
  repositories: readonly BridgeTaskTableRepository[];
  filter: BridgeTaskTableFilter;
  owner?: BridgeOwnerFilter;
  searchQuery: string;
  nowMs: number;
  onOpenTask: (target: OpenTaskTarget) => void;
  onSummaryChange?: (summary: BridgeTaskTableSummary) => void;
}) {
  const { rows, shownRows, load, retry } = useBridgeTaskRows(props);
  useBridgeTaskRowsSummary(shownRows, props.onSummaryChange);
  return (
    <BridgeTaskTableView
      rows={shownRows}
      suppressEmptyMessage={props.suppressEmptyMessage}
      hasRows={rows.length > 0}
      load={load}
      onRetry={retry}
      nowMs={props.nowMs}
      onOpenTask={props.onOpenTask}
      renderRows={(shown) => (
        <BridgeAgentTreeBoard rows={shown} nowMs={props.nowMs} onOpenTask={props.onOpenTask} />
      )}
    />
  );
}

function BridgeAgentTreeBoard(props: {
  rows: readonly BridgeTaskRow[];
  nowMs: number;
  onOpenTask: (target: OpenTaskTarget) => void;
}) {
  const { t } = useTranslation(["bridge", "shell"]);
  const grouping = useBridgeGroupingStore((state) => state.grouping);
  const groupRuns = useBridgeAgentRunsStore((state) => state.details);
  const groups = useMemo(() => groupBridgeTaskRows(props.rows, grouping, groupRuns), [props.rows, grouping, groupRuns]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const targets = useMemo(() => rows.map((row) => ({ ...row, taskId: row.task.id })), [rows]);
  useBridgeSelectionRows("tree", targets);
  // A card names its owner beside the model when an active Tars responsibility holds the task.
  const tarsResponsibilities = useTarsResponsibilities();
  // Ownership needs the task's own active run, so a run you started there is never Tars's.
  const bridgeRuns = useBridgeAgentRunsStore((state) => state.details);
  const bridgeRunsLoaded = useBridgeAgentRunsStore((state) => state.loaded);
  const selectFacts = useMemo(() => createBridgeAgentFactsSelector(rows), [rows, i18n.resolvedLanguage]);
  const facts = useAppStore(selectFacts);

  // The first agent opens until the user chooses; then the choice holds, also
  // across leaving Bridge and coming back.
  const chosen = useBridgeViewStore((state) => state.openAgentKey);
  const setChosen = useBridgeViewStore((state) => state.setOpenAgentKey);
  const firstKey = rows[0]?.key ?? null;
  useEffect(() => {
    if (chosen === undefined && firstKey !== null) setChosen(firstKey);
  }, [chosen, firstKey, setChosen]);
  const openKey = chosen === undefined ? firstKey : chosen;
  const openRow = rows.find((row) => row.key === openKey) ?? null;

  const children = useOpenAgentChildren(openRow, props.nowMs);
  // Shared files are read only where a task's Subagents tab was opened; a
  // card counts them when that read found any, and says nothing otherwise.
  const sharedFilesByParent = useSharedFilesStore((state) => state.byParent);

  const agents = useMemo<AgentTreeAgent[]>(
    () =>
      rows.map((row) => {
        const sharedFileCount = sharedFilesByParent[sharedFilesParentKey(row.workspaceId, row.task.id)]?.shared.length ?? 0;
        const main = buildMainAgent(row, facts[row.key] ?? EMPTY_BRIDGE_AGENT_FACTS);
        const run = findActiveTaskRun(bridgeRuns, row.workspaceId, row.task.id) ?? (bridgeRunsLoaded ? null : undefined);
        const tarsOwned = findTarsResponsibility(tarsResponsibilities, tarsTaskTarget(row.task.id, row.workspaceId, run)) !== null;
        const agent: AgentTreeAgent = {
          ...main,
          ...(tarsOwned
            ? { model: main.model ? t("shell:tars.owner.withModel", { model: main.model }) : t("shell:tars.owner.label") }
            : {}),
          avatar: <><TaskUnreadDot workspaceId={row.workspaceId} taskId={row.task.id} /><BridgeProviderIcon provider={row.task.provider} /></>,
          ...(sharedFileCount > 0 ? { sharedFileCount } : {}),
        };
        return row.key === openRow?.key
          ? {
              ...agent,
              children: children.agents,
              childrenLoading: children.loading,
              childrenError: children.error,
            }
          : agent;
      }),
    // The agents carry translated words; a language switch rebuilds them.
    [children, facts, bridgeRuns, bridgeRunsLoaded, openRow?.key, rows, sharedFilesByParent, t, tarsResponsibilities, i18n.resolvedLanguage],
  );

  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const rowsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);

  const virtualize = rows.length > BRIDGE_TREE_WINDOW_THRESHOLD;
  const bridgeHandle = useRef<AgentTreeHandle | null>(null);
  useBridgeRevealListener((key) => bridgeHandle.current?.revealAgent(key), virtualize);
  const groupHeader = (group: (typeof groups)[number]) => <BridgeGroupHeader
    title={grouping === "status" ? t(`bridge:grouping.${group.title as BridgeStatusGroup}`) : group.title!}
    keys={group.rows.map((row) => row.key)} />;
  const groupStartByKey = new Map<string, ReactNode>();
  if (virtualize) {
    for (const group of groups) {
      const first = group.rows[0];
      if (group.title && first) groupStartByKey.set(first.key, groupHeader(group));
    }
  }

  const openChild = (agent: AgentTreeAgent) => {
    const ref = children.exchanges.get(agent.id)?.ref;
    if (!openRow || !ref?.delegatedWorkspaceId || !ref.delegatedTaskId) return;
    props.onOpenTask({
      repositoryPath: openRow.repositoryPath,
      workspaceId: ref.delegatedWorkspaceId,
      taskId: ref.delegatedTaskId,
    });
  };

  return (
    <div className={sx(styles.board)} data-bridge-agent-tree="true" onKeyDownCapture={(event) => {
      // One key model at every size: ↑/k and ↓/j step through every card in
      // board order (across groups) and wrap; Home and End jump to the ends.
      if (event.defaultPrevented || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches("[data-agent-tree-card]")) return;
      const current = rows.findIndex((row) => row.key === target.dataset.agentTreeCard);
      const next = nextBridgeTreeIndex(event.key, current, rows.length);
      if (next === null) return;
      event.preventDefault(); event.stopPropagation();
      if (next !== current) revealBridgeVirtualRow(rows[next]!.key, true);
    }}>
      {virtualize
        // A large tree is one windowed list scrolled by the board, with each
        // group heading above its first card.
        ? renderBridge(agents, (agent) => groupStartByKey.get(agent.id) ?? null)
        : groups.map((group) => <section key={group.id}>
          {group.title ? groupHeader(group) : null}
          {renderBridge(group.rows.map((row) => agentsById.get(row.key)!))}
        </section>)}
    </div>
  );

  function renderBridge(bridgeAgents: AgentTreeAgent[], renderGroupStart?: (agent: AgentTreeAgent) => ReactNode) {
    return (
      <AgentTree
        virtualize={virtualize}
        handleRef={virtualize ? bridgeHandle : undefined}
        renderGroupStart={renderGroupStart}
        agents={bridgeAgents}
        renderMainCard={(agent, card) => <div data-bridge-select-key={agent.id} className={sx(styles.selectionRow, bridgeSelectionRowMarker)}>
          <BridgeSelectionCheckbox itemKey={agent.id} title={agent.name} />{card}
        </div>}
        open={openRow?.key ?? null}
        onOpenChange={(id) => setChosen(id)}
        onSelect={(agent) => {
          const exchange = children.exchanges.get(agent.id);
          if (exchange && openRow) openExchangeProgress({ taskId: openRow.task.id, workspaceId: openRow.workspaceId, repositoryPath: openRow.repositoryPath, exchange });
        }}
        onResolve={openChild}
        renderToolIcon={(tool) => getToolIcon(tool.id)}
        renderTreeActions={(agent) => {
          const row = rowsByKey.get(agent.id);
          if (!row) return null;
          return (
            <>
              <BridgeTarsOwnerLabel workspaceId={row.workspaceId} taskId={row.task.id} />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-label={t("bridge:taskTable.openTask", { title: agent.name, workspace: row.workspaceName })}
                onClick={() =>
                  props.onOpenTask({
                    repositoryPath: row.repositoryPath,
                    workspaceId: row.workspaceId,
                    taskId: row.task.id,
                  })
                }
              >
                {t("bridge:agentTree.openTask")}
                <ArrowUpRight aria-hidden="true" />
              </Button>
            </>
          );
        }}
      />
    );
  }
}

/** The Tree's card step for a key: wraps at both ends, the same for any number of cards. */
export function nextBridgeTreeIndex(key: string, current: number, count: number): number | null {
  if (current < 0 || count === 0) return null;
  switch (key) {
    case "ArrowDown":
    case "j":
      return (current + 1) % count;
    case "ArrowUp":
    case "k":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

interface OpenAgentChildren {
  agents: AgentTreeAgent[];
  loading: boolean;
  error: string | null;
  exchanges: ReadonlyMap<string, DelegationExchange>;
}

/**
 * The open task's subagents, read the way its Subagents tab reads them: the
 * delegation ledger plus the live (or retained) turn's work graph, derived in
 * a memo from stable store references.
 */
function useOpenAgentChildren(row: BridgeTaskRow | null, nowMs: number): OpenAgentChildren {
  const taskId = row?.task.id ?? null;
  const graph = useAppStore((state) =>
    taskId
      ? (state.providerTurnActivityByTask[taskId]?.workGraph ??
        state.retainedTurnActivityByTask[taskId]?.snapshot.workGraph ??
        null)
      : null,
  );
  const listing = useDelegatedTasks({
    parentTaskId: taskId,
    parentWorkspaceId: row?.workspaceId ?? null,
    repositoryPath: row?.repositoryPath ?? null,
  });
  // The stable store array; blocked kinds are derived below, never in the selector.
  const notifications = useAppStore((state) => state.notifications);
  return useMemo(() => {
    const childBlockedByDelegationKey = selectDelegatedTaskBlockedKinds({
      children: listing.children,
      notifications,
    });
    const exchanges = selectDelegationExchanges({
      delegatedTasks: listing.children,
      childBlockedByDelegationKey,
      workGraph: graph,
      includeSubagents: true,
    });
    return {
      agents: exchanges.map((exchange) => buildSubagent(exchange, nowMs)),
      loading: listing.loading,
      error: listing.error,
      exchanges: new Map(exchanges.map((exchange) => [exchange.id, exchange])),
    };
    // The subagents carry translated words; a language switch rebuilds them.
  }, [graph, listing.children, listing.error, listing.loading, notifications, nowMs, i18n.resolvedLanguage]);
}

const styles = stylex.create({
  selectionRow: { gridColumn: "1", display: "flex", alignItems: "center", gap: vars["--aui-space-4"], minInlineSize: 0 },
  // The cards' grid inset, so the agents line up under the toolbar.
  board: {
    minWidth: 0,
    paddingBlock: vars["--aui-space-12"],
    paddingInline: vars["--aui-space-16"],
  },
});
