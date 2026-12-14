import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import type { PersistenceWorkspaceSnapshot } from "../electron/persistence/types";
import { buildMessageId } from "../src/lib/session/message-id";
import { createLargeToolMessages, expectedReplayTextMessages } from "./task-message-replay-fixture";

const canRunNativeSqlite = typeof Bun === "undefined";
const nativeSqliteTest = canRunNativeSqlite ? test : test.skip;

async function loadSqliteStore() {
  const mod = await import("../electron/persistence/sqlite-store");
  return mod.SqliteStore;
}

function createSnapshot(): PersistenceWorkspaceSnapshot {
  return {
    version: 1,
    activeTaskId: "task-1",
    activeSurface: {
      kind: "cli-session",
      cliSessionTabId: "cli-1",
    },
    tasks: [
      {
        id: "task-1",
        title: "Task One",
        provider: "claude-code",
        updatedAt: "2026-03-06T00:00:00.000Z",
        unread: false,
        archivedAt: null,
      },
      {
        id: "task-2",
        title: "Task Two",
        provider: "codex",
        updatedAt: "2026-03-06T00:10:00.000Z",
        unread: false,
        archivedAt: "2026-03-06T00:11:00.000Z",
      },
    ],
    messagesByTask: {
      "task-1": [
        {
          id: "m-1",
          role: "user",
          model: "user",
          providerId: "user",
          content: "hello",
          isStreaming: false,
          parts: [{ type: "text", text: "hello" }],
        },
      ],
      "task-2": [],
    },
    terminalTabs: [
      {
        id: "terminal-1",
        title: "project",
        linkedTaskId: null,
        backend: "ghostty",
        cwd: "/tmp/project",
        createdAt: 1,
      },
    ],
    activeTerminalTabId: "terminal-1",
    cliSessionTabs: [
      {
        id: "cli-1",
        title: "Claude Workspace",
        provider: "claude-code",
        contextMode: "workspace",
        linkedTaskId: null,
        linkedTaskTitle: null,
        handoffSummary: "",
        cwd: "/tmp/project",
        createdAt: 2,
      },
    ],
    activeCliSessionTabId: "cli-1",
  };
}

