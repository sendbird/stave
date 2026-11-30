import * as stylex from "@stylexjs/stylex";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, X } from "lucide-react";
import { Badge } from "@/components/aui/components/Badge";
import { Button } from "@/components/aui/components/Button";
import { EmptyState } from "@/components/aui/components/EmptyState";
import { StateMark } from "@/components/aui/components/StateMark";
import { Tooltip } from "@/components/aui/components/Tooltip";
import type { WorkState } from "@/components/aui/components/state-vocabulary";
import { agentSurface } from "@/components/aui/recipes/agent-surface";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { AgentCard } from "@/components/aui/components/AgentSummary";
import { ExternalProgressPanel } from "./ExternalProgressPanel";
import { GlobalPageHeader } from "@/components/system/GlobalPageHeader";
import { I18N_NAMESPACES, i18n, useTranslation, type I18nKey } from "@/i18n";
import { formatAgentFactLine } from "@/lib/agent-progress/facts";
import {
  collectExternalSessionProjects,
  groupExternalSessions,
  type ExternalSessionGroup,
  type ExternalSessionRow,
} from "@/lib/external-sessions/external-session-groups";
import type {
  ExternalAction,
  ExternalActionVerb,
  ExternalAgent,
  ExternalAgentStatus,
  ExternalSession,
  ExternalSessionsSnapshot,
  ExternalSessionSource,
  ExternalSessionStatus,
} from "@/lib/external-sessions/external-sessions";
import { STAVE_OPEN_SETTINGS_EVENT, useAppStore } from "@/store/app.store";
import { useExternalActivityStore } from "@/store/external-activity-store";

const ACTION_KEYS = {
  read: ["shell:externalActivity.action.read", "shell:externalActivity.action.readAny"],
  edit: ["shell:externalActivity.action.edit", "shell:externalActivity.action.editAny"],
  write: ["shell:externalActivity.action.write", "shell:externalActivity.action.writeAny"],
  run: ["shell:externalActivity.action.run", "shell:externalActivity.action.runAny"],
  search: ["shell:externalActivity.action.search", "shell:externalActivity.action.searchAny"],
  find: ["shell:externalActivity.action.find", "shell:externalActivity.action.findAny"],
  list: ["shell:externalActivity.action.list", "shell:externalActivity.action.listAny"],
  fetch: ["shell:externalActivity.action.fetch", "shell:externalActivity.action.fetchAny"],
  webSearch: ["shell:externalActivity.action.webSearch", "shell:externalActivity.action.webSearchAny"],
  agent: ["shell:externalActivity.action.agent", "shell:externalActivity.action.agentAny"],
  plan: ["shell:externalActivity.action.plan", "shell:externalActivity.action.planAny"],
  skill: ["shell:externalActivity.action.skill", "shell:externalActivity.action.skillAny"],
  message: ["shell:externalActivity.action.message", "shell:externalActivity.action.messageAny"],
  tool: ["shell:externalActivity.action.tool", "shell:externalActivity.action.toolAny"],
} as const satisfies Record<ExternalActionVerb, readonly [I18nKey, I18nKey]>;

const SESSION_STATUS_KEYS = {
  working: "shell:externalActivity.status.working",
  waiting: "shell:externalActivity.status.waiting",
  idle: "shell:externalActivity.status.idle",
} as const satisfies Record<ExternalSessionStatus, I18nKey>;

const AGENT_STATUS_KEYS = {
  running: "shell:externalActivity.agentStatus.running",
  finished: "shell:externalActivity.agentStatus.finished",
  failed: "shell:externalActivity.agentStatus.failed",
  stopped: "shell:externalActivity.agentStatus.stopped",
  idle: "shell:externalActivity.agentStatus.idle",
} as const satisfies Record<ExternalAgentStatus, I18nKey>;

const SOURCE_KEYS = {
  "claude-code": "shell:externalActivity.source.claudeCode",
  codex: "shell:externalActivity.source.codex",
} as const satisfies Record<ExternalSessionSource, I18nKey>;

/** The words for what a session or agent is doing, in the display language. */
export function describeExternalAction(action: ExternalAction): string {
  const [withTarget, withoutTarget] = ACTION_KEYS[action.verb];
  const values = { target: action.target ?? "", tool: action.tool ?? "" };
  return action.target ? i18n.t(withTarget, values) : i18n.t(withoutTarget, values);
}

const SESSION_WORK_STATE = {
  working: "working",
  waiting: "needs-you",
  idle: "idle",
} as const satisfies Record<ExternalSessionStatus, WorkState>;

