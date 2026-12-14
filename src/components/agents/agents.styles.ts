import * as stylex from "@stylexjs/stylex";
import { vars } from "../aui/tokens/tokens.stylex";

/** Agents tab: the list and detail layout come from the workflow styles; these are the parts only agents have. */
export const agentStyles = stylex.create({
  /*
   * Resizable list. With room for the list, its column is as wide as it was
   * dragged (`--agents-list-width`, from the layout) but never so wide that
   * the detail drops under 512px, and the drag handle has its own 1px column
   * on the list's edge. The handle's sash is that edge's hairline, so the list
   * draws no border of its own.
   */
  tabResizable: {
    gridTemplateColumns: {
      default: "minmax(0, 1fr)",
      "@media (min-width: 56rem)":
        "clamp(240px, var(--agents-list-width), calc(100% - 513px)) 1px minmax(0, 1fr)",
    },
  },
  masterResizable: { borderInlineEndWidth: 0 },
  // Shown with the list, which the tab hides below 56rem for its picker.
  listResizer: { display: { default: "none", "@media (min-width: 56rem)": "block" } },

  source: {
    flex: "0 0 auto",
    fontSize: vars["--aui-font-size-caption"],
    color: vars["--aui-color-text-muted"],
  },
  archived: { color: vars["--aui-color-text-subtle"], textDecorationLine: "line-through" },
  instructions: {
    margin: 0,
    padding: vars["--aui-space-12"],
    borderRadius: vars["--aui-radius-control"],
    backgroundColor: vars["--aui-color-canvas-subtle"],
    fontFamily: vars["--aui-font-mono"],
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-normal"],
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    maxHeight: "18rem",
    overflowY: "auto",
  },
  support: {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: vars["--aui-font-size-caption"],
  },
  supportCell: {
    paddingBlock: vars["--aui-space-4"],
    paddingInlineEnd: vars["--aui-space-12"],
    textAlign: "start",
    verticalAlign: "top",
    borderBottomWidth: vars["--aui-border-width-hairline"],
    borderBottomStyle: "solid",
    borderBottomColor: vars["--aui-color-border-subtle"],
  },
  supportHead: { color: vars["--aui-color-text-muted"], fontWeight: vars["--aui-font-weight-medium"] },
  muted: { color: vars["--aui-color-text-muted"] },
  assign: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-8"],
    padding: vars["--aui-space-12"],
    borderRadius: vars["--aui-radius-control"],
    borderWidth: vars["--aui-border-width-hairline"],
    borderStyle: "solid",
    borderColor: vars["--aui-color-border-subtle"],
  },
  assignRow: { display: "flex", alignItems: "center", gap: vars["--aui-space-8"], flexWrap: "wrap" },
  runs: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], margin: 0, padding: 0, listStyle: "none" },
  run: {
    display: "flex",
    gap: vars["--aui-space-8"],
    alignItems: "baseline",
    fontSize: vars["--aui-font-size-caption"],
    minWidth: 0,
  },
  runTitle: { flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  runLink: { display: "block", textAlign: "start", padding: 0, color: vars["--aui-color-text"], cursor: "pointer" },
  roles: { display: "flex", flexWrap: "wrap", gap: vars["--aui-space-12"] },
  canCall: { display: "flex", flexDirection: "column", gap: vars["--aui-space-8"] },
  noteText: { flex: "1 1 auto", minWidth: 0, overflowWrap: "anywhere" },
  problems: { marginTop: vars["--aui-space-12"], paddingInline: vars["--aui-space-8"] },
  problem: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    fontSize: vars["--aui-font-size-body"],
    color: vars["--aui-color-text-muted"],
    overflowWrap: "anywhere",
  },
  runState: { flex: "0 0 auto", color: vars["--aui-color-text-muted"] },

  /* Profile header ------------------------------------------------------- */
  wrap: { flexWrap: "wrap", maxWidth: "100%" },
  terms: {
    display: "grid",
    gridTemplateColumns: "minmax(0, max-content) minmax(0, 1fr)",
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-body"],
    columnGap: vars["--aui-space-16"],
    rowGap: vars["--aui-space-8"],
    paddingBlock: vars["--aui-space-16"],
    margin: 0,
    borderBlockWidth: vars["--aui-border-width-hairline"],
    borderBlockStyle: "solid",
    borderBlockColor: vars["--aui-color-border-subtle"],
  },
  term: { margin: 0, overflowWrap: "anywhere", color: vars["--aui-color-text"] },
  criteria: { cursor: "pointer" },
  profile: { flex: "1 1 16rem", display: "flex", alignItems: "flex-start", gap: vars["--aui-space-16"], minWidth: 0 },
  profileText: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], flex: "1 1 auto", minWidth: 0 },
  profileName: { margin: 0, fontSize: vars["--aui-font-size-title"], fontWeight: vars["--aui-font-weight-semibold"], overflowWrap: "anywhere" },
  chipRow: { display: "flex", flexWrap: "wrap", gap: vars["--aui-space-4"], marginTop: vars["--aui-space-4"] },

  /* List rows with avatars ----------------------------------------------- */
  rowLead: { display: "flex", alignItems: "center", gap: vars["--aui-space-8"], minWidth: 0 },
  rowText: { display: "flex", flexDirection: "column", minWidth: 0, gap: 0 },

  /* Sectioned editor ----------------------------------------------------- */
  section: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-12"],
    paddingTop: vars["--aui-space-16"],
    borderTopWidth: vars["--aui-border-width-hairline"],
    borderTopStyle: "solid",
    borderTopColor: vars["--aui-color-border-subtle"],
  },
  sectionFirst: { borderTopWidth: 0, paddingTop: 0 },

  /* Colour chooser ------------------------------------------------------- */
  swatches: { display: "flex", flexWrap: "wrap", gap: vars["--aui-space-8"] },
  swatch: {
    width: 24,
    height: 24,
    padding: 0,
    borderRadius: vars["--aui-radius-full"],
    borderWidth: vars["--aui-ring-width-md"],
    borderStyle: "solid",
    borderColor: { default: "transparent", ":hover": vars["--aui-color-border-strong"] },
    backgroundColor: "var(--agent-swatch-color)",
    cursor: "pointer",
  },
  swatchSelected: { borderColor: vars["--aui-color-border-focus"] },

  /* Tag field (allow/deny tools, skills) --------------------------------- */
  tags: { display: "flex", flexWrap: "wrap", gap: vars["--aui-space-4"], alignItems: "center" },
  tag: {
    display: "inline-flex",
    alignItems: "center",
    gap: 3,
    paddingInlineStart: vars["--aui-space-8"],
    paddingInlineEnd: vars["--aui-space-4"],
    height: 24,
    borderRadius: vars["--aui-radius-full"],
    backgroundColor: vars["--aui-color-canvas-subtle"],
    fontSize: vars["--aui-font-size-caption"],
  },
  tagRemove: { width: 16, height: 16, minHeight: 0, padding: 0, color: vars["--aui-color-text-muted"] },
  tagInput: { flex: "1 1 8rem", minWidth: "6rem" },

  /* Delete dialog reference list ----------------------------------------- */
  refList: { display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], margin: 0, padding: 0, listStyle: "none" },
  refItem: { display: "flex", flexDirection: "column", gap: 2, fontSize: vars["--aui-font-size-caption"] },
  refKind: { color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"], textTransform: "uppercase", letterSpacing: "0.02em" },

  /* New agent dialog / editor ------------------------------------------- */
  blankRow: { display: "flex", alignItems: "center", gap: vars["--aui-space-8"] },
  advanced: { marginTop: vars["--aui-space-12"] },

  /* Detail layout -------------------------------------------------------- */
  detail: { gap: vars["--aui-space-16"] },
  pane: { display: "flex", flexDirection: "column", gap: vars["--aui-space-16"] },
  // The shared footer is a full-bleed bar; inside the editor it sits in the
  // form column, so Save lines up with the fields instead of 24px in from them.
  editorFooter: { paddingInline: 0, backgroundColor: "transparent" },
  tabPane: { paddingTop: vars["--aui-space-16"] },

  /* Activity ------------------------------------------------------------- */
  activity: { display: "flex", flexDirection: "column", gap: vars["--aui-space-12"] },
  summary: { display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: vars["--aui-space-12"], rowGap: vars["--aui-space-4"] },
  attention: { fontSize: vars["--aui-font-size-body"], fontWeight: vars["--aui-font-weight-medium"], fontVariantNumeric: "tabular-nums" },
  /* Work: one bordered list, a row per assignment, the filter at the header's end. */
  workHeader: { flexWrap: "wrap", display: "flex", alignItems: "center", gap: vars["--aui-space-8"], marginBottom: vars["--aui-space-8"] },
  workCount: { color: vars["--aui-color-text-muted"], fontWeight: vars["--aui-font-weight-regular"], fontVariantNumeric: "tabular-nums" },
  workFilter: { marginInlineStart: "auto", flex: "0 0 auto", width: 140 },
  workList: {
    display: "flex",
    flexDirection: "column",
    margin: 0,
    padding: 0,
    listStyle: "none",
    borderRadius: vars["--aui-radius-control"],
    borderWidth: vars["--aui-border-width-hairline"],
    borderStyle: "solid",
    borderColor: vars["--aui-color-border-subtle"],
    overflow: "hidden",
  },
  retry: { paddingInline: vars["--aui-space-12"], paddingBottom: vars["--aui-space-8"] },
  description: { fontSize: vars["--aui-font-size-body"], lineHeight: vars["--aui-line-height-normal"] },
  brief: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
    whiteSpace: "normal",
    overflowWrap: "anywhere",
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
  },
  workItem: {
    borderTopWidth: { default: vars["--aui-border-width-hairline"], ":first-child": 0 },
    borderTopStyle: "solid",
    borderTopColor: vars["--aui-color-border-subtle"],
  },
  workRow: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: vars["--aui-space-4"],
    width: "100%",
    minWidth: 0,
    paddingBlock: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
    textAlign: "start",
    color: vars["--aui-color-text"],
    backgroundColor: { default: "transparent", ":hover": vars["--aui-color-overlay-hover"] },
  },
  workLine: { display: "flex", alignItems: "center", gap: vars["--aui-space-8"], minWidth: 0 },
  excerpt: {
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    whiteSpace: "normal",
    overflowWrap: "anywhere",
    fontSize: vars["--aui-font-size-body"],
  },
  workTitle: {
    flex: "1 1 auto",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: vars["--aui-font-size-body"],
  },
  workMeta: {
    flex: "1 1 auto",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: vars["--aui-font-size-row"],
    color: vars["--aui-color-text-muted"],
  },
  workWhen: { flex: "0 0 auto", fontSize: vars["--aui-font-size-row"], color: vars["--aui-color-text-muted"] },
});
