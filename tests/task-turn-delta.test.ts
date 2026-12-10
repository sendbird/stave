import { describe, expect, test } from "bun:test";

import {
  carryRendererOwnedShellFields,
  HOST_OWNED_WORKSPACE_SHELL_FIELDS,
  mergeTaskTurnDeltaPayload,
  toWorkspaceShellMetaSource,
} from "../electron/persistence/task-turn-delta";
import type { PersistedWorkspaceShellPayload } from "../electron/persistence/types";

// Field ownership between host-service and the renderer.
//
// host-service used to save a streamed turn with `upsertWorkspace`, a
// whole-workspace write, so it rewrote prompt drafts, editor/terminal tabs,
// layout and workspace information from its own cached session copy. That copy
// can be minutes stale, so a streamed provider event could resurrect state the
// user had already changed. `mergeTaskTurnDeltaPayload` is the boundary that
// makes that impossible, so these tests pin it directly.

function createPayload(
  overrides?: Partial<PersistedWorkspaceShellPayload>,
): PersistedWorkspaceShellPayload {
  return {
    activeTaskId: "task-1",
    tasks: [
      {
        id: "task-1",
        title: "Task One",
        provider: "claude-code",
        updatedAt: "2026-01-01T00:00:00.000Z",
        unread: false,
        archivedAt: null,
      },
    ],
    // Renderer-owned below this line.
    promptDraftByTask: {
      "task-1": { content: "a draft the user is still editing" },
    },
    reviewCommentsByTask: { "task-1": [{ id: "c1" }] },
    providerSessionByTask: {},
    editorTabs: [{ id: "tab-1", filePath: "/src/a.ts" }],
    editorTabsArtifactId: "artifact-1",
    editorTabsArtifactRelativePath: "artifacts/artifact-1.json",
    activeEditorTabId: "tab-1",
    terminalTabs: [{ id: "term-1" }],
    activeTerminalTabId: "term-1",
    terminalDocked: true,
    cliSessionTabs: [{ id: "cli-1" }],
    activeCliSessionTabId: "cli-1",
    activeSurface: { kind: "task", taskId: "task-1" },
    openTaskTabIds: ["task-1"],
    lensTabs: [{ id: "lens-1" }],
    mcpAppTabs: [{
      taskId: "task-1",
      reference: {
        version: 1,
        viewId: "fedcba9876543210-0f0e0d0c-0b0a-4908-8706-050403020100",
        provider: "codex",
        server: "fixture",
        tool: "show",
        resourceUri: "ui://fixture/show",
      },
    }],
    paneTabMeta: { "tab-1": { pinned: true } },
    dockLayout: { left: 240 },
    workspaceInformation: { notes: "user notes" },
    messageCountByTask: { "task-1": 10 },
    ...overrides,
  } as unknown as PersistedWorkspaceShellPayload;
}

const RENDERER_OWNED_FIELDS = [
  "promptDraftByTask",
  "reviewCommentsByTask",
  "editorTabs",
  "editorTabsArtifactId",
  "editorTabsArtifactRelativePath",
  "activeEditorTabId",
  "terminalTabs",
  "activeTerminalTabId",
  "terminalDocked",
  "cliSessionTabs",
  "activeCliSessionTabId",
  "activeSurface",
  "openTaskTabIds",
  "lensTabs",
  "mcpAppTabs",
  "paneTabMeta",
  "dockLayout",
  "workspaceInformation",
] as const;