const AGENT_WORK_STATE = {
  running: "working",
  finished: "ready",
  failed: "failed",
  stopped: "stopped",
  idle: "idle",
} as const satisfies Record<ExternalAgentStatus, WorkState>;

// The state word sits at caption size beside the badges, as on Subagents rows.
function SessionStatusMark({ status }: { status: ExternalSessionStatus }) {
  return <StateMark state={SESSION_WORK_STATE[status]} size="xs" showLabel label={i18n.t(SESSION_STATUS_KEYS[status])} xstyle={styles.stateMark} />;
}

function AgentStatusMark({ status }: { status: ExternalAgentStatus }) {
  return <StateMark state={AGENT_WORK_STATE[status]} size="xs" showLabel label={i18n.t(AGENT_STATUS_KEYS[status])} xstyle={styles.stateMark} />;
}

/** The page's clock: elapsed times advance with it even while no transcript is written. */
const NowContext = createContext(0);
const CLOCK_MS = 15_000;

function Stats({ row, children }: { row: ExternalSession | ExternalAgent; children?: ReactNode }) {
  const now = useContext(NowContext);
  const facts = formatAgentFactLine({
    facts: {
      model: "model" in row ? row.model : undefined,
      startedAt: row.startedAt,
      endedAt: row.lastAt,
      steps: row.steps,
      contextTokens: row.contextTokens,
    },
  }, { nowMs: now, live: row.status === "working" || row.status === "running" });
  return <p className={sx(styles.stats)}>{facts}{children}</p>;
}

type ProgressSelection = { source: ExternalSessionSource; sessionId: string; agentId?: string };
const OpenProgress = createContext<(selection: ProgressSelection, trigger: HTMLButtonElement) => void>(() => {});

function ProgressButton({ selection }: { selection: ProgressSelection }) {
  const open = useContext(OpenProgress);
  return <Button size="xs" variant="quiet" onClick={(event) => open(selection, event.currentTarget)}>
    {i18n.t("session:agentProgress.panel.viewProgress")}
  </Button>;
}

/** A sub-agent under its session: a row on the session card, divided from the one above. */
function ExternalAgentCard({ agent, selection }: { agent: ExternalAgent; selection: ProgressSelection }) {
  return (
    <li className={sx(styles.agent, agentSurface.rowGroupItem)} data-external-agent={agent.id}>
      <AgentCard
        title={agent.description}
        status={<><Badge size="sm" variant="outlined">{agent.agentType}</Badge><AgentStatusMark status={agent.status} /></>}
        activity={agent.action && describeExternalAction(agent.action)}
        facts={<Stats row={agent} />}
        actions={<ProgressButton selection={selection} />}
      />
    </li>
  );
}

function SessionCard({ row }: { row: ExternalSessionRow}) {
  const { session, place } = row;
  const title = session.title ?? i18n.t("shell:externalActivity.untitled");
  const running = session.agents.filter((agent) => agent.status === "running").length;
  return (
    <li className={sx(styles.session)} data-external-session={session.id}>
      <AgentCard
        title={<h4 className={sx(styles.sessionTitle)} title={title}>{title}</h4>}
        status={
          <>
            <Badge size="sm">{i18n.t(SOURCE_KEYS[session.source])}</Badge>
            {session.subagent ? <span title={i18n.t("shell:externalActivity.subagentHint")}><Badge size="sm" variant="outlined">{i18n.t("shell:externalActivity.subagent")}</Badge></span> : null}
            <SessionStatusMark status={session.status} />
          </>
        }
        activity={session.action && describeExternalAction(session.action)}
        facts={
          <>
            <Stats row={session}>
              {session.agents.length > 0 ? (
                <span>{i18n.t("shell:externalActivity.agentsRunning", { running, count: session.agents.length })}</span>
              ) : null}
            </Stats>
            {session.branch || place?.workspaceName ? (
              <p className={sx(styles.where)}>
                {place?.workspaceName && place.workspaceName !== session.branch ? <span>{place.workspaceName}</span> : null}
                {session.branch ? <span className={sx(styles.branch)}>{session.branch}</span> : null}
              </p>
            ) : null}
          </>
        }
        actions={<ProgressButton selection={{ source: session.source, sessionId: session.id }} />}
      />
      {session.agents.length > 0 ? (
        <ul className={sx(styles.agents, agentSurface.rowGroup)} aria-label={i18n.t("shell:externalActivity.agentsLabel", { name: title })}>
          {session.agents.map((agent) => <ExternalAgentCard key={agent.id} agent={agent} selection={{ source: session.source, sessionId: session.id, agentId: agent.id }} />)}
        </ul>
      ) : null}
    </li>
  );
}

