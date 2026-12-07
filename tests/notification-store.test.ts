import { buildAgentRunFixtures } from "../src/dev/agent-run-preview/agent-run-fixtures";
import { describeAgentRunNotification } from "../src/lib/agent-runs/notifications";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type NativeDatabase from "better-sqlite3";
import type { AppNotificationKind } from "../src/lib/notifications/notification.types";
import { NotificationStore } from "../electron/persistence/notification-store";
import type { PersistenceRepositoryRegistryEntry } from "../electron/persistence/types";

let database: Database;
let registry: PersistenceRepositoryRegistryEntry[];
let store: NotificationStore;

beforeEach(() => {
  database = new Database(":memory:");
  database.exec(`
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL,
      body TEXT NOT NULL, project_path TEXT, project_name TEXT,
      workspace_id TEXT, workspace_name TEXT, task_id TEXT, task_title TEXT,
      turn_id TEXT, provider_id TEXT, action_json TEXT, payload_json TEXT NOT NULL,
      source_dedupe_key TEXT UNIQUE, created_at TEXT NOT NULL, read_at TEXT,
      resolved_at TEXT, expires_at TEXT
    );
    CREATE TABLE workspaces (id TEXT PRIMARY KEY);
  `);
  registry = [];
  store = new NotificationStore(
    database as unknown as NativeDatabase.Database,
    () => registry,
  );
});

afterEach(() => database.close());

function createNotification(args: {
  id: string;
  kind?: AppNotificationKind;
  workspaceId?: string;
  providerId?: "stave" | "codex";
  dedupeKey?: string;
  createdAt?: string;
}) {
  return store.createNotification({
    notification: {
      id: args.id,
      kind: args.kind ?? "task.turn_completed",
      title: args.id,
      body: args.id,
      workspaceId: args.workspaceId,
      providerId: args.providerId,
      dedupeKey: args.dedupeKey,
      createdAt: args.createdAt,
    },
  });
}

