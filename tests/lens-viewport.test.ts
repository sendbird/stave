import { describe, expect, test } from "bun:test";
import {
  getLensViewportSize,
  rememberLensViewportSize,
} from "../electron/main/browser/browser-viewport-state";
import {
  resolveLensFixedGuestStyle,
  resolveLensGuestStyle,
} from "../src/lib/lens/lens-guest-placement";
import { LensViewportArgsSchema } from "../src/lib/lens/lens-viewport";

describe("Lens viewport size", () => {
  test("defaults to Fit and remembers sizes by workspace and session until reset", () => {
    expect(getLensViewportSize("workspace", "tab")).toBe("fit");
    rememberLensViewportSize("workspace", "tab", { width: 390, height: 844 });
    rememberLensViewportSize("workspace", "other tab", { width: 820 });
    rememberLensViewportSize("other workspace", "tab", { width: 1280 });
    expect(getLensViewportSize("workspace", "tab")).toEqual({ width: 390, height: 844 });
    expect(getLensViewportSize("workspace", "other tab")).toEqual({ width: 820 });
    expect(getLensViewportSize("other workspace", "tab")).toEqual({ width: 1280 });
    rememberLensViewportSize("workspace", "tab", "fit");
    expect(getLensViewportSize("workspace", "tab")).toBe("fit");
    expect(getLensViewportSize("workspace", "other tab")).toEqual({ width: 820 });
  });

  test("scales a wide guest and centers a narrow guest within the pane", () => {
    const pane = resolveLensGuestStyle({
      rect: { x: 20, y: 40, width: 640, height: 500 },
      presented: true,
    });
    expect(resolveLensFixedGuestStyle(pane, { width: 1280 }, 1)).toEqual({
      left: "20px",
      top: "40px",
      height: "500px",
      width: "1280px",
      transform: "scale(0.5)",
    });
    expect(resolveLensFixedGuestStyle(pane, { width: 390 }, 1)).toEqual({
      left: "145px",
      top: "40px",
      height: "500px",
      width: "390px",
      transform: "",
    });
  });

  test("accounts for guest page zoom independently of presentation scale", () => {
    const pane = resolveLensGuestStyle({
      rect: { x: 0, y: 0, width: 800, height: 500 },
      presented: true,
    });
    expect(resolveLensFixedGuestStyle(pane, { width: 1280 }, 1.25)).toEqual({
      left: "0px",
      top: "0px",
      height: "500px",
      width: "1600px",
      transform: "scale(0.5)",
    });
  });

  test("scales a tall fixed viewport on height and centers the painted guest", () => {
    const pane = resolveLensGuestStyle({
      rect: { x: 20, y: 40, width: 640, height: 400 },
      presented: true,
    });
    expect(resolveLensFixedGuestStyle(pane, { width: 400, height: 800 }, 1.25)).toEqual({
      left: "240px",
      top: "40px",
      width: "500px",
      height: "1000px",
      transform: "scale(0.4)",
    });
    expect(resolveLensFixedGuestStyle(pane, { width: 1280, height: 600 }, 1)).toEqual({
      left: "20px",
      top: "90px",
      width: "1280px",
      height: "600px",
      transform: "scale(0.5)",
    });
  });

  test("validates the MCP and IPC dimensions without coercion", () => {
    for (const width of ["fit", 240, 390, 391, 820, 1280, 2560]) {
      expect(LensViewportArgsSchema.parse({ workspaceId: "workspace", width }).width).toBe(width);
    }
    expect(LensViewportArgsSchema.parse({ workspaceId: "workspace", width: 390, height: 844 }).height).toBe(844);
    for (const args of [{ width: "fit", height: 844 }, { width: 390, height: "844" }, { width: 390, height: 10000 }]) {
      expect(LensViewportArgsSchema.safeParse({ workspaceId: "workspace", ...args }).success).toBe(false);
    }
    for (const width of ["390", "Fit", 239, 2561, 0, -390, null, undefined, 390.5]) {
      expect(LensViewportArgsSchema.safeParse({ workspaceId: "workspace", width }).success).toBe(false);
    }
  });
});
