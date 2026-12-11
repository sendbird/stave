import { describe, expect, test } from "bun:test";
import path from "node:path";
import { Database } from "bun:sqlite";
import { TarsStore } from "../electron/persistence/tars-store";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { TarsProfileStore } from "../electron/persistence/tars-profile-store";
import { createTarsRuntime, type TarsExecutionObservation, type TarsRuntimePorts } from "../electron/host-service/tars-runtime";
import { actTars } from "../electron/host-service/tars-control";
import { isTarsUserTurnInTask, tarsUserRunObservation } from "../electron/host-service/tars-execution";
import type { TarsActInput, TarsControlOperation } from "../src/lib/tars/conversation";
import type { TarsResponsibility, TarsState } from "../src/lib/tars/types";
import { tarsControlsFor } from "../src/lib/tars/tray-model";
import { tarsCanAutoPublish } from "../src/lib/tars/autonomy";
import { isTarsFollowedRun, isTarsObservingUserRun } from "../src/lib/tars/ownership";
import { describeTarsResponsibilityDetail } from "../src/lib/tars/detail";
import { applyAppLocale, i18n } from "@/i18n";

// The user works in a task Tars owns: a message or a Stop there applies to
// that turn only. Tars keeps the work, stays out of the task while the user's
// turn runs, and carries on when it ends. Only an explicit take over hands the
// work to the user.
const NOW = "2026-11-05T00:00:00.000Z";
const PUBLICATION = { state: "opened" as const, failedStep: null, commit: "abcdef1", branch: "tars/search", base: "main", commitMessage: "fix: search",
  title: "Fix search", url: "https://github.com/example/repo/pull/7", number: 7, error: null, reason: null, updatedAt: NOW, agentRunId: "tars-run" };

function fixture(state: TarsState, row: Partial<TarsResponsibility> = {}, options: { goal?: TarsResponsibility["completionGoal"] } = {}) {
  const database = new Database(":memory:");
  const store = new TarsStore(database);
  const conversations = new TarsConversationStore(database);
  const controlled: string[] = [];
  const continued: string[] = [];
  // What the host would say of the task: whose turn runs there, and whether a turn of the user's ended since a Stop.
  const task = { userTurnActive: false, userTurnEnded: false, refuseResume: false };
  let observation: TarsExecutionObservation = { state: "running", detail: null };
  const ports: TarsRuntimePorts = {
    store, now: () => NOW, validateScope: async () => {},
    prepareWorkspace: async () => "execution", prepareTask: async () => {}, findRun: async () => null, startRun: async () => "unexpected",
    observe: async () => observation,
    controlRun: async (current, operation) => {
      if (operation === "resume" && task.refuseResume) throw new Error("The run cannot be resumed.");
      controlled.push(`${operation}:${current.agentRunId}`);
    },
    respondTask: async (current, request) => { controlled.push(`${request.operation}:${current.agentRunId}`); },
    userTurnActive: async () => task.userTurnActive,
    userTurnEndedSince: async () => task.userTurnEnded,
    messages: conversations,
    hasUserTurn: () => false,
    deliverMessage: async () => "sent" as const,
    continueWork: async (current) => { continued.push(current.agentRunId!); return "continued-run"; },
  };
  const runtime = createTarsRuntime(ports);
  const created = store.create({ completionGoal: options.goal ?? "design", requestId: "one", title: "Investigate search", instruction: "Investigate why search misses results.",
    acceptanceCriteria: ["The cause is identified."], workspaceId: "source", repositoryPath: "/tmp/tars-repository", providerId: "codex", model: null, priority: 50, maxTurns: 30 }, NOW);
  const owned = store.patch(created.id, created.revision, { taskId: "task", executionWorkspaceId: "execution", agentRunId: "tars-run", state, ...row }, NOW);
  let clicks = 0;
  const act = async (operation: TarsControlOperation, source: TarsActInput["source"] = "click") => {
    const current = store.get(owned.id)!;
    return (await actTars({ requestId: `act-${clicks++}`, responsibilityId: current.id, expectedRevision: current.revision, operation, source },
      { conversations, runtime, now: () => NOW })).record;
  };
  return {
    store, controlled, continued, task, act, conversations,
    observe: (value: TarsExecutionObservation) => { observation = value; },
    tick: async () => { runtime.requestTick(); await runtime.drain(); await Promise.resolve(); await runtime.drain(); },
    current: () => store.get(owned.id)!,
    close: () => { runtime.stop(); database.close(); },
  };
}

