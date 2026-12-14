import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { AgentAssignmentStore } from "../electron/persistence/agent-assignment-store";
import { createAssignRuntime, type AssignRuntimeDependencies } from "../electron/host-service/supervision/assign-runtime";
import type { AgentAssignment } from "@/lib/agents/assign";
import { getBuiltinAgent } from "@/lib/agents/starters";
import { taskAgentRuntimeOptions } from "@/lib/agents/runtime-options";

function harness(overrides: Partial<AssignRuntimeDependencies> = {}) {
  const store = new AgentAssignmentStore(new Database(":memory:"));
  let ids = 0;
  const deps: AssignRuntimeDependencies = {
    store,
    now: () => new Date("2026-09-29T00:00:00.000Z"),
    newId: () => `assignment-${++ids}`,
    ...overrides,
  };
  return { store, runtime: createAssignRuntime(deps), deps };
}

describe("assignments", () => {
  test("a row an earlier build left preparing is marked interrupted, never replayed", () => {
    const { runtime, store } = harness();
    const preparing = {
      id: "legacy-1",
      requestId: "assign:legacy",
      requestHash: "h",
      agentConfigId: "implementer",
      agentName: "Implementer",
      agentContentHash: "c",
      agent: getBuiltinAgent("implementer")!,
      assignment: "Fix the save error",
      providerId: "claude-code",
      model: null,
      repositoryPath: "/tmp/repo",
      workspaceMode: "new-worktree",
      branch: null,
      workspaceId: "ws-1",
      taskId: "task-1",
      turnId: null,
      state: "preparing",
      detail: null,
      received: [],
      support: [],
      createdAt: "2026-09-28T00:00:00.000Z",
      updatedAt: "2026-09-28T00:00:00.000Z",
    } satisfies AgentAssignment;
    store.create(preparing);
    runtime.recover();
    expect(store.getByRequestId("assign:legacy")).toMatchObject({ state: "interrupted", taskId: "task-1" });
  });

  test("later turns of a recorded task run as the agent version it started with, on whatever provider they use", () => {
    const { runtime } = harness();
    runtime.recordTaskAgent({
      requestId: "kickoff:later",
      taskId: "task-later",
      workspaceId: "ws-1",
      repositoryPath: "/tmp/repo",
      agent: getBuiltinAgent("implementer")!,
      providerId: "claude-code",
      model: null,
      assignment: "Fix the save error",
    });
    const agent = runtime.agentForTask("task-later");
    expect(agent?.instructions).toBe(getBuiltinAgent("implementer")!.instructions);
    expect(runtime.agentForTask("some-other-task")).toBeNull();
    const onCodex = taskAgentRuntimeOptions({ agent: agent!, providerId: "codex" });
    expect(onCodex.agentInstructions).toContain("# Agent: Implementer");
    // A stale caller copy cannot override the task's saved Agent version.
    expect(taskAgentRuntimeOptions({ agent: agent!, providerId: "codex", base: { agentInstructions: "x" } }).agentInstructions).toBe(onCodex.agentInstructions);
    // Archiving the agent later does not strip it from a task already running as it.
    expect(taskAgentRuntimeOptions({ agent: { ...agent!, archived: true }, providerId: "claude-code" }).agentInstructions).toBeDefined();
  });
});

