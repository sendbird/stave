import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AssistantMessageBody } from "@/components/session/message/assistant-trace";
import { InlineHtmlRender } from "@/components/session/message/inline-html-render";
import { ComposerContextDock } from "@/components/session/ComposerContextDock";
import { TaskScopeProvider } from "@/components/session/task-scope-context";
import { TaskExecutionSummarySurface } from "@/components/layout/TaskExecutionSummarySurface";
import { buildTaskExecutionSummary } from "@/lib/bridge/task-execution-summary";
import { buildInlineRenderToolResult } from "@/lib/inline-render/inline-render";
import { useAppStore } from "@/store/app.store";
import type { ChatMessage, ToolUsePart } from "@/types/chat";

function hostRoot() {
  const host = document.createElement("div");
  host.setAttribute("data-output-test", "");
  document.body.prepend(host);
  return createRoot(host);
}

const pages = ["First result", "Second result"].map((title, index): ToolUsePart => {
  const renderId = `0123456789abcde${index}-0f0e0d0c-0b0a-4908-8706-050403020100`;
  return {
    type: "tool_use", toolUseId: renderId, toolName: "stave_render_html",
    input: JSON.stringify({ html: "<button onclick=\"this.textContent='Kept'\">Click</button>" }),
    output: JSON.stringify(buildInlineRenderToolResult({ title, renderId, height: 600 })),
    state: "output-available",
  };
});

function FixtureReply() {
  const [running, setRunning] = useState(true);
  return (
    <>
      <button onClick={() => setRunning(false)}>Finish fixture</button>
      <AssistantMessageBody
        taskId="task"
        messageId="reply"
        readOnly={!running}
        streamingEnabled
        message={{ role: "assistant", providerId: "codex", isStreaming: running,
          content: "The result", parts: [...pages, { type: "text", text: "The result" }] }}
      />
    </>
  );
}

export function mountPages() {
  hostRoot().render(<FixtureReply />);
}

export function mountSplit() {
  const snapshot: ChatMessage = { id: "a", content: "", model: "test", role: "assistant", providerId: "codex", parts: [],
    usage: { inputTokens: 1, outputTokens: 1, contextUsedPercent: 27 } };
  const other: ChatMessage = { ...snapshot, id: "b", providerId: "claude-code",
    usage: { inputTokens: 2, outputTokens: 1, contextUsedPercent: 80 } };
  const messages = [snapshot, other];
  const base = { updatedAt: "2026-10-02T09:00:00.000Z", unread: false, controlMode: "interactive", controlOwner: "stave" } as const;
  useAppStore.setState({ activeTaskId: "global", tasks: [
    { ...base, id: "global", title: "Global", provider: "claude-code" },
    { ...base, id: "scoped", title: "Scoped", provider: "codex" },
  ], messagesByTask: { global: [other], scoped: messages } });
  const summary = buildTaskExecutionSummary({ providerId: "codex", taskId: "scoped", messages });
  hostRoot().render(
    <TaskScopeProvider taskId="scoped">
      <ComposerContextDock />
      <TaskExecutionSummarySurface summary={summary} layout="panel" compact
        showLatestActivity={false} omitKeys={["elapsed", "agents"]} omitUnreported />
    </TaskScopeProvider>,
  );
}

export function mountMissing() {
  let reads = 0;
  Object.assign(window, { api: { ...window.api, inlineRender: {
    describe: async () => ({ ok: true, exists: ++reads > 1 }),
    readSource: async () => ({ ok: true, html: "<p>Saved page</p>" }),
  } } });
  hostRoot().render(
    <InlineHtmlRender taskId="task" readOnly
      reference={{ renderId: "0123456789abcdef-0f0e0d0c-0b0a-4908-8706-050403020100", title: "Saved page", height: 300 }} />
  );
}
