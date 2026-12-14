import { useStructuredTableRange } from "./structured-table-range";
import { useId, useMemo, useState } from "react";
import { TableCopyMenu } from "./table-copy-menu";
import { dataTableToCsv, downloadCsv } from "@/components/aui/components/DataTable.csv";
import { ToggleGroup } from "@/components/aui/components/ToggleGroup";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { textRowsToMarkdown, textRowsToTsv, type TableColumnAlign } from "@/lib/markdown/table-copy";
import { chartRawTable, type ChartRawTable, type ChartTableCell } from "@/lib/structured-view/chart-table";
import * as stylex from "@stylexjs/stylex";
import { getIntlLocale, i18n, useTranslation } from "@/i18n";
import { formatDate } from "@/i18n/format";
import {
  ChartFromSpec,
  specFormatter,
  type ChartSpec,
  type ChartSpecFormat,
} from "@/components/aui/components/ChartSpec";
import { TimelineChart, type TimelineItem } from "@/components/aui/components/Charts.timeline";
import { DataTable } from "@/components/aui/components/DataTable";
import type { DataTableColumn, DataTableSort } from "@/components/aui/components/DataTable.types";
import { StatTile } from "@/components/aui/components/StatTile";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { TextField } from "@/components/aui/components/TextField";
import { sx } from "@/components/aui/utils/stylex";
import { TABLE_FILTER_ROW_THRESHOLD } from "@/lib/markdown/table-sort";
import {
  STRUCTURED_TABLE_PAGE_SIZE,
  structuredCellText,
  structuredColumnAlign,
  structuredTablePage,
  structuredTablePageCount,
  structuredTableRows,
  visibleStructuredRows,
  type StructuredTableRow,
  type StructuredTableSort,
} from "@/lib/structured-view/table-view";
import {
  chartViewSpec,
  heatmapChartSpec,
  type StructuredChartView,
  type StructuredHeatmapView,
  type StructuredStatsView,
  type StructuredTableColumn,
  type StructuredTableView,
  type StructuredTimelineView,
  type StructuredViewCellValue,
  type StructuredViewFormat,
  type StructuredViewSpec,
} from "@/lib/structured-view/view-spec";
import { chatType } from "./chat-type.stylex";

/**
 * Draws one structured view with the design system's data components. This
 * module carries the chart library, so it loads the first time a reply shows
 * a view (`structured-view-block.tsx`).
 */
export default function StructuredViewRenderer({ spec }: { spec: StructuredViewSpec }) {
  useTranslation();
  switch (spec.type) {
    case "chart":
    case "heatmap":
      return <ChartView view={spec} />;
    case "timeline":
      return <TimelineView view={spec} />;
    case "stats":
      return <StatsView view={spec} />;
    case "table":
      return <TableView view={spec} />;
  }
}

function formatterFor(format: StructuredViewFormat | undefined) {
  // The view schema admits the same named formats `ChartSpecFormat` lists.
  return specFormatter(format as ChartSpecFormat | undefined, getIntlLocale());
}

function ViewHeading({ title, summary, unit, titleId }: { title?: string; summary?: string; unit?: string; titleId?: string }) {
  if (!title && !summary && !unit) return null;
  return (
    <div className={sx(styles.heading)}>
      {title ? <div className={sx(styles.title)} id={titleId}>{title}</div> : null}
      {summary ? <div className={sx(styles.summary)}>{summary}</div> : null}
      {unit ? (
        <div className={sx(styles.summary)} data-structured-view-unit="">
          {i18n.t("composer:richContent.unit", { unit })}
        </div>
      ) : null}
    </div>
  );
}

const CHART_TABLE_ALIGN = (numeric: boolean): TableColumnAlign => (numeric ? "right" : null);

/**
 * A chart or heatmap view: its heading (title, description and unit), a
 * switch between the chart and the data it was drawn from, and a note when a
 * reading is missing, since a gap in a chart is easy to take for 0.
 */