describe("record-task", () => {
  test("the schema accepts a well-formed request and rejects extras", async () => {
    const { RecordTaskAgentInputSchema } = await import("@/lib/agents/assign");
    const valid = {
      requestId: "kickoff:abc-123",
      taskId: "task-1",
      workspaceId: "ws-1",
      repositoryPath: "/tmp/repo",
      agent: getBuiltinAgent("implementer")!,
      assignment: "Do the work.",
      providerId: "claude-code" as const,
      model: "claude-sonnet-5",
    };
    expect(RecordTaskAgentInputSchema.safeParse(valid).success).toBe(true);
    expect(RecordTaskAgentInputSchema.safeParse({ ...valid, sneaky: 1 }).success).toBe(false);
    expect(RecordTaskAgentInputSchema.safeParse({ ...valid, requestId: "" }).success).toBe(false);
    expect(RecordTaskAgentInputSchema.safeParse({ ...valid, providerId: "nope" }).success).toBe(false);
  });

  test("a blank model is recorded as none instead of refusing the agent", async () => {
    const { RecordTaskAgentInputSchema } = await import("@/lib/agents/assign");
    const base = {
      requestId: "composer:abc-123",
      taskId: "task-1",
      workspaceId: "ws-1",
      repositoryPath: "/tmp/repo",
      agent: getBuiltinAgent("implementer")!,
      assignment: "Do the work.",
      providerId: "claude-code" as const,
    };
    for (const model of ["", "   "]) {
      const parsed = RecordTaskAgentInputSchema.safeParse({ ...base, model });
      expect(parsed.success).toBe(true);
      expect(parsed.data?.model).toBeNull();
    }
    expect(RecordTaskAgentInputSchema.parse(base).model).toBeUndefined();
    expect(RecordTaskAgentInputSchema.parse({ ...base, model: " claude-sonnet-5 " }).model).toBe("claude-sonnet-5");
  });

  test("records the agent for a task Kickoff created, idempotent by request id", () => {
    const { runtime } = harness();
    const args = {
      requestId: "kickoff:1",
      taskId: "task-42",
      workspaceId: "ws-9",
      repositoryPath: "/tmp/repo",
      agent: getBuiltinAgent("implementer")!,
      providerId: "claude-code" as const,
      model: "claude-sonnet-5",
      assignment: "Do the work.",
      standards: "Follow the house style.",
    };
    const row = runtime.recordTaskAgent(args);
    expect(row).toMatchObject({
      state: "started",
      taskId: "task-42",
      workspaceId: "ws-9",
      agentConfigId: "implementer",
      standards: "Follow the house style.",
    });
    // No worktree, task, or first turn is created: the task already exists.
    // The later-turn resolver runs it as the agent it was recorded with.
    const later = runtime.taskAgent("task-42");
    expect(later?.agent.instructions).toBe(getBuiltinAgent("implementer")!.instructions);
    expect(later?.standards).toBe("Follow the house style.");
    // A repeat with the same request id returns the same row.
    const again = runtime.recordTaskAgent({ ...args, assignment: "different" });
    expect(again.id).toBe(row.id);
    expect(again.assignment).toBe("Do the work.");
  });

  test("history ends at a direct handoff, even if the successor is hidden by the Tars filter", () => {
    let time = 0;
    const { runtime } = harness({ now: () => new Date(time++ * 1_000) });
    const input = {
      taskId: "task", workspaceId: "ws", repositoryPath: "/repo", providerId: "codex" as const,
      model: null, assignment: "Check the change.", agent: getBuiltinAgent("implementer")!,
    };
    runtime.recordTaskAgent({ ...input, requestId: "first" });
    const next = runtime.recordTaskAgent({
      ...input, agent: getBuiltinAgent("researcher")!, requestId: "tars-00000000-0000-4000-8000-000000000001",
    });
    const [prior] = runtime.list({ excludeTars: true });
    expect(prior?.endedAt).toBe(next.createdAt);
    const released = runtime.releaseTaskAgent(input.taskId);
    runtime.recordTaskAgent({ ...input, requestId: "third" });
    expect(runtime.list({ agentConfigId: "researcher" })[0]?.endedAt).toBe(released?.endedAt);
  });

  test("a later record switches the task's agent; releasing it returns the task to its own settings", () => {
    const { runtime } = harness();
    const base = {
      taskId: "task-7",
      workspaceId: "ws-1",
      repositoryPath: "/tmp/repo",
      providerId: "claude-code" as const,
      model: null,
      assignment: "Fix the flaky test.",
    };
    runtime.recordTaskAgent({ ...base, requestId: "composer:1", agent: getBuiltinAgent("implementer")! });
    // Same timestamp on purpose: the newest row still wins.
    runtime.recordTaskAgent({ ...base, requestId: "composer:2", agent: getBuiltinAgent("researcher")! });
    expect(runtime.taskAgent("task-7")?.agent.id).toBe("researcher");
    // Filtering by the old agent must still see a replacement by a different one.
    const prior = runtime.list({ agentConfigId: "implementer", limit: 1 })[0]!;
    const current = runtime.list({ agentConfigId: "researcher", limit: 1 })[0]!;
    expect(prior.endedAt).toBe(current.createdAt);
    expect(current.endedAt).toBeFalsy();
    expect(runtime.agentForTask("task-7")?.permission).toBe("read-only");

    const ended = runtime.releaseTaskAgent("task-7");
    expect(ended?.endedAt).toBeTruthy();
    expect(runtime.taskAgent("task-7")).toBeNull();
    expect(runtime.agentForTask("task-7")).toBeNull();
    // History keeps both rows.
    expect(runtime.list().filter((row) => row.taskId === "task-7")).toHaveLength(2);
    // Releasing again is a no-op.
    expect(runtime.releaseTaskAgent("task-7")).toBeNull();
  });

  test("releasing or replacing a task's agent ends the run it started, recording the first one does not", () => {
    const ended: string[] = [];
    const { runtime } = harness({ onTaskAgentEnded: (taskId) => ended.push(taskId) });
    const base = {
      taskId: "task-9",
      workspaceId: "ws-1",
      repositoryPath: "/tmp/repo",
      providerId: "claude-code" as const,
      model: null,
      assignment: "Investigate.",
    };
    runtime.recordTaskAgent({ ...base, requestId: "composer:e1", agent: getBuiltinAgent("debugger")! });
    expect(ended).toEqual([]);
    runtime.recordTaskAgent({ ...base, requestId: "composer:e2", agent: getBuiltinAgent("researcher")! });
    expect(ended).toEqual(["task-9"]);
    runtime.releaseTaskAgent("task-9");
    expect(ended).toEqual(["task-9", "task-9"]);
    // Nothing to end after release.
    runtime.releaseTaskAgent("task-9");
    expect(ended).toHaveLength(2);
  });

  test("a released task's turns say the agent's role and limits no longer apply", () => {
    const { runtime } = harness();
    expect(runtime.releasedAgentInstructions("task-8")).toBeNull();
    const base = {
      taskId: "task-8",
      workspaceId: "ws-1",
      repositoryPath: "/tmp/repo",
      providerId: "codex" as const,
      model: null,
      assignment: "List candidate features.",
    };
    runtime.recordTaskAgent({ ...base, requestId: "composer:r1", agent: getBuiltinAgent("researcher")! });
    // Still running as the agent: no notice.
    expect(runtime.releasedAgentInstructions("task-8")).toBeNull();

    runtime.releaseTaskAgent("task-8");
    const notice = runtime.releasedAgentInstructions("task-8");
    expect(notice).toContain("Researcher");
    expect(notice).toContain("no longer apply");

    // A new agent takes over: its own instructions, not the notice.
    runtime.recordTaskAgent({ ...base, requestId: "composer:r2", agent: getBuiltinAgent("implementer")! });
    expect(runtime.releasedAgentInstructions("task-8")).toBeNull();
  });



  test("a main agent's turn carries its canCall agents as in-turn subagents, and nothing else does", () => {
    const library = ["scout", "sweep", "second-pair"].map((id) => getBuiltinAgent(id)!);
    const { runtime } = harness({ listAgents: () => library });
    const lead = { ...getBuiltinAgent("implementer")!, canCall: ["scout", "second-pair"] };
    runtime.recordTaskAgent({
      requestId: "kickoff:lead", taskId: "task-lead", workspaceId: "ws-1", repositoryPath: "/tmp/repo",
      agent: lead, providerId: "codex", model: null, assignment: "Fix it",
    });
    const forged = [{ name: "x", label: "X", description: "", instructions: "" }];
    const turn = runtime.prepareTurn({ turnId: "turn-1", taskId: "task-lead", providerId: "codex", prompt: "go", cwd: "/tmp/repo",
      runtimeOptions: { nativeSubagents: forged, nativePlanTools: false } });
    expect(turn?.runtimeOptions.nativePlanTools).toBe(true);
    expect(turn?.runtimeOptions.nativeSubagents?.map((entry) => entry.name)).toEqual(["scout", "second-pair"]);
    // A task without an agent gets no turn policy here, and the provider runtime drops a supplied list.
    expect(runtime.prepareTurn({ turnId: "turn-2", taskId: "task-none", providerId: "codex", prompt: "go", cwd: "/tmp/repo" })).toBeNull();
  });
});

