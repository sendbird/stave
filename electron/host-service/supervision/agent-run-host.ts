import path from "node:path";
import { archiveReportArtifacts } from "./report-artifacts";
import { resolveReportFileArchiveRoot } from "./report-file-artifacts";
import { createInlineRenderStore } from "../../main/inline-render/inline-render-store";
import { resolveHostServiceUserDataPath } from "../persistence";
/**
 * Builds the agent run runtime from the host service's real dependencies, so
 * `electron/host-service.ts` only wires it.
 *
 * Used by: `electron/host-service.ts`.
 */
import { getRateLimitsSnapshot } from "../../providers/rate-limits/rate-limits-snapshot";
import { findUsageLimitStopInEvents } from "../../../src/lib/providers/usage-limit-stop";
import { findTransientTurnFailure } from "../../../src/lib/providers/provider-error-recovery";
import { AdaptiveRoutingIntentSchema } from "../../../src/lib/agent-runs/resources";
import { isPoolableAccount } from "../../../src/lib/agent-runs/account-pool";
import { createHostConstrainedRouter, createHostResourceFreezer } from "./agent-run-routing-host";
import { getProviderAccountRegistry } from "../../provider-accounts/registry";
import { currentProviderAccountId } from "../../provider-accounts/runtime-scope";
import { exclusiveGatewayModels } from "../../../src/lib/providers/api-connection-routing";
import { requestHostGatewayCredentials } from "../../provider-accounts/host-gateway-credentials";
import { hostAgents } from "./assign-host";
import { createAgentRunRouter } from "./agent-run-route-host";
import type { AgentConfig } from "../../../src/lib/agents/schema";
import { classifyUtilityRoute } from "../../providers/utility-inference";
import { readReviewBaseline, readWorkspaceRevision } from "./workspace-revision";
import { observeWorkspaceScript } from "./workspace-script-verification";
import { workspaceScriptDefinitionHash } from "./workspace-script-definition";
import type { AgentRunChangedEvent } from "../../../src/lib/agent-runs/api";
import { readStaveLocalMcpManifest } from "../../main/stave-local-mcp-manifest";
import { runCommandArgs } from "../../main/utils/command";
import { resolveAgentRunGrant } from "../../providers/agent-run-grants";
import { countActiveDelegatedTasks, listDelegatedTaskSummaries, listDelegatedStallSignals, listTaskCompletionSignals, readIndependentReview } from "../delegated-task-signals";
import { createPullRequestWatchReader } from "../pull-request-watch-reader";
import * as localMcpRuntime from "../local-mcp-runtime";
import { ensureHostServicePersistenceReady } from "../persistence";
import { fetchGitHubPrStatus, readScmPrBody, updateScmPrBody } from "../scm-runtime";
import { loadUserPermissionOptions, runSupervisedTurn } from "../supervised-turn";
import { createLocalMcpReachabilityProbe } from "./local-mcp-reachability";
import {
  classifyAgentRunTurnEnding,
  observeAgentRunTurnEnding,
  createAgentRunActionExecutor,
  type AgentRunScriptRun,
} from "./agent-run-actions";
import { getScriptEntry } from "../../../src/lib/workspace-scripts/config";
import { resolveScriptsForWorkspace, runScriptEntry } from "../../main/workspace-scripts";
import { createScmAgentRunPort } from "./agent-run-scm";
import { createAgentRunRuntime } from "./agent-run-runtime";
import { createHostTurnStallPorts } from "./turn-stall-host";
import { resolveTarsRunAttachments } from "../../../src/lib/tars/work-attachments";
import {
  collectStageFacts,
  readHeadSha,
  readAgentRunWorkspaceState,
} from "./stage-facts";

/** Enough recent messages to cover every turn of one stage attempt. */
const STAGE_FACT_MESSAGE_LIMIT = 80;

