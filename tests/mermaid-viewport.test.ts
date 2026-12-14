import { describe, expect, test } from "bun:test";
import {
  DIAGRAM_MAX_SCALE,
  DIAGRAM_MIN_SCALE,
  DIAGRAM_PAN_STEP,
  actualSizeView,
  fitView,
  mermaidParseError,
  sourceLine,
  viewForKey,
  zoomAt,
} from "@/components/ai-elements/mermaid-viewport";

const viewport = { width: 800, height: 600 };

describe("diagram pan and zoom", () => {
  test("zooming keeps the point under the cursor in place", () => {
    const view = { scale: 1, x: 40, y: 20 };
    const next = zoomAt(view, 2, 300, 200);
    // The diagram point under (300, 200) before and after.
    const before = { x: (300 - view.x) / view.scale, y: (200 - view.y) / view.scale };
    const after = { x: (300 - next.x) / next.scale, y: (200 - next.y) / next.scale };
    expect(after).toEqual(before);
  });

  test("scale stays within its bounds", () => {
    expect(zoomAt({ scale: 1, x: 0, y: 0 }, 1000, 0, 0).scale).toBe(DIAGRAM_MAX_SCALE);
    expect(zoomAt({ scale: 1, x: 0, y: 0 }, 0, 0, 0).scale).toBe(DIAGRAM_MIN_SCALE);
  });

  test("fit centers the whole diagram inside the padding", () => {
    const tall = fitView({ width: 400, height: 2000 }, viewport, 24);
    expect(tall.scale).toBeCloseTo((600 - 48) / 2000);
    expect(tall.x + (400 * tall.scale) / 2).toBeCloseTo(400);
    expect(tall.y).toBeCloseTo(24);
    // A small diagram grows to fill the view.
    expect(fitView({ width: 100, height: 50 }, viewport, 24).scale).toBeCloseTo((800 - 48) / 100);
  });

  test("actual size keeps the viewport center over the same spot", () => {
    const view = { scale: 0.5, x: 100, y: 50 };
    const next = actualSizeView(view, viewport);
    expect(next.scale).toBe(1);
    expect((400 - next.x) / next.scale).toBeCloseTo((400 - view.x) / view.scale);
  });

  test("keys pan, zoom, fit and reset; other keys are not taken", () => {
    const view = { scale: 1, x: 0, y: 0 };
    const content = { width: 1600, height: 1200 };
    expect(viewForKey(view, "ArrowRight", false, content, viewport)).toEqual({ scale: 1, x: -DIAGRAM_PAN_STEP, y: 0 });
    expect(viewForKey(view, "ArrowDown", true, content, viewport)).toEqual({ scale: 1, x: 0, y: -DIAGRAM_PAN_STEP * 4 });
    expect(viewForKey(view, "+", false, content, viewport)!.scale).toBeGreaterThan(1);
    expect(viewForKey(view, "-", false, content, viewport)!.scale).toBeLessThan(1);
    expect(viewForKey(view, "0", false, content, viewport)).toEqual(fitView(content, viewport));
    expect(viewForKey({ scale: 3, x: 0, y: 0 }, "1", false, content, viewport)!.scale).toBe(1);
    expect(viewForKey(view, "Tab", false, content, viewport)).toBeNull();
    expect(viewForKey(view, "Enter", false, content, viewport)).toBeNull();
  });
});

describe("Mermaid parse errors", () => {
  test("reads the line from the parser's location, its 0-based line, or its message", () => {
    const message = "Parse error on line 3:\n...A -->> B\n----^\nExpecting 'SEMI', 'NEWLINE', got 'ARROW'";
    expect(mermaidParseError({ message, hash: { loc: { first_line: 3 } } })).toEqual({
      line: 3,
      message: "Expecting 'SEMI', 'NEWLINE', got 'ARROW'",
    });
    expect(mermaidParseError({ message: "bad", hash: { line: 1 } }).line).toBe(2);
    expect(mermaidParseError(new Error(message)).line).toBe(3);
    expect(mermaidParseError(new Error("Lexer error at line: 7, column 2")).line).toBe(7);
    expect(mermaidParseError("unknown")).toEqual({ line: null, message: "unknown" });
    expect(mermaidParseError(undefined)).toEqual({ line: null, message: "" });
  });

  test("the source line it points at, when it exists", () => {
    const code = "graph TD\n  A --> B\n  B -->> C\n";
    expect(sourceLine(code, 3)).toBe("B -->> C");
    expect(sourceLine(code, 9)).toBeNull();
    expect(sourceLine(code, null)).toBeNull();
  });
});
