import type { ChatMessage } from "@/types/chat";

export function createLargeToolMessages(): ChatMessage[] {
  const output = "t".repeat(200_000);
  return ["first", "middle", "latest"].map((content, index) => ({
    id: `m-${index + 1}`,
    role: "assistant",
    model: "test",
    providerId: "codex",
    content,
    parts: [{ type: "tool_use", toolName: "read", input: "{}", output, state: "output-available" }],
  }));
}

export const expectedReplayTextMessages = ["first", "middle", "latest"].map((content, index) => ({
  id: `m-${index + 1}`,
  role: "assistant",
  model: "test",
  providerId: "codex",
  content,
}));
