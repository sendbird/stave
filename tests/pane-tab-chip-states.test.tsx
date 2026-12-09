import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskChipBadges, TaskChipIcon, type TaskChipState } from "@/components/panes/PaneTabChip";

function chip(overrides: Partial<TaskChipState>): TaskChipState {
  return {
    title: "Persist sidebar state",
    isResponding: false,
    isStalled: false,
    isManaged: false,
    toneClass: "tone",
    provider: "claude-code",
    waiting: null,
    ...overrides,
  };
}

function icon(state: TaskChipState) {
  return renderToStaticMarkup(createElement(TaskChipIcon, { taskChip: state }));
}

/** Every drawn status glyph: run marks, loaders and provider marks. */
function statusGlyphs(html: string) {
  return [...html.matchAll(/data-run-mark="([^"]+)"|data-slot="loader"|data-state="([^"]+)"/g)].length;
}

describe("task tab status icon", () => {
  test("working, awaiting approval, awaiting an answer and stalled each draw a different mark", () => {
    const working = icon(chip({ isResponding: true }));
    const approval = icon(chip({ isResponding: true, waiting: "approval" }));
    const input = icon(chip({ isResponding: true, waiting: "user_input" }));
    const stalled = icon(chip({ isResponding: true, isStalled: true }));

    expect(working).toContain('data-pane-tab-status="working"');
    expect(working).not.toContain("data-run-mark");
    expect(approval).toContain('data-run-mark="approval"');
    expect(approval).toContain('data-state="approval"');
    expect(input).toContain('data-run-mark="needs-you"');
    expect(input).toContain('data-state="needs-you"');
    expect(stalled).toContain('data-run-mark="stalled"');
    expect(stalled).toContain('data-state="halted"');
    expect(new Set([working, approval, input, stalled]).size).toBe(4);
  });

  test("a waiting turn never draws the working loader beside its mark", () => {
    for (const waiting of ["approval", "user_input"] as const) {
      const html = icon(chip({ isResponding: true, waiting }));
      expect(html).not.toContain("pulse");
      expect(statusGlyphs(html)).toBe(2); // the run mark slot and the state mark inside it
    }
  });

  test("an idle task shows its provider, not a run state", () => {
    const html = icon(chip({}));
    expect(html).toContain('data-pane-tab-status="idle"');
    expect(html).not.toContain("data-run-mark");
  });

  test("a stalled task has no badge repeating the stalled icon", () => {
    const html = renderToStaticMarkup(createElement(TaskChipBadges, { taskChip: chip({ isResponding: true, isStalled: true }) }));
    expect(html).toBe("");
    const managed = renderToStaticMarkup(createElement(TaskChipBadges, { taskChip: chip({ isManaged: true, isStalled: true }) }));
    expect(managed).toContain("Managed");
    expect(managed).not.toContain("Stalled");
  });
});