describe("a Stop in the task of work Tars owns", () => {
  test("halts that turn only: the run is held, never cancelled, and the work is not handed to the user", async () => {
    const f = fixture("running");
    expect((await f.act("pause", "task")).status).toBe("applied");
    expect(f.controlled).toEqual(["pause:tars-run"]);
    expect(f.current()).toMatchObject({ state: "paused", detailCode: "stoppedInTask", agentRunId: "tars-run" });
    expect(f.current().state).not.toBe("takenOver");
    // The card offers Resume, as for any pause.
    expect(tarsControlsFor(f.current())).toContain("resume");
    f.close();
  });
  test("Tars carries on by itself once the user's next turn in the task has ended", async () => {
    const f = fixture("running");
    await f.act("pause", "task");
    // Nothing of the user's ended there yet: Tars never restarts the turn the user stopped.
    await f.tick();
    await f.tick();
    expect(f.controlled).toEqual(["pause:tars-run"]);
    expect(f.current()).toMatchObject({ state: "paused", detailCode: "stoppedInTask" });
    // The user sent a message in the task and that turn ended.
    f.task.userTurnEnded = true;
    await f.tick();
    expect(f.controlled).toEqual(["pause:tars-run", "resume:tars-run"]);
    expect(f.current()).toMatchObject({ state: "running", agentRunId: "tars-run" });
    expect(f.current().detailCode ?? null).toBeNull();
    // Resumed once: later passes only observe.
    await f.tick();
    expect(f.controlled.filter((item) => item.startsWith("resume"))).toHaveLength(1);
    f.close();
  });
  test("a pause from anywhere else stands until the user resumes it", async () => {
    for (const source of ["click", "fleet"] as const) {
      const f = fixture("running");
      await f.act("pause", source);
      expect(f.current()).toMatchObject({ state: "paused" });
      expect(f.current().detailCode).not.toBe("stoppedInTask");
      f.task.userTurnEnded = true;
      await f.tick();
      expect(f.controlled).toEqual(["pause:tars-run"]);
      expect(f.current().state).toBe("paused");
      f.close();
    }
  });
  test("a resume the run refuses leaves a plain pause with its reason, not a loop", async () => {
    const f = fixture("running");
    await f.act("pause", "task");
    f.task.userTurnEnded = true; f.task.refuseResume = true;
    await f.tick();
    await f.tick();
    expect(f.current().state).toBe("paused");
    expect(f.current().detailCode).not.toBe("stoppedInTask");
    f.close();
  });
  test("the user's own Resume lifts it at once", async () => {
    const f = fixture("running");
    await f.act("pause", "task");
    expect((await f.act("resume")).status).toBe("applied");
    expect(f.controlled).toEqual(["pause:tars-run", "resume:tars-run"]);
    expect(f.current().state).toBe("running");
    f.close();
  });
});

describe("only the explicit take over hands the work to the user", () => {
  test("take over transfers the work, and Hand back returns it", async () => {
    const f = fixture("running");
    expect((await f.act("takeover", "task")).status).toBe("applied");
    expect(f.current().state).toBe("takenOver");
    // Tars leaves it alone, whatever happens in the task.
    f.task.userTurnEnded = true;
    await f.tick();
    expect(f.current().state).toBe("takenOver");
    expect(tarsControlsFor(f.current())).toContain("handBack");
    expect((await f.act("handBack")).status).toBe("applied");
    expect(f.current().state).not.toBe("takenOver");
    f.close();
  });
  test("a row stored as taken over by an earlier task-view pause is handed back the same way", async () => {
    // Saved before this rule: a Stop in the task left the work taken over. It is not migrated.
    const f = fixture("takenOver", { detail: "taken-over", detailCode: "runPaused", detailParams: { reason: "taken-over" } });
    await f.tick();
    expect(f.current().state).toBe("takenOver");
    expect(tarsControlsFor(f.current())).toContain("handBack");
    expect((await f.act("handBack", "task")).status).toBe("applied");
    expect(f.current().state).not.toBe("takenOver");
    f.close();
  });
});

