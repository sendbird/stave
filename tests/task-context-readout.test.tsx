import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveLatestConversationContextUsage } from "@/components/ai-elements/prompt-input.utils";
import { TaskExecutionSummarySurface } from "@/components/layout/TaskExecutionSummarySurface";
import { buildTaskExecutionSummary } from "@/lib/bridge/task-execution-summary";
import type { ChatMessage } from "@/types/chat";

const sample: ChatMessage = {
  id: "snapshot", model: "test", role: "assistant", providerId: "codex", content: "", parts: [],
  usage: { inputTokens: 1, outputTokens: 1, contextUsedPercent: 27, contextUsedTokens: 300, contextWindowTokens: 1000 },
};
const boundary: ChatMessage = {
  ...sample, id: "compact", usage: { inputTokens: 2, outputTokens: 1, contextWindowTokens: 1000 },
  parts: [{ type: "system_event", content: "Compacted", compactBoundary: { trigger: "auto" } }],
};
for (const providerId of ["codex", "claude-code", "cursor", "kiro"] as const) {
  test(`context follows the scoped ${providerId} snapshot until its own compact boundary`, () => {
    const other = providerId === "codex" ? "claude-code" : "codex";
    const own = { ...sample, providerId };
    const foreign = { ...sample, providerId: other, id: "foreign", usage: { ...sample.usage!, contextUsedPercent: 80 } } as const;
    const messages = [own, foreign, { ...boundary, providerId: other } as const];
    const metric = (rows: ChatMessage[]) => buildTaskExecutionSummary({ providerId, messages: rows }).contextHeadroom;
    expect(metric([foreign]).value).toBeNull();
    expect(metric(messages).sourceRefs).toEqual(["message:snapshot"]);
    expect(metric(messages).value?.usedPercent).toBe(resolveLatestConversationContextUsage(messages, providerId)?.usedPercent);
    expect(metric([...messages, { ...boundary, providerId }]).value).toBeNull();
    expect(metric([...messages, { ...boundary, providerId }, own]).value?.usedPercent).toBe(27);
  });
}

test("a tighter live quota never replaces the reported context percentage", () => {
  const summary = buildTaskExecutionSummary({ providerId: "codex", messages: [sample] });
  summary.accountLimit = {
    provenance: "reported", sourceRefs: ["account-limit:codex"],
    value: { providerId: "codex", usedPercent: 92, label: "Weekly", resetsAt: 2000000000 },
  };
  const html = renderToStaticMarkup(<TaskExecutionSummarySurface summary={summary} compact layout="panel" />);
  expect(html).toContain("27% used");
  expect(html).not.toContain("30% used");
  expect(html).toContain("Account limit");
  expect(html).toContain("8% left");
  expect(html).toContain("Resets");
});