test("budgeted primary turns cannot restore caller-supplied native helpers", () => {
  const { runtime } = harness({ allowNativeSubagents: () => false, listAgents: () => [getBuiltinAgent("scout")!] });
  runtime.recordTaskAgent({ requestId: "budgeted", taskId: "budgeted", workspaceId: "ws", repositoryPath: "/tmp/repo",
    agent: { ...getBuiltinAgent("implementer")!, canCall: ["scout"] }, providerId: "codex", model: null, assignment: "Finish" });
  expect(runtime.prepareTurn({ turnId: "one", taskId: "budgeted", providerId: "codex", prompt: "Go", runtimeOptions: {
    nativeSubagents: [{ name: "forged", label: "Forged", description: "", instructions: "" }],
  } })?.runtimeOptions.nativeSubagents).toEqual([]);
});

test("editing or replacing a callable agent cannot silently change an existing assignment", () => {
  const worker = getBuiltinAgent("researcher")!;
  const library = [worker];
  const { runtime } = harness({ listAgents: () => library });
  runtime.recordTaskAgent({
    requestId: "workers", taskId: "lead", workspaceId: "ws", repositoryPath: "/tmp/repo",
    agent: { ...getBuiltinAgent("implementer")!, canCall: [worker.id] },
    providerId: "codex", model: null, assignment: "Check",
  });
  const prepare = (turnId: string) => runtime.prepareTurn({
    turnId, taskId: "lead", providerId: "codex", prompt: "Continue",
  })?.runtimeOptions.nativeSubagents;
  expect(prepare("first")?.map((entry) => entry.name)).toEqual([worker.id]);
  library[0] = { ...worker, instructions: "Different assignment." };
  expect(prepare("second")).toBeUndefined();
  library[0] = { ...worker, archived: true };
  expect(prepare("third")).toBeUndefined();
});

