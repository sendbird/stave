import { describe, expect, test } from "bun:test";
import { isLensFindShortcut } from "../src/lib/lens/lens-find-shortcut";

const plainF = {
  code: "KeyF", key: "f", control: false, meta: false, alt: false, shift: false, isComposing: false,
};

describe("Lens find shortcut", () => {
  test("uses only Command on macOS and only Control on Windows and Linux", () => {
    const commandF = { ...plainF, meta: true };
    const controlF = { ...plainF, control: true };
    expect(isLensFindShortcut(commandF, true)).toBe(true);
    expect(isLensFindShortcut(controlF, true)).toBe(false);
    expect(isLensFindShortcut(commandF, false)).toBe(false);
    expect(isLensFindShortcut(controlF, false)).toBe(true);
  });

  test("leaves compound shortcuts and composition to the focused surface", () => {
    expect(isLensFindShortcut({ ...plainF, meta: true, control: true }, true)).toBe(false);
    expect(isLensFindShortcut({ ...plainF, control: true, alt: true }, false)).toBe(false);
    expect(isLensFindShortcut({ ...plainF, meta: true, shift: true }, true)).toBe(false);
    expect(isLensFindShortcut({ ...plainF, meta: true, isComposing: true }, true)).toBe(false);
  });
});