function ChartView({ view }: { view: StructuredChartView | StructuredHeatmapView }) {
  const { t } = useTranslation("composer");
  const titleId = useId();
  const [mode, setMode] = useState<"chart" | "table">("chart");
  const merged = useMemo(
    () => (view.type === "chart" ? chartViewSpec(view) : heatmapChartSpec(view)) as Record<string, unknown>,
    [view],
  );
  const { title, description, ...plot } = merged;
  const format = typeof merged.format === "string" ? merged.format : undefined;
  const unit = view.unit ?? (format?.startsWith("currency:") ? format.slice(9) : undefined);
  const table = useMemo(
    () =>
      chartRawTable(merged, {
        item: t("richContent.columnItem"),
        value: t("richContent.columnValue"),
        low: t("richContent.columnLow"),
        high: t("richContent.columnHigh"),
        row: t("richContent.columnRow"),
        column: t("richContent.columnColumn"),
      }),
    [merged, t],
  );
  const formatValue = formatterFor(format as StructuredViewFormat | undefined);
  const cellText = (cell: ChartTableCell) =>
    cell === null ? "" : typeof cell === "number" ? (formatValue ? formatValue(cell) : cell.toLocaleString(getIntlLocale())) : cell;
  const textRows = () => (table ? table.rows.map((row) => row.map(cellText)) : []);

  return (
    <section className={sx(styles.section)} aria-labelledby={typeof title === "string" ? titleId : undefined}>
      <ViewHeading
        summary={typeof description === "string" ? description : undefined}
        title={typeof title === "string" ? title : undefined}
        titleId={titleId}
        unit={unit}
      />
      {table ? (
        <div className={sx(styles.filterBar)}>
          <ToggleGroup
            density="compact"
            aria-label={t("richContent.viewSwitch")}
            value={[mode]}
            options={[
              { value: "chart", label: t("richContent.chartView") },
              { value: "table", label: t("richContent.tableView") },
            ]}
            onValueChange={(value) => {
              const next = value[0];
              if (next === "chart" || next === "table") setMode(next);
            }}
          />
          {mode === "table" ? (
            <span className={sx(styles.endSlot)}>
              <TableCopyMenu
                rowCount={table.rows.length}
                totalRows={table.rows.length}
                sorted={false}
                getMarkdown={() => textRowsToMarkdown(table.columns, table.numeric.map(CHART_TABLE_ALIGN), textRows())}
                getTsv={() => textRowsToTsv([table.columns, ...textRows()])}
              />
            </span>
          ) : null}
        </div>
      ) : null}
      {mode === "table" && table ? (
        <ChartDataTable table={table} cellText={cellText} />
      ) : (
        <ChartFromSpec spec={plot as ChartSpec} />
      )}
      {table && table.missing > 0 ? (
        <p className={sx(styles.note)} data-structured-view-missing="">
          {t("richContent.missingNote", { count: table.missing })}
        </p>
      ) : null}
    </section>
  );
}