describe("mergeTaskTurnDeltaPayload", () => {
  test("keeps renamed title fields while stale host progress continues", () => {
    const payload = createPayload();
    const staleTask = { ...payload.tasks[0]!, title: "New task" };
    payload.tasks = [{ ...staleTask, title: "My chosen name", titleManuallySet: true }];
    const next = mergeTaskTurnDeltaPayload({ payload, taskId: staleTask.id, task: { ...staleTask, updatedAt: "2026-01-02T00:00:00.000Z", unread: true }, messageCount: 12 });
    expect(next.tasks[0]).toMatchObject({ title: "My chosen name", titleManuallySet: true, unread: true });
  });

  test("leaves every renderer-owned field byte-identical", () => {
    const payload = createPayload();
    const next = mergeTaskTurnDeltaPayload({
      payload,
      taskId: "task-1",
      task: {
        id: "task-1",
        title: "Renamed by the host",
        provider: "claude-code",
        updatedAt: "2026-01-02T00:00:00.000Z",
        unread: true,
        archivedAt: null,
      },
      providerSession: { "claude-code": { nativeSessionId: "s-1" } },
      messageCount: 12,
    });

    for (const field of RENDERER_OWNED_FIELDS) {
      expect(next[field as keyof PersistedWorkspaceShellPayload]).toEqual(
        payload[field as keyof PersistedWorkspaceShellPayload],
      );
    }
    // Same reference for the artifact-backed field: nothing is re-serialized,
    // so `upsertWorkspace`'s editor-tab artifact rewrite is avoided.
    expect(next.editorTabs).toBe(payload.editorTabs);
  });

  test("writes the host-owned fields", () => {
    const next = mergeTaskTurnDeltaPayload({
      payload: createPayload(),
      taskId: "task-1",
      task: {
        id: "task-1",
        title: "Renamed by the host",
        provider: "codex",
        updatedAt: "2026-01-02T00:00:00.000Z",
        unread: true,
        archivedAt: null,
      },
      activeTaskId: "task-1",
      providerSession: { codex: { nativeSessionId: "s-2" } },
      messageCount: 12,
    });

    expect(next.tasks[0]).toMatchObject({
      title: "Task One",
      provider: "codex",
      unread: true,
    });
    expect(next.messageCountByTask).toEqual({ "task-1": 12 });
    expect(next.providerSessionByTask).toEqual({
      "task-1": { codex: { nativeSessionId: "s-2" } },
    });
  });

  test("never revives a task the renderer archived", () => {
    const payload = createPayload({
      tasks: [
        {
          id: "task-1",
          title: "Task One",
          provider: "claude-code",
          updatedAt: "2026-01-01T00:00:00.000Z",
          unread: false,
          archivedAt: "2026-01-01T09:00:00.000Z",
        },
      ],
    } as Partial<PersistedWorkspaceShellPayload>);

    const next = mergeTaskTurnDeltaPayload({
      payload,
      taskId: "task-1",
      // A stale host session still believes the task is live.
      task: {
        id: "task-1",
        title: "Task One",
        provider: "claude-code",
        updatedAt: "2026-01-02T00:00:00.000Z",
        unread: true,
        archivedAt: null,
      },
      messageCount: 12,
    });

    expect(next.tasks[0]?.archivedAt).toBe("2026-01-01T09:00:00.000Z");
  });

  test("appends a task the payload has not seen yet", () => {
    const next = mergeTaskTurnDeltaPayload({
      payload: createPayload(),
      taskId: "task-2",
      task: {
        id: "task-2",
        title: "New managed task",
        provider: "claude-code",
        updatedAt: "2026-01-02T00:00:00.000Z",
        unread: false,
        archivedAt: null,
      },
      messageCount: 1,
    });

    expect(next.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"]);
    expect(next.messageCountByTask).toEqual({ "task-1": 10, "task-2": 1 });
    expect(next.openTaskTabIds).toEqual(["task-1", "task-2"]);
  });

  test("does not open a tab for a delegated task", () => {
    const next = mergeTaskTurnDeltaPayload({
      payload: createPayload(),
      taskId: "task-child",
      task: {
        id: "task-child",
        title: "Delegated child",
        provider: "claude-code",
        updatedAt: "2026-01-02T00:00:00.000Z",
        unread: false,
        archivedAt: null,
        parentTaskId: "task-1",
      },
      messageCount: 1,
    });

    expect(next.tasks.map((task) => task.id)).toEqual(["task-1", "task-child"]);
    expect(next.openTaskTabIds).toEqual(["task-1"]);
  });

  test("leaves a missing openTaskTabIds field unset for a new task", () => {
    const payload = createPayload();
    delete (payload as { openTaskTabIds?: string[] }).openTaskTabIds;
    const next = mergeTaskTurnDeltaPayload({
      payload,
      taskId: "task-2",
      task: {
        id: "task-2",
        title: "New Task",
        provider: "claude-code",
        updatedAt: "2026-01-02T00:00:00.000Z",
        unread: false,
        archivedAt: null,
      },
      messageCount: 1,
    });

    expect(next.openTaskTabIds).toBeUndefined();
  });

  test("updates only the delta task's message count", () => {
    const next = mergeTaskTurnDeltaPayload({
      payload: createPayload({
        messageCountByTask: { "task-1": 10, "task-9": 999 },
      } as Partial<PersistedWorkspaceShellPayload>),
      taskId: "task-1",
      messageCount: 11,
    });

    expect(next.messageCountByTask).toEqual({ "task-1": 11, "task-9": 999 });
  });

  test("leaves activeTaskId alone unless the host claims it", () => {
    const next = mergeTaskTurnDeltaPayload({
      payload: createPayload({ activeTaskId: "task-7" } as Partial<
        PersistedWorkspaceShellPayload
      >),
      taskId: "task-1",
      messageCount: 11,
    });
    expect(next.activeTaskId).toBe("task-7");
  });

  test("the host-owned field list and the renderer-owned list are disjoint", () => {
    for (const field of HOST_OWNED_WORKSPACE_SHELL_FIELDS) {
      expect(RENDERER_OWNED_FIELDS).not.toContain(field as never);
    }
  });
});

describe("toWorkspaceShellMetaSource", () => {
  test("carries the projections workspace_meta is rebuilt from", () => {
    const payload = createPayload();
    expect(toWorkspaceShellMetaSource(payload)).toMatchObject({
      activeTaskId: "task-1",
      tasks: payload.tasks,
      messageCountByTask: { "task-1": 10 },
      terminalTabs: payload.terminalTabs,
      cliSessionTabs: payload.cliSessionTabs,
      openTaskTabIds: ["task-1"],
    });
  });

  test("defaults missing collections instead of emitting undefined", () => {
    const source = toWorkspaceShellMetaSource({
      activeTaskId: "task-1",
      tasks: [],
    } as unknown as PersistedWorkspaceShellPayload);

    expect(source.messageCountByTask).toEqual({});
    expect(source.terminalTabs).toEqual([]);
    expect(source.cliSessionTabs).toEqual([]);
    expect(source.providerSessionByTask).toEqual({});
  });
});

describe("carryRendererOwnedShellFields", () => {
  const liveTask = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    title: id,
    provider: "claude-code",
    updatedAt: "2026-01-01T00:00:00.000Z",
    unread: false,
    archivedAt: null,
    ...overrides,
  }) as PersistedWorkspaceShellPayload["tasks"][number];

  test("keeps a tab the user closed closed instead of dropping the field", () => {
    const persistedShell = createPayload({
      tasks: [liveTask("task-1"), liveTask("task-closed")],
      openTaskTabIds: ["task-1"],
    });
    const carried = carryRendererOwnedShellFields({
      persistedShell,
      tasks: persistedShell.tasks,
    });
    expect(carried).toEqual({
      reviewCommentsByTask: persistedShell.reviewCommentsByTask,
      openTaskTabIds: ["task-1"],
      lensTabs: persistedShell.lensTabs,
      mcpAppTabs: persistedShell.mcpAppTabs,
      paneTabMeta: persistedShell.paneTabMeta,
      dockLayout: persistedShell.dockLayout,
    });
  });

  test("keeps an explicit empty tab set empty", () => {
    const persistedShell = createPayload({ openTaskTabIds: [] });
    expect(
      carryRendererOwnedShellFields({ persistedShell, tasks: persistedShell.tasks })
        .openTaskTabIds,
    ).toEqual([]);
  });

  test("opens a tab for a top-level task the host adds in this write only", () => {
    const persistedShell = createPayload({ openTaskTabIds: [] });
    const carried = carryRendererOwnedShellFields({
      persistedShell,
      tasks: [
        liveTask("task-new"),
        liveTask("task-child", { parentTaskId: "task-1" }),
        ...persistedShell.tasks,
      ],
    });
    expect(carried.openTaskTabIds).toEqual(["task-new"]);
  });

  test("leaves a legacy shell without openTaskTabIds unset", () => {
    const persistedShell = createPayload({ openTaskTabIds: undefined });
    const carried = carryRendererOwnedShellFields({
      persistedShell,
      tasks: [liveTask("task-new"), ...persistedShell.tasks],
    });
    expect(carried.openTaskTabIds).toBeUndefined();
  });

  test("carries nothing when no shell is persisted yet", () => {
    expect(
      carryRendererOwnedShellFields({ persistedShell: null, tasks: [liveTask("task-1")] }),
    ).toEqual({});
  });
});


test("host progress preserves renderer task pinning and manual order", () => {
  const payload = createPayload();
  const stale = { ...payload.tasks[0]!, pinned: false, historyOrderKey: 7 };
  payload.tasks[0] = { ...payload.tasks[0]!, pinned: true, historyOrderKey: 2 };
  const next = mergeTaskTurnDeltaPayload({ payload, taskId: stale.id, task: stale, messageCount: 12 });
  expect(next.tasks[0]?.pinned).toBe(true);
  expect(next.tasks[0]?.historyOrderKey).toBe(2);
});
