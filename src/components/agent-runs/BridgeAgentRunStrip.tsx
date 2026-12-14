import { i18n, useTranslation } from "@/i18n";
import { useMemo } from "react";
import * as stylex from "@stylexjs/stylex";
import { Button } from "@/components/aui/components/Button";
import { LinkChip } from "@/components/aui/components/LinkChip";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import { isActiveAgentRunState } from "@/lib/agent-runs/domain";
import { hasAgentOrigin } from "@/lib/agent-runs/agent-run";
import {
  agentRunClockRunning,
  agentRunWaitChecksLink,
  agentRunDuration,
  describeAgentRunStatus,
  formatAgentRunBadge,
  type AgentRunDecision,
  type AgentRunStatus,
} from "@/lib/agent-runs/agent-run-status";
import { describeAgentRunStatusLine, projectAgentRunStages, type AgentRunStageRow } from "@/lib/agent-runs/agent-run-view";
import { describeUsageShort } from "@/lib/agent-runs/usage";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { StageStatusIcon } from "./StageStatusIcon";
import { ElapsedClock } from "./ElapsedClock";
import { StageTrack } from "./StageTrack";
import { RUN_LINE_CLOCK_MS, useNow } from "./useAgentRun";
import { useAgentRunProgress } from "./useAgentRunProgress";
import { describeRunPlan } from "@/lib/agent-runs/progress";
import { describeRunWaitLiveness } from "@/lib/agent-runs/wait-liveness";
import { isCurrentEventWaitChecksLink, type EventWaitChecksLink } from "@/lib/agent-runs/event-wait";
import { openExternalUrl } from "@/lib/external-links";
import { useTaskSubagentSources } from "@/components/session/useTaskSubagents";

/** The workspace's running agent run: the newest active one, as stored. */
function pickActiveAgentRun(details: Record<string, AgentRunDetail>, workspaceId: string) {
  let picked: AgentRunDetail | undefined;
  for (const detail of Object.values(details)) {
    if (detail.agentRun.workspaceId !== workspaceId || !isActiveAgentRunState(detail.agentRun.state)) continue;
    if (!picked || detail.agentRun.createdAt > picked.agentRun.createdAt) picked = detail;
  }
  return picked;
}

/** The workspace's running agent run for a Bridge card, as stored; undefined for none. */
export function useBridgeActiveAgentRun(workspaceId: string): AgentRunDetail | undefined {
  return useBridgeAgentRunsStore((state) => pickActiveAgentRun(state.details, workspaceId));
}

/** Needs your answer and Halted wait on the user, in the warning ink. */
function badgeInk(status: AgentRunStatus) {
  return status.badge === "needs-answer" || status.badge === "halted" ? styles.waiting : styles.muted;
}

/**
 * A Bridge card's agent run line: the stage track and the run's badge, so a
 * board of workspaces shows which agent runs wait for you without opening
 * any. For an agent run it names the agent and the badge for the lead task,
 * whose row then shows neither.
 */
export function BridgeAgentRunStrip(props: {
  workspaceId: string;
  onOpen: (taskId: string) => void;
  /** The question or approval card the lead task holds open. */
  leadTaskDecision?: AgentRunDecision | null;
}) {
  useTranslation();
  const detail = useBridgeActiveAgentRun(props.workspaceId);
  if (!detail) return null;
  return <BridgeAgentRunStripView detail={detail} onOpen={props.onOpen} leadTaskDecision={props.leadTaskDecision} />;
}

