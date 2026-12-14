import { afterEach, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskTurnPlan } from "@/components/session/TaskTurnPlan";
import { ShelfPlan } from "@/components/session/composer-shelf/ShelfPlan";
import { useAppStore } from "@/store/app.store";
import type { ChatMessage } from "@/types/chat";

const initial = useAppStore.getInitialState();
const original = { ...initial };
afterEach(() => Object.assign(initial, original));
const message = (ownerAgentId?: string): ChatMessage => ({ id: "plan", role: "assistant", providerId: "codex", model: "model", content: "", turnId: "turn", parts: [{ type: "tool_use", toolUseId: "todo", toolName: "TodoWrite", state: "output-available", ownerAgentId, input: JSON.stringify({ todos: [{ content: "Inspect the contract", status: "completed" }, { content: "Verify the result", status: "in_progress" }] }) }] });

test("Progress reads only this task's primary plan and clears on a new user turn", () => {
  Object.assign(initial, { activeTaskId: "other", activeTurnIdsByTask: { task: "turn" }, messagesByTask: { task: [message()], other: [message("worker")] } });
  const html = () => renderToStaticMarkup(createElement(TaskTurnPlan, { taskId: "task" }));
  expect(html()).toContain("Verify the result");
  expect(renderToStaticMarkup(createElement(TaskTurnPlan, { taskId: "other" }))).toBe("");
  Object.assign(initial, { messagesByTask: { task: [message(), { id: "new", role: "user", providerId: "user", model: "user", content: "New assignment", parts: [] }] } });
  expect(html()).toBe("");
});

const PLAN = [{ content: "Inspect", status: "completed" as const }, { content: "Verify", status: "in_progress" as const }, { content: "Ship", status: "pending" as const }];
const shelfPlan = (props: Partial<Parameters<typeof ShelfPlan>[0]> = {}) =>
  renderToStaticMarkup(createElement(ShelfPlan, { items: PLAN, live: false, open: true, onToggle: () => {}, ...props }));
const text = (html: string) => html.replace(/<[^>]*>/g, "");

test("the shelf's plan has no row at all without steps", () => {
  expect(shelfPlan({ items: [] })).toBe("");
});

test("open, the plan says `Plan 1/3` once and lists every step, the finished one included", () => {
  const html = shelfPlan();
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('data-testid="shelf-plan"');
  // One header: the design system's own title row stays for assistive tech only, without its count.
  expect(html.match(/1\/3/g)).toHaveLength(1);
  expect(html).not.toContain("1 / 3");
  expect(text(html)).toContain("Plan1/31 of 3 steps complete");
  expect(html).not.toContain("Show 1 done");
  expect(html).not.toContain("<details");
  // Its announcer stays quiet: the run line and the task announcer speak for the shelf.
  expect(html.match(/aria-live="polite"[^>]*><\/span>/g)?.length).toBe(html.match(/aria-live="polite"/g)?.length);
  // Every step, done included; the step it is on is named in the list only.
  expect(text(html)).toContain("Inspect, Completed");
  expect(html.match(/>Verify</g)).toHaveLength(1);
  expect(html).toContain("Ship");
  // Between turns the step it is on is still current, but nothing runs.
  expect(html).toContain('aria-current="step"');
  expect(text(html)).toContain("Verify, Pending");
  expect(html).not.toContain("loader-circle");
});

test("folded, the plan is one line: the header and the step it is on, no list", () => {
  const html = shelfPlan({ open: false });
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain('data-testid="shelf-plan"');
  expect(html).not.toContain("<li");
  expect(text(html)).toContain("Plan1/31 of 3 steps completeVerify");
  // A plan with nothing in progress names the next step; a finished one names none.
  expect(text(shelfPlan({ open: false, items: [{ content: "Inspect", status: "completed" }, { content: "Ship", status: "pending" }] }))).toContain("Ship");
  const finished = shelfPlan({ open: false, items: [{ content: "Inspect", status: "completed" }] });
  expect(text(finished)).toContain("1/1");
  expect(text(finished)).not.toContain("Inspect");
});

test("an unfinished plan between turns keeps its own name in the header", () => {
  const html = shelfPlan({ title: "Unfinished plan", open: false });
  expect(text(html)).toContain("Unfinished plan1/3");
});
