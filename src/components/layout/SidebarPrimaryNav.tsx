import { Tooltip as AuiTooltip } from "@/components/aui/components/Tooltip";
import { useShortcutHint } from "@/components/system/ShortcutKeys";
import { CountBadge } from "@/components/system/CountBadge";
import { i18n, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useMemo } from "react";
import { Activity, Bot, Gauge, ListChecks } from "lucide-react";
import { TarsMark } from "@/components/tars/TarsMark";
import { describeTarsNavLabel, TarsNavStatus, useTarsNavCounts } from "@/components/tars/TarsNavStatus";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { transition } from "@/components/aui/recipes/transition";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { repositorySidebarStyles } from "@/components/layout/repository-workspace-sidebar.styles";
import { Button, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui";
import { collectAgentsWithWork } from "@/lib/agents/agent-work";
import { AgentAvatar } from "@/components/agents/AgentAvatar";
import {
  useAgentAssignmentsStore,
  useAgentAssignmentsSync,
} from "@/store/agent-assignments-store";
import { useBridgeAttentionStore } from "@/store/bridge-attention-store";
import { useAppStore } from "@/store/app.store";
import type { AppState } from "@/store/app-store.types";
import { useAgentsViewStore } from "@/store/agents-view-store";
import { useExternalActivityStore } from "@/store/external-activity-store";

const MAX_LISTED_AGENTS = 5;

/** Activity's name, with how many agents run outside Stave when any do. */
function activityNavLabel(running: number) {
  return running > 0 ? i18n.t("shell:externalActivity.navRunning", { count: running }) : i18n.t("shell:externalActivity.nav");
}

/**
 * The agents with work running or waiting on the user right now, up to five,
 * plus a total. Reads stored references only; the grouping is memoized here,
 * never returned from a zustand selector.
 */
function useAgentsWithWork() {
  useTranslation();
  useAgentAssignmentsSync();
  const byTaskId = useAgentAssignmentsStore((state) => state.byTaskId);
  const attentionItems = useBridgeAttentionStore((state) => state.snapshot.items);
  const currentFailureTaskIds = useMemo(() => new Set(attentionItems.filter((item) => item.kind === "run-failed").map((item) => item.taskId!)), [attentionItems]);
  const attentionKindByTaskId = useMemo(() => Object.fromEntries(
    [...attentionItems].reverse().filter((item) => item.taskId).map((item) => [item.taskId!, item.kind]),
  ), [attentionItems]);
  // The selector returns a string, so a streamed token that changes no task's
  // status leaves it equal and the sidebar does not re-render.
  const key = useAppStore(
    useCallback(
      (state: AppState) =>
        JSON.stringify(
          collectAgentsWithWork({
            byTaskId,
            attentionKindByTaskId,
            currentFailureTaskIds,
            tasks: state.tasks,
            messagesByTask: state.messagesByTask,
            activeTurnIdsByTask: state.activeTurnIdsByTask,
            providerTurnActivityByTask: state.providerTurnActivityByTask,
            limit: MAX_LISTED_AGENTS,
          }),
        ),
      [byTaskId, attentionKindByTaskId, currentFailureTaskIds],
    ),
  );
  return useMemo(() => JSON.parse(key) as ReturnType<typeof collectAgentsWithWork>, [key]);
}

/**
 * The sidebar's top navigation: Bridge View, Agents with the agents at work and
 * what waits for you, then AI usage (whose tabs include Agent performance)
 * and Activity outside Stave (its badge counts agents running there).
 */
export function SidebarPrimaryNav(props: { showBridgeView: boolean }) {
  useTranslation();
  const bridgeShortcut = useShortcutHint("navigation.bridge-view");
  const agentsShortcut = useShortcutHint("navigation.agents");
  const usageShortcut = useShortcutHint("navigation.usage");
  const showAgents = useAppStore((state) => state.settings.sidebarShowAgents);
  const showAiUsage = useAppStore((state) => state.settings.sidebarShowAiUsage);
  const surface = useAppStore((state) => state.activeAppSurface.kind);
  const openBridgeView = useAppStore((state) => state.openBridgeView);
  const openTars = useAppStore((state) => state.openTars);
  const openAgents = useAppStore((state) => state.openAgents);
  const openUsage = useAppStore((state) => state.openUsage);
  const openActivity = useAppStore((state) => state.openActivity);
  const externalRunning = useExternalActivityStore((state) => state.runningCount);
  const selectAgent = useAgentsViewStore((state) => state.selectAgent);
  const selectedAgentId = useAgentsViewStore((state) => state.selectedAgentId);
  const agentsWithWork = useAgentsWithWork();
  const tarsCounts = useTarsNavCounts();
  return (
    <>
      <AuiButton layout="host" type="button" onClick={openTars}
        aria-current={surface === "tars" ? "page" : undefined} aria-label={describeTarsNavLabel(tarsCounts)} data-tars-nav=""
        xstyle={[repositorySidebarStyles.navButton, transition.colors,
          surface === "tars" ? repositorySidebarStyles.navButtonActive : repositorySidebarStyles.navButtonIdle]}>
        <TarsMark className={sx(repositorySidebarStyles.iconMd)} />
        <span className={sx(styles.label)}>{i18n.t("shell:tars.title")}</span>
        <TarsNavStatus counts={tarsCounts} />
      </AuiButton>
      {props.showBridgeView ? (
        <AuiTooltip content={i18n.t("shell:sidebarPrimaryNav.bridgeView")} shortcut={bridgeShortcut}><AuiButton
          layout="host"
          type="button"
          onClick={() => openBridgeView()}
          aria-label={i18n.t("shell:sidebarPrimaryNav.openBridgeView")}
          aria-current={surface === "bridge-view" ? "page" : undefined}
          xstyle={[
            repositorySidebarStyles.navButton,
            transition.colors,
            surface === "bridge-view" ? repositorySidebarStyles.navButtonActive : repositorySidebarStyles.navButtonIdle,
          ]}
        >
          <ListChecks className={sx(repositorySidebarStyles.iconMd)} />
          {i18n.t("shell:sidebarPrimaryNav.bridgeView")}
        </AuiButton></AuiTooltip>
      ) : null}
      {showAgents ? (
        <>
          <AuiTooltip content={i18n.t("shell:sidebarPrimaryNav.agents")} shortcut={agentsShortcut}><AuiButton
            layout="host"
            type="button"
            onClick={() => openAgents()}
            aria-label={agentsWithWork.total > 0 ? i18n.t("shell:sidebarPrimaryNav.agentsAtWork", { value1: agentsWithWork.total }) : i18n.t("shell:sidebarPrimaryNav.agents")}
            aria-current={surface === "agents" ? "page" : undefined}
            xstyle={[
              repositorySidebarStyles.navButton,
              transition.colors,
              surface === "agents" ? repositorySidebarStyles.navButtonActive : repositorySidebarStyles.navButtonIdle,
            ]}
          >
            <Bot className={sx(repositorySidebarStyles.iconMd)} />
            <span className={sx(styles.label)}>{i18n.t("shell:sidebarPrimaryNav.agents")}</span>
            {agentsWithWork.total > 0 ? (
              <CountBadge count={agentsWithWork.total} tone={agentsWithWork.agents.some((agent) => agent.needsYou) ? "warning" : "neutral"} />
            ) : null}
          </AuiButton></AuiTooltip>
          {agentsWithWork.agents.map((agent) => (
            <AuiButton
              key={agent.agentConfigId}
              layout="host"
              type="button"
              onClick={() => {
                selectAgent(agent.agentConfigId);
                openAgents();
              }}
              aria-label={i18n.t("shell:sidebarPrimaryNav.agent", { value1: agent.agentName, value2: agent.needsYou ? i18n.t("shell:sidebarPrimaryNav.needYou", { value1: agent.count }) : i18n.t("shell:sidebarPrimaryNav.atWork", { value1: agent.count }) })}
              aria-current={surface === "agents" && selectedAgentId === agent.agentConfigId ? "true" : undefined}
              xstyle={[
                repositorySidebarStyles.navButton,
                styles.childRow,
                transition.colors,
                surface === "agents" && selectedAgentId === agent.agentConfigId ? repositorySidebarStyles.navButtonActive : repositorySidebarStyles.navButtonIdle,
              ]}
            >
              <AgentAvatar
                agent={{ id: agent.agentConfigId, name: agent.agentName, appearance: agent.agentAppearance }}
                size="xs"
                status={agent.needsYou ? "needs-you" : "running"}
                aria-label={null}
              />
              <span className={sx(styles.label)}>{agent.agentName}</span>
              {agent.count > 0 ? <CountBadge count={agent.count} tone={agent.needsYou ? "warning" : "neutral"} /> : null}
            </AuiButton>
          ))}
        </>
      ) : null}
      {showAiUsage ? (
        <AuiTooltip content={i18n.t("shell:sidebarPrimaryNav.aIUsage")} shortcut={usageShortcut}><AuiButton layout="host" type="button" onClick={() => openUsage()} aria-label={i18n.t("shell:sidebarPrimaryNav.aIUsage")}
          aria-current={surface === "usage" ? "page" : undefined}
          xstyle={[repositorySidebarStyles.navButton, transition.colors,
            surface === "usage" ? repositorySidebarStyles.navButtonActive : repositorySidebarStyles.navButtonIdle]}>
          <Gauge className={sx(repositorySidebarStyles.iconMd)} /><span className={sx(styles.label)}>{i18n.t("shell:sidebarPrimaryNav.aIUsage")}</span>
        </AuiButton></AuiTooltip>
      ) : null}
      <AuiButton layout="host" type="button" onClick={openActivity} aria-label={activityNavLabel(externalRunning)}
        aria-current={surface === "activity" ? "page" : undefined} data-external-activity-nav=""
        xstyle={[repositorySidebarStyles.navButton, transition.colors,
          surface === "activity" ? repositorySidebarStyles.navButtonActive : repositorySidebarStyles.navButtonIdle]}>
        <Activity className={sx(repositorySidebarStyles.iconMd)} /><span className={sx(styles.label)}>{i18n.t("shell:externalActivity.nav")}</span>
        {externalRunning > 0 ? <CountBadge count={externalRunning} tone="neutral" /> : null}
      </AuiButton>
    </>
  );
}

/** The collapsed sidebar's rail: Bridge View, Agents, AI usage and Activity, with a dot when an agent needs you or runs outside Stave. */
export function SidebarPrimaryNavCollapsed(props: { showBridgeView: boolean }) {
  useTranslation();
  const bridgeShortcut = useShortcutHint("navigation.bridge-view");
  const agentsShortcut = useShortcutHint("navigation.agents");
  const usageShortcut = useShortcutHint("navigation.usage");
  const showAgents = useAppStore((state) => state.settings.sidebarShowAgents);
  const showAiUsage = useAppStore((state) => state.settings.sidebarShowAiUsage);
  const surface = useAppStore((state) => state.activeAppSurface.kind);
  const openBridgeView = useAppStore((state) => state.openBridgeView);
  const openTars = useAppStore((state) => state.openTars);
  const openAgents = useAppStore((state) => state.openAgents);
  const openUsage = useAppStore((state) => state.openUsage);
  const openActivity = useAppStore((state) => state.openActivity);
  const externalRunning = useExternalActivityStore((state) => state.runningCount);
  const agentsWithWork = useAgentsWithWork();
  const agentsNeedYou = agentsWithWork.agents.some((agent) => agent.needsYou);
  const tarsCounts = useTarsNavCounts();
  const railButton = (active: boolean) => [
    repositorySidebarStyles.collapsedButton,
    styles.railButton,
    active ? repositorySidebarStyles.collapsedButtonActive : repositorySidebarStyles.collapsedButtonIdle,
  ];
  return (
    <>
      <Tooltip><TooltipTrigger render={<Button variant="ghost" size="sm"
        xstyle={railButton(surface === "tars")} onClick={openTars} data-tars-nav=""
        aria-label={describeTarsNavLabel(tarsCounts)} aria-current={surface === "tars" ? "page" : undefined} />}>
        <TarsMark className={sx(repositorySidebarStyles.iconMd)} />
        {/* What needs the user outranks what runs: one dot, in that state's color. */}
        {tarsCounts.needsYou ? <span aria-hidden className={sx(styles.railDot)} data-tars-nav-dot="needsYou" />
          : tarsCounts.running ? <span aria-hidden className={sx(styles.railDot, styles.railDotRunning)} data-tars-nav-dot="running" /> : null}
      </TooltipTrigger><TooltipContent side="right">{describeTarsNavLabel(tarsCounts)}</TooltipContent></Tooltip>
      {props.showBridgeView ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="sm" xstyle={railButton(surface === "bridge-view")} onClick={() => openBridgeView()} aria-label={i18n.t("shell:sidebarPrimaryNav.openBridgeView")} aria-current={surface === "bridge-view" ? "page" : undefined} />
            }
          >
            <ListChecks className={sx(repositorySidebarStyles.iconMd)} />
          </TooltipTrigger>
          <TooltipContent side="right">{i18n.t("shell:sidebarPrimaryNav.bridgeView")}{bridgeShortcut}</TooltipContent>
        </Tooltip>
      ) : null}
      {showAgents ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                xstyle={railButton(surface === "agents")}
                aria-current={surface === "agents" ? "page" : undefined}
                onClick={() => openAgents()}
                aria-label={agentsWithWork.total > 0 ? i18n.t("shell:sidebarPrimaryNav.agentsAtWork", { value1: agentsWithWork.total }) : i18n.t("shell:sidebarPrimaryNav.agents")}
              />
            }
          >
            <Bot className={sx(repositorySidebarStyles.iconMd)} />
            {agentsNeedYou ? <span aria-hidden className={sx(styles.railDot)} /> : null}
          </TooltipTrigger>
          <TooltipContent side="right">
            {agentsWithWork.total > 0 ? i18n.t("shell:sidebarPrimaryNav.agentsAtWork2", { value1: agentsWithWork.total }) : i18n.t("shell:sidebarPrimaryNav.agents")}
            {agentsShortcut}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {showAiUsage ? (
        <Tooltip><TooltipTrigger render={<Button variant="ghost" size="sm" xstyle={railButton(surface === "usage")}
          onClick={() => openUsage()} aria-label={i18n.t("shell:sidebarPrimaryNav.aIUsage")} aria-current={surface === "usage" ? "page" : undefined} />}><Gauge className={sx(repositorySidebarStyles.iconMd)} /></TooltipTrigger>
          <TooltipContent side="right">{i18n.t("shell:sidebarPrimaryNav.aIUsage")}{usageShortcut}</TooltipContent></Tooltip>
      ) : null}
      <Tooltip><TooltipTrigger render={<Button variant="ghost" size="sm" xstyle={railButton(surface === "activity")} data-external-activity-nav=""
        onClick={openActivity} aria-label={activityNavLabel(externalRunning)} aria-current={surface === "activity" ? "page" : undefined} />}>
        <Activity className={sx(repositorySidebarStyles.iconMd)} />
        {/* The rail's one dot, like its siblings; the count is in the name and the tooltip. */}
        {externalRunning > 0 ? <span aria-hidden className={sx(styles.railDot, styles.railDotRunning)} data-external-activity-dot="" /> : null}
      </TooltipTrigger><TooltipContent side="right">{activityNavLabel(externalRunning)}</TooltipContent></Tooltip>
    </>
  );
}

const styles = stylex.create({
  railButton: { position: "relative" },
  railDot: {
    position: "absolute",
    top: 5,
    insetInlineEnd: 5,
    width: 7,
    height: 7,
    borderRadius: vars["--aui-radius-full"],
    backgroundColor: vars["--aui-color-warning"],
    boxShadow: `0 0 0 2px ${vars["--aui-color-canvas"]}`,
  },
  /** Running work's dot wears the running state color, never the warning a wait on the user wears. */
  railDotRunning: { backgroundColor: "var(--state-running)" },
  label: { flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "start" },
  childRow: { height: 28, paddingInlineStart: vars["--aui-space-24"], fontSize: vars["--aui-font-size-caption"] },
});
