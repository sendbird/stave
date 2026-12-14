import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { RunLedgerStore } from "../electron/persistence/run-ledger-store";
import {
  createDelegatedTaskCoordinator,
  type DelegatedTaskLedgerPort,
} from "../electron/main/runs/delegated-task-coordinator";
import {
  createDelegatedTaskHostPort,
  type DelegatedTaskTurnUpdate,
} from "../electron/main/runs/delegated-task-host-port";
import { RuntimeOptionsSchema } from "../electron/main/ipc/provider-runtime-schemas";
import { buildClaudeSystemPrompt } from "../electron/providers/claude-system-prompt";
import type { DelegateTaskArgs } from "../src/lib/runs/delegated-task";

/**
 * The production adapter between the coordinator and the task machinery. The
 * point under test: the MCP `run-task` action resolves at turn *start*, but a
 * delegation must settle at the turn's *end* — so the adapter has to hold
 * `runTask` open for the whole child turn. These tests drive the adapter over
 * a fake turn feed and assert through the coordinator's durable ledger rows,
 * which is where a premature settle would be visible.
 */

const REPOSITORY_PATH = "/tmp/stave";
const PARENT_WORKSPACE = "workspace-parent";
const PARENT_TASK = "parent-task-1";
const STOP_NOTICE = "Managed run stopped from Stave before completion.";

interface FakeTurn {
  workspaceId: string;
  taskId: string;
  turnId: string;
  completedAt: string | null;
  error: string | null;
  prompt: string;
  runtimeOptions?: Record<string, unknown>;
}