describe("while the user's own turn runs in the task", () => {
  test("a turn is the user's unless the run started or linked it", () => {
    const started = { kind: "turn-started" as const, idempotencyKey: "run:work:1", detail: {} };
    const linked = { kind: "turn-linked" as const, idempotencyKey: "run:work:1:linked", detail: { turnId: "run-turn" } };
    expect(isTarsUserTurnInTask(null, [])).toBe(false);
    // Nothing of the run's is in flight: the turn is the user's message.
    expect(isTarsUserTurnInTask("user-turn", [])).toBe(true);
    expect(isTarsUserTurnInTask("user-turn", [started, linked])).toBe(true);
    // The run's own turn, linked or still being started, is never mistaken for the user's.
    expect(isTarsUserTurnInTask("run-turn", [started, linked])).toBe(false);
    expect(isTarsUserTurnInTask("unlinked-turn", [started])).toBe(false);
    // A start that failed or was interrupted is settled.
    for (const outcome of ["failed", "interrupted"] as const)
      expect(isTarsUserTurnInTask("user-turn", [started, { kind: `turn-${outcome}` as const, idempotencyKey: `run:work:1:${outcome}`, detail: {} }])).toBe(true);
    // Words Tars said for the user are linked to the run: not the user's own turn.
    expect(isTarsUserTurnInTask("reply-turn", [{ kind: "turn-linked", idempotencyKey: "run:user-reply:reply-turn", detail: { turnId: "reply-turn" } }])).toBe(false);
  });
  test("the work reads as in progress in the user's hands, not as needing attention or taken over", async () => {
    const f = fixture("running");
    f.task.userTurnActive = true;
    f.observe({ state: "running", detail: "You are working in this task. Tars continues when your turn ends.", detailCode: "userTurnInTask", detailParams: null });
    await f.tick();
    expect(f.current()).toMatchObject({ state: "running", detailCode: "userTurnInTask", agentRunId: "tars-run" });
    expect(f.controlled).toEqual([]);
    applyAppLocale("en"); await i18n.changeLanguage("en");
    expect(describeTarsResponsibilityDetail(f.current())).toBe("You are working in this task. Tars continues when your turn ends.");
    // The turn ended: the same run is Tars's running work again.
    f.task.userTurnActive = false;
    f.observe({ state: "running", detail: null });
    await f.tick();
    expect(f.current()).toMatchObject({ state: "running", agentRunId: "tars-run" });
    expect(f.current().detailCode ?? null).toBeNull();
    f.close();
  });
  test("no command that starts or moves the run is applied: no second turn beside the user's", async () => {
    const f = fixture("paused");
    f.task.userTurnActive = true;
    for (const source of ["click", "fleet", "automatic"] as const) {
      const record = await f.act("resume", source);
      expect(record).toMatchObject({ status: "rejected", reason: "taskBusy" });
    }
    expect(f.controlled).toEqual([]);
    expect(f.current().state).toBe("paused");
    // Once the user's turn ended the same command applies.
    f.task.userTurnActive = false;
    expect((await f.act("resume")).status).toBe("applied");
    expect(f.controlled).toEqual(["resume:tars-run"]);
    f.close();
  });
  test("the user's own stop and take over still apply during their turn", async () => {
    const f = fixture("running");
    f.task.userTurnActive = true;
    expect((await f.act("pause", "task")).status).toBe("applied");
    expect((await f.act("takeover", "task")).status).toBe("applied");
    expect(f.current().state).toBe("takenOver");
    f.close();
  });
});

/** A run the user started in the task, as the host reads it once it ended. */
function userRun(state: "completed" | "cancelled" | "stopped" | "running") {
  return { agentRun: { id: "user-run", state, pauseReason: null, reasonDetail: null, workflow: { stages: [] }, currentStageIndex: 0 }, stages: [], events: [], report: null } as never;
}

