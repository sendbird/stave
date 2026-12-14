import { describe, expect, test } from "bun:test";
import {
  classifyBridgeWorkspaceActivity,
  BRIDGE_DORMANT_AFTER_MS,
  hasBridgeLiveTask,
  isBridgeBoardFilterActive,
  isPhantomDefaultWorkspace,
  matchesBridgeBoardFilter,
  mergeWorkspaceActivityStamps,
  pruneWorkspaceActivityStamps,
  resolveBridgeWorkspaceActivityAt,
  selectBridgeOpenTasks,
  stampWorkspaceActive,
} from "@/lib/bridge/workspace-activity";
import type { Task } from "@/types/chat";

const NOW = Date.parse("2026-08-02T00:00:00.000Z");

function buildTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Task",
    provider: "claude-code",
    updatedAt: "2026-08-01T00:00:00.000Z",
    unread: false,
    controlMode: "interactive",
    controlOwner: "stave",
    ...overrides,
  };
}

describe("selectBridgeOpenTasks", () => {
  test("drops archived tasks", () => {
    const open = buildTask({ id: "open" });
    const archived = buildTask({
      id: "archived",
      archivedAt: "2026-07-30T00:00:00.000Z",
    });

    expect(
      selectBridgeOpenTasks([open, archived]).map((task) => task.id),
    ).toEqual(["open"]);
  });

  test("drops tasks whose pane tab was closed without archiving", () => {
    const open = buildTask({ id: "open" });
    const closed = buildTask({ id: "closed" });

    expect(
      selectBridgeOpenTasks([open, closed], {
        openTaskTabIds: ["open"],
      }).map((task) => task.id),
    ).toEqual(["open"]);
  });

  test("keeps a closed tab whose provider turn is still in flight", () => {
    const open = buildTask({ id: "open" });
    const closed = buildTask({ id: "closed" });

    expect(
      selectBridgeOpenTasks([open, closed], {
        openTaskTabIds: ["open"],
        activeTurnIdsByTask: { closed: "turn-1" },
      }).map((task) => task.id),
    ).toEqual(["open", "closed"]);
  });

  test("treats unknown pane state as every live task open", () => {
    const first = buildTask({ id: "first" });
    const second = buildTask({ id: "second" });

    expect(
      selectBridgeOpenTasks([first, second], {
        openTaskTabIds: null,
      }).map((task) => task.id),
    ).toEqual(["first", "second"]);
  });

  test("an explicitly empty tab list closes every task", () => {
    expect(
      selectBridgeOpenTasks([buildTask({ id: "only" })], {
        openTaskTabIds: [],
      }),
    ).toEqual([]);
  });
});

describe("hasBridgeLiveTask", () => {
  test("requires an active turn as well as a non-idle display status", () => {
    expect(
      hasBridgeLiveTask({
        rows: [{ taskId: "task-1", status: "running" }],
        activeTurnIdsByTask: {},
      }),
    ).toBe(false);
    expect(
      hasBridgeLiveTask({
        rows: [{ taskId: "task-1", status: "error" }],
        activeTurnIdsByTask: {},
      }),
    ).toBe(false);
    expect(
      hasBridgeLiveTask({
        rows: [{ taskId: "task-1", status: "running" }],
        activeTurnIdsByTask: { "task-1": "turn-1" },
      }),
    ).toBe(true);
  });

  test("does not call an idle task live even if a stale turn id remains", () => {
    expect(
      hasBridgeLiveTask({
        rows: [{ taskId: "task-1", status: "idle" }],
        activeTurnIdsByTask: { "task-1": "turn-1" },
      }),
    ).toBe(false);
  });
});

describe("resolveBridgeWorkspaceActivityAt", () => {
  test("prefers the newest signal across the persisted stamp and open tasks", () => {
    expect(
      resolveBridgeWorkspaceActivityAt({
        lastActiveAt: "2026-07-20T00:00:00.000Z",
        openTasks: [buildTask({ updatedAt: "2026-07-28T00:00:00.000Z" })],
      }),
    ).toBe("2026-07-28T00:00:00.000Z");
  });

  test("backfills from open tasks when no stamp was ever recorded", () => {
    expect(
      resolveBridgeWorkspaceActivityAt({
        lastActiveAt: null,
        openTasks: [buildTask({ updatedAt: "2026-07-28T00:00:00.000Z" })],
      }),
    ).toBe("2026-07-28T00:00:00.000Z");
  });

  test("returns null when nothing usable is available", () => {
    expect(
      resolveBridgeWorkspaceActivityAt({
        lastActiveAt: "not-a-date",
        openTasks: [],
      }),
    ).toBeNull();
  });

  test("ignores unparsable task timestamps instead of poisoning the max", () => {
    expect(
      resolveBridgeWorkspaceActivityAt({
        lastActiveAt: "2026-07-20T00:00:00.000Z",
        openTasks: [buildTask({ updatedAt: "garbage" })],
      }),
    ).toBe("2026-07-20T00:00:00.000Z");
  });
});

