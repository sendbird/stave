import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  RunHistoryRow,
  TaskResultReviews,
} from "@/components/session/TaskResultReviews";
import { ExchangeDetail } from "@/components/delegation/ExchangeDetail";
import { fromDelegatedTask } from "@/lib/delegation/exchange";
import { SubagentsSection } from "@/components/session/SubagentsSection";
import { Accordion } from "@/components/ui/accordion";
import type { ResultReview } from "@/lib/reviews/result-review";
import { ResultFileSnapshots } from "@/components/session/ResultFileSnapshots";
import { RunTurnTranscript } from "@/components/session/RunTurnDialog";
import type { ChatMessage } from "@/types/chat";

test("run history lists each run's output without review marks or a read filter", () => {
  const html = renderToStaticMarkup(
    createElement(TaskResultReviews, { workspaceId: "w", taskId: "t" }),
  );
  expect(html).not.toContain("Unread");
  expect(html).not.toContain("All outputs");
  expect(html).not.toContain('role="radio"');
  expect(html).not.toContain("Expand an entry");
  expect(html).not.toContain("Mark read");
});

test("run history rows lead with the result, with no review mark", () => {
  const result: ResultReview = {
    id: "result-1",
    repositoryPath: "/tmp/project",
    repositoryName: "Project",
    workspaceId: "workspace",
    workspaceName: "Workspace",
    taskId: "task",
    taskTitle: "Task",
    turnId: "turn",
    outcome: "completed",
    summary: "Implemented the focused panel hierarchy.",
    createdAt: "2026-09-21T00:00:00Z",
    reviewedAt: null,
  };
  const html = renderToStaticMarkup(
    createElement(
      Accordion,
      {},
      createElement(RunHistoryRow, {
        result,
        expanded: false,
        onFollowUp: () => {},
      }),
    ),
  );

  expect(html.indexOf(result.summary)).toBeLessThan(html.indexOf("Finished"));
  expect(html).not.toContain("Unread");
  expect(html).not.toContain("Reviewed");
});

test("the Subagents tab says what it lists before any subagent exists", () => {
  const html = renderToStaticMarkup(
    createElement(SubagentsSection, { taskId: "t", workspaceId: "w", repositoryPath: "/tmp/p" }),
  );
  expect(html).toMatch(/Loading subagents|No subagents yet/);
  expect(html).not.toContain("Advisor");
  expect(html).not.toContain("Worker");
});

test("finished execution detail prioritizes the returned result and folds assignment diagnostics", () => {
  const exchange = { ...fromDelegatedTask({
    runId: "child-task:t:review", stepId: "child-task:t:review:turn", parentTaskId: "t", delegationKey: "review",
    delegatedTaskId: "c", delegatedWorkspaceId: "w", delegatedTurnId: "turn", providerId: "codex", lifecycle: "one-turn",
    phase: "completed", reason: null, attempt: 1, createdAt: "2026-08-10T00:00:00.000Z", updatedAt: "2026-08-10T00:00:02.000Z",
    completedAt: "2026-08-10T00:00:02.000Z", result: "Cancellation verified",
  }, { prompt: "Review cancellation" }), outcome: { status: "returned" as const, result: "Cancellation verified", progress: ["Inspected cancellation"] } };
  const html = renderToStaticMarkup(createElement(ExchangeDetail, { exchange, nowMs: 3, resultFirst: true }));
  expect(html.indexOf("Cancellation verified")).toBeLessThan(html.indexOf("Review cancellation"));
  expect(html).toMatch(/<details><summary[^>]*>Assignment and execution details/);
  expect(html.indexOf("Inspected cancellation")).toBeGreaterThan(html.indexOf("<details>"));
  expect(html).not.toMatch(/<details open/);
});

