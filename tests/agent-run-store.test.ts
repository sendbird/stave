import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AgentRunStore } from "../electron/persistence/agent-run-store";
import { compileAgentRunStagePrompt } from "../src/lib/agent-runs/briefing";
import { cancelAgentRun, retryStage } from "../src/lib/agent-runs/commands";
import {
  AGENT_RUN_LIMITS,
  buildAgentRunActionKey,
  createAgentRun,
  listExternalEffectStages,
} from "../src/lib/agent-runs/domain";
import { applyAgentRunDecision } from "../src/lib/agent-runs/policy";
import { SECOND_AGENT_RUN_REFUSAL } from "../src/lib/supervision/automatic-turn-owner";
import { AGENT_RUN_NOW, agentRunFixture, starterWorkflow } from "./fixtures/agent-run-fixtures";

let database: Database;
let store: AgentRunStore;

function startChange(id = "agent-run-1", leadTaskId = "task-1") {
  const workflow = starterWorkflow("request-to-pr");
  return createAgentRun({
    id,
    input: {
      workspaceId: "ws-1",
      leadTaskId,
      workflow,
      assignment: "Add CSV export.",
      consent: {
        checkIns: "plan-and-publishing",
        permissionMode: "guided",
        authorizedEffectStageIds: listExternalEffectStages(workflow).map((stage) => stage.id),
      },
    },
    repositoryPath: "/tmp/repo",
    fingerprint: { providerId: "codex", model: "gpt-5" },
    now: AGENT_RUN_NOW,
  });
}

beforeEach(() => {
  database = new Database(":memory:");
  store = new AgentRunStore(database);
});

afterEach(() => {
  database.close();
});

