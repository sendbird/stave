import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { AgentRunChangedEvent, AgentRunCommandResponse, AgentRunDetail } from "../src/lib/agent-runs/api";
import { isOlderAgentRunDetail } from "../src/lib/agent-runs/agent-run-view";
import { describeAgentRunNotification } from "../src/lib/agent-runs/notifications";
import type { AppNotification } from "../src/lib/notifications/notification.types";
import { useAppStore } from "../src/store/app.store";
import { buildBridgeAttentionProjection } from "../src/lib/bridge/attention-projection";
import {
  dropEndedAgentRuns,
  ENDED_AGENT_RUN_RETENTION_MS,
  planAgentRunNotificationWrite,
  subscribeBridgeRunNotificationReconciliation,
  useBridgeAgentRunsStore,
} from "../src/store/bridge-agent-runs-store";
import {
  agentRunsStoreBridge,
  agentRunTaskKey,
  selectAgentRunFailure,
  selectAgentRunTurnDivider,
  useAgentRunsStore,
} from "../src/store/agent-runs-store";
import { AGENT_RUN_NOW, agentRunDetail, agentRunEvent, agentRunFixture, patchCurrent } from "./fixtures/agent-run-fixtures";
import { currentStageRecord } from "../src/lib/agent-runs/domain";

import { registerAgentRunBridge, startAgentRunForSend } from "../src/store/agent-run-send";
import { useAgentAssignmentsStore, type TaskAgent } from "../src/store/agent-assignments-store";

const originalWindow = globalThis.window;
const at = (minutes: number) => new Date(AGENT_RUN_NOW.getTime() + minutes * 60_000).toISOString();

/** An agent run detail as read at `minutes` past the start, with the given events. */
function readAt(
  minutes: number,
  events: AgentRunDetail["events"] = [],
  overrides: { id?: string; state?: AgentRunDetail["agentRun"]["state"]; createdAt?: string } = {},
): AgentRunDetail {
  const aggregate = agentRunFixture({ id: overrides.id ?? "agent-run-1" });
  return agentRunDetail(
    {
      ...aggregate,
      agentRun: {
        ...aggregate.agentRun,
        state: overrides.state ?? aggregate.agentRun.state,
        createdAt: overrides.createdAt ?? aggregate.agentRun.createdAt,
        updatedAt: at(minutes),
      },
    },
    events,
  );
}

/** Installs `window.api.agentRuns` with the given answers. */
function installAgentRunsApi(api: Record<string, (...args: never[]) => Promise<unknown>>) {
  Object.assign(globalThis, { window: { api: { agentRuns: { subscribeChanged: () => () => {}, ...api } } } });
}

function captureNotificationCreates() {
  const created: string[] = [];
  Object.assign(window.api!, { persistence: {
    listNotifications: async () => ({ ok: true, notifications: [] }),
    createNotification: async ({ notification }: { notification: { kind: string } }) => {
      created.push(notification.kind);
      return { ok: true, inserted: true, notification: null };
    },
    markNotificationRead: async () => ({ ok: true, notification: null }),
    markAllNotificationsRead: async () => ({ ok: true, count: 0 }),
  } });
  return created;
}

function resetStores() {
  useAgentRunsStore.setState({
    workspaceId: "ws-1",
    loadedWorkspaceId: "ws-1",
    agentRunIdByTask: {},
    agentRunIdsByTask: {},
    details: {},
    dividersByAgentRun: {},
    failureByAgentRun: {},
    pendingByAgentRun: {},
  });
  useBridgeAgentRunsStore.setState({ details: {}, latestRunByTask: {}, loaded: false, unreadRunIds: null });
}

beforeEach(resetStores);
afterEach(() => {
  Object.assign(globalThis, { window: originalWindow });
  resetStores();
});