/** A miniature host: tasks, turns, and the persisted turn-update feed. */
function createFakeTaskBackend() {
  const listeners = new Set<(update: DelegatedTaskTurnUpdate) => void>();
  const turnsByTask = new Map<string, FakeTurn[]>();
  const knownTaskIds = new Set<string>([PARENT_TASK]);
  const stopTaskCalls: Array<{ workspaceId: string; taskId: string }> = [];
  const startedTurns: FakeTurn[] = [];
  let turnCounter = 0;

  const latestTurn = (taskId: string) => turnsByTask.get(taskId)?.at(-1) ?? null;
  const activeTurn = (taskId: string) => {
    const turn = latestTurn(taskId);
    return turn && !turn.completedAt ? turn : null;
  };

  const endTurn = (turn: FakeTurn, error: string | null) => {
    turn.completedAt = new Date().toISOString();
    turn.error = error;
    for (const listener of [...listeners]) {
      listener({
        workspaceId: turn.workspaceId,
        taskId: turn.taskId,
        turnId: turn.turnId,
        done: true,
      });
    }
  };

  return {
    stopTaskCalls,
    startedTurns,
    /** Resolves once the adapter has actually started turn N (1-based). */
    async waitForTurnStart(count: number) {
      for (let attempt = 0; attempt < 50 && startedTurns.length < count; attempt += 1) {
        await Bun.sleep(0);
      }
      if (startedTurns.length < count) {
        throw new Error(`turn ${count} never started`);
      }
      return startedTurns[count - 1]!;
    },
    endTurn(turnId: string, options: { error?: string | null } = {}) {
      const turn = startedTurns.find(
        (candidate) => candidate.turnId === turnId,
      );
      if (!turn || turn.completedAt) {
        throw new Error(`no active turn ${turnId}`);
      }
      endTurn(turn, options.error ?? null);
    },

    // ── DelegatedTaskHostPortDependencies ─────────────────────────────────────
    listKnownRepositories: async () => [
      {
        repositoryPath: REPOSITORY_PATH,
        workspaces: [
          {
            id: PARENT_WORKSPACE,
            path: `${REPOSITORY_PATH}/.stave/workspaces/parent`,
          },
        ],
      },
    ],
    createWorkspace: async (args: { repositoryPath: string; name: string }) => ({
      workspaceId: `workspace-${args.name}`,
      workspacePath: `${args.repositoryPath}/.stave/workspaces/${args.name}`,
      repositoryPath: args.repositoryPath,
      branch: args.name,
    }),
    getTaskStatus: async (args: { workspaceId: string; taskId: string }) => {
      if (!knownTaskIds.has(args.taskId)) {
        throw new Error(`Task not found: ${args.taskId}`);
      }
      const latest = latestTurn(args.taskId);
      return {
        activeTurnId: activeTurn(args.taskId)?.turnId ?? null,
        latestTurnId: latest?.turnId ?? null,
        latestTurnCompletedAt: latest?.completedAt ?? null,
        latestTurnError: latest?.error ?? null,
      };
    },
    startTaskTurn: async (args: { workspaceId: string; taskId: string; prompt: string; runtimeOptions?: Record<string, unknown> }) => {
      if (activeTurn(args.taskId)) {
        throw new Error(`Task already has an active turn: ${args.taskId}`);
      }
      knownTaskIds.add(args.taskId);
      turnCounter += 1;
      const turn: FakeTurn = {
        workspaceId: args.workspaceId,
        taskId: args.taskId,
        turnId: `turn-${turnCounter}`,
        completedAt: null,
        error: null,
        prompt: args.prompt,
        runtimeOptions: args.runtimeOptions,
      };
      const turns = turnsByTask.get(args.taskId) ?? [];
      turns.push(turn);
      turnsByTask.set(args.taskId, turns);
      startedTurns.push(turn);
      return { turnId: turn.turnId };
    },
    stopTask: async (args: { workspaceId: string; taskId: string }) => {
      stopTaskCalls.push({ ...args });
      const turn = activeTurn(args.taskId);
      if (turn) {
        endTurn(turn, STOP_NOTICE);
      }
      return { stopped: Boolean(turn) };
    },
    releaseTaskParent: async (_args: {
      workspaceId: string;
      taskId: string;
    }) => ({ released: true }),
    subscribeTaskTurnUpdated: (
      listener: (update: DelegatedTaskTurnUpdate) => void,
    ) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function createLedgerPort(store: RunLedgerStore): DelegatedTaskLedgerPort {
  return {
    getRunAggregate: (args) => store.getAggregate(args),
    claimRunStep: (args) => store.claimStep(args),
    markRunStepWaiting: (args) => store.markStepWaiting(args),
    completeRunStep: (args) => store.completeStep(args),
    failRunStep: (args) => store.failStep(args),
    cancelRunStep: (args) => store.cancelStep(args),
    interruptRunStep: (args) => store.interruptStep(args),
    setRunStepTarget: (args) => store.setStepTarget(args),
    listRunReceipts: (args) => store.listReceipts(args),
    listRunAggregatesByOrigin: (args) => store.listAggregatesByOrigin(args),
    listActiveRunAggregatesByStepKind: (args) =>
      store.listActiveAggregatesByStepKind(args),
    listRunAggregatesByOwnedTask: (args) =>
      store.listAggregatesByOwnedTask(args),
  };
}

function createHarness() {
  const store = new RunLedgerStore(new Database(":memory:"));
  const backend = createFakeTaskBackend();
  let clock = 0;
  const coordinator = createDelegatedTaskCoordinator({
    getLedger: () => createLedgerPort(store),
    buildMcpDelegationBrief: () => "Use the selected account for this MCP step.",
    host: createDelegatedTaskHostPort({
      ...backend,
      // Fast poll so the poll backstop cannot slow a test down; the event
      // feed is still what settles these tests.
      pollIntervalMs: 20,
    }),
    concurrencyLimit: 3,
    canonicalWorkspacePath: async (workspacePath) => workspacePath,
    now: () => new Date(Date.UTC(2026, 7, 10, 0, 0, clock++)).toISOString(),
    createExecutionId: () => `execution-${clock}`,
  });
  return { store, backend, coordinator };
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

async function getChild(
  coordinator: ReturnType<typeof createHarness>["coordinator"],
  delegationKey = "review-docs",
) {
  const child = await coordinator.get({
    parentTaskId: PARENT_TASK,
    delegationKey,
  });
  if (!child) {
    throw new Error("expected a delegated child");
  }
  return child;
}

describe("delegated task host port", () => {
  test("stores the account step verbatim as the user message and forwards its system brief separately", async () => {
    const harness = createHarness();
    const prompt = "Upload the report.";
    expect((await harness.coordinator.delegate(delegateArgs({ providerId: "claude-code", prompt }), {
      mcpTarget: { targetAccountProfileId: "system-default", targetAccountLabel: "System default", server: "Reports" },
    })).accepted).toBe(true);
    const turn = await harness.backend.waitForTurnStart(1);
    expect(turn.prompt).toBe(prompt);
    const runtimeOptions = RuntimeOptionsSchema.parse(turn.runtimeOptions);
    expect(runtimeOptions).toMatchObject({ claudeAccountProfileId: "system-default", delegatedMcpServer: "Reports" });
    const [, , dynamic] = buildClaudeSystemPrompt({ cwd: REPOSITORY_PATH, delegationBrief: runtimeOptions?.delegationBrief });
    expect(dynamic).toContain("Use the selected account for this MCP step.");
    expect(dynamic).not.toContain(prompt);
    harness.backend.endTurn(turn.turnId);
    await harness.coordinator.waitForInFlight();
  });

  test("the child's turn carries the accounts of the request that asked for it", async () => {
    const accounts = { claudeAccountProfileId: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b", codexAccountProfileId: "system-default" as const };
    const harness = createHarness();
    expect((await harness.coordinator.delegate(delegateArgs(), { accounts })).accepted).toBe(true);
    const turn = await harness.backend.waitForTurnStart(1);
    // In runtime options, where main resolves an API connection's key.
    expect(turn.runtimeOptions).toMatchObject(accounts);
    harness.backend.endTurn(turn.turnId);
    await harness.coordinator.waitForInFlight();
  });

  test("a one-turn delegation settles only after the child's turn ends", async () => {
    const harness = createHarness();
    const response = await harness.coordinator.delegate(delegateArgs());
    expect(response.accepted).toBe(true);

    // The turn has started (the MCP call has resolved) but has not ended:
    // the delegation must still be running, not completed.
    const turn = await harness.backend.waitForTurnStart(1);
    expect((await getChild(harness.coordinator)).phase).toBe("running");

    harness.backend.endTurn(turn.turnId);
    await harness.coordinator.waitForInFlight();

    const settled = await getChild(harness.coordinator);
    expect(settled.phase).toBe("completed");
    expect(settled.delegatedTurnId).toBe(turn.turnId);
  });

  test("a detached delegation parks waiting only after the turn ends", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    const turn = await harness.backend.waitForTurnStart(1);
    expect((await getChild(harness.coordinator)).phase).toBe("running");

    harness.backend.endTurn(turn.turnId);
    await harness.coordinator.waitForInFlight();
    expect((await getChild(harness.coordinator)).phase).toBe("waiting");
  });

  test("stop during the running turn stops the delegated task and never records failed", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs());
    await harness.backend.waitForTurnStart(1);

    const stopped = await harness.coordinator.stop({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
    });
    await harness.coordinator.waitForInFlight();

    expect(stopped.accepted).toBe(true);
    // The delegated task was really asked to stop — the durable cancel is not
    // allowed to leave a ghost provider turn running.
    expect(harness.backend.stopTaskCalls).toHaveLength(1);
    const settled = await getChild(harness.coordinator);
    expect(settled.phase).toBe("cancelled");
    const receipts = harness.store.listReceipts({ runId: settled.runId });
    expect(
      receipts.filter((receipt) => receipt.type === "failed"),
    ).toHaveLength(0);
  });

  test("a follow-up during the active turn is refused without a terminal failed row", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs({ lifecycle: "detached" }));
    const firstTurn = await harness.backend.waitForTurnStart(1);
    harness.backend.endTurn(firstTurn.turnId);
    await harness.coordinator.waitForInFlight();
    const parked = await getChild(harness.coordinator);
    expect(parked.phase).toBe("waiting");

    // Follow-ups carry the identity the control was rendered against
    // (identity freeze): omitting `expected` is an invalid request, not a
    // permissive default.
    const identityOf = (child: typeof parked) => ({
      delegatedTaskId: child.delegatedTaskId!,
      delegatedWorkspaceId: child.delegatedWorkspaceId!,
      attempt: child.attempt,
    });

    // First follow-up: starts a real turn that keeps running.
    const followedUp = await harness.coordinator.followUp({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      prompt: "One more pass, please.",
      permissionProfile: "guided",
      expected: identityOf(parked),
    });
    expect(followedUp.accepted).toBe(true);
    const secondTurn = await harness.backend.waitForTurnStart(2);

    // Second follow-up while that turn is still streaming: refused with a
    // reason, and the delegation must not gain a terminal failed row while a
    // genuine turn is running.
    const collided = await harness.coordinator.followUp({
      parentTaskId: PARENT_TASK,
      delegationKey: "review-docs",
      prompt: "And another.",
      permissionProfile: "guided",
      expected: identityOf(await getChild(harness.coordinator)),
    });
    expect(collided.accepted).toBe(false);
    expect(collided.reason).toBe("already-active");
    const during = await getChild(harness.coordinator);
    expect(["waiting", "running"]).toContain(during.phase);

    harness.backend.endTurn(secondTurn.turnId);
    await harness.coordinator.waitForInFlight();
    const settled = await getChild(harness.coordinator);
    expect(settled.phase).toBe("waiting");
    expect(settled.delegatedTurnId).toBe(secondTurn.turnId);
    expect(
      harness.store
        .listReceipts({ runId: settled.runId })
        .filter((receipt) => receipt.type === "failed"),
    ).toHaveLength(0);
  });

  test("a turn that ends with a terminal error fails the delegation with that error", async () => {
    const harness = createHarness();
    await harness.coordinator.delegate(delegateArgs());
    const turn = await harness.backend.waitForTurnStart(1);

    harness.backend.endTurn(turn.turnId, { error: "Provider exploded" });
    await harness.coordinator.waitForInFlight();

    const settled = await getChild(harness.coordinator);
    expect(settled.phase).toBe("failed");
    expect(settled.reason).toBe("Provider exploded");
  });

  test("a turn end missed by the event feed is caught by the status poll", async () => {
    const harness = createHarness();
    // No event feed at all: the poll backstop must settle the delegation.
    const silentBackend = {
      ...harness.backend,
      subscribeTaskTurnUpdated: () => () => {},
    };
    const coordinator = createDelegatedTaskCoordinator({
      getLedger: () => createLedgerPort(harness.store),
      host: createDelegatedTaskHostPort({
        ...silentBackend,
        pollIntervalMs: 5,
      }),
      concurrencyLimit: 3,
      canonicalWorkspacePath: async (workspacePath) => workspacePath,
      createExecutionId: () => "execution-poll",
    });
    await coordinator.delegate(delegateArgs({ delegationKey: "poll-only" }));
    const turn = await harness.backend.waitForTurnStart(1);
    harness.backend.endTurn(turn.turnId);
    await coordinator.waitForInFlight();

    const settled = await coordinator.get({
      parentTaskId: PARENT_TASK,
      delegationKey: "poll-only",
    });
    expect(settled?.phase).toBe("completed");
    expect(settled?.delegatedTurnId).toBe(turn.turnId);
  });
});