describe("after the run the user started in the task has ended", () => {
  const original = { acceptanceCriteria: ["Fix search for empty queries."], previousRunIds: ["tars-run"] };

  test("an unrelated completion report cannot make the original work ready to publish", () => {
    const detail = {
      ...(userRun("completed") as object),
      report: { outcome: "completed", acceptanceCriteria: [{ text: "Update the help page.", status: "met" }] },
    } as Parameters<typeof tarsUserRunObservation>[0];
    const work = { ...original, completionGoal: "pullRequest" as const };
    expect(tarsUserRunObservation(detail, work, null)).toMatchObject({ state: "blocked", detailCode: "userRunEnded", resultUnverifiedRunId: null });
    expect(tarsUserRunObservation(detail, { ...work, publication: PUBLICATION }, null))
      .toMatchObject({ state: "completed", detailCode: "userRunAfterPublication", resultUnverifiedRunId: null });
    expect(tarsUserRunObservation(detail, { ...work, acceptanceCriteria: ["Update the help page."] }, null))
      .toMatchObject({ state: "resultReady", resultUnverifiedRunId: "user-run" });
  });

  test("while it goes on Tars follows it and says so plainly", () => {
    expect(tarsUserRunObservation(userRun("running"), { ...original, completionGoal: "design" }, null))
      .toMatchObject({ state: "running", detailCode: "followingUserRun" });
  });
  test("a run the user cancelled or stopped never cancels the work", () => {
    for (const state of ["cancelled", "stopped"] as const) {
      const observed = tarsUserRunObservation(userRun(state), { ...original, completionGoal: "design" }, null);
      expect(observed).toMatchObject({ state: "blocked", detailCode: "userRunEnded" });
    }
  });
  test("work whose pull request is already open keeps it and stays done", () => {
    for (const state of ["cancelled", "stopped"] as const) {
      const observed = tarsUserRunObservation(userRun(state), { ...original, completionGoal: "pullRequest", publication: PUBLICATION }, null);
      expect(observed).toMatchObject({ state: "completed", detailCode: "userRunAfterPublication" });
    }
    // A merge goal is not reached by an open pull request: Tars cannot tell, and asks.
    expect(tarsUserRunObservation(userRun("cancelled"), { ...original, completionGoal: "merge", publication: PUBLICATION }, null))
      .toMatchObject({ state: "blocked", detailCode: "userRunEnded" });
    // A pull request that was closed is not kept as done.
    expect(tarsUserRunObservation(userRun("cancelled"), { ...original, completionGoal: "pullRequest",
      publication: { ...PUBLICATION, watch: { stopped: "closed" } as never } }, null)).toMatchObject({ state: "blocked", detailCode: "userRunEnded" });
  });
  test("the runtime keeps the publication through the user's run and its end", async () => {
    const f = fixture("completed", { publication: PUBLICATION }, { goal: "pullRequest" });
    const followed = f.store.patch(f.current().id, f.current().revision, { agentRunId: "user-run", followedRunId: "user-run", previousRunIds: ["tars-run"], state: "running",
      detailCode: "followingUserRun" }, NOW);
    expect(isTarsFollowedRun(followed)).toBe(true);
    f.observe({ state: "completed", detail: "Your later run ended.", detailCode: "userRunAfterPublication", resultVerifiedRunId: null, resultUnverifiedRunId: null, unchangedRunId: null });
    await f.tick();
    expect(f.current()).toMatchObject({ state: "completed", detailCode: "userRunAfterPublication", agentRunId: "user-run" });
    expect(f.current().publication).toMatchObject({ state: "opened", number: 7, url: PUBLICATION.url });
    // Tars carries the work again: it is no longer only observing.
    expect(isTarsObservingUserRun(f.current())).toBe(false);
    expect(tarsControlsFor(f.current())).not.toEqual(["cancel"]);
    f.close();
  });
});

