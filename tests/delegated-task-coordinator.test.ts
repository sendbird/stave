import { withUserLanguage } from "../src/lib/supervision/reply-language";
import { WorktreeCreationError } from "../src/lib/git-worktree-creation";
import { DETACHED_FOLLOW_UP_WINDOW_MS, MCP_DELEGATION_FOLLOW_UP_WINDOW_MS, isDelegatedTaskWorking, isQueuedDelegatedTask, resolveDelegatedTaskControls } from "../src/lib/runs/delegated-task";
import { taskCompletionSignalOf } from "../src/lib/supervision/task-completion-signal";
import { describe, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { RunLedgerStore } from "../electron/persistence/run-ledger-store";
import { DelegatedAnswerStore } from "../electron/persistence/delegated-answer-store";
import { recordDelegatedTaskAnswersDelivered } from "../src/lib/runs/delegated-task-answers";
import { createTurnAdmission } from "../electron/host-service/turn-admission";
import { createConstrainedHostRouter } from "../electron/host-service/supervision/constrained-route-host";
import { freezeAdaptivePolicy } from "../electron/host-service/supervision/adaptive-policy";
import {
  createDelegatedTaskCoordinator,
  deriveDelegationKey,
  type CreatedDelegatedTaskWorkspace,
  type DelegatedTaskHostPort,
  type DelegatedTaskLedgerPort,
} from "../electron/main/runs/delegated-task-coordinator";
import { buildDelegatedTaskRuntimeOptions } from "../src/lib/runs/delegated-task-runtime";
import { resolveManagedTaskRuntimeOptions } from "../src/lib/providers/managed-task-runtime";
import { DELEGATED_TASK_LIST_LIMIT, DelegateTaskToolInputSchema, resolveDelegatedTaskWaitSeconds, type DelegateTaskArgs, type DelegatedTaskEffort } from "../src/lib/runs/delegated-task";
import {
  resolveDelegationPermissionPolicy,
  type DelegationPermissionPolicy,
} from "../src/lib/runs/delegation-policy";

const REPOSITORY_PATH = "/tmp/stave";
const PARENT_WORKSPACE = "workspace-parent";
const PARENT_TASK = "parent-task-1";

type TaskStatus = {
  ok: true;
  activeTurnId: string | null;
  latestTurnId: string | null;
  latestTurnCompletedAt: string | null;
  latestTurnError: string | null;
  latestTurnOutcome?:
    | import("../electron/persistence/turn-terminal-receipt").TurnTerminalOutcome
    | null;
};

const IDLE_STATUS: TaskStatus = {
  ok: true,
  activeTurnId: null,
  latestTurnId: null,
  latestTurnCompletedAt: null,
  latestTurnError: null,
};

function createLedgerPort(store: RunLedgerStore, delegatedAnswers?: DelegatedAnswerStore): DelegatedTaskLedgerPort {
  return {
    getRunAggregate: (args) => store.getAggregate(args),
    claimRunStep: (args) => store.claimStep(args),
    queueRunStep: (args) => store.queueStep(args),
    markRunStepWaiting: (args) => store.markStepWaiting(args),
    completeRunStep: (args) => store.completeStep(args),
    failRunStep: (args) => store.failStep(args),
    cancelRunStep: (args) => store.cancelStep(args),
    interruptRunStep: (args) => store.interruptStep(args),
    setRunStepTarget: (args) => store.setStepTarget(args),
    listRunReceipts: (args) => store.listReceipts(args),
    ...(delegatedAnswers ? { delegatedAnswers } : {}),
    listRunAggregatesByOrigin: (args) => store.listAggregatesByOrigin(args),
    listActiveRunAggregatesByStepKind: (args) =>
      store.listActiveAggregatesByStepKind(args),
    listRunAggregatesByOwnedTask: (args) => store.listAggregatesByOwnedTask(args),
  };
}

function createHost(
  options: {
    runTask?: (args: {
      workspaceId: string;
      taskId: string;
      onStarted?: (turnId: string) => void;
    }) => Promise<{ turnId: string }>;
    knownWorkspaces?: Record<string, string>;
  } = {},
) {
  const runTaskCalls: Array<Record<string, unknown>> = [];
  const stopTaskCalls: Array<Record<string, unknown>> = [];
  const releaseTaskParentCalls: Array<Record<string, unknown>> = [];
  const createWorkspaceCalls: Array<Record<string, unknown>> = [];
  const statusByTaskId = new Map<string, TaskStatus>([
    [PARENT_TASK, IDLE_STATUS],
  ]);
  const statusByTurnId = new Map<string, TaskStatus>();
  let hostUnavailable = false;
  const knownWorkspaces = new Map(
    Object.entries(
      options.knownWorkspaces ?? {
        [PARENT_WORKSPACE]: `${REPOSITORY_PATH}/.stave/workspaces/parent`,
      },
    ),
  );

  const host: DelegatedTaskHostPort = {
    async resolveWorkspace({ workspaceId }) {
      const workspacePath = knownWorkspaces.get(workspaceId);
      return workspacePath
        ? { workspaceId, workspacePath, repositoryPath: REPOSITORY_PATH }
        : null;
    },
    async createWorkspace({ name }) {
      createWorkspaceCalls.push({ name });
      const workspaceId = `workspace-${name}`;
      const workspacePath = `${REPOSITORY_PATH}/.stave/workspaces/${name}`;
      knownWorkspaces.set(workspaceId, workspacePath);
      return { workspaceId, workspacePath, repositoryPath: REPOSITORY_PATH, branch: name };
    },
    async getTaskStatus({ taskId, turnId }) {
      if (hostUnavailable) {
        return { ok: false, reason: "unavailable" };
      }
      return (
        (turnId ? statusByTurnId.get(turnId) : null) ??
        statusByTaskId.get(taskId) ?? { ok: false, reason: "missing" }
      );
    },
    async runTask(args) {
      runTaskCalls.push({ ...args });
      statusByTaskId.set(args.taskId, IDLE_STATUS);
      return options.runTask
        ? options.runTask(args)
        : { turnId: `turn-${runTaskCalls.length}` };
    },
    async stopTask(args) {
      stopTaskCalls.push({ ...args });
      return { stopped: true };
    },
    async releaseTaskParent(args) {
      releaseTaskParentCalls.push({ ...args });
      return { released: true };
    },
  };

  return {
    host,
    runTaskCalls,
    stopTaskCalls,
    releaseTaskParentCalls,
    createWorkspaceCalls,
    statusByTaskId,
    statusByTurnId,
    setHostUnavailable: (value: boolean) => {
      hostUnavailable = value;
    },
  };
}

function createHarness(
  options: Parameters<typeof createHost>[0] & { concurrencyLimit?: number; readOnly?: boolean;
    /** Resolve with the real policy, pinning it per delegated task like the host store does. */
    realPolicy?: boolean;
    archiveUnclaimedWorkspace?: Parameters<typeof createDelegatedTaskCoordinator>[0]["archiveUnclaimedWorkspace"];
    parentDefaults?: { providerId: "claude-code" | "codex"; effort?: DelegatedTaskEffort } | null;
    readHead?: (workspacePath: string) => Promise<string | null>;
    readWorkspaceRevision?: (workspacePath: string) => Promise<import("../src/lib/agent-runs/verification-contract").WorkspaceRevision>;
    readResourceRoot?: (parentTaskId: string) => string | null;
    readHelperHold?: Parameters<typeof createDelegatedTaskCoordinator>[0]["readHelperHold"];
    readAgentModel?: Parameters<typeof createDelegatedTaskCoordinator>[0]["readAgentModel"];
    applyAgent?: Parameters<typeof createDelegatedTaskCoordinator>[0]["applyAgent"];
    resolveDelegationStrengths?: Parameters<typeof createDelegatedTaskCoordinator>[0]["resolveDelegationStrengths"];
    isProviderAvailable?: Parameters<typeof createDelegatedTaskCoordinator>[0]["isProviderAvailable"];
    readProviderUsage?: Parameters<typeof createDelegatedTaskCoordinator>[0]["readProviderUsage"];
    resolveMcpDelegationAccount?: Parameters<typeof createDelegatedTaskCoordinator>[0]["resolveMcpDelegationAccount"];
    buildMcpDelegationBrief?: Parameters<typeof createDelegatedTaskCoordinator>[0]["buildMcpDelegationBrief"];
    dailyUsageLimit?: Parameters<typeof createDelegatedTaskCoordinator>[0]["dailyUsageLimit"];
    canStopTask?: Parameters<typeof createDelegatedTaskCoordinator>[0]["canStopTask"];
    resolveTurnRoute?: Parameters<typeof createDelegatedTaskCoordinator>[0]["resolveTurnRoute"];
    cancelTurnRoute?: Parameters<typeof createDelegatedTaskCoordinator>[0]["cancelTurnRoute"];
    now?: () => string;
    queuePollMs?: number;
    admissionWait?: Parameters<typeof createDelegatedTaskCoordinator>[0]["admissionWait"];
  } = {},
) {
  const db = new Database(":memory:");
  const store = new RunLedgerStore(db);
  // Opened before any answer these tests record, as by a version that tracks them.
  const delegatedAnswers = new DelegatedAnswerStore(db, { now: () => "2000-01-01T00:00:00.000Z" });
  const hostHarness = createHost(options);
  const recordedPolicies = new Map<string, DelegationPermissionPolicy>();
  const policyCalls: Array<Record<string, unknown>> = [];
  let clock = 0;
  const createCoordinator = () =>
    createDelegatedTaskCoordinator({
      getLedger: () => createLedgerPort(store, delegatedAnswers),
      host: hostHarness.host,
      archiveUnclaimedWorkspace: options.archiveUnclaimedWorkspace,
      concurrencyLimit: options.concurrencyLimit ?? 3,
      readHead: options.readHead,
      readWorkspaceRevision: options.readWorkspaceRevision,
      readResourceRoot: options.readResourceRoot,
      readHelperHold: options.readHelperHold,
      resolveTurnRoute: options.resolveTurnRoute, cancelTurnRoute: options.cancelTurnRoute,
      ...(options.readAgentModel ? { readAgentModel: options.readAgentModel } : {}),
      ...(options.applyAgent ? { applyAgent: options.applyAgent } : {}),
      ...(options.resolveDelegationStrengths ? { resolveDelegationStrengths: options.resolveDelegationStrengths } : {}),
      ...(options.isProviderAvailable ? { isProviderAvailable: options.isProviderAvailable } : {}),
      ...(options.readProviderUsage ? { readProviderUsage: options.readProviderUsage } : {}),
      ...(options.resolveMcpDelegationAccount ? { resolveMcpDelegationAccount: options.resolveMcpDelegationAccount } : {}),
      buildMcpDelegationBrief: options.buildMcpDelegationBrief,
      dailyUsageLimit: options.dailyUsageLimit,
      canStopTask: options.canStopTask,
      admissionWait: options.admissionWait,
      queuePollMs: options.queuePollMs,
      resolvePermissionPolicy: options.realPolicy
        ? async (args) => {
            policyCalls.push({ ...args });
            const policy = resolveDelegationPermissionPolicy({
              providerId: args.providerId,
              permissionProfile: args.permissionProfile,
              access: args.access,
              requestedProfile: args.requestedProfile,
              recorded: recordedPolicies.get(args.delegatedTaskId) ?? null,
            });
            recordedPolicies.set(args.delegatedTaskId, policy);
            return policy;
          }
        : options.readOnly ? async () => ({ providerId: "codex", source: "provider-settings", requestedProfile: "inherit", options: { codexFileAccess: "read-only" } }) : undefined,
      ...(options.parentDefaults !== undefined
        ? { resolveParentDefaults: async () => options.parentDefaults ?? null }
        : {}),
      now: options.now ?? (() => new Date(Date.UTC(2026, 7, 10, 0, 0, clock++)).toISOString()),
      createExecutionId: () => `execution-${clock}`,
    });
  return {
    store,
    delegatedAnswers,
    policyCalls,
    coordinator: createCoordinator(),
    // A restart is a fresh coordinator over the same durable ledger: nothing of
    // the previous process's in-flight state survives.
    restart: createCoordinator,
    ...hostHarness,
  };
}

function delegateArgs(
  overrides: Partial<DelegateTaskArgs> = {},
): DelegateTaskArgs {
  return {
    repositoryPath: REPOSITORY_PATH,
    parentWorkspaceId: PARENT_WORKSPACE,
    parentTaskId: PARENT_TASK,
    delegationKey: "review-docs",
    prompt: "Review the docs.",
    providerId: "codex",
    permissionProfile: "guided",
    lifecycle: "one-turn",
    workspace: { mode: "same-workspace" },
    retry: false,
    ...overrides,
  };
}

describe("MCP work handed to another Claude account", () => {
  const PERSONAL = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const WORK = "2a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE, accounts: { claudeAccountProfileId: PERSONAL, codexAccountProfileId: "system-default" } };
  type Usage = Awaited<ReturnType<NonNullable<Parameters<typeof createDelegatedTaskCoordinator>[0]["readProviderUsage"]>>>;
  const resolveCalls: Array<Record<string, unknown>> = [];
  const harnessFor = (claudeStatus: NonNullable<Usage>["claude-code"]["status"], usageCalls: unknown[] = []) => createHarness({
    parentDefaults: { providerId: "claude-code", effort: "high" },
    runTask: () => new Promise(() => {}),
    readProviderUsage: async (accounts) => { usageCalls.push(accounts); return { "claude-code": { status: claudeStatus }, codex: { status: "headroom" } }; },
    resolveMcpDelegationAccount: (args) => {
      resolveCalls.push(args);
      return args.account === "system-default"
        ? { ok: true, accountProfileId: "system-default", label: "System default", model: "claude-sonnet-5-5" }
        : { ok: false, message: "`account` must be one of: \"system-default\" (System default)." };
    },
  });

  test("the step runs on the named account, in this workspace, on the delegation model", async () => {
    const usageCalls: unknown[] = [];
    const harness = harnessFor("low", usageCalls);
    const response = await harness.coordinator.delegateFromTool({ prompt: "Upload report.html with the gateway.", account: "system-default", wait: false }, { ...caller, providerId: "codex" });
    expect(response.accepted).toBe(true);
    expect(resolveCalls.at(-1)).toEqual({ callerProviderId: "codex", callerAccountProfileId: PERSONAL, account: "system-default" });
    await Bun.sleep(0);
    expect(harness.runTaskCalls).toHaveLength(1);
    expect(harness.runTaskCalls[0]).toMatchObject({
      workspaceId: PARENT_WORKSPACE,
      providerId: "claude-code",
      model: "claude-sonnet-5-5",
      effort: "medium",
      accounts: { claudeAccountProfileId: "system-default", codexAccountProfileId: "system-default" },
    });
    // Usage is read for the account that will do the work, not the caller's.
    expect(usageCalls[0]).toEqual({ claudeAccountProfileId: "system-default", codexAccountProfileId: "system-default" });
    expect(harness.createWorkspaceCalls).toHaveLength(0);
  });

  for (const providerId of ["claude-code", "codex"] as const) {
    test(`${providerId} routes account MCP work to the target model and returns its answer`, async () => {
      const parent = freezeAdaptivePolicy({ providerId, model: providerId === "codex" ? "gpt-6-luna" : "claude-haiku-4-5", agent: null, settings: null, accounts: caller.accounts });
      const router = createConstrainedHostRouter({
        assignment: () => null, settings: () => null, profiles: () => [],
        parentPolicy: () => ({ ...parent, allowedModels: [parent.allowedModels[0]!] }),
        history: () => [], cwd: async () => null, classify: async () => ({ ok: false }),
      });
      const harness = createHarness({ resolveMcpDelegationAccount: accountResolver, resolveTurnRoute: router,
        runTask: async () => ({ turnId: "mcp-turn", responseText: "status: ok\nresults: report-123" }) });
      const response = await harness.coordinator.delegateFromTool({ account: "system-default", server: "Reports",
        model: "claude-opus-5-5", prompt: "Read the report ID." }, { ...caller, providerId });
      expect(response.child).toMatchObject({ providerId: "claude-code", accountLabel: "System default", result: "status: ok\nresults: report-123" });
      expect(harness.runTaskCalls).toEqual([expect.objectContaining({ providerId: "claude-code", model: "claude-opus-5-5",
        delegatedMcpServer: "Reports",
        accounts: { claudeAccountProfileId: "system-default", codexAccountProfileId: "system-default" } })]);
    });
  }

  test("a legacy receipt uses the parent's provider and current account to reauthorize", async () => {
    const checked: unknown[] = [];
    const harness = createHarness({ parentDefaults: { providerId: "claude-code" },
      resolveMcpDelegationAccount: (input) => { checked.push(input); return accountResolver(input); },
      runTask: async () => ({ turnId: "done" }),
    });
    const { child } = await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", lifecycle: "detached" }), {
      mcpTarget: { targetAccountProfileId: "system-default", targetAccountLabel: "System default" },
    });
    await harness.coordinator.waitForInFlight();
    const result = await harness.restart().followUp({
      parentTaskId: PARENT_TASK, delegationKey: child!.delegationKey, prompt: "Read again.",
      expected: { delegatedTaskId: child!.delegatedTaskId, delegatedWorkspaceId: child!.delegatedWorkspaceId, attempt: child!.attempt },
    }, { accounts: caller.accounts });
    expect(result.accepted).toBe(true);
    expect(checked).toEqual([{ callerProviderId: "claude-code", callerAccountProfileId: PERSONAL, account: "system-default" }]);
  });

  test("an ordinary helper on a pooled account keeps the parent's frozen model list", async () => {
    const parent = freezeAdaptivePolicy({ providerId: "claude-code", model: "claude-sonnet-5-5", agent: null, settings: null, accounts: caller.accounts });
    const router = createConstrainedHostRouter({
      assignment: () => null, settings: () => null, profiles: () => [],
      parentPolicy: () => ({ ...parent, allowedModels: ["claude-sonnet-5-5"] }),
      history: () => [], cwd: async () => null, classify: async () => ({ ok: false }),
    });
    const harness = createHarness({ resolveTurnRoute: router });
    const response = await harness.coordinator.delegateFromTool({ provider: "claude-code", model: "claude-opus-5-5",
      prompt: "Read the report ID.", wait: true }, { ...caller, providerId: "claude-code", accounts: { claudeAccountProfileId: WORK } });
    expect(response.child).toMatchObject({ phase: "failed", reason: "The model is outside the frozen routing catalog." });
    expect(harness.runTaskCalls).toHaveLength(0);
  });

  for (const providerId of ["claude-code", "codex"] as const) {
    test(`${providerId} refuses to resume a saved MCP delegation after opting out`, async () => {
      let enabled = true;
      const harness = createHarness({
        resolveMcpDelegationAccount: ({ account, callerProviderId, callerAccountProfileId }) =>
          enabled && callerProviderId === providerId && (providerId === "codex" || callerAccountProfileId === PERSONAL)
            ? accountResolver({ account }) : { ok: false, message: "MCP delegation is off." },
        runTask: async ({ prompt }) => {
          if (prompt === "First MCP step.") throw new Error("Turn failed");
          return { turnId: "done" };
        },
      });
      const request = { account: "system-default", lifecycle: "detached", wait: true };
      const { child: failed } = await harness.coordinator.delegateFromTool({ ...request, prompt: "First MCP step." }, { ...caller, providerId });
      const { child: waiting } = await harness.coordinator.delegateFromTool({ ...request, prompt: "Second MCP step." }, { ...caller, providerId });
      const action = (child: NonNullable<typeof failed>) => ({
        parentTaskId: PARENT_TASK, delegationKey: child.delegationKey, prompt: "Try again.",
        expected: { delegatedTaskId: child.delegatedTaskId, delegatedWorkspaceId: child.delegatedWorkspaceId, attempt: child.attempt },
      });
      expect(failed?.phase).toBe("failed");
      expect(waiting?.phase).toBe("waiting");
      enabled = false;
      const restarted = harness.restart();
      expect(await restarted.retry({ ...action(failed!), parentWorkspaceId: PARENT_WORKSPACE, repositoryPath: REPOSITORY_PATH }, { accounts: { claudeAccountProfileId: WORK } }))
        .toMatchObject({ accepted: false, message: "MCP delegation is off." });
      expect(await restarted.followUp(action(waiting!), { ...caller, callerProviderId: providerId }))
        .toMatchObject({ accepted: false, message: "MCP delegation is off." });
      expect(harness.runTaskCalls).toHaveLength(2);
    });
  }

  test("nothing starts while that account's usage is critical or exhausted, unless the user asked", async () => {
    for (const status of ["critical", "exhausted"] as const) {
      const harness = harnessFor(status);
      const response = await harness.coordinator.delegateFromTool({ prompt: "Upload it.", account: "system-default", wait: false }, caller);
      expect(response).toMatchObject({ accepted: true, child: { phase: "pending", reason: "Queued: waiting for the account usage limit to reset." } });
      expect(harness.runTaskCalls).toHaveLength(0);
    }
    const asked = await harnessFor("critical").coordinator.delegateFromTool({ prompt: "Upload it.", account: "system-default", usageOverride: "user-request", wait: false }, caller);
    expect(asked.accepted).toBe(true);
  });

  test("a queued MCP helper rechecks the target account's authorization before starting", async () => {
    let enabled = true;
    let limited = true;
    const harness = createHarness({
      resolveMcpDelegationAccount: (input) => enabled ? accountResolver(input) : { ok: false, message: "MCP delegation is off." },
      readProviderUsage: async () => ({ "claude-code": { status: limited ? "exhausted" : "headroom" }, codex: { status: "headroom" } }),
    });
    const response = await harness.coordinator.delegateFromTool({ prompt: "Upload it.", account: "system-default", wait: false }, caller);
    expect(response).toMatchObject({ accepted: true, child: { phase: "pending" } });
    enabled = false;
    limited = false;
    await harness.coordinator.processQueue();
    expect(await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: response.child!.delegationKey }))
      .toMatchObject({ phase: "cancelled", reason: "Dropped from the queue: MCP delegation is off." });
    expect(harness.runTaskCalls).toHaveLength(0);
  });

  test("an account the caller may not use, another provider, an agent and a caller outside a turn are refused", async () => {
    const harness = harnessFor("headroom");
    const refused = async (input: Record<string, unknown>, from: typeof caller | null = caller) => {
      const response = await harness.coordinator.delegateFromTool({ prompt: "Upload it.", wait: false, ...input }, from ?? undefined);
      expect(response).toMatchObject({ accepted: false, reason: "invalid-request" });
      return response.message;
    };
    expect(await refused({ account: "work" })).toContain("must be one of");
    expect(await refused({ account: "system-default", provider: "codex" })).toContain("Omit `provider`");
    expect(await refused({ account: "system-default", model: "gpt-6-luna" })).toContain("Choose a Claude model");
    expect(await refused({ account: "system-default", agentConfigId: "reviewer" })).toContain("Omit `provider`");
    expect(await refused({ account: "system-default", parentTaskId: PARENT_TASK, parentWorkspaceId: PARENT_WORKSPACE, repositoryPath: REPOSITORY_PATH }, null)).toContain("inside a Stave turn");
    expect(harness.runTaskCalls).toHaveLength(0);
    // Without the dependency the field is refused instead of silently ignored.
    const bare = createHarness({ parentDefaults: { providerId: "claude-code" } });
    expect(await bare.coordinator.delegateFromTool({ prompt: "Upload it.", account: "system-default", wait: false }, caller)).toMatchObject({ accepted: false, reason: "invalid-request" });
  });

  const accountResolver = ({ account }: { account: string }) => ({
    ok: true as const,
    accountProfileId: account,
    label: account === "system-default" ? "System default" : "Work",
    model: "claude-sonnet-5-5",
  });

  test("retry and follow-up after restart keep the original account, brief and server", async () => {
    let attempts = 0;
    const harness = createHarness({
      resolveMcpDelegationAccount: accountResolver,
      buildMcpDelegationBrief: ({ accountLabel, server }) => `${accountLabel} / ${server}`,
      runTask: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Turn failed");
        return { turnId: `turn-${attempts}` };
      },
    });
    const first = await harness.coordinator.delegateFromTool({
      account: "system-default", server: "Artifact library", prompt: "Upload the report.", lifecycle: "detached", wait: false,
    }, { ...caller, providerId: "codex" });
    await harness.coordinator.waitForInFlight();
    expect(first.child).toMatchObject({ accountLabel: "System default" });
    const child = first.child!;
    const action = {
      parentTaskId: PARENT_TASK, delegationKey: child.delegationKey,
    };
    const expected = { delegatedTaskId: child.delegatedTaskId, delegatedWorkspaceId: child.delegatedWorkspaceId };
    const changedCaller = { accounts: { claudeAccountProfileId: WORK, codexAccountProfileId: PERSONAL } };
    const restarted = harness.restart();
    const retry = await restarted.retry({
      ...action, repositoryPath: REPOSITORY_PATH, parentWorkspaceId: PARENT_WORKSPACE,
      prompt: "Try the upload again.", expected: { ...expected, attempt: child.attempt },
    }, changedCaller);
    expect(retry).toMatchObject({ accepted: true, child: { accountLabel: "System default", attempt: 2 } });
    await restarted.waitForInFlight();
    const followUp = await harness.restart().followUp({ ...action, prompt: "Rename the report.", expected: { ...expected, attempt: retry.child!.attempt } }, changedCaller);
    expect(followUp).toMatchObject({ accepted: true, child: { accountLabel: "System default" } });
    expect(harness.runTaskCalls).toHaveLength(3);
    for (const [index, prompt] of ["Upload the report.", "Try the upload again.", "Rename the report."].entries()) {
      expect(harness.runTaskCalls[index]).toMatchObject({
        taskId: child.delegatedTaskId,
        accounts: { claudeAccountProfileId: "system-default", codexAccountProfileId: index === 0 ? "system-default" : PERSONAL },
        prompt,
        delegationBrief: "System default / Artifact library",
      });
    }
    const claims = harness.store.listReceipts({ runId: child.runId }).filter((receipt) => receipt.type === "accepted");
    expect(claims).toHaveLength(2);
    for (const claim of claims) {
      expect(claim.detail).toMatchObject({ targetAccountProfileId: "system-default", targetAccountLabel: "System default", server: "Artifact library", mcpSource: { providerId: "codex" } });
    }
  });

  test("the same prompt on two accounts produces different keys, children and input hashes", async () => {
    const harness = createHarness({
      resolveMcpDelegationAccount: accountResolver,
      buildMcpDelegationBrief: () => "The prefixed prompt is not part of the hash.",
    });
    const input = { prompt: "Upload it.", wait: false };
    const first = (await harness.coordinator.delegateFromTool({ ...input, account: "system-default" }, caller)).child!;
    const other = (await harness.coordinator.delegateFromTool({ ...input, account: WORK }, caller)).child!;
    expect(first.delegationKey).not.toBe(other.delegationKey);
    expect(first.delegatedTaskId).not.toBe(other.delegatedTaskId);
    const firstHash = harness.store.getAggregate(first)?.step.inputHash;
    expect(firstHash).toMatch(/^[a-f0-9]{64}$/);
    expect(harness.store.getAggregate(other)?.step.inputHash).not.toBe(firstHash);
    const withoutBrief = createHarness({ resolveMcpDelegationAccount: accountResolver });
    const same = (await withoutBrief.coordinator.delegateFromTool({ ...input, account: "system-default" }, caller)).child!;
    expect(withoutBrief.store.getAggregate(same)?.step.inputHash).toBe(firstHash);
  });

  test("a different account cannot reuse an explicit key for an active child or a failed child's retry", async () => {
    const turn = Promise.withResolvers<{ turnId: string }>();
    const harness = createHarness({ resolveMcpDelegationAccount: accountResolver, runTask: () => turn.promise });
    const input = { prompt: "Upload it.", delegationKey: "upload-report", wait: false };
    const first = await harness.coordinator.delegateFromTool({ ...input, account: "system-default" }, caller);
    expect(first.accepted).toBe(true);
    for (const account of [WORK, undefined]) {
      const duplicate = await harness.coordinator.delegateFromTool({ ...input, account, provider: "claude-code" }, caller);
      expect(duplicate).toMatchObject({ accepted: false, duplicate: false, reason: "invalid-request" });
      expect(duplicate.message).toContain("different account selection");
    }
    turn.reject(new Error("Failed to upload"));
    await harness.coordinator.waitForInFlight();
    const retry = await harness.coordinator.delegateFromTool({ ...input, account: WORK, retry: true }, caller);
    expect(retry).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("a delegation without an account keeps the existing key and input hash", async () => {
    const harness = createHarness();
    const args = delegateArgs();
    expect(deriveDelegationKey(args)).toBe("review-the-docs-203c0fa73f30");
    const { child } = await harness.coordinator.delegate(args);
    expect(harness.store.getAggregate(child!)?.step.inputHash).toBe("254a0d58d6df7cd350251fbc3b77f3792c95daf073033e9567bfd5e5b763886c");
  });

  test("an omitted wait returns the answer in the same call while false returns early", async () => {
    expect(resolveDelegatedTaskWaitSeconds(undefined, "read-only", true)).toBe(30);
    expect(resolveDelegatedTaskWaitSeconds(true, undefined, true)).toBe(120);
    expect(resolveDelegatedTaskWaitSeconds(5, undefined, true)).toBe(5);
    const waiting: boolean[] = [];
    const turn = Promise.withResolvers<{ turnId: string; responseText: string }>();
    const harness = createHarness({
      resolveMcpDelegationAccount: accountResolver,
      runTask: () => turn.promise,
      admissionWait: async ({ waiting: value }) => {
        waiting.push(value);
        if (value) turn.resolve({ turnId: "turn-1", responseText: "Uploaded." });
      },
    });
    const response = await harness.coordinator.delegateFromTool({ prompt: "Upload it.", account: "system-default" }, caller);
    expect(response.child?.result).toBe("Uploaded.");
    expect(waiting).toEqual([true, false]);
    const early = createHarness({
      resolveMcpDelegationAccount: accountResolver, runTask: () => new Promise(() => {}),
      admissionWait: async ({ waiting: value }) => { waiting.push(value); },
    });
    expect(await early.coordinator.delegateFromTool({
      prompt: "Upload it.", account: "system-default", wait: false,
    }, caller)).toMatchObject({ accepted: true, child: { phase: "running" } });
    expect(waiting).toEqual([true, false]);
  });

  test("an answered account delegation releases its slot and resumes the same child until expiry", async () => {
    let time = Date.parse("2026-11-20T12:00:00Z");
    const admission: boolean[] = [];
    let turn = 0;
    const harness = createHarness({
      now: () => new Date(time).toISOString(), concurrencyLimit: 1,
      resolveMcpDelegationAccount: accountResolver,
      admissionWait: async ({ waiting }) => { admission.push(waiting); },
      runTask: async () => ({ turnId: `turn-${++turn}`, responseText: `answer ${turn}` }),
    });
    const first = await harness.coordinator.delegateFromTool({ prompt: "Upload it.", account: "system-default" }, caller);
    expect(first).toMatchObject({ accepted: true, child: { phase: "waiting", result: "answer 1" } });
    const child = first.child!;
    expect(isDelegatedTaskWorking(child)).toBe(false);
    expect(taskCompletionSignalOf(child)).toMatchObject({ status: "completed", completedAt: child.mcpAnswerAt });
    const other = await harness.coordinator.delegateFromTool({ prompt: "List files.", account: "system-default" }, caller);
    expect(other.accepted).toBe(true);

    time += MCP_DELEGATION_FOLLOW_UP_WINDOW_MS - 1;
    const restarted = harness.restart();
    const action = {
      parentTaskId: PARENT_TASK, delegationKey: child.delegationKey, prompt: "Rename it.",
      expected: { delegatedTaskId: child.delegatedTaskId, delegatedWorkspaceId: child.delegatedWorkspaceId, attempt: child.attempt },
    };
    const continued = await restarted.followUp(action, { waitForAccountAnswer: true });
    expect(continued).toMatchObject({ accepted: true, child: {
      delegatedTaskId: child.delegatedTaskId, runId: child.runId, phase: "waiting", result: "answer 3",
    } });
    expect(harness.runTaskCalls[2]).toMatchObject({ taskId: child.delegatedTaskId, workspaceId: child.delegatedWorkspaceId,
      prompt: "Rename it.", accounts: { claudeAccountProfileId: "system-default" },
    });
    expect(admission).toEqual([true, false, true, false, true, false]);

    time += MCP_DELEGATION_FOLLOW_UP_WINDOW_MS;
    await restarted.reconcile();
    expect(await restarted.followUp(action)).toMatchObject({ accepted: false, child: { phase: "completed", result: "answer 3" } });
    expect(taskCompletionSignalOf((await restarted.get(action))!)).toEqual(taskCompletionSignalOf(continued.child!));
    expect(harness.runTaskCalls).toHaveLength(3);
    expect(harness.stopTaskCalls).toHaveLength(0);
    expect(admission).toEqual([true, false, true, false, true, false]);
  });

  test("a server without an account is refused", async () => {
    const harness = createHarness();
    const response = await harness.coordinator.delegateFromTool({ prompt: "Upload it.", server: "Artifact library" }, caller);
    expect(response).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(response.message).toContain("`server` requires `account`");
    expect(harness.runTaskCalls).toHaveLength(0);
  });
});

