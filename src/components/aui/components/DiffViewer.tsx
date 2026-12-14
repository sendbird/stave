import { i18n, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useMemo, useRef, useState } from "react";
import type * as React from "react";

import { focusRing } from "../recipes/focus-ring";
import { transition } from "../recipes/transition";
import { themeProps, themeSlotProps } from "../theming/theme-props";
import { vars } from "../tokens/tokens.stylex";
import { cx, sx, type XstyleProp } from "../utils/stylex";
import {
  annotateWordDiff,
  diffLines,
  paintHighlightedLine,
  planCollapse,
  splitLines,
  toSplitRows,
  type DiffViewerHighlightSpan,
  type WordOp,
} from "./DiffViewer.diff";

export type { DiffViewerHighlightSpan };

/**
 * Line-level text diff (unified or split) with an internal LCS diff — no
 * external diff dependency.
 *
 * Color contract: `colorDiff*` rides the **edge stripe** plus a *soft* row
 * wash. Per `docs/design-direction.md` §1.2 the rule is "semantic color on a
 * small element, never a full card wash" — the diff row wash is the sanctioned
 * nuance of that rule: the wash *is* the information here (which lines
 * changed), it uses only the soft tints, and the saturated tone stays confined
 * to the edge stripe and sign column. Success/danger are status, not VCS
 * identity; a host that authors a git/diff ramp remaps only this family.
 *
 * `granularity="word"` (see below) keeps that same contract for its added
 * inline emphasis: no new saturated fill is introduced, only the existing
 * `colorDiffAdded` / `colorDiffRemoved` washes, now scoped to the changed run
 * instead of the whole row.
 *
 * `context` (optional) collapses long unchanged runs to N lines of context
 * around each change, with an inline expand affordance. Omit it to render
 * every line.
 *
 * `highlighter` is optional and host-owned — same contract as `CodeBlock`.
 * AUI does not bundle a syntax engine. The callback returns per-line spans
 * that must reconstruct the line; a mismatch falls back to uncolored text.
 * Word-diff washes compose with those spans by character offset.
 */

export type DiffViewerMode = "unified" | "split";

/**
 * `"line"` (default) diffs whole lines only, so an edited line renders as a
 * full removed line next to a full added line — accurate, but a reader has to
 * eyeball a one-line change against its neighbor to find what actually moved.
 * `"word"` additionally diffs each changed line pair on word boundaries and
 * emphasizes only the changed runs inline (see the color contract above); a
 * pure addition or removal (no line on the other side to compare against)
 * still renders as a fully washed line, since there is nothing to diff it
 * against.
 */
export type DiffViewerGranularity = "line" | "word";

export type DiffViewerProps = Omit<React.ComponentProps<"div">, "children"> & {
  /** Original text. */
  before: string;
  /** Revised text. */
  after: string;
  /** @default "unified" */
  mode?: DiffViewerMode;
  /**
   * Diff resolution. `"word"` requires a changed line to have a counterpart on
   * the other side (see `DiffViewerGranularity`).
   * @default "line"
   */
  granularity?: DiffViewerGranularity;
  /**
   * Number of unchanged lines to keep around each change; longer unchanged
   * runs collapse behind an "Expand" affordance. Omit to show all lines.
   */
  context?: number;
  /**
   * Host-supplied per-line highlighter. Return spans whose `text` values
   * reconstruct the line; otherwise the line renders without syntax color.
   * Omit to keep the default uncolored text.
   */
  highlighter?: (
    line: string,
    language?: string,
  ) => readonly DiffViewerHighlightSpan[];
  /** Language hint forwarded to `highlighter`. */
  language?: string;
} & XstyleProp;

const signFor = { add: "+", equal: " ", remove: "-" } as const;

/**
 * Renders one line/cell's text content. In `"word"` mode, a paired changed op
 * (`wordOps` set) renders its own tokens with only the changed runs wrapped in
 * an emphasis span (`successSoft` / `dangerSoft` background — see the file
 * header's color contract). A host `highlighter` paints syntax color on those
 * same runs; without either, the line is plain text.
 */
