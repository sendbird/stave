import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TarsFollowUpAction } from "../src/components/session/TarsFollowUpAction";

// The action is shared by the thread-action row (Claude, Codex) and the
// fallback row other providers' replies use, so both offer the Tars follow-up.
test("the Tars follow-up action renders on its own, outside the thread-action row", () => {
  const html = renderToStaticMarkup(createElement(TarsFollowUpAction, { taskId: "task-1", messageId: "m1" }));
  expect(html).toContain('data-conversation-turn-action="tars-follow-up"');
  expect(html).toContain("Tars");
});