/** Runs an action from a workspace's scripts for an agent run's Run script stage. */
async function runAgentRunScript(args: { workspaceId: string; scriptId: string; signal?: AbortSignal; expectedDefinitionHash?: string }): Promise<AgentRunScriptRun> {
  const repositories = await localMcpRuntime.listKnownRepositories();
  for (const repository of repositories) {
    const workspace = repository.workspaces.find((candidate) => candidate.id === args.workspaceId);
    if (!workspace) continue;
    const config = await resolveScriptsForWorkspace({
      repositoryPath: repository.repositoryPath,
      workspacePath: workspace.path,
    });
    const scriptEntry = getScriptEntry(config, { scriptId: args.scriptId, kind: "action" });
    if (!scriptEntry) {
      return {
        ok: false,
        detail: `This workspace has no script action “${args.scriptId}”. Add it in Settings → Projects → Workspace Tools, or change the stage.`,
      };
    }
    const definitionHash = workspaceScriptDefinitionHash(scriptEntry, { repositoryPath: repository.repositoryPath, workspacePath: workspace.path, workspaceName: workspace.name, branch: workspace.branch ?? repository.defaultBranch ?? "" });
    if (args.expectedDefinitionHash && definitionHash !== args.expectedDefinitionHash)
      throw new Error(`Script ${args.scriptId} definition changed after this run started. Restore the admitted definition or start a new run.`);
    let executedCommands = "";
    let commandsTruncated = false;
    const { result, verification } = await observeWorkspaceScript({ cwd: workspace.path, run: () => runScriptEntry({
      workspaceId: args.workspaceId,
      scriptEntry,
      signal: args.signal,
      repositoryPath: repository.repositoryPath,
      workspacePath: workspace.path,
      workspaceName: workspace.name,
      branch: workspace.branch ?? repository.defaultBranch ?? "",
      onCommandStarted: (command) => {
        const next = `${executedCommands ? "\n" : ""}${command}`;
        commandsTruncated ||= executedCommands.length + next.length > 2_000;
        executedCommands = (executedCommands + next).slice(0, 2_000);
      },
    }) });
    if (!("exitCode" in result)) return { ok: false, detail: `“${args.scriptId}” did not run as an action.` };
    const output = "output" in result && typeof result.output === "string" ? result.output : "";
    return result.ok && typeof result.exitCode === "number" && Number.isInteger(result.exitCode)
      ? { ok: true, exitCode: result.exitCode, output, verification, definitionHash, executedCommands, commandsTruncated }
      : { ok: false, detail: "error" in result && result.error ? String(result.error) : typeof result.exitCode === "number" && Number.isInteger(result.exitCode) ? `“${args.scriptId}” exited with ${result.exitCode}.` : `“${args.scriptId}” did not report a process exit status.`, exitCode: result.exitCode, output, verification, definitionHash, executedCommands, commandsTruncated };
  }
  return { ok: false, detail: "The workspace could not be found." };
}

export async function resolveWorkspacePath(workspaceId: string) {
  const repositories = await localMcpRuntime.listKnownRepositories();
  for (const repository of repositories) {
    const workspace = repository.workspaces.find((candidate) => candidate.id === workspaceId);
    if (workspace) return workspace.path;
  }
  return null;
}