describe("run store", () => {
  test("latest task run lookup preserves a terminal execution for restart reconciliation", () => {
    const ended = startChange("finished-before-acknowledgement", "tars-task");
    ended.agentRun.state = "completed";
    store.create(ended, AGENT_RUN_NOW);
    expect(store.getActiveAgentRunForTask("tars-task")).toBeNull();
    const restored = new AgentRunStore(database);
    expect(restored.getLatestAgentRunForTask("tars-task")?.id).toBe("finished-before-acknowledgement");
    expect(restored.getLatestAgentRunForTask("missing-task")).toBeNull();
  });

  test("old stage rows still read and new retry context survives a store restart", () => {
    const start = startChange();
    store.create(start, AGENT_RUN_NOW);
    database.exec("ALTER TABLE agent_run_stages DROP COLUMN attempt_context_json");
    const upgraded = new AgentRunStore(database);
    const legacy = upgraded.getAggregate(start.agentRun.id)!;
    expect(legacy.stages).toEqual(start.upserts);
    const stage = { ...legacy.stages[0]!, status: "stuck" as const, detail: "Provider stopped before reporting." };
    upgraded.apply({ agentRun: legacy.agentRun, upserts: [stage], events: [] }, AGENT_RUN_NOW);
    upgraded.apply(retryStage({
      aggregate: upgraded.getAggregate(start.agentRun.id)!, expected: stage, now: AGENT_RUN_NOW,
    }), AGENT_RUN_NOW);
    const reopened = new AgentRunStore(database).getAggregate(start.agentRun.id)!;
    expect(compileAgentRunStagePrompt(reopened)).toContain('Previous attempt stalled: "Provider stopped before reporting."');
  });

  test("pending expired runs survive bounded history and exclude superseded outcomes", () => {
    const expired = startChange("expired", "pending-task");
    expired.agentRun.state = "stopped";
    expired.agentRun.stopReason = "expired";
    expect(store.create(expired, AGENT_RUN_NOW)).toEqual({ ok: true });
    const old = startChange("superseded", "replaced-task");
    old.agentRun.state = "stopped";
    old.agentRun.stopReason = "expired";
    store.create(old, AGENT_RUN_NOW);
    const replacement = startChange("replacement", "replaced-task");
    replacement.agentRun.state = "completed";
    replacement.agentRun.createdAt = new Date(AGENT_RUN_NOW.getTime() + 1_000).toISOString();
    store.create(replacement, AGENT_RUN_NOW);
    const restored = new AgentRunStore(database);
    expect(restored.listRecentAgentRuns(1).map((run) => run.id)).toEqual(["replacement"]);
    expect(restored.listAttentionAgentRuns().map((run) => run.id)).toEqual(["expired"]);
    expect(restored.listActiveAgentRuns()).toEqual([]);
  });

  test("scopes history to the task before paging, with stable order on tied timestamps", () => {
    for (const [id, task] of [["1", "mine"], ["2", "other"], ["3", "mine"]] as const) {
      const change = startChange("history-" + id, task);
      change.agentRun.state = "completed";
      expect(store.create(change, AGENT_RUN_NOW)).toEqual({ ok: true });
    }
    expect(store.listAgentRunsForWorkspace("ws-1", 1, "mine", 0).map(run => run.id)).toEqual(["history-3"]);
    expect(store.listAgentRunsForWorkspace("ws-1", 1, "mine", 1).map(run => run.id)).toEqual(["history-1"]);
    expect(store.listAgentRunsForWorkspace("ws-1", 1, "mine", 2)).toEqual([]);
    expect(store.listAgentRunsForWorkspace("ws-2", 1, "mine")).toEqual([]);
    database.exec("UPDATE agent_runs SET consent_json = '{}' WHERE id = 'history-3'");
    const first = store.workspaceRunPage("ws-1", 1, "mine");
    expect(first).toEqual({ agentRuns: [], nextOffset: 1 });
    const last = store.workspaceRunPage("ws-1", 1, "mine", first.nextOffset!);
    expect(last.agentRuns.map(run => run.id)).toEqual(["history-1"]);
    expect(last.nextOffset).toBeNull();
  });

  test("round-trips a run, its stage records and its start event", () => {
    const change = startChange();
    expect(store.create(change, AGENT_RUN_NOW)).toEqual({ ok: true });

    const aggregate = store.getAggregate("agent-run-1");
    expect(aggregate?.agentRun).toEqual(change.agentRun);
    expect(aggregate?.stages).toEqual(change.upserts);
    expect(store.listEvents("agent-run-1").map((event) => [event.sequence, event.kind])).toEqual([
      [1, "agent-run-started"],
    ]);
    expect(store.getActiveAgentRunForTask("task-1")?.id).toBe("agent-run-1");
    expect(store.listActiveAgentRuns().map((agentRun) => agentRun.id)).toEqual(["agent-run-1"]);
    expect(store.listAgentRunsForWorkspace("ws-1").map((agentRun) => agentRun.id)).toEqual(["agent-run-1"]);
  });

  test("adds the snapshot column to an existing database and preserves it through a restart and transition", () => {
    database.exec("ALTER TABLE agent_runs DROP COLUMN initial_context_json");
    store = new AgentRunStore(database);
    const change = startChange();
    change.agentRun.initialContext = {
      imageContexts: [{ dataUrl: "data:image/png;base64,AA==", label: "mock", mimeType: "image/png" }],
      fileContexts: [{ filePath: "brief.md", content: "Original brief", language: "markdown" }],
      retrievedContextParts: [{ type: "retrieved_context", sourceId: "task:source", content: "Original answer" }],
    };
    store.create(change, AGENT_RUN_NOW);
    const original = structuredClone(change.agentRun.initialContext);
    change.agentRun.initialContext.retrievedContextParts![0]!.content = "Source changed";
    const restarted = new AgentRunStore(database);
    const aggregate = restarted.getAggregate("agent-run-1")!;
    expect(aggregate.agentRun.initialContext).toEqual(original);
    restarted.apply(cancelAgentRun({ aggregate, now: AGENT_RUN_NOW }), AGENT_RUN_NOW);
    expect(restarted.getAgentRun("agent-run-1")?.initialContext).toEqual(original);
  });

  test("refuses a second active run on the same lead task until the first ends", () => {
    store.create(startChange("agent-run-1"), AGENT_RUN_NOW);
    expect(store.create(startChange("agent-run-2"), AGENT_RUN_NOW)).toEqual({
      ok: false,
      reason: "active-agent-run-exists",
      message: SECOND_AGENT_RUN_REFUSAL,
    });
    expect(store.getAgentRun("agent-run-2")).toBeNull();
    expect(store.create(startChange("agent-run-3", "task-2"), AGENT_RUN_NOW)).toEqual({ ok: true });

    const first = store.getAggregate("agent-run-1")!;
    store.apply(cancelAgentRun({ aggregate: first, now: AGENT_RUN_NOW }), AGENT_RUN_NOW);
    expect(store.create(startChange("agent-run-2"), AGENT_RUN_NOW)).toEqual({ ok: true });
  });

  test("applies a transition atomically", () => {
    store.create(startChange(), AGENT_RUN_NOW);
    const aggregate = store.getAggregate("agent-run-1")!;
    const change = applyAgentRunDecision({
      aggregate,
      decision: { action: "start-stage-turn", stageIndex: 0, attempt: 1, reason: "stage-start" },
      now: AGENT_RUN_NOW,
    });
    store.apply(change, AGENT_RUN_NOW);
    expect(store.getAggregate("agent-run-1")?.agentRun.turnCount).toBe(1);
    expect(store.getAggregate("agent-run-1")?.stages[0]?.status).toBe("running");

    const foreign = { ...change, agentRun: { ...change.agentRun, turnCount: 5 }, upserts: [{ ...change.upserts[0]!, agentRunId: "other" }] };
    expect(() => store.apply(foreign, AGENT_RUN_NOW)).toThrow("belongs to run other");
    expect(store.getAggregate("agent-run-1")?.agentRun.turnCount).toBe(1);
  });

  test("reads one stage's newest attempt and the newest event of given kinds without loading history", () => {
    const change = startChange();
    store.create(change, AGENT_RUN_NOW);
    const stageId = change.upserts[0]!.stageId;
    expect(store.getLatestStageRecord("agent-run-1", "missing-stage")).toBeNull();
    store.apply({ agentRun: change.agentRun, events: [], upserts: [
      { ...change.upserts[0]!, attempt: 2, status: "blocked", blockReason: "reporting-unavailable" },
    ] }, AGENT_RUN_NOW);
    expect(store.getLatestStageRecord("agent-run-1", stageId)).toMatchObject({ attempt: 2, status: "blocked", blockReason: "reporting-unavailable" });
    const kinds = ["user-wait-started", "user-wait-ended"] as const;
    expect(store.latestEventKind("agent-run-1", kinds)).toBeNull();
    store.recordEvent("agent-run-1", { kind: "user-wait-started", idempotencyKey: null, detail: {} }, AGENT_RUN_NOW);
    store.recordEvent("agent-run-1", { kind: "checks-observed", idempotencyKey: null, detail: {} }, AGENT_RUN_NOW);
    expect(store.latestEventKind("agent-run-1", kinds)).toBe("user-wait-started");
    store.recordEvent("agent-run-1", { kind: "user-wait-ended", idempotencyKey: null, detail: {} }, AGENT_RUN_NOW);
    expect(store.latestEventKind("agent-run-1", kinds)).toBe("user-wait-ended");
  });

  test("records a keyed event once, so a restart never repeats a Stave action", () => {
    store.create(startChange(), AGENT_RUN_NOW);
    const key = buildAgentRunActionKey({ agentRunId: "agent-run-1", stageId: "open-draft-pr", attempt: 1 });
    const draft = { kind: "action-started" as const, idempotencyKey: key, detail: { type: "open-draft-pr" } };
    expect(store.hasEvent(key)).toBe(false);
    expect(store.recordEvent("agent-run-1", draft, AGENT_RUN_NOW)).toBe(true);
    expect(store.recordEvent("agent-run-1", draft, AGENT_RUN_NOW)).toBe(false);
    expect(store.hasEvent(key)).toBe(true);
    expect(store.listEvents("agent-run-1").map((event) => event.sequence)).toEqual([1, 2]);
    expect(store.listEvents("agent-run-1", { afterSequence: 1 }).map((event) => event.kind)).toEqual(["action-started"]);
  });

  test("keeps events within the retention bound without dropping keyed ones", () => {
    store.create(startChange(), AGENT_RUN_NOW);
    store.recordEvent(
      "agent-run-1",
      { kind: "action-started", idempotencyKey: "agent-run-1:open-draft-pr:1:action", detail: {} },
      AGENT_RUN_NOW,
    );
    for (let index = 0; index < AGENT_RUN_LIMITS.maxRetainedEvents + 5; index += 1) {
      store.recordEvent("agent-run-1", { kind: "checks-observed", idempotencyKey: null, detail: { index } }, AGENT_RUN_NOW);
    }
    const events = store.listEvents("agent-run-1", { limit: AGENT_RUN_LIMITS.maxRetainedEvents });
    expect(events).toHaveLength(AGENT_RUN_LIMITS.maxRetainedEvents);
    expect(store.hasEvent("agent-run-1:open-draft-pr:1:action")).toBe(true);
    // The clock's transitions are the active-time ledger and are never pruned.
    expect(store.listEvents("agent-run-1", { limit: AGENT_RUN_LIMITS.maxRetainedEvents + 10 }).some((event) => event.kind === "agent-run-started")).toBe(true);
  });

  test("a user turn is found by its own ID, however many user turns the run recorded before it", () => {
    store.create(startChange(), AGENT_RUN_NOW);
    // One more user turn than a list of the run's events holds; each is keyed as the runtime records it.
    const turns = AGENT_RUN_LIMITS.maxRetainedEvents + 1;
    database.transaction(() => {
      for (let index = 0; index < turns; index += 1)
        store.recordEvent("agent-run-1", { kind: "user-turn", idempotencyKey: `agent-run-1:user-turn:turn-${index}`, detail: { turnId: `turn-${index}` } }, AGENT_RUN_NOW);
    })();
    expect(store.hasUserTurn("agent-run-1", "turn-0")).toBe(true);
    expect(store.hasUserTurn("agent-run-1", `turn-${turns - 1}`)).toBe(true);
    expect(store.hasUserTurn("agent-run-1", "turn-missing")).toBe(false);
    expect(store.hasUserTurn("agent-run-2", "turn-0")).toBe(false);
  });

  test("a pause older than the retention bound still counts against the run's active time", () => {
    store.create(startChange("agent-run-1"), AGENT_RUN_NOW);
    store.recordEvent("agent-run-1", { kind: "paused", idempotencyKey: null, detail: {} }, AGENT_RUN_NOW);
    store.recordEvent("agent-run-1", { kind: "resumed", idempotencyKey: null, detail: {} }, AGENT_RUN_NOW);
    for (let index = 0; index < AGENT_RUN_LIMITS.maxRetainedEvents + 5; index += 1) {
      store.recordEvent("agent-run-1", { kind: "checks-observed", idempotencyKey: null, detail: { index } }, AGENT_RUN_NOW);
    }
    const kinds = store.listEvents("agent-run-1", { limit: AGENT_RUN_LIMITS.maxRetainedEvents + 10 }).map((event) => event.kind);
    expect(kinds).toContain("paused");
    expect(kinds).toContain("resumed");
    expect(kinds.filter((kind) => kind === "checks-observed")).toHaveLength(AGENT_RUN_LIMITS.maxRetainedEvents - 3);
  });

  test("an unreadable run row is skipped in listings instead of hiding the rest", () => {
    store.create(startChange("agent-run-1"), AGENT_RUN_NOW);
    store.create(startChange("agent-run-2", "task-2"), AGENT_RUN_NOW);
    database.exec("UPDATE agent_runs SET consent_json = '{}' WHERE id = 'agent-run-1'");
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    expect(store.listActiveAgentRuns().map((agentRun) => agentRun.id)).toEqual(["agent-run-2"]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test("an agent run keeps its origin, and a database from before agent runs gains the column", () => {
    const legacy = new Database(":memory:");
    legacy.exec(`CREATE TABLE agent_runs (
      id TEXT PRIMARY KEY, repository_path TEXT NOT NULL, workspace_id TEXT NOT NULL, lead_task_id TEXT NOT NULL,
      project_id TEXT, workflow_json TEXT NOT NULL, assignment TEXT NOT NULL, consent_json TEXT NOT NULL,
      fingerprint_json TEXT NOT NULL, state TEXT NOT NULL, pause_reason TEXT, stop_reason TEXT, reason_detail TEXT,
      current_stage_index INTEGER NOT NULL, turn_count INTEGER NOT NULL DEFAULT 0, max_turns INTEGER NOT NULL DEFAULT 30,
      expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    const upgraded = new AgentRunStore(legacy);
    const legacyRun = startChange("agent-run-old", "task-old");
    expect(upgraded.create(legacyRun, AGENT_RUN_NOW)).toEqual({ ok: true });
    expect(upgraded.getAggregate("agent-run-old")?.agentRun.origin).toBeUndefined();
    const run = startChange("agent-run-run", "task-run");
    const agentOriginRun = { ...run, agentRun: { ...run.agentRun, origin: "agent" as const } };
    expect(upgraded.create(agentOriginRun, AGENT_RUN_NOW)).toEqual({ ok: true });
    expect(new AgentRunStore(legacy).getAggregate("agent-run-run")?.agentRun.origin).toBe("agent");
    legacy.close();
  });

  test("bootstrap is idempotent", () => {
    store.create(startChange(), AGENT_RUN_NOW);
    const again = new AgentRunStore(database);
    expect(again.getAgentRun("agent-run-1")?.id).toBe("agent-run-1");
  });

  test("the fixture helper and the store agree on the run shape", () => {
    const fixture = agentRunFixture({ id: "agent-run-9", leadTaskId: "task-9" });
    expect(store.create({ agentRun: fixture.agentRun, upserts: fixture.stages, events: [] }, AGENT_RUN_NOW)).toEqual({ ok: true });
    expect(store.getAggregate("agent-run-9")).toEqual(fixture);
  });
});


test("old rows gain the nullable usage reservation and still parse", () => {
  store.create(startChange(), AGENT_RUN_NOW);
  database.exec("ALTER TABLE agent_runs DROP COLUMN usage_limit_json");
  const restarted = new AgentRunStore(database);
  expect(restarted.getAgentRun("agent-run-1")?.usageLimit).toBeUndefined();
  expect(restarted.getAgentRun("agent-run-1")?.state).toBe("running");
  const aggregate = restarted.getAggregate("agent-run-1")!;
  const change = applyAgentRunDecision({ aggregate, decision: { action: "pause", reason: "usage-limit", detail: "", usageLimit: {
    turnId: "turn-1", resetsAt: "2026-09-26T11:00:00.000Z", resumeAt: "2026-09-26T11:01:00.000Z",
    accountProfileId: "system", fingerprint: aggregate.agentRun.fingerprint,
  } }, now: AGENT_RUN_NOW });
  restarted.apply(change, AGENT_RUN_NOW);
  expect(new AgentRunStore(database).getAgentRun("agent-run-1")).toEqual(change.agentRun);
});


test("old terminal turn-cap rows still load alongside the new persisted pause reason", () => {
  const legacy = startChange("legacy", "legacy-task");
  legacy.agentRun = { ...legacy.agentRun, state: "stopped", stopReason: "turn-cap-reached" };
  expect(store.create(legacy, AGENT_RUN_NOW).ok).toBe(true);
  expect(new AgentRunStore(database).getAgentRun("legacy")?.stopReason).toBe("turn-cap-reached");
  const paused = startChange("limited", "limited-task");
  paused.agentRun = { ...paused.agentRun, state: "paused", pauseReason: "limit-reached" };
  expect(store.create(paused, AGENT_RUN_NOW).ok).toBe(true);
  expect(new AgentRunStore(database).getAgentRun("limited")?.pauseReason).toBe("limit-reached");
});
