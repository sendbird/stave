import * as stylex from "@stylexjs/stylex";

import { vars } from "../aui/tokens/tokens.stylex";

export const bridgeStyles = stylex.create({
  root: {
    backgroundColor: vars["--aui-color-canvas"],
    display: "flex",
    flexDirection: "column",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
    position: "relative",
  },
  headerIconAction: {
    height: 28,
    padding: 0,
    width: 28,
  },
  closeIcon: {
    height: 16,
    width: 16,
  },
});