export function createHostAgentRunRuntime(args: {
  emitChanged: (event: AgentRunChangedEvent) => void;
  /** The agent a task runs as, or null. An agent run routes by it and ends without it. */
  taskAgent?: (taskId: string) => AgentConfig | null;
  isQueuedTurn?: (turnId: string) => boolean;
  delegatedAssignment?: import("./agent-run-runtime").AgentRunRuntimeDependencies["delegatedAssignment"];
}) {
  const persistence = ensureHostServicePersistenceReady();
  const readTurnEnding = (turnId: string) => classifyAgentRunTurnEnding(persistence.getStreamEvents({ turnId }));
  const constrained = createHostConstrainedRouter({ runs: persistence.agentRuns, assignment: (taskId) => persistence.agentAssignments.getByTaskId(taskId),
    settings: () => persistence.delegationPolicies.loadRouteSettings(), profiles: () => getProviderAccountRegistry().list(),
    history: ({ workspaceId, taskId }) => persistence.loadTaskMessagesPage({ workspaceId, taskId, limit: 12 })?.messages ?? [],
    cwd: resolveWorkspacePath, classify: (request, signal) => classifyUtilityRoute(request, undefined, undefined, signal) });
  const routeAgentRun = createAgentRunRouter({
    readTask: localMcpRuntime.getTaskSupervisionSnapshot,
    readDraft: ({ workspaceId, taskId }) =>
      persistence.loadWorkspaceShell({ workspaceId })?.promptDraftByTask?.[taskId]?.runtimeOverrides,
    readMessages: (messageArgs) => persistence.loadTaskMessagesPage(messageArgs)?.messages ?? [],
    readSettings: () => persistence.delegationPolicies.loadRouteSettings(),
    resolveWorkspacePath,
    classify: (request, signal) => classifyUtilityRoute(request, undefined, undefined, signal),
    exclusiveModels: () => exclusiveGatewayModels(getProviderAccountRegistry().list(), {
      claudeAccountProfileId: currentProviderAccountId("claude-code"), codexAccountProfileId: currentProviderAccountId("codex"),
    }),
  });
  const reachability = createLocalMcpReachabilityProbe({
    readManifest: readStaveLocalMcpManifest,
  });
  const performAction = createAgentRunActionExecutor({
    store: persistence.agentRuns,
    scm: createScmAgentRunPort(),
    resolveWorkspacePath,
    runScript: runAgentRunScript,
    readTurnEnding,
  });
  return createAgentRunRuntime({
    dailyUsageLimit: (providerId) => persistence.dailyUsage.refusal(providerId),
    hasPendingControl: (taskId) => persistence.tarsConversations.hasPendingControlForTask(taskId),
    archiveReportArtifacts: async (request) => archiveReportArtifacts({ ...request, workspacePath: await resolveWorkspacePath(request.workspaceId), store: createInlineRenderStore({ rootDir: () => path.join(resolveHostServiceUserDataPath(), "inline-renders") }), fileArchiveRoot: resolveReportFileArchiveRoot() }),
    taskAgent: args.taskAgent,
    listWorkspaceActionScripts: async (workspaceId) => {
      for (const repository of await localMcpRuntime.listKnownRepositories()) {
        const workspace = repository.workspaces.find((entry) => entry.id === workspaceId);
        if (workspace) return (await resolveScriptsForWorkspace({ repositoryPath: repository.repositoryPath, workspacePath: workspace.path }))?.actions.map((entry) => ({ scriptId: entry.id,
          definitionHash: workspaceScriptDefinitionHash(entry, { repositoryPath: repository.repositoryPath, workspacePath: workspace.path, workspaceName: workspace.name, branch: workspace.branch ?? repository.defaultBranch ?? "" }) })) ?? [];
      }
      return [];
    },
    runWorkspaceScript: async (request) => {
      const result = await runAgentRunScript(request);
      if (typeof result.exitCode !== "number" || !Number.isInteger(result.exitCode) || !result.verification || !result.definitionHash)
        throw new Error(result.ok ? "The script did not report a process exit status." : result.detail);
      return { exitCode: result.exitCode, output: result.output ?? "", verification: result.verification, definitionHash: result.definitionHash, executedCommands: result.executedCommands ?? "", commandsTruncated: result.commandsTruncated ?? false };
    },
    store: persistence.agentRuns,
    prepareGatewayCredentials: async ({ accounts, signal }) => (await requestHostGatewayCredentials(accounts, undefined, signal))?.credentials,
    routeConstrainedTurn: constrained,
    freezeResources: createHostResourceFreezer({ assignments: persistence.agentAssignments, tars: persistence.tars,
      taskAgent: (taskId) => args.taskAgent?.(taskId) ?? null,
      draft: (workspaceId, taskId) => persistence.loadWorkspaceShell({ workspaceId })?.promptDraftByTask?.[taskId]?.runtimeOverrides,
      settings: () => persistence.delegationPolicies.loadRouteSettings(), profiles: () => getProviderAccountRegistry().list() }),
    stopResourceTask: localMcpRuntime.stopManagedTaskTurn,
    resourceExecutionLive: (childRunId, executionId) => {
      const root = persistence.agentRuns.listActiveAgentRuns().find((run) => persistence.agentRuns.readResources(run.id)?.reservations.some((row) => row.childRunId === childRunId));
      if (!root) return true;
      const match = persistence.listRunAggregatesByOrigin({ originKind: "task", originId: root.leadTaskId, limit: 200 }).find(({ step }) => step.executionId === executionId);
      if (!match) return true;
      const claim = persistence.listRunReceipts({ runId: match.run.id }).find((row) => row.type === "accepted" && row.detail?.attempt === match.step.attempt);
      if (claim?.detail?.agentRunId !== childRunId) return true;
      return match.step.status === "running" || match.step.status === "waiting";
    },
    delegatedAssignment: args.delegatedAssignment,
    delegatedExecutionCurrent: (agentRunId, taskId, authority) =>
      persistence.listRunAggregatesByOwnedTask({ taskId, limit: 50 }).some(({ run, step }) => {
        if (run.origin.id !== authority.parentTaskId || step.executionId !== authority.executionId ||
            (step.status !== "running" && step.status !== "waiting") || step.target?.taskId !== taskId) return false;
        const claim = persistence.listRunReceipts({ runId: run.id }).find((receipt) => receipt.type === "accepted" && receipt.detail?.attempt === step.attempt);
        return claim?.detail?.agentRunId === agentRunId;
      }),
    agentNames: () => Object.fromEntries(hostAgents().map((agent) => [agent.id, agent.name])),
    getTaskSupervisionSnapshot: localMcpRuntime.getTaskSupervisionSnapshot,
    // A run's own turn that goes silent is nudged, then stopped and started again.
    ...createHostTurnStallPorts(),
    listRecentTurns: (turnArgs) => persistence.listTurns(turnArgs),
    hasTaskUserTurn: (args) => persistence.hasTaskUserTurn(args),
    runSupervisedTurn,
    // The only source today: a Tars work's message, whose attachments stay in the conversation store.
    resolveAttachmentSource: ({ source, agentRun }) => resolveTarsRunAttachments(source, agentRun, {
      responsibility: (id) => persistence.tars.get(id),
      attachments: (messageId) => persistence.tarsConversations.attachmentsOf(messageId),
    }),
    userPermissionOptions: loadUserPermissionOptions,
    completeInterruptedTurn: (turnId) => persistence.completeInterruptedTurn({ id: turnId }),
    ...(args.isQueuedTurn ? { isQueuedTurn: args.isQueuedTurn } : {}),
    countActiveDelegatedTasks: (taskId) => countActiveDelegatedTasks({ parentTaskId: taskId }),
    isReportingAvailable: async (options) => {
      if (options?.fresh) reachability.invalidate();
      return reachability.isReachable();
    },
    resolveAgentRunGrant,
    resolveWorkspacePath,
    readHeadSha: (cwd) => readHeadSha({ cwd, run: runCommandArgs }),
    readWorkspaceRevision,
    readReviewBaseline,
    collectStageFacts: async (factArgs) =>
      collectStageFacts({
        cwd: factArgs.cwd,
        startHeadSha: factArgs.startHeadSha,
        reviewBaseline: factArgs.reviewBaseline,
        checkMergedCommit: factArgs.checkMergedCommit,
        turnIds: factArgs.turnIds,
        currentTurnId: factArgs.currentTurnId,
        messages:
          persistence.loadTaskMessagesPage({
            workspaceId: factArgs.workspaceId,
            taskId: factArgs.taskId,
            limit: STAGE_FACT_MESSAGE_LIMIT,
          })?.messages ?? [],
        run: runCommandArgs,
      }),
    readWorkspaceState: (cwd) =>
      readAgentRunWorkspaceState({
        cwd,
        run: runCommandArgs,
        readOpenPullRequest: async (workspacePath) => {
          const status = await fetchGitHubPrStatus({ cwd: workspacePath });
          const pr = status.ok ? status.pr : null;
          return pr && pr.state === "OPEN"
            ? { url: pr.url, number: pr.number, isDraft: pr.isDraft }
            : null;
        },
      }),
    performAction,
    updatePullRequestBody: async ({ cwd, merge }) => {
      const current = await readScmPrBody({ cwd });
      if (!current.ok) return { ok: false, detail: current.stderr };
      if (current.state && current.state !== "OPEN") {
        return { ok: false, detail: "The pull request is no longer open." };
      }
      const updated = await updateScmPrBody({ cwd, body: merge(current.body) });
      return updated.ok ? { ok: true, url: current.url } : { ok: false, detail: updated.stderr };
    },
    notifyAgentRunProblem: ({ agentRun, detail, dedupeKey }) =>
      localMcpRuntime.notifySupervisorProblem({
        workspaceId: agentRun.workspaceId,
        taskId: agentRun.leadTaskId,
        body: detail,
        payload: { source: "agent-run", agentRunId: agentRun.id },
        dedupeKey,
      }),
    readTurnUsage: ({ workspaceId, taskId, turnId }) => {
      const [turn] = persistence.listTurns({ workspaceId, taskId, turnId });
      return turn ? { completed: Boolean(turn.completedAt), usage: turn.usage ?? null } : null;
    },
    routeAgentTurn: (turnArgs) =>
      routeAgentRun({ ...turnArgs, ...(turnArgs.agentRun.turnCount === 0 ? { draftOverride: AdaptiveRoutingIntentSchema.safeParse(
        persistence.agentRuns.listEventsByKind(turnArgs.agentRun.id, ["agent-run-started"])[0]?.detail.routingIntent).data } : {}), agent: args.taskAgent?.(turnArgs.agentRun.leadTaskId) ?? null }),
    ...(args.taskAgent ? { taskRunsAsAgent: (taskId: string) => args.taskAgent!(taskId) !== null } : {}),
    readTurnEnding,
    emitChanged: args.emitChanged,
    readUsageLimitStop: (turnId) => findUsageLimitStopInEvents(
      persistence.getStreamEvents({ turnId }).flatMap((entry) => entry.event ? [entry.event] : [])),
    readTransientFailure: (turnId) => findTransientTurnFailure(
      persistence.getStreamEvents({ turnId }).flatMap((entry) => entry.event ? [entry.event] : [])),
    readAccountUsage: async ({ fingerprint, accounts, workspaceId }) => getRateLimitsSnapshot({
      cwd: (await resolveWorkspacePath(workspaceId)) ?? undefined, runtimeOptions: accounts,
      providers: [fingerprint.providerId], force: true, reason: "dispatch-guard",
    }),
    readObservedTurnEnding: (turnId) => observeAgentRunTurnEnding(persistence.getStreamEvents({ turnId })),
    // A run's event wait reads what wake-ups read: the same pull request watch
    // reader on the task's workspace checkout, and the same completion feed.
    readPullRequestWatch: createPullRequestWatchReader({ resolveWorkspacePath }),
    listCompletedDelegatedRuns: ({ taskId }) => listTaskCompletionSignals({ taskId }),
    readIndependentReview,
    listStalledDelegatedRuns: ({ taskId }) => listDelegatedStallSignals({ taskId }),
    delegatedTargetAgent: ({ taskId, target }) => listDelegatedTaskSummaries({ parentTaskId: taskId })
      .find((summary) => summary.delegatedTaskId === target || summary.delegationKey === target)?.agentConfigId ?? null,
    // Subscription sign-ins only: an API connection is never an account-pool candidate.
    listSubscriptionAccounts: (providerId) => getProviderAccountRegistry().list()
      .filter((profile) => profile.providerId === providerId && isPoolableAccount(profile))
      .map((profile) => ({ id: profile.id, label: profile.label })),
  });
}