/** The strip for one stored run, free of the store so a test can render it. */
export function BridgeAgentRunStripView(props: {
  detail: AgentRunDetail;
  onOpen: (taskId: string) => void;
  leadTaskDecision?: AgentRunDecision | null;
}) {
  useTranslation();
  const { detail } = props;
  const rows = useMemo(() => projectAgentRunStages(detail, new Date(detail.agentRun.updatedAt)), [detail, i18n.language]);
  const status = describeAgentRunStatus(detail, props.leadTaskDecision ?? null);
  if (hasAgentOrigin(detail.agentRun)) {
    return <BridgeAgentRunLine detail={detail} rows={rows} onOpen={props.onOpen} status={status} />;
  }
  const line = describeAgentRunStatusLine(detail);
  const badgeText = formatAgentRunBadge(status);
  const paused = detail.agentRun.state === "paused";
  const spent = describeUsageShort(detail.usage);
  return (
    <>
      <Button
        layout="host"
        variant="quiet"
        press="none"
        xstyle={styles.strip}
        aria-label={i18n.t("agentRuns:bridgeAgentRunStrip.ariaLabel", { value1: detail.agentRun.workflow.name, value2: line.title, value3: `, ${badgeText}` })}
        data-badge={status.badge}
        onClick={() => props.onOpen(detail.agentRun.leadTaskId)}
      >
        <span className={sx(styles.head)}>
          <StageStatusIcon tone={status.mark.tone} state={status.mark.state} />
          <span className={sx(styles.text)}>
            <span className={sx(styles.title)}>{line.title}</span>
            <span className={sx(badgeInk(status))}>
              {" · "}
              {badgeText}
            </span>
          </span>
          {spent ? <span className={sx(styles.position)}>{spent}</span> : null}
        </span>
        <StageTrack rows={rows} paused={paused} />
      </Button>
      <BridgeWaitChecksLink detail={detail} onOpen={props.onOpen} />
    </>
  );
}

/** A Bridge card's line for an agent run: the agent and its badge, and its stage track when it has stages. */
function BridgeAgentRunLine(props: {
  detail: AgentRunDetail;
  rows: readonly AgentRunStageRow[];
  onOpen: (taskId: string) => void;
  status: AgentRunStatus;
}) {
  useTranslation();
  const { detail, rows, status } = props;
  const label = formatAgentRunBadge(status);
  const spent = describeUsageShort(detail.usage);
  const now = useNow(isActiveAgentRunState(detail.agentRun.state), RUN_LINE_CLOCK_MS);
  const staged = rows.length > 1;
  const plan = useAgentRunProgress(detail);
  // Only a reported plan is described; with none, the line says nothing rather
  // than a placeholder no event produced.
  const progress = staged || !plan?.items.length ? null : describeRunPlan(plan);
  // A waiting run says how long, when Stave last looked and what its delegates need,
  // as the composer line does; its delegates are read only while it waits.
  const delegates = useTaskSubagentSources(detail.agentRun.leadTaskId, status.waiting ? detail : null);
  const liveness = describeRunWaitLiveness({
    eventWait: status.eventWait,
    observedAt: detail.eventWaitObservedAt,
    delegates: { ...delegates, parentTaskId: detail.agentRun.leadTaskId },
    now,
  });
  const warning = liveness.notes.find((note) => note.tone === "warning") ?? null;
  const note = liveness.notes[0]?.text ?? null;
  return (
    <>
      <Button
        layout="host"
        variant="quiet"
        press="none"
        xstyle={styles.strip}
        aria-label={i18n.t("agentRuns:bridgeAgentRunStrip.ariaLabel2", { value1: status.agentName, value2: label })}
        data-badge={status.badge}
        onClick={() => props.onOpen(detail.agentRun.leadTaskId)}
      >
        <span className={sx(styles.head)}>
          <StageStatusIcon tone={status.mark.tone} state={status.mark.state} />
          <span className={sx(styles.text)} title={[progress, ...liveness.notes.map((item) => item.text)].filter(Boolean).join(" · ") || undefined}>
            <span className={sx(styles.title)}>{status.agentName}</span>
            <span className={sx(badgeInk(status))}>
              {" · "}
              {label}
              {progress ? ` · ${progress}` : ""}
            </span>
            {note ? (
              <span data-testid="bridge-wait-note" className={sx(warning ? styles.noteWarning : null)}>
                {` · ${note}`}
              </span>
            ) : null}
          </span>
          <span
            className={sx(styles.position)}
            title={liveness.since?.title ?? (detail.activeTime ? i18n.t("agentRuns:activeTime.explain") : undefined)}
          >
            {liveness.since ? liveness.since.text : (
              <ElapsedClock live={agentRunClockRunning(detail)} now={now}>
                {(clock) => agentRunDuration(detail, clock)}
              </ElapsedClock>
            )}
            {spent ? ` · ${spent}` : ""}
          </span>
        </span>
        {staged ? <StageTrack rows={rows} paused={detail.agentRun.state === "paused"} /> : null}
      </Button>
      <BridgeWaitChecksLink detail={detail} onOpen={props.onOpen} />
    </>
  );
}