describe("run details in the renderer", () => {
  test.each(["interstage", "blocked", "paused"] as const)("real send bridge hydrates a %s run without starting it", async (scenario) => {
    const before = useAppStore.getState();
    const detail = readAt(0, [], { state: scenario === "paused" ? "paused" : "running" });
    if (scenario === "blocked") detail.stages[0]!.status = "blocked";
    let lists = 0;
    let starts = 0;
    installAgentRunsApi({
      list: async () => { lists++; return { ok: true, agentRuns: [detail.agentRun] }; },
      get: async () => ({ ok: true, agentRun: detail }),
      start: async () => { starts++; return { ok: false, agentRun: null }; },
    });
    useAppStore.setState({ activeWorkspaceId: "ws-1" });
    useAgentAssignmentsStore.setState({ byTaskId: { "task-1": { agentConfigId: "implementer", agentName: "Implementer" } as TaskAgent } });
    useAgentRunsStore.setState({ loadedWorkspaceId: null });
    // The store registers this bridge on import; another test file may have replaced it since.
    registerAgentRunBridge(agentRunsStoreBridge);
    try {
      const loading = useAgentRunsStore.getState().loadWorkspace("ws-1");
      const result = await startAgentRunForSend({ set: (update) => useAppStore.setState(update),
        workspaceId: "ws-1", taskId: "task-1", providerId: "codex", prompt: "Continue this stage",
        promptDraft: { attachedFilePaths: [], attachments: [] }, turnActive: false, queued: false,
        turnOrigin: "conversation", preservePromptDraft: true });
      await loading;
      expect(result).toBeNull();
      expect(starts).toBe(0);
      expect(lists).toBe(1);
      expect(useAgentRunsStore.getState().loadedWorkspaceId).toBe("ws-1");
    } finally {
      useAgentAssignmentsStore.setState({ byTaskId: {} });
      useAppStore.setState(before, true);
    }
  });

  test("failed detail reads remain unknown and a later load retries", async () => {
    const detail = readAt(0);
    let fail = true;
    installAgentRunsApi({ list: async () => ({ ok: true, agentRuns: [detail.agentRun] }),
      get: async () => fail ? { ok: false, agentRun: null } : { ok: true, agentRun: detail } });
    await useAgentRunsStore.getState().loadWorkspace("ws-1");
    expect(useAgentRunsStore.getState().loadedWorkspaceId).toBeNull();
    fail = false;
    await useAgentRunsStore.getState().loadWorkspace("ws-1");
    expect(useAgentRunsStore.getState().loadedWorkspaceId).toBe("ws-1");
  });

  test("a late workspace load cannot replace a newer workspace", async () => {
    const detail = readAt(0);
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    installAgentRunsApi({ list: async ({ workspaceId }: { workspaceId: string }) => {
      if (workspaceId === "ws-1") await ready;
      return { ok: true, agentRuns: workspaceId === "ws-1" ? [detail.agentRun] : [] };
    }, get: async () => ({ ok: true, agentRun: detail }) });
    const old = useAgentRunsStore.getState().loadWorkspace("ws-1");
    await useAgentRunsStore.getState().loadWorkspace("ws-2");
    release();
    await old;
    expect(useAgentRunsStore.getState().loadedWorkspaceId).toBe("ws-2");
    expect(useAgentRunsStore.getState().details).toEqual({});
  });

  test.each(["completed", "stopped"] as const)("cold load does not replay %s history, while live changes still announce", async (state) => {
    const ended = readAt(0, [], { state });
    const recent = readAt(1, [], { id: "recent", state });
    recent.agentRun.updatedAt = new Date().toISOString();
    installAgentRunsApi({
      list: async () => ({ ok: true, agentRuns: [ended.agentRun, recent.agentRun] }),
      get: async ({ agentRunId }: { agentRunId: string }) => ({ ok: true, agentRun: agentRunId === "recent" ? recent : ended }),
    });
    const created = captureNotificationCreates();
    await useBridgeAgentRunsStore.getState().load();
    expect(created).toEqual([]);
    expect(Object.keys(useBridgeAgentRunsStore.getState().details)).toEqual(["recent"]);
    await useBridgeAgentRunsStore.getState().refresh("recent");
    expect(created).toEqual([state === "completed" ? "agent_run.completed" : "agent_run.blocked"]);
  });

  test.each([true, false])("cold load discards a superseded expiry before old successor retention (expiry first: %s)", async (expiryFirst) => {
    const expired = readAt(0, [], { id: "old", state: "stopped" });
    expired.agentRun.stopReason = "expired";
    const successor = readAt(2, [], { id: "new", state: "completed", createdAt: at(1) });
    const runs = expiryFirst ? [expired, successor] : [successor, expired];
    installAgentRunsApi({ list: async () => ({ ok: true, agentRuns: runs.map((detail) => detail.agentRun) }),
      get: async ({ agentRunId }: { agentRunId: string }) => ({ ok: true, agentRun: runs.find((detail) => detail.agentRun.id === agentRunId) }) });
    const created = captureNotificationCreates();
    await useBridgeAgentRunsStore.getState().load();
    expect(useBridgeAgentRunsStore.getState().details).toEqual({});
    expect(created).toEqual([]);
    // A delayed read after the successor was pruned cannot resurrect the expiry.
    await useBridgeAgentRunsStore.getState().refresh("old");
    expect(useBridgeAgentRunsStore.getState().details).toEqual({});
    expect(created).toEqual([]);
  });

  test.each([true, false])("obsolete episodes resolve across either hydration order (notifications first: %s)", async (notificationsFirst) => {
    const before = useAppStore.getState();
    const current = readAt(2, [], { id: "current", state: "stopped", createdAt: at(1) });
    current.agentRun.stopReason = "expired";
    const draft = describeAgentRunNotification(current, { repositoryPath: "/tmp/repo", repositoryName: "Repo", workspaceName: "Workspace", taskTitle: "Task" })!;
    const currentNotification = { ...draft, createdAt: at(2), readAt: null } as AppNotification;
    const obsolete = { ...currentNotification, id: "old-blocker", payload: { agentRunId: "old" } };
    const completion = { ...obsolete, id: "completion", kind: "agent_run.completed" } as AppNotification;
    const read: string[] = [];
    useAppStore.setState({ notifications: [], markNotificationRead: async ({ id, resolvedAt }) => {
      read.push(id);
      useAppStore.setState((state) => ({ notifications: state.notifications.map((notification) => notification.id === id
        ? { ...notification, readAt: at(3), resolvedAt } : notification) }));
    } });
    const off = subscribeBridgeRunNotificationReconciliation();
    try {
      const hydrate = () => useAppStore.setState({ notifications: [obsolete, currentNotification, completion] });
      if (notificationsFirst) hydrate();
      expect(read).toEqual([]);
      useBridgeAgentRunsStore.setState({ details: { current }, loaded: true, unreadRunIds: new Set() });
      if (!notificationsFirst) hydrate();
      expect(read).toEqual(["old-blocker"]);
      expect(useAppStore.getState().notifications.find((notification) => notification.id === "old-blocker")?.resolvedAt).toBeDefined();
      useBridgeAgentRunsStore.getState().pruneEnded(Date.now());
      expect(read).toEqual(["old-blocker"]);
    } finally { off(); useAppStore.setState(before, true); }
  });

  test("cold Bridge restores an old expired request regardless of notification reads or cache age", async () => {
    const pending = readAt(0, [], { id: "expired", state: "stopped" });
    pending.agentRun.stopReason = "expired";
    let requested: unknown;
    installAgentRunsApi({
      list: async (args: unknown) => { requested = args; return { ok: true, agentRuns: [pending.agentRun] }; },
      get: async () => ({ ok: true, agentRun: pending }),
    });
    const created = captureNotificationCreates();
    await useBridgeAgentRunsStore.getState().load();
    expect(created).toEqual(["agent_run.blocked"]);
    expect(requested).toMatchObject({ includeAttention: true });
    useBridgeAgentRunsStore.getState().pruneEnded(AGENT_RUN_NOW.getTime() + 60 * 60_000);
    const detail = useBridgeAgentRunsStore.getState().details.expired!;
    expect(detail).toBeDefined();
    const input = { notifications: [], liveWorkspaces: [], prWorkspaces: [], agentRuns: [{ detail,
      repositoryPath: "/tmp/repo", repositoryName: "Repo", workspaceId: "ws-1", workspaceName: "Workspace" }] };
    const current = buildBridgeAttentionProjection(input);
    expect(current.blockingItems).toHaveLength(1);
    expect(buildBridgeAttentionProjection({ ...input, snoozedAttentionIds: new Set([current.items[0]!.id]) }).items).toEqual([]);
    expect(buildBridgeAttentionProjection(input).blockingItems).toHaveLength(1);
    expect(buildBridgeAttentionProjection({ ...input, suppressedOutcomeTaskKeys: new Set([JSON.stringify(["ws-1", "task-1"])]) }).items).toEqual([]);
  });

  test("an incomplete run read does not claim authority over missing requests", async () => {
    installAgentRunsApi({ list: async () => ({ ok: true, agentRuns: [readAt(0).agentRun] }),
      get: async () => ({ ok: false, agentRun: null }) });
    await useBridgeAgentRunsStore.getState().load();
    expect(useBridgeAgentRunsStore.getState().loaded).toBe(false);
  });

  test("state advancement marks stale blocker episodes read before cache eviction", async () => {
    const before = useAppStore.getState();
    const blocked = readAt(1, [], { state: "paused" });
    blocked.agentRun.pauseReason = "limit-reached";
    const draft = describeAgentRunNotification(blocked, { repositoryPath: "/tmp/repo", repositoryName: "Repo", workspaceName: "Workspace", taskTitle: "Task" })!;
    const completion = readAt(2, [], { state: "completed" });
    const read: string[] = [];
    useAppStore.setState({ notifications: [{ id: draft.id, kind: "agent_run.blocked", title: "Blocked", body: "Need input",
      repositoryPath: "/tmp/repo", repositoryName: "Repo", workspaceId: "ws-1", workspaceName: "Workspace", taskId: "task-1", taskTitle: "Task",
      turnId: null, providerId: "codex", action: null, payload: { agentRunId: completion.agentRun.id }, createdAt: at(0), readAt: null }],
      markNotificationRead: async ({ id, resolvedAt }) => {
        read.push(id);
        useAppStore.setState((state) => ({ notifications: state.notifications.map((notification) => ({ ...notification, readAt: at(3), resolvedAt })) }));
      } });
    useBridgeAgentRunsStore.setState({ loaded: true, unreadRunIds: new Set(), details: { [blocked.agentRun.id]: blocked } });
    const off = subscribeBridgeRunNotificationReconciliation();
    try {
      installAgentRunsApi({ get: async () => ({ ok: true, agentRun: completion }) });
      await useBridgeAgentRunsStore.getState().refresh(completion.agentRun.id);
      expect(read).toEqual([draft.id]);
    } finally { off(); useAppStore.setState(before, true); }
  });

  test("an older read of a run is recognized, with equal times settled by the last event", () => {
    const newer = readAt(5, [agentRunEvent("agent-run-started", {}), agentRunEvent("stage-completed", {})]);
    const older = readAt(3, newer.events.slice(0, 1));
    expect(isOlderAgentRunDetail(older, newer)).toBe(true);
    expect(isOlderAgentRunDetail(newer, older)).toBe(false);
    expect(isOlderAgentRunDetail(older, undefined)).toBe(false);
    // Same time: fewer events is older; the same read replaces itself (it may carry the report).
    expect(isOlderAgentRunDetail(readAt(5, newer.events.slice(0, 1)), newer)).toBe(true);
    expect(isOlderAgentRunDetail(readAt(5, newer.events), newer)).toBe(false);
    expect(isOlderAgentRunDetail(readAt(1, [], { id: "agent-run-2" }), newer)).toBe(false);
  });

  test("a response that arrives after a newer one does not replace it, in either store", async () => {
    const newer = readAt(5);
    const older = readAt(3);
    installAgentRunsApi({
      signOff: async () => ({ ok: true, agentRun: newer }) satisfies AgentRunCommandResponse,
      get: async () => ({ ok: true, agentRun: older }) satisfies AgentRunCommandResponse,
    });
    await useAgentRunsStore.getState().runCommand("signOff", { agentRunId: "agent-run-1", stageId: "understand", attempt: 1 });
    await useAgentRunsStore.getState().refreshAgentRun("agent-run-1");
    expect(useAgentRunsStore.getState().details["agent-run-1"]).toBe(newer);

    useBridgeAgentRunsStore.setState({ details: { "agent-run-1": newer } });
    await useBridgeAgentRunsStore.getState().refresh("agent-run-1");
    expect(useBridgeAgentRunsStore.getState().details["agent-run-1"]).toBe(newer);
  });

  test("a failed command belongs to the stage it was about, not to the next stage's card", async () => {
    installAgentRunsApi({
      signOff: async () => ({ ok: false, agentRun: null, code: "failed", message: "gh is signed out." }),
      pause: async () => ({ ok: false, agentRun: null, code: "failed", message: "Could not pause." }),
      get: async () => ({ ok: true, agentRun: readAt(1) }),
    });
    const store = useAgentRunsStore.getState();
    await store.runCommand("signOff", { agentRunId: "agent-run-1", stageId: "understand", attempt: 1 });
    let state = useAgentRunsStore.getState();
    expect(selectAgentRunFailure(state, "agent-run-1", "understand:1")).toBe("gh is signed out.");
    expect(selectAgentRunFailure(state, "agent-run-1", "build:1")).toBeNull();
    expect(selectAgentRunFailure(state, "agent-run-1", "understand:2")).toBeNull();
    expect(selectAgentRunFailure(state, "agent-run-1", null)).toBe("gh is signed out.");

    // An agent-run-wide command is scoped to the stage the agent run was on.
    await store.refreshAgentRun("agent-run-1");
    await store.runCommand("pause", { agentRunId: "agent-run-1" });
    state = useAgentRunsStore.getState();
    expect(state.failureByAgentRun["agent-run-1"]?.stageKey).toBe("understand:1");
    expect(selectAgentRunFailure(state, "agent-run-1", "build:1")).toBeNull();
  });

  test("an earlier run's transcript dividers stay once a second run starts on the task", async () => {
    const first = readAt(
      10,
      [
        agentRunEvent("agent-run-started", {}),
        agentRunEvent("turn-started", { stageId: "understand", attempt: 1, reason: "stage-start" }, { idempotencyKey: "m:understand:1:turn:1" }),
        agentRunEvent("turn-linked", { stageId: "understand", attempt: 1, turnId: "turn-1" }, { idempotencyKey: "m:understand:1:turn:1:linked" }),
      ],
      { state: "cancelled" },
    );
    const second = readAt(
      20,
      [
        agentRunEvent("agent-run-started", {}),
        agentRunEvent("turn-started", { stageId: "understand", attempt: 1, reason: "stage-start" }, { idempotencyKey: "n:understand:1:turn:1" }),
        agentRunEvent("turn-linked", { stageId: "understand", attempt: 1, turnId: "turn-9" }, { idempotencyKey: "n:understand:1:turn:1:linked" }),
      ],
      { id: "agent-run-2", createdAt: at(15) },
    );
    const byId: Record<string, AgentRunDetail> = { "agent-run-1": first, "agent-run-2": second };
    installAgentRunsApi({ get: async ({ agentRunId }: { agentRunId: string }) => ({ ok: true, agentRun: byId[agentRunId] }) });
    await useAgentRunsStore.getState().refreshAgentRun("agent-run-1");
    await useAgentRunsStore.getState().refreshAgentRun("agent-run-2");
    const state = useAgentRunsStore.getState();
    expect(state.agentRunIdByTask[agentRunTaskKey("ws-1", "task-1")]).toBe("agent-run-2");
    expect(selectAgentRunTurnDivider(state, "ws-1", "task-1", "turn-1")).toBe("Stage 1 · Understand — run started");
    expect(selectAgentRunTurnDivider(state, "ws-1", "task-1", "turn-9")).toBe("Stage 1 · Understand — run started");
    expect(selectAgentRunTurnDivider(state, "ws-1", "task-1", "turn-unknown")).toBeNull();
  });

  test("Bridge keeps an ended run for half an hour after it ends, and active ones always", () => {
    const ended = readAt(0, [], { id: "ended", state: "stopped" });
    const running = readAt(0, [], { id: "running" });
    const details = { ended, running };
    const end = AGENT_RUN_NOW.getTime();
    expect(dropEndedAgentRuns(details, end + ENDED_AGENT_RUN_RETENTION_MS)).toBe(details);
    expect(Object.keys(dropEndedAgentRuns(details, end + ENDED_AGENT_RUN_RETENTION_MS + 1))).toEqual(["running"]);

    useBridgeAgentRunsStore.setState({ details });
    useBridgeAgentRunsStore.getState().pruneEnded(end + 2 * ENDED_AGENT_RUN_RETENTION_MS);
    expect(Object.keys(useBridgeAgentRunsStore.getState().details)).toEqual(["running"]);
  });

  test("a superseded expiry is discarded before the newer run leaves the cache", () => {
    const expired = readAt(0, [], { id: "old", state: "stopped" });
    expired.agentRun.stopReason = "expired";
    const completed = readAt(2, [], { id: "new", state: "completed", createdAt: at(1) });
    expect(dropEndedAgentRuns({ old: expired, new: completed }, AGENT_RUN_NOW.getTime() + 60 * 60_000)).toEqual({});
  });
});

