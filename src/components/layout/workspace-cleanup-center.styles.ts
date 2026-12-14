import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";

export const cleanupStyles = stylex.create({
  removeFolder: {
    backgroundColor: {
      default: "var(--destructive)",
      ":hover": "color-mix(in oklab, var(--destructive-foreground) 8%, var(--destructive))",
      ":active": "color-mix(in oklab, var(--destructive-foreground) 14%, var(--destructive))",
    },
    color: "var(--destructive-foreground)",
  },
  dialog: { width: "min(68rem, 94vw)", maxWidth: "94vw", maxHeight: "90vh", display: "flex", flexDirection: "column", gap: vars["--aui-space-12"] },
  toolbar: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars["--aui-space-8"], flexWrap: "wrap" },
  actions: { display: "flex", alignItems: "center", gap: vars["--aui-space-8"], flexWrap: "wrap" },
  archiveRecovery: { display: "grid", gap: vars["--aui-space-8"] },
  // Dialog footer alignment (trailing edge); the wider gap separates the reversible and destructive groups.
  // The row keeps its height while every action is hidden so the list does not jump on first selection.
  footer: { display: "flex", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: vars["--aui-space-16"], minBlockSize: vars["--aui-control-height-sm"] },
  list: { height: "42vh", minHeight: "12rem", overflowY: "auto", borderBlockWidth: 1, borderBlockStyle: "solid", borderBlockColor: vars["--aui-color-border"] },
  heading: { paddingBlock: vars["--aui-space-8"], paddingInline: vars["--aui-space-8"], backgroundColor: vars["--aui-color-surface"], color: vars["--aui-color-text"], fontWeight: 600 },
  /** A section heading's explanation line, in regular weight under the bold heading. */
  headingNote: { margin: 0, fontWeight: vars["--aui-font-weight-regular"] },
  row: { display: "flex", alignItems: "center", gap: vars["--aui-space-12"], padding: vars["--aui-space-8"], borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: vars["--aui-color-border"], minWidth: 0 },
  checkbox: { width: vars["--aui-control-height-xs"], height: vars["--aui-control-height-xs"], flexShrink: 0 },
  selected: { backgroundColor: vars["--aui-color-selection-fill"] },
  // The row the center was opened for. Drawn inside the row so the scrolling list cannot clip it.
  focused: { boxShadow: `inset 0 0 0 ${vars["--aui-focus-ring-width"]} ${vars["--aui-color-border-focus"]}` },
  identity: { flex: 1, display: "grid", paddingBlock: vars["--aui-space-4"], paddingInline: vars["--aui-space-8"], textAlign: "start", gap: vars["--aui-space-4"], minWidth: 0 },
  // What the host-layout quiet identity button computes to, for a blocked row that is not a control.
  identityStatic: { fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-regular"], lineHeight: "normal", color: vars["--aui-color-text-muted"] },
  srOnly: { position: "absolute", inlineSize: 1, blockSize: 1, padding: 0, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", borderWidth: 0 },
  truncate: { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  muted: { whiteSpace: "normal", overflowWrap: "anywhere", color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"] },
  status: { overflowWrap: "anywhere", fontSize: vars["--aui-font-size-caption"] },
  progressText: { margin: 0 },
  size: { whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", fontSize: vars["--aui-font-size-caption"] },
  history: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: vars["--aui-space-8"], borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: vars["--aui-color-border"] },
  recent: { maxHeight: "14vh", overflowY: "auto" },
  /** The confirmation's targets: one tinted block that scrolls past a few rows, each row's name over its branch and path. */
  confirmList: {
    listStyle: "none", margin: 0, display: "grid", gap: vars["--aui-space-8"], maxHeight: "12rem", overflowY: "auto",
    paddingBlock: vars["--aui-space-8"], paddingInline: vars["--aui-space-12"],
    borderRadius: vars["--aui-radius-control"], backgroundColor: vars["--aui-color-surface-tint"],
  },
  confirmItem: { display: "grid", gap: vars["--aui-space-2"], minWidth: 0 },
  archiveDetail: { display: "flex", alignItems: "flex-start", gap: vars["--aui-space-8"], fontSize: vars["--aui-font-size-body"], lineHeight: vars["--aui-line-height-body"], overflowWrap: "anywhere" },
  archiveIcon: { flexShrink: 0, width: vars["--aui-control-icon-size-sm"], height: vars["--aui-line-height-body"], color: vars["--aui-color-text-muted"] },
  confirmName: { fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-medium"], overflowWrap: "anywhere" },
  shelf: { display: "grid", gap: vars["--aui-space-4"], paddingInline: vars["--aui-space-8"], paddingBlock: vars["--aui-space-4"] },
  rule: { display: "flex", alignItems: "center", gap: vars["--aui-space-12"], flexWrap: "wrap" },
  number: { width: "6rem" },
});