describe("NotificationStore SQL boundary", () => {
  test("unresolved Tars needs survive history trimming, reading and expiry pruning until resolved", () => {
    for (const kind of ["tars.decision_requested", "tars.result_ready", "tars.blocked"] as const) {
      createNotification({ id: kind, kind, createdAt: "2026-01-01T00:00:00.000Z" });
    }
    store.markAllNotificationsRead({ readAt: "2026-01-01T00:01:00.000Z" });
    for (let index = 0; index < 55; index++) createNotification({ id: `later-${index}`, createdAt: "2026-01-02T00:00:00.000Z" });
    store.pruneNotifications({ now: "2026-02-01T00:00:00.000Z" });
    expect(store.listNotifications().filter((row) => row.kind.startsWith("tars.")).map((row) => row.expiresAt)).toEqual([null, null, null]);
    store.markNotificationRead({ id: "tars.result_ready", resolvedAt: "2026-01-02T00:00:00.000Z" });
    store.pruneNotifications({ now: "2026-02-01T00:00:00.000Z" });
    expect(store.listNotifications().filter((row) => row.kind.startsWith("tars.")).map((row) => row.id).sort())
      .toEqual(["tars.blocked", "tars.decision_requested"]);
  });
  test("deduplicates inserts and reads legacy provider ids through the same row mapper", () => {
    const first = createNotification({
      id: "first",
      providerId: "stave",
      dedupeKey: "turn-1",
    });
    const duplicate = createNotification({
      id: "second",
      providerId: "codex",
      dedupeKey: "turn-1",
    });

    expect(first.inserted).toBe(true);
    expect(first.notification?.providerId).toBe("claude-code");
    expect(duplicate).toMatchObject({ inserted: false, notification: { id: "first" } });
    expect(store.listNotifications().map((row) => row.id)).toEqual(["first"]);
  });

  test("caps completed history, retains unresolved approval, then prunes expired read history", () => {
    createNotification({
      id: "approval",
      kind: "task.approval_requested",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    for (let index = 0; index < 55; index += 1) {
      createNotification({
        id: `completed-${String(index).padStart(2, "0")}`,
        createdAt: `2026-01-02T00:${String(index).padStart(2, "0")}:00.000Z`,
      });
    }

    const retained = store.listNotifications().map((row) => row.id);
    expect(retained).toHaveLength(51);
    expect(retained).toContain("approval");
    expect(retained).toContain("completed-54");
    expect(retained).not.toContain("completed-04");

    store.markNotificationRead({ id: "completed-54", readAt: "2026-01-03T00:00:00.000Z" });
    expect(store.pruneNotifications({ now: "2026-02-01T00:00:00.000Z" })).toBe(1);
    expect(store.listNotifications().map((row) => row.id)).toContain("approval");
  });

  test("removes only true orphans using both workspace rows and the registry", () => {
    database.prepare("INSERT INTO workspaces (id) VALUES (?)").run("row-owned");
    registry = [{
      repositoryPath: "/tmp/project",
      repositoryName: "Project",
      lastOpenedAt: "2026-01-01T00:00:00.000Z",
      defaultBranch: "main",
      workspaces: [{ id: "registry-owned", name: "Registry", updatedAt: "2026-01-01T00:00:00.000Z" }],
      activeWorkspaceId: "registry-owned",
      workspaceBranchById: {},
      workspacePathById: {},
      workspaceDefaultById: {},
    }];
    for (const workspaceId of ["row-owned", "registry-owned", "orphan"]) {
      createNotification({ id: workspaceId, workspaceId });
    }

    expect(store.deleteOrphanedNotifications()).toEqual({
      count: 1,
      workspaceIds: ["orphan"],
    });
    expect(store.deleteOrphanedNotifications()).toEqual({ count: 0, workspaceIds: [] });
    expect(store.listNotifications().map((row) => row.id).sort()).toEqual([
      "registry-owned",
      "row-owned",
    ]);
  });
});


test("a repeated limit pause inserts one notification, and a later cap can notify again", () => {
  const base = buildAgentRunFixtures(new Date("2026-10-01T09:00:00.000Z")).working;
  const detail = { ...base, agentRun: { ...base.agentRun, state: "paused" as const, pauseReason: "limit-reached" as const, turnCount: 1, maxTurns: 1 } };
  const context = { repositoryPath: null, repositoryName: null, workspaceName: null, taskTitle: null };
  const first = describeAgentRunNotification(detail, context)!;
  expect(store.createNotification({ notification: first }).inserted).toBe(true);
  expect(store.createNotification({ notification: describeAgentRunNotification(detail, context)! }).inserted).toBe(false);
  expect(store.listNotifications()).toHaveLength(1);
  const later = describeAgentRunNotification({ ...detail, agentRun: { ...detail.agentRun, turnCount: 11, maxTurns: 11 } }, context)!;
  expect(store.createNotification({ notification: later }).inserted).toBe(true);
  expect(store.listNotifications()).toHaveLength(2);
});

test("an agent run's current stop outlives history and expiry, so a relaunch cannot raise it again", () => {
  const base = buildAgentRunFixtures(new Date("2026-10-01T09:00:00.000Z")).working;
  const detail = { ...base, agentRun: { ...base.agentRun, state: "paused" as const, pauseReason: "task-identity-changed" as const } };
  const context = { repositoryPath: null, repositoryName: null, workspaceName: null, taskTitle: null };
  const stop = describeAgentRunNotification(detail, context)!;
  expect(stop.kind).toBe("agent_run.blocked");
  expect(store.createNotification({ notification: { ...stop, createdAt: "2026-10-01T09:00:00.000Z" } }).inserted).toBe(true);
  store.createNotification({ notification: {
    id: "reminder", kind: "agent_run.sign_off_requested", title: "Reminder", body: "", action: null,
    payload: { source: "agent-run-reminder", agentRunIds: [detail.agentRun.id] }, createdAt: "2026-10-01T09:00:00.000Z",
  } });
  store.markAllNotificationsRead({ readAt: "2026-10-01T10:00:00.000Z" });
  for (let index = 0; index < 55; index += 1) {
    createNotification({ id: `completed-${String(index).padStart(2, "0")}`, createdAt: "2026-10-02T00:00:00.000Z" });
  }
  store.pruneNotifications({ now: "2026-11-01T00:00:00.000Z" });

  const ids = store.listNotifications().map((row) => row.id);
  expect(ids).toContain(stop.id);
  expect(ids).not.toContain("reminder");
  // The launch re-read finds the stop already recorded: nothing new to announce.
  expect(store.createNotification({ notification: stop }).inserted).toBe(false);

  // Once the run moved on, the resolved stop is ordinary history again.
  store.markNotificationRead({ id: stop.id, resolvedAt: "2026-11-01T00:00:00.000Z" });
  store.pruneNotifications({ now: "2026-12-01T00:00:00.000Z" });
  expect(store.listNotifications().map((row) => row.id)).not.toContain(stop.id);
});

test("Clear history keeps stops and Tars requests that a launch would raise again, and clears the rest", () => {
  const base = buildAgentRunFixtures(new Date("2026-10-01T09:00:00.000Z")).working;
  const detail = { ...base, agentRun: { ...base.agentRun, state: "paused" as const, pauseReason: "task-identity-changed" as const } };
  const context = { repositoryPath: null, repositoryName: null, workspaceName: null, taskTitle: null };
  const stop = describeAgentRunNotification(detail, context)!;
  store.createNotification({ notification: stop });
  createNotification({ id: "tars-request", kind: "tars.decision_requested" });
  createNotification({ id: "tars-done", kind: "tars.decision_requested" });
  // A completed Tars result is never raised again, so it clears like other history.
  store.createNotification({ notification: {
    id: "tars-result", kind: "tars.result_ready", title: "Result", body: "", action: null,
    payload: { source: "tars", responsibilityId: "work-1", tarsSignalId: "tars-result", tarsCompletion: true },
  } });
  createNotification({ id: "approval", kind: "task.approval_requested" });
  createNotification({ id: "completed" });
  store.markAllNotificationsRead({ readAt: "2026-10-02T00:00:00.000Z" });
  store.markNotificationRead({ id: "tars-done", resolvedAt: "2026-10-02T00:00:00.000Z" });

  expect(store.clearNotificationHistory()).toBe(4);
  expect(store.listNotifications().map((row) => row.id).sort()).toEqual([stop.id, "tars-request"].sort());
  // The next launch finds the stop still recorded: nothing comes back as new.
  expect(store.createNotification({ notification: stop }).inserted).toBe(false);
});
