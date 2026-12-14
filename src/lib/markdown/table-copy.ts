import type { Element, ElementContent } from "hast";

/**
 * Copying a reply's table as Markdown or as tab-separated values.
 *
 * A Markdown copy keeps each cell's source: a link keeps its destination and
 * inline code keeps its backticks, so the table pastes back into Markdown as
 * the agent wrote it. A TSV copy is the cell's text for a spreadsheet, with a
 * link's destination after its label so it is not lost.
 */

export type TableColumnAlign = "left" | "right" | "center" | null;

export interface TableCopyCell {
  /** The cell's Markdown source, pipes escaped. */
  markdown: string;
  /** The cell's text, a link written as `label (destination)`. */
  text: string;
}

export interface TableCopyModel {
  header: TableCopyCell[];
  align: TableColumnAlign[];
  /** Body rows in written order. */
  rows: TableCopyCell[][];
}

function isElement(node: ElementContent): node is Element {
  return node.type === "element";
}

function childElements(node: Element, tagName: string): Element[] {
  return node.children.filter(
    (child): child is Element => isElement(child) && child.tagName === tagName,
  );
}

function rowCells(row: Element): Element[] {
  return row.children.filter(
    (child): child is Element =>
      isElement(child) && (child.tagName === "td" || child.tagName === "th"),
  );
}

function classNames(node: Element): string[] {
  const value = node.properties.className;
  return Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(/\s+/) : [];
}

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (!isElement(node)) return "";
  return node.children.map(textOf).join("");
}

