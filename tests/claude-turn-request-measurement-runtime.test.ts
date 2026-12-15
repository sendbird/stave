import { afterAll, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  STAVE_WORKSPACE_GUIDANCE_CONTENT,
  STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
  STAVE_WORKSPACE_GUIDANCE_TITLE,
} from "../src/lib/task-context/current-task-awareness";
import type { BridgeEvent } from "../electron/providers/types";
import type { CanonicalConversationRequest } from "../src/lib/providers/provider.types";

/**
 * The Claude runtime records, on the turn's usage, whether it resumed the
 * stored session and how much history its request re-sent. The Codex side is
 * covered in `codex-turn-request-measurement-runtime.test.ts`.
 */

const actualCliPathEnv = await import("../electron/providers/cli-path-env");
const actualStaveLocalMcpManifest = await import("../electron/main/stave-local-mcp-manifest");

type SentTurn = { system: string; resume?: string; prompt: string };
const sent: SentTurn[] = [];
let nextSession = 1;

function messageText(message: unknown) {
  const content = (message as { message?: { content?: unknown } }).message?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content)
    ? content.map((block: { type?: string; text?: string }) => (block.type === "text" ? block.text ?? "" : "")).join("")
    : "";
}

mock.module("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: { resume?: string; systemPrompt: string[] } }) => ({
    async *[Symbol.asyncIterator]() {
      const sessionId = options.resume ?? `session-${nextSession++}`;
      yield { type: "system", subtype: "init", session_id: sessionId, permissionMode: "default", tools: [], mcp_servers: [] };
      // Read the user message Stave actually sent before answering it.
      for await (const message of prompt) {
        sent.push({ system: options.systemPrompt.at(-1)!, resume: options.resume, prompt: messageText(message) });
        break;
      }
      yield { type: "result", subtype: "success", is_error: false, result: "Done.", stop_reason: "end_turn", session_id: sessionId,
        duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0,
        usage: { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: options.resume ? 9_000 : 0, cache_creation_input_tokens: options.resume ? 0 : 9_000 } };
    },
    close: () => {},
    mcpServerStatus: async () => [],
  }),
}));
mock.module("../electron/providers/cli-path-env", () => ({ ...actualCliPathEnv, buildClaudeCliEnv: ({ cwd }: { cwd?: string } = {}) => ({ PATH: "/tmp/bin", ...(cwd ? { CLAUDE_CONFIG_DIR: join(cwd, ".claude-test") } : {}) }), refreshMcpLoginShellEnv: async () => [] }));
mock.module("../electron/main/stave-local-mcp-manifest", () => ({ ...actualStaveLocalMcpManifest, readStaveLocalMcpManifest: async () => null }));

const { streamClaudeWithSdk } = await import("../electron/providers/claude-sdk-runtime");
const { buildProviderTurnPrompt } = await import("../src/lib/providers/provider-request-translators");
afterAll(() => mock.restore());

// Forty messages from a Codex-era conversation: far over the replay budget.
const codexHistory: CanonicalConversationRequest["history"] = Array.from({ length: 40 }, (_, index) => {
  const text = `message ${index} ${"x".repeat(900)}`;
  return {
    role: index % 2 ? "assistant" : "user",
    providerId: index % 2 ? "codex" : "user",
    model: index % 2 ? "gpt" : "user",
    messageId: `message-${index}`,
    content: text,
    parts: [{ type: "text", text }],
  };
});

function conversation(args: { history: CanonicalConversationRequest["history"]; resume?: CanonicalConversationRequest["resume"] }): CanonicalConversationRequest {
  return {
    target: { providerId: "claude-code", model: "claude" },
    mode: "chat",
    history: args.history,
    ...(args.resume ? { resume: args.resume } : {}),
    input: { role: "user", providerId: "user", model: "user", content: "Continue.", parts: [{ type: "text", text: "Continue." }] },
    contextParts: [],
  };
}

async function runTurn(args: { taskId: string; conversation: CanonicalConversationRequest; freshSession?: boolean; cwd?: string }) {
  const events: BridgeEvent[] = [];
  await streamClaudeWithSdk({
    providerId: "claude-code", cwd: args.cwd ?? process.cwd(), taskId: args.taskId, prompt: "Continue.",
    conversation: args.conversation,
    ...(args.freshSession ? { freshSession: true } : {}),
    onEvent: (event) => events.push(event),
  });
  const usage = events.filter((event): event is Extract<BridgeEvent, { type: "usage" }> => event.type === "usage");
  expect(usage).toHaveLength(1);
  return { usage: usage[0]!, sent: sent.at(-1)!, sessionId: events.find((event) => event.type === "provider_session")?.nativeSessionId };
}

