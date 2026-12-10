import { afterEach, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { canAskTarsAboutMessage } from "../src/components/tars/ask-tars";
import { TarsFollowUpAction } from "../src/components/session/TarsFollowUpAction";
import { useAppStore } from "../src/store/app.store";
import type { ChatMessage } from "../src/types/chat";

// Server rendering reads the store's initial state, so tests seed that object.
const initial = useAppStore.getInitialState();
const original = { ...initial };
afterEach(() => Object.assign(initial, original));

const reply = (patch: Partial<ChatMessage>) => ({
  id: "m1", role: "assistant", providerId: "cursor", model: "model", content: "Navigation is ready.", parts: [], ...patch,
}) as ChatMessage;

// The action shows on both rows only when the draft can quote the message:
// it shares the guard the click runs, so it never offers just an error.
test("only a finished reply or prompt with text can open a Tars draft", () => {
  expect(canAskTarsAboutMessage(reply({}))).toBe(true);
  expect(canAskTarsAboutMessage(reply({ role: "user" }))).toBe(true);
  expect(canAskTarsAboutMessage(reply({ isStreaming: true }))).toBe(false);
  expect(canAskTarsAboutMessage(reply({ content: "  " }))).toBe(false);
  expect(canAskTarsAboutMessage(undefined)).toBe(false);
});

const render = () => renderToStaticMarkup(createElement(TarsFollowUpAction, { taskId: "task-1", messageId: "m1" }));

test("a finished reply from any provider offers the Tars follow-up", () => {
  for (const providerId of ["cursor", "kiro", "codex", "claude-code"]) {
    Object.assign(initial, { messagesByTask: { "task-1": [reply({ providerId } as Partial<ChatMessage>)] } });
    expect(render()).toContain('data-conversation-turn-action="tars-follow-up"');
  }
});

test("a reply the task does not hold, a streaming reply or an empty one does not offer the Tars follow-up", () => {
  expect(render()).toBe("");
  Object.assign(initial, { messagesByTask: { "task-1": [reply({ id: "other" })] } });
  expect(render()).toBe("");
  Object.assign(initial, { messagesByTask: { "task-1": [reply({ isStreaming: true })] } });
  expect(render()).toBe("");
  Object.assign(initial, { messagesByTask: { "task-1": [reply({ content: "" })] } });
  expect(render()).toBe("");
});
