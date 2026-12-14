import { describe, expect, test } from "bun:test";
import { reconcileBridgeSelection, selectAllBridgeItems, toggleBridgeSelection, type BridgeSelection } from "../src/lib/bridge/selection";
import { groupBridgeTaskRows } from "../src/lib/bridge/status-groups";
import type { BridgeTaskRow } from "../src/lib/bridge/task-rows";
import { useBridgeSelectionStore } from "../src/store/bridge-selection-store";
const empty = (): BridgeSelection => ({ selectedKeys: new Set(), anchor: null });

describe("Bridge selection visible order", () => {
  test("range follows sorted visible rows in either direction", () => {
    const state = toggleBridgeSelection(empty(), "c", ["a", "b", "c", "d"]);
    const result = toggleBridgeSelection(state, "a", ["a", "b", "c", "d"], true);
    expect([...result.selectedKeys]).toEqual(["c", "a", "b"]);
    expect(result.anchor).toBe("c");
    const reordered = toggleBridgeSelection(state, "a", ["c", "d", "b", "a"], true);
    expect([...reordered.selectedKeys]).toEqual(["c", "d", "b", "a"]);
  });
  test("filters preserve remaining selection and discard invisible anchor", () => {
    const state = { selectedKeys: new Set(["a", "b", "c"]), anchor: "a" };
    const result = reconcileBridgeSelection(state, ["c", "b", "d"]);
    expect([...result.selectedKeys]).toEqual(["b", "c"]);
    expect(result.anchor).toBeNull();
    expect([...reconcileBridgeSelection(result, ["a", "b", "c", "d"]).selectedKeys]).toEqual(["b", "c"]);
  });
  test("select all only admits visible keys and ignores absent click targets", () => {
    expect([...selectAllBridgeItems(["b", "d"]).selectedKeys]).toEqual(["b", "d"]);
    const state = empty();
    expect(toggleBridgeSelection(state, "a", ["b"])).toBe(state);
  });
  test("one store merges card scopes and group toggles only registered rows", () => {
    useBridgeSelectionStore.setState({ selectedKeys: new Set(), anchor: null, scopes: new Map(), visibleTargets: [] });
    const item = (key: string) => ({ key, repositoryPath: "/tmp/repo", workspaceId: "workspace", taskId: key });
    const store = useBridgeSelectionStore.getState();
    store.setRows("one", [item("a"), item("b")]);
    store.setRows("two", [item("c")]);
    store.selectGroup(["a", "c", "missing"]);
    expect([...useBridgeSelectionStore.getState().selectedKeys]).toEqual(["a", "c"]);
    store.setRows("one", [item("b")]);
    expect([...useBridgeSelectionStore.getState().selectedKeys]).toEqual(["c"]);
    store.selectAll();
    expect([...useBridgeSelectionStore.getState().selectedKeys]).toEqual(["b", "c"]);
    store.removeScope("two");
    expect([...useBridgeSelectionStore.getState().selectedKeys]).toEqual(["b"]);
    store.clear();
  });
});

test("status grouping conserves rows in priority order and repository grouping retains order", () => {
  const row = (key: string, lane: BridgeTaskRow["rank"]["lane"], overrides: Partial<BridgeTaskRow> = {}) => ({
    key, repositoryPath: key === "idle" ? "/tmp/second" : "/tmp/first", repositoryName: "Repository", task: { id: key, unread: false },
    activeTurnId: null, rank: { lane }, ...overrides,
  } as BridgeTaskRow);
  const rows = [row("idle", "idle"), row("ended", "idle", { task: { id: "ended", archivedAt: "2026-11-16" } as BridgeTaskRow["task"] }), row("review", "in-review"), row("working", "in-progress"), row("needs", "action-required")];
  expect(groupBridgeTaskRows(rows, "status").map((group) => group.id)).toEqual(["needsYou", "working", "review", "idle", "ended"]);
  expect(groupBridgeTaskRows(rows, "status").flatMap((group) => group.rows).length).toBe(rows.length);
  expect(groupBridgeTaskRows(rows, "repository")[0]?.rows.map((item) => item.key)).toEqual(["idle"]);
  expect(groupBridgeTaskRows(rows, "default")[0]?.rows).toBe(rows);
});