function SessionGroup({ group }: { group: ExternalSessionGroup}) {
  const label = group.label || i18n.t("shell:externalActivity.unknownFolder");
  return (
    <section className={sx(styles.group)} aria-label={i18n.t("shell:externalActivity.sessionsLabel", { name: label })}>
      <div className={sx(styles.groupHead)}>
        <h3 className={sx(styles.groupTitle)}>{label}</h3>
        {group.path ? <span className={sx(styles.path)} title={group.path}>{group.path}</span> : null}
      </div>
      <ul className={sx(styles.sessions)}>
        {group.rows.map((row) => <SessionCard key={`${row.session.source}:${row.session.id}`} row={row} />)}
      </ul>
    </section>
  );
}

export function openExternalActivitySetting() {
  window.dispatchEvent(new CustomEvent(STAVE_OPEN_SETTINGS_EVENT, { detail: { section: "general" } }));
}

/**
 * Claude Code and Codex sessions running outside Stave, grouped by the Stave
 * project their folder belongs to. Read-only.
 */
export function ActivityView(props: { snapshot?: ExternalSessionsSnapshot; enabled?: boolean } = {}) {
  const { t } = useTranslation(I18N_NAMESPACES);
  const storedEnabled = useAppStore((state) => state.settings.externalActivityEnabled);
  const enabled = props.enabled ?? storedEnabled;
  const updateSettings = useAppStore((state) => state.updateSettings);
  const close = useAppStore((state) => state.closeActivity);
  const recentRepositories = useAppStore((state) => state.recentRepositories);
  const repositoryPath = useAppStore((state) => state.repositoryPath);
  const repositoryName = useAppStore((state) => state.repositoryName);
  const workspaces = useAppStore((state) => state.workspaces);
  const workspacePathById = useAppStore((state) => state.workspacePathById);
  const storedSnapshot = useExternalActivityStore((state) => state.snapshot);
  const snapshot = props.snapshot ?? storedSnapshot;
  const [selection, setSelection] = useState<ProgressSelection | null>(null);
  const detailRegion = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const session = enabled && snapshot.state === "live" && selection
    ? snapshot.sessions.find((item) => item.id === selection.sessionId && item.source === selection.source)
    : undefined;
  const agent = session?.agents.find((item) => item.id === selection?.agentId);
  const showingDetail = Boolean(session && (!selection?.agentId || agent));
  useEffect(() => {
    if (selection && !showingDetail) setSelection(null);
    if (showingDetail) detailRegion.current?.focus();
    else trigger.current?.focus();
  }, [selection, showingDetail]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, [enabled]);

  const groups = useMemo(() => {
    const projects = collectExternalSessionProjects({
      recentRepositories,
      current: repositoryPath ? { repositoryPath, repositoryName: repositoryName ?? repositoryPath, workspaces, workspacePathById } : null,
    });
    return groupExternalSessions(snapshot.sessions, projects);
  }, [snapshot.sessions, recentRepositories, repositoryPath, repositoryName, workspaces, workspacePathById]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && event.key === "Escape" && !event.altKey && !event.ctrlKey && !event.metaKey) {
        if (showingDetail) setSelection(null);
        else close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, showingDetail]);

  const content = () => {
    if (!enabled) {
      return (
        <EmptyState
          icon={<Activity />}
          title={t("shell:externalActivity.offTitle")}
          description={t("shell:externalActivity.offDescription")}
          action={
            <div className={sx(styles.row)}>
              <Button size="sm" variant="primary" onClick={() => updateSettings({ patch: { externalActivityEnabled: true } })}>
                {t("shell:externalActivity.turnOn")}
              </Button>
              <Button size="sm" variant="quiet" onClick={openExternalActivitySetting}>{t("shell:externalActivity.openSetting")}</Button>
            </div>
          }
        />
      );
    }
    if (snapshot.state !== "live") return <p role="status" className={sx(styles.note)}>{t("shell:externalActivity.loading")}</p>;
    return (
      <>
        <div className={sx(styles.summary)}>
          <h2 className={sx(styles.summaryTitle)} role="status">
            {snapshot.runningCount > 0
              ? t("shell:externalActivity.running", { count: snapshot.runningCount })
              : t("shell:externalActivity.nothingRunning")}
          </h2>
          <p className={sx(styles.note)}>{t("shell:externalActivity.summary")}</p>
        </div>
        {groups.length === 0 ? (
          <EmptyState icon={<Activity />} title={t("shell:externalActivity.emptyTitle")} description={t("shell:externalActivity.emptyDescription")} />
        ) : (
          groups.map((group) => <SessionGroup key={group.key} group={group} />)
        )}
      </>
    );
  };

  return (
    <div className={sx(styles.scroll)}>
      {/* One page column for the list and for a selected transcript: the
          header stays the page's, and the transcript fills the rest of the
          column so its steps scroll and follow on their own. */}
      <main className={sx(styles.page, showingDetail && styles.pageDetail)} aria-label={t("shell:externalActivity.title")} data-external-activity="">
        <GlobalPageHeader
          placement="column"
          title={t("shell:externalActivity.title")}
          description={t("shell:externalActivity.description")}
          actions={
            <Tooltip content={t("shell:externalActivity.close")}>
              <Button variant="quiet" size="sm" iconOnly aria-label={t("shell:externalActivity.close")} onClick={close}><X aria-hidden /></Button>
            </Tooltip>
          }
        />
        {showingDetail && session ? (
          <div ref={detailRegion} role="region" aria-label={agent?.description || session.title || t("shell:externalActivity.untitled")} tabIndex={-1} className={sx(styles.detail)}>
            <ExternalProgressPanel session={session} agent={agent} onBack={() => setSelection(null)} />
          </div>
        ) : null}
        {/* Kept mounted while a transcript shows, so Back returns focus to its card. */}
        <div hidden={showingDetail} className={sx(!showingDetail && styles.list)}>
          <OpenProgress.Provider value={(next, button) => { trigger.current = button; setSelection(next); }}>
            <NowContext.Provider value={now}>{content()}</NowContext.Provider>
          </OpenProgress.Provider>
        </div>
      </main>
    </div>
  );
}

