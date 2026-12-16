import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { transcriptMeasure } from "@/components/ai-elements/transcript-measure.stylex";

export const tarsStyles = stylex.create({
  /** Korean wraps between words through the AUI line-break policy (`textWrap.keepAll`, applied with this root). */
  root: { display: "flex", flexDirection: "column", height: "100%", minHeight: 0, minWidth: 0, color: vars["--aui-color-text"], backgroundColor: vars["--aui-color-canvas"], fontSize: vars["--aui-font-size-body"], lineHeight: vars["--aui-line-height-prose"] },
  workspace: { display: "flex", minHeight: 0, minWidth: 0, flex: 1, overflow: "hidden" },
  chat: { display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, flex: 1 },
  composer: { flexShrink: 0, width: "100%", marginInline: "auto", maxWidth: { default: `calc(${transcriptMeasure["--stave-transcript-column"]} + 2 * ${vars["--aui-space-12"]})`, "@media (min-width: 640px)": `calc(${transcriptMeasure["--stave-transcript-column"]} + 2 * ${vars["--aui-space-20"]})` }, paddingInline: { default: vars["--aui-space-12"], "@media (min-width: 640px)": vars["--aui-space-20"] }, paddingBlock: vars["--aui-space-12"] },
  section: { display: "flex", flexDirection: "column", gap: vars["--aui-space-12"], minWidth: 0 },
  /** The working-changes toggle's glyph, the size of the composer's other control icons. */
  toggleIcon: { width: vars["--aui-control-icon-size-sm"], height: vars["--aui-control-icon-size-sm"], flexShrink: 0 },
  /** An icon-only control's tooltip: its name first, then one line on what it does. */
  tooltipBody: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], minWidth: 0 },
  tooltipHint: { fontWeight: vars["--aui-font-weight-regular"] },
  text: { margin: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-row"], overflowWrap: "anywhere" },
  field: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], minWidth: 0, fontSize: vars["--aui-font-size-body"] },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars["--aui-space-8"] },
  error: { color: vars["--aui-color-danger-text"], overflowWrap: "anywhere" },
  // Anchor transient failures above the composer without resizing the transcript or covering the input.
  noticeAnchor: { position: "relative", flexShrink: 0, height: 0, zIndex: vars["--aui-z-index-sticky"] },
  notices: {
    position: "absolute", insetBlockEnd: 0, insetInline: vars["--aui-space-12"], marginInline: "auto",
    maxInlineSize: "32rem", maxBlockSize: "40dvh", overflowY: "auto", overscrollBehavior: "contain",
    display: "grid", gap: vars["--aui-space-8"], padding: vars["--aui-space-4"], overflowWrap: "anywhere",
  },
  notice: { backgroundColor: vars["--aui-color-surface-raised"], boxShadow: vars["--aui-elevation-raised"] },
  full: { width: "100%" },
  receipts: { margin: 0, paddingInlineStart: vars["--aui-space-20"], display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], overflowWrap: "anywhere" },
});