test("a saved approval preference is not reported as an enforced main-agent ceiling", () => {
  const { runtime } = harness();
  runtime.recordTaskAgent({
    requestId: "manual", taskId: "lead", workspaceId: "ws", repositoryPath: "/tmp/repo",
    agent: { ...getBuiltinAgent("implementer")!, permission: "manual" },
    providerId: "codex", model: null, assignment: "Check",
  });
  const permission = runtime.prepareTurn({
    turnId: "first", taskId: "lead", providerId: "codex", prompt: "Continue",
  })?.provenance.permission;
  expect(permission).toMatchObject({ source: "agent-autonomy", agentLimit: "auto" });
  for (const providerId of ["cursor", "kiro", "opencode"] as const) {
    expect(runtime.prepareTurn({
      turnId: providerId, taskId: "lead", providerId, prompt: "Continue",
    })?.provenance.permission.support).toBe("provider");
  }
});

test("an invalid generated configuration is refused before recording or replacing a task agent", () => {
  const { runtime, store } = harness();
  const args = {
    requestId: "initial", taskId: "working", workspaceId: "ws-1", repositoryPath: "/tmp/repo",
    agent: getBuiltinAgent("implementer")!, providerId: "codex" as const, model: null, assignment: "Check the build",
  };
  const original = runtime.recordTaskAgent(args);
  const agent = { ...args.agent, instructions: "x".repeat(8000) + " extra rules" };
  expect(() => runtime.recordTaskAgent({ ...args, requestId: "invalid", agent })).toThrow();
  expect(store.getByRequestId("invalid")).toBeNull();
  expect(runtime.agentForTask(args.taskId)).toEqual(original.agent);
});
