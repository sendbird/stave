import type { SqliteStore } from "../persistence/sqlite-store";
import { countReviewChangesRequested } from "../../src/lib/agent-runs/insights";
import { TARS_DEFAULT_BRANCH_NAMING_RULE } from "../../src/lib/tars/branch-name";
import { TARS_PLANNER_MAX_REPOSITORIES } from "../../src/lib/tars/knowledge";
import { resolveTarsWorkRequest, type TarsWorkRequestSource } from "../../src/lib/tars/brief";
import type { TarsResponsibility, TarsWorkRequest } from "../../src/lib/tars/types";
import type { TarsMessage } from "../../src/lib/tars/conversation";
import { isTarsResponsibilityTerminal } from "../../src/lib/tars/attention";
import { tarsExecutionScope } from "../../src/lib/tars/continuation";
import { tarsWorkflowId } from "../../src/lib/tars/ownership";
import { tarsProfileIdOf } from "../../src/lib/tars/profile-id";
import { tarsProfileCoversRepository, type TarsProfile } from "../../src/lib/tars/profiles";

const MAX_REPOSITORIES = TARS_PLANNER_MAX_REPOSITORIES;
const MAX_WORKSPACES = 24;
const MAX_OWNED = 20;
const MAX_BRANCH_RULE_CHARS = 1_000;
/** The user's requests the planner sees, newest kept; each is one message however many units it admitted. */
export const TARS_OBSERVED_REQUESTS_MAX = 20;
/** How much of each request's text the planner sees; the request view shows it whole. */
export const TARS_REQUEST_EXCERPT_CHARS = 300;
/** How much of Tars's own instruction for a unit the planner sees. */
export const TARS_INSTRUCTION_EXCERPT_CHARS = 200;
/** Requests are read for at most this many units, newest first, so one read stays bounded. */
const MAX_REQUEST_SCAN = 200;
const MAX_WORKS_PER_REQUEST = 4;

/** Local observations carry their source and freshness; they are not execution or adoption grants. */
interface ObservationPorts extends Pick<SqliteStore, "loadRepositoryRegistry" | "loadWorkspaceShellSummary"> {
  tars: Pick<SqliteStore["tars"], "snapshot">;
  agentRuns: Pick<SqliteStore["agentRuns"], "getLatestAgentRunForTask" | "getAggregate" | "latestEventKind">;
  /** Reads older work's admitting message back (`resolveTarsWorkRequest`); absent, such work shows `request: "notStored"`. */
  tarsConversations?: Pick<SqliteStore["tarsConversations"], "workRequestOf" | "listOpenDeliveries"> &
    Partial<Pick<SqliteStore["tarsConversations"], "getAction">>;
}

/** Failed or withdrawn attempts remain history, while the previous continued run still owns its scope. */
function observedFollowUpScope(row: TarsResponsibility, store: ObservationPorts) {
  const scope = row.continuation;
  if (!scope) return undefined;
  if (row.agentRunId && row.agentRunId !== scope.previousRunId) return scope.text;
  try {
    const delivery = store.tarsConversations?.getAction?.(scope.requestId)?.delivery;
    if (delivery?.status === "delivered" || delivery && (delivery.status === "queued" || delivery.status === "delivering") && !delivery.withdrawRequestedAt)
      return scope.text;
  } catch { /* An unreadable attempted scope is not current execution authority. */ }
  return row.previousRunIds?.length ? tarsExecutionScope(row).instruction : undefined;
}

/** A bounded excerpt that says whether it was cut; never half of a surrogate pair. */
function excerpt(text: string, max: number) {
  if (text.length <= max) return { text, truncated: false };
  let kept = text.slice(0, max);
  if (/[\uD800-\uDBFF]$/.test(kept)) kept = kept.slice(0, -1);
  return { text: kept, truncated: true };
}

/** Shorter titles match too much ordinary text to count as the user naming the work. */
const MIN_NAMED_TITLE_CHARS = 3;
/** Live work the user can still steer, most urgent first; anything else not ended sorts after these. */
const LIVE_STATE_ORDER: readonly TarsResponsibility["state"][] = ["running", "preparing", "waiting", "blocked", "paused", "queued"];

/** The message whose context is being built: its text and, for a follow-up, the work it is about. */
export type TarsContextFocus = Pick<TarsMessage, "text" | "origin" | "target">;

/**
 * Which work the planner sees when there is more than it can hold, in this order:
 * 1. work the message names by id or title, or a follow-up is about;
 * 2. work that has not ended (running, waiting on the user, blocked, paused, queued);
 * 3. ended work, most recently updated first.
 * Ties keep the store's order (priority, then age). Work beyond `max` is only counted.
 */
