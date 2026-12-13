import { getStageDisplayTitle } from "@/lib/agent-runs/stage-display";
import { getAgentDisplayName, getAgentDisplayDescription, getAgentDisplayAvoidWhen } from "@/lib/agents/display";
import { i18n, useTranslation } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, Copy, Plus, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { Dialog } from "@/components/aui/components/Dialog";
import { SearchablePicker } from "@/components/layout/settings-searchable-picker";
import { resolveReviewBeforeDone } from "@/lib/agents/review-before-done";
import { TextField } from "@/components/aui/components/TextField";
import { sx } from "@/components/aui/utils/stylex";
import { type AgentAssignment } from "@/lib/agents/assign";
import {
  SUPPORT_LEVEL_LABELS,
  describeAgent,
  describeProviderSupport,
  describeUsableAs,
  groupAgents,
} from "@/lib/agents/agents-view";
import {
  duplicateAgent,
  hiddenRepositoryAgents,
  listAgents,
  removeCustomAgent,
  upsertCustomAgent,
} from "@/lib/agents/library";
import { findAgentReferences } from "@/lib/agents/agent-references";
import type { AgentImportNote } from "@/lib/agents/import";
import {
  AGENT_CHECK_IN_LABELS,
  AGENT_PERMISSION_LABELS,
  DEFAULT_AGENT_CHECK_INS,
  AGENT_SOURCE_LABELS,
  AGENT_WORKSPACE_LABELS,
  isUsableAs,
  type AgentConfig,
} from "@/lib/agents/schema";
import { useSettingsProviderIdsWithSaved } from "@/components/layout/settings-provider-visibility";
import { PROVIDER_LABELS } from "@/lib/agents/provider-labels";
import { useAgentsUiStore } from "@/store/agents-ui-store";
import { useAppStore } from "@/store/app.store";
import { useAgentsViewStore } from "@/store/agents-view-store";
import { workflowStyles as styles } from "../workflows/workflows.styles";
import { AgentAvatar } from "./AgentAvatar";
import { AgentEditor } from "./AgentEditor";
import { AgentActivity, useAgentRoster, useTarsWorkFilter } from "./AgentActivity";
import { AgentProfileHeader } from "./AgentProfileHeader";
import { AgentsListResizeHandle, useAgentsListWidthStyle } from "./AgentsListResizeHandle";
import { DeleteAgentDialog } from "./DeleteAgentDialog";
import { NewAgentDialog } from "./NewAgentDialog";
import { agentStyles } from "./agents.styles";
import { useRepositoryAgents } from "./useRepositoryAgents";

const NO_NOTES: readonly AgentImportNote[] = [];

/** Recent assignments of one agent, refreshed when the host reports a change. */
function useAssignments(agentConfigId: string, excludeTars: boolean) {
  const [read, setRead] = useState<{ excludeTars: boolean; rows: AgentAssignment[] | null }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const api = window.api?.agents;
    let revision = 0;
    async function load() {
      const current = ++revision;
      const result = await api?.listAssignments({ agentConfigId, limit: 100, ...(excludeTars ? { excludeTars } : {}) }).catch(() => null);
      if (current === revision) setRead({ excludeTars, rows: result?.ok ? result.value : null });
    }
    void load();
    const unsubscribe = api?.subscribeChanged(() => void load());
    return () => { revision++; unsubscribe?.(); };
  }, [agentConfigId, excludeTars, retry]);
  return { rows: read?.excludeTars === excludeTars ? read.rows : undefined, retry: () => setRetry((n) => n + 1) };
}

