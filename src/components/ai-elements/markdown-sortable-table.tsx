import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Element } from "hast";
import * as stylex from "@stylexjs/stylex";
import { i18n, useTranslation } from "@/i18n";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { TextField } from "@/components/aui/components/TextField";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  tableCopyModelFromHast,
  tableToMarkdown,
  tableToTsv,
} from "@/lib/markdown/table-copy";
import {
  TABLE_FILTER_ROW_THRESHOLD,
  nextTableSort,
  visibleTableRowIndices,
  type PlainTable,
  type TableSortDirection,
  type TableSortState,
} from "@/lib/markdown/table-sort";
import { chatType } from "./chat-type.stylex";
import { localStack } from "@/lib/ui-layers.stylex";
import { markdownTableMarker } from "./markdown-table.stylex";
import { TableCopyMenu } from "./table-copy-menu";

interface MarkdownTableSortValue {
  headerCells: readonly Element[];
  sort: TableSortState | null;
  onSort: (column: number) => void;
  /** Body rows to show, as indices into the written order. */
  visibleRows: readonly number[];
  columnCount: number;
}

const MarkdownTableSortContext = createContext<MarkdownTableSortValue | null>(null);

function headerCellsOf(table: Element): Element[] {
  const cells: Element[] = [];
  for (const section of table.children) {
    if (section.type !== "element" || section.tagName !== "thead") continue;
    for (const row of section.children) {
      if (row.type !== "element" || row.tagName !== "tr") continue;
      for (const cell of row.children) {
        if (cell.type === "element" && cell.tagName === "th") cells.push(cell);
      }
    }
  }
  return cells;
}

/**
 * A finished table in a reply. Its copy menu copies the rows on screen, in
 * their current order, as Markdown (each cell's source, so links and code
 * survive) or as TSV. A table with a filter row keeps the menu in that row; a
 * short one floats it over its top corner on hover or focus, so the table
 * keeps the paragraph spacing around it.
 *
 * When its cells are plain text (`table` is set) its headers also sort the
 * rows (ascending, descending, then back to the written order) and, past
 * {@link TABLE_FILTER_ROW_THRESHOLD} rows, a field above it filters them.
 * The cells keep the Markdown rendering; only the row order and visibility
 * change.
 */
