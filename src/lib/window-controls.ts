/** Native points in the hidden-inset main window (electron/main/window.ts).
 * Left inset + button cluster + gutter. Native controls do not scale with page zoom. */
const position = { x: 12, y: 16 } as const;
export const MAC_WINDOW_CONTROLS = {
  position,
  width: position.x + 58 + 10,
  height: 40,
  // The 16pt control slot has the same inset above and below in a shared row.
  rowHeight: 2 * position.y + 16,
} as const;
