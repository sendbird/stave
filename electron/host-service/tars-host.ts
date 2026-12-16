import { TarsControlRejection } from "./tars-control";
import { readTarsSavedMarkdown, tarsPinnedContinuationTurnId } from "./tars-saved-markdown";
import { recoverTarsHelper } from "./tars-helper-recovery";
import { hasEndedTarsExecution, isTarsResumeByContinuation, tarsContinuationBranch, tarsExecutionScope } from "../../src/lib/tars/continuation";
import { WorkspacePreparationError } from "./workspace-preparation";
import path from "node:path";
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import {
  tarsExecutionAgentInstructions, tarsExecutionConsent, tarsRunInitialContext, tarsRunOwner, tarsWorkflow, tarsObservation, tarsRunResult, tarsHelperObservation, withTarsActiveStage, type TarsHelperRead,
  tarsPullRequestReachesGoal, tarsReportedPullRequestUrls, tarsUserRunObservation, isTarsUserTurnInTask, isTarsWorkPullRequest, type TarsUserPullRequest,
} from "./tars-execution";
import { DelegatedAgentRunAuthoritySchema } from "../../src/lib/agent-runs/delegated-run";
import { TARS_EXECUTION_AGENT_ID, TARS_OWNER_CALLABLE_AGENT_IDS, tarsAgentPublishes, tarsOwnerAgent } from "../../src/lib/tars/agents";
import type { TarsChangedEvent, TarsResponsibility, TarsContinuation } from "../../src/lib/tars/types";
import { createTarsChangeBatcher } from "../persistence/tars-changes";
import { buildTarsExecutionResources } from "../../src/lib/tars/execution-resources";
import type { AssignRuntime } from "./supervision/assign-runtime";
import type { AgentRunRuntime } from "./supervision/agent-run-runtime";
import { hostAgents } from "./supervision/assign-host";
import { providerRuntime } from "../providers/runtime";
import { ensureHostServicePersistenceReady } from "./persistence";
import * as tasks from "./local-mcp-runtime";
import { createTarsRuntime } from "./tars-runtime";
import {
  assertTarsAssignment, assertTarsControl, assertTarsRun, controlTarsRun, tarsTaskRunToFollow, TarsDetailError, TarsOwnershipLostError, TarsRequestUnavailableError,
  TarsRunEndedError, TarsRunHeldError, TarsRunRefusedError, TarsStageChangedError, TarsTaskBusyError, tarsRunControlApplied, withTarsRunCommand,
} from "./tars-ownership";
import { isTarsStorageBusy } from "../persistence/tars-conversation-store";
import { currentStageRecord } from "../../src/lib/agent-runs/domain";
import { TARS_PENDING_REQUESTS_MAX, type TarsPendingRequest } from "../../src/lib/tars/types";
import { createTarsPrWatcher } from "./tars-pr-watch";
import { createTarsPublisher, type TarsPublishRunner } from "./tars-publish";
import { createTarsMerger } from "./tars-merge";
import { projectTarsReport } from "../../src/lib/tars/report-model";
import { runCommandArgs } from "../main/utils/command";
import { hasTarsSnapshotCommit, releaseTarsWorkingChangesRef } from "./tars-working-changes";
import { isTarsResponsibilityTerminal } from "../../src/lib/tars/attention";
import { resolveMergedBase } from "./tars-prerequisites";
import { parseTarsRequestMessageId } from "../../src/lib/tars/brief";
import { isTarsFollowedRun } from "../../src/lib/tars/ownership";
import { z } from "zod";
import { tarsProfileIdOf } from "../../src/lib/tars/profile-id";
import type { TarsProfile } from "../../src/lib/tars/profiles";

/**
 * How long a pull request read for the user's run stands before the next look,
 * unless it found the pull request merged. With at most ten pull requests
 * read per look (`tarsReportedPullRequestUrls`), that is at most 120 `gh`
 * calls per user run per hour; a look usually ends at its first.
 */
const USER_PULL_REQUEST_RECHECK_MS = 5 * 60_000;

