import * as stylex from "@stylexjs/stylex";

import { vars } from "@/components/aui/tokens/tokens.stylex";

export const answeredClarificationStyles = stylex.create({
  /** The folded line sits in the reply's flow with the pinned rows around it. */
  root: {
    marginBlock: vars["--aui-space-4"],
  },
  /** The resting glyph says the question is settled; the chevron replaces it on hover. */
  glyph: {
    color: vars["--aui-color-success"],
  },
  label: {
    flexShrink: 0,
    fontSize: vars["--aui-font-size-body"],
    fontWeight: vars["--aui-font-weight-medium"],
    lineHeight: vars["--aui-line-height-tight"],
  },
  /** The answer is the part worth reading, so it takes the room and truncates last. */
  summary: {
    color: vars["--aui-color-text"],
    flex: "1 1 auto",
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-tight"],
    minInlineSize: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  status: {
    flexShrink: 0,
    fontSize: vars["--aui-font-size-caption"],
    fontWeight: vars["--aui-font-weight-medium"],
    lineHeight: vars["--aui-line-height-tight"],
    marginInlineStart: "auto",
    whiteSpace: "nowrap",
  },
  record: {
    marginBlockStart: vars["--aui-space-4"],
    minInlineSize: 0,
  },
});
