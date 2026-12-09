import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { canAskTarsAboutMessage } from "../src/components/tars/ask-tars";
import { TarsFollowUpAction } from "../src/components/session/TarsFollowUpAction";
import type { ChatMessage } from "../src/types/chat";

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

test("a reply the task does not hold does not offer the Tars follow-up", () => {
  expect(renderToStaticMarkup(createElement(TarsFollowUpAction, { taskId: "task-1", messageId: "m1" }))).toBe("");
});
