import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";

/** Item names own a full line; metadata wraps within the same item at every column width. */
export const tarsBatchStyles = stylex.create({
  dialog: { maxBlockSize: `calc(100dvh - ${vars["--aui-space-32"]})`, maxInlineSize: "36rem", gridTemplateRows: "auto minmax(0, 1fr)", gridTemplateColumns: "minmax(0, 1fr)", gap: vars["--aui-space-16"] },
  body: { overflowY: "auto", minWidth: 0, overscrollBehavior: "contain", padding: vars["--aui-space-4"] },
  status: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: vars["--aui-space-8"], color: vars["--aui-color-text-muted"], overflowWrap: "anywhere" },
  list: { display: "flex", flexDirection: "column", gap: vars["--aui-space-12"], minWidth: 0, margin: 0, padding: 0, listStyle: "none" },
});