describe("account usage admission", () => {
  const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };
  type Usage = Awaited<ReturnType<NonNullable<Parameters<typeof createDelegatedTaskCoordinator>[0]["readProviderUsage"]>>>;
  const RESET = "2026-11-01T05:00:00.000Z";
  const usage = (claude: NonNullable<Usage>["claude-code"], codex: NonNullable<Usage>["codex"]): Usage => ({ "claude-code": claude, codex });
  const start = async (read: () => Promise<Usage>, input: Record<string, unknown> = {}, now?: () => string) => {
    const harness = createHarness({ parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}), readProviderUsage: read, now });
    const response = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser.", wait: false, ...input }, caller);
    return { harness, response };
  };

  test("a daily limit queues a new helper until the limit clears", async () => {
    let limited = true;
    const harness = createHarness({ parentDefaults: { providerId: "codex" }, dailyUsageLimit: async () => limited ? "Daily limit reached." : null });
    const response = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser.", wait: false }, caller);
    expect(response).toMatchObject({ accepted: true, child: { phase: "pending", reason: expect.stringContaining("daily usage limit") } });
    await harness.coordinator.processQueue();
    expect(harness.runTaskCalls).toHaveLength(0);
    limited = false;
    await harness.coordinator.processQueue();
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("a helper returns to the queue if the daily ceiling fills during routing", async () => {
    let limited = false;
    let firstRoute = true;
    const harness = createHarness({
      dailyUsageLimit: async () => limited ? "Daily limit reached." : null,
      resolveTurnRoute: async () => {
        if (firstRoute) limited = true;
        firstRoute = false;
        return null;
      },
    });
    const response = await harness.coordinator.delegate(delegateArgs());
    expect(response.accepted).toBe(true);
    await harness.coordinator.waitForInFlight();
    expect(harness.runTaskCalls).toHaveLength(0);
    expect(await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" })).toMatchObject({
      phase: "pending", reason: expect.stringContaining("daily usage limit"),
    });

    limited = false;
    await harness.restart().processQueue();
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("a failed attempt can queue revised instructions before admission and resume once after restart", async () => {
    let limited = false;
    let attempts = 0;
    const harness = createHarness({
      dailyUsageLimit: async () => limited ? "Daily limit reached." : null,
      runTask: async () => {
        if (++attempts === 1) throw new Error("Initial turn failed.");
        return { turnId: "retry-turn" };
      },
    });
    await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.waitForInFlight();
    limited = true;
    const prompt = "Review the revised docs after reset.";
    const held = await harness.coordinator.delegate(delegateArgs({ retry: true, prompt }));
    expect(held).toMatchObject({ accepted: true, child: { phase: "pending", attempt: 1 } });
    expect(attempts).toBe(1);
    const restored = harness.restart();
    limited = false;
    await restored.processQueue();
    await restored.waitForInFlight();
    await restored.processQueue();
    expect(attempts).toBe(2);
    expect(harness.runTaskCalls[1]).toMatchObject({ prompt });
    expect(await restored.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" }))
      .toMatchObject({ phase: "completed", attempt: 2 });
  });

  test("a retry held at dispatch stays queued and preserves its attempt and instructions", async () => {
    let limited = false;
    let routes = 0;
    const harness = createHarness({
      dailyUsageLimit: async () => limited ? "Daily limit reached." : null,
      resolveTurnRoute: async () => {
        if (++routes === 2) limited = true;
        return null;
      },
      runTask: async () => {
        if (routes === 1) throw new Error("Initial turn failed.");
        return { turnId: "retry-turn" };
      },
    });
    const key = { parentTaskId: PARENT_TASK, delegationKey: "review-docs" };
    await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.waitForInFlight();
    expect(await harness.coordinator.get(key)).toMatchObject({ phase: "failed", attempt: 1 });

    const prompt = "Review the revised docs.";
    await harness.coordinator.delegate(delegateArgs({ retry: true, prompt }));
    await harness.coordinator.waitForInFlight();
    const held = await harness.coordinator.get(key);
    expect(held).toMatchObject({ phase: "pending", attempt: 1 });
    expect(isQueuedDelegatedTask(held!)).toBe(true);
    expect(harness.runTaskCalls).toHaveLength(1);

    limited = false;
    const restored = harness.restart();
    await restored.processQueue();
    await restored.waitForInFlight();
    expect(harness.runTaskCalls).toHaveLength(2);
    expect(harness.runTaskCalls[1]).toMatchObject({ prompt });
    expect(await restored.get(key)).toMatchObject({ phase: "completed", attempt: 2 });
  });

  test("an explicit account override queues at the daily ceiling", async () => {
    let limited = true;
    const harness = createHarness({
      parentDefaults: { providerId: "codex" },
      dailyUsageLimit: async () => limited ? "Daily limit reached." : null,
      readProviderUsage: async () => usage({ status: "headroom" }, { status: "critical" }),
    });
    const response = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser.", usageOverride: "user-request", wait: false }, caller);
    expect(response).toMatchObject({ accepted: true, child: { phase: "pending", reason: expect.stringContaining("daily usage limit") } });
    expect(harness.runTaskCalls).toHaveLength(0);
    limited = false;
    await harness.coordinator.processQueue();
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("an exhausted account queues the helper with its reset time", async () => {
    const { harness, response } = await start(async () => usage({ status: "headroom", usedPercent: 20 }, { status: "exhausted", usedPercent: 100, resetsAt: RESET }));
    expect(response).toMatchObject({ accepted: true, child: { phase: "pending", reason: expect.stringContaining("account usage limit resets at") } });
    expect(response.message).toContain("Do not send it again");
    expect(harness.runTaskCalls).toHaveLength(0);
  });

  test("the queue wakes automatically at a known account reset", async () => {
    let reset: number | undefined;
    const { harness, response } = await start(async () => {
      const clock = Date.now();
      reset ??= clock + 100;
      return usage({ status: "headroom" }, clock < reset
        ? { status: "exhausted", resetsAt: new Date(reset).toISOString() } : { status: "headroom" });
    }, { access: "read-only" }, () => new Date().toISOString());
    expect(response).toMatchObject({ accepted: true, child: { phase: "pending" } });
    for (let i = 0; i < 100 && harness.runTaskCalls.length === 0; i++) await Bun.sleep(10);
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test.each(["parent lookup", "queue pass"])("a failed %s after the usage wake does not spin the queue", async (failure) => {
    let resetAt = Infinity;
    let failLookup = true;
    let failures = 0;
    let readsAfterReset = 0;
    const harness = createHarness({
      parentDefaults: { providerId: "codex" },
      now: () => new Date().toISOString(),
      queuePollMs: 20,
      readResourceRoot: () => {
        if (failLookup && Date.now() >= resetAt && (failure === "parent lookup" || readsAfterReset++ > 0)) {
          failures++;
          throw new Error("Parent run lookup unavailable.");
        }
        return "root-run";
      },
      readProviderUsage: async () => {
        if (!Number.isFinite(resetAt)) resetAt = Date.now() + 100;
        return usage({ status: "headroom" }, Date.now() < resetAt
          ? { status: "exhausted", resetsAt: new Date(resetAt).toISOString() } : { status: "headroom" });
      },
    });
    const response = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser.", wait: false }, caller);
    expect(response).toMatchObject({ accepted: true, child: { phase: "pending" } });
    for (let i = 0; i < 100 && !failures; i++) await Bun.sleep(10);
    expect(failures).toBeGreaterThan(0);
    await Bun.sleep(130);
    expect(failures).toBe(1);

    failLookup = false;
    await harness.coordinator.processQueue();
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("critical usage queues new work only while the other provider has room", async () => {
    const critical = { status: "critical", usedPercent: 88 } as const;
    expect((await start(async () => usage({ status: "low", usedPercent: 74 }, critical))).response).toMatchObject({ accepted: true, child: { phase: "pending" } });
    expect((await start(async () => usage({ status: "critical", usedPercent: 90 }, critical))).response.accepted).toBe(true);
    // Unknown is not room: with no reading of the other provider, the work stays where it was asked.
    expect((await start(async () => usage({ status: "unknown" }, critical))).response.accepted).toBe(true);
    expect((await start(async () => usage({ status: "headroom", usedPercent: 10 }, { status: "low", usedPercent: 80 }))).response.accepted).toBe(true);
  });

  test("only the model whose window is used up is queued", async () => {
    const read = async () => usage({ status: "headroom", usedPercent: 30 }, { status: "headroom", usedPercent: 30, exhaustedModels: ["gpt-6-astra"], exhaustedModelResetsAt: { "gpt-6-astra": RESET } });
    const queued = await start(read, { model: "gpt-6-astra" });
    expect(queued.response).toMatchObject({ accepted: true, child: { phase: "pending", reason: expect.stringContaining("model usage limit resets at") } });
    expect(queued.harness.runTaskCalls).toHaveLength(0);
    expect((await start(read, { model: "gpt-6.1-sol" })).response.accepted).toBe(true);
  });

  test("the user's explicit request overrides, and usage that cannot be read admits", async () => {
    const exhausted = async () => usage({ status: "headroom" }, { status: "exhausted", usedPercent: 100 });
    expect((await start(exhausted, { usageOverride: "user-request" })).response.accepted).toBe(true);
    expect((await start(async () => { throw new Error("host unavailable"); })).response.accepted).toBe(true);
    expect((await start(async () => null)).response.accepted).toBe(true);
  });

  test("re-sending a running child's key returns it after its provider turns critical; a direct start is not checked", async () => {
    let current: Usage = usage({ status: "headroom" }, { status: "headroom", usedPercent: 40 });
    const harness = createHarness({ parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}), readProviderUsage: async () => current });
    const first = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser.", delegationKey: "parser", wait: false }, caller);
    expect(first.accepted).toBe(true);
    current = usage({ status: "headroom" }, { status: "critical", usedPercent: 90 });
    const again = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser.", delegationKey: "parser", wait: false }, caller);
    expect(again).toMatchObject({ accepted: true, duplicate: true });
    // Starts that are not a model's tool call (the composer's Review, workflow stages) keep their own rules.
    expect((await harness.coordinator.delegate(delegateArgs({ delegationKey: "direct" }))).accepted).toBe(true);
  });
});

describe("accounts a subagent runs on", () => {
  const accounts = { claudeAccountProfileId: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b", codexAccountProfileId: "system-default" as const };

  test("a tool call starts the child on the calling turn's accounts; no caller accounts adds none", async () => {
    const start = async (caller: { taskId: string; workspaceId: string; accounts?: typeof accounts }) => {
      const harness = createHarness({ parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}) });
      const response = await harness.coordinator.delegateFromTool({ prompt: "Review the parser.", access: "read-only", wait: false }, caller);
      expect(response.accepted).toBe(true);
      return harness.runTaskCalls[0]!;
    };
    expect((await start({ taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE, accounts })).accounts).toEqual(accounts);
    expect("accounts" in (await start({ taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE }))).toBe(false);
  });

  test("a tool call that names the user's language carries it in the child's brief", async () => {
    const start = async (input: { userLanguage?: string }) => {
      const harness = createHarness({ parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}) });
      const response = await harness.coordinator.delegateFromTool({ prompt: "Review the parser.", access: "read-only", wait: false, ...input }, { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE });
      expect(response.accepted).toBe(true);
      return { prompt: harness.runTaskCalls[0]!.prompt, key: response.child!.delegationKey };
    };
    // An English brief from the lead no longer decides the language the user reads the answer in.
    const named = await start({ userLanguage: "Korean" });
    expect(named.prompt).toBe(withUserLanguage("Review the parser.", "Korean"));
    expect(named.prompt).toContain("User language: Korean.");
    // The same call is the same subagent; a different language is a different brief.
    expect((await start({ userLanguage: "Korean" })).key).toBe(named.key);
    const bare = await start({});
    expect(bare.prompt).toBe("Review the parser.");
    expect(bare.key).not.toBe(named.key);
    expect(DelegateTaskToolInputSchema.shape.userLanguage.isOptional()).toBe(true);
    expect(DelegateTaskToolInputSchema.safeParse({ prompt: "x", userLanguage: "x".repeat(61) }).success).toBe(false);
  });

  test("a follow-up runs on the accounts its request carries, not the first turn's", async () => {
    const later = { claudeAccountProfileId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", codexAccountProfileId: "system-default" as const };
    let calls = 0;
    const harness = createHarness({ realPolicy: true, runTask: async ({ onStarted }) => {
      const turnId = `turn-${++calls}`; onStarted?.(turnId);
      return { turnId };
    } });
    const child = await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", access: "read-only", lifecycle: "detached" }), { accounts });
    await harness.coordinator.waitForInFlight();
    const follow = await harness.coordinator.followUp({ parentTaskId: PARENT_TASK, delegationKey: "review-docs", prompt: "And the tests?", permissionProfile: "guided",
      expected: { delegatedTaskId: child.child!.delegatedTaskId, delegatedWorkspaceId: child.child!.delegatedWorkspaceId, attempt: 1 } }, { accounts: later });
    expect(follow.accepted).toBe(true);
    await harness.coordinator.waitForInFlight();
    expect(harness.runTaskCalls.map((call) => call.accounts)).toEqual([accounts, later]);
  });
});

test("stopping an admitted child during Decision cancels the read after the durable transition and prevents late dispatch", async () => {
  let entered!: () => void, release!: () => void;
  const reached = new Promise<void>((resolve) => { entered = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const cancelled: string[] = [];
  const h = createHarness({ resolveTurnRoute: async (input) => { entered(); await held; return { fingerprint: { providerId: input.providerId, model: "gpt-6-luna" }, runtimeOptions: {}, route: "auto", rationale: "Fixture", allowedModels: ["gpt-6-luna"], selection: null }; },
    cancelTurnRoute: async (id) => { cancelled.push(id); expect((await h.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" }))?.phase).toBe("cancelled"); } });
  await h.coordinator.delegate(delegateArgs()); await reached;
  await h.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
  expect(cancelled).toHaveLength(1);
  release(); await h.coordinator.waitForInFlight();
  expect(h.runTaskCalls).toHaveLength(0);
});

test("one-turn delegates persist safe Decision diagnostics with their completion receipt", async () => {
  const routing = { providerId: "gateway" as const, model: "moonshotai/jev", preferred: { mode: "automatic" as const }, fallback: false, elapsedMs: 24, reportedCostUsd: 0.001 };
  const h = createHarness({ resolveTurnRoute: async (input) => ({ fingerprint: { providerId: input.providerId, model: "gpt-6-luna" }, runtimeOptions: {}, route: "auto", rationale: "Fixture", allowedModels: ["gpt-6-luna"], selection: null,
    decision: { providerId: null, model: "moonshotai/jev", selectionReason: "explicit", degraded: false, attempts: [], routing } }) });
  const response = await h.coordinator.delegate(delegateArgs()); await h.coordinator.waitForInFlight();
  const receipts = h.store.listReceipts({ runId: response.child!.runId });
  expect(receipts.find((r) => r.type === "completed")?.detail?.routingDecision).toEqual(routing);
});

describe("writer isolation", () => {
  const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };

  test("a writing subagent gets its own worktree; a read-only one stays in this workspace", async () => {
    const harness = createHarness({ realPolicy: true, parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}) });
    const writer = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser." }, caller);
    const reader = await harness.coordinator.delegateFromTool({ prompt: "Review the parser.", access: "read-only", wait: false }, caller);
    expect(harness.createWorkspaceCalls).toHaveLength(1);
    expect(String(harness.createWorkspaceCalls[0]!.name)).toStartWith("subagent-fix-the-parser-");
    expect(writer.child!.delegatedWorkspaceId).not.toBe(PARENT_WORKSPACE);
    expect(reader.child!.delegatedWorkspaceId).toBe(PARENT_WORKSPACE);
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("work pinned to a commit stays in this workspace", async () => {
    const harness = createHarness({ parentDefaults: { providerId: "codex" }, readHead: async () => "abc1234", runTask: () => new Promise(() => {}) });
    const pinned = await harness.coordinator.delegateFromTool({ prompt: "Review abc1234.", expectedHead: "abc1234" }, caller);
    expect(pinned).toMatchObject({ accepted: true, child: { delegatedWorkspaceId: PARENT_WORKSPACE } });
    expect(harness.createWorkspaceCalls).toHaveLength(0);
  });

  test("an explicit same-workspace writer is refused while another writer runs; readers are not", async () => {
    const harness = createHarness({ realPolicy: true, runTask: () => new Promise(() => {}) });
    expect((await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", delegationKey: "writer" }))).accepted).toBe(true);
    expect((await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", access: "read-only", delegationKey: "reader" }))).accepted).toBe(true);
    const busy = await harness.coordinator.delegate(delegateArgs({ providerId: "codex", delegationKey: "second-writer" }));
    expect(busy.reason).toBe("workspace-writer-busy");
    expect(busy.message).toContain("new worktree");
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("a writer may follow once the earlier writer finished", async () => {
    const harness = createHarness({ realPolicy: true });
    expect((await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", delegationKey: "writer" }))).accepted).toBe(true);
    await harness.coordinator.waitForInFlight();
    expect((await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", delegationKey: "next-writer" }))).accepted).toBe(true);
  });

  test("a parked read-only subagent takes its follow-up beside an active writer", async () => {
    let calls = 0;
    const harness = createHarness({ realPolicy: true, runTask: async ({ onStarted }) => {
      const turnId = `turn-${++calls}`; onStarted?.(turnId);
      return calls === 1 ? { turnId } : new Promise(() => {});
    } });
    const reader = await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", access: "read-only", lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    expect((await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", delegationKey: "writer" }))).accepted).toBe(true);
    const follow = await harness.coordinator.followUp({ parentTaskId: PARENT_TASK, delegationKey: "review-docs", prompt: "And the tests?", permissionProfile: "guided",
      expected: { delegatedTaskId: reader.child!.delegatedTaskId, delegatedWorkspaceId: reader.child!.delegatedWorkspaceId, attempt: 1 } });
    expect(follow.accepted).toBe(true);
    expect(harness.runTaskCalls.at(-1)!.permissionPolicy).toMatchObject({ access: "read-only", source: "recorded-delegation" });
  });

  test("a row saved with a writer lease by an earlier build still reads", async () => {
    const harness = createHarness({ runTask: () => new Promise(() => {}) });
    const created = await harness.coordinator.delegate(delegateArgs());
    harness.store["db"].prepare("UPDATE run_steps SET target_json = json_set(target_json, '$.writerLease', json('{\"workspacePath\":\"/tmp/x\",\"leaseId\":\"l\",\"state\":\"held\"}'))").run();
    const listed = await harness.restart().list({ parentTaskId: PARENT_TASK, includeFinished: true });
    expect(listed[0]?.delegatedTaskId).toBe(created.child!.delegatedTaskId);
  });
});

test("one-turn and detached helpers run beside an Agent run's team limits without drawing on its budget", async () => {
  for (const lifecycle of ["one-turn", "detached"] as const) {
    const harness = createHarness({ readOnly: true,
      // The parent's run starts just before this durable claim is visible; the helper still runs.
      readResourceRoot: (): string | null => harness.store.listActiveAggregatesByStepKind({ kind: "delegated-task-turn" }).length ? "new-root" : null });
    const response = await harness.coordinator.delegate(delegateArgs({ lifecycle, access: "read-only" }));
    expect(response.accepted).toBe(true);
    await harness.coordinator.waitForInFlight();
    expect(harness.runTaskCalls).toHaveLength(1);
    const child = await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
    expect(child?.phase).not.toBe("failed");
  }
});

describe("delegated task coordinator", () => {
  test("a Claude parent delegates to a Codex child and the reverse", async () => {
    for (const providerId of ["codex", "claude-code"] as const) {
      const harness = createHarness();
      const response = await harness.coordinator.delegate(
        delegateArgs({ providerId, delegationKey: `to-${providerId}` }),
      );
      await harness.coordinator.waitForInFlight();

      expect(response.accepted).toBe(true);
      expect(response.child?.providerId).toBe(providerId);
      expect(harness.runTaskCalls).toHaveLength(1);
      expect(harness.runTaskCalls[0]).toMatchObject({
        providerId,
        permissionProfile: "guided",
        workspaceId: PARENT_WORKSPACE,
        taskId: response.child?.delegatedTaskId,
        // Denormalized onto the delegated task row so listing surfaces can tell a
        // delegated child from a peer task without reading the ledger.
        parentTaskId: PARENT_TASK,
      });
      const settled = await harness.coordinator.get({
        parentTaskId: PARENT_TASK,
        delegationKey: `to-${providerId}`,
      });
      expect(settled?.phase).toBe("completed");
      expect(settled?.delegatedTurnId).toBe("turn-1");
    }
  });

  test("a duplicate delegate call with the same idempotency key creates one child", async () => {
    const harness = createHarness();
    const first = await harness.coordinator.delegate(delegateArgs());
    const second = await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.waitForInFlight();
    const third = await harness.coordinator.delegate(delegateArgs());

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(third.duplicate).toBe(true);
    expect(harness.runTaskCalls).toHaveLength(1);
    expect(second.child?.delegatedTaskId).toBe(
      first.child?.delegatedTaskId ?? "",
    );
    expect(third.child?.delegatedTaskId).toBe(
      first.child?.delegatedTaskId ?? "",
    );
    expect(
      await harness.coordinator.list({ parentTaskId: PARENT_TASK }),
    ).toHaveLength(1);
  });

  test("the same key with a different prompt is refused instead of silently reused", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.waitForInFlight();

    const conflicting = await harness.coordinator.delegate(
      delegateArgs({ prompt: "Do something else entirely." }),
    );

    expect(conflicting.accepted).toBe(false);
    expect(conflicting.reason).toBe("input-mismatch");
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("the concurrency limit bounds live children per parent: one more is queued, not started", async () => {
    const harness = createHarness({
      readOnly: true,
      concurrencyLimit: 2,
      runTask: () => new Promise<{ turnId: string }>(() => {}),
    });
    await harness.coordinator.delegate(delegateArgs({ delegationKey: "one" }));
    await harness.coordinator.delegate(delegateArgs({ delegationKey: "two" }));

    const third = await harness.coordinator.delegate(
      delegateArgs({ delegationKey: "three" }),
    );

    expect(third).toMatchObject({ accepted: true, duplicate: false, child: { phase: "pending", reason: "Queued: waiting for a free helper slot." } });
    expect(third.message).toStartWith("Queued: waiting for a free helper slot.");
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("a delegation is refused when the parent task or workspace is not the caller's", async () => {
    const harness = createHarness();

    const unknownWorkspace = await harness.coordinator.delegate(
      delegateArgs({ parentWorkspaceId: "workspace-unknown" }),
    );
    const foreignRepository = await harness.coordinator.delegate(
      delegateArgs({ repositoryPath: "/tmp/other-project" }),
    );
    const unknownParent = await harness.coordinator.delegate(
      delegateArgs({ parentTaskId: "parent-task-missing" }),
    );

    expect(unknownWorkspace.reason).toBe("invalid-ownership");
    expect(foreignRepository.reason).toBe("invalid-ownership");
    expect(unknownParent.reason).toBe("invalid-ownership");
    expect(harness.runTaskCalls).toHaveLength(0);
  });

  test("the new-worktree strategy runs the child in the workspace it created", async () => {
    const harness = createHarness();

    const response = await harness.coordinator.delegate(
      delegateArgs({
        workspace: { mode: "new-worktree", name: "docs-review" },
      }),
    );
    await harness.coordinator.waitForInFlight();

    expect(harness.createWorkspaceCalls).toEqual([{ name: "docs-review" }]);
    expect(response.child?.delegatedWorkspaceId).toBe("workspace-docs-review");
    expect(harness.runTaskCalls[0]).toMatchObject({
      workspaceId: "workspace-docs-review",
    });
  });

  test("a detached child whose turn ended is finished, and closing it records it completed", async () => {
    const harness = createHarness();
    const started = await harness.coordinator.delegate(
      delegateArgs({ lifecycle: "detached" }),
    );
    await harness.coordinator.waitForInFlight();

    const parked = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    const stopped = await harness.coordinator.stop({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      reason: "no longer needed",
    });

    expect(started.child?.lifecycle).toBe("detached");
    expect(parked?.phase).toBe("waiting");
    expect(stopped.accepted).toBe(true);
    expect(stopped.child?.phase).toBe("completed");
    expect(harness.stopTaskCalls).toEqual([
      { workspaceId: PARENT_WORKSPACE, taskId: started.child?.delegatedTaskId, expectedTurnId: "turn-1" },
    ]);
  });

  /**
   * The controls the parent renders carry the identity they were drawn against.
   * These cases pin that the coordinator actually applies that check before it
   * acts, so a control prepared against a delegation that has since moved is
   * refused with a reason instead of hitting whatever now holds the key.
   */
  test("a control carrying a stale expected identity is refused with a reason", async () => {
    const harness = createHarness();
    const started = await harness.coordinator.delegate(
      delegateArgs({ lifecycle: "detached" }),
    );
    await harness.coordinator.waitForInFlight();
    const child = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    if (!child) {
      throw new Error("expected a delegated child");
    }

    const stopped = await harness.coordinator.stop({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      expected: {
        delegatedTaskId: child.delegatedTaskId,
        delegatedWorkspaceId: child.delegatedWorkspaceId,
        // The control was drawn before a retry bumped the attempt.
        attempt: child.attempt + 1,
      },
    });

    expect(started.accepted).toBe(true);
    expect(stopped.accepted).toBe(false);
    expect(stopped.reason).toBe("stale-identity");
    expect(stopped.message?.length ?? 0).toBeGreaterThan(0);
    // The refusal must leave the live child untouched, not stop it anyway.
    expect(harness.stopTaskCalls).toEqual([]);
    expect(
      (
        await harness.coordinator.get({
          parentTaskId: PARENT_TASK,
          delegationKey: "review-docs",
        })
      )?.phase,
    ).toBe(child.phase);
  });

  test("a control carrying the live identity is accepted", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const child = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    if (!child) {
      throw new Error("expected a delegated child");
    }

    const stopped = await harness.coordinator.stop({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      expected: {
        delegatedTaskId: child.delegatedTaskId,
        delegatedWorkspaceId: child.delegatedWorkspaceId,
        attempt: child.attempt,
        phase: child.phase,
      },
    });

    expect(stopped.accepted).toBe(true);
    expect(stopped.child?.phase).toBe("completed");
  });

  test("stopping an unknown delegation reports not-found instead of inventing one", async () => {
    const harness = createHarness();
    const response = await harness.coordinator.stop({
      parentTaskId: PARENT_TASK,
      delegationKey: "never-delegated",
    });

    expect(response.accepted).toBe(false);
    expect(response.reason).toBe("not-found");
  });

  test("a restart mid-child reconciles to reality and never loses the child", async () => {
    const harness = createHarness({
      runTask: () => new Promise<{ turnId: string }>(() => {}),
    });
    const started = await harness.coordinator.delegate(delegateArgs());
    const delegatedTaskId = started.child?.delegatedTaskId ?? "";
    const restarted = harness.restart();

    // Still running after the restart: the ledger must not close the row, but
    // the pass must stay unsettled (deferred) — no watcher in this process
    // will settle the row when the child's turn ends, so reconciliation has to
    // run again on a later read.
    harness.statusByTaskId.set(delegatedTaskId, {
      ...IDLE_STATUS,
      activeTurnId: "turn-live",
    });
    expect(await restarted.reconcile()).toEqual({
      reconciled: 0,
      deferred: 1,
    });
    expect(
      (
        await restarted.get({
          parentTaskId: PARENT_TASK,
          delegationKey: "review-docs",
        })
      )?.phase,
    ).toBe("running");

    // Finished while Stave was down: reconciled to completed, referencing the
    // delegated task rather than carrying its output.
    harness.statusByTaskId.set(delegatedTaskId, {
      ok: true,
      activeTurnId: null,
      latestTurnId: "turn-7",
      latestTurnCompletedAt: "2026-08-10T01:00:00.000Z",
      latestTurnError: null,
    });
    expect(await restarted.reconcile()).toMatchObject({
      reconciled: 1,
    });
    const completed = await restarted.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    expect(completed?.phase).toBe("completed");
    expect(completed?.delegatedTurnId).toBe("turn-7");
    expect(
      harness.store.getAggregate({
        runId: completed?.runId ?? "",
        stepId: completed?.stepId ?? "",
      })?.step.resultArtifactRef,
    ).toBe(
      `stave://workspace/${PARENT_WORKSPACE}/task/${delegatedTaskId}/turn/turn-7`,
    );
  });

  test("a child that vanished across a restart is interrupted, not forgotten", async () => {
    const harness = createHarness({
      runTask: () => new Promise<{ turnId: string }>(() => {}),
    });
    const started = await harness.coordinator.delegate(delegateArgs());
    harness.statusByTaskId.delete(started.child?.delegatedTaskId ?? "");
    const restarted = harness.restart();

    expect(await restarted.reconcile()).toMatchObject({
      reconciled: 1,
    });
    const reconciled = await restarted.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    expect(reconciled?.phase).toBe("interrupted");
    expect(reconciled?.reason).toBe("The delegated task is no longer present.");
  });

  test("an unreachable task runtime defers reconciliation instead of closing the child", async () => {
    const harness = createHarness({
      runTask: () => new Promise<{ turnId: string }>(() => {}),
    });
    const started = await harness.coordinator.delegate(delegateArgs());
    const delegatedTaskId = started.child?.delegatedTaskId ?? "";
    const restarted = harness.restart();
    harness.setHostUnavailable(true);

    expect(await restarted.reconcile()).toEqual({
      reconciled: 0,
      deferred: 1,
    });
    expect(
      (
        await restarted.get({
          parentTaskId: PARENT_TASK,
          delegationKey: "review-docs",
        })
      )?.phase,
    ).toBe("running");

    // Once the task runtime answers again, the deferred pass runs on the next
    // read rather than leaving a stale row behind.
    harness.setHostUnavailable(false);
    harness.statusByTaskId.set(delegatedTaskId, {
      ok: true,
      activeTurnId: null,
      latestTurnId: "turn-3",
      latestTurnCompletedAt: "2026-08-10T02:00:00.000Z",
      latestTurnError: null,
    });
    const [summary] = await restarted.list({
      parentTaskId: PARENT_TASK,
    });
    expect(summary.phase).toBe("completed");
  });

  test("a failed delegation retries onto the same delegated task", async () => {
    let attempts = 0;
    const harness = createHarness({
      runTask: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("Provider exploded");
        }
        return { turnId: `turn-${attempts}` };
      },
    });
    const first = await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.waitForInFlight();
    const failed = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });

    const retried = await harness.coordinator.delegate(
      delegateArgs({ retry: true }),
    );
    await harness.coordinator.waitForInFlight();
    const settled = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });

    expect(failed?.phase).toBe("failed");
    expect(failed?.reason).toBe("Provider exploded");
    expect(retried.accepted).toBe(true);
    expect(retried.duplicate).toBe(false);
    expect(retried.child?.delegatedTaskId).toBe(
      first.child?.delegatedTaskId ?? "",
    );
    expect(settled?.phase).toBe("completed");
    expect(settled?.attempt).toBe(2);
  });

  test("a retry may carry new instructions and keeps the delegation's original inputs", async () => {
    let attempts = 0;
    const harness = createHarness({
      runTask: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("Provider exploded");
        }
        return { turnId: `turn-${attempts}` };
      },
    });
    await harness.coordinator.delegate(
      delegateArgs({
        workspace: { mode: "new-worktree", name: "docs-review" },
        model: "gpt-5.3-codex",
        effort: "high",
        permissionProfile: "auto",
      }),
    );
    await harness.coordinator.waitForInFlight();
    const failed = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    expect(failed?.phase).toBe("failed");

    // The UI asks the user for retry instructions, so the prompt is new. That
    // must not be refused as an input mismatch, and it must not silently swap
    // the child onto a fresh workspace, default model, or default profile.
    const retried = await harness.coordinator.retry({
      repositoryPath: REPOSITORY_PATH,
      parentWorkspaceId: PARENT_WORKSPACE,
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      prompt: "Try again, and read the checklist first.",
      expected: {
        delegatedTaskId: failed!.delegatedTaskId,
        delegatedWorkspaceId: failed!.delegatedWorkspaceId,
        attempt: failed!.attempt,
      },
    });
    await harness.coordinator.waitForInFlight();
    const settled = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });

    expect(retried.accepted).toBe(true);
    expect(retried.duplicate).toBe(false);
    expect(settled?.phase).toBe("completed");
    expect(settled?.attempt).toBe(2);
    expect(harness.runTaskCalls[1]).toMatchObject({
      prompt: "Try again, and read the checklist first.",
      workspaceId: "workspace-docs-review",
      model: "gpt-5.3-codex",
      effort: "high",
      permissionProfile: "auto",
    });
    // The retry reused the delegation's worktree instead of cutting another.
    expect(harness.createWorkspaceCalls).toHaveLength(1);
  });

  test("an explicit permission profile on a retry overrides the recorded one", async () => {
    let attempts = 0;
    const harness = createHarness({
      runTask: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("Provider exploded");
        }
        return { turnId: `turn-${attempts}` };
      },
    });
    await harness.coordinator.delegate(
      delegateArgs({ permissionProfile: "auto" }),
    );
    await harness.coordinator.waitForInFlight();
    const failed = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });

    await harness.coordinator.retry({
      repositoryPath: REPOSITORY_PATH,
      parentWorkspaceId: PARENT_WORKSPACE,
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      prompt: "Try again under supervision.",
      permissionProfile: "manual",
      expected: {
        delegatedTaskId: failed!.delegatedTaskId,
        delegatedWorkspaceId: failed!.delegatedWorkspaceId,
        attempt: failed!.attempt,
      },
    });
    await harness.coordinator.waitForInFlight();

    expect(harness.runTaskCalls[1]).toMatchObject({
      permissionProfile: "manual",
    });
  });

  test("parallel delegates cannot exceed the concurrency limit", async () => {
    const harness = createHarness({
      readOnly: true,
      concurrencyLimit: 2,
      runTask: () => new Promise<{ turnId: string }>(() => {}),
    });

    // Sent together on purpose: the count-then-claim window is where a race
    // could admit a third live child past the limit.
    const responses = await Promise.all([
      harness.coordinator.delegate(delegateArgs({ delegationKey: "one" })),
      harness.coordinator.delegate(delegateArgs({ delegationKey: "two" })),
      harness.coordinator.delegate(delegateArgs({ delegationKey: "three" })),
    ]);

    // The third is held in the queue instead of starting past the limit.
    expect(responses.every((response) => response.accepted)).toBe(true);
    expect(responses.filter((response) => response.child?.phase === "pending")).toHaveLength(1);
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("a child still mid-turn at a restart is settled once its turn ends", async () => {
    const harness = createHarness({
      runTask: () => new Promise<{ turnId: string }>(() => {}),
    });
    const started = await harness.coordinator.delegate(delegateArgs());
    const delegatedTaskId = started.child?.delegatedTaskId ?? "";
    const restarted = harness.restart();

    // Mid-turn: the row stays running, and because no watcher in this process
    // will settle it, the reconcile pass must stay unsettled.
    harness.statusByTaskId.set(delegatedTaskId, {
      ...IDLE_STATUS,
      activeTurnId: "turn-live",
    });
    expect(await restarted.list({ parentTaskId: PARENT_TASK })).toMatchObject([
      { phase: "running" },
    ]);

    // The turn ends. The next read settles the row instead of leaving a ghost
    // `running` delegation occupying a concurrency slot forever.
    harness.statusByTaskId.set(delegatedTaskId, {
      ok: true,
      activeTurnId: null,
      latestTurnId: "turn-9",
      latestTurnCompletedAt: "2026-08-10T03:00:00.000Z",
      latestTurnError: null,
    });
    const [settled] = await restarted.list({ parentTaskId: PARENT_TASK });
    expect(settled.phase).toBe("completed");
    expect(settled.delegatedTurnId).toBe("turn-9");
  });

  test("reconcile never settles a retried attempt with an earlier attempt's turn", async () => {
    let attempts = 0;
    const harness = createHarness({
      runTask: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("Provider exploded");
        }
        // The retry's own turn never starts: the process dies first.
        return new Promise<{ turnId: string }>(() => {});
      },
    });
    await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.waitForInFlight();
    const failed = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    await harness.coordinator.retry({
      repositoryPath: REPOSITORY_PATH,
      parentWorkspaceId: PARENT_WORKSPACE,
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      prompt: "Try again.",
      expected: {
        delegatedTaskId: failed!.delegatedTaskId,
        delegatedWorkspaceId: failed!.delegatedWorkspaceId,
        attempt: failed!.attempt,
      },
    });

    const restarted = harness.restart();
    // The child's only finished turn predates the retry's claim, so it
    // belongs to attempt 1. Settling attempt 2 with it would close the retry
    // with results the retry never produced.
    harness.statusByTaskId.set(failed!.delegatedTaskId, {
      ok: true,
      activeTurnId: null,
      latestTurnId: "turn-old",
      latestTurnCompletedAt: "2026-08-09T23:00:00.000Z",
      latestTurnError: null,
    });
    await restarted.reconcile();

    const settled = await restarted.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    expect(settled?.phase).toBe("interrupted");
    expect(settled?.delegatedTurnId).not.toBe("turn-old");
  });

  test("a follow-up turn writes its own receipt instead of vanishing as a duplicate", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached", model: "requested-model", effort: "high" }));
    await harness.coordinator.waitForInFlight();
    const parked = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    expect(parked?.phase).toBe("waiting");
    expect(parked?.delegatedTurnId).toBe("turn-1");

    const followedUp = await harness.coordinator.followUp({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      prompt: "One more pass, please.",
      permissionProfile: "guided",
      expected: {
        delegatedTaskId: parked!.delegatedTaskId,
        delegatedWorkspaceId: parked!.delegatedWorkspaceId,
        attempt: parked!.attempt,
      },
    });
    await harness.coordinator.waitForInFlight();
    expect(harness.runTaskCalls.at(-1)).toMatchObject({ model: "requested-model", effort: "high" });
    const settled = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });

    expect(followedUp.accepted).toBe(true);
    expect(settled?.phase).toBe("waiting");
    // The completed follow-up is visible: the turn reference and `updatedAt`
    // both moved, and a second waiting receipt exists.
    expect(settled?.delegatedTurnId).toBe("turn-2");
    expect(Date.parse(settled!.updatedAt)).toBeGreaterThan(
      Date.parse(parked!.updatedAt),
    );
    expect(
      harness.store
        .listReceipts({ runId: parked!.runId })
        .filter((receipt) => receipt.type === "waiting"),
    ).toHaveLength(2);
  });

  test("an answer keeps the turn that produced it and reaches the parent once across a follow-up and a stop", async () => {
    let calls = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const harness = createHarness({ runTask: async (args) => {
      const turnId = `turn-${++calls}`;
      args.onStarted?.(turnId);
      if (calls === 2) await held;
      return { turnId, responseText: calls === 2 ? "ANSWER-B" : "ANSWER-A" };
    } });
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const read = () => harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
    const parked = (await read())!;
    expect(parked).toMatchObject({ result: "ANSWER-A", resultTurnId: "turn-1" });
    expect(parked.resultAt).toBeDefined();
    // What a parent turn reads through main, the renderer's path.
    let parentTurn = 0;
    const owedTexts = async () => {
      const owed = await harness.coordinator.collectAnswers({ parentTaskId: PARENT_TASK, lastTurnStartedAt: null });
      // The host records them once the parent turn reaches its provider.
      recordDelegatedTaskAnswersDelivered({ delegatedAnswers: harness.delegatedAnswers }, { parentTaskId: PARENT_TASK, parentTurnId: `parent-turn-${++parentTurn}`,
        answers: owed.answers.map(({ runId, sequence }) => ({ runId, sequence })), now: new Date().toISOString() });
      return owed.answers.map((answer) => `${answer.turnId}:${answer.text}`);
    };
    expect(await owedTexts()).toEqual(["turn-1:ANSWER-A"]);

    await harness.coordinator.followUp({ parentTaskId: PARENT_TASK, delegationKey: "review-docs", prompt: "more", permissionProfile: "guided",
      expected: { delegatedTaskId: parked.delegatedTaskId, delegatedWorkspaceId: parked.delegatedWorkspaceId, attempt: parked.attempt } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const inFlight = (await read())!;
    expect(inFlight.delegatedTurnId).toBe("turn-2");
    expect(inFlight).toMatchObject({ result: "ANSWER-A", resultTurnId: "turn-1", resultAt: parked.resultAt });
    expect(await owedTexts()).toEqual([]);

    release();
    await harness.coordinator.waitForInFlight();
    const answered = (await read())!;
    expect(answered).toMatchObject({ result: "ANSWER-B", resultTurnId: "turn-2" });
    expect(answered.resultAt! > parked.resultAt!).toBe(true);
    expect(await owedTexts()).toEqual(["turn-2:ANSWER-B"]);

    await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
    const stopped = (await read())!;
    expect(stopped.phase).toBe("completed");
    expect(stopped).toMatchObject({ result: "ANSWER-B", resultTurnId: "turn-2", resultAt: answered.resultAt });
    expect(await owedTexts()).toEqual([]);
  });

  test("detach releases the delegation stamp so the child re-enters ordinary listings", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const parked = await harness.coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    expect(parked?.phase).toBe("waiting");

    const identity = {
      delegatedTaskId: parked!.delegatedTaskId,
      delegatedWorkspaceId: parked!.delegatedWorkspaceId,
      attempt: parked!.attempt,
    };
    const detached = await harness.coordinator.detach({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      expected: identity,
    });

    expect(detached.accepted).toBe(true);
    expect(detached.child?.phase).toBe("cancelled");
    // Detach ends the parent's claim, never the child's work…
    expect(harness.stopTaskCalls).toEqual([]);
    // …and clears the delegation stamp, otherwise the listing predicate
    // hides the still-running child from every workspace task listing
    // forever — the ghost-session shape detach must not create.
    expect(harness.releaseTaskParentCalls).toEqual([
      {
        workspaceId: parked!.delegatedWorkspaceId,
        taskId: parked!.delegatedTaskId,
      },
    ]);

    // A repeated detach finds no active delegation to release: refused, and
    // the delegation stamp is not touched a second time.
    const repeated = await harness.coordinator.detach({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      expected: { ...identity, phase: "cancelled" },
    });
    expect(repeated.accepted).toBe(false);
    expect(repeated.reason).toBe("invalid-state");
    expect(harness.releaseTaskParentCalls).toHaveLength(1);
  });

  test("a cancelled delegation is not restarted by a retry", async () => {
    const harness = createHarness({
      runTask: () => new Promise<{ turnId: string }>(() => {}),
    });
    await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.stop({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });

    const retried = await harness.coordinator.delegate(
      delegateArgs({ retry: true }),
    );

    expect(retried.accepted).toBe(false);
    expect(retried.reason).toBe("cancelled");
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("summaries carry identity, phase and reason and no child output", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs());
    await harness.coordinator.waitForInFlight();

    const [summary] = await harness.coordinator.list({
      parentTaskId: PARENT_TASK,
    });

    expect(Object.keys(summary).sort()).toEqual([
      "attempt",
      "completedAt",
      "createdAt",
      "delegatedTaskId",
      "delegatedTurnId",
      "delegatedWorkspaceId",
      "delegationKey",
      "lifecycle",
      "parentTaskId",
      "phase",
      "providerId",
      "reason",
      "runId",
      "stepId",
      "updatedAt",
    ]);
  });
});

describe("child permission profiles", () => {
  test("a profile cannot widen provider defaults without a user policy", () => {
    expect(buildDelegatedTaskRuntimeOptions({ providerId: "codex", permissionProfile: "auto" })).toMatchObject({ codexApprovalPolicy: "untrusted", codexAutoApproveStaveLocalMcpTools: false });
    expect(buildDelegatedTaskRuntimeOptions({ providerId: "claude-code", permissionProfile: "auto" })).toMatchObject({ claudePermissionMode: "default", claudeAllowDangerouslySkipPermissions: false });
  });
  test("managed ownership preserves inherited native auto and scoped MCP settings", () => {
    const runtimeOptions = buildDelegatedTaskRuntimeOptions({ providerId: "claude-code", permissionPolicy: { providerId: "claude-code", source: "parent-turn", requestedProfile: "inherit", options: { claudePermissionMode: "auto", claudeAllowDangerouslySkipPermissions: false } } });
    expect(resolveManagedTaskRuntimeOptions({ providerId: "claude-code", runtimeOptions }).claudePermissionMode).toBe("auto");
    const codexOptions = buildDelegatedTaskRuntimeOptions({ providerId: "codex", permissionPolicy: { providerId: "codex", source: "parent-turn", requestedProfile: "inherit", options: { codexApprovalPolicy: "never", codexAutoApproveStaveLocalMcpTools: true } } });
    expect(resolveManagedTaskRuntimeOptions({ providerId: "codex", runtimeOptions: codexOptions }).codexAutoApproveStaveLocalMcpTools).toBe(true);
  });

  test("no secret binding can reach a child through its profile", () => {
    for (const permissionProfile of ["auto", "guided", "manual"] as const) {
      for (const providerId of ["claude-code", "codex"] as const) {
        const options = buildDelegatedTaskRuntimeOptions({
          providerId,
          permissionProfile,
        });
        expect(Object.keys(options)).not.toContain("boundSecretIds");
        expect(Object.keys(options)).not.toContain("secrets");
      }
    }
  });

  test("an explicit model overrides the provider default", () => {
    expect(
      buildDelegatedTaskRuntimeOptions({
        providerId: "codex",
        model: "gpt-5.3-codex",
        permissionProfile: "manual",
      }).model,
    ).toBe("gpt-5.3-codex");
  });
});

test("restart reconciles the delegated execution even when another turn is active", async () => {
  const harness = createHarness({
    runTask: (args) => {
      args.onStarted?.("delegated-turn");
      return new Promise(() => {});
    },
  });
  const started = await harness.coordinator.delegate(delegateArgs());
  const taskId = started.child!.delegatedTaskId;
  harness.statusByTaskId.set(taskId, {
    ...IDLE_STATUS,
    activeTurnId: "later-user-turn",
    latestTurnId: "later-user-turn",
  });
  harness.statusByTurnId.set("delegated-turn", {
    ...IDLE_STATUS,
    activeTurnId: "later-user-turn",
    latestTurnId: "delegated-turn",
    latestTurnCompletedAt: "2026-10-01T00:00:00Z",
    latestTurnError: "Provider exploded",
    latestTurnOutcome: "failed",
  });
  const restarted = harness.restart();
  await restarted.reconcile();
  expect(
    (
      await restarted.get({
        parentTaskId: PARENT_TASK,
        delegationKey: "review-docs",
      })
    )?.phase,
  ).toBe("failed");
});

test("restart interrupts legacy unknown evidence instead of declaring completion", async () => {
  const harness = createHarness({
    runTask: (args) => {
      args.onStarted?.("legacy-turn");
      return new Promise(() => {});
    },
  });
  await harness.coordinator.delegate(delegateArgs());
  harness.statusByTurnId.set("legacy-turn", {
    ...IDLE_STATUS,
    latestTurnId: "legacy-turn",
    latestTurnCompletedAt: "2026-10-01T00:00:00Z",
    latestTurnOutcome: "unknown",
  });
  const restarted = harness.restart();
  await restarted.reconcile();
  expect(
    (
      await restarted.get({
        parentTaskId: PARENT_TASK,
        delegationKey: "review-docs",
      })
    )?.phase,
  ).toBe("interrupted");
});

test("restart preserves cancellation rather than recording provider failure", async () => {
  const harness = createHarness({
    runTask: (args) => {
      args.onStarted?.("cancelled-turn");
      return new Promise(() => {});
    },
  });
  await harness.coordinator.delegate(delegateArgs());
  harness.statusByTurnId.set("cancelled-turn", {
    ...IDLE_STATUS,
    latestTurnId: "cancelled-turn",
    latestTurnCompletedAt: "2026-10-01T00:00:00Z",
    latestTurnError: "Provider turn was interrupted before it completed.",
    latestTurnOutcome: "cancelled",
  });
  const restarted = harness.restart();
  await restarted.reconcile();
  expect(
    (
      await restarted.get({
        parentTaskId: PARENT_TASK,
        delegationKey: "review-docs",
      })
    )?.phase,
  ).toBe("cancelled");
});

describe("stave_delegate_task defaults", () => {
  const toolInput = (overrides: Record<string, unknown> = {}) => ({
    repositoryPath: REPOSITORY_PATH,
    parentWorkspaceId: PARENT_WORKSPACE,
    parentTaskId: PARENT_TASK,
    prompt: "Review the docs.",
    ...overrides,
  });

  test("archives an unclaimed checkout after a parent Run changes and retries the same generated worktree request", async () => {
    let root = "original-run";
    const archive = mock(async (_workspace: CreatedDelegatedTaskWorkspace) => true);
    const harness = createHarness({ readResourceRoot: () => root, archiveUnclaimedWorkspace: archive });
    const create = harness.host.createWorkspace;
    const branches = new Set<string>();
    harness.host.createWorkspace = async (args) => {
      if (branches.has(args.name)) {
        throw new WorktreeCreationError({ code: "branch_exists", branch: args.name, suggestedBranch: `${args.name}-2` });
      }
      const workspace = await create(args);
      branches.add(args.name);
      root = "replacement-run";
      return workspace;
    };
    const request = toolInput({ provider: "codex", delegationKey: "retry-preparation" });
    const refused = await harness.coordinator.delegateFromTool(request);
    expect(refused).toMatchObject({ accepted: false, reason: "agent-refused", child: null });
    expect(refused.message).toContain("changed during admission");
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive.mock.calls[0]?.[0]).toMatchObject({ branch: "subagent-retry-preparation" });
    expect(await harness.coordinator.list({ parentTaskId: PARENT_TASK })).toEqual([]);

    const retry = await harness.coordinator.delegateFromTool(request);
    expect(retry).toMatchObject({ accepted: true, child: {
      parentTaskId: PARENT_TASK, delegatedWorkspaceId: "workspace-subagent-retry-preparation-2",
    } });
    await harness.coordinator.waitForInFlight();
    expect(archive).toHaveBeenCalledTimes(1);
  });

  test("preserves a rejected claim's checkout when archiving is unsafe and reports the exact branch", async () => {
    const archive = mock(async () => false);
    const harness = createHarness({ archiveUnclaimedWorkspace: archive });
    harness.store.claimStep = () => ({ accepted: false, reason: "run-conflict", run: null, step: null, receipts: [] });
    const response = await harness.coordinator.delegateFromTool(toolInput({
      provider: "codex", workspace: { mode: "new-worktree", name: "explicit-child" },
    }));
    expect(response).toMatchObject({ accepted: false, child: null });
    expect(response.message).toContain('kept the prepared workspace on branch "explicit-child"');
    expect(archive).toHaveBeenCalledTimes(1);
    expect(harness.runTaskCalls).toHaveLength(0);
  });

  test("reports the branch conflict and available name for an explicitly named new worktree", async () => {
    const harness = createHarness();
    harness.host.createWorkspace = mock(async () => {
      throw new WorktreeCreationError({
        code: "branch_checked_out", branch: "explicit-child", path: "/tmp/stave/child", suggestedBranch: "explicit-child-2",
      });
    });
    const response = await harness.coordinator.delegateFromTool(toolInput({
      provider: "codex", workspace: { mode: "new-worktree", name: "explicit-child" },
    }));
    expect(response).toMatchObject({ accepted: false, reason: "workspace-unavailable" });
    expect(response.message).toContain("explicit-child-2");
    expect(harness.host.createWorkspace).toHaveBeenCalledTimes(1);
  });

  test("the tool schema requires only the prompt and offers access, not profiles", () => {
    const shape = DelegateTaskToolInputSchema.shape;
    const required = Object.entries(shape).filter(([, field]) => !field.isOptional()).map(([name]) => name);
    expect(required.sort()).toEqual(["prompt"]);
    expect(shape.access.unwrap().options).toEqual(["inherit", "read-only"]);
    expect(shape.access.description).toContain("read-only");
    expect(shape.permissionProfile.description).toContain("Deprecated");
  });

  test("omitted provider, lifecycle, workspace and key resolve to the parent's defaults, idempotently", async () => {
    const harness = createHarness({ realPolicy: true, parentDefaults: { providerId: "claude-code", effort: "high" } });
    const first = await harness.coordinator.delegateFromTool(toolInput({ access: "read-only" }));
    expect(first).toMatchObject({ accepted: true, duplicate: false });
    expect(first.child).toMatchObject({ providerId: "claude-code", lifecycle: "one-turn", delegatedWorkspaceId: PARENT_WORKSPACE, requestedEffort: "high" });
    expect(first.child!.delegationKey).toMatch(/^review-the-docs-[0-9a-f]{12}$/);
    expect(harness.runTaskCalls[0]).toMatchObject({ providerId: "claude-code", effort: "high", workspaceId: PARENT_WORKSPACE });
    expect(harness.policyCalls[0]).toMatchObject({ access: "read-only" });
    await harness.coordinator.waitForInFlight();
    const second = await harness.coordinator.delegateFromTool(toolInput({ access: "read-only" }));
    expect(second).toMatchObject({ accepted: true, duplicate: true });
    expect(second.child!.delegatedTaskId).toBe(first.child!.delegatedTaskId);
    expect(harness.runTaskCalls).toHaveLength(1);
    // A different model is a different request, so a parallel consult gets its own child.
    const other = await harness.coordinator.delegateFromTool(toolInput({ access: "read-only", model: "claude-sonnet-4-5" }));
    expect(other).toMatchObject({ accepted: true, duplicate: false });
    expect(other.child!.delegationKey).not.toBe(first.child!.delegationKey);
  });

  test("an agent cannot take the key prefix reserved for composer reviews", async () => {
    const harness = createHarness({ realPolicy: true, parentDefaults: { providerId: "claude-code" } });
    const named = await harness.coordinator.delegateFromTool(
      toolInput({ access: "read-only", delegationKey: "stave-review-auth" }),
    );
    expect(named).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(named.message).toContain("reserved");
    const derived = await harness.coordinator.delegateFromTool(
      toolInput({ access: "read-only", prompt: "Stave review of the auth module." }),
    );
    expect(derived.accepted).toBe(true);
    expect(derived.child!.delegationKey).toMatch(/^task-stave-review-of-the-auth-module-[0-9a-f]{12}$/);
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("effort is inherited only by a same-provider child and an explicit choice wins", async () => {
    const harness = createHarness({ parentDefaults: { providerId: "claude-code", effort: "max" } });
    await harness.coordinator.delegateFromTool(toolInput({ provider: "codex", workspace: { mode: "new-worktree", name: "codex-review" } }));
    await harness.coordinator.delegateFromTool(toolInput({ prompt: "Second opinion.", effort: "low", workspace: { mode: "new-worktree", name: "claude-review" } }));
    expect(harness.runTaskCalls[0]).toMatchObject({ providerId: "codex" });
    expect(harness.runTaskCalls[0]!.effort).toBeUndefined();
    expect(harness.runTaskCalls[1]).toMatchObject({ providerId: "claude-code", effort: "low" });
  });

  test("a legacy permissionProfile is accepted, recorded as provenance and not applied", async () => {
    const harness = createHarness({ realPolicy: true, parentDefaults: { providerId: "claude-code" } });
    const response = await harness.coordinator.delegateFromTool(toolInput({ permissionProfile: "guided" }));
    expect(response.accepted).toBe(true);
    expect(harness.policyCalls[0]).toMatchObject({ access: "inherit", requestedProfile: "guided" });
    expect(harness.policyCalls[0]!.permissionProfile).toBeUndefined();
    expect(harness.runTaskCalls[0]!.permissionPolicy).toMatchObject({ requestedProfile: "guided", access: "inherit", options: { claudePermissionMode: "default" } });
  });

  test("inside a Stave turn the caller grant names the parent and a spoofed parentTaskId is refused", async () => {
    const harness = createHarness({ realPolicy: true, parentDefaults: { providerId: "codex" } });
    const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };
    harness.statusByTaskId.set("someone-else", IDLE_STATUS);
    const spoofed = await harness.coordinator.delegateFromTool({ prompt: "Review.", parentTaskId: "someone-else" }, caller);
    expect(spoofed).toMatchObject({ accepted: false, reason: "invalid-ownership" });
    expect(spoofed.message).toContain("calling task");
    const otherWorkspace = await harness.coordinator.delegateFromTool({ prompt: "Review.", parentWorkspaceId: "elsewhere" }, caller);
    expect(otherWorkspace).toMatchObject({ accepted: false, reason: "invalid-ownership" });
    expect(harness.runTaskCalls).toHaveLength(0);
    // Ids are optional: the grant fills the task, its workspace and the project path.
    const granted = await harness.coordinator.delegateFromTool({ prompt: "Review.", access: "read-only" }, caller);
    expect(granted).toMatchObject({ accepted: true, child: { parentTaskId: PARENT_TASK, delegatedWorkspaceId: PARENT_WORKSPACE } });
  });

  test("a subagent cannot start subagents of its own", async () => {
    const harness = createHarness({ parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}) });
    const child = await harness.coordinator.delegateFromTool(toolInput({ access: "read-only", wait: false }));
    const childTaskId = child.child!.delegatedTaskId;
    harness.statusByTaskId.set(childTaskId, IDLE_STATUS);
    const nested = await harness.coordinator.delegateFromTool({ prompt: "Go deeper." }, { taskId: childTaskId, workspaceId: PARENT_WORKSPACE });
    expect(nested).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(nested.message).toContain("cannot start subagents");
    // A delegation still starting its turn has no turn id yet: any turn in the task counts as its turn.
    const starting = await harness.coordinator.delegateFromTool({ prompt: "Go deeper." }, { taskId: childTaskId, workspaceId: PARENT_WORKSPACE, turnId: "some-turn" });
    expect(starting).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(starting.message).toContain("cannot start subagents");
    expect(harness.runTaskCalls).toHaveLength(1);
  });

  test("a follow-up turn stays one level deep, also while it is starting and the delegation still reads waiting", async () => {
    type Response = Awaited<ReturnType<ReturnType<typeof createHarness>["coordinator"]["delegateFromTool"]>>;
    let calls = 0;
    let beforeStart: Response | undefined;
    let afterStart: Response | undefined;
    let ledgerError: Response | undefined;
    let harness: ReturnType<typeof createHarness>;
    harness = createHarness({ realPolicy: true, runTask: async (args) => {
      const turnId = `turn-${++calls}`;
      if (calls === 2) {
        const caller = { taskId: args.taskId, workspaceId: PARENT_WORKSPACE };
        // The follow-up's turn runs, but its id is not on the ledger yet.
        beforeStart = await harness.coordinator.delegateFromTool({ prompt: "Go deeper.", access: "read-only", provider: "codex", wait: false }, { ...caller, turnId });
        args.onStarted?.(turnId);
        afterStart = await harness.coordinator.delegateFromTool({ prompt: "Go deeper.", access: "read-only", provider: "codex", wait: false }, { ...caller, turnId });
        const listByOwnedTask = harness.store.listAggregatesByOwnedTask.bind(harness.store);
        harness.store.listAggregatesByOwnedTask = () => { throw new Error("ledger unavailable"); };
        ledgerError = await harness.coordinator.delegateFromTool({ prompt: "Go deeper.", access: "read-only", provider: "codex", wait: false }, { ...caller, turnId: "user-turn" });
        harness.store.listAggregatesByOwnedTask = listByOwnedTask;
        return { turnId };
      }
      args.onStarted?.(turnId);
      return { turnId };
    } });
    const child = await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", access: "read-only", lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    expect((await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" }))?.phase).toBe("waiting");
    const follow = await harness.coordinator.followUp({ parentTaskId: PARENT_TASK, delegationKey: "review-docs", prompt: "And the tests?", permissionProfile: "guided",
      expected: { delegatedTaskId: child.child!.delegatedTaskId, delegatedWorkspaceId: child.child!.delegatedWorkspaceId, attempt: 1 } });
    expect(follow.accepted).toBe(true);
    await harness.coordinator.waitForInFlight();
    expect(beforeStart).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(beforeStart?.message).toContain("cannot start subagents");
    expect(afterStart).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(afterStart?.message).toContain("cannot start subagents");
    // A ledger that cannot be read starts nothing and says why, instead of calling the caller a subagent.
    expect(ledgerError).toMatchObject({ accepted: false, reason: "invalid-state" });
    expect(ledgerError?.message).not.toContain("cannot start subagents");
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("the delegated turn stays one level deep, while the user's own later turn in that task may delegate", async () => {
    const harness = createHarness({ realPolicy: true, parentDefaults: { providerId: "codex" }, runTask: async (args) => {
      const turnId = `turn-${args.taskId}`;
      args.onStarted?.(turnId);
      return { turnId, responseText: "done" };
    } });
    const child = await harness.coordinator.delegateFromTool({ prompt: "Review the parser.", access: "read-only" }, { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE });
    expect(child).toMatchObject({ accepted: true, child: { phase: "completed" } });
    const childTaskId = child.child!.delegatedTaskId;
    const delegatedTurnId = child.child!.delegatedTurnId!;
    expect(delegatedTurnId).toBe(`turn-${childTaskId}`);
    harness.statusByTaskId.set(childTaskId, IDLE_STATUS);
    const fromDelegatedTurn = await harness.coordinator.delegateFromTool({ prompt: "Go deeper.", access: "read-only" }, { taskId: childTaskId, workspaceId: PARENT_WORKSPACE, turnId: delegatedTurnId });
    expect(fromDelegatedTurn).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(fromDelegatedTurn.message).toContain("cannot start subagents");
    // A caller that cannot name its turn is treated as the delegation's.
    const unnamed = await harness.coordinator.delegateFromTool({ prompt: "Go deeper.", access: "read-only" }, { taskId: childTaskId, workspaceId: PARENT_WORKSPACE });
    expect(unnamed).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(harness.runTaskCalls).toHaveLength(1);
    // The user later runs their own turn (or their own agent run) in the task the delegation created.
    const fromUserTurn = await harness.coordinator.delegateFromTool({ prompt: "Review the fix.", access: "read-only" }, { taskId: childTaskId, workspaceId: PARENT_WORKSPACE, turnId: "user-turn", agentRunId: "user-run" });
    expect(fromUserTurn).toMatchObject({ accepted: true, child: { parentTaskId: childTaskId, phase: "completed" } });
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("two read-only subagents on Claude and Codex run in parallel in one workspace and answer inline", async () => {
    let live = 0;
    let peak = 0;
    const harness = createHarness({ realPolicy: true, parentDefaults: { providerId: "claude-code" }, runTask: async (args) => {
      live += 1; peak = Math.max(peak, live);
      await new Promise((resolve) => setTimeout(resolve, 20));
      live -= 1;
      const turnId = `turn-${args.taskId}`;
      args.onStarted?.(turnId);
      return { turnId, responseText: `answer from ${(args as { providerId?: string }).providerId}` };
    } });
    const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };
    const [claude, codex] = await Promise.all([
      harness.coordinator.delegateFromTool({ prompt: "Review the parser.", access: "read-only" }, caller),
      harness.coordinator.delegateFromTool({ prompt: "Review the parser.", access: "read-only", provider: "codex" }, caller),
    ]);
    expect(peak).toBe(2);
    expect(claude).toMatchObject({ accepted: true, message: null, child: { phase: "completed", delegatedWorkspaceId: PARENT_WORKSPACE, result: "answer from claude-code" } });
    expect(codex).toMatchObject({ accepted: true, child: { phase: "completed", delegatedWorkspaceId: PARENT_WORKSPACE, result: "answer from codex" } });
    // The same answers are on the list the next turn reads.
    const listed = await harness.coordinator.list({ parentTaskId: PARENT_TASK, includeFinished: true });
    expect(listed.map((child) => child.result).sort()).toEqual(["answer from claude-code", "answer from codex"]);
  });

  test("a wait that ends first leaves the subagent running and says where the answer goes", async () => {
    const harness = createHarness({ parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}) });
    const response = await harness.coordinator.delegateFromTool({ prompt: "Slow review.", access: "read-only", wait: 1 }, { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE });
    expect(response).toMatchObject({ accepted: true, child: { phase: "running" } });
    expect(response.message).toContain("Subagent results");
  });

  test("a writing subagent does not wait unless asked", async () => {
    const harness = createHarness({ parentDefaults: { providerId: "codex" }, runTask: () => new Promise(() => {}) });
    const started = Date.now();
    const response = await harness.coordinator.delegateFromTool({ prompt: "Fix it." }, { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE });
    expect(response).toMatchObject({ accepted: true, message: null });
    expect(Date.now() - started).toBeLessThan(500);
  });

  test("outside a Stave turn the ids are still required", async () => {
    const harness = createHarness({ parentDefaults: { providerId: "codex" } });
    expect(await harness.coordinator.delegateFromTool({ prompt: "Review." })).toMatchObject({ accepted: false, reason: "invalid-request" });
  });

  test("an unknown parent provider asks for one instead of guessing", async () => {
    const harness = createHarness({ parentDefaults: null });
    const response = await harness.coordinator.delegateFromTool(toolInput());
    expect(response).toMatchObject({ accepted: false, reason: "invalid-request" });
    expect(response.message).toContain("Name a provider");
    expect((await harness.coordinator.delegateFromTool(toolInput({ provider: "codex" }))).accepted).toBe(true);
  });
});

