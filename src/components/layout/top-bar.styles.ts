import * as stylex from "@stylexjs/stylex";

import { controlHeights, controlSquares } from "../aui/recipes/control-metrics";
import { vars } from "../aui/tokens/tokens.stylex";

/**
 * The single geometry + type contract for every control that sits directly in
 * the 48px top bar: the workspace-path chip, its "open in…" trigger, the branch
 * switcher, "Commit graph", and the PR trigger. Before this recipe each of them
 * hand-rolled `height: 28`, `gap: 6`, `paddingInline: "0.625rem"` and picked its
 * own font weight, so the row read as five slightly different controls.
 *
 * One rung of the AUI control ramp (`sm`, 32px) for the whole row on a fine
 * pointer; coarse pointers use the shared 44px touch target. Both sizes stay
 * centred in the 48px bar. The label stays on
 * `fontSizeCaption` + `fontWeightMedium` for every control including the
 * primary "Create PR" one: the bar is a dense chrome row read as a unit, and a
 * single 14px label among 12px siblings is exactly the mismatch being fixed.
 * Keep the same visible frame across neutral and tinted controls.
 */
const controlStyles = stylex.create({
  control: {
    alignItems: "center",
    borderColor: vars["--aui-color-border-subtle"],
    borderRadius: vars["--aui-radius-control"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    display: "inline-flex",
    flexShrink: 0,
    fontSize: vars["--aui-font-size-caption"],
    fontWeight: vars["--aui-font-weight-medium"],
    gap: vars["--aui-space-8"],
    lineHeight: vars["--aui-line-height-control"],
    paddingInline: vars["--aui-space-8"],
    // One line at one height. A host-layout button does not get the AUI
    // control's `nowrap`, so a two-word label ("Commit graph") inside a
    // shrinking tooltip wrapper would otherwise break and spill over its
    // neighbour on a tight bar.
    whiteSpace: "nowrap",
  },
  /** Neutral fill shared by the path chip, branch chip and Commit graph. */
  surface: {
    backgroundColor: {
      default: vars["--aui-color-canvas"],
      ":hover": vars["--aui-color-overlay-hover"],
    },
    color: { default: vars["--aui-color-text-muted"], ":hover": vars["--aui-color-text"] },
  },
  iconOnly: {
    justifyContent: "center",
    paddingInline: 0,
  },
  /** Glyphs inside a `sm` control: the AUI rung, not a hand-picked 12/14/16. */
  icon: {
    blockSize: vars["--aui-control-icon-size-sm"],
    flexShrink: 0,
    inlineSize: vars["--aui-control-icon-size-sm"],
  },
});

export const topBarControlStyles = {
  ...controlStyles,
  control: [controlStyles.control, controlHeights.sm],
  iconOnly: [controlStyles.iconOnly, controlSquares.sm],
};

/**
 * The bar's content is the container its controls measure, so what gives way
 * depends on the room the controls actually have: the bar's width after the
 * sidebar and, on Windows and Linux, after the window controls, which sit
 * outside the container. Measuring the whole bar let those 120px count as
 * room, so the lead overflowed under the search field there. As the content
 * narrows: "Commit graph" keeps its icon only (`< 60rem`), then the file
 * search folds into its icon button (`< 56rem`, `top-bar-file-search.styles.ts`
 * repeats the query), then the PR chip's check count folds into its tooltip
 * (`< 48rem`, `TopBarPrStatusTrigger.tsx`); whenever the lead still runs out
 * of room the workspace path truncates. The action groups never shrink, and
 * search is reachable at every width.
 */
const TOP_BAR_SEARCH = "@container topBar (min-width: 56rem)";
const TOP_BAR_LABELS = "@container topBar (min-width: 60rem)";
const TOP_BAR_TOUCH = "@media (pointer: coarse)";

/** The narrowest the workspace path chip gets before the path is all ellipsis. */
const PATH_CHIP_MIN_WIDTH = 72;

/**
 * Top bar chrome. The header itself is the macOS drag region, so its geometry
 * (height, padding, the no-drag islands inside it) is behavioral, not
 * decorative — keep the measurements literal rather than re-deriving them.
 */
export const topBarStyles = stylex.create({
  header: {
    alignItems: "center",
    backgroundColor: vars["--aui-color-surface"],
    borderBottomColor: vars["--aui-color-border-subtle"],
    borderBottomStyle: "solid",
    borderBottomWidth: vars["--aui-border-width-hairline"],
    display: "flex",
    gap: vars["--aui-space-12"],
    height: "3rem",
    justifyContent: "space-between",
    paddingInline: "0.875rem",
    position: "relative",
    zIndex: vars["--aui-z-index-app-chrome"],
  },
  // Everything but the window controls: the lead and the trailing groups.
  // Size containment makes it take exactly the room the header leaves it.
  content: {
    alignItems: "center",
    containerName: "topBar",
    containerType: "inline-size",
    display: "flex",
    flex: 1,
    gap: vars["--aui-space-12"],
    height: "100%",
    justifyContent: "space-between",
    minWidth: 0,
  },
  // The lead may shrink (the path truncates); the trailing groups may not.
  lead: {
    alignItems: "center",
    display: "flex",
    flexShrink: 1,
    gap: vars["--aui-space-8"],
    minWidth: 0,
  },
  // Where you are: the path, branch, Commit graph and PR controls. Only the
  // path inside it shrinks.
  locationGroup: {
    alignItems: "center",
    display: "flex",
    flexShrink: 1,
    gap: vars["--aui-space-8"],
    minWidth: 0,
  },
  sidebarToggle: {
    backgroundColor: {
      default: "transparent",
      ":hover": vars["--aui-color-overlay-hover"],
    },
    borderRadius: vars["--aui-radius-control"],
    color: { default: vars["--aui-color-text-muted"], ":hover": vars["--aui-color-text"] },
    flexShrink: 0,
    height: vars["--aui-control-height-sm"],
    padding: 0,
    width: vars["--aui-control-height-sm"],
  },
  // The path chip gives way down to its minimum, never the "Open in" half
  // beside it: with a `0` floor the group shrank below its two halves and the
  // chevron slid under the branch chip.
  pathGroup: {
    alignItems: "center",
    display: "flex",
    flexShrink: 1,
    minWidth: {
      default: `calc(${PATH_CHIP_MIN_WIDTH}px + ${vars["--aui-control-height-sm"]})`,
      [TOP_BAR_TOUCH]: `calc(${PATH_CHIP_MIN_WIDTH}px + ${vars["--aui-control-height-xl"]})`,
    },
  },
  // Composed after `topBarControlStyles.control` + `.surface`; this only
  // states what makes it the leading half of a segmented pair.
  pathChip: {
    borderEndEndRadius: 0,
    borderInlineEndWidth: 0,
    borderStartEndRadius: 0,
    flexShrink: 1,
    maxWidth: 220,
    minWidth: PATH_CHIP_MIN_WIDTH,
  },
  pathLabel: {
    fontFamily: vars["--aui-font-mono"],
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  pathMenuTrigger: {
    borderEndStartRadius: 0,
    borderStartStartRadius: 0,
  },
  pathMenu: { minWidth: 184 },
  gitGraphButton: {
    // Use the whole square for the glyph when the label collapses.
    justifyContent: "center",
    minInlineSize: {
      default: vars["--aui-control-height-sm"],
      [TOP_BAR_TOUCH]: vars["--aui-control-height-xl"],
    },
    opacity: { default: 1, ":disabled": vars["--aui-opacity-disabled"] },
    paddingInline: { default: 0, [TOP_BAR_LABELS]: vars["--aui-space-8"] },
  },
  // A text label that steps aside for its icon on a narrow bar; the
  // control's `aria-label` and tooltip still name it.
  collapsibleLabel: { display: { default: "none", [TOP_BAR_LABELS]: "inline" } },
  // `min-content`, not `0`: the trail can give up the search's width but never
  // its buttons', which used to slide under the lead on a narrow window.
  trail: {
    alignItems: "center",
    display: "flex",
    flex: 1,
    gap: vars["--aui-space-8"],
    justifyContent: "flex-end",
    minWidth: "min-content",
  },
  // The file search field only earns its width on a wide bar: there it keeps
  // a usable width and the path truncates instead. Below the step the slot
  // holds just the search button, which opens the same field over the bar.
  searchSlot: {
    alignItems: "center",
    display: "flex",
    flex: { default: "0 0 auto", [TOP_BAR_SEARCH]: 1 },
    justifyContent: "flex-end",
    minWidth: { default: 0, [TOP_BAR_SEARCH]: 160 },
  },
  // Icon buttons in one group sit closer to each other than to the next
  // group, which a hairline rule also separates.
  actionGroup: {
    alignItems: "center",
    display: "flex",
    flexShrink: 0,
    gap: vars["--aui-space-4"],
  },
  // A group that follows another one draws the rule between them as its own
  // first mark, so a group that renders nothing (no notifications outside a
  // repository, no updater in this build) hides together with its rule
  // instead of leaving a stray line. 12px of air on each side of the rule:
  // the bar's 8px gap plus 4px before it, 8px plus the group's 4px after it.
  ruledGroup: {
    display: { default: "flex", ":empty": "none" },
    "::before": {
      backgroundColor: vars["--aui-color-border"],
      content: "''",
      flexShrink: 0,
      height: 16,
      marginInlineEnd: vars["--aui-space-8"],
      marginInlineStart: vars["--aui-space-4"],
      width: 1,
    },
  },
  windowControls: {
    alignItems: "center",
    display: "flex",
    flexShrink: 0,
    gap: vars["--aui-space-8"],
  },
});