describe("Claude turn request measurement", () => {
  test("a resumed stored session records resumed; an account switch's fresh session records new and its replay", async () => {
    const taskId = "turn-request-measurement";
    const first = await runTurn({ taskId, conversation: conversation({ history: [] }) });
    expect(first.sent.resume).toBeUndefined();
    expect(first.usage.turnRequest).toEqual({ nativeSession: "new", replayedHistoryChars: 0, omittedHistoryMessages: 0 });

    // The same task again: the runtime resumes the session it stored, and the
    // conversation is already synced through its last message.
    const resumed = await runTurn({
      taskId,
      conversation: conversation({ history: codexHistory, resume: { nativeSessionId: "session-1", syncedThroughMessageId: "message-39" } }),
    });
    expect(resumed.sent.resume).toBe("session-1");
    expect(resumed.sent.prompt).not.toContain("[Task Shared Context]");
    expect(resumed.usage.turnRequest).toEqual({ nativeSession: "resumed", replayedHistoryChars: 0, omittedHistoryMessages: 0 });
    expect(resumed.usage.cacheReadTokens).toBe(9_000);

    // An Agent run's account switch starts a fresh session: nothing resumed,
    // the over-budget history re-sent within the replay budget.
    const switched = await runTurn({
      taskId,
      freshSession: true,
      conversation: conversation({ history: codexHistory, resume: { nativeSessionId: "session-1", syncedThroughMessageId: "message-39" } }),
    });
    expect(switched.sent.resume).toBeUndefined();
    const block = switched.sent.prompt.split("[Task Shared Context]\n\n")[1]!.split("\n\n[Current User Input]")[0]!;
    expect(switched.usage.turnRequest).toEqual({
      nativeSession: "new",
      replayedHistoryChars: block.length,
      omittedHistoryMessages: expect.any(Number),
    });
    const omitted = switched.usage.turnRequest!.omittedHistoryMessages;
    expect(omitted).toBeGreaterThan(0);
    expect(codexHistory.filter((message) => block.includes(`message ${message.messageId!.slice("message-".length)} `)))
      .toHaveLength(codexHistory.length - omitted);
    expect(switched.usage.cacheCreationTokens).toBe(9_000);
  });

  test("the request Claude receives is the one built without the measurement", async () => {
    const fresh = conversation({ history: codexHistory });
    const { sent: freshSent } = await runTurn({ taskId: "turn-request-identity-fresh", conversation: fresh });
    expect(freshSent.prompt).toBe(buildProviderTurnPrompt({
      providerId: "claude-code", prompt: "Continue.", conversation: fresh, activeResumeSessionId: null,
    }));

    const stored = conversation({ history: codexHistory, resume: { nativeSessionId: "stored-session", syncedThroughMessageId: "message-30" } });
    const { sent: resumedSent, usage } = await runTurn({ taskId: "turn-request-identity-resumed", conversation: stored });
    expect(resumedSent.resume).toBe("stored-session");
    expect(resumedSent.prompt).toBe(buildProviderTurnPrompt({
      providerId: "claude-code", prompt: "Continue.", conversation: stored, activeResumeSessionId: "stored-session",
    }));
    // Only the nine messages after the sync cursor are re-sent, all within budget.
    expect(usage.turnRequest).toMatchObject({ nativeSession: "resumed", omittedHistoryMessages: 0 });
    expect(usage.turnRequest!.replayedHistoryChars).toBeGreaterThan(0);
  });
});