export function createHostTarsRuntime(args: {
  agentRuns: AgentRunRuntime;
  assignments: AssignRuntime;
  /** Reports committed Tars writes so main can tell every renderer to read again. */
  emitChanged?: (event: TarsChangedEvent) => void;
  /** Reads what GitHub says of a pull request (`readTarsPullRequest`); null when it cannot be read. */
  readPullRequest?: (cwd: string, url: string) => Promise<TarsUserPullRequest | null>;
  /** Reads the execution workspace's git facts (`tarsWorkBranch`); a failed read answers null or false. */
  workBranch?: TarsWorkBranchReader;
}) {
  const persistence = ensureHostServicePersistenceReady();
  if (args.emitChanged) {
    const notify = createTarsChangeBatcher((scope) => args.emitChanged!({ scope }));
    persistence.tars.onChange(notify);
    persistence.tarsConversations.onChange(notify);
    persistence.tarsProfiles.onChange(notify);
  }
  /**
   * Who a work's agent answers as and under which standing instructions: its
   * profile's name, and the global instructions followed by the profile's own.
   */
  function workIdentity(row: TarsResponsibility): { name: string; instructions: string; profile: TarsProfile } {
    const identity = persistence.tars.snapshot().identity;
    const profile = persistence.tarsProfiles.resolve(row.profileId);
    // i18n-ignore: model-facing standards for the work's agent
    const own = [profile.purpose.trim() ? `Purpose of the profile "${profile.name}": ${profile.purpose.trim()}` : "", profile.instructions.trim()].filter(Boolean).join("\n");
    // The standards have one bound: the profile's own text is kept whole and the global text takes what is left.
    const global = identity.instructions.trim().slice(0, Math.max(0, 8_000 - own.length - 2));
    const instructions = [global, own].filter(Boolean).join("\n\n").slice(0, 8_000);
    return { name: profile.name, instructions, profile };
  }
  const readPullRequest = args.readPullRequest ?? readTarsPullRequest;
  const workBranch = args.workBranch ?? tarsWorkBranch;
  const userPullRequests = new Map<string, { found: TarsUserPullRequest | null; at: number }>();
  /**
   * The pull request the user's ended run opened for the work: one its report
   * links that GitHub says goes from the execution workspace's branch to the
   * base Tars would publish to, both in the repository the workspace's origin
   * names, and whose head carries the branch's commit. Read only for a pull
   * request or merge goal; a repository that cannot be determined or a failed
   * read finds none.
   */
  async function readUserPullRequest(row: TarsResponsibility, detail: { agentRun: { id: string; state: string }; report?: { links: { url: string }[] } | null }) {
    if (detail.agentRun.state !== "completed" || (row.completionGoal !== "pullRequest" && row.completionGoal !== "merge")) return null;
    const cached = userPullRequests.get(detail.agentRun.id);
    if (cached && (cached.found?.state === "MERGED" || Date.now() - cached.at < USER_PULL_REQUEST_RECHECK_MS)) return cached.found;
    const repository = (await tasks.listKnownRepositories()).find((item) => path.resolve(item.repositoryPath) === path.resolve(row.repositoryPath));
    const execution = repository?.workspaces.find((workspace) => workspace.id === row.executionWorkspaceId);
    // The bases the work's pull request may target: the one Tars already published to, the requested workspace's branch,
    // and the repository's default branch, which publication falls back to when that branch is not on the remote.
    const bases = row.mergedBase ? [row.mergedBase.branch] : [...new Set([row.publication?.base, repository?.workspaces.find((workspace) => workspace.id === row.workspaceId)?.branch, repository?.defaultBranch]
      .filter((branch): branch is string => Boolean(branch)))];
    let found: TarsUserPullRequest | null = null;
    const urls = tarsReportedPullRequestUrls(detail as Parameters<typeof tarsReportedPullRequestUrls>[0]);
    const origin = execution?.branch && bases.length && urls.length ? await workBranch.origin(execution.path).catch(() => null) : null;
    // Candidates are read newest mention first, one `gh` call each and at most
    // ten per look, until one is the work's pull request in a state its goal
    // asks for: a closed or unrelated one never hides the valid one after it.
    if (execution?.branch && origin) for (const url of urls) {
      const read = await readPullRequest(execution.path, url).catch(() => null);
      // An open one under a merge goal is kept as well (the first found), so Tars opens no second pull request while it waits for the merge.
      const reaches = Boolean(read) && tarsPullRequestReachesGoal(row.completionGoal, read!.state);
      if (!read || (!reaches && (read.state !== "OPEN" || found))) continue;
      const branch = execution.branch;
      if (!bases.some((base) => isTarsWorkPullRequest(read, { origin, branch, base }))) continue;
      if (!await workBranch.contains(execution.path, execution.branch, read.headRefOid).catch(() => false)) continue;
      found = read;
      if (reaches) break;
    }
    userPullRequests.set(detail.agentRun.id, { found, at: Date.now() });
    return found;
  }
  function hasAssignment(row: TarsResponsibility) {
    return assertTarsAssignment(row, persistence.agentAssignments.getByTaskId(row.taskId!),
      persistence.agentAssignments.getByRequestId(`tars-${row.id}`));
  }
  /** The original run can still exist after a new run has taken over the task. */
  function assertReplyTarget(row: TarsResponsibility, run: Parameters<typeof assertTarsControl>[1]) {
    const current = persistence.tars.get(row.id);
    const receivingRun = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
    if (!current || current.agentRunId !== run.id || current.taskId !== row.taskId ||
        current.executionWorkspaceId !== row.executionWorkspaceId || receivingRun?.id !== run.id)
      throw new TarsOwnershipLostError("The reply target changed before the turn started.");
    assertTarsControl(row, run);
    if (!hasAssignment(row)) throw new Error("The task's agent assignment is unavailable.");
  }
  /** Whether the turn running in the work's task is the user's own, by the run's record of its own turns (`isTarsUserTurnInTask`). */
  function userTurnActive(agentRunId: string, activeTurnId: string | null) {
    return Boolean(activeTurnId) && isTarsUserTurnInTask(activeTurnId, persistence.agentRuns.listEventsByKind(agentRunId, ["turn-started", "turn-linked", "turn-failed", "turn-interrupted"]));
  }
  /**
   * An ended run a continuation may start after: a completed one, or one the
   * user started in the task and then cancelled or stopped, which Resume
   * continues (`isTarsResumeByContinuation`).
   */
  function continuable(row: TarsResponsibility, run: { state: string }) {
    return run.state === "completed" || isTarsFollowedRun(row) && isTarsResumeByContinuation(row) && (run.state === "cancelled" || run.state === "stopped");
  }
  /** Whether the task's recorded lead does the unit itself (`tarsRunOwner`); a lead recorded before that rule delegates. */
  function ownsRun(row: TarsResponsibility) {
    return Boolean(tarsRunOwner(row, row.taskId ? persistence.agentAssignments.getByTaskId(row.taskId)?.agent.canCall : null));
  }
  /** The task a delegated run's parent delegated it from; null for a run nobody delegated. */
  function delegatedParentTaskId(agentRunId: string): string | null {
    const started = persistence.agentRuns.listEventsByKind(agentRunId, ["agent-run-started"])[0];
    if (!started || !("delegation" in started.detail)) return null;
    const authority = DelegatedAgentRunAuthoritySchema.safeParse(started.detail.delegation);
    return authority.success ? authority.data.parentTaskId : null;
  }
  /**
   * The active helper runs of a lead run at any depth: runs delegated from its
   * task, and from their tasks in turn. A helper that cannot be read is left
   * out, so a failed read is never taken for a wait.
   */
  async function readHelpers(lead: { id: string; leadTaskId: string }): Promise<TarsHelperRead[]> {
    const active = persistence.agentRuns.listActiveAgentRuns().filter((run) => run.id !== lead.id);
    const team = new Set([lead.leadTaskId]);
    const helpers: typeof active = [];
    for (let grew = true; grew;) {
      grew = false;
      for (const run of active) {
        if (helpers.includes(run) || team.has(run.leadTaskId)) continue;
        const parent = delegatedParentTaskId(run.id);
        if (!parent || !team.has(parent)) continue;
        helpers.push(run); team.add(run.leadTaskId); grew = true;
      }
    }
    const reads = await Promise.all(helpers.map(async (run): Promise<TarsHelperRead | null> => {
      try {
        const [detail, task] = await Promise.all([args.agentRuns.get({ agentRunId: run.id }),
          tasks.getTaskSupervisionSnapshot({ workspaceId: run.workspaceId, taskId: run.leadTaskId })]);
        return { detail, pendingRequests: task.exists ? (task.pendingApprovalCount ?? 0) + (task.pendingUserInputCount ?? 0) : 0 };
      } catch { return null; }
    }));
    return reads.filter((read): read is TarsHelperRead => read !== null);
  }
  /**
   * Gives each waiting request its `ref`: workspace, task, message and provider
   * request id together, so a reused provider id never names another request.
   */
  function withRefs(requests: ReadonlyArray<Omit<TarsPendingRequest, "ref" | "taskId" | "workspaceId">>, workspaceId: string, taskId: string): TarsPendingRequest[] {
    return requests.slice(0, TARS_PENDING_REQUESTS_MAX).map((request) => ({ ...request, taskId, workspaceId,
      ref: createHash("sha256").update([workspaceId, taskId, request.messageId, request.requestId].join("\u0000")).digest("hex").slice(0, 24) }));
  }
  /** The approvals and questions waiting in one task, as the planner and the conversation show them. */
  async function pendingIn(workspaceId: string, taskId: string): Promise<TarsPendingRequest[]> {
    try {
      const snapshot = await tasks.getTaskSupervisionSnapshot({ workspaceId, taskId });
      return withRefs(snapshot.pendingRequests ?? [], workspaceId, taskId);
    } catch { return []; }
  }
  async function verifyMergedCheckout(row: TarsResponsibility) {
    if (!row.mergedBase) return;
    const repository = (await tasks.listKnownRepositories()).find(item => path.resolve(item.repositoryPath) === path.resolve(row.repositoryPath));
    const execution = repository?.workspaces.find(item => item.id === row.executionWorkspaceId);
    try {
      if (!execution) throw new Error("Missing execution workspace.");
      await verifyContinuationCheckout(row, execution.path);
      const head = await readTarsCommand("git", ["rev-parse", "--verify", "HEAD"], execution.path);
      if (!head.ok || head.stdout.trim() !== row.mergedBase.commit) throw new Error("Unexpected checkout.");
    } catch {
      throw new TarsDetailError("mergedBaseUnavailable", "The execution checkout no longer matches the verified base.");
    }
  }

  async function validateScope(row: Pick<TarsResponsibility, "workspaceId" | "repositoryPath">) {
    const repositories = await tasks.listKnownRepositories();
    const repository = repositories.find((item) => path.resolve(item.repositoryPath) === path.resolve(row.repositoryPath));
    if (!repository?.workspaces.some((workspace) => workspace.id === row.workspaceId))
      throw new TarsDetailError("scopeUnregistered", "The source workspace does not belong to this registered repository.");
  }
  /**
   * A message's snapshot ref is only needed until every unit that shares it
   * has its workspace (whose branch then keeps the commit) and the message's
   * admission has settled, so a retried admission still finds it.
   */
  async function releaseSnapshotWhenUnused(row: TarsResponsibility, ref: string) {
    const messageId = parseTarsRequestMessageId(row.requestId);
    if (!messageId || persistence.tarsConversations.listReceipts(messageId).some((receipt) => receipt.status === "pending")) return;
    const waiting = persistence.tars.snapshot().responsibilities.some((other) => other.id !== row.id && !other.executionWorkspaceId
      && other.workingChanges?.kind === "snapshot" && other.workingChanges.ref === ref && !isTarsResponsibilityTerminal(other));
    if (!waiting) await releaseTarsWorkingChangesRef(row.repositoryPath, ref).catch(() => undefined);
  }
  /**
   * Read-only proof of this request's execution, shared by dispatch, cancellation and request withdrawal.
   * A committed continuation is found before checking the live location, so cancellation stops the actual
   * Run even after its workspace was archived or unregistered.
   */
  async function readContinuation(row: TarsResponsibility, continuation: TarsContinuation, reconcileOnly = false) {
    const latest = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
    if (!latest) throw new TarsOwnershipLostError("The previous execution cannot be verified.");
    const scope = tarsExecutionScope(row, true);
    const workflow = tarsWorkflow(scope, continuation.requestedAt, ownsRun(row));
    // i18n-ignore: durable model-facing scope identity, not a new user instruction
    workflow.purpose += `\nContinuation request: ${continuation.requestId}`;
    if (latest.id !== continuation.previousRunId) {
      // Adopt only this exact scope's own start, never an unrelated newer run on the same task.
      assertTarsRun({ ...scope, agentRunId: null }, latest);
      if (latest.workflow.createdAt !== continuation.requestedAt || latest.workflow.purpose !== workflow.purpose) throw new TarsOwnershipLostError("Another execution owns this task.");
      return { task: null, scope, workflow, existingRunId: latest.id };
    }
    assertTarsRun(row, latest);
    if (reconcileOnly) return { task: null, scope, workflow, existingRunId: null };
    if (!continuable(row, latest)) throw new TarsRunEndedError();
    // Reuse the registered execution worktree, even if the original source workspace was removed.
    await validateScope({ ...row, workspaceId: row.executionWorkspaceId! });
    const repositories = await tasks.listKnownRepositories();
    const execution = repositories.find((item) => path.resolve(item.repositoryPath) === path.resolve(row.repositoryPath))
      ?.workspaces.find((item) => item.id === row.executionWorkspaceId);
    if (!execution || !existsSync(execution.path)) throw new TarsOwnershipLostError("The execution workspace is unavailable.", "taskUnavailable");
    const task = await tasks.getTaskSupervisionSnapshot({ workspaceId: row.executionWorkspaceId!, taskId: row.taskId! });
    if (!task.exists || task.archived || task.providerId !== row.providerId ||
        path.resolve(task.repositoryPath ?? "") !== path.resolve(row.repositoryPath))
      throw new TarsOwnershipLostError("The execution task is unavailable or changed.", "taskUnavailable");
    if (!hasAssignment(row)) throw new TarsOwnershipLostError("The task's assignment is unavailable.");
    return { task, scope, workflow, existingRunId: null, executionPath: execution.path };
  }
  return createTarsRuntime({
    dailyUsageLimit: (providerId) => persistence.dailyUsage.refusal(providerId),
    store: persistence.tars,
    controls: persistence.tarsConversations,
    hasControlEffect: (row, id) => Boolean(row.agentRunId && tarsRunControlApplied(persistence.agentRuns.listEventsByKind(row.agentRunId, ["control-applied"]), id)),
    onQueueChanged: () => args.emitChanged?.({ scope: "snapshot" }),
    concurrencyLimit: () => persistence.tarsConversations.getSettings()?.maxConcurrentResponsibilities ?? 0,
    profileLimit: (profileId) => persistence.tarsProfiles.get(profileId)?.maxConcurrentWork ?? 0,
    validateScope,
    resolveMergedBase: (row, files, signal) => resolveMergedBase(row, files, runTarsPublishCommand, signal),
    async prepareWorkspace(row, signal) {
      await validateScope(row);
      const repositories = await tasks.listKnownRepositories();
      const repository = repositories.find((item) => path.resolve(item.repositoryPath) === path.resolve(row.repositoryPath))!;
      const source = repository.workspaces.find((item) => item.id === row.workspaceId)!;
      // Work that included the user's working changes starts from the snapshot admission took, never the branch.
      const snapshot = row.workingChanges?.kind === "snapshot" ? row.workingChanges.commit : null;
      if (snapshot && !await hasTarsSnapshotCommit(row.repositoryPath, snapshot))
        throw new TarsDetailError("workingChangesUnavailable", "The snapshot of your working changes is no longer in the repository.");
      // Stable branch name reconciles a lost creation acknowledgement without another checkout.
      // Admission builds it under the repository's naming rule with a unique suffix; older work keeps `tars/<id>`.
      const fromCommit = row.mergedBase?.commit ?? snapshot;
      const create = (name: string) => tasks.createWorkspace({ repositoryPath: row.repositoryPath, name, label: row.title,
        mode: "branch", signal, recoverExistingWorktree: true, ...(fromCommit ? { fromCommit } : source.branch ? { fromBranch: source.branch } : {}) });
      const fallback = `tars/${row.id}`;
      let workspaceId: string;
      if (!row.branchName) workspaceId = (await create(fallback)).workspaceId;
      else {
        try { workspaceId = (await create(row.branchName)).workspaceId; }
        catch (error) {
          signal?.throwIfAborted();
          if (error instanceof WorkspacePreparationError) throw error;
          // git can still refuse a rule-following name, for example `ABC-123/x` when a branch `ABC-123` exists.
          // The name is deterministic, so retrying it would fail forever; `tars/<id>` is unique and equally stable.
          try { workspaceId = (await create(fallback)).workspaceId; } catch { throw error; }
        }
      }
      if (row.workingChanges?.kind === "snapshot") await releaseSnapshotWhenUnused(row, row.workingChanges.ref);
      return workspaceId;
    },
    async prepareTask(row) {
      if (row.mergedBase) await verifyMergedCheckout(row);
      const workspaceId = row.executionWorkspaceId!;
      const taskId = row.taskId!;
      const existing = await tasks.getTaskSupervisionSnapshot({ workspaceId, taskId });
      if (existing.exists) {
        if (existing.archived || existing.providerId !== row.providerId || path.resolve(existing.repositoryPath ?? "") !== path.resolve(row.repositoryPath))
          throw new TarsOwnershipLostError("The prepared task identity changed before supervision could start.", "taskIdentityChanged");
        if (hasAssignment(row)) return;
        if (existing.activeTurnId) throw new TarsOwnershipLostError("This task is already being used. Tars cannot claim it.", "taskInUse");
      } else await tasks.createIdleTask({ workspaceId, taskId, title: row.title, provider: row.providerId, model: row.model,
        // Without a pin every turn of the run routes automatically, not only its first.
        autoRouting: !row.model });
      const template = hostAgents().find((agent) => agent.id === TARS_EXECUTION_AGENT_ID);
      if (!template) throw new TarsDetailError("executionAgentUnavailable", "The Supervisor execution agent is unavailable.");
      const identity = workIdentity(row);
      // This is a run snapshot. Later preference edits cannot silently widen admitted work.
      // Only the agent the host admitted for this responsibility joins the built-in callable list.
      // Agents that publish (push, pull requests) stay out: that needs a separate user request.
      const agents = hostAgents();
      const publishes = (id: string) => { const found = agents.find((entry) => entry.id === id); return !found || tarsAgentPublishes(found); };
      // A unit that names a built-in work agent is that agent's own: it leads the run and calls only read-only agents.
      const owner = tarsOwnerAgent(row.agentId);
      const canCall = owner ? [...TARS_OWNER_CALLABLE_AGENT_IDS]
        : [...new Set([...(template.canCall ?? []).filter((id) => !publishes(id)), ...(row.agentId ? [row.agentId] : [])])];
      const agent = { ...template, name: identity.name, instructions: tarsExecutionAgentInstructions(template.instructions, row, owner), canCall,
        tools: { ...template.tools, maxTurns: row.maxTurns }, reviewBeforeDone: "off" as const };
      args.assignments.recordTaskAgent({ requestId: `tars-${row.id}`, taskId, workspaceId,
        repositoryPath: row.repositoryPath, agent, providerId: row.providerId, model: row.model, assignment: row.instruction,
        ...(identity.instructions ? { standards: identity.instructions.slice(0, 8000) } : {}) });
      if (!hasAssignment(row)) throw new TarsDetailError("assignmentUnavailable", "The task's agent assignment was not recorded.");
    },
    followTaskRun: (row) => tarsTaskRunToFollow(row, row.taskId ? persistence.agentRuns.getLatestAgentRunForTask(row.taskId) : null, hasAssignment),
    async userTurnActive(row) {
      if (!row.taskId || !row.executionWorkspaceId || !row.agentRunId) return false;
      const task = await tasks.getTaskSupervisionSnapshot({ workspaceId: row.executionWorkspaceId, taskId: row.taskId });
      return userTurnActive(row.agentRunId, task.activeTurnId);
    },
    async userTurnEndedSince(row, since) {
      if (!row.taskId || !row.executionWorkspaceId || !row.agentRunId) return false;
      const task = await tasks.getTaskSupervisionSnapshot({ workspaceId: row.executionWorkspaceId, taskId: row.taskId });
      // Only once the task is free: the run is never resumed into a turn the user still has running there.
      if (!task.exists || task.archived || task.activeTurnId) return false;
      return persistence.agentRuns.listEventsByKind(row.agentRunId, ["user-turn"]).some((event) => Date.parse(event.createdAt) > Date.parse(since));
    },
    async findRun(row) {
      const run = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
      if (run) assertTarsRun(row, run);
      hasAssignment(row);
      return run?.id ?? null;
    },
    async startRun(row, assertAdmitted) {
      if (row.mergedBase) await verifyMergedCheckout(row);
      if (!hasAssignment(row)) throw new TarsDetailError("assignmentUnavailable", "The task's agent assignment is unavailable.");
      const identity = workIdentity(row);
      // Summaries are bounded context, never cross-task control grants or transcript copies. Only the work's own profile's portfolio.
      const portfolio = persistence.tars.snapshot().responsibilities.filter((item) => item.id !== row.id && item.state !== "cancelled" && tarsProfileIdOf(item) === tarsProfileIdOf(row))
        .slice(0, 12).map((item) => ({ title: item.title, state: item.state, priority: item.priority }));
      const detail = await args.agentRuns.startAgentRun({
        workspaceId: row.executionWorkspaceId!, leadTaskId: row.taskId!, origin: "agent",
        ...buildTarsExecutionResources(row),
        workflow: tarsWorkflow(row, new Date().toISOString(), ownsRun(row)),
        assignment: row.instruction,
        // The attachments travel as a reference; the run's first turn reads their content from the message.
        initialContext: tarsRunInitialContext(row, { representative: identity.name, responsibilities: portfolio }),
        maxTurns: row.maxTurns,
        consent: tarsExecutionConsent(row),
      }, () => {
        assertAdmitted();
        if (!hasAssignment(row)) throw new TarsDetailError("assignmentUnavailable", "The task's agent assignment is unavailable.");
        if (persistence.agentRuns.getLatestAgentRunForTask(row.taskId!))
          throw new TarsDetailError("executionExists", "This task already has an execution. Reconcile it before starting work.");
      }, { tarsResponsibilityId: row.id });
      return detail.agentRun.id;
    },
    async observe(row) {
      if (!row.taskId || !row.executionWorkspaceId || !row.agentRunId) throw new TarsDetailError("ownershipUnverified", "Execution identity is incomplete.");
      const latest = persistence.agentRuns.getLatestAgentRunForTask(row.taskId);
      if (!latest) throw new TarsDetailError("ownershipUnverified", "This task's execution ownership could not be verified.");
      if (latest.id !== row.agentRunId) throw new TarsOwnershipLostError("This task's execution ownership changed.");
      const snapshot = await tasks.getTaskSupervisionSnapshot({ workspaceId: row.executionWorkspaceId, taskId: row.taskId });
      if (!snapshot.exists || snapshot.archived || path.resolve(snapshot.repositoryPath ?? "") !== path.resolve(row.repositoryPath))
        throw new TarsOwnershipLostError("The owned task is unavailable or its repository identity changed.", "taskUnavailable");
      const detail = await args.agentRuns.get({ agentRunId: row.agentRunId });
      assertTarsRun(row, detail.agentRun);
      if (!hasAssignment(row)) throw new TarsDetailError("assignmentUnavailable", "This task's agent assignment is unavailable.");
      // A run the user started in the task is only observed while it goes on, and judged by its own criteria once it ended.
      const observed = isTarsFollowedRun(row) ? tarsUserRunObservation(detail, row, await readUserPullRequest(row, detail))
        : tarsObservation(detail, tarsExecutionScope(row).acceptanceCriteria, row.reverifyAfter, row);
      const runResult = tarsRunResult(detail, observed);
      const observation = runResult ? { ...observed, runResult } : observed;
      // The requests themselves, bounded, so the user can answer them through Tars.
      const own = withRefs(snapshot.pendingRequests ?? [], row.executionWorkspaceId, row.taskId);
      // The user's own turn runs in the task of Tars's run: the work is in progress in their hands, never a wait Tars judges or acts on.
      // What that turn asks is still the user's to answer, so its requests stay listed; nothing marks the work as asking Tars.
      if (!isTarsFollowedRun(row) && (observation.state === "running" || observation.state === "waiting") && userTurnActive(row.agentRunId, snapshot.activeTurnId))
        // i18n-ignore: persisted diagnostic; the interface translates the code
        return withTarsActiveStage(detail, { state: "running", detail: "You are working in this task. Tars continues when your turn ends.", detailCode: "userTurnInTask", detailParams: null,
          ...(own.length ? { pendingRequests: own } : {}) });
      const withRequests = (value: typeof observation, requests: readonly TarsPendingRequest[]) =>
        requests.length ? { ...value, pendingRequests: requests.slice(0, TARS_PENDING_REQUESTS_MAX),
          ...(requests.some(request => request.kind === "question") ? { stageAsksUser: true, stageWait: { kind: "question" as const, blockKind: "input" as const } } : {}) } : value;
      // Every observation of a run still going names its own current stage attempt, which stage commands are bound to.
      if (observation.state === "running" && (snapshot.pendingApprovalCount || snapshot.pendingUserInputCount))
        return withTarsActiveStage(detail, withRequests({ state: "waiting", detail: "The execution task is waiting for your input or approval.", detailCode: "waitingForUser",
          detailParams: null, runTurns: detail.agentRun.turnCount }, own));
      // A running lead may be waiting on a helper that waits on the user.
      if (observation.state === "running") {
        const helpers = await readHelpers(detail.agentRun);
        const helperRequests = (await Promise.all(helpers.filter((helper) => helper.pendingRequests > 0)
          .map((helper) => pendingIn(helper.detail.agentRun.workspaceId, helper.detail.agentRun.leadTaskId)))).flat();
        const helperWait = tarsHelperObservation(helpers);
        return withTarsActiveStage(detail, helperWait ? withRequests(helperWait, helperRequests) : observation);
      }
      return withTarsActiveStage(detail, withRequests(observation, own));
    },
    async respondTask(row, request, options) {
      const latest = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
      if (!latest) throw new TarsDetailError("ownershipUnverified", "This task's execution ownership could not be verified.");
      // The run is Tars's and the user has not taken it over in its task.
      const guard = (run: Parameters<typeof assertTarsControl>[1]) => {
        assertTarsControl(row, run);
        if (!hasAssignment(row)) throw new Error("The task's agent assignment is unavailable.");
      };
      guard(latest);
      const agentRunId = row.agentRunId!;
      if (request.operation === "message") {
        if (row.waitingTaskId && row.waitingTaskId !== row.taskId && row.stageAsksUser && row.stageWait?.kind !== "signOff" && !row.pendingRequests?.length) {
          await recoverTarsHelper(row, request.input!.text!, {
            readHelpers: async () => (await readHelpers(latest)).map(read => read.detail),
            readCurrent: id => persistence.agentRuns.getAggregate(id),
            guardRoot: () => guard(persistence.agentRuns.getLatestAgentRunForTask(row.taskId!) ?? latest),
            reply: args.agentRuns.reply,
          });
          return;
        }
        const task = await tasks.getTaskSupervisionSnapshot({ workspaceId: row.executionWorkspaceId!, taskId: row.taskId! });
        // A running turn, or older words still kept for this work: the words wait with the request and are
        // said once the turn ends, after the older ones (`deliverMessage`).
        if (task.activeTurnId || options?.queueBehind) { if (options?.canQueue) return "queued"; throw new TarsTaskBusyError(); }
        await args.agentRuns.replyAsUser({ agentRunId, prompt: request.input!.text! }, run => assertReplyTarget(row, run));
        return;
      }
      if (request.operation === "requestChanges") {
        const detail = await args.agentRuns.get({ agentRunId });
        const record = currentStageRecord(detail);
        if (!row.activeStage || row.activeStage !== `${record.stageId}#${record.attempt}`) throw new TarsStageChangedError();
        await withTarsRunCommand(options?.commandId, "requestChanges", () => args.agentRuns.requestChanges({ agentRunId, stageId: record.stageId, attempt: record.attempt, feedback: request.input!.text! }, guard));
        return;
      }
      // Only a request Tars observed in the work's own task or a helper task of its run, read again here.
      const entry = row.pendingRequests?.find((candidate) => candidate.ref === request.input!.requestRef);
      if (!entry) throw new TarsRequestUnavailableError();
      const team = entry.taskId === row.taskId && entry.workspaceId === row.executionWorkspaceId ? true
        : (await readHelpers(latest)).some((helper) => helper.detail.agentRun.leadTaskId === entry.taskId && helper.detail.agentRun.workspaceId === entry.workspaceId);
      if (!team) throw new TarsRequestUnavailableError("That request's task is no longer part of this work.");
      const current = await pendingIn(entry.workspaceId, entry.taskId);
      if (!current.some((candidate) => candidate.ref === entry.ref && candidate.kind === entry.kind)) throw new TarsRequestUnavailableError();
      guard(persistence.agentRuns.getLatestAgentRunForTask(row.taskId!) ?? latest);
      // Once, as the user's own answer on the card: never an "always allow" rule.
      // The task's own answer path checks the message again inside its queue: a reused provider id in another message is refused.
      const target = { workspaceId: entry.workspaceId, taskId: entry.taskId, requestId: entry.requestId, expectedMessageId: entry.messageId };
      try {
        if (request.operation === "answer") await tasks.respondUserInput({ ...target, answers: request.input!.answers! });
        else await tasks.respondApproval({ ...target, approved: request.operation === "approve" });
      } catch (error) {
        if (error instanceof Error && /^Pending (approval|user input) not found/.test(error.message)) throw new TarsRequestUnavailableError();
        throw error;
      }
    },
    controlRun: (row, operation, commandId) => {
      const latest = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
      if (latest) assertTarsRun(row, latest);
      return controlTarsRun(row, operation, {
        commandId, commandEvents: (id) => persistence.agentRuns.listEventsByKind(id, ["control-applied"]),
        agentRuns: args.agentRuns,
        hasAssignment: (row) => {
          const latest = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
          if (!latest) throw new TarsDetailError("ownershipUnverified", "This task's execution ownership could not be verified.");
          assertTarsRun(row, latest);
          return hasAssignment(row);
        },
        readTask: tasks.getTaskSupervisionSnapshot,
        readRun: (id) => persistence.agentRuns.getAggregate(id)?.agentRun ?? null,
        linkedTurns: (id) => persistence.agentRuns.listEventsByKind(id, ["turn-linked"])
          .flatMap((event) => typeof event.detail.turnId === "string" ? [event.detail.turnId] : []),
        userTurnIds: (id) => persistence.agentRuns.listEventsByKind(id, ["turn-linked", "user-turn"])
          .flatMap((event) => (event.kind === "user-turn" || event.detail.reason === "user-reply") &&
            typeof event.detail.turnId === "string" ? [event.detail.turnId] : []),
        abortTurn: (turnId) => { providerRuntime.abortTurn({ turnId }); },
      });
    },
    messages: persistence.tarsConversations,
    continuations: persistence.tars.events,
    /**
     * The same reply path as a message said at once, under the same ownership
     * checks, only once the task is free: no turn running, no approval or
     * question waiting, and the run's stage able to take a reply.
     */
    async deliverMessage(row, text, turnId, admission) {
      const latest = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
      if (!latest) throw new TarsDetailError("ownershipUnverified", "This task's execution ownership could not be verified.");
      const guard = (run: Parameters<typeof assertTarsControl>[1]) => {
        assertTarsControl(row, run);
        if (!hasAssignment(row)) throw new Error("The task's agent assignment is unavailable.");
      };
      guard(latest);
      if (latest.state === "completed" || latest.state === "cancelled" || latest.state === "stopped") throw new TarsRunEndedError();
      const task = await tasks.getTaskSupervisionSnapshot({ workspaceId: row.executionWorkspaceId!, taskId: row.taskId! });
      if (!task.exists || task.archived) throw new TarsOwnershipLostError("The owned task is unavailable.", "taskUnavailable");
      if (task.activeTurnId || task.pendingApprovalCount || task.pendingUserInputCount) return "busy";
      const aggregate = persistence.agentRuns.getAggregate(latest.id);
      // A paused run, or a stage that cannot take a reply now (waiting for sign-off), keeps it queued.
      if (!aggregate || latest.state !== "running" || !["running", "blocked", "stuck"].includes(currentStageRecord(aggregate).status)) return "busy";
      // Started as the turn the delivery saved, so the run's record of that turn says whether it reached the task.
      if (admission.refs) await validateScope({ ...row, workspaceId: row.executionWorkspaceId! });
      const fileContexts = admission.refs ? await readTarsSavedMarkdown(row, admission.refs) : undefined;
      await args.agentRuns.replyAsUser({ agentRunId: latest.id, prompt: text, turnId, fileContexts }, (run) => {
        admission.assertAdmitted();
        assertReplyTarget(row, run);
      });
      return admission.refs && !persistence.hasTaskUserTurn({ workspaceId: row.executionWorkspaceId!, taskId: row.taskId!, turnId })
        ? "busy" : "sent";
    },
    reconcileContinuation: async (row, continuation) => (await readContinuation(row, continuation, true)).existingRunId,
    async continueWork(row, continuation, assertAdmitted, savedMarkdown) {
      let startRequested = false;
      try {
        const { task, scope, workflow, existingRunId, executionPath } = await readContinuation(row, continuation);
        if (existingRunId) return existingRunId;
        if (!task) throw new TarsOwnershipLostError("The execution task is unavailable or changed.", "taskUnavailable");
        if (task.activeTurnId || task.pendingApprovalCount || task.pendingUserInputCount) return "busy";
        const previous = await args.agentRuns.get({ agentRunId: continuation.previousRunId });
        const previousReport = previous.report ? { outcome: previous.report.outcome,
          criteria: previous.report.acceptanceCriteria.slice(0, 20), links: previous.report.links.slice(0, 12),
          leftBehind: previous.report.leftBehind.slice(0, 12) } : null;
        if (!executionPath) throw new TarsRunRefusedError("The execution workspace could not be located.");
        await verifyContinuationCheckout(row, executionPath);
        const firstTurnFiles = savedMarkdown ? { turnId: tarsPinnedContinuationTurnId(continuation.requestId),
          files: await readTarsSavedMarkdown(row, savedMarkdown) } : undefined;
        assertAdmitted?.();
        startRequested = true;
        const detail = await args.agentRuns.startAgentRun({
          workspaceId: row.executionWorkspaceId!, leadTaskId: row.taskId!, origin: "agent",
          ...buildTarsExecutionResources(row), workflow,
          assignment: scope.instruction, maxTurns: row.maxTurns,
          initialContext: { firstTurnFiles, retrievedContextParts: [{ type: "retrieved_context", sourceId: "tars:continuation",
            title: "Previous execution and original delegation", // i18n-ignore: model-facing context
            content: JSON.stringify({ originalRequest: row.request, originalInstruction: row.instruction,
              previousRunId: continuation.previousRunId, previousInstruction: continuation.previousInstruction, previousReport,
              executionWorkspaceId: row.executionWorkspaceId, taskId: row.taskId,
              // i18n-ignore: model-facing instructions
              guidance: "Continue in this existing workspace and task. Inspect the conversation, code, artifacts and previous run reports. Preserve earlier results; report and verify this follow-up scope separately." }) }] },
          consent: tarsExecutionConsent(row),
        }, () => {
          assertAdmitted?.();
          const current = persistence.tars.get(row.id);
          if (!current || current.revision !== row.revision || !hasEndedTarsExecution(current) ||
              current.continuation?.requestId !== continuation.requestId || !hasAssignment(current))
            throw new TarsOwnershipLostError("Continuation authority changed before execution.");
          const currentRun = persistence.agentRuns.getLatestAgentRunForTask(row.taskId!);
          if (!currentRun || currentRun.id !== continuation.previousRunId || !continuable(current, currentRun))
            throw new TarsOwnershipLostError("Another execution owns this task.");
        });
        return detail.agentRun.id;
      } catch (error) {
        // No start was requested: a failed read cannot hide a committed continuation.
        if (!startRequested && !isTarsStorageBusy(error) && !(error instanceof TarsDetailError) &&
            !(error instanceof TarsOwnershipLostError) && !(error instanceof TarsRunEndedError) &&
            !(error instanceof TarsControlRejection) && !(error instanceof TarsRunHeldError))
          throw new TarsRunRefusedError(error instanceof Error ? error.message : "Continuation preparation failed before start.");
        throw error;
      }
    },
    hasUserTurn: (agentRunId, turnId, target) => {
      if (target) return persistence.hasTaskUserTurn({ ...target, turnId });
      const run = persistence.agentRuns.getAgentRun(agentRunId);
      // Stage replies can commit the prompt before the stage links the turn.
      return Boolean(run && persistence.hasTaskUserTurn({ workspaceId: run.workspaceId, taskId: run.leadTaskId, turnId }))
        || persistence.agentRuns.hasUserTurn(agentRunId, turnId);
    },
    // Older work's brief reads its admitting message back, without the message's attachments.
    readRequest: (messageId) => persistence.tarsConversations.workRequestOf(messageId),
    onError: (error) => console.error("[tars] reconciliation failed", error),
  });
}