describe("classifyBridgeWorkspaceActivity", () => {
  const base = {
    nowMs: NOW,
    hasLiveTask: false,
    hasAttentionItems: false,
    isActiveWorkspace: false,
  };

  test("a running turn makes the workspace live regardless of timestamps", () => {
    expect(
      classifyBridgeWorkspaceActivity({
        ...base,
        activityAt: null,
        hasLiveTask: true,
      }),
    ).toBe("live");
  });

  test("keeps a workspace with needs out of the dormant bucket", () => {
    expect(
      classifyBridgeWorkspaceActivity({
        ...base,
        activityAt: "2020-01-01T00:00:00.000Z",
        hasAttentionItems: true,
      }),
    ).toBe("recent");
  });

  test("keeps the workspace the user is standing in visible", () => {
    expect(
      classifyBridgeWorkspaceActivity({
        ...base,
        activityAt: null,
        isActiveWorkspace: true,
      }),
    ).toBe("recent");
  });

  test("treats never-touched workspaces as dormant", () => {
    expect(classifyBridgeWorkspaceActivity({ ...base, activityAt: null })).toBe(
      "dormant",
    );
  });

  test("ages out at the dormancy threshold", () => {
    const justInside = new Date(NOW - BRIDGE_DORMANT_AFTER_MS + 1).toISOString();
    const justOutside = new Date(
      NOW - BRIDGE_DORMANT_AFTER_MS - 1,
    ).toISOString();

    expect(
      classifyBridgeWorkspaceActivity({ ...base, activityAt: justInside }),
    ).toBe("recent");
    expect(
      classifyBridgeWorkspaceActivity({ ...base, activityAt: justOutside }),
    ).toBe("dormant");
  });
});

describe("isPhantomDefaultWorkspace", () => {
  const phantom = {
    isDefault: true,
    isCurrentRepository: false,
    isActiveWorkspace: false,
    openTaskCount: 0,
    messageCount: 0,
    hasAttentionItems: false,
    lastActiveAt: null,
    hasResolvedState: true,
  };

  test("suppresses a fabricated default with nothing behind it", () => {
    expect(isPhantomDefaultWorkspace(phantom)).toBe(true);
  });

  test("keeps non-default workspaces", () => {
    expect(isPhantomDefaultWorkspace({ ...phantom, isDefault: false })).toBe(
      false,
    );
  });

  test("keeps a default that has ever been worked in", () => {
    expect(
      isPhantomDefaultWorkspace({
        ...phantom,
        lastActiveAt: "2026-07-30T00:00:00.000Z",
      }),
    ).toBe(false);
  });

  test.each([
    ["the current project", { isCurrentRepository: true }],
    ["the active workspace", { isActiveWorkspace: true }],
    ["open tasks", { openTaskCount: 2 }],
    ["pending needs", { hasAttentionItems: true }],
  ])("keeps a default backed by %s", (_label, overrides) => {
    expect(isPhantomDefaultWorkspace({ ...phantom, ...overrides })).toBe(false);
  });

  test("keeps a default whose tasks are all archived but which has history", () => {
    // messageCount spans archived tasks too, so this is the case the guard
    // exists for: no open work left, but the workspace is clearly not a
    // fabricated row.
    expect(
      isPhantomDefaultWorkspace({
        ...phantom,
        openTaskCount: 0,
        messageCount: 42,
      }),
    ).toBe(false);
  });

  test("never suppresses while the workspace state is unresolved", () => {
    expect(
      isPhantomDefaultWorkspace({ ...phantom, hasResolvedState: false }),
    ).toBe(false);
  });
});

