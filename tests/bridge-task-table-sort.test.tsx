import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BridgeTaskTableView } from "@/components/layout/BridgeTaskTable";
import { applyAppLocale } from "@/i18n";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import type { BridgeTaskRow } from "@/lib/bridge/task-rows";
import { nextBridgeTaskSort, sortBridgeTaskRows } from "@/lib/bridge/task-table-sort";
import type { Task } from "@/types/chat";

const NOW = Date.parse("2026-10-22T02:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function row(id: string, patch: Partial<BridgeTaskRow> & { title?: string; updatedMinutesAgo?: number } = {}): BridgeTaskRow {
  const { title, updatedMinutesAgo, ...rest } = patch;
  return {
    key: id, repositoryPath: "/tmp/project", repositoryName: "project", workspaceId: `ws-${id}`, workspaceName: `ws-${id}`,
    workspaceBranch: null, workspaceActivity: "idle",
    task: { id, title: title ?? id, provider: "codex", updatedAt: minutesAgo(updatedMinutesAgo ?? 1) } as Task,
    status: "idle", need: null, waitingSince: null, activeTurnId: null, rank: 9 as BridgeTaskRow["rank"],
    ...rest,
  };
}
const need = (kind: BridgeAttentionItem["kind"]) => ({ kind } as BridgeAttentionItem);
const keys = (rows: readonly BridgeTaskRow[]) => rows.map((entry) => entry.key);
const options = { nowMs: NOW, untitled: "Untitled" };

describe("bridge table sort", () => {
  test("a header press cycles ascending, descending, then the table's own order", () => {
    let sort = nextBridgeTaskSort(null, "waiting");
    expect(sort).toEqual({ key: "waiting", direction: "ascending" });
    sort = nextBridgeTaskSort(sort, "waiting");
    expect(sort).toEqual({ key: "waiting", direction: "descending" });
    expect(nextBridgeTaskSort(sort, "waiting")).toBeNull();
    // Another column starts its own cycle.
    expect(nextBridgeTaskSort(sort, "task")).toEqual({ key: "task", direction: "ascending" });
  });

  test("unsorted keeps the lane order the rows came in", () => {
    const rows = [row("c"), row("a"), row("b")];
    expect(sortBridgeTaskRows(rows, null, options)).toBe(rows);
  });

  test("waiting orders by how long each wait has run; rows that are not waiting stay last both ways", () => {
    const rows = [row("none"), row("short", { waitingSince: minutesAgo(5) }), row("long", { waitingSince: minutesAgo(40) }), row("mid", { waitingSince: minutesAgo(20) })];
    expect(keys(sortBridgeTaskRows(rows, { key: "waiting", direction: "descending" }, options))).toEqual(["long", "mid", "short", "none"]);
    expect(keys(sortBridgeTaskRows(rows, { key: "waiting", direction: "ascending" }, options))).toEqual(["short", "mid", "long", "none"]);
  });

  test("ties keep the table's own order, so it is a stable sort", () => {
    const rows = [row("first", { status: "running" }), row("second", { status: "waiting-approval" }), row("third", { status: "running" }), row("fourth", { status: "waiting-approval" })];
    expect(keys(sortBridgeTaskRows(rows, { key: "state", direction: "ascending" }, options))).toEqual(["second", "fourth", "first", "third"]);
    expect(keys(sortBridgeTaskRows(rows, { key: "state", direction: "descending" }, options))).toEqual(["first", "third", "second", "fourth"]);
  });

  test("text columns compare in the display language, numbers by value", () => {
    applyAppLocale("en");
    const rows = [row("t2", { title: "task 10" }), row("t1", { title: "Task 9" }), row("t3", { title: "alpha" })];
    expect(keys(sortBridgeTaskRows(rows, { key: "task", direction: "ascending" }, options))).toEqual(["t3", "t1", "t2"]);
    const needs = [row("n1", { need: need("question") }), row("n2"), row("n3", { need: need("approval") })];
    expect(keys(sortBridgeTaskRows(needs, { key: "needs", direction: "ascending" }, options))).toEqual(["n3", "n1", "n2"]);
    const activity = [row("old", { updatedMinutesAgo: 30 }), row("new", { updatedMinutesAgo: 1 })];
    expect(keys(sortBridgeTaskRows(activity, { key: "activity", direction: "descending" }, options))).toEqual(["new", "old"]);
  });

  test("every header is a sort button that states aria-sort, none until pressed", () => {
    applyAppLocale("en");
    const html = renderToStaticMarkup(createElement(BridgeTaskTableView, { rows: [row("a"), row("b")], nowMs: NOW, onOpenTask: () => {} }));
    expect(html.match(/aria-sort="none"/g)).toHaveLength(7);
    expect(html.match(/data-table-sort="none"/g)).toHaveLength(7);
    expect(html).toContain(">Waiting</span>");
  });
});