describe("work blocked because Tars cannot tell what the user's run left", () => {
  const blocked = (goal: TarsResponsibility["completionGoal"] = "design", extra: Partial<TarsResponsibility> = {}) => {
    const f = fixture("blocked", { agentRunId: "user-run", followedRunId: "user-run", previousRunIds: ["tars-run"],
      detail: "Your run in this work's task ended, and Tars cannot tell whether the work is done.", detailCode: "userRunEnded", ...extra }, { goal });
    f.observe({ state: "blocked", detail: f.current().detail, detailCode: "userRunEnded", resultVerifiedRunId: null, resultUnverifiedRunId: null, unchangedRunId: null });
    return f;
  };
  test("offers Resume, Accept as done and Cancel", () => {
    for (const goal of ["design", "pullRequest", "merge"] as const) {
      const f = blocked(goal);
      expect(tarsControlsFor(f.current())).toEqual(["resume", "acceptCompletion", "cancel"]);
      f.close();
    }
  });
  test("Resume starts one continuation in the same task, and a second click is refused", async () => {
    const f = blocked();
    const record = await f.act("resume");
    expect(record.status, `${record.reason} ${record.error}`).not.toBe("rejected");
    // The user's ended run is never resumed in place: a new run continues the work.
    expect(f.controlled).toEqual([]);
    const again = await f.act("resume");
    if (f.continued.length === 0) expect(again.status).toBe("rejected");
    // The new run is Tars's own, observed like any run of the work.
    f.observe({ state: "running", detail: null });
    await f.tick();
    await f.tick();
    expect(f.continued).toEqual(["user-run"]);
    expect(f.current()).toMatchObject({ agentRunId: "continued-run", state: "running" });
    expect(isTarsFollowedRun(f.current())).toBe(false);
    f.close();
  });
  test("Accept as done records the work as finished by the user, and keeps an open pull request", async () => {
    for (const goal of ["design", "pullRequest", "merge"] as const) {
      const f = blocked(goal, goal === "design" ? {} : { publication: PUBLICATION });
      expect((await f.act("acceptCompletion")).status).toBe("applied");
      expect(f.current()).toMatchObject({ state: "completed", detailCode: "finishedByUser" });
      if (goal !== "design") expect(f.current().publication).toMatchObject({ state: "opened", number: 7 });
      // It stays done on later passes.
      f.observe({ state: "completed", detail: null, detailCode: "finishedByUser" });
      await f.tick();
      expect(f.current().state).toBe("completed");
      f.close();
    }
  });
  test("Cancel ends the work", async () => {
    const f = blocked();
    expect((await f.act("cancel")).status).toBe("applied");
    expect(f.current().state).toBe("cancelled");
    f.close();
  });
});

describe("the words for these states", () => {
  test("exist in English and Korean", async () => {
    for (const locale of ["en", "ko"] as const) {
      applyAppLocale(locale); await i18n.changeLanguage(locale);
      for (const key of ["detail.userTurnInTask", "detail.stoppedInTask", "detail.userRunAfterPublication", "detail.userRunEnded", "detail.followingUserRun", "owner.turnStopped"]) {
        const text = i18n.t(`shell:tars.${key}`);
        expect(text, `${locale} ${key}`).not.toContain("tars.");
        expect(text.length, `${locale} ${key}`).toBeGreaterThan(8);
      }
    }
    applyAppLocale("en"); await i18n.changeLanguage("en");
  });
});

/**
 * The actual host and runtime over real Tars, run and assignment stores, with
 * the task services faked: what the host itself reads of the task's turn and
 * of a run the user started there and then stopped.
 */
