import { expect, test } from "bun:test";
import { createRowMetadataSelector, rowRelationships } from "../src/components/session/transcript-row-metadata";
import type { ChatMessage } from "../src/types/chat";

test("body-only batches reuse row metadata, but structural changes always invalidate it", () => {
  const select = createRowMetadataSelector();
  const messages = Array.from({ length: 480 }, (_, i): ChatMessage => ({
    role: "assistant", model: "model", providerId: "codex", id: String(i), parts: [],
    content: "initial", startedAt: "2026-01-01T00:00:00Z", isStreaming: i === 479,
  }));
  const initial = select(messages);
  for (let i = 0; i < 30; i++) {
    messages[479] = { ...messages[479]!, content: String(i) };
    expect(select(messages)).toBe(initial);
  }
  expect(initial[479]).not.toHaveProperty("content");
  const last = { ...messages[479]!, model: "other", startedAt: "2026-01-05T00:00:00Z", isStreaming: false };
  const updated = select([...messages.slice(0, -1), last]);
  expect(updated).not.toBe(initial);
  expect(rowRelationships(updated).dateSeparators.has("479")).toBe(true);
  expect(rowRelationships(updated).modelChangeMarkers.has("479")).toBe(true);
  expect(select([last])).toHaveLength(1);
  expect(select([])).toHaveLength(0);
  expect(select(messages)[0]?.id).toBe("0");
});
