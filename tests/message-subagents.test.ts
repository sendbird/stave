import { describe, expect, test } from "bun:test";
import { selectMessageSubagents } from "@/lib/delegation/message-subagents";
import type { SubagentMessage } from "@/lib/delegation/subagent-summary";
import type { DelegatedTaskSummary } from "@/lib/runs/delegated-task";

const child: DelegatedTaskSummary = {
  runId: "run-1", stepId: "step-1", parentTaskId: "parent", delegationKey: "review",
  delegatedTaskId: "child-1", delegatedWorkspaceId: "ws-1", delegatedTurnId: "child-turn",
  providerId: "codex", requestedModel: "gpt-6.1-sol", requestedEffort: "high",
  lifecycle: "one-turn", phase: "running", reason: null, attempt: 0,
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", completedAt: null,
};
const receipt = { delegation: { accepted: true, child } };
function message(output: unknown = receipt): SubagentMessage {
  return { role: "assistant", providerId: "codex", turnId: "turn-1", parts: [{
    type: "tool_use", toolName: "mcp__stave_local__stave_delegate_task", toolUseId: "call-1",
    input: JSON.stringify({ prompt: "Review authentication", title: "Security review" }),
    state: "output-available", output: JSON.stringify(output),
  }] };
}
const finished: DelegatedTaskSummary = { ...child, phase: "completed", result: "The redirect needs a guard.", completedAt: "2026-01-01T00:01:00.000Z" };

describe("message-owned subagent results", () => {
  test("updates only the exact execution and preserves requested model and effort", () => {
    const [row] = selectMessageSubagents({ message: message(), taskId: "parent", children: [finished] });
    expect(row?.title).toBe("Security review");
    expect(row?.outcome).toMatchObject({ status: "returned", result: finished.result });
    expect(row?.identity).toMatchObject({ model: "gpt-6.1-sol", effort: "high", modelEvidence: "requested" });
  });
  test("reads Claude text blocks and Codex structured results without duplicating the child", () => {
    for (const output of [{ content: [{ type: "text", text: JSON.stringify(receipt) }] },
      { structuredContent: receipt, content: [{ type: "text", text: JSON.stringify(receipt) }] }]) {
      expect(selectMessageSubagents({ message: message(output), taskId: "parent" })).toHaveLength(1);
    }
  });
  test("rejects other tasks, malformed receipts and refused delegations", () => {
    for (const output of [{ delegation: { accepted: false, child } },
      { delegation: { accepted: true, duplicate: true, child } },
      { delegation: { accepted: true, child: { ...child, parentTaskId: "other" } } },
      { delegation: { accepted: true, child: { result: "Not a ledger row" } } }]) {
      expect(selectMessageSubagents({ message: message(output), taskId: "parent" })).toEqual([]);
    }
  });
  test("a retry or follow-up cannot rewrite a historical message with the new result", () => {
    for (const newer of [{ ...finished, attempt: 1 }, { ...finished, delegatedTaskId: "new-child" },
      { ...finished, delegatedTurnId: "new-turn" }, { ...finished, runId: "new-run" }]) {
      const [row] = selectMessageSubagents({ message: message(), taskId: "parent", children: [newer] });
      expect(row?.outcome.result).toBeUndefined();
      expect(row?.outcome.status).toBe("unresolved");
    }
  });
  test("surfaces a question for the matching live child, not an unrelated failure", () => {
    const [row] = selectMessageSubagents({ message: message(), taskId: "parent", children: [child], blocked: { review: "user-input" } });
    expect(row?.outcome.status).toBe("needs_user");
    const [failed] = selectMessageSubagents({ message: message(), taskId: "parent", children: [{ ...child, phase: "failed", reason: "Test command failed" }], blocked: { review: "user-input" } });
    expect(failed?.outcome).toMatchObject({ status: "failed", error: "Test command failed" });
  });
  test("an async spawn handle is not a result", () => {
    const msg: SubagentMessage = { role: "assistant", providerId: "codex", turnId: "native-turn", parts: [{
      type: "tool_use", toolName: "collaboration:spawn_agent", toolUseId: "spawn", input: JSON.stringify({ message: "Inspect tests" }),
      state: "output-available", output: JSON.stringify({ newThreadId: "thread-child" }),
    }] };
    const rows = selectMessageSubagents({ message: msg, taskId: "parent" });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.outcome.result).toBeUndefined();
    expect(rows[0]?.outcome.status).not.toBe("returned");
  });
  test("restored native results survive without a live graph", () => {
    const msg: SubagentMessage = { role: "assistant", providerId: "claude-code", turnId: "native-turn", parts: [{
      type: "tool_use", toolName: "Task", toolUseId: "spawn", input: JSON.stringify({ description: "Review", prompt: "Review tests" }),
      state: "output-available", output: "A missing edge case.", elapsedSeconds: 14,
    }] };
    const [row] = selectMessageSubagents({ message: msg, taskId: "parent" });
    expect(row?.outcome).toMatchObject({ status: "returned", result: "A missing edge case." });
    expect(row?.timing).toMatchObject({ observed: false, elapsedMs: 14_000 });
  });
});

