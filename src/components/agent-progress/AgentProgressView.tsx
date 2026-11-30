import { useState, type ReactNode } from "react";
import { ArrowDown, ChevronLeft, CornerUpLeft, ExternalLink, MessageSquare, Square, X } from "lucide-react";
import { i18n, useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { StateMark } from "@/components/aui/components/StateMark";
import { Tabs } from "@/components/aui/components/Tabs";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { WORK_STATE } from "@/components/aui/components/state-vocabulary";
import { sx } from "@/components/aui/utils/stylex";
import { CollapsibleResponse } from "@/components/ai-elements/collapsible-response";
import { useNow } from "@/components/agent-runs/useAgentRun";
import { RightRailPanelHeader, RightRailPanelTitle } from "@/components/layout/RightRailPanelShell";
import { AsyncBoundary, panelLoadState } from "@/components/system/AsyncBoundary";
import {
  formatAgentFacts,
  isAgentStateLive,
  type AgentProgress,
  type AgentStep,
} from "@/lib/agent-progress";
import { AgentProgressTimeline } from "./AgentProgressTimeline";
import { AgentStepList } from "./AgentStepList";
import { agentProgressStyles as s } from "./agent-progress.styles";
import { useFollowBottom } from "./use-follow-bottom";

/**
 * Views the panel can show beside Progress. Outputs and Background arrive
 * with the agent's scratch folder and commands; an empty view is never shown.
 */
export type AgentProgressExtraView = {
  value: "outputs" | "background";
  label: string;
  content: ReactNode;
};

export interface AgentProgressViewProps {
  progress: AgentProgress;
  /**
   * `rail` (default) draws the right rail's panel bar with Close. `page` sits
   * inside a page column that owns the inset and the page header, so it draws
   * no bar and adds no inline inset of its own.
   */
  placement?: "rail" | "page";
  loading?: boolean;
  /** A notice above the steps: the agent is gone, the steps come from another source. */
  notice?: string | null;
  /**
   * The steps could not be read. With no step to show it replaces the list
   * (never "No steps yet"); with steps it marks them as the last ones read.
   */
  readError?: string | null;
  onRetry?: () => void;
  /** Set while a nested agent is open: the way back to the agent that started it. */
  back?: { label: string; onBack: () => void };
  onOpenParent?: () => void;
  onOpenChild?: (step: AgentStep) => void;
  onStop?: () => void;
  stopBusy?: boolean;
  onOpenTask?: () => void;
  onShowInConversation?: () => void;
  onClose?: () => void;
  hasOlder?: boolean;
  onLoadOlder?: () => void;
  /** Source-specific content before the steps (a review's findings). */
  lead?: ReactNode;
  extraActions?: ReactNode;
  actionError?: string | null;
  extraViews?: readonly AgentProgressExtraView[];
}

/** The state in words, then the facts in their fixed order. */
function FactRow(props: { progress: AgentProgress; nowMs: number; live: boolean; stateLabel: string }) {
  const facts = formatAgentFacts(
    { kindLabel: props.progress.kindLabel, facts: props.progress.facts },
    { nowMs: props.nowMs, live: props.live },
  );
  return (
    <p className={sx(s.facts)} data-testid="agent-progress-facts">
      <span data-fact="state" className={sx(s.stateWord)}>{props.stateLabel}</span>
      {/* The separator wraps with the fact it leads, never alone at a line end. */}
      {facts.map((fact) => (
        <span key={fact.key} className={sx(s.fact)}>
          <span aria-hidden className={sx(s.factSeparator)}>·</span>
          <span data-fact={fact.key}>{fact.text}</span>
        </span>
      ))}
    </p>
  );
}

function ProgressBody(props: AgentProgressViewProps & { live: boolean; nowMs: number }) {
  useTranslation();
  const { progress } = props;
  const page = props.placement === "page";
  const follow = useFollowBottom({ steps: progress.steps, live: props.live, resetKey: progress.id });
  // A failed read with nothing to show is an error, not an empty list; steps
  // already on screen stay under the failure.
  const steps = panelLoadState({
    data: progress.steps,
    loaded: progress.steps.length > 0,
    loading: props.loading ?? false,
    error: props.readError,
  });
  return (
    <>
      <div
        ref={follow.viewportRef}
        className={sx(s.viewport)}
        onScroll={follow.onScroll}
        data-testid="agent-progress-scroll"
        data-following={follow.following ? "true" : "false"}
      >
        <div ref={follow.contentRef} className={sx(s.content, page && s.contentPage)}>
          {props.lead}
          {progress.ask?.trim() ? (
            <section className={sx(s.section)} aria-label={i18n.t("session:agentProgress.panel.ask")}>
              <h4 className={sx(s.sectionLabel)}>{i18n.t("session:agentProgress.panel.ask")}</h4>
              <CollapsibleResponse text={progress.ask} label={i18n.t("session:agentProgress.panel.ask")} />
            </section>
          ) : null}
          <section className={sx(s.section)} aria-label={i18n.t("session:agentProgress.panel.steps")}>
            <h4 className={sx(s.sectionLabel)}>{i18n.t("session:agentProgress.panel.steps")}</h4>
            {props.hasOlder && props.onLoadOlder ? (
              <Button size="2xs" variant="quiet" onClick={props.onLoadOlder} xstyle={s.parentLink}>
                {i18n.t("session:agentProgress.panel.loadOlder")}
              </Button>
            ) : null}
            {props.notice ? <p role="status" className={sx(s.muted)}>{props.notice}</p> : null}
            <AsyncBoundary
              state={steps}
              onRetry={props.onRetry}
              pending={<p role="status" className={sx(s.muted)}>{i18n.t("session:agentProgress.panel.loading")}</p>}
            >
              {(list) => list.length > 0 ? (
                <Tabs.Root key={progress.id} defaultValue="list" aria-label={i18n.t("session:agentProgress.panel.steps")}>
                  {/* Sized to its two labels, so a page-wide column does not stretch the track. */}
                  <Tabs.List xstyle={s.stepViewList}>
                    <Tabs.Tab value="list">{i18n.t("session:agentProgress.panel.list")}</Tabs.Tab>
                    <Tabs.Tab value="timeline">{i18n.t("session:agentProgress.panel.timeline")}</Tabs.Tab>
                    <Tabs.Indicator />
                  </Tabs.List>
                  <Tabs.Panel value="list"><AgentStepList steps={list} onOpenChild={props.onOpenChild} /></Tabs.Panel>
                  <Tabs.Panel value="timeline">
                    <AgentProgressTimeline progress={progress} nowMs={props.nowMs} onOpenChild={props.onOpenChild} />
                  </Tabs.Panel>
                </Tabs.Root>
              ) : props.notice ? null : (
                // The notice above already says why there is nothing to list.
                <p role="status" className={sx(s.muted)}>{i18n.t("session:agentProgress.panel.noSteps")}</p>
              )}
            </AsyncBoundary>
          </section>
          {progress.result?.trim() ? (
            <section className={sx(s.section)} aria-label={i18n.t("session:agentProgress.panel.answer")} data-testid="agent-progress-answer">
              <h4 className={sx(s.sectionLabel)}>{i18n.t("session:agentProgress.panel.answer")}</h4>
              <CollapsibleResponse text={progress.result} label={i18n.t("session:agentProgress.panel.answer")} />
            </section>
          ) : progress.error?.trim() && !props.live ? (
            <section className={sx(s.section)} aria-label={i18n.t("session:agentProgress.panel.endedWithoutAnswer")}>
              <h4 className={sx(s.sectionLabel)}>{i18n.t("session:agentProgress.panel.endedWithoutAnswer")}</h4>
              <p className={sx(s.errorText)}>{progress.error}</p>
            </section>
          ) : null}
        </div>
      </div>
      {follow.newStepCount > 0 ? (
        <div className={sx(s.jump)}>
          <Button size="xs" variant="floating" onClick={follow.jumpToLatest} xstyle={s.jumpButton} data-testid="agent-progress-new-steps">
            <ArrowDown aria-hidden />
            {i18n.t("session:agentProgress.panel.newSteps", { count: follow.newStepCount })}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * One agent's progress beside the conversation: where it came from, who it
 * is and how it stands, what it is doing now, then what it was asked, every
 * step it took and its answer. The conversation stays where it is.
 */
export function AgentProgressView(props: AgentProgressViewProps) {
  useTranslation();
  const { progress } = props;
  const live = isAgentStateLive(progress.state);
  const nowMs = useNow(live, 1_000);
  const stateLabel = WORK_STATE[progress.state].label;
  const nowStep = live ? progress.now : undefined;
  const [selected, setSelected] = useState("progress");
  const selectedView = props.extraViews?.find(view => view.value === selected);
  const page = props.placement === "page";
  const tabbed = Boolean(props.extraViews && props.extraViews.length > 0);
  const body = <ProgressBody {...props} live={live} nowMs={nowMs} />;
  return (
    <div className={sx(s.root)} data-testid="agent-progress-panel" data-agent-state={progress.state} data-agent-source={progress.source}>
      {page ? null : (
        <RightRailPanelHeader
          actions={props.onClose ? (
            <Tooltip content={i18n.t("session:agentProgress.panel.close")}>
              <Button size="xs" variant="quiet" iconOnly aria-label={i18n.t("session:agentProgress.panel.close")} onClick={props.onClose}>
                <X aria-hidden />
              </Button>
            </Tooltip>
          ) : undefined}
        >
          <RightRailPanelTitle panelId="agent" />
        </RightRailPanelHeader>
      )}
      <header className={sx(s.head, page && s.headPage, tabbed && s.headTabbed)}>
        {props.back ? (
          <Button size="2xs" variant="quiet" onClick={props.back.onBack} xstyle={s.parentLink} data-testid="agent-progress-back">
            <ChevronLeft aria-hidden />
            <span className={sx(s.parentLabel)}>{i18n.t("session:agentProgress.panel.backTo", { parent: props.back.label })}</span>
          </Button>
        ) : progress.parent ? (
          <Button
            size="2xs"
            variant="quiet"
            onClick={props.onOpenParent}
            disabled={!props.onOpenParent}
            xstyle={s.parentLink}
            data-testid="agent-progress-parent"
          >
            <CornerUpLeft aria-hidden />
            <span className={sx(s.parentLabel)}>{i18n.t("session:agentProgress.panel.parentOf", { parent: progress.parent.label })}</span>
          </Button>
        ) : null}
        <div className={sx(s.titleRow)}>
          <span className={sx(s.titleMark)}>
            <StateMark state={progress.state} size="sm" label={stateLabel} />
          </span>
          <h3 className={sx(s.title)}>{progress.title}</h3>
        </div>
        <FactRow progress={progress} nowMs={nowMs} live={live} stateLabel={stateLabel} />
        {nowStep ? (
          <p className={sx(s.now)} data-testid="agent-progress-now">
            <span className={sx(s.nowLabel)}>{i18n.t("session:agentProgress.panel.now")}</span>
            <span className={sx(s.nowText)} title={nowStep.doing}>{nowStep.doing}</span>
          </p>
        ) : null}
        {props.onStop || props.onOpenTask || props.onShowInConversation || props.extraActions ? (
          <div className={sx(s.actions)}>
            {props.onStop && live ? (
              <Button size="xs" variant="secondary" disabled={props.stopBusy} onClick={props.onStop}>
                <Square aria-hidden />
                {i18n.t("session:agentProgress.panel.stop")}
              </Button>
            ) : null}
            {props.onOpenTask ? (
              <Button size="xs" variant="quiet" onClick={props.onOpenTask}>
                <ExternalLink aria-hidden />
                {i18n.t("session:agentProgress.panel.openTask")}
              </Button>
            ) : null}
            {props.onShowInConversation ? (
              <Button size="xs" variant="quiet" onClick={props.onShowInConversation}>
                <MessageSquare aria-hidden />
                {i18n.t("session:agentProgress.panel.showInConversation")}
              </Button>
            ) : null}
            {props.extraActions}
          </div>
        ) : null}
        {props.actionError ? <p role="alert" className={sx(s.actionError)}>{props.actionError}</p> : null}
      </header>
      {props.extraViews && tabbed ? (
        // A line strip like the Task panel's: its baseline is the divider
        // under the header, and its labels start on the header's edge.
        <Tabs.Root
          variant="line"
          size="xs"
          value={selectedView?.value ?? "progress"}
          onValueChange={value => setSelected(String(value))}
          xstyle={s.tabRoot}
        >
          <Tabs.List aria-label={i18n.t("session:agentProgress.panel.tabsLabel")} xstyle={[s.tabList, page && s.tabListPage]}>
            <Tabs.Tab value="progress" xstyle={s.tab}>{i18n.t("session:agentProgress.panel.tabProgress")}</Tabs.Tab>
            {props.extraViews.map(view => <Tabs.Tab key={view.value} value={view.value} xstyle={s.tab}>{view.label}</Tabs.Tab>)}
            <Tabs.Indicator />
          </Tabs.List>
          <Tabs.Panel value="progress" xstyle={s.pane}>{body}</Tabs.Panel>
          {props.extraViews.map(view => <Tabs.Panel key={view.value} value={view.value} xstyle={s.pane}>{view.content}</Tabs.Panel>)}
        </Tabs.Root>
      ) : body}
    </div>
  );
}