describe("agent run stops across a relaunch", () => {
  const context = { repositoryPath: "/tmp/repo", repositoryName: "Repo", workspaceName: "Workspace", taskTitle: "Task" };
  /** This app session started at minute 10. */
  const APP_STARTED_AT = at(10);
  /** An event at `minutes`, with the sequence the store gave it. */
  const eventAt = (kind: Parameters<typeof agentRunEvent>[0], minutes: number, sequence: number, detail: Record<string, unknown> = {}) =>
    ({ ...agentRunEvent(kind, detail, { createdAt: at(minutes) }), sequence });

  /** A run Stave paused at `minutes`, with the earlier events given. */
  function pausedAt(minutes: number, id = "agent-run-1", earlier: AgentRunDetail["events"] = []) {
    const paused = readAt(minutes, [eventAt("agent-run-started", -100, 1), ...earlier, eventAt("paused", minutes, 50)], { id, state: "paused" });
    paused.agentRun.pauseReason = "task-identity-changed";
    return paused;
  }

  /** A run whose stage blocked at `blockedMinutes`, paused by the host at `pausedMinutes` as it booted at `bootMinutes`. */
  function blockedThenPaused(blockedMinutes: number, pausedMinutes: number, bootMinutes: number) {
    const aggregate = patchCurrent(agentRunFixture(), { status: "blocked", detail: "Needs a token" });
    const record = currentStageRecord(aggregate);
    const detail = agentRunDetail({
      ...aggregate,
      agentRun: { ...aggregate.agentRun, state: "paused", pauseReason: "task-identity-changed", updatedAt: at(pausedMinutes) },
    }, [
      eventAt("agent-run-started", -100, 1),
      eventAt("stage-blocked", blockedMinutes, 2, { stageId: record.stageId, attempt: record.attempt }),
      eventAt("host-started", bootMinutes, 3),
      eventAt("paused", pausedMinutes, 4),
    ]);
    return detail;
  }

  /** A run that expired at `minutes`, in a session whose host booted at `bootMinutes`. */
  function expiredAt(minutes: number, bootMinutes: number, id = "agent-run-1") {
    const expired = readAt(minutes, [
      eventAt("agent-run-started", -100, 1),
      eventAt("host-started", bootMinutes, 2),
      eventAt("agent-run-ended", minutes, 3, { outcome: "stopped", reason: "expired" }),
    ], { id, state: "stopped" });
    expired.agentRun.stopReason = "expired";
    return expired;
  }

  const plan = (detail: AgentRunDetail, overrides: Partial<Parameters<typeof planAgentRunNotificationWrite>[0]> = {}) => {
    const notification = describeAgentRunNotification(detail, context)!;
    const write = planAgentRunNotificationWrite({ detail, notification, restoring: true, appStartedAt: APP_STARTED_AT, now: at(20), ...overrides });
    return { silent: write.silent, read: write.notification.readAt ?? null };
  };
  const QUIET = { silent: true, read: at(20) };
  const ANNOUNCED = { silent: false, read: null };

  function captureCreates() {
    const created: Array<{ id: string; kind: string; readAt?: string | null }> = [];
    Object.assign(window.api!, { persistence: {
      listNotifications: async () => ({ ok: true, notifications: [] }),
      createNotification: async ({ notification }: { notification: { id: string; kind: string; readAt?: string | null } }) => {
        created.push(notification);
        return { ok: true, inserted: true, notification: null };
      },
      markNotificationRead: async () => ({ ok: true, notification: null }),
      markAllNotificationsRead: async () => ({ ok: true, count: 0 }),
    } });
    return created;
  }

  test("a stop from before this app session is restored quietly; one from this session is announced", () => {
    expect(plan(pausedAt(0))).toEqual(QUIET);
    // The host stopped it while this session booted, at or after its start: never announced yet.
    expect(plan(pausedAt(10))).toEqual(ANNOUNCED);
    expect(plan(pausedAt(12))).toEqual(ANNOUNCED);
    // Without the session start Stave cannot place the stop: announce.
    expect(plan(pausedAt(0), { appStartedAt: null })).toEqual(ANNOUNCED);
    // A change seen live is always announced.
    expect(plan(pausedAt(0), { restoring: false })).toEqual(ANNOUNCED);
  });

  test("a pause the host recorded at boot on an already blocked stage is announced, not dated by the old block", () => {
    expect(plan(blockedThenPaused(0, 12, 11))).toEqual(ANNOUNCED);
    // The same pause from an earlier session stays quiet.
    expect(plan(blockedThenPaused(0, 5, 4))).toEqual(QUIET);
  });

  test("an expiry from an earlier session stays quiet; one recorded while this session booted is announced", () => {
    // An ended run gets no host-started at later boots, so only the session start places it.
    expect(plan(expiredAt(5, -50))).toEqual(QUIET);
    expect(plan(expiredAt(11, 10.5))).toEqual(ANNOUNCED);
  });

  test("a stop from the previous session stays quiet before the host records this boot", () => {
    // The renderer read the run before this boot's host-started: the latest marker is the previous boot.
    expect(plan(pausedAt(5, "agent-run-1", [eventAt("host-started", 2, 3)]))).toEqual(QUIET);
  });

  test("a stop whose event left the loaded tail is placed by the oldest loaded event", () => {
    const outOfTail = (oldestMinutes: number) => {
      const detail = pausedAt(0);
      detail.events = Array.from({ length: 4 }, (_, index) => eventAt(index % 2 ? "host-stopped" : "host-started", oldestMinutes + index, 900 + index));
      return detail;
    };
    // Every loaded event is older than this session, so the pause is too.
    expect(plan(outOfTail(3))).toEqual(QUIET);
    // The loaded events are all from this session: the pause could be either side.
    expect(plan(outOfTail(11))).toEqual(ANNOUNCED);
    // The full history is loaded and holds no pause: nothing places it.
    const complete = outOfTail(3);
    complete.events[0] = { ...complete.events[0]!, sequence: 1 };
    expect(plan(complete)).toEqual(ANNOUNCED);
  });

  test("launch writes an old stop as read and announces a stop the host raised at boot", async () => {
    const old = pausedAt(0, "old-run");
    const fresh = pausedAt(11, "boot-run");
    installAgentRunsApi({
      list: async () => ({ ok: true, agentRuns: [old.agentRun, fresh.agentRun], appStartedAt: APP_STARTED_AT }),
      get: async ({ agentRunId }: { agentRunId: string }) => ({ ok: true, agentRun: agentRunId === "old-run" ? old : fresh }),
    });
    const created = captureCreates();
    await useBridgeAgentRunsStore.getState().load();
    const byRun = new Map(created.map((row) => [row.id.includes("old-run") ? "old" : "fresh", row]));
    expect(created).toHaveLength(2);
    expect(byRun.get("old")!.readAt).toEqual(expect.any(String));
    expect(byRun.get("fresh")!.readAt ?? null).toBeNull();
  });

  test("a read stop the run moved past is resolved, so it is not kept forever", () => {
    const before = useAppStore.getState();
    const current = pausedAt(1);
    const stale = { ...describeAgentRunNotification(current, context)!, id: "old-stop", createdAt: at(0), readAt: at(0) } as AppNotification;
    const resolved: string[] = [];
    useAppStore.setState({ notifications: [stale], markNotificationRead: async ({ id, resolvedAt }) => {
      resolved.push(id);
      useAppStore.setState((state) => ({ notifications: state.notifications.map((notification) => notification.id === id
        ? { ...notification, resolvedAt } : notification) }));
    } });
    useBridgeAgentRunsStore.setState({ details: { [current.agentRun.id]: current }, loaded: true, unreadRunIds: new Set() });
    const off = subscribeBridgeRunNotificationReconciliation();
    try {
      expect(resolved).toEqual(["old-stop"]);
    } finally { off(); useAppStore.setState(before, true); }
  });

  /** Notifications for the given runs, with resolutions recorded. */
  function holdNotifications(runIds: string[]) {
    const resolved: string[] = [];
    const template = describeAgentRunNotification(pausedAt(1), context)!;
    useAppStore.setState({
      notifications: runIds.map((agentRunId) => ({
        ...template, id: `stop-${agentRunId}`, payload: { source: "agent-run", agentRunId }, createdAt: at(0), readAt: at(0),
      }) as AppNotification),
      markNotificationRead: async ({ id, resolvedAt }) => {
        resolved.push(id);
        useAppStore.setState((state) => ({ notifications: state.notifications.map((notification) => notification.id === id
          ? { ...notification, resolvedAt } : notification) }));
      },
    });
    return resolved;
  }

  test("one unreadable run holds only its own stops, and a later read restores authority", async () => {
    const before = useAppStore.getState();
    const readable = pausedAt(1, "readable");
    const unreadable = pausedAt(1, "unreadable");
    let unreadableFails = true;
    installAgentRunsApi({
      list: async () => ({ ok: true, agentRuns: [readable.agentRun, unreadable.agentRun], appStartedAt: APP_STARTED_AT }),
      get: async ({ agentRunId }: { agentRunId: string }) => agentRunId === "readable" ? { ok: true, agentRun: readable }
        : unreadableFails ? Promise.reject(new Error("read failed")) : { ok: true, agentRun: unreadable },
    });
    captureCreates();
    const resolved = holdNotifications(["readable-stale", "unreadable"]);
    useAppStore.setState((state) => ({ notifications: state.notifications.map((notification) => notification.id === "stop-readable-stale"
      ? { ...notification, payload: { ...notification.payload, agentRunId: "readable" } } : notification) }));
    const off = subscribeBridgeRunNotificationReconciliation();
    try {
      await useBridgeAgentRunsStore.getState().load();
      expect(useBridgeAgentRunsStore.getState().loaded).toBe(false);
      expect(resolved).toEqual(["stop-readable-stale"]);

      unreadableFails = false;
      await useBridgeAgentRunsStore.getState().retryUnread();
      expect(useBridgeAgentRunsStore.getState().loaded).toBe(true);
      expect(useBridgeAgentRunsStore.getState().unreadRunIds?.size).toBe(0);
      expect(useBridgeAgentRunsStore.getState().details.unreadable).toBeDefined();
      expect(resolved).toEqual(["stop-readable-stale", "stop-unreadable"]);
    } finally { off(); useAppStore.setState(before, true); }
  });

  test("a run deleted after the listing stops holding its stops once the next listing leaves it out", async () => {
    const before = useAppStore.getState();
    const kept = pausedAt(1, "kept");
    const deleted = pausedAt(1, "deleted");
    let listed = [kept.agentRun, deleted.agentRun];
    installAgentRunsApi({
      list: async () => ({ ok: true, agentRuns: listed, appStartedAt: APP_STARTED_AT }),
      get: async ({ agentRunId }: { agentRunId: string }) => agentRunId === "kept" ? { ok: true, agentRun: kept }
        : { ok: false, agentRun: null, code: "not-active", message: "Run not found." },
    });
    captureCreates();
    const resolved = holdNotifications(["deleted"]);
    const off = subscribeBridgeRunNotificationReconciliation();
    try {
      await useBridgeAgentRunsStore.getState().load();
      expect(useBridgeAgentRunsStore.getState().loaded).toBe(false);
      expect(resolved).toEqual([]);

      listed = [kept.agentRun];
      await useBridgeAgentRunsStore.getState().retryUnread();
      expect(useBridgeAgentRunsStore.getState().loaded).toBe(true);
      expect(resolved).toEqual(["stop-deleted"]);
    } finally { off(); useAppStore.setState(before, true); }
  });

  test("a read that never answers does not hold later retries", async () => {
    const before = useAppStore.getState();
    const run = pausedAt(1, "slow");
    let hangs = true;
    installAgentRunsApi({
      list: async () => ({ ok: true, agentRuns: [run.agentRun], appStartedAt: APP_STARTED_AT }),
      get: () => hangs ? new Promise<never>(() => {}) : Promise.resolve({ ok: true, agentRun: run }),
    });
    captureCreates();
    useBridgeAgentRunsStore.setState({ unreadRunIds: new Set(["slow"]), loaded: false });
    jest.useFakeTimers();
    try {
      let settled = false;
      const first = useBridgeAgentRunsStore.getState().retryUnread().then(() => { settled = true; });
      // The read starts after the listing answers; let it start, then let its wait run out.
      for (let step = 0; step < 50 && !settled; step += 1) {
        await Promise.resolve();
        jest.advanceTimersByTime(120_000);
      }
      await first;
      expect(useBridgeAgentRunsStore.getState().loaded).toBe(false);

      hangs = false;
      await useBridgeAgentRunsStore.getState().retryUnread();
      expect(useBridgeAgentRunsStore.getState().loaded).toBe(true);
      expect(useBridgeAgentRunsStore.getState().details.slow).toBeDefined();
    } finally { jest.useRealTimers(); useAppStore.setState(before, true); }
  });
});
