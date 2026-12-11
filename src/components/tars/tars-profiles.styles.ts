import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";

/** The profile switcher in the Tars header, the profile dialog and the manage list. */
export const tarsProfileStyles = stylex.create({
  /** The header title as a button: the name truncates, the chevron and the count never do. */
  // As tall as the title's own line, so the header's actions stay centred on it.
  trigger: { display: "flex", maxWidth: "100%", minWidth: 0, blockSize: vars["--aui-line-height-heading"], minBlockSize: 0, gap: vars["--aui-space-4"], fontSize: "inherit", fontWeight: "inherit", lineHeight: "inherit", color: "inherit" },
  triggerName: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  triggerEnd: { display: "inline-flex", alignItems: "center", gap: vars["--aui-space-4"], flexShrink: 0 },
  /** One profile in the menu: its name, then what runs and what needs the user. */
  item: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: vars["--aui-space-12"], minWidth: 0, width: "100%" },
  itemName: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  itemStatus: { flexShrink: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-row"], fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" },

  /** The dialog's form: a scrolling body between the fixed header and footer. */
  dialog: { display: "flex", flexDirection: "column", width: "min(36rem, calc(100vw - 2rem))", maxHeight: "min(46rem, calc(100vh - 2rem))" },
  form: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0, minWidth: 0 },
  body: { display: "flex", flexDirection: "column", gap: vars["--aui-space-16"], flex: 1, minHeight: 0, minWidth: 0, overflowY: "auto", paddingBlock: vars["--aui-space-16"],
    // Room for a focus ring at the scrolling edge, without moving the fields off the title's edge.
    paddingInline: vars["--aui-space-4"], marginInline: `calc(${vars["--aui-space-4"]} * -1)` },
  hint: { margin: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-row"], lineHeight: vars["--aui-line-height-control"], overflowWrap: "anywhere" },
  error: { margin: 0, color: vars["--aui-color-danger-text"], fontSize: vars["--aui-font-size-row"], lineHeight: vars["--aui-line-height-control"], overflowWrap: "anywhere" },
  fieldset: { display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], minWidth: 0, margin: 0, padding: 0, borderWidth: 0 },
  legend: { padding: 0, fontSize: vars["--aui-font-size-body"] },
  repositories: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], minWidth: 0, margin: 0, padding: 0, listStyle: "none", maxHeight: "11rem", overflowY: "auto" },
  pair: { display: "grid", gridTemplateColumns: { default: "minmax(0, 1fr) minmax(0, 1fr)", "@container (max-width: 28rem)": "minmax(0, 1fr)" }, gap: vars["--aui-space-16"], minWidth: 0 },
  pairHost: { containerType: "inline-size", minWidth: 0 },

  /** The manage list: one row per profile, its actions on the end. */
  list: { display: "flex", flexDirection: "column", minWidth: 0, margin: 0, padding: 0, listStyle: "none" },
  row: {
    display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: vars["--aui-space-12"], rowGap: vars["--aui-space-8"], minWidth: 0,
    paddingBlock: vars["--aui-space-12"], borderBottomWidth: { default: vars["--aui-border-width-hairline"], ":last-child": 0 }, borderBottomStyle: "solid", borderBottomColor: vars["--aui-color-border-subtle"],
  },
  // The copy takes the row, so every profile's actions sit on their own line at the same place.
  rowCopy: { display: "flex", flexDirection: "column", gap: vars["--aui-space-2"], flex: "1 1 100%", minWidth: 0 },
  rowHead: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars["--aui-space-8"], minWidth: 0 },
  rowName: { minWidth: 0, margin: 0, fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-medium"], overflowWrap: "anywhere" },
  rowActions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars["--aui-space-4"], marginInlineStart: "auto" },
  heading: { margin: 0, paddingBlockStart: vars["--aui-space-8"], color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-row"], fontWeight: vars["--aui-font-weight-medium"] },
  /** Why an archive was refused, or that one happened and can be undone. */
  notice: {
    display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], minWidth: 0, padding: vars["--aui-space-12"], borderRadius: vars["--aui-radius-control"],
    backgroundColor: vars["--aui-color-surface-tint"],
  },
  noticeRow: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: vars["--aui-space-8"], minWidth: 0 },
  noticeTitle: { margin: 0, fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-medium"], overflowWrap: "anywhere" },
  noticeList: { display: "flex", flexDirection: "column", gap: vars["--aui-space-2"], margin: 0, paddingInlineStart: vars["--aui-space-16"], fontSize: vars["--aui-font-size-row"], overflowWrap: "anywhere" },
  /** "Suggested for you" in the New profile dialog: each suggestion with the count it rests on. */
  suggestions: {
    display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], minWidth: 0, padding: vars["--aui-space-12"], borderRadius: vars["--aui-radius-control"],
    backgroundColor: vars["--aui-color-surface-tint"],
  },
  suggestion: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: vars["--aui-space-12"], rowGap: vars["--aui-space-4"], minWidth: 0, paddingBlock: vars["--aui-space-4"] },
  suggestionCopy: { display: "flex", flexDirection: "column", gap: vars["--aui-space-2"], flex: "1 1 14rem", minWidth: 0 },
  /** The settings sheet's line that says which settings are the profile's own. */
  settingsNote: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: vars["--aui-space-8"], minWidth: 0, paddingInline: vars["--aui-space-16"], paddingBlockEnd: vars["--aui-space-8"] },
});
