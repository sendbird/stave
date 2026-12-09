import { buildPanePanelId, parsePanePanelId } from "@/lib/panes/types";
import { normalizeMcpAppTabs } from "@/lib/panes/mcp-app-tab";
import { describe, expect, test } from "bun:test";
import {
  reduceActiveSurfaceFromPane,
  reduceCloseLensTab,
  reduceCloseMcpAppTab,
  reduceCloseTaskTab,
  reduceOpenLensTab,
  reducePaneTabMeta,
  resolveCreatedLensSessionId,
} from "@/store/workspace-pane-state";

function createState() {
  return {
    activeAppSurface: { kind: "workspace" as const },
    activeSurface: { kind: "task" as const, taskId: "task-1" },
    activeTaskId: "task-1",
    activeCliSessionTabId: null,
    activeTerminalTabId: null,
    activeEditorTabId: null,
    activeCompareRunId: null,
    tasks: [{ id: "task-1" }, { id: "task-2" }],
    openTaskTabIds: ["task-1", "task-2"],
    mcpAppTabs: [],
    lensTabs: [
      { id: "lens-a", createdAt: 1 },
      { id: "lens-b", createdAt: 2 },
    ],
    paneTabMeta: {
      "task:task-1": { pinned: true },
      "lens:lens-a": { customTitle: "Preview A" },
    },
    dockLayout: null,
    workspaceSnapshotVersion: 4,
  };
}

describe("workspace pane state reducers", () => {
  test("closes an active task tab without removing the task", () => {
    const state = createState();
    const next = reduceCloseTaskTab({
      state,
      taskId: "task-1",
      nextSnapshotVersion: 5,
    });

    expect(next).toMatchObject({
      activeTaskId: "task-2",
      activeSurface: { kind: "task", taskId: "task-2" },
      openTaskTabIds: ["task-2"],
      paneTabMeta: { "lens:lens-a": { customTitle: "Preview A" } },
      workspaceSnapshotVersion: 5,
    });
    expect(state.tasks).toHaveLength(2);
  });

  test("late pane activation cannot reopen a closed task tab", () => {
    const initial = createState();
    const closed = {
      ...initial,
      ...reduceCloseTaskTab({
        state: initial,
        taskId: "task-1",
        nextSnapshotVersion: 5,
      }),
    };

    expect(
      reduceActiveSurfaceFromPane({
        state: closed,
        surface: { kind: "task", taskId: "task-1" },
        nextSnapshotVersion: 6,
      }),
    ).toBe(closed);
  });

  test("late pane activation cannot reopen the last closed task tab", () => {
    const initial = { ...createState(), openTaskTabIds: ["task-1"] };
    const closed = {
      ...initial,
      ...reduceCloseTaskTab({
        state: initial,
        taskId: "task-1",
        nextSnapshotVersion: 5,
      }),
    };

    expect(
      reduceActiveSurfaceFromPane({
        state: closed,
        surface: { kind: "task", taskId: "task-1" },
        nextSnapshotVersion: 6,
      }),
    ).toBe(closed);
    expect(closed.activeTaskId).toBe("");
  });

  test("closes only the selected lens tab and selects its neighbor", () => {
    const state = {
      ...createState(),
      activeSurface: { kind: "lens" as const, lensSessionId: "lens-a" },
    };
    const next = reduceCloseLensTab({
      state,
      lensSessionId: "lens-a",
      nextSnapshotVersion: 5,
    });

    expect(next).toMatchObject({
      activeSurface: { kind: "lens", lensSessionId: "lens-b" },
      lensTabs: [{ id: "lens-b", createdAt: 2 }],
      paneTabMeta: { "task:task-1": { pinned: true } },
    });
  });

  test("uses the shared default session for the first Lens tab", () => {
    expect(resolveCreatedLensSessionId([], "generated-id")).toBe("default");
    expect(
      resolveCreatedLensSessionId(
        [{ id: "default", createdAt: 1 }],
        "generated-id",
      ),
    ).toBe("generated-id");
  });

  test("adopts an existing Lens session without duplicating its tab", () => {
    const state = createState();
    const next = reduceOpenLensTab({
      state,
      lensSessionId: "lens-a",
      createdAt: 10,
      nextSnapshotVersion: 5,
    });

    expect(next).toMatchObject({
      activeSurface: { kind: "lens", lensSessionId: "lens-a" },
      lensTabs: state.lensTabs,
      workspaceSnapshotVersion: 5,
    });
  });

  test("adds an agent Lens tab without replacing the active task surface", () => {
    const state = createState();
    const next = reduceOpenLensTab({
      state,
      lensSessionId: "agent-lens",
      activate: false,
      createdAt: 10,
      nextSnapshotVersion: 5,
    });

    expect({ ...state, ...next }).toMatchObject({
      activeAppSurface: state.activeAppSurface,
      activeSurface: state.activeSurface,
      lensTabs: [
        ...state.lensTabs,
        { id: "agent-lens", createdAt: 10 },
      ],
      workspaceSnapshotVersion: 5,
    });
  });

  test("does not reactivate an existing background Lens tab", () => {
    const state = createState();

    expect(
      reduceOpenLensTab({
        state,
        lensSessionId: "lens-a",
        activate: false,
        createdAt: 10,
        nextSnapshotVersion: 5,
      }),
    ).toBe(state);
  });

  test("keeps identity for an already-active pane", () => {
    const state = createState();

    expect(
      reduceActiveSurfaceFromPane({
        state,
        surface: state.activeSurface,
        nextSnapshotVersion: 5,
      }),
    ).toBe(state);
  });

  test("removes tab metadata when all overrides are cleared", () => {
    const state = createState();
    const next = reducePaneTabMeta({
      state,
      panelId: "task:task-1",
      meta: { pinned: false },
      nextSnapshotVersion: 5,
    });

    expect(next).toMatchObject({
      paneTabMeta: { "lens:lens-a": { customTitle: "Preview A" } },
      workspaceSnapshotVersion: 5,
    });
  });
});


describe("MCP App panes", () => {
  const viewId = "fedcba9876543210-0f0e0d0c-0b0a-4908-8706-050403020100";
  const surface = { kind: "mcp-app", viewId } as const;
  const tab = {
    taskId: "task-1",
    toolUseId: "tool-1",
    reference: { version: 1, viewId, provider: "codex", server: "fixture", tool: "show", resourceUri: "ui://fixture/show" },
  } as const;

  test("restores only valid workspace tabs without duplicate views", () => {
    expect(parsePanePanelId(buildPanePanelId(surface))).toEqual(surface);
    expect(normalizeMcpAppTabs([
      { ...tab, taskId: "another-workspace-task" },
      { ...tab, reference: { ...tab.reference, viewId: "bad" } },
      tab,
      { ...tab, taskId: "task-2" },
    ], new Set(["task-1", "task-2"]))).toEqual([tab]);
    expect(normalizeMcpAppTabs(undefined, new Set())).toEqual([]);
  });

  test("closing returns focus to the source task and ignores late pane activation", () => {
    const open = { ...createState(), activeSurface: surface, mcpAppTabs: [tab] };
    const closed = { ...open, ...reduceCloseMcpAppTab({ state: open, viewId, nextSnapshotVersion: 5 }) };
    expect(closed).toMatchObject({ activeSurface: { kind: "task", taskId: tab.taskId }, mcpAppTabs: [] });
    expect(reduceActiveSurfaceFromPane({ state: closed, surface, nextSnapshotVersion: 6 })).toBe(closed);
  });
});