const styles = stylex.create({
  // The transcript takes the column's remaining height and scrolls inside it.
  detail: { display: "flex", flex: "1 1 0", flexDirection: "column", minBlockSize: 0 },
  scroll: { flex: "1 1 auto", blockSize: "100%", minBlockSize: 0, minInlineSize: 0, overflowY: "auto", backgroundColor: vars["--aui-color-canvas"] },
  page: {
    display: "flex", flexDirection: "column", gap: vars["--aui-space-24"], maxInlineSize: "76rem", marginInline: "auto",
    paddingBlock: vars["--aui-space-24"], paddingInline: { default: vars["--aui-space-24"], "@media (max-width: 700px)": vars["--aui-space-12"] },
  },
  pageDetail: { blockSize: "100%", boxSizing: "border-box", minBlockSize: 0 },
  stateMark: { fontSize: vars["--aui-font-size-caption"], lineHeight: vars["--aui-line-height-caption"] },
  list: { display: "flex", flexDirection: "column", gap: vars["--aui-space-24"], minInlineSize: 0 },
  note: { margin: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"], lineHeight: vars["--aui-line-height-normal"] },
  summary: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"] },
  summaryTitle: { margin: 0, fontSize: vars["--aui-font-size-lead"], fontWeight: vars["--aui-font-weight-semibold"], color: vars["--aui-color-text"] },
  group: { display: "flex", flexDirection: "column", gap: vars["--aui-space-12"], minInlineSize: 0 },
  groupHead: { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: vars["--aui-space-8"], minInlineSize: 0 },
  groupTitle: { margin: 0, fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-semibold"], color: vars["--aui-color-text"] },
  path: {
    minInlineSize: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
    color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"],
  },
  sessions: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars["--aui-space-12"] },
  session: {
    display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], minInlineSize: 0, padding: vars["--aui-space-16"],
    borderWidth: vars["--aui-border-width-hairline"], borderStyle: "solid", borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-panel"], backgroundColor: vars["--aui-color-surface"],
  },
  row: { display: "flex", alignItems: "center", gap: vars["--aui-space-8"], minInlineSize: 0, flexWrap: "wrap" },
  sessionTitle: {
    margin: 0,
    fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-medium"], color: vars["--aui-color-text"],
  },
  where: {
    display: "flex", flexWrap: "wrap", gap: vars["--aui-space-12"], margin: 0, minInlineSize: 0,
    color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"],
  },
  branch: { fontFamily: vars["--aui-font-mono"], overflowWrap: "anywhere" },
  stats: {
    display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: vars["--aui-space-12"], rowGap: vars["--aui-space-4"], margin: 0,
    color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"], fontVariantNumeric: "tabular-nums",
  },
  // Sub-agents are rows inside the session card, not cards of their own.
  agents: { listStyle: "none", margin: 0, padding: 0 },
  // Titles at the session title's body size, so a sub-agent never reads larger than its session.
  agent: { minInlineSize: 0, paddingBlock: vars["--aui-space-8"], fontSize: vars["--aui-font-size-body"] },
});