const TarsUserPullRequestSchema = z.object({ number: z.number().int().min(1), url: z.string().min(1).max(2_000), state: z.string().max(40),
  baseRefName: z.string().max(300), headRefName: z.string().max(300), headRefOid: z.string().max(64), isCrossRepository: z.boolean(),
  headRepository: z.object({ name: z.string().max(300) }).nullable(), headRepositoryOwner: z.object({ login: z.string().max(300) }).nullable() });

/** Argument arrays only (`shell: false`) with prompts disabled; a timeout or failure reads as nothing found. */
const TARS_READ_COMMAND_TIMEOUT_MS = 30_000;
const readTarsCommand = (command: string, commandArgs: string[], cwd: string) => runCommandArgs({ command, commandArgs, cwd,
  timeoutMs: TARS_READ_COMMAND_TIMEOUT_MS, env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" } });

/** The registry can outlive a checkout or branch switch. Verify the actual target before starting a new run. */
async function verifyContinuationCheckout(row: TarsResponsibility, cwd: string) {
  const common = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
  const [source, checkout, current] = await Promise.all([
    readTarsCommand("git", common, row.repositoryPath),
    readTarsCommand("git", [...common, "--show-toplevel"], cwd),
    readTarsCommand("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], cwd),
  ]);
  const [commonDirectory, topLevel] = checkout.stdout.trimEnd().split(/\r?\n/);
  if (!source.ok || !checkout.ok || !commonDirectory || !topLevel || path.resolve(commonDirectory) !== path.resolve(source.stdout.trimEnd()) ||
      path.resolve(topLevel) !== realpathSync(cwd) || path.resolve(topLevel) === realpathSync(row.repositoryPath))
    throw new TarsRunRefusedError("The checkout no longer matches the work's execution workspace and repository.");
  const branch = current.stdout.trimEnd();
  const expected = tarsContinuationBranch(row, branch);
  if (!current.ok || branch !== expected)
    throw new TarsRunRefusedError(`The execution workspace must be on its work branch (${expected}) before continuing.`);
}

/** What GitHub says of one pull request, read in the work's execution workspace; null when it cannot be read. */
async function readTarsPullRequest(cwd: string, url: string): Promise<TarsUserPullRequest | null> {
  // The URL is a report link already checked to be an https pull request URL, so it is never read as an option.
  if (!url.startsWith("https://")) return null;
  const result = await readTarsCommand("gh", ["pr", "view", url,
    "--json=number,url,state,baseRefName,headRefName,headRefOid,isCrossRepository,headRepository,headRepositoryOwner"], cwd);
  if (!result.ok) return null;
  try { return TarsUserPullRequestSchema.parse(JSON.parse(result.stdout ?? "")); } catch { return null; }
}

/** The execution workspace's git facts a user's pull request is checked against. */
export interface TarsWorkBranchReader {
  /** The workspace's `origin` remote URL; null when it cannot be read. */
  origin(cwd: string): Promise<string | null>;
  /** Whether `commit` is the work branch's commit or a descendant of it. */
  contains(cwd: string, branch: string, commit: string): Promise<boolean>;
}

export const tarsWorkBranch: TarsWorkBranchReader = {
  async origin(cwd) {
    const result = await readTarsCommand("git", ["remote", "get-url", "origin"], cwd);
    return result.ok && result.stdout?.trim() ? result.stdout.trim() : null;
  },
  async contains(cwd, branch, commit) {
    if (!/^[0-9a-f]{40,64}$/.test(commit)) return false;
    // A full ref name, so a branch name is never read as an option.
    const head = await readTarsCommand("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], cwd);
    const sha = head.ok ? head.stdout?.trim() ?? "" : "";
    if (!/^[0-9a-f]{40,64}$/.test(sha)) return false;
    if (sha === commit) return true;
    return (await readTarsCommand("git", ["merge-base", "--is-ancestor", sha, commit], cwd)).ok;
  },
};

/** Long enough for commit hooks and a slow push; a command that hangs on a prompt still ends. */
const TARS_PUBLISH_COMMAND_TIMEOUT_MS = 5 * 60_000;

/** Argument arrays only (`shell: false`); prompts are disabled so a missing credential fails instead of waiting. */
const runTarsPublishCommand: TarsPublishRunner = async (command, args, cwd) => {
  const result = await runCommandArgs({ command, commandArgs: [...args], cwd, timeoutMs: command === "ssh" || args[0] === "ls-remote" ? TARS_READ_COMMAND_TIMEOUT_MS : TARS_PUBLISH_COMMAND_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" } });
  return { ok: result.ok, code: result.code ?? null, stdout: result.stdout ?? "", stderr: result.stderr ?? "", stdoutTruncated: result.stdoutTruncated };
};

/** The host's publish path over the saved responsibilities, the registered workspaces and the run's frozen report. */
export function createHostTarsPublisher(args: { agentRuns: Pick<AgentRunRuntime, "get"> }) {
  const persistence = ensureHostServicePersistenceReady();
  const ports: import("./tars-publish").TarsPublishPorts = {
    conversations: persistence.tarsConversations,
    responsibilities: persistence.tars,
    async resolveWorkspace(row) {
      const repositories = await tasks.listKnownRepositories();
      const repository = repositories.find((item) => path.resolve(item.repositoryPath) === path.resolve(row.repositoryPath));
      const execution = repository?.workspaces.find((workspace) => workspace.id === row.executionWorkspaceId);
      // An execution workspace is its own worktree; the repository's main checkout is never published from.
      if (!repository || !execution || path.resolve(execution.path) === path.resolve(repository.repositoryPath) || !existsSync(execution.path)) return null;
      const source = repository.workspaces.find((workspace) => workspace.id === row.workspaceId);
      return { path: execution.path, base: source?.branch || repository.defaultBranch || null, repositoryName: repository.repositoryName };
    },
    async readReport(row) {
      if (!row.agentRunId) return null;
      try { return projectTarsReport(row, await args.agentRuns.get({ agentRunId: row.agentRunId })); }
      catch { return null; }
    },
    run: runTarsPublishCommand,
    onError: (error) => console.error("[tars] publish bookkeeping failed", error),
  };
  const watcher = createTarsPrWatcher({ ...ports, responsibilities: persistence.tars, conversations: persistence.tarsConversations });
  // Merges the pull request this publisher opened, through the same runner; the watcher above records the observed merge.
  const merger = createTarsMerger({ responsibilities: persistence.tars, conversations: persistence.tarsConversations,
    resolveWorkspace: ports.resolveWorkspace, run: ports.run, onError: (error) => console.error("[tars] merge bookkeeping failed", error) });
  return { ...createTarsPublisher(ports), watcher, merger };
}