test("a run's reported files read like the conversation's changed files, without Accept or Reject", () => {
  const html = renderToStaticMarkup(
    createElement(ResultFileSnapshots, {
      taskId: "task",
      evidence: {
        messageId: "message",
        providerId: "claude-code",
        model: "claude-sonnet-5",
        answer: "Done.",
        answerTruncated: false,
        files: ["src/a.ts", "src/b.ts"],
        filesTruncated: false,
        snapshots: [
          { filePath: "src/a.ts", oldContent: "a\n", newContent: "a\nb\n", status: "pending", truncated: false },
        ],
      },
    }),
  );
  expect(html).toContain("Files this run changed");
  expect(html).toContain("1 file edited");
  expect(html).toContain("1 more · contents not saved");
  expect(html).toContain("src/b.ts");
  expect(html).toContain("Open in editor");
  expect(html).not.toContain("Accept");
  expect(html).not.toContain("Reject");
  expect(html).not.toContain("pending");
});

test("the run transcript renders the prompt and the run with the conversation's components", () => {
  const messages: ChatMessage[] = [
    { id: "u", role: "user", model: "", providerId: "user", content: "Tighten the sidebar", parts: [] },
    {
      id: "a",
      role: "assistant",
      model: "claude-sonnet-5",
      providerId: "claude-code",
      content: "",
      turnId: "turn",
      parts: [
        { type: "tool_use", toolName: "Bash", input: JSON.stringify({ command: "bun run typecheck" }), state: "output-available", output: "ok" },
        { type: "text", text: "Done:\n\n- gaps are **8px**" },
      ],
    } as ChatMessage,
  ];
  const html = renderToStaticMarkup(
    createElement(RunTurnTranscript, { messages, taskId: "task", turnId: "turn" }),
  );
  expect(html).toContain('aria-label="Run transcript"');
  expect(html).toContain("Tighten the sidebar");
  expect(html).toContain("is-user");
  expect(html).toContain("is-assistant");
  expect(html).toContain("<strong");
  expect(html).toContain("data-turn-model-chip");
  expect(html.indexOf("Tighten the sidebar")).toBeLessThan(html.indexOf("gaps are"));
});

test("a past turn keeps history folded, lists its interim messages and folds settled subagents", async () => {
  const { useAppStore } = await import("@/store/app.store");
  // Static rendering reads the store's server snapshot, which is its initial state.
  const settings = useAppStore.getInitialState().settings;
  const previous = settings.showInterimMessages;
  settings.showInterimMessages = true;
  try {
    const messages: ChatMessage[] = [{
      id: "a",
      role: "assistant",
      model: "claude-sonnet-5",
      providerId: "claude-code",
      content: "",
      turnId: "turn",
      parts: [
        { type: "text", text: "Reading the sidebar first." },
        { type: "tool_use", toolUseId: "read", toolName: "Read", input: JSON.stringify({ file_path: "a.ts" }), state: "output-available", output: "ok" },
        {
          type: "tool_use", toolUseId: "agent", toolName: "Task", state: "output-available", output: "Two call sites.",
          input: JSON.stringify({ description: "Find callers", subagent_type: "Explore" }),
        },
        { type: "text", text: "Tightened the gaps." },
      ],
    } as ChatMessage];
    const html = renderToStaticMarkup(
      createElement(RunTurnTranscript, { messages, taskId: "task", turnId: "turn" }),
    );
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-trace-anchor="header"/);
    expect(html).toContain("data-trace-interim-notes");
    expect(html.split("Reading the sidebar first.").length - 1).toBe(1);
    expect(html.indexOf("Reading the sidebar first.")).toBeLessThan(html.indexOf("Tightened the gaps."));
    // A settled subagent folds into its one line; nothing in a past turn asks for action.
    expect(html).toMatch(/data-testid="message-subagents" data-folded=""/);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-subagent-fold-trigger=""/);
    expect(html).toContain("All results received");
    expect(html).not.toContain('data-testid="exchange-row"');
  } finally {
    settings.showInterimMessages = previous;
  }
});
