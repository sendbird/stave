import { describe, expect, test } from "bun:test";
import type { LensAnnotation } from "@/lib/lens/lens.types";
import { getLensCommentRowNames } from "@/components/panes/surfaces/lens/lens-feedback-row-names";

const annotation = {
  id: "annotation-1",
  kind: "element",
  pin: 1,
  rect: { x: 0, y: 0, width: 10, height: 10 },
  comment: "Button is cramped",
  createdAt: "2026-06-30T00:00:00.000Z",
  tagName: "button",
} as LensAnnotation;

describe("getLensCommentRowNames", () => {
  test("names a row by its pin, tag and comment", () => {
    expect(getLensCommentRowNames([annotation, { ...annotation, id: "annotation-2", pin: 2, tagName: undefined }])).toEqual([
      { label: "1. button", comment: "Button is cramped" },
      { label: "2. Area", comment: "Button is cramped" },
    ]);
  });

  test("adds the capture time when two rows would share a name", () => {
    const older = { ...annotation, id: "older", createdAt: "2026-06-29T23:58:59.000Z" };
    const names = getLensCommentRowNames([older, annotation]);
    expect(names[0]!.label).toBe("1. button");
    expect(names[0]!.comment).toMatch(/^Button is cramped \(added .+\)$/);
    expect(names[1]!.comment).toMatch(/^Button is cramped \(added .+\)$/);
    expect(names[0]!.comment).not.toBe(names[1]!.comment);
  });

  test("keeps an unreadable capture time verbatim", () => {
    const names = getLensCommentRowNames([{ ...annotation, createdAt: "unknown" }, { ...annotation, id: "copy" }]);
    expect(names[0]!.comment).toBe("Button is cramped (added unknown)");
  });
});