test("a retry asks for the access and inherited effort the delegation was created with", async () => {
  let attempts = 0;
  const harness = createHarness({
    realPolicy: true,
    parentDefaults: { providerId: "codex", effort: "xhigh" },
    runTask: async () => {
      if (++attempts === 1) throw new Error("Provider exploded");
      return { turnId: `turn-${attempts}` };
    },
  });
  const created = await harness.coordinator.delegateFromTool({
    repositoryPath: REPOSITORY_PATH, parentWorkspaceId: PARENT_WORKSPACE, parentTaskId: PARENT_TASK,
    prompt: "Research the flaky test.", access: "read-only",
  });
  await harness.coordinator.waitForInFlight();
  const failed = await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: created.child!.delegationKey });
  expect(failed?.phase).toBe("failed");
  // Renewed parent permissions do not reach the retry: the store pins it, and the request repeats it.
  const retried = await harness.coordinator.retry({
    repositoryPath: REPOSITORY_PATH, parentWorkspaceId: PARENT_WORKSPACE, parentTaskId: PARENT_TASK,
    delegationKey: created.child!.delegationKey, prompt: "Try again.",
    expected: { delegatedTaskId: failed!.delegatedTaskId, delegatedWorkspaceId: failed!.delegatedWorkspaceId, attempt: failed!.attempt },
  });
  expect(retried.accepted).toBe(true);
  await harness.coordinator.waitForInFlight();
  expect(harness.policyCalls.at(-1)).toMatchObject({ access: "read-only" });
  expect(harness.runTaskCalls[1]).toMatchObject({ effort: "xhigh", permissionPolicy: { access: "read-only", options: { codexFileAccess: "read-only", codexApprovalPolicy: "never" } } });
});