function ChartDataTable({ table, cellText }: { table: ChartRawTable; cellText: (cell: ChartTableCell) => string }) {
  const { t } = useTranslation("composer");
  return (
    <div className={sx(styles.dataTableScroll)} data-structured-view-data-table="">
      <Table xstyle={styles.dataTable}>
        <TableHeader>
          <TableRow>
            {table.columns.map((column, index) => (
              <TableHead key={index} xstyle={[styles.dataCell, table.numeric[index] && styles.numeric]}>
                {column}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.rows.map((row, rowIndex) => (
            <TableRow key={rowIndex}>
              {row.map((cell, index) => (
                <TableCell key={index} xstyle={[styles.dataCell, table.numeric[index] && styles.numeric]}>
                  {cell === null ? (
                    <span className={sx(styles.missing)} title={t("richContent.missingValue")} data-missing-value="">
                      {"—"}
                      <VisuallyHidden>{t("richContent.missingValue")}</VisuallyHidden>
                    </span>
                  ) : (
                    cellText(cell)
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function TimelineView({ view }: { view: StructuredTimelineView }) {
  const items = useMemo<TimelineItem[]>(
    () =>
      view.items.map((item, index) => ({
        ...item,
        id: item.id ?? String(index),
      })),
    [view.items],
  );
  return (
    <TimelineChart
      description={view.summary}
      items={items}
      now={view.now}
      title={view.title}
    />
  );
}

function StatsView({ view }: { view: StructuredStatsView }) {
  return (
    <section className={sx(styles.section)}>
      <ViewHeading summary={view.summary} title={view.title} />
      <div className={sx(styles.statGrid)}>
        {view.items.map((item, index) => {
          const format = formatterFor(item.format);
          return (
            <StatTile
              key={`${index}-${item.label}`}
              delta={item.delta}
              deltaTone={item.status}
              goodDirection={item.goodDirection}
              label={item.label}
              note={item.note}
              previous={item.previous}
              trend={item.trend}
              value={item.value}
              {...(format ? { format } : {})}
            />
          );
        })}
      </div>
    </section>
  );
}

function formatCell(value: StructuredViewCellValue | undefined, column: StructuredTableColumn, labels: { yes: string; no: string }): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "boolean") {
    return value ? labels.yes : labels.no;
  }
  if (typeof value === "number") {
    const format = formatterFor(column.format);
    return format ? format(value) : value.toLocaleString(getIntlLocale());
  }
  if (column.type === "date" && Number.isFinite(Date.parse(value))) {
    return formatDate(value);
  }
  return value;
}

function TableView({ view }: { view: StructuredTableView }) {
  const searchId = useId();
  const rows = useMemo(() => structuredTableRows(view), [view]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<StructuredTableSort | null>(
    view.sort ? { columnId: view.sort.key, direction: view.sort.direction } : null,
  );
  const [page, setPage] = useState(1);
  const visible = useMemo(() => visibleStructuredRows(view, rows, sort, query), [view, rows, sort, query]);
  const pageCount = structuredTablePageCount(visible.length);
  const currentPage = Math.min(page, pageCount);
  const pageRows = useMemo(() => structuredTablePage(visible, currentPage), [visible, currentPage]);
  const { t } = useTranslation("composer");
  const formatRow = useMemo(() => {
    const labels = { yes: t("structuredView.yes"), no: t("structuredView.no") };
    return (row: StructuredTableRow) => view.columns.map(column => formatCell(row.values[column.key], column, labels));
  }, [view.columns, t]);
  const cells = useMemo(() => pageRows.map(formatRow), [pageRows, formatRow]);
  const headers = view.columns.map((column) => column.label ?? column.key);
  const { controls, cell, status } = useStructuredTableRange(
    cells,
    headers,
    (currentPage - 1) * STRUCTURED_TABLE_PAGE_SIZE,
  );

  const columns: Array<DataTableColumn<StructuredTableRow>> = view.columns.map((column, col) => ({
    id: column.key,
    header: column.label ?? column.key,
    align: structuredColumnAlign(column),
    sortable: true,
    // The rows arrive sorted (sort is controlled); this value names the
    // column's order for the header and the CSV export.
    sortValue: (row) => {
      const value = row.values[column.key];
      return typeof value === "boolean" ? Number(value) : (value ?? null);
    },
    exportValue: (row) => {
      const value = row.values[column.key];
      return typeof value === "boolean" ? structuredCellText(value) : (value ?? null);
    },
    cell: (row) => cell({ row: pageRows.indexOf(row), col }),
  }));
  const tableSort: DataTableSort | undefined = sort
    ? { columnId: sort.columnId, direction: sort.direction === "asc" ? "ascending" : "descending" }
    : undefined;
  // The same threshold as a Markdown table: a short table is read whole.
  const filterable = rows.length > TABLE_FILTER_ROW_THRESHOLD;
  // Copies and the CSV hold every row the search keeps, in the current order,
  // not only the page on screen.
  const align = view.columns.map((column): TableColumnAlign => {
    const value = structuredColumnAlign(column);
    return value === "end" ? "right" : value === "center" ? "center" : null;
  });

  return (
    <section className={sx(styles.section)}>
      <ViewHeading summary={view.summary} title={view.title} />
      <DataTable
        columns={columns}
        density="compact"
        filter={(
          <div className={sx(styles.filterBar)}>
            {filterable && <TextField
              controlOnly
              size="sm"
              id={searchId}
              type="search"
              aria-label={i18n.t("composer:richBlock.tableFilterLabel")}
              placeholder={i18n.t("composer:richBlock.tableFilterPlaceholder")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              xstyle={styles.filterInput}
            />}
            {controls}
            {query.trim() ? (
              <span className={sx(styles.filterCount)} aria-live="polite">
                {i18n.t("composer:richBlock.tableFilterCount", {
                  shown: visible.length,
                  total: rows.length,
                })}
              </span>
            ) : null}
            {status}
            <span className={sx(styles.endSlot)}>
              <TableCopyMenu
                showLabel
                rowCount={visible.length}
                totalRows={rows.length}
                sorted={sort !== null}
                getMarkdown={() => textRowsToMarkdown(headers, align, visible.map(formatRow))}
                getTsv={() => textRowsToTsv([headers, ...visible.map(formatRow)])}
                onExportCsv={() =>
                  downloadCsv(dataTableToCsv({ columns, rows: visible }), `${view.title ?? "table"}.csv`)
                }
              />
            </span>
          </div>
        )}
        onSortChange={(next) => {
          setSort({ columnId: next.columnId, direction: next.direction === "descending" ? "desc" : "asc" });
          setPage(1);
        }}
        pagination={
          pageCount > 1 ? { page: currentPage, pageCount, onPageChange: setPage } : undefined
        }
        rows={pageRows}
        sort={tableSort}
      />
    </section>
  );
}

const styles = stylex.create({
  section: {
    display: "grid",
    gap: vars["--aui-space-8"],
    minInlineSize: 0,
  },
  heading: {
    display: "grid",
    gap: vars["--aui-space-2"],
    minInlineSize: 0,
  },
  title: {
    color: vars["--aui-color-text"],
    fontSize: chatType["--chat-type-body"],
    lineHeight: chatType["--chat-type-body-leading"],
    fontWeight: vars["--aui-font-weight-semibold"],
  },
  summary: {
    color: vars["--aui-color-text-muted"],
    fontSize: chatType["--chat-type-secondary"],
    lineHeight: chatType["--chat-type-secondary-leading"],
  },
  statGrid: {
    display: "grid",
    gap: vars["--aui-space-12"],
    gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 12rem), 1fr))",
  },
  filterBar: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: vars["--aui-space-8"],
    minInlineSize: 0,
  },
  endSlot: {
    display: "flex",
    marginInlineStart: "auto",
  },
  note: {
    color: vars["--aui-color-text-muted"],
    fontSize: chatType["--chat-type-meta"],
    lineHeight: chatType["--chat-type-meta-leading"],
    margin: 0,
  },
  dataTableScroll: {
    minInlineSize: 0,
    overflowX: "auto",
  },
  dataTable: {
    inlineSize: "100%",
  },
  dataCell: {
    paddingInline: vars["--aui-space-12"],
    paddingBlock: vars["--aui-space-4"],
    fontSize: chatType["--chat-type-secondary"],
    whiteSpace: "nowrap",
  },
  numeric: {
    textAlign: "end",
    fontVariantNumeric: "tabular-nums",
  },
  missing: {
    color: vars["--aui-color-text-muted"],
  },

  filterInput: {
    maxInlineSize: "16rem",
  },
  filterCount: {
    color: vars["--aui-color-text-muted"],
    fontSize: chatType["--chat-type-meta"],
    lineHeight: chatType["--chat-type-meta-leading"],
    whiteSpace: "nowrap",
  },
});
