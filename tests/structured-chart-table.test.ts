import { describe, expect, test } from "bun:test";
import { selectionBounds } from "@/components/ai-elements/structured-table-range";
import { chartRawTable } from "@/lib/structured-view/chart-table";
import { parseStructuredViewSpec } from "@/lib/structured-view/view-spec";

// The rendered chart view (heading, unit, the chart/table switch and the
// missing-value note) is checked in the browser: tests/e2e/structured-views.e2e.ts.

const labels = { item: "Item", value: "Value", low: "Low", high: "High", row: "Row", column: "Column" };

describe("chartRawTable", () => {
  test("a series row without a reading is missing, while 0 is a value", () => {
    const table = chartRawTable(
      {
        type: "series",
        data: [
          { label: "Mon", claude: 0, codex: 4 },
          { label: "Tue", claude: null, codex: 3 },
          { label: "Wed", codex: 2 },
        ],
        series: [{ key: "claude", label: "Claude" }, { key: "codex" }],
      },
      labels,
    )!;
    expect(table.columns).toEqual(["Item", "Claude", "codex"]);
    expect(table.rows).toEqual([
      ["Mon", 0, 4],
      ["Tue", null, 3],
      ["Wed", null, 2],
    ]);
    expect(table.missing).toBe(2);
    expect(table.numeric).toEqual([false, true, true]);
  });

  test("single-value, interval and heatmap charts", () => {
    expect(chartRawTable({ type: "bar", data: [{ label: "a", value: 0 }] }, labels)).toMatchObject({
      columns: ["Item", "Value"],
      rows: [["a", 0]],
      missing: 0,
    });
    expect(
      chartRawTable({ type: "interval", data: [{ label: "lift", estimate: 2, low: 1, high: 3 }] }, labels)!.rows,
    ).toEqual([["lift", 2, 1, 3]]);
    const heatmap = chartRawTable(
      { type: "heatmap", cells: [{ row: "r", column: "c", value: null }, { row: "r", column: "d", value: 0 }] },
      labels,
    )!;
    expect(heatmap.rows).toEqual([["r", "c", null], ["r", "d", 0]]);
    expect(heatmap.missing).toBe(1);
    expect(chartRawTable({ type: "unknown", data: [] }, labels)).toBeNull();
  });
});

describe("chart view unit", () => {
  test("is optional and checked", () => {
    expect(parseStructuredViewSpec({ type: "chart", unit: "ms", chart: { type: "bar", data: [] } }).ok).toBe(true);
    expect(parseStructuredViewSpec({ type: "chart", unit: "x".repeat(25), chart: { type: "bar", data: [] } }).ok).toBe(false);
    expect(parseStructuredViewSpec({ type: "heatmap", unit: "runs", cells: [{ row: "a", column: "b", value: 1 }] }).ok).toBe(true);
    expect(parseStructuredViewSpec({ type: "table", unit: "ms", columns: [{ key: "a" }], rows: [] }).ok).toBe(false);
  });
});

describe("selectionBounds", () => {
  test("names the rectangle from either corner", () => {
    expect(selectionBounds({ anchor: { row: 3, col: 2 }, end: { row: 1, col: 0 } })).toEqual({
      rows: 3,
      columns: 3,
      count: 9,
      from: { row: 1, col: 0 },
      to: { row: 3, col: 2 },
    });
  });
});