export function selectTarsPlannerWork(rows: readonly TarsResponsibility[], focus: TarsContextFocus | undefined, max: number) {
  const text = focus?.text.toLocaleLowerCase() ?? "";
  const aboutId = focus?.target?.responsibilityId ?? (focus?.origin?.kind === "followUp" ? focus.origin.responsibilityId : null);
  const named = (row: TarsResponsibility) => row.id === aboutId || (text.length > 0 && (text.includes(row.id.toLocaleLowerCase())
    || (row.title.trim().length >= MIN_NAMED_TITLE_CHARS && text.includes(row.title.trim().toLocaleLowerCase()))));
  const liveRank = (row: TarsResponsibility) => {
    const index = LIVE_STATE_ORDER.indexOf(row.state);
    return index === -1 ? LIVE_STATE_ORDER.length : index;
  };
  const first: TarsResponsibility[] = []; const live: TarsResponsibility[] = []; const ended: TarsResponsibility[] = [];
  for (const row of rows) (named(row) ? first : isTarsResponsibilityTerminal(row) ? ended : live).push(row);
  // Explicit identity wins even when many similar titles match or the selected work ended long ago.
  first.sort((a, b) => Number(b.id === aboutId) - Number(a.id === aboutId));
  // Array.prototype.sort is stable, so equal ranks keep the store's order.
  live.sort((a, b) => liveRank(a) - liveRank(b));
  ended.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return [...first, ...live, ...ended].slice(0, max);
}

/** Units one message admitted share its time; the decision's action order (`tars-message:<id>:<index>`) keeps them in order. */
function actionIndex(row: Pick<TarsResponsibility, "requestId">) {
  const index = /:(\d+)$/.exec(row.requestId)?.[1];
  return index === undefined ? Number.MAX_SAFE_INTEGER : Number(index);
}

/**
 * The user's own messages that admitted the observed work, oldest first by
 * when they were sent, so the planner can list them, or the work, in the
 * order the user asked. Units admitted by one message share one entry.
 */
function observeRequests(rows: readonly TarsResponsibility[], read: ((messageId: string) => TarsWorkRequest | null) | undefined) {
  const byMessage = new Map<string, { request: TarsWorkRequest; source: TarsWorkRequestSource; works: TarsResponsibility[] }>();
  const resolved = new Map<string, string>();
  const scanned = [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).slice(0, MAX_REQUEST_SCAN);
  for (const row of scanned) {
    const found = resolveTarsWorkRequest(row, read);
    if (!found) continue;
    resolved.set(row.id, found.request.messageId);
    const entry = byMessage.get(found.request.messageId);
    if (entry) entry.works.push(row); else byMessage.set(found.request.messageId, { ...found, works: [row] });
  }
  const ordered = [...byMessage.values()].sort((a, b) => a.request.sentAt.localeCompare(b.request.sentAt) || a.request.messageId.localeCompare(b.request.messageId));
  const kept = ordered.slice(-TARS_OBSERVED_REQUESTS_MAX);
  return {
    resolved,
    omitted: ordered.length - kept.length,
    requests: kept.map(({ request, source, works }) => {
      const cut = excerpt(request.text, TARS_REQUEST_EXCERPT_CHARS);
      return { messageId: request.messageId, sentAt: request.sentAt, textExcerpt: cut.text, truncated: cut.truncated, source,
        ...(request.answeredQuestion ? { answeredQuestion: excerpt(request.answeredQuestion, 200).text } : {}),
        works: [...works].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || actionIndex(a) - actionIndex(b) || a.id.localeCompare(b.id)).slice(0, MAX_WORKS_PER_REQUEST)
          .map((row) => ({ id: row.id, title: row.title, state: row.state })),
        ...(works.length > MAX_WORKS_PER_REQUEST ? { omittedWorks: works.length - MAX_WORKS_PER_REQUEST } : {}) };
    }),
  };
}

function observeWorkOutcome(row: TarsResponsibility, runs: ObservationPorts["agentRuns"]) {
  if (!row.agentRunId || !row.taskId) return {};
  try {
    const execution = runs.getAggregate(row.agentRunId);
    if (!execution || execution.agentRun.leadTaskId !== row.taskId ||
      execution.agentRun.workspaceId !== row.executionWorkspaceId || execution.agentRun.repositoryPath !== row.repositoryPath) return {};
    const agentId = execution.agentRun.workflow.id === tarsWorkflowId(row.id) ? row.agentId : null;
    const reviewChangesRequested = countReviewChangesRequested(execution.stages);
    // The attempt survives event pruning; older runs may only have the event.
    const userRequestedChanges = execution.stages.some((stage) => stage.attemptContext?.kind === "user-request") ||
      runs.latestEventKind(row.agentRunId, ["changes-requested"]) === "changes-requested";
    return {
      ...(agentId ? { agentId } : {}),
      ...(reviewChangesRequested ? { reviewChangesRequested } : {}),
      ...(userRequestedChanges ? { userRequestedChanges: true } : {}),
    };
  } catch { return {}; /* Run outcomes are optional context. */ }
}

