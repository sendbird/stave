/**
 * The data behind a chart view as a table: what the chart was drawn from, so
 * a reader can check exact values, and a missing reading reads as missing
 * instead of as 0.
 *
 * A series chart's row can leave a series out (or give it `null`), and a
 * heatmap cell can be `null`: neither is zero. Those cells are `null` here
 * and the renderer writes them as "No value".
 */

export type ChartTableCell = number | string | null;

export interface ChartTableLabels {
  item: string;
  value: string;
  low: string;
  high: string;
  row: string;
  column: string;
}

export interface ChartRawTable {
  columns: string[];
  /** Columns whose cells are numbers (the value columns), by index. */
  numeric: boolean[];
  rows: ChartTableCell[][];
  /** How many value cells have no reading. */
  missing: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const valueOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const labelOf = (row: Record<string, unknown>, index: number) =>
  typeof row.label === "string" ? row.label : String(index + 1);

function build(columns: string[], numeric: boolean[], rows: ChartTableCell[][]): ChartRawTable {
  let missing = 0;
  for (const row of rows) {
    row.forEach((cell, index) => {
      if (numeric[index] && cell === null) missing += 1;
    });
  }
  return { columns, numeric, rows, missing };
}

/** The table a chart spec (`ChartSpec` as JSON) was drawn from, or null for a shape it does not know. */
export function chartRawTable(spec: Record<string, unknown>, labels: ChartTableLabels): ChartRawTable | null {
  const type = spec.type;
  if (type === "heatmap") {
    if (!Array.isArray(spec.cells)) return null;
    const rows = spec.cells.filter(isRecord).map((cell): ChartTableCell[] => [
      String(cell.row ?? ""),
      String(cell.column ?? ""),
      valueOf(cell.value),
    ]);
    return build([labels.row, labels.column, labels.value], [false, false, true], rows);
  }
  if (!Array.isArray(spec.data)) return null;
  const data = spec.data.filter(isRecord);
  if (type === "series") {
    const series = Array.isArray(spec.series) ? spec.series.filter(isRecord) : [];
    const keys = series.map((entry) => String(entry.key ?? ""));
    const columns = [
      labels.item,
      ...series.map((entry, index) => (typeof entry.label === "string" ? entry.label : keys[index]!)),
    ];
    const rows = data.map((row, index): ChartTableCell[] => [
      labelOf(row, index),
      ...keys.map((key) => valueOf(row[key])),
    ]);
    return build(columns, [false, ...keys.map(() => true)], rows);
  }
  if (type === "interval") {
    const rows = data.map((row, index): ChartTableCell[] => [
      labelOf(row, index),
      valueOf(row.estimate),
      valueOf(row.low),
      valueOf(row.high),
    ]);
    return build([labels.item, labels.value, labels.low, labels.high], [false, true, true, true], rows);
  }
  if (type === "line" || type === "area" || type === "bar" || type === "pie" || type === "barlist") {
    const rows = data.map((row, index): ChartTableCell[] => [labelOf(row, index), valueOf(row.value)]);
    return build([labels.item, labels.value], [false, true], rows);
  }
  return null;
}
