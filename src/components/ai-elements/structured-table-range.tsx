import { useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { Copy, TableCellsSplit } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { copyTextWithToasts } from "@/hooks/use-clipboard-copy";
import { useTranslation } from "@/i18n";
import { tsvField } from "@/lib/markdown/table-copy";

type Point = { row: number; col: number };
type Range = { anchor: Point; end: Point };
const first = { row: 0, col: 0 };
const key = (point: Point) => point.row + ":" + point.col;
const between = (value: number, a: number, b: number) => Math.min(a, b) <= value && value <= Math.max(a, b);

// Only formatted, visible cells enter the clipboard. Keep embedded line breaks
// and tabs from adding rows or columns in the destination spreadsheet.
export function displayedTsv(cells: readonly string[][], { anchor, end }: Range) {
  return cells.slice(Math.min(anchor.row, end.row), Math.max(anchor.row, end.row) + 1)
    .map(row => row.slice(Math.min(anchor.col, end.col), Math.max(anchor.col, end.col) + 1)
      .map(tsvField).join("\t")).join("\n");
}

/** The selected rectangle's size and corners, top-left first. */
export function selectionBounds({ anchor, end }: Range) {
  const top = Math.min(anchor.row, end.row);
  const left = Math.min(anchor.col, end.col);
  const rows = Math.abs(anchor.row - end.row) + 1;
  const columns = Math.abs(anchor.col - end.col) + 1;
  return { rows, columns, count: rows * columns, from: { row: top, col: left }, to: { row: top + rows - 1, col: left + columns - 1 } };
}

/**
 * Cell-range selection for a structured table. `columnLabels` and
 * `rowOffset` (the rows on earlier pages) let the status line name the
 * selected corners as the reader sees them: a column and a row number.
 */
export function useStructuredTableRange(cells: string[][], columnLabels: readonly string[] = [], rowOffset = 0) {
  const { t } = useTranslation(["composer", "common"]);
  const toggle = useRef<HTMLButtonElement>(null);
  const refs = useRef(new Map<string, HTMLElement>());
  const [selection, setSelection] = useState<{ cells: string[][]; range: Range } | null>(null);
  const range = selection?.cells === cells ? selection.range : null;
  const select = (end: Point, extend = false) =>
    setSelection({ cells, range: { anchor: extend && range ? range.anchor : end, end } });
  const copy = () => {
    if (range) void copyTextWithToasts(displayedTsv(cells, range), t("common:clipboard.copied"));
  };
  const hint = t("composer:structuredView.selectionHint");
  const bounds = range ? selectionBounds(range) : null;
  const corner = (point: Point) => t("composer:richContent.selectionCell", {
    column: columnLabels[point.col] ?? String(point.col + 1),
    row: rowOffset + point.row + 1,
  });
  const status = bounds ? (
    <span className={sx(styles.status)} role="status" data-structured-table-selection="">
      {t("composer:richContent.selectionCells", {
        count: bounds.count,
        rows: bounds.rows,
        columns: bounds.columns,
        from: corner(bounds.from),
        to: corner(bounds.to),
      })}
    </span>
  ) : null;
  const controls = <>
    <Button ref={toggle} variant="quiet" size="sm" iconOnly disabled={!cells.length}
      title={hint} aria-label={t("composer:structuredView.selectCells")} aria-pressed={!!range}
      onClick={() => range ? setSelection(null) : select(first)}>
      <TableCellsSplit aria-hidden />
    </Button>
    {range && <Button variant="quiet" size="sm" iconOnly aria-label={t("composer:structuredView.copyCells")}
      title={t("composer:structuredView.copyCells")} onClick={copy}><Copy aria-hidden /></Button>}
  </>;
  function cell(point: Point) {
    const { row, col } = point;
    const text = cells[row]?.[col] ?? "";
    if (!range) return text;
    const selected = between(row, range.anchor.row, range.end.row) && between(col, range.anchor.col, range.end.col);
    return <Button type="button" layout="host" xstyle={[styles.cell, selected && styles.selected, focusRing.ringInset]}
      ref={node => { if (node) refs.current.set(key(point), node); else refs.current.delete(key(point)); }}
      aria-pressed={selected} title={hint} tabIndex={key(point) === key(range.end) ? 0 : -1}
      onClick={event => select(point, event.shiftKey)}
      onKeyDown={event => {
        if (event.altKey) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") copy();
        else if (event.key === "Escape") {
          setSelection(null);
          toggle.current?.focus();
        } else {
          const next = { row, col };
          switch (event.key) {
            case "ArrowLeft": next.col--; break;
            case "ArrowRight": next.col++; break;
            case "ArrowUp": next.row--; break;
            case "ArrowDown": next.row++; break;
            default: return;
          }
          const target = refs.current.get(key(next));
          if (target) {
            select(next, event.shiftKey);
            target.focus();
          }
        }
        event.stopPropagation();
        event.preventDefault();
      }}>{text || "—"}</Button>;
  }
  return { controls, cell, status };
}

const styles = stylex.create({
  cell: { width: "100%", textAlign: "inherit", color: "inherit", cursor: "cell", userSelect: "none" },
  selected: { backgroundColor: vars["--aui-color-selection-fill"], color: "var(--accent-foreground)" },
  status: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    minInlineSize: 0,
    overflowWrap: "anywhere",
  },
});