test("poll waits for durable completion after the active turn is cleared", async () => {
  const backend = createFakeTaskBackend();
  let durable = false;
  const host = createDelegatedTaskHostPort({
    ...backend,
    pollIntervalMs: 2,
    subscribeTaskTurnUpdated: () => () => {},
    getTaskStatus: async (args) => {
      const turn = backend.startedTurns.at(-1);
      if (args.taskId === PARENT_TASK) return backend.getTaskStatus(args);
      return {
        activeTurnId: null,
        latestTurnId: turn?.turnId ?? null,
        latestTurnCompletedAt: durable ? "2026-10-01T00:00:00Z" : null,
        latestTurnError: null,
        latestTurnOutcome: durable ? "completed" : null,
      };
    },
  });
  let settled = false;
  const running = host
    .runTask({
      workspaceId: PARENT_WORKSPACE,
      taskId: "child",
      parentTaskId: PARENT_TASK,
      prompt: "reply",
      providerId: "codex",
      permissionProfile: "guided",
    })
    .then(() => {
      settled = true;
    });
  await backend.waitForTurnStart(1);
  await Bun.sleep(10);
  expect(settled).toBe(false);
  durable = true;
  await running;
  expect(settled).toBe(true);
});

test("running delegation durably records its started turn before settlement", async () => {
  const harness = createHarness();
  await harness.coordinator.delegate(delegateArgs());
  const turn = await harness.backend.waitForTurnStart(1);
  const child = await getChild(harness.coordinator);
  expect(child.phase).toBe("running");
  expect(child.delegatedTurnId).toBe(turn.turnId);
  harness.backend.endTurn(turn.turnId);
  await harness.coordinator.waitForInFlight();
});

test("live child cancellation and unknown completion preserve ledger outcomes", async () => {
  for (const [outcome, phase] of [
    ["cancelled", "cancelled"],
    ["unknown", "interrupted"],
  ] as const) {
    const harness = createHarness();
    const host = createDelegatedTaskHostPort({
      ...harness.backend,
      getTaskStatus: async (args) => ({
        ...(await harness.backend.getTaskStatus(args)),
        latestTurnOutcome: outcome,
        latestTurnError:
          outcome === "cancelled"
            ? "Provider turn was interrupted before it completed."
            : null,
      }),
    });
    const coordinator = createDelegatedTaskCoordinator({
      getLedger: () => createLedgerPort(harness.store),
      host,
      concurrencyLimit: 3,
      canonicalWorkspacePath: async (workspacePath) => workspacePath,
      createExecutionId: () => `execution-${outcome}`,
    });
    await coordinator.delegate(delegateArgs());
    const turn = await harness.backend.waitForTurnStart(1);
    harness.backend.endTurn(turn.turnId);
    await coordinator.waitForInFlight();
    expect((await getChild(coordinator)).phase).toBe(phase);
  }
});
