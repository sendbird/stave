import * as stylex from "@stylexjs/stylex";

import { vars } from "../aui/tokens/tokens.stylex";

/**
 * The Scratch panel: a summary line, the file list, and a preview of the
 * selected file under it. The list and the preview each scroll on their own,
 * so a long log never pushes the list out of view.
 */
export const scratchPanelStyles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    minHeight: 0,
  },
  /** The file-type filter and the count beside it, on the panel's 12px inset like the rail header. */
  toolbar: {
    alignItems: "center",
    display: "flex",
    flexShrink: 0,
    gap: vars["--aui-space-8"],
    paddingBlock: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
  },
  /** Sized by its label, so the count keeps the rest of the row. */
  filterTrigger: {
    flexShrink: 0,
    inlineSize: "auto",
  },
  summaryText: {
    color: vars["--aui-color-text-muted"],
    flex: 1,
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  /** The notice over the last listing after a refresh failed, on the panel's inset. */
  notice: {
    flexShrink: 0,
    paddingBlockStart: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
  },
  /** A filter with no files: the note takes the list's and the preview's place. */
  noMatches: {
    flex: 1,
    minHeight: 0,
    paddingInline: vars["--aui-space-12"],
  },
  /**
   * The list's scroll box: it holds the gutter so the `<ul>` stays a bare list.
   * Row fills start on the panel's 12px inset, like the other rail panels.
   */
  listScroller: {
    borderBottomColor: vars["--aui-color-border"],
    borderBottomStyle: "solid",
    borderBottomWidth: vars["--aui-border-width-hairline"],
    flexShrink: 0,
    maxHeight: "40%",
    overflowY: "auto",
    paddingBlock: vars["--aui-space-4"],
    paddingInline: vars["--aui-space-12"],
  },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-2"],
  },
  /** Geometry only: the AUI Button host owns hover, press, focus and their transition. */
  row: {
    alignItems: "center",
    borderRadius: vars["--aui-radius-control"],
    color: vars["--aui-color-text"],
    display: "flex",
    gap: vars["--aui-space-8"],
    inlineSize: "100%",
    minHeight: vars["--aui-control-height-sm"],
    minWidth: 0,
    paddingBlock: vars["--aui-space-4"],
    paddingInline: vars["--aui-space-8"],
    textAlign: "start",
  },
  rowSelected: {
    backgroundColor: vars["--aui-color-selection-fill"],
  },
  /** The context-menu trigger around a row: layout only, the row keeps its own geometry. */
  rowShell: {
    display: "flex",
    minWidth: 0,
  },
  /** A file inside a sub-agent group, indented under the group's label. */
  rowNested: {
    paddingInlineStart: vars["--aui-space-24"],
  },
  contextMenu: {
    minInlineSize: "12rem",
  },
  group: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-2"],
  },
  groupHeader: {
    alignItems: "center",
    color: vars["--aui-color-text-muted"],
    display: "flex",
    fontSize: vars["--aui-font-size-caption"],
    gap: vars["--aui-space-8"],
    lineHeight: vars["--aui-line-height-caption"],
    minWidth: 0,
    paddingBlock: vars["--aui-space-4"],
    paddingInline: vars["--aui-space-8"],
  },
  groupName: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  rowIcon: {
    blockSize: vars["--aui-control-icon-size-sm"],
    color: vars["--aui-color-text-muted"],
    flexShrink: 0,
    inlineSize: vars["--aui-control-icon-size-sm"],
  },
  rowName: {
    flex: 1,
    fontFamily: vars["--aui-font-mono"],
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  rowMeta: {
    color: vars["--aui-color-text-muted"],
    flexShrink: 0,
    fontSize: vars["--aui-font-size-caption"],
    fontVariantNumeric: "tabular-nums",
    lineHeight: vars["--aui-line-height-caption"],
    whiteSpace: "nowrap",
  },
  runLogs: {
    maxHeight: "34%",
    overflow: "auto",
    fontSize: vars["--aui-font-size-body"],
    paddingInline: vars["--aui-space-12"],
    paddingBlock: vars["--aui-space-4"],
  },
  preview: {
    backgroundColor: vars["--aui-color-surface"],
    display: "flex",
    flex: 1,
    flexDirection: "column",
    minHeight: 0,
  },
  previewHeader: {
    alignItems: "center",
    display: "flex",
    flexShrink: 0,
    gap: vars["--aui-space-8"],
    paddingBlock: vars["--aui-space-4"],
    paddingInlineEnd: vars["--aui-space-8"],
    paddingInlineStart: vars["--aui-space-12"],
  },
  previewTitle: {
    color: vars["--aui-color-text"],
    flex: 1,
    fontFamily: vars["--aui-font-mono"],
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  /** "Showing the last 256 KB": stays above the scrolling text. */
  previewNote: {
    color: vars["--aui-color-text-muted"],
    flexShrink: 0,
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    margin: 0,
    paddingBlockEnd: vars["--aui-space-4"],
    paddingInline: vars["--aui-space-12"],
  },
  /** The retention note under the preview. */
  footer: {
    borderTopColor: vars["--aui-color-border"],
    borderTopStyle: "solid",
    borderTopWidth: vars["--aui-border-width-hairline"],
    color: vars["--aui-color-text-muted"],
    flexShrink: 0,
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    margin: 0,
    paddingBlock: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
  },
  previewBody: {
    flex: 1,
    minHeight: 0,
    overflow: "auto",
    paddingBlockEnd: vars["--aui-space-12"],
    paddingInline: vars["--aui-space-12"],
  },
  /** "Back to the beginning" and "Read the next section" under a long text preview. */
  previewPager: {
    borderTopColor: vars["--aui-color-border"],
    borderTopStyle: "solid",
    borderTopWidth: vars["--aui-border-width-hairline"],
    display: "flex",
    flexShrink: 0,
    flexWrap: "wrap",
    gap: vars["--aui-space-8"],
    justifyContent: "flex-end",
    paddingBlock: vars["--aui-space-8"],
    paddingInline: vars["--aui-space-12"],
  },
  previewImage: {
    blockSize: "auto",
    borderColor: vars["--aui-color-media-edge"],
    borderRadius: vars["--aui-radius-mark"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    display: "block",
    maxInlineSize: "100%",
  },
  previewText: {
    color: vars["--aui-color-text"],
    fontFamily: vars["--aui-font-mono"],
    fontSize: vars["--aui-font-size-caption"],
    lineHeight: vars["--aui-line-height-caption"],
    margin: 0,
    overflowWrap: "anywhere",
    whiteSpace: "pre-wrap",
  },
  previewNotice: {
    alignItems: "flex-start",
    color: vars["--aui-color-text-muted"],
    display: "flex",
    flexDirection: "column",
    fontSize: vars["--aui-font-size-caption"],
    gap: vars["--aui-space-8"],
    lineHeight: vars["--aui-line-height-caption"],
    paddingBlock: vars["--aui-space-8"],
  },
  empty: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingBlock: vars["--aui-space-24"],
    paddingInline: vars["--aui-space-12"],
  },
  emptyPath: {
    fontFamily: vars["--aui-font-mono"],
  },
});