describe("review workspace provenance", () => {
  test("discards a fingerprint requested for an attempt that was retried during the read", async () => {
    let holdRead = false;
    let readStarted!: () => void;
    let releaseRead!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    const released = new Promise<void>((resolve) => { releaseRead = resolve; });
    let turns = 0;
    const harness = createHarness({
      readWorkspaceRevision: async () => {
        if (holdRead) { holdRead = false; readStarted(); await released; }
        return { status: "known", revision: "same" };
      },
      runTask: async () => {
        if (++turns === 1) throw new Error("provider unavailable");
        return { turnId: "retry-turn" };
      },
    });
    const key = "stave-review-retried";
    await harness.coordinator.delegate(delegateArgs({ delegationKey: key, access: "read-only" }));
    await harness.coordinator.waitForInFlight();
    const child = (await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: key }))!;
    const expected = { delegatedTaskId: child.delegatedTaskId, delegatedWorkspaceId: child.delegatedWorkspaceId, attempt: child.attempt };
    holdRead = true;
    const checking = harness.coordinator.reviewRevision({ parentTaskId: PARENT_TASK, delegationKey: key, expected });
    await started;
    expect((await harness.coordinator.retry({ repositoryPath: REPOSITORY_PATH, parentWorkspaceId: PARENT_WORKSPACE,
      parentTaskId: PARENT_TASK, delegationKey: key, prompt: "Retry the review.", expected })).accepted).toBe(true);
    await harness.coordinator.waitForInFlight();
    releaseRead();
    expect(await checking).toBeNull();
  });

  test("records review boundaries durably and detects later edits without using the selected workspace", async () => {
    let revision = "before";
    const paths: string[] = [];
    const harness = createHarness({ readWorkspaceRevision: async (cwd) => {
      paths.push(cwd); return { status: "known", revision };
    } });
    const key = "stave-review-provenance";
    await harness.coordinator.delegate(delegateArgs({ delegationKey: key, access: "read-only" }));
    await harness.coordinator.waitForInFlight();
    const child = (await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: key }))!;
    const args = { parentTaskId: PARENT_TASK, delegationKey: key, expected: {
      delegatedTaskId: child.delegatedTaskId, delegatedWorkspaceId: child.delegatedWorkspaceId,
      attempt: child.attempt, phase: child.phase,
    } };
    expect(await harness.coordinator.reviewRevision(args)).toEqual({
      source: { status: "known", revision: "before" }, completed: { status: "known", revision: "before" },
      current: { status: "known", revision: "before" },
    });
    revision = "edited";
    const restarted = harness.restart();
    expect(await restarted.reviewRevision(args)).toEqual({
      source: { status: "known", revision: "before" }, completed: { status: "known", revision: "before" },
      current: { status: "known", revision: "edited" },
    });
    expect(paths.every((cwd) => cwd === `${REPOSITORY_PATH}/.stave/workspaces/parent`)).toBe(true);
    expect(await restarted.reviewRevision({ ...args, expected: { ...args.expected, delegatedWorkspaceId: "other" } })).toBeNull();
  });

  test("changes during review and unknown fingerprints never establish unchanged work", async () => {
    let revision = "start";
    const harness = createHarness({ readWorkspaceRevision: async () => ({ status: "known", revision }),
      runTask: async () => { revision = "end"; return { turnId: "review-turn" }; } });
    const key = "stave-review-changing";
    await harness.coordinator.delegate(delegateArgs({ delegationKey: key, access: "read-only" }));
    await harness.coordinator.waitForInFlight();
    const child = (await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: key }))!;
    const args = { parentTaskId: PARENT_TASK, delegationKey: key, expected: {
      delegatedTaskId: child.delegatedTaskId, delegatedWorkspaceId: child.delegatedWorkspaceId, attempt: child.attempt,
    } };
    expect(await harness.coordinator.reviewRevision(args)).toMatchObject({
      source: { status: "known", revision: "start" }, completed: { status: "known", revision: "end" },
    });
    const unavailable = createHarness();
    await unavailable.coordinator.delegate(delegateArgs({ delegationKey: key, access: "read-only" }));
    await unavailable.coordinator.waitForInFlight();
    const oldChild = (await unavailable.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: key }))!;
    expect(await unavailable.coordinator.reviewRevision({ ...args, expected: {
      delegatedTaskId: oldChild.delegatedTaskId, delegatedWorkspaceId: oldChild.delegatedWorkspaceId, attempt: oldChild.attempt,
    } })).toMatchObject({ source: { status: "unknown" }, completed: { status: "unknown" }, current: { status: "unknown" } });
  });
});