function AssignmentTerms({ agent }: { agent: AgentConfig }) {
  const { t } = useTranslation("agents");
  const review = resolveReviewBeforeDone(agent);
  const primary = isUsableAs(agent, "primary");
  return (
    <dl className={sx(agentStyles.terms)} data-testid="agent-terms">
      <dt>{t("overview.place")}</dt>
      <dd className={sx(agentStyles.term)}>{AGENT_WORKSPACE_LABELS[agent.workspace]}</dd>
      <dt>{t("overview.savedPermission")}</dt>
      <dd className={sx(agentStyles.term)}>
        {AGENT_PERMISSION_LABELS[agent.permission]}
        <div>{t(agent.permission === "read-only" ? "overview.readScope" : primary ? "overview.scope" : "overview.helperScope")}</div>
      </dd>
      <dt>{t("overview.done")}</dt>
      <dd className={sx(agentStyles.term)}>
        {agent.workflow?.length ? (
          <details>
            <summary className={sx(agentStyles.criteria)}>{agent.workflow.map(getStageDisplayTitle).join(" → ")}</summary>
            {agent.workflow.map((stage) => (
              <div key={stage.id}>
                <strong>{getStageDisplayTitle(stage)}</strong>
                {stage.kind === "ai" ? (
                  <>
                    <div>{stage.doneWhen}</div>
                    {stage.acceptanceCriteria?.filter((criterion) => criterion.required).map((criterion, index) => (
                      <div key={index}>{criterion.text}</div>
                    ))}
                  </>
                ) : null}
              </div>
            ))}
            <div>{AGENT_CHECK_IN_LABELS[agent.checkIns ?? DEFAULT_AGENT_CHECK_INS]}</div>
          </details>
        ) : !primary ? t("overview.helperDone") : review === "always" ? t("overview.always") : review === "off" ? t("overview.noReview") : t("overview.conditional")}
      </dd>
    </dl>
  );
}

const IMPORT_OUTCOME_LABELS: Readonly<Record<AgentImportNote["outcome"], string>> = {
  get refused() { return i18n.t("agents:agentsTab.refused"); },
  get dropped() { return i18n.t("agents:agentsTab.dropped"); },
  get changed() { return i18n.t("agents:agentsTab.changed"); },
};