describe("matchesBridgeBoardFilter", () => {
  const base = {
    activity: "recent" as const,
    hasBlockingAttention: false,
    searchableText: ["checkout", "Project", "fix/checkout"],
  };

  test("active hides dormant workspaces", () => {
    expect(
      matchesBridgeBoardFilter({
        ...base,
        filter: "active",
        activity: "dormant",
      }),
    ).toBe(false);
    expect(matchesBridgeBoardFilter({ ...base, filter: "active" })).toBe(true);
  });

  test("all includes dormant workspaces", () => {
    expect(
      matchesBridgeBoardFilter({ ...base, filter: "all", activity: "dormant" }),
    ).toBe(true);
  });

  test("running only keeps live workspaces", () => {
    expect(matchesBridgeBoardFilter({ ...base, filter: "running" })).toBe(false);
    expect(
      matchesBridgeBoardFilter({ ...base, filter: "running", activity: "live" }),
    ).toBe(true);
  });

  test("blocked only keeps workspaces waiting on the user", () => {
    expect(matchesBridgeBoardFilter({ ...base, filter: "blocked" })).toBe(false);
    expect(
      matchesBridgeBoardFilter({
        ...base,
        filter: "blocked",
        hasBlockingAttention: true,
      }),
    ).toBe(true);
  });

  test("search matches any searchable field, case-insensitively", () => {
    expect(
      matchesBridgeBoardFilter({ ...base, filter: "all", query: "FIX/CHECK" }),
    ).toBe(true);
    expect(
      matchesBridgeBoardFilter({ ...base, filter: "all", query: "nomatch" }),
    ).toBe(false);
  });

  test("search still respects the active filter", () => {
    expect(
      matchesBridgeBoardFilter({
        ...base,
        filter: "active",
        activity: "dormant",
        query: "checkout",
      }),
    ).toBe(false);
  });
});

describe("isBridgeBoardFilterActive", () => {
  test("active with no query is the resting state", () => {
    expect(isBridgeBoardFilterActive({ filter: "active" })).toBe(false);
    expect(isBridgeBoardFilterActive({ filter: "active", query: "   " })).toBe(
      false,
    );
  });

  test("any other filter or a real query counts as active", () => {
    expect(isBridgeBoardFilterActive({ filter: "all" })).toBe(true);
    expect(isBridgeBoardFilterActive({ filter: "active", query: "x" })).toBe(
      true,
    );
  });
});

describe("stampWorkspaceActive", () => {
  test("records a stamp for the workspace", () => {
    expect(
      stampWorkspaceActive({
        current: {},
        workspaceId: "ws-1",
        at: "2026-08-01T00:00:00.000Z",
      }),
    ).toEqual({ "ws-1": "2026-08-01T00:00:00.000Z" });
  });

  test("returns the same reference when nothing changes", () => {
    const current = { "ws-1": "2026-08-01T00:00:00.000Z" };
    expect(
      stampWorkspaceActive({
        current,
        workspaceId: "ws-1",
        at: "2026-08-01T00:00:00.000Z",
      }),
    ).toBe(current);
  });

  test("ignores a missing or blank workspace id", () => {
    const current = {};
    expect(stampWorkspaceActive({ current, workspaceId: "  " })).toBe(current);
    expect(stampWorkspaceActive({ current, workspaceId: null })).toBe(current);
  });
});

describe("mergeWorkspaceActivityStamps", () => {
  test("keeps the newest stamp per workspace regardless of argument order", () => {
    const older = { "ws-1": "2026-07-01T00:00:00.000Z" };
    const newer = { "ws-1": "2026-07-20T00:00:00.000Z" };

    expect(mergeWorkspaceActivityStamps(older, newer)).toEqual(newer);
    expect(mergeWorkspaceActivityStamps(newer, older)).toEqual(newer);
  });

  test("unions disjoint maps and tolerates undefined", () => {
    expect(
      mergeWorkspaceActivityStamps(
        { "ws-1": "2026-07-01T00:00:00.000Z" },
        undefined,
        { "ws-2": "2026-07-02T00:00:00.000Z" },
      ),
    ).toEqual({
      "ws-1": "2026-07-01T00:00:00.000Z",
      "ws-2": "2026-07-02T00:00:00.000Z",
    });
  });
});

describe("pruneWorkspaceActivityStamps", () => {
  test("drops stamps for workspaces the app forgot", () => {
    expect(
      pruneWorkspaceActivityStamps({
        current: {
          "ws-1": "2026-07-01T00:00:00.000Z",
          "ws-gone": "2026-07-01T00:00:00.000Z",
        },
        knownWorkspaceIds: new Set(["ws-1"]),
      }),
    ).toEqual({ "ws-1": "2026-07-01T00:00:00.000Z" });
  });

  test("returns the same reference when every stamp is still known", () => {
    const current = { "ws-1": "2026-07-01T00:00:00.000Z" };
    expect(
      pruneWorkspaceActivityStamps({
        current,
        knownWorkspaceIds: new Set(["ws-1"]),
      }),
    ).toBe(current);
  });
});