describe("delegation provider from the agent", () => {
  const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };
  const applyAgent = async (args: DelegateTaskArgs) => ({ ok: true as const, args, agentContentHash: "agent-hash" });
  const hold = () => new Promise<never>(() => {});

  test("a Fixed agent runs on its own provider instead of the parent's", async () => {
    const harness = createHarness({
      parentDefaults: { providerId: "claude-code" },
      readAgentModel: () => ({ mode: "fixed", providerId: "codex", model: "gpt-6.1-sol" }),
      applyAgent,
      runTask: hold,
    });
    const response = await harness.coordinator.delegateFromTool(
      { prompt: "Fix the parser.", agentConfigId: "fixer", lifecycle: "one-turn", access: "read-only", wait: false },
      caller,
    );
    expect(response.accepted).toBe(true);
    expect(harness.runTaskCalls[0]!.providerId).toBe("codex");
  });

  test("a provider that contradicts a Fixed agent is refused", async () => {
    const harness = createHarness({
      parentDefaults: { providerId: "claude-code" },
      readAgentModel: () => ({ mode: "fixed", providerId: "codex" }),
      applyAgent,
      runTask: hold,
    });
    const response = await harness.coordinator.delegateFromTool(
      { prompt: "Fix the parser.", agentConfigId: "fixer", provider: "claude-code", lifecycle: "one-turn", wait: false },
      caller,
    );
    expect(response).toMatchObject({ accepted: false, reason: "agent-refused" });
    expect(response.message).toContain("fixed to codex");
    expect(harness.runTaskCalls).toHaveLength(0);
  });

  test("an Auto agent preferring the other provider runs opposite the parent", async () => {
    const harness = createHarness({
      parentDefaults: { providerId: "codex" },
      readAgentModel: () => ({ mode: "auto", taskClass: "review", preferredProvider: "alternate-provider" }),
      applyAgent,
      runTask: hold,
    });
    await harness.coordinator.delegateFromTool(
      { prompt: "Review the diff.", agentConfigId: "reviewer", lifecycle: "one-turn", access: "read-only", wait: false },
      caller,
    );
    expect(harness.runTaskCalls[0]!.providerId).toBe("claude-code");
  });

  test("a preferred provider that cannot run here falls back to the parent's", async () => {
    const checked: string[] = [];
    const harness = createHarness({
      parentDefaults: { providerId: "claude-code" },
      readAgentModel: () => ({ mode: "auto", taskClass: "review", preferredProvider: "alternate-provider" }),
      isProviderAvailable: async (providerId) => { checked.push(providerId); return false; },
      applyAgent,
      runTask: hold,
    });
    await harness.coordinator.delegateFromTool(
      { prompt: "Review the diff.", agentConfigId: "reviewer", lifecycle: "one-turn", access: "read-only", wait: false },
      caller,
    );
    expect(checked).toEqual(["codex"]);
    expect(harness.runTaskCalls[0]!.providerId).toBe("claude-code");
  });

  test("an explicit provider is not checked or swapped", async () => {
    const checked: string[] = [];
    const harness = createHarness({
      parentDefaults: { providerId: "claude-code" },
      isProviderAvailable: async (providerId) => { checked.push(providerId); return false; },
      runTask: hold,
    });
    await harness.coordinator.delegateFromTool(
      { prompt: "Check the parser.", provider: "codex", lifecycle: "one-turn", access: "read-only", wait: false },
      caller,
    );
    expect(checked).toEqual([]);
    expect(harness.runTaskCalls[0]!.providerId).toBe("codex");
  });

  test("an agent's task class follows the strength table when it has no preference", async () => {
    const harness = createHarness({
      parentDefaults: { providerId: "claude-code" },
      readAgentModel: () => ({ mode: "auto", taskClass: "review" }),
      resolveDelegationStrengths: async () => ({ review: "codex" }),
      isProviderAvailable: async () => true,
      applyAgent,
      runTask: hold,
    });
    await harness.coordinator.delegateFromTool(
      { prompt: "Review the diff.", agentConfigId: "reviewer", lifecycle: "one-turn", access: "read-only", wait: false },
      caller,
    );
    expect(harness.runTaskCalls[0]!.providerId).toBe("codex");
  });

  test("a delegation without a saved agent ignores the strength table", async () => {
    let asked = false;
    const harness = createHarness({
      parentDefaults: { providerId: "claude-code" },
      resolveDelegationStrengths: async () => { asked = true; return { review: "codex" }; },
      runTask: hold,
    });
    await harness.coordinator.delegateFromTool(
      { prompt: "Review the diff.", lifecycle: "one-turn", access: "read-only", wait: false },
      caller,
    );
    expect(asked).toBe(false);
    expect(harness.runTaskCalls[0]!.providerId).toBe("claude-code");
  });

  test("tool delegation applies the agent workspace default before admission and preserves explicit choices", async () => {
    const harness = createHarness({
      parentDefaults: { providerId: "claude-code" },
      applyAgent: async (args) => ({ ...await applyAgent(args), workspaceMode: "same-workspace" as const }),
      runTask: hold,
    });
    const request = { prompt: "Validate the change.", agentConfigId: "shipper", lifecycle: "one-turn" as const, wait: false as const };
    const first = await harness.coordinator.delegateFromTool(request, caller);
    expect(first.accepted).toBe(true);
    expect(harness.createWorkspaceCalls).toHaveLength(0);
    expect(first.child?.delegatedWorkspaceId).toBe(PARENT_WORKSPACE);
    const second = await harness.coordinator.delegateFromTool({
      ...request, delegationKey: "isolated", workspace: { mode: "new-worktree", name: "isolated" },
    }, caller);
    expect(second.accepted).toBe(true);
    expect(harness.createWorkspaceCalls).toHaveLength(1);
  });

  test("the same call returns the same child, and two agents get two", async () => {
    const harness = createHarness({
      realPolicy: true,
      parentDefaults: { providerId: "claude-code" },
      readAgentModel: () => ({ mode: "auto", preferredProvider: "codex" }),
      applyAgent,
      runTask: hold,
    });
    const call = (agentConfigId: string) => harness.coordinator.delegateFromTool(
      { prompt: "Review the diff.", agentConfigId, lifecycle: "one-turn", access: "read-only", wait: false },
      caller,
    );
    const first = await call("reviewer");
    const again = await call("reviewer");
    const other = await call("auditor");
    expect(again.child!.delegatedTaskId).toBe(first.child!.delegatedTaskId);
    expect(other.child!.delegatedTaskId).not.toBe(first.child!.delegatedTaskId);
  });
});