describe("in-turn subagent model", () => {
  test("a row rebuilt from saved parts shows the model the subagent reported", () => {
    const saved: SubagentMessage = { role: "assistant", providerId: "claude-code", turnId: "turn-1", parts: [{
      type: "tool_use", toolName: "Agent", toolUseId: "toolu_1", reportedModel: "claude-haiku-5-5",
      input: JSON.stringify({ description: "Scan callers", subagent_type: "Explore", model: "sonnet" }),
      state: "output-available", output: "Found 3 callers.",
    }] };
    const [row] = selectMessageSubagents({ message: saved, taskId: "parent" });
    expect(row?.identity).toMatchObject({ providerId: "claude-code", model: "claude-haiku-5-5", modelEvidence: "reported" });
    const [requested] = selectMessageSubagents({ message: { ...saved, parts: saved.parts.map((part) => ({ ...part, reportedModel: undefined })) }, taskId: "parent" });
    expect(requested?.identity).toMatchObject({ model: "sonnet", modelEvidence: "requested" });
  });
});

describe("folded message subagents", () => {
  const plan = async () => import("@/lib/delegation/message-subagent-fold");
  const describeCounts = async () => (await import("@/components/session/message/message-subagents")).describeMessageSubagentCounts;
  const delegated = (overrides: Partial<DelegatedTaskSummary>, key: string) => ({
    ...child, delegationKey: key, stepId: key, delegatedTaskId: `child-${key}`, ...overrides,
  });
  function delegatedMessage(children: DelegatedTaskSummary[]): SubagentMessage {
    return { role: "assistant", providerId: "codex", turnId: "turn-1", parts: children.map((entry, index) => ({
      type: "tool_use" as const, toolName: "mcp__stave_local__stave_delegate_task", toolUseId: `call-${index}`,
      input: JSON.stringify({ prompt: entry.delegationKey, title: entry.delegationKey }),
      state: "output-available" as const, output: JSON.stringify({ delegation: { accepted: true, child: entry } }),
    })) };
  }

  test("counts working, waiting, received and failed separately, and a finished child is received only with delivery evidence", async () => {
    const { countMessageSubagents, classifyMessageSubagent } = await plan();
    const live = [
      delegated({}, "running"),
      delegated({}, "asking"),
      delegated({ phase: "completed", result: "Carried.", resultCarried: true, completedAt: finished.completedAt }, "carried"),
      delegated({ phase: "completed", result: "Not carried.", resultCarried: false, completedAt: finished.completedAt }, "lost"),
      delegated({ phase: "completed", result: "No evidence.", completedAt: finished.completedAt }, "quiet"),
      delegated({ phase: "failed", reason: "Broke" }, "broken"),
      delegated({ phase: "cancelled", reason: "Stopped by user" }, "stopped"),
    ];
    const rows = selectMessageSubagents({ message: delegatedMessage(live), taskId: "parent", children: live, blocked: { asking: "user-input" } });
    expect(rows.map(classifyMessageSubagent)).toEqual(["working", "needsYou", "received", "completed", "completed", "failed", "stopped"]);
    expect(countMessageSubagents(rows)).toEqual({ needsYou: 1, working: 1, received: 1, completed: 2, failed: 1, stopped: 1, unresolved: 0, total: 7 });
  });

  test("a launch handle alone is never a received result", async () => {
    const { classifyMessageSubagent } = await plan();
    // Accepted, but no live child to say what happened since.
    const [admitted] = selectMessageSubagents({ message: message(), taskId: "parent" });
    expect(classifyMessageSubagent(admitted!)).toBe("unresolved");
    const spawn: SubagentMessage = { role: "assistant", providerId: "codex", turnId: "native-turn", parts: [{
      type: "tool_use", toolName: "collaboration:spawn_agent", toolUseId: "spawn", input: JSON.stringify({ message: "Inspect tests" }),
      state: "output-available", output: JSON.stringify({ newThreadId: "thread-child" }),
    }] };
    const [handle] = selectMessageSubagents({ message: spawn, taskId: "parent" });
    expect(classifyMessageSubagent(handle!)).not.toBe("received");
  });

  test("another turn's graph and a newer execution do not leak into this message's counts", async () => {
    const { countMessageSubagents } = await plan();
    const graph = { turnId: "turn-2", rootKey: "root", orderedNodeKeys: ["n1"], nodesByKey: { n1: {
      key: "n1", label: "Later helper", status: "running", progress: [], startedAt: 0, spawnedByToolUseId: "call-1",
    } } } as never;
    const rows = selectMessageSubagents({ message: message(), taskId: "parent", graph, children: [{ ...finished, attempt: 1 }] });
    expect(countMessageSubagents(rows)).toMatchObject({ total: 1, working: 0, received: 0, unresolved: 1 });
  });

  test("missing and superseded child attempts stay visible in a folded list", async () => {
    const { planMessageSubagents } = await plan();
    for (const children of [[], [{ ...finished, attempt: 1 }]]) {
      const rows = selectMessageSubagents({ message: message(), taskId: "parent", children });
      for (const choice of [undefined, false]) {
        const folded = planMessageSubagents(rows, { parentRunning: false, choice });
        expect(folded.open).toBe(false);
        expect(folded.counts.unresolved).toBe(1);
        expect(folded.shown).toEqual(rows);
      }
    }
  });

  test("open while the parent runs or a child is live; settled lists fold to the rows that need attention", async () => {
    const { planMessageSubagents } = await plan();
    const children = [
      delegated({ phase: "completed", result: "Carried.", resultCarried: true, completedAt: finished.completedAt }, "carried"),
      delegated({ phase: "failed", reason: "Broke" }, "broken"),
      delegated({ phase: "completed", result: "Not carried.", resultCarried: false, completedAt: finished.completedAt }, "lost"),
    ];
    const settled = selectMessageSubagents({ message: delegatedMessage(children), taskId: "parent", children });
    expect(planMessageSubagents(settled, { parentRunning: true }).open).toBe(true);
    const folded = planMessageSubagents(settled, { parentRunning: false });
    expect(folded.open).toBe(false);
    expect(folded.shown.map((row) => row.ref.delegationKey)).toEqual(["broken", "lost"]);
    // The reader's choice wins both ways.
    expect(planMessageSubagents(settled, { parentRunning: false, choice: true }).shown).toHaveLength(3);
    expect(planMessageSubagents(settled, { parentRunning: true, choice: false }).open).toBe(false);

    const withLive = [...children, delegated({}, "background"), delegated({}, "asking")];
    const rows = selectMessageSubagents({ message: delegatedMessage(withLive), taskId: "parent", children: withLive, blocked: { asking: "user-input" } });
    const background = planMessageSubagents(rows, { parentRunning: false });
    expect(background.open).toBe(true);
    // A question first, then what still runs, then what settled, in call order.
    expect(background.shown.map((row) => row.ref.delegationKey)).toEqual(["asking", "background", "carried", "broken", "lost"]);
    // Folded by hand, the question and the background child stay in view.
    expect(planMessageSubagents(rows, { parentRunning: false, choice: false }).shown.map((row) => row.ref.delegationKey))
      .toEqual(["asking", "background", "broken", "lost"]);
  });

  test("the one-line summary names background work once the parent has ended", async () => {
    const describe = await describeCounts();
    const counts = { needsYou: 1, working: 2, received: 1, completed: 1, failed: 1, stopped: 0, unresolved: 0, total: 6 };
    expect(describe(counts, { parentRunning: true })).toBe("1 needs you · 2 working · 1 result received · 1 finished · 1 failed");
    expect(describe(counts, { parentRunning: false })).toBe("1 needs you · 2 in the background · 1 result received · 1 finished · 1 failed");
    expect(describe({ ...counts, needsYou: 0, working: 0, completed: 0, failed: 0, received: 3, total: 3 }, { parentRunning: false }))
      .toBe("All results received");
  });
});