describe("SqliteStore", () => {
  let rootDir = "";
  let dbPath = "";

  beforeEach(() => {
    rootDir = path.join(
      tmpdir(),
      `stave-sqlite-store-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    mkdirSync(rootDir, { recursive: true });
    dbPath = path.join(rootDir, "app.sqlite");
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  nativeSqliteTest("finds a persisted follow-up prompt by the exact task and turn before its Run links it", async () => {
    const SqliteStore = await loadSqliteStore();
    const store = new SqliteStore({ dbPath });
    const taskId = "task-1", turnId = "saved-delivery";
    try {
      const snapshot = createSnapshot();
      const previous = snapshot.messagesByTask[taskId]![0]!;
      snapshot.messagesByTask[taskId] = [
        { ...previous, id: buildMessageId({ taskId, count: 0, turnId }), role: "user" },
        { ...previous, id: buildMessageId({ taskId, count: 1, turnId: "only-assistant" }), role: "assistant" },
      ];
      store.upsertWorkspace({ id: "ws-1", name: "Workspace", snapshot });
    } finally { store.close(); }
    const reopened = new SqliteStore({ dbPath });
    try {
      expect(reopened.hasTaskUserTurn({ workspaceId: "ws-1", taskId, turnId })).toBe(true);
      expect(reopened.hasTaskUserTurn({ workspaceId: "ws-2", taskId, turnId })).toBe(false);
      expect(reopened.hasTaskUserTurn({ workspaceId: "ws-1", taskId, turnId: "delivery" })).toBe(false);
      expect(reopened.hasTaskUserTurn({ workspaceId: "ws-1", taskId, turnId: "only-assistant" })).toBe(false);
    } finally { reopened.close(); }
  });

  nativeSqliteTest("projects large message rows and finds their anchors", async () => {
    const SqliteStore = await loadSqliteStore();
    const store = new SqliteStore({ dbPath });
    try {
      const snapshot = createSnapshot();
      const messages = createLargeToolMessages();
      snapshot.messagesByTask["task-1"] = messages;
      store.upsertWorkspace({ id: "ws-1", name: "Workspace", snapshot });
      const db = new Database(dbPath);
      // Exercise both representations even though new writes put parts in message_json.
      try {
        db.prepare("UPDATE messages SET parts_json = ? WHERE task_id = ?")
          .run(JSON.stringify(messages[0]!.parts), "task-1");
      } finally {
        db.close();
      }

      const key = { workspaceId: "ws-1", taskId: "task-1" };
      const page = store.loadTaskMessagesPage({ ...key, limit: 3, projection: "replay-text" });
      const anchor = store.loadTaskMessagesPage({ ...key, messageId: "m-2", limit: 1, projection: "replay-text" });
      const full = store.loadTaskMessagesPage({ ...key, limit: 3 });
      expect(full?.messages).toEqual(messages);
      expect(page?.messages).toEqual(expectedReplayTextMessages);
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(512);
      expect(anchor).toMatchObject({ offset: 1, messages: [expectedReplayTextMessages[1]] });

      // Older workspaces store messages in the snapshot rather than the table.
      const legacyDb = new Database(dbPath);
      try {
        legacyDb.prepare("UPDATE workspaces SET snapshot_json = ? WHERE id = ?")
          .run(JSON.stringify(snapshot), key.workspaceId);
        expect(store.loadTaskMessagesPage({ ...key, limit: 3, projection: "replay-text" })).toEqual(page);
        expect(store.loadTaskMessagesPage({ ...key, messageId: "m-2", limit: 1, projection: "replay-text" })).toEqual(anchor);
      } finally {
        legacyDb.close();
      }
    } finally {
      store.close();
    }
  });

  nativeSqliteTest("caps replay text per row without clipping adjacent rows", async () => {
    const SqliteStore = await loadSqliteStore();
    const store = new SqliteStore({ dbPath });
    try {
      const snapshot = createSnapshot();
      const messages = createLargeToolMessages();
      messages[0]!.content = "   ";
      messages[1]!.content = `  first ${"한🙂".repeat(10_000)} last  `;
      snapshot.messagesByTask["task-1"] = messages;
      store.upsertWorkspace({ id: "ws-1", name: "Workspace", snapshot });

      const page = store.loadTaskMessagesPage({ workspaceId: "ws-1", taskId: "task-1", limit: 3, projection: "replay-text" });
      expect(page?.messages.map(({ id }) => id)).toEqual(["m-1", "m-2", "m-3"]);
      expect(page?.messages[0]?.content).toBe("");
      const excerpt = page?.messages[1]?.content ?? "";
      expect(excerpt.length).toBe(12_000);
      expect(excerpt.startsWith("first ")).toBe(true);
      expect(excerpt).toContain("[message excerpt omitted]");
      expect(excerpt.endsWith(" last")).toBe(true);
      expect(page?.messages[2]?.content).toBe("latest");
    } finally {
      store.close();
    }
  });

  nativeSqliteTest("inclusive conversation truncation clears a first turn without deleting its task", async () => {
    const SqliteStore = await loadSqliteStore();
    const store = new SqliteStore({ dbPath });
    try {
      store.upsertWorkspace({ id: "ws-1", name: "Workspace", snapshot: createSnapshot() });
      expect(store.truncateTaskMessagesAfter({ workspaceId: "ws-1", taskId: "task-1", messageId: "m-1", before: true })).toEqual({ ok: true, removedCount: 1 });
      expect(store.loadAllTaskMessages({ workspaceId: "ws-1", taskId: "task-1" })).toEqual([]);
      expect(store.loadWorkspaceSnapshot({ workspaceId: "ws-1" })?.tasks.some((task) => task.id === "task-1")).toBe(true);
    } finally { store.close(); }
  });

  nativeSqliteTest("persists a conversation fork parent across restart and schema hydration", async () => {
    const SqliteStore = await loadSqliteStore();
    const snapshot = createSnapshot();
    const forkParent = { taskId: "task-1", workspaceId: "ws-1", messageId: "source-response" };
    snapshot.tasks[1]!.forkParent = forkParent;
    const store = new SqliteStore({ dbPath });
    store.upsertWorkspace({ id: "ws-1", name: "Workspace", snapshot });
    store.close();
    const reopened = new SqliteStore({ dbPath });
    try {
      const loaded = reopened.loadWorkspaceSnapshot({ workspaceId: "ws-1" });
      expect(loaded?.tasks.find((task) => task.id === "task-2")?.forkParent).toEqual(forkParent);
    } finally { reopened.close(); }
  });

  nativeSqliteTest(
    "recovers workspace snapshot and turn summaries across restart",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const snapshot = createSnapshot();
      const turnId = "turn-restart-1";

      {
        const store = new SqliteStore({ dbPath });
        store.upsertWorkspace({
          id: "ws-1",
          name: "Workspace One",
          snapshot,
        });
        store.beginTurn({
          id: turnId,
          workspaceId: "ws-1",
          taskId: "task-1",
          providerId: "codex",
          createdAt: "2026-03-06T01:00:00.000Z",
        });
        store.completeTurn({
          id: turnId,
          completedAt: "2026-03-06T01:00:03.000Z",
        });
        store.close();
      }

      const reopened = new SqliteStore({ dbPath });
      const summaries = reopened.listWorkspaceSummaries();
      const loaded = reopened.loadWorkspaceSnapshot({ workspaceId: "ws-1" });

      expect(summaries).toHaveLength(1);
      expect(summaries[0]?.id).toBe("ws-1");
      const { version: _version, ...persistedFields } = snapshot;
      expect(loaded).toMatchObject(persistedFields);
      expect(loaded).toMatchObject({
        activeEditorTabId: null,
        editorTabs: [],
        promptDraftByTask: {},
        providerSessionByTask: {},
        reviewCommentsByTask: {},
        terminalDocked: false,
      });
      expect(
        reopened.listTurns({ workspaceId: "ws-1", taskId: "task-1" })[0],
      ).toMatchObject({
        id: turnId,
      });
      reopened.close();
    },
  );

  nativeSqliteTest(
    "round-trips per-turn usage and never erases it on a later completion",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });
      store.upsertWorkspace({
        id: "ws-usage",
        name: "Usage",
        snapshot: createSnapshot(),
      });
      store.beginTurn({
        id: "turn-usage",
        workspaceId: "ws-usage",
        taskId: "task-1",
        providerId: "claude-code",
        createdAt: "2026-03-06T01:00:00.000Z",
      });
      store.completeTurn({
        id: "turn-usage",
        completedAt: "2026-03-06T01:00:03.000Z",
        usage: {
          inputTokens: 1_000,
          outputTokens: 500,
          cacheReadTokens: 90_000,
          cacheCreationTokens: 9_000,
          totalCostUsd: 0.12,
        },
      });

      expect(
        store.listTurns({ workspaceId: "ws-usage", taskId: "task-1" })[0]
          ?.usage,
      ).toEqual({
        inputTokens: 1_000,
        outputTokens: 500,
        cacheReadTokens: 90_000,
        cacheCreationTokens: 9_000,
        totalCostUsd: 0.12,
      });

      // A second completion without usage must not wipe a real measurement.
      store.completeTurn({
        id: "turn-usage",
        completedAt: "2026-03-06T01:00:05.000Z",
      });
      expect(
        store.listTurns({ workspaceId: "ws-usage", taskId: "task-1" })[0]
          ?.usage?.cacheReadTokens,
      ).toBe(90_000);

      // A turn that never reported usage reads back as null, not as zeros.
      store.beginTurn({
        id: "turn-no-usage",
        workspaceId: "ws-usage",
        taskId: "task-2",
        providerId: "codex",
        createdAt: "2026-03-06T02:00:00.000Z",
      });
      store.completeTurn({ id: "turn-no-usage" });
      expect(
        store.listTurns({ workspaceId: "ws-usage", taskId: "task-2" })[0]
          ?.usage,
      ).toBeNull();
      store.close();
    },
  );

  nativeSqliteTest(
    "round-trips universal pane/tab fields and keeps missing fields missing",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const paneFields = {
        openTaskTabIds: ["task-1"],
        lensTabs: [{ id: "lens-1", createdAt: 3 }],
        paneTabMeta: {
          "task:task-1": { customTitle: "Renamed", pinned: true },
        },
        dockLayout: { grid: { root: { type: "branch" } } },
      };

      {
        const store = new SqliteStore({ dbPath });
        store.upsertWorkspace({
          id: "ws-panes",
          name: "Panes Workspace",
          snapshot: {
            ...createSnapshot(),
            ...paneFields,
          },
        });
        // Explicit empty values are user state ("closed every tab") and must
        // NOT collapse into the legacy missing-field shape.
        store.upsertWorkspace({
          id: "ws-empty",
          name: "Empty Panes Workspace",
          snapshot: {
            ...createSnapshot(),
            openTaskTabIds: [],
            lensTabs: [],
            paneTabMeta: {},
            dockLayout: null,
          },
        });
        // Legacy snapshot: the pane/tab fields are absent entirely.
        store.upsertWorkspace({
          id: "ws-legacy",
          name: "Legacy Workspace",
          snapshot: createSnapshot(),
        });
        store.close();
      }

      const reopened = new SqliteStore({ dbPath });
      const loadedByWorkspace = Object.fromEntries(
        ["ws-panes", "ws-empty", "ws-legacy"].map((workspaceId) => [
          workspaceId,
          {
            shell: reopened.loadWorkspaceShell({ workspaceId }),
            restoreShell: reopened.loadWorkspaceShellForRestore({
              workspaceId,
            }),
            snapshot: reopened.loadWorkspaceSnapshot({ workspaceId }),
          },
        ]),
      );
      reopened.close();

      for (const loaded of Object.values(loadedByWorkspace["ws-panes"] ?? {})) {
        expect(loaded?.openTaskTabIds).toEqual(paneFields.openTaskTabIds);
        expect(loaded?.lensTabs).toEqual(paneFields.lensTabs);
        expect(loaded?.paneTabMeta).toEqual(paneFields.paneTabMeta);
        expect(loaded?.dockLayout).toEqual(paneFields.dockLayout);
      }

      for (const loaded of Object.values(loadedByWorkspace["ws-empty"] ?? {})) {
        expect(loaded?.openTaskTabIds).toEqual([]);
        expect(loaded?.lensTabs).toEqual([]);
        expect(loaded?.paneTabMeta).toEqual({});
        expect(loaded?.dockLayout).toBeNull();
      }

      // Missing stays missing: the keys must be absent (not [], {}, or null) so
      // the renderer can distinguish "legacy snapshot" from "explicitly empty".
      for (const loaded of Object.values(
        loadedByWorkspace["ws-legacy"] ?? {},
      )) {
        expect(loaded).toBeTruthy();
        for (const field of [
          "openTaskTabIds",
          "lensTabs",
          "paneTabMeta",
          "dockLayout",
        ]) {
          expect(loaded && field in loaded).toBe(false);
        }
      }
    },
  );

  nativeSqliteTest(
    "purges legacy turn journals and turn payload artifacts on boot",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });
      store.beginTurn({
        id: "turn-legacy",
        workspaceId: "ws-1",
        taskId: "task-1",
        providerId: "codex",
        createdAt: "2026-03-06T01:00:00.000Z",
      });
      store.close();

      const artifactDir = path.join(rootDir, "artifacts", "turn-events");
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(
        path.join(artifactDir, "legacy-turn-payload.json"),
        JSON.stringify({ type: "text", text: "legacy" }),
        "utf8",
      );

      const db = new Database(dbPath);
      db.prepare(
        `
      INSERT INTO artifacts (id, kind, relative_path, byte_size, created_at)
      VALUES (?, ?, ?, ?, ?)
    `,
      ).run(
        "artifact-legacy",
        "turn_event_payload",
        "turn-events/legacy-turn-payload.json",
        24,
        "2026-03-06T01:00:01.000Z",
      );
      db.prepare(
        `
      INSERT INTO turn_events (id, turn_id, sequence, event_type, payload_json, payload_artifact_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      ).run(
        "event-legacy",
        "turn-legacy",
        1,
        "text",
        JSON.stringify({ type: "text", text: "legacy" }),
        "artifact-legacy",
        "2026-03-06T01:00:01.000Z",
      );
      // The first open created the one-time marker. Simulate a database from
      // before that migration so the next open must perform the purge.
      db.prepare("DELETE FROM app_state WHERE key = ?").run(
        "legacy_turn_journal_purged_v1",
      );
      db.close();

      const reopened = new SqliteStore({ dbPath });
      reopened.close();

      const verifyDb = new Database(dbPath, { readonly: true });
      const turnEventCount = (
        verifyDb.prepare("SELECT COUNT(*) AS count FROM turn_events").get() as {
          count: number;
        }
      ).count;
      const legacyArtifactCount = (
        verifyDb
          .prepare("SELECT COUNT(*) AS count FROM artifacts WHERE kind = ?")
          .get("turn_event_payload") as { count: number }
      ).count;
      const purgeMarker = verifyDb
        .prepare("SELECT value_json FROM app_state WHERE key = ?")
        .get("legacy_turn_journal_purged_v1") as
        { value_json: string } | undefined;
      verifyDb.close();

      expect(turnEventCount).toBe(0);
      expect(legacyArtifactCount).toBe(0);
      expect(purgeMarker).toBeTruthy();
      expect(
        existsSync(path.join(artifactDir, "legacy-turn-payload.json")),
      ).toBe(false);
    },
  );

  nativeSqliteTest(
    "persists and replays turn stream events in sequence order",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });
      store.beginTurn({
        id: "turn-1",
        workspaceId: "ws-1",
        taskId: "task-1",
        providerId: "claude-code",
        createdAt: "2026-03-06T01:00:00.000Z",
      });

      store.saveStreamEvent({
        turnId: "turn-1",
        sequence: 2,
        event: { type: "text", text: "second" },
      });
      store.saveStreamEvent({
        turnId: "turn-1",
        sequence: 1,
        event: { type: "thinking", text: "first" },
      });
      // Batch path + idempotency: re-saving sequence 2 must be a no-op.
      store.saveStreamEvents({
        turnId: "turn-1",
        events: [
          { sequence: 2, event: { type: "text", text: "DUPLICATE" } },
          { sequence: 3, event: { type: "done", stop_reason: "end_turn" } },
        ],
      });

      const all = store.getStreamEvents({ turnId: "turn-1" });
      expect(all.map((e) => e.sequence)).toEqual([1, 2, 3]);
      expect(all.map((e) => e.eventType)).toEqual(["thinking", "text", "done"]);
      // Idempotent: the original sequence-2 payload is preserved.
      expect(all[1]?.event).toEqual({ type: "text", text: "second" });

      const sinceTwo = store.getStreamEvents({
        turnId: "turn-1",
        sinceSequence: 2,
      });
      expect(sinceTwo.map((e) => e.sequence)).toEqual([3]);

      store.close();
    },
  );

  nativeSqliteTest(
    "compacts completed turn diagnostics while preserving terminal events and messages",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath, runMaintenance: false });
      const snapshot = createSnapshot();
      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot,
      });
      store.beginTurn({
        id: "turn-complete",
        workspaceId: "ws-1",
        taskId: "task-1",
        providerId: "codex",
      });
      store.saveStreamEvents({
        turnId: "turn-complete",
        events: [
          { sequence: 1, event: { type: "text", text: "transient" } },
          {
            sequence: 2,
            event: { type: "error", message: "kept", recoverable: false },
          },
          { sequence: 3, event: { type: "done", stop_reason: "end_turn" } },
        ],
      });

      store.completeTurn({ id: "turn-complete" });

      expect(
        store
          .getStreamEvents({ turnId: "turn-complete" })
          .map((entry) => entry.eventType),
      ).toEqual(["error", "done"]);
      expect(
        store.loadTaskMessagesPage({
          workspaceId: "ws-1",
          taskId: "task-1",
        })?.messages,
      ).toEqual(snapshot.messagesByTask["task-1"]);
      expect(store.getStorageMetrics().autoVacuum).toBe(2);

      store.close();
    },
  );

  nativeSqliteTest(
    "lists the latest turn for each task in a workspace",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.beginTurn({
        id: "turn-task-1-old",
        workspaceId: "ws-1",
        taskId: "task-1",
        providerId: "codex",
        createdAt: "2026-03-06T01:00:00.000Z",
      });
      store.beginTurn({
        id: "turn-task-1-new",
        workspaceId: "ws-1",
        taskId: "task-1",
        providerId: "codex",
        createdAt: "2026-03-06T01:00:02.000Z",
      });
      store.beginTurn({
        id: "turn-task-2",
        workspaceId: "ws-1",
        taskId: "task-2",
        providerId: "claude-code",
        createdAt: "2026-03-06T01:00:01.000Z",
      });

      const turns = store.listLatestTurnsForWorkspace({ workspaceId: "ws-1" });
      const exactOldTurn = store.listTurns({
        workspaceId: "ws-1",
        taskId: "task-1",
        turnId: "turn-task-1-old",
      });

      expect(turns.map((turn) => turn.id)).toEqual([
        "turn-task-1-new",
        "turn-task-2",
      ]);
      expect(exactOldTurn.map((turn) => turn.id)).toEqual(["turn-task-1-old"]);

      store.close();
    },
  );

  nativeSqliteTest(
    "lists the latest active turn for each task even when a newer completed turn exists",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.beginTurn({
        id: "turn-task-1-active",
        workspaceId: "ws-1",
        taskId: "task-1",
        providerId: "codex",
        createdAt: "2026-03-06T01:00:00.000Z",
      });
      store.beginTurn({
        id: "turn-task-1-completed",
        workspaceId: "ws-1",
        taskId: "task-1",
        providerId: "codex",
        createdAt: "2026-03-06T01:00:02.000Z",
      });
      store.completeTurn({
        id: "turn-task-1-completed",
        completedAt: "2026-03-06T01:00:03.000Z",
      });
      store.beginTurn({
        id: "turn-task-2-active",
        workspaceId: "ws-1",
        taskId: "task-2",
        providerId: "claude-code",
        createdAt: "2026-03-06T01:00:01.000Z",
      });

      const turns = store.listActiveTurnsForWorkspace({ workspaceId: "ws-1" });

      expect(turns.map((turn) => turn.id)).toEqual([
        "turn-task-2-active",
        "turn-task-1-active",
      ]);
      expect(turns.every((turn) => turn.completedAt === null)).toBe(true);

      store.close();
    },
  );

  nativeSqliteTest(
    "loads workspace shell and paged task messages without dropping preserved tasks",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [
            {
              id: "task-1",
              title: "Task One",
              provider: "claude-code",
              updatedAt: "2026-03-06T00:00:00.000Z",
              unread: false,
            },
            {
              id: "task-2",
              title: "Task Two",
              provider: "codex",
              updatedAt: "2026-03-06T00:10:00.000Z",
              unread: false,
            },
          ],
          messagesByTask: {
            "task-1": [
              {
                id: "m-1",
                role: "user",
                model: "user",
                providerId: "user",
                content: "hello",
                isStreaming: false,
                parts: [{ type: "text", text: "hello" }],
              },
              {
                id: "m-2",
                role: "assistant",
                model: "claude-opus-4-6",
                providerId: "claude-code",
                content: "world",
                isStreaming: false,
                parts: [{ type: "text", text: "world" }],
              },
            ],
            "task-2": [
              {
                id: "m-3",
                role: "user",
                model: "user",
                providerId: "user",
                content: "keep me",
                isStreaming: false,
                parts: [{ type: "text", text: "keep me" }],
              },
            ],
          },
        },
      });

      const shell = store.loadWorkspaceShell({ workspaceId: "ws-1" });
      const latestTaskOne = store.loadTaskMessagesPage({
        workspaceId: "ws-1",
        taskId: "task-1",
        limit: 1,
        offset: 0,
      });

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: shell?.tasks ?? [],
          messagesByTask: {
            "task-1": [
              {
                id: "m-1",
                role: "user",
                model: "user",
                providerId: "user",
                content: "hello",
                isStreaming: false,
                parts: [{ type: "text", text: "hello" }],
              },
              {
                id: "m-2",
                role: "assistant",
                model: "claude-opus-4-6",
                providerId: "claude-code",
                content: "world",
                isStreaming: false,
                parts: [{ type: "text", text: "world" }],
              },
              {
                id: "m-4",
                role: "user",
                model: "user",
                providerId: "user",
                content: "new tail",
                isStreaming: false,
                parts: [{ type: "text", text: "new tail" }],
              },
            ],
          },
        },
      });

      const preservedTaskTwo = store.loadTaskMessagesPage({
        workspaceId: "ws-1",
        taskId: "task-2",
        limit: 10,
        offset: 0,
      });
      const updatedShell = store.loadWorkspaceShell({ workspaceId: "ws-1" });
      const fullSnapshot = store.loadWorkspaceSnapshot({ workspaceId: "ws-1" });

      expect(shell?.messageCountByTask).toEqual({
        "task-1": 2,
        "task-2": 1,
      });
      expect(latestTaskOne?.messages.map((message) => message.id)).toEqual([
        "m-2",
      ]);
      expect(latestTaskOne?.totalCount).toBe(2);
      expect(preservedTaskTwo?.messages.map((message) => message.id)).toEqual([
        "m-3",
      ]);
      expect(updatedShell?.messageCountByTask).toEqual({
        "task-1": 3,
        "task-2": 1,
      });
      expect(
        fullSnapshot?.messagesByTask["task-2"]?.map((message) => message.id),
      ).toEqual(["m-3"]);

      store.close();
    },
  );

  nativeSqliteTest(
    "preserves unloaded older messages when re-persisting a partial tail window",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      const makeMessage = (id: string, content: string) => ({
        id,
        role: "user" as const,
        model: "user",
        providerId: "user" as const,
        content,
        isStreaming: false,
        parts: [{ type: "text" as const, text: content }],
      });

      // Initial persist: full history of three messages lives on disk.
      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [
            {
              id: "task-1",
              title: "Task One",
              provider: "claude-code",
              updatedAt: "2026-03-06T00:00:00.000Z",
              unread: false,
            },
          ],
          messagesByTask: {
            "task-1": [
              makeMessage("m-1", "first"),
              makeMessage("m-2", "second"),
              makeMessage("m-3", "third"),
            ],
          },
        },
      } as unknown as Parameters<typeof store.upsertWorkspace>[0]);

      // Re-persist only a PARTIAL TAIL window: the oldest message (m-1) has been
      // evicted from the in-memory window and a new tail (m-4) appended. A
      // destructive delete+reinsert (pre-fix behaviour) would drop m-1 from disk.
      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [
            {
              id: "task-1",
              title: "Task One",
              provider: "claude-code",
              updatedAt: "2026-03-06T00:05:00.000Z",
              unread: false,
            },
          ],
          messagesByTask: {
            "task-1": [
              makeMessage("m-2", "second"),
              makeMessage("m-3", "third"),
              makeMessage("m-4", "fourth"),
            ],
          },
        },
      } as unknown as Parameters<typeof store.upsertWorkspace>[0]);

      const page = store.loadTaskMessagesPage({
        workspaceId: "ws-1",
        taskId: "task-1",
        limit: 10,
        offset: 0,
      });
      const shell = store.loadWorkspaceShell({ workspaceId: "ws-1" });
      store.close();

      // m-1 (unloaded older history) must survive the partial-window persist,
      // and ordering stays chronological by insertion (rowid).
      expect(page?.messages.map((message) => message.id)).toEqual([
        "m-1",
        "m-2",
        "m-3",
        "m-4",
      ]);
      expect(page?.totalCount).toBe(4);
      expect(shell?.messageCountByTask).toEqual({ "task-1": 4 });
    },
  );

  nativeSqliteTest(
    "truncates a task transcript after an explicit rollback boundary",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });
      const makeMessage = (id: string) => ({
        id,
        role: "assistant" as const,
        model: "gpt-5.6-terra",
        providerId: "codex" as const,
        content: id,
        parts: [{ type: "text" as const, text: id }],
      });
      const task = {
        id: "task-1",
        title: "Task One",
        provider: "codex" as const,
        updatedAt: "2026-03-06T00:00:00.000Z",
        unread: false,
      };

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [task],
          messagesByTask: {
            "task-1": ["m-1", "m-2", "m-3", "m-4"].map(makeMessage),
          },
        },
      } as unknown as Parameters<typeof store.upsertWorkspace>[0]);

      const boundary = { workspaceId: "ws-1", taskId: "task-1", messageId: "m-2" };
      // A new message since the remote call must survive even a local retry.
      expect(store.truncateTaskMessagesAfter({ ...boundary, expectedTail: ["m-3"] }))
        .toEqual({ ok: false, removedCount: 0 });
      const request = { ...boundary, expectedTail: ["m-3", "m-4"] };
      const result = store.truncateTaskMessagesAfter(request);
      expect(store.truncateTaskMessagesAfter(request)).toEqual({ ok: true, removedCount: 0 });
      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [task],
          messagesByTask: {
            "task-1": ["m-1", "m-2"].map(makeMessage),
          },
        },
      } as unknown as Parameters<typeof store.upsertWorkspace>[0]);

      store.close();
      const reopened = new SqliteStore({ dbPath });
      const page = reopened.loadTaskMessagesPage({
        workspaceId: "ws-1",
        taskId: "task-1",
        limit: 10,
        offset: 0,
      });
      const shell = reopened.loadWorkspaceShell({ workspaceId: "ws-1" });
      reopened.close();

      expect(result).toEqual({ ok: true, removedCount: 2 });
      expect(page?.messages.map((message) => message.id)).toEqual([
        "m-1",
        "m-2",
      ]);
      expect(shell?.messageCountByTask).toEqual({ "task-1": 2 });
    },
  );

  nativeSqliteTest(
    "loads a thin workspace shell summary without replaying full shell payloads",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          ...createSnapshot(),
          editorTabs: [
            {
              id: "editor-1",
              filePath: "/tmp/project/src/app.ts",
              language: "typescript",
              content: "x".repeat(20_000),
              hasConflict: false,
              isDirty: true,
            },
          ],
        },
      });
      store.close();

      const reopened = new SqliteStore({ dbPath });
      const summary = reopened.loadWorkspaceShellSummary({
        workspaceId: "ws-1",
      });
      reopened.close();

      expect(summary).toEqual({
        activeTaskId: "task-1",
        tasks: [
          {
            id: "task-1",
            title: "Task One",
            provider: "claude-code",
            updatedAt: "2026-03-06T00:00:00.000Z",
            unread: false,
            archivedAt: null,
          },
          {
            id: "task-2",
            title: "Task Two",
            provider: "codex",
            updatedAt: "2026-03-06T00:10:00.000Z",
            unread: false,
            archivedAt: "2026-03-06T00:11:00.000Z",
          },
        ],
        messageCountByTask: {
          "task-1": 1,
          "task-2": 0,
        },
        terminalTabCount: 1,
        cliSessionTabCount: 1,
      });
    },
  );

  nativeSqliteTest(
    "loads a workspace shell lite payload without replaying editor bodies",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          ...createSnapshot(),
          promptDraftByTask: {
            "task-1": {
              text: "draft",
              attachedFilePaths: [],
              attachments: [],
            },
          },
          providerSessionByTask: {
            "task-1": {
              "claude-code": "session-claude",
            },
          },
          editorTabs: [
            {
              id: "editor-1",
              filePath: "/tmp/project/src/app.ts",
              language: "typescript",
              content: "x".repeat(20_000),
              hasConflict: false,
              isDirty: true,
            },
          ],
        },
      });
      store.close();

      const reopened = new SqliteStore({ dbPath });
      const shellLite = reopened.loadWorkspaceShellLite({
        workspaceId: "ws-1",
      });
      reopened.close();

      expect(shellLite).toEqual({
        activeTaskId: "task-1",
        tasks: [
          {
            id: "task-1",
            title: "Task One",
            provider: "claude-code",
            updatedAt: "2026-03-06T00:00:00.000Z",
            unread: false,
            archivedAt: null,
          },
          {
            id: "task-2",
            title: "Task Two",
            provider: "codex",
            updatedAt: "2026-03-06T00:10:00.000Z",
            unread: false,
            archivedAt: "2026-03-06T00:11:00.000Z",
          },
        ],
        promptDraftByTask: {
          "task-1": {
            text: "draft",
            attachedFilePaths: [],
            attachments: [],
          },
        },
        providerSessionByTask: {
          "task-1": {
            "claude-code": "session-claude",
          },
        },
        reviewCommentsByTask: {},
        messageCountByTask: {
          "task-1": 1,
          "task-2": 0,
        },
      });
    },
  );

  nativeSqliteTest(
    "loads restore shells with only the active clean file tab hydrated",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });
      const largeBody = "x".repeat(96_000);

      store.upsertWorkspace({
        id: "ws-restore",
        name: "Restore Workspace",
        snapshot: {
          ...createSnapshot(),
          editorTabs: [
            {
              id: "file:/tmp/project/src/active.ts",
              filePath: "/tmp/project/src/active.ts",
              language: "typescript",
              content: largeBody,
              originalContent: largeBody,
              savedContent: largeBody,
              hasConflict: false,
              isDirty: false,
            },
            {
              id: "file:/tmp/project/src/other.ts",
              filePath: "/tmp/project/src/other.ts",
              language: "typescript",
              content: `${largeBody}-other`,
              originalContent: `${largeBody}-other`,
              savedContent: `${largeBody}-other`,
              hasConflict: false,
              isDirty: false,
            },
          ],
          activeEditorTabId: "file:/tmp/project/src/active.ts",
        },
      });
      store.close();

      const reopened = new SqliteStore({ dbPath });
      const shell = reopened.loadWorkspaceShellForRestore({
        workspaceId: "ws-restore",
      });
      const bodies = reopened.loadWorkspaceEditorTabBodies({
        workspaceId: "ws-restore",
        tabIds: ["file:/tmp/project/src/other.ts"],
      });
      reopened.close();

      expect(shell?.editorTabs).toEqual([
        {
          id: "file:/tmp/project/src/active.ts",
          filePath: "/tmp/project/src/active.ts",
          language: "typescript",
          content: largeBody,
          contentState: "ready",
          originalContent: largeBody,
          savedContent: largeBody,
          hasConflict: false,
          isDirty: false,
        },
        {
          id: "file:/tmp/project/src/other.ts",
          filePath: "/tmp/project/src/other.ts",
          language: "typescript",
          content: "",
          contentState: "deferred",
          hasConflict: false,
          isDirty: false,
        },
      ]);
      expect(bodies).toEqual([
        {
          id: "file:/tmp/project/src/other.ts",
          content: `${largeBody}-other`,
          originalContent: `${largeBody}-other`,
          savedContent: `${largeBody}-other`,
        },
      ]);
    },
  );

  nativeSqliteTest(
    "keeps tasks and messages when a later snapshot omits existing tasks",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [
            {
              id: "task-1",
              title: "Task One",
              provider: "claude-code",
              updatedAt: "2026-03-06T00:00:00.000Z",
              unread: false,
            },
            {
              id: "task-2",
              title: "Task Two",
              provider: "codex",
              updatedAt: "2026-03-06T00:10:00.000Z",
              unread: false,
            },
          ],
          messagesByTask: {
            "task-1": [
              {
                id: "m-1",
                role: "user",
                model: "user",
                providerId: "user",
                content: "hello",
                isStreaming: false,
                parts: [{ type: "text", text: "hello" }],
              },
            ],
            "task-2": [
              {
                id: "m-2",
                role: "assistant",
                model: "gpt-5.4",
                providerId: "codex",
                content: "keep me",
                isStreaming: false,
                parts: [{ type: "text", text: "keep me" }],
              },
            ],
          },
        },
      });

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [
            {
              id: "task-1",
              title: "Task One",
              provider: "claude-code",
              updatedAt: "2026-03-06T00:20:00.000Z",
              unread: false,
            },
          ],
          messagesByTask: {
            "task-1": [
              {
                id: "m-1",
                role: "user",
                model: "user",
                providerId: "user",
                content: "hello",
                isStreaming: false,
                parts: [{ type: "text", text: "hello" }],
              },
              {
                id: "m-3",
                role: "assistant",
                model: "claude-opus-4-6",
                providerId: "claude-code",
                content: "updated",
                isStreaming: false,
                parts: [{ type: "text", text: "updated" }],
              },
            ],
          },
        },
      });

      const persistedTasks = store.listWorkspaceTasks({ workspaceId: "ws-1" });
      const shell = store.loadWorkspaceShell({ workspaceId: "ws-1" });
      const taskTwoMessages = store.loadTaskMessagesPage({
        workspaceId: "ws-1",
        taskId: "task-2",
        limit: 10,
        offset: 0,
      });
      const snapshot = store.loadWorkspaceSnapshot({ workspaceId: "ws-1" });

      expect(persistedTasks.map((task) => task.id)).toEqual([
        "task-1",
        "task-2",
      ]);
      expect(shell?.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"]);
      expect(taskTwoMessages?.messages.map((message) => message.id)).toEqual([
        "m-2",
      ]);
      expect(snapshot?.tasks.map((task) => task.id)).toEqual([
        "task-1",
        "task-2",
      ]);

      store.close();
    },
  );

  nativeSqliteTest(
    "removes task state only through explicit task removal",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.upsertWorkspace({
        id: "ws-1",
        name: "Workspace One",
        snapshot: {
          activeTaskId: "task-1",
          tasks: [
            {
              id: "task-1",
              title: "Task One",
              provider: "claude-code",
              updatedAt: "2026-03-06T00:00:00.000Z",
              unread: false,
            },
            {
              id: "task-2",
              title: "Task Two",
              provider: "codex",
              updatedAt: "2026-03-06T00:10:00.000Z",
              unread: false,
            },
          ],
          messagesByTask: {
            "task-1": [],
            "task-2": [
              {
                id: "m-2",
                role: "assistant",
                model: "gpt-5.4",
                providerId: "codex",
                content: "remove me",
                isStreaming: false,
                parts: [{ type: "text", text: "remove me" }],
              },
            ],
          },
        },
      });
      store.beginTurn({
        id: "turn-task-2",
        workspaceId: "ws-1",
        taskId: "task-2",
        providerId: "codex",
        createdAt: "2026-03-06T00:12:00.000Z",
      });

      store.removeTaskFromWorkspace({ workspaceId: "ws-1", taskId: "task-2" });

      const persistedTasks = store.listWorkspaceTasks({ workspaceId: "ws-1" });
      const shell = store.loadWorkspaceShell({ workspaceId: "ws-1" });
      const taskTwoMessages = store.loadTaskMessagesPage({
        workspaceId: "ws-1",
        taskId: "task-2",
        limit: 10,
        offset: 0,
      });
      const snapshot = store.loadWorkspaceSnapshot({ workspaceId: "ws-1" });
      const turns = store.listTurns({ workspaceId: "ws-1", taskId: "task-2" });

      expect(persistedTasks.map((task) => task.id)).toEqual(["task-1"]);
      expect(shell?.tasks.map((task) => task.id)).toEqual(["task-1"]);
      expect(taskTwoMessages?.messages).toEqual([]);
      expect(snapshot?.tasks.map((task) => task.id)).toEqual(["task-1"]);
      expect(snapshot?.messagesByTask["task-2"]).toBeUndefined();
      expect(turns).toEqual([]);

      store.close();
    },
  );

  nativeSqliteTest(
    "caps notification history at 50 rows but keeps unresolved attention",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      store.createNotification({
        notification: {
          id: "notification-approval-old",
          kind: "task.approval_requested",
          title: "Approve",
          body: "Waiting",
          workspaceId: "workspace-1",
          taskId: "task-1",
          action: { type: "approval", requestId: "approval-1" },
          createdAt: "2026-03-06T00:00:00.000Z",
        },
      });

      for (let index = 0; index < 60; index += 1) {
        store.createNotification({
          notification: {
            id: `notification-completed-${String(index).padStart(2, "0")}`,
            kind: "task.turn_completed",
            title: "Completed",
            body: "Done",
            workspaceId: "workspace-1",
            taskId: "task-1",
            createdAt: `2026-03-06T01:${String(index).padStart(2, "0")}:00.000Z`,
          },
        });
      }

      const ids = store
        .listNotifications()
        .map((notification) => notification.id);
      expect(ids).toHaveLength(51);
      expect(ids).toContain("notification-approval-old");
      expect(ids).toContain("notification-completed-59");
      expect(ids).not.toContain("notification-completed-09");

      store.close();
    },
  );

  nativeSqliteTest(
    "stores notification history with dedupe and read state",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });

      const first = store.createNotification({
        notification: {
          id: "notification-task-complete",
          kind: "task.turn_completed",
          title: "Refactor notifications",
          body: "Latest run finished in feat/noti.",
          repositoryPath: "/tmp/stave-project",
          repositoryName: "stave",
          workspaceId: "ws-1",
          workspaceName: "feat/noti",
          taskId: "task-1",
          taskTitle: "Refactor notifications",
          turnId: "turn-1",
          providerId: "codex",
          action: null,
          payload: { stopReason: "end_turn" },
          dedupeKey: "task.turn_completed:turn-1",
          createdAt: "2026-03-06T01:10:00.000Z",
        },
      });
      const duplicate = store.createNotification({
        notification: {
          id: "notification-task-complete-duplicate",
          kind: "task.turn_completed",
          title: "Refactor notifications",
          body: "Latest run finished in feat/noti.",
          repositoryPath: "/tmp/stave-project",
          repositoryName: "stave",
          workspaceId: "ws-1",
          workspaceName: "feat/noti",
          taskId: "task-1",
          taskTitle: "Refactor notifications",
          turnId: "turn-1",
          providerId: "codex",
          action: null,
          payload: { stopReason: "end_turn" },
          dedupeKey: "task.turn_completed:turn-1",
          createdAt: "2026-03-06T01:10:05.000Z",
        },
      });
      const approval = store.createNotification({
        notification: {
          id: "notification-approval",
          kind: "task.approval_requested",
          title: "Refactor notifications",
          body: "Bash: Allow command",
          repositoryPath: "/tmp/stave-project",
          repositoryName: "stave",
          workspaceId: "ws-1",
          workspaceName: "feat/noti",
          taskId: "task-1",
          taskTitle: "Refactor notifications",
          turnId: "turn-1",
          providerId: "codex",
          action: {
            type: "approval",
            requestId: "approval-1",
            messageId: "task-1-m-2",
          },
          payload: {
            toolName: "Bash",
            description: "Allow command",
          },
          expiresAt: "2026-03-06T01:11:30.000Z",
          dedupeKey: "task.approval_requested:turn-1:approval-1",
          createdAt: "2026-03-06T01:11:00.000Z",
        },
      });

      expect(first.inserted).toBe(true);
      expect(duplicate.inserted).toBe(false);
      expect(duplicate.notification?.id).toBe("notification-task-complete");
      expect(approval.inserted).toBe(true);
      expect(approval.notification?.expiresAt).toBeNull();

      const allNotifications = store.listNotifications();
      expect(allNotifications.map((notification) => notification.id)).toEqual([
        "notification-approval",
        "notification-task-complete",
      ]);

      const markedApproval = store.markNotificationRead({
        id: "notification-approval",
        readAt: "2026-03-06T01:12:00.000Z",
      });
      expect(markedApproval?.readAt).toBe("2026-03-06T01:12:00.000Z");
      expect(markedApproval?.expiresAt).toBeNull();

      const unreadNotifications = store.listNotifications({ unreadOnly: true });
      expect(
        unreadNotifications.map((notification) => notification.id),
      ).toEqual(["notification-task-complete"]);

      const changedCount = store.markAllNotificationsRead({
        readAt: "2026-03-06T01:13:00.000Z",
      });
      expect(changedCount).toBe(1);
      expect(store.listNotifications({ unreadOnly: true })).toEqual([]);
      expect(store.clearNotificationHistory()).toBe(2);
      expect(store.listNotifications()).toEqual([]);

      store.close();
    },
  );

  nativeSqliteTest("stores and clears local MCP request logs", async () => {
    const SqliteStore = await loadSqliteStore();
    const store = new SqliteStore({ dbPath });

    store.createLocalMcpRequestLog({
      log: {
        id: "local-mcp-log-1",
        httpMethod: "POST",
        path: "/mcp",
        rpcMethod: "tools/call",
        rpcRequestId: "rpc-1",
        toolName: "stave_run_task",
        statusCode: 200,
        durationMs: 42,
        requestPayload: {
          jsonrpc: "2.0",
          id: "rpc-1",
          method: "tools/call",
          params: {
            name: "stave_run_task",
            arguments: {
              workspaceId: "ws-1",
              prompt: "hello",
            },
          },
        },
        errorMessage: null,
        createdAt: "2026-03-06T02:00:00.000Z",
      },
    });
    store.createLocalMcpRequestLog({
      log: {
        id: "local-mcp-log-2",
        httpMethod: "POST",
        path: "/mcp",
        rpcMethod: null,
        rpcRequestId: null,
        toolName: null,
        statusCode: 401,
        durationMs: 3,
        requestPayload: null,
        errorMessage: "Unauthorized.",
        createdAt: "2026-03-06T02:00:01.000Z",
      },
    });

    const firstPage = store.listLocalMcpRequestLogs({
      limit: 1,
      includePayload: false,
    });

    expect(firstPage.logs.map((log) => log.id)).toEqual(["local-mcp-log-2"]);
    expect(firstPage).toMatchObject({
      total: 2,
      limit: 1,
      offset: 0,
      hasMore: true,
    });
    expect(firstPage.logs[0]).toMatchObject({
      id: "local-mcp-log-2",
      hasRequestPayload: false,
      requestPayload: null,
    });

    const secondPage = store.listLocalMcpRequestLogs({
      limit: 1,
      offset: 1,
      includePayload: false,
    });

    expect(secondPage.logs.map((log) => log.id)).toEqual(["local-mcp-log-1"]);
    expect(secondPage).toMatchObject({
      total: 2,
      limit: 1,
      offset: 1,
      hasMore: false,
    });
    expect(secondPage.logs[0]).toMatchObject({
      id: "local-mcp-log-1",
      hasRequestPayload: true,
      requestPayload: null,
    });

    const clampedPage = store.listLocalMcpRequestLogs({
      limit: 1,
      offset: 99,
      includePayload: false,
    });

    expect(clampedPage).toMatchObject({
      total: 2,
      limit: 1,
      offset: 1,
      hasMore: false,
    });
    expect(clampedPage.logs[0]?.id).toBe("local-mcp-log-1");

    const log = store.getLocalMcpRequestLog({
      id: "local-mcp-log-1",
      includePayload: true,
    });

    expect(log).toMatchObject({
      id: "local-mcp-log-1",
      hasRequestPayload: true,
      toolName: "stave_run_task",
      rpcMethod: "tools/call",
      rpcRequestId: "rpc-1",
      statusCode: 200,
      durationMs: 42,
    });
    expect(log?.requestPayload).toEqual({
      jsonrpc: "2.0",
      id: "rpc-1",
      method: "tools/call",
      params: {
        name: "stave_run_task",
        arguments: {
          workspaceId: "ws-1",
          prompt: "hello",
        },
      },
    });

    expect(store.clearLocalMcpRequestLogs()).toBe(2);
    expect(
      store.listLocalMcpRequestLogs({ limit: 10, includePayload: false }),
    ).toEqual({
      logs: [],
      total: 0,
      limit: 10,
      offset: 0,
      hasMore: false,
    });

    store.close();
  });

  nativeSqliteTest("keeps a renderer rename through stale host writes and a SQLite restart", async () => {
    const SqliteStore = await loadSqliteStore();
    let store = new SqliteStore({ dbPath });
    for (const titleManuallySet of [false, true]) {
      const workspaceId = titleManuallySet ? "ws-title-manual" : "ws-title-auto";
      const snapshot = createSnapshot();
      const staleTask = { ...snapshot.tasks[0]!, title: "New Task" };
      snapshot.tasks[0] = staleTask;
      store.upsertWorkspace({ id: workspaceId, name: workspaceId, snapshot });
      snapshot.tasks[0] = { ...staleTask, title: "Fix title persistence", titleManuallySet };
      store.upsertWorkspace({ id: workspaceId, name: workspaceId, snapshot });
      expect(store.persistTaskTurnDelta({ workspaceId, taskId: staleTask.id, task: { ...staleTask, unread: true } }).ok).toBe(true);
      store.close();
      store = new SqliteStore({ dbPath });
      expect(store.listWorkspaceTasks({ workspaceId }).find((task) => task.id === staleTask.id)?.title).toBe("Fix title persistence");
      expect(store.loadWorkspaceShell({ workspaceId })?.tasks.find((task) => task.id === staleTask.id)).toMatchObject({ title: "Fix title persistence", titleManuallySet, unread: true });
      expect(store.loadWorkspaceShellLite({ workspaceId })?.tasks.find((task) => task.id === staleTask.id)?.title).toBe("Fix title persistence");
    }
    store.close();
  });

  nativeSqliteTest(
    "persistTaskTurnDelta writes a turn without touching renderer-owned state",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });
      store.upsertWorkspace({
        id: "ws-1",
        name: "ws-1",
        snapshot: createSnapshot(),
      });

      const before = store.loadWorkspaceShell({ workspaceId: "ws-1" })!;

      const result = store.persistTaskTurnDelta({
        workspaceId: "ws-1",
        taskId: "task-1",
        task: {
          id: "task-1",
          title: "Renamed by the host",
          provider: "codex",
          updatedAt: "2026-03-07T00:00:00.000Z",
          unread: true,
          archivedAt: null,
        },
        messages: [
          {
            id: "delta-message-1",
            role: "assistant",
            model: "gpt-5",
            providerId: "codex",
            content: "streamed",
            parts: [],
          },
        ] as never,
        providerSession: { codex: { nativeSessionId: "s-1" } } as never,
      });
      expect(result.ok).toBe(true);

      const after = store.loadWorkspaceShell({ workspaceId: "ws-1" })!;

      // Host-owned fields moved.
      expect(after.tasks.find((task) => task.id === "task-1")).toMatchObject({
        title: "Task One",
        provider: "codex",
        unread: true,
      });
      expect(store.listWorkspaceTasks({ workspaceId: "ws-1" }).find((task) => task.id === "task-1")?.title).toBe("Task One");
      expect(after.messageCountByTask["task-1"]).toBe(
        result.messageCount,
      );
      expect(after.providerSessionByTask["task-1"]).toEqual({
        codex: { nativeSessionId: "s-1" },
      });

      // Renderer-owned fields did not.
      expect(after.promptDraftByTask).toEqual(before.promptDraftByTask);
      expect(after.editorTabs).toEqual(before.editorTabs);
      expect(after.activeEditorTabId).toBe(before.activeEditorTabId);
      expect(after.terminalTabs).toEqual(before.terminalTabs);
      expect(after.activeTerminalTabId).toBe(before.activeTerminalTabId);
      expect(after.cliSessionTabs).toEqual(before.cliSessionTabs);
      expect(after.activeSurface).toEqual(before.activeSurface);
      expect(after.workspaceInformation).toEqual(before.workspaceInformation);
      expect(after.dockLayout).toEqual(before.dockLayout);

      // The archived task stays archived.
      expect(
        after.tasks.find((task) => task.id === "task-2")?.archivedAt,
      ).toBe("2026-03-06T00:11:00.000Z");

      // Messages are additive: the delta row is added, prior rows survive.
      const page = store.loadTaskMessagesPage({
        workspaceId: "ws-1",
        taskId: "task-1",
        limit: 500,
        offset: 0,
      });
      expect(page.messages.some((m) => m.id === "delta-message-1")).toBe(true);

      store.close();
    },
  );

  nativeSqliteTest("accepted steer segments keep their IDs and tool events after reopening SQLite", async () => {
    const SqliteStore = await loadSqliteStore();
    const { buildSteeredUserMessageState } = await import("../src/store/chat-state-helpers");
    const { replayProviderEventsToTaskState } = await import("../src/lib/session/provider-event-replay");
    const { ChatMessageSchema } = await import("../src/lib/task-context/schemas");
    const store = new SqliteStore({ dbPath });
    store.upsertWorkspace({ id: "ws-steer", name: "Steer", snapshot: createSnapshot() });
    const initial = ChatMessageSchema.parse({ id: "steer-before", role: "assistant", providerId: "codex", model: "gpt-test", turnId: "turn-steer", isStreaming: true, content: "Before", parts: [{ type: "text", text: "Before" }] });
    const split = buildSteeredUserMessageState({ messagesByTask: { "task-1": [initial] }, messageCountByTask: { "task-1": 2 }, taskId: "task-1", content: "> Which scope?\n\nThis task", questionReply: { requestId: "question-1", sourceMessageId: "source-card", questions: [{ header: "Scope", question: "Which scope?", answer: "This task" }] }, steeredIntoTurnId: "turn-steer", clientMessageId: "steer-client", provider: "codex", activeModel: "gpt-test", turnStillActive: true });
    const rows = replayProviderEventsToTaskState({ taskId: "task-1", turnId: "turn-steer", messages: split.messagesByTask["task-1"]!, provider: "codex", model: "gpt-test", events: [{ type: "tool", toolUseId: "steer-tool", toolName: "Bash", input: "bun test", state: "input-available" }] }).messages;
    expect(store.persistTaskTurnDelta({ workspaceId: "ws-steer", taskId: "task-1", messages: rows })).toMatchObject({ ok: true });
    // Renderer acknowledgement writes the same rows: the store must upsert them.
    store.persistTaskTurnDelta({ workspaceId: "ws-steer", taskId: "task-1", messages: rows });
    store.close();
    const reopened = new SqliteStore({ dbPath });
    try {
      const page = reopened.loadTaskMessagesPage({ workspaceId: "ws-steer", taskId: "task-1", limit: 120 })!;
      expect(page.totalCount).toBe(4);
      const restored = page.messages.map((message) => ChatMessageSchema.parse(message));
      expect(restored.filter((message) => message.id === "steer-client")).toHaveLength(1);
      expect(restored.find((message) => message.id === "steer-client")).toMatchObject({ content: "> Which scope?\n\nThis task", displayContent: "This task", questionReply: { requestId: "question-1", questions: [{ header: "Scope", question: "Which scope?", answer: "This task" }] } });
      expect(restored.at(-1)).toMatchObject({ id: "steer-client-assistant", turnId: "turn-steer", isStreaming: true, parts: [expect.objectContaining({ type: "tool_use", toolUseId: "steer-tool" })] });
    } finally { reopened.close(); }
  });

  // Main (renderer saves) and the host service hold separate connections to one file.
  nativeSqliteTest("a renderer registry save keeps a workspace the host added after the renderer's copy", async () => {
    const SqliteStore = await loadSqliteStore();
    const main = new SqliteStore({ dbPath });
    const host = new SqliteStore({ dbPath });
    const repository = (workspaces: string[], extra: Record<string, unknown> = {}) => ({
      repositoryPath: "/repo", repositoryName: "repo", lastOpenedAt: "2026-11-05T00:00:00.000Z", defaultBranch: "main",
      workspaces: workspaces.map((id) => ({ id, name: id, updatedAt: "2026-11-05T00:00:00.000Z" })), activeWorkspaceId: "default",
      workspaceBranchById: Object.fromEntries(workspaces.map((id) => [id, id === "default" ? "main" : `tars/${id}`])),
      workspacePathById: Object.fromEntries(workspaces.map((id) => [id, id === "default" ? "/repo" : `/repo/.stave/workspaces/${id}`])),
      workspaceDefaultById: Object.fromEntries(workspaces.map((id) => [id, id === "default"])), ...extra,
    });
    try {
      main.saveRepositoryRegistry({ repositories: [repository(["default"])], keepUnseenWorkspaces: true });
      host.upsertWorkspace({ id: "tars-ws", name: "tars-ws", snapshot: createSnapshot() });
      host.saveRepositoryRegistry({ repositories: [repository(["default", "tars-ws"])] });
      // The renderer still holds its copy from before the host's workspace.
      main.saveRepositoryRegistry({ repositories: [repository(["default"])], activeRepositoryPath: "/repo", keepUnseenWorkspaces: true });
      expect(host.loadRepositoryRegistry()[0]).toMatchObject({ workspaces: [{ id: "default" }, { id: "tars-ws" }],
        workspacePathById: { "tars-ws": "/repo/.stave/workspaces/tars-ws" }, workspaceBranchById: { "tars-ws": "tars/tars-ws" },
        workspaceDefaultById: { "tars-ws": false } });
      // Archiving records the path: the renderer's removal wins.
      main.saveRepositoryRegistry({ repositories: [repository(["default"], { archivedWorkspacePaths: ["/repo/.stave/workspaces/tars-ws/"] })], keepUnseenWorkspaces: true });
      expect(host.loadRepositoryRegistry()[0]!.workspaces.map((workspace) => workspace.id)).toEqual(["default"]);
      // A closed workspace row stays removed too.
      host.saveRepositoryRegistry({ repositories: [repository(["default", "tars-ws"])] });
      main.closeWorkspace({ workspaceId: "tars-ws" });
      main.saveRepositoryRegistry({ repositories: [repository(["default"])], keepUnseenWorkspaces: true });
      expect(host.loadRepositoryRegistry()[0]!.workspaces.map((workspace) => workspace.id)).toEqual(["default"]);
      expect(() => host.upsertWorkspace({ id: "tars-ws", name: "tars-ws", snapshot: createSnapshot() })).toThrow("permanently deleted");
      // Registry replacement uses a fresh identity; deleted identities stay closed.
      // The host's own saves replace the value as before.
      host.upsertWorkspace({ id: "fresh-ws", name: "fresh-ws", snapshot: createSnapshot() });
      host.saveRepositoryRegistry({ repositories: [repository(["default", "fresh-ws"])] });
      host.saveRepositoryRegistry({ repositories: [repository(["default"])] });
      expect(main.loadRepositoryRegistry()[0]!.workspaces.map((workspace) => workspace.id)).toEqual(["default"]);
      // A same-path duplicate the renderer dropped (its row stays open) stays dropped.
      host.saveRepositoryRegistry({ repositories: [repository(["default", "fresh-ws"])] });
      const keeper = repository(["default", "keeper"], { workspacePathById: { default: "/repo", keeper: "/repo/.stave/workspaces/fresh-ws" } });
      main.saveRepositoryRegistry({ repositories: [keeper], keepUnseenWorkspaces: true });
      expect(host.loadRepositoryRegistry()[0]!.workspaces.map((workspace) => workspace.id)).toEqual(["default", "keeper"]);
      // A repository the renderer removed stays removed.
      host.saveRepositoryRegistry({ repositories: [repository(["default", "fresh-ws"])] });
      main.saveRepositoryRegistry({ repositories: [], keepUnseenWorkspaces: true });
      expect(host.loadRepositoryRegistry()).toEqual([]);
    } finally {
      main.close();
      host.close();
    }
  });

  nativeSqliteTest("a host registry update edits the value saved by another connection", async () => {
    const SqliteStore = await loadSqliteStore();
    const main = new SqliteStore({ dbPath });
    const host = new SqliteStore({ dbPath });
    const entry = (repositoryPath: string) => ({ repositoryPath, repositoryName: repositoryPath, lastOpenedAt: "2026-11-09T00:00:00.000Z", defaultBranch: "main",
      workspaces: [], activeWorkspaceId: "", workspaceBranchById: {}, workspacePathById: {}, workspaceDefaultById: {} });
    try {
      main.saveRepositoryRegistry({ repositories: [entry("/a")], keepUnseenWorkspaces: true });
      const result = host.updateRepositoryRegistry((persisted) => ({ repositories: [...persisted, entry("/b")], result: persisted.length }));
      expect(result).toBe(1);
      expect(main.loadRepositoryRegistry().map((repository) => repository.repositoryPath)).toEqual(["/a", "/b"]);
      expect(() => host.updateRepositoryRegistry(() => { throw new Error("refused"); })).toThrow("refused");
      expect(main.loadRepositoryRegistry()).toHaveLength(2);
    } finally {
      main.close();
      host.close();
    }
  });

  nativeSqliteTest(
    "persistTaskTurnDelta declines a legacy inline-message payload",
    async () => {
      const SqliteStore = await loadSqliteStore();
      const store = new SqliteStore({ dbPath });
      // No workspace row at all: the caller must fall back to upsertWorkspace.
      expect(
        store.persistTaskTurnDelta({
          workspaceId: "ws-missing",
          taskId: "task-1",
        }),
      ).toEqual({ ok: false, messageCount: 0 });
      store.close();
    },
  );
});