describe("restart reconciliation never makes independent delegations wait on each other", () => {
  test("one parent's held child read delays neither another parent's list nor its own other children", async () => {
    const OTHER_PARENT = "parent-task-2";
    // Read-only children may share the parent's workspace.
    const harness = createHarness({ readOnly: true, runTask: () => new Promise<{ turnId: string }>(() => {}) });
    harness.statusByTaskId.set(OTHER_PARENT, IDLE_STATUS);
    const held = await harness.coordinator.delegate(delegateArgs({ delegationKey: "held-child" }));
    const done = await harness.coordinator.delegate(delegateArgs({ delegationKey: "done-child" }));
    const other = await harness.coordinator.delegate(delegateArgs({ parentTaskId: OTHER_PARENT, delegationKey: "other-child" }));
    expect([held, done, other].map((response) => response.accepted)).toEqual([true, true, true]);
    // After the restart, one child's task read does not come back; one finished while Stave was down; one still runs.
    const heldTaskId = held.child!.delegatedTaskId;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const read = harness.host.getTaskStatus;
    harness.host.getTaskStatus = async (args) => { if (args.taskId === heldTaskId) await gate; return read(args); };
    harness.statusByTaskId.set(done.child!.delegatedTaskId, { ok: true, activeTurnId: null, latestTurnId: "turn-done",
      latestTurnCompletedAt: "2026-08-10T01:00:00.000Z", latestTurnError: null });
    harness.statusByTaskId.set(other.child!.delegatedTaskId, { ...IDLE_STATUS, activeTurnId: "turn-live" });
    const restarted = harness.restart();

    // The other parent lists its children at once, its running child still running.
    let listed = false;
    const otherList = restarted.list({ parentTaskId: OTHER_PARENT }).then((rows) => { listed = true; return rows; });
    for (let attempt = 0; attempt < 100 && !listed; attempt += 1) await Bun.sleep(5);
    expect(listed).toBe(true);
    expect((await otherList).map((row) => [row.delegationKey, row.phase])).toEqual([["other-child", "running"]]);
    // The held parent's other child settles while its sibling's read is still out.
    const ownList = restarted.list({ parentTaskId: PARENT_TASK });
    const doneStep = () => harness.store.getAggregate({ runId: done.child!.runId, stepId: done.child!.stepId })?.step.status;
    for (let attempt = 0; attempt < 100 && doneStep() !== "completed"; attempt += 1) await Bun.sleep(5);
    expect(doneStep()).toBe("completed");

    release();
    harness.statusByTaskId.set(heldTaskId, { ...IDLE_STATUS, activeTurnId: "turn-held" });
    expect((await ownList).map((row) => [row.delegationKey, row.phase]).sort()).toEqual([["done-child", "completed"], ["held-child", "running"]]);
  });

  /**
   * Parent A's same-workspace writer outlived a restart unread (its host was not
   * up yet), then finished; A asks for nothing afterwards. Parent C's writer in
   * its own worktree has a task read that never comes back.
   */
  const restartWithAnotherParentsWriter = async (writerStatus: TaskStatus) => {
    const harness = createHarness({ realPolicy: true, runTask: () => new Promise<{ turnId: string }>(() => {}) });
    for (const parent of ["parent-task-2", "parent-task-3"]) harness.statusByTaskId.set(parent, IDLE_STATUS);
    const writer = await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", delegationKey: "writer-a" }));
    const elsewhere = await harness.coordinator.delegate(delegateArgs({ parentTaskId: "parent-task-3", providerId: "claude-code",
      delegationKey: "writer-c", workspace: { mode: "new-worktree", name: "writer-c" } }));
    expect([writer.accepted, elsewhere.accepted]).toEqual([true, true]);
    const restarted = harness.restart();
    harness.setHostUnavailable(true);
    expect(await restarted.reconcile()).toEqual({ reconciled: 0, deferred: 2 });
    harness.setHostUnavailable(false);
    harness.statusByTaskId.set(writer.child!.delegatedTaskId, writerStatus);
    const read = harness.host.getTaskStatus;
    harness.host.getTaskStatus = (args) => args.taskId === elsewhere.child!.delegatedTaskId ? new Promise(() => {}) : read(args);
    const step = (child: typeof writer) => harness.store.getAggregate({ runId: child.child!.runId, stepId: child.child!.stepId })?.step.status;
    return { harness, restarted, step: () => step(writer), elsewhereStep: () => step(elsewhere) };
  };

  test("another parent's writer that finished across a restart no longer refuses a writer in its workspace", async () => {
    const { harness, restarted, step, elsewhereStep } = await restartWithAnotherParentsWriter({ ok: true, activeTurnId: null,
      latestTurnId: "turn-a", latestTurnCompletedAt: "2026-08-10T01:00:00.000Z", latestTurnError: null });
    const next = await restarted.delegate(delegateArgs({ parentTaskId: "parent-task-2", providerId: "claude-code", delegationKey: "writer-b" }));
    expect(next).toMatchObject({ accepted: true, child: { delegatedWorkspaceId: PARENT_WORKSPACE } });
    expect(step()).toBe("completed");
    // Only the conflicting row was read again; parent C's unanswered child was left alone.
    expect(elsewhereStep()).toBe("running");
    expect(harness.runTaskCalls).toHaveLength(3);
  });

  test("another parent's writer still running across a restart keeps refusing one in its workspace", async () => {
    const { restarted, step } = await restartWithAnotherParentsWriter({ ...IDLE_STATUS, activeTurnId: "turn-a" });
    for (const attempt of [1, 2]) {
      const refused = await restarted.delegate(delegateArgs({ parentTaskId: "parent-task-2", providerId: "claude-code", delegationKey: `writer-b-${attempt}` }));
      expect(refused.reason).toBe("workspace-writer-busy");
    }
    expect(step()).toBe("running");
  });
});