function codeSpan(code: string): string {
  const longest = Math.max(0, ...Array.from(code.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = code.startsWith("`") || code.endsWith("`") ? " " : "";
  return `${fence}${pad}${code}${pad}${fence}`;
}

const escapeCellText = (text: string) => text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");

/** A cell's Markdown rebuilt from the rendered tree, for a cell without source positions. */
function inlineMarkdown(node: ElementContent): string {
  if (node.type === "text") return escapeCellText(node.value);
  if (!isElement(node)) return "";
  const inner = () => node.children.map(inlineMarkdown).join("");
  switch (node.tagName) {
    case "code": {
      const code = escapeCellText(textOf(node));
      return classNames(node).includes("math-inline") ? `$${code}$` : codeSpan(code);
    }
    case "a":
      return `[${inner()}](${String(node.properties.href ?? "")})`;
    case "strong":
    case "b":
      return `**${inner()}**`;
    case "em":
    case "i":
      return `*${inner()}*`;
    case "del":
    case "s":
      return `~~${inner()}~~`;
    case "br":
      return "<br>";
    case "img":
      return `![${String(node.properties.alt ?? "")}](${String(node.properties.src ?? "")})`;
    default:
      return inner();
  }
}

function plainText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (!isElement(node)) return "";
  if (node.tagName === "br") return " ";
  if (node.tagName === "img") return String(node.properties.alt ?? "");
  const inner = node.children.map(plainText).join("");
  if (node.tagName === "a") {
    const href = String(node.properties.href ?? "");
    return href && href !== inner.trim() ? `${inner} (${href})` : inner;
  }
  return inner;
}

/**
 * The cell's text between its pipes in `source`. A GFM cell's position runs
 * from its leading pipe through its trailing one (the last cell of a row),
 * with the padding around the content.
 */
function sourceMarkdown(cell: Element, source: string | undefined): string | null {
  const start = cell.position?.start.offset;
  const end = cell.position?.end.offset;
  if (source === undefined || start === undefined || end === undefined || end > source.length) return null;
  return source
    .slice(start, end)
    .replace(/^\s*\|/, "")
    .replace(/(?<!\\)\|\s*$/, "")
    .replace(/\r?\n/g, " ")
    .trim();
}

function copyCell(cell: Element, source: string | undefined): TableCopyCell {
  return {
    markdown: sourceMarkdown(cell, source) ?? cell.children.map(inlineMarkdown).join("").trim(),
    text: cell.children.map(plainText).join("").replace(/\s+/g, " ").trim(),
  };
}

function alignOf(cell: Element): TableColumnAlign {
  const align = cell.properties.align;
  return align === "left" || align === "right" || align === "center" ? align : null;
}

/**
 * The header, alignment and body rows of a rendered GFM table. `source` is
 * the Markdown the table was rendered from; without it each cell's Markdown
 * is rebuilt from the tree.
 */
export function tableCopyModelFromHast(
  table: Element | undefined,
  source?: string,
): TableCopyModel | null {
  if (!table || table.tagName !== "table") return null;
  const [head] = childElements(table, "thead");
  const [headRow] = head ? childElements(head, "tr") : [];
  if (!headRow) return null;
  const headCells = rowCells(headRow);
  if (headCells.length === 0) return null;
  const width = headCells.length;
  const blank: TableCopyCell = { markdown: "", text: "" };
  const rows: TableCopyCell[][] = [];
  for (const body of childElements(table, "tbody")) {
    for (const row of childElements(body, "tr")) {
      const cells = rowCells(row).slice(0, width).map((cell) => copyCell(cell, source));
      while (cells.length < width) cells.push(blank);
      rows.push(cells);
    }
  }
  return {
    header: headCells.map((cell) => copyCell(cell, source)),
    align: headCells.map(alignOf),
    rows,
  };
}

const DELIMITER: Record<Exclude<TableColumnAlign, null> | "none", string> = {
  left: ":---",
  right: "---:",
  center: ":---:",
  none: "---",
};

const markdownRow = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

/** The table as GFM Markdown with `rowOrder`'s rows (indices into the written order). */
export function tableToMarkdown(model: TableCopyModel, rowOrder: readonly number[]): string {
  const lines = [
    markdownRow(model.header.map((cell) => cell.markdown)),
    markdownRow(model.align.map((align) => DELIMITER[align ?? "none"])),
  ];
  for (const index of rowOrder) {
    const row = model.rows[index];
    if (row) lines.push(markdownRow(row.map((cell) => cell.markdown)));
  }
  return lines.join("\n");
}

// Match the entire signed value before stripping any display formatting.
// A numeric prefix alone could also begin a spreadsheet formula.
const SIGNED_DISPLAY_NUMBER = /^[+-](?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)%?$/;

/**
 * One TSV field. Embedded line breaks and tabs would add rows or columns in
 * the destination spreadsheet, and text a spreadsheet would run as a formula
 * opens as text instead.
 */
export function tsvField(value: string): string {
  const text = value.replace(/[\t\r\n]+/g, " ");
  const trimmed = text.trim();
  if (!/^[=+@-]/.test(trimmed)) return text;
  const numeric = SIGNED_DISPLAY_NUMBER.test(trimmed)
    ? trimmed.replaceAll(",", "").replace(/%$/, "")
    : trimmed;
  return Number.isFinite(Number(numeric)) ? text : "'" + text;
}

/** Rows of text as TSV, one line per row. */
export function textRowsToTsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(tsvField).join("\t")).join("\n");
}

/** The table as TSV with its header row and `rowOrder`'s rows. */
export function tableToTsv(model: TableCopyModel, rowOrder: readonly number[]): string {
  return textRowsToTsv([
    model.header.map((cell) => cell.text),
    ...rowOrder.flatMap((index) => {
      const row = model.rows[index];
      return row ? [row.map((cell) => cell.text)] : [];
    }),
  ]);
}

const escapeMarkdownCell = (text: string) => escapeCellText(text).trim();

/** Rows of text (a structured view's displayed values) as a GFM table. */
export function textRowsToMarkdown(
  header: readonly string[],
  align: readonly TableColumnAlign[],
  rows: readonly (readonly string[])[],
): string {
  return [
    markdownRow(header.map(escapeMarkdownCell)),
    markdownRow(header.map((_, index) => DELIMITER[align[index] ?? "none"])),
    ...rows.map((row) => markdownRow(row.map(escapeMarkdownCell))),
  ].join("\n");
}