function hostLook() {
  const source = `
    import { mock } from "bun:test";
    import { Database } from "bun:sqlite";
    import { TarsStore } from "./electron/persistence/tars-store";
    import { TarsConversationStore } from "./electron/persistence/tars-conversation-store";
    import { TarsProfileStore } from "./electron/persistence/tars-profile-store";
    import { AgentRunStore } from "./electron/persistence/agent-run-store";
    import { AgentAssignmentStore } from "./electron/persistence/agent-assignment-store";
    import { createAssignRuntime } from "./electron/host-service/supervision/assign-runtime";
    import { createAgentRun } from "./src/lib/agent-runs/domain";
    import { BUILTIN_AGENTS } from "./src/lib/agents/starters";
    import { tarsWorkflow } from "./electron/host-service/tars-execution";
    const db = new Database(":memory:");
    const persistence = { tars: new TarsStore(db), tarsConversations: new TarsConversationStore(db), tarsProfiles: new TarsProfileStore(db),
      agentAssignments: new AgentAssignmentStore(db), agentRuns: new AgentRunStore(db) };
    const assignments = createAssignRuntime({ store: persistence.agentAssignments });
    const repositoryPath = "/tmp/tars-user-turn-repository";
    const now = "2026-11-11T00:00:00.000Z", later = "2026-11-11T01:00:00.000Z";
    const turns = {};
    const reports = {};
    mock.module("./electron/host-service/persistence", () => ({ ensureHostServicePersistenceReady: () => persistence }));
    mock.module("./electron/host-service/supervision/assign-host", () => ({ hostAgents: () => BUILTIN_AGENTS }));
    mock.module("./electron/providers/runtime", () => ({ providerRuntime: {} }));
    mock.module("./electron/host-service/local-mcp-runtime", () => ({
      listKnownRepositories: async () => [{ repositoryPath, repositoryName: "repo", defaultBranch: "main", workspaces: [
        { id: "source", path: repositoryPath, branch: "main" }, { id: "execution", path: repositoryPath + "/.stave/execution", branch: "tars/search" }] }],
      getTaskSupervisionSnapshot: async ({ taskId }) => ({ exists: true, archived: false, repositoryPath, providerId: "codex", activeTurnId: turns[taskId] ?? null,
        pendingApprovalCount: 0, pendingUserInputCount: 0 }),
    }));
    const { createHostTarsRuntime } = await import("./electron/host-service/tars-host");
    const runtime = createHostTarsRuntime({ assignments, agentRuns: { get: async ({ agentRunId }) => ({ events: [], ...persistence.agentRuns.getAggregate(agentRunId), report: reports[agentRunId] ?? null }) },
      readPullRequest: async () => null, workBranch: { origin: async () => null, contains: async () => false } });
    const consent = { checkIns: "when-stuck", permissionMode: "auto", authorizedEffectStageIds: [] };
    const run = (id, row, state, at, overrides = {}) => {
      const change = createAgentRun({ id, input: { workspaceId: row.executionWorkspaceId, leadTaskId: row.taskId, origin: "agent",
        workflow: tarsWorkflow(row, at), assignment: row.instruction, consent, ...overrides },
        repositoryPath, fingerprint: { providerId: "codex", model: "test-model" }, now: new Date(at) });
      persistence.agentRuns.create(change, new Date(at));
      if (state !== change.agentRun.state) persistence.agentRuns.apply({ agentRun: { ...change.agentRun, state }, upserts: [], events: [] }, new Date(at));
      return change.agentRun;
    };
    const delegate = (requestId, goal, state, runState, patch = {}) => {
      const created = persistence.tars.create({ requestId, title: "Investigate search", instruction: "Investigate why search misses results.",
        acceptanceCriteria: ["The cause is identified."], completionGoal: goal, workspaceId: "source", repositoryPath, providerId: "codex" }, now);
      const row = persistence.tars.patch(created.id, created.revision, { taskId: requestId + "-task", executionWorkspaceId: "execution", state,
        agentRunId: "tars-run-" + requestId, ...patch }, now);
      assignments.recordTaskAgent({ requestId: "tars-" + row.id, taskId: row.taskId, workspaceId: "execution", repositoryPath,
        agent: BUILTIN_AGENTS.find(agent => agent.id === "supervisor"), providerId: "codex", model: null, assignment: row.instruction });
      run(row.agentRunId, row, runState, now);
      return row;
    };
    const tick = async () => { runtime.requestTick(); await runtime.drain(); await Promise.resolve(); await runtime.drain(); };
    const get = (row) => persistence.tars.get(row.id);
    const steps = {};
    const publication = { state: "opened", failedStep: null, commit: "abcdef1", branch: "tars/search", base: "main", commitMessage: "fix: search", title: "Fix search",
      url: "https://github.com/example/repo/pull/7", number: 7, error: null, reason: null, updatedAt: now };

    // Tars's own run is going; the user sends a message in its task.
    const own = delegate("own", "design", "running", "running");
    await tick();
    steps.before = get(own);
    turns[own.taskId] = "user-turn";
    await tick();
    steps.userTurn = get(own);
    // The run's own turn, whose start it has recorded, is never read as the user's.
    turns[own.taskId] = "run-turn";
    persistence.agentRuns.apply({ agentRun: persistence.agentRuns.getAgentRun(own.agentRunId), upserts: [],
      events: [{ kind: "turn-started", idempotencyKey: own.agentRunId + ":work:1", detail: { stageId: "work", attempt: 1 } }] }, new Date(later));
    await tick();
    steps.runTurn = get(own);
    turns[own.taskId] = null;
    await tick();
    steps.after = get(own);

    // Work with an open pull request, and work without one: the user starts a run in its task and stops it.
    for (const [id, goal, patch] of [["published", "pullRequest", { publication: { ...publication, agentRunId: "tars-run-published" } }], ["plain", "design", {}]]) {
      const row = delegate(id, goal, "completed", "completed", patch);
      run("user-run-" + id, row, "running", later, { workflow: { ...tarsWorkflow(row, later), id: "user-workflow" }, assignment: "Also cover the empty query." });
      await tick();
      steps[id + "Following"] = get(row);
      persistence.agentRuns.apply({ agentRun: { ...persistence.agentRuns.getAgentRun("user-run-" + id), state: "cancelled" }, upserts: [], events: [] }, new Date(later));
      await tick();
      steps[id + "Ended"] = get(row);
    }
    const work = delegate("unrelated", "pullRequest", "resultReady", "completed");
    const user = run("user-run-unrelated", work, "running", later, { workflow: { ...tarsWorkflow(work, later), id: "user-workflow" }, assignment: "Update the help page." });
    await tick();
    steps.unrelatedFollowing = get(work);
    reports[user.id] = { outcome: "completed", links: [], acceptanceCriteria: [{ text: "Update the help page.", status: "met" }] };
    persistence.agentRuns.apply({ agentRun: { ...persistence.agentRuns.getAgentRun(user.id), state: "completed" }, upserts: [], events: [] }, new Date(later));
    await tick();
    steps.unrelatedEnded = get(work);
    runtime.stop(); db.close();
    console.log(JSON.stringify(steps));
  `;
  const result = Bun.spawnSync({ cmd: [process.execPath, "--eval", source], cwd: path.join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  return JSON.parse(result.stdout.toString());
}

describe("what the host reads of the task", () => {
  test("the host follows user turns and runs without cancelling work or accepting an unrelated result", () => {
    const steps = hostLook();
    expect(steps.before).toMatchObject({ state: "running", agentRunId: "tars-run-own" });
    expect(steps.userTurn).toMatchObject({ state: "running", detailCode: "userTurnInTask", agentRunId: "tars-run-own" });
    expect(steps.userTurn.followedRunId ?? null).toBeNull();
    // The run's own turn is not the user's, and once the task is free the work reads as before.
    expect(steps.runTurn.detailCode ?? null).not.toBe("userTurnInTask");
    expect(steps.after).toMatchObject({ state: "running", agentRunId: "tars-run-own" });
    expect(steps.after.detailCode ?? null).not.toBe("userTurnInTask");
    // A run the user started and stopped keeps the work's open pull request and leaves it done.
    expect(steps.publishedFollowing).toMatchObject({ state: "running", detailCode: "followingUserRun", agentRunId: "user-run-published" });
    expect(steps.publishedFollowing.publication).toMatchObject({ state: "opened", number: 7 });
    expect(steps.publishedEnded).toMatchObject({ state: "completed", detailCode: "userRunAfterPublication" });
    expect(steps.publishedEnded.publication).toMatchObject({ state: "opened", number: 7, url: "https://github.com/example/repo/pull/7" });
    // Without one the work is blocked with ways on, never cancelled with the user's run.
    expect(steps.plainEnded).toMatchObject({ state: "blocked", detailCode: "userRunEnded", agentRunId: "user-run-plain" });
    expect(tarsControlsFor(steps.plainEnded)).toEqual(["resume", "acceptCompletion", "cancel"]);
    expect(steps.unrelatedFollowing).toMatchObject({ state: "running", detailCode: "followingUserRun", agentRunId: "user-run-unrelated" });
    expect(steps.unrelatedEnded).toMatchObject({ state: "blocked", detailCode: "userRunEnded", resultUnverifiedRunId: null, agentRunId: "user-run-unrelated" });
    expect(tarsCanAutoPublish(steps.unrelatedEnded)).toBe(false);
    expect(tarsControlsFor(steps.unrelatedEnded)).toEqual(["resume", "acceptCompletion", "cancel"]);
  });
});