describe("cascading delegated task stop", () => {
  test("stops each parent before descendants and leaves ended children untouched", async () => {
    const harness = createHarness();
    const parent = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const child = await harness.coordinator.delegate(delegateArgs({ parentTaskId: parent.child!.delegatedTaskId, delegationKey: "nested", lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const ended = await harness.coordinator.delegate(delegateArgs({ parentTaskId: parent.child!.delegatedTaskId, delegationKey: "ended-child" }));
    await harness.coordinator.waitForInFlight();
    expect(ended.child).not.toBeNull();
    const result = await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
    expect(result.accepted).toBe(true);
    expect(harness.stopTaskCalls.map((call) => call.taskId)).toEqual([parent.child!.delegatedTaskId, child.child!.delegatedTaskId]);
    expect((await harness.coordinator.get({ parentTaskId: parent.child!.delegatedTaskId, delegationKey: "ended-child" }))?.phase).toBe("completed");
  });
  test("a refused descendant is reported while its sibling and parent still stop", async () => {
    let refused = "";
    const harness = createHarness({ canStopTask: async ({ taskId }) => taskId !== refused });
    const parent = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const first = await harness.coordinator.delegate(delegateArgs({ parentTaskId: parent.child!.delegatedTaskId, delegationKey: "first-child", lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    refused = first.child!.delegatedTaskId;
    const sibling = await harness.coordinator.delegate(delegateArgs({ parentTaskId: parent.child!.delegatedTaskId, delegationKey: "second-child", lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const result = await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
    expect(result.accepted).toBe(true);
    expect(result.message).toContain("managed by Tars");
    expect(harness.stopTaskCalls.map((call) => call.taskId)).toEqual([parent.child!.delegatedTaskId, sibling.child!.delegatedTaskId]);
  });
  test("a failed host stop is reported after the durable close", async () => {
    const harness = createHarness();
    const child = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    harness.host.stopTask = async () => { throw new Error("host stop unavailable"); };
    const result = await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
    expect(result.accepted).toBe(true);
    expect(result.message).toContain(`${child.child!.delegatedTaskId}: Error: host stop unavailable`);
    expect(result.child?.phase).toBe("completed");
    expect((await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" }))?.phase).toBe("completed");
  });
  test("a Tars-owned child refuses direct stop before changing its ledger", async () => {
    const harness = createHarness({ canStopTask: async () => false });
    const child = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const result = await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
    expect(result.accepted).toBe(false);
    expect(result.message).toBe("managed by Tars");
    expect(harness.stopTaskCalls).toEqual([]);
    expect((await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" }))?.phase).toBe("waiting");
    expect(child.child).not.toBeNull();
  });
});


test("stopping a cancelled delegation is an accepted duplicate without stopping again", async () => {
  const harness = createHarness();
  await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
  await harness.coordinator.waitForInFlight();
  const args = { parentTaskId: PARENT_TASK, delegationKey: "review-docs" };
  await harness.coordinator.stop(args);
  const calls = harness.stopTaskCalls.length;
  const result = await harness.coordinator.stop(args);
  expect(result.accepted).toBe(true);
  expect(result.duplicate).toBe(true);
  expect(result.child?.phase).toBe("completed");
  expect(harness.stopTaskCalls).toHaveLength(calls);
});

test("a stopping intermediate parent cannot delegate again while descendants stop", async () => {
  const harness = createHarness();
  const parent = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
  await harness.coordinator.waitForInFlight();
  const parentId = parent.child!.delegatedTaskId;
  await harness.coordinator.delegate(delegateArgs({ parentTaskId: parentId, delegationKey: "nested", lifecycle: "detached" }));
  await harness.coordinator.waitForInFlight();
  let attempted = false;
  let lateResult: { accepted: boolean; reason?: string | null } | undefined;
  harness.host.stopTask = async ({ taskId }) => {
    if (taskId === parentId) {
      attempted = true;
      const result = await harness.coordinator.delegate(delegateArgs({ parentTaskId: parentId, delegationKey: "late-child", lifecycle: "detached" }));
      lateResult = result;
    }
  };
  await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
  expect(attempted).toBe(true);
  expect(lateResult?.accepted).toBe(false);
  expect(lateResult?.reason).toBe("invalid-state");
});

describe("global turn admission during a delegate wait", () => {
  const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };

  test("with one slot, the wait returns at its deadline and a parent that then times out leaves no slot held", async () => {
    // The real host gate: one slot. The parent holds it until its wait suspends it.
    const gate = createTurnAdmission({ limit: () => 1, save: () => {} });
    await gate.acquire({ turnId: "parent-turn", taskId: PARENT_TASK, priority: "user" });
    let child: Promise<void> | null = null;
    const harness = createHarness({
      parentDefaults: { providerId: "codex" },
      // The child takes the freed slot and keeps it longer than the parent's wait.
      runTask: () => { child = gate.acquire({ turnId: "child-turn", taskId: "child", priority: "automatic" }); return new Promise(() => {}); },
      admissionWait: (args) => gate.wait(args.taskId, args.waiting),
    });
    const started = Date.now();
    const response = await harness.coordinator.delegateFromTool({ prompt: "Fix the parser.", wait: 1 }, caller);
    const elapsed = Date.now() - started;
    expect(response.accepted).toBe(true);
    // The documented wait is one second; taking the slot back never holds the tool call past it.
    expect(elapsed).toBeLessThan(2_500);
    await child;
    expect(gate.snapshot().running).toEqual(["child-turn"]);
    expect(gate.snapshot().queued.map((row) => row.turnId)).toEqual(["parent-turn"]);
    // The parent turn times out while its re-acquire still waits; its end releases that too.
    gate.release("parent-turn");
    expect(gate.snapshot().queued).toEqual([]);
    gate.release("child-turn");
    await gate.acquire({ turnId: "next-turn", taskId: "other", priority: "user" });
    expect(gate.snapshot().running).toEqual(["next-turn"]);
    gate.release("next-turn");
  }, 10_000);
});

describe("a detached helper whose turn ended", () => {
  const key = { parentTaskId: PARENT_TASK, delegationKey: "review-docs" };

  test("is finished: it stops counting as work, signals completion and frees its slot, while its turn still counts", async () => {
    let calls = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const harness = createHarness({ concurrencyLimit: 1, runTask: async (args) => {
      const turnId = `turn-${++calls}`;
      args.onStarted?.(turnId);
      if (calls === 1) await held;
      return { turnId, responseText: `ANSWER-${calls}` };
    } });
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    // Its turn runs: the helper is work in progress and holds the only slot.
    const running = (await harness.coordinator.get(key))!;
    expect(running.turnEndedAt).toBeUndefined();
    expect(isDelegatedTaskWorking(running)).toBe(true);
    expect(taskCompletionSignalOf(running)).toBeNull();
    expect(await harness.coordinator.delegate(delegateArgs({ delegationKey: "other", lifecycle: "detached" })))
      .toMatchObject({ accepted: true, child: { phase: "pending" } });

    release();
    await harness.coordinator.waitForInFlight();
    const finished = (await harness.coordinator.get(key))!;
    expect(finished).toMatchObject({ phase: "waiting", result: "ANSWER-1" });
    expect(finished.turnEndedAt).toBe(finished.resultAt);
    expect(isDelegatedTaskWorking(finished)).toBe(false);
    expect(taskCompletionSignalOf(finished)).toMatchObject({ status: "completed", completedAt: finished.turnEndedAt });
    // It stays open for a follow-up, and no longer holds the slot.
    expect(resolveDelegatedTaskControls(finished).canFollowUp).toBe(true);
    await harness.coordinator.processQueue();
    expect((await harness.coordinator.get({ parentTaskId: PARENT_TASK, delegationKey: "other" }))!.phase).not.toBe("pending");
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("counts as work again while a follow-up turn runs, and stopping that turn still cancels", async () => {
    let calls = 0;
    const harness = createHarness({ runTask: async (args) => {
      const turnId = `turn-${++calls}`;
      args.onStarted?.(turnId);
      if (calls === 2) await new Promise(() => {});
      return { turnId };
    } });
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const finished = (await harness.coordinator.get(key))!;
    expect(isDelegatedTaskWorking(finished)).toBe(false);
    const followed = await harness.coordinator.followUp({ ...key, prompt: "One more pass.",
      expected: { delegatedTaskId: finished.delegatedTaskId, delegatedWorkspaceId: finished.delegatedWorkspaceId, attempt: finished.attempt } });
    expect(followed.accepted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const working = (await harness.coordinator.get(key))!;
    expect(working).toMatchObject({ phase: "waiting", delegatedTurnId: "turn-2" });
    expect(working.turnEndedAt).toBeUndefined();
    expect(isDelegatedTaskWorking(working)).toBe(true);
    expect((await harness.coordinator.stop({ ...key, reason: "wrong direction" })).child).toMatchObject({ phase: "cancelled", reason: "wrong direction" });
    expect(harness.stopTaskCalls).toMatchObject([{ expectedTurnId: "turn-2" }]);
  });

  test("is recorded completed when its follow-up window ends, without a stop", async () => {
    let time = Date.parse("2026-11-20T12:00:00Z");
    const harness = createHarness({ now: () => new Date(time).toISOString(),
      runTask: async () => ({ turnId: "turn-1", responseText: "DONE" }) });
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    await harness.coordinator.waitForInFlight();
    const finished = (await harness.coordinator.get(key))!;

    time += DETACHED_FOLLOW_UP_WINDOW_MS - 1;
    const restarted = harness.restart();
    await restarted.reconcile();
    expect((await restarted.get(key))?.phase).toBe("waiting");

    time += 1;
    await restarted.reconcile();
    const completed = (await restarted.get(key))!;
    expect(completed).toMatchObject({ phase: "completed", result: "DONE", reason: null });
    // The same completion the parent already saw when the turn ended.
    expect(taskCompletionSignalOf(completed)).toEqual(taskCompletionSignalOf(finished));
    expect(harness.stopTaskCalls).toHaveLength(0);
    expect(await restarted.followUp({ ...key, prompt: "Too late.",
      expected: { delegatedTaskId: finished.delegatedTaskId, delegatedWorkspaceId: finished.delegatedWorkspaceId, attempt: finished.attempt } }))
      .toMatchObject({ accepted: false, reason: "invalid-state" });
  });
});

describe("a helper that cannot start yet waits in the queue", () => {
  const keyOf = (delegationKey: string) => ({ parentTaskId: PARENT_TASK, delegationKey });
  // Applies no agent snapshot, so admission refuses the supervised start itself once nothing holds it.
  const applyAgent = async (args: DelegateTaskArgs) => ({ ok: true as const, args, agentContentHash: "agent-hash" });
  /** A host whose turns end only when the test releases them, by task. */
  const heldTurns = () => {
    const releases = new Map<string, () => void>();
    return { releases, runTask: async (args: { taskId: string; onStarted?: (turnId: string) => void }) => {
      const turnId = `turn-${args.taskId}`;
      args.onStarted?.(turnId);
      await new Promise<void>((resolve) => { releases.set(args.taskId, resolve); });
      return { turnId };
    } };
  };

  test("queued helpers start in the order they were queued as slots free up, also after a restart", async () => {
    const turns = heldTurns();
    const harness = createHarness({ readOnly: true, concurrencyLimit: 1, runTask: turns.runTask });
    const first = await harness.coordinator.delegate(delegateArgs({ delegationKey: "one" }));
    const second = await harness.coordinator.delegate(delegateArgs({ delegationKey: "two", prompt: "Second." }));
    const third = await harness.coordinator.delegate(delegateArgs({ delegationKey: "three", prompt: "Third." }));
    expect([second.child?.phase, third.child?.phase]).toEqual(["pending", "pending"]);
    // Sending the same key again answers with the queued row; nothing is queued twice.
    expect(await harness.coordinator.delegate(delegateArgs({ delegationKey: "two", prompt: "Second." })))
      .toMatchObject({ accepted: true, duplicate: true, child: { phase: "pending" } });
    // The limit still holds: a pass over the queue starts nothing while the slot is taken.
    await harness.coordinator.processQueue();
    expect(harness.runTaskCalls).toHaveLength(1);
    // A queued helper is work the parent still waits for.
    expect(isDelegatedTaskWorking((await harness.coordinator.get(keyOf("two")))!)).toBe(true);

    // The process ends while both wait. The next one reads the queue back from the ledger.
    turns.releases.get(first.child!.delegatedTaskId)!();
    await harness.coordinator.waitForInFlight();
    const restarted = harness.restart();
    await restarted.reconcile();
    await restarted.processQueue();
    expect(harness.runTaskCalls).toHaveLength(2);
    expect(harness.runTaskCalls[1]).toMatchObject({ prompt: expect.stringContaining("Second.") });
    expect((await restarted.get(keyOf("two")))?.phase).toBe("running");
    expect((await restarted.get(keyOf("three")))?.phase).toBe("pending");

    turns.releases.get(second.child!.delegatedTaskId)!();
    await restarted.waitForInFlight();
    await restarted.processQueue();
    expect(harness.runTaskCalls[2]).toMatchObject({ prompt: expect.stringContaining("Third.") });
    expect((await restarted.get(keyOf("three")))?.phase).toBe("running");
  });

  test("a helper queued by the cap stays queued if usage runs out before its slot frees up", async () => {
    const turns = heldTurns();
    let exhausted = false;
    const harness = createHarness({ readOnly: true, concurrencyLimit: 1, runTask: turns.runTask, parentDefaults: { providerId: "codex" },
      readProviderUsage: async () => ({ "claude-code": { status: "headroom" }, codex: exhausted
        ? { status: "exhausted", resetsAt: "2026-11-01T05:00:00.000Z" } : { status: "headroom" } }) });
    const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };
    const start = (key: string) => harness.coordinator.delegateFromTool({
      delegationKey: key, prompt: key, access: "read-only", wait: false,
    }, caller);
    const first = await start("one");
    expect(await start("two")).toMatchObject({ accepted: true, child: { phase: "pending", reason: "Queued: waiting for a free helper slot." } });

    exhausted = true;
    turns.releases.get(first.child!.delegatedTaskId)!();
    await harness.coordinator.waitForInFlight();
    await harness.coordinator.processQueue();
    expect(await harness.coordinator.get(keyOf("two"))).toMatchObject({
      phase: "pending", reason: expect.stringContaining("account usage limit resets at"),
    });
    expect(harness.runTaskCalls).toHaveLength(1);

    exhausted = false;
    await harness.coordinator.processQueue();
    await harness.coordinator.processQueue();
    expect(await harness.coordinator.get(keyOf("two"))).toMatchObject({ phase: "running" });
    expect(harness.runTaskCalls).toHaveLength(2);
  });

  test("a request that arrives while others wait queues behind them even when a slot is free", async () => {
    const turns = heldTurns();
    const harness = createHarness({ readOnly: true, concurrencyLimit: 1, runTask: turns.runTask });
    const first = await harness.coordinator.delegate(delegateArgs({ delegationKey: "one" }));
    await harness.coordinator.delegate(delegateArgs({ delegationKey: "two", prompt: "Second." }));
    turns.releases.get(first.child!.delegatedTaskId)!();
    await harness.coordinator.waitForInFlight();
    const late = await harness.coordinator.delegate(delegateArgs({ delegationKey: "late", prompt: "Late." }));
    expect(late.child?.phase).toBe("pending");
    await harness.coordinator.processQueue();
    expect((await harness.coordinator.get(keyOf("two")))?.phase).toBe("running");
    expect((await harness.coordinator.get(keyOf("late")))?.phase).toBe("pending");
  });

  test("the tool call answers at once with why it is queued instead of waiting for an answer", async () => {
    const turns = heldTurns();
    const harness = createHarness({ readOnly: true, concurrencyLimit: 1, runTask: turns.runTask, parentDefaults: { providerId: "codex" } });
    const caller = { taskId: PARENT_TASK, workspaceId: PARENT_WORKSPACE };
    await harness.coordinator.delegateFromTool({ prompt: "First.", access: "read-only", wait: false }, caller);
    const queued = await harness.coordinator.delegateFromTool({ prompt: "Second.", access: "read-only" }, caller);
    expect(queued).toMatchObject({ accepted: true, child: { phase: "pending" } });
    expect(queued.message).toContain("Queued: waiting for a free helper slot.");
    expect(queued.message).toContain("Do not send it again");
  });

  test("a supervised helper waits for its paused run, shows why, and is dropped with the reason when it can no longer start", async () => {
    let hold: import("../src/lib/runs/delegated-task").DelegationQueueHold | null = { kind: "usage-limit", resetsAt: "2026-08-10T05:00:00.000Z" };
    const harness = createHarness({ readHelperHold: () => hold, readResourceRoot: () => "root-run", applyAgent });
    const queued = await harness.coordinator.delegate(delegateArgs({ delegationKey: "paused", lifecycle: "supervised", agentConfigId: "agent-1" }));
    expect(queued).toMatchObject({ accepted: true, child: { phase: "pending" } });
    expect(queued.child!.reason).toMatch(/^Queued: the provider limit resets at \d{2}:\d{2}/);
    // The reset time became unknown: the row says so.
    hold = { kind: "usage-limit", resetsAt: null };
    await harness.coordinator.processQueue();
    expect((await harness.coordinator.get(keyOf("paused")))?.reason).toBe("Queued: waiting for the provider limit to reset.");

    // The pause cleared, and admission refuses it for a reason waiting does not clear.
    hold = null;
    await harness.coordinator.processQueue();
    const dropped = (await harness.coordinator.get(keyOf("paused")))!;
    expect(dropped.phase).toBe("cancelled");
    expect(dropped.reason).toStartWith("Dropped from the queue: Supervised saved-Agent execution is unavailable.");
    expect(harness.runTaskCalls).toHaveLength(0);
  });

  test("a queued helper is dropped with a recorded reason when its parent's run ends, and a stop removes one without stopping a task", async () => {
    let root: string | null = "root-run";
    const harness = createHarness({ readHelperHold: () => ({ kind: "run-paused" }), readResourceRoot: () => root, applyAgent });
    await harness.coordinator.delegate(delegateArgs({ delegationKey: "ends", lifecycle: "supervised", agentConfigId: "agent-1" }));
    await harness.coordinator.delegate(delegateArgs({ delegationKey: "stopped", lifecycle: "supervised", agentConfigId: "agent-1", prompt: "Other." }));
    expect((await harness.coordinator.get(keyOf("ends")))?.reason).toBe("Queued: waiting for the paused run to resume.");
    expect(await harness.coordinator.stop({ ...keyOf("stopped"), reason: "not needed" })).toMatchObject({ accepted: true, child: { phase: "cancelled", reason: "not needed" } });
    expect(harness.stopTaskCalls).toHaveLength(0);

    root = null;
    await harness.coordinator.processQueue();
    expect(await harness.coordinator.get(keyOf("ends"))).toMatchObject({ phase: "cancelled", reason: "Dropped from the queue: the run ended before this could go ahead." });
    const receipts = harness.store.listReceipts({ runId: (await harness.coordinator.get(keyOf("ends")))!.runId });
    expect(receipts.at(-1)).toMatchObject({ type: "cancelled", detail: { code: "delegation-queue-dropped" } });
    expect(harness.runTaskCalls).toHaveLength(0);
  });
});

test("a parent stop invalidates admissions still checking usage, even after the stop returns", async () => {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let pause = false;
  const harness = createHarness({ dailyUsageLimit: async () => {
    if (pause) {
      entered.resolve();
      await resume.promise;
    }
    return null;
  } });
  const parent = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
  await harness.coordinator.waitForInFlight();
  const parentTaskId = parent.child!.delegatedTaskId;
  pause = true;
  const pending = harness.coordinator.delegate(delegateArgs({ parentTaskId, delegationKey: "late" }));
  await entered.promise;
  const stopped = await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
  resume.resolve();
  expect(stopped.accepted).toBe(true);
  expect(await pending).toMatchObject({ accepted: false, message: "parent-stopping" });
  await harness.coordinator.waitForInFlight();
  expect(harness.runTaskCalls).toHaveLength(1);
  expect(await harness.coordinator.list({ parentTaskId })).toEqual([]);
});

test("a parent stop archives the unclaimed child checkout returned by an in-flight creation", async () => {
  const created = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const archive = mock(async (_workspace: CreatedDelegatedTaskWorkspace) => true);
  const harness = createHarness({ archiveUnclaimedWorkspace: archive });
  const parent = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
  await harness.coordinator.waitForInFlight();
  const create = harness.host.createWorkspace;
  harness.host.createWorkspace = async (args) => {
    const workspace = await create(args);
    created.resolve();
    await resume.promise;
    return workspace;
  };
  const pending = harness.coordinator.delegate(delegateArgs({
    parentTaskId: parent.child!.delegatedTaskId, delegationKey: "late-checkout",
    workspace: { mode: "new-worktree", name: "late-checkout" },
  }));
  await created.promise;
  const stopped = await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
  resume.resolve();
  expect(stopped.accepted).toBe(true);
  expect(await pending).toMatchObject({ accepted: false, child: null, message: "parent-stopping" });
  expect(archive).toHaveBeenCalledTimes(1);
  expect(archive.mock.calls[0]?.[0]).toMatchObject({ branch: "late-checkout" });
  expect(harness.runTaskCalls).toHaveLength(1);
});

test("a late start after cancellation stops only the acknowledged turn", async () => {
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const harness = createHarness({ runTask: async (args) => {
    started.resolve();
    await resume.promise;
    args.onStarted?.("late-turn");
    return { turnId: "late-turn" };
  } });
  await harness.coordinator.delegate(delegateArgs());
  await started.promise;
  await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
  expect(harness.stopTaskCalls).toEqual([]);
  resume.resolve();
  await harness.coordinator.waitForInFlight();
  expect(harness.stopTaskCalls).toMatchObject([{ expectedTurnId: "late-turn" }]);
});

test("a start acknowledged during the ownership check is stopped by its new turn id", async () => {
  const checking = Promise.withResolvers<void>();
  const owned = Promise.withResolvers<boolean>();
  const ready = Promise.withResolvers<() => void>();
  const done = Promise.withResolvers<void>();
  const harness = createHarness({
    canStopTask: async () => {
      checking.resolve();
      return owned.promise;
    },
    runTask: async (args) => {
      ready.resolve(() => args.onStarted?.("acknowledged"));
      await done.promise;
      return { turnId: "acknowledged" };
    },
  });
  await harness.coordinator.delegate(delegateArgs());
  const acknowledge = await ready.promise;
  const stopping = harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
  await checking.promise;
  acknowledge();
  owned.resolve(true);
  expect((await stopping).accepted).toBe(true);
  done.resolve();
  await harness.coordinator.waitForInFlight();
  expect(harness.stopTaskCalls).toMatchObject([{ expectedTurnId: "acknowledged" }]);
});

test("cascade stop still reaches an active child older than a full page of ended siblings", async () => {
  const harness = createHarness();
  const parent = await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
  await harness.coordinator.waitForInFlight();
  const parentTaskId = parent.child!.delegatedTaskId;
  const older = { parentTaskId, delegationKey: "older-active" };
  await harness.coordinator.delegate(delegateArgs({ ...older, lifecycle: "detached" }));
  await harness.coordinator.waitForInFlight();
  for (let index = 0; index < DELEGATED_TASK_LIST_LIMIT; index++) {
    const sibling = await harness.coordinator.delegate(delegateArgs({ parentTaskId, delegationKey: "ended-" + index }));
    expect(sibling.accepted).toBe(true);
    await harness.coordinator.waitForInFlight();
  }
  expect((await harness.coordinator.list({ parentTaskId })).some(row => row.delegationKey === older.delegationKey)).toBe(false);
  await harness.coordinator.stop({ parentTaskId: PARENT_TASK, delegationKey: "review-docs" });
  expect((await harness.coordinator.get(older))?.phase).toBe("completed");
});