/**
 * `profile`: the profile the message belongs to. The observation then holds
 * that profile's portfolio only (its work, the decisions and follow-ups about
 * it, the requests that admitted it), and every repository outside its scope
 * is marked. Absent, everything saved is the one portfolio.
 */
export function observeTarsContext(store: ObservationPorts,
  observedAt: string, focus?: TarsContextFocus, profile?: Pick<TarsProfile, "id" | "name" | "repositoryScope">) {
  const saved = store.tars.snapshot();
  const portfolio = profile ? saved.responsibilities.filter((row) => tarsProfileIdOf(row) === profile.id) : saved.responsibilities;
  const owned = new Set(portfolio.map((row) => row.id));
  const snapshot = profile ? { ...saved, identity: { ...saved.identity, name: profile.name }, responsibilities: portfolio,
    pendingDecisions: saved.pendingDecisions.filter((decision) => owned.has(decision.responsibilityId)),
    followUps: saved.followUps.filter((entry) => owned.has(entry.responsibilityId)) } : saved;
  const asked = observeRequests(snapshot.responsibilities, store.tarsConversations ? (id) => store.tarsConversations!.workRequestOf(id) : undefined);
  // Words the user confirmed for a busy task, still waiting to be said there; an unreadable queue shows none.
  const waitingWords = new Map<string, Array<{ textExcerpt: string; status: string; queuedAt: string }>>();
  try {
    for (const record of store.tarsConversations?.listOpenDeliveries(32) ?? []) {
      if (record.action.kind !== "control" || !record.delivery || record.delivery.withdrawRequestedAt || !record.action.input?.text) continue;
      const list = waitingWords.get(record.action.responsibilityId) ?? [];
      if (list.length < 3) list.push({ textExcerpt: excerpt(record.action.input.text, 200).text, status: record.delivery.status, queuedAt: record.delivery.queuedAt });
      waitingWords.set(record.action.responsibilityId, list);
    }
  } catch { /* The queue is context only. */ }
  const registry = store.loadRepositoryRegistry();
  let remaining = MAX_WORKSPACES;
  let shownWorkspaces = 0;
  const repositories = registry.slice(0, MAX_REPOSITORIES).map((repository) => {
    const workspaces = repository.workspaces.slice(0, remaining).map((workspace) => {
      remaining--; shownWorkspaces++;
      let summary: ReturnType<ObservationPorts["loadWorkspaceShellSummary"]> = null;
      try { summary = store.loadWorkspaceShellSummary({ workspaceId: workspace.id }); }
      catch { /* An unavailable summary must not prevent global discussion. */ }
      return { id: workspace.id, name: workspace.name.slice(0, 200), updatedAt: workspace.updatedAt,
        ...(repository.workspaceDefaultById?.[workspace.id] ? { isDefault: true } : {}),
        source: "persisted-workspace-shell-summary", available: summary !== null,
        tasks: (summary?.tasks ?? []).slice(0, 3).map((task) => ({ id: task.id, title: task.title.slice(0, 200),
          updatedAt: task.updatedAt, archived: Boolean(task.archivedAt), controlOwner: task.controlOwner ?? "unknown" })),
        omittedTasks: Math.max(0, (summary?.tasks.length ?? 0) - 3) };
    });
    const rule = typeof repository.kickoffBranchNamingRule === "string" ? repository.kickoffBranchNamingRule.trim() : "";
    return { repositoryPath: repository.repositoryPath, name: repository.repositoryName.slice(0, 200),
      // Work starts there only when the user's own message asks for it in this profile and they confirm it.
      ...(profile && !tarsProfileCoversRepository(profile, repository.repositoryPath) ? { outsideProfileScope: true as const } : {}),
      branchNamingRule: rule ? rule.slice(0, MAX_BRANCH_RULE_CHARS) : TARS_DEFAULT_BRANCH_NAMING_RULE, workspaces };
  });
  // The planner can only act on work it sees, so new and live work is kept ahead of old ended work.
  const responsibilities = selectTarsPlannerWork(snapshot.responsibilities, focus, MAX_OWNED).map((row) => {
    let run: ReturnType<ObservationPorts["agentRuns"]["getLatestAgentRunForTask"]> = null;
    try { run = row.taskId ? store.agentRuns.getLatestAgentRunForTask(row.taskId) : null; }
    catch { /* Unknown execution is not evidence of idle or complete. */ }
    // Only the run the work saved: the one Tars started, or the newer one the user started in its task, which Tars follows.
    const owned = run && run.id === row.agentRunId && run.workspaceId === row.executionWorkspaceId &&
      run.repositoryPath === row.repositoryPath ? run : null;
    const instruction = row.delegatedInstruction ? excerpt(row.delegatedInstruction, TARS_INSTRUCTION_EXCERPT_CHARS) : null;
    const followUpScope = observedFollowUpScope(row, store);
    return { id: row.id, revision: row.revision, title: row.title, workspaceId: row.workspaceId, repositoryPath: row.repositoryPath,
      state: row.state, completionGoal: row.completionGoal ?? "unspecified", detail: row.detail, taskId: row.taskId, executionWorkspaceId: row.executionWorkspaceId, agentRunId: row.agentRunId, resultVerifiedRunId: row.resultVerifiedRunId ?? null, resultUnverifiedRunId: row.resultUnverifiedRunId ?? null,
      ...observeWorkOutcome(row, store.agentRuns),
      previousRunIds: row.previousRunIds ?? [],
      ...(followUpScope ? { followUpScope: excerpt(followUpScope, 500).text } : {}), priority: row.priority, createdAt: row.createdAt, updatedAt: row.updatedAt,
      ...(row.afterWorkId ? { afterWorkId: row.afterWorkId } : {}),
      ...(row.prerequisites ? { prerequisites: row.prerequisites } : {}),
      // The user's message that admitted it, in `requests`; "notStored" when Stave has no copy of it.
      request: asked.resolved.has(row.id) ? { messageId: asked.resolved.get(row.id)! } : "notStored" as const,
      // Tars's own instruction for the unit, as it proposed it; absent on work admitted before it was kept.
      ...(instruction ? { delegatedInstructionExcerpt: instruction.text, ...(instruction.truncated ? { delegatedInstructionTruncated: true } : {}) } : {}),
      // The names of the message's files and images the work carries (its run's first turn receives them); never their content.
      ...(row.attachments ? { attachments: row.attachments.items.map((item) => excerpt(item.name, 200).text) } : {}),
      requiresReverification: row.reverifyAfter !== null,
      // Whether its draft pull request is open, failed or underway; a URL only once opened.
      ...(row.publication ? { publication: { state: row.publication.state, url: row.publication.url, agentRunId: row.publication.agentRunId,
        branch: row.publication.branch, checks: row.publication.checks, fixRounds: row.publication.watch?.fixRounds ?? 0 } } : {}),
      source: "persisted-personal-responsibility", acceptanceCriteria: tarsExecutionScope(row).acceptanceCriteria.slice(0, 3),
      // What the user's run commands need: why it paused, how many turns are left and which stage it is on.
      // stageAsksUser only when the stage really asks; stageWait says what it waits for (a gate asks nothing).
      ...(row.stageAsksUser && row.stageWait?.kind !== "gate" ? { stageAsksUser: true } : {}),
      ...(row.stageAsksUser && row.stageWait ? { stageWait: row.stageWait } : {}),
      // The user's words kept until the work's busy task finishes its turn, then said there once.
      ...(waitingWords.has(row.id) ? { queuedMessages: waitingWords.get(row.id)! } : {}),
      ...(row.useConversationTools ? { useConversationTools: true } : {}),
      // Requests waiting in the work's task or a helper's task; their text is the tool's own words, untrusted.
      ...(row.pendingRequests?.length ? { pendingRequests: row.pendingRequests.map(({ workspaceId: _workspace, ...request }) => request) } : {}),
      execution: owned ? { source: "persisted-agent-run", id: owned.id, state: owned.state, updatedAt: owned.updatedAt,
        stopReason: owned.stopReason, pauseReason: owned.pauseReason ?? null, turns: { used: owned.turnCount },
        currentStage: owned.workflow.stages[owned.currentStageIndex]?.title.slice(0, 120) ?? null,
        // The user continued the work in its task: what they asked there, which the work now follows.
        ...(owned.workflow.id !== tarsWorkflowId(row.id) ? { startedInTaskByUser: true, assignmentExcerpt: excerpt(owned.assignment, 500).text } : {}) } : null };
  });
  return { snapshot, observation: { source: "local-persisted-snapshot", observedAt, repositories, responsibilities,
    requests: asked.requests, omittedRequests: asked.omitted,
    omittedRepositories: Math.max(0, registry.length - repositories.length),
    omittedWorkspaces: Math.max(0, registry.reduce((total, repository) => total + repository.workspaces.length, 0) - shownWorkspaces),
    omittedResponsibilities: Math.max(0, snapshot.responsibilities.length - responsibilities.length) } };
}
export type TarsPlannerObservation = ReturnType<typeof observeTarsContext>["observation"];