export function SortableMarkdownTable(props: {
  node: Element;
  /** The table's plain text, or null when a cell holds links, code or math (no sorting). */
  table: PlainTable | null;
  /** The Markdown the table was rendered from, for the cells' source. */
  source?: string;
  /**
   * Draws the table; `toolbar` goes inside the same wide breakout, on the
   * table's edges, and `overlay` over its corner (see {@link markdownTableFrameXstyle}).
   */
  renderTable: (children: ReactNode, toolbar?: ReactNode, overlay?: ReactNode) => ReactNode;
  children?: ReactNode;
}) {
  useTranslation();
  const filterId = useId();
  const [sort, setSort] = useState<TableSortState | null>(null);
  const [query, setQuery] = useState("");
  const { node, table, source } = props;
  const headerCells = useMemo(() => headerCellsOf(node), [node]);
  // A table with no body rows has nothing to copy.
  const copyModel = useMemo(() => {
    const model = tableCopyModelFromHast(node, source);
    return model && model.rows.length > 0 ? model : null;
  }, [node, source]);
  const visibleRows = useMemo(
    () => (table ? visibleTableRowIndices(table.rows, sort, query) : null),
    [query, sort, table],
  );
  const value = useMemo<MarkdownTableSortValue | null>(
    () =>
      table && visibleRows
        ? {
            headerCells,
            sort,
            onSort: (column) => setSort((current) => nextTableSort(current, column)),
            visibleRows,
            columnCount: table.columns.length,
          }
        : null,
    [headerCells, sort, table, visibleRows],
  );
  const filterable = table !== null && table.rows.length > TABLE_FILTER_ROW_THRESHOLD;
  const totalRows = copyModel?.rows.length ?? 0;
  const copyRows = useMemo(
    () => visibleRows ?? Array.from({ length: totalRows }, (_, index) => index),
    [totalRows, visibleRows],
  );

  const copyMenu = copyModel ? (
    <TableCopyMenu
      rowCount={copyRows.length}
      totalRows={totalRows}
      sorted={sort !== null}
      size={filterable ? "sm" : "xs"}
      getMarkdown={() => tableToMarkdown(copyModel, copyRows)}
      getTsv={() => tableToTsv(copyModel, copyRows)}
    />
  ) : null;

  const toolbar = filterable ? (
    <div className={sx(styles.filterBar)} data-markdown-table-toolbar="">
      <TextField
        controlOnly
        size="sm"
        id={filterId}
        type="search"
        aria-label={i18n.t("composer:richBlock.tableFilterLabel")}
        placeholder={i18n.t("composer:richBlock.tableFilterPlaceholder")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        xstyle={styles.filterInput}
      />
      {query.trim() ? (
        <span className={sx(styles.filterCount)} aria-live="polite">
          {i18n.t("composer:richBlock.tableFilterCount", {
            shown: copyRows.length,
            total: totalRows,
          })}
        </span>
      ) : null}
      {copyMenu ? <span className={sx(styles.copySlot)}>{copyMenu}</span> : null}
    </div>
  ) : null;
  const overlay = !filterable && copyMenu ? (
    <div className={sx(styles.overlay)} data-markdown-table-overlay="">{copyMenu}</div>
  ) : null;

  const rendered = props.renderTable(props.children, toolbar, overlay);
  return value ? (
    <MarkdownTableSortContext.Provider value={value}>{rendered}</MarkdownTableSortContext.Provider>
  ) : (
    rendered
  );
}

/** The sort state of the header cell `node`, or null outside a sortable table. */
export function useMarkdownTableHeaderSort(node: Element | undefined): {
  direction: TableSortDirection | null;
  onSort: () => void;
} | null {
  const context = useContext(MarkdownTableSortContext);
  if (!context || !node) return null;
  const column = context.headerCells.indexOf(node);
  if (column < 0) return null;
  return {
    direction: context.sort?.column === column ? context.sort.direction : null,
    onSort: () => context.onSort(column),
  };
}

/**
 * The body rows in display order. Outside a sortable table the rows render
 * as written.
 */
export function MarkdownTableBodyRows(props: { children?: ReactNode }) {
  useTranslation();
  const context = useContext(MarkdownTableSortContext);
  if (!context) return <>{props.children}</>;
  const rows = Children.toArray(props.children).filter(isValidElement);
  if (context.visibleRows.length === 0) {
    return (
      <TableRow>
        <TableCell colSpan={context.columnCount} xstyle={styles.emptyCell}>
          {i18n.t("composer:richBlock.tableNoMatches")}
        </TableCell>
      </TableRow>
    );
  }
  return <>{context.visibleRows.map((index) => rows[index])}</>;
}

const styles = stylex.create({
  filterBar: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: vars["--aui-space-8"],
    marginBottom: vars["--aui-space-8"],
    minInlineSize: 0,
  },
  copySlot: {
    display: "flex",
    marginInlineStart: "auto",
  },
  frame: {
    position: "relative",
    minInlineSize: 0,
  },
  // Over the header row's end, on the surface so it covers the label beneath.
  overlay: {
    position: "absolute",
    insetBlockStart: vars["--aui-space-4"],
    insetInlineEnd: vars["--aui-space-4"],
    zIndex: localStack["--stave-stack-floating"],
    display: "flex",
    borderRadius: vars["--aui-radius-control"],
    backgroundColor: vars["--aui-color-surface"],
    opacity: {
      default: 0,
      ":focus-within": 1,
      [stylex.when.ancestor(":hover", markdownTableMarker)]: 1,
      "@media (hover: none)": 1,
    },
    transitionProperty: "opacity",
    transitionDuration: {
      default: vars["--aui-motion-duration-fast"],
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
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
  emptyCell: {
    color: vars["--aui-color-text-muted"],
    fontSize: chatType["--chat-type-secondary"],
    paddingInline: vars["--aui-space-12"],
    paddingBlock: vars["--aui-space-8"],
  },
});

/**
 * Styles for the block a reply table draws in: it positions the copy button
 * that floats over the table's top corner and reveals it while the table is
 * hovered. Applied to the existing block rather than a new wrapper so the
 * table keeps its place in the block's spacing rules.
 */
export const markdownTableFrameXstyle = [styles.frame, markdownTableMarker];