/**
 * The Checks page of the pull request the run waits on, beside its line, only
 * when the host confirmed which one (`agentRunWaitChecksLink`): two
 * repositories with the same number each open their own, and a pull request
 * the app's Reviews never listed still opens. A click checks the stored run
 * again; a wait that changed or ended since never opens the page shown, and
 * the click opens the task as the line does.
 */
function BridgeWaitChecksLink(props: { detail: AgentRunDetail; onOpen: (taskId: string) => void }) {
  useTranslation();
  const { detail } = props;
  const link = useMemo(() => agentRunWaitChecksLink(detail), [detail]);
  if (!link) return null;
  return (
    <div className={sx(styles.checks)}>
      <LinkChip
        href={link.url}
        data-bridge-wait-checks={link.repository}
        data-bridge-wait-id={link.waitId}
        title={`${link.repository} #${link.number}`}
        onClick={(event) => {
          event.preventDefault();
          openWaitChecks(detail, link, props.onOpen);
        }}
      >
        {i18n.t("agentRuns:bridgeAgentRunStrip.openChecks", { number: link.number })}
      </LinkChip>
    </div>
  );
}

function openWaitChecks(detail: AgentRunDetail, shown: EventWaitChecksLink, onOpen: (taskId: string) => void) {
  const stored = useBridgeAgentRunsStore.getState().details[detail.agentRun.id];
  const current = stored ? agentRunWaitChecksLink(stored) : null;
  if (isCurrentEventWaitChecksLink(shown, current)) {
    void openExternalUrl({ url: shown.url });
    return;
  }
  onOpen(detail.agentRun.leadTaskId);
}

const styles = stylex.create({
  noteWarning: { color: vars["--aui-color-warning-text"] },
  /** Under the run line, in its inline inset, so the link reads as the line's. */
  checks: {
    display: "flex",
    minWidth: 0,
    paddingInline: vars["--aui-space-12"],
    paddingBottom: vars["--aui-space-8"],
  },
  strip: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: vars["--aui-space-4"],
    width: "100%",
    paddingBlock: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
    borderRadius: 0,
    borderTopWidth: vars["--aui-border-width-hairline"],
    borderTopStyle: "solid",
    borderTopColor: vars["--aui-color-border-subtle"],
    textAlign: "start",
    color: vars["--aui-color-text"],
    backgroundColor: {
      default: "transparent",
      ":hover": vars["--aui-color-overlay-hover"],
    },
    cursor: "pointer",
  },
  head: { display: "flex", alignItems: "center", gap: vars["--aui-space-8"], minWidth: 0 },
  text: {
    flex: "1 1 auto",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: vars["--aui-font-size-caption"],
  },
  title: { fontWeight: vars["--aui-font-weight-medium"] },
  muted: { color: vars["--aui-color-text-muted"] },
  waiting: { color: vars["--aui-color-warning-text"] },
  position: {
    flex: "0 0 auto",
    fontSize: vars["--aui-font-size-caption"],
    color: vars["--aui-color-text-muted"],
    fontVariantNumeric: "tabular-nums",
  },
});
