import { describe, expect, test } from "bun:test";
import { pickSurvivingNeighbor } from "@/components/ai-elements/focus-restore";

const control = (name: string, isConnected = true) => ({ name, isConnected });

describe("focus after a control removes itself", () => {
  test("moves to the next control that is still on the page", () => {
    // A chip is an open button and a remove button; removing it takes both.
    const before = [
      control("chip-1 open", false),
      control("chip-1 remove", false),
      control("chip-2 open"),
      control("chip-2 remove"),
    ];
    expect(pickSurvivingNeighbor(before, 1)?.name).toBe("chip-2 open");
  });

  test("falls back to the previous control when the last one went", () => {
    const before = [
      control("chip-1 open"),
      control("chip-1 remove"),
      control("chip-2 open", false),
      control("chip-2 remove", false),
    ];
    expect(pickSurvivingNeighbor(before, 3)?.name).toBe("chip-1 remove");
  });

  test("returns null when nothing is left, so the composer takes focus", () => {
    expect(pickSurvivingNeighbor([control("only", false)], 0)).toBeNull();
  });

  test("skips controls the caller cannot focus", () => {
    const before = [control("delete 1", false), control("delete 2"), control("delete 3")];
    expect(
      pickSurvivingNeighbor(before, 0, (candidate) => candidate.name !== "delete 2")?.name,
    ).toBe("delete 3");
  });
});