/** What reading the file did not carry over, so a repository agent never looks more capable than it is. */
function ImportNotes(props: { notes: readonly AgentImportNote[] }) {
  useTranslation();
  if (props.notes.length === 0) return null;
  return (
    <section aria-label={i18n.t("agents:agentsTab.ariaLabel")}>
      <div className={sx(styles.sectionHeader)}>
        <h3 className={sx(styles.sectionTitle)}>{i18n.t("agents:agentsTab.importNotes")}</h3>
        <span className={sx(styles.sectionAside)}>{i18n.t("agents:agentsTab.importNotes2")}</span>
      </div>
      <ul className={sx(agentStyles.runs)}>
        {props.notes.map((note) => (
          <li key={`${note.outcome}:${note.field}`} className={sx(agentStyles.run)}>
            <span className={sx(agentStyles.runState)}>{IMPORT_OUTCOME_LABELS[note.outcome]}</span>
            <span className={sx(agentStyles.noteText)}>
              <code>{note.field}</code> — {note.reason}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How each provider runs the agent as a main agent; absent for an agent that cannot be one. */
export function ProviderSupport(props: { agent: AgentConfig }) {
  useTranslation();
  const { agent } = props;
  // Rows for providers that are set up, plus the one the agent pins.
  const providers = useSettingsProviderIdsWithSaved(
    agent.model.mode === "fixed" ? agent.model.providerId : null,
  );
  const support = useMemo(() => describeProviderSupport(agent, providers), [agent, providers]);
  // Every row would only say it can't be used as a main agent; "Usable as" already does.
  if (!isUsableAs(agent, "primary")) return null;
  return (
    <section aria-label={i18n.t("agents:agentsTab.ariaLabel2")}>
      <div className={sx(styles.sectionHeader)}>
        <h3 className={sx(styles.sectionTitle)}>{i18n.t("agents:agentsTab.providerSupport")}</h3>
        <span className={sx(styles.sectionAside)}>
          {agent.permission === "auto"
            ? i18n.t("agents:agentsTab.providerSupport2")
            : i18n.t("agents:agentsTab.providerSupport3", { value1: AGENT_PERMISSION_LABELS[agent.permission] })}
        </span>
      </div>
      <table className={sx(agentStyles.support)}>
        <thead>
          <tr>
            <th className={sx(agentStyles.supportCell, agentStyles.supportHead)}>{i18n.t("agents:agentsTab.providerSupport4")}</th>
            <th className={sx(agentStyles.supportCell, agentStyles.supportHead)}>{i18n.t("agents:agentsTab.providerSupport5")}</th>
            <th className={sx(agentStyles.supportCell, agentStyles.supportHead)}>{i18n.t("agents:agentsTab.providerSupport6")}</th>
            <th className={sx(agentStyles.supportCell, agentStyles.supportHead)}>{AGENT_PERMISSION_LABELS[agent.permission]}</th>
          </tr>
        </thead>
        <tbody>
          {support.map((row) => (
            <tr key={row.providerId}>
              <td className={sx(agentStyles.supportCell)}>{PROVIDER_LABELS[row.providerId] ?? row.providerId}</td>
              {row.refusal ? (
                <td className={sx(agentStyles.supportCell, agentStyles.muted)} colSpan={3}>
                  {row.refusal}
                </td>
              ) : (
                <>
                  <td className={sx(agentStyles.supportCell)}>{row.instructions ? SUPPORT_LEVEL_LABELS[row.instructions] : "—"}</td>
                  <td className={sx(agentStyles.supportCell)}>{row.tools ? SUPPORT_LEVEL_LABELS[row.tools] : i18n.t("agents:agentsTab.copy")}</td>
                  <td className={sx(agentStyles.supportCell)}>
                    {row.permission ? SUPPORT_LEVEL_LABELS[row.permission] : i18n.t("agents:agentsTab.copy2")}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function AgentDetail(props: {
  startEditing: boolean;
  agent: AgentConfig;
  notes: readonly AgentImportNote[];
  onDuplicate: () => void;
  onDelete: () => void;
  onSave: (agent: AgentConfig) => string | null;
}) {
  const { agent } = props;
  const tarsWork = useTarsWorkFilter(agent.id);
  const assignments = useAssignments(agent.id, tarsWork.excludeTars);
  const editable = agent.source === "custom";
  const [settingsOpen, setSettingsOpen] = useState(props.startEditing);
  const [visited, setVisited] = useState(props.startEditing);
  const { t } = useTranslation("agents");

  const settings = (
    <div className={sx(agentStyles.pane, agentStyles.tabPane)}>
      {editable ? (
        <AgentEditor key={agent.id} agent={agent} onSave={props.onSave} embedded />
      ) : (
        <div>
          <dl className={sx(styles.properties)}>
            <dt className={sx(styles.propertyLabel)}>{i18n.t("agents:agentsTab.settingsTab")}</dt>
            <dd className={sx(styles.propertyValue)}>{i18n.t("agents:agentsTab.sentence14", { value1: AGENT_SOURCE_LABELS[agent.source], value2: agent.origin ? ` · ${agent.origin.path}` : "", value3: describeUsableAs(agent) })}</dd>
            {getAgentDisplayAvoidWhen(agent) ? (
              <>
                <dt className={sx(styles.propertyLabel)}>{i18n.t("agents:agentsTab.settingsTab3")}</dt>
                <dd className={sx(styles.propertyValue)}>{getAgentDisplayAvoidWhen(agent)}</dd>
              </>
            ) : null}
            <dt className={sx(styles.propertyLabel)}>{i18n.t("agents:agentsTab.settingsTab4")}</dt>
            <dd className={sx(styles.propertyValue)}>{describeAgent(agent)}</dd>
            {agent.workflow && agent.workflow.length > 1 ? (
              <>
                <dt className={sx(styles.propertyLabel)}>{i18n.t("agents:agentsTab.settingsTab5")}</dt>
                <dd className={sx(styles.propertyValue)}>{i18n.t("agents:agentsTab.sentence15", { value1: agent.workflow.map((stage) => getStageDisplayTitle(stage)).join(" → "), value2: " ", value3: AGENT_CHECK_IN_LABELS[agent.checkIns ?? DEFAULT_AGENT_CHECK_INS] })}</dd>
              </>
            ) : null}
            <dt className={sx(styles.propertyLabel)}>{i18n.t("agents:agentsTab.settingsTab7")}</dt>
            <dd className={sx(styles.propertyValue)}>
              <pre className={sx(agentStyles.instructions)}>{agent.instructions}</pre>
              <span className={sx(styles.hint)}>{i18n.t("agents:agentsTab.settingsTab8")}</span>
            </dd>
          </dl>
        </div>
      )}
      <ProviderSupport agent={agent} />
      <ImportNotes notes={props.notes} />
    </div>
  );

  return (
    <div className={sx(styles.scroll)}>
      <div className={sx(styles.editor, agentStyles.detail)}>
        <div className={sx(styles.heading, agentStyles.wrap)}>
          <AgentProfileHeader agent={agent} />
          <div className={sx(styles.headingActions, agentStyles.wrap)}>
            {isUsableAs(agent, "primary") && !agent.archived ? (
              <Button
                size="sm"
                onClick={() => useAgentsUiStore.getState().openKickoffWithAgent({ agentConfigId: agent.id })}
              >
                <Rocket aria-hidden />
                {i18n.t("agents:agentsTab.agentDetail")}</Button>
            ) : null}
            <Button size="sm" variant="secondary" aria-expanded={settingsOpen} onClick={() => {
              setVisited(true);
              setSettingsOpen((open) => !open);
            }}>{settingsOpen ? t("overview.back") : t("overview.settings")}</Button>
          </div>
        </div>
        <div hidden={settingsOpen}>
          <div className={sx(agentStyles.pane)} data-testid="agent-overview">
            <AssignmentTerms agent={agent} />
            {assignments.rows === undefined ? <p role="status" className={sx(styles.hint)}>{t("overview.loading")}</p>
              : assignments.rows === null ? (
                <div role="alert">
                  {t("overview.failed")}
                  <Button size="sm" variant="quiet" onClick={assignments.retry}>{i18n.t("common:actions.retry")}</Button>
                </div>
              ) : assignments.rows.length || tarsWork.toggle ? (
                <AgentActivity assignments={assignments.rows} tarsWork={tarsWork.toggle}
                  onRestore={isUsableAs(agent, "primary") && !agent.archived
                    ? (text) => useAgentsUiStore.getState().openKickoffWithAgent({ agentConfigId: agent.id, text })
                    : undefined} />
              ) : <p className={sx(styles.hint)}>{t("overview.empty")}</p>}
          </div>
        </div>
        {visited ? (
          <div hidden={!settingsOpen}>
            <div className={sx(styles.headingActions, agentStyles.wrap)}>
            <Button size="sm" variant="quiet" onClick={props.onDuplicate}>
              <Copy aria-hidden />
              {editable ? i18n.t("agents:agentsTab.agentDetail2") : i18n.t("agents:agentsTab.agentDetail3")}
            </Button>
            {editable ? (
              <>
                <Button size="sm" variant="quiet" onClick={() => props.onSave({ ...agent, archived: !agent.archived })}>
                  {agent.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                  {agent.archived ? i18n.t("agents:agentsTab.agentDetail4") : i18n.t("agents:agentsTab.agentDetail5")}
                </Button>
                <Button size="sm" variant="quiet" tone="danger" onClick={props.onDelete}>
                  <Trash2 aria-hidden />
                  {i18n.t("agents:agentsTab.agentDetail6")}</Button>
              </>
            ) : null}
            </div>
            {settings}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Agent files that were not used, with why; shown under the list and, in a narrow window, under the picker. */
function UnusedFiles(props: { problems: ReadonlyArray<{ path: string; message: string }> }) {
  useTranslation();
  if (props.problems.length === 0) return null;
  return (
    <details className={sx(agentStyles.problems)}>
      <summary className={sx(styles.hint, styles.hintWarning)}>
        {props.problems.length === 1 ? i18n.t("agents:agentsTab.unusedFiles") : i18n.t("agents:agentsTab.unusedFiles2", { value1: props.problems.length })}
      </summary>
      <ul className={sx(agentStyles.runs)}>
        {props.problems.map((problem) => (
          <li key={`${problem.path}:${problem.message}`} className={sx(agentStyles.problem)}>
            <code>{problem.path}</code>
            <span>{problem.message}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The Agents tab: a roster on the left and the selected agent's assignments,
 * terms and latest outcomes on the right. Custom agents are created ("New agent"), edited in a sectioned
 * editor, and deleted; built-in and repository agents are read only, and
 * Duplicate makes an editable custom copy.
 */
export function AgentsTab() {
  useTranslation();
  const custom = useAppStore((state) => state.settings.customAgents);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const [query, setQuery] = useState("");
  const [editCopy, setEditCopy] = useState<string>();
  const [newOpen, setNewOpen] = useState(false);
  const [draft, setDraft] = useState<AgentConfig | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AgentConfig | null>(null);
  const selectedId = useAgentsViewStore((state) => state.selectedAgentId);
  const setSelectedId = useAgentsViewStore((state) => state.selectAgent);
  const newAgentNonce = useAgentsUiStore((state) => state.newAgentNonce);
  useEffect(() => {
    if (newAgentNonce > 0) setNewOpen(true);
  }, [newAgentNonce]);
  const rootPath = useAppStore((state) =>
    state.activeWorkspaceId ? (state.workspacePathById[state.activeWorkspaceId] ?? state.repositoryPath) : state.repositoryPath,
  );
  const repository = useRepositoryAgents(rootPath);
  const repositoryAgents = useMemo(() => repository.scan.agents.map((entry) => entry.agent), [repository.scan]);
  const agents = useMemo(() => listAgents({ custom, repository: repositoryAgents }), [custom, repositoryAgents]);
  // Worker presets are narrow, worker-only roles: not a useful place to start a new agent.
  const templates = useMemo(() => agents.filter((agent) => agent.source !== "custom" && !agent.workerPresetId), [agents]);
  const takenIds = useMemo(() => agents.map((agent) => agent.id), [agents]);
  const problems = useMemo(
    () => [...repository.scan.problems, ...hiddenRepositoryAgents({ custom, repository: repositoryAgents })],
    [repository.scan, custom, repositoryAgents, i18n.language],
  );
  const groups = useMemo(() => groupAgents(agents, query), [agents, query, i18n.language]);
  const roster = useAgentRoster();
  const [initialId] = useState(() => [...roster.keys()].find((id) => agents.some((agent) => agent.id === id)));
  const selected = agents.find((agent) => agent.id === (selectedId ?? initialId)) ?? agents[0] ?? null;
  const selectedNotes = useMemo(
    () =>
      selected?.source === "repository"
        ? (repository.scan.agents.find((entry) => entry.agent === selected)?.notes ?? NO_NOTES)
        : NO_NOTES,
    [selected, repository.scan],
  );

  const save = (agent: AgentConfig): string | null => {
    const state = useAppStore.getState();
    try {
      updateSettings({ patch: { customAgents: upsertCustomAgent(state.settings.customAgents, agent) } });
    } catch (error) {
      return error instanceof Error ? error.message : i18n.t("agents:agentsTab.extraCopy28");
    }
    const stored = useAppStore.getState().settings.customAgents.find((candidate) => candidate.id === agent.id);
    if (!stored) return i18n.t("agents:agentsTab.extraCopy29");
    return null;
  };

  const duplicate = (agent: AgentConfig) => {
    const copy = duplicateAgent(agent, agents.map((candidate) => candidate.id));
    if (!save(copy)) { setEditCopy(copy.id); setSelectedId(copy.id); }
  };

  const remove = (agent: AgentConfig) => {
    const state = useAppStore.getState();
    updateSettings({ patch: { customAgents: removeCustomAgent(state.settings.customAgents, agent.id) } });
    if (selectedId === agent.id) setSelectedId(null);
  };

  const deleteReferences = useMemo(
    () =>
      deleteTarget
        ? findAgentReferences({ agentConfigId: deleteTarget.id, agents })
        : { blocking: [], soft: [] },
    [deleteTarget, agents],
  );

  const tabRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const listWidthStyle = useAgentsListWidthStyle();

  return (
    <div
      ref={tabRef}
      className={sx(styles.tab, agentStyles.tabResizable)}
      style={listWidthStyle}
      data-testid="agents-tab"
    >
      <aside ref={listRef} className={sx(styles.master, agentStyles.masterResizable)} aria-label={i18n.t("agents:agentsTab.ariaLabel3")}>
        <div className={sx(styles.masterHeader)}>
          <div className={sx(styles.masterSearch)}>
            <TextField
              size="sm"
              controlOnly
              aria-label={i18n.t("agents:agentsTab.ariaLabel4")}
              placeholder={i18n.t("agents:agentsTab.placeholder")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <Tooltip content={i18n.t("agents:agentsTab.title")}>
            <Button size="sm" variant="quiet" iconOnly aria-label={i18n.t("agents:agentsTab.ariaLabel5")} onClick={() => setNewOpen(true)}>
              <Plus aria-hidden />
            </Button>
          </Tooltip>
          <Tooltip content={i18n.t("agents:agentsTab.title2")}>
            <Button
              size="sm"
              variant="quiet"
              iconOnly
              aria-label={i18n.t("agents:agentsTab.ariaLabel6")}
              disabled={!rootPath || repository.loading}
              onClick={repository.reload}
            >
              <RefreshCw aria-hidden />
            </Button>
          </Tooltip>
        </div>
        {groups.map((group) => (
          <div key={group.source}>
            <p className={sx(styles.listLabel)}>{group.label}</p>
            <ul className={sx(styles.list)}>
              {group.agents.map((agent) => (
                <li key={agent.id}>
                  <Button
                    layout="host"
                    variant="quiet"
                    press="none"
                    aria-current={agent.id === selected?.id ? "true" : undefined}
                    xstyle={[styles.card, agent.id === selected?.id && styles.cardActive]}
                    onClick={() => { setEditCopy(undefined); setSelectedId(agent.id); }}
                  >
                    <span className={sx(agentStyles.rowLead)}>
                      <AgentAvatar agent={agent} size="sm" status={roster.get(agent.id)} aria-label={null} />
                      <span className={sx(agentStyles.rowText)}>
                        <span className={sx(styles.cardTitle, agent.archived && agentStyles.archived)}>{getAgentDisplayName(agent)}</span>
                        <span className={sx(styles.cardMeta, agentStyles.brief)}>
                          {roster.get(agent.id) === "needs-you" ? i18n.t("agents:agentActivity.waitingInput")
                            : roster.has(agent.id) ? i18n.t("agents:agentActivity.running")
                              : agent.archived ? i18n.t("agents:overview.archived") : getAgentDisplayDescription(agent)}
                        </span>
                      </span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {groups.length === 0 && !query ? (
          <div className={sx(styles.empty)} style={{ padding: 0 }}>
            <p className={sx(styles.emptyText)}>{i18n.t("agents:agentsTab.agentsTab")}</p>
            <div className={sx(styles.emptyActions)}>
              <Button size="sm" onClick={() => setNewOpen(true)}>
                <Plus aria-hidden />
                {i18n.t("agents:agentsTab.agentsTab2")}</Button>
            </div>
          </div>
        ) : null}
        {groups.length === 0 && query ? <p className={sx(styles.hint)}>{i18n.t("agents:agentsTab.sentence16", { value1: query })}</p> : null}
        <UnusedFiles problems={problems} />
        {rootPath && repositoryAgents.length === 0 && problems.length === 0 && !query ? (
          <p className={sx(styles.hint)}>
            {i18n.t("agents:agentsTab.agentsTab4")}</p>
        ) : null}
      </aside>
      <AgentsListResizeHandle tabRef={tabRef} listRef={listRef} />
      {selected ? (
        <div className={sx(styles.detail)}>
          <div className={sx(styles.compactPicker)}>
            <SearchablePicker
              searchPlaceholder={i18n.t("agents:agentsTab.ariaLabel4")}
              placeholder={i18n.t("agents:agentsTab.ariaLabel7")}
              emptyText={i18n.t("agents:overview.noMatch")}
              aria-label={i18n.t("agents:agentsTab.ariaLabel7")}
              value={selected.id}
              options={agents.map((agent) => ({ value: agent.id, label: getAgentDisplayName(agent), keywords: [getAgentDisplayDescription(agent), agent.name] }))}
              onSelect={(value) => { setEditCopy(undefined); setSelectedId(value); }}
            />
            <Tooltip content={i18n.t("agents:agentsTab.title3")}>
              <Button size="sm" variant="quiet" iconOnly aria-label={i18n.t("agents:agentsTab.ariaLabel8")} onClick={() => setNewOpen(true)}>
                <Plus aria-hidden />
              </Button>
            </Tooltip>
            <Tooltip content={i18n.t("agents:agentsTab.title4")}>
              <Button
                size="sm"
                variant="quiet"
                iconOnly
                aria-label={i18n.t("agents:agentsTab.ariaLabel9")}
                disabled={!rootPath || repository.loading}
                onClick={repository.reload}
              >
                <RefreshCw aria-hidden />
              </Button>
            </Tooltip>
          </div>
          <div className={sx(styles.compactPicker)}>
            <UnusedFiles problems={problems} />
          </div>
          <AgentDetail
            key={selected.id}
            startEditing={selected.id === editCopy}
            agent={selected}
            notes={selectedNotes}
            onDuplicate={() => duplicate(selected)}
            onDelete={() => setDeleteTarget(selected)}
            onSave={save}
          />
        </div>
      ) : null}
      <NewAgentDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        templates={templates}
        takenIds={takenIds}
        onCreate={(created) => {
          setDraft(created);
          setSelectedId(null);
        }}
      />
      {draft ? (
        <NewAgentDraftEditor
          draft={draft}
          onSave={(agent) => {
            const error = save(agent);
            if (!error) {
              setDraft(null);
              setSelectedId(agent.id);
            }
            return error;
          }}
          onCancel={() => setDraft(null)}
        />
      ) : null}
      {deleteTarget ? (
        <DeleteAgentDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          agent={deleteTarget}
          references={deleteReferences}
          onDelete={() => remove(deleteTarget)}
          onArchive={() => save({ ...deleteTarget, archived: true })}
        />
      ) : null}
    </div>
  );
}

/** The unsaved-draft editor for a new agent, shown in a dialog over the tab. */
function NewAgentDraftEditor(props: {
  draft: AgentConfig;
  onSave: (agent: AgentConfig) => string | null;
  onCancel: () => void;
}) {
  useTranslation();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onCancel();
      }}
      width="lg"
      title={i18n.t("agents:agentsTab.title5")}
      description={i18n.t("agents:agentsTab.description")}
    >
      <div data-testid="agents-new-draft">
        <AgentEditor agent={props.draft} onSave={props.onSave} onCancel={props.onCancel} saveLabel={i18n.t("agents:agentsTab.saveLabel")} embedded />
      </div>
    </Dialog>
  );
}
