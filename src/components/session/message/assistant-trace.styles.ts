import * as stylex from "@stylexjs/stylex";

import { vars } from "@/components/aui/tokens/tokens.stylex";

// A row that mounts once as a new trace entry appears.
const traceRowIn = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(6px)" },
  to: { opacity: 1, transform: "translateY(0)" },
});

export const assistantTraceStyles = stylex.create({
  traceControls: {
    display: "grid",
    alignItems: "center",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    columnGap: vars["--aui-space-8"],
    minWidth: 0,
  },
  trace: {
    display: "grid",
    minWidth: 0,
    gap: vars["--aui-space-4"],
  },
  history: { "--stave-trace-row-entrance": "0s" },
  // Icon that tracks the surrounding font size (glyphs inside a text run).
  glyphEm: {
    height: "1.15em",
    width: "1.15em",
  },
  diffSummary: {
    alignItems: "center",
    display: "inline-flex",
    fontSize: `max(0.8em, ${vars["--aui-font-size-body"]})`,
    gap: 6,
    lineHeight: 1,
    marginLeft: vars["--aui-space-4"],
  },
  diffFiles: {
    color: vars["--aui-color-text-muted"],
  },
  diffAdded: {
    color: vars["--aui-color-diff-added-text"],
    fontVariantNumeric: "tabular-nums",
    fontWeight: vars["--aui-font-weight-medium"],
  },
  diffRemoved: {
    color: vars["--aui-color-diff-removed-text"],
    fontVariantNumeric: "tabular-nums",
    fontWeight: vars["--aui-font-weight-medium"],
  },
  // Assistant-text bullet row.
  rowMotion: {
    animationName: {
      default: traceRowIn,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    // History rows mount in their final positions so exact reveal can measure them.
    animationDuration: "var(--stave-trace-row-entrance, 260ms)",
    animationTimingFunction: "var(--ease-agent-spring)",
    transformOrigin: "top",
  },
  assistantTextRow: {
    color: vars["--aui-color-text-muted"],
    display: "flex",
    fontSize: "inherit",
    gap: "0.7em",
  },
  /**
   * Host geometry composed onto AUI `StepRail.Step`. Type and ink only: the
   * gutter grid, the connector and the trailing pad belong to the rail, and
   * re-declaring `display` here would replace its grid and drop the gutter
   * track the row is indented against.
   */
  railStep: {
    fontSize: "inherit",
  },

  /**
   * Interim prose on the rail. It carries no object glyph — nothing produced
   * it but the model writing a sentence — and inventing a mark just to fill
   * the column would name a kind this row does not have.
   *
   * What it may not do is start *in* that column. Every other row on this
   * rail (`ToolRun`, `Thinking`, a notice) is `agentSurface.row` plus an
   * `InlineDisclosureIcon`, so its text begins one glyph column in; prose
   * flush to the rail's own edge was the single ragged left edge in the
   * transcript, and it read as though the sentence had escaped the run it
   * belongs to. So the column is reserved and left empty.
   *
   * The inset is that column's own construction rather than a measured
   * constant: `agentSurface.row`'s inline padding, the glyph slot's
   * `controlIconSizeMd` box, and `inlineDisclosure.trigger`'s gap. The
   * trailing pad closes the row on the same edge the triggers do.
   */
  assistantTextBody: {
    flex: 1,
    minWidth: 0,
    paddingBottom: vars["--aui-space-8"],
    paddingInlineEnd: vars["--aui-space-8"],
    paddingInlineStart: `calc(${vars["--aui-space-8"]} + ${vars["--aui-control-icon-size-md"]} + ${vars["--aui-space-8"]})`,
  },
  /**
   * A finished turn's progress notes above its reply. Muted ink rather than
   * opacity, so links and code inside a note keep their own contrast.
   */
  interimNotes: {
    color: vars["--aui-color-text-muted"],
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-12"],
    minWidth: 0,
  },
  // Empty-state and stacking spacers.
  noResponse: {
    color: vars["--aui-color-text-muted"],
    fontSize: "inherit",
    fontStyle: "italic",
  },
  block: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-12"],
  },
  blockTight: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  spacedTop: {
    marginTop: vars["--aui-space-12"],
  },
  spacedBottom: {
    marginBottom: vars["--aui-space-12"],
  },
});
