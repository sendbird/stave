import * as stylex from "@stylexjs/stylex";

import { vars } from "../tokens/tokens.stylex";

/**
 * Shared chrome for small controls that sit on top of a surface (close,
 * dismiss, clear). The host component supplies its square metric and focus
 * ring; this recipe owns the quiet color/state language.
 */
export const surfaceChrome = stylex.create({
  quietIconButton: {
    alignItems: "center",
    appearance: "none",
    backgroundColor: {
      default: "transparent",
      ":active": vars["--aui-color-overlay-pressed"],
      "@media (hover: hover)": {
        default: "transparent",
        ":active": vars["--aui-color-overlay-pressed"],
        ":hover": vars["--aui-color-overlay-hover"],
      },
    },
    borderColor: "transparent",
    borderRadius: vars["--aui-radius-control"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    boxSizing: "border-box",
    color: {
      default: vars["--aui-color-text-muted"],
      ":active": vars["--aui-color-text"],
      "@media (hover: hover)": {
        default: vars["--aui-color-text-muted"],
        ":active": vars["--aui-color-text"],
        ":hover": vars["--aui-color-text"],
      },
    },
    cursor: "pointer",
    display: "inline-flex",
    flexShrink: 0,
    justifyContent: "center",
    padding: 0,
    transitionDuration: {
      default: vars["--aui-motion-duration-quick"],
      "@media (prefers-reduced-motion: reduce)":
        vars["--aui-motion-duration-micro"],
    },
    transitionProperty: "background-color, border-color, color",
    transitionTimingFunction: vars["--aui-motion-ease-color"],
  },
});