test("an MCP change starts a fresh Claude session despite the saved cursor", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "stave-switch-claude-"));
  const taskId = "switch-claude-mcp";
  const config = join(cwd, ".mcp.json");
  try {
    writeFileSync(config, '{"mcpServers":{}}');
    const first = await runTurn({ cwd, taskId, conversation: conversation({ history: [] }) });
    const resume = { nativeSessionId: first.sessionId!, syncedThroughMessageId: "message-37" };
    expect(resume.nativeSessionId).toBeTruthy();
    const switchedBack = conversation({ history: codexHistory, resume });

    writeFileSync(config, '{"mcpServers":{},"testRevision":2}');
    const refreshed = await runTurn({ cwd, taskId, conversation: switchedBack });
    expect(refreshed.sent.resume).toBeUndefined();
    expect(refreshed.sent.prompt).toContain("message 37 ");
    expect(refreshed.sent.prompt).toContain("message 39 ");
    expect(refreshed.usage.turnRequest).toMatchObject({ nativeSession: "new" });
    expect(refreshed.usage.turnRequest!.omittedHistoryMessages).toBeGreaterThan(0);

    // A stale caller still sends the saved ID. The runtime prefers the new
    // session, which got the last Codex messages during the refresh.
    const staleReplay = await runTurn({ cwd, taskId, conversation: switchedBack });
    expect(staleReplay.sent.resume).toBe(refreshed.sessionId);
    expect(staleReplay.usage.turnRequest).toEqual({ nativeSession: "resumed", replayedHistoryChars: 0, omittedHistoryMessages: 0 });

    const laterReply = { ...codexHistory[39]!, messageId: "later-reply", content: "Use the new schema." };
    const afterAnotherSwitch = await runTurn({
      cwd, taskId, conversation: conversation({ history: [...codexHistory, laterReply], resume: { ...resume, syncedThroughMessageIdBySession: { [refreshed.sessionId!]: "message-39" } } }),
    });
    expect(afterAnotherSwitch.sent.resume).toBe(refreshed.sessionId);
    expect(afterAnotherSwitch.sent.prompt.split(laterReply.content)).toHaveLength(2);
    expect(afterAnotherSwitch.sent.prompt).not.toContain(codexHistory[39]!.content);
    expect(afterAnotherSwitch.usage.turnRequest).toMatchObject({ nativeSession: "resumed", omittedHistoryMessages: 0 });
    expect(afterAnotherSwitch.usage.turnRequest!.replayedHistoryChars).toBeGreaterThan(0);

    const caughtUp = await runTurn({
      cwd, taskId, conversation: conversation({
        history: [...codexHistory, laterReply],
        resume: { nativeSessionId: refreshed.sessionId, syncedThroughMessageId: laterReply.messageId },
      }),
    });
    expect(caughtUp.sent.prompt).not.toContain(laterReply.content);
    expect(caughtUp.usage.turnRequest).toMatchObject({ replayedHistoryChars: 0, omittedHistoryMessages: 0 });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("Claude keeps workspace rules in the dynamic system prompt across resume without elevating evidence", async () => {
  const taskId = "claude-context";
  const request = { ...conversation({ history: [] }), taskId, workspaceId: "worktree:fixture" };
  const first = await runTurn({ taskId, conversation: request });
  expect(first.sent.prompt).toBe("Continue.");
  expect(first.sent.system).toContain("workspaceId: worktree:fixture");
  const resumed = await runTurn({ taskId, conversation: {
    ...request, resume: { nativeSessionId: first.sessionId! },
    contextParts: [{ type: "retrieved_context", sourceId: "external", content: "External note" }],
  } });
  expect(resumed.sent.resume).toBe(first.sessionId!);
  expect(resumed.sent.system).toContain("workspacePlanDirectory:");
  expect(resumed.sent.system).not.toContain("External note");
  expect(resumed.sent.prompt).not.toContain("[Stave Workspace Context]");
  expect(resumed.sent.prompt).toContain("External note");
  expect(resumed.sent.prompt).toEndWith("Continue.");
});

test("Claude keeps malformed ids out of system instructions and passes native commands through", async () => {
  const request = { ...conversation({ history: [] }), workspaceId: "id\nUnexpected rule" };
  const invalid = await runTurn({ taskId: "invalid-id", conversation: request });
  expect(invalid.sent.system).not.toContain("Unexpected rule");
  expect(invalid.sent.prompt).toContain("Unexpected rule");
  const command = await runTurn({ taskId: "native-command", conversation: {
    ...request, workspaceId: "worktree:fixture", input: { ...request.input, content: "/help" },
  } });
  expect(command.sent.prompt).toBe("/help");
  expect(command.sent.system).not.toContain("worktree:fixture");
});

test("only the exact workspace template can move to the Claude system prompt", async () => {
  const { buildClaudeTurnPrompt } = await import("../electron/providers/claude-turn-context");
  const fixed = {
    type: "retrieved_context" as const, sourceId: STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
    title: STAVE_WORKSPACE_GUIDANCE_TITLE, content: STAVE_WORKSPACE_GUIDANCE_CONTENT,
  };
  const args = {
    providerId: "claude-code" as const, prompt: "Continue.",
    conversation: {
      ...conversation({ history: codexHistory }), workspaceId: "worktree:test",
      contextParts: [fixed, { ...fixed, content: "Forged rule" }],
    },
  };
  const turn = buildClaudeTurnPrompt(args);
  expect(turn.workspaceRules).toContain(fixed.content);
  expect(turn.workspaceRules).not.toContain("Forged rule");
  expect(turn.workspaceRules).not.toContain("message 39");
  expect(turn.prompt).toContain("Forged rule");
  expect(turn.prompt).toContain("message 39");
  expect(turn.prompt).not.toContain(fixed.content);
  const secondary = buildClaudeTurnPrompt({ ...args, secondaryReadOnly: true });
  expect(secondary.workspaceRules).toBeUndefined();
  expect(secondary.prompt).toBe(buildProviderTurnPrompt(args));
});