function renderCode(
  op: { text: string; wordOps?: WordOp[] },
  granularity: DiffViewerGranularity,
  highlighter?: DiffViewerProps["highlighter"],
  language?: string,
) {
  if (!highlighter && (granularity !== "word" || !op.wordOps)) {
    return op.text.length > 0 ? op.text : " ";
  }
  const painted = paintHighlightedLine(
    op.text,
    highlighter?.(op.text, language),
    granularity === "word" ? op.wordOps : undefined,
  );
  const first = painted[0];
  const onlyPlain =
    painted.length === 1 &&
    first &&
    !first.color &&
    first.wordType !== "add" &&
    first.wordType !== "remove";
  if (onlyPlain) {
    return first.text.length > 0 ? first.text : " ";
  }
  return painted.map((span, index) => {
    const wash =
      span.wordType === "add"
        ? styles.wordAdd
        : span.wordType === "remove"
          ? styles.wordRemove
          : null;
    return (
      <span
        className={wash ? sx(wash) : undefined}
        // eslint-disable-next-line react/no-array-index-key -- token order is stable within one render of one line.
        key={index}
        style={span.color ? { color: span.color } : undefined}
      >
        {span.text}
      </span>
    );
  });
}

export function DiffViewer({
  after,
  before,
  className,
  context,
  granularity = "line",
  highlighter,
  language,
  mode = "unified",
  xstyle,
  ...props
}: DiffViewerProps) {
  useTranslation();
  const { ops, lineDigits } = useMemo(() => {
    const beforeLines = splitLines(before);
    const afterLines = splitLines(after);
    const lineOps = diffLines(beforeLines, afterLines);
    if (granularity === "word") annotateWordDiff(lineOps);
    return {
      ops: lineOps,
      lineDigits: String(Math.max(beforeLines.length, afterLines.length, 1)).length,
    };
  }, [after, before, granularity]);
  const splitRows = useMemo(
    () => (mode === "split" ? toSplitRows(ops) : []),
    [mode, ops],
  );
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(
    () => new Set(),
  );

  // Expand removes the button it was activated from. Focus moves to the first
  // line it revealed, so a keyboard or screen-reader user keeps their place
  // instead of landing back on the document body.
  const [revealTarget, setRevealTarget] = useState<unknown>(null);
  const revealRow = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (revealTarget !== null) revealRow.current?.focus({ preventScroll: true });
  }, [revealTarget]);
  const revealProps = (row: unknown) =>
    row === revealTarget ? { ref: revealRow, tabIndex: -1 } : {};

  const expand = (start: number, firstHidden: unknown) => {
    setRevealTarget(firstHidden);
    setExpanded((prev) => new Set(prev).add(start));
  };

  const theme = themeProps("diff-viewer");

  const expandRow = (start: number, count: number, firstHidden: unknown) => (
    <div className={sx(styles.expandRow)} key={`x-${start}`}>
      <button
        {...themeSlotProps("diff-viewer", "expand")}
        className={sx(
          styles.expandButton,
          // The expand affordance is the one pressable thing in the diff, and
          // its hover/press wash was a hard cut: `transition.colors` is what
          // every other AUI row composes beside `focusRing.ring`, and naming
          // the three paint properties keeps `all` off a surface that can hold
          // hundreds of rows.
          transition.colors,
          focusRing.ring,
          focusRing.ringInset,
        )}
        onClick={() => expand(start, firstHidden)}
        type="button"
      >
        {i18n.t("ui:diffViewer.expandUnchanged", { count })}
      </button>
    </div>
  );

  return (
    <div
      {...props}
      {...theme}
      aria-label={props["aria-label"] ?? i18n.t("ui:diffviewer.textDiff")}
      className={cx(sx(styles.root, xstyle), theme.className, className)}
      role="group"
      // The line-number gutter fits the longest line number (see `gutter`).
      style={{ ...props.style, [GUTTER_DIGITS]: lineDigits } as React.CSSProperties}
    >
      {mode === "unified"
        ? planCollapse(ops, (op) => op.type === "equal", context, expanded).map(
            (segment, segmentIndex) =>
              segment.kind === "collapsed" ? (
                expandRow(segment.start, segment.count, segment.rows[0])
              ) : (
                <div key={`s-${segmentIndex}`}>
                  {segment.rows.map((op) => {
                    // A word-paired changed line already carries its own
                    // inline emphasis (see `renderCode`); washing the whole
                    // row too would use the identical soft token as the run's
                    // background and hide the very thing the run calls out.
                    // The edge stripe + sign column stay on every changed
                    // row regardless of pairing.
                    const wordPaired =
                      granularity === "word" && op.wordOps !== undefined;
                    return (
                      <div
                        {...revealProps(op)}
                        data-diff-change={op.type === "equal" ? undefined : ""}
                        className={sx(
                          styles.row,
                          op === revealTarget && focusRing.ring,
                          op === revealTarget && focusRing.ringInset,
                          op.type === "add" && styles.rowEdgeAdd,
                          op.type === "remove" && styles.rowEdgeRemove,
                          op.type === "add" && !wordPaired && styles.rowWashAdd,
                          op.type === "remove" &&
                            !wordPaired &&
                            styles.rowWashRemove,
                        )}
                        key={`${op.type}-${op.beforeLine ?? ""}-${op.afterLine ?? ""}`}
                      >
                        <span
                          {...themeSlotProps("diff-viewer", "line-number")}
                          className={sx(styles.lineNo)}
                        >
                          {op.beforeLine ?? ""}
                        </span>
                        <span
                          {...themeSlotProps("diff-viewer", "line-number")}
                          className={sx(styles.lineNo)}
                        >
                          {op.afterLine ?? ""}
                        </span>
                        <span
                          aria-hidden={op.type === "equal"}
                          className={sx(
                            styles.sign,
                            op.type === "add" && styles.signAdd,
                            op.type === "remove" && styles.signRemove,
                          )}
                        >
                          {signFor[op.type]}
                        </span>
                        <span className={sx(styles.code)}>
                          {renderCode(op, granularity, highlighter, language)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ),
          )
        : planCollapse(splitRows, (row) => row.equal, context, expanded).map(
            (segment, segmentIndex) =>
              segment.kind === "collapsed" ? (
                expandRow(segment.start, segment.count, segment.rows[0])
              ) : (
                <div key={`s-${segmentIndex}`}>
                  {segment.rows.map((row) => (
                    <div
                      {...revealProps(row)}
                      data-diff-change={row.left?.type === "remove" || row.right?.type === "add" ? "" : undefined}
                      className={sx(
                        styles.splitRow,
                        row === revealTarget && focusRing.ring,
                        row === revealTarget && focusRing.ringInset,
                      )}
                      key={row.key}
                    >
                      {(["left", "right"] as const).map((side) => {
                        const cell = row[side];
                        // See the unified-mode comment above: a word-paired
                        // cell carries its own inline emphasis, so the cell
                        // wash is skipped for it (same soft token as the run,
                        // it would otherwise hide the run).
                        const wordPaired =
                          granularity === "word" && cell?.wordOps !== undefined;
                        return (
                          <div
                            className={sx(
                              styles.splitCell,
                              cell?.type === "add" && styles.rowEdgeAdd,
                              cell?.type === "remove" && styles.rowEdgeRemove,
                              cell?.type === "add" &&
                                !wordPaired &&
                                styles.rowWashAdd,
                              cell?.type === "remove" &&
                                !wordPaired &&
                                styles.rowWashRemove,
                              !cell && styles.cellEmpty,
                            )}
                            key={side}
                          >
                            <span
                              {...themeSlotProps("diff-viewer", "line-number")}
                              className={sx(styles.lineNo)}
                            >
                              {cell?.line ?? ""}
                            </span>
                            <span
                              aria-hidden={!cell || cell.type === "equal"}
                              className={sx(
                                styles.sign,
                                cell?.type === "add" && styles.signAdd,
                                cell?.type === "remove" && styles.signRemove,
                              )}
                            >
                              {cell ? signFor[cell.type] : " "}
                            </span>
                            <span className={sx(styles.code)}>
                              {cell
                                ? renderCode(
                                    cell,
                                    granularity,
                                    highlighter,
                                    language,
                                  )
                                : " "}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ),
          )}
    </div>
  );
}

/**
 * Inline custom property holding the digit count of the longest line number.
 * The gutter is that many `ch` of the mono face plus the number's inline-end
 * padding and a 2px lead from the edge stripe, and never narrower than the
 * original 2rem column: three digits keep their old width, four and five no
 * longer run into the next column.
 */
const GUTTER_DIGITS = "--diff-viewer-line-digits";
const gutter = `max(${vars["--aui-space-32"]}, calc(var(${GUTTER_DIGITS}, 3) * 1ch + ${vars["--aui-space-8"]} + ${vars["--aui-space-2"]}))`;

const styles = stylex.create({
  root: {
    backgroundColor: vars["--aui-color-surface"],
    borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-panel"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    fontFamily: vars["--aui-font-mono"],
    fontSize: vars["--aui-font-size-caption"],
    inlineSize: "100%",
    lineHeight: vars["--aui-line-height-normal"],
    overflow: "auto",
  },
  row: {
    alignItems: "baseline",
    // Saturated tone lives only on the edge stripe (2px inline-start border);
    // the row itself carries at most the soft wash. (design-direction §1.2)
    borderInlineStartColor: "transparent",
    borderInlineStartStyle: "solid",
    borderInlineStartWidth: 2,
    display: "grid",
    gridTemplateColumns: `${gutter} ${gutter} ${vars["--aui-space-16"]} minmax(0, 1fr)`,
  },
  splitRow: {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
  splitCell: {
    alignItems: "baseline",
    borderInlineStartColor: "transparent",
    borderInlineStartStyle: "solid",
    borderInlineStartWidth: 2,
    display: "grid",
    gridTemplateColumns: `${gutter} ${vars["--aui-space-16"]} minmax(0, 1fr)`,
    minInlineSize: 0,
  },
  cellEmpty: {
    backgroundColor: vars["--aui-color-canvas-subtle"],
  },
  // Split from the wash below so a word-paired changed line (granularity
  // "word") can keep the edge stripe without the row-level wash competing
  // with its own inline emphasis (see the render-time `wordPaired` checks).
  rowEdgeAdd: {
    borderInlineStartColor: vars["--aui-color-diff-added-text"],
  },
  rowEdgeRemove: {
    borderInlineStartColor: vars["--aui-color-diff-removed-text"],
  },
  rowWashAdd: {
    backgroundColor: vars["--aui-color-diff-added"],
  },
  rowWashRemove: {
    backgroundColor: vars["--aui-color-diff-removed"],
  },
  // Word-boundary emphasis (granularity="word"): the same wash tokens as the
  // row wash above, now scoped to just the changed run instead of the whole
  // line — no new saturated fill, per the file header's color contract.
  wordAdd: {
    backgroundColor: vars["--aui-color-diff-added"],
    borderRadius: vars["--aui-radius-mark"],
  },
  wordRemove: {
    backgroundColor: vars["--aui-color-diff-removed"],
    borderRadius: vars["--aui-radius-mark"],
  },
  lineNo: {
    color: vars["--aui-color-text-muted"],
    paddingInlineEnd: vars["--aui-space-8"],
    textAlign: "end",
    userSelect: "none",
  },
  sign: {
    textAlign: "center",
    userSelect: "none",
  },
  signAdd: {
    color: vars["--aui-color-diff-added-text"],
  },
  signRemove: {
    color: vars["--aui-color-diff-removed-text"],
  },
  code: {
    overflowWrap: "anywhere",
    paddingInlineEnd: vars["--aui-space-12"],
    whiteSpace: "pre-wrap",
  },
  expandRow: {
    borderBlockColor: vars["--aui-color-border-subtle"],
    borderBlockStyle: "solid",
    // The root draws the card border. When an expand row is the last thing in
    // the diff its own block-end hairline landed on that border and the pair
    // read as one thick rule; the block-start rule is the one doing the work.
    borderBlockEndWidth: {
      default: vars["--aui-border-width-hairline"],
      ":last-child": 0,
    },
    borderBlockStartWidth: vars["--aui-border-width-hairline"],
    display: "flex",
  },
  expandButton: {
    appearance: "none",
    backgroundColor: {
      default: "transparent",
      ":hover": vars["--aui-color-overlay-hover"],
      ":active": vars["--aui-color-overlay-pressed"],
    },
    borderStyle: "none",
    color: vars["--aui-color-text-muted"],
    cursor: "pointer",
    flexGrow: 1,
    fontFamily: vars["--aui-font-sans"],
    fontSize: vars["--aui-font-size-caption"],
    paddingBlock: vars["--aui-space-4"],
    paddingInline: vars["--aui-space-12"],
    textAlign: "start",
  },
});
